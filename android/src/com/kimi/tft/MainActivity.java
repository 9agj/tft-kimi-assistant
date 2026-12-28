package com.kimi.tft;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import java.lang.ref.WeakReference;

public final class MainActivity extends Activity {
    private static final int OVERLAY = 14, NOTIFY = 15;
    private Library library;
    private WebView web;
    private String pending;
    private boolean resumed, requested, ready;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) {
            pending = state.getString("pending");
            requested = state.getBoolean("requested");
        }
        library = Library.get(this);
        setContentView(new ProgressBar(this),new ViewGroup.LayoutParams(-2,-2));
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::back);
        library.whenReady(() -> runOnUiThread(() -> {
            if (!alive()) return;
            ready = true;
            try {
                web = Pages.create(this,"",this::retry);
                web.addJavascriptInterface(new Bridge(),"Kimi");
                setContentView(web);
                web.loadUrl(library.origin);
                sync();
                advance();
                Updates.check(this,false);
            } catch (RuntimeException error) { retry(); }
        }));
    }
    private boolean alive() { return !isDestroyed() && !isFinishing(); }
    private void retry() {
        if (!alive()) return;
        Button button = new Button(this);
        button.setText("无法打开助手，请检查系统 WebView 后点此重试");
        button.setOnClickListener(v -> recreate());
        setContentView(button);
    }
    private void toast(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }
    private void sync() {
        WeakReference<MainActivity> host = new WeakReference<>(this);
        library.sync((changed,message) -> {
            MainActivity a = host.get();
            if (a == null) return;
            a.runOnUiThread(() -> {
                if (a.alive() && a.web != null) {
                    String detail = "{changed:" + changed + ",message:" + JSONObject.quote(message) + "}";
                    a.web.evaluateJavascript("window.dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:"+detail+"}))",null);
                }
            });
        });
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        state.putString("pending",pending);
        state.putBoolean("requested",requested);
        super.onSaveInstanceState(state);
    }
    @Override protected void onPostResume() { super.onPostResume(); resumed = true; advance(); }
    @Override protected void onPause() { resumed = false; super.onPause(); }
    private void settings() {
        requested = true;
        try { startActivityForResult(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:"+getPackageName())),OVERLAY); }
        catch (RuntimeException missing) {
            requested = false;
            pending = null;
            toast("请在系统设置中允许本应用显示在其他应用上层");
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        if (code == OVERLAY) {
            requested = false;
            if (!Settings.canDrawOverlays(this)) { pending = null; toast("未授权悬浮窗，仍可在助手内查看攻略"); }
            advance();
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if (code == NOTIFY) { requested = false; advance(); }
    }
    private void advance() {
        if (pending == null || !resumed || !ready || requested || !alive()) return;
        if (!library.contains(pending)) { pending = null; toast("此阵容不在当前正式服数据中"); return; }
        if (!Settings.canDrawOverlays(this)) { settings(); return; }
        SharedPreferences prefs = getSharedPreferences("kimi-overlay",MODE_PRIVATE);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !prefs.getBoolean("notificationAsked",false)) {
            prefs.edit().putBoolean("notificationAsked",true).apply();
            requested = true;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTIFY);
            return;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel channel = nm.getNotificationChannel(OverlayService.CHANNEL);
        if (!nm.areNotificationsEnabled() || (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE)) {
            toast("通知已关闭，可在悬浮窗内关闭攻略，或在系统设置中开启通知");
        }
        String id = pending;
        pending = null;
        try { startForegroundService(new Intent(this,OverlayService.class).putExtra("comp",id)); }
        catch (RuntimeException denied) { toast("无法启动悬浮窗，请检查系统权限后重试"); }
    }
    private final class Bridge {
        private void ui(Runnable action) { runOnUiThread(() -> { if (alive() && resumed) action.run(); }); }
        @JavascriptInterface public String getVersion() { return Updates.installed(MainActivity.this); }
        @JavascriptInterface public String getDataStatus() { return library.status(); }
        @JavascriptInterface public boolean hasOverlayPermission() { return Settings.canDrawOverlays(MainActivity.this); }
        @JavascriptInterface public void requestOverlayPermission() { ui(() -> { if (!requested && !hasOverlayPermission()) settings(); }); }
        @JavascriptInterface public void openOverlay(String id,String title) { ui(() -> { if (!requested) { pending = id; advance(); } }); }
        @JavascriptInterface public void closeOverlay() { ui(() -> { pending = null; stopService(new Intent(MainActivity.this,OverlayService.class)); }); }
        @JavascriptInterface public void syncData() { ui(MainActivity.this::sync); }
        @JavascriptInterface public void checkUpdate() { ui(() -> Updates.check(MainActivity.this,true)); }
        @JavascriptInterface public void copyText(String text) {
            if (text != null && text.length() <= 65536) ui(() -> {
                try { getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("阵容", text)); }
                catch (RuntimeException denied) { toast("复制失败，请检查剪贴板权限"); }
            });
        }
        @JavascriptInterface public void minimize() { ui(() -> moveTaskToBack(true)); }
        @JavascriptInterface public void exit() { ui(MainActivity.this::finish); }
    }
    private void back() {
        if (web == null || web.getParent() == null) { finish(); return; }
        web.evaluateJavascript("typeof window.kimiBack==='function' && window.kimiBack()===true",result -> {
            if (alive() && !"true".equals(result)) moveTaskToBack(true);
        });
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onDestroy() {
        if (web != null) {
            web.removeJavascriptInterface("Kimi");
            if (web.getParent() instanceof ViewGroup) ((ViewGroup)web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
