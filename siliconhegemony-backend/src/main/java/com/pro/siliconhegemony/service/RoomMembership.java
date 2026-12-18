package com.pro.siliconhegemony.service;

import com.pro.siliconhegemony.security.CryptoUtils;
import com.pro.siliconhegemony.service.RoomRelayService.PlayerSeat;
import com.pro.siliconhegemony.service.RoomRelayService.RelayRoom;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;
import static com.pro.siliconhegemony.service.RoomRelayService.AI_CONTROL_KEYS;
import static com.pro.siliconhegemony.service.RoomRelayService.clamp;
import static com.pro.siliconhegemony.service.RoomRelayService.nonBlank;
import static com.pro.siliconhegemony.service.RoomRelayService.truncate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

final class RoomMembership {
    private final RoomRelayService rooms;
    private final ObjectMapper objectMapper;
    private final RoomStateRelay stateRelay;

    RoomMembership(RoomRelayService rooms, ObjectMapper objectMapper, RoomStateRelay stateRelay) {
        this.rooms = rooms;
        this.objectMapper = objectMapper;
        this.stateRelay = stateRelay;
    }

    ObjectNode joinRoom(String idOrCode, String playerId, String playerToken, String playerName, String password,
                        long lastStateVersion, WebSocketSession session, int strategicCommandVersion) {
        RelayRoom room = rooms.findRoom(idOrCode);
        if (room == null) {
            throw new IllegalArgumentException("房间不存在或邀请码无效。");
        }
        if (room.strategicCommandVersion > 0 && room.strategicCommandVersion != strategicCommandVersion) {
            throw new IllegalArgumentException("该房间需要新版战略指挥协议，请更新客户端后重新加入。");
        }
        return joinPlayerInternal(room, playerId, playerToken, playerName, password, Math.max(0L, lastStateVersion), session);
    }

    ObjectNode joinPlayerInternal(RelayRoom room, String playerId, String playerToken, String playerName, String password, long clientLastStateVersion, WebSocketSession session) {
        String tokenHash = CryptoUtils.sha256Hex(playerToken);
        ObjectNode joinedPayload;
        ObjectNode chatHistoryPayload = null;
        ObjectNode telemetryPayload = null;
        ObjectNode stateCatchupPayload = null;
        String lobbyBroadcastJson;

        room.lock.lock();
        try {
            PlayerSeat seat = room.players.get(playerId);
            if (seat != null) {
                if (seat.tokenHash != null && !seat.tokenHash.equals(tokenHash)) {
                    throw new IllegalArgumentException("玩家身份令牌校验失败，无法顶替已有席位。");
                }
                if (playerName != null && !playerName.isBlank()) {
                    seat.name = truncate(playerName.trim(), 28);
                }
                seat.tokenHash = tokenHash;
                seat.connected = session != null;
                seat.lastSeenAt = Instant.now().toString();
            } else {
                if (room.passwordHash != null && !CryptoUtils.verifyPassword(password, room.passwordHash)) {
                    throw new IllegalArgumentException("房间密码错误。");
                }
                if (room.players.size() >= room.maxPlayers) {
                    throw new IllegalArgumentException("房间人数已满。");
                }
                String cleanName = truncate(nonBlank(playerName, "指挥官-" + playerId.substring(Math.max(0, playerId.length() - 4))), 28);
                seat = new PlayerSeat(playerId, cleanName, tokenHash);
                seat.connected = session != null;
                room.players.put(playerId, seat);
                if (room.hostPlayerId == null) {
                    room.hostPlayerId = playerId;
                    if ("lobby".equals(room.status) && room.factionsConfig.containsKey("faction_1")) {
                        seat.factionId = "faction_1";
                        seat.isReady = true;
                    }
                }
            }

            if (session != null) {
                WebSocketSession previous = room.sessionsByPlayerId.put(playerId, session);
                if (previous != null && previous != session && previous.isOpen()) {
                    rooms.closeQuietly(previous, new CloseStatus(4001, "Reconnected from another session"));
                }
            }

            rooms.persistRoomLocked(room);
            ObjectNode lobbyDto = room.toLobbyDto(objectMapper);

            joinedPayload = objectMapper.createObjectNode();
            joinedPayload.put("type", "room_joined");
            joinedPayload.put("roomId", room.roomId);
            joinedPayload.put("roomCode", room.roomCode);
            joinedPayload.put("myPlayerId", playerId);
            if (seat.factionId != null) {
                joinedPayload.put("myFactionId", seat.factionId);
            } else {
                joinedPayload.putNull("myFactionId");
            }
            joinedPayload.put("isHost", playerId.equals(room.hostPlayerId));
            joinedPayload.put("stateVersion", room.stateVersion);
            joinedPayload.set("lobby", lobbyDto);

            if (session != null) {
                chatHistoryPayload = objectMapper.createObjectNode();
                chatHistoryPayload.put("type", "chat_history");
                chatHistoryPayload.put("roomId", room.roomId);
                ArrayNode msgs = objectMapper.createArrayNode();
                room.chatMessages.forEach(msgs::add);
                chatHistoryPayload.set("messages", msgs);

                if (room.cachedTelemetrySeries != null && room.cachedTelemetrySeries.isArray() && !room.cachedTelemetrySeries.isEmpty()) {
                    telemetryPayload = objectMapper.createObjectNode();
                    telemetryPayload.put("type", "telemetry_sync");
                    telemetryPayload.put("roomId", room.roomId);
                    telemetryPayload.set("telemetrySeries", room.cachedTelemetrySeries.deepCopy());
                }

                if (room.cachedGameState != null && !"lobby".equals(room.status)) {
                    stateCatchupPayload = stateRelay.buildCatchupPayloadLocked(room, clientLastStateVersion);
                    seat.lastSyncedVersion = room.stateVersion;
                }
            }

            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }

        if (session != null) {
            rooms.sendJsonAsync(session, joinedPayload);
            if (chatHistoryPayload != null) rooms.sendJsonAsync(session, chatHistoryPayload);
            if (telemetryPayload != null) rooms.sendJsonAsync(session, telemetryPayload);
            if (stateCatchupPayload != null) rooms.sendJsonAsync(session, stateCatchupPayload);
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
        return joinedPayload;
    }

    void handleDisconnect(String roomId, String playerId, WebSocketSession closingSession) {
        RelayRoom room = rooms.lookupRoomById(roomId);
        if (room == null) return;
        String lobbyBroadcastJson = null;
        String pauseNoticeJson = null;

        room.lock.lock();
        try {
            WebSocketSession current = room.sessionsByPlayerId.get(playerId);
            if (closingSession != null && current != null && current != closingSession) {
                return;
            }
            room.sessionsByPlayerId.remove(playerId);
            PlayerSeat seat = room.players.get(playerId);
            if (seat != null) {
                seat.connected = false;
                seat.lastSeenAt = Instant.now().toString();
                // 房主断线时暂停缓存状态并通知房间，等待房主重连恢复
                if (playerId.equals(room.hostPlayerId) && "running".equals(room.status)) {
                    room.isPaused = true;
                    if (room.cachedGameState != null && room.cachedGameState.isObject()) {
                        ((ObjectNode) room.cachedGameState).put("isPaused", true);
                    }
                    ObjectNode pauseEvt = objectMapper.createObjectNode();
                    pauseEvt.put("type", "host_connection_status");
                    pauseEvt.put("roomId", room.roomId);
                    pauseEvt.put("hostConnected", false);
                    pauseEvt.put("isPaused", true);
                    pauseNoticeJson = objectMapper.writeValueAsString(pauseEvt);
                }
                rooms.persistRoomLocked(room);
                lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
            }
        } finally {
            room.lock.unlock();
        }
        if (pauseNoticeJson != null) rooms.broadcastRawAsync(room, pauseNoticeJson, null);
        if (lobbyBroadcastJson != null) rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void leaveRoom(String roomId, String playerId) {
        RelayRoom room = rooms.lookupRoomById(roomId);
        if (room == null) return;
        String lobbyBroadcastJson;
        WebSocketSession newHostSession = null;
        ObjectNode newHostFullSync = null;

        room.lock.lock();
        try {
            room.sessionsByPlayerId.remove(playerId);
            PlayerSeat removed = room.players.get(playerId);
            if (removed == null) return;
            if ("lobby".equals(room.status)) {
                room.players.remove(playerId);
                room.factionsConfig.values().forEach(cfg -> {
                    if (playerId.equals(cfg.path("aiOwnerPlayerId").asString(""))) {
                        cfg.putNull("aiOwnerPlayerId");
                    }
                });
            } else {
                removed.connected = false;
                removed.lastSeenAt = Instant.now().toString();
            }
            if (playerId.equals(room.hostPlayerId)) {
                PlayerSeat next = room.players.values().stream()
                        .filter(p -> p.connected && !p.id.equals(playerId))
                        .findFirst()
                        .orElseGet(() -> room.players.values().stream()
                                .filter(p -> !p.id.equals(playerId))
                                .findFirst()
                                .orElse(null));
                room.hostPlayerId = next != null ? next.id : null;
                if (next != null && "running".equals(room.status) && room.cachedGameState != null) {
                    newHostSession = room.sessionsByPlayerId.get(next.id);
                    newHostFullSync = stateRelay.buildFullSyncPayloadLocked(room);
                }
            }
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
        if (newHostSession != null && newHostFullSync != null) {
            rooms.sendJsonAsync(newHostSession, newHostFullSync);
        }
    }

    void claimFaction(String roomId, String playerId, String factionId) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            if (!"lobby".equals(room.status)) {
                throw new IllegalStateException("对局已开始，无法在大厅切换势力。");
            }
            PlayerSeat seat = rooms.requireSeat(room, playerId);
            if (factionId == null || factionId.isBlank()) {
                seat.factionId = null;
            } else {
                ObjectNode fCfg = room.factionsConfig.get(factionId);
                if (fCfg == null) {
                    throw new IllegalArgumentException("目标势力不存在: " + factionId);
                }
                for (PlayerSeat other : room.players.values()) {
                    if (!other.id.equals(playerId) && factionId.equals(other.factionId)) {
                        throw new IllegalStateException("该势力已被其他玩家认领。");
                    }
                }
                seat.factionId = factionId;
                fCfg.putNull("aiOwnerPlayerId");
            }
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void claimAiRunner(String roomId, String playerId, String factionId, boolean bind) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            rooms.requireSeat(room, playerId);
            ObjectNode fCfg = room.factionsConfig.get(factionId);
            if (fCfg == null) {
                throw new IllegalArgumentException("目标势力不存在: " + factionId);
            }
            boolean isHumanClaimed = room.players.values().stream().anyMatch(p -> factionId.equals(p.factionId));
            if (isHumanClaimed) {
                throw new IllegalStateException("该势力由人类玩家直接指挥，无需托管 AI。");
            }
            if (bind) {
                fCfg.put("aiOwnerPlayerId", playerId);
            } else {
                String currentOwner = fCfg.path("aiOwnerPlayerId").asString("");
                if (playerId.equals(currentOwner) || playerId.equals(room.hostPlayerId)) {
                    fCfg.putNull("aiOwnerPlayerId");
                }
            }
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void setReady(String roomId, String playerId, boolean isReady) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            PlayerSeat seat = rooms.requireSeat(room, playerId);
            seat.isReady = isReady;
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void setPlayerStatus(String roomId, String playerId, String status) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            PlayerSeat seat = rooms.requireSeat(room, playerId);
            seat.status = truncate(nonBlank(status, "idle"), 32);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void updateFactionConfig(String roomId, String playerId, String factionId, JsonNode patchNode) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            if (!"lobby".equals(room.status)) {
                throw new IllegalStateException("仅在大厅阶段可修改势力配置。");
            }
            PlayerSeat seat = rooms.requireSeat(room, playerId);
            ObjectNode existing = room.factionsConfig.get(factionId);
            if (existing == null) {
                throw new IllegalArgumentException("势力不存在。");
            }
            boolean isHost = playerId.equals(room.hostPlayerId);
            boolean isAiOwner = playerId.equals(existing.path("aiOwnerPlayerId").asString(""));
            if (!isHost && !factionId.equals(seat.factionId) && !isAiOwner) {
                throw new IllegalStateException("无权修改其他势力的配置。");
            }
            if (patchNode != null && patchNode.isObject()) {
                ObjectNode next = existing.deepCopy();
                patchNode.properties().forEach(entry -> {
                    String k = entry.getKey();
                    // 严禁把任何玩家 API Key 上传/同步到服务端或其他玩家
                    if ("apiKey".equals(k) || "gatewayClientKey".equals(k) || "hasCustomApiKey".equals(k)) {
                        return;
                    }
                    next.set(k, entry.getValue().deepCopy());
                });
                room.factionsConfig.put(factionId, next);
            }
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }

    void updateRoomSettings(String roomId, String playerId, JsonNode settings) {
        RelayRoom room = rooms.requireRoom(roomId);
        String lobbyBroadcastJson;
        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            if (!"lobby".equals(room.status)) {
                throw new IllegalStateException("仅在大厅阶段可修改房间与地图设置。");
            }
            if (settings != null && settings.isObject()) {
                if (settings.hasNonNull("name")) {
                    String nextName = settings.get("name").asString("").trim();
                    if (!nextName.isEmpty()) room.name = truncate(nextName, 48);
                }
                if (settings.has("isPublic")) {
                    room.isPublic = settings.get("isPublic").asBoolean(true);
                }
                if (settings.has("maxPlayers")) {
                    room.maxPlayers = clamp(settings.get("maxPlayers").asInt(room.maxPlayers), Math.max(2, room.players.size()), 8);
                }
                if (settings.has("factionCount")) {
                    int nextCount = clamp(settings.get("factionCount").asInt(room.factionCount), 2, 8);
                    room.factionCount = nextCount;
                    Map<String, ObjectNode> nextMap = new LinkedHashMap<>();
                    for (int i = 0; i < nextCount; i++) {
                        String fid = "faction_" + (i + 1);
                        nextMap.put(fid, room.factionsConfig.getOrDefault(fid, RelayRoom.defaultFactionConfig(i, objectMapper)));
                    }
                    room.factionsConfig.clear();
                    room.factionsConfig.putAll(nextMap);
                    for (PlayerSeat seat : room.players.values()) {
                        if (seat.factionId != null && !room.factionsConfig.containsKey(seat.factionId)) {
                            seat.factionId = null;
                        }
                    }
                }
                if (settings.has("startLocationConfig") && settings.get("startLocationConfig").isObject()) {
                    settings.get("startLocationConfig").properties()
                            .forEach(e -> room.startLocationConfig.set(e.getKey(), e.getValue().deepCopy()));
                }
                if (settings.has("aiControls") && settings.get("aiControls").isObject()) {
                    settings.get("aiControls").properties().forEach(e -> {
                        if (AI_CONTROL_KEYS.contains(e.getKey())) {
                            room.aiControls.put(e.getKey(), e.getValue().asBoolean(true));
                        }
                    });
                }
            }
            rooms.persistRoomLocked(room);
            lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
    }
}
