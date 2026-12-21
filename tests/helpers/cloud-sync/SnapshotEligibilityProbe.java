package com.kimi.tft;

import com.kimi.tft.SnapshotEligibility.EligibilityResult;
import com.kimi.tft.SnapshotEligibility.FileFact;
import com.kimi.tft.SnapshotEligibility.Issue;
import com.kimi.tft.SnapshotEligibility.Json;

import java.io.File;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * t35 定向测试驱动：只做 JSON 数据翻译与调用，不另写资格/选择算法替身。
 *
 * <p>模式：
 * <ul>
 *   <li>{@code vectors <file>}：逐条运行 shared 共同向量（含 12 个 mutation），输出 state/patchLabel/codes；</li>
 *   <li>{@code package <file>}：运行实际 SnapshotEligibility.evaluate，输出 status/coverage/codes；</li>
 *   <li>{@code selection <file>}：运行实际 SnapshotSelection.choose 状态机场景。</li>
 *   <li>{@code entries <file>}：运行实际 DataSync.validateDeclared 清单条目校验；</li>
 *   <li>{@code unpack <file>}：运行实际 DataSync.unpack 解包门（zip 由测试生成）。</li>
 * </ul>
 */
public final class SnapshotEligibilityProbe {
    private SnapshotEligibilityProbe() {}

    public static void main(String[] args) throws Exception {
        if (args.length < 2) throw new IllegalArgumentException("usage: <vectors|package|selection|entries|unpack> <json-file>");
        String mode = args[0];
        Json out;
        boolean startup = "runtime-startup".equals(mode) || "runtime-invalid-pointer".equals(mode);
        if (startup) out = runtimeStartup(new File(args[1]), "runtime-invalid-pointer".equals(mode));
        else {
        String text = new String(Files.readAllBytes(Paths.get(args[1])), StandardCharsets.UTF_8);
        Json input = SnapshotEligibility.parse(text);
        if ("assess".equals(mode)) out = SnapshotEligibility.assessSourceEligibility(input);
        else if ("feed".equals(mode)) {
            java.util.List<Json> rows = new java.util.ArrayList<Json>();
            for (Json row : input.list()) rows.add(Json.of(SnapshotEligibility.feedConflict(row, false)));
            out = Json.array(rows);
        }
        else if ("vectors".equals(mode)) out = vectors(input);
        else if ("package".equals(mode)) out = packageCase(input);
        else if ("selection".equals(mode)) out = selection(input);
        else if ("entries".equals(mode)) out = entries(input);
        else if ("unpack".equals(mode)) out = unpack(input);
        else throw new IllegalArgumentException("unknown mode " + mode);
        }
        PrintWriter writer = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8));
        writer.print(SnapshotEligibility.canonical(out));
        writer.println();
        writer.flush();
        if (startup) System.exit(0);
    }

    // ------------------------------------------------------------------ vectors

    private static Json runtimeStartup(File assets, boolean invalidPointer) throws Exception {
        File files = Files.createTempDirectory("snapshot-startup-").toFile();
        try {
            android.content.Context context = new android.content.Context(assets, files);
            if (invalidPointer) context.getSharedPreferences("kimi", 0).edit().putLong("data-version", 1L).commit();
            DataSync sync = new DataSync(context);
            if (!android.content.res.AssetManager.awaitMetaOpen(10)) throw new IllegalStateException("qualification did not reach meta asset");
            boolean loadingDuringQualification = sync.loading();
            final java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(1);
            sync.whenReady(new Runnable() { @Override public void run() { ready.countDown(); } });
            android.content.res.AssetManager.releaseMeta();
            if (!ready.await(60, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("startup qualification timed out");
            Json status = SnapshotEligibility.parse(sync.status());
            Map<String, Json> result = new LinkedHashMap<String, Json>();
            result.put("loadingDuringQualification", Json.of(loadingDuringQualification));
            result.put("loadingAfterQualification", Json.of(sync.loading()));
            result.put("runtime", status.get("runtime"));
            result.put("servesLookups", Json.of(sync.readApi("lookups.json") != null));
            return Json.object(result);
        } finally {
            Files.deleteIfExists(files.toPath());
        }
    }

    private static Json vectors(Json root) {
        List<Json> cases = root.get("cases").list();
        Map<String, Json> computed = new LinkedHashMap<String, Json>();
        List<Json> sources = new ArrayList<Json>();
        for (Json c : cases) {
            if (c.get("input") == null) continue;
            Json result = SnapshotEligibility.assessSourceEligibility(withRelated(c, computed));
            computed.put(c.stringOf("id"), result);
            Map<String, Json> row = new LinkedHashMap<String, Json>();
            row.put("id", c.get("id"));
            row.put("state", result.get("state"));
            row.put("patchLabel", Json.of(SnapshotEligibility.formatPatchLabel(result.get("patchInfo"))));
            row.put("codes", strings(SnapshotEligibility.codes(issues(result))));
            sources.add(Json.object(row));
        }
        List<Json> mutations = new ArrayList<Json>();
        for (Json c : cases) {
            Json mutation = c.get("mutation");
            if (mutation == null) continue;
            Json parent = computed.get(mutation.stringOf("parent"));
            Json parentInput = inputFor(cases, mutation.stringOf("parent"), computed);
            Json result = SnapshotEligibility.assessSourceEligibility(applyMutation(parentInput, mutation));
            Map<String, Json> row = new LinkedHashMap<String, Json>();
            row.put("id", c.get("id"));
            row.put("state", result.get("state"));
            row.put("codes", strings(SnapshotEligibility.codes(issues(result))));
            mutations.add(Json.object(row));
            if (parent == null) throw new IllegalStateException("mutation parent not computed: " + c.stringOf("id"));
        }
        List<Json> patches = new ArrayList<Json>();
        Json patchCases = root.get("patchCases");
        if (patchCases != null) {
            for (Json c : patchCases.list()) {
                Map<String, Json> row = new LinkedHashMap<String, Json>();
                row.put("label", c.get("label"));
                row.put("actual", Json.of(SnapshotEligibility.formatPatchLabel(c)));
                patches.add(Json.object(row));
            }
        }
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        out.put("sources", Json.array(sources));
        out.put("mutations", Json.array(mutations));
        out.put("patches", Json.array(patches));
        return Json.object(out);
    }

    private static Json inputFor(List<Json> cases, String id, Map<String, Json> computed) {
        for (Json c : cases) {
            if (id.equals(c.stringOf("id"))) return withRelated(c, computed);
        }
        throw new IllegalArgumentException("missing case " + id);
    }

    private static Json withRelated(Json c, Map<String, Json> computed) {
        Json input = c.get("input");
        Map<String, Json> copy = new LinkedHashMap<String, Json>(input.obj);
        Map<String, Json> related = new LinkedHashMap<String, Json>();
        Json ids = c.get("relatedCaseIds");
        if (ids != null && ids.isArr()) {
            for (Json id : ids.list()) {
                String key = id.string();
                if (computed.containsKey(key)) related.put(key, computed.get(key));
            }
        }
        copy.put("relatedSources", Json.object(related));
        return Json.object(copy);
    }

    private static Json applyMutation(Json input, Json mutation) {
        List<Json> captures = new ArrayList<Json>(input.get("captures").list());
        Json capture = captures.get(0);
        if (mutation.get("request") != null) {
            capture = mutateRequest(capture, mutation.get("request"));
        } else {
            String pointer = mutation.stringOf("pointer");
            Map<String, Json> observed = new LinkedHashMap<String, Json>(capture.get("observed").obj);
            Json value = mutation.get("value");
            observed.put(pointer, value == null ? Json.NULL : value);
            capture = with(capture, "observed", Json.object(observed));
        }
        captures.set(0, capture);
        return with(input, "captures", Json.array(captures));
    }

    /** 与 JS 驱动一致：URL query 同步改写，identity 取解码后的全部 query 参数。 */
    private static Json mutateRequest(Json capture, Json params) {
        Json request = capture.get("request");
        String url = request.stringOf("url");
        int q = url.indexOf('?');
        String base = q < 0 ? url : url.substring(0, q);
        Map<String, String> query = new LinkedHashMap<String, String>();
        if (q >= 0) {
            for (String pair : url.substring(q + 1).split("&")) {
                if (pair.isEmpty()) continue;
                int eq = pair.indexOf('=');
                query.put(decode(eq < 0 ? pair : pair.substring(0, eq)),
                        decode(eq < 0 ? "" : pair.substring(eq + 1)));
            }
        }
        for (Map.Entry<String, Json> entry : params.obj.entrySet()) {
            Json value = entry.getValue();
            query.put(entry.getKey(), value.isStr() ? value.str : SnapshotEligibility.canonical(value));
        }
        StringBuilder next = new StringBuilder(base);
        boolean first = true;
        Map<String, Json> identity = new LinkedHashMap<String, Json>();
        for (Map.Entry<String, String> entry : query.entrySet()) {
            next.append(first ? '?' : '&').append(encode(entry.getKey())).append('=').append(encode(entry.getValue()));
            first = false;
            identity.put(entry.getKey(), Json.of(entry.getValue()));
        }
        Json updated = with(request, "url", Json.of(next.toString()));
        updated = with(updated, "identity", Json.object(identity));
        return with(capture, "request", updated);
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    private static String encode(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return value;
        }
    }

    // ------------------------------------------------------------------ package

    private static Json packageCase(Json input) {
        Json manifest = input.get("manifest");
        Map<String, Json> documents = new LinkedHashMap<String, Json>();
        Json docs = input.get("documents");
        if (docs != null && docs.isObj()) {
            for (Map.Entry<String, Json> entry : docs.obj.entrySet()) documents.put(entry.getKey(), entry.getValue());
        }
        Map<String, FileFact> fileFacts = new LinkedHashMap<String, FileFact>();
        Json facts = input.get("fileFacts");
        if (facts != null && facts.isObj()) {
            for (Map.Entry<String, Json> entry : facts.obj.entrySet()) {
                Json fact = entry.getValue();
                Json size = fact.get("size");
                fileFacts.put(entry.getKey(), new FileFact(
                        size != null && size.isNum() ? (long) size.num : -1L, fact.stringOf("sha256")));
            }
        }
        EligibilityResult result = SnapshotEligibility.evaluate(manifest, documents, fileFacts);
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        out.put("status", Json.of(result.status));
        out.put("coverage", Json.of(result.coverage));
        out.put("codes", strings(SnapshotEligibility.codes(result.issues)));
        List<Json> rows = new ArrayList<Json>();
        for (Issue issue : result.issues) rows.add(issue.toJson());
        out.put("issues", Json.array(rows));
        return Json.object(out);
    }

    // ------------------------------------------------------------------ selection

    private static Json selection(Json root) {
        List<Json> rows = new ArrayList<Json>();
        for (Json scenario : root.list()) {
            Json bundled = scenario.get("bundled");
            Json cached = scenario.get("cached");
            SnapshotSelection.CacheFacts cacheFacts = null;
            if (cached != null && !cached.isNull()) {
                cacheFacts = new SnapshotSelection.CacheFacts(cached.stringOf("dirName"), null,
                        manifestStub(cached), resultStub(cached));
            }
            SnapshotSelection.Selection selection = SnapshotSelection.choose(
                    manifestStub(bundled), resultStub(bundled), cacheFacts, scenario.stringOf("expectedVersion"));
            Map<String, Json> row = new LinkedHashMap<String, Json>();
            row.put("name", scenario.get("name"));
            row.put("origin", Json.of(selection.origin.wire));
            row.put("version", Json.of(selection.version));
            row.put("selected", Json.of(selection.selected()));
            List<Json> candidates = new ArrayList<Json>();
            for (SnapshotSelection.Candidate candidate : selection.candidates) candidates.add(candidate.toJson());
            row.put("candidates", Json.array(candidates));
            rows.add(Json.object(row));
        }
        return Json.array(rows);
    }

    private static Json manifestStub(Json facts) {
        Map<String, Json> manifest = new LinkedHashMap<String, Json>();
        manifest.put("set", facts.get("set") == null ? Json.of("TFTSet19") : facts.get("set"));
        manifest.put("version", facts.get("version") == null ? Json.NULL : facts.get("version"));
        Map<String, Json> bundle = new LinkedHashMap<String, Json>();
        Json sha = facts.get("bundleSha");
        bundle.put("sha256", sha == null ? Json.NULL : sha);
        manifest.put("bundle", Json.object(bundle));
        return Json.object(manifest);
    }

    private static EligibilityResult resultStub(Json facts) {
        if (facts == null || facts.isNull()) return null;
        boolean eligible = facts.get("eligible") != null && facts.get("eligible").isBool()
                && facts.get("eligible").bool;
        List<Issue> issues = new ArrayList<Issue>();
        Set<String> compIds = new LinkedHashSet<String>();
        Json comps = facts.get("compIds");
        if (comps != null && comps.isArr()) for (Json id : comps.list()) compIds.add(id.string());
        if (eligible) return new EligibilityResult("eligible", "complete", issues, Json.object(), Json.object(), compIds);
        String code = facts.stringOf("code");
        issues.add(new Issue(code == null ? "SOURCE_UNKNOWN" : code, "/package", null, null));
        return new EligibilityResult("ineligible", "partial", issues, Json.object(), Json.object(), compIds);
    }

    // ------------------------------------------------------------------ entries / unpack

    private static Json entries(Json input) {
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        try {
            Map<String, long[]> declared = DataSync.validateDeclared(input.get("manifest"));
            List<Json> paths = new ArrayList<Json>();
            for (String path : declared.keySet()) paths.add(Json.of(path));
            out.put("ok", Json.of(true));
            out.put("paths", Json.array(paths));
        } catch (IOException e) {
            out.put("ok", Json.of(false));
            out.put("code", Json.of(String.valueOf(e.getMessage())));
        }
        return Json.object(out);
    }

    private static Json unpack(Json input) throws IOException {
        byte[] zip = Base64.getDecoder().decode(input.stringOf("zipBase64"));
        Map<String, long[]> declared = new LinkedHashMap<String, long[]>();
        Json decl = input.get("declared");
        for (Map.Entry<String, Json> entry : decl.obj.entrySet()) {
            declared.put(entry.getKey(), new long[]{(long) entry.getValue().num});
        }
        File stage = Files.createTempDirectory("t56-unpack-").toFile();
        Json block = input.get("blockPath");
        if (block != null && block.isStr()) {
            File blocked = new File(stage, block.str);
            File parent = blocked.getParentFile();
            if (parent != null) parent.mkdirs();
            Files.write(blocked.toPath(), new byte[]{0});
        }
        SyncDiagnostics diagnostics = new SyncDiagnostics();
        diagnostics.at(SyncDiagnostics.Stage.BUNDLE_UNPACK);
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        try {
            DataSync.unpack(zip, stage, declared, diagnostics);
            List<Json> files = new ArrayList<Json>();
            collect(stage, stage, files);
            out.put("ok", Json.of(true));
            out.put("files", Json.array(files));
        } catch (IOException e) {
            out.put("ok", Json.of(false));
            out.put("code", Json.of(String.valueOf(e.getMessage())));
            out.put("stage", Json.of(diagnostics.stage().name()));
            out.put("message", Json.of(diagnostics.failureMessage(e)));
        }
        return Json.object(out);
    }

    private static void collect(File root, File dir, List<Json> out) {
        File[] children = dir.listFiles();
        if (children == null) return;
        java.util.Arrays.sort(children);
        for (File child : children) {
            if (child.isDirectory()) collect(root, child, out);
            else out.add(Json.of(root.toPath().relativize(child.toPath()).toString().replace('\\', '/')));
        }
    }

    // ------------------------------------------------------------------ helpers

    private static List<Issue> issues(Json result) {
        List<Issue> out = new ArrayList<Issue>();
        Json rows = result.get("issues");
        if (rows == null || !rows.isArr()) return out;
        for (Json row : rows.list()) {
            out.add(new Issue(row.stringOf("code"), row.stringOf("path"), row.stringOf("recordId"),
                    row.stringOf("sourceId")));
        }
        return out;
    }

    private static Json strings(List<String> values) {
        List<Json> out = new ArrayList<Json>();
        for (String value : values) out.add(Json.of(value));
        return Json.array(out);
    }

    private static Json with(Json object, String key, Json value) {
        Map<String, Json> copy = new LinkedHashMap<String, Json>(object.obj);
        copy.put(key, value);
        return Json.object(copy);
    }

    private static Json emptyArray() {
        return Json.array(Collections.<Json>emptyList());
    }
}
