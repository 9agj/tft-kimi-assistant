package com.kimi.tft.standalone;

import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.regex.*;

final class Policy {
    static void check(boolean pass) throws IOException {
        if (!pass) throw new IOException("资料校验未通过");
    }

    static int clamp(int n,int min,int max) { return Math.min(max,Math.max(n,min)); }
    static int restored(Object value,int fallback) { return value instanceof Integer?(Integer)value:fallback; }
    static final class Box {
        int x,y,w,h;
        Box(int x,int y,int w,int h) { this.x=x; this.y=y; this.w=w; this.h=h; }
        void fit(Box area,int minWidth,int minHeight) {
            w=clamp(w,minWidth,area.w); h=clamp(h,minHeight,area.h);
            x=clamp(x,area.x,area.x+area.w-w); y=clamp(y,area.y,area.y+area.h-h);
        }
    }
    static boolean validKey(String key) { return key!=null && key.matches("(meta|op):[0-9]{1,64}"); }
    static final class Revision {
        final int set,number,suffix;
        final Instant time;
        final String hash;
        Revision(int set,String patch,String generated,String hash) throws IOException {
            Matcher m=Pattern.compile("([1-9][0-9]{0,3})[.]([0-9]{1,4})([a-z]?)").matcher(patch);
            check(m.matches() && set==Integer.parseInt(m.group(1)) && generated.endsWith("Z"));
            this.set=set; number=Integer.parseInt(m.group(2)); suffix=m.group(3).isEmpty()?0:m.group(3).charAt(0);
            time=Instant.parse(generated); this.hash=hash;
        }
        boolean advances(Revision old) throws IOException {
            if (hash.equals(old.hash)) return false;
            check(time.isAfter(old.time) && (set>old.set || set==old.set &&
                    (number>old.number || number==old.number && suffix>=old.suffix)));
            return true;
        }
    }
    static byte[] read(InputStream input,int limit) throws IOException {
        try(InputStream in=input; ByteArrayOutputStream out=new ByteArrayOutputStream()) {
            byte[] part=new byte[32768];
            for(int n;(n=in.read(part))!=-1;) { check(n<=limit-out.size()); out.write(part,0,n); }
            return out.toByteArray();
        }
    }
    static String digest(byte[] bytes) throws Exception {
        StringBuilder hex=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(bytes)) {
            hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
        }
        return hex.toString();
    }
    interface Writer { void write(FileOutputStream stream) throws IOException; }
    static void commit(File target,Writer writer) throws IOException {
        File stage=File.createTempFile("txn-",".part",target.getParentFile());
        try {
            try(FileOutputStream out=new FileOutputStream(stage)) {
                writer.write(out); out.getFD().sync();
            }
            Files.move(stage.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        } finally { stage.delete(); }
    }
}
