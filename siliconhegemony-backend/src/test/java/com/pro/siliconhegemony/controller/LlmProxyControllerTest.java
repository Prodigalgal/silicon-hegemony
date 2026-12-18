package com.pro.siliconhegemony.controller;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.*;

class LlmProxyControllerTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private HttpServer mockUpstream;
    private ExecutorService relayExecutor;

    @AfterEach
    void tearDown() {
        if (mockUpstream != null) {
            mockUpstream.stop(0);
            mockUpstream = null;
        }
        if (relayExecutor != null) {
            relayExecutor.close();
            relayExecutor = null;
        }
    }

    private LlmProxyController createController(long idleTimeoutMs, long heartbeatIntervalMs) {
        relayExecutor = Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name("test-vt-", 0).factory());
        HttpClient client = HttpClient.newBuilder()
                .executor(relayExecutor)
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        return new LlmProxyController(objectMapper, client, relayExecutor, idleTimeoutMs, heartbeatIntervalMs);
    }

    private ObjectNode buildChatRequest(String baseUrl, String apiKey, boolean stream) {
        ObjectNode req = objectMapper.createObjectNode();
        req.put("baseUrl", baseUrl);
        req.put("apiKey", apiKey);
        req.put("stream", stream);
        req.put("timeoutMs", 5000);
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("model", "test-model");
        payload.putArray("messages");
        req.set("payload", payload);
        return req;
    }

    @Test
    void sseHeartbeatNeverSplitsMidJsonChunkAndFiresOnlyAtCleanFrameBoundaries() throws Exception {
        mockUpstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mockUpstream.createContext("/v1/chat/completions", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
            exchange.sendResponseHeaders(200, 0);
            try (OutputStream os = exchange.getResponseBody()) {
                // Chunk 1: deliberately split in the middle of a JSON data line and sleep longer than heartbeat interval
                os.write("data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"actions\\\":".getBytes(StandardCharsets.UTF_8));
                os.flush();
                Thread.sleep(90);
                os.write("[]}\"}}]}\n\n".getBytes(StandardCharsets.UTF_8));
                os.flush();

                // Clean idle pause between complete SSE frames: heartbeat should fire here cleanly
                Thread.sleep(110);

                os.write("data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n".getBytes(StandardCharsets.UTF_8));
                os.flush();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        mockUpstream.start();

        String baseUrl = "http://127.0.0.1:" + mockUpstream.getAddress().getPort() + "/v1";
        LlmProxyController controller = createController(3000, 40);
        MockHttpServletResponse res = new MockHttpServletResponse();

        controller.proxy(buildChatRequest(baseUrl, "sk-test-valid-key", true), res);

        assertEquals(200, res.getStatus());
        assertNull(res.getHeader("Connection"), "Must not send HTTP/1.1 hop-by-hop Connection header");

        String body = res.getContentAsString(StandardCharsets.UTF_8);
        assertTrue(body.contains(": keep-alive\n\n"), "Idle pause at clean boundary should emit keep-alive");

        // Every single `data:` line (except [DONE]) must remain 100% valid JSON, never spliced by `: keep-alive`
        List<JsonNode> parsedChunks = new ArrayList<>();
        for (String event : body.split("\n\n")) {
            String trimmed = event.trim();
            if (trimmed.isEmpty() || trimmed.startsWith(":")) {
                continue;
            }
            assertTrue(trimmed.startsWith("data:"), "Unexpected malformed SSE event: " + trimmed);
            String payload = trimmed.substring(5).trim();
            if ("[DONE]".equals(payload)) {
                continue;
            }
            parsedChunks.add(objectMapper.readTree(payload));
        }
        assertEquals(2, parsedChunks.size());
        assertEquals("{\"actions\":[]}", parsedChunks.get(0).at("/choices/0/delta/content").asString());
        assertEquals("stop", parsedChunks.get(1).at("/choices/0/finish_reason").asString());
    }

    @Test
    void sseIdleTimeoutEmitsUppercaseUpstreamTimeoutCode() throws Exception {
        mockUpstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mockUpstream.createContext("/v1/chat/completions", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
            exchange.sendResponseHeaders(200, 0);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write("data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"thinking\"}}]}\n\n".getBytes(StandardCharsets.UTF_8));
                os.flush();
                Thread.sleep(600);
            } catch (Exception ignored) {
            }
        });
        mockUpstream.start();

        String baseUrl = "http://127.0.0.1:" + mockUpstream.getAddress().getPort() + "/v1";
        LlmProxyController controller = createController(140, 40);
        MockHttpServletResponse res = new MockHttpServletResponse();

        controller.proxy(buildChatRequest(baseUrl, "sk-test-valid-key", true), res);

        String body = res.getContentAsString(StandardCharsets.UTF_8);
        assertTrue(body.contains("\"code\":\"UPSTREAM_TIMEOUT\""), "Expected uppercase UPSTREAM_TIMEOUT in body: " + body);
    }

    @Test
    void rejectsBothServerDefaultSentinelsWith400() throws Exception {
        LlmProxyController controller = createController(3000, 100);
        for (String sentinel : List.of("__SERVER_DEFAULT__", "__LEGACY_SERVER_DEFAULT__", "")) {
            MockHttpServletResponse res = new MockHttpServletResponse();
            controller.proxy(buildChatRequest("https://api.example.com/v1", sentinel, true), res);
            assertEquals(400, res.getStatus(), "Sentinel should be rejected: " + sentinel);
        }
    }

    @Test
    void sseDiagnosticsCaptureInStreamErrorsAndRedactSecrets() {
        LlmProxyController controller = createController(3000, 100);
        LlmProxyController.SseStreamDiagnostics diag = new LlmProxyController.SseStreamDiagnostics();
        String sse = "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"think\"}}]}\n\n"
                + "data: {\"error\":{\"code\":\"rate_limit\",\"message\":\"Rejected Bearer sk-secret-1234567890abcd\"}}\n\n"
                + "data: [DONE]\n\n";
        byte[] bytes = sse.getBytes(StandardCharsets.UTF_8);
        controller.observeSseChunk(bytes, bytes.length, diag);

        assertEquals(2, diag.dataEvents);
        assertTrue(diag.sawDone);
        assertTrue(diag.sawReasoning);
        assertFalse(diag.sawContent);
        assertEquals("rate_limit", diag.errorCode);
        assertFalse(diag.errorPreview.contains("sk-secret-1234567890abcd"), "Must redact secret keys in diagnostics");
        assertTrue(diag.errorPreview.contains("[REDACTED]"));
    }
}
