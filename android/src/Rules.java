package com.kimi.tft.standalone;

import java.io.IOException;
import java.time.Instant;
import java.util.regex.*;

/** 与平台无关的边界和版本规则。 */
final class Rules {
    static int clamp(int x, int lo, int hi) { return Math.min(hi, Math.max(lo, x)); }

    static int[] fit(int[] safe, int[] box, int minW, int minH) {
        int w = clamp(box[2], minW, safe[2] - safe[0]);
        int h = clamp(box[3], minH, safe[3] - safe[1]);
        return new int[]{clamp(box[0], safe[0], safe[2] - w), clamp(box[1], safe[1], safe[3] - h), w, h};
    }

    static int patch(int season, String label) {
        Matcher m = Pattern.compile("([1-9][0-9]?)\\.([1-9][0-9]?)([a-z]?)").matcher(label);
        if (!m.matches() || Integer.parseInt(m.group(1)) != season) throw new IllegalArgumentException();
        return season * 10000 + Integer.parseInt(m.group(2)) * 100 + (m.group(3).isEmpty() ? 0 : m.group(3).charAt(0)-96);
    }

    static final class Revision {
        final int patch;
        final Instant time;
        final String hash;
        Revision(int season, String label, String date, String hash) {
            patch = patch(season, label);
            time = Instant.parse(date);
            this.hash = hash;
            if (!date.endsWith("Z") || !hash.matches("[0-9a-f]{64}")) throw new IllegalArgumentException();
        }
        boolean advances(Revision previous) throws IOException {
            if (previous == null) return true;
            if (time.isBefore(previous.time) || patch < previous.patch) throw new IOException("版本早于本地");
            if (time.equals(previous.time)) {
                if (!hash.equals(previous.hash) || patch != previous.patch) throw new IOException("相同时间的版本不同");
                return false;
            }
            if (hash.equals(previous.hash)) throw new IOException("版本标识冲突");
            return true;
        }
    }

    static boolean validFile(String path, String hash, long bytes) {
        if (bytes <= 0 || !hash.matches("[0-9a-f]{64}")) return false;
        if (path.equals("snapshot.json")) return bytes <= 16 * 1024 * 1024;
        return bytes <= 2 * 1024 * 1024 && path.equals("icons/" + hash + ".png");
    }
}
