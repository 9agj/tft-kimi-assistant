package com.kimi.tft;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.webkit.*;
import java.io.*;
import java.util.*;

/** No listening socket. Preserve the historical loopback origin while serving only APK and verified data. */
final class Pages extends WebViewClient {
    private final Library library;
    private final String document;
    private final Runnable failed;
    private Pages(Library library, String document, Runnable failed) {
        this.library = library;
        this.document = document;
        this.failed = failed;
    }
    @SuppressLint("SetJavaScriptEnabled")
    static WebView create(Context context, String document, Runnable failed) {
        WebView view = new WebView(context);
        view.setBackgroundColor(Color.rgb(14,22,35));
        WebSettings settings = view.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.setWebViewClient(new Pages(Library.get(context),document,failed));
        return view;
    }
    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
        return !req.isForMainFrame() || !req.getUrl().toString().split("[?#]",2)[0].equals(library.origin + document);
    }
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
        String url = req.getUrl().toString();
        if (url.startsWith(library.origin) && "GET".equals(req.getMethod())) {
            String path = url.substring(library.origin.length()).split("[?#]",2)[0];
            if (path.isEmpty()) path = "index.html";
            if (path.matches("[A-Za-z0-9_./-]+") && !path.contains("..") && !path.startsWith("/")) {
                try {
                    String type = mime(path);
                    Map<String,String> headers = new HashMap<>();
                    headers.put("Cache-Control","no-store");
                    headers.put("X-Content-Type-Options","nosniff");
                    headers.put("Content-Security-Policy", "default-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:");
                    return new WebResourceResponse(type, type.startsWith("image/") ? null : "UTF-8",200,"OK",headers,library.open(path));
                } catch (Exception unavailable) { /* never fall through to the network */ }
            }
        }
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String path) {
        switch (path.substring(path.lastIndexOf('.')+1)) {
            case "js": case "mjs": return "application/javascript";
            case "css": return "text/css";
            case "html": return "text/html";
            case "json": return "application/json";
            case "png": return "image/png";
            case "svg": return "image/svg+xml";
            case "webp": return "image/webp";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }
    @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse response) {
        if (req.isForMainFrame()) failed.run();
    }
    @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
        if (req.isForMainFrame()) failed.run();
    }
}
