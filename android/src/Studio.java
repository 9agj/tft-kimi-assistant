package com.kimi.tft.standalone;

import android.app.*;
import android.os.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

public final class Studio extends Application {
    static final String CHANNEL="kimi-overlay";
    private static final String HOST="https://panel.13-184-199-233.sslip.io/tft-kimi/";
    final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    interface Client { void published(boolean changed,boolean ok); }
    final Set<Client> clients=new HashSet<>();
    Catalog catalog;
    volatile String message="正在验证离线资料";
    volatile boolean syncing;
    boolean ready,checking;
    long lastUpdate,lastData;
    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"阵容攻略悬浮窗",NotificationManager.IMPORTANCE_LOW));
        catalog=new Catalog(path->getAssets().open(path),getFilesDir());
        worker.execute(()->{
            try { catalog.start(); message="离线资料已就绪"; }
            catch(Exception e) { message="本地资料不可用，请联网重试"; }
            main.post(()->{ready=true; publish(false,catalog.current!=null); if(!clients.isEmpty()) sync(false);});
        });
    }
    private void publish(boolean changed,boolean ok) {
        for(Client c:new ArrayList<>(clients)) c.published(changed,ok);
    }
    static byte[] download(String path,int max,long deadline) throws Exception {
        int remaining=(int)Math.min(12000,deadline-SystemClock.elapsedRealtime());
        if(remaining<=0) throw new SocketTimeoutException();
        HttpURLConnection http=(HttpURLConnection)new URL(HOST+path).openConnection();
        try {
            http.setConnectTimeout(remaining); http.setReadTimeout(remaining);
            http.setInstanceFollowRedirects(false); http.setUseCaches(false);
            http.setRequestProperty("Accept-Encoding","identity");
            Policy.check(http.getResponseCode()==200 && http.getContentLengthLong()<=max);
            return Policy.read(new FilterInputStream(http.getInputStream()) {
                @Override public int read(byte[] b,int off,int len) throws IOException {
                    if(SystemClock.elapsedRealtime()>=deadline) throw new SocketTimeoutException();
                    return super.read(b,off,len);
                }
            },max);
        } finally { http.disconnect(); }
    }
    void sync(boolean manual) {
        long now=SystemClock.elapsedRealtime();
        if(!ready || syncing || (!manual && lastData!=0 && now-lastData<3600000)) return;
        lastData=now; syncing=true; message="正在同步资料";
        worker.execute(()->{
            boolean changed=false,ok=false;
            try {
                long end=SystemClock.elapsedRealtime()+120000;
                changed=catalog.refresh((path,max)->download("v4/"+path,max,end)); ok=true;
                message=changed?"资料已更新":"资料已是最新";
            } catch(Exception e) { message=catalog.current==null?"暂无可用资料，请检查网络后重试":"同步失败，继续使用已验证的离线资料"; }
            boolean result=ok,switched=changed;
            main.post(()->{syncing=false; publish(switched,result);});
        });
    }
}
