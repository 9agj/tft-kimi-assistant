package com.kimi.tft;

import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;

/** Validated names are the only paths used by the downloader and WebView. */
final class BundleIndex {
    static final int MB = 1024 * 1024;
    final String date, patch;
    final Instant time;
    final Map<String, Member> files = new LinkedHashMap<>();
    final Set<String> comps = new HashSet<>();

    private static void require(boolean ok) throws IOException {
        if (!ok) throw new IOException("Invalid live bundle");
    }
    private static String text(JSONObject o, String key) throws Exception {
        Object value = o.get(key);
        require(value instanceof String && !((String)value).trim().isEmpty());
        return (String)value;
    }
    private static String header(JSONObject o) throws Exception {
        require(Integer.valueOf(3).equals(o.get("schema")) && "MetaTFT".equals(o.get("source"))
                && "live".equals(o.get("channel")) && o.get("set") instanceof Integer && o.getInt("set") > 0
                && text(o,"patch").matches(o.getInt("set") + "\\.[1-9][0-9]*[a-z]?"));
        return text(o, "generatedAt");
    }
    static final class Member {
        final String name, hash;
        final int bytes;
        Member(JSONObject o) throws Exception {
            name = text(o,"path");
            hash = text(o,"sha256");
            require(o.length() == 3 && hash.matches("[a-f0-9]{64}") && o.get("bytes") instanceof Integer);
            boolean snapshot = name.equals("snapshot.json");
            require(snapshot || name.equals("icons/" + hash + ".png"));
            bytes = o.getInt("bytes");
            require(bytes > 0 && bytes <= (snapshot ? 32 * MB : MB));
        }
        void verify(byte[] data) throws Exception {
            require(bytes == data.length && hash.equals(sha(data)));
            if (name.startsWith("icons/")) {
                require(bytes >= 33 && java.nio.ByteBuffer.wrap(data).getLong() == 0x89504e470d0a1a0aL);
            }
        }
    }
    static String sha(byte[] data) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder s = new StringBuilder(64);
        for (byte b : digest) s.append(Integer.toHexString((b & 255) | 256).substring(1));
        return s.toString();
    }
    BundleIndex(byte[] raw) throws Exception {
        JSONObject o = new JSONObject(new String(raw, StandardCharsets.UTF_8));
        date = header(o);
        patch = text(o,"patch");
        time = Instant.parse(date);
        require(o.length() == 7 && date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z")
                && !time.isAfter(Instant.now().plusSeconds(300)));
        JSONArray members = o.getJSONArray("files");
        require(members.length() >= 2 && members.length() <= 4096);
        long total = 0;
        for (int i = 0; i < members.length(); i++) {
            Member m = new Member(members.getJSONObject(i));
            total += m.bytes;
            require(total <= 256L * MB && files.put(m.name,m) == null);
        }
        require(files.containsKey("snapshot.json"));
    }
    void checkSnapshot(byte[] data) throws Exception {
        JSONObject o = new JSONObject(new String(data, StandardCharsets.UTF_8));
        require(o.length() == 11 && date.equals(header(o)) && patch.equals(text(o,"patch")));
        Set<String> used = new HashSet<>();
        for (String table : new String[]{"comps", "champions", "items", "traits", "augments"}) {
            JSONArray rows = o.getJSONArray(table);
            require(table.equals("augments") ? rows.length() == 0 : rows.length() > 0);
            Set<String> ids = new HashSet<>();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String id = text(row,"id"), icon = text(row,"icon");
                require(ids.add(id) && id.matches("[a-zA-Z0-9_-]{1,160}") && !id.toLowerCase(Locale.ROOT).contains("pbe"));
                for (String field : new String[]{"name", "description", "ability"}) {
                    if (!field.equals("name") && !row.has(field)) continue;
                    String value = text(row,field).toLowerCase(Locale.ROOT);
                    require(!value.contains("pbe") && !value.contains("https://") && !value.contains("http://") && value.indexOf(0) < 0);
                }
                require(icon.startsWith("icons/") && files.containsKey(icon));
                used.add(icon);
            }
            if (table.equals("comps")) comps.addAll(ids);
        }
        require(used.size() == files.size() - 1);
    }
    static byte[] read(InputStream input, int limit) throws IOException {
        try (InputStream in = input) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                require(n <= limit - out.size());
                out.write(buf,0,n);
            }
            return out.toByteArray();
        }
    }
}
