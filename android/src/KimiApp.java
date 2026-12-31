package com.kimi.tft.standalone;

import android.app.*;
import android.os.*;
import java.io.File;
import java.util.*;
import java.util.concurrent.*;

public final class KimiApp extends Application {
    static final String CHANNEL = "kimi-overlay";
    final ExecutorService io = Executors.newSingleThreadExecutor();
    final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> waiting = new ArrayList<>();
    private boolean ready;
    volatile boolean syncing;
    volatile String message = "正在核对本地资料";
    Store store;
    MainActivity current;
    long lastSync, lastCheck;

    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "阵容攻略悬浮窗", NotificationManager.IMPORTANCE_LOW));
        store = new Store(getAssets(), new File(getFilesDir(), "cn4"));
        io.execute(() -> {
            store.boot();
            main.post(() -> {
                ready = true;
                message = store.latest == null ? "本地资料不可用，请联网重新同步" : "本地资料已核验";
                for (Runnable r : waiting) r.run();
                waiting.clear();
            });
        });
    }
    void afterBoot(Runnable r) { if (ready) r.run(); else waiting.add(r); }
    void sync() {
        if (syncing) return;
        lastSync = SystemClock.elapsedRealtime();
        syncing = true;
        message = "正在核对更新";
        io.execute(() -> {
            try {
                boolean changed = store.sync();
                main.post(() -> finish(true, changed, changed ? "资料已更新" : "资料已是最新"));
            } catch (Exception e) {
                main.post(() -> finish(false, false, store.latest == null ? "同步失败，请检查网络与存储空间后重试" : "同步或校验失败，已保留原资料，请稍后重试"));
            }
        });
    }
    private void finish(boolean ok, boolean changed, String text) {
        syncing = false;
        message = text;
        if (current != null) current.syncFinished(ok, changed, text);
    }
}
