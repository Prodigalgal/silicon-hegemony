package com.pro.siliconhegemony;

import com.pro.siliconhegemony.storage.SqlitePersistenceStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "siliconhegemony.db-path=:memory:"
        }
)
class SiliconhegemonyApplicationTests {

    @LocalServerPort
    private int port;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private SqlitePersistenceStore persistenceStore;

    private final HttpClient httpClient = HttpClient.newHttpClient();

    @Test
    void paginationAndSearchAcrossRoomsArchivesAndLadder() throws Exception {
        String baseUrl = "http://127.0.0.1:" + port;

        // 1. Create 12 public rooms with distinct names/hosts/archetypes
        for (int i = 1; i <= 12; i++) {
            ObjectNode req = objectMapper.createObjectNode()
                    .put("name", (i % 3 == 0 ? "Dragon Theater #" : "Iron Front #") + i)
                    .put("isPublic", true)
                    .put("factionCount", 4)
                    .put("playerName", i % 2 == 0 ? "Commander-Bravo" : "Admiral-Alpha");
            req.set("startLocationConfig", objectMapper.createObjectNode()
                    .put("startMode", "PROCEDURAL_CAMPAIGN")
                    .put("archetype", i % 2 == 0 ? "archipelago" : "corridor")
                    .put("regionCount", 76));
            postJson(baseUrl + "/silicon-hegemony/api/mp/rooms", req);
        }

        JsonNode page1 = getJson(baseUrl + "/silicon-hegemony/api/mp/rooms?page=1&pageSize=5");
        assertEquals(5, page1.path("rooms").size());
        assertTrue(page1.path("total").asInt() >= 12);
        assertTrue(page1.path("totalPages").asInt() >= 3);
        assertEquals(1, page1.path("page").asInt());

        JsonNode searchRooms = getJson(baseUrl + "/silicon-hegemony/api/mp/rooms?q=Dragon&status=lobby&page=1&pageSize=2");
        assertEquals(2, searchRooms.path("rooms").size());
        assertEquals(4, searchRooms.path("total").asInt());
        assertEquals(2, searchRooms.path("totalPages").asInt());
        assertTrue(searchRooms.path("rooms").get(0).path("roomName").asString("").contains("Dragon"));

        // 2. Seed 10 match archives & verify SQL pagination + search
        for (int i = 1; i <= 10; i++) {
            ObjectNode report = objectMapper.createObjectNode();
            report.put("matchId", "match_page_" + String.format("%02d", i));
            report.put("durationDays", 10 + i);
            report.put("isFinished", true);
            report.set("winner", objectMapper.createObjectNode()
                    .put("id", "faction_1")
                    .put("name", i <= 3 ? "Crimson Dragon" : "Blue Coalition " + i));
            ArrayNode cards = objectMapper.createArrayNode();
            cards.add(objectMapper.createObjectNode()
                    .put("factionId", "faction_1")
                    .put("factionName", i <= 3 ? "Crimson Dragon" : "Blue Coalition " + i)
                    .put("modelKey", i % 2 == 0 ? "deepseek-r1" : "gpt-4o-mini")
                    .put("modelLabel", i % 2 == 0 ? "DeepSeek-R1" : "GPT-4o-mini")
                    .put("score", 80 + i)
                    .put("tier", "S"));
            report.set("factionScorecards", cards);
            persistenceStore.saveMatchArchive("rm_" + i, "Battle Room " + i, report, objectMapper.createArrayNode());
        }

        JsonNode archP2 = getJson(baseUrl + "/silicon-hegemony/api/mp/archives?page=2&pageSize=4");
        assertEquals(4, archP2.path("archives").size());
        assertEquals(10, archP2.path("total").asInt());
        assertEquals(3, archP2.path("totalPages").asInt());
        assertEquals(2, archP2.path("page").asInt());

        JsonNode archSearch = getJson(baseUrl + "/silicon-hegemony/api/mp/archives?q=Crimson&page=1&pageSize=2");
        assertEquals(2, archSearch.path("archives").size());
        assertEquals(3, archSearch.path("total").asInt());
        assertEquals(2, archSearch.path("totalPages").asInt());

        // 3. Seed 12 ladder models & verify pagination + search preserves true global rank
        ObjectNode ledger = objectMapper.createObjectNode();
        ledger.put("version", 1);
        ledger.set("recordedMatchIds", objectMapper.createArrayNode().add("m1"));
        ObjectNode models = objectMapper.createObjectNode();
        for (int i = 1; i <= 12; i++) {
            String key = i == 7 ? "deepseek-reasoner" : ("model-" + String.format("%02d", i));
            models.set(key, objectMapper.createObjectNode()
                    .put("modelKey", key)
                    .put("modelLabel", i == 7 ? "DeepSeek Reasoner" : ("Model #" + i))
                    .put("providerLabel", i == 7 ? "DeepSeek" : "OpenAI")
                    .put("rating", 1500 - i * 20)
                    .put("wins", 13 - i)
                    .put("matches", 15)
                    .put("avgScore", 90 - i));
        }
        ledger.set("models", models);
        persistenceStore.saveModelLadder(ledger);

        JsonNode ladderP2 = getJson(baseUrl + "/silicon-hegemony/api/mp/ladder?page=2&pageSize=5");
        assertEquals(5, ladderP2.path("items").size());
        assertEquals(12, ladderP2.path("total").asInt());
        assertEquals(3, ladderP2.path("totalPages").asInt());
        assertEquals(6, ladderP2.path("items").get(0).path("rank").asInt());
        assertEquals(10, ladderP2.path("items").get(4).path("rank").asInt());

        JsonNode ladderSearch = getJson(baseUrl + "/silicon-hegemony/api/mp/ladder?q=deepseek&page=1&pageSize=5");
        assertEquals(1, ladderSearch.path("items").size());
        assertEquals(7, ladderSearch.path("items").get(0).path("rank").asInt());
        assertEquals("DeepSeek Reasoner", ladderSearch.path("items").get(0).path("modelLabel").asString(""));
    }

    @Test
    void incrementalDeltaRingBufferAndPlayerInitiatedAiLifecycle() throws Exception {
        String baseUrl = "http://127.0.0.1:" + port;
        String wsUrl = "ws://127.0.0.1:" + port + "/silicon-hegemony/ws";

        // 1. Verify JDK 25 + Spring Boot 4.2 + Virtual Threads + incremental delta protocol + zero server AI key
        JsonNode statusJson = getJson(baseUrl + "/silicon-hegemony/api/mp/status");
        assertTrue(statusJson.path("ok").asBoolean(false));
        assertEquals("pure-relay", statusJson.path("mode").asString(""));
        assertEquals("incremental-delta", statusJson.path("syncProtocol").asString(""));
        assertTrue(statusJson.path("virtualThreadRequest").asBoolean(false));
        assertTrue(statusJson.path("runtime").asString("").contains("JDK 25"));
        assertFalse(statusJson.path("ai").path("hasServerDefaultKey").asBoolean(true));
        assertTrue(statusJson.path("ai").path("clientInitiatedOnly").asBoolean(false));

        JsonNode llmStatus = getJson(baseUrl + "/silicon-hegemony/api/llm/openai");
        assertTrue(llmStatus.path("ok").asBoolean(false));
        assertFalse(llmStatus.path("hasServerDefaultKey").asBoolean(true));

        // 2. Host creates room via REST
        ObjectNode createReq = objectMapper.createObjectNode()
                .put("name", "JDK25 Delta Relay Room")
                .put("isPublic", true)
                .put("factionCount", 4)
                .put("playerName", "Admiral-Host");

        JsonNode created = postJson(baseUrl + "/silicon-hegemony/api/mp/rooms", createReq);
        String roomCode = created.path("roomCode").asString("");
        String hostId = created.path("playerId").asString("");
        String hostToken = created.path("playerToken").asString("");
        assertTrue(roomCode.startsWith("SH-"));
        JsonNode freshRoom = getJson(baseUrl + "/silicon-hegemony/api/mp/rooms?q=JDK25%20Delta%20Relay%20Room");
        assertEquals(108, freshRoom.path("rooms").get(0).path("regionCount").asInt());

        // 3. Connect Host & Guest WebSockets
        TestWsClient hostWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
        TestWsClient guestWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
        TestWsClient rejoinWs = null;
        TestWsClient upToDateWs = null;
        TestWsClient spectatorWs = null;
        TestWsClient spoofWs = null;

        try {
            hostWs.send(objectMapper.createObjectNode()
                    .put("type", "hello")
                    .put("playerId", hostId)
                    .put("playerToken", hostToken)
                    .put("playerName", "Admiral-Host"));
            JsonNode hostWelcome = hostWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            assertTrue(hostWelcome.path("serverInfo").path("virtualThreads").asBoolean(false));
            assertEquals("incremental-delta", hostWelcome.path("serverInfo").path("syncProtocol").asString(""));

            hostWs.send(objectMapper.createObjectNode()
                    .put("type", "join_room")
                    .put("roomCode", roomCode)
                    .put("requestId", "host-join"));
            JsonNode hostJoined = hostWs.waitFor(m -> "room_joined".equals(m.path("type").asString("")));
            assertTrue(hostJoined.path("isHost").asBoolean(false));
            assertEquals("faction_1", hostJoined.path("myFactionId").asString(""));

            guestWs.send(objectMapper.createObjectNode().put("type", "hello").put("playerName", "General-Guest"));
            JsonNode guestWelcome = guestWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            String guestId = guestWelcome.path("playerId").asString("");
            String guestToken = guestWelcome.path("playerToken").asString("");

            guestWs.send(objectMapper.createObjectNode()
                    .put("type", "join_room")
                    .put("roomCode", roomCode)
                    .put("requestId", "guest-join"));
            guestWs.waitFor(m -> "room_joined".equals(m.path("type").asString("")));

            guestWs.send(objectMapper.createObjectNode().put("type", "claim_faction").put("factionId", "faction_2").put("requestId", "g-f2"));
            assertTrue(guestWs.waitFor(m -> "g-f2".equals(m.path("requestId").asString(""))).path("ok").asBoolean(false));

            guestWs.send(objectMapper.createObjectNode().put("type", "claim_ai_runner").put("factionId", "faction_3").put("bind", true).put("requestId", "g-ai3"));
            assertTrue(guestWs.waitFor(m -> "g-ai3".equals(m.path("requestId").asString(""))).path("ok").asBoolean(false));

            guestWs.send(objectMapper.createObjectNode().put("type", "set_ready").put("isReady", true).put("requestId", "g-ready"));
            assertTrue(guestWs.waitFor(m -> "g-ready".equals(m.path("requestId").asString(""))).path("ok").asBoolean(false));

            // 4. Host publishes full initial state (version 1) -> Guest receives game_full_sync
            ObjectNode initialGame = objectMapper.createObjectNode()
                    .put("gameStatus", "realtime_running")
                    .put("simulationTimeMs", 0);
            initialGame.set("turn", objectMapper.createObjectNode().put("number", 1));
            initialGame.set("campaignMap", objectMapper.createObjectNode().put("seed", "DELTA-SEED-25"));

            ObjectNode pubFull = objectMapper.createObjectNode()
                    .put("type", "publish_full_state")
                    .put("requestId", "h-pub-full")
                    .put("stateVersion", 1)
                    .put("isPaused", false);
            pubFull.set("game", initialGame);
            hostWs.send(pubFull);

            assertTrue(hostWs.waitFor(m -> "h-pub-full".equals(m.path("requestId").asString(""))).path("ok").asBoolean(false));
            JsonNode guestFull = guestWs.waitFor(m -> "game_full_sync".equals(m.path("type").asString("")));
            assertEquals(1, guestFull.path("stateVersion").asInt());
            assertEquals("DELTA-SEED-25", guestFull.path("game").path("campaignMap").path("seed").asString(""));

            // 5. Host publishes incremental delta v1 -> v2 -> up-to-date Guest receives ONLY tiny game_delta_sync
            ObjectNode pubDelta2 = objectMapper.createObjectNode()
                    .put("type", "publish_delta")
                    .put("baseVersion", 1)
                    .put("stateVersion", 2)
                    .put("simulationDay", 2)
                    .put("isPaused", false);
            pubDelta2.set("delta", objectMapper.createObjectNode().put("simulationTimeMs", 1000));
            hostWs.send(pubDelta2);

            JsonNode guestDelta2 = guestWs.waitFor(m -> "game_delta_sync".equals(m.path("type").asString("")));
            assertEquals(1, guestDelta2.path("baseVersion").asInt());
            assertEquals(2, guestDelta2.path("stateVersion").asInt());
            assertEquals(1000, guestDelta2.path("delta").path("simulationTimeMs").asInt());

            // 6. Guest disconnects briefly while Host publishes deltas v3 and v4 (missed 2 ticks)
            guestWs.close();
            Thread.sleep(150);

            ObjectNode pubDelta3 = objectMapper.createObjectNode()
                    .put("type", "publish_delta")
                    .put("baseVersion", 2)
                    .put("stateVersion", 3)
                    .put("simulationDay", 3)
                    .put("isPaused", false);
            pubDelta3.set("delta", objectMapper.createObjectNode().put("simulationTimeMs", 2000));
            hostWs.send(pubDelta3);

            ObjectNode pubDelta4 = objectMapper.createObjectNode()
                    .put("type", "publish_delta")
                    .put("baseVersion", 3)
                    .put("stateVersion", 4)
                    .put("simulationDay", 4)
                    .put("isPaused", false);
            pubDelta4.set("delta", objectMapper.createObjectNode().put("simulationTimeMs", 3000));
            hostWs.send(pubDelta4);
            hostWs.send(objectMapper.createObjectNode().put("type", "request_missing_deltas").put("sinceVersion", 4));
            JsonNode hostCurrent = hostWs.waitFor(m -> "sync_up_to_date".equals(m.path("type").asString("")));
            assertEquals(4, hostCurrent.path("stateVersion").asInt());

            // Spoofed token still rejected
            spoofWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
            spoofWs.send(objectMapper.createObjectNode().put("type", "hello").put("playerId", guestId).put("playerToken", "bad").put("playerName", "Spoof"));
            spoofWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            spoofWs.send(objectMapper.createObjectNode().put("type", "join_room").put("roomCode", roomCode).put("lastStateVersion", 2).put("requestId", "spoof"));
            assertFalse(spoofWs.waitFor(m -> "spoof".equals(m.path("requestId").asString(""))).path("ok").asBoolean(true));

            // 7. Guest reconnects reporting lastStateVersion=2 -> receives ONLY game_delta_batch [3, 4], NO full resend!
            rejoinWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
            rejoinWs.send(objectMapper.createObjectNode().put("type", "hello").put("playerId", guestId).put("playerToken", guestToken).put("playerName", "General-Guest"));
            rejoinWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            rejoinWs.send(objectMapper.createObjectNode()
                    .put("type", "join_room")
                    .put("roomCode", roomCode)
                    .put("lastStateVersion", 2)
                    .put("requestId", "rejoin-delta"));

            JsonNode rejoinBatch = rejoinWs.waitFor(m -> {
                String type = m.path("type").asString("");
                return "game_delta_batch".equals(type) || "game_full_sync".equals(type) || "sync_up_to_date".equals(type)
                        || ("rejoin-delta".equals(m.path("requestId").asString("")) && !m.path("ok").asBoolean());
            });
            assertEquals("game_delta_batch", rejoinBatch.path("type").asString(""), rejoinBatch::toString);
            assertEquals(2, rejoinBatch.path("fromVersion").asInt());
            assertEquals(4, rejoinBatch.path("toVersion").asInt());
            assertEquals(2, rejoinBatch.path("deltas").size());
            assertEquals(3, rejoinBatch.path("deltas").get(0).path("stateVersion").asInt());
            assertEquals(4, rejoinBatch.path("deltas").get(1).path("stateVersion").asInt());

            // 8. Explicit request_missing_deltas when already up-to-date -> sync_up_to_date!
            rejoinWs.send(objectMapper.createObjectNode().put("type", "request_missing_deltas").put("sinceVersion", 4));
            JsonNode upToDateMsg = rejoinWs.waitFor(m -> "sync_up_to_date".equals(m.path("type").asString("")));
            assertEquals(4, upToDateMsg.path("stateVersion").asInt());

            // 9. Silent checkpoint at v4 + delta v5 -> brand-new Spectator (lastStateVersion=0) receives checkpoint v4 + trailingDeltas [v5]
            ObjectNode cpGame = objectMapper.createObjectNode().put("gameStatus", "realtime_running").put("simulationTimeMs", 3000);
            cpGame.set("turn", objectMapper.createObjectNode().put("number", 4));
            cpGame.set("campaignMap", initialGame.path("campaignMap").deepCopy());
            ((ObjectNode) cpGame.path("campaignMap")).put("sandboxTerrainRevision", 1);
            ObjectNode pubCp = objectMapper.createObjectNode()
                    .put("type", "publish_checkpoint")
                    .put("stateVersion", 4)
                    .put("isPaused", false);
            pubCp.set("game", cpGame);
            hostWs.send(pubCp);
            ObjectNode checkpointWithoutMap = pubCp.deepCopy();
            ((ObjectNode) checkpointWithoutMap.path("game")).remove("campaignMap");
            hostWs.send(checkpointWithoutMap);

            ObjectNode pubDelta5 = objectMapper.createObjectNode()
                    .put("type", "publish_delta")
                    .put("baseVersion", 4)
                    .put("stateVersion", 5)
                    .put("simulationDay", 5)
                    .put("isPaused", false);
            pubDelta5.set("delta", objectMapper.createObjectNode().put("simulationTimeMs", 4000));
            hostWs.send(pubDelta5);

            // Rejoined guest gets ONLY single game_delta_sync v5 (never checkpoint spam!)
            JsonNode rejoinDelta5 = rejoinWs.waitFor(m -> "game_delta_sync".equals(m.path("type").asString("")));
            assertEquals(5, rejoinDelta5.path("stateVersion").asInt());

            // Brand-new spectator joins -> receives checkpoint v4 (with campaignMap!) + trailingDeltas [v5]
            spectatorWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
            spectatorWs.send(objectMapper.createObjectNode().put("type", "hello").put("playerName", "Observer"));
            spectatorWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            spectatorWs.send(objectMapper.createObjectNode().put("type", "join_room").put("roomCode", roomCode).put("requestId", "spec-join"));
            JsonNode specFull = spectatorWs.waitFor(m -> "game_full_sync".equals(m.path("type").asString("")));
            assertEquals(4, specFull.path("checkpointVersion").asInt());
            assertEquals(5, specFull.path("stateVersion").asInt());
            assertEquals("DELTA-SEED-25", specFull.path("game").path("campaignMap").path("seed").asString(""));
            assertEquals(1, specFull.path("game").path("campaignMap").path("sandboxTerrainRevision").asInt());
            assertEquals(1, specFull.path("trailingDeltas").size());
            assertEquals(5, specFull.path("trailingDeltas").get(0).path("stateVersion").asInt());

            // 10. Player operations & player-initiated AI decision relay with strict authorization
            rejoinWs.send(objectMapper.createObjectNode().put("type", "submit_player_operations").put("factionId", "faction_1").put("requestId", "illegal-op"));
            assertFalse(rejoinWs.waitFor(m -> "illegal-op".equals(m.path("requestId").asString(""))).path("ok").asBoolean(true));

            ObjectNode staleHostOperation = objectMapper.createObjectNode().put("type", "submit_player_operations")
                    .put("factionId", "faction_2").put("requestId", "stale-host-plan");
            staleHostOperation.putObject("metadata").put("expectedHostPlayerId", "previous-room-host");
            staleHostOperation.putArray("actions").addObject().put("type", "APPLY_FACTION_PLAN").put("endpoint", true);
            rejoinWs.send(staleHostOperation);
            JsonNode staleHostAck = rejoinWs.waitFor(m -> "stale-host-plan".equals(m.path("requestId").asString("")));
            assertFalse(staleHostAck.path("ok").asBoolean(true));
            assertTrue(staleHostAck.path("error").asString("").contains("房主已变化"));

            rejoinWs.send(objectMapper.createObjectNode().put("type", "submit_player_operations").put("factionId", "faction_2").put("requestId", "legal-op"));
            JsonNode relayedToHost = hostWs.waitFor(m -> "relay_player_operations".equals(m.path("type").asString("")));
            assertEquals("faction_2", relayedToHost.path("factionId").asString(""));

            ObjectNode hostAck = objectMapper.createObjectNode()
                    .put("type", "relay_action_ack")
                    .put("relayId", relayedToHost.path("relayId").asString(""))
                    .put("ok", true);
            hostAck.set("playerOperationFeedback", objectMapper.createObjectNode().put("accepted", 1).put("rejected", 0));
            hostWs.send(hostAck);
            JsonNode guestAck = rejoinWs.waitFor(m -> "legal-op".equals(m.path("requestId").asString("")));
            assertTrue(guestAck.path("ok").asBoolean(false));

            rejoinWs.send(objectMapper.createObjectNode().put("type", "submit_ai_decision").put("factionId", "faction_4").put("requestId", "bad-ai"));
            assertFalse(rejoinWs.waitFor(m -> "bad-ai".equals(m.path("requestId").asString(""))).path("ok").asBoolean(true));

            ObjectNode aiDec = objectMapper.createObjectNode().put("type", "submit_ai_decision").put("factionId", "faction_3").put("requestId", "good-ai");
            aiDec.set("decision", objectMapper.createObjectNode().put("reasoningSummary", "Guest browser LLM plan"));
            rejoinWs.send(aiDec);
            assertTrue(rejoinWs.waitFor(m -> "good-ai".equals(m.path("requestId").asString(""))).path("ok").asBoolean(false));
            JsonNode relayedAi = hostWs.waitFor(m -> "relay_ai_decision".equals(m.path("type").asString("")));
            assertEquals("faction_3", relayedAi.path("factionId").asString(""));
            assertFalse(relayedAi.has("relayId"));

            ObjectNode mcpDecision = aiDec.deepCopy().put("requestId", "mcp-ai").put("relayId", "guest-relay-id");
            mcpDecision.putObject("aiMeta").put("source", "mcp").put("mcpCommandId", "cmd_test");
            rejoinWs.send(mcpDecision);
            JsonNode relayedMcp = hostWs.waitFor(m -> "cmd_test".equals(m.path("aiMeta").path("mcpCommandId").asString("")));
            String mcpRelayId = relayedMcp.path("relayId").asString("");
            assertTrue(mcpRelayId.startsWith("rly_"));
            assertFalse(relayedMcp.has("requestId"));
            ObjectNode mcpAck = objectMapper.createObjectNode().put("type", "relay_action_ack").put("relayId", mcpRelayId).put("ok", true);
            ObjectNode receipt = mcpAck.putObject("aiDecisionReceipt").put("commandId", "cmd_test").put("factionId", "faction_3")
                    .put("status", "rejected").put("ok", false);
            hostWs.send(mcpAck);
            JsonNode mcpGuestAck = rejoinWs.waitFor(m -> "mcp-ai".equals(m.path("requestId").asString("")));
            assertEquals(receipt, mcpGuestAck.path("aiDecisionReceipt"));

            // 11. Reconnect while already at latest version -> sync_up_to_date without resending game state
            upToDateWs = TestWsClient.connect(httpClient, objectMapper, wsUrl);
            upToDateWs.send(objectMapper.createObjectNode().put("type", "hello").put("playerId", guestId).put("playerToken", guestToken).put("playerName", "General-Guest"));
            upToDateWs.waitFor(m -> "welcome".equals(m.path("type").asString("")));
            upToDateWs.send(objectMapper.createObjectNode().put("type", "join_room").put("roomCode", roomCode).put("lastStateVersion", 5).put("requestId", "rejoin-current"));
            JsonNode upToDateJoin = upToDateWs.waitFor(m -> "sync_up_to_date".equals(m.path("type").asString("")));
            assertEquals(5, upToDateJoin.path("stateVersion").asInt());
        } finally {
            hostWs.close();
            guestWs.close();
            if (spoofWs != null) spoofWs.close();
            if (rejoinWs != null) rejoinWs.close();
            if (spectatorWs != null) spectatorWs.close();
            if (upToDateWs != null) upToDateWs.close();
        }
    }

    private JsonNode getJson(String url) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).GET().build();
        HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertEquals(200, resp.statusCode(), "GET " + url + " failed: " + resp.body());
        return objectMapper.readTree(resp.body());
    }

    private JsonNode postJson(String url, ObjectNode body) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
                .build();
        HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertTrue(resp.statusCode() >= 200 && resp.statusCode() < 300, "POST " + url + " failed: " + resp.body());
        return objectMapper.readTree(resp.body());
    }

    static final class TestWsClient implements WebSocket.Listener {
        private final ObjectMapper mapper;
        private final BlockingQueue<JsonNode> queue = new LinkedBlockingQueue<>();
        private final StringBuilder buf = new StringBuilder();
        private WebSocket ws;

        private TestWsClient(ObjectMapper mapper) {
            this.mapper = mapper;
        }

        static TestWsClient connect(HttpClient client, ObjectMapper mapper, String url) throws Exception {
            TestWsClient c = new TestWsClient(mapper);
            c.ws = client.newWebSocketBuilder().buildAsync(URI.create(url), c).get(5, TimeUnit.SECONDS);
            return c;
        }

        void send(ObjectNode node) {
            ws.sendText(mapper.writeValueAsString(node), true).join();
        }

        JsonNode waitFor(Predicate<JsonNode> pred) throws Exception {
            long deadline = System.currentTimeMillis() + 6000;
            while (System.currentTimeMillis() < deadline) {
                JsonNode next = queue.poll(500, TimeUnit.MILLISECONDS);
                if (next != null && pred.test(next)) return next;
            }
            fail("Timed out waiting for matching WS message");
            return null;
        }

        void close() {
            if (ws != null) {
                try { ws.sendClose(WebSocket.NORMAL_CLOSURE, "done").get(2, TimeUnit.SECONDS); } catch (Exception ignored) {}
            }
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buf.append(data);
            if (last) {
                String full = buf.toString();
                buf.setLength(0);
                try { queue.offer(mapper.readTree(full)); } catch (Exception ignored) {}
            }
            webSocket.request(1);
            return null;
        }
    }
}
