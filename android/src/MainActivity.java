package com.kimi.tft.standalone;
import android.app.*;
import android.os.*;
import android.content.*;
import android.provider.Settings;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;

public class MainActivity extends Activity {
    KimiApp app;
    WebView web;
    Page page;
    String pending;
    boolean visible, checking;
    static final String REPO="https://github.com/9agj/tft-kimi-assistant/";
    static final String POST="android.permission.POST_NOTIFICATIONS";
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        app=(KimiApp)getApplication();
        if(state!=null) pending=state.getString("pending");
        TextView loading=new TextView(this);
        loading.setGravity(17); loading.setText("正在核对离线资料…"); setContentView(loading);
        app.afterBoot(()->{
            if(isDestroyed()||isFinishing())return;
            web=new WebView(this);
            if(Build.VERSION.SDK_INT>=30) {
                getWindow().setDecorFitsSystemWindows(false);
                findViewById(android.R.id.content).setOnApplyWindowInsetsListener((v,i)->{
                    android.graphics.Insets a=i.getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout()|android.view.WindowInsets.Type.ime());
                    v.setPadding(a.left,a.top,a.right,a.bottom); return i;
                });
            }
            page=new Page(web,app.store,new Bridge(),"index.html");
            setContentView(web); web.loadUrl(Page.BASE+"index.html");
            resumeWork();
        });
    }
    void resumeWork(){
        if(!visible||web==null)return;
        web.evaluateJavascript("window.dispatchEvent(new Event('kimi-permissions'))",null);
        if(pending!=null){String key=pending;pending=null;if(Settings.canDrawOverlays(this))showGuide(key);else toast("悬浮窗未授权，仍可在应用内浏览");}
        long now=SystemClock.elapsedRealtime();
        if(app.lastSync==0||now-app.lastSync>3600000)app.sync();
        if(app.lastCheck==0||now-app.lastCheck>86400000)check(false);
    }
    @Override protected void onResume(){super.onResume();visible=true;app.current=this;resumeWork();}
    @Override protected void onPause(){visible=false;super.onPause();}
    @Override protected void onSaveInstanceState(Bundle out){out.putString("pending",pending);super.onSaveInstanceState(out);}
    @Override protected void onDestroy(){if(app.current==this)app.current=null;if(web!=null){Page.destroy(web);web=null;}super.onDestroy();}
    @Override public void onBackPressed(){
        if(web==null){moveTaskToBack(true);return;}
        web.evaluateJavascript("typeof window.kimiBack==='function' && window.kimiBack()===true",r->{if(visible&&!"true".equals(r))moveTaskToBack(true);});
    }
    void toast(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    void launch(Intent i){try{startActivity(i);}catch(RuntimeException e){pending=null;toast("无法打开此页面，请在系统设置中手动操作");}}
    void permission(){launch(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())));}
    boolean notifications(){
        NotificationManager m=getSystemService(NotificationManager.class);
        NotificationChannel c=m.getNotificationChannel(KimiApp.CHANNEL);
        return m.areNotificationsEnabled()&&c!=null&&c.getImportance()!=0;
    }
    void askNotice(){
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(POST)!=0 && (!getPreferences(0).getBoolean("asked",false)||shouldShowRequestPermissionRationale(POST))){
            getPreferences(0).edit().putBoolean("asked",true).apply(); requestPermissions(new String[]{POST},7);
        }else launch(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results){
        super.onRequestPermissionsResult(code,names,results);
        if(!notifications())toast("通知未开启，可在应用设置中重新开启，悬浮窗仍可手动关闭");
        if(web!=null)web.evaluateJavascript("window.dispatchEvent(new Event('kimi-permissions'))",null);
    }
    void showGuide(String key){
        Store.Snapshot data=app.store.latest;
        if(data==null||!data.comps.contains(key)){toast("阵容已变化，请重新选择");return;}
        if(!Settings.canDrawOverlays(this)){pending=key;permission();return;}
        try {startForegroundService(new Intent(this,GuideService.class).putExtra("key",key));}
        catch(RuntimeException e){toast("系统未允许开启悬浮窗，请返回前台重试");return;}
        if(!notifications())toast("通知未开启，请通过小窗关闭按钮停止攻略");
    }
    void syncFinished(boolean ok,boolean changed,String text){
        if(web==null)return;
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:{changed:"+changed+",ok:"+ok+",message:"+JSONObject.quote(text)+"}}))",null);
        if(changed && page.view!=app.store.latest)web.postDelayed(()->{if(web!=null&&page.view!=app.store.latest)web.reload();},1000);
    }
    void check(boolean manual){
        if(checking){if(manual)toast("正在检查更新");return;}
        checking=true;app.lastCheck=SystemClock.elapsedRealtime();
        app.io.execute(()->{
            try{
                JSONObject u=Store.json(Store.fetch("update.json",16384));
                String name=u.getString("versionName"), url=REPO+"releases/tag/standalone-v"+name;
                Store.require(name.matches("[0-9]{1,4}[.][0-9]{1,4}[.][0-9]{1,4}")&&getPackageName().equals(u.getString("packageName"))&&url.equals(u.getString("url"))&&u.get("versionCode") instanceof Integer);
                boolean newer=u.getInt("versionCode")>getPackageManager().getPackageInfo(getPackageName(),0).versionCode;
                app.main.post(()->{checking=false;if(!visible)return;
                    if(newer && (manual || getPreferences(0).getInt("ignored",0)!=u.optInt("versionCode")))new AlertDialog.Builder(this).setTitle("发现独立版更新").setMessage("新版本："+name).setPositiveButton("查看发布页",(d,w)->launch(new Intent(Intent.ACTION_VIEW,Uri.parse(url)))).setNeutralButton("忽略此版",(d,w)->getPreferences(0).edit().putInt("ignored",u.optInt("versionCode")).apply()).setNegativeButton("稍后",null).show();
                    else if(manual)toast("已是最新独立版");});
            }catch(Exception e){app.main.post(()->{checking=false;if(visible&&manual)toast("暂时无法核实独立版更新，请稍后重试");});}
        });
    }
    final class Bridge extends Page.Basic {
        Bridge(){super(MainActivity.this.app);}
        void act(Runnable r){app.main.post(()->{if(visible&&web!=null)r.run();});}
        @JavascriptInterface public boolean hasOverlayPermission(){return Settings.canDrawOverlays(app);}
        @JavascriptInterface public boolean hasNotificationPermission(){return notifications();}
        @JavascriptInterface public void requestOverlayPermission(){act(MainActivity.this::permission);}
        @JavascriptInterface public void requestNotificationPermission(){act(MainActivity.this::askNotice);}
        @JavascriptInterface public void openOverlay(String id,String title,String source){act(()->showGuide(source+":"+id));}
        @JavascriptInterface public void syncData(){act(app::sync);}
        @JavascriptInterface public void minimize(){act(()->moveTaskToBack(true));}
        @JavascriptInterface public void exit(){act(()->{closeOverlay();finish();});}
        @JavascriptInterface public void checkUpdate(){act(()->check(true));}
        @JavascriptInterface public void openFeedback(){act(()->launch(new Intent(Intent.ACTION_VIEW,Uri.parse(REPO+"issues"))));}
        @JavascriptInterface public String getDataStatus(){
            Store.Snapshot s=app.store.latest;
            try{return new JSONObject().put("available",s!=null).put("origin",s==null?"不可用":s.bundled?"内置资料":"离线缓存").put("patch",s==null?"":s.patch).put("generatedAt",s==null?"":s.date).put("message",app.message).put("syncing",app.syncing).toString();}
            catch(Exception e){return "{}";}
        }
    }
}
