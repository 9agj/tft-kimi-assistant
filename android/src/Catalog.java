package com.kimi.tft.standalone;

import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;
import static com.kimi.tft.standalone.Policy.*;

/** A generation is immutable after publication. Only the head is replaced; blobs are content addressed. */
final class Catalog {
    static final String INDEX="manifest.json", DATA="snapshot.json";
    static final int MAX_INDEX=2<<20;
    interface Bundle { InputStream open(String path) throws Exception; }
    interface Download { byte[] get(String path,int max) throws Exception; }
    final Bundle bundle;
    final File root,head;
    private Generation packaged;
    volatile Generation current;

    Catalog(Bundle bundle,File files) {
        this.bundle=bundle;
        root=new File(files,"cn5"); head=new File(root,INDEX);
    }
    static JSONObject parse(byte[] bytes) throws Exception {
        JSONTokener input=new JSONTokener(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString());
        Object obj=input.nextValue(); check(obj instanceof JSONObject && input.nextClean()==0);
        return (JSONObject)obj;
    }
    static String string(JSONObject o,String field) throws Exception {
        check(o.get(field) instanceof String); return o.getString(field);
    }
    static final class Entry {
        final String path,hash;
        final int size;
        Entry(JSONObject o) throws Exception {
            path=string(o,"path"); hash=string(o,"sha256");
            check(o.length()==3 && hash.matches("[a-f0-9]{64}") && o.get("size") instanceof Integer);
            size=o.getInt("size");
            check(size>0 && (DATA.equals(path)?size<=24<<20:path.equals("icons/"+hash+".png") && size<=2<<20));
        }
        byte[] verify(byte[] bytes) throws Exception {
            check(size==bytes.length && hash.equals(digest(bytes)));
            if(!DATA.equals(path)) {
                ByteBuffer png=ByteBuffer.wrap(bytes);
                check(size>=45 && png.getLong()==0x89504e470d0a1a0aL && png.getInt()==13 && png.getInt()==0x49484452);
                int w=png.getInt(),h=png.getInt();
                check(w>=2 && w<=4096 && h>=2 && h<=4096 && png.getInt(size-8)==0x49454e44);
            }
            return bytes;
        }
    }
    final class Generation {
        final byte[] manifest;
        final String patch,generated;
        final Revision version;
        final Map<String,Entry> files=new LinkedHashMap<>();
        final Set<String> keys=new HashSet<>();
        final boolean builtin;
        Generation(byte[] raw,boolean builtin) throws Exception {
            manifest=raw; this.builtin=builtin;
            JSONObject doc=parse(raw);
            check(doc.length()==5 && Integer.valueOf(5).equals(doc.get("schema")) && doc.get("set") instanceof Integer);
            patch=string(doc,"patch"); generated=string(doc,"generatedAt");
            JSONArray listing=doc.getJSONArray("files"); check(listing.length()<=5000);
            long total=0;
            for(int i=0;i<listing.length();i++) {
                Entry e=new Entry(listing.getJSONObject(i));
                check(files.put(e.path,e)==null); total+=e.size;
            }
            check(total<=256L<<20 && files.containsKey(DATA));
            version=new Revision(doc.getInt("set"),patch,generated,files.get(DATA).hash);
        }
        boolean inPackage(Entry e) {
            Entry b=packaged==null?null:packaged.files.get(e.path);
            return builtin || b!=null && e.hash.equals(b.hash) && e.size==b.size;
        }
        byte[] load(String path) throws Exception {
            if(INDEX.equals(path)) return manifest;
            Entry e=files.get(path); check(e!=null);
            InputStream in=inPackage(e)?bundle.open(path):new FileInputStream(new File(root,e.hash));
            return e.verify(read(in,e.size));
        }
        void validate() throws Exception {
            JSONObject data=parse(load(DATA));
            check(Integer.valueOf(5).equals(data.get("schema")) && Integer.valueOf(version.set).equals(data.get("set"))
                    && patch.equals(data.get("patch")) && generated.equals(data.get("generatedAt")));
            Set<String> icons=new HashSet<>(),heroes=new HashSet<>(),sources=new HashSet<>();
            for(String name:new String[]{"champions","items","traits","augments","comps"}) {
                JSONArray rows=data.getJSONArray(name); check(rows.length()>0);
                Set<String> ids=new HashSet<>();
                for(int i=0;i<rows.length();i++) {
                    JSONObject row=rows.getJSONObject(i);
                    String id=string(row,"id"); check(id.matches("[0-9]{1,64}") && !string(row,"name").trim().isEmpty());
                    if(name.equals("comps")) {
                        String source=string(row,"source"),key=source+":"+id;
                        check(validKey(key) && keys.add(key)); sources.add(source);
                        JSONObject stats=row.getJSONObject("stats");
                        for(String field:new String[]{"count","avg","win","top4","pick"}) check(stats.get(field) instanceof Number);
                        double avg=stats.getDouble("avg"),win=stats.getDouble("win"),top=stats.getDouble("top4"),pick=stats.getDouble("pick");
                        check(stats.getLong("count")>0 && avg>=1 && avg<=8 && win>=0 && win<=top && top<=1 && pick>0 && pick<=1);
                        JSONArray units=row.getJSONArray("units"); check(units.length()>0);
                        for(int j=0;j<units.length();j++) check(heroes.contains(units.get(j)));
                    } else {
                        check(ids.add(id)); icons.add(string(row,"icon"));
                        if(name.equals("champions")) heroes.add(id);
                    }
                }
            }
            check(sources.size()==2 && !icons.contains(DATA) && icons.size()+1==files.size() && files.keySet().containsAll(icons));
            for(String path:icons) load(path);
        }
    }
    // The v3 cache has a different schema and image provenance. Leave cn4 intact but never import it.
    synchronized void start() throws Exception {
        Generation base=new Generation(read(bundle.open(INDEX),MAX_INDEX),true);
        base.validate(); packaged=base; current=base;
        if(head.isFile()) {
            try {
                Generation disk=new Generation(read(new FileInputStream(head),MAX_INDEX),false);
                if(disk.version.advances(base.version)) { disk.validate(); current=disk; }
            } catch(Exception unusable) { /* The independently validated bundle remains active. */ }
        }
        prune(current);
    }
    private void prune(Generation keep) {
        File[] list=root.listFiles(); if(list==null) return;
        Set<String> live=new HashSet<>();
        for(Entry e:keep.files.values()) live.add(e.hash);
        for(File f:list) if((f.getName().matches("[a-f0-9]{64}") && !live.contains(f.getName())) ||
                f.getName().matches("txn-\\d+[.]part")) f.delete();
    }
    synchronized boolean refresh(Download cloud) throws Exception {
        Generation before=current;
        Generation next=new Generation(cloud.get(INDEX,MAX_INDEX),false);
        if(before!=null && !next.version.advances(before.version)) {
            check(Arrays.equals(before.manifest,next.manifest)); return false;
        }
        check(root.isDirectory() || root.mkdirs());
        for(Entry e:next.files.values()) {
            if(next.inPackage(e)) continue;
            File out=new File(root,e.hash);
            if(out.isFile()) {
                try { next.load(e.path); continue; } catch(Exception broken) { /* replace atomically */ }
            }
            byte[] content=e.verify(cloud.get(next.version.hash+"/"+e.path,e.size));
            commit(out,stream->stream.write(content));
        }
        next.validate();
        check(Arrays.equals(next.manifest,cloud.get(INDEX,MAX_INDEX)));
        commit(head,stream->stream.write(next.manifest));
        current=next;
        return true;
    }
}
