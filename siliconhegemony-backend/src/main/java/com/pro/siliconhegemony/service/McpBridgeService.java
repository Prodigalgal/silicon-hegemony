package com.pro.siliconhegemony.service;

import com.pro.siliconhegemony.security.CryptoUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 临时 MCP 令牌桥接服务（零持久化、纯内存、支持 JDK 25 虚拟线程挂起等待回执）：
 * - 为每个选择 MCP 模式的 AI 势力生成独立临时令牌（shm_...），严格隔离到单一势力与当前对局桥接会话；
 * - 浏览器端（单机或联机房主/托管者）定期推送受战争迷雾过滤后的势力态势快照并拉取外部 MCP 指令，
 *   执行完毕后回传真实引擎准入回执，让外部 AI Agent 实时获得执行结果。
 */
@Service
public class McpBridgeService {

    public static final long DEFAULT_SESSION_TTL_MS = Duration.ofHours(6).toMillis();
    public static final long MAX_COMMAND_WAIT_MS = 6_500L;
    private static final long COMMAND_FORWARD_WINDOW_MS = 45_000L;
    private static final long COMMAND_REDELIVERY_MS = 4_000L;
    private static final int MAX_PENDING_COMMANDS_PER_BRIDGE = 64;
    private static final int MAX_PREVIEW_PLANS_PER_BRIDGE = 128;
    private static final int RECENT_RECEIPTS_PER_FACTION = 48;
    private static final int MAX_SESSIONS = 1024;

    private final ObjectMapper objectMapper;
    private final ConcurrentHashMap<String, BridgeSession> sessionsById = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, TokenBinding> tokensByValue = new ConcurrentHashMap<>();

    public McpBridgeService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public record FactionSpec(String factionId, String factionName) {}

    public static final class TokenBinding {
        public final String token;
        public final String bridgeId;
        public final String factionId;
        public volatile String factionName;
        public final boolean readOnly;
        public final long createdAtMs;
        public final AtomicLong lastSeenAtMs = new AtomicLong(0L);
        public final AtomicInteger callCount = new AtomicInteger(0);
        public volatile String lastToolName = null;
        public volatile String clientName = null;

        TokenBinding(String token, String bridgeId, String factionId, String factionName, long now) {
            this(token, bridgeId, factionId, factionName, now, false);
        }

        TokenBinding(String token, String bridgeId, String factionId, String factionName, long now, boolean readOnly) {
            this.token = token;
            this.bridgeId = bridgeId;
            this.factionId = factionId;
            this.factionName = factionName;
            this.createdAtMs = now;
            this.readOnly = readOnly;
        }
    }

    public static final class PendingCommand {
        public final String commandId;
        public final String factionId;
        public final String toolName;
        public final JsonNode payload;
        public final String clientName;
        public final long createdAtMs;
        public final CompletableFuture<JsonNode> receiptFuture = new CompletableFuture<>();
        private long forwardedAtMs;

        PendingCommand(String commandId, String factionId, String toolName, JsonNode payload, String clientName, long createdAtMs) {
            this.commandId = commandId;
            this.factionId = factionId;
            this.toolName = toolName;
            this.payload = payload;
            this.clientName = clientName;
            this.createdAtMs = createdAtMs;
        }
    }

    private record PlanPreview(String factionId, JsonNode selection, long expiresAtMs, String commandId) {}

    public static final class BridgeSession {
        public final String bridgeId;
        public final String bridgeSecret;
        public final long createdAtMs;
        public volatile long expiresAtMs;
        public volatile long lastHostSyncAtMs;
        public volatile String matchLabel;
        public volatile JsonNode gameMeta;
        public final ConcurrentHashMap<String, TokenBinding> tokenByFactionId = new ConcurrentHashMap<>();
        private final Map<String, TokenBinding> observerByFactionId = new ConcurrentHashMap<>();
        public final ConcurrentHashMap<String, JsonNode> snapshotByFactionId = new ConcurrentHashMap<>();
        public final ConcurrentHashMap<String, Long> snapshotAtByFactionId = new ConcurrentHashMap<>();
        public final ConcurrentLinkedQueue<PendingCommand> pendingQueue = new ConcurrentLinkedQueue<>();
        public final ConcurrentHashMap<String, PendingCommand> awaitingReceiptById = new ConcurrentHashMap<>();
        private final Map<String, LinkedHashMap<String, ObjectNode>> receiptsByFactionId = new LinkedHashMap<>();
        private final LinkedHashMap<String, PlanPreview> planPreviews = new LinkedHashMap<>();
        // Keep request bodies for exactly as long as pending/recent receipts.
        private final Map<String, JsonNode> requestBodies = new LinkedHashMap<>();

        BridgeSession(String bridgeId, String bridgeSecret, String matchLabel, long now, long ttlMs) {
            this.bridgeId = bridgeId;
            this.bridgeSecret = bridgeSecret;
            this.matchLabel = matchLabel;
            this.createdAtMs = now;
            this.expiresAtMs = now + ttlMs;
            this.lastHostSyncAtMs = 0L;
        }
    }

    public ObjectNode createOrUpdateSession(
            String existingBridgeId,
            String existingBridgeSecret,
            String matchLabel,
            List<FactionSpec> factions,
            long ttlMs
    ) {
        long now = System.currentTimeMillis();
        long effectiveTtl = ttlMs > 0 ? Math.min(ttlMs, Duration.ofHours(24).toMillis()) : DEFAULT_SESSION_TTL_MS;
        cleanupExpiredSessions(now);

        BridgeSession session = null;
        if (existingBridgeId != null && !existingBridgeId.isBlank()
                && existingBridgeSecret != null && !existingBridgeSecret.isBlank()) {
            BridgeSession candidate = sessionsById.get(existingBridgeId.trim());
            if (candidate != null && candidate.bridgeSecret.equals(existingBridgeSecret.trim()) && candidate.expiresAtMs > now) {
                session = candidate;
                session.expiresAtMs = now + effectiveTtl;
                if (matchLabel != null && !matchLabel.isBlank()) {
                    session.matchLabel = matchLabel.trim();
                }
            }
        }

        if (session == null) {
            if (sessionsById.size() >= MAX_SESSIONS) {
                evictOldestSession();
            }
            String bridgeId = "mcpb_" + CryptoUtils.randomHex(8);
            String bridgeSecret = "mcps_" + CryptoUtils.randomHex(16);
            session = new BridgeSession(bridgeId, bridgeSecret, matchLabel == null ? "" : matchLabel.trim(), now, effectiveTtl);
            sessionsById.put(bridgeId, session);
        }

        List<FactionSpec> safeFactions = factions == null ? List.of() : factions;
        for (FactionSpec spec : safeFactions) {
            if (spec == null || spec.factionId() == null || spec.factionId().isBlank()) continue;
            String fid = spec.factionId().trim();
            String fname = (spec.factionName() == null || spec.factionName().isBlank()) ? fid : spec.factionName().trim();
            TokenBinding existing = session.tokenByFactionId.get(fid);
            if (existing != null) {
                existing.factionName = fname;
            } else {
                String token = "shm_" + CryptoUtils.randomHex(16);
                TokenBinding binding = new TokenBinding(token, session.bridgeId, fid, fname, now);
                session.tokenByFactionId.put(fid, binding);
                tokensByValue.put(token, binding);
            }
        }

        return serializeSessionView(session, true);
    }

    public ObjectNode rotateFactionToken(String bridgeId, String bridgeSecret, String factionId, String factionName) {
        long now = System.currentTimeMillis();
        BridgeSession session = requireAuthorizedSession(bridgeId, bridgeSecret, now);
        if (session == null || factionId == null || factionId.isBlank()) {
            return null;
        }
        String fid = factionId.trim();
        TokenBinding old = session.tokenByFactionId.remove(fid);
        if (old != null) {
            tokensByValue.remove(old.token);
        }
        String resolvedName = (factionName != null && !factionName.isBlank())
                ? factionName.trim()
                : (old != null ? old.factionName : fid);
        String newToken = "shm_" + CryptoUtils.randomHex(16);
        TokenBinding fresh = new TokenBinding(newToken, session.bridgeId, fid, resolvedName, now);
        session.tokenByFactionId.put(fid, fresh);
        tokensByValue.put(newToken, fresh);
        session.expiresAtMs = now + DEFAULT_SESSION_TTL_MS;
        return serializeSessionView(session, true);
    }

    public ObjectNode setFactionObserver(String bridgeId, String bridgeSecret, String factionId, boolean revoke) {
        long now = System.currentTimeMillis();
        BridgeSession session = requireAuthorizedSession(bridgeId, bridgeSecret, now);
        if (session == null) return null;
        synchronized (session) {
            TokenBinding commander = session.tokenByFactionId.get(factionId);
            if (commander == null) return objectMapper.createObjectNode().put("ok", false).put("code", "unknown_faction");
            TokenBinding previous = session.observerByFactionId.remove(factionId);
            if (previous != null) tokensByValue.remove(previous.token);
            ObjectNode grant = objectMapper.createObjectNode().put("ok", true).put("factionId", factionId).put("scope", "observe");
            if (revoke) return grant.put("revoked", true);
            String token = "shm_" + CryptoUtils.randomHex(16);
            TokenBinding observer = new TokenBinding(token, bridgeId, factionId, commander.factionName, now, true);
            session.observerByFactionId.put(factionId, observer);
            tokensByValue.put(token, observer);
            return grant.put("token", token).put("expiresAtMs", session.expiresAtMs);
        }
    }

    public boolean revokeSession(String bridgeId, String bridgeSecret) {
        long now = System.currentTimeMillis();
        BridgeSession session = requireAuthorizedSession(bridgeId, bridgeSecret, now);
        if (session == null) {
            return false;
        }
        removeSession(session);
        return true;
    }

    public TokenBinding authenticateToken(String rawToken, String toolName, String clientName) {
        if (rawToken == null || rawToken.isBlank()) {
            return null;
        }
        long now = System.currentTimeMillis();
        TokenBinding binding = tokensByValue.get(rawToken.trim());
        if (binding == null) {
            return null;
        }
        BridgeSession session = sessionsById.get(binding.bridgeId);
        if (session == null || session.expiresAtMs <= now) {
            if (session != null) {
                removeSession(session);
            } else {
                tokensByValue.remove(binding.token);
            }
            return null;
        }
        binding.lastSeenAtMs.set(now);
        binding.callCount.incrementAndGet();
        if (toolName != null && !toolName.isBlank()) {
            binding.lastToolName = toolName;
        }
        if (clientName != null && !clientName.isBlank()) {
            binding.clientName = clientName.trim();
        }
        return binding;
    }

    public BridgeSession getSessionForBinding(TokenBinding binding) {
        if (binding == null || tokensByValue.get(binding.token) != binding) return null;
        BridgeSession session = sessionsById.get(binding.bridgeId);
        if (session == null || session.expiresAtMs <= System.currentTimeMillis()) {
            return null;
        }
        return session;
    }

    public ObjectNode getFactionStatePayload(TokenBinding binding) {
        long now = System.currentTimeMillis();
        BridgeSession session = getSessionForBinding(binding);
        ObjectNode out = objectMapper.createObjectNode();
        out.put("ok", true);
        out.put("factionId", binding.factionId);
        out.put("factionName", binding.factionName);
        out.put("bridgeId", binding.bridgeId);
        out.put("scope", binding.readOnly ? "observe" : "command");
        if (session == null) {
            out.put("hostOnline", false);
            out.put("status", "session_expired");
            return out;
        }
        long lastHostSync = session.lastHostSyncAtMs;
        boolean hostOnline = lastHostSync > 0 && (now - lastHostSync) <= 15_000L;
        out.put("hostOnline", hostOnline);
        out.put("lastHostSyncAgeMs", lastHostSync > 0 ? Math.max(0L, now - lastHostSync) : -1L);
        if (session.gameMeta != null) {
            out.set("gameMeta", session.gameMeta);
        }
        JsonNode snapshot = session.snapshotByFactionId.get(binding.factionId);
        if (snapshot != null) {
            long snapAt = session.snapshotAtByFactionId.getOrDefault(binding.factionId, lastHostSync);
            out.put("status", hostOnline ? "ready" : "host_stale");
            out.put("snapshotAgeMs", snapAt > 0 ? Math.max(0L, now - snapAt) : 0L);
            out.set("situation", snapshot);
        } else {
            out.put("status", hostOnline ? "awaiting_snapshot" : "waiting_for_match_start");
            out.put("message", hostOnline
                    ? "主机已连接，正在等待本势力首次态势快照同步（约 1 秒后重试）。"
                    : "临时 MCP 令牌有效，但宿主机浏览器对局尚未启动或尚未连接，请待房主点击开始游戏后再次查询。");
        }
        return out;
    }

    public ObjectNode previewFactionPlan(TokenBinding binding, String optionId, JsonNode proposal) {
        BridgeSession session = getSessionForBinding(binding);
        long now = System.currentTimeMillis();
        if (session == null || session.lastHostSyncAtMs <= 0 || now - session.lastHostSyncAtMs > 15_000L) {
            return planError("snapshot_unavailable", "主机当前无法提供可预检的计划。");
        }
        JsonNode snapshot = session.snapshotByFactionId.get(binding.factionId);
        long snapshotAt = session.snapshotAtByFactionId.getOrDefault(binding.factionId, 0L);
        if (snapshot == null || now - snapshotAt > 15_000L) {
            return planError("snapshot_unavailable", "当前没有本势力的有效态势快照。");
        }
        boolean hasId = !optionId.isBlank();
        boolean hasProposal = proposal.isObject();
        if (!hasId && !hasProposal) return planError("invalid_plan_input", "请提供候选编号，或包含行动类别与参数的方案。");
        for (JsonNode option : snapshot.path("actionOptions")) {
            if (!(option instanceof ObjectNode candidate)
                    || (hasId && !optionId.equals(candidate.path("id").asString()))
                    || (hasProposal && !matchesPlanProposal(candidate, proposal))) continue;
            JsonNode selection = candidate.path("selection");
            if (!binding.factionId.equals(selection.path("factionId").asString())) break;
            ObjectNode view = candidate.deepCopy();
            view.remove("selection");
            ObjectNode result = objectMapper.createObjectNode().put("ok", true).put("factionId", binding.factionId)
                    .put("canSubmit", !binding.readOnly).put("validUntilSimulationMs", selection.path("expiresAtMs").asLong());
            result.set("option", view);
            result.put("revalidation", "执行前复核对局、候选及当前约束，相关目标或资源变化后可能需要重新预检。");
            if (binding.readOnly) return result;
            synchronized (session) {
                session.planPreviews.values().removeIf(plan -> plan.expiresAtMs() <= now);
                if (session.planPreviews.size() >= MAX_PREVIEW_PLANS_PER_BRIDGE) {
                    session.planPreviews.remove(session.planPreviews.firstEntry().getKey());
                }
                String planId = "mcpp_" + CryptoUtils.randomHex(16);
                long expiresAtMs = now + COMMAND_FORWARD_WINDOW_MS;
                session.planPreviews.put(planId, new PlanPreview(binding.factionId, selection, expiresAtMs, null));
                return result.put("planId", planId).put("expiresAtMs", expiresAtMs);
            }
        }
        return planError("unknown_plan_option", "当前势力快照中没有这个候选，请重新获取可用方案。");
    }

    private static boolean matchesPlanProposal(JsonNode candidate, JsonNode proposal) {
        String type = proposal.path("type").asString("");
        if (type.isBlank() || !type.equals(candidate.path("type").asString(""))) return false;
        if ("RESEARCH".equals(type)) {
            return proposal.path("technologyId").isTextual() && proposal.path("technologyId").equals(candidate.path("technologyId"));
        }
        return proposal.path("order").isObject() && proposal.path("order").equals(candidate.path("order"));
    }

    private ObjectNode planError(String code, String error) {
        return objectMapper.createObjectNode().put("ok", false).put("code", code).put("error", error);
    }

    public static boolean usesStrategicCommand(JsonNode snapshot) {
        return snapshot != null && (snapshot.path("strategicCommandVersion").asInt(0) > 0
                || "dynamic_pixel_sandbox".equals(snapshot.at("/board/map/mode").asString("")));
    }

    public ObjectNode dispatchCommandAndWait(TokenBinding binding, String toolName, JsonNode payload, long waitMs) {
        if (binding.readOnly) {
            return objectMapper.createObjectNode().put("ok", false).put("code", "read_only_token")
                    .put("error", "观察令牌仅允许读取所属势力的资料。");
        }
        long now = System.currentTimeMillis();
        BridgeSession session = getSessionForBinding(binding);
        if (session == null) {
            ObjectNode err = objectMapper.createObjectNode();
            err.put("ok", false);
            err.put("error", "MCP 会话已过期，请向房主重新获取临时令牌。");
            return err;
        }
        String commandId = "mcpcmd_" + CryptoUtils.randomHex(8);
        JsonNode requestKey = payload == null ? null : payload.get("clientRequestId");
        if ("submit_command_batch".equals(toolName) && requestKey != null) {
            String value = requestKey.asString("");
            if (!requestKey.isString() || !value.matches("[A-Za-z0-9._:-]{1,96}")) {
                return objectMapper.createObjectNode().put("ok", false).put("error", "clientRequestId 需为 1 至 96 位字母、数字或 ._:-");
            }
            String scopedKey = binding.bridgeId + "\n" + binding.factionId + "\n" + value;
            commandId = "mcpcmd_" + CryptoUtils.sha256Hex(scopedKey).substring(0, 32);
        }

        PendingCommand cmd;
        synchronized (session) {
            expirePendingCommands(session, now);
            if (usesStrategicCommand(session.snapshotByFactionId.get(binding.factionId))) {
                if (!"submit_command_batch".equals(toolName) && !"diplomacy_action".equals(toolName)) {
                    return planError("strategic_goal_required", "该沙盘只接收战略目标、研究或外交政策。");
                }
                if ("submit_command_batch".equals(toolName) && payload != null) {
                    if (payload.has("planId") && payload.properties().stream()
                            .anyMatch(entry -> !entry.getKey().equals("planId") && !entry.getKey().equals("clientRequestId"))) {
                        return planError("mixed_plan", "预检计划不能夹带其他指令。");
                    }
                    for (String field : List.of("actions", "commandIntents")) {
                        if (!payload.has(field)) continue;
                        if (!payload.path(field).isArray()) return planError("invalid_batch", "需要目标数组。");
                        for (JsonNode action : payload.path(field)) {
                            if (!"AUTONOMY_GOAL".equals(action.path("type").asString(""))
                                    || "hold_line".equals(action.path("kind").asString(""))) {
                                return planError("strategic_goal_required", "请按区域提交 AUTONOMY_GOAL。");
                            }
                        }
                    }
                }
            }
            JsonNode previousBody = session.requestBodies.get(commandId);
            if (previousBody != null && !previousBody.equals(payload)) {
                return planError("request_conflict", "该 clientRequestId 已用于其他内容。");
            }
            ObjectNode receipt = findCommandReceipt(session, binding.factionId, commandId);
            if (receipt != null) return receipt;
            cmd = session.awaitingReceiptById.get(commandId);
            if (cmd == null) {
                if (session.lastHostSyncAtMs <= 0 || (now - session.lastHostSyncAtMs) > 20_000L) {
                    return objectMapper.createObjectNode().put("ok", false).put("hostOnline", false)
                            .put("error", "宿主机暂未同步，连接恢复后可以执行指令。");
                }
                if (session.awaitingReceiptById.size() >= MAX_PENDING_COMMANDS_PER_BRIDGE) {
                    return objectMapper.createObjectNode().put("ok", false).put("error", "指令队列已满，请稍后重试。");
                }
                JsonNode commandPayload = payload == null ? objectMapper.createObjectNode() : payload;
                if ("submit_command_batch".equals(toolName) && commandPayload.has("planId")) {
                    String planId = commandPayload.path("planId").asString("");
                    PlanPreview preview = session.planPreviews.get(planId);
                    if (preview == null || !binding.factionId.equals(preview.factionId()) || preview.expiresAtMs() <= now) {
                        return planError("invalid_plan_id", "计划编号已失效，请为当前势力重新预检。");
                    }
                    if (preview.commandId() != null) {
                        return planError("plan_already_submitted", "此计划已有提交记录，请查询原命令。").put("commandId", preview.commandId());
                    }
                    ObjectNode planned = objectMapper.createObjectNode().put("planId", planId);
                    planned.set("planSelection", preview.selection());
                    commandPayload = planned;
                    session.planPreviews.put(planId, new PlanPreview(preview.factionId(), preview.selection(), preview.expiresAtMs(), commandId));
                }
                cmd = new PendingCommand(commandId, binding.factionId, toolName,
                        commandPayload, binding.clientName, now);
                if (requestKey != null) session.requestBodies.put(commandId, payload.deepCopy());
                session.awaitingReceiptById.put(commandId, cmd);
                session.pendingQueue.add(cmd);
            }
        }

        long effectiveWaitMs = Math.max(200L, Math.min(MAX_COMMAND_WAIT_MS, waitMs));
        try {
            JsonNode receipt = cmd.receiptFuture.get(effectiveWaitMs, TimeUnit.MILLISECONDS);
            if (receipt != null && receipt.isObject()) {
                return ((ObjectNode) receipt).deepCopy();
            }
            ObjectNode okNode = objectMapper.createObjectNode();
            okNode.put("ok", true);
            okNode.put("commandId", commandId);
            if (receipt != null) {
                okNode.set("result", receipt);
            }
            return okNode;
        } catch (TimeoutException te) {
            ObjectNode queued = objectMapper.createObjectNode();
            queued.put("ok", true);
            queued.put("queued", true);
            queued.put("commandId", commandId);
            queued.put("message", "等待宿主机回执。可使用 get_command_status 按 commandId 查询。");
            return queued;
        } catch (Exception e) {
            ObjectNode err = objectMapper.createObjectNode();
            err.put("ok", false);
            err.put("commandId", commandId);
            err.put("error", "等待执行回执时发生异常: " + e.getMessage());
            return err;
        }
    }

    public ObjectNode getCommandStatus(TokenBinding binding, String commandId) {
        long now = System.currentTimeMillis();
        BridgeSession session = getSessionForBinding(binding);
        ObjectNode result = objectMapper.createObjectNode().put("commandId", commandId).put("factionId", binding.factionId);
        if (session == null) return result.put("ok", false).put("status", "session_expired");

        synchronized (session) {
            expirePendingCommands(session, now);
            result.put("hostOnline", session.lastHostSyncAtMs > 0 && now - session.lastHostSyncAtMs <= 15_000L);
            ObjectNode receipt = findCommandReceipt(session, binding.factionId, commandId);
            if (receipt != null) {
                result.put("ok", true).put("status", receipt.path("status").asString(receipt.path("ok").asBoolean() ? "accepted" : "rejected"));
                result.set("receipt", receipt);
                return result;
            }
            PendingCommand pending = session.awaitingReceiptById.get(commandId);
            if (pending != null && binding.factionId.equals(pending.factionId)) {
                return result.put("ok", true).put("status", pending.forwardedAtMs > 0 ? "forwarded" : "queued");
            }
        }
        return result.put("ok", false).put("status", "unknown");
    }

    private ObjectNode readSnapshotReceipt(BridgeSession session, String factionId, String commandId) {
        JsonNode snapshot = session.snapshotByFactionId.get(factionId);
        JsonNode recorded = snapshot == null ? null : snapshot.path("commandStatuses").path(commandId);
        if (recorded instanceof ObjectNode receipt
                && factionId.equals(receipt.path("factionId").asString(""))
                && commandId.equals(receipt.path("commandId").asString(""))) {
            return receipt;
        }
        return null;
    }

    private ObjectNode findCommandReceipt(BridgeSession session, String factionId, String commandId) {
        ObjectNode snapshotReceipt = readSnapshotReceipt(session, factionId, commandId);
        if (snapshotReceipt != null) return snapshotReceipt.deepCopy();
        Map<String, ObjectNode> recent = session.receiptsByFactionId.get(factionId);
        ObjectNode receipt = recent == null ? null : recent.get(commandId);
        return receipt == null ? null : receipt.deepCopy();
    }

    private void retainReceipt(BridgeSession session, PendingCommand pending, ObjectNode receipt) {
        var receipts = session.receiptsByFactionId.computeIfAbsent(pending.factionId, ignored -> new LinkedHashMap<>());
        receipts.put(pending.commandId, receipt.deepCopy());
        if (receipts.size() > RECENT_RECEIPTS_PER_FACTION) {
            session.requestBodies.remove(receipts.pollFirstEntry().getKey());
        }
        pending.receiptFuture.complete(receipt);
    }

    private void expirePendingCommands(BridgeSession session, long now) {
        for (PendingCommand pending : session.awaitingReceiptById.values()) {
            if (now - pending.createdAtMs <= COMMAND_FORWARD_WINDOW_MS) continue;
            session.awaitingReceiptById.remove(pending.commandId);
            session.pendingQueue.remove(pending);
            ObjectNode receipt = objectMapper.createObjectNode().put("ok", false)
                    .put("commandId", pending.commandId).put("factionId", pending.factionId)
                    .put("status", pending.forwardedAtMs > 0 ? "unconfirmed" : "expired");
            retainReceipt(session, pending, receipt);
        }
    }

    private void forwardCommand(ArrayNode drained, PendingCommand command, long now) {
        command.forwardedAtMs = now;
        ObjectNode node = drained.addObject()
                .put("commandId", command.commandId)
                .put("factionId", command.factionId)
                .put("toolName", command.toolName)
                .put("createdAtMs", command.createdAtMs);
        if (command.clientName != null) node.put("clientName", command.clientName);
        node.set("payload", command.payload);
    }

    public ObjectNode syncFromHost(
            String bridgeId,
            String bridgeSecret,
            JsonNode snapshotsByFactionId,
            JsonNode receiptsNode,
            JsonNode gameMeta,
            JsonNode factionsNode
    ) {
        long now = System.currentTimeMillis();
        BridgeSession session = requireAuthorizedSession(bridgeId, bridgeSecret, now);
        if (session == null) {
            return null;
        }
        session.lastHostSyncAtMs = now;
        session.expiresAtMs = now + DEFAULT_SESSION_TTL_MS;
        if (gameMeta != null && gameMeta.isObject()) {
            session.gameMeta = gameMeta;
        }

        if (factionsNode != null && factionsNode.isArray()) {
            for (JsonNode f : factionsNode) {
                String fid = f.path("factionId").asString("").trim();
                String fname = f.path("factionName").asString("").trim();
                if (!fid.isEmpty() && !fname.isEmpty()) {
                    TokenBinding existing = session.tokenByFactionId.get(fid);
                    if (existing != null) {
                        existing.factionName = fname;
                    }
                }
            }
        }

        if (snapshotsByFactionId != null && snapshotsByFactionId.isObject()) {
            for (Map.Entry<String, JsonNode> entry : snapshotsByFactionId.properties()) {
                String fid = entry.getKey();
                if (fid != null && !fid.isBlank() && entry.getValue() != null && !entry.getValue().isNull()) {
                    session.snapshotByFactionId.put(fid, entry.getValue());
                    session.snapshotAtByFactionId.put(fid, now);
                }
            }
        }

        ArrayNode drained = objectMapper.createArrayNode();
        synchronized (session) {
            if (receiptsNode != null && receiptsNode.isArray()) {
                for (JsonNode receipt : receiptsNode) {
                    if (!(receipt instanceof ObjectNode ack)) continue;
                    String cmdId = ack.path("commandId").asString("").trim();
                    PendingCommand awaiting = session.awaitingReceiptById.get(cmdId);
                    if (awaiting == null || !awaiting.factionId.equals(ack.path("factionId").asString(awaiting.factionId))) continue;
                    session.awaitingReceiptById.remove(cmdId);
                    retainReceipt(session, awaiting, ack);
                }
            }
            for (PendingCommand awaiting : session.awaitingReceiptById.values()) {
                ObjectNode ack = readSnapshotReceipt(session, awaiting.factionId, awaiting.commandId);
                if (ack != null) {
                    session.awaitingReceiptById.remove(awaiting.commandId);
                    retainReceipt(session, awaiting, ack);
                }
            }
            expirePendingCommands(session, now);
            PendingCommand next;
            while (drained.size() < 32 && (next = session.pendingQueue.poll()) != null) {
                if (!session.awaitingReceiptById.containsKey(next.commandId)) continue;
                forwardCommand(drained, next, now);
            }
            for (PendingCommand forwarded : session.awaitingReceiptById.values()) {
                if (drained.size() == 32) break;
                if (forwarded.forwardedAtMs > 0 && now - forwarded.forwardedAtMs >= COMMAND_REDELIVERY_MS) {
                    forwardCommand(drained, forwarded, now);
                }
            }
        }

        ObjectNode res = objectMapper.createObjectNode();
        res.put("ok", true);
        res.put("bridgeId", session.bridgeId);
        res.put("expiresAtMs", session.expiresAtMs);
        res.set("pendingCommands", drained);
        res.set("factionTelemetry", serializeTelemetry(session, now));
        return res;
    }

    private ObjectNode serializeSessionView(BridgeSession session, boolean includeSecret) {
        long now = System.currentTimeMillis();
        ObjectNode out = objectMapper.createObjectNode();
        out.put("ok", true);
        out.put("bridgeId", session.bridgeId);
        if (includeSecret) {
            out.put("bridgeSecret", session.bridgeSecret);
        }
        out.put("expiresAtMs", session.expiresAtMs);
        out.put("ttlSec", Math.max(0L, (session.expiresAtMs - now) / 1000L));
        ObjectNode tokensObj = objectMapper.createObjectNode();
        List<String> sortedIds = new ArrayList<>(session.tokenByFactionId.keySet());
        sortedIds.sort(String::compareTo);
        for (String fid : sortedIds) {
            TokenBinding b = session.tokenByFactionId.get(fid);
            if (b == null) continue;
            ObjectNode item = objectMapper.createObjectNode();
            item.put("factionId", b.factionId);
            item.put("factionName", b.factionName);
            item.put("token", b.token);
            item.put("createdAtMs", b.createdAtMs);
            item.put("expiresAtMs", session.expiresAtMs);
            long lastSeen = b.lastSeenAtMs.get();
            item.put("connected", lastSeen > 0 && (now - lastSeen) <= 120_000L);
            item.put("lastSeenAtMs", lastSeen);
            item.put("callCount", b.callCount.get());
            if (b.clientName != null) {
                item.put("clientName", b.clientName);
            }
            if (b.lastToolName != null) {
                item.put("lastToolName", b.lastToolName);
            }
            tokensObj.set(fid, item);
        }
        out.set("tokensByFactionId", tokensObj);
        return out;
    }

    private ObjectNode serializeTelemetry(BridgeSession session, long now) {
        ObjectNode telemetry = objectMapper.createObjectNode();
        for (Map.Entry<String, TokenBinding> entry : session.tokenByFactionId.entrySet()) {
            TokenBinding b = entry.getValue();
            long lastSeen = b.lastSeenAtMs.get();
            ObjectNode item = objectMapper.createObjectNode();
            item.put("factionId", b.factionId);
            item.put("connected", lastSeen > 0 && (now - lastSeen) <= 120_000L);
            item.put("lastSeenAtMs", lastSeen);
            item.put("callCount", b.callCount.get());
            if (b.clientName != null) {
                item.put("clientName", b.clientName);
            }
            if (b.lastToolName != null) {
                item.put("lastToolName", b.lastToolName);
            }
            telemetry.set(entry.getKey(), item);
        }
        return telemetry;
    }

    private BridgeSession requireAuthorizedSession(String bridgeId, String bridgeSecret, long now) {
        if (bridgeId == null || bridgeId.isBlank() || bridgeSecret == null || bridgeSecret.isBlank()) {
            return null;
        }
        BridgeSession session = sessionsById.get(bridgeId.trim());
        if (session == null) {
            return null;
        }
        if (session.expiresAtMs <= now) {
            removeSession(session);
            return null;
        }
        if (!session.bridgeSecret.equals(bridgeSecret.trim())) {
            return null;
        }
        return session;
    }

    private void removeSession(BridgeSession session) {
        sessionsById.remove(session.bridgeId);
        for (TokenBinding b : session.tokenByFactionId.values()) {
            tokensByValue.remove(b.token);
        }
        for (TokenBinding b : session.observerByFactionId.values()) {
            tokensByValue.remove(b.token);
        }
        for (PendingCommand pending : session.awaitingReceiptById.values()) {
            pending.receiptFuture.cancel(true);
        }
        session.awaitingReceiptById.clear();
        session.pendingQueue.clear();
    }

    private void evictOldestSession() {
        BridgeSession oldest = null;
        for (BridgeSession s : sessionsById.values()) {
            if (oldest == null || s.expiresAtMs < oldest.expiresAtMs) {
                oldest = s;
            }
        }
        if (oldest != null) {
            removeSession(oldest);
        }
    }

    @Scheduled(fixedDelay = 300_000L)
    public void scheduledCleanup() {
        cleanupExpiredSessions(System.currentTimeMillis());
    }

    void cleanupExpiredSessions(long now) {
        Map<String, BridgeSession> snapshot = new LinkedHashMap<>(sessionsById);
        for (BridgeSession s : snapshot.values()) {
            if (s.expiresAtMs <= now) {
                removeSession(s);
            }
        }
    }
}
