package com.kimi.tft;

import com.kimi.tft.SnapshotEligibility.EligibilityResult;

import java.io.IOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Set;
import javax.net.ssl.SSLException;

/** Per-attempt diagnostics only; never selects data or changes validation/network policy. */
final class SyncDiagnostics {
    enum Stage {
        MANIFEST_DOWNLOAD("清单下载"), MANIFEST_VALIDATE("清单校验"),
        LOCAL_STATUS("本地版本读取"), ENTRIES_VALIDATE("清单条目校验"),
        BUNDLE_DOWNLOAD("数据包下载"), BUNDLE_VALIDATE("数据包校验"),
        STAGE_PREPARE("暂存目录准备"), BUNDLE_UNPACK("数据包解包"),
        ENTRY_VALIDATE("数据文件校验"), ENTRY_WRITE("数据文件写入"),
        SNAPSHOT_VALIDATE("赛季与完整性校验"), ELIGIBILITY_VALIDATE("正式资格校验"), MANIFEST_WRITE("快照清单写入"),
        SNAPSHOT_COMMIT("快照提交"), POINTER_COMMIT("指针提交");

        final String label;
        Stage(String label) { this.label = label; }
    }

    enum Outcome {
        UNCHANGED("云端与本地 S19 版本一致，本次未变更"),
        LOCAL_NEWER("云端 S19 版本早于本地，拒绝降级，保留本地版本"),
        UPDATED("S19 数据已同步并完成校验");

        final String message;
        Outcome(String message) { this.message = message; }
    }

    static final class HttpStatusException extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;
        HttpStatusException(int status) { super("HTTP " + status); this.status = status; }
    }

    /** 资格门显式拒绝：code/details 为固定枚举，不按 message 猜测通用异常类别。 */
    static final class EligibilityException extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;
        final List<String> details;

        EligibilityException(String code, List<String> details) {
            super(code);
            this.code = code;
            this.details = details == null ? Collections.<String>emptyList() : new ArrayList<String>(details);
        }

        EligibilityException(EligibilityResult result) {
            this(result.firstCode() == null ? "NOT_ELIGIBLE" : result.firstCode(),
                    SnapshotEligibility.codes(result.issues));
        }
    }

    // Only app-owned literal errors may be emitted verbatim. External messages stay redacted.
    private static final Set<String> VALIDATION_ERRORS = new HashSet<>(Arrays.asList(
            "Unsupported set", "Invalid version", "Invalid bundle route", "Oversized bundle",
            "Bundle checksum mismatch", "Too many data entries", "Invalid data path",
            "Missing core document", "Unexpected zip entry", "Data checksum mismatch",
            "Invalid data document", "Incomplete data snapshot", "Lookup set mismatch",
            "Unit item set mismatch", "Season mismatch", "Data limit exceeded"));
    private static final Set<String> STORAGE_ERRORS = new HashSet<>(Arrays.asList(
            "Snapshot commit failed", "Snapshot pointer failed"));

    private Stage stage = Stage.MANIFEST_DOWNLOAD;

    void at(Stage stage) { this.stage = stage; }

    Stage stage() { return stage; }

    String failureMessage(Throwable error) { return failureMessage(error, true); }

    /** NONE 时不得声称继续使用当前数据。 */
    String failureMessage(Throwable error, boolean hasEligibleSelection) {
        return "云端同步失败：" + stage.label + "（" + category(error) + "）；未替换本地数据，"
                + (hasEligibleSelection ? "继续使用当前数据" : "当前没有合格正式 S19 数据");
    }

    String log(Throwable error) {
        StringBuilder text = new StringBuilder("Sync failed stage=").append(stage.name())
                .append(" category=").append(category(error)).append('\n');
        append(text, error, "", "", Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>()));
        return text.toString();
    }

    private String category(Throwable error) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable cause = error; cause != null && seen.add(cause); cause = cause.getCause()) {
            if (cause instanceof EligibilityException) return "资格校验失败（" + ((EligibilityException) cause).code + "）";
            if (cause instanceof UnknownHostException) return "DNS 解析失败";
            if (cause instanceof SSLException) return "TLS 连接失败";
            if (cause instanceof HttpStatusException) return "HTTP " + ((HttpStatusException) cause).status;
            if (cause instanceof SocketTimeoutException) return "超时";
            if (cause instanceof ConnectException || cause instanceof NoRouteToHostException
                    || cause instanceof SocketException) return "网络连接错误";
        }
        seen.clear();
        for (Throwable cause = error; cause != null && seen.add(cause); cause = cause.getCause()) {
            if (stage == Stage.BUNDLE_UNPACK
                    && (cause instanceof java.util.zip.ZipException || cause instanceof java.io.EOFException)) return "校验失败";
            if (cause instanceof IOException && VALIDATION_ERRORS.contains(cause.getMessage())) return "校验失败";
            if ("org.json.JSONException".equals(cause.getClass().getName())) return "校验失败";
            if (cause instanceof IOException && STORAGE_ERRORS.contains(cause.getMessage())) return "本地存储错误";
        }
        // These stages contain only local file operations. Other generic IO errors are not a network diagnosis.
        if (error instanceof IOException && (stage == Stage.STAGE_PREPARE || stage == Stage.ENTRY_WRITE
                || stage == Stage.MANIFEST_WRITE || stage == Stage.SNAPSHOT_COMMIT
                || stage == Stage.POINTER_COMMIT)) return "本地存储错误";
        if (error instanceof IOException && stage == Stage.BUNDLE_UNPACK) return "解包错误，类别未知";
        if (error instanceof IOException && (stage == Stage.MANIFEST_DOWNLOAD || stage == Stage.BUNDLE_DOWNLOAD))
            return "下载错误，类别未知";
        return "未知错误";
    }

    private static void append(StringBuilder text, Throwable error, String indent, String caption,
                               Set<Throwable> seen) {
        if (error == null) { text.append(indent).append(caption).append("unknown exception\n"); return; }
        if (!seen.add(error)) { text.append(indent).append(caption).append("[circular reference: ")
                .append(error.getClass().getName()).append("]\n"); return; }
        text.append(indent).append(caption).append(error.getClass().getName()).append(": ");
        if (error instanceof HttpStatusException) text.append("HTTP ").append(((HttpStatusException) error).status);
        else if (error instanceof EligibilityException) {
            EligibilityException rejected = (EligibilityException) error;
            text.append(rejected.code);
            if (!rejected.details.isEmpty()) text.append(' ').append(rejected.details);
        }
        else if (error instanceof IOException && (VALIDATION_ERRORS.contains(error.getMessage())
                || STORAGE_ERRORS.contains(error.getMessage()))) text.append(error.getMessage());
        else text.append("[message redacted]");
        text.append('\n');
        for (StackTraceElement frame : error.getStackTrace()) {
            text.append(indent).append("\tat ").append(frame.getClassName()).append('.')
                    .append(frame.getMethodName()).append('(');
            // Keep frame order, source names and line numbers without admitting absolute source paths.
            String file = frame.getFileName();
            if (frame.isNativeMethod()) text.append("Native Method");
            else if (file != null && file.matches("[A-Za-z0-9_$.-]+")) {
                text.append(file);
                if (frame.getLineNumber() >= 0) text.append(':').append(frame.getLineNumber());
            } else text.append("Unknown Source");
            text.append(")\n");
        }
        for (Throwable suppressed : error.getSuppressed()) append(text, suppressed, indent + "\t", "Suppressed: ", seen);
        if (error.getCause() != null) append(text, error.getCause(), indent, "Caused by: ", seen);
    }
}
