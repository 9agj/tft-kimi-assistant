package com.kimi.tft;

import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLHandshakeException;

/** JVM-only diagnostics checks. Does not execute Android networking or snapshot writes. */
public final class SyncDiagnosticsProbe {
    private static int checks;
    private static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
        checks++;
    }
    private static SyncDiagnostics at(SyncDiagnostics.Stage stage) {
        SyncDiagnostics trace = new SyncDiagnostics();
        trace.at(stage);
        return trace;
    }
    public static void main(String[] args) {
        SyncDiagnostics download = at(SyncDiagnostics.Stage.MANIFEST_DOWNLOAD);
        check(download.failureMessage(new UnknownHostException("secret.invalid")).contains("DNS"), "DNS type");
        check(download.failureMessage(new SSLHandshakeException("untrusted cert")).contains("TLS"), "TLS type");
        check(download.failureMessage(new SocketTimeoutException("read timeout")).contains("超时"), "timeout type");
        check(download.failureMessage(new ConnectException("refused")).contains("网络连接"), "connect type");
        check(download.failureMessage(new SyncDiagnostics.HttpStatusException(503)).contains("HTTP 503"), "HTTP status");
        check(download.failureMessage(new IOException("read error")).contains("下载错误"), "unclassified download not DNS");
        check(download.failureMessage(new IOException("wrapper", new SSLHandshakeException("handshake"))).contains("TLS"), "nested TLS cause");
        check(download.failureMessage(new IllegalStateException("surprise")).contains("未知错误"), "unknown remains unknown");
        check(at(SyncDiagnostics.Stage.BUNDLE_DOWNLOAD).failureMessage(new IOException("read error")).contains("数据包下载"), "bundle download stage");
        check(at(SyncDiagnostics.Stage.BUNDLE_VALIDATE).failureMessage(new IOException("Bundle checksum mismatch")).contains("校验失败"), "checksum failure");
        check(at(SyncDiagnostics.Stage.ENTRIES_VALIDATE).failureMessage(new IOException("Invalid data path")).contains("清单条目校验"), "path validation stage");
        check(at(SyncDiagnostics.Stage.SNAPSHOT_VALIDATE).failureMessage(new IOException("Season mismatch")).contains("赛季与完整性校验"), "season failure");
        check(at(SyncDiagnostics.Stage.STAGE_PREPARE).failureMessage(new IOException("permission denied")).contains("本地存储"), "stage storage failure");
        check(at(SyncDiagnostics.Stage.ENTRY_WRITE).failureMessage(new IOException("disk full")).contains("本地存储"), "entry write failure");
        check(at(SyncDiagnostics.Stage.POINTER_COMMIT).failureMessage(new IOException("Snapshot pointer failed")).contains("本地存储"), "pointer failure");
        check(SyncDiagnostics.Outcome.UNCHANGED.message.contains("一致"), "same version");
        check(SyncDiagnostics.Outcome.LOCAL_NEWER.message.contains("早于本地"), "older remote");
        check(!SyncDiagnostics.Outcome.LOCAL_NEWER.message.contains("最新"), "older is not up-to-date");
        check(SyncDiagnostics.Outcome.UPDATED.message.contains("完成校验"), "updated message");
        for (SyncDiagnostics.Stage stage : SyncDiagnostics.Stage.values()) {
            String message = at(stage).failureMessage(new IOException("external detail"));
            check(message.contains("同步失败") && message.contains("未替换本地数据"), "failure preserves data statement " + stage);
            check(!message.contains("已校验的离线") && !message.contains("同步成功"), "no false offline/success " + stage);
        }
        IOException original = new IOException("https://alice:secret-value@example.test/data?token=secret-value /data/user/0/private/cache response-body-secret");
        SSLHandshakeException cause = new SSLHandshakeException("Authorization: Bearer secret-value");
        original.initCause(cause);
        original.addSuppressed(new IOException("cookie=secret-value"));
        String log = download.log(original);
        check(log.contains("MANIFEST_DOWNLOAD") && log.contains("TLS"), "log stage/category");
        check(log.contains("java.io.IOException") && log.contains("javax.net.ssl.SSLHandshakeException"), "original classes");
        check(log.contains("Caused by:") && log.contains("Suppressed:"), "causal/suppressed chains");
        check(log.contains("SyncDiagnosticsProbe.main"), "original stack frame");
        check(!log.contains("secret-value") && !log.contains("response-body-secret") && !log.contains("/data/user") && !log.contains("example.test"), "no raw response, credentials, URL or private path");
        check(!download.failureMessage(original).contains("secret-value"), "UI safe detail");
        check(at(SyncDiagnostics.Stage.BUNDLE_VALIDATE).log(new IOException("Bundle checksum mismatch")).contains("Bundle checksum mismatch"), "trusted error message retained");
        check(download.log(new SyncDiagnostics.HttpStatusException(404)).contains("HTTP 404"), "HTTP original code retained");
        IOException first = new IOException("a"), second = new IOException("b");
        first.initCause(second); second.initCause(first);
        check(download.log(first).contains("circular reference"), "cause cycle is bounded");
        // t56 E：阶段/类别映射可执行断言（解包校验失败、未知解包错误、JSON 语法、资格阶段与原始 code）。
        check(at(SyncDiagnostics.Stage.BUNDLE_UNPACK).failureMessage(new java.util.zip.ZipException("invalid entry CRC")).contains("校验失败"), "zip failure classified");
        check(at(SyncDiagnostics.Stage.BUNDLE_UNPACK).failureMessage(new java.io.EOFException("unexpected end")).contains("校验失败"), "eof classified");
        check(at(SyncDiagnostics.Stage.BUNDLE_UNPACK).failureMessage(new IOException("opaque")).contains("解包错误，类别未知"), "generic unpack stays unknown");
        check(at(SyncDiagnostics.Stage.SNAPSHOT_VALIDATE).failureMessage(new IOException("Invalid data document", new IllegalArgumentException("bad json"))).contains("校验失败"), "json syntax classified");
        check(at(SyncDiagnostics.Stage.ELIGIBILITY_VALIDATE).failureMessage(new IOException("Season mismatch")).contains("资格"), "eligibility stage message");
        check(at(SyncDiagnostics.Stage.ELIGIBILITY_VALIDATE).failureMessage(new SyncDiagnostics.EligibilityException("PBE_SNAPSHOT", java.util.Collections.singletonList("queue=pbe"))).contains("PBE_SNAPSHOT"), "eligibility code retained");
        check(at(SyncDiagnostics.Stage.ELIGIBILITY_VALIDATE).log(new SyncDiagnostics.EligibilityException("PBE_SNAPSHOT", java.util.Collections.singletonList("queue=pbe"))).contains("ELIGIBILITY_VALIDATE"), "eligibility log stage");
        // D1 regression: Zip/EOF only imply validation failure while unpacking.
        for (SyncDiagnostics.Stage stage : SyncDiagnostics.Stage.values()) {
            String ioCategory = "未知错误";
            if (stage == SyncDiagnostics.Stage.MANIFEST_DOWNLOAD || stage == SyncDiagnostics.Stage.BUNDLE_DOWNLOAD) {
                ioCategory = "下载错误，类别未知";
            } else if (stage == SyncDiagnostics.Stage.STAGE_PREPARE || stage == SyncDiagnostics.Stage.ENTRY_WRITE
                    || stage == SyncDiagnostics.Stage.MANIFEST_WRITE || stage == SyncDiagnostics.Stage.SNAPSHOT_COMMIT
                    || stage == SyncDiagnostics.Stage.POINTER_COMMIT) {
                ioCategory = "本地存储错误";
            }
            String malformedCategory = stage == SyncDiagnostics.Stage.BUNDLE_UNPACK ? "校验失败" : ioCategory;
            String nonIoCategory = stage == SyncDiagnostics.Stage.BUNDLE_UNPACK ? "校验失败" : "未知错误";
            for (IOException malformed : new IOException[]{new java.util.zip.ZipException("opaque"), new java.io.EOFException("opaque")}) {
                check(at(stage).failureMessage(malformed).contains("（" + malformedCategory + "）"), "D1 direct " + stage + " " + malformed.getClass().getSimpleName());
                check(at(stage).failureMessage(new IOException("wrapper", malformed)).contains("（" + malformedCategory + "）"), "D1 IO wrapper " + stage + " " + malformed.getClass().getSimpleName());
                check(at(stage).failureMessage(new IllegalStateException("wrapper", malformed)).contains("（" + nonIoCategory + "）"), "D1 non-IO wrapper " + stage + " " + malformed.getClass().getSimpleName());
            }
        }
        System.out.println("diagnostics-checks=" + checks);
    }
}
