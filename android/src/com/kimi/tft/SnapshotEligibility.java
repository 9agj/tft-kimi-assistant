package com.kimi.tft;

import java.net.URI;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * T29 / s19-live-crosscheck-v2 资格纯核：无 Android、文件、网络、哈希或时钟依赖。
 * 与 shared/snapshot-eligibility.mjs 同 schema、同固定规则、同 predicate 与 issues；
 * SHA/size facts 与身份投影必须由适配器用同一份字节产生。
 */
final class SnapshotEligibility {
    static final String POLICY = "s19-live-crosscheck-v2";

    private SnapshotEligibility() {}

    private static final ThreadLocal<IdentityHashMap<Json, Map<String, List<Json>>>> SOURCE_CACHE =
            new ThreadLocal<IdentityHashMap<Json, Map<String, List<Json>>>>() {
                @Override protected IdentityHashMap<Json, Map<String, List<Json>>> initialValue() { return new IdentityHashMap<Json, Map<String, List<Json>>>(); }
            };
    private static final ThreadLocal<Boolean> SOURCE_CACHE_ACTIVE = new ThreadLocal<Boolean>() {
        @Override protected Boolean initialValue() { return Boolean.FALSE; }
    };
    private static final ThreadLocal<Map<String, Boolean>> ALLOWED_POINTER_CACHE = new ThreadLocal<Map<String, Boolean>>() {
        @Override protected Map<String, Boolean> initialValue() { return new HashMap<String, Boolean>(); }
    };
    private static final ThreadLocal<IdentityHashMap<Json, IdentityHashMap<Json, IdentityHashMap<Json, Json>>>> XCHECK_CACHE =
            new ThreadLocal<IdentityHashMap<Json, IdentityHashMap<Json, IdentityHashMap<Json, Json>>>>() {
                @Override protected IdentityHashMap<Json, IdentityHashMap<Json, IdentityHashMap<Json, Json>>> initialValue() {
                    return new IdentityHashMap<Json, IdentityHashMap<Json, IdentityHashMap<Json, Json>>>();
                }
            };

    static final Map<String, String> SOURCE_RULES;

    static {
        Map<String, String> rules = new LinkedHashMap<String, String>();
        rules.put("lookup", "lookup-crosscheck-v1");
        rules.put("metatft-pool", "metatft-pool-1100-v1");
        rules.put("metatft-stats", "metatft-stats-1100-v1");
        rules.put("metatft-catalog", "metatft-catalog-unproven-v1");
        rules.put("metatft-units", "metatft-units-1100-v1");
        rules.put("metatft-items", "metatft-items-1100-v1");
        rules.put("metatft-detail", "metatft-detail-1100-v1");
        rules.put("metatft-ranking", "metatft-ranking-1100-v1");
        rules.put("opgg-stats", "opgg-stats-ranked-all-v1");
        rules.put("opgg-detail", "opgg-detail-generation-v1");
        rules.put("opgg-build-up", "opgg-build-up-generation-v1");
        rules.put("opgg-recommended", "opgg-recommended-unproven-v1");
        rules.put("datatft-list", "datatft-list-unproven-v1");
        rules.put("datatft-guide", "datatft-guide-unproven-v1");
        rules.put("datatft-positions", "datatft-positions-unproven-v1");
        rules.put("datatft-tips", "datatft-tips-unproven-v1");
        SOURCE_RULES = Collections.unmodifiableMap(rules);
    }

    private static final List<String> FAMILY_ORDER = Arrays.asList(
            "lookup", "metatft-pool", "metatft-stats", "metatft-catalog", "metatft-units",
            "metatft-items", "metatft-ranking", "opgg-stats", "opgg-detail", "opgg-build-up",
            "metatft-detail", "opgg-recommended", "datatft-list", "datatft-guide", "datatft-positions", "datatft-tips");

    private static final List<String> CORE = Arrays.asList(
            "api/seasons.json", "api/lookups.json", "api/comps.json", "api/units.json",
            "api/items.json", "api/augments.json", "api/unitItems.json", "api/meta.json");

    private static final List<String> FIXED;

    static {
        List<String> fixed = new ArrayList<String>(CORE);
        fixed.add("api/augmentRanking.json");
        fixed.add("api/opgg.json");
        fixed.add("api/datatft.json");
        FIXED = Collections.unmodifiableList(fixed);
    }

    private static final Pattern HEX = Pattern.compile("^[a-f0-9]{64}$");
    private static final Pattern ID = Pattern.compile("^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$");
    private static final Pattern CAPTURED_AT = Pattern.compile(
            "^\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])T(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)$");
    private static final Pattern POINTER_SHAPE = Pattern.compile("^/(?:[^~]|~[01])+$");
    private static final Pattern PATCH_VALUE = Pattern.compile("^(19\\.\\d+)([abc])?$");
    private static final Pattern PATCH_BASE = Pattern.compile("^19\\.\\d+$");
    private static final Pattern PBE_VALUE = Pattern.compile("(?:^|[._/-])pbe(?:$|[._/-])", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE_HOST = Pattern.compile(
            "^(localhost|127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.|\\[)", Pattern.CASE_INSENSITIVE);
    private static final Pattern SENSITIVE_QUERY = Pattern.compile(
            "token|secret|pass(?:word)|cookie|authorization|signature|proxy|api.?key", Pattern.CASE_INSENSITIVE);
    private static final Pattern RELEASE_MAJOR = Pattern.compile("^(?:rls-)?(\\d+)\\.");
    private static final Pattern COMP_MAJOR = Pattern.compile("^comp_(\\d+)_");
    private static final Pattern API_COMP_DETAIL = Pattern.compile("^api/comps/[a-zA-Z0-9_-]+\\.json$");
    private static final Pattern COMP_ID = Pattern.compile("^comp_19_\\d+_\\d+_ranked$");
    private static final Pattern COMP_LEGACY = Pattern.compile("^comp_19_(\\d+)_(\\d+)_ranked$");
    private static final Pattern COMP_PBE = Pattern.compile("_pbe$", Pattern.CASE_INSENSITIVE);
    private static final Pattern OPGG_COMP_ID = Pattern.compile(
            "^opgg_19_(?:recommended_[1-9][0-9]*|stats_[a-f0-9]{32})$");
    private static final Pattern DATATFT_COMP_ID = Pattern.compile("^datatft_[a-zA-Z0-9_-]+$");
    private static final Pattern DECK_ID = Pattern.compile("^[a-f0-9]{32}$");
    private static final Pattern RESOLVED_CHILD = Pattern.compile("^/resolved_patch/(patch|b_patch_version)$");
    private static final Pattern POPULATION_TIER = Pattern.compile("^/metadata/(generation|active)/population/tiers/\\d+$");
    private static final Pattern METATFT_RESULT_IDS = Pattern.compile(
            "^/(?:results/\\d+/(?:cluster|unit|itemName)|results/cluster|content/content/tierList/\\d+/content/\\d+/id|results/itemNames/\\d+/(?:itemNames|units/\\d+/units))$");
    private static final Pattern METATFT_RESULT_CLUSTER = Pattern.compile("^/results/\\d+/cluster$");
    private static final Pattern METATFT_RESULT_UNIT = Pattern.compile("^/results/(?:0|[1-9]\\d*)/unit$");
    private static final Pattern METATFT_RESULT_ITEM = Pattern.compile("^/results/(?:0|[1-9]\\d*)/itemName$");
    private static final Pattern METATFT_TIER_ID = Pattern.compile("^/content/content/tierList/(?:0|[1-9]\\d*)/content/(?:0|[1-9]\\d*)/id$");
    private static final Pattern UNIT_ITEM_NAME = Pattern.compile("^/results/itemNames/\\d+/itemNames$");
    private static final Pattern UNIT_ITEM_UNIT = Pattern.compile("^/results/itemNames/\\d+/units/\\d+/units$");
    private static final Pattern OPGG_LIST_ID = Pattern.compile("^/data/\\d+/id$");
    private static final Pattern OPGG_PATH = Pattern.compile("^/api/v4/decks(?:/([a-f0-9]{32})(/statistics/build-up)?)?$");
    private static final Pattern META_LOOKUP_POINTER = Pattern.compile(
            "^/_metadata/(?:set|patch|release|manifest|coreHash|seededFrom)$");
    private static final Pattern META_POINTER = Pattern.compile(
            "^/(?:tft_set|queue_id|cluster_id|resolved_patch|patch|tier_list_set|rankingSet)$");
    private static final Pattern META_RESULT_POINTER = Pattern.compile("^/results/data/(?:tft_set|cluster_id)$");
    private static final Pattern META_CLUSTER_POINTER = Pattern.compile("^/results/data/cluster_details/\\d+/Cluster$");
    private static final Pattern OPGG_POINTER = Pattern.compile(
            "^/metadata/(?:generation|active)(?:/(?:set|patch|artifactVersion|runId|revision|archived|population(?:/(?:scope|tiers|phase))?))?$");
    private static final Pattern OPGG_DATA_POINTER = Pattern.compile("^/data(?:/\\d+)?/id$");
    private static final Pattern OPGG_TOP_POINTER = Pattern.compile(
            "^/(?:set|patch|revision|channel|deckId|population|generation|active)$");
    private static final Pattern DATATFT_POINTER = Pattern.compile("^/(?:season|version|patch|queue|channel|id|revision)$");
    private static final Pattern REQUEST_POINTER = Pattern.compile("^/request/(?:url|identity)$");
    private static final Pattern RELATED_POINTER = Pattern.compile("^/relatedSources(?:/[A-Za-z0-9_.:-]+)?$");

    // ------------------------------------------------------------------ JSON 值模型

    enum Kind { NULL, BOOL, NUM, STR, ARR, OBJ }

    static final class Json {
        final Kind kind;
        final boolean bool;
        final double num;
        final String str;
        final List<Json> arr;
        final Map<String, Json> obj;

        private Json(Kind kind, boolean bool, double num, String str, List<Json> arr, Map<String, Json> obj) {
            this.kind = kind;
            this.bool = bool;
            this.num = num;
            this.str = str;
            this.arr = arr;
            this.obj = obj;
        }

        static final Json NULL = new Json(Kind.NULL, false, 0, null, null, null);
        static final Json TRUE = new Json(Kind.BOOL, true, 0, null, null, null);
        static final Json FALSE = new Json(Kind.BOOL, false, 0, null, null, null);

        static Json of(String value) { return value == null ? NULL : new Json(Kind.STR, false, 0, value, null, null); }
        static Json of(double value) { return new Json(Kind.NUM, false, value, null, null, null); }
        static Json of(long value) { return of((double) value); }
        static Json of(boolean value) { return value ? TRUE : FALSE; }
        static Json array(List<Json> items) {
            return new Json(Kind.ARR, false, 0, null, Collections.unmodifiableList(new ArrayList<Json>(items)), null);
        }
        static Json object(Map<String, Json> entries) {
            return new Json(Kind.OBJ, false, 0, null, null,
                    Collections.unmodifiableMap(new LinkedHashMap<String, Json>(entries)));
        }
        static Json object() { return object(Collections.<String, Json>emptyMap()); }

        boolean isNull() { return kind == Kind.NULL; }
        boolean isBool() { return kind == Kind.BOOL; }
        boolean isNum() { return kind == Kind.NUM; }
        boolean isStr() { return kind == Kind.STR; }
        boolean isArr() { return kind == Kind.ARR; }
        boolean isObj() { return kind == Kind.OBJ; }

        Json get(String key) { return kind == Kind.OBJ ? obj.get(key) : null; }
        boolean has(String key) { return kind == Kind.OBJ && obj.containsKey(key); }
        List<Json> list() { return kind == Kind.ARR ? arr : Collections.<Json>emptyList(); }
        String string() { return kind == Kind.STR ? str : null; }
        String stringOf(String key) { Json value = get(key); return value != null && value.isStr() ? value.str : null; }
    }

    // ------------------------------------------------------------------ JSON 解析

    static Json parse(String text) {
        if (text == null) throw new IllegalArgumentException("JSON text is null");
        Parser parser = new Parser(text);
        Json value = parser.value(0);
        parser.skipSpace();
        if (!parser.done()) throw new IllegalArgumentException("Trailing JSON content");
        return value;
    }

    private static final class Parser {
        private final String text;
        private int pos;

        Parser(String text) { this.text = text; }

        boolean done() { return pos >= text.length(); }

        void skipSpace() {
            while (pos < text.length()) {
                char c = text.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++;
                else break;
            }
        }

        Json value(int depth) {
            if (depth > 256) throw new IllegalArgumentException("JSON nesting too deep");
            skipSpace();
            if (done()) throw new IllegalArgumentException("Unexpected end of JSON");
            char c = text.charAt(pos);
            if (c == '{') return object(depth);
            if (c == '[') return array(depth);
            if (c == '"') return Json.of(string());
            if (c == 't') { expect("true"); return Json.TRUE; }
            if (c == 'f') { expect("false"); return Json.FALSE; }
            if (c == 'n') { expect("null"); return Json.NULL; }
            return number();
        }

        private void expect(String word) {
            if (!text.startsWith(word, pos)) throw new IllegalArgumentException("Invalid JSON literal");
            pos += word.length();
        }

        private Json object(int depth) {
            Map<String, Json> entries = new LinkedHashMap<String, Json>();
            pos++;
            skipSpace();
            if (!done() && text.charAt(pos) == '}') { pos++; return Json.object(entries); }
            while (true) {
                skipSpace();
                if (done() || text.charAt(pos) != '"') throw new IllegalArgumentException("Invalid JSON object key");
                String key = string();
                skipSpace();
                if (done() || text.charAt(pos) != ':') throw new IllegalArgumentException("Invalid JSON object separator");
                pos++;
                entries.put(key, value(depth + 1));
                skipSpace();
                if (done()) throw new IllegalArgumentException("Unterminated JSON object");
                char c = text.charAt(pos++);
                if (c == '}') return Json.object(entries);
                if (c != ',') throw new IllegalArgumentException("Invalid JSON object delimiter");
            }
        }

        private Json array(int depth) {
            List<Json> items = new ArrayList<Json>();
            pos++;
            skipSpace();
            if (!done() && text.charAt(pos) == ']') { pos++; return Json.array(items); }
            while (true) {
                items.add(value(depth + 1));
                skipSpace();
                if (done()) throw new IllegalArgumentException("Unterminated JSON array");
                char c = text.charAt(pos++);
                if (c == ']') return Json.array(items);
                if (c != ',') throw new IllegalArgumentException("Invalid JSON array delimiter");
            }
        }

        private String string() {
            pos++;
            StringBuilder out = new StringBuilder();
            while (true) {
                if (done()) throw new IllegalArgumentException("Unterminated JSON string");
                char c = text.charAt(pos++);
                if (c == '"') return out.toString();
                if (c != '\\') { out.append(c); continue; }
                if (done()) throw new IllegalArgumentException("Unterminated JSON escape");
                char e = text.charAt(pos++);
                switch (e) {
                    case '"': out.append('"'); break;
                    case '\\': out.append('\\'); break;
                    case '/': out.append('/'); break;
                    case 'b': out.append('\b'); break;
                    case 'f': out.append('\f'); break;
                    case 'n': out.append('\n'); break;
                    case 'r': out.append('\r'); break;
                    case 't': out.append('\t'); break;
                    case 'u':
                        if (pos + 4 > text.length()) throw new IllegalArgumentException("Invalid JSON unicode escape");
                        out.append((char) Integer.parseInt(text.substring(pos, pos + 4), 16));
                        pos += 4;
                        break;
                    default: throw new IllegalArgumentException("Invalid JSON escape");
                }
            }
        }

        private Json number() {
            int start = pos;
            while (pos < text.length()) {
                char c = text.charAt(pos);
                if ((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E') pos++;
                else break;
            }
            if (start == pos) throw new IllegalArgumentException("Invalid JSON value");
            return Json.of(Double.parseDouble(text.substring(start, pos)));
        }
    }

    // ------------------------------------------------------------------ 规范形与工具

    static String canonical(Json value) {
        if (value == null) return "undefined";
        StringBuilder out = new StringBuilder();
        writeCanonical(value, out);
        return out.toString();
    }

    private static void writeCanonical(Json value, StringBuilder out) {
        switch (value.kind) {
            case NULL: out.append("null"); return;
            case BOOL: out.append(value.bool ? "true" : "false"); return;
            case NUM: out.append(numberText(value.num)); return;
            case STR: quote(value.str, out); return;
            case ARR:
                out.append('[');
                for (int i = 0; i < value.arr.size(); i++) {
                    if (i > 0) out.append(',');
                    writeCanonical(value.arr.get(i), out);
                }
                out.append(']');
                return;
            case OBJ:
                List<String> keys = new ArrayList<String>(value.obj.keySet());
                Collections.sort(keys);
                out.append('{');
                boolean first = true;
                for (String key : keys) {
                    if (!first) out.append(',');
                    first = false;
                    quote(key, out);
                    out.append(':');
                    writeCanonical(value.obj.get(key), out);
                }
                out.append('}');
                return;
            default: throw new IllegalStateException("Unknown JSON kind");
        }
    }

    private static String numberText(double value) {
        if (value == 0) return "0";
        if (!Double.isInfinite(value) && !Double.isNaN(value) && value == Math.rint(value)) {
            if (Math.abs(value) <= 9007199254740991d) return Long.toString((long) value);
            return new java.math.BigDecimal(value).toPlainString();
        }
        return Double.toString(value);
    }

    private static void quote(String text, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\b': out.append("\\b"); break;
                case '\f': out.append("\\f"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (c < 0x20) out.append(String.format(java.util.Locale.ROOT, "\\u%04x", (int) c));
                    else out.append(c);
            }
        }
        out.append('"');
    }

    static boolean equal(Json a, Json b) {
        if (a == b) return true;
        if (a == null || b == null) return false;
        if (a.kind != b.kind) return false;
        switch (a.kind) {
            case NULL: return true;
            case BOOL: return a.bool == b.bool;
            case NUM: return (Double.isNaN(a.num) && Double.isNaN(b.num)) || a.num == b.num;
            case STR: return a.str.equals(b.str);
            case ARR:
                if (a.arr.size() != b.arr.size()) return false;
                for (int i = 0; i < a.arr.size(); i++) if (!equal(a.arr.get(i), b.arr.get(i))) return false;
                return true;
            case OBJ:
                if (a.obj.size() != b.obj.size()) return false;
                for (Map.Entry<String, Json> entry : a.obj.entrySet()) {
                    if (!b.obj.containsKey(entry.getKey())) return false;
                    if (!equal(entry.getValue(), b.obj.get(entry.getKey()))) return false;
                }
                return true;
            default: return false;
        }
    }

    static boolean isObj(Json value) { return value != null && value.isObj(); }
    static boolean isArr(Json value) { return value != null && value.isArr(); }
    static boolean isText(Json value) { return value != null && value.isStr() && !value.str.isEmpty(); }
    static String text(Json value) { return value != null && value.isStr() ? value.str : null; }

    static boolean isSafeInteger(Json value) {
        return value != null && value.isNum() && !Double.isNaN(value.num) && !Double.isInfinite(value.num)
                && value.num == Math.rint(value.num) && Math.abs(value.num) <= 9007199254740991d;
    }

    static boolean integer(Json value) { return isSafeInteger(value) && value.num > 0; }

    static boolean ranked(Json value) {
        return value != null && ((value.isNum() && value.num == 1100d)
                || (value.isStr() && "1100".equals(value.str)));
    }

    static boolean numericId(Json value) {
        if (value == null) return false;
        if (value.isStr()) return value.str.matches("^\\d+$");
        return isSafeInteger(value) && value.num >= 0;
    }

    static boolean pbeValue(Json value) {
        return value != null && value.isStr() && PBE_VALUE.matcher(value.str).find();
    }

    static String escape(String key) {
        return key.replace("~", "~0").replace("/", "~1");
    }

    private static String jsString(Json value) {
        if (value == null) return "undefined";
        if (value.isStr()) return value.str;
        if (value.isNum()) return numberText(value.num);
        if (value.isBool()) return value.bool ? "true" : "false";
        if (value.isNull()) return "null";
        return canonical(value);
    }

    private static List<String> unique(List<String> values) {
        return new ArrayList<String>(new LinkedHashSet<String>(values));
    }

    private static boolean sameSet(List<String> a, List<String> b) {
        return a.size() == b.size() && b.containsAll(a) && a.containsAll(b);
    }

    private static boolean containsText(List<String> values, String wanted) {
        for (String value : values) if (value.equals(wanted)) return true;
        return false;
    }

    // ------------------------------------------------------------------ issues

    static final class Issue {
        final String code;
        final String path;
        final String recordId;
        final String sourceId;

        Issue(String code, String path, String recordId, String sourceId) {
            this.code = code;
            this.path = path;
            this.recordId = recordId;
            this.sourceId = sourceId;
        }

        String key() {
            return code + '\u0000' + (path == null ? "" : path) + '\u0000'
                    + (recordId == null ? "" : recordId) + '\u0000' + (sourceId == null ? "" : sourceId);
        }

        Json toJson() {
            Map<String, Json> row = new LinkedHashMap<String, Json>();
            row.put("code", Json.of(code));
            if (path != null) row.put("path", Json.of(path));
            if (recordId != null) row.put("recordId", Json.of(recordId));
            if (sourceId != null) row.put("sourceId", Json.of(sourceId));
            return Json.object(row);
        }
    }

    private static void issue(List<Issue> issues, String code, String path, String recordId) {
        for (Issue existing : issues) {
            if (existing.code.equals(code) && eq(existing.path, path) && eq(existing.recordId, recordId)
                    && existing.sourceId == null) return;
        }
        issues.add(new Issue(code, path, recordId, null));
    }

    private static void issue(List<Issue> issues, String code, String path) {
        issue(issues, code, path, null);
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private static List<Issue> dedupe(List<Issue> issues) {
        Map<String, Issue> seen = new LinkedHashMap<String, Issue>();
        for (Issue issue : issues) if (!seen.containsKey(issue.key())) seen.put(issue.key(), issue);
        return new ArrayList<Issue>(seen.values());
    }

    static List<String> codes(List<Issue> issues) {
        List<String> out = new ArrayList<String>();
        for (Issue issue : issues) out.add(issue.code);
        return out;
    }

    // ------------------------------------------------------------------ at / projected

    static Json at(Json evidence, String pointer) {
        if (evidence == null) return null;
        Json observed = evidence.get("observed");
        if (!isObj(observed)) return null;
        if (observed.has(pointer)) return observed.get(pointer);
        for (Map.Entry<String, Json> entry : observed.obj.entrySet()) {
            String prefix = entry.getKey();
            if (!pointer.startsWith(prefix + "/")) continue;
            Json value = entry.getValue();
            for (String raw : pointer.substring(prefix.length() + 1).split("/", -1)) {
                String key = raw.replace("~1", "/").replace("~0", "~");
                if (value == null || !value.isObj() || !value.has(key)) { value = null; break; }
                value = value.get(key);
            }
            if (value != null) return value;
        }
        return null;
    }

    static final class Hit {
        final String pointer;
        final Json value;

        Hit(String pointer, Json value) {
            this.pointer = pointer;
            this.value = value;
        }
    }

    private interface LeafVisitor { void visit(Json value, String pointer); }

    private static void leaves(Json value, String path, LeafVisitor visitor) {
        if (value != null && value.isObj()) {
            for (Map.Entry<String, Json> entry : value.obj.entrySet()) {
                leaves(entry.getValue(), path + "/" + escape(entry.getKey()), visitor);
            }
        } else if (value != null && value.isArr()) {
            for (int i = 0; i < value.arr.size(); i++) leaves(value.arr.get(i), path + "/" + i, visitor);
        } else {
            visitor.visit(value, path);
        }
    }

    static List<Hit> projected(Json evidence, Pattern pattern) {
        List<Hit> hits = new ArrayList<Hit>();
        if (evidence == null) return hits;
        Json observed = evidence.get("observed");
        if (!isObj(observed)) return hits;
        for (Map.Entry<String, Json> entry : observed.obj.entrySet()) {
            final String prefix = entry.getKey();
            leaves(entry.getValue(), prefix, new LeafVisitor() {
                @Override public void visit(Json value, String pointer) {
                    if (pattern.matcher(pointer).matches()) hits.add(new Hit(pointer, value));
                }
            });
        }
        return hits;
    }

    // ------------------------------------------------------------------ URL

    static final class Url {
        final String scheme;
        final String host;
        final String path;
        final String rawQuery;
        final Map<String, List<String>> query;

        Url(String scheme, String host, String path, String rawQuery, Map<String, List<String>> query) {
            this.scheme = scheme;
            this.host = host;
            this.path = path;
            this.rawQuery = rawQuery;
            this.query = query;
        }

        boolean hasSearch() { return rawQuery != null && !rawQuery.isEmpty(); }

        String param(String key) {
            List<String> values = query.get(key);
            return values == null || values.isEmpty() ? null : values.get(0);
        }

        Set<String> keys() { return query.keySet(); }

        boolean duplicateKeys() {
            for (List<String> values : query.values()) if (values.size() != 1) return true;
            return false;
        }

        Map<String, String> firstParams() {
            Map<String, String> out = new LinkedHashMap<String, String>();
            for (Map.Entry<String, List<String>> entry : query.entrySet()) {
                if (!entry.getValue().isEmpty()) out.put(entry.getKey(), entry.getValue().get(0));
            }
            return out;
        }

        String base() { return scheme + "://" + host + path; }
    }

    static Url parseUrl(String value) {
        if (value == null) return null;
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme();
            if (scheme == null || !"https".equalsIgnoreCase(scheme)) return null;
            if (uri.getRawUserInfo() != null && !uri.getRawUserInfo().isEmpty()) return null;
            if (uri.getRawFragment() != null) return null;
            String host = uri.getHost();
            if (host == null || host.indexOf('.') < 0) return null;
            if (PRIVATE_HOST.matcher(host).find()) return null;
            Map<String, List<String>> query = new LinkedHashMap<String, List<String>>();
            String rawQuery = uri.getRawQuery();
            if (rawQuery != null && !rawQuery.isEmpty()) {
                for (String part : rawQuery.split("&", -1)) {
                    if (part.isEmpty()) continue;
                    int split = part.indexOf('=');
                    String key = decode(split < 0 ? part : part.substring(0, split));
                    String item = split < 0 ? "" : decode(part.substring(split + 1));
                    List<String> values = query.get(key);
                    if (values == null) { values = new ArrayList<String>(); query.put(key, values); }
                    values.add(item);
                }
            }
            for (String key : query.keySet()) if (SENSITIVE_QUERY.matcher(key).find()) return null;
            String path = uri.getRawPath() == null ? "" : uri.getRawPath();
            return new Url(scheme, host, path, rawQuery, query);
        } catch (Exception e) {
            return null;
        }
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    // ------------------------------------------------------------------ pointer 白名单

    private static boolean leafPointerAllowed(String family, String pointer) {
        if (!Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get())) {
            return allowedPointerUncached(family, pointer) || RESOLVED_CHILD.matcher(pointer).matches()
                    || POPULATION_TIER.matcher(pointer).matches();
        }
        String key = "leaf\u0000" + (family == null ? "" : family) + "\u0000" + (pointer == null ? "\u0001" : pointer);
        Map<String, Boolean> cache = ALLOWED_POINTER_CACHE.get();
        Boolean cached = cache.get(key);
        if (cached != null) return cached.booleanValue();
        boolean result = allowedPointerUncached(family, pointer) || RESOLVED_CHILD.matcher(pointer).matches()
                || POPULATION_TIER.matcher(pointer).matches();
        cache.put(key, Boolean.valueOf(result));
        return result;
    }

    static boolean allowedPointer(String family, String pointer) {
        if (!Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get())) return allowedPointerUncached(family, pointer);
        String key = (family == null ? "" : family) + "\u0000" + (pointer == null ? "\u0001" : pointer);
        Map<String, Boolean> cache = ALLOWED_POINTER_CACHE.get();
        Boolean cached = cache.get(key);
        if (cached != null) return cached.booleanValue();
        boolean result = allowedPointerUncached(family, pointer);
        cache.put(key, Boolean.valueOf(result));
        return result;
    }

    private static boolean allowedPointerUncached(String family, String pointer) {
        if (pointer == null || !POINTER_SHAPE.matcher(pointer).matches()) return false;
        if ("lookup".equals(family)) return META_LOOKUP_POINTER.matcher(pointer).matches();
        if (family != null && family.startsWith("metatft-")) {
            return META_POINTER.matcher(pointer).matches()
                    || META_RESULT_POINTER.matcher(pointer).matches()
                    || META_CLUSTER_POINTER.matcher(pointer).matches()
                    || METATFT_RESULT_IDS.matcher(pointer).matches();
        }
        if (family != null && family.startsWith("opgg-")) {
            return OPGG_POINTER.matcher(pointer).matches()
                    || OPGG_DATA_POINTER.matcher(pointer).matches()
                    || OPGG_TOP_POINTER.matcher(pointer).matches();
        }
        if (family != null && family.startsWith("datatft-")) return DATATFT_POINTER.matcher(pointer).matches();
        return false;
    }

    private static boolean requestPointer(String pointer) {
        return REQUEST_POINTER.matcher(pointer).matches() || RELATED_POINTER.matcher(pointer).matches();
    }

    // ------------------------------------------------------------------ identity

    private static boolean isSet19(Json value) {
        if (value == null) return false;
        if (value.isNum() && value.num == 19d) return true;
        return value.isStr() && ("TFTSet19".equals(value.str) || "S19".equals(value.str));
    }

    private static void identityIssues(Json value, String pointer, List<Issue> issues) {
        if (pointer == null) return;
        int slash = pointer.lastIndexOf('/');
        String key = slash < 0 ? pointer : pointer.substring(slash + 1);
        if ("set".equals(key) || "tft_set".equals(key) || "rankingSet".equals(key)
                || "tier_list_set".equals(key) || "catalogSet".equals(key) || "season".equals(key)) {
            if (value != null && value.isNull()) issue(issues, "SOURCE_UNKNOWN", pointer);
            else if (!isSet19(value) && !(value != null && value.isStr() && "Unknown".equals(value.str)))
                issue(issues, "SOURCE_NON_S19", pointer);
        }
        if (("queue".equals(key) || "queue_id".equals(key) || "channel".equals(key) || "patch".equals(key)
                || "release".equals(key) || "seededFrom".equals(key) || "compId".equals(key)) && pbeValue(value)) {
            issue(issues, "SOURCE_PBE", pointer);
        }
        if (("patch".equals(key) || "release".equals(key)) && value != null && value.isStr()) {
            Matcher matcher = RELEASE_MAJOR.matcher(value.str);
            if (matcher.find() && !"19".equals(matcher.group(1))) issue(issues, "SOURCE_NON_S19", pointer);
        }
        if ("compId".equals(key) && value != null && value.isStr()) {
            Matcher matcher = COMP_MAJOR.matcher(value.str);
            if (matcher.find() && !"19".equals(matcher.group(1))) issue(issues, "SOURCE_NON_S19", pointer);
        }
    }

    // ------------------------------------------------------------------ checkEvidence

    private static void checkEvidence(Json evidence, String family, List<Issue> issues) {
        if (!isObj(evidence)) { issue(issues, "ELIGIBILITY_INVALID", "/evidence"); return; }
        Json id = evidence.get("id");
        Json sha = evidence.get("sha256");
        Json bytes = evidence.get("bytes");
        Json capturedAt = evidence.get("capturedAt");
        Json httpStatus = evidence.get("httpStatus");
        if (!isText(id) || !ID.matcher(id.str).matches()
                || sha == null || !sha.isStr() || !HEX.matcher(sha.str).matches()
                || !integer(bytes)
                || capturedAt == null || !capturedAt.isStr() || !CAPTURED_AT.matcher(capturedAt.str).matches()
                || !isSafeInteger(httpStatus) || httpStatus.num < 100d || httpStatus.num > 599d) {
            issue(issues, "ELIGIBILITY_INVALID", "/evidence");
        }
        Json request = evidence.get("request");
        Url url = request != null ? parseUrl(text(request.get("url"))) : null;
        Json method = request != null ? request.get("method") : null;
        Json identity = request != null ? request.get("identity") : null;
        if (url == null || method == null || !method.isStr()
                || (!"GET".equals(method.str) && !"POST".equals(method.str)) || !isObj(identity)) {
            issue(issues, "ELIGIBILITY_INVALID", "/evidence/request");
        } else {
            Map<String, Json> query = new LinkedHashMap<String, Json>();
            for (Map.Entry<String, String> entry : url.firstParams().entrySet()) query.put(entry.getKey(), Json.of(entry.getValue()));
            if (url.duplicateKeys() || !equal(Json.object(query), identity)) {
                issue(issues, "SOURCE_BINDING_MISMATCH", "/evidence/request/identity");
            }
        }
        if ("cross-check".equals(family)) {
            Json projection = evidence.get("observed");
            if (!isObj(projection)) issue(issues, "ELIGIBILITY_INVALID", "/evidence/observed");
            else for (String p : projection.obj.keySet()) if (!XCheck.pointer(p)) issue(issues, "ELIGIBILITY_INVALID", "/evidence/observed");
            return;
        }
        Json observed = evidence.get("observed");
        if (!isObj(observed) || observed.obj.isEmpty()) {
            issue(issues, "SOURCE_UNKNOWN", "/evidence/observed");
            return;
        }
        for (Map.Entry<String, Json> entry : observed.obj.entrySet()) {
            final String pointer = entry.getKey();
            final Json value = entry.getValue();
            if (!allowedPointer(family, pointer)) issue(issues, "ELIGIBILITY_INVALID", pointer);
            if ("/resolved_patch".equals(pointer) && (!isObj(value) || hasUnknownResolvedKey(value)))
                issue(issues, "ELIGIBILITY_INVALID", pointer);
            for (Map.Entry<String, Json> other : observed.obj.entrySet()) {
                String q = other.getKey();
                if (pointer.equals(q) || !pointer.startsWith(q + "/")) continue;
                Map<String, Json> synthetic = new LinkedHashMap<String, Json>();
                Map<String, Json> syntheticObserved = new LinkedHashMap<String, Json>();
                syntheticObserved.put(q, other.getValue());
                synthetic.put("observed", Json.object(syntheticObserved));
                if (!equal(at(Json.object(synthetic), pointer), value))
                    issue(issues, "SOURCE_BINDING_MISMATCH", pointer);
            }
            leaves(value, pointer, new LeafVisitor() {
                @Override public void visit(Json leaf, String leafPointer) {
                    if (!leafPointerAllowed(family, leafPointer))
                        issue(issues, "ELIGIBILITY_INVALID", leafPointer);
                    if (leaf != null && !leaf.isNull() && !leaf.isStr() && !leaf.isBool() && !leaf.isNum())
                        issue(issues, "ELIGIBILITY_INVALID", leafPointer);
                    identityIssues(leaf, leafPointer, issues);
                }
            });
        }
    }

    private static boolean hasUnknownResolvedKey(Json value) {
        for (String key : value.obj.keySet()) if (!"patch".equals(key) && !"b_patch_version".equals(key)) return true;
        return false;
    }

    private static List<Json> convertersChecked(Json converters, List<Issue> issues) {
        if (!isArr(converters) || converters.list().isEmpty()) {
            issue(issues, "SOURCE_UNKNOWN", "/converters");
            return new ArrayList<Json>();
        }
        Set<String> seen = new HashSet<String>();
        for (Json converter : converters.list()) {
            String key = null;
            if (isObj(converter)) {
                key = jsString(converter.get("id")) + '\u0000' + jsString(converter.get("version"));
                Json sha = converter.get("sha256");
                if (!isText(converter.get("id")) || !isText(converter.get("version"))
                        || sha == null || !sha.isStr() || !HEX.matcher(sha.str).matches() || seen.contains(key))
                    issue(issues, "ELIGIBILITY_INVALID", "/converters");
            } else {
                issue(issues, "ELIGIBILITY_INVALID", "/converters");
            }
            if (key != null) seen.add(key);
        }
        return new ArrayList<Json>(converters.list());
    }

    // ------------------------------------------------------------------ patch

    private static final List<String> PATCH_POINTERS = Arrays.asList(
            "/resolved_patch", "/patch", "/_metadata/patch", "/metadata/generation/patch", "/generation/patch");

    static Json patchBase(String value) {
        if (value == null) return null;
        if (value.startsWith("rls-")) value = value.substring(4);
        Matcher matcher = PATCH_VALUE.matcher(value);
        if (!matcher.matches()) return null;
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        out.put("base", Json.of(matcher.group(1)));
        out.put("sub", matcher.group(2) == null ? Json.NULL : Json.of(matcher.group(2)));
        return Json.object(out);
    }

    private static Json patchFrom(List<Json> evidence, List<Issue> issues) {
        List<Json> candidates = new ArrayList<Json>();
        for (Json capture : evidence) {
            for (String pointer : PATCH_POINTERS) {
                Json raw = at(capture, pointer);
                String base = null;
                String sub = null;
                if (raw != null && raw.isStr()) {
                    Matcher matcher = PATCH_VALUE.matcher(raw.str);
                    if (matcher.matches()) { base = matcher.group(1); sub = matcher.group(2); }
                } else if (isObj(raw) && raw.get("patch") != null && raw.get("patch").isStr()) {
                    Matcher matcher = PATCH_VALUE.matcher(raw.get("patch").str);
                    if (matcher.matches()) {
                        base = matcher.group(1);
                        sub = matcher.group(2);
                        Json bPatch = raw.get("b_patch_version");
                        if (bPatch != null && bPatch.isStr() && ("a".equals(bPatch.str) || "b".equals(bPatch.str) || "c".equals(bPatch.str))) {
                            if (sub != null && !sub.equals(bPatch.str)) issue(issues, "PATCH_CONFLICT", pointer);
                            sub = bPatch.str;
                        } else if (raw.has("b_patch_version") && bPatch != Json.NULL
                                && !(bPatch != null && bPatch.isStr() && bPatch.str.isEmpty())) {
                            issue(issues, "SOURCE_UNKNOWN", pointer + "/b_patch_version");
                        }
                    }
                }
                if (base != null) {
                    Map<String, Json> candidate = new LinkedHashMap<String, Json>();
                    candidate.put("base", Json.of(base));
                    candidate.put("sub", sub == null ? Json.NULL : Json.of(sub));
                    Map<String, Json> basis = new LinkedHashMap<String, Json>();
                    Json evidenceId = capture == null ? null : capture.get("id");
                    basis.put("evidenceId", evidenceId == null ? Json.NULL : evidenceId);
                    basis.put("pointer", Json.of(pointer));
                    candidate.put("basis", Json.object(basis));
                    candidates.add(Json.object(candidate));
                }
            }
        }
        List<String> bases = new ArrayList<String>();
        List<String> subs = new ArrayList<String>();
        List<Json> basis = new ArrayList<Json>();
        for (Json candidate : candidates) {
            bases.add(candidate.get("base").str);
            Json sub = candidate.get("sub");
            if (sub != null && sub.isStr()) subs.add(sub.str);
            basis.add(candidate.get("basis"));
        }
        bases = unique(bases);
        subs = unique(subs);
        if (bases.size() > 1 || subs.size() > 1) issue(issues, "PATCH_CONFLICT", "/patchInfo");
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        boolean conflict = false;
        for (Issue issue : issues) if ("PATCH_CONFLICT".equals(issue.code)) conflict = true;
        if (conflict) {
            out.put("status", Json.of("conflict"));
            out.put("base", Json.NULL);
            out.put("sub", Json.NULL);
            out.put("basis", Json.array(basis));
            return Json.object(out);
        }
        if (candidates.isEmpty()) {
            out.put("status", Json.of("unknown"));
            out.put("base", Json.NULL);
            out.put("sub", Json.NULL);
            out.put("basis", Json.array(Collections.<Json>emptyList()));
            return Json.object(out);
        }
        out.put("status", Json.of(subs.isEmpty() ? "base-only" : "exact"));
        out.put("base", Json.of(bases.get(0)));
        out.put("sub", subs.isEmpty() ? Json.NULL : Json.of(subs.get(0)));
        out.put("basis", Json.array(basis));
        return Json.object(out);
    }

    static String formatPatchLabel(Json info) {
        if (info == null || !isObj(info)) return "补丁未披露";
        Json status = info.get("status");
        if (status != null && status.isStr() && "conflict".equals(status.str)) return "补丁冲突";
        Json base = info.get("base");
        String baseText = base != null && base.isStr() ? base.str : "";
        if (!PATCH_BASE.matcher(baseText).matches()) return "补丁未披露";
        Json sub = info.get("sub");
        String statusText = status != null && status.isStr() ? status.str : "";
        if ("exact".equals(statusText) && sub != null && sub.isStr()
                && ("a".equals(sub.str) || "b".equals(sub.str) || "c".equals(sub.str))) return baseText + sub.str;
        if ("base-only".equals(statusText) && sub == Json.NULL) return baseText + " · 子版本未披露";
        return "补丁未披露";
    }

    // ------------------------------------------------------------------ t74 抓取资格（19c）

    // s19-acquisition-v1：shared/snapshot-eligibility.mjs assessAcquisition 的逐行镜像。
    // 只吃 evidence 与来源自证指针，不读 crossCheckFacts、不判表完整度，也不改 assessSourceEligibility 的 state：
    // 抓取完成 ≠ 快照合格，数据完整性/交叉核对/构建验收各自独立判定。规则细节见设计 §1.2。
    static final String ACQUISITION_RULE = "s19-acquisition-v1";

    private static final java.util.Comparator<Issue> ACQ_ISSUE_ORDER = new java.util.Comparator<Issue>() {
        @Override public int compare(Issue a, Issue b) {
            String[][] pairs = {{a.code, b.code}, {a.path, b.path}, {a.recordId, b.recordId}, {a.sourceId, b.sourceId}};
            for (String[] p : pairs) {
                int c = (p[0] == null ? "" : p[0]).compareTo(p[1] == null ? "" : p[1]);
                if (c != 0) return c;
            }
            return 0;
        }
    };

    private static boolean jsonEq(Json a, Json b) {
        if (a == null || b == null) return a == b;
        return canonical(a).equals(canonical(b));
    }

    private static boolean acquisitionSetObserved(Json evidence) {
        for (String pointer : new String[] {"/tft_set", "/set", "/_season", "/season", "/rankingSet",
                "/tier_list_set", "/catalogSet", "/_metadata/set", "/metadata/generation/set"}) {
            if (isSet19(at(evidence, pointer))) return true;
        }
        return false;
    }

    private static Json acquisitionBasis(String kind, Json evidenceId, String pointer) {
        Map<String, Json> row = new LinkedHashMap<String, Json>();
        row.put("kind", Json.of(kind));
        row.put("evidenceId", evidenceId == null ? Json.NULL : evidenceId);
        row.put("pointer", Json.of(pointer));
        return Json.object(row);
    }

    // 「当前」必须可指认到具体证据字段，不能是调用方声称的 latest：metatft 的 patch=current 是抓取自身
    // resolved patch 的已登记别名，opgg 的 active==generation 是来源自证的当前代次。
    private static List<Json> acquisitionCurrentBasis(Json evidence, String family, boolean setObserved) {
        List<Json> basis = new ArrayList<Json>();
        Json request = evidence == null ? null : evidence.get("request");
        Json identity = request == null ? null : request.get("identity");
        Json id = evidence == null ? null : evidence.get("id");
        if (family != null && family.startsWith("metatft-") && setObserved && isObj(identity)
                && "current".equals(text(identity.get("patch"))) && ranked(at(evidence, "/queue_id"))) {
            basis.add(acquisitionBasis("source-current", id, "/request/identity/patch"));
        }
        if (family != null && family.startsWith("opgg-") && setObserved) {
            Json generation = at(evidence, "/metadata/generation"), active = at(evidence, "/metadata/active");
            Json archived = isObj(active) ? active.get("archived") : null;
            boolean same = isObj(generation) && isObj(active) && archived != null && archived.isBool() && !archived.bool
                    && jsonEq(active.get("set"), generation.get("set"))
                    && jsonEq(active.get("patch"), generation.get("patch"))
                    && jsonEq(active.get("artifactVersion"), generation.get("artifactVersion"))
                    && jsonEq(active.get("runId"), generation.get("runId"));
            if (same) basis.add(acquisitionBasis("source-current", id, "/metadata/active"));
        }
        return basis;
    }

    private static Json acquisitionIssues(List<Issue> issues) {
        Collections.sort(issues, ACQ_ISSUE_ORDER);
        List<Json> rows = new ArrayList<Json>();
        for (Issue item : issues) rows.add(item.toJson());
        return Json.array(rows);
    }

    private static Json acquisitionResult(String family, List<Issue> issues, boolean complete, boolean target,
            boolean setConfirmed, String state, String status, String base, String sub, List<Json> basis, List<Json> evidence) {
        Map<String, Json> version = new LinkedHashMap<String, Json>();
        version.put("status", Json.of(status));
        version.put("base", base == null ? Json.NULL : Json.of(base));
        version.put("sub", sub == null ? Json.NULL : Json.of(sub));
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        out.put("family", Json.of(family == null ? "" : family));
        out.put("ruleId", Json.of(ACQUISITION_RULE));
        out.put("state", Json.of(state));
        out.put("captureComplete", Json.of(complete));
        out.put("targetDataFetchComplete", Json.of(target));
        out.put("setConfirmed", Json.of(setConfirmed));
        out.put("version", Json.object(version));
        out.put("basis", Json.array(basis));
        out.put("issues", acquisitionIssues(issues));
        out.put("evidence", Json.array(evidence));
        return Json.object(out);
    }

    static Json assessAcquisition(Json input) {
        List<Issue> raw = new ArrayList<Issue>();
        List<Json> evidence = new ArrayList<Json>();
        List<Json> currentBasis = new ArrayList<Json>();
        if (!isObj(input)) {
            issue(raw, "ELIGIBILITY_INVALID", "/input");
            return acquisitionResult("", raw, false, false, false, "rejected", "unknown", null, null,
                    new ArrayList<Json>(), evidence);
        }
        Json familyJson = input.get("family");
        String family = familyJson != null && familyJson.isStr() ? familyJson.str : "";
        Json capturesJson = input.get("captures");
        List<Json> captures = capturesJson != null && capturesJson.isArr() ? capturesJson.arr : new ArrayList<Json>();
        boolean complete = true, setConfirmed = false;
        if (captures.isEmpty()) { complete = false; issue(raw, "ACQUISITION_INCOMPLETE", "/evidence"); }
        for (Json capture : captures) {
            int before = raw.size();
            checkEvidence(capture, family, raw);
            boolean invalid = false;
            for (int i = before; i < raw.size(); i++) {
                String code = raw.get(i).code;
                if ("ELIGIBILITY_INVALID".equals(code) || "SOURCE_BINDING_MISMATCH".equals(code)) invalid = true;
            }
            Json observed = capture == null ? null : capture.get("observed");
            boolean hasObserved = isObj(observed) && !observed.obj.isEmpty();
            Json httpStatus = capture == null ? null : capture.get("httpStatus");
            boolean ok200 = httpStatus != null && httpStatus.isNum() && httpStatus.num == 200d;
            String id = capture == null ? null : text(capture.get("id"));
            // 不完整/失败的抓取不能记成功：非 200、缺体、绑定与请求不符都退回「未取得」。
            if (invalid || !hasObserved || !ok200) {
                complete = false;
                issue(raw, "ACQUISITION_INCOMPLETE", "/evidence/" + (id != null ? escape(id) : ""));
            }
            evidence.add(capture == null ? Json.NULL : parse(canonical(capture)));
            if (hasObserved && acquisitionSetObserved(capture)) setConfirmed = true;
            currentBasis.addAll(acquisitionCurrentBasis(capture, family, hasObserved));
        }
        boolean hasPbe = false, hasLive = false;
        for (Issue item : raw) if ("SOURCE_PBE".equals(item.code)) hasPbe = true;
        for (Json item : evidence) if (ranked(at(item, "/queue_id"))) hasLive = true;
        if (hasPbe && hasLive) issue(raw, "SOURCE_MIXED", "/evidence");
        Json patch = patchFrom(evidence, raw);
        List<Json> merged = new ArrayList<Json>();
        if ("exact".equals(text(patch.get("status"))) && "19.1".equals(text(patch.get("base")))
                && "c".equals(text(patch.get("sub")))) {
            for (Json item : patch.get("basis").list()) {
                merged.add(acquisitionBasis("explicit-baseline", item.get("evidenceId"), text(item.get("pointer"))));
            }
        }
        merged.addAll(currentBasis);
        List<Json> basis = new ArrayList<Json>();
        for (Json item : merged) {
            boolean duplicate = false;
            for (Json kept : basis) if (jsonEq(kept, item)) { duplicate = true; break; }
            if (!duplicate) basis.add(item);
        }
        boolean rejected = false;
        for (Issue item : raw) {
            String code = item.code;
            if ("SOURCE_PBE".equals(code) || "SOURCE_NON_S19".equals(code) || "SOURCE_MIXED".equals(code)
                    || "PATCH_CONFLICT".equals(code) || "ELIGIBILITY_INVALID".equals(code)
                    || "SOURCE_BINDING_MISMATCH".equals(code)) rejected = true;
        }
        boolean versionOk = !basis.isEmpty();
        if (complete && !rejected && !setConfirmed) issue(raw, "ACQUISITION_SET_UNCONFIRMED", "/set");
        if (complete && !rejected && !versionOk) issue(raw, "ACQUISITION_VERSION_UNKNOWN", "/version");
        boolean target = complete && !rejected && setConfirmed && versionOk;
        String state = rejected ? "rejected" : !complete ? "none" : target ? "complete" : "partial";
        String status = text(patch.get("status")), base = text(patch.get("base")), sub = text(patch.get("sub"));
        return acquisitionResult(family, raw, complete, target, setConfirmed, state, status, base, sub, basis, evidence);
    }

    // ------------------------------------------------------------------ source predicates

    private static List<Json> poolIds(Json evidence) {
        List<Json> out = new ArrayList<Json>();
        for (Hit hit : projected(evidence, META_CLUSTER_POINTER)) {
            String[] parts = hit.pointer.split("/", -1);
            out.add(Json.of(parts[4]));
        }
        return out;
    }

    private static List<Json> sourceEvidence(Json source, String family) {
        if (Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get())) {
            Map<String, List<Json>> byFamily = SOURCE_CACHE.get().get(source);
            if (byFamily != null && byFamily.containsKey(family)) return byFamily.get(family);
        }
        List<Json> result = computeSourceEvidence(source, family);
        if (Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get())) {
            Map<String, List<Json>> byFamily = SOURCE_CACHE.get().get(source);
            if (byFamily == null) { byFamily = new HashMap<String, List<Json>>(); SOURCE_CACHE.get().put(source, byFamily); }
            byFamily.put(family, result);
        }
        return result;
    }

    private static List<Json> computeSourceEvidence(Json source, String family) {
        List<Json> none = new ArrayList<Json>();
        if (source == null || !"verified".equals(source.stringOf("state"))) return none;
        if (!family.equals(source.stringOf("family"))) return none;
        if (!SOURCE_RULES.get(family).equals(source.stringOf("ruleId"))) return none;
        Json evidence = source.get("evidence");
        if (!isArr(evidence)) return none;
        if (!"lookup".equals(family) && !"metatft-pool".equals(family) && !"opgg-stats".equals(family)) return none;
        Map<String, Json> input = new LinkedHashMap<String, Json>();
        input.put("family", Json.of(family));
        input.put("captures", evidence);
        Json converters = source.get("converters");
        input.put("converterFacts", converters == null ? Json.array(Collections.<Json>emptyList()) : converters);
        if (source.has("crossCheck")) input.put("crossCheckFacts", source.get("crossCheck"));
        Json checked = assessSourceEligibility(Json.object(input));
        if ("lookup".equals(family) && (!equal(source.get("method"), checked.get("method"))
                || !equal(source.get("crossCheck"), checked.get("crossCheck")))) return none;
        return "verified".equals(checked.stringOf("state")) ? checked.get("evidence").list() : none;
    }

    private static List<Json> relatedValues(Json related) {
        if (!isObj(related)) return new ArrayList<Json>();
        return new ArrayList<Json>(related.obj.values());
    }

    private static final Map<String, String> META_ENDPOINTS;

    static {
        Map<String, String> endpoints = new LinkedHashMap<String, String>();
        endpoints.put("metatft-pool", "/tft-comps-api/comps_data");
        endpoints.put("metatft-stats", "/tft-comps-api/comps_stats");
        endpoints.put("metatft-units", "/tft-stat-api/units");
        endpoints.put("metatft-items", "/tft-stat-api/items");
        endpoints.put("metatft-detail", "/tft-comps-api/comp_details");
        endpoints.put("metatft-ranking", "/tft-stat-api/augments_tiers");
        META_ENDPOINTS = Collections.unmodifiableMap(endpoints);
    }

    // Shared Q1 identity checks, independent of the detail source's lookup prerequisite.
    private static void metaClusterIdentity(String family, Json evidence, Url url, List<Json> parents, List<Issue> issues) {
        if ("metatft-pool".equals(family)) {
            Json clusterId = at(evidence, "/cluster_id");
            Json dataCluster = at(evidence, "/results/data/cluster_id");
            Json dataSet = at(evidence, "/results/data/tft_set");
            if (!numericId(clusterId) || !equal(dataCluster, clusterId)
                    || dataSet == null || !dataSet.isStr() || !"TFTSet19".equals(dataSet.str)) {
                issue(issues, "SOURCE_BINDING_MISMATCH", "/results/data");
            }
            List<Json> rows = poolIds(evidence);
            if (rows.isEmpty()) issue(issues, "SOURCE_UNKNOWN", "/results/data/cluster_details");
            for (Json row : rows) {
                String id = row.str;
                Json value = clusterValue(evidence, id);
                if (!numericId(value) || !id.equals(jsString(value)))
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/results/data/cluster_details/" + id + "/Cluster");
            }
        }
        if ("metatft-stats".equals(family) || "metatft-detail".equals(family)) {
            Json clusterId = at(evidence, "/cluster_id");
            List<Json> pools = new ArrayList<Json>();
            for (Json pool : parents) if (equal(at(pool, "/cluster_id"), clusterId)) pools.add(pool);
            if (!numericId(clusterId) || pools.isEmpty()) issue(issues, "SOURCE_BINDING_MISMATCH", "/cluster_id");
            Set<String> ids = new LinkedHashSet<String>();
            for (Json pool : pools) for (Json id : poolIds(pool)) ids.add(id.str);
            if ("metatft-stats".equals(family)) {
                List<Hit> rows = projected(evidence, METATFT_RESULT_CLUSTER);
                if (rows.isEmpty()) issue(issues, "SOURCE_UNKNOWN", "/results");
                // 002 的数字只参与重号诊断。汇总、未归类和池成员必须原本就是字符串。
                List<String> keys = new ArrayList<String>();
                for (Hit hit : rows) if (hit.value.isStr() || numericId(hit.value)) keys.add(jsString(hit.value));
                if (unique(keys).size() != keys.size() || !keys.contains(""))
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/results");
                for (Hit hit : rows) {
                    String value = text(hit.value);
                    if (value == null || (!value.isEmpty() && !"-1".equals(value) && !ids.contains(value)))
                        issue(issues, "SOURCE_BINDING_MISMATCH", hit.pointer);
                }
            } else {
                Json resultCluster = at(evidence, "/results/cluster");
                if (!numericId(resultCluster) || !ids.contains(jsString(resultCluster)) || url == null
                        || !jsString(clusterId).equals(url.param("cluster_id"))
                        || !jsString(resultCluster).equals(url.param("comp"))) {
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/results/cluster");
                }
            }
        }
    }

    private static void metaPredicate(String family, Json evidence, Json related, List<Issue> issues) {
        String endpoint = META_ENDPOINTS.get(family);
        Json request = evidence.get("request");
        Url url = request != null ? parseUrl(text(request.get("url"))) : null;
        Json method = request != null ? request.get("method") : null;
        if (url == null || method == null || !method.isStr() || !"GET".equals(method.str)
                || !"api-hc.metatft.com".equalsIgnoreCase(url.host) || !endpoint.equals(url.path)) {
            issue(issues, "SOURCE_UNKNOWN", "/request/url");
        }
        List<String> allowedQuery;
        if ("metatft-ranking".equals(family)) allowedQuery = Collections.emptyList();
        else if ("metatft-detail".equals(family)) allowedQuery = Arrays.asList("queue", "cluster_id", "comp");
        else allowedQuery = Arrays.asList("queue", "patch", "days", "permit_filter_adjustment", "tft_set");
        if (url != null) {
            for (String key : url.keys()) if (!allowedQuery.contains(key)) issue(issues, "SOURCE_UNKNOWN", "/request/identity");
            if (!"metatft-ranking".equals(family) && !"1100".equals(url.param("queue"))) {
                issue(issues, pbeValue(Json.of(url.param("queue"))) ? "SOURCE_PBE" : "SOURCE_UNKNOWN",
                        "/request/identity/queue");
            }
            if (!"metatft-ranking".equals(family)) {
                String queryPatch = url.param("patch");
                String querySet = url.param("tft_set");
                if (queryPatch != null && !"current".equals(queryPatch)) {
                    if (pbeValue(Json.of(queryPatch))) issue(issues, "SOURCE_PBE", "/request/identity/patch");
                    else if (queryPatch.matches("^(?:rls-)?19\\..*")) { /* explicit 19.x request */ }
                    else if (queryPatch.matches("^(?:rls-)?\\d+\\..*")) issue(issues, "SOURCE_NON_S19", "/request/identity/patch");
                    else issue(issues, "SOURCE_UNKNOWN", "/request/identity/patch");
                }
                if (querySet != null && !"TFTSet19".equals(querySet)) issue(issues, "SOURCE_NON_S19", "/request/identity/tft_set");
            }
            if ("metatft-ranking".equals(family) && url.hasSearch()) issue(issues, "SOURCE_UNKNOWN", "/request/identity");
        }
        Json tftSet = at(evidence, "/tft_set");
        if (tftSet == null || !tftSet.isStr() || !"TFTSet19".equals(tftSet.str)) {
            issue(issues, tftSet == null ? "SOURCE_UNKNOWN" : "SOURCE_NON_S19", "/tft_set");
        }
        Json queueId = at(evidence, "/queue_id");
        if (!ranked(queueId)) issue(issues, pbeValue(queueId) ? "SOURCE_PBE" : "SOURCE_UNKNOWN", "/queue_id");
        List<Json> parents = new ArrayList<Json>();
        if ("metatft-stats".equals(family) || "metatft-detail".equals(family)) {
            for (Json source : relatedValues(related)) parents.addAll(sourceEvidence(source, "metatft-pool"));
        }
        metaClusterIdentity(family, evidence, url, parents, issues);
        if ("metatft-detail".equals(family)) {
            boolean hasLookup = false;
            for (Json source : relatedValues(related)) if (!sourceEvidence(source, "lookup").isEmpty()) hasLookup = true;
            if (!hasLookup) issue(issues, "SOURCE_UNKNOWN", "/relatedSources/lookup");
        }
        metaRowIdentity(family, evidence, issues);
    }

    // Q1/Q4 和交叉核对共用原始行身份。指针与 ID 须一起保留，不能借同响应的其他行。
    private static final class MetaRows {
        final String table;
        final Map<String, String> ids = new HashMap<String, String>();
        MetaRows(String table) { this.table = table; }
    }

    private static MetaRows metaRowIdentity(String family, Json evidence, List<Issue> issues) {
        final String table;
        final Pattern pattern;
        if ("metatft-units".equals(family)) { table = "units"; pattern = METATFT_RESULT_UNIT; }
        else if ("metatft-items".equals(family)) { table = "items"; pattern = METATFT_RESULT_ITEM; }
        else if ("metatft-ranking".equals(family)) { table = "augments"; pattern = METATFT_TIER_ID; }
        else return null;
        MetaRows rows = new MetaRows(table);
        Set<String> seen = new HashSet<String>();
        for (Hit hit : projected(evidence, pattern)) {
            if (!isText(hit.value) || !seen.add(hit.value.str)) issue(issues, "SOURCE_UNKNOWN", "/results/identities");
            rows.ids.put(hit.pointer, text(hit.value));
        }
        if (rows.ids.isEmpty()) issue(issues, "SOURCE_UNKNOWN", "/results/identities");
        if ("metatft-ranking".equals(family)) {
            Json tierSet = at(evidence, "/tier_list_set");
            if (!"TFTSet19".equals(text(tierSet)))
                issue(issues, tierSet == null || tierSet.isNull() ? "SOURCE_UNKNOWN" : "SOURCE_NON_S19", "/tier_list_set");
        }
        return rows;
    }

    private static Json clusterValue(Json evidence, String id) {
        for (Hit hit : projected(evidence, META_CLUSTER_POINTER)) {
            String[] parts = hit.pointer.split("/", -1);
            if (parts[4].equals(id)) return hit.value;
        }
        return null;
    }

    private static Map<String, Json> generation(Json evidence) {
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        for (String key : new String[]{"set", "patch", "artifactVersion", "runId"}) {
            out.put(key, at(evidence, "/metadata/generation/" + key));
        }
        return out;
    }

    private static void opggPredicate(String family, Json evidence, Json related, List<Issue> issues) {
        Json request = evidence.get("request");
        Url url = request != null ? parseUrl(text(request.get("url"))) : null;
        Matcher match = url == null ? null : OPGG_PATH.matcher(url.path);
        Json method = request != null ? request.get("method") : null;
        if (url == null || !"tft-api.op.gg".equalsIgnoreCase(url.host) || method == null || !method.isStr()
                || !"GET".equals(method.str) || match == null || !match.matches()) {
            issue(issues, "SOURCE_UNKNOWN", "/request/url");
            return;
        }
        boolean isList = "opgg-stats".equals(family);
        boolean buildup = "opgg-build-up".equals(family);
        String deck = match.group(1);
        String buildUp = match.group(2);
        if ((isList && deck != null) || (!isList && deck == null) || ((buildUp != null) != buildup)) {
            issue(issues, "SOURCE_BINDING_MISMATCH", "/request/url");
        }
        List<String> allowed = isList ? Arrays.asList("region", "window")
                : Arrays.asList("region", "window", "version", "runId");
        for (String key : url.keys()) if (!allowed.contains(key)) issue(issues, "SOURCE_UNKNOWN", "/request/identity");
        if (!"global".equals(url.param("region")) || !"72".equals(url.param("window")))
            issue(issues, "SOURCE_UNKNOWN", "/request/identity");
        Map<String, Json> g = generation(evidence);
        boolean full = g.get("set") != null && g.get("set").isNum() && g.get("set").num == 19d
                && isText(g.get("patch")) && isText(g.get("artifactVersion")) && isText(g.get("runId"));
        Json population = at(evidence, "/metadata/generation/population/scope");
        Json archived = at(evidence, "/metadata/generation/archived");
        Json rawPopulation = at(evidence, "/metadata/generation/population");
        if (isList || "opgg-detail".equals(family)) {
            if (!full || population == null || !population.isStr() || !"ranked-all".equals(population.str)
                    || archived == null || !archived.isBool() || archived.bool) {
                issue(issues, "SOURCE_UNKNOWN", "/metadata/generation");
            }
            for (String key : new String[]{"set", "patch", "artifactVersion", "runId"}) {
                Json active = at(evidence, "/metadata/active/" + key);
                if (active == null || !equal(active, g.get(key))) {
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/metadata/active/" + key);
                    if (active != null)
                        issue(issues, "patch".equals(key) ? "PATCH_CONFLICT" : "VERSION_IDENTITY_CONFLICT",
                                "/metadata/active/" + key);
                }
            }
        }
        List<Json> ids = new ArrayList<Json>();
        if (isList) {
            for (Hit hit : projected(evidence, OPGG_LIST_ID)) ids.add(hit.value);
        } else {
            ids.add(buildup ? Json.of(deck) : at(evidence, "/data/id"));
        }
        boolean badIds = ids.isEmpty();
        List<String> deckIds = new ArrayList<String>();
        for (Json id : ids) {
            if (id == null || !id.isStr() || !DECK_ID.matcher(id.str).matches()) badIds = true;
            else deckIds.add(id.str);
        }
        if (unique(deckIds).size() != deckIds.size()) badIds = true;
        if (badIds) issue(issues, "SOURCE_BINDING_MISMATCH", "/data/id");
        if (!isList) {
            Json dataId = at(evidence, "/data/id");
            if (!jsString(g.get("artifactVersion")).equals(url.param("version"))
                    || !jsString(g.get("runId")).equals(url.param("runId"))
                    || (!buildup && !deck.equals(jsString(dataId)))) {
                issue(issues, "SOURCE_BINDING_MISMATCH", "/request/identity");
            }
            List<Json> parents = new ArrayList<Json>();
            for (Json source : relatedValues(related)) {
                for (Json parent : sourceEvidence(source, "opgg-stats")) {
                    Map<String, Json> pg = generation(parent);
                    boolean ok = isText(g.get("artifactVersion")) && equal(pg.get("artifactVersion"), g.get("artifactVersion"))
                            && isText(g.get("runId")) && equal(pg.get("runId"), g.get("runId"));
                    if (g.get("patch") != null && !equal(pg.get("patch"), g.get("patch"))) ok = false;
                    if (g.get("set") != null && !equal(pg.get("set"), g.get("set"))) ok = false;
                    if (ok) {
                        boolean hasDeck = false;
                        for (Hit hit : projected(parent, OPGG_LIST_ID)) {
                            if (hit.value != null && hit.value.isStr() && hit.value.str.equals(deck)) hasDeck = true;
                        }
                        if (hasDeck) parents.add(parent);
                    }
                }
            }
            if (parents.isEmpty()) {
                issue(issues, "SOURCE_BINDING_MISMATCH", "/relatedSources/opgg-stats");
            } else if (buildup) {
                if (archived != null && !(archived.isBool() && !archived.bool))
                    issue(issues, "SOURCE_UNKNOWN", "/metadata/generation/archived");
                if (rawPopulation != null && (!isObj(rawPopulation)
                        || !"ranked-all".equals(rawPopulation.stringOf("scope"))))
                    issue(issues, "SOURCE_UNKNOWN", "/metadata/generation/population/scope");
                Map<String, Json> parentGeneration = generation(parents.get(0));
                for (String key : new String[]{"set", "patch", "artifactVersion", "runId"}) {
                    Json value = at(evidence, "/metadata/active/" + key);
                    Json expected = g.get(key) != null ? g.get(key) : parentGeneration.get(key);
                    if (value != null && !equal(value, expected)) {
                        issue(issues, "SOURCE_BINDING_MISMATCH", "/metadata/active/" + key);
                        issue(issues, "patch".equals(key) ? "PATCH_CONFLICT" : "VERSION_IDENTITY_CONFLICT",
                                "/metadata/active/" + key);
                    }
                }
            }
        }
    }


    // Q2′. The raw JSON model is confined to this pure evaluator; no script engine/I/O.
    private static final class XCheck {
        static final List<String> PROVIDERS = Arrays.asList("datatft", "metatft", "opgg");
        static final List<String> TABLES = Arrays.asList("units", "items", "traits", "augments");
        static final List<String> IDENTITY = Arrays.asList("traitApiNames", "composition", "associatedTraits", "rarity", "category", "role", "form");
        static final Map<String,Object> NUMERIC = o("cost", "gold", "stats.armor", "scalar", "stats.magicResist", "scalar", "stats.mana", "scalar", "stats.initialMana", "scalar", "stats.range", "hexes", "stats.attackSpeed", "scalar");
        final Map<String,Object> facts, byId = new LinkedHashMap<String,Object>(), captures = new LinkedHashMap<String,Object>();
        final List<Issue> issues;
        Map<String,Set<String>> qualifiedRoots;
        final Map<String,Set<String>> exactRoots=new LinkedHashMap<String,Set<String>>();
        XCheck(Json f, List<Json> evidence, List<Issue> issues) {
            this.facts=m(raw(f)); this.issues=issues;
            for (Json e:evidence) { Object v=raw(e); captures.put(s(m(v).get("id")),v); }
        }
        @SuppressWarnings("unchecked") static Map<String,Object> m(Object v) { return v instanceof Map ? (Map<String,Object>)v : Collections.<String,Object>emptyMap(); }
        @SuppressWarnings("unchecked") static List<Object> l(Object v) { return v instanceof List ? (List<Object>)v : Collections.<Object>emptyList(); }
        static String s(Object v) { return v instanceof String ? (String)v : null; }
        static boolean txt(Object v) { return v instanceof String && !((String)v).isEmpty(); }
        static Map<String,Object> o(Object... kv) { Map<String,Object> m=new LinkedHashMap<String,Object>(); for(int i=0;i<kv.length;i+=2)m.put((String)kv[i],kv[i+1]); return m; }
        // JS 侧 rawType 的取值口径（Array→array、null→null、其余 typeof）；只描述原件类型，不参与比较。
        static String jsType(Object v) {
            if (v instanceof List) return "array";
            if (v == null) return "null";
            if (v instanceof Map) return "object";
            if (v instanceof String) return "string";
            if (v instanceof Boolean) return "boolean";
            if (v instanceof Number) return "number";
            return "object";
        }
        static Object raw(Json j) {
            if(j==null||j.isNull())return null; if(j.isStr())return j.str; if(j.isNum())return j.num; if(j.isBool())return j.bool;
            if(j.isArr()){List<Object>a=new ArrayList<Object>();for(Json v:j.list())a.add(raw(v));return a;}
            Map<String,Object>a=new LinkedHashMap<String,Object>();for(Map.Entry<String,Json>e:j.obj.entrySet())a.put(e.getKey(),raw(e.getValue()));return a;
        }
        static Json json(Object v) {
            if(v==null)return Json.NULL; if(v instanceof String)return Json.of((String)v);if(v instanceof Boolean)return Json.of((Boolean)v);if(v instanceof Number)return Json.of(((Number)v).doubleValue());
            if(v instanceof List){List<Json>a=new ArrayList<Json>();for(Object x:l(v))a.add(json(x));return Json.array(a);}
            Map<String,Json>a=new LinkedHashMap<String,Json>();for(Map.Entry<String,Object>e:m(v).entrySet())a.put(e.getKey(),json(e.getValue()));return Json.object(a);
        }
        static boolean eq(Object a,Object b){return equal(json(a),json(b));}
        static List<Object> copyList(Object v){return new ArrayList<Object>(l(v));}
        static boolean pointer(Object p){return p instanceof String && (((String)p).isEmpty()||((String)p).matches("^/(?:[^~]|~[01])*$"));}
        static Object atRaw(Object a,String pointer){
            Map<String,Object>obs=m(m(a).get("observed"));if(obs.containsKey(pointer))return obs.get(pointer);
            for(Map.Entry<String,Object> e:obs.entrySet())if(pointer.startsWith(e.getKey()+"/")){
                Object v=e.getValue();boolean found=true;
                for(String p:pointer.substring(e.getKey().length()+1).split("/",-1)){
                    String k=p.replace("~1","/").replace("~0","~");
                    if(v instanceof Map && m(v).containsKey(k))v=m(v).get(k);
                    else if(v instanceof List && k.matches("0|[1-9][0-9]*")) {try{int i=Integer.parseInt(k);if(i>=l(v).size()){found=false;break;}v=l(v).get(i);}catch(NumberFormatException ex){found=false;break;}}
                    else{found=false;break;}
                }
                if(found)return v;
            }
            return ABSENT;
        }
        static final Object ABSENT=new Object();
        Object ref(Object r){Map<String,Object>x=m(r);return pointer(x.get("pointer"))&&byId.containsKey(s(x.get("artifactId")))?atRaw(byId.get(s(x.get("artifactId"))),s(x.get("pointer"))):ABSENT;}
        void fail(String path){fail(path,"LOOKUP_CROSSCHECK_INVALID");} void fail(String path,String code){issue(issues,code,path);}
        List<String> ancestry(String id,List<String>seen){
            Map<String,Object>a=m(byId.get(id));if(a.isEmpty()||seen.contains(id)){fail("/crossCheck/artifacts/"+id);return new ArrayList<String>();}
            if("http-body".equals(a.get("kind")))return new ArrayList<String>(Arrays.asList(id));
            Set<String>out=new LinkedHashSet<String>();List<String>next=new ArrayList<String>(seen);next.add(id);for(Object p:l(a.get("parentIds")))out.addAll(ancestry(s(p),next));return new ArrayList<String>(out);
        }
        List<String> ancestors(String id){return ancestry(id,new ArrayList<String>());}
        boolean refs(Object refs,Object value,String path,boolean missing){
            boolean ok=refs instanceof List&&!l(refs).isEmpty();
            for(Object r:l(refs)){Object v=ref(r);if(!(r instanceof Map)||!pointer(m(r).get("pointer"))||!byId.containsKey(s(m(r).get("artifactId")))||(missing?v!=ABSENT:v==ABSENT||!eq(v,value)))ok=false;}
            if(!ok)fail(path,"LOOKUP_REFERENCE_UNRESOLVED");return ok;
        }
        boolean host(String p,String id){Url u=parseUrl(s(m(m(captures.get(id)).get("request")).get("url")));String h=u==null?null:u.host;return "datatft".equals(p)?("www.datatft.com".equals(h)||"datatft.com".equals(h)):"metatft".equals(p)?("api-hc.metatft.com".equals(h)||"api.metatft.com".equals(h)):("op.gg".equals(h)||"tft-api.op.gg".equals(h));}
        static void sortedIssues(List<Issue> xs){Collections.sort(xs,new java.util.Comparator<Issue>(){@Override public int compare(Issue a,Issue b){for(String[]v:new String[][]{{a.code,b.code},{a.path,b.path},{a.recordId,b.recordId},{a.sourceId,b.sourceId}}){int c=(v[0]==null?"":v[0]).compareTo(v[1]==null?"":v[1]);if(c!=0)return c;}return 0;}});}
        static List<Object> issueObjects(List<Issue>xs){sortedIssues(xs);List<Object>out=new ArrayList<Object>();for(Issue i:xs)out.add(raw(i.toJson()));return out;}
        static String decimal(Object v){
            String text=null;
            if(v instanceof Number){double d=((Number)v).doubleValue();if(Double.isNaN(d)||Double.isInfinite(d)||(Math.floor(d)==d&&Math.abs(d)>9007199254740991d))return null;text=java.math.BigDecimal.valueOf(d).toPlainString();}
            else if(v instanceof String)text=(String)v;
            if(text==null||!text.matches("^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$"))return null;
            try{java.math.BigDecimal d=new java.math.BigDecimal(text);if(Double.isInfinite(d.doubleValue()))return null;return d.stripTrailingZeros().toPlainString();}catch(NumberFormatException ex){return null;}
        }
        static void delete(Map<String,Object> row,String path){String[]parts=path.split("\\.");Map<String,Object>v=row;for(int i=0;i<parts.length-1;i++){Object x=v.get(parts[i]);if(!(x instanceof Map))return;v=m(x);}v.remove(parts[parts.length-1]);}
        private static final Map<String,Object> ALIASES = o("DA_Ahri19", "DA_19_Ahri", "DA_SeraphineIndie19", "DA_Seraphine19_Indie");
        private static final String[] ID_POINTERS = {"/channel", "/release", "/queue", "/queue_id", "/patch",
                "/_metadata/patch", "/_metadata/channel", "/_metadata/release", "/seededFrom"};
        // 校验机械投影与 dataTFT 可比较单元格一一对应，再应用冲突隐藏。
        private void checkOutput(Map<String,Object> observation, Map<String,Object> output, String path) {
            List<String> keys = new ArrayList<String>(NUMERIC.keySet());
            keys.addAll(IDENTITY);
            for (String key : keys) {
                Object value = output;
                for (String part : key.split("\\.")) {
                    if (!m(value).containsKey(part)) { value = ABSENT; break; }
                    value = m(value).get(part);
                }
                Map<String,Object> cell = m(m(observation.get("fields")).get(key));
                if (value != ABSENT && (!cell.containsKey("raw") || !eq(cell.get("raw"), value)
                        || !cellCovered(observation, cell, false))) fail(path + "/" + key);
            }
            if ("board-object".equals(observation.get("entityKind")) && (eq(output.get("cost"), 99d)
                    || Boolean.TRUE.equals(output.get("shopUnit")) || output.containsKey("stats"))) fail(path);
        }
        final Map<String,Set<String>> poolMembers = new LinkedHashMap<String,Set<String>>();
        final Map<String,MetaRows> metaRows = new HashMap<String,MetaRows>();
        final Map<Map<String,Object>,Set<String>> voteRoots = new IdentityHashMap<Map<String,Object>,Set<String>>();
        void checkMetaRoots(Set<String> good, List<Issue> diagnostics) {
            List<Json> pools = new ArrayList<Json>();
            for (String id : new ArrayList<String>(good)) {
                Map<String,Object> request = m(m(captures.get(id)).get("request"));
                Url url = parseUrl(s(request.get("url")));
                if (url == null || url.duplicateKeys() || !url.firstParams().equals(request.get("identity"))) good.remove(id);
            }
            for (String family : META_ENDPOINTS.keySet()) {
                for (String id : new ArrayList<String>(good)) {
                    Url url = parseUrl(s(m(m(captures.get(id)).get("request")).get("url")));
                    if (url == null || !META_ENDPOINTS.get(family).equals(url.path)) continue;
                    Json e = json(captures.get(id));
                    List<Issue> errors = new ArrayList<Issue>();
                    metaClusterIdentity(family, e, url, pools, errors);
                    MetaRows rows = metaRowIdentity(family, e, errors);
                    if (!errors.isEmpty()) {
                        good.remove(id);
                        for (Issue error : errors) issue(diagnostics, error.code, error.path, id);
                    } else if ("metatft-pool".equals(family)) {
                        pools.add(e);
                        Set<String> members = new HashSet<String>();
                        for (Json member : poolIds(e)) members.add(member.str);
                        poolMembers.put(id, members);
                    } else if (rows != null) metaRows.put(id, rows);
                }
            }
        }
        boolean canVote(String table, Map<String,Object> observation, Object ref, String root) {
            String provider = s(observation.get("provider"));
            if (!qualifiedRoots.get(provider).contains(root)) return false;
            if (!"metatft".equals(provider)) return true;
            MetaRows rows = metaRows.get(root);
            Set<String> members = poolMembers.get(root);
            if (rows == null && members == null) return true;
            String artifact = s(m(ref).get("artifactId")), pointer = s(m(ref).get("pointer"));
            if (!root.equals(artifact)) {
                if (pointer == null || !pointer.matches("/references/(?:0|[1-9][0-9]*)/rawId")) return false;
                pointer = s(atRaw(byId.get(artifact), pointer.replace("/rawId", "/sourcePointer")));
            }
            if (pointer == null) return false;
            if (rows != null) {
                if (!rows.table.equals(table) || !table.substring(0, table.length() - 1).equals(observation.get("entityKind"))
                        || !observation.get("rawId").equals(rows.ids.get(pointer))) return false;
                return !"augments".equals(table) || "augment".equals(atRaw(captures.get(root),
                        pointer.substring(0, pointer.length() - 2) + "type"));
            }
            if (!pointer.matches("/results/data/cluster_details/[0-9]+/.*")) return false;
            return members.contains(pointer.split("/", -1)[4]);
        }
        Json assess(List<Json> evidence,List<Json>converters){
            List<Object>artifacts=copyList(facts.get("artifacts"));
            if(!eq(facts.get("schemaVersion"),1d)||!"lookup-crosscheck-v1".equals(facts.get("ruleId"))||!eq(facts.get("target"),o("set","TFTSet19","patch","19.1c"))||!(facts.get("providers")instanceof Map)||!(facts.get("observations")instanceof Map)||!(facts.get("aliases")instanceof List)||!(facts.get("cascades")instanceof List)||artifacts.isEmpty())fail("/crossCheck");
            for(Json e:evidence)checkEvidence(e,"cross-check",issues);
            if(captures.size()!=evidence.size())fail("/evidence/id");
            for(Object ao:artifacts){Map<String,Object>a=m(ao);String id=s(a.get("id"));
                if(!(ao instanceof Map)||id==null||!ID.matcher(id).matches()||byId.containsKey(id)||!(a.get("sha256")instanceof String)||!HEX.matcher((String)a.get("sha256")).matches()||!integer(json(a.get("bytes")))||!(a.get("observed")instanceof Map)||!(a.get("parentIds")instanceof List)||new HashSet<Object>(l(a.get("parentIds"))).size()!=l(a.get("parentIds")).size()||!("http-body".equals(a.get("kind"))||"derived-json".equals(a.get("kind")))){fail("/crossCheck/artifacts");continue;}
                byId.put(id,ao);
                for(Map.Entry<String,Object>e:m(a.get("observed")).entrySet()){
                    if(!pointer(e.getKey()))fail("/crossCheck/artifacts/"+id+"/observed");
                    String ptr = e.getKey();
                    for (int i = ptr.indexOf('/'); i >= 0; i = ptr.indexOf('/', i + 1)) {
                        String prefix = ptr.substring(0, i);
                        Map<String,Object> observed = m(a.get("observed"));
                        if (observed.containsKey(prefix)) {
                            Object value = atRaw(o("observed", o(prefix, observed.get(prefix))), ptr);
                            if (value == ABSENT || !eq(value, e.getValue())) fail("/crossCheck/artifacts/" + id + "/observed");
                        }
                    }
                }
                if("http-body".equals(a.get("kind"))){Map<String,Object>e=m(captures.get(id));if(!l(a.get("parentIds")).isEmpty()||e.isEmpty()||!eq(e.get("sha256"),a.get("sha256"))||!eq(e.get("bytes"),a.get("bytes"))||!eq(e.get("observed"),a.get("observed")))fail("/crossCheck/artifacts/"+id);}
                else{boolean converter=false;for(Json c:converters)if(isObj(c)&&txt(a.get("converterId"))&&eq(raw(c.get("id")),a.get("converterId")))converter=true;if(l(a.get("parentIds")).isEmpty()||!converter)fail("/crossCheck/artifacts/"+id);}
            }
            for(Json e:evidence)if(!byId.containsKey(e.stringOf("id")))fail("/crossCheck/artifacts/"+e.stringOf("id"));
            for(Object a:artifacts)ancestors(s(m(a).get("id")));
            Map<String,Set<String>> qualified=new LinkedHashMap<String,Set<String>>();qualifiedRoots=qualified;Map<String,Object>providers=new LinkedHashMap<String,Object>();List<Object>basis=new ArrayList<Object>();
            for(String p:PROVIDERS){Map<String,Object>decl=m(m(facts.get("providers")).get(p));List<Object>refs=copyList(decl.get("identityRefs"));List<Issue>pi=new ArrayList<Issue>();Map<String,List<Object>> roots=new LinkedHashMap<String,List<Object>>();
                if(decl.isEmpty()||!(decl.get("identityRefs")instanceof List))fail("/crossCheck/providers/"+p);
                for(Object ro:refs){Map<String,Object>r=m(ro);Object v=ref(ro);if(v==ABSENT){fail("/crossCheck/providers/"+p+"/identityRefs","LOOKUP_REFERENCE_UNRESOLVED");continue;}
                    for(String id:ancestors(s(r.get("artifactId")))){if(!host(p,id)){fail("/crossCheck/providers/"+p+"/identityRefs");continue;}if(!roots.containsKey(id))roots.put(id,new ArrayList<Object>());roots.get(id).add(o("ref",ro,"value",v));}}
                Set<String>good=new LinkedHashSet<String>(),exact=new LinkedHashSet<String>();boolean rejected=false,unavailable=false;
                for (Map.Entry<String,Object> capture : captures.entrySet()) if (host(p, capture.getKey())) {
                    for (String ptr : ID_POINTERS) {
                        Object value = atRaw(capture.getValue(), ptr);
                        if (value != ABSENT && pbeValue(json(value))) { issue(pi, "SOURCE_PBE", ptr); rejected = true; }
                    }
                    Map<String,Object> request = m(m(capture.getValue()).get("request"));
                    for (Map.Entry<String,Object> kv : m(request.get("identity")).entrySet()) if (pbeValue(json(kv.getValue()))) {
                        issue(pi, "SOURCE_PBE", "/request/identity/" + escape(kv.getKey())); rejected = true;
                    }
                }
                for(Map.Entry<String,List<Object>> root:roots.entrySet()){String id=root.getKey();boolean set=false,patch=false,archived=false,responseQueue=false,metaSet=false,tierSet=false,config=false;Map<String,Object>e=m(captures.get(id));Url request=parseUrl(s(m(e.get("request")).get("url")));if(!eq(e.get("httpStatus"),200d)){unavailable=true;continue;}
                    for(Object pair:root.getValue()){Map<String,Object>r=m(m(pair).get("ref"));Object v=m(pair).get("value");String ptr=s(r.get("pointer")),k=ptr.substring(ptr.lastIndexOf('/')+1);
                        if(Arrays.asList("set","season","tft_set","patch","version","currentPatch","channel","release","queue","queue_id","archived").contains(k)&&pbeValue(json(v))){issue(pi,"SOURCE_PBE",ptr);rejected=true;}
                        if(Arrays.asList("set","season","tft_set").contains(k)){if(eq(v,19d)||"TFTSet19".equals(v)||"S19".equals(v))set=true;else if(v!=null&&!"Unknown".equals(v)){issue(pi,"SOURCE_NON_S19",ptr);rejected=true;}}
                        if("archived".equals(k)){if(Boolean.FALSE.equals(v))archived=true;else if(Boolean.TRUE.equals(v)){issue(pi,"LOOKUP_ID_CONFLICT",ptr);rejected=true;}}
                        if (id.equals(r.get("artifactId"))) {
                            if ("/queue_id".equals(ptr)) responseQueue = ranked(json(v));
                            if ("/tft_set".equals(ptr) && "TFTSet19".equals(v)) metaSet = true;
                            if ("/tier_list_set".equals(ptr)) tierSet = "TFTSet19".equals(v);
                        }
                        if("datatft".equals(p)&&id.equals(r.get("artifactId"))&&"/platforms/tft/versions/19".equals(ptr)){if("19.1c".equals(v)){set=true;patch=true;config=true;basis.add(o("evidenceId",r.get("artifactId"),"pointer",ptr));}else{if(pbeValue(json(v)))issue(pi,"SOURCE_PBE",ptr);issue(pi,"PATCH_CONFLICT",ptr);rejected=true;}}
                        if(Arrays.asList("patch","version","currentPatch").contains(k)){boolean exactPatch="19.1c".equals(v)||v instanceof Map&&"19.1".equals(m(v).get("patch"))&&"c".equals(m(v).get("b_patch_version"));if(exactPatch){if(!"metatft".equals(p))patch=true;}else if(v instanceof String&&((String)v).matches("^19\\.\\d+[abc]?$")&&!("metatft".equals(p)&&"19.1".equals(v))){issue(pi,"PATCH_CONFLICT",ptr);rejected=true;}}
                        if("metatft".equals(p)&&id.equals(r.get("artifactId"))&&"/resolved_patch".equals(ptr)&&v instanceof Map){Map<String,Object>vp=m(v);if("19.1".equals(vp.get("patch"))&&"c".equals(vp.get("b_patch_version")))patch=true;else if(vp.get("patch")instanceof String&&(!"19.1".equals(vp.get("patch"))||vp.get("b_patch_version")!=null&&!"".equals(vp.get("b_patch_version"))&&!"c".equals(vp.get("b_patch_version")))){issue(pi,"PATCH_CONFLICT",ptr);rejected=true;}}
                    }
                    String path=request==null?"":request.path;Map<String,String>query=request==null?Collections.<String,String>emptyMap():request.firstParams();
                    boolean metaEndpoint=META_ENDPOINTS.containsValue(path),noQuery="/tft-stat-api/augments_tiers".equals(path);
                    if(patch)exact.add(id);
                    List<String> allowed = "/tft-comps-api/comp_details".equals(path)
                            ? Arrays.asList("queue", "cluster_id", "comp")
                            : Arrays.asList("queue", "patch", "days", "permit_filter_adjustment", "tft_set");
                    boolean requestQueue = noQuery ? tierSet && !request.hasSearch()
                            : "1100".equals(query.get("queue")) && allowed.containsAll(query.keySet());
                    String qp = query.get("patch");
                    boolean queryPatch = qp == null || "current".equals(qp) || qp.startsWith("19.") || qp.startsWith("rls-19.");
                    if (set && "GET".equals(m(e.get("request")).get("method")) && ("metatft".equals(p)
                            ? request != null && "api-hc.metatft.com".equals(request.host) && metaSet && responseQueue && metaEndpoint
                                && (!query.containsKey("tft_set") || "TFTSet19".equals(query.get("tft_set"))) && requestQueue && queryPatch
                            : "datatft".equals(p) ? config : patch && archived)) good.add(id);
                }
                if ("metatft".equals(p)) checkMetaRoots(good, pi);
                if(good.isEmpty()&&!rejected)issue(pi,"SOURCE_UNKNOWN","/crossCheck/providers/"+p);
                qualified.put(p,rejected?new LinkedHashSet<String>():good);exactRoots.put(p,rejected?new LinkedHashSet<String>():exact);providers.put(p,o("state",rejected?"rejected":!good.isEmpty()?"usable":unavailable?"unavailable":"unknown","issues",issueObjects(pi),"identityRefs",refs));
            }
            if(qualified.get("datatft").isEmpty()){fail("/crossCheck/providers/datatft","SOURCE_UNKNOWN");for(Object i:l(m(providers.get("datatft")).get("issues")))if(Arrays.asList("SOURCE_PBE","SOURCE_NON_S19","PATCH_CONFLICT").contains(m(i).get("code")))issue(issues,s(m(i).get("code")),s(m(i).get("path")));}
            List<Object>aliases=copyList(facts.get("aliases"));Map<String,String>aliasMap=new LinkedHashMap<String,String>();
            for (Object item : aliases) {
                Map<String,Object> a = m(item), proof = m(a.get("basis"));
                String from = s(a.get("from")), to = s(a.get("to"));
                if (!txt(from) || !txt(to) || !to.equals(ALIASES.get(from)) || aliasMap.containsKey(from)
                        || !qualified.get("datatft").contains(proof.get("artifactId"))
                        || !("/gameData/seasonRules/19/heroAliases/" + escape(from)).equals(proof.get("pointer"))
                        || !to.equals(ref(proof))) fail("/crossCheck/aliases", "LOOKUP_ALIAS_INVALID");
                else aliasMap.put(from, to);
            }
            for(String to:aliasMap.values())if(aliasMap.containsKey(to))fail("/crossCheck/aliases","LOOKUP_ALIAS_INVALID");
            List<Object>rows=new ArrayList<Object>();Map<String,Object>counts=new LinkedHashMap<String,Object>(),normalized=new LinkedHashMap<String,Object>();
            for(String table:TABLES){Object input=m(facts.get("observations")).get(table);List<Object>obs=copyList(input);normalized.put(table,obs);Map<String,List<Map<String,Object>>>groups=new java.util.TreeMap<String,List<Map<String,Object>>>();if(!(input instanceof List))fail("/crossCheck/observations/"+table);
                for(int i=0;i<obs.size();i++){Map<String,Object>a=m(obs.get(i));String path="/crossCheck/observations/"+table+"/"+i,p=s(a.get("provider")),rawId=s(a.get("rawId"));
                    if(!(obs.get(i)instanceof Map)||!PROVIDERS.contains(p)||!txt(rawId)||!txt(a.get("canonicalId"))||!Arrays.asList("unit","board-object","item","trait","augment").contains(a.get("entityKind"))||!(a.get("fields")instanceof Map)){fail(path);continue;}
                    boolean validId = refs(a.get("refs"),rawId,path+"/refs",false);String id=aliasMap.containsKey(rawId)?aliasMap.get(rawId):rawId;
                    for(Map.Entry<String,Object> field:m(a.get("fields")).entrySet()){Map<String,Object>c=m(field.getValue());String st=s(c.get("state"));boolean empty="".equals(c.get("raw"))||c.get("raw")instanceof List&&l(c.get("raw")).isEmpty();if(!(field.getValue()instanceof Map)||!Arrays.asList("value","missing","null","empty").contains(st)||"value".equals(st)&&(!c.containsKey("raw")||c.get("raw")==null||empty)||"missing".equals(st)&&c.containsKey("raw")||"null".equals(st)&&(!c.containsKey("raw")||c.get("raw")!=null)||"empty".equals(st)&&!empty)fail(path+"/fields/"+field.getKey());else refs(c.get("refs"),c.get("raw"),path+"/fields/"+field.getKey(),"missing".equals(st));}
                    // 悬空引用只报 refs，断裂父链已在独立的全图校验中报告。
                    Set<String> roots = new HashSet<String>();
                    if (validId) for (Object ro : l(a.get("refs"))) {
                        for (String root : ancestors(s(m(ro).get("artifactId")))) {
                            if (canVote(table, a, ro, root)) roots.add(root);
                        }
                    }
                    voteRoots.put(a, roots);
                    boolean usable = !roots.isEmpty();
                    if(!groups.containsKey(id))groups.put(id,new ArrayList<Map<String,Object>>());groups.get(id).add(o("o",a,"mismatch",!eq(a.get("canonicalId"),id),"usable",usable));
                }
                int accepted=0,excludedCount=0,hidden=0;
                for(Map.Entry<String,List<Map<String,Object>>>group:groups.entrySet()){String id=group.getKey();List<Map<String,Object>>active=new ArrayList<Map<String,Object>>(),d=new ArrayList<Map<String,Object>>();List<Issue>ri=new ArrayList<Issue>();for(Map<String,Object>x:group.getValue())if(Boolean.TRUE.equals(x.get("usable"))){active.add(m(x.get("o")));if("datatft".equals(m(x.get("o")).get("provider")))d.add(m(x.get("o")));}
                    List<Object>matched=new ArrayList<Object>(),notCovered=new ArrayList<Object>();for(String p:PROVIDERS){boolean has=false;for(Map<String,Object>a:active)if(p.equals(a.get("provider")))has=true;if(has)matched.add(p);else{notCovered.add(p);ri.add(new Issue("LOOKUP_NOT_COVERED","/crossCheck/"+table+"/"+id,id,p));}}
                    String rowPath="/crossCheck/"+table+"/"+id;
                    if(d.size()!=1||!matched.contains("datatft")||matched.size()<2)issue(ri,"LOOKUP_INSUFFICIENT_MATCH",rowPath,id);
                    Set<Object>kinds=new HashSet<Object>();boolean bad=false;for(Map<String,Object>x:group.getValue())if(Boolean.TRUE.equals(x.get("usable")) && Boolean.TRUE.equals(x.get("mismatch")))bad=true;for(Map<String,Object>a:active){kinds.add(a.get("entityKind"));String kind=s(a.get("entityKind"));if("units".equals(table)?!Arrays.asList("unit","board-object").contains(kind):!table.substring(0,table.length()-1).equals(kind))bad=true;}if(bad||kinds.size()>1||d.size()>1)issue(ri,"LOOKUP_ID_CONFLICT",rowPath,id);
                    Map<String,Object>fields=new LinkedHashMap<String,Object>();
                    // 身份字段报告与 JS 同构（shared/snapshot-eligibility.mjs:566-606）：refs 覆盖全部可读单元；
                    // values 只取 covered && state=value；trace 优先 dataTFT，再取第一个 value 单元；
                    // rawValue/rawType 与比较状态分开保存，字符串 "0.85" 绝不被当成投影 0.85。
                    for(String field:IDENTITY){
                        List<Map<String,Object>>cells=new ArrayList<Map<String,Object>>(),values=new ArrayList<Map<String,Object>>();
                        List<Object>refs=new ArrayList<Object>();
                        for(Map<String,Object>a:active){
                            Object cellObj=m(a.get("fields")).get(field);
                            if(!(cellObj instanceof Map))continue;
                            Map<String,Object>c=m(cellObj);
                            cells.add(o("provider",a.get("provider"),"cell",c,"covered",Boolean.valueOf(cellCovered(a,c,false))));
                            refs.addAll(l(c.get("refs")));
                        }
                        for(Map<String,Object>x:cells)if(Boolean.TRUE.equals(x.get("covered"))&&"value".equals(m(x.get("cell")).get("state")))values.add(x);
                        List<Object>acqNorm=new ArrayList<Object>();boolean conflict=false;
                        for(Map<String,Object>x:values){Object v=m(x.get("cell")).get("raw");if(v instanceof List){List<Object>sort=copyList(v);Collections.sort(sort,new java.util.Comparator<Object>(){public int compare(Object p,Object q){return String.valueOf(p).compareTo(String.valueOf(q));}});v=sort;}acqNorm.add(v);}
                        for(int i=1;i<acqNorm.size();i++)if(!eq(acqNorm.get(i),acqNorm.get(0)))conflict=true;
                        List<Map<String,Object>>dataTft=new ArrayList<Map<String,Object>>();Set<Object>matchedProviders=new LinkedHashSet<Object>();
                        for(Map<String,Object>x:values){matchedProviders.add(x.get("provider"));if("datatft".equals(x.get("provider")))dataTft.add(x);}
                        boolean hasD=d.size()==1&&dataTft.size()==1;String state;List<Issue>fi=new ArrayList<Issue>();
                        if(conflict){state="conflict";issue(fi,"LOOKUP_ID_CONFLICT",rowPath+"/"+field,id);issue(ri,"LOOKUP_ID_CONFLICT",rowPath+"/"+field,id);}
                        else if(values.isEmpty())state="missing";
                        else if(!hasD){state="uncovered";issue(fi,"LOOKUP_NOT_COVERED",rowPath+"/"+field,id);}
                        else if(matchedProviders.size()>=2)state="checked";
                        else{state="unchecked";issue(fi,"LOOKUP_FIELD_UNCHECKED",rowPath+"/"+field,id);}
                        Map<String,Object>trace=dataTft.isEmpty()?(values.isEmpty()?null:m(values.get(0).get("cell"))):m(dataTft.get(0).get("cell"));
                        Map<String,Object>report=o("state",state,"refs",refs,"issues",issueObjects(fi));
                        if(trace!=null&&"value".equals(trace.get("state"))){report.put("rawValue",raw(json(trace.get("raw"))));report.put("rawType",jsType(trace.get("raw")));}
                        fields.put(field,report);
                    }
                    Map<String,Object>outputCell=d.isEmpty()?Collections.<String,Object>emptyMap():m(m(d.get(0).get("fields")).get("$output"));Map<String,Object>output=outputCell.get("raw")instanceof Map?m(raw(json(outputCell.get("raw")))):null;
                    if(d.size()==1&&(output==null||!id.equals(output.get("apiName"))||!"value".equals(outputCell.get("state"))||!cellCovered(d.get(0),outputCell,false))){fail(rowPath+"/$output");issue(ri,"LOOKUP_ID_CONFLICT",rowPath,id);}
                    if (d.size() == 1 && output != null) checkOutput(d.get(0), output, rowPath + "/$output");
                    Set<String>keys=new java.util.TreeSet<String>();for(Map<String,Object>a:active)keys.addAll(m(a.get("fields")).keySet());keys.remove("$output");keys.removeAll(IDENTITY);
                    for(String field:keys){List<Object>refs=new ArrayList<Object>();List<Issue>fi=new ArrayList<Issue>();List<Map<String,Object>>comparables=new ArrayList<Map<String,Object>>();for(Map<String,Object>a:active){Map<String,Object>c=m(m(a.get("fields")).get(field));if(c.isEmpty())continue;refs.addAll(l(c.get("refs")));if(cellCovered(a,c,true)&&"value".equals(c.get("state"))&&scope(c.get("scope"),field)&&decimal(c.get("raw"))!=null)comparables.add(o("provider",a.get("provider"),"value",decimal(c.get("raw"))));}
                        Map<String,Object>dc=d.isEmpty()?Collections.<String,Object>emptyMap():m(m(d.get(0).get("fields")).get(field));boolean hasD=d.size()==1&&cellCovered(d.get(0),dc,true)&&"value".equals(dc.get("state"))&&(!NUMERIC.containsKey(field)||decimal(dc.get("raw"))!=null&&scope(dc.get("scope"),field));Set<Object>values=new HashSet<Object>(),ps=new HashSet<Object>();for(Map<String,Object>c:comparables){values.add(c.get("value"));ps.add(c.get("provider"));}boolean conflict=values.size()>1,checked=ps.size()>=2;String state=conflict?"hidden-conflict":checked&&hasD?"checked":hasD?"unchecked":"missing";
                        if(conflict){issue(fi,"LOOKUP_FIELD_CONFLICT",rowPath+"/"+field,id);hidden++;if(output!=null)delete(output,field);}else if("unchecked".equals(state))issue(fi,"LOOKUP_FIELD_UNCHECKED",rowPath+"/"+field,id);else if("missing".equals(state)&&output!=null&&NUMERIC.containsKey(field))delete(output,field);
                        // 数值字段与 JS 同构（shared/snapshot-eligibility.mjs:628-641）：原值+类型与小数投影
                        // 分开保存；冲突/missing 只删 $output 字段，rawValue 始终是原件里的那个值。
                        Map<String,Object>rawCell=null;
                        if(d.size()==1&&!dc.isEmpty()&&"value".equals(dc.get("state")))rawCell=dc;
                        if(rawCell==null)for(Map<String,Object>a:active){Object cellObj=m(a.get("fields")).get(field);if(!(cellObj instanceof Map))continue;if("value".equals(m(cellObj).get("state"))){rawCell=m(cellObj);break;}}
                        Map<String,Object>fieldReport=o("state",state,"refs",refs,"issues",issueObjects(fi));
                        if(rawCell!=null){fieldReport.put("rawValue",raw(json(rawCell.get("raw"))));fieldReport.put("rawType",jsType(rawCell.get("raw")));}
                        fields.put(field,fieldReport);
                    }
                    boolean excluded=false;for(Issue i:ri)if("LOOKUP_ID_CONFLICT".equals(i.code)||"LOOKUP_INSUFFICIENT_MATCH".equals(i.code))excluded=true;Map<String,Object>row=o("key",table+":"+id,"table",table,"canonicalId",id,"disposition",excluded?"excluded":"accepted","matchedSources",matched,"notCoveredSources",notCovered,"issues",issueObjects(ri),"fields",fields);if(!excluded&&output!=null)row.put("output",output);if(excluded)excludedCount++;else accepted++;rows.add(row);
                }
                counts.put(table,o("candidates",groups.size(),"accepted",accepted,"excluded",excludedCount,"hiddenFields",hidden));if(accepted==0)fail("/crossCheck/counts/"+table,"SOURCE_UNKNOWN");
            }
            List<Object>cascades=copyList(facts.get("cascades"));
            Map<String,Set<String>>acceptedIds=new LinkedHashMap<String,Set<String>>();for(String t:TABLES)acceptedIds.put(t,new HashSet<String>());for(Object ro:rows)if("accepted".equals(m(ro).get("disposition")))acceptedIds.get(s(m(ro).get("table"))).add(s(m(ro).get("canonicalId")));
            for(Object ro:rows){Map<String,Object>r=m(ro);if(!(r.get("output")instanceof Map))continue;Map<String,Object>out=m(r.get("output")),relations=o("traitApiNames","traits","associatedTraits","traits","composition","items");if("traits".equals(r.get("table")))relations.put("units","units");for(Map.Entry<String,Object>rel:relations.entrySet()){String field=rel.getKey(),target=s(rel.getValue());if(!(out.get(field)instanceof List))continue;Set<String>badIds=new java.util.TreeSet<String>();for(Object value:l(out.get(field))){String id=value instanceof String?(String)value:s(m(value).get("unit"));if(!acceptedIds.get(target).contains(id))badIds.add(String.valueOf(id));}if(badIds.isEmpty())continue;out.remove(field);if("traitApiNames".equals(field))out.remove("traits");List<Object>causes=new ArrayList<Object>();for(String id:badIds)causes.add(target+":"+id);Map<String,Object>c=o("path","api/lookups.json","recordId",r.get("key")+"#/"+field,"issue",o("code","LOOKUP_REFERENCE_UNRESOLVED","path","api/lookups.json/data/"+r.get("table")+"/"+r.get("canonicalId")+"/"+field,"recordId",r.get("canonicalId")),"causedBy",causes);boolean exists=false;for(Object old:cascades)if(eq(old,c))exists=true;if(!exists)cascades.add(c);}}
            for(Object co:cascades){Map<String,Object>c=m(co);boolean bad=!(co instanceof Map)||!apiPath(s(c.get("path")))||!txt(c.get("recordId"))||!(c.get("issue")instanceof Map)||!txt(m(c.get("issue")).get("code"))||!(c.get("causedBy")instanceof List)||l(c.get("causedBy")).isEmpty();for(Object k:l(c.get("causedBy"))){boolean found=k instanceof String&&((String)k).matches("^(units|items|traits|augments):.+$");for(Object ro:rows)if(eq(m(ro).get("key"),k)&&"accepted".equals(m(ro).get("disposition")))found=false;if(!found)bad=true;}if(bad)fail("/crossCheck/cascades");}
            Map<String,Object>report=o("schemaVersion",1,"ruleId","lookup-crosscheck-v1","target",o("set","TFTSet19","patch","19.1c"),"providers",providers,"artifacts",artifacts,"aliases",aliases,"observations",normalized,"rows",rows,"counts",counts,"cascades",cascades);
            for(String key:new String[]{"rows","counts"})if(facts.containsKey(key)&&!eq(facts.get(key),report.get(key)))fail("/crossCheck/"+key);if(facts.containsKey("rows")&&!eq(facts.get("providers"),providers))fail("/crossCheck/providers");
            String state="verified";for(Issue i:issues)if(Arrays.asList("LOOKUP_CROSSCHECK_INVALID","LOOKUP_ALIAS_INVALID","LOOKUP_REFERENCE_UNRESOLVED","ELIGIBILITY_INVALID","SOURCE_PBE","SOURCE_NON_S19","PATCH_CONFLICT").contains(i.code))state="rejected";if(!"rejected".equals(state)&&!issues.isEmpty())state="unknown";
            Object patch=basis.isEmpty()?o("status","unknown","base",null,"sub",null,"basis",new ArrayList<Object>()):o("status","exact","base","19.1","sub","c","basis",basis);
            List<Object>ev=new ArrayList<Object>(),cv=new ArrayList<Object>();for(Json e:evidence)ev.add(raw(e));for(Json c:converters)cv.add(raw(c));return json(o("family","lookup","ruleId",SOURCE_RULES.get("lookup"),"method","cross-check","state",state,"issues",issueObjects(issues),"evidence",ev,"converters",cv,"patchInfo",patch,"crossCheck",report));
        }
        boolean cellCovered(Map<String,Object> observation, Map<String,Object> cell, boolean exact) {
            Set<String> roots = voteRoots.get(observation);
            for (Object ref : l(cell.get("refs"))) {
                String artifact = s(m(ref).get("artifactId"));
                if (!byId.containsKey(artifact)) continue;
                for (String root : ancestors(artifact)) {
                    if (roots.contains(root) && (!exact || exactRoots.get(observation.get("provider")).contains(root))) return true;
                }
            }
            return false;
        }
        static boolean scope(Object scope,String field){return NUMERIC.containsKey(field)&&eq(scope,o("meaning",field,"unit",NUMERIC.get(field),"level","base","state","base","patch","19.1c"));}
        private static final Map<String,Object> SCALAR = o("unit", "units", "units", "units", "itemName", "items",
                "itemNames", "items", "hexId", "augments", "trait", "traits", "metadataId", "units");
        private static final Map<String,Object> LISTS = o("traitApiNames", "traits", "associatedTraits", "traits", "composition", "items",
                "units", "units", "items", "items", "augments", "augments", "buildName", "items", "stars", "units",
                "stars_4", "units", "augmentPriority", "augments");
        private static final List<String> SKIP = Arrays.asList("eligibility", "_metadata", "sourceProvenance", "_dataTFT", "diagnostics", "warnings");
        static void actual(String p, Json data, Json sources, List<Issue> issues) {
            Json source = sources.get("lookup");
            if (source == null || !"lookup".equals(source.stringOf("family")) || !"cross-check".equals(source.stringOf("method"))) return;
            Map<String,Set<String>> sets = new LinkedHashMap<String,Set<String>>();
            Map<String,Json> rows = new LinkedHashMap<String,Json>();
            for (String t : TABLES) sets.put(t, new HashSet<String>());
            for (Json row : source.get("crossCheck").get("rows").list()) if ("accepted".equals(row.stringOf("disposition"))) {
                sets.get(row.stringOf("table")).add(row.stringOf("canonicalId"));
                rows.put(row.stringOf("key"), row.get("output"));
            }
            if ("api/lookups.json".equals(p)) for (String t : TABLES) {
                Json actual = data == null ? null : data.get(t);
                Set<String> ids = new HashSet<String>();
                if (isArr(actual)) for (Json item : actual.list()) ids.add(item.stringOf("apiName"));
                if (!isArr(actual) || actual.list().size() != sets.get(t).size() || !ids.equals(sets.get(t)))
                    issue(issues, "CONTENT_BINDING_MISMATCH", p + "/data/" + t);
                if (isArr(actual)) for (Json item : actual.list()) {
                    String id = item.stringOf("apiName");
                    if (id == null || !equal(rows.get(t + ":" + id), item)) issue(issues, "CONTENT_BINDING_MISMATCH", p + "/data/" + t, id);
                }
            }
            if (!"api/meta.json".equals(p)) visit(raw(data), p, p + "/data", null, sets, issues);
        }
        static void checkId(String table, Object id, String path, Map<String,Set<String>> sets, List<Issue> issues) {
            if (table != null && id instanceof String && !sets.get(table).contains(id))
                issue(issues, "CONTENT_BINDING_MISMATCH", path, (String) id);
        }
        static void visit(Object value, String p, String path, String hint, Map<String,Set<String>> sets, List<Issue> issues) {
            if (value instanceof List) {
                int i = 0;
                for (Object x : l(value)) {
                    String child = path + "/" + i++;
                    if (x instanceof String) {
                        boolean activated = "activated".equals(hint);
                        checkId(activated ? "traits" : hint, activated ? ((String)x).replaceFirst("_\\d+$", "") : x, child, sets, issues);
                    } else visit(x, p, child, null, sets, issues);
                }
                return;
            }
            boolean comp = "api/comps.json".equals(p) || p.startsWith("api/comps/") || "api/datatft.json".equals(p);
            for (Map.Entry<String,Object> entry : m(value).entrySet()) {
                String k = entry.getKey(); Object x = entry.getValue();
                if (SKIP.contains(k)) continue;
                String next = path + "/" + escape(k);
                checkId(s(SCALAR.get(k)), x, next, sets, issues);
                if ("name".equals(k) && comp) {
                    Object type = m(value).get("type");
                    checkId("unit".equals(type) ? "units" : "trait".equals(type) ? "traits" : null, x, next, sets, issues);
                }
                if ("id".equals(k) && ("api/augments.json".equals(p) || "api/augmentRanking.json".equals(p)) && path.matches(".*/content/\\d+$"))
                    checkId("augments", x, next, sets, issues);
                if (("unit_list".equals(k) || "units_list".equals(k)) && x instanceof String)
                    for (String id : ((String)x).split("&", -1)) checkId("units", id, next, sets, issues);
                if (x instanceof Map && ("positioningCandidates".equals(k) || ("api/unitItems.json".equals(p) && ("units".equals(k) || "itemNames".equals(k)))))
                    for (String id : m(x).keySet()) checkId("itemNames".equals(k) ? "items" : "units", id, next + "/" + escape(id), sets, issues);
                visit(x, p, next, "traits".equals(k) && comp ? "activated" : s(LISTS.get(k)), sets, issues);
            }
        }
    }

    // ------------------------------------------------------------------ assess

    static Json assessSourceEligibility(Json input) {
        Json source = isObj(input) ? input : Json.object();
        String family = source.stringOf("family");
        boolean known = family != null && SOURCE_RULES.containsKey(family);
        List<Issue> issues = new ArrayList<Issue>();
        if (!known) issue(issues, "SOURCE_UNKNOWN", "/family");
        Json captures = source.get("captures");
        List<Json> evidence = isArr(captures) ? new ArrayList<Json>(captures.list()) : new ArrayList<Json>();
        if (!isArr(captures) || evidence.isEmpty()) issue(issues, "SOURCE_UNKNOWN", "/evidence");
        Json converterFacts = source.get("converterFacts");
        List<Json> converters = convertersChecked(
                converterFacts == null ? Json.array(Collections.<Json>emptyList()) : converterFacts, issues);
        if ("lookup".equals(family) && source.has("crossCheckFacts")) {
            Json facts = source.get("crossCheckFacts");
            Json evKey = captures == null ? Json.NULL : captures;
            Json cvKey = converterFacts == null ? Json.NULL : converterFacts;
            boolean active = Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get());
            if (active) {
                IdentityHashMap<Json, IdentityHashMap<Json, Json>> byEv = XCHECK_CACHE.get().get(facts);
                if (byEv != null) {
                    IdentityHashMap<Json, Json> byCv = byEv.get(evKey);
                    if (byCv != null && byCv.containsKey(cvKey)) return byCv.get(cvKey);
                }
            }
            Json computed = new XCheck(facts, evidence, issues).assess(evidence, converters);
            if (active) {
                IdentityHashMap<Json, IdentityHashMap<Json, Json>> byEv = XCHECK_CACHE.get().get(facts);
                if (byEv == null) { byEv = new IdentityHashMap<Json, IdentityHashMap<Json, Json>>(); XCHECK_CACHE.get().put(facts, byEv); }
                IdentityHashMap<Json, Json> byCv = byEv.get(evKey);
                if (byCv == null) { byCv = new IdentityHashMap<Json, Json>(); byEv.put(evKey, byCv); }
                byCv.put(cvKey, computed);
            }
            return computed;
        }
        Json related = source.get("relatedSources");
        Json relatedSources = isObj(related) ? related : Json.object();
        Set<String> ids = new HashSet<String>();
        for (Json capture : evidence) {
            checkEvidence(capture, family == null ? "" : family, issues);
            String id = capture == null ? null : text(capture.get("id"));
            if (ids.contains(id)) issue(issues, "ELIGIBILITY_INVALID", "/evidence/id");
            ids.add(id);
            Json httpStatus = capture == null ? null : capture.get("httpStatus");
            if (httpStatus == null || !httpStatus.isNum() || httpStatus.num != 200d || !known
                    || !isObj(capture.get("observed"))) continue;
            if ("lookup".equals(family) || family.contains("unproven")
                    || "metatft-catalog".equals(family) || "opgg-recommended".equals(family)
                    || family.startsWith("datatft-")) {
                issue(issues, "SOURCE_UNKNOWN", "/formal-release-proof");
            } else if (family.startsWith("metatft-")) {
                metaPredicate(family, capture, relatedSources, issues);
            } else {
                opggPredicate(family, capture, relatedSources, issues);
            }
        }
        for (String pointer : new String[]{"/tft_set", "/cluster_id", "/metadata/generation/runId",
                "/metadata/generation/artifactVersion"}) {
            List<Json> values = new ArrayList<Json>();
            for (Json capture : evidence) {
                Json value = at(capture, pointer);
                if (value != null) values.add(value);
            }
            boolean conflict = false;
            for (Json value : values) if (!equal(value, values.get(0))) conflict = true;
            if (conflict) {
                issue(issues, "VERSION_IDENTITY_CONFLICT", pointer);
                issue(issues, "SOURCE_BINDING_MISMATCH", pointer);
            }
        }
        Json patchInfo = patchFrom(evidence, issues);
        boolean hasPbe = false;
        boolean hasLive = false;
        for (Issue issue : issues) if ("SOURCE_PBE".equals(issue.code)) hasPbe = true;
        for (Json capture : evidence) {
            if (ranked(at(capture, "/queue_id"))) hasLive = true;
            Json scope = at(capture, "/metadata/generation/population/scope");
            if (scope != null && scope.isStr() && "ranked-all".equals(scope.str)) hasLive = true;
        }
        if (hasPbe && hasLive) issue(issues, "SOURCE_MIXED", "/evidence");
        String state = "verified";
        boolean rejected = false;
        for (Issue issue : issues) {
            if ("SOURCE_PBE".equals(issue.code) || "SOURCE_NON_S19".equals(issue.code)
                    || "SOURCE_MIXED".equals(issue.code) || "PATCH_CONFLICT".equals(issue.code)
                    || "ELIGIBILITY_INVALID".equals(issue.code)) rejected = true;
        }
        if (rejected) state = "rejected";
        else if (!issues.isEmpty()) state = "unknown";
        else {
            boolean unavailable = false;
            for (Json capture : evidence) {
                Json status = capture == null ? null : capture.get("httpStatus");
                if (status != null && status.isNum() && status.num != 200d) unavailable = true;
            }
            if (unavailable) {
                state = "unavailable";
                issue(issues, "SOURCE_UNKNOWN", "/evidence/httpStatus");
            }
        }
        Map<String, Json> out = new LinkedHashMap<String, Json>();
        out.put("family", Json.of(family == null ? "" : family));
        out.put("ruleId", Json.of(known ? ("lookup".equals(family) ? "lookup-release-unproven-v1" : SOURCE_RULES.get(family)) : "unknown"));
        out.put("state", Json.of(state));
        List<Json> issueRows = new ArrayList<Json>();
        for (Issue issue : issues) issueRows.add(issue.toJson());
        out.put("issues", Json.array(issueRows));
        out.put("evidence", Json.array(evidence));
        out.put("converters", Json.array(converters));
        out.put("patchInfo", patchInfo);
        return Json.object(out);
    }

    // ------------------------------------------------------------------ package

    static final class FileFact {
        final long size;
        final String sha256;

        FileFact(long size, String sha256) {
            this.size = size;
            this.sha256 = sha256;
        }
    }

    static final class EligibilityResult {
        final String status;
        final String coverage;
        final List<Issue> issues;
        final Json sources;
        final Json bindings;
        final Set<String> compIds;

        EligibilityResult(String status, String coverage, List<Issue> issues, Json sources, Json bindings,
                          Set<String> compIds) {
            this.status = status;
            this.coverage = coverage;
            this.issues = issues;
            this.sources = sources;
            this.bindings = bindings;
            this.compIds = compIds;
        }

        boolean eligible() { return "eligible".equals(status); }

        String firstCode() { return issues.isEmpty() ? null : issues.get(0).code; }
    }

    static EligibilityResult evaluate(Json manifest, Map<String, Json> documents, Map<String, FileFact> fileFacts) {
        SOURCE_CACHE.get().clear();
        XCHECK_CACHE.get().clear();
        ALLOWED_POINTER_CACHE.get().clear();
        SOURCE_CACHE_ACTIVE.set(Boolean.TRUE);
        try {
            return validate(manifest, documents, fileFacts);
        } finally {
            SOURCE_CACHE_ACTIVE.set(Boolean.FALSE);
            SOURCE_CACHE.get().clear();
            XCHECK_CACHE.get().clear();
            ALLOWED_POINTER_CACHE.get().clear();
        }
    }

    private static final Set<String> FEED_IDENTITY = new HashSet<String>(Arrays.asList(
            "patch", "release", "seededFrom", "queue", "queue_id", "channel", "compId", "version",
            "currentPatch", "set", "tft_set", "season", "url", "environment", "server", "image", "imageUrl", "sourceUrl", "id", "apiName"));
    private static final Pattern FEED_PBE = Pattern.compile("_latest|(?:^|[^a-z0-9])pbe(?:$|[^a-z0-9])", Pattern.CASE_INSENSITIVE);
    private static final Pattern FEED_FLAG = Pattern.compile("is_?pbe|pbe|isTestServer", Pattern.CASE_INSENSITIVE);

    static boolean currentPatch(String patch) {
        return "19.2".equals(patch) || "19.2b".equals(patch);
    }

    // 与 JS 同判。只增加拒绝条件，不把请求别名或基础版本当作精确子补丁。
    static String feedConflict(Json node, boolean requestIdentity) {
        if (node == null) return null;
        if (node.isArr()) {
            for (Json item : node.arr) {
                String code = feedConflict(item, false);
                if (code != null) return code;
            }
        } else if (node.isObj()) {
            for (Map.Entry<String, Json> entry : node.obj.entrySet()) {
                String key = entry.getKey();
                Json item = entry.getValue();
                String value = item.string();
                if (FEED_FLAG.matcher(key).matches() && (!item.isBool() || item.bool)) return "SOURCE_PBE";
                if (value != null && FEED_IDENTITY.contains(key) && FEED_PBE.matcher(value).find()) return "SOURCE_PBE";
                if (("patch".equals(key) || "currentPatch".equals(key)) && !currentPatch(value)
                        && !(requestIdentity && "patch".equals(key) && "current".equals(value))) return "PATCH_CONFLICT";
                if ("patchInfo".equals(key)) {
                    Json base = item.get("base"), sub = item.get("sub");
                    if ((base != null && !base.isNull() && !"19.2".equals(base.string()))
                            || (sub != null && !sub.isNull() && !"b".equals(sub.string()))) return "PATCH_CONFLICT";
                }
                if ("b_patch_version".equals(key) && !item.isNull() && !"".equals(value) && !"b".equals(value)) return "PATCH_CONFLICT";
                if (("version".equals(key) || "release".equals(key) || "seededFrom".equals(key)) && value != null
                        && (value.startsWith("19.") || value.startsWith("rls-19."))
                        && !value.matches("(?:rls-)?19\\.2b?(?:\\..*)?")) return "PATCH_CONFLICT";
                if (item.isObj() || item.isArr()) {
                    String code = feedConflict(item, "identity".equals(key));
                    if (code != null) return code;
                }
            }
        }
        return null;
    }

    static boolean currentFeed(Json manifest, Map<String, Json> documents) {
        if (manifest == null || !currentPatch(manifest.stringOf("patch")) || feedConflict(manifest, false) != null) return false;
        for (Map.Entry<String, Json> entry : documents.entrySet()) {
            // meta.json 是资格元数据（含冻结 lookup 证据），非 feed；由资格核单独校验。
            if ("api/meta.json".equals(entry.getKey()) || "meta.json".equals(entry.getKey())) continue;
            if (feedConflict(entry.getValue(), false) != null) return false;
        }
        return true;
    }

    static boolean apiPath(String path) {
        return path != null && (FIXED.contains(path) || API_COMP_DETAIL.matcher(path).matches());
    }

    private static Json wrapper(Json document, String path, List<Issue> issues) {
        Json success = document == null ? null : document.get("success");
        if (!isObj(document) || success == null || !success.isBool() || !success.bool || !document.has("data")) {
            issue(issues, "ELIGIBILITY_INVALID", path);
            return null;
        }
        return document.get("data");
    }

    private static void contentScan(Json value, String path, List<Issue> issues) {
        if (value == null || (!value.isObj() && !value.isArr())) return;
        if (value.isObj()) {
            for (Map.Entry<String, Json> entry : value.obj.entrySet()) {
                String key = entry.getKey();
                String next = path + "/" + escape(key);
                if ("eligibility".equals(key) || "warnings".equals(key) || "diagnostics".equals(key)
                        || "archives".equals(key)) continue;
                identityIssues(entry.getValue(), next, issues);
                if (("queue".equals(key) || "queue_id".equals(key)) && entry.getValue() != null
                        && !entry.getValue().isNull() && !ranked(entry.getValue())
                        && !(entry.getValue().isStr() && ("RANKED_TFT".equals(entry.getValue().str)
                        || "ranked".equals(entry.getValue().str)))
                        && !pbeValue(entry.getValue())) {
                    issue(issues, "SOURCE_UNKNOWN", next);
                }
                contentScan(entry.getValue(), next, issues);
            }
        } else {
            for (int i = 0; i < value.arr.size(); i++) {
                String next = path + "/" + i;
                Json item = value.arr.get(i);
                identityIssues(item, next, issues);
                contentScan(item, next, issues);
            }
        }
    }

    private static final class Row {
        final String id;
        final Json row;
        final String path;
        final List<String> refs;
        final boolean inheritedPatch;

        Row(String id, Json row, String path, List<String> refs, boolean inheritedPatch) {
            this.id = id;
            this.row = row;
            this.path = path;
            this.refs = refs;
            this.inheritedPatch = inheritedPatch;
        }
    }

    private static final List<String> DETAIL_FACETS = Arrays.asList(
            "counters", "final_level", "item", "trends", "positioning", "positioningCandidates", "options",
            "early_options", "builds", "opggGuide", "guides", "boardObjects");

    private static boolean nonempty(Json value) {
        if (value == null) return false;
        if (value.isArr()) return !value.arr.isEmpty();
        if (value.isObj()) return !value.obj.isEmpty();
        if (value.isNull()) return false;
        return !(value.isStr() && value.str.isEmpty());
    }

    private static List<String> patchRefs(Json row, String path, List<Issue> issues, boolean required) {
        Json sourceMeta = row == null ? null : row.get("sourceMeta");
        Json raw = sourceMeta == null ? null : sourceMeta.get("patchRef");
        if (raw == null && !required) return new ArrayList<String>();
        List<String> refs = new ArrayList<String>();
        if (raw != null && raw.isStr()) {
            refs.add(raw.str);
        } else if (raw != null && raw.isArr()) {
            for (Json item : raw.list()) refs.add(item == null || !item.isStr() ? null : item.str);
        } else {
            issue(issues, "CONTENT_BINDING_MISMATCH", path + "/sourceMeta/patchRef");
            return new ArrayList<String>();
        }
        boolean bad = refs.isEmpty();
        for (String ref : refs) if (ref == null || ref.isEmpty()) bad = true;
        if (new LinkedHashSet<String>(refs).size() != refs.size()) bad = true;
        if (bad) {
            issue(issues, "CONTENT_BINDING_MISMATCH", path + "/sourceMeta/patchRef");
            return new ArrayList<String>();
        }
        return refs;
    }

    private static List<Row> inventory(String path, Json data, List<Issue> issues) {
        List<Row> rows = new ArrayList<Row>();
        if ("api/comps.json".equals(path) || "api/units.json".equals(path) || "api/items.json".equals(path)) {
            if (!isArr(data)) { issue(issues, "ELIGIBILITY_INVALID", path); return rows; }
            for (int i = 0; i < data.arr.size(); i++) {
                Json row = data.arr.get(i);
                Json id = "api/comps.json".equals(path) ? (row == null ? null : row.get("compId"))
                        : "api/units.json".equals(path) ? (row == null ? null : row.get("unit"))
                        : (row == null ? null : row.get("itemName"));
                addRow(rows, id, row, path + "/data/" + i, true, issues);
            }
        } else if (path != null && path.startsWith("api/comps/")) {
            String id = path.substring("api/comps/".length(), path.length() - 5);
            if (!isObj(data) || (data.get("compId") != null && !id.equals(text(data.get("compId"))))) {
                issue(issues, "CONTENT_BINDING_MISMATCH", path, id);
            }
            addRow(rows, Json.of(id), data, path + "/data", true, issues);
            for (String facet : DETAIL_FACETS) {
                Json value = data == null ? null : data.get(facet);
                if (!nonempty(value)) continue;
                Json sourceMeta = value == null ? null : value.get("sourceMeta");
                boolean inherited = !isObj(sourceMeta);
                Json row = value;
                if (inherited) {
                    Map<String, Json> synthetic = new LinkedHashMap<String, Json>();
                    Json dataSourceMeta = data == null ? null : data.get("sourceMeta");
                    synthetic.put("sourceMeta", dataSourceMeta == null ? Json.object() : dataSourceMeta);
                    row = Json.object(synthetic);
                }
                addRow(rows, Json.of(id + "#/" + facet), row, path + "/data/" + facet, true, issues, inherited);
            }
        } else if ("api/augments.json".equals(path) || "api/augmentRanking.json".equals(path)) {
            Json groups = "api/augments.json".equals(path) ? data : (data == null ? null : data.get("groups"));
            if (!isArr(groups)) { issue(issues, "ELIGIBILITY_INVALID", path); return rows; }
            for (int i = 0; i < groups.arr.size(); i++) {
                Json group = groups.arr.get(i);
                Json content = group == null ? null : group.get("content");
                if (!isArr(content)) {
                    issue(issues, "ELIGIBILITY_INVALID", path + "/groups/" + i);
                    continue;
                }
                for (int j = 0; j < content.arr.size(); j++) {
                    Json row = content.arr.get(j);
                    Json sourceMeta = row == null ? null : row.get("sourceMeta");
                    boolean inherited = !isObj(sourceMeta);
                    Json stored = row;
                    if (inherited) {
                        Map<String, Json> synthetic = new LinkedHashMap<String, Json>();
                        Json dataSourceMeta = data == null ? null : data.get("sourceMeta");
                        synthetic.put("sourceMeta", dataSourceMeta == null ? Json.object() : dataSourceMeta);
                        stored = Json.object(synthetic);
                    }
                    addRow(rows, row == null ? null : row.get("id"), stored, path + "/groups/" + i + "/content/" + j,
                            !"api/augments.json".equals(path), issues, inherited);
                }
            }
            if ("api/augmentRanking.json".equals(path)) {
                Json rated = data == null ? null : data.get("ratedIds");
                if (!isSafeInteger(rated) || rated.num != rows.size()) {
                    issue(issues, "CONTENT_BINDING_MISMATCH", path + "/ratedIds");
                }
            }
        } else if ("api/unitItems.json".equals(path)) {
            Json units = data == null ? null : data.get("units");
            Json itemNames = data == null ? null : data.get("itemNames");
            if (!isObj(units) || !isObj(itemNames)) issue(issues, "ELIGIBILITY_INVALID", path);
            for (String key : new String[]{"units", "itemNames"}) {
                Json group = data == null ? null : data.get(key);
                if (!isObj(group)) continue;
                for (Map.Entry<String, Json> entry : group.obj.entrySet()) {
                    addRow(rows, Json.of(key + ":" + entry.getKey()), entry.getValue(),
                            path + "/data/" + key + "/" + escape(entry.getKey()), true, issues);
                }
            }
        } else if ("api/datatft.json".equals(path)) {
            Json guides = data == null ? null : data.get("guides");
            Json extra = data == null ? null : data.get("extraComps");
            if (!isObj(guides) || !isArr(extra)) issue(issues, "ELIGIBILITY_INVALID", path);
            if (isObj(guides)) {
                for (Map.Entry<String, Json> entry : guides.obj.entrySet()) {
                    addRow(rows, Json.of(entry.getKey()), entry.getValue(),
                            path + "/guides/" + escape(entry.getKey()), true, issues);
                }
            }
            if (isArr(extra)) {
                for (int i = 0; i < extra.arr.size(); i++) {
                    Json row = extra.arr.get(i);
                    addRow(rows, row == null ? null : row.get("compId"), row, path + "/extraComps/" + i, true, issues);
                }
            }
        }
        return rows;
    }

    private static void addRow(List<Row> rows, Json id, Json row, String path, boolean required, List<Issue> issues) {
        addRow(rows, id, row, path, required, issues, false);
    }

    private static void addRow(List<Row> rows, Json id, Json row, String path, boolean required, List<Issue> issues,
                               boolean inheritedPatch) {
        String idText = text(id);
        boolean duplicate = false;
        if (idText != null) for (Row existing : rows) if (existing.id.equals(idText)) duplicate = true;
        if (idText == null || idText.isEmpty() || duplicate) {
            issue(issues, "CONTENT_BINDING_MISMATCH", path, idText);
            return;
        }
        rows.add(new Row(idText, row, path, patchRefs(row, path, issues, required), inheritedPatch));
    }

    private static void checkRecordSource(String path, Row record, Json source, List<Issue> issues) {
        String family = source.stringOf("family");
        String[] parts = record.id.split("#/", -1);
        String baseId = parts[0];
        String facet = parts.length > 1 ? parts[1] : null;
        if ("lookup".equals(family)) return;
        if (facet != null && family != null && family.startsWith("metatft-") && !"metatft-detail".equals(family)) {
            issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            return;
        }
        if (facet != null && family != null && family.startsWith("opgg-")
                && !"opgg-detail".equals(family) && !"opgg-build-up".equals(family)
                && !"opgg-recommended".equals(family)) {
            issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            return;
        }
        if ("api/comps.json".equals(path) || (path != null && path.startsWith("api/comps/"))) {
            Matcher legacy = COMP_LEGACY.matcher(baseId);
            if (legacy.matches() && family != null && family.startsWith("metatft-")) {
                boolean okay = false;
                for (Json capture : source.get("evidence").list()) {
                    if ("metatft-pool".equals(family)) {
                        if (legacy.group(1).equals(jsString(at(capture, "/cluster_id")))) {
                            for (Json id : poolIds(capture)) if (legacy.group(2).equals(id.str)) okay = true;
                        }
                    } else if ("metatft-stats".equals(family)) {
                        if (legacy.group(1).equals(jsString(at(capture, "/cluster_id")))) {
                            for (Hit hit : projected(capture, METATFT_RESULT_CLUSTER)) {
                                if (legacy.group(2).equals(jsString(hit.value))) okay = true;
                            }
                        }
                    } else if ("metatft-detail".equals(family)) {
                        if (legacy.group(1).equals(jsString(at(capture, "/cluster_id")))
                                && legacy.group(2).equals(jsString(at(capture, "/results/cluster")))) okay = true;
                    }
                }
                if (!okay) issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            } else if (family != null && family.startsWith("opgg-")) {
                Json sourceId = record.row == null ? null : record.row.get("sourceId");
                String deck = text(sourceId);
                if (deck == null) {
                    Matcher matcher = Pattern.compile("([a-f0-9]{32})$").matcher(baseId);
                    if (matcher.find()) deck = matcher.group(1);
                }
                boolean okay = false;
                if (deck != null) {
                    for (Json capture : source.get("evidence").list()) {
                        Json dataId = at(capture, "/data/id");
                        if (deck.equals(text(dataId))) okay = true;
                        for (Hit hit : projected(capture, OPGG_LIST_ID)) {
                            if (hit.value != null && hit.value.isStr() && deck.equals(hit.value.str)) okay = true;
                        }
                        Url url = parseUrl(text(capture.get("request").get("url")));
                        if (url != null && url.path.contains("/" + deck + "/")) okay = true;
                    }
                }
                if (!okay) issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            } else if (family == null || !family.startsWith("datatft-")) {
                issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            }
        }
        if ("api/units.json".equals(path) || "api/items.json".equals(path) || "api/augmentRanking.json".equals(path)) {
            String wanted = "api/units.json".equals(path) ? "metatft-units"
                    : "api/items.json".equals(path) ? "metatft-items" : "metatft-ranking";
            if (!wanted.equals(family)) { issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id); return; }
            Pattern pattern = "metatft-units".equals(wanted) ? METATFT_RESULT_UNIT
                    : "metatft-items".equals(wanted) ? METATFT_RESULT_ITEM : METATFT_TIER_ID;
            boolean okay = false;
            for (Json capture : source.get("evidence").list()) {
                for (Hit hit : projected(capture, pattern)) {
                    if (hit.value != null && hit.value.isStr() && hit.value.str.equals(record.id)) okay = true;
                }
            }
            if (!okay) issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
        }
        if ("api/unitItems.json".equals(path)) {
            if (!"metatft-detail".equals(family)) {
                issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            } else {
                boolean unit = record.id.startsWith("units:");
                String id = record.id.substring(record.id.indexOf(':') + 1);
                Pattern pattern = unit ? UNIT_ITEM_UNIT : UNIT_ITEM_NAME;
                boolean okay = false;
                for (Json capture : source.get("evidence").list()) {
                    for (Hit hit : projected(capture, pattern)) {
                        if (hit.value != null && hit.value.isStr() && hit.value.str.equals(id)) okay = true;
                    }
                }
                if (!okay) issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
            }
        }
        if ("api/datatft.json".equals(path) && (family == null || !family.startsWith("datatft-"))) {
            issue(issues, "SOURCE_BINDING_MISMATCH", path, record.id);
        }
    }

    private static void checkDisplayPatch(Row record, Json sources, List<Issue> issues) {
        if (record.inheritedPatch) return;
        Json sourceMeta = record.row == null ? null : record.row.get("sourceMeta");
        Json display = sourceMeta == null ? null : patchBase(text(sourceMeta.get("patch")));
        if (display == null) return;
        List<Json> infos = new ArrayList<Json>();
        for (String id : record.refs) {
            Json source = sources.get(id);
            Json info = source == null ? null : source.get("patchInfo");
            String status = info == null ? null : info.stringOf("status");
            if ("exact".equals(status) || "base-only".equals(status)) infos.add(info);
        }
        if (infos.isEmpty()) return;
        boolean compatible = false;
        for (Json info : infos) {
            if (!equal(info.get("base"), display.get("base"))) continue;
            Json sub = display.get("sub");
            if ("exact".equals(info.stringOf("status")) && sub != Json.NULL
                    && !equal(sub, info.get("sub"))) continue;
            compatible = true;
            break;
        }
        if (compatible) return;
        String path = record.path + "/sourceMeta/patch";
        issue(issues, "PATCH_CONFLICT", path, record.id);
        issue(issues, "CONTENT_BINDING_MISMATCH", path, record.id);
    }

    private static void sourceStatusDocument(Json data, String path, Json sources, List<Issue> issues) {
        if (data == null || !isObj(data) || !isSafeInteger(data.get("schemaVersion"))
                || data.get("schemaVersion").num != 1d || !"TFTSet19".equals(data.stringOf("set"))
                || !isObj(data.get("sources")) || !isObj(data.get("counts"))) {
            issue(issues, "ELIGIBILITY_INVALID", path);
            return;
        }
        List<String> allowed = Arrays.asList("schemaVersion", "set", "fetchedAt", "sources", "counts", "requests", "warnings");
        for (String key : data.obj.keySet()) if (!allowed.contains(key)) issue(issues, "CONTENT_BINDING_MISMATCH", path);
        Json counts = data.get("counts");
        Json stateRoot = data.get("sources");
        for (String kind : new String[]{"recommended", "stats"}) {
            Json state = stateRoot.get(kind);
            Json accepted = state == null ? null : state.get("accepted");
            String status = state == null ? null : state.stringOf("status");
            boolean statusOk = "ok".equals(status) || "partial".equals(status) || "unavailable".equals(status)
                    || "unknown".equals(status) || "rejected".equals(status);
            if (!isObj(state) || !isSafeInteger(accepted) || accepted.num < 0 || !statusOk) {
                issue(issues, "ELIGIBILITY_INVALID", path + "/sources/" + kind);
                continue;
            }
            boolean verified = false;
            for (Json source : sources.obj.values()) {
                if (("opgg-" + kind).equals(source.stringOf("family")) && "verified".equals(source.stringOf("state")))
                    verified = true;
            }
            boolean downgraded = "unavailable".equals(status) || "unknown".equals(status) || "rejected".equals(status);
            Json count = counts.get(kind);
            boolean countZero = count != null && count.isNum() && count.num == 0d;
            if ((!verified || downgraded) && (accepted.num != 0d || !countZero)) {
                issue(issues, "SOURCE_BINDING_MISMATCH", path + "/sources/" + kind);
            }
            if (("unknown".equals(status) || "rejected".equals(status)) && !isArr(state.get("issues"))) {
                issue(issues, "ELIGIBILITY_INVALID", path + "/sources/" + kind + "/issues");
            }
        }
        for (String key : stateRoot.obj.keySet()) {
            if (!"recommended".equals(key) && !"stats".equals(key)) {
                issue(issues, "CONTENT_BINDING_MISMATCH", path + "/sources/" + escape(key));
            }
        }
    }

    private static int familyOrder(Json raw) {
        String family = raw == null ? null : raw.stringOf("family");
        int index = family == null ? -1 : FAMILY_ORDER.indexOf(family);
        return index < 0 ? 99 : index + 1;
    }

    private static Json recomputeSources(Json declared, List<Issue> issues) {
        Map<String, Json> sources = new LinkedHashMap<String, Json>();
        if (!isObj(declared)) {
            issue(issues, "ELIGIBILITY_MISSING", "api/meta.json/eligibility/sources");
            return Json.object(sources);
        }
        List<Map.Entry<String, Json>> entries = new ArrayList<Map.Entry<String, Json>>(declared.obj.entrySet());
        Collections.sort(entries, new java.util.Comparator<Map.Entry<String, Json>>() {
            @Override public int compare(Map.Entry<String, Json> a, Map.Entry<String, Json> b) {
                return Integer.compare(familyOrder(a.getValue()), familyOrder(b.getValue()));
            }
        });
        Map<String, String> converterHashes = new HashMap<String, String>();
        Map<String, Json> evidenceHashes = new HashMap<String, Json>();
        for (Map.Entry<String, Json> entry : entries) {
            String id = entry.getKey();
            Json raw = entry.getValue();
            if (!isText(Json.of(id)) || id.isEmpty() || !isObj(raw)) {
                issue(issues, "ELIGIBILITY_INVALID", "api/meta.json/eligibility/sources/" + escape(id));
                continue;
            }
            Map<String, Json> input = new LinkedHashMap<String, Json>();
            Json family = raw.get("family");
            input.put("family", family == null ? Json.of("") : family);
            Json evidence = raw.get("evidence");
            input.put("captures", evidence == null ? Json.array(Collections.<Json>emptyList()) : evidence);
            Json converters = raw.get("converters");
            input.put("converterFacts", converters == null ? Json.array(Collections.<Json>emptyList()) : converters);
            if (raw.has("crossCheck")) input.put("crossCheckFacts", raw.get("crossCheck"));
            input.put("relatedSources", Json.object(sources));
            Json computed = assessSourceEligibility(Json.object(input));
            if (Boolean.TRUE.equals(SOURCE_CACHE_ACTIVE.get()) && "cross-check".equals(computed.stringOf("method"))) {
                Json ccKey = computed.get("crossCheck"), evKey2 = computed.get("evidence"), cvKey2 = computed.get("converters");
                if (ccKey != null && evKey2 != null && cvKey2 != null) {
                    IdentityHashMap<Json, IdentityHashMap<Json, Json>> byEv = XCHECK_CACHE.get().get(ccKey);
                    if (byEv == null) { byEv = new IdentityHashMap<Json, IdentityHashMap<Json, Json>>(); XCHECK_CACHE.get().put(ccKey, byEv); }
                    IdentityHashMap<Json, Json> byCv = byEv.get(evKey2);
                    if (byCv == null) { byCv = new IdentityHashMap<Json, Json>(); byEv.put(evKey2, byCv); }
                    byCv.put(cvKey2, computed);
                }
            }
            sources.put(id, computed);
            if ("cross-check".equals(computed.stringOf("method")) && !"lookup".equals(id))
                issue(issues, "SOURCE_BINDING_MISMATCH", "api/meta.json/eligibility/sources", id);
            String rawFamily = raw.stringOf("family");
            if (!computed.stringOf("ruleId").equals(raw.stringOf("ruleId"))
                    || rawFamily == null || !SOURCE_RULES.containsKey(rawFamily)) {
                issue(issues, "SOURCE_UNKNOWN", "api/meta.json/eligibility/sources/" + escape(id) + "/ruleId");
            }
            for (String field : (computed.has("method") ? new String[]{"state", "issues", "patchInfo", "method", "crossCheck"} : new String[]{"state", "issues", "patchInfo"})) {
                if (!equal(raw.get(field), computed.get(field))) {
                    issue(issues, "patchInfo".equals(field) ? "PATCH_CONFLICT" : "ELIGIBILITY_INVALID",
                            "api/meta.json/eligibility/sources/" + escape(id) + "/" + field);
                }
            }
            for (Json converter : computed.get("converters").list()) {
                if (!isObj(converter)) continue;
                String key = jsString(converter.get("id")) + '\u0000' + jsString(converter.get("version"));
                String sha = text(converter.get("sha256"));
                if (converterHashes.containsKey(key) && !equal(Json.of(converterHashes.get(key)), Json.of(sha))) {
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/converters", id);
                }
                converterHashes.put(key, sha);
            }
            for (Json capture : computed.get("evidence").list()) {
                if (!isObj(capture)) continue;
                String captureId = text(capture.get("id"));
                if (captureId == null) continue;
                if (evidenceHashes.containsKey(captureId) && !equal(evidenceHashes.get(captureId), capture)) {
                    issue(issues, "SOURCE_BINDING_MISMATCH", "/evidence", id);
                }
                evidenceHashes.put(captureId, capture);
            }
        }
        return Json.object(sources);
    }

    static EligibilityResult validate(Json manifest, Map<String, Json> documents, Map<String, FileFact> fileFacts) {
        List<Issue> issues = new ArrayList<Issue>();
        Map<String, Json> docs = documents == null ? Collections.<String, Json>emptyMap() : documents;
        Map<String, FileFact> facts = fileFacts == null ? Collections.<String, FileFact>emptyMap() : fileFacts;
        Json m = isObj(manifest) ? manifest : Json.object();
        Json metaDocument = docs.get("api/meta.json");
        Json meta = isObj(metaDocument) ? metaDocument : Json.object();
        Json declaration = meta.get("eligibility");
        for (String[] target : new String[][]{{"manifest/eligibility", "manifest"}, {"api/meta.json/eligibility", "meta"}}) {
            Json value = "manifest".equals(target[1]) ? m.get("eligibility") : declaration;
            String path = target[0];
            if (!isObj(value)) {
                issue(issues, "ELIGIBILITY_MISSING", path);
            } else if (!isSafeInteger(value.get("schemaVersion")) || value.get("schemaVersion").num != 1d
                    || !POLICY.equals(value.stringOf("policy"))) {
                issue(issues, "ELIGIBILITY_SCHEMA_UNSUPPORTED", path);
            } else if (!("eligible".equals(value.stringOf("status")) || "ineligible".equals(value.stringOf("status")))
                    || !("complete".equals(value.stringOf("coverage")) || "partial".equals(value.stringOf("coverage")))) {
                issue(issues, "ELIGIBILITY_INVALID", path);
            }
        }
        for (String[] target : new String[][]{{"manifest", "m"}, {"api/meta.json", "meta"}}) {
            Json value = "m".equals(target[1]) ? m : meta;
            String path = target[0];
            if (!"TFTSet19".equals(value.stringOf("set")) || !"S19".equals(value.stringOf("season"))
                    || !"RANKED_TFT".equals(value.stringOf("queue"))) {
                issue(issues, "ELIGIBILITY_INVALID", path);
            }
            for (String key : new String[]{"set", "season", "queue", "patch"}) {
                if (value.has(key)) identityIssues(value.get(key), path + "/" + key, issues);
            }
        }
        Json version = m.get("version");
        Json bundle = m.get("bundle");
        Json bundlePath = bundle == null ? null : bundle.get("path");
        Json bundleSize = bundle == null ? null : bundle.get("size");
        Json bundleSha = bundle == null ? null : bundle.get("sha256");
        if (!isText(version) || !isObj(bundle)
                || bundlePath == null || !bundlePath.isStr()
                || !("snapshots/" + version.str + "/data.zip").equals(bundlePath.str)
                || !integer(bundleSize)
                || bundleSha == null || !bundleSha.isStr() || !HEX.matcher(bundleSha.str).matches()) {
            issue(issues, "ELIGIBILITY_INVALID", "manifest/bundle");
        }
        Json files = m.get("files");
        List<Json> fileList = isArr(files) ? files.list() : new ArrayList<Json>();
        List<String> paths = new ArrayList<String>();
        Map<String, Json> entries = new LinkedHashMap<String, Json>();
        if (fileList.isEmpty()) issue(issues, "ELIGIBILITY_INVALID", "manifest/files");
        for (Json file : fileList) {
            Json filePath = file == null ? null : file.get("path");
            Json fileSize = file == null ? null : file.get("size");
            Json fileSha = file == null ? null : file.get("sha256");
            if (!isObj(file) || !isText(filePath) || !apiPath(filePath.str) || !integer(fileSize)
                    || fileSha == null || !fileSha.isStr() || !HEX.matcher(fileSha.str).matches()
                    || paths.contains(filePath.str)) {
                issue(issues, "CONTENT_BINDING_MISMATCH", "manifest/files");
                continue;
            }
            paths.add(filePath.str);
            entries.put(filePath.str, file);
            FileFact fact = facts.get(filePath.str);
            if (!docs.containsKey(filePath.str) || fact == null || fact.size != (long) fileSize.num
                    || !fileSha.str.equals(fact.sha256)) {
                issue(issues, "CONTENT_BINDING_MISMATCH", filePath.str);
            }
        }
        for (String core : CORE) if (!paths.contains(core)) issue(issues, "CONTENT_BINDING_MISMATCH", core);
        Set<String> known = new LinkedHashSet<String>();
        known.addAll(docs.keySet());
        known.addAll(facts.keySet());
        for (String path : known) if (!paths.contains(path)) issue(issues, "CONTENT_BINDING_MISMATCH", path);
        Json sources = recomputeSources(declaration == null ? null : declaration.get("sources"), issues);
        Json declaredBindings = declaration == null ? null : declaration.get("bindings");
        Json bindings = isObj(declaredBindings) ? declaredBindings : Json.object();
        if (!isObj(declaredBindings)) issue(issues, "ELIGIBILITY_MISSING", "api/meta.json/eligibility/bindings");
        List<String> lookupIds = new ArrayList<String>();
        for (Map.Entry<String, Json> entry : sources.obj.entrySet()) {
            Json source = entry.getValue();
            if ("lookup".equals(source.stringOf("family")) && "verified".equals(source.stringOf("state")))
                lookupIds.add(entry.getKey());
        }
        if (lookupIds.isEmpty()) issue(issues, "SOURCE_UNKNOWN", "api/lookups.json");
        Set<String> used = new LinkedHashSet<String>();
        Set<String> compIds = new LinkedHashSet<String>();
        for (String path : paths) {
            Json document = docs.get(path);
            boolean control = "api/meta.json".equals(path) || "api/seasons.json".equals(path) || "api/opgg.json".equals(path);
            Json data = ("api/meta.json".equals(path) || "api/datatft.json".equals(path))
                    ? document : wrapper(document, path, issues);
            if (!"api/meta.json".equals(path)) contentScan(data, path, issues);
            if ("api/seasons.json".equals(path)) {
                boolean ok = isArr(data) && data.arr.size() == 1;
                if (ok) {
                    Json row = data.arr.get(0);
                    ok = isObj(row) && "S19".equals(row.stringOf("season")) && "RANKED_TFT".equals(row.stringOf("queue"));
                }
                if (!ok) issue(issues, "ELIGIBILITY_INVALID", path);
            }
            if ("api/lookups.json".equals(path)) {
                Json metadata = data == null ? null : data.get("_metadata");
                boolean ok = isObj(metadata);
                for (String key : new String[]{"units", "items", "traits", "augments"}) {
                    Json value = data == null ? null : data.get(key);
                    if (!isArr(value) || value.list().isEmpty()) ok = false;
                }
                if (!ok) issue(issues, "ELIGIBILITY_INVALID", path);
            }
            XCheck.actual(path, data, sources, issues);
            List<Row> rows = inventory(path, data, issues);
            if ("api/comps.json".equals(path)) {
                for (Row row : rows) {
                    compIds.add(row.id);
                    boolean ok = COMP_ID.matcher(row.id).matches() || OPGG_COMP_ID.matcher(row.id).matches()
                            || DATATFT_COMP_ID.matcher(row.id).matches();
                    if (!ok) {
                        issue(issues, COMP_PBE.matcher(row.id).find() ? "SOURCE_PBE" : "CONTENT_BINDING_MISMATCH",
                                path, row.id);
                    }
                }
            }
            Json binding = bindings.get(path);
            Json sourceIds = binding == null ? null : binding.get("sourceIds");
            List<String> bindingIds = new ArrayList<String>();
            boolean bindingShape = isObj(binding) && isArr(sourceIds);
            if (bindingShape) {
                for (Json id : sourceIds.list()) {
                    if (!isText(id)) { bindingShape = false; break; }
                    bindingIds.add(id.str);
                }
                if (new LinkedHashSet<String>(bindingIds).size() != bindingIds.size()) bindingShape = false;
            }
            if (!bindingShape) {
                issue(issues, "SOURCE_BINDING_MISMATCH", path);
                continue;
            }
            if (control) {
                if (!bindingIds.isEmpty() || binding.has("records")) issue(issues, "SOURCE_BINDING_MISMATCH", path);
                if ("api/opgg.json".equals(path)) sourceStatusDocument(data, path, sources, issues);
                continue;
            }
            for (String id : bindingIds) {
                used.add(id);
                Json source = sources.get(id);
                if (!isObj(source) || !"verified".equals(source.stringOf("state"))) {
                    issue(issues, "SOURCE_BINDING_MISMATCH", path);
                    if (source != null && isArr(source.get("issues"))) {
                        for (Json row : source.get("issues").list()) {
                            String code = row == null ? null : row.stringOf("code");
                            if (code == null) continue;
                            issues.add(new Issue(code, row.stringOf("path"), row.stringOf("recordId"), id));
                        }
                    }
                }
            }
            if ("api/lookups.json".equals(path)) {
                boolean ok = !binding.has("records") && !bindingIds.isEmpty();
                Json lookup = sources.get("lookup");
                if (lookup != null && "cross-check".equals(lookup.stringOf("method")) && !bindingIds.equals(Collections.singletonList("lookup"))) ok = false;
                if (ok) {
                    for (String id : bindingIds) {
                        Json source = sources.get(id);
                        if (source == null || !"lookup".equals(source.stringOf("family"))) ok = false;
                    }
                }
                if (!ok) issue(issues, "SOURCE_BINDING_MISMATCH", path);
            } else {
                // JS 语义（shared:543）：records 缺失/非对象先归一为 {} 再作 row 集合校验；
                // 空行正常分支不额外误拒，非空行缺 records 仍按集合不符拒绝。
                Json records = binding.get("records");
                if (!isObj(records)) records = Json.object();
                List<String> rowIds = new ArrayList<String>();
                for (Row row : rows) rowIds.add(row.id);
                if (!sameSet(new ArrayList<String>(records.obj.keySet()), rowIds)) {
                    issue(issues, "CONTENT_BINDING_MISMATCH", path);
                }
                // 集合不符只登记一条，仍继续逐行独立检查。
                {
                    Set<String> union = new LinkedHashSet<String>();
                    for (Row row : rows) {
                        Json ids = records.get(row.id);
                        List<String> rowSourceIds = new ArrayList<String>();
                        boolean ok = isArr(ids) && !ids.list().isEmpty();
                        if (ok) {
                            for (Json id : ids.list()) {
                                if (!isText(id) || !bindingIds.contains(id.str)) { ok = false; break; }
                                rowSourceIds.add(id.str);
                            }
                            if (new LinkedHashSet<String>(rowSourceIds).size() != rowSourceIds.size()) ok = false;
                        }
                        if (!ok) {
                            issue(issues, "SOURCE_BINDING_MISMATCH", path, row.id);
                            continue;
                        }
                        for (String id : rowSourceIds) {
                            union.add(id);
                            Json source = sources.get(id);
                            if (!isObj(source) || !"verified".equals(source.stringOf("state"))) {
                                issue(issues, "SOURCE_BINDING_MISMATCH", path, row.id);
                            } else {
                                checkRecordSource(path, row, source, issues);
                            }
                        }
                        boolean hasLookup = false;
                        for (String id : lookupIds) if (rowSourceIds.contains(id)) hasLookup = true;
                        if (!hasLookup) issue(issues, "SOURCE_BINDING_MISMATCH", path, row.id);
                        boolean refsOk = true;
                        for (String ref : row.refs) {
                            Json refSource = sources.get(ref);
                            if (!rowSourceIds.contains(ref) || refSource == null
                                    || !"verified".equals(refSource.stringOf("state"))) refsOk = false;
                        }
                        if (!refsOk) issue(issues, "CONTENT_BINDING_MISMATCH", row.path + "/sourceMeta/patchRef", row.id);
                        checkDisplayPatch(row, sources, issues);
                    }
                    if (!sameSet(new ArrayList<String>(union), bindingIds)) issue(issues, "SOURCE_BINDING_MISMATCH", path);
                    if ("api/augmentRanking.json".equals(path) && rows.isEmpty()) {
                        Json rated = data == null ? null : data.get("ratedIds");
                        Json current = data == null ? null : data.get("isCurrentSet");
                        if (rated == null || !isSafeInteger(rated) || rated.num != 0d
                                || current == null || !current.isBool() || current.bool || !bindingIds.isEmpty()) {
                            issue(issues, "CONTENT_BINDING_MISMATCH", path);
                        }
                    }
                }
            }
        }
        for (String path : bindings.obj.keySet()) if (!paths.contains(path)) issue(issues, "CONTENT_BINDING_MISMATCH", path);
        for (String path : paths) {
            if (path != null && path.startsWith("api/comps/") && !compIds.contains(path.substring(10, path.length() - 5))) {
                issue(issues, "CONTENT_BINDING_MISMATCH", path);
            }
        }
        for (String id : compIds) {
            String detail = "api/comps/" + id + ".json";
            if (!paths.contains(detail)) issue(issues, "CONTENT_BINDING_MISMATCH", detail, id);
        }
        for (Map.Entry<String, Json> entry : sources.obj.entrySet()) {
            if (!"verified".equals(entry.getValue().stringOf("state")) && used.contains(entry.getKey())) {
                issue(issues, "SOURCE_BINDING_MISMATCH", "api/meta.json/eligibility/sources", entry.getKey());
            }
        }
        Set<String> families = new LinkedHashSet<String>();
        boolean allVerified = true;
        for (Json source : sources.obj.values()) {
            if ("verified".equals(source.stringOf("state"))) families.add(source.stringOf("family"));
            else allVerified = false;
        }
        for (Json source : sources.obj.values()) if ("cross-check".equals(source.stringOf("method"))) {
            Map<String,Object> r = XCheck.m(XCheck.raw(source.get("crossCheck")));
            if (!XCheck.l(r.get("cascades")).isEmpty()) allVerified = false;
            for (Object ro : XCheck.l(r.get("rows"))) {
                Map<String,Object> row = XCheck.m(ro);
                if ("excluded".equals(row.get("disposition")) || !XCheck.l(row.get("notCoveredSources")).isEmpty()) allVerified = false;
                for (Map.Entry<String,Object> field : XCheck.m(row.get("fields")).entrySet()) if (XCheck.NUMERIC.containsKey(field.getKey()) && !"checked".equals(XCheck.m(field.getValue()).get("state"))) allVerified = false;
            }
        }
        String coverage = (families.size() == SOURCE_RULES.size() && allVerified) ? "complete" : "partial";
        String computedStatus = issues.isEmpty() ? "eligible" : "ineligible";
        for (String[] target : new String[][]{{"manifest/eligibility", "manifest"}, {"api/meta.json/eligibility", "meta"}}) {
            Json value = "manifest".equals(target[1]) ? m.get("eligibility") : declaration;
            if (isObj(value) && (!computedStatus.equals(value.stringOf("status"))
                    || !coverage.equals(value.stringOf("coverage")))) {
                issue(issues, "ELIGIBILITY_INVALID", target[0]);
            }
        }
        if (issues.isEmpty() && !currentFeed(m, docs)) issue(issues, "PATCH_CONFLICT", "snapshot/feed");
        List<Issue> deduped = dedupe(issues);
        String status = deduped.isEmpty() ? "eligible" : "ineligible";
        return new EligibilityResult(status, coverage, deduped, sources, bindings, compIds);
    }
}
