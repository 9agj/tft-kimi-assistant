package com.kimi.tft.standalone;

import android.content.res.AssetManager;
import org.json.*;
import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import java.net.URL;

/** 只有单个后台写线程。文件按内容寻址，最后原子替换清单；打开的页面继续使用自己的清单。 */
final class Store {
    static final String ROOT = "https://panel.13-184-199-233.sslip.io/tft-kimi/chinese/";
    static final String DATA = "snapshot.json", MANIFEST = "manifest.json";
    final AssetManager assets;
    private final File dir, pointer;
    volatile Snapshot latest;
    private Snapshot embedded;
    private volatile Rules.Revision floor;

    Store(AssetManager assets, File dir) {
        this.assets = assets;
        this.dir = dir;
        pointer = new File(dir, MANIFEST);
    }

    static void require(boolean ok) throws IOException { Cache.require(ok); }
    static byte[] fetch(String path, int limit) throws IOException {
        HttpsURLConnection c = (HttpsURLConnection)new URL(ROOT + path).openConnection();
        try {
            c.setConnectTimeout(7000);
            c.setReadTimeout(15000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            require(c.getResponseCode() == 200 && c.getContentLengthLong() <= limit);
            return Cache.read(c.getInputStream(), limit);
        } finally { c.disconnect(); }
    }
    private static final class Entry {
        final String path, hash;
        final int size;
        Entry(JSONObject o) throws Exception {
            path = o.getString("path"); hash = o.getString("sha256");
            require(o.get("size") instanceof Integer);
            size = o.getInt("size");
            require(o.length()==3);
        }
        byte[] check(byte[] b) throws Exception {
            require(b.length == size);
            StringBuilder s = new StringBuilder();
            for (byte v : MessageDigest.getInstance("SHA-256").digest(b)) s.append(Integer.toHexString(256 + (v & 255)).substring(1));
            require(hash.contentEquals(s));
            if (!DATA.equals(path)) {
                java.nio.ByteBuffer png=java.nio.ByteBuffer.wrap(b);
                require(b.length>24 && png.getLong(0)==0x89504E470D0A1A0AL && png.getInt(12)==0x49484452);
                for (int n : new int[]{png.getInt(16),png.getInt(20)}) require(n>1 && n<=4096);
            }
            return b;
        }
    }
    static JSONObject json(byte[] b) throws Exception {
        return new JSONObject(StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(b)).toString());
    }

    final class Snapshot {
        final byte[] manifest;
        final Map<String,Entry> entries = new LinkedHashMap<>();
        final Set<String> comps = new HashSet<>();
        final String patch, date;
        final int season;
        final Rules.Revision rev;
        final boolean bundled;
        Snapshot(byte[] b, boolean bundled) throws Exception {
            this.bundled = bundled;
            manifest = b;
            JSONObject m = json(b);
            require(m.length()==5 && Integer.valueOf(4).equals(m.get("schema")) && m.get("set") instanceof Integer);
            season = m.getInt("set"); patch = m.getString("patch"); date = m.getString("generatedAt");
            JSONArray files = m.getJSONArray("files");
            long size = 0;
            require(files.length() <= 5000);
            for (int i=0; i<files.length(); i++) {
                Entry f = new Entry(files.getJSONObject(i));
                Cache.add(entries, f.path, f.hash, f.size, f);
                size += f.size;
            }
            require(entries.containsKey(DATA) && size <= (256L << 20));
            rev = new Rules.Revision(season, patch, date, entries.get(DATA).hash);
        }
        private boolean inApk(Entry f) {
            return bundled || (embedded != null && embedded.entries.containsKey(f.path) && embedded.entries.get(f.path).hash.equals(f.hash));
        }
        private byte[] load(Entry f) throws Exception {
            return f.check(Cache.read(inApk(f) ? assets.open(f.path) : new FileInputStream(new File(dir, f.hash)), f.size));
        }
        byte[] get(String path) throws Exception {
            if (path.equals(MANIFEST)) return manifest;
            Entry f = entries.get(path);
            require(f != null);
            return load(f);
        }
        private byte[] ensure(Entry f, boolean online) throws Exception {
            try { return load(f); }
            catch (Exception e) { if (!online || inApk(f)) throw e; }
            byte[] bytes = f.check(fetch(rev.hash + "/" + f.path, f.size));
            Cache.install(new File(dir, f.hash), bytes);
            return bytes;
        }
        void verify(boolean online) throws Exception {
            JSONObject data = json(ensure(entries.get(DATA), online));
            require(Integer.valueOf(4).equals(data.get("schema")) && Integer.valueOf(season).equals(data.get("set"))
                && patch.equals(data.getString("patch")) && date.equals(data.getString("generatedAt")));
            Set<String> sources = new HashSet<>(), paths = new HashSet<>();
            paths.add(DATA);
            for (String table : new String[]{"champions", "items", "traits", "augments", "comps"}) {
                JSONArray rows = data.getJSONArray(table);
                require(rows.length() > 0);
                Set<String> ids = new HashSet<>();
                for (int i=0; i<rows.length(); i++) {
                    JSONObject row = rows.getJSONObject(i);
                    String id = row.getString("id");
                    require(id.matches("[0-9]+") && row.get("id") instanceof String && row.get("name") instanceof String && row.getString("name").matches(".*[一-鿿].*") && !row.getString("name").matches(".*[A-Za-z_].*"));
                    if (table.equals("comps")) {
                        String source = row.getString("source");
                        require((source.equals("op") || source.equals("meta")) && comps.add(source+":"+id) && row.getJSONArray("units").length()>0);
                        sources.add(source);
                    } else {
                        String path = row.getString("icon");
                        require(ids.add(id) && path.startsWith("icons/") && entries.containsKey(path));
                        paths.add(path);
                    }
                }
            }
            require(sources.size() == 2 && entries.keySet().equals(paths));
            for (Entry f : entries.values()) if (!DATA.equals(f.path)) ensure(f, online);
        }
    }

    void boot() {
        dir.mkdirs();
        try {
            Snapshot s = new Snapshot(Cache.read(assets.open(MANIFEST), 2<<20), true);
            s.verify(false);
            embedded = latest = s;
            floor = s.rev;
        } catch (Exception ignored) { /* 内置无效仍尝试已验证缓存 */ }
        try {
            Snapshot cached = new Snapshot(Cache.read(new FileInputStream(pointer), 2<<20), false);
            if (cached.rev.advances(floor)) {
                floor = cached.rev;
                cached.verify(false);
                latest = cached;
            }
        } catch (Exception ignored) { /* 保留内置快照；若缓存损坏仍保留版本下限 */ }
        // 只在冷启动、还没有页面持有旧快照时清理残留的数据文件。
        if (latest != null && floor == latest.rev) {
            Set<String> keep = new HashSet<>();
            for (Entry f : latest.entries.values()) keep.add(f.hash);
            File[] files = dir.listFiles();
            if (files != null) for (File f : files) if (f.getName().matches("[a-f0-9]{64}") && !keep.contains(f.getName())) f.delete();
        }
    }
    boolean sync() throws Exception {
        Snapshot next = new Snapshot(fetch(MANIFEST, 2<<20), false);
        if (!next.rev.advances(floor) && latest != null && latest.rev == floor) return false;
        next.verify(true);
        require(Arrays.equals(next.manifest, fetch(MANIFEST, 2<<20)));
        synchronized (this) {
            if (!Cache.commit(pointer, floor, next.rev, next.manifest, latest == null || latest.rev != floor)) return false;
            floor = next.rev;
            latest = next;
            return true;
        }
    }
}
