package com.kimi.tft;

import android.content.*;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import static com.kimi.tft.BundleIndex.*;

/** Single writer; readers see the bundled or last fully checked release, never staging. */
final class Library {
    private static Library instance;
    static synchronized Library get(Context context) {
        if (instance == null) instance = new Library(context.getApplicationContext());
        return instance;
    }
    private final Context app;
    final String origin;
    private final File cache;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean syncing = new AtomicBoolean();
    private volatile String message = "正在核验本地数据";
    private volatile boolean loading = true;
    private volatile Edition current;

    private Library(Context context) {
        app = context;
        SharedPreferences prefs = app.getSharedPreferences("kimi", Context.MODE_PRIVATE);
        int port = prefs.getInt("http-port", 0);
        if (port <= 0 || port > 65535) {
            port = 43819;
            prefs.edit().putInt("http-port",port).apply();
        }
        origin = "http://127.0.0.1:" + port + "/";
        cache = new File(app.getFilesDir(), "live-v2");
        worker.execute(() -> {
            Edition best = load(null);
            for (String slot : new String[]{"a", "b"}) {
                Edition e = load(new File(cache,slot));
                if (e != null && (best == null || e.index.time.isAfter(best.index.time))) best = e;
            }
            current = best;
            message = best == null ? "本地数据不可用，请联网同步" : "本地数据已核验";
            loading = false;
        });
    }
    void whenReady(Runnable callback) {
        if (loading) worker.execute(callback); else callback.run();
    }
    boolean contains(String comp) {
        Edition e = current;
        return e != null && e.index.comps.contains(comp);
    }
    String status() {
        Edition e = current;
        try {
            return new JSONObject().put("loading",loading).put("syncing",syncing.get())
                .put("available", e != null).put("generatedAt", e == null ? "" : e.index.date)
                .put("message",message).toString();
        } catch (Exception impossible) { throw new AssertionError(impossible); }
    }
    private InputStream stream(File dir, String path) throws IOException {
        return dir == null ? app.getAssets().open("data/" + path) : new FileInputStream(new File(dir,path));
    }
    private final class Edition {
        final File dir;
        final byte[] manifest;
        final BundleIndex index;
        Edition(File dir, byte[] manifest) throws Exception {
            this.dir = dir;
            this.manifest = manifest;
            index = new BundleIndex(manifest);
        }
        byte[] get(String path) throws Exception {
            if (path.equals("manifest.json")) return manifest;
            Member member = index.files.get(path);
            if (member == null) throw new FileNotFoundException();
            byte[] data = read(stream(dir,path),member.bytes);
            member.verify(data);
            return data;
        }
    }
    private Edition load(File dir) {
        try {
            Edition e = new Edition(dir,read(stream(dir,"manifest.json"),MB));
            for (String name : e.index.files.keySet()) {
                byte[] bytes = e.get(name);
                if (name.equals("snapshot.json")) e.index.checkSnapshot(bytes);
            }
            return e;
        } catch (Exception invalid) { return null; }
    }
    InputStream open(String path) throws Exception {
        if (!path.startsWith("data/")) return app.getAssets().open("www/" + path);
        Edition e = current;
        if (e == null) throw new FileNotFoundException();
        return new ByteArrayInputStream(e.get(path.substring(5)));
    }
    static byte[] fetch(String url,int limit) throws IOException {
        URL target = new URL(url);
        if (!target.getProtocol().equals("https")) throw new IOException();
        HttpURLConnection c = (HttpURLConnection)target.openConnection();
        try {
            c.setConnectTimeout(10000);
            c.setReadTimeout(15000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("User-Agent", "Kimi-Android");
            if (c.getResponseCode() != 200 || c.getContentLengthLong() > limit) throw new IOException();
            return read(c.getInputStream(),limit);
        } finally { c.disconnect(); }
    }
    interface Result { void done(boolean changed, String message); }
    void sync(Result result) {
        if (!syncing.compareAndSet(false,true)) { result.done(false,"正在同步，请稍候"); return; }
        worker.execute(() -> {
            boolean changed = false;
            try {
                changed = refresh();
                message = changed ? "已更新正式服数据" : "已是最新数据";
            } catch (Exception bad) {
                message = current == null ? "同步失败，暂无可用数据" : "同步失败，继续使用已核验数据";
            } finally {
                syncing.set(false);
                result.done(changed,message);
            }
        });
    }
    private boolean refresh() throws Exception {
        String base = new String(read(app.getAssets().open("endpoint.txt"),2048),StandardCharsets.UTF_8);
        byte[] raw = fetch(base + "manifest.json", MB);
        Edition old = current;
        File slot = new File(cache, old != null && new File(cache,"a").equals(old.dir) ? "b" : "a");
        Edition next = new Edition(slot,raw);
        if (old != null) {
            if (java.util.Arrays.equals(old.manifest,raw)) return false;
            if (!next.index.time.isAfter(old.index.time)) throw new IOException();
        }
        // Only discard the inactive v2 slot. Legacy user files and active data are untouched.
        if (slot.exists()) clearSlot(slot);
        if (!new File(slot,"icons").mkdirs()) throw new IOException();
        long deadline = android.os.SystemClock.elapsedRealtime() + 300000L;
        for (Member m : next.index.files.values()) {
            if (android.os.SystemClock.elapsedRealtime() > deadline) throw new IOException();
            byte[] bytes = null;
            if (old != null && m.name.startsWith("icons/") && old.index.files.containsKey(m.name)) {
                try { bytes = old.get(m.name); } catch (Exception corrupt) { /* redownload */ }
            }
            if (bytes == null) bytes = fetch(base + m.name,m.bytes);
            m.verify(bytes);
            if (m.name.equals("snapshot.json")) next.index.checkSnapshot(bytes);
            Files.write(new File(slot,m.name).toPath(),bytes);
        }
        // A slot without manifest.json cannot be selected after interruption.
        Path staged = Files.write(new File(slot,"pending").toPath(),raw);
        Files.move(staged,new File(slot,"manifest.json").toPath(),StandardCopyOption.ATOMIC_MOVE);
        current = next;
        return true;
    }
    private static void clearSlot(File dir) throws IOException {
        if (Files.isDirectory(dir.toPath(),LinkOption.NOFOLLOW_LINKS)) {
            File[] members = dir.listFiles();
            if (members == null) throw new IOException();
            for (File f : members) clearSlot(f);
        }
        Files.delete(dir.toPath());
    }
}
