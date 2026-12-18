package com.pro.siliconhegemony.controller;

import com.pro.siliconhegemony.ReleaseVersion;
import com.pro.siliconhegemony.service.McpBridgeService;
import com.pro.siliconhegemony.service.McpBridgeService.FactionSpec;
import com.pro.siliconhegemony.service.McpBridgeService.TokenBinding;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * 《硅基霸权》Model Context Protocol (MCP) Streamable HTTP 服务端 + 临时势力令牌管理接口。
 *
 * 允许玩家无需填写 LLM 端点与 API Key，直接为每个 AI 势力生成独立临时 MCP Token：
 * - 外部 AI Agent（Claude Code / Codex / Cursor / Antigravity / OpenClaw / 自定义 Agent）
 *   可通过标准 MCP Streamable HTTP (`POST /silicon-hegemony/api/mcp`) 携带 `Authorization: Bearer shm_...`
 *   或 `?token=shm_...` 接入并实时指挥所属 AI 势力；
 * - 亦提供直接 REST 便捷接口 (`GET /api/mcp/state`, `POST /api/mcp/command`) 供轻量脚本调试。
 */
@RestController
@CrossOrigin(
        origins = "*",
        allowedHeaders = {"Authorization", "Content-Type", "Accept", "Mcp-Session-Id", "X-Mcp-Token"},
        exposedHeaders = {"Mcp-Session-Id"}
)
public class McpApiController {

    private static final String MCP_PROTOCOL_VERSION = "2025-03-26";
    private static final String SERVER_NAME = "silicon-hegemony-mcp";
    private static final Set<String> HEX_GROUND_TOOLS = Set.of(
            "move_to_tile", "assault_tile", "frontline_advance", "build_tile_defense", "move_to_point", "advance_to_point");
    private static final Set<String> OBSERVER_TOOLS = Set.of(
            "get_situation_report", "get_territory_details", "get_command_status", "get_recent_events",
            "query_faction_assets", "list_action_options", "preview_plan", "get_operational_status");
    private final McpBridgeService mcpBridgeService;
    private final ObjectMapper objectMapper;
    private final McpFactionToolQueries toolQueries;

    public McpApiController(McpBridgeService mcpBridgeService, ObjectMapper objectMapper) {
        this.mcpBridgeService = mcpBridgeService;
        this.objectMapper = objectMapper;
        this.toolQueries = new McpFactionToolQueries(objectMapper);
    }

    // =========================================================================
    // 1. Host Session & Temporary Token Management Endpoints
    // =========================================================================

    @PostMapping(
            path = {"/api/mcp/sessions", "/silicon-hegemony/api/mcp/sessions"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> createOrUpdateSession(@RequestBody(required = false) JsonNode body) {
        if (body == null || !body.isObject()) {
            return badRequest("请求体必须是有效的 JSON 对象。");
        }
        String bridgeId = body.path("bridgeId").asString("");
        String bridgeSecret = body.path("bridgeSecret").asString("");
        String matchLabel = body.path("matchLabel").asString("");
        long ttlSec = body.path("ttlSec").asLong(0L);
        List<FactionSpec> factions = new ArrayList<>();
        JsonNode factionsNode = body.path("factions");
        if (factionsNode.isArray()) {
            for (JsonNode item : factionsNode) {
                String fid = item.path("factionId").asString(item.path("id").asString("")).trim();
                String fname = item.path("factionName").asString(item.path("name").asString(fid)).trim();
                if (!fid.isEmpty()) {
                    factions.add(new FactionSpec(fid, fname));
                }
            }
        }
        if (factions.isEmpty()) {
            return badRequest("至少需要提供一个 AI 势力（factions）来生成临时 MCP Token。");
        }
        ObjectNode created = mcpBridgeService.createOrUpdateSession(
                bridgeId,
                bridgeSecret,
                matchLabel,
                factions,
                ttlSec > 0 ? ttlSec * 1000L : 0L
        );
        return ResponseEntity.ok(created);
    }

    @PostMapping(
            path = {"/api/mcp/sessions/{bridgeId}/rotate", "/silicon-hegemony/api/mcp/sessions/{bridgeId}/rotate"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> rotateToken(
            @PathVariable String bridgeId,
            @RequestBody(required = false) JsonNode body
    ) {
        if (body == null || !body.isObject()) {
            return badRequest("缺少请求体。");
        }
        String bridgeSecret = body.path("bridgeSecret").asString("");
        String factionId = body.path("factionId").asString("");
        String factionName = body.path("factionName").asString("");
        if (factionId.isBlank()) {
            return badRequest("缺少 factionId。");
        }
        ObjectNode rotated = mcpBridgeService.rotateFactionToken(bridgeId, bridgeSecret, factionId, factionName);
        if (rotated == null) {
            return unauthorized("无效或已过期的 bridgeId / bridgeSecret。");
        }
        return ResponseEntity.ok(rotated);
    }

    @DeleteMapping(
            path = {"/api/mcp/sessions/{bridgeId}", "/silicon-hegemony/api/mcp/sessions/{bridgeId}"},
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> revokeSession(
            @PathVariable String bridgeId,
            @RequestParam(name = "bridgeSecret", required = false) String querySecret,
            @RequestHeader(name = "X-Bridge-Secret", required = false) String headerSecret
    ) {
        String secret = (headerSecret != null && !headerSecret.isBlank()) ? headerSecret : querySecret;
        boolean removed = mcpBridgeService.revokeSession(bridgeId, secret);
        if (!removed) {
            return unauthorized("无效或已过期的桥接会话凭据。");
        }
        ObjectNode ok = objectMapper.createObjectNode();
        ok.put("ok", true);
        ok.put("revoked", true);
        return ResponseEntity.ok(ok);
    }

    @PostMapping(
            path = {"/api/mcp/sessions/{bridgeId}/observer", "/silicon-hegemony/api/mcp/sessions/{bridgeId}/observer"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> setFactionObserver(@PathVariable String bridgeId, @RequestBody JsonNode body) {
        if (body == null || !body.isObject()) return badRequest("缺少请求体。");
        String factionId = body.path("factionId").asString("").trim();
        if (factionId.isEmpty()) return badRequest("缺少 factionId。");
        ObjectNode grant = mcpBridgeService.setFactionObserver(bridgeId, body.path("bridgeSecret").asString(""),
                factionId, body.path("revoke").asBoolean(false));
        if (grant == null) return unauthorized("无效或已过期的桥接会话凭据。");
        if (!grant.path("ok").asBoolean()) return ResponseEntity.badRequest().body(grant);
        return ResponseEntity.ok(grant);
    }

    @PostMapping(
            path = {"/api/mcp/bridge/{bridgeId}/sync", "/silicon-hegemony/api/mcp/bridge/{bridgeId}/sync"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> hostBridgeSync(
            @PathVariable String bridgeId,
            @RequestBody(required = false) JsonNode body
    ) {
        if (body == null || !body.isObject()) {
            return badRequest("缺少同步请求体。");
        }
        String bridgeSecret = body.path("bridgeSecret").asString("");
        ObjectNode synced = mcpBridgeService.syncFromHost(
                bridgeId,
                bridgeSecret,
                body.get("snapshotsByFactionId"),
                body.get("receipts"),
                body.get("gameMeta"),
                body.get("factions")
        );
        if (synced == null) {
            return unauthorized("桥接会话已失效或密钥不匹配，请重新生成临时 MCP Token。");
        }
        return ResponseEntity.ok(synced);
    }

    // =========================================================================
    // 2. Standard MCP Streamable HTTP JSON-RPC 2.0 Endpoint
    // =========================================================================

    @GetMapping(
            path = {"/api/mcp", "/silicon-hegemony/api/mcp"},
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> mcpEndpointInfo(
            @RequestParam(name = "token", required = false) String queryToken,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = "X-Mcp-Token", required = false) String headerToken
    ) {
        String token = extractToken(authorization, headerToken, queryToken);
        ObjectNode info = objectMapper.createObjectNode();
        info.put("ok", true);
        info.put("protocol", "Model Context Protocol (Streamable HTTP JSON-RPC 2.0)");
        info.put("protocolVersion", MCP_PROTOCOL_VERSION);
        info.put("serverName", SERVER_NAME);
        info.put("serverVersion", ReleaseVersion.value());
        if (token.isEmpty()) {
            info.put("authenticated", false);
            info.put("hint", "请通过 POST 携带 JSON-RPC 2.0 请求，并在 Authorization: Bearer <token> 或 ?token=<token> 中提供势力临时 MCP 令牌。");
            return ResponseEntity.ok(info);
        }
        TokenBinding binding = mcpBridgeService.authenticateToken(token, "http_info", null);
        if (binding == null) {
            return unauthorized("无效或已过期的临时 MCP Token。");
        }
        info.put("authenticated", true);
        info.put("factionId", binding.factionId);
        info.put("factionName", binding.factionName);
        info.put("bridgeId", binding.bridgeId);
        return ResponseEntity.ok(info);
    }

    @DeleteMapping(
            path = {"/api/mcp", "/silicon-hegemony/api/mcp"},
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> mcpSessionClose() {
        ObjectNode out = objectMapper.createObjectNode();
        out.put("ok", true);
        return ResponseEntity.ok(out);
    }

    @PostMapping(
            path = {"/api/mcp", "/silicon-hegemony/api/mcp"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<JsonNode> handleMcpJsonRpc(
            @RequestParam(name = "token", required = false) String queryToken,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = "X-Mcp-Token", required = false) String headerToken,
            @RequestBody(required = false) JsonNode requestBody,
            HttpServletRequest servletRequest
    ) {
        String token = extractToken(authorization, headerToken, queryToken);
        String clientNameHint = null;
        if (requestBody != null && requestBody.isObject()) {
            String initClient = requestBody.path("params").path("clientInfo").path("name").asString("").trim();
            if (!initClient.isEmpty()) {
                clientNameHint = initClient;
            }
        }
        String rpcMethod = requestBody != null && requestBody.isObject()
                ? requestBody.path("method").asString("")
                : "";
        TokenBinding binding = mcpBridgeService.authenticateToken(token, rpcMethod, clientNameHint);
        if (binding == null) {
            ObjectNode err = jsonRpcError(
                    requestBody != null ? requestBody.get("id") : null,
                    -32001,
                    "Unauthorized: 缺少或无效的临时 MCP Token。请确认 Authorization: Bearer shm_... 或 ?token=shm_... 有效且未过期。"
            );
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(err);
        }

        if (requestBody == null || (!requestBody.isObject() && !requestBody.isArray())) {
            return ResponseEntity.badRequest()
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(jsonRpcError(null, -32600, "Invalid Request: body must be a JSON-RPC 2.0 object."));
        }

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Mcp-Session-Id", binding.bridgeId + ":" + binding.factionId);

        if (requestBody.isArray()) {
            ArrayNode batchResponses = objectMapper.createArrayNode();
            for (JsonNode item : requestBody) {
                ObjectNode single = processSingleJsonRpc(binding, item);
                if (single != null) {
                    batchResponses.add(single);
                }
            }
            if (batchResponses.isEmpty()) {
                return ResponseEntity.accepted().headers(headers).build();
            }
            return ResponseEntity.ok().headers(headers).body(batchResponses);
        }

        ObjectNode singleResponse = processSingleJsonRpc(binding, requestBody);
        if (singleResponse == null) {
            // Notification (e.g. notifications/initialized): HTTP 202 Accepted per MCP Streamable HTTP spec
            return ResponseEntity.accepted().headers(headers).build();
        }
        return ResponseEntity.ok().headers(headers).body(singleResponse);
    }

    // =========================================================================
    // 3. Direct REST Convenience Endpoints (Same Temporary Token Auth)
    // =========================================================================

    @GetMapping(
            path = {"/api/mcp/state", "/silicon-hegemony/api/mcp/state"},
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> directGetState(
            @RequestParam(name = "token", required = false) String queryToken,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = "X-Mcp-Token", required = false) String headerToken
    ) {
        String token = extractToken(authorization, headerToken, queryToken);
        TokenBinding binding = mcpBridgeService.authenticateToken(token, "rest_state", null);
        if (binding == null) {
            return unauthorized("无效或已过期的临时 MCP Token。");
        }
        return ResponseEntity.ok(mcpBridgeService.getFactionStatePayload(binding));
    }

    @PostMapping(
            path = {"/api/mcp/command", "/silicon-hegemony/api/mcp/command"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<ObjectNode> directSubmitCommand(
            @RequestParam(name = "token", required = false) String queryToken,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = "X-Mcp-Token", required = false) String headerToken,
            @RequestBody(required = false) JsonNode body
    ) {
        String token = extractToken(authorization, headerToken, queryToken);
        TokenBinding binding = mcpBridgeService.authenticateToken(token, "rest_command", null);
        if (binding == null) {
            return unauthorized("无效或已过期的临时 MCP Token。");
        }
        if (body == null || !body.isObject()) {
            return badRequest("请求体必须是有效的 JSON 指令对象。");
        }
        String toolName = body.path("toolName").asString("submit_command_batch").trim();
        JsonNode payload = body.has("arguments") ? body.get("arguments") : body;
        long waitMs = body.path("waitMs").asLong(McpBridgeService.MAX_COMMAND_WAIT_MS);
        return ResponseEntity.ok(mcpBridgeService.dispatchCommandAndWait(binding, toolName, payload, waitMs));
    }

    // =========================================================================
    // 4. MCP JSON-RPC 2.0 Dispatcher & Tool Definitions
    // =========================================================================

    private ObjectNode processSingleJsonRpc(TokenBinding binding, JsonNode req) {
        if (req == null || !req.isObject()) {
            return jsonRpcError(null, -32600, "Invalid JSON-RPC request object.");
        }
        JsonNode idNode = req.get("id");
        boolean isNotification = (idNode == null || idNode.isNull());
        String method = req.path("method").asString("").trim();
        JsonNode params = req.path("params");

        if (method.isEmpty()) {
            return isNotification ? null : jsonRpcError(idNode, -32600, "Missing JSON-RPC method.");
        }

        if (method.startsWith("notifications/")) {
            return null;
        }

        return switch (method) {
            case "initialize" -> jsonRpcResult(idNode, buildInitializeResult(binding, params));
            case "ping" -> jsonRpcResult(idNode, objectMapper.createObjectNode());
            case "tools/list" -> jsonRpcResult(idNode, buildToolsListResult(binding));
            case "tools/call" -> jsonRpcResult(idNode, executeToolCall(binding, params));
            case "resources/list" -> jsonRpcResult(idNode, buildResourcesListResult(binding));
            case "resources/read" -> executeResourceRead(binding, idNode, params);
            default -> isNotification ? null : jsonRpcError(idNode, -32601, "Method not found: " + method);
        };
    }

    private ObjectNode buildInitializeResult(TokenBinding binding, JsonNode params) {
        String requestedVersion = params.path("protocolVersion").asString("").trim();
        String negotiatedVersion = requestedVersion.isEmpty() ? MCP_PROTOCOL_VERSION : requestedVersion;

        ObjectNode result = objectMapper.createObjectNode();
        result.put("protocolVersion", negotiatedVersion);

        ObjectNode capabilities = objectMapper.createObjectNode();
        ObjectNode toolsCap = objectMapper.createObjectNode();
        toolsCap.put("listChanged", false);
        capabilities.set("tools", toolsCap);
        ObjectNode resourcesCap = objectMapper.createObjectNode();
        resourcesCap.put("subscribe", false);
        resourcesCap.put("listChanged", false);
        capabilities.set("resources", resourcesCap);
        result.set("capabilities", capabilities);

        ObjectNode serverInfo = objectMapper.createObjectNode();
        serverInfo.put("name", SERVER_NAME);
        serverInfo.put("version", ReleaseVersion.value());
        result.set("serverInfo", serverInfo);

        if (binding.readOnly) {
            result.put("instructions", "当前令牌可观察 " + binding.factionName + " (" + binding.factionId
                    + ") 的可见态势。通过 get_situation_report、query_faction_assets 和 get_recent_events 查询。");
            return result;
        }

        result.put("instructions",
                "你正在通过《硅基霸权》(Silicon Hegemony) MCP 协议指挥实时战略势力 "
                        + binding.factionName + " (" + binding.factionId + ")。"
                        + "你的视野严格受战争迷雾（Fog of War）与认知战规则约束。"
                        + "先用 get_situation_report 查看摘要，用 query_faction_assets 查询资产。"
                        + "通过 list_action_options 获取候选，preview_plan 预检，再用 submit_command_batch 提交。"
                        + "保存 commandId，用 get_command_status 查询准入结果和城际补给运单状态。"
                        + "可用 diplomacy_action 发送外交电报、停火或结盟提案。"
        );
        return result;
    }

    private boolean usesStrategicCommand(TokenBinding binding) {
        return McpBridgeService.usesStrategicCommand(mcpBridgeService.getFactionStatePayload(binding).path("situation"));
    }

    private static boolean isTacticalWriteTool(String name) {
        return HEX_GROUND_TOOLS.contains(name) || "build_at_point".equals(name) || "configure_theater_staff".equals(name);
    }

    private ObjectNode buildToolsListResult(TokenBinding binding) {
        boolean strategicCommand = usesStrategicCommand(binding);
        ArrayNode tools = objectMapper.createArrayNode();

        tools.add(buildToolSpec(
                "get_situation_report",
                "读取己方实时态势和事件游标。默认返回预算、兵力、可见区域及任务概况。完整战区细节通过 detail=full 或 get_territory_details 查询。",
                objectSchema(
                        List.of(
                                prop("includeRules", "boolean", "随完整态势附带行动格式规则。"),
                                prop("detail", "string", "summary 或 full。")
                        ),
                        List.of()
                )
        ));

        tools.add(buildToolSpec(
                "get_territory_details",
                "按领土 ID 查看某个己方或战争迷雾可见地块的深度详情：驻军编制战力指数、补给线状态、地形与要塞等级、分治共管份额、前线 5 战段推进进度与实时战力对比明细。",
                objectSchema(
                        List.of(
                                prop("territoryId", "string", "目标领土 ID（可从 get_situation_report 的 territories 列表中获取）。")
                        ),
                        List.of("territoryId")
                )
        ));

        tools.add(buildToolSpec("query_faction_assets", "按类型、区域、状态分页查看己方资产。",
                objectSchema(List.of(prop("type", "string", "site、settlement、corps、entity、convoy 或 mission。"),
                        prop("regionId", "string", "所属区域 ID。"), prop("status", "string", "资产当前状态。"),
                        prop("cursor", "string", "上一页返回的 nextCursor。"), prop("limit", "integer", "每页最多 80 项。")), List.of())));
        tools.add(buildToolSpec("get_operational_status", "查询己方目标和预算、军团进度、车队预计到达时间和返运结果。可查询实体单位的任务、当前动作、恢复目标和阻塞原因。",
                objectSchema(List.of(prop("corpsId", "string", "可选的己方军团编号。"),
                        prop("convoyId", "string", "可选的己方车队编号。"),
                        prop("goalId", "string", "可选的己方目标编号，同时筛选单位。"),
                        prop("unitUid", "string", "可选的己方实体单位 UID。"),
                        prop("includeUnits", "boolean", "列出己方单位任务并返回分页位置。"),
                        prop("afterUnitUid", "integer", "使用上一页返回的 nextAfterUnitUid。"),
                        prop("limit", "integer", "每类最多 30 条。")), List.of())));
        tools.add(buildToolSpec("list_action_options", "按行动、范围、区域或实体查询候选。返回成本、执行条件和可预估的仿真时长。",
                objectSchema(List.of(prop("type", "string", strategicCommand ? "候选类型，例如 AUTONOMY_GOAL 或 RESEARCH。" : "行动类型，例如 BUILD_AT_POINT 或 RESEARCH。"),
                        prop("scope", "string", "research、construction、logistics 或 defense。"),
                        prop("regionId", "string", "候选所处区域。"), prop("entityId", "string", "目标设施、军团或科技 ID。")), List.of())));
        tools.add(buildToolSpec("preview_plan", "复核当前候选，并返回可提交的 planId、有效期与适用条件。",
                objectSchema(List.of(prop("optionId", "string", "list_action_options 返回的候选编号。"),
                        prop("proposal", "object", "或传入候选 type 与原始 order。RESEARCH 使用 type 与 technologyId。")), List.of())));

        tools.add(buildToolSpec(
                "submit_command_batch",
                strategicCommand ? "提交 AUTONOMY_GOAL。可用建设、工事、拆除、调产、区域守备、补给、进攻、撤离、拓城、装备与铁路目标。"
                        + "以 territoryId 或 regionIds 定域，建筑指定 siteKind 与 count，调产指定 resourceType 与 targetOutput 或 outputDelta。"
                        + "修改或撤回需传 goalId 和当前 expectedRevision；撤回另加 operation=cancel。用 get_operational_status 查询进度。"
                        : "提交战略指令并查询引擎准入回执。先调用 get_situation_report 获取本局可用指令。",
                objectSchema(
                        List.of(
                                arrayProp("actions", strategicCommand
                                        ? "目标数组，例如 [{\"type\":\"AUTONOMY_GOAL\",\"kind\":\"hold_region\",\"territoryId\":\"sector_001\"}]。"
                                        : "要执行的行动对象数组。"),
                                prop("planId", "string", "可选。提交 preview_plan 返回的计划编号，也可以单独提交 actions。"),
                                prop("clientRequestId", "string", "可选：同一势力在当前会话内的重试键，1 至 96 位字母、数字或 ._:-。同一批指令重试时沿用该键。"),
                                prop("research_selection", "string", "可选：切换或启动的科技 ID（来自 get_situation_report 的 research.availableTechnologyIds）。"),
                                prop("reasoning_summary", "string", "可选：简明战略意图摘要（将显示在地图战报气泡与 AI 情报面板中）。"),
                                prop("thinking_trace", "string", "可选：详细战略推演与内心独白（将收录至战后上帝视角剧场复盘）。"),
                                prop("long_term_goal", "string", "可选：更新己方长期战略目标。"),
                                prop("short_term_objective", "string", "可选：更新当前短期作战目标。")
                        ),
                        List.of()
                )
        ));

        tools.add(buildToolSpec(
                "get_command_status",
                "按命令 ID 查询本势力的准入与执行状态。accepted[].shipments 列出目标对应的实际运单。",
                objectSchema(
                        List.of(prop("commandId", "string", "提交时返回的命令 ID。")),
                        List.of("commandId")
                )
        ));

        tools.add(buildToolSpec(
                "move_to_tile",
                "下达标准六角微地块机动指令（路线 A）：将指定地面军团沿己方或盟友实控六角格网络调遣至目标微地块（支持 tile_id、轴向六角坐标 target_q/target_r 或归一化坐标）。",
                objectSchema(
                        List.of(
                                prop("target_tile_id", "string", "目标六角微地块 ID（如 tile_0042；与 target_q/target_r 或坐标三选一）。"),
                                prop("target_q", "integer", "可选：目标六角格轴向坐标 q（尖顶六边形，六向邻接 E/SE/SW/W/NW/NE）。"),
                                prop("target_r", "integer", "可选：目标六角格轴向坐标 r（与 target_q 配对使用）。"),
                                prop("target_plane_x", "number", "可选：目标点归一化 X 坐标（0.0 ~ 1.0，自动吸附至对应六角微地块）。"),
                                prop("target_plane_y", "number", "可选：目标点归一化 Y 坐标（0.0 ~ 1.0）。"),
                                arrayStringProp("formation_ids", "可选：指定出动的己方军团编制 ID 数组。"),
                                prop("reason", "string", "可选：机动意图说明。")
                        ),
                        List.of()
                )
        ));

        tools.add(buildToolSpec(
                "assault_tile",
                "下达精确单格六角突击指令（路线 A）：命令邻近军团向指定敌方或中立六角微地块发起多方向夹击夺控（自动计算 6 邻接包抄/合围/渡河/工事修正）。",
                objectSchema(
                        List.of(
                                prop("target_tile_id", "string", "目标六角微地块 ID（如 tile_0045；与 target_q/target_r 或坐标三选一）。"),
                                prop("target_q", "integer", "可选：目标六角格轴向坐标 q。"),
                                prop("target_r", "integer", "可选：目标六角格轴向坐标 r。"),
                                prop("target_plane_x", "number", "可选：目标点归一化 X 坐标（0.0 ~ 1.0）。"),
                                prop("target_plane_y", "number", "可选：目标点归一化 Y 坐标（0.0 ~ 1.0）。"),
                                arrayStringProp("formation_ids", "可选：指定出动的己方军团编制 ID 数组。"),
                                prop("reason", "string", "可选：作战意图说明。")
                        ),
                        List.of()
                )
        ));

        tools.add(buildToolSpec(
                "frontline_advance",
                "下达集团军战线自动多路推进指令（路线 A）：自动沿连续六角接触战线分配多支军团多路并发夺取目标微地块/行政大省，遇非交战第三方国界自动止步，夺取后自动续推下一相邻目标格。",
                objectSchema(
                        List.of(
                                prop("target_tile_id", "string", "目标方向六角微地块 ID（与 target_q/target_r、target_territory_id 或坐标四选一）。"),
                                prop("target_q", "integer", "可选：目标方向六角格轴向坐标 q。"),
                                prop("target_r", "integer", "可选：目标方向六角格轴向坐标 r。"),
                                prop("target_territory_id", "string", "可选：目标行政大省 ID（自动解析为该省关键微地块）。"),
                                prop("target_plane_x", "number", "可选：目标方向归一化 X 坐标（0.0 ~ 1.0）。"),
                                prop("target_plane_y", "number", "可选：目标方向归一化 Y 坐标（0.0 ~ 1.0）。"),
                                arrayStringProp("formation_ids", "可选：指定投入推进的集团军编制 ID 数组。"),
                                prop("reason", "string", "可选：战役意图说明。")
                        ),
                        List.of()
                )
        ));

        tools.add(buildToolSpec(
                "build_tile_defense",
                "在己方实控六角战术微地块上修筑前线军事工事（野战要塞 fortification / 前线补给站 supply_depot / 防空雷达 air_defense_site）；经济工厂与征兵仍在行政大省内通过 BUILD/MUSTER 建设。",
                objectSchema(
                        List.of(
                                prop("site_kind", "string", "工事类型：fortification | supply_depot | air_defense_site。"),
                                prop("tile_id", "string", "目标己方六角微地块 ID（与 q/r 或 plane_x/plane_y 三选一）。"),
                                prop("q", "integer", "可选：目标己方六角格轴向坐标 q。"),
                                prop("r", "integer", "可选：目标己方六角格轴向坐标 r。"),
                                prop("plane_x", "number", "可选：归一化 X 坐标（0.0 ~ 1.0）。"),
                                prop("plane_y", "number", "可选：归一化 Y 坐标（0.0 ~ 1.0）。")
                        ),
                        List.of("site_kind")
                )
        ));

        tools.add(buildToolSpec(
                "move_to_point",
                "下达纯自由坐标行军指令：将指定地面军团调遣至己方或盟友实控领土上的任意归一化地图坐标 (target_plane_x, target_plane_y)。",
                objectSchema(
                        List.of(
                                prop("target_plane_x", "number", "目标点归一化 X 坐标（0.0 ~ 1.0）。"),
                                prop("target_plane_y", "number", "目标点归一化 Y 坐标（0.0 ~ 1.0）。"),
                                arrayStringProp("formation_ids", "可选：指定出动的己方军团编制 ID 数组（省略时由系统自动选取邻近空闲军团）。"),
                                prop("reason", "string", "可选：作战意图说明。")
                        ),
                        List.of("target_plane_x", "target_plane_y")
                )
        ));

        tools.add(buildToolSpec(
                "advance_to_point",
                "下达纯自由坐标战线推进指令：命令军团向任意目标坐标 (target_plane_x, target_plane_y) 连续扩张上层主权领土；遇非交战第三方领土自动止步，遇敌军则触发真实空间对称交火。",
                objectSchema(
                        List.of(
                                prop("target_plane_x", "number", "推进目标点归一化 X 坐标（0.0 ~ 1.0）。"),
                                prop("target_plane_y", "number", "推进目标点归一化 Y 坐标（0.0 ~ 1.0）。"),
                                arrayStringProp("formation_ids", "可选：指定出动的己方军团编制 ID 数组。"),
                                prop("reason", "string", "可选：作战意图说明。")
                        ),
                        List.of("target_plane_x", "target_plane_y")
                )
        ));

        tools.add(buildToolSpec(
                "build_at_point",
                "按真实自由坐标建设或就地升级设施（军工厂/民工厂/补给枢纽/野战要塞/算力节点/空军基地/海军军港/防空阵地/导弹井）；只要该坐标未被敌方上层主权覆占，就始终归本国所有并持续产出。",
                objectSchema(
                        List.of(
                                prop("site_kind", "string", "设施类型：military_factory | civilian_factory | supply_depot | fortification | server_node | propaganda_tower | airbase | naval_base | air_defense_site | missile_silo。"),
                                prop("plane_x", "number", "建设点归一化 X 坐标（0.0 ~ 1.0，必须位于本国实控领土内）。"),
                                prop("plane_y", "number", "建设点归一化 Y 坐标（0.0 ~ 1.0，必须位于本国实控领土内）。")
                        ),
                        List.of("site_kind", "plane_x", "plane_y")
                )
        ));

        tools.add(buildToolSpec(
                "diplomacy_action",
                "执行外交动作或发送自然语言秘密外交电报（支持单国密谈或多国联席密电）：宣战、提议停火、提议结盟、同意/拒绝外交提案，或发送加密电报进行纵横捭阖、诱敌或议和。",
                objectSchema(
                        List.of(
                                prop("action", "string", "外交类型：DECLARE_WAR | PROPOSE_CEASEFIRE | PROPOSE_ALLIANCE | ACCEPT_PROPOSAL | REJECT_PROPOSAL | SEND_CABLE。"),
                                prop("target_faction_id", "string", "目标势力 ID（单国动作或密电时必填）。"),
                                arrayStringProp("recipient_faction_ids", "多国密谈时的收件势力 ID 数组（仅 SEND_CABLE 可用）。"),
                                prop("proposal_type", "string", "当 action 为 ACCEPT_PROPOSAL / REJECT_PROPOSAL 时指明提案类型（ceasefire | alliance）。"),
                                prop("message", "string", "自然语言秘密外交电报正文（SEND_CABLE 时必填）。"),
                                prop("tone", "string", "可选电报口吻：cooperative | warning | ultimatum | deceptive | neutral。")
                        ),
                        List.of("action")
                )
        ));

        tools.add(buildToolSpec(
                "configure_theater_staff",
                "配置己方 AI 战区参谋长前线托管姿态（用于在你思考期间自动维持防线防御、补给或反击）。",
                objectSchema(
                        List.of(
                                prop("enabled", "boolean", "是否启用战区参谋长托管。"),
                                prop("posture", "string", "托管姿态：DEFENSIVE_HOLD | BALANCED | BLITZ_OFFENSIVE | LOGISTICS_FIRST。")
                        ),
                        List.of("enabled")
                )
        ));

        tools.add(buildToolSpec(
                "get_recent_events",
                "查询本势力可见的近期战报、世界事件、收到的秘密外交电报以及最近一次命令准入反馈。",
                objectSchema(
                        List.of(
                                prop("limit", "integer", "返回条数上限（默认 15，最大 40）。"),
                                prop("cursor", "string", "复用上一页的 nextCursor 或态势简报的 eventCursor。"),
                                prop("category", "string", "可选事件类别。")
                        ),
                        List.of()
                )
        ));

        for (int i = tools.size() - 1; i >= 0; i--) {
            String name = tools.get(i).path("name").asString("");
            if ((strategicCommand && isTacticalWriteTool(name))
                    || (binding.readOnly && !OBSERVER_TOOLS.contains(name))) tools.remove(i);
        }
        ObjectNode result = objectMapper.createObjectNode();
        result.set("tools", tools);
        return result;
    }

    private ObjectNode executeToolCall(TokenBinding binding, JsonNode params) {
        String name = params.path("name").asString("").trim();
        JsonNode args = params.path("arguments");
        if (args.isMissingNode() || args.isNull()) {
            args = objectMapper.createObjectNode();
        }
        binding.lastToolName = name;

        if (binding.readOnly && !OBSERVER_TOOLS.contains(name)) {
            return structuredToolResult(toolQueries.error("read_only_token", "观察令牌仅允许读取所属势力的资料。"));
        }

        if (isTacticalWriteTool(name) && usesStrategicCommand(binding)) {
            return structuredToolResult(toolQueries.error("strategic_goal_required", "请用 submit_command_batch 提交 AUTONOMY_GOAL。"));
        }
        return switch (name) {
            case "get_situation_report" -> structuredToolResult(toolQueries.situationReport(mcpBridgeService.getFactionStatePayload(binding), args));
            case "query_faction_assets" -> structuredToolResult(toolQueries.queryAssets(mcpBridgeService.getFactionStatePayload(binding), args));
            case "get_operational_status" -> structuredToolResult(toolQueries.operationalStatus(mcpBridgeService.getFactionStatePayload(binding), args));
            case "list_action_options" -> structuredToolResult(toolQueries.actionOptions(mcpBridgeService.getFactionStatePayload(binding), args));
            case "preview_plan" -> structuredToolResult(mcpBridgeService.previewFactionPlan(binding,
                    args.path("optionId").asString(""), args.path("proposal")));
            case "get_territory_details" -> {
                String tid = args.path("territoryId").asString(args.path("territory_id").asString("")).trim();
                if (tid.isEmpty()) {
                    yield toolErrorText("缺少必填参数 territoryId。");
                }
                ObjectNode statePayload = mcpBridgeService.getFactionStatePayload(binding);
                JsonNode situation = statePayload.path("situation");
                JsonNode detail = findTerritoryInSnapshot(situation, tid);
                if (detail == null) {
                    ObjectNode notFound = objectMapper.createObjectNode();
                    notFound.put("ok", false);
                    notFound.put("territoryId", tid);
                    notFound.put("error", "未在当前战争迷雾可见范围内找到该领土（可能不存在或超出侦察视野）。");
                    yield toolTextResult(notFound, true);
                }
                ObjectNode resp = objectMapper.createObjectNode();
                resp.put("ok", true);
                resp.put("factionId", binding.factionId);
                resp.set("territory", detail);
                yield toolTextResult(resp, false);
            }
            case "get_command_status" -> {
                String commandId = args.path("commandId").asString("").trim();
                if (commandId.isEmpty() || commandId.length() > 96) {
                    yield toolErrorText("请提供提交指令时返回的 commandId。");
                }
                ObjectNode status = mcpBridgeService.getCommandStatus(binding, commandId);
                ObjectNode result = toolTextResult(status, !status.path("ok").asBoolean());
                result.set("structuredContent", status);
                yield result;
            }
            case "get_recent_events" -> {
                int limit = Math.max(1, Math.min(40, args.path("limit").asInt(15)));
                ObjectNode statePayload = mcpBridgeService.getFactionStatePayload(binding);
                JsonNode situation = statePayload.path("situation");
                ObjectNode resp = toolQueries.recentEvents(statePayload, args);
                if (!resp.path("ok").asBoolean()) yield structuredToolResult(resp);
                resp.set("inboxCables", sliceArray(situation.path("board").path("diplomacy").path("inboxCables"), limit));
                resp.set("previousDecisions", situation.path("board").path("previousDecisions"));
                yield structuredToolResult(resp);
            }
            case "submit_command_batch",
                 "move_to_tile", "assault_tile", "frontline_advance", "build_tile_defense",
                 "move_to_point", "advance_to_point", "build_at_point",
                 "diplomacy_action", "configure_theater_staff" -> {
                ObjectNode receipt = mcpBridgeService.dispatchCommandAndWait(
                        binding,
                        name,
                        args,
                        McpBridgeService.MAX_COMMAND_WAIT_MS
                );
                yield structuredToolResult(receipt);
            }
            default -> toolErrorText("未知工具名称: " + name);
        };
    }

    private ObjectNode buildResourcesListResult(TokenBinding binding) {
        ArrayNode resources = objectMapper.createArrayNode();
        ObjectNode r1 = objectMapper.createObjectNode();
        r1.put("uri", "silicon-hegemony://faction/situation");
        r1.put("name", binding.factionName + " 实时战略态势");
        r1.put("description", "当前势力的战争迷雾过滤态战局快照 JSON。");
        r1.put("mimeType", "application/json");
        resources.add(r1);

        ObjectNode r2 = objectMapper.createObjectNode();
        r2.put("uri", "silicon-hegemony://faction/rules");
        r2.put("name", "《硅基霸权》指令与作战规则参考");
        r2.put("description", "支持的所有军事、经济、外交、科技与认知战指令格式规范。");
        r2.put("mimeType", "application/json");
        resources.add(r2);

        ObjectNode result = objectMapper.createObjectNode();
        result.set("resources", resources);
        return result;
    }

    private ObjectNode executeResourceRead(TokenBinding binding, JsonNode idNode, JsonNode params) {
        String uri = params.path("uri").asString("").trim();
        ObjectNode statePayload = mcpBridgeService.getFactionStatePayload(binding);
        String text;
        if ("silicon-hegemony://faction/situation".equals(uri)) {
            text = toPrettyJson(statePayload);
        } else if ("silicon-hegemony://faction/rules".equals(uri)) {
            JsonNode rules = statePayload.path("situation").path("rulesGuide");
            text = rules.isMissingNode()
                    ? "{\"note\":\"待对局宿主同步后可查看完整规则说明，或直接调用 get_situation_report(includeRules=true)。\"}"
                    : toPrettyJson(rules);
        } else {
            return jsonRpcError(idNode, -32602, "Unknown resource URI: " + uri);
        }
        ArrayNode contents = objectMapper.createArrayNode();
        ObjectNode item = objectMapper.createObjectNode();
        item.put("uri", uri);
        item.put("mimeType", "application/json");
        item.put("text", text);
        contents.add(item);
        ObjectNode result = objectMapper.createObjectNode();
        result.set("contents", contents);
        return jsonRpcResult(idNode, result);
    }

    private JsonNode findTerritoryInSnapshot(JsonNode situation, String territoryId) {
        if (situation == null || !situation.isObject()) return null;
        JsonNode mapById = situation.path("visibleTerritoriesById");
        if (mapById.isObject() && mapById.has(territoryId)) {
            return mapById.get(territoryId);
        }
        JsonNode board = situation.path("board");
        for (String key : List.of("myTerritories", "visibleEnemyTerritories", "neutralNeighbors", "alliedTerritories")) {
            JsonNode arr = board.path(key);
            if (!arr.isArray()) continue;
            for (JsonNode t : arr) {
                if (territoryId.equals(t.path("id").asString(""))) {
                    return t;
                }
            }
        }
        return null;
    }

    private ArrayNode sliceArray(JsonNode arr, int limit) {
        ArrayNode out = objectMapper.createArrayNode();
        if (arr != null && arr.isArray()) {
            int count = 0;
            for (JsonNode item : arr) {
                if (count >= limit) break;
                out.add(item);
                count += 1;
            }
        }
        return out;
    }

    // =========================================================================
    // 5. JSON Schema & JSON-RPC Helpers
    // =========================================================================

    private ObjectNode buildToolSpec(String name, String description, ObjectNode inputSchema) {
        ObjectNode tool = objectMapper.createObjectNode();
        tool.put("name", name);
        tool.put("description", description);
        tool.set("inputSchema", inputSchema);
        return tool;
    }

    private record SchemaProp(String name, ObjectNode schema) {}

    private SchemaProp prop(String name, String type, String description) {
        ObjectNode s = objectMapper.createObjectNode();
        s.put("type", type);
        s.put("description", description);
        return new SchemaProp(name, s);
    }

    private SchemaProp arrayProp(String name, String description) {
        ObjectNode s = objectMapper.createObjectNode();
        s.put("type", "array");
        s.put("description", description);
        ObjectNode items = objectMapper.createObjectNode();
        items.put("type", "object");
        s.set("items", items);
        return new SchemaProp(name, s);
    }

    private SchemaProp arrayStringProp(String name, String description) {
        ObjectNode s = objectMapper.createObjectNode();
        s.put("type", "array");
        s.put("description", description);
        ObjectNode items = objectMapper.createObjectNode();
        items.put("type", "string");
        s.set("items", items);
        return new SchemaProp(name, s);
    }

    private ObjectNode objectSchema(List<SchemaProp> props, List<String> required) {
        ObjectNode schema = objectMapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode properties = objectMapper.createObjectNode();
        for (SchemaProp p : props) {
            properties.set(p.name(), p.schema());
        }
        schema.set("properties", properties);
        if (required != null && !required.isEmpty()) {
            ArrayNode reqArr = objectMapper.createArrayNode();
            required.forEach(reqArr::add);
            schema.set("required", reqArr);
        }
        return schema;
    }

    private ObjectNode toolTextResult(JsonNode payload, boolean isError) {
        ObjectNode result = objectMapper.createObjectNode();
        ArrayNode content = objectMapper.createArrayNode();
        ObjectNode textBlock = objectMapper.createObjectNode();
        textBlock.put("type", "text");
        textBlock.put("text", toPrettyJson(payload));
        content.add(textBlock);
        result.set("content", content);
        result.put("isError", isError);
        return result;
    }

    private ObjectNode structuredToolResult(ObjectNode payload) {
        ObjectNode result = toolTextResult(payload, !payload.path("ok").asBoolean(true));
        result.set("structuredContent", payload);
        return result;
    }

    private ObjectNode toolErrorText(String message) {
        ObjectNode err = objectMapper.createObjectNode();
        err.put("ok", false);
        err.put("error", message);
        return toolTextResult(err, true);
    }

    private ObjectNode jsonRpcResult(JsonNode idNode, JsonNode result) {
        ObjectNode env = objectMapper.createObjectNode();
        env.put("jsonrpc", "2.0");
        if (idNode != null) {
            env.set("id", idNode);
        } else {
            env.putNull("id");
        }
        env.set("result", result);
        return env;
    }

    private ObjectNode jsonRpcError(JsonNode idNode, int code, String message) {
        ObjectNode env = objectMapper.createObjectNode();
        env.put("jsonrpc", "2.0");
        if (idNode != null) {
            env.set("id", idNode);
        } else {
            env.putNull("id");
        }
        ObjectNode err = objectMapper.createObjectNode();
        err.put("code", code);
        err.put("message", message);
        env.set("error", err);
        return env;
    }

    private String toPrettyJson(JsonNode node) {
        try {
            return objectMapper.writeValueAsString(node);
        } catch (Exception e) {
            return "{\"error\":\"serialization_failed\"}";
        }
    }

    private String extractToken(String authorization, String headerToken, String queryToken) {
        if (authorization != null && !authorization.isBlank()) {
            String trimmed = authorization.trim();
            if (trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) {
                return trimmed.substring(7).trim();
            }
            return trimmed;
        }
        if (headerToken != null && !headerToken.isBlank()) {
            return headerToken.trim();
        }
        if (queryToken != null && !queryToken.isBlank()) {
            return queryToken.trim();
        }
        return "";
    }

    private ResponseEntity<ObjectNode> badRequest(String msg) {
        ObjectNode err = objectMapper.createObjectNode();
        err.put("ok", false);
        err.put("error", msg);
        return ResponseEntity.badRequest().body(err);
    }

    private ResponseEntity<ObjectNode> unauthorized(String msg) {
        ObjectNode err = objectMapper.createObjectNode();
        err.put("ok", false);
        err.put("error", msg);
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(err);
    }
}
