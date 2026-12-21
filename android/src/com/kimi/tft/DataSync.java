package com.kimi.tft;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.kimi.tft.SnapshotEligibility.EligibilityResult;
import com.kimi.tft.SnapshotEligibility.FileFact;
import com.kimi.tft.SnapshotEligibility.Json;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * S19 正式数据同步与读取（T29 N1–N3）。
 *
 * <p>资格先于版本：只有 {@link SnapshotEligibility#evaluate} 判定合格的包才能成为 Selection。
 * 无合格包时业务 {@link #readApi(String)} 返回 null（由 LocalServer 回 404），
 * {@link #status()} 与 {@code /api/manifest.json} 只给可读 runtime，不伪造 version/TFTSet19。
 * 内部不可变 Selection 以单个 volatile 引用原子发布；主窗口与悬浮窗共用同一实例。
 */
public final class DataSync {
    public static final String CLOUD = CloudConfig.BASE;
    private static final String TAG = "KimiSync";
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String SET = "TFTSet19";
    private static final long MAX_MANIFEST = 1024 * 1024;
    private static final long MAX_BUNDLE = 20L * 1024 * 1024;
    private static final long MAX_ENTRY = 20L * 1024 * 1024;
    private static final long MAX_TOTAL = 64L * 1024 * 1024;
    private static final int MAX_API = 32 * 1024 * 1024;
    private static final int MAX_FILES = 500;
    private static final long CHECK_INTERVAL = 15L * 60 * 1000;
    private static final String VERSION_PATTERN = "[A-Za-z0-9-]{1,80}";
    private static final String API_PATH_PATTERN = "api/(comps/)?[A-Za-z0-9_-]+\\.json";
    private static final String[] CORE = {
            "api/seasons.json", "api/lookups.json", "api/comps.json", "api/units.json",
            "api/items.json", "api/augments.json", "api/unitItems.json", "api/meta.json",
    };

    public interface Callback {
        void done(boolean changed, String message);
    }

    private final Context context;
    private final SharedPreferences prefs;
    private final File datasets;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final SyncDiagnostics diagnostics = new SyncDiagnostics();
    private volatile SnapshotSelection.Selection selection;
    private volatile Json bundledManifest;
    private volatile boolean bundledFeedAllowed;
    private volatile boolean loading = true;
    private final List<Runnable> readyListeners = new ArrayList<>();
    private boolean syncing;

    public DataSync(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = context.getSharedPreferences("kimi", Context.MODE_PRIVATE);
        this.datasets = new File(context.getFilesDir(), "datasets");
        // 启动线程只做廉价读取（manifest 解析）；126 条 comps + 15.9MB meta 的资格复算
        // 放到 worker 上做，避免 onCreate 卡死主线程导致 WebView 从未 loadUrl（白屏）。
        this.bundledManifest = parseBundledManifest();
        java.util.List<SnapshotSelection.Candidate> provisional = new java.util.ArrayList<SnapshotSelection.Candidate>();
        provisional.add(new SnapshotSelection.Candidate(SnapshotSelection.Origin.BUNDLED, null, "SNAPSHOT_LOADING"));
        provisional.add(new SnapshotSelection.Candidate(SnapshotSelection.Origin.CACHED, null, "SNAPSHOT_LOADING"));
        this.selection = SnapshotSelection.Selection.none(provisional);
        // 资格计算在 worker 上执行；完成后启动时恢复缓存或选取 APK 内合格快照。
        worker.execute(new Runnable() {
            @Override public void run() { publish(computeSelection()); }
        });
    }

    /** 廉价：只读并解析 APK 内 manifest（不核资格、不读 meta）。 */
    private Json parseBundledManifest() {
        try {
            byte[] raw = readAsset("api/manifest.json");
            if (raw == null) return null;
            Json manifest = SnapshotEligibility.parse(new String(raw, UTF8));
            return manifest.isObj() ? manifest : null;
        } catch (Exception e) {
            Log.w(TAG, "bundled manifest unreadable: " + e.getClass().getName());
            return null;
        }
    }

    /** 在 worker 线程复算资格并选包；任何结束（含异常）都返回一个可发布的选择，不把异常抛给 UI。 */
    private SnapshotSelection.Selection computeSelection() {
        try {
            String expected = null;
            try { expected = prefs.getString("data-version", null); }
            catch (ClassCastException e) { Log.w(TAG, "invalid cached snapshot pointer type"); }
            Loaded bundled = loadBundled();
            SnapshotSelection.CacheFacts cache = null;
            File cachedDir = expected == null ? null : new File(datasets, expected);
            if (cachedDir != null) {
                try {
                    File readyRoot = readyRoot(cachedDir);
                    if (readyRoot.isDirectory()) {
                        Loaded loaded = loadCached(cachedDir);
                        if (loaded != null) {
                            // dirName 用真实目录名（非指针本身），由 choose 核验与 prefs 指针一致。
                            cache = new SnapshotSelection.CacheFacts(cachedDir.getName(), cachedDir, loaded.manifest,
                                    loaded.eligibility);
                        }
                    }
                } catch (IOException e) {
                    Log.w(TAG, "cached snapshot unreadable: " + e.getClass().getName());
                }
            }
            return SnapshotSelection.choose(
                    bundled == null ? null : bundled.manifest,
                    bundled == null ? null : bundled.eligibility, cache, expected);
        } catch (Throwable error) {
            Log.w(TAG, "eligibility compute failed: " + error.getClass().getName());
            return SnapshotSelection.Selection.none(new java.util.ArrayList<SnapshotSelection.Candidate>());
        }
    }

    /** 原子发布同一个完整选择，再解锁加载态；订阅者异常不影响其它订阅者。 */
    private void publish(SnapshotSelection.Selection chosen) {
        java.util.List<Runnable> listeners;
        synchronized (readyListeners) {
            this.selection = chosen;
            this.loading = false;
            listeners = new java.util.ArrayList<Runnable>(readyListeners);
            readyListeners.clear();
        }
        if (!chosen.usable()) Log.w(TAG, "no eligible S19 snapshot: " + SnapshotEligibility.canonical(chosen.runtime()));
        for (Runnable listener : listeners) {
            try { listener.run(); } catch (Throwable ignored) { }
        }
    }

    /** 首次资格计算完成的回调；在 worker 线程触发，调用方自行切主线程。 */
    public void whenReady(Runnable listener) {
        if (listener == null) return;
        synchronized (readyListeners) {
            if (loading) { readyListeners.add(listener); return; }
        }
        listener.run();
    }

    public boolean loading() { return loading; }

    // ------------------------------------------------------------------ 读取

    /** 选中包内业务文档；NONE 或未声明的文件一律 null，不跨包补洞。 */
    public byte[] readApi(String name) {
        SnapshotSelection.Selection current = selection;
        String path = "api/" + name;
        if (current != null && current.usable() && SnapshotEligibility.apiPath(path) && current.declares(path)) {
            try {
                if (current.dir != null) {
                    File root = readyRoot(current.dir);
                    File file = new File(root, path).getCanonicalFile();
                    if (file.getPath().startsWith(root.getPath() + File.separator) && file.isFile()) {
                        return read(file, MAX_API);
                    }
                } else {
                    byte[] data = readAsset(path);
                    if (data != null && sha(data).equals(current.fileShas.get(path))) return data;
                }
            } catch (Exception e) {
                Log.w(TAG, "selected read failed: " + e.getClass().getName());
            }
            return null;
        }
        // 降级读取：仅当「没有任何可用选择」（NONE/未算出）时，才认本包 manifest 申报且 SHA 相符的同一路径。
        // 已选中某包时，未声明的路径一律 null/404，绝不跨包用 APK 旧件补洞（t120-F1）。
        if (loading || !bundledFeedAllowed || (current != null && current.usable())) return null;
        SnapshotEligibility.FileFact declared = declaredFact(bundledManifest, path);
        // §N1 契约要求 path+size+sha256 三项同时相符；缺 size 或不等一律不服务（t120-F6）。
        if (declared != null && SnapshotEligibility.apiPath(path)) {
            byte[] data = readAsset(path);
            if (data != null && declared.size >= 0 && data.length == declared.size && sha(data).equals(declared.sha256)) return data;
        }
        return null;
    }

    private static SnapshotEligibility.FileFact declaredFact(Json manifest, String path) {
        if (manifest == null || !manifest.isObj()) return null;
        Json files = manifest.get("files");
        if (files == null || !files.isArr()) return null;
        for (Json file : files.list()) {
            if (file == null || !file.isObj()) continue;
            Json p = file.get("path");
            Json h = file.get("sha256");
            if (p == null || !p.isStr() || !path.equals(p.str)) continue;
            if (h == null || !h.isStr()) return null;
            long size = -1;
            Json sz = file.get("size");
            if (sz != null && sz.isNum()) size = (long) sz.num;
            else {
                Json b = file.get("bytes");
                if (b != null && b.isNum()) size = (long) b.num;
            }
            return new SnapshotEligibility.FileFact(size, h.str);
        }
        return null;
    }

    /** /api/manifest.json 与桥 getDataStatus 的同一文本：manifest + runtime（含 loading 三态）。 */
    public String status() {
        SnapshotSelection.Selection current = selection;
        Json manifest = current != null && current.available() ? current.manifest : bundledManifest;
        Map<String, Json> runtime = new LinkedHashMap<String, Json>();
        if (loading) {
            runtime.put("available", Json.of(false));
            runtime.put("selected", Json.NULL);
            runtime.put("loading", Json.of(true));
            runtime.put("reason", Json.of("SNAPSHOT_LOADING"));
            runtime.put("display", Json.of("waiting"));
            runtime.put("candidates", Json.array(new java.util.ArrayList<Json>()));
        } else {
            Json base = current == null ? null : current.runtime();
            if (base != null && base.isObj()) runtime.putAll(base.obj);
            runtime.put("loading", Json.of(false));
            // 没有合格选择时仅允许同包校验后的只读内容，不将其标成正式快照。
            boolean eligible = current != null && current.available();
            runtime.put("display", Json.of(eligible ? "verified" : "degraded"));
        }
        if (manifest == null || !manifest.isObj()) return SnapshotEligibility.canonical(Json.object(runtime));
        Map<String, Json> merged = new LinkedHashMap<String, Json>(manifest.obj);
        merged.put("runtime", Json.object(runtime));
        return SnapshotEligibility.canonical(Json.object(merged));
    }

    /** 当前资格 + 同包成员核：主界面/悬浮窗/权限返回/prefs 恢复共用同一门。 */
    public boolean canOpenComp(String compId) {
        return compGateReason(compId) == null;
    }

    /** 返回 null 表示可打开；否则为可直接展示的拒绝原因（不改用户偏好）。 */
    public String compGateReason(String compId) {
        SnapshotSelection.Selection current = selection;
        if (current == null) return "数据尚未初始化，请稍后重试";
        if (compId == null || !CompIds.isValid(compId)) return "阵容 ID 无效";
        if (compId.endsWith("_pbe")) return "PBE 阵容不属于正式 S19 数据";
        if (current.usable()) {
            if (!current.compIds.contains(compId)) return "该阵容不在当前合格快照中";
            return null;
        }
        // 降级展示态只放行本包 manifest 申报、且 comps.json 里
        // 真实存在的阵容；未申报或不在包内的 ID 仍一律拒绝，不跨包补洞。
        if (loading || !bundledFeedAllowed || !bundledCompIds().contains(compId)) return "该阵容不在当前快照中";
        return null;
    }

    /** 本包 api/comps.json 的 compId 集合（只解析一次；读不到时为空集合，gate 会拒绝）。 */
    private volatile java.util.Set<String> bundledCompIdsCache;

    private java.util.Set<String> bundledCompIds() {
        java.util.Set<String> cached = bundledCompIdsCache;
        if (cached != null) return cached;
        synchronized (this) {
            if (bundledCompIdsCache != null) return bundledCompIdsCache;
            java.util.LinkedHashSet<String> ids = new java.util.LinkedHashSet<String>();
            try {
                byte[] raw = readApi("comps.json");
                if (raw != null) {
                    Json doc = SnapshotEligibility.parse(new String(raw, UTF8));
                    Json data = doc == null ? null : doc.get("data");
                    if (data != null && data.isArr()) {
                        for (Json comp : data.list()) {
                            if (comp == null || !comp.isObj()) continue;
                            Json id = comp.get("compId");
                            if (id != null && id.isStr() && CompIds.isValid(id.str)) ids.add(id.str);
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "bundled comps unreadable: " + e.getClass().getName());
            }
            bundledCompIdsCache = ids;
            return ids;
        }
    }

    // ------------------------------------------------------------------ 同步

    public void sync(final boolean manual, final Callback callback) {
        synchronized (this) {
            if (syncing) {
                if (callback != null) callback.done(false, "数据同步正在进行");
                return;
            }
            long last = prefs.getLong("last-check", 0L);
            if (!manual && System.currentTimeMillis() - last < CHECK_INTERVAL) return;
            syncing = true;
        }
        worker.execute(new Runnable() {
            @Override public void run() {
                boolean changed = false;
                String message;
                try {
                    SyncDiagnostics.Outcome outcome = perform();
                    changed = outcome == SyncDiagnostics.Outcome.UPDATED;
                    message = outcome.message;
                } catch (Throwable error) {
                    SnapshotSelection.Selection current = selection;
                    for (String line : diagnostics.log(error).split("\n")) Log.w(TAG, line);
                    message = diagnostics.failureMessage(error, current != null && current.usable());
                } finally {
                    synchronized (DataSync.this) { syncing = false; }
                }
                if (callback != null) callback.done(changed, message);
            }
        });
    }

    private SyncDiagnostics.Outcome perform() throws Exception {
        SnapshotSelection.Selection current = selection;

        diagnostics.at(SyncDiagnostics.Stage.MANIFEST_DOWNLOAD);
        byte[] raw = download(CLOUD + "manifest.json", MAX_MANIFEST);

        diagnostics.at(SyncDiagnostics.Stage.MANIFEST_VALIDATE);
        Json manifest = parseDocument(raw);
        if (!manifest.isObj()) throw new IOException("Invalid data document");
        String version = str(manifest, "version");
        if (!SET.equals(str(manifest, "set"))) throw new IOException("Unsupported set");
        if (version == null || !version.matches(VERSION_PATTERN)) throw new IOException("Invalid version");

        diagnostics.at(SyncDiagnostics.Stage.LOCAL_STATUS);
        // last-check 只是尝试：失败不影响选择，也不迁移 data-version/用户偏好。
        try { prefs.edit().putLong("last-check", System.currentTimeMillis()).commit(); }
        catch (RuntimeException ignored) { }

        Json bundle = manifest.get("bundle");
        String route = str(bundle, "path");
        long size = number(bundle, "size");
        String bundleSha = str(bundle, "sha256");
        if (!("snapshots/" + version + "/data.zip").equals(route)) throw new IOException("Invalid bundle route");
        if (!SnapshotEligibility.integer(bundle == null ? null : bundle.get("size"))
                || size > MAX_BUNDLE) throw new IOException("Oversized bundle");
        if (bundleSha == null || !bundleSha.matches("[a-f0-9]{64}")) throw new IOException("Bundle checksum mismatch");

        diagnostics.at(SyncDiagnostics.Stage.ENTRIES_VALIDATE);
        Map<String, long[]> declared = validateDeclared(manifest);
        // B1：结构/完整条目先验；summary 与已合格 active 完全一致才复用既有资格。
        if (current != null && current.usable() && version.equals(current.version) && current.sameContent(manifest)) {
            return SyncDiagnostics.Outcome.UNCHANGED;
        }

        diagnostics.at(SyncDiagnostics.Stage.BUNDLE_DOWNLOAD);
        byte[] zip = download(CLOUD + route, (int) MAX_BUNDLE);

        diagnostics.at(SyncDiagnostics.Stage.BUNDLE_VALIDATE);
        if (zip.length != size) throw new IOException("Bundle checksum mismatch");
        if (!sha(zip).equals(bundleSha)) throw new IOException("Bundle checksum mismatch");

        diagnostics.at(SyncDiagnostics.Stage.STAGE_PREPARE);
        // B2：暂存根与 datasets 是不相交的物理目录；不从任何合法版本派生待删除目录。
        File stagingRoot = new File(context.getFilesDir(), "snapshot-staging").getCanonicalFile();
        File publishedRoot = datasets.getCanonicalFile();
        if (stagingRoot.equals(publishedRoot)
                || stagingRoot.getPath().startsWith(publishedRoot.getPath() + File.separator)
                || publishedRoot.getPath().startsWith(stagingRoot.getPath() + File.separator)) {
            throw new IOException("Snapshot commit failed");
        }
        if (!stagingRoot.isDirectory() && !stagingRoot.mkdirs()) throw new IOException("Snapshot commit failed");
        File stage = Files.createTempDirectory(stagingRoot.toPath(), "sync-").toFile();

        diagnostics.at(SyncDiagnostics.Stage.BUNDLE_UNPACK);
        unpack(zip, stage, declared, diagnostics);

        diagnostics.at(SyncDiagnostics.Stage.ENTRY_VALIDATE);
        Map<String, Json> documents = new LinkedHashMap<String, Json>();
        Map<String, FileFact> facts = new LinkedHashMap<String, FileFact>();
        long total = 0;
        for (Map.Entry<String, long[]> entry : declared.entrySet()) {
            String path = entry.getKey();
            File file = new File(stage, path);
            if (!file.isFile()) throw new IOException("Incomplete data snapshot");
            byte[] data = read(file, MAX_ENTRY);
            total += data.length;
            if (total > MAX_TOTAL) throw new IOException("Data limit exceeded");
            if (data.length != entry.getValue()[0]) throw new IOException("Data checksum mismatch");
            String fileSha = sha(data);
            if (!fileSha.equals(str(manifestFile(manifest, path), "sha256"))) throw new IOException("Data checksum mismatch");
            Json document = parseDocument(data);
            if (!"api/meta.json".equals(path)) {
                Json success = document.get("success");
                if (success == null || !success.isBool() || !success.bool) throw new IOException("Invalid data document");
            }
            documents.put(path, document);
            facts.put(path, new FileFact(data.length, fileSha));
        }
        if (documents.size() != declared.size()) throw new IOException("Incomplete data snapshot");

        diagnostics.at(SyncDiagnostics.Stage.SNAPSHOT_VALIDATE);
        if (!SET.equals(textAt(documents.get("api/lookups.json"), "data", "_metadata", "set"))) {
            throw new IOException("Lookup set mismatch");
        }
        if (!SET.equals(textAt(documents.get("api/unitItems.json"), "data", "tft_set"))) {
            throw new IOException("Unit item set mismatch");
        }
        Json seasons = documents.get("api/seasons.json");
        Json seasonList = seasons == null ? null : seasons.get("data");
        if (seasonList == null || !seasonList.isArr() || seasonList.list().size() != 1) {
            throw new IOException("Season mismatch");
        }
        Json season = seasonList.list().get(0);
        if (!"S19".equals(str(season, "season")) || !"RANKED_TFT".equals(str(season, "queue"))) {
            throw new IOException("Season mismatch");
        }

        // 完整资格门：actual stage 全部核完才允许版本比较与提交。
        diagnostics.at(SyncDiagnostics.Stage.ELIGIBILITY_VALIDATE);
        EligibilityResult eligibility = SnapshotEligibility.evaluate(manifest, documents, facts);
        if (!eligibility.eligible()) throw new SyncDiagnostics.EligibilityException(eligibility);

        if (current != null && current.usable()) {
            if (version.equals(current.version)) {
                throw new SyncDiagnostics.EligibilityException("VERSION_IDENTITY_CONFLICT",
                        SnapshotEligibility.codes(eligibility.issues));
            }
            if (version.compareTo(current.version) < 0) return SyncDiagnostics.Outcome.LOCAL_NEWER;
        }

        diagnostics.at(SyncDiagnostics.Stage.MANIFEST_WRITE);
        write(new File(stage, "manifest.json"), SnapshotEligibility.canonical(manifest).getBytes(UTF8));

        diagnostics.at(SyncDiagnostics.Stage.SNAPSHOT_COMMIT);
        if (!datasets.isDirectory() && !datasets.mkdirs()) throw new IOException("Snapshot commit failed");
        String dirName = version;
        File ready = new File(datasets, dirName);
        readyRoot(ready);
        if (ready.exists()) {
            if (sameFiles(ready, manifest, facts)) {
                removeStage(stage, stagingRoot);
            } else {
                // 不同内容绝不破坏性覆盖：用新的唯一发布名。
                dirName = version + "+" + bundleSha.substring(0, 8);
                ready = new File(datasets, dirName);
                readyRoot(ready);
                if (ready.exists()) {
                    if (!sameFiles(ready, manifest, facts)) throw new IOException("Snapshot commit failed");
                    removeStage(stage, stagingRoot);
                } else if (!stage.renameTo(ready)) throw new IOException("Snapshot commit failed");
            }
        } else if (!stage.renameTo(ready)) {
            throw new IOException("Snapshot commit failed");
        }

        diagnostics.at(SyncDiagnostics.Stage.POINTER_COMMIT);
        if (!prefs.edit().putString("data-version", dirName).commit()) throw new IOException("Snapshot pointer failed");

        Map<String, String> fileShas = new LinkedHashMap<String, String>();
        for (Map.Entry<String, FileFact> entry : facts.entrySet()) fileShas.put(entry.getKey(), entry.getValue().sha256);
        selection = new SnapshotSelection.Selection(SnapshotSelection.Origin.CACHED, manifest, eligibility,
                eligibility.compIds, version, ready, bundleSha, fileShas,
                new ArrayList<SnapshotSelection.Candidate>());
        loading = false;
        return SyncDiagnostics.Outcome.UPDATED;
    }

    // ------------------------------------------------------------------ 包加载

    private static final class Loaded {
        final Json manifest;
        final EligibilityResult eligibility;

        Loaded(Json manifest, EligibilityResult eligibility) {
            this.manifest = manifest;
            this.eligibility = eligibility;
        }
    }

    private Loaded loadBundled() {
        try {
            byte[] raw = readAsset("api/manifest.json");
            if (raw == null) return null;
            Json manifest = SnapshotEligibility.parse(new String(raw, UTF8));
            // 资格复算在本方法的调用方（worker 线程）上执行，不在主线程；不跳过。
            Map<String, Json> documents = new LinkedHashMap<String, Json>();
            Map<String, FileFact> facts = new LinkedHashMap<String, FileFact>();
            List<String> paths = declaredPaths(manifest);
            paths.add("api/meta.json");
            for (String path : paths) {
                if (documents.containsKey(path)) continue;
                byte[] data = readAsset(path);
                if (data == null) continue;  // 缺文件由 evaluate 的 fileFacts 判据报缺
                documents.put(path, SnapshotEligibility.parse(new String(data, UTF8)));
                facts.put(path, new FileFact(data.length, sha(data)));
            }
            EligibilityResult result = SnapshotEligibility.evaluate(manifest, documents, facts);
            bundledFeedAllowed = "TFTSet19".equals(manifest.stringOf("set")) && "RANKED_TFT".equals(manifest.stringOf("queue"))
                    && documents.keySet().containsAll(paths) && SnapshotEligibility.currentFeed(manifest, documents);
            return new Loaded(manifest, result);
        } catch (Exception e) {
            Log.w(TAG, "bundled manifest unreadable: " + e.getClass().getName());
            return null;
        }
    }

    private Loaded loadCached(File dir) {
        try {
            File root = readyRoot(dir);
            Json manifest = SnapshotEligibility.parse(new String(read(new File(root, "manifest.json"), MAX_MANIFEST), UTF8));
            Map<String, Json> documents = new LinkedHashMap<String, Json>();
            Map<String, FileFact> facts = new LinkedHashMap<String, FileFact>();
            List<String> paths = declaredPaths(manifest);
            paths.add("api/meta.json");
            for (String path : paths) {
                File file = new File(root, path);
                if (!file.isFile()) continue;
                byte[] data = read(file, MAX_API);
                documents.put(path, SnapshotEligibility.parse(new String(data, UTF8)));
                facts.put(path, new FileFact(data.length, sha(data)));
            }
            return new Loaded(manifest, SnapshotEligibility.evaluate(manifest, documents, facts));
        } catch (Exception e) {
            Log.w(TAG, "cached snapshot unreadable: " + e.getClass().getName());
            return null;
        }
    }

    // ------------------------------------------------------------------ 工具

    private static List<String> declaredPaths(Json manifest) {
        List<String> paths = new ArrayList<String>();
        Json files = manifest == null ? null : manifest.get("files");
        if (files == null || !files.isArr()) return paths;
        for (Json file : files.list()) {
            String path = str(file, "path");
            if (path != null) paths.add(path);
        }
        return paths;
    }

    private static Json manifestFile(Json manifest, String path) {
        Json files = manifest.get("files");
        for (Json file : files.list()) if (path.equals(str(file, "path"))) return file;
        return null;
    }

    /** 缓存与提交只接受本实例 datasets 下的直系 ready，不先跟随根链接读取。 */
    private File readyRoot(File dir) throws IOException {
        return readyRoot(datasets, dir);
    }

    private static File readyRoot(File datasets, File dir) throws IOException {
        if (datasets == null || dir == null) throw new IOException("Snapshot commit failed");
        File parent = datasets.getAbsoluteFile();
        File absolute = dir.getAbsoluteFile();
        if (!"datasets".equals(parent.getName()) || !parent.equals(absolute.getParentFile())
                || Files.isSymbolicLink(parent.toPath()) || Files.isSymbolicLink(absolute.toPath())
                || !parent.isDirectory()) {
            throw new IOException("Snapshot commit failed");
        }
        File datasetsRoot = parent.getCanonicalFile();
        File root = absolute.getCanonicalFile();
        if (!root.equals(new File(datasetsRoot, absolute.getName()))
                || !datasetsRoot.equals(root.getParentFile())
                || (absolute.exists() && !absolute.isDirectory())) {
            throw new IOException("Snapshot commit failed");
        }
        return root; // 允许不存在的真实目标供 rename；调用方在读取前另核 isDirectory/文件。
    }

    /** B3：仅复用完整持久化清单相同、实际文件集合与每个 byte/SHA 均相同的 ready。 */
    private static boolean sameFiles(File dir, Json manifest, Map<String, FileFact> facts) {
        try {
            File root = readyRoot(dir.getAbsoluteFile().getParentFile(), dir);
            Json stored = parseDocument(read(new File(root, "manifest.json"), MAX_MANIFEST));
            if (!SnapshotEligibility.equal(stored, manifest)) return false;
            Set<String> actual = new LinkedHashSet<String>();
            collectReadyFiles(root, root, actual);
            Set<String> expected = new LinkedHashSet<String>(facts.keySet());
            expected.add("manifest.json");
            if (!actual.equals(expected)) return false;
            for (Map.Entry<String, FileFact> entry : facts.entrySet()) {
                File file = new File(root, entry.getKey());
                if (!file.isFile() || file.length() != entry.getValue().size) return false;
                if (!sha(read(file, MAX_ENTRY)).equals(entry.getValue().sha256)) return false;
            }
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static void collectReadyFiles(File root, File dir, Set<String> paths) throws IOException {
        File[] children = dir.listFiles();
        if (children == null) throw new IOException("Snapshot commit failed");
        for (File child : children) {
            if (!child.getCanonicalFile().equals(child.getAbsoluteFile())) throw new IOException("Snapshot commit failed");
            if (child.isDirectory()) collectReadyFiles(root, child, paths);
            else if (!child.isFile()
                    || !paths.add(root.toPath().relativize(child.toPath()).toString().replace(File.separatorChar, '/'))) {
                throw new IOException("Snapshot commit failed");
            }
        }
    }

    /**
     * 解包前先按 declared 建立白名单：entry 必须在声明集合内、不重复、路径合法；
     * 流式读取时同时核单条声明大小、单条上限与总上限，全部通过后才写文件；
     * 结束后实际条目集合必须与 declared 完全一致。目录 entry 不是业务文件，跳过。
     */
    static void unpack(byte[] zip, File stage, Map<String, long[]> declared, SyncDiagnostics diagnostics)
            throws IOException {
        Set<String> seen = new LinkedHashSet<String>();
        long total = 0;
        ZipInputStream input = new ZipInputStream(new ByteArrayInputStream(zip));
        try {
            ZipEntry entry;
            while ((entry = input.getNextEntry()) != null) {
                String name = entry.getName();
                if (entry.isDirectory()) continue;
                if (!name.matches(API_PATH_PATTERN)) throw new IOException("Invalid data path");
                long[] expected = declared.get(name);
                if (expected == null || !seen.add(name) || seen.size() > MAX_FILES) {
                    throw new IOException("Unexpected zip entry");
                }
                ByteArrayOutputStream content = new ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                long entryTotal = 0;
                int count;
                while ((count = input.read(buffer)) != -1) {
                    entryTotal += count;
                    total += count;
                    if (entryTotal > expected[0]) throw new IOException("Data checksum mismatch");
                    if (entryTotal > MAX_ENTRY || total > MAX_TOTAL) throw new IOException("Data limit exceeded");
                    content.write(buffer, 0, count);
                }
                if (entryTotal != expected[0]) throw new IOException("Data checksum mismatch");
                diagnostics.at(SyncDiagnostics.Stage.ENTRY_WRITE);
                write(new File(stage, name), content.toByteArray());
                diagnostics.at(SyncDiagnostics.Stage.BUNDLE_UNPACK);
            }
        } finally {
            input.close();
        }
        if (seen.size() != declared.size()) throw new IOException("Incomplete data snapshot");
    }

    /** 清单条目校验（解包前）：数量、路径、重复、单条/总量上限、SHA 形状与核心文档齐全。 */
    static Map<String, long[]> validateDeclared(Json manifest) throws IOException {
        Json files = manifest == null ? null : manifest.get("files");
        if (files == null || !files.isArr() || files.list().size() > MAX_FILES) {
            throw new IOException("Too many data entries");
        }
        Map<String, long[]> declared = new LinkedHashMap<String, long[]>();
        long declaredTotal = 0;
        for (Json file : files.list()) {
            String path = str(file, "path");
            long fileSize = number(file, "size");
            String fileSha = str(file, "sha256");
            if (path == null || !path.matches(API_PATH_PATTERN)) throw new IOException("Invalid data path");
            if (declared.containsKey(path)) throw new IOException("Unexpected zip entry");
            if (!SnapshotEligibility.integer(file.get("size")) || fileSize > MAX_ENTRY) {
                throw new IOException("Data limit exceeded");
            }
            if (fileSha == null || !fileSha.matches("[a-f0-9]{64}")) throw new IOException("Data checksum mismatch");
            declaredTotal += fileSize;
            if (declaredTotal > MAX_TOTAL) throw new IOException("Data limit exceeded");
            declared.put(path, new long[]{fileSize, 0});
        }
        for (String core : CORE) if (!declared.containsKey(core)) throw new IOException("Missing core document");
        return declared;
    }

    /** JSON 语法错误归为校验失败并保留原始 cause；不把任意 IllegalArgumentException 一概归类。 */
    private static Json parseDocument(byte[] raw) throws IOException {
        try {
            return SnapshotEligibility.parse(new String(raw, UTF8));
        } catch (IllegalArgumentException e) {
            throw new IOException("Invalid data document", e);
        }
    }

    private byte[] download(String address, long limit) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            connection.setRequestProperty("Accept", "application/json, application/zip");
            connection.setRequestProperty("User-Agent", "tft-kimi-android/1.0");
            int status = connection.getResponseCode();
            if (status != 200) throw new SyncDiagnostics.HttpStatusException(status);
            return bytes(connection.getInputStream(), (int) limit);
        } finally {
            connection.disconnect();
        }
    }

    public static byte[] bytes(InputStream input, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (out.size() + count > max) throw new IOException("Data limit exceeded");
            out.write(buffer, 0, count);
        }
        return out.toByteArray();
    }

    private byte[] readAsset(String path) {
        try (InputStream input = context.getAssets().open(path)) {
            return bytes(input, MAX_API);
        } catch (IOException e) {
            return null;
        }
    }

    private static byte[] read(File file, long limit) throws IOException {
        long length = file.length();
        if (length <= 0 || length > limit) throw new IOException("Data limit exceeded");
        FileInputStream input = new FileInputStream(file);
        try {
            return bytes(input, (int) limit);
        } finally {
            input.close();
        }
    }

    private static void write(File file, byte[] data) throws IOException {
        File parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("Snapshot commit failed");
        FileOutputStream out = new FileOutputStream(file);
        try {
            out.write(data);
        } finally {
            out.close();
        }
    }

    private static String sha(byte[] data) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(data);
            StringBuilder text = new StringBuilder();
            for (byte value : hash) text.append(String.format("%02x", value));
            return text.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    /** B2：调用者只传本次 createTempDirectory 返回的 stage，不扫描/清理历史暂存或 datasets。 */
    private static void removeStage(File stage, File stagingRoot) throws IOException {
        File owner = stage.getCanonicalFile();
        if (!stagingRoot.getCanonicalFile().equals(owner.getParentFile())) throw new IOException("Snapshot commit failed");
        removeStageTree(owner, owner);
    }

    private static void removeStageTree(File owner, File target) throws IOException {
        File canonical = target.getCanonicalFile();
        if (!canonical.equals(target.getAbsoluteFile())
                || !(canonical.equals(owner) || canonical.getPath().startsWith(owner.getPath() + File.separator))) {
            throw new IOException("Snapshot commit failed");
        }
        if (!target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children == null) throw new IOException("Snapshot commit failed");
            for (File child : children) removeStageTree(owner, child);
        }
        if (!target.delete()) throw new IOException("Snapshot commit failed");
    }

    private static String str(Json value, String key) {
        if (value == null || !value.isObj()) return null;
        Json field = value.get(key);
        return field != null && field.isStr() ? field.str : null;
    }

    private static long number(Json value, String key) {
        if (value == null || !value.isObj()) return 0;
        Json field = value.get(key);
        return field != null && field.isNum() ? (long) field.num : 0;
    }

    private static String textAt(Json value, String... keys) {
        Json current = value;
        for (String key : keys) {
            if (current == null || !current.isObj()) return null;
            current = current.get(key);
        }
        return current != null && current.isStr() ? current.str : null;
    }
}
