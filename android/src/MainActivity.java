package com.kimi.tft.standalone;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.JavascriptInterface;
import android.widget.*;
import org.json.JSONObject;

public final class MainActivity extends Activity implements Studio.Client {
    private static final String NOTIFY="android.permission.POST_NOTIFICATIONS";
    private static final String REPO="https://github.com/9agj/tft-kimi-assistant/";
    private Studio app;
    private Reader page;
    private boolean resumed,backPending;
    private String pending;
    private AlertDialog dialog;
    private android.window.OnBackInvokedCallback back;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        app=(Studio)getApplication();
        if(state!=null) pending=state.getString("pending");
        FrameLayout frame=new FrameLayout(this); frame.setBackgroundColor(0xff0b1421);
        if(Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v,i)->{
                android.graphics.Insets bars=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom); return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        if(Build.VERSION.SDK_INT>=33) {
            back=this::onBackPressed; getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,back);
        }
        try {
            page=new Reader(this,app,"index",new Bridge(app),()->{notice("页面已停止，请重新打开"); finish();});
            frame.addView(page.view);
            if(!app.ready) frame.addView(new ProgressBar(this),new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
            app.clients.add(this);
            if(app.ready) page.show("");
        } catch(RuntimeException e) { notice("无法启动页面，请检查系统网页组件"); finish(); }
    }
    @Override protected void onSaveInstanceState(Bundle out) { out.putString("pending",pending); super.onSaveInstanceState(out); }
    @Override protected void onResume() {
        super.onResume(); resumed=true;
        if(page==null) return;
        page.view.onResume(); permissionsChanged();
        if(app.ready) { continueGuide(); app.sync(false); }
        update(false);
    }
    @Override protected void onPause() {
        resumed=false; if(page!=null) page.view.onPause(); super.onPause();
    }
    @Override protected void onDestroy() {
        app.clients.remove(this);
        if(Build.VERSION.SDK_INT>=33 && back!=null) getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(back);
        if(dialog!=null) dialog.dismiss();
        if(page!=null) page.close(); super.onDestroy();
    }
    @Override public void onBackPressed() {
        if(!resumed || page==null || backPending) return;
        backPending=true;
        page.view.evaluateJavascript("typeof window.kimiBack==='function' && window.kimiBack()===true",result->{
            backPending=false;
            if(resumed && !"true".equals(result)) moveTaskToBack(true);
        });
    }
    @Override public void published(boolean changed,boolean ok) {
        FrameLayout frame=(FrameLayout)page.view.getParent();
        if(frame==null) return;
        if(frame.getChildCount()>1) {
            frame.removeViewAt(1); page.show(""); if(resumed) continueGuide(); return;
        }
        String detail="{changed:"+changed+",ok:"+ok+",message:"+JSONObject.quote(app.message)+"}";
        page.view.evaluateJavascript("window.dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:"+detail+"}))",null);
        if(changed) page.view.reload();
    }
    private void permissionsChanged() {
        page.view.evaluateJavascript("window.dispatchEvent(new Event('kimi-permissions'))",null);
    }
    private void notice(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }
    private boolean launch(Intent intent) {
        try { startActivity(intent); return true; }
        catch(RuntimeException unavailable) { notice("无法打开，请检查系统设置或浏览器"); return false; }
    }
    private void askOverlay() {
        if(!launch(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())))) pending=null;
    }
    private void continueGuide() {
        if(pending==null) return;
        String key=pending; pending=null;
        if(!Settings.canDrawOverlays(this)) { notice("未获得悬浮窗权限，仍可在应用内查看攻略"); return; }
        if(app.catalog.current==null || !app.catalog.current.keys.contains(key)) { notice("该阵容已更新，请重新选择"); return; }
        try {
            startForegroundService(new Intent(this,GuideService.class).putExtra("key",key));
            if(!notifications()) notice("通知未开启，请在悬浮窗内关闭攻略");
        } catch(RuntimeException e) { notice("系统暂不允许开启攻略，请返回前台重试"); }
    }
    private boolean notifications() {
        NotificationManager manager=getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel(Studio.CHANNEL);
        return manager.areNotificationsEnabled() && channel!=null && channel.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    private void askNotifications() {
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(NOTIFY)!=0 &&
                (!Boolean.TRUE.equals(getPreferences(0).getAll().get("asked")) || shouldShowRequestPermissionRationale(NOTIFY))) {
            getPreferences(0).edit().putBoolean("asked",true).apply();
            requestPermissions(new String[]{NOTIFY},7); return;
        }
        boolean enabled=getSystemService(NotificationManager.class).areNotificationsEnabled();
        launch(new Intent(enabled?Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS:Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()).putExtra(Settings.EXTRA_CHANNEL_ID,Studio.CHANNEL));
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==7) { permissionsChanged(); if(!notifications()) notice("已保留应用内查看和窗口关闭功能，可在设置中重新开启通知"); }
    }
    private void update(boolean manual) {
        long now=SystemClock.elapsedRealtime();
        if(app.checking) { if(manual) notice("正在检查更新"); return; }
        if(!manual && app.lastUpdate!=0 && now-app.lastUpdate<86400000) return;
        app.checking=true; app.lastUpdate=now;
        new Thread(()->{
            try {
                JSONObject info=Catalog.parse(Studio.download("chinese/update.json",16384,SystemClock.elapsedRealtime()+15000));
                String version=Catalog.string(info,"versionName"),url=REPO+"releases/tag/standalone-v"+version;
                Policy.check(version.matches("[0-9]{1,4}([.][0-9]{1,4}){2}") && getPackageName().equals(info.get("packageName"))
                        && url.equals(info.get("url")) && info.get("versionCode") instanceof Integer);
                int code=info.getInt("versionCode");
                app.main.post(()->{
                    if(!resumed) return;
                    if(code<=65) { if(manual) notice("已是最新版本"); return; }
                    if(!manual && Integer.valueOf(code).equals(getPreferences(0).getAll().get("ignored"))) return;
                    if(dialog!=null && dialog.isShowing()) return;
                    dialog=new AlertDialog.Builder(this).setTitle("发现新版本 "+version)
                        .setMessage("前往发布页查看更新内容和安装包？")
                        .setPositiveButton("查看发布页",(d,i)->launch(new Intent(Intent.ACTION_VIEW,Uri.parse(url))))
                        .setNegativeButton("稍后",null).setNeutralButton("忽略此版",(d,i)->getPreferences(0).edit().putInt("ignored",code).apply()).show();
                });
            } catch(Exception e) { if(manual) act(()->notice("检查失败，请稍后重试")); }
            finally { app.main.post(()->app.checking=false); }
        },"release-check").start();
    }
    private void act(Runnable action) { app.main.post(()->{if(resumed && !isFinishing()) action.run();}); }
    private final class Bridge extends Reader.Actions {
        Bridge(Studio app) { super(app); }
        @JavascriptInterface public boolean hasOverlayPermission() { return Settings.canDrawOverlays(app); }
        @JavascriptInterface public boolean hasNotificationPermission() { return notifications(); }
        @JavascriptInterface public void requestOverlayPermission() { act(MainActivity.this::askOverlay); }
        @JavascriptInterface public void requestNotificationPermission() { act(MainActivity.this::askNotifications); }
        @JavascriptInterface public void openOverlay(String id,String title,String source) {
            String key=source+":"+id;
            if(!Policy.validKey(key)) return;
            act(()->{pending=key; if(hasOverlayPermission()) continueGuide(); else askOverlay();});
        }
        @JavascriptInterface public void minimize() { act(()->moveTaskToBack(true)); }
        @JavascriptInterface public void exit() { act(()->{closeOverlay(); finish();}); }
        @JavascriptInterface public void checkUpdate() { act(()->update(true)); }
        @JavascriptInterface public void openFeedback() { act(()->launch(new Intent(Intent.ACTION_VIEW,Uri.parse(REPO+"issues")))); }
        @JavascriptInterface public void syncData() { act(()->app.sync(true)); }
        @JavascriptInterface public String getDataStatus() {
            Catalog.Generation g=app.catalog.current;
            try {
                return new JSONObject().put("available",g!=null).put("origin",g==null?"不可用":g.builtin?"内置资料":"离线缓存")
                        .put("patch",g==null?"":g.patch).put("generatedAt",g==null?"":g.generated)
                        .put("message",app.message).put("syncing",app.syncing).toString();
            } catch(Exception e) { return "{}"; }
        }
    }
}
