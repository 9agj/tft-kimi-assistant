package com.kimi.tft;

import java.io.*;
import java.nio.file.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Host JVM tests only. Supply a separate bundle already accepted by server/verify.mjs. */
public final class NativeChecks {
    interface Action { void run() throws Exception; }
    private static int checks;
    static void expect(boolean value) { checks++; if (!value) throw new AssertionError("failed check " + checks); }
    static void reject(Action a) throws Exception {
        try { a.run(); } catch (IOException | JSONException expected) { checks++; return; }
        throw new AssertionError("not rejected: " + checks);
    }
    static void bounds() {
        for (int[] size : new int[][]{{800,360,48,16,12,22},{800,360,12,16,48,22},{320,680,8,28,8,48},{245,158,5,8,12,9}}) {
            OverlayBounds b = new OverlayBounds(size[0],size[1],size[2],size[3],size[4],size[5]);
            expect(b.key.isEmpty() == (size[0] <= size[1]));
            for (int x : new int[]{Integer.MIN_VALUE,0,32,623,Integer.MAX_VALUE}) {
                for (int wh : new int[]{1,52,180,360,1920,Integer.MAX_VALUE}) {
                    int w = b.width(wh,wh == 52 ? 1 : 260), h = b.height(wh,wh == 52 ? 1 : 228);
                    int left = b.x(x,w), top = b.y(x,h);
                    expect(left >= size[2] && top >= size[3] && left+w <= size[0]-size[4] && top+h <= size[1]-size[5]);
                }
            }
        }
    }
    static void bundle(Path root) throws Exception {
        byte[] raw = Files.readAllBytes(root.resolve("manifest.json"));
        byte[] data = Files.readAllBytes(root.resolve("snapshot.json"));
        BundleIndex index = new BundleIndex(raw);
        for (BundleIndex.Member m : index.files.values()) {
            byte[] bytes = Files.readAllBytes(root.resolve(m.name));
            m.verify(bytes);
            bytes[0] ^= 1;
            reject(() -> m.verify(bytes));
        }
        index.checkSnapshot(data);
        expect(!index.comps.isEmpty());
        String text = new String(raw,UTF_8);
        for (String[] pair : new String[][]{{"channel","pbe"},{"source","other"},{"patch","0.1"},{"patch","19.0"}}) {
            reject(() -> new BundleIndex(new JSONObject(text).put(pair[0],pair[1]).toString().getBytes(UTF_8)));
        }
        reject(() -> new BundleIndex(text.replace("snapshot.json","../snapshot.json").getBytes(UTF_8)));
        JSONObject duplicate = new JSONObject(text);
        JSONArray members = duplicate.getJSONArray("files");
        members.put(members.get(0));
        reject(() -> new BundleIndex(duplicate.toString().getBytes(UTF_8)));
        JSONObject doc = new JSONObject(new String(data,UTF_8));
        doc.put("patch",index.patch+"9");
        reject(() -> index.checkSnapshot(doc.toString().getBytes(UTF_8)));
        doc.put("patch",index.patch);
        doc.getJSONArray("comps").getJSONObject(0).put("id","demo_pbe");
        reject(() -> index.checkSnapshot(doc.toString().getBytes(UTF_8)));
        reject(() -> BundleIndex.read(new ByteArrayInputStream(raw),raw.length-1));
    }
    public static void main(String[] args) throws Exception {
        bounds();
        expect(Updates.newer("2.10.0","2.9.9"));
        expect(Updates.newer("2.0.0","1.7.0"));
        expect(!Updates.newer("2.0.0","2.0.0"));
        expect(!Updates.newer("1.9.1","2.0.0"));
        expect(!Updates.newer("2.0.1-rc.1","2.0.0"));
        expect(!Updates.newer("9999999999999.0.0","2.0.0"));
        if (args.length == 1) bundle(Paths.get(args[0]));
        System.out.println("Native JVM checks passed: " + checks + "; bundle=" + (args.length == 1));
    }
}
