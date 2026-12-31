package com.kimi.tft.standalone;

import java.io.*;
import java.nio.file.*;
import java.util.Map;

final class Cache {
    static void require(boolean ok) throws IOException { if (!ok) throw new IOException("数据校验未通过"); }
    static byte[] read(InputStream input, int limit) throws IOException {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) != -1;) {
                require(out.size() + n <= limit);
                out.write(buffer, 0, n);
            }
            return out.toByteArray();
        }
    }
    static synchronized void install(File target, byte[] content) throws IOException {
        File tmp = new File(target.getParentFile(), "incoming");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(content);
            out.getFD().sync();
        }
        Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }
    static <T> void add(Map<String,T> files,String path,String hash,int size,T value) throws IOException {
        require(Rules.validFile(path,hash,size) && !files.containsKey(path));
        files.put(path,value);
    }
    // 调用方在同一把锁中重新读取当前版本、提交指针并发布内存快照。
    static boolean commit(File pointer,Rules.Revision current,Rules.Revision next,byte[] manifest,boolean repair) throws IOException {
        if (!next.advances(current) && !repair) return false;
        install(pointer,manifest);
        return true;
    }
}
