package com.kimi.tft;

import java.io.IOException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLHandshakeException;

/** Additional diagnostic boundaries; no Android runtime, HTTP requests or snapshot mutations. */
public final class SyncDiagnosticsBoundaryProbe {
    private static int checks;
    private static void check(boolean value, String label) {
        if (!value) throw new AssertionError(label);
        checks++;
    }
    private static SyncDiagnostics at(SyncDiagnostics.Stage stage) {
        SyncDiagnostics diagnostics = new SyncDiagnostics();
        diagnostics.at(stage);
        return diagnostics;
    }
    public static void main(String[] args) {
        SyncDiagnostics diagnostics = at(SyncDiagnostics.Stage.MANIFEST_VALIDATE);
        for (String error : new String[]{"Unsupported set", "Invalid version", "Invalid bundle route",
                "Oversized bundle", "Bundle checksum mismatch", "Too many data entries", "Invalid data path",
                "Missing core document", "Unexpected zip entry", "Data checksum mismatch", "Invalid data document",
                "Incomplete data snapshot", "Lookup set mismatch", "Unit item set mismatch", "Season mismatch",
                "Data limit exceeded"}) {
            IOException failure = new IOException(error);
            check(diagnostics.failureMessage(failure).contains("校验失败"), error);
            check(diagnostics.log(failure).contains(error), "literal reason " + error);
        }
        for (SyncDiagnostics.Stage stage : SyncDiagnostics.Stage.values()) {
            SyncDiagnostics phase = at(stage);
            check(phase.failureMessage(new IllegalStateException("permission denied DNS TLS HTTP 503"))
                    .contains("未知错误"), "no message guessing " + stage);
            check(phase.failureMessage(new IOException("wrapper", new UnknownHostException("private")))
                    .contains("DNS"), "nested DNS " + stage);
            check(phase.failureMessage(new IOException("wrapper", new SocketTimeoutException("private")))
                    .contains("超时"), "nested timeout " + stage);
        }
        check(diagnostics.failureMessage(new IOException("HTTP 503")).contains("未知错误"), "HTTP text is not a status type");
        check(diagnostics.failureMessage(new IOException("permission denied")).contains("未知错误"), "validation phase is not storage proof");
        check(diagnostics.failureMessage(new SocketException("connection reset")).contains("网络连接"), "socket type");
        for (int status : new int[]{301, 401, 403, 404, 429, 500, 503}) {
            SyncDiagnostics.HttpStatusException failure = new SyncDiagnostics.HttpStatusException(status);
            check(diagnostics.failureMessage(failure).contains("HTTP " + status), "HTTP status " + status);
        }
        IOException outer = new IOException("secret://credential body-secret /private/path");
        SSLHandshakeException cause = new SSLHandshakeException("token-secret");
        IOException suppressed = new IOException("cookie-secret");
        outer.initCause(cause);
        outer.addSuppressed(suppressed);
        outer.setStackTrace(new StackTraceElement[]{new StackTraceElement("com.kimi.tft.DataSync", "perform",
                "/private/path/DataSync.java", 120)});
        String log = diagnostics.log(outer);
        check(log.contains("com.kimi.tft.DataSync.perform(Unknown Source)"), "private source path redacted");
        check(!log.contains("secret") && !log.contains("/private"), "all external messages redacted");
        check(log.contains("Caused by:") && log.contains("Suppressed:"), "full diagnostic relations retained");
        check(outer.getCause() == cause && outer.getSuppressed()[0] == suppressed, "diagnostics do not mutate exception graph");
        check(outer.getMessage().startsWith("secret://"), "original exception remains intact");
        check(diagnostics.failureMessage(null).contains("未知错误"), "null error stays unknown");
        check(diagnostics.log(null).contains("unknown exception"), "null diagnostic");
        check(SyncDiagnostics.Outcome.UNCHANGED.message.contains("本次未变更"), "unchanged contract");
        check(SyncDiagnostics.Outcome.LOCAL_NEWER.message.contains("拒绝降级，保留本地版本"), "downgrade contract");
        check(!SyncDiagnostics.Outcome.UNCHANGED.message.equals(SyncDiagnostics.Outcome.LOCAL_NEWER.message), "distinct messages");
        System.out.println("diagnostics-boundary-checks=" + checks);
    }
}
