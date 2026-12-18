package com.pro.siliconhegemony.service;

import com.pro.siliconhegemony.security.CryptoUtils;
import com.pro.siliconhegemony.storage.SqlitePersistenceStore;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 纯转发联机房间与增量游戏状态中继服务（JDK 25 虚拟线程驱动）：
 * - 服务端不执行 AI 推理、不保存任何 AI API Key
 * - 维护版本化增量环形缓冲区（Delta Ring Buffer）并跟踪每位玩家的 lastSyncedVersion
 * - 仅按需向每位玩家发送其缺失的增量补丁（game_delta_sync / game_delta_batch），避免全局全量转发
 */
@Service
public class RoomRelayService {

    private static final Logger log = LoggerFactory.getLogger(RoomRelayService.class);
    public static final int DELTA_HISTORY_LIMIT = 240;
    private static final int DEFAULT_CAMPAIGN_REGION_COUNT = 108;
    private static final int MAX_CHAT_HISTORY = 80;
    private static final long EMPTY_LOBBY_TTL_MS = 2L * 60 * 60 * 1000;
    private static final List<String> FACTION_PALETTE = List.of(
            "#e11d48", "#2563eb", "#10b981", "#d97706",
            "#8b5cf6", "#06b6d4", "#ea580c", "#ec4899"
    );
    private static final List<String> COMMANDER_NAMES = List.of(
            "Aggressive Warlord", "Defensive Strategist", "Economic Mastermind",
            "Tech Visionary", "Shadow Tactician", "Iron Marshal",
            "Maritime Admiral", "Coalition Diplomat"
    );
    static final Set<String> AI_CONTROL_KEYS = Set.of(
            "worldEvolutionEnabled",
            "localFactionPlannerEnabled",
            "llmStrategyEnabled"
    );

    private final SqlitePersistenceStore store;
    private final ObjectMapper objectMapper;
    private final RoomStateRelay stateRelay;
    private final RoomMembership membership;
    private final ExecutorService virtualRelayExecutor;
    private final ExecutorService persistenceExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "room-sqlite-persister");
        t.setDaemon(true);
        return t;
    });
    private volatile boolean shuttingDown = false;

    private final ConcurrentHashMap<String, RelayRoom> roomsById = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> roomIdByCode = new ConcurrentHashMap<>();

    public RoomRelayService(
            SqlitePersistenceStore store,
            ObjectMapper objectMapper,
            @Qualifier("virtualRelayExecutor") ExecutorService virtualRelayExecutor
    ) {
        this.store = store;
        this.objectMapper = objectMapper;
        this.virtualRelayExecutor = virtualRelayExecutor;
        this.stateRelay = new RoomStateRelay(this, objectMapper);
        this.membership = new RoomMembership(this, objectMapper, stateRelay);
    }

    @PostConstruct
    public void init() {
        List<SqlitePersistenceStore.RoomRecord> records = store.loadActiveRooms(50);
        for (SqlitePersistenceStore.RoomRecord rec : records) {
            RelayRoom room = RelayRoom.fromPersistence(rec, objectMapper);
            if ("running".equals(room.status) && room.cachedGameState != null && room.cachedGameState.isObject()) {
                ((ObjectNode) room.cachedGameState).put("isPaused", true);
                room.isPaused = true;
            }
            roomsById.put(room.roomId, room);
            roomIdByCode.put(room.roomCode.toUpperCase(Locale.ROOT), room.roomId);
        }
        if (!records.isEmpty()) {
            log.info("[RoomRelayService] Restored {} persisted room(s) from SQLite.", records.size());
        }
    }

    public ObjectNode getStats() {
        int connectedPlayers = 0;
        int runningRooms = 0;
        for (RelayRoom room : roomsById.values()) {
            connectedPlayers += room.getConnectedCount();
            if ("running".equals(room.status)) {
                runningRooms += 1;
            }
        }
        ObjectNode stats = objectMapper.createObjectNode();
        stats.put("totalRooms", roomsById.size());
        stats.put("runningRooms", runningRooms);
        stats.put("connectedPlayers", connectedPlayers);
        return stats;
    }

    public ObjectNode queryPublicRoomsPage(String query, String statusFilter, int page, int pageSize) {
        int safeSize = Math.max(1, Math.min(50, pageSize));
        int safePage = Math.max(1, page);
        String cleanQ = query == null ? "" : query.trim();
        String lowerQ = cleanQ.toLowerCase(Locale.ROOT);
        String cleanStatus = statusFilter == null ? "all" : statusFilter.trim().toLowerCase(Locale.ROOT);
        if (!cleanStatus.equals("lobby") && !cleanStatus.equals("running") && !cleanStatus.equals("finished")) {
            cleanStatus = "all";
        }

        List<RelayRoom> allPublic = roomsById.values().stream()
                .filter(r -> r.isPublic)
                .sorted(Comparator.comparing((RelayRoom r) -> r.updatedAt).reversed())
                .toList();

        final String effectiveStatus = cleanStatus;
        List<RelayRoom> matched = allPublic.stream()
                .filter(r -> "all".equals(effectiveStatus) || effectiveStatus.equalsIgnoreCase(r.status))
                .filter(r -> {
                    if (lowerQ.isEmpty()) return true;
                    PlayerSeat host = r.hostPlayerId != null ? r.players.get(r.hostPlayerId) : null;
                    String hostName = host != null ? host.name : "";
                    String haystack = (r.name + " " + r.roomCode + " " + hostName + " "
                            + r.startLocationConfig.path("archetype").asString("") + " "
                            + r.startLocationConfig.path("mapCountryName").asString("") + " "
                            + r.startLocationConfig.path("startMode").asString("")).toLowerCase(Locale.ROOT);
                    return haystack.contains(lowerQ);
                })
                .toList();

        int total = matched.size();
        int totalPages = total == 0 ? 1 : (int) Math.ceil((double) total / safeSize);
        int clampedPage = Math.min(safePage, totalPages);
        int fromIdx = (clampedPage - 1) * safeSize;
        int toIdx = Math.min(total, fromIdx + safeSize);

        ArrayNode arr = objectMapper.createArrayNode();
        for (int i = fromIdx; i < toIdx; i++) {
            arr.add(matched.get(i).toSummaryDto(objectMapper));
        }

        ObjectNode out = objectMapper.createObjectNode();
        out.set("rooms", arr);
        out.put("total", total);
        out.put("totalPublicRooms", allPublic.size());
        out.put("page", clampedPage);
        out.put("pageSize", safeSize);
        out.put("totalPages", totalPages);
        out.put("q", cleanQ);
        out.put("status", effectiveStatus);
        return out;
    }

    public ArrayNode listPublicRooms() {
        return (ArrayNode) queryPublicRoomsPage("", "all", 1, 50).get("rooms");
    }

    public RelayRoom findRoom(String idOrCode) {
        if (idOrCode == null || idOrCode.isBlank()) {
            return null;
        }
        String raw = idOrCode.trim();
        RelayRoom direct = roomsById.get(raw);
        if (direct != null) {
            return direct;
        }
        String upper = raw.toUpperCase(Locale.ROOT);
        String normalized = upper.startsWith("SH-") ? upper : "SH-" + upper;
        String mapped = roomIdByCode.getOrDefault(upper, roomIdByCode.get(normalized));
        return mapped != null ? roomsById.get(mapped) : null;
    }

    public ObjectNode createRoom(JsonNode body) {
        String playerId = nonBlank(body.path("playerId").asString(""), "pl_" + CryptoUtils.randomHex(6));
        String playerToken = nonBlank(body.path("playerToken").asString(""), CryptoUtils.randomHex(18));
        String playerName = truncate(nonBlank(
                body.path("playerName").asString(body.path("hostPlayerName").asString("")),
                "房主指挥官"
        ), 28);
        String roomName = truncate(nonBlank(
                body.path("name").asString(body.path("roomName").asString("")),
                playerName + " 的战局"
        ), 48);
        boolean isPublic = !body.has("isPublic") || body.get("isPublic").asBoolean(true);
        String password = body.path("password").asString("").trim();
        int maxPlayers = clamp(body.path("maxPlayers").asInt(8), 2, 8);
        int factionCount = clamp(body.path("factionCount").asInt(4), 2, 8);

        String roomId = "rm_" + CryptoUtils.randomHex(6);
        String roomCode = generateUniqueCode();
        String passwordHash = password.isEmpty() ? null : CryptoUtils.hashPassword(password);

        RelayRoom room = RelayRoom.createNew(
                roomId, roomCode, roomName, isPublic, passwordHash,
                maxPlayers, factionCount, body.get("startLocationConfig"), body.get("aiControls"), objectMapper
        );
        room.strategicCommandVersion = clamp(body.path("strategicCommandVersion").asInt(0), 0, 1);
        roomsById.put(room.roomId, room);
        roomIdByCode.put(room.roomCode.toUpperCase(Locale.ROOT), room.roomId);

        membership.joinPlayerInternal(room, playerId, playerToken, playerName, password, 0L, null);

        ObjectNode response = objectMapper.createObjectNode();
        response.put("roomId", room.roomId);
        response.put("roomCode", room.roomCode);
        response.put("playerId", playerId);
        response.put("playerToken", playerToken);
        response.set("lobby", room.toLobbyDto(objectMapper));
        return response;
    }

    public ObjectNode joinRoom(String idOrCode, String playerId, String playerToken, String playerName, String password, long lastStateVersion, WebSocketSession session) {
        return joinRoom(idOrCode, playerId, playerToken, playerName, password, lastStateVersion, session, 0);
    }

    public ObjectNode joinRoom(String idOrCode, String playerId, String playerToken, String playerName, String password,
                               long lastStateVersion, WebSocketSession session, int strategicCommandVersion) {
        return membership.joinRoom(idOrCode, playerId, playerToken, playerName, password, lastStateVersion, session,
                strategicCommandVersion);
    }

    public void handleDisconnect(String roomId, String playerId, WebSocketSession closingSession) {
        membership.handleDisconnect(roomId, playerId, closingSession);
    }

    public void leaveRoom(String roomId, String playerId) {
        membership.leaveRoom(roomId, playerId);
    }

    public void claimFaction(String roomId, String playerId, String factionId) {
        membership.claimFaction(roomId, playerId, factionId);
    }

    public void claimAiRunner(String roomId, String playerId, String factionId, boolean bind) {
        membership.claimAiRunner(roomId, playerId, factionId, bind);
    }

    public void setReady(String roomId, String playerId, boolean isReady) {
        membership.setReady(roomId, playerId, isReady);
    }

    public void setPlayerStatus(String roomId, String playerId, String status) {
        membership.setPlayerStatus(roomId, playerId, status);
    }

    public void updateFactionConfig(String roomId, String playerId, String factionId, JsonNode patchNode) {
        membership.updateFactionConfig(roomId, playerId, factionId, patchNode);
    }

    public void updateRoomSettings(String roomId, String playerId, JsonNode settings) {
        membership.updateRoomSettings(roomId, playerId, settings);
    }


    public void publishFullState(String roomId, String playerId, JsonNode msg) {
        stateRelay.publishFullState(roomId, playerId, msg);
    }

    public void publishDelta(String roomId, String playerId, JsonNode msg) {
        stateRelay.publishDelta(roomId, playerId, msg);
    }

    public void publishCheckpoint(String roomId, String playerId, JsonNode msg) {
        stateRelay.publishCheckpoint(roomId, playerId, msg);
    }

    public void requestMissingDeltas(String roomId, String playerId, long sinceVersion) {
        stateRelay.requestMissingDeltas(roomId, playerId, sinceVersion);
    }

    public void acknowledgeSyncVersion(String roomId, String playerId, long stateVersion) {
        stateRelay.acknowledgeSyncVersion(roomId, playerId, stateVersion);
    }

    public void publishTickState(String roomId, String playerId, JsonNode msg) {
        stateRelay.publishTickState(roomId, playerId, msg);
    }


    public void publishTelemetry(String roomId, String playerId, JsonNode series) {
        stateRelay.publishTelemetry(roomId, playerId, series);
    }


    public void publishAiLiveProgress(String roomId, String playerId, JsonNode batch) {
        stateRelay.publishAiLiveProgress(roomId, playerId, batch);
    }


    /**
     * 玩家提交操作指令：服务端严格校验该玩家是否认领了目标势力，然后将指令转发给房主客户端落盘执行。
     */
    public void relayPlayerOperations(String roomId, String playerId, String clientRequestId, String factionId, JsonNode actions, JsonNode metadata) {
        RelayRoom room = requireRoom(roomId);
        WebSocketSession hostSession;
        ObjectNode forwardMsg;

        room.lock.lock();
        try {
            if (!"running".equals(room.status)) {
                throw new IllegalStateException("当前战局未在运行中。");
            }
            PlayerSeat seat = requireSeat(room, playerId);
            if (seat.factionId == null || !seat.factionId.equals(factionId)) {
                throw new IllegalStateException("你只能指挥自己认领的势力。");
            }
            checkCommandSession(room, metadata);
            String expectedHostPlayerId = metadata == null ? "" : metadata.path("expectedHostPlayerId").asString("");
            if (!expectedHostPlayerId.isBlank() && !expectedHostPlayerId.equals(room.hostPlayerId)) {
                throw new IllegalStateException("对局房主已变化，请重新获取计划。");
            }
            hostSession = room.hostPlayerId != null ? room.sessionsByPlayerId.get(room.hostPlayerId) : null;
            if (hostSession == null || !hostSession.isOpen()) {
                throw new IllegalStateException("房主当前离线，暂时无法处理指令。");
            }
            String relayId = registerActionRelay(room, playerId, clientRequestId);
            forwardMsg = objectMapper.createObjectNode();
            forwardMsg.put("type", "relay_player_operations");
            forwardMsg.put("roomId", room.roomId);
            forwardMsg.put("relayId", relayId);
            forwardMsg.put("fromPlayerId", playerId);
            forwardMsg.put("factionId", factionId);
            forwardMsg.set("actions", actions != null && actions.isArray() ? actions.deepCopy() : objectMapper.createArrayNode());
            forwardMsg.set("metadata", metadata != null && metadata.isObject() ? metadata.deepCopy() : objectMapper.createObjectNode());
        } finally {
            room.lock.unlock();
        }

        sendJsonAsync(hostSession, forwardMsg);
    }

    private static void checkCommandSession(RelayRoom room, JsonNode meta) {
        JsonNode game = room.cachedGameState;
        if (game == null || !game.path("pixelSandboxEnabled").asBoolean(false)) return;
        String sessionId = game.path("battlefieldSessionId").asString("");
        if (room.strategicCommandVersion != 1 || meta == null
                || meta.path("strategicCommandVersion").asInt(0) != room.strategicCommandVersion
                || sessionId.isBlank() || !sessionId.equals(meta.path("battlefieldSessionId").asString(""))) {
            throw new IllegalStateException("指挥协议或对局已失效，请更新客户端并重新同步。");
        }
    }

    private static String registerActionRelay(RelayRoom room, String playerId, String clientRequestId) {
        String relayId = "rly_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        if (clientRequestId != null) {
            room.pendingRelays.put(relayId, new PendingRelay(playerId, clientRequestId, System.currentTimeMillis()));
        }
        return relayId;
    }

    /**
     * 房主返回指令执行回执，服务端根据 relayId 转发 action_ack 给原请求玩家。
     */
    public void handleRelayActionAck(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = requireRoom(roomId);
        String relayId = msg.path("relayId").asString("");
        PendingRelay pending;
        WebSocketSession requesterSession = null;

        room.lock.lock();
        try {
            assertHost(room, playerId);
            pending = room.pendingRelays.remove(relayId);
            if (pending != null) {
                requesterSession = room.sessionsByPlayerId.get(pending.playerId());
            }
        } finally {
            room.lock.unlock();
        }

        if (pending != null && requesterSession != null && requesterSession.isOpen()) {
            ObjectNode ack = objectMapper.createObjectNode();
            ack.put("type", "action_ack");
            ack.put("requestId", pending.clientRequestId());
            ack.put("ok", msg.path("ok").asBoolean(true));
            if (msg.hasNonNull("error")) {
                ack.put("error", msg.get("error").asString());
            }
            if (msg.has("playerOperationFeedback")) {
                ack.set("playerOperationFeedback", msg.get("playerOperationFeedback").deepCopy());
            }
            if (msg.path("aiDecisionReceipt").isObject()) {
                ack.set("aiDecisionReceipt", msg.get("aiDecisionReceipt").deepCopy());
            }
            sendJsonAsync(requesterSession, ack);
        }
    }

    /**
     * 玩家自行发起的 AI 推理决策/状态事件转发：
     * 校验发送者是否有权为目标 AI 势力提交决策，再转发给房主注入战局并广播最新状态。
     */
    public boolean relayPlayerAiEvent(String roomId, String playerId, String eventType, JsonNode msg) {
        RelayRoom room = requireRoom(roomId);
        String factionId = msg.path("factionId").asString("");
        String clientRequestId = msg.path("requestId").asString("");
        JsonNode aiMeta = msg.path("aiMeta");
        JsonNode mcpCommandId = aiMeta.path("mcpCommandId");
        boolean waitForHost = "relay_ai_decision".equals(eventType)
                && "mcp".equals(aiMeta.path("source").asString(""))
                && mcpCommandId.isTextual() && !mcpCommandId.asString().isBlank()
                && !clientRequestId.isBlank();
        WebSocketSession hostSession;
        ObjectNode forwardMsg;

        room.lock.lock();
        try {
            if (!"running".equals(room.status)) {
                throw new IllegalStateException("当前战局未在运行中。");
            }
            if (!canRunAiForFactionLocked(room, playerId, factionId)) {
                throw new IllegalStateException("你无权为该 AI 势力提交推理决策。");
            }
            hostSession = room.hostPlayerId != null ? room.sessionsByPlayerId.get(room.hostPlayerId) : null;
            if (hostSession == null || !hostSession.isOpen()) {
                throw new IllegalStateException("房主当前离线。");
            }
            if ("relay_ai_decision".equals(eventType)) checkCommandSession(room, aiMeta);
            if ("relay_ai_decision".equals(eventType) || "relay_ai_failure".equals(eventType)) {
                room.cachedAiLiveProgress.remove(factionId);
            }
            forwardMsg = msg.isObject() ? (ObjectNode) msg.deepCopy() : objectMapper.createObjectNode();
            forwardMsg.put("type", eventType);
            forwardMsg.put("roomId", room.roomId);
            forwardMsg.put("fromPlayerId", playerId);
            forwardMsg.remove("requestId");
            forwardMsg.remove("relayId");
            if (waitForHost) {
                forwardMsg.put("relayId", registerActionRelay(room, playerId, clientRequestId));
            }
        } finally {
            room.lock.unlock();
        }

        sendJsonAsync(hostSession, forwardMsg);
        return waitForHost;
    }

    public void publishMatchFinished(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            assertHost(room, playerId);
            JsonNode report = msg.get("report");
            JsonNode telemetry = msg.get("telemetrySeries");
            JsonNode mergedLadder = msg.get("mergedLadder");
            if (report != null && report.isObject()) {
                store.saveMatchArchive(room.roomId, room.name, report, telemetry);
            }
            if (mergedLadder != null && mergedLadder.isObject()) {
                store.saveModelLadder(mergedLadder);
            } else if (report != null && report.isObject()) {
                store.mergeReportIntoModelLadder(report);
            }
            room.status = "finished";
            room.isPaused = true;
            persistRoomLocked(room);
            lobbyBroadcastJson = wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    public void resetToLobby(String roomId, String playerId) {
        RelayRoom room = requireRoom(roomId);
        String resetJson;
        String lobbyJson;
        room.lock.lock();
        try {
            assertHost(room, playerId);
            room.status = "lobby";
            room.isPaused = false;
            room.simulationDay = 0;
            room.cachedGameState = null;
            room.cachedCampaignMap = null;
            room.cachedTelemetrySeries = objectMapper.createArrayNode();
            room.cachedAiLiveProgress.clear();
            room.pendingRelays.clear();
            room.deltaHistory.clear();
            room.checkpointVersion = 0L;
            room.stateVersion += 1;
            for (PlayerSeat seat : room.players.values()) {
                seat.isReady = seat.id.equals(room.hostPlayerId);
                seat.lastSyncedVersion = 0L;
            }
            persistRoomLocked(room);

            ObjectNode lobbyDto = room.toLobbyDto(objectMapper);
            ObjectNode resetMsg = objectMapper.createObjectNode();
            resetMsg.put("type", "game_reset_to_lobby");
            resetMsg.put("roomId", room.roomId);
            resetMsg.set("lobby", lobbyDto);
            resetJson = objectMapper.writeValueAsString(resetMsg);
            lobbyJson = wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        broadcastRawAsync(room, resetJson, null);
        broadcastRawAsync(room, lobbyJson, null);
    }

    public void setAiControlSwitch(String roomId, String playerId, String key, boolean enabled) {
        RelayRoom room = requireRoom(roomId);
        if (!AI_CONTROL_KEYS.contains(key)) {
            throw new IllegalArgumentException("未知的 AI 开关：" + key);
        }
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            assertHost(room, playerId);
            room.aiControls.put(key, enabled);
            persistRoomLocked(room);
            lobbyBroadcastJson = wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    public void addChatMessage(String roomId, String playerId, String text) {
        RelayRoom room = requireRoom(roomId);
        String clean = text == null ? "" : truncate(text.trim(), 320);
        if (clean.isEmpty()) return;
        String broadcastJson;
        room.lock.lock();
        try {
            PlayerSeat seat = requireSeat(room, playerId);
            ObjectNode faction = seat.factionId != null ? room.factionsConfig.get(seat.factionId) : null;
            ObjectNode msg = objectMapper.createObjectNode();
            msg.put("id", "msg_" + System.currentTimeMillis() + "_" + CryptoUtils.randomHex(3));
            msg.put("playerId", seat.id);
            msg.put("playerName", seat.name);
            if (seat.factionId != null) msg.put("factionId", seat.factionId);
            else msg.putNull("factionId");
            if (faction != null && faction.hasNonNull("name")) msg.put("factionName", faction.get("name").asString());
            else msg.putNull("factionName");
            msg.put("color", faction != null && faction.hasNonNull("color") ? faction.get("color").asString() : "#38bdf8");
            msg.put("isHost", seat.id.equals(room.hostPlayerId));
            msg.put("text", clean);
            msg.put("sentAtIso", Instant.now().toString());

            room.chatMessages.add(msg);
            if (room.chatMessages.size() > MAX_CHAT_HISTORY) {
                room.chatMessages.remove(0);
            }
            ObjectNode envelope = objectMapper.createObjectNode();
            envelope.put("type", "chat_message");
            envelope.put("roomId", room.roomId);
            envelope.set("message", msg);
            broadcastJson = objectMapper.writeValueAsString(envelope);
        } finally {
            room.lock.unlock();
        }
        broadcastRawAsync(room, broadcastJson, null);
    }

    public void sendFullSyncToPlayer(String roomId, String playerId) {
        stateRelay.sendFullSyncToPlayer(roomId, playerId);
    }


    boolean canRunAiForFactionLocked(RelayRoom room, String playerId, String factionId) {
        if (factionId == null || factionId.isBlank()) return false;
        ObjectNode fCfg = room.factionsConfig.get(factionId);
        if (fCfg == null) return false;
        boolean isHumanClaimed = room.players.values().stream().anyMatch(p -> factionId.equals(p.factionId));
        if (isHumanClaimed) return false;
        String aiOwner = fCfg.path("aiOwnerPlayerId").asString("");
        if (!aiOwner.isBlank()) {
            return playerId.equals(aiOwner);
        }
        return playerId.equals(room.hostPlayerId);
    }


    void broadcastRawAsync(RelayRoom room, String encodedJson, String excludePlayerId) {
        TextMessage message = new TextMessage(encodedJson);
        for (Map.Entry<String, WebSocketSession> entry : room.sessionsByPlayerId.entrySet()) {
            if (excludePlayerId != null && excludePlayerId.equals(entry.getKey())) {
                continue;
            }
            WebSocketSession session = entry.getValue();
            if (session != null && session.isOpen()) {
                virtualRelayExecutor.execute(() -> sendTextSafe(session, message));
            }
        }
    }

    public void sendJsonAsync(WebSocketSession session, ObjectNode payload) {
        if (session == null || !session.isOpen()) return;
        String encoded = objectMapper.writeValueAsString(payload);
        TextMessage message = new TextMessage(encoded);
        virtualRelayExecutor.execute(() -> sendTextSafe(session, message));
    }

    void sendMessageAsync(WebSocketSession session, TextMessage message) {
        virtualRelayExecutor.execute(() -> sendTextSafe(session, message));
    }

    private void sendTextSafe(WebSocketSession session, TextMessage message) {
        try {
            if (session.isOpen()) session.sendMessage(message);
        } catch (Exception ignored) {
        }
    }

    void closeQuietly(WebSocketSession session, CloseStatus status) {
        virtualRelayExecutor.execute(() -> {
            try {
                if (session.isOpen()) session.close(status);
            } catch (Exception ignored) {
            }
        });
    }

    String wrapLobbyMessage(RelayRoom room) {
        ObjectNode msg = objectMapper.createObjectNode();
        msg.put("type", "lobby_state");
        msg.set("lobby", room.toLobbyDto(objectMapper));
        return objectMapper.writeValueAsString(msg);
    }

    void persistRoomLocked(RelayRoom room) {
        room.updatedAt = Instant.now().toString();
        SqlitePersistenceStore.RoomRecord record = room.toPersistenceRecord(objectMapper);
        if (shuttingDown) {
            store.saveRoom(record);
            return;
        }
        // 在锁内仅抓取轻量不可变快照，将耗时的 SQLite 写盘异步卸载到串行持久化线程，彻底消除房锁争用
        persistenceExecutor.execute(() -> {
            try {
                store.saveRoom(record);
            } catch (Exception e) {
                log.warn("[RoomRelayService] Async SQLite persistence failed for room {}: {}", record.roomId(), e.getMessage());
            }
        });
    }

    RelayRoom lookupRoomById(String roomId) {
        return roomsById.get(roomId);
    }

    RelayRoom requireRoom(String roomId) {
        RelayRoom room = roomsById.get(roomId);
        if (room == null) throw new IllegalArgumentException("房间已关闭。");
        return room;
    }

    PlayerSeat requireSeat(RelayRoom room, String playerId) {
        PlayerSeat seat = room.players.get(playerId);
        if (seat == null) throw new IllegalStateException("玩家不在房间内。");
        return seat;
    }

    void assertHost(RelayRoom room, String playerId) {
        if (!playerId.equals(room.hostPlayerId)) {
            throw new IllegalStateException("仅房主可执行该操作。");
        }
    }

    private String generateUniqueCode() {
        for (int i = 0; i < 16; i++) {
            String code = "SH-" + CryptoUtils.randomHex(2).toUpperCase(Locale.ROOT);
            if (!roomIdByCode.containsKey(code)) return code;
        }
        return "SH-" + Long.toString(System.currentTimeMillis(), 36).toUpperCase(Locale.ROOT).substring(0, 4);
    }

    @Scheduled(fixedDelay = 600_000L)
    public void cleanupStaleRooms() {
        long now = System.currentTimeMillis();
        for (RelayRoom room : List.copyOf(roomsById.values())) {
            room.pendingRelays.entrySet().removeIf(e -> now - e.getValue().createdAtMs() > 30_000L);
            if (room.getConnectedCount() > 0) continue;
            long updatedMs = parseInstantMs(room.updatedAt);
            if ("lobby".equals(room.status) && now - updatedMs > EMPTY_LOBBY_TTL_MS) {
                roomsById.remove(room.roomId);
                roomIdByCode.remove(room.roomCode.toUpperCase(Locale.ROOT));
                store.deleteRoom(room.roomId);
            }
        }
    }

    @PreDestroy
    public void shutdown() {
        shuttingDown = true;
        persistenceExecutor.shutdown();
        try {
            persistenceExecutor.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        for (RelayRoom room : roomsById.values()) {
            room.lock.lock();
            try {
                room.updatedAt = Instant.now().toString();
                store.saveRoom(room.toPersistenceRecord(objectMapper));
            } finally {
                room.lock.unlock();
            }
        }
    }

    private static long parseInstantMs(String iso) {
        try { return Instant.parse(iso).toEpochMilli(); } catch (Exception e) { return 0L; }
    }

    static String nonBlank(String raw, String fallback) {
        return (raw == null || raw.isBlank()) ? fallback : raw.trim();
    }

    static String truncate(String s, int maxLen) {
        return s.length() <= maxLen ? s : s.substring(0, maxLen);
    }

    static int clamp(int val, int min, int max) {
        return Math.max(min, Math.min(max, val));
    }

    public record PendingRelay(String playerId, String clientRequestId, long createdAtMs) {
    }

    public record DeltaFrame(long version, long baseVersion, boolean isPaused, int simulationDay, JsonNode delta) {
    }


    public static final class PlayerSeat {
        public final String id;
        public String name;
        public String tokenHash;
        public String factionId;
        public boolean isReady;
        public String status = "idle";
        public boolean connected;
        public long lastSyncedVersion = 0L;
        public String joinedAt;
        public String lastSeenAt;

        public PlayerSeat(String id, String name, String tokenHash) {
            this.id = id;
            this.name = name;
            this.tokenHash = tokenHash;
            String now = Instant.now().toString();
            this.joinedAt = now;
            this.lastSeenAt = now;
        }
    }

    public static final class RelayRoom {
        public final ReentrantLock lock = new ReentrantLock();
        public final String roomId;
        public final String roomCode;
        public String name;
        public boolean isPublic;
        public String passwordHash;
        public int maxPlayers;
        public int factionCount;
        public String status;
        public String hostPlayerId;
        public final String createdAt;
        public String updatedAt;

        public final Map<String, ObjectNode> factionsConfig = new LinkedHashMap<>();
        public ObjectNode startLocationConfig;
        public ObjectNode aiControls;
        public final Map<String, PlayerSeat> players = new LinkedHashMap<>();
        public final ConcurrentHashMap<String, WebSocketSession> sessionsByPlayerId = new ConcurrentHashMap<>();
        public final ConcurrentHashMap<String, PendingRelay> pendingRelays = new ConcurrentHashMap<>();
        public final List<ObjectNode> chatMessages = new ArrayList<>();

        public JsonNode cachedGameState;
        public JsonNode cachedCampaignMap;
        public JsonNode cachedTelemetrySeries;
        public final ConcurrentHashMap<String, JsonNode> cachedAiLiveProgress = new ConcurrentHashMap<>();
        public final ArrayDeque<DeltaFrame> deltaHistory = new ArrayDeque<>();
        public long checkpointVersion;
        public long stateVersion;
        public int simulationDay;
        public int strategicCommandVersion;
        public boolean isPaused;
        public long lastCheckpointWallMs = 0L;

        private RelayRoom(String roomId, String roomCode, String name, boolean isPublic, String passwordHash,
                          int maxPlayers, int factionCount, String status, String createdAt) {
            this.roomId = roomId;
            this.roomCode = roomCode;
            this.name = name;
            this.isPublic = isPublic;
            this.passwordHash = passwordHash;
            this.maxPlayers = maxPlayers;
            this.factionCount = factionCount;
            this.status = status;
            this.createdAt = createdAt;
            this.updatedAt = createdAt;
        }

        public int getConnectedCount() {
            int count = 0;
            for (WebSocketSession session : sessionsByPlayerId.values()) {
                if (session != null && session.isOpen()) count++;
            }
            return count;
        }

        public static ObjectNode defaultFactionConfig(int index, ObjectMapper mapper) {
            ObjectNode cfg = mapper.createObjectNode();
            cfg.put("name", "Faction " + (index + 1));
            cfg.put("color", FACTION_PALETTE.get(index % FACTION_PALETTE.size()));
            cfg.put("isHuman", false);
            cfg.put("commanderName", COMMANDER_NAMES.get(index % COMMANDER_NAMES.size()));
            cfg.put("supplementalStrategy", "");
            cfg.put("llmEnabled", false);
            cfg.putNull("aiOwnerPlayerId");
            return cfg;
        }

        public static RelayRoom createNew(String roomId, String roomCode, String name, boolean isPublic,
                                          String passwordHash, int maxPlayers, int factionCount,
                                          JsonNode startCfg, JsonNode aiCtrl, ObjectMapper mapper) {
            RelayRoom r = new RelayRoom(roomId, roomCode, name, isPublic, passwordHash, maxPlayers, factionCount, "lobby", Instant.now().toString());
            for (int i = 0; i < factionCount; i++) {
                r.factionsConfig.put("faction_" + (i + 1), defaultFactionConfig(i, mapper));
            }
            ObjectNode start = mapper.createObjectNode();
            start.put("startMode", "PROCEDURAL_CAMPAIGN");
            start.put("useStrategicBoard", true);
            start.put("regionCount", DEFAULT_CAMPAIGN_REGION_COUNT);
            start.put("archetype", "continental");
            if (startCfg != null && startCfg.isObject()) {
                startCfg.properties().forEach(e -> start.set(e.getKey(), e.getValue().deepCopy()));
            }
            r.startLocationConfig = start;

            ObjectNode controls = mapper.createObjectNode();
            controls.put("worldEvolutionEnabled", true);
            controls.put("localFactionPlannerEnabled", true);
            controls.put("llmStrategyEnabled", true);
            if (aiCtrl != null && aiCtrl.isObject()) {
                aiCtrl.properties().forEach(e -> {
                    if (AI_CONTROL_KEYS.contains(e.getKey())) controls.put(e.getKey(), e.getValue().asBoolean(true));
                });
            }
            r.aiControls = controls;
            r.cachedTelemetrySeries = mapper.createArrayNode();
            return r;
        }

        public static RelayRoom fromPersistence(SqlitePersistenceStore.RoomRecord rec, ObjectMapper mapper) {
            JsonNode lobby = rec.lobby() != null ? rec.lobby() : mapper.createObjectNode();
            int fCount = Math.max(2, Math.min(8, lobby.path("factionCount").asInt(4)));
            RelayRoom r = new RelayRoom(
                    rec.roomId(), rec.roomCode(), rec.name(), rec.isPublic(), rec.passwordHash(),
                    rec.maxPlayers(), fCount, rec.status(), rec.createdAt()
            );
            r.hostPlayerId = rec.hostPlayerId();
            r.strategicCommandVersion = lobby.path("strategicCommandVersion").asInt(0);
            r.updatedAt = rec.updatedAt();

            JsonNode fCfgNode = lobby.get("factionsConfig");
            for (int i = 0; i < fCount; i++) {
                String fid = "faction_" + (i + 1);
                if (fCfgNode != null && fCfgNode.has(fid) && fCfgNode.get(fid).isObject()) {
                    r.factionsConfig.put(fid, (ObjectNode) fCfgNode.get(fid).deepCopy());
                } else {
                    r.factionsConfig.put(fid, defaultFactionConfig(i, mapper));
                }
            }
            r.startLocationConfig = lobby.has("startLocationConfig") && lobby.get("startLocationConfig").isObject()
                    ? (ObjectNode) lobby.get("startLocationConfig").deepCopy()
                    : mapper.createObjectNode().put("startMode", "PROCEDURAL_CAMPAIGN").put("useStrategicBoard", true)
                            .put("regionCount", DEFAULT_CAMPAIGN_REGION_COUNT).put("archetype", "continental");
            r.aiControls = lobby.has("aiControls") && lobby.get("aiControls").isObject()
                    ? (ObjectNode) lobby.get("aiControls").deepCopy()
                    : mapper.createObjectNode().put("worldEvolutionEnabled", true).put("localFactionPlannerEnabled", true).put("llmStrategyEnabled", true);

            JsonNode playersNode = lobby.get("players");
            if (playersNode != null && playersNode.isArray()) {
                for (JsonNode p : playersNode) {
                    String pid = p.path("id").asString("");
                    if (pid.isEmpty()) continue;
                    PlayerSeat seat = new PlayerSeat(pid, p.path("name").asString("Player"), p.path("tokenHash").asString(null));
                    seat.factionId = p.hasNonNull("factionId") ? p.get("factionId").asString() : null;
                    seat.isReady = p.path("isReady").asBoolean(false);
                    seat.status = p.path("status").asString("idle");
                    seat.connected = false;
                    r.players.put(pid, seat);
                }
            }
            if (rec.chatMessages() != null && rec.chatMessages().isArray()) {
                for (JsonNode msg : rec.chatMessages()) {
                    if (msg.isObject()) r.chatMessages.add((ObjectNode) msg.deepCopy());
                }
            }
            r.cachedGameState = rec.gameState();
            if (r.cachedGameState != null && r.cachedGameState.has("campaignMap")) {
                r.cachedCampaignMap = r.cachedGameState.get("campaignMap").deepCopy();
            }
            r.cachedTelemetrySeries = rec.telemetrySeries() != null ? rec.telemetrySeries() : mapper.createArrayNode();
            if (r.cachedGameState != null) {
                r.stateVersion = 1;
                r.checkpointVersion = 1;
                r.simulationDay = r.cachedGameState.path("turn").path("number").asInt(1);
                r.isPaused = r.cachedGameState.path("isPaused").asBoolean(false);
            }
            return r;
        }

        public ObjectNode toSummaryDto(ObjectMapper mapper) {
            ObjectNode dto = mapper.createObjectNode();
            dto.put("roomId", roomId);
            dto.put("roomCode", roomCode);
            dto.put("roomName", name);
            dto.put("isPublic", isPublic);
            dto.put("hasPassword", passwordHash != null && !passwordHash.isBlank());
            dto.put("status", status);
            dto.put("maxPlayers", maxPlayers);
            dto.put("currentPlayerCount", players.size());
            dto.put("connectedPlayerCount", getConnectedCount());
            dto.put("factionCount", factionCount);
            dto.put("startMode", startLocationConfig.path("startMode").asString("PROCEDURAL_CAMPAIGN"));
            dto.put("mapScope", startLocationConfig.path("mapScope").asString("WORLD"));
            dto.put("mapCountryName", startLocationConfig.path("mapCountryName").asString(""));
            dto.put("regionCount", startLocationConfig.path("regionCount").asInt(DEFAULT_CAMPAIGN_REGION_COUNT));
            dto.put("archetype", startLocationConfig.path("archetype").asString("continental"));
            dto.put("simulationDay", simulationDay);
            dto.put("strategicCommandVersion", strategicCommandVersion);
            dto.put("isPaused", isPaused);
            PlayerSeat host = hostPlayerId != null ? players.get(hostPlayerId) : null;
            dto.put("hostPlayerName", host != null ? host.name : "");
            dto.put("createdAt", createdAt);
            dto.put("updatedAt", updatedAt);
            return dto;
        }

        public ObjectNode toLobbyDto(ObjectMapper mapper) {
            ObjectNode dto = mapper.createObjectNode();
            dto.put("strategicCommandVersion", strategicCommandVersion);
            dto.put("roomId", roomId);
            dto.put("roomCode", roomCode);
            dto.put("roomName", name);
            dto.put("isPublic", isPublic);
            dto.put("hasPassword", passwordHash != null && !passwordHash.isBlank());
            dto.put("status", status);
            dto.put("maxPlayers", maxPlayers);
            if (hostPlayerId != null) dto.put("hostPlayerId", hostPlayerId);
            else dto.putNull("hostPlayerId");
            dto.put("factionCount", factionCount);
            dto.put("hasServerDefaultKey", false);

            ArrayNode playersArr = mapper.createArrayNode();
            for (PlayerSeat p : players.values()) {
                ObjectNode pn = mapper.createObjectNode();
                pn.put("id", p.id);
                pn.put("name", p.name);
                if (p.factionId != null) pn.put("factionId", p.factionId);
                else pn.putNull("factionId");
                pn.put("isReady", p.isReady);
                pn.put("status", p.status);
                pn.put("connected", p.connected);
                pn.put("isHost", p.id.equals(hostPlayerId));
                playersArr.add(pn);
            }
            dto.set("players", playersArr);

            ObjectNode factionsNode = mapper.createObjectNode();
            factionsConfig.forEach((fid, cfg) -> factionsNode.set(fid, cfg.deepCopy()));
            dto.set("factionsConfig", factionsNode);
            dto.set("startLocationConfig", startLocationConfig.deepCopy());
            dto.set("aiControls", aiControls.deepCopy());
            return dto;
        }

        public SqlitePersistenceStore.RoomRecord toPersistenceRecord(ObjectMapper mapper) {
            ObjectNode lobby = mapper.createObjectNode();
            lobby.put("factionCount", factionCount);
            ObjectNode fMap = mapper.createObjectNode();
            factionsConfig.forEach((k, v) -> fMap.set(k, v.deepCopy()));
            lobby.set("factionsConfig", fMap);
            lobby.set("startLocationConfig", startLocationConfig.deepCopy());
            lobby.set("aiControls", aiControls.deepCopy());

            ArrayNode playersArr = mapper.createArrayNode();
            for (PlayerSeat p : players.values()) {
                ObjectNode pn = mapper.createObjectNode();
                pn.put("id", p.id);
                pn.put("name", p.name);
                pn.put("tokenHash", p.tokenHash);
                if (p.factionId != null) pn.put("factionId", p.factionId);
                else pn.putNull("factionId");
                pn.put("isReady", p.isReady);
                pn.put("status", p.status);
                pn.put("joinedAt", p.joinedAt);
                pn.put("lastSeenAt", p.lastSeenAt);
                playersArr.add(pn);
            }
            lobby.set("players", playersArr);

            ArrayNode chatArr = mapper.createArrayNode();
            chatMessages.forEach(chatArr::add);

            return new SqlitePersistenceStore.RoomRecord(
                    roomId, roomCode, name, isPublic, passwordHash, status, maxPlayers, hostPlayerId,
                    lobby, mapper.createObjectNode(), cachedGameState, cachedTelemetrySeries, chatArr, createdAt, updatedAt
            );
        }
    }
}
