package com.pro.siliconhegemony.controller;

import jakarta.servlet.http.HttpServletResponse;
import com.pro.siliconhegemony.security.CryptoUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * 无状态 CORS 透传网关（JDK 25 虚拟线程驱动，仅作为浏览器直连遇 CORS/混合内容拦截时的按需兜底）：
 * 服务端不保存、不注入任何默认 AI API Key；所有 AI 请求完全由玩家自行提供端点与密钥发起。
 * SSE 转发采用单写者帧边界对齐缓冲与纯空闲心跳，确保 `: keep-alive` 绝不撕裂 JSON 块。
 */
@RestController
public class LlmProxyController {

    private static final Logger log = LoggerFactory.getLogger(LlmProxyController.class);
    private static final Set<String> SERVER_DEFAULT_SENTINELS = Set.of(
            "__SERVER_DEFAULT__",
            "__LEGACY_SERVER_DEFAULT__"
    );
    private static final String RETIRED_DEFAULT_SHA256 = "4658e78c3cb67da3440be19c73a00e0a7c3814d12771c62229ffa0a009478a70";
    private static final long DEFAULT_TIMEOUT_MS = 360_000L;
    private static final long MAX_TIMEOUT_MS = 600_000L;
    static final long DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000L;
    static final long DEFAULT_STREAM_HEARTBEAT_INTERVAL_MS = 15_000L;
    private static final int SOFT_PENDING_LINE_FLUSH_BYTES = 65_536;
    private static final int HARD_PENDING_FLUSH_BYTES = 262_144;

    static final String ERR_TRANSPORT = "TRANSPORT_ERROR";
    static final String ERR_TIMEOUT = "UPSTREAM_TIMEOUT";
    static final String ERR_STREAM_INTERRUPTED = "UPSTREAM_STREAM_INTERRUPTED";

    private static final byte[] SSE_KEEP_ALIVE = ": keep-alive\n\n".getBytes(StandardCharsets.UTF_8);

    private final ObjectMapper objectMapper;
    private final HttpClient redirectClient;
    private final ExecutorService virtualRelayExecutor;
    private final long streamIdleTimeoutMs;
    private final long streamHeartbeatIntervalMs;

    @Autowired
    public LlmProxyController(
            ObjectMapper objectMapper,
            @Qualifier("llmRedirectHttpClient") HttpClient redirectClient,
            @Qualifier("virtualRelayExecutor") ExecutorService virtualRelayExecutor
    ) {
        this(
                objectMapper,
                redirectClient,
                virtualRelayExecutor,
                DEFAULT_STREAM_IDLE_TIMEOUT_MS,
                DEFAULT_STREAM_HEARTBEAT_INTERVAL_MS
        );
    }

    LlmProxyController(
            ObjectMapper objectMapper,
            HttpClient redirectClient,
            ExecutorService virtualRelayExecutor,
            long streamIdleTimeoutMs,
            long streamHeartbeatIntervalMs
    ) {
        this.objectMapper = objectMapper;
        this.redirectClient = redirectClient;
        this.virtualRelayExecutor = virtualRelayExecutor;
        this.streamIdleTimeoutMs = Math.max(50L, streamIdleTimeoutMs);
        this.streamHeartbeatIntervalMs = Math.max(20L, streamHeartbeatIntervalMs);
    }

    @GetMapping(path = {"/api/llm/openai", "/silicon-hegemony/api/llm/openai"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> status() {
        ObjectNode body = objectMapper.createObjectNode();
        body.put("ok", true);
        body.put("hasServerDefaultKey", false);
        body.put("clientInitiatedOnly", true);
        return ResponseEntity.ok(body);
    }

    @PostMapping(path = {"/api/llm/openai", "/silicon-hegemony/api/llm/openai"},
            consumes = MediaType.APPLICATION_JSON_VALUE)
    public void proxy(@RequestBody(required = false) JsonNode body, HttpServletResponse response) throws Exception {
        if (body == null || !body.isObject()) {
            writeJsonError(response, 400, null, "缺少有效的请求参数。");
            return;
        }
        String baseUrl = body.path("baseUrl").asString("").trim();
        String operation = body.path("operation").asString("chat").trim();
        JsonNode payload = body.get("payload");
        boolean stream = body.path("stream").asBoolean(false);
        long timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(5_000L, body.path("timeoutMs").asLong(DEFAULT_TIMEOUT_MS)));

        if (baseUrl.isEmpty() || (!"chat".equals(operation) && !"models".equals(operation))
                || ("chat".equals(operation) && (payload == null || !payload.isObject()))) {
            writeJsonError(response, 400, null, "缺少有效的 Base URL 或请求参数。");
            return;
        }

        URI targetUri;
        try {
            targetUri = buildOpenAiEndpointUri(baseUrl, "models".equals(operation) ? "models" : "chat/completions");
        } catch (Exception e) {
            writeJsonError(response, 400, null, "Base URL 必须是有效的 HTTP(S) 接口地址。");
            return;
        }
        String safeHost = formatSafeHost(targetUri);

        String authToken = resolveExplicitToken(
                body.path("gatewayClientKey").asString(""),
                body.path("apiKey").asString("")
        );
        if (authToken.isBlank()) {
            writeJsonError(response, 400, null, "请由玩家自行填写有效的 API Key。服务端不托管默认 AI 密钥。");
            return;
        }

        if ("models".equals(operation)) {
            handleModels(targetUri, safeHost, authToken, response);
            return;
        }

        ObjectNode upstreamBody = ((ObjectNode) payload).deepCopy();
        upstreamBody.put("stream", stream);
        String encodedBody = objectMapper.writeValueAsString(upstreamBody);

        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(targetUri)
                .timeout(Duration.ofMillis(timeoutMs))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + authToken)
                .header("Accept-Encoding", "identity")
                .POST(HttpRequest.BodyPublishers.ofString(encodedBody, StandardCharsets.UTF_8));
        if (looksLikeGatewayToken(authToken)) {
            reqBuilder.header("x-api-key", authToken);
        }
        if (stream) {
            reqBuilder.header("Accept", "text/event-stream");
        }

        long startedAtMs = System.currentTimeMillis();
        try {
            if (!stream) {
                HttpResponse<String> upstream = redirectClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                if (upstream.statusCode() < 200 || upstream.statusCode() >= 300) {
                    log.warn("[LlmProxyController] Upstream non-2xx: host={} status={} stream=false elapsedMs={}",
                            safeHost, upstream.statusCode(), System.currentTimeMillis() - startedAtMs);
                }
                response.setStatus(upstream.statusCode());
                response.setHeader("x-sh-proxy-mode", "json-direct");
                response.setContentType(upstream.headers().firstValue("content-type").orElse("application/json; charset=utf-8"));
                response.getOutputStream().write(upstream.body().getBytes(StandardCharsets.UTF_8));
                response.getOutputStream().flush();
                return;
            }

            HttpResponse<InputStream> upstream = redirectClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
            String contentType = upstream.headers().firstValue("content-type").orElse("text/event-stream; charset=utf-8");

            if (upstream.statusCode() < 200 || upstream.statusCode() >= 300 || contentType.contains("application/json")) {
                byte[] allBytes;
                try (InputStream in = upstream.body()) {
                    allBytes = in.readAllBytes();
                }
                if (upstream.statusCode() < 200 || upstream.statusCode() >= 300) {
                    log.warn("[LlmProxyController] Upstream non-2xx: host={} status={} stream=true elapsedMs={}",
                            safeHost, upstream.statusCode(), System.currentTimeMillis() - startedAtMs);
                } else {
                    inspectDirectJsonResponse(allBytes, safeHost, System.currentTimeMillis() - startedAtMs);
                }
                response.setStatus(upstream.statusCode());
                response.setHeader("x-sh-proxy-mode", "stream-json-direct");
                response.setContentType(contentType);
                response.getOutputStream().write(allBytes);
                response.getOutputStream().flush();
                return;
            }

            pipeSseStream(upstream, contentType, response, timeoutMs, safeHost);
        } catch (Exception e) {
            boolean isTimeout = e instanceof java.net.http.HttpTimeoutException || e instanceof TimeoutException;
            log.warn("[LlmProxyController] Passthrough failed: host={} timedOut={} elapsedMs={} cause={}: {}",
                    safeHost, isTimeout, System.currentTimeMillis() - startedAtMs,
                    e.getClass().getSimpleName(), e.getMessage());
            if (!response.isCommitted()) {
                writeJsonError(response, isTimeout ? 504 : 502,
                        isTimeout ? ERR_TIMEOUT : ERR_TRANSPORT,
                        isTimeout ? "上游请求超时。" : "透传请求失败: " + e.getMessage());
            }
        }
    }

    private void handleModels(URI targetUri, String safeHost, String authToken, HttpServletResponse response) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(targetUri)
                .timeout(Duration.ofSeconds(12))
                .header("Authorization", "Bearer " + authToken)
                .header("Accept", "application/json")
                .GET();
        if (looksLikeGatewayToken(authToken)) {
            builder.header("x-api-key", authToken);
        }
        long startedAtMs = System.currentTimeMillis();
        HttpResponse<String> upstream = redirectClient.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (upstream.statusCode() < 200 || upstream.statusCode() >= 300) {
            log.warn("[LlmProxyController] Models discovery non-2xx: host={} status={} elapsedMs={}",
                    safeHost, upstream.statusCode(), System.currentTimeMillis() - startedAtMs);
            writeJsonError(response, upstream.statusCode(), null, "GET /models · HTTP " + upstream.statusCode());
            return;
        }
        JsonNode root = objectMapper.readTree(upstream.body());
        JsonNode data = root.get("data");
        if (data == null || !data.isArray()) {
            writeJsonError(response, 502, null, "GET /models returned an invalid model list.");
            return;
        }
        Set<String> sortedIds = new TreeSet<>();
        for (JsonNode item : data) {
            if (item.hasNonNull("id")) {
                String id = item.get("id").asString("").trim();
                if (!id.isEmpty()) {
                    sortedIds.add(id);
                }
            }
        }
        ObjectNode out = objectMapper.createObjectNode();
        ArrayNode arr = objectMapper.createArrayNode();
        sortedIds.forEach(arr::add);
        out.set("models", arr);
        response.setStatus(200);
        response.setContentType("application/json; charset=utf-8");
        response.getOutputStream().write(objectMapper.writeValueAsBytes(out));
        response.getOutputStream().flush();
    }

    /**
     * 单写者 SSE 帧边界对齐透传：
     * - 仅在完整 SSE 帧边界（`\n\n` / `\r\n\r\n`）刷出数据，保留末尾未完整分片在缓冲中等待下一 TCP 块；
     * - 仅当上游连续空闲达到心跳间隔且当前缓冲为空（严格处于帧边界）时，才写入 `: keep-alive\n\n`；
     * - 彻底消除并发写流、UTF-8 半字符截断与心跳插进 JSON 行中间的问题。
     */
    private void pipeSseStream(
            HttpResponse<InputStream> upstream,
            String contentType,
            HttpServletResponse response,
            long totalTimeoutMs,
            String safeHost
    ) throws Exception {
        response.setStatus(upstream.statusCode());
        response.setContentType(contentType);
        response.setHeader("Cache-Control", "no-cache, no-transform");
        response.setHeader("X-Accel-Buffering", "no");
        response.setHeader("x-sh-proxy-mode", "stream-forward");
        response.flushBuffer();

        OutputStream out = response.getOutputStream();
        long startedAtMs = System.currentTimeMillis();
        long deadlineMs = startedAtMs + totalTimeoutMs;
        long lastDataAtMs = startedAtMs;
        long lastWriteAtMs = startedAtMs;
        long totalBytesForwarded = 0L;

        ByteArrayOutputStream pending = new ByteArrayOutputStream(4096);
        SseStreamDiagnostics diagnostics = new SseStreamDiagnostics();
        Future<Integer> readTask = null;

        try (InputStream in = upstream.body()) {
            byte[] buf = new byte[8192];
            while (true) {
                long now = System.currentTimeMillis();
                long totalRemaining = deadlineMs - now;
                long idleRemaining = streamIdleTimeoutMs - (now - lastDataAtMs);
                if (totalRemaining <= 0 || idleRemaining <= 0) {
                    if (readTask != null) {
                        readTask.cancel(true);
                        readTask = null;
                    }
                    throw new TimeoutException("上游流式响应超时。");
                }

                if (readTask == null) {
                    readTask = virtualRelayExecutor.submit(() -> in.read(buf));
                }

                long heartbeatRemaining = Math.max(20L, streamHeartbeatIntervalMs - (now - lastWriteAtMs));
                long waitSliceMs = Math.max(20L, Math.min(heartbeatRemaining, Math.min(idleRemaining, totalRemaining)));

                int read;
                try {
                    read = readTask.get(waitSliceMs, TimeUnit.MILLISECONDS);
                    readTask = null;
                } catch (TimeoutException sliceWakeup) {
                    long afterWait = System.currentTimeMillis();
                    if (afterWait >= deadlineMs || (afterWait - lastDataAtMs) >= streamIdleTimeoutMs) {
                        readTask.cancel(true);
                        readTask = null;
                        throw new TimeoutException("上游流式响应超时。");
                    }
                    // 仅在真正处于完整 SSE 帧边界（pending 为空）且达到空闲心跳间隔时发送 keep-alive
                    if (pending.size() == 0 && (afterWait - lastWriteAtMs) >= streamHeartbeatIntervalMs) {
                        out.write(SSE_KEEP_ALIVE);
                        out.flush();
                        lastWriteAtMs = afterWait;
                    }
                    continue;
                }

                if (read < 0) {
                    if (pending.size() > 0) {
                        byte[] tail = pending.toByteArray();
                        observeSseChunk(tail, tail.length, diagnostics);
                        out.write(tail);
                        out.flush();
                        pending.reset();
                    }
                    logSseDiagnosticsIfAbnormal(safeHost, diagnostics, totalBytesForwarded, System.currentTimeMillis() - startedAtMs);
                    break;
                }

                if (read > 0) {
                    long receivedAt = System.currentTimeMillis();
                    lastDataAtMs = receivedAt;
                    totalBytesForwarded += read;
                    pending.write(buf, 0, read);
                    if (flushCompleteSseFrames(pending, out, diagnostics)) {
                        lastWriteAtMs = receivedAt;
                    }
                }
            }
        } catch (Exception e) {
            if (readTask != null) {
                readTask.cancel(true);
                readTask = null;
            }
            Throwable root = (e instanceof ExecutionException ee && ee.getCause() != null) ? ee.getCause() : e;
            boolean timedOut = root instanceof TimeoutException || root instanceof java.net.http.HttpTimeoutException;
            log.warn("[LlmProxyController] Stream interrupted: host={} timedOut={} bytesForwarded={} elapsedMs={} cause={}: {}",
                    safeHost, timedOut, totalBytesForwarded, System.currentTimeMillis() - startedAtMs,
                    root.getClass().getSimpleName(), root.getMessage());

            ObjectNode errObj = objectMapper.createObjectNode();
            ObjectNode inner = objectMapper.createObjectNode();
            inner.put("code", timedOut ? ERR_TIMEOUT : ERR_STREAM_INTERRUPTED);
            inner.put("message", timedOut ? "上游流式响应超时。" : "上游流式连接中断。");
            errObj.set("error", inner);
            byte[] errEvent = ("\n\ndata: " + objectMapper.writeValueAsString(errObj) + "\n\n").getBytes(StandardCharsets.UTF_8);
            try {
                if (pending.size() > 0) {
                    out.write(pending.toByteArray());
                    pending.reset();
                }
                out.write(errEvent);
                out.flush();
            } catch (Exception ignored) {
                // 下游浏览器已关闭连接时静默结束
            }
        } finally {
            if (readTask != null) {
                readTask.cancel(true);
            }
        }
    }

    private boolean flushCompleteSseFrames(ByteArrayOutputStream pending, OutputStream out, SseStreamDiagnostics diagnostics) throws Exception {
        int size = pending.size();
        if (size == 0) {
            return false;
        }
        byte[] bytes = pending.toByteArray();
        int flushEnd = findLastSseBoundaryEnd(bytes, size);
        if (flushEnd == 0 && size >= SOFT_PENDING_LINE_FLUSH_BYTES) {
            flushEnd = findLastNewlineEnd(bytes, size);
        }
        if (flushEnd == 0 && size >= HARD_PENDING_FLUSH_BYTES) {
            flushEnd = size;
        }
        if (flushEnd <= 0) {
            return false;
        }
        if (diagnostics != null) {
            observeSseChunk(bytes, flushEnd, diagnostics);
        }
        out.write(bytes, 0, flushEnd);
        out.flush();
        pending.reset();
        if (flushEnd < size) {
            pending.write(bytes, flushEnd, size - flushEnd);
        }
        return true;
    }

    static final class SseStreamDiagnostics {
        int dataEvents;
        boolean sawDone;
        boolean sawContent;
        boolean sawReasoning;
        String lastFinishReason;
        String errorCode;
        String errorPreview;
    }

    void observeSseChunk(byte[] bytes, int len, SseStreamDiagnostics diag) {
        if (diag == null || bytes == null || len <= 0) {
            return;
        }
        String chunk = new String(bytes, 0, len, StandardCharsets.UTF_8);
        String[] lines = chunk.split("\\r?\\n");
        for (String line : lines) {
            if (!line.startsWith("data:")) {
                continue;
            }
            String payload = line.substring(5).trim();
            if (payload.isEmpty()) {
                continue;
            }
            if ("[DONE]".equals(payload)) {
                diag.sawDone = true;
                continue;
            }
            diag.dataEvents += 1;
            observeOpenAiJsonPayload(payload, diag);
        }
    }

    private void observeOpenAiJsonPayload(String payload, SseStreamDiagnostics diag) {
        // 仅做轻量级无敏结构化遥测，绝不记录用户 prompt、API Key 或模型正常生成内容
        boolean maybeError = payload.contains("\"error\"");
        boolean maybeFinish = payload.contains("\"finish_reason\"");
        boolean needContent = !diag.sawContent && (payload.contains("\"content\"") || payload.contains("\"text\""));
        boolean needReasoning = !diag.sawReasoning && (payload.contains("\"reasoning_content\"") || payload.contains("\"reasoning\""));
        if (!maybeError && !maybeFinish && !needContent && !needReasoning) {
            return;
        }
        try {
            JsonNode root = objectMapper.readTree(payload);
            if (root == null || !root.isObject()) {
                return;
            }
            JsonNode errNode = root.get("error");
            if (errNode != null && !errNode.isNull()) {
                if (errNode.isObject()) {
                    String code = errNode.path("code").asString("");
                    if (code.isBlank()) {
                        code = errNode.path("type").asString("");
                    }
                    diag.errorCode = sanitizeLogSnippet(code, 48);
                    diag.errorPreview = sanitizeLogSnippet(errNode.path("message").asString(""), 120);
                } else {
                    diag.errorCode = "STREAM_ERROR";
                    diag.errorPreview = sanitizeLogSnippet(errNode.asString(""), 120);
                }
            }
            JsonNode choice = root.path("choices").path(0);
            if (choice.isObject()) {
                JsonNode finishNode = choice.get("finish_reason");
                if (finishNode != null && !finishNode.isNull()) {
                    String fr = finishNode.asString("").trim();
                    if (!fr.isEmpty()) {
                        diag.lastFinishReason = fr;
                    }
                }
                if (!diag.sawContent) {
                    if (hasNonEmptyText(choice.path("delta").get("content"))
                            || hasNonEmptyText(choice.path("message").get("content"))
                            || hasNonEmptyText(choice.get("text"))) {
                        diag.sawContent = true;
                    }
                }
                if (!diag.sawReasoning) {
                    if (hasNonEmptyText(choice.path("delta").get("reasoning_content"))
                            || hasNonEmptyText(choice.path("delta").get("reasoning"))
                            || hasNonEmptyText(choice.path("message").get("reasoning_content"))
                            || hasNonEmptyText(choice.path("message").get("reasoning"))) {
                        diag.sawReasoning = true;
                    }
                }
            }
        } catch (Exception ignored) {
            // 忽略非标准片段解析失败，不影响原始透传
        }
    }

    private void inspectDirectJsonResponse(byte[] allBytes, String safeHost, long elapsedMs) {
        if (allBytes == null || allBytes.length == 0) {
            log.warn("[LlmProxyController] Upstream 200 JSON empty body: host={} elapsedMs={}", safeHost, elapsedMs);
            return;
        }
        SseStreamDiagnostics diag = new SseStreamDiagnostics();
        diag.dataEvents = 1;
        observeOpenAiJsonPayload(new String(allBytes, StandardCharsets.UTF_8), diag);
        logSseDiagnosticsIfAbnormal(safeHost, diag, allBytes.length, elapsedMs);
    }

    private void logSseDiagnosticsIfAbnormal(String safeHost, SseStreamDiagnostics diag, long totalBytes, long elapsedMs) {
        if (diag.errorCode != null || (diag.errorPreview != null && !diag.errorPreview.isEmpty())) {
            log.warn("[LlmProxyController] Upstream SSE in-stream error: host={} code={} preview={} events={} bytes={} elapsedMs={}",
                    safeHost, diag.errorCode, diag.errorPreview, diag.dataEvents, totalBytes, elapsedMs);
            return;
        }
        if (!diag.sawContent) {
            log.warn("[LlmProxyController] Upstream SSE completed without content: host={} finishReason={} sawReasoning={} sawDone={} events={} bytes={} elapsedMs={}",
                    safeHost, diag.lastFinishReason, diag.sawReasoning, diag.sawDone, diag.dataEvents, totalBytes, elapsedMs);
            return;
        }
        if ("length".equalsIgnoreCase(diag.lastFinishReason) || "content_filter".equalsIgnoreCase(diag.lastFinishReason)) {
            log.warn("[LlmProxyController] Upstream SSE abnormal finish: host={} finishReason={} sawContent={} sawReasoning={} events={} bytes={} elapsedMs={}",
                    safeHost, diag.lastFinishReason, diag.sawContent, diag.sawReasoning, diag.dataEvents, totalBytes, elapsedMs);
        }
    }

    private static boolean hasNonEmptyText(JsonNode node) {
        if (node == null || node.isNull()) {
            return false;
        }
        if (node.isString()) {
            return !node.asString("").isEmpty();
        }
        if (node.isArray()) {
            for (JsonNode item : node) {
                if (hasNonEmptyText(item) || hasNonEmptyText(item.get("text")) || hasNonEmptyText(item.get("content"))) {
                    return true;
                }
            }
        }
        return false;
    }

    static String sanitizeLogSnippet(String raw, int maxLen) {
        if (raw == null) {
            return "";
        }
        String singleLine = raw.replaceAll("[\\r\\n\\t]+", " ").trim();
        // 脱敏任何形似 Bearer token 或 API Key 的片段
        String redacted = singleLine.replaceAll("(?i)(bearer\\s+)[A-Za-z0-9._\\-]{8,}", "$1[REDACTED]")
                .replaceAll("\\b(?:sk|ek|ak|pk|rk)-[A-Za-z0-9._\\-]{8,}\\b", "[REDACTED]");
        return redacted.length() > maxLen ? redacted.substring(0, maxLen) + "..." : redacted;
    }

    static int findLastSseBoundaryEnd(byte[] data, int len) {
        for (int i = len - 1; i >= 1; i--) {
            if (data[i] == '\n') {
                if (data[i - 1] == '\n') {
                    return i + 1;
                }
                if (i >= 3 && data[i - 1] == '\r' && data[i - 2] == '\n' && data[i - 3] == '\r') {
                    return i + 1;
                }
                if (i >= 2 && data[i - 1] == '\r' && data[i - 2] == '\n') {
                    return i + 1;
                }
            }
        }
        return 0;
    }

    private static int findLastNewlineEnd(byte[] data, int len) {
        for (int i = len - 1; i >= 0; i--) {
            if (data[i] == '\n') {
                return i + 1;
            }
        }
        return 0;
    }

    private void writeJsonError(HttpServletResponse response, int status, String code, String message) throws Exception {
        ObjectNode root = objectMapper.createObjectNode();
        ObjectNode err = objectMapper.createObjectNode();
        if (code != null) {
            err.put("code", code);
        }
        err.put("message", message);
        root.set("error", err);
        response.setStatus(status);
        response.setContentType("application/json; charset=utf-8");
        response.getOutputStream().write(objectMapper.writeValueAsBytes(root));
        response.getOutputStream().flush();
    }

    private static boolean isExplicitToken(String key) {
        return !key.isEmpty() && !SERVER_DEFAULT_SENTINELS.contains(key)
                && !RETIRED_DEFAULT_SHA256.equals(CryptoUtils.sha256Hex(key));
    }

    private static String resolveExplicitToken(String gatewayKey, String apiKey) {
        String g = gatewayKey == null ? "" : gatewayKey.trim();
        if (isExplicitToken(g)) {
            return g;
        }
        String a = apiKey == null ? "" : apiKey.trim();
        if (isExplicitToken(a)) {
            return a;
        }
        return "";
    }

    private static boolean looksLikeGatewayToken(String token) {
        return token.startsWith("sk-gw-") || token.startsWith("ek-gw-");
    }

    private static String formatSafeHost(URI uri) {
        if (uri == null || uri.getHost() == null) {
            return "unknown";
        }
        return uri.getPort() > 0 ? uri.getHost() + ":" + uri.getPort() : uri.getHost();
    }

    private static URI buildOpenAiEndpointUri(String rawBaseUrl, String suffix) {
        String trimmed = rawBaseUrl.trim();
        URI parsed = URI.create(trimmed);
        String scheme = parsed.getScheme();
        if (scheme == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("Invalid scheme");
        }
        String normalized = trimmed.replaceAll("/+$", "");
        if (normalized.endsWith("/chat/completions") && "chat/completions".equals(suffix)) {
            return URI.create(normalized);
        }
        if (normalized.endsWith("/models") && "models".equals(suffix)) {
            return URI.create(normalized);
        }
        return URI.create(normalized + "/" + suffix);
    }
}
