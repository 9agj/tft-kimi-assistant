package com.kimi.tft;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.widget.Toast;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/** Release notices only. Installation stays entirely with the user and Android. */
final class Updates {
    private static final String REPO = "9agj/tft-kimi-assistant";
    private static final AtomicBoolean running = new AtomicBoolean();
    private static final AtomicBoolean checked = new AtomicBoolean();
    static String installed(Context context) {
        try { return context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionName; }
        catch (Exception missing) { return ""; }
    }
    static boolean newer(String candidate, String current) {
        String format = "[0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8}";
        if (!candidate.matches(format) || !current.matches(format)) return false;
        String[] a = candidate.split("\\."), b = current.split("\\.");
        for (int i = 0; i < 3; i++) {
            int d = Integer.parseInt(a[i]) - Integer.parseInt(b[i]);
            if (d != 0) return d > 0;
        }
        return false;
    }
    static void check(Activity host, boolean manual) {
        if (!manual && !checked.compareAndSet(false,true)) return;
        if (!running.compareAndSet(false,true)) {
            if (manual) Toast.makeText(host,"正在检查更新",Toast.LENGTH_SHORT).show();
            return;
        }
        WeakReference<Activity> owner = new WeakReference<>(host);
        new Thread(() -> {
            try {
                byte[] response = Library.fetch("https://api.github.com/repos/"+REPO+"/releases/latest",2*BundleIndex.MB);
                JSONObject release = new JSONObject(new String(response,StandardCharsets.UTF_8));
                String tag = release.getString("tag_name");
                if (release.getBoolean("prerelease") || release.getBoolean("draft") || !tag.matches("standalone-v[0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8}")) throw new IllegalArgumentException();
                deliver(owner.get(),manual,tag.substring("standalone-v".length()));
            } catch (Exception unavailable) { deliver(owner.get(),manual,null); }
            finally { running.set(false); }
        },"release-check").start();
    }
    private static void deliver(Activity a, boolean manual, String version) {
        if (a == null) return;
        a.runOnUiThread(() -> {
            if (a.isFinishing() || a.isDestroyed()) return;
            if (version == null || !newer(version,installed(a))) {
                if (manual) Toast.makeText(a,version == null ? "暂时无法检查更新" : "当前已是最新独立版",Toast.LENGTH_SHORT).show();
                return;
            }
            SharedPreferences prefs = a.getSharedPreferences("kimi-update",Context.MODE_PRIVATE);
            if (!manual && version.equals(prefs.getString("ignoredVersion",""))) return;
            new AlertDialog.Builder(a).setTitle("发现独立版 " + version)
                .setMessage("前往 GitHub 发布页查看更新内容并下载？")
                .setPositiveButton("查看更新",(dialog,id) -> {
                    try { a.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://github.com/"+REPO+"/releases/tag/standalone-v"+version))); }
                    catch (RuntimeException missing) { Toast.makeText(a,"无法打开浏览器",Toast.LENGTH_SHORT).show(); }
                }).setNegativeButton("稍后",null)
                .setNeutralButton("忽略此版",(dialog,id) -> prefs.edit().putString("ignoredVersion",version).apply()).show();
        });
    }
}
