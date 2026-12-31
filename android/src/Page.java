package com.kimi.tft.standalone;

import android.content.*;
import android.webkit.*;
import android.net.Uri;
import android.widget.Toast;
import java.io.*;
import java.util.*;

/** 只让随包网页执行脚本。远端清单只能替换数据与图片。 */
final class Page extends WebViewClient {
    static final String BASE = "https://appassets.androidplatform.net/";
    private final Store store;
    private final String entry;
    volatile Store.Snapshot view;
    Page(WebView web, Store store, Object bridge, String entry) {
        this.store = store;
        this.entry = entry;
        view = store.latest;
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setDomStorageEnabled(true);
        s.setJavaScriptEnabled(true);
        web.setWebViewClient(this);
        web.addJavascriptInterface(bridge,"Kimi");
    }
    @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) { return true; }
    @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
        try {
            Uri u = r.getUrl();
            Store.require("GET".equals(r.getMethod()) && u.toString().startsWith(BASE));
            String p = u.getPath().substring(1);
            Store.require(p.matches("[a-zA-Z0-9_./-]+") && !p.contains("..") && !p.startsWith("/"));
            if (r.isForMainFrame()) {
                Store.require(p.equals(entry));
                view = store.latest;
            }
            String mime;
            switch (p.substring(p.lastIndexOf('.')+1)) {
                case "js": case "mjs": mime="text/javascript"; break;
                case "html": Store.require(r.isForMainFrame()); mime="text/html"; break;
                case "css": mime="text/css"; break;
                case "json": mime="application/json"; break;
                case "svg": mime="image/svg+xml"; break;
                case "png": mime="image/png"; break;
                case "woff2": mime="font/woff2"; break;
                default: throw new IOException();
            }
            boolean data = p.startsWith("icons/") || p.equals(Store.DATA) || p.equals(Store.MANIFEST);
            InputStream in = data ? new ByteArrayInputStream(view.get(p)) : store.assets.open(p);
            Map<String,String> headers = new HashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("X-Content-Type-Options","nosniff");
            headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
            return new WebResourceResponse(mime, mime.startsWith("image/") ? null : "UTF-8",200,"OK",headers,in);
        } catch (Exception failure) {
            return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream("本地资源不可用".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        }
    }
    static void destroy(WebView w) {
        w.stopLoading();
        w.removeJavascriptInterface("Kimi");
        if (w.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup)w.getParent()).removeView(w);
        w.destroy();
    }
    static class Basic {
        final KimiApp app;
        Basic(KimiApp app) { this.app = app; }
        @JavascriptInterface public String getVersion() {
            try { return app.getPackageManager().getPackageInfo(app.getPackageName(),0).versionName; }
            catch (Exception e) { return "未知版本"; }
        }
        @JavascriptInterface public void closeOverlay() { app.stopService(new Intent(app,GuideService.class)); }
        @JavascriptInterface public void copyText(String text) {
            app.main.post(() -> {
                try {
                    if (text == null || text.isEmpty() || text.length()>8192) throw new IllegalArgumentException();
                    app.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("阵容",text));
                } catch (RuntimeException e) { Toast.makeText(app,"复制失败，请重试",Toast.LENGTH_SHORT).show(); }
            });
        }
    }
}
