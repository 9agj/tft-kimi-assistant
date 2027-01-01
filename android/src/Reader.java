package com.kimi.tft.standalone;

import android.content.*;
import android.webkit.*;
import android.view.*;
import android.widget.Toast;
import java.io.*;
import java.util.*;

/** One local-only WebView per surface; the generation is pinned until navigation. */
final class Reader extends WebViewClient {
    static final String BASE="https://appassets.androidplatform.net/";
    private final Studio studio;
    final WebView view;
    private final String page;
    private final Runnable failed;
    private volatile String address;
    volatile Catalog.Generation pinned;
    private boolean closed;
    Reader(Context context,Studio studio,String page,Actions bridge,Runnable failed) {
        this.page=page; this.studio=studio; this.failed=failed;
        view=new WebView(context); view.setBackgroundColor(0xff0b1421);
        WebSettings settings=view.getSettings();
        settings.setAllowContentAccess(false); settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true); settings.setJavaScriptEnabled(true);
        view.setWebViewClient(this); view.addJavascriptInterface(bridge,"Kimi");
    }
    void show(String query) {
        address=BASE+page+".html"+query;
        view.loadUrl(address);
    }
    @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest request) { return true; }
    @Override public boolean onRenderProcessGone(WebView w,RenderProcessGoneDetail d) {
        close(); failed.run(); return true;
    }
    @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req) {
        try {
            String url=req.getUrl().toString();
            Policy.check(url.startsWith(BASE) && "GET".equals(req.getMethod()));
            String path=url.substring(BASE.length()); String mime; InputStream body;
            if(req.isForMainFrame()) {
                Policy.check(url.equals(address)); pinned=studio.catalog.current;
                mime="text/html"; body=studio.getAssets().open(page+".html");
            } else if(path.equals(page+".js") || path.equals(page+".css")) {
                mime=path.endsWith("js")?"text/javascript":"text/css"; body=studio.getAssets().open(path);
            } else {
                mime=path.endsWith(".png")?"image/png":"application/json";
                body=new ByteArrayInputStream(pinned.load(path));
            }
            Map<String,String> headers=new HashMap<>();
            headers.put("Cache-Control","no-store"); headers.put("X-Content-Type-Options","nosniff");
            headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; form-action 'none'; base-uri 'none'");
            return new WebResourceResponse(mime,mime.equals("image/png")?null:"UTF-8",200,"OK",headers,body);
        } catch(Exception invalid) {
            return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
        }
    }
    void close() {
        if(closed) return; closed=true;
        if(view.getParent() instanceof ViewGroup) ((ViewGroup)view.getParent()).removeView(view);
        view.removeJavascriptInterface("Kimi"); view.destroy();
    }
    static class Actions {
        final Studio app;
        Actions(Studio app) { this.app=app; }
        @JavascriptInterface public String getVersion() { return "4.0.0"; }
        @JavascriptInterface public void closeOverlay() { app.stopService(new Intent(app,GuideService.class)); }
        @JavascriptInterface public void openSolver() {
            app.main.post(()->{
                Intent browser=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse("https://tftloop.com/"))
                        .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try { app.startActivity(browser); }
                catch(RuntimeException error) { Toast.makeText(app,"无法打开求解器，请检查系统浏览器",Toast.LENGTH_LONG).show(); }
            });
        }
        @JavascriptInterface public void copyText(String text) {
            if(text==null || text.isEmpty() || text.length()>8192) return;
            app.main.post(()->{
                try { app.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("基米助手",text)); }
                catch(RuntimeException error) { Toast.makeText(app,"系统未允许复制",Toast.LENGTH_SHORT).show(); }
            });
        }
    }
}
