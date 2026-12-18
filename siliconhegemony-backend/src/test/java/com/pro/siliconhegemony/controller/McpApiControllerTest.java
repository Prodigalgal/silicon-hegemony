package com.pro.siliconhegemony.controller;

import com.pro.siliconhegemony.service.McpBridgeService;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class McpApiControllerTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void fullMcpTokenLifecycleInitializeToolsAndCommandReceiptRoundTrip() throws Exception {
        McpBridgeService service = new McpBridgeService(objectMapper);
        McpApiController controller = new McpApiController(service, objectMapper);

        // 1. 为两个 AI 势力签发临时 MCP 令牌
        ObjectNode createReq = objectMapper.createObjectNode();
        createReq.put("matchLabel", "Test Campaign");
        ArrayNode factions = createReq.putArray("factions");
        factions.addObject().put("factionId", "faction_2").put("factionName", "Northern Union");
        factions.addObject().put("factionId", "faction_3").put("factionName", "Pacific Pact");

        ResponseEntity<ObjectNode> createRes = controller.createOrUpdateSession(createReq);
        assertEquals(200, createRes.getStatusCode().value());
        ObjectNode sessionBody = createRes.getBody();
        assertNotNull(sessionBody);
        assertTrue(sessionBody.path("ok").asBoolean());
        String bridgeId = sessionBody.path("bridgeId").asString();
        String bridgeSecret = sessionBody.path("bridgeSecret").asString();
        String f2Token = sessionBody.path("tokensByFactionId").path("faction_2").path("token").asString();
        String f3Token = sessionBody.path("tokensByFactionId").path("faction_3").path("token").asString();
        assertTrue(f2Token.startsWith("shm_"));
        assertTrue(f3Token.startsWith("shm_"));
        assertNotEquals(f2Token, f3Token);

        // 2. 非法令牌必须被 401 拒绝
        ObjectNode initRpc = objectMapper.createObjectNode();
        initRpc.put("jsonrpc", "2.0");
        initRpc.put("id", 1);
        initRpc.put("method", "initialize");
        initRpc.putObject("params").put("protocolVersion", "2025-03-26");
        ResponseEntity<JsonNode> badAuthRes = controller.handleMcpJsonRpc(
                null, "Bearer shm_invalid", null, initRpc, new MockHttpServletRequest()
        );
        assertEquals(401, badAuthRes.getStatusCode().value());

        // 3. 合法令牌完成 MCP initialize + tools/list
        ResponseEntity<JsonNode> initRes = controller.handleMcpJsonRpc(
                null, "Bearer " + f2Token, null, initRpc, new MockHttpServletRequest()
        );
        assertEquals(200, initRes.getStatusCode().value());
        assertEquals("silicon-hegemony-mcp", initRes.getBody().at("/result/serverInfo/name").asString());
        assertTrue(initRes.getBody().at("/result/instructions").asString().contains("Northern Union"));

        ObjectNode listRpc = objectMapper.createObjectNode();
        listRpc.put("jsonrpc", "2.0");
        listRpc.put("id", 2);
        listRpc.put("method", "tools/list");
        ResponseEntity<JsonNode> listRes = controller.handleMcpJsonRpc(
                f2Token, null, null, listRpc, new MockHttpServletRequest()
        );
        assertEquals(200, listRes.getStatusCode().value());
        assertTrue(listRes.getBody().at("/result/tools").size() >= 13);
        String toolsJson = listRes.getBody().at("/result/tools").toString();
        assertTrue(toolsJson.contains("move_to_tile"));
        assertTrue(toolsJson.contains("assault_tile"));
        assertTrue(toolsJson.contains("frontline_advance"));
        assertTrue(toolsJson.contains("build_tile_defense"));
        assertTrue(toolsJson.contains("move_to_point"));
        assertTrue(toolsJson.contains("advance_to_point"));
        assertTrue(toolsJson.contains("build_at_point"));
        assertTrue(toolsJson.contains("get_command_status"));

        // 4. 宿主机浏览器推送战争迷雾过滤后的势力快照
        ObjectNode hostSync = objectMapper.createObjectNode();
        hostSync.put("bridgeSecret", bridgeSecret);
        ObjectNode snaps = hostSync.putObject("snapshotsByFactionId");
        ObjectNode f2Snap = snaps.putObject("faction_2");
        f2Snap.put("factionId", "faction_2");
        f2Snap.putObject("board").putObject("map").put("mode", "dynamic_pixel_sandbox");
        f2Snap.putObject("visibleTerritoriesById").putObject("r1").put("id", "r1").put("name", "北沽");

        ResponseEntity<ObjectNode> syncRes1 = controller.hostBridgeSync(bridgeId, hostSync);
        assertEquals(200, syncRes1.getStatusCode().value());
        assertTrue(syncRes1.getBody().path("ok").asBoolean());
        var pixelTools = controller.handleMcpJsonRpc(f2Token, null, null, listRpc, new MockHttpServletRequest());
        String pixelToolsJson = pixelTools.getBody().at("/result/tools").toString();
        assertFalse(pixelToolsJson.contains("\"move_to_tile\""));
        assertFalse(pixelToolsJson.contains("\"advance_to_point\""));
        assertTrue(pixelToolsJson.contains("AUTONOMY_GOAL"));
        assertTrue(pixelToolsJson.contains("expectedRevision"));
        assertFalse(pixelToolsJson.contains("GARRISON_FRONTLINE"));
        assertFalse(pixelToolsJson.contains("build_at_point"));
        assertFalse(pixelToolsJson.contains("configure_theater_staff"));

        ObjectNode cachedGroundCall = listRpc.deepCopy().put("method", "tools/call");
        cachedGroundCall.putObject("params").put("name", "move_to_tile");
        var blocked = controller.handleMcpJsonRpc(f2Token, null, null, cachedGroundCall, new MockHttpServletRequest());
        assertTrue(blocked.getBody().toString().contains("strategic_goal_required"));
        ObjectNode legacy = objectMapper.createObjectNode();
        legacy.putArray("actions").addObject().put("type", "ATTACK");
        assertEquals("strategic_goal_required", callTool(controller, f2Token, "submit_command_batch", legacy).path("code").asString());
        legacy.put("planId", "mixed");
        assertEquals("mixed_plan", callTool(controller, f2Token, "submit_command_batch", legacy).path("code").asString());

        // 5. 外部 MCP 调用 get_territory_details 读取快照
        ObjectNode readTerrRpc = objectMapper.createObjectNode();
        readTerrRpc.put("jsonrpc", "2.0");
        readTerrRpc.put("id", 3);
        readTerrRpc.put("method", "tools/call");
        ObjectNode readParams = readTerrRpc.putObject("params");
        readParams.put("name", "get_territory_details");
        readParams.putObject("arguments").put("territoryId", "r1");
        ResponseEntity<JsonNode> terrRes = controller.handleMcpJsonRpc(
                null, "Bearer " + f2Token, null, readTerrRpc, new MockHttpServletRequest()
        );
        assertEquals(200, terrRes.getStatusCode().value());
        assertFalse(terrRes.getBody().at("/result/isError").asBoolean());
        assertTrue(terrRes.getBody().at("/result/content/0/text").asString().contains("北沽"));

        // 6. 外部 MCP 并发提交 submit_command_batch，宿主机拉取并回传执行回执
        ObjectNode cmdRpc = objectMapper.createObjectNode();
        cmdRpc.put("jsonrpc", "2.0");
        cmdRpc.put("id", 4);
        cmdRpc.put("method", "tools/call");
        ObjectNode cmdParams = cmdRpc.putObject("params");
        cmdParams.put("name", "submit_command_batch");
        ObjectNode cmdArgs = cmdParams.putObject("arguments");
        cmdArgs.put("reasoning_summary", "保障北沽");
        cmdArgs.putArray("actions").addObject()
                .put("type", "AUTONOMY_GOAL")
                .put("kind", "hold_region")
                .put("territoryId", "r1");

        CompletableFuture<ResponseEntity<JsonNode>> externalCall = CompletableFuture.supplyAsync(() ->
                controller.handleMcpJsonRpc(null, "Bearer " + f2Token, null, cmdRpc, new MockHttpServletRequest())
        );

        // 等待指令进入队列，宿主机拉取并立即返回执行回执
        String pulledCmdId = null;
        for (int attempt = 0; attempt < 40 && pulledCmdId == null; attempt++) {
            Thread.sleep(25);
            ObjectNode pollBody = objectMapper.createObjectNode();
            pollBody.put("bridgeSecret", bridgeSecret);
            ResponseEntity<ObjectNode> pollRes = controller.hostBridgeSync(bridgeId, pollBody);
            JsonNode cmds = pollRes.getBody().path("pendingCommands");
            if (cmds.isArray() && !cmds.isEmpty()) {
                pulledCmdId = cmds.get(0).path("commandId").asString();
                assertEquals("faction_2", cmds.get(0).path("factionId").asString());
                assertEquals("submit_command_batch", cmds.get(0).path("toolName").asString());
            }
        }
        assertNotNull(pulledCmdId, "Host sync should pull pending MCP command");

        ObjectNode receiptSync = objectMapper.createObjectNode();
        receiptSync.put("bridgeSecret", bridgeSecret);
        receiptSync.putArray("receipts").addObject()
                .put("commandId", pulledCmdId)
                .put("ok", true)
                .put("acceptedCount", 1);
        controller.hostBridgeSync(bridgeId, receiptSync);

        ResponseEntity<JsonNode> externalRes = externalCall.get();
        assertEquals(200, externalRes.getStatusCode().value());
        String receiptText = externalRes.getBody().at("/result/content/0/text").asString();
        assertTrue(receiptText.contains("\"acceptedCount\":1"), "Expected receipt text, got: " + receiptText);

        // 7. 轮换令牌后旧令牌立即失效，新令牌生效
        ObjectNode rotateBody = objectMapper.createObjectNode();
        rotateBody.put("bridgeSecret", bridgeSecret);
        rotateBody.put("factionId", "faction_2");
        ResponseEntity<ObjectNode> rotRes = controller.rotateToken(bridgeId, rotateBody);
        assertEquals(200, rotRes.getStatusCode().value());
        String rotatedToken = rotRes.getBody().path("tokensByFactionId").path("faction_2").path("token").asString();
        assertNotEquals(f2Token, rotatedToken);

        ResponseEntity<ObjectNode> oldCheck = controller.directGetState(f2Token, null, null);
        assertEquals(401, oldCheck.getStatusCode().value());
        ResponseEntity<ObjectNode> newCheck = controller.directGetState(rotatedToken, null, null);
        assertEquals(200, newCheck.getStatusCode().value());
    }

    @Test
    void commandCanBeQueriedAfterTimeoutAndHostRedeliveryWithoutDuplicateAdmission() throws Exception {
        McpBridgeService service = new McpBridgeService(objectMapper);
        McpApiController controller = new McpApiController(service, objectMapper);
        ObjectNode session = service.createOrUpdateSession(null, null, "Convoy scenario", List.of(
                new McpBridgeService.FactionSpec("faction_2", "North"),
                new McpBridgeService.FactionSpec("faction_3", "South")
        ), 0);
        String bridgeId = session.path("bridgeId").asString();
        String secret = session.path("bridgeSecret").asString();
        String ownToken = session.at("/tokensByFactionId/faction_2/token").asString();
        String rivalToken = session.at("/tokensByFactionId/faction_3/token").asString();
        ObjectNode hostRequest = objectMapper.createObjectNode().put("bridgeSecret", secret);
        controller.hostBridgeSync(bridgeId, hostRequest);
        ObjectNode request = objectMapper.createObjectNode().put("waitMs", 200);
        ObjectNode args = request.putObject("arguments").put("clientRequestId", "city-supply-15");
        args.putArray("actions").addObject().put("type", "DISPATCH_LOGISTICS").put("targetTerritory", "r2");

        ObjectNode first = controller.directSubmitCommand(ownToken, null, null, request).getBody();
        assertNotNull(first);
        assertTrue(first.path("queued").asBoolean());
        String commandId = first.path("commandId").asString();
        assertFalse(commandId.isBlank());
        assertEquals("queued", queryCommand(controller, ownToken, commandId).path("status").asString());
        assertEquals("unknown", queryCommand(controller, rivalToken, commandId).path("status").asString());

        var lostResponse = controller.hostBridgeSync(bridgeId, hostRequest).getBody().path("pendingCommands");
        assertEquals(1, lostResponse.size());
        assertEquals(commandId, lostResponse.get(0).path("commandId").asString());
        assertEquals("forwarded", queryCommand(controller, ownToken, commandId).path("status").asString());
        assertTrue(controller.hostBridgeSync(bridgeId, hostRequest).getBody().path("pendingCommands").isEmpty());

        // 模拟房主未收到上次回包。连接恢复后领取同 ID，重试键对应同一条队列记录。
        Thread.sleep(4100);
        var resumed = controller.hostBridgeSync(bridgeId, hostRequest).getBody().path("pendingCommands");
        assertEquals(1, resumed.size());
        assertEquals(commandId, resumed.get(0).path("commandId").asString());
        var retry = CompletableFuture.supplyAsync(() -> controller.directSubmitCommand(ownToken, null, null, request).getBody());

        ObjectNode update = hostRequest.deepCopy();
        ObjectNode snapshot = update.putObject("snapshotsByFactionId").putObject("faction_2");
        ObjectNode status = snapshot.putObject("commandStatuses").putObject(commandId)
                .put("commandId", commandId).put("factionId", "faction_2").put("ok", true).put("status", "accepted");
        status.putArray("accepted").addObject().put("convoyId", 11)
                .putObject("shipment").put("status", "enroute");
        assertTrue(controller.hostBridgeSync(bridgeId, update).getBody().path("pendingCommands").isEmpty());
        assertEquals(commandId, retry.get(2, TimeUnit.SECONDS).path("commandId").asString());
        assertEquals("enroute", queryCommand(controller, ownToken, commandId).at("/receipt/accepted/0/shipment/status").asString());

        ObjectNode arrival = update.deepCopy();
        var arrived = (ObjectNode)arrival.at("/snapshotsByFactionId/faction_2/commandStatuses/" + commandId + "/accepted/0/shipment");
        arrived.put("status", "delivered").putObject("deliveredCargo").put("food", 16);
        controller.hostBridgeSync(bridgeId, arrival);
        JsonNode terminal = queryCommand(controller, ownToken, commandId);
        assertEquals("delivered", terminal.at("/receipt/accepted/0/shipment/status").asString());
        assertEquals(16, terminal.at("/receipt/accepted/0/shipment/deliveredCargo/food").asInt());
        assertTrue(queryCommand(controller, rivalToken, commandId).path("receipt").isMissingNode());
        assertEquals(commandId, controller.directSubmitCommand(ownToken, null, null, request).getBody().path("commandId").asString());
        assertTrue(controller.hostBridgeSync(bridgeId, hostRequest).getBody().path("pendingCommands").isEmpty());
    }

    @Test
    void observerAssetsEventsAndPlansStayScopedToFaction() {
        McpBridgeService service = new McpBridgeService(objectMapper);
        McpApiController controller = new McpApiController(service, objectMapper);
        ObjectNode bridge = service.createOrUpdateSession("", "", "Plan test", List.of(
                new McpBridgeService.FactionSpec("faction_2", "North"), new McpBridgeService.FactionSpec("faction_3", "South")), 0);
        String bridgeId = bridge.path("bridgeId").asString();
        String secret = bridge.path("bridgeSecret").asString();
        String commander = bridge.at("/tokensByFactionId/faction_2/token").asString();
        String rival = bridge.at("/tokensByFactionId/faction_3/token").asString();
        ObjectNode grant = objectMapper.createObjectNode().put("factionId", "faction_2").put("bridgeSecret", secret);
        String observer = controller.setFactionObserver(bridgeId, grant).getBody().path("token").asString();
        assertNotEquals(commander, observer);

        ObjectNode snapshots = objectMapper.createObjectNode();
        ObjectNode north = snapshots.putObject("faction_2");
        ArrayNode catalog = north.putArray("assetCatalog");
        catalog.addObject().put("type", "site").put("id", "depot-b");
        catalog.addObject().put("type", "site").put("id", "depot-a");
        snapshots.putObject("faction_3").putArray("assetCatalog").addObject().put("type", "site").put("id", "rival-depot");
        ObjectNode stream = north.putObject("eventStream").put("id", "game-1").put("oldest", 1).put("latest", 8);
        ArrayNode events = north.putArray("eventHistory");
        ArrayNode actionOptions = north.putArray("actionOptions");
        ObjectNode option = actionOptions.addObject().put("id", "research-a").put("type", "RESEARCH")
                .put("technologyId", "tech-a").put("entityId", "tech-a").put("scope", "research").put("estimatedDurationMs", 60_000);
        option.putObject("selection").put("optionId", "research-a").put("factionId", "faction_2").put("expiresAtMs", 90_000);
        actionOptions.addObject().put("id", "guard-a").put("type", "GARRISON_FRONTLINE")
                .put("regionId", "north-port").put("entityId", "army-1").put("scope", "defense");
        actionOptions.addObject().put("id", "guard-b").put("type", "GARRISON_FRONTLINE")
                .put("regionId", "north-town").put("entityId", "army-2").put("scope", "defense");
        ObjectNode northBoard = north.putObject("board");
        northBoard.putObject("logistics").put("details", true);
        ObjectNode northSandbox = northBoard.putObject("pixelSandbox").put("corpsIntelSampledAtSec", 12.5);
        northSandbox.putArray("ownCorps").addObject().put("corpsId", 3).put("waypointIndex", 2)
                .putObject("phaseDecision").put("reason", "resume_route");
        northSandbox.putArray("ownConvoys").addObject().put("id", 9).put("status", "enroute")
                .putObject("shipment").put("etaSec", 24);
        northSandbox.putArray("recentShipmentOutcomes").addObject().put("convoyId", 7).put("status", "returned");
        northSandbox.putArray("goals").addObject().put("id", "goal_north").put("reason", "waiting_food");
        ArrayNode northUnits = north.putArray("operationalUnits");
        northUnits.addObject().put("uid", 13).put("action", "resupply").put("goalId", "goal_north").put("corpsId", 3);
        northUnits.addObject().put("uid", 16).put("action", "site_work");
        ((ObjectNode) snapshots.path("faction_3")).putObject("board").putObject("pixelSandbox")
                .putArray("ownCorps").addObject().put("corpsId", 5);
        north.putObject("visibleTerritoriesById").putObject("north-port").put("id", "north-port")
                .putArray("formations").addObject().put("id", "army-1");
        service.syncFromHost(bridgeId, secret, snapshots, null, null, null);

        ObjectNode query = objectMapper.createObjectNode().put("type", "site").put("limit", 1);
        JsonNode first = callTool(controller, observer, "query_faction_assets", query);
        assertEquals("depot-a", first.at("/items/0/id").asString());
        query.put("cursor", first.path("nextCursor").asString());
        assertEquals("depot-b", callTool(controller, observer, "query_faction_assets", query).at("/items/0/id").asString());
        assertEquals("invalid_cursor", callTool(controller, rival, "query_faction_assets", query).path("code").asString());
        assertEquals("read_only_token", callTool(controller, observer, "submit_command_batch", query).path("code").asString());
        assertEquals("read_only_token", service.dispatchCommandAndWait(service.authenticateToken(observer, null, null),
                "build_at_point", objectMapper.createObjectNode(), 200).path("code").asString());

        ObjectNode scoped = objectMapper.createObjectNode().put("regionId", "north-port").put("entityId", "army-1").put("scope", "defense");
        JsonNode options = callTool(controller, observer, "list_action_options", scoped).path("options");
        assertEquals(1, options.size());
        assertEquals("guard-a", options.get(0).path("id").asString());
        assertEquals(0, callTool(controller, rival, "list_action_options", scoped).path("options").size());
        assertEquals(0, callTool(controller, observer, "list_action_options", scoped.put("entityId", "army-2")).path("options").size());
        JsonNode brief = callTool(controller, observer, "get_situation_report", objectMapper.createObjectNode());
        JsonNode full = callTool(controller, observer, "get_situation_report", objectMapper.createObjectNode().put("detail", "full"));
        assertEquals("summary", brief.path("detail").asString());
        assertTrue(brief.at("/situation/visibleTerritoriesById/north-port/formations").isMissingNode());
        assertEquals("army-1", full.at("/situation/visibleTerritoriesById/north-port/formations/0/id").asString());
        assertTrue(full.at("/situation/actionOptions").isMissingNode());
        JsonNode operations = callTool(controller, observer, "get_operational_status", objectMapper.createObjectNode());
        assertEquals("resume_route", operations.at("/corps/0/phaseDecision/reason").asString());
        assertEquals(24, operations.at("/convoys/0/shipment/etaSec").asInt());
        assertEquals(12.5, operations.path("intelSampledAtSec").asDouble());
        ObjectNode convoyFilter = objectMapper.createObjectNode().put("convoyId", 7);
        JsonNode priorDelivery = callTool(controller, observer, "get_operational_status", convoyFilter);
        assertTrue(priorDelivery.path("convoys").isEmpty());
        assertEquals("returned", priorDelivery.at("/recentShipmentOutcomes/0/status").asString());
        assertEquals(5, callTool(controller, rival, "get_operational_status", convoyFilter).at("/corps/0/corpsId").asInt());
        assertTrue(callTool(controller, rival, "get_operational_status", convoyFilter).path("recentShipmentOutcomes").isEmpty());
        ObjectNode unitFilter = objectMapper.createObjectNode().put("includeUnits", true).put("limit", 1);
        JsonNode unitPage = callTool(controller, observer, "get_operational_status", unitFilter);
        assertEquals(13, unitPage.at("/units/0/uid").asInt());
        assertEquals(13, unitPage.path("nextAfterUnitUid").asInt());
        assertEquals(16, callTool(controller, observer, "get_operational_status",
                unitFilter.put("afterUnitUid", 13)).at("/units/0/uid").asInt());
        ObjectNode objectiveFilter = objectMapper.createObjectNode().put("unitUid", "13").put("goalId", "goal_north");
        JsonNode northTask = callTool(controller, observer, "get_operational_status", objectiveFilter);
        assertEquals("resupply", northTask.at("/units/0/action").asString());
        assertEquals("waiting_food", northTask.at("/goals/0/reason").asString());
        JsonNode rivalTask = callTool(controller, rival, "get_operational_status", objectiveFilter);
        assertTrue(rivalTask.path("units").isEmpty());
        assertTrue(rivalTask.path("goals").isEmpty());

        ObjectNode planRequest = objectMapper.createObjectNode().put("optionId", "research-a");
        assertFalse(callTool(controller, observer, "preview_plan", planRequest).path("canSubmit").asBoolean());
        assertEquals("unknown_plan_option", callTool(controller, rival, "preview_plan", planRequest).path("code").asString());
        ObjectNode structured = objectMapper.createObjectNode();
        ObjectNode proposal = structured.putObject("proposal").put("type", "RESEARCH").put("technologyId", "changed-technology");
        assertEquals("unknown_plan_option", callTool(controller, commander, "preview_plan", structured).path("code").asString());
        proposal.put("technologyId", "tech-a");
        JsonNode preview = callTool(controller, commander, "preview_plan", structured);
        assertEquals(60_000, preview.at("/option/estimatedDurationMs").asInt());
        String planId = preview.path("planId").asString();
        assertTrue(planId.startsWith("mcpp_"));
        ObjectNode submission = objectMapper.createObjectNode().put("planId", planId).put("clientRequestId", "stable-key");
        submission.putArray("actions").addObject().put("type", "unvalidated-action");
        var binding = service.authenticateToken(commander, null, null);
        String queued = service.dispatchCommandAndWait(binding, "submit_command_batch", submission, 200).path("commandId").asString();
        ObjectNode mismatched = submission.deepCopy().put("planId", "another-plan");
        assertEquals("request_conflict", service.dispatchCommandAndWait(binding, "submit_command_batch", mismatched, 200).path("code").asString());
        var pull = service.syncFromHost(bridgeId, secret, null, null, null, null);
        assertEquals(queued, pull.at("/pendingCommands/0/commandId").asString());
        assertEquals("research-a", pull.at("/pendingCommands/0/payload/planSelection/optionId").asString());
        assertFalse(pull.at("/pendingCommands/0/payload").has("actions"));
        ArrayNode receipts = objectMapper.createArrayNode();
        receipts.addObject().put("commandId", queued).put("factionId", "faction_2").put("ok", true).put("status", "accepted");
        service.syncFromHost(bridgeId, secret, null, receipts, null, null);
        JsonNode retried = service.dispatchCommandAndWait(binding, "submit_command_batch", submission, 200);
        assertEquals(queued, retried.path("commandId").asString());
        assertEquals("accepted", retried.path("status").asString());

        String initialCursor = callTool(controller, observer, "get_situation_report", objectMapper.createObjectNode()).path("eventCursor").asString();
        events.addObject().put("id", "event_00010").put("category", "combat");
        events.addObject().put("id", "event_00009").put("category", "combat");
        stream.put("latest", 10);
        service.syncFromHost(bridgeId, secret, snapshots, null, null, null);
        ObjectNode incremental = objectMapper.createObjectNode().put("cursor", initialCursor).put("category", "combat").put("limit", 1);
        JsonNode page = callTool(controller, observer, "get_recent_events", incremental);
        assertEquals("event_00009", page.at("/recentEvents/0/id").asString());
        incremental.put("cursor", page.path("nextCursor").asString());
        assertEquals("event_00010", callTool(controller, observer, "get_recent_events", incremental).at("/recentEvents/0/id").asString());
        stream.put("oldest", 11).put("latest", 11);
        service.syncFromHost(bridgeId, secret, snapshots, null, null, null);
        incremental.put("cursor", initialCursor);
        assertEquals("cursor_expired", callTool(controller, observer, "get_recent_events", incremental).path("code").asString());
        assertTrue(controller.setFactionObserver(bridgeId, grant.put("revoke", true)).getBody().path("revoked").asBoolean());
        assertNull(service.authenticateToken(observer, null, null));
        assertNotNull(service.authenticateToken(commander, null, null));
    }

    private JsonNode callTool(McpApiController controller, String token, String name, ObjectNode args) {
        ObjectNode request = objectMapper.createObjectNode().put("jsonrpc", "2.0").put("id", 1).put("method", "tools/call");
        request.putObject("params").put("name", name).set("arguments", args);
        return controller.handleMcpJsonRpc(null, "Bearer " + token, null, request, new MockHttpServletRequest())
                .getBody().at("/result/structuredContent");
    }

    private JsonNode queryCommand(McpApiController controller, String token, String commandId) {
        ObjectNode message = objectMapper.createObjectNode().put("jsonrpc", "2.0").put("id", 1).put("method", "tools/call");
        message.putObject("params").put("name", "get_command_status").putObject("arguments").put("commandId", commandId);
        var response = controller.handleMcpJsonRpc(token, null, null, message, new MockHttpServletRequest());
        assertEquals(200, response.getStatusCode().value());
        return response.getBody().at("/result/structuredContent");
    }
}
