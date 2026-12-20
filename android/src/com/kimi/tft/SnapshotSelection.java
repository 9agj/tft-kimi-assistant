package com.kimi.tft;

import com.kimi.tft.SnapshotEligibility.EligibilityResult;
import com.kimi.tft.SnapshotEligibility.Json;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * T29 / s19-live-v1 选择纯核：先资格、再版本排序。
 *
 * <p>无 Android、文件、时钟依赖；缓存 prefs 指针、目录名与 manifest 版本的一致性由调用方
 * 以参数事实传入，本类只做判定与排序，便于在 JVM 上直接运行共同向量与状态机测试。
 */
final class SnapshotSelection {
    private SnapshotSelection() {}

    static final String REASON_NONE = "NO_ELIGIBLE_SNAPSHOT";

    enum Origin {
        NONE("none"),
        BUNDLED("bundled"),
        CACHED("cache");

        final String wire;

        Origin(String wire) {
            this.wire = wire;
        }
    }

    /** 单个候选的来源、版本与不采用原因（NONE 状态下必须可读）。 */
    static final class Candidate {
        final Origin origin;
        final String version;
        final String code;

        Candidate(Origin origin, String version, String code) {
            this.origin = origin;
            this.version = version;
            this.code = code;
        }

        Json toJson() {
            Map<String, Json> out = new LinkedHashMap<String, Json>();
            out.put("origin", Json.of(origin.wire));
            if (version != null) out.put("version", Json.of(version));
            out.put("code", Json.of(code));
            return Json.object(out);
        }
    }

    /** 不可变选择结果；由 DataSync 以单个 volatile 引用发布。 */
    static final class Selection {
        final Origin origin;
        final Json manifest;
        final EligibilityResult eligibility;
        final Set<String> compIds;
        final String version;
        /** 仅 CACHED 有实际目录；BUNDLED 从 assets 读取，NONE 为 null。 */
        final File dir;
        final String bundleSha256;
        final Map<String, String> fileShas;
        final List<Candidate> candidates;

        Selection(Origin origin, Json manifest, EligibilityResult eligibility, Set<String> compIds,
                  String version, File dir, String bundleSha256, Map<String, String> fileShas,
                  List<Candidate> candidates) {
            this.origin = origin;
            this.manifest = manifest;
            this.eligibility = eligibility;
            this.compIds = Collections.unmodifiableSet(new LinkedHashSet<String>(compIds));
            this.version = version;
            this.dir = dir;
            this.bundleSha256 = bundleSha256;
            this.fileShas = Collections.unmodifiableMap(new LinkedHashMap<String, String>(fileShas));
            this.candidates = Collections.unmodifiableList(new ArrayList<Candidate>(candidates));
        }

        /** 只有通过完整资格的选择才可用于读取业务 API。 */
        boolean usable() {
            return available() && eligibility != null && eligibility.eligible();
        }

        boolean declares(String apiPath) {
            return fileShas.containsKey(apiPath);
        }

        /**
         * 同版提前 UNCHANGED 的唯一判据：version、bundle SHA、file triples 与资格声明完全一致；
         * 任一不同都必须走完整下载/解包/资格门，不能仅凭版本号判未变。
         */
        boolean sameContent(Json other) {
            if (other == null || !other.isObj()) return false;
            if (!version.equals(text(other, "version"))) return false;
            if (bundleSha256 == null || !bundleSha256.equals(bundleSha(other))) return false;
            // B1：只比较同一声明身份；清单控制字段变化须回到完整资格门。
            for (String key : new String[]{"set", "season", "queue"}) {
                if (!SnapshotEligibility.equal(manifest.get(key), other.get(key))) return false;
            }
            Map<String, Json> activeFiles = fileTriples(manifest);
            Map<String, Json> incomingFiles = fileTriples(other);
            if (activeFiles == null || incomingFiles == null
                    || !activeFiles.keySet().equals(incomingFiles.keySet())) return false;
            for (String path : activeFiles.keySet()) {
                Json activeFile = activeFiles.get(path);
                Json incomingFile = incomingFiles.get(path);
                if (!SnapshotEligibility.equal(activeFile.get("size"), incomingFile.get("size"))
                        || !text(activeFile, "sha256").equals(text(incomingFile, "sha256"))) return false;
            }
            return SnapshotEligibility.canonical(declaration(manifest))
                    .equals(SnapshotEligibility.canonical(declaration(other)));
        }

        private static Json declaration(Json manifest) {
            return manifest == null ? null : manifest.get("eligibility");
        }

        /** /api/manifest.json 的 runtime 段；NONE 时给可读候选原因，不伪造 set/version。 */
        Json runtime() {
            Map<String, Json> out = new LinkedHashMap<String, Json>();
            out.put("available", Json.of(available()));
            out.put("selected", selected() == null ? Json.NULL : Json.of(selected()));
            out.put("reason", available() ? Json.NULL : Json.of(REASON_NONE));
            if (!available()) {
                List<Json> list = new ArrayList<Json>();
                for (Candidate candidate : candidates) list.add(candidate.toJson());
                out.put("candidates", Json.array(list));
            }
            return Json.object(out);
        }

        boolean available() {
            return origin != Origin.NONE;
        }

        /** runtime.selected 的线上值：bundled | cache；NONE 时为 null。 */
        String selected() {
            return available() ? origin.wire : null;
        }

        static Selection none(List<Candidate> candidates) {
            return new Selection(Origin.NONE, null, null, Collections.<String>emptySet(), null, null, null,
                    Collections.<String, String>emptyMap(), candidates);
        }
    }

    /** 缓存侧事实：prefs 指针由 expectedVersion 传入，这里只带目录名与已加载内容。 */
    static final class CacheFacts {
        final String dirName;
        final File dir;
        final Json manifest;
        final EligibilityResult eligibility;

        CacheFacts(String dirName, File dir, Json manifest, EligibilityResult eligibility) {
            this.dirName = dirName;
            this.dir = dir;
            this.manifest = manifest;
            this.eligibility = eligibility;
        }
    }

    /** 原 SnapshotSelection.isValid 语义逐字保留：set=TFTSet19 且版本为受限字母数字串。 */
    static boolean isValid(String set, String version) {
        return "TFTSet19".equals(set) && version != null && version.matches("[A-Za-z0-9-]{1,80}");
    }

    /**
     * 缓存目录与 manifest 版本一致；同内容重复发布时允许唯一发布名
     * {@code <version>+<bundle sha 前 8 位>}（不同内容不覆盖旧目录）。
     */
    static boolean cacheDirMatches(String dirName, String version, String bundleSha) {
        if (dirName == null || version == null) return false;
        if (dirName.equals(version)) return true;
        return bundleSha != null && bundleSha.length() >= 8
                && dirName.equals(version + "+" + bundleSha.substring(0, 8));
    }

    /**
     * 先资格再排序：
     * <ul>
     *   <li>只有通过完整资格（evaluate 为 eligible）且 set/version 合法的包才参加；</li>
     *   <li>缓存还须 prefs 指针、目录名与 manifest 版本一致；</li>
     *   <li>两边合格且同版时缓存优先（避免重复下载）；否则较新版本胜；</li>
     *   <li>较新的 PBE/unknown 包不参加排序，两边都不合格为 NONE 并保留候选原因。</li>
     * </ul>
     */
    static Selection choose(Json bundledManifest, EligibilityResult bundled, CacheFacts cached,
                            String expectedVersion) {
        List<Candidate> candidates = new ArrayList<Candidate>();

        String bundledVersion = text(bundledManifest, "version");
        String bundledSet = text(bundledManifest, "set");
        boolean bundledQualified = bundled != null && bundled.eligible() && isValid(bundledSet, bundledVersion);
        candidates.add(new Candidate(Origin.BUNDLED, bundledVersion,
                bundledQualified ? "ELIGIBLE" : reason(bundled, isValid(bundledSet, bundledVersion))));

        String cachedVersion = null;
        boolean cachedQualified = false;
        String cachedCode = "NO_CACHE";
        if (cached != null) {
            cachedVersion = text(cached.manifest, "version");
            String cachedSet = text(cached.manifest, "set");
            boolean identity = isValid(cachedSet, cachedVersion);
            // 重启一致性：prefs 指针就是真实目录名，必须与缓存目录名一致；
            // 目录名再按 manifest.version 与 bundle SHA 后缀校验（标准目录或唯一发布名）。
            boolean aligned = identity && expectedVersion != null && expectedVersion.equals(cached.dirName)
                    && cacheDirMatches(cached.dirName, cachedVersion, bundleSha(cached.manifest));
            cachedQualified = cached.eligibility != null && cached.eligibility.eligible() && aligned;
            cachedCode = cachedQualified ? "ELIGIBLE" : reason(cached.eligibility, identity ? aligned : false);
        }
        candidates.add(new Candidate(Origin.CACHED, cachedVersion, cachedCode));

        if (!bundledQualified && !cachedQualified) return Selection.none(candidates);
        if (bundledQualified && cachedQualified) {
            if (cachedVersion.equals(bundledVersion)) {
                return new Selection(Origin.CACHED, cached.manifest, cached.eligibility, cached.eligibility.compIds,
                        cachedVersion, cached.dir, bundleSha(cached.manifest), fileShas(cached.manifest), candidates);
            }
            return cachedVersion.compareTo(bundledVersion) > 0
                    ? new Selection(Origin.CACHED, cached.manifest, cached.eligibility, cached.eligibility.compIds,
                            cachedVersion, cached.dir, bundleSha(cached.manifest), fileShas(cached.manifest), candidates)
                    : new Selection(Origin.BUNDLED, bundledManifest, bundled, bundled.compIds, bundledVersion,
                            null, bundleSha(bundledManifest), fileShas(bundledManifest), candidates);
        }
        if (cachedQualified) {
            return new Selection(Origin.CACHED, cached.manifest, cached.eligibility, cached.eligibility.compIds,
                    cachedVersion, cached.dir, bundleSha(cached.manifest), fileShas(cached.manifest), candidates);
        }
        return new Selection(Origin.BUNDLED, bundledManifest, bundled, bundled.compIds, bundledVersion,
                null, bundleSha(bundledManifest), fileShas(bundledManifest), candidates);
    }

    private static String reason(EligibilityResult result, boolean identityOk) {
        if (result == null) return "NO_MANIFEST";
        if (!result.eligible()) return result.firstCode() == null ? "NOT_ELIGIBLE" : result.firstCode();
        return identityOk ? "ELIGIBLE" : "INVALID_IDENTITY";
    }

    private static String text(Json value, String key) {
        if (value == null || !value.isObj()) return null;
        Json field = value.get(key);
        return field != null && field.isStr() ? field.str : null;
    }

    /** B1：不让重复路径折叠为 Map 后冒充完整集合；保留并比较声明字节数。 */
    private static Map<String, Json> fileTriples(Json manifest) {
        Json files = manifest == null ? null : manifest.get("files");
        if (files == null || !files.isArr() || files.list().isEmpty()) return null;
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        for (Json file : files.list()) {
            String path = text(file, "path");
            String sha = text(file, "sha256");
            if (file == null || !file.isObj() || !SnapshotEligibility.apiPath(path)
                    || !SnapshotEligibility.integer(file.get("size"))
                    || sha == null || !sha.matches("[a-f0-9]{64}") || out.containsKey(path)) return null;
            out.put(path, file);
        }
        return out;
    }

    private static Map<String, String> fileShas(Json manifest) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        if (manifest == null || !manifest.isObj()) return out;
        Json files = manifest.get("files");
        if (files == null || !files.isArr()) return out;
        for (Json file : files.list()) {
            String path = text(file, "path");
            String sha = text(file, "sha256");
            if (path != null && sha != null) out.put(path, sha);
        }
        return out;
    }

    private static String bundleSha(Json manifest) {
        if (manifest == null || !manifest.isObj()) return null;
        Json bundle = manifest.get("bundle");
        return bundle == null ? null : text(bundle, "sha256");
    }
}
