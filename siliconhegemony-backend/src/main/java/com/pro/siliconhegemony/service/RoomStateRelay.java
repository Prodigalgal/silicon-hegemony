package com.pro.siliconhegemony.service;

import com.pro.siliconhegemony.service.RoomRelayService.DeltaFrame;
import com.pro.siliconhegemony.service.RoomRelayService.PlayerSeat;
import com.pro.siliconhegemony.service.RoomRelayService.RelayRoom;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import static com.pro.siliconhegemony.service.RoomRelayService.DELTA_HISTORY_LIMIT;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class RoomStateRelay {
    private static final long CHECKPOINT_INTERVAL_MS = 30_000L;

    private final RoomRelayService rooms;
    private final ObjectMapper objectMapper;

    RoomStateRelay(RoomRelayService rooms, ObjectMapper objectMapper) {
        this.rooms = rooms;
        this.objectMapper = objectMapper;
    }

    /**
     * 房主发布完整初始/重置状态快照：重置增量环形缓冲区的基线并下发给其他在线玩家。
     */
    void publishFullState(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = rooms.requireRoom(roomId);
        String fullSyncJson;
        String lobbyBroadcastJson = null;

        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            JsonNode game = msg.get("game");
            if (game == null || !game.isObject()) {
                throw new IllegalArgumentException("缺少有效的 game 状态对象。");
            }
            if (game.path("pixelSandboxEnabled").asBoolean(false)
                    && (room.strategicCommandVersion != 1 || game.path("strategicCommandVersion").asInt(0) != room.strategicCommandVersion)) {
                throw new IllegalArgumentException("房主的沙盘指挥协议与房间不兼容。");
            }
            if ("lobby".equals(room.status)) {
                List<String> unready = room.players.values().stream()
                        .filter(p -> p.connected && !p.id.equals(room.hostPlayerId) && !p.isReady)
                        .map(p -> p.name)
                        .toList();
                if (!unready.isEmpty()) {
                    throw new IllegalStateException("仍有玩家未准备：" + String.join(", ", unready));
                }
                room.status = "running";
                lobbyBroadcastJson = rooms.wrapLobbyMessage(room);
            }

            long nextVersion = Math.max(room.stateVersion + 1, msg.path("stateVersion").asLong(1));
            room.stateVersion = nextVersion;
            room.checkpointVersion = nextVersion;
            room.deltaHistory.clear();
            room.isPaused = msg.path("isPaused").asBoolean(game.path("isPaused").asBoolean(false));
            room.cachedGameState = game.deepCopy();
            if (game.has("campaignMap")) {
                room.cachedCampaignMap = game.get("campaignMap").deepCopy();
            }
            room.simulationDay = game.path("turn").path("number").asInt(1);
            if (msg.has("telemetrySeries") && msg.get("telemetrySeries").isArray()) {
                room.cachedTelemetrySeries = msg.get("telemetrySeries").deepCopy();
            }
            room.lastCheckpointWallMs = System.currentTimeMillis();
            for (PlayerSeat seat : room.players.values()) {
                if (seat.id.equals(playerId) || room.sessionsByPlayerId.containsKey(seat.id)) {
                    seat.lastSyncedVersion = nextVersion;
                }
            }
            rooms.persistRoomLocked(room);

            ObjectNode outbound = buildFullSyncPayloadLocked(room);
            fullSyncJson = objectMapper.writeValueAsString(outbound);
        } finally {
            room.lock.unlock();
        }

        if (lobbyBroadcastJson != null) {
            rooms.broadcastRawAsync(room, lobbyBroadcastJson, null);
        }
        rooms.broadcastRawAsync(room, fullSyncJson, playerId);
    }

    /**
     * 核心性能优化：房主仅提交当前 tick 发生变化的增量补丁（publish_delta）。
     * 服务端写入有界增量环形缓冲区，并按每位玩家当前的 lastSyncedVersion 精准下发：
     * - 进度紧跟的玩家 -> 仅发本帧微小增量（game_delta_sync）
     * - 落后若干帧的玩家 -> 仅补发缺失版本区间（game_delta_batch）
     * - 首次同步或超出环形窗口的玩家 -> 降级为 checkpoint + trailingDeltas（game_full_sync）
     */
    void publishDelta(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = rooms.requireRoom(roomId);
        List<TargetedDelivery> deliveries = new ArrayList<>();

        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            if (!"running".equals(room.status)) {
                return;
            }
            JsonNode delta = msg.get("delta");
            if (delta == null || !delta.isObject() || delta.isEmpty()) {
                return;
            }
            long expectedBase = room.stateVersion;
            long baseVersion = msg.path("baseVersion").asLong(expectedBase);
            long nextVersion = msg.path("stateVersion").asLong(baseVersion + 1);
            if (nextVersion <= room.stateVersion) {
                return;
            }

            boolean nextPaused = msg.path("isPaused").asBoolean(room.isPaused);
            int nextDay = msg.path("simulationDay").asInt(room.simulationDay);
            // delta 来自本次 WebSocket 帧的独立 JSON 解析对象，后续只读不写，省去每 tick 深拷贝开销
            DeltaFrame frame = new DeltaFrame(nextVersion, baseVersion, nextPaused, nextDay, delta);
            room.deltaHistory.addLast(frame);
            while (room.deltaHistory.size() > DELTA_HISTORY_LIMIT) {
                room.deltaHistory.removeFirst();
            }
            room.stateVersion = nextVersion;
            room.isPaused = nextPaused;
            room.simulationDay = nextDay;

            PlayerSeat hostSeat = room.players.get(playerId);
            if (hostSeat != null) {
                hostSeat.lastSyncedVersion = nextVersion;
            }

            TextMessage singleDeltaMsg = null;
            TextMessage fullSyncMsg = null;

            for (Map.Entry<String, WebSocketSession> entry : room.sessionsByPlayerId.entrySet()) {
                String recipientId = entry.getKey();
                if (recipientId.equals(playerId)) {
                    continue;
                }
                WebSocketSession session = entry.getValue();
                if (session == null || !session.isOpen()) {
                    continue;
                }
                PlayerSeat seat = room.players.get(recipientId);
                long seatVer = seat != null ? seat.lastSyncedVersion : 0L;

                if (seatVer == baseVersion) {
                    if (singleDeltaMsg == null) {
                        ObjectNode single = objectMapper.createObjectNode();
                        single.put("type", "game_delta_sync");
                        single.put("roomId", room.roomId);
                        single.put("baseVersion", baseVersion);
                        single.put("stateVersion", nextVersion);
                        single.put("isPaused", nextPaused);
                        single.set("delta", frame.delta());
                        singleDeltaMsg = new TextMessage(objectMapper.writeValueAsString(single));
                    }
                    deliveries.add(new TargetedDelivery(session, singleDeltaMsg));
                } else if (seatVer > 0 && seatVer < nextVersion) {
                    List<DeltaFrame> missing = getMissingDeltasLocked(room, seatVer);
                    if (missing != null && !missing.isEmpty()) {
                        ObjectNode batch = buildDeltaBatchPayloadLocked(room, seatVer, missing);
                        deliveries.add(new TargetedDelivery(session, new TextMessage(objectMapper.writeValueAsString(batch))));
                    } else if (room.cachedGameState != null) {
                        if (fullSyncMsg == null) {
                            fullSyncMsg = new TextMessage(objectMapper.writeValueAsString(buildFullSyncPayloadLocked(room)));
                        }
                        deliveries.add(new TargetedDelivery(session, fullSyncMsg));
                    }
                } else if (room.cachedGameState != null) {
                    if (fullSyncMsg == null) {
                        fullSyncMsg = new TextMessage(objectMapper.writeValueAsString(buildFullSyncPayloadLocked(room)));
                    }
                    deliveries.add(new TargetedDelivery(session, fullSyncMsg));
                }

                if (seat != null) {
                    seat.lastSyncedVersion = nextVersion;
                }
            }
        } finally {
            room.lock.unlock();
        }

        for (TargetedDelivery delivery : deliveries) {
            rooms.sendMessageAsync(delivery.session(), delivery.message());
        }
    }

    /**
     * 房主静默提交检查点快照（用于 SQLite 持久化及新加入/大幅掉线玩家的基线恢复），绝不向已同步玩家广播。
     */
    void publishCheckpoint(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = rooms.requireRoom(roomId);
        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            if (!"running".equals(room.status)) {
                return;
            }
            JsonNode game = msg.get("game");
            if (game == null || !game.isObject()) {
                return;
            }
            long ver = msg.path("stateVersion").asLong(room.stateVersion);
            if (ver < room.checkpointVersion) {
                return;
            }
            ObjectNode merged = (ObjectNode) game.deepCopy();
            if (merged.has("campaignMap")) {
                room.cachedCampaignMap = merged.get("campaignMap").deepCopy();
            } else if (room.cachedCampaignMap != null) {
                merged.set("campaignMap", room.cachedCampaignMap);
            }
            room.cachedGameState = merged;
            room.checkpointVersion = ver;
            if (ver > room.stateVersion) {
                room.stateVersion = ver;
            }
            room.isPaused = msg.path("isPaused").asBoolean(game.path("isPaused").asBoolean(room.isPaused));
            room.simulationDay = game.path("turn").path("number").asInt(room.simulationDay);
            room.lastCheckpointWallMs = System.currentTimeMillis();
            rooms.persistRoomLocked(room);
        } finally {
            room.lock.unlock();
        }
    }

    /**
     * 客户端按自身已应用版本号请求补发缺失增量；若未落后返回 sync_up_to_date，落后在窗口内仅发缺失补丁，超出窗口降级全量。
     */
    void requestMissingDeltas(String roomId, String playerId, long sinceVersion) {
        RelayRoom room = rooms.lookupRoomById(roomId);
        if (room == null) return;
        WebSocketSession session;
        ObjectNode payload = null;
        room.lock.lock();
        try {
            session = room.sessionsByPlayerId.get(playerId);
            if (session != null && room.cachedGameState != null && !"lobby".equals(room.status)) {
                payload = buildCatchupPayloadLocked(room, Math.max(0L, sinceVersion));
                PlayerSeat seat = room.players.get(playerId);
                if (seat != null) {
                    seat.lastSyncedVersion = room.stateVersion;
                }
            }
        } finally {
            room.lock.unlock();
        }
        if (session != null && payload != null) {
            rooms.sendJsonAsync(session, payload);
        }
    }

    void acknowledgeSyncVersion(String roomId, String playerId, long stateVersion) {
        RelayRoom room = rooms.lookupRoomById(roomId);
        if (room == null) return;
        room.lock.lock();
        try {
            PlayerSeat seat = room.players.get(playerId);
            if (seat != null && stateVersion >= 0 && stateVersion <= room.stateVersion) {
                seat.lastSyncedVersion = stateVersion;
            }
        } finally {
            room.lock.unlock();
        }
    }

    /**
     * 兼容旧全帧推送入口（默认客户端已升级为 publish_delta + 静默 publish_checkpoint）。
     */
    void publishTickState(String roomId, String playerId, JsonNode msg) {
        RelayRoom room = rooms.requireRoom(roomId);
        String tickJson;

        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            if (!"running".equals(room.status)) {
                return;
            }
            JsonNode game = msg.get("game");
            if (game == null || !game.isObject()) {
                return;
            }
            long nextVersion = Math.max(room.stateVersion + 1, msg.path("stateVersion").asLong(room.stateVersion + 1));
            room.stateVersion = nextVersion;
            room.checkpointVersion = nextVersion;
            room.deltaHistory.clear();
            room.isPaused = msg.path("isPaused").asBoolean(game.path("isPaused").asBoolean(room.isPaused));
            room.simulationDay = game.path("turn").path("number").asInt(room.simulationDay);

            ObjectNode mergedForCache = (ObjectNode) game.deepCopy();
            if (room.cachedCampaignMap != null && !mergedForCache.has("campaignMap")) {
                mergedForCache.set("campaignMap", room.cachedCampaignMap);
            }
            room.cachedGameState = mergedForCache;

            long now = System.currentTimeMillis();
            if (now - room.lastCheckpointWallMs >= CHECKPOINT_INTERVAL_MS) {
                room.lastCheckpointWallMs = now;
                rooms.persistRoomLocked(room);
            }

            for (PlayerSeat seat : room.players.values()) {
                if (seat.id.equals(playerId) || room.sessionsByPlayerId.containsKey(seat.id)) {
                    seat.lastSyncedVersion = nextVersion;
                }
            }

            ObjectNode outbound = objectMapper.createObjectNode();
            outbound.put("type", "game_tick_sync");
            outbound.put("roomId", room.roomId);
            outbound.put("stateVersion", room.stateVersion);
            outbound.put("isPaused", room.isPaused);
            outbound.set("game", game);
            tickJson = objectMapper.writeValueAsString(outbound);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, tickJson, playerId);
    }

    void publishTelemetry(String roomId, String playerId, JsonNode series) {
        RelayRoom room = rooms.requireRoom(roomId);
        String payloadJson;
        room.lock.lock();
        try {
            rooms.assertHost(room, playerId);
            if (series == null || !series.isArray()) return;
            room.cachedTelemetrySeries = series.deepCopy();
            ObjectNode outbound = objectMapper.createObjectNode();
            outbound.put("type", "telemetry_sync");
            outbound.put("roomId", room.roomId);
            outbound.set("telemetrySeries", series);
            payloadJson = objectMapper.writeValueAsString(outbound);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, payloadJson, playerId);
    }

    void publishAiLiveProgress(String roomId, String playerId, JsonNode batch) {
        RelayRoom room = rooms.requireRoom(roomId);
        if (batch == null || !batch.isObject()) return;
        String payloadJson;
        room.lock.lock();
        try {
            rooms.requireSeat(room, playerId);
            ObjectNode filtered = objectMapper.createObjectNode();
            batch.properties().forEach(entry -> {
                String fid = entry.getKey();
                if (rooms.canRunAiForFactionLocked(room, playerId, fid)) {
                    filtered.set(fid, entry.getValue().deepCopy());
                    room.cachedAiLiveProgress.put(fid, entry.getValue().deepCopy());
                }
            });
            if (filtered.isEmpty()) return;
            ObjectNode outbound = objectMapper.createObjectNode();
            outbound.put("type", "ai_live_progress");
            outbound.put("roomId", room.roomId);
            outbound.set("batch", filtered);
            payloadJson = objectMapper.writeValueAsString(outbound);
        } finally {
            room.lock.unlock();
        }
        rooms.broadcastRawAsync(room, payloadJson, playerId);
    }

    void sendFullSyncToPlayer(String roomId, String playerId) {
        RelayRoom room = rooms.lookupRoomById(roomId);
        if (room == null) return;
        WebSocketSession session;
        ObjectNode payload = null;
        room.lock.lock();
        try {
            session = room.sessionsByPlayerId.get(playerId);
            if (room.cachedGameState != null) {
                payload = buildFullSyncPayloadLocked(room);
                PlayerSeat seat = room.players.get(playerId);
                if (seat != null) {
                    seat.lastSyncedVersion = room.stateVersion;
                }
            }
        } finally {
            room.lock.unlock();
        }
        if (session != null && payload != null) {
            rooms.sendJsonAsync(session, payload);
        }
    }

    private List<DeltaFrame> getMissingDeltasLocked(RelayRoom room, long sinceVersion) {
        if (sinceVersion == room.stateVersion) {
            return List.of();
        }
        if (sinceVersion <= 0 || sinceVersion > room.stateVersion || room.deltaHistory.isEmpty()) {
            return null;
        }
        List<DeltaFrame> result = new ArrayList<>();
        long expectedBase = sinceVersion;
        for (DeltaFrame frame : room.deltaHistory) {
            if (frame.version() <= sinceVersion) {
                continue;
            }
            if (frame.baseVersion() != expectedBase) {
                return null;
            }
            result.add(frame);
            expectedBase = frame.version();
        }
        return expectedBase == room.stateVersion ? result : null;
    }

    private ObjectNode buildDeltaBatchPayloadLocked(RelayRoom room, long fromVersion, List<DeltaFrame> frames) {
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("type", "game_delta_batch");
        payload.put("roomId", room.roomId);
        payload.put("fromVersion", fromVersion);
        payload.put("toVersion", room.stateVersion);
        payload.put("stateVersion", room.stateVersion);
        payload.put("isPaused", room.isPaused);
        ArrayNode arr = objectMapper.createArrayNode();
        for (DeltaFrame f : frames) {
            ObjectNode item = objectMapper.createObjectNode();
            item.put("baseVersion", f.baseVersion());
            item.put("stateVersion", f.version());
            item.put("isPaused", f.isPaused());
            item.set("delta", f.delta());
            arr.add(item);
        }
        payload.set("deltas", arr);
        ObjectNode live = objectMapper.createObjectNode();
        room.cachedAiLiveProgress.forEach(live::set);
        payload.set("aiLiveProgress", live);
        return payload;
    }

    ObjectNode buildCatchupPayloadLocked(RelayRoom room, long sinceVersion) {
        if (sinceVersion > 0 && sinceVersion == room.stateVersion) {
            ObjectNode upToDate = objectMapper.createObjectNode();
            upToDate.put("type", "sync_up_to_date");
            upToDate.put("roomId", room.roomId);
            upToDate.put("stateVersion", room.stateVersion);
            upToDate.put("isPaused", room.isPaused);
            return upToDate;
        }
        if (sinceVersion > 0) {
            List<DeltaFrame> missing = getMissingDeltasLocked(room, sinceVersion);
            if (missing != null && !missing.isEmpty()) {
                return buildDeltaBatchPayloadLocked(room, sinceVersion, missing);
            }
        }
        return buildFullSyncPayloadLocked(room);
    }

    ObjectNode buildFullSyncPayloadLocked(RelayRoom room) {
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("type", "game_full_sync");
        payload.put("roomId", room.roomId);
        payload.put("stateVersion", room.stateVersion);
        payload.put("checkpointVersion", room.checkpointVersion);
        payload.put("isPaused", room.isPaused);
        payload.set("game", room.cachedGameState);
        if (room.stateVersion > room.checkpointVersion) {
            List<DeltaFrame> trailing = getMissingDeltasLocked(room, room.checkpointVersion);
            if (trailing != null && !trailing.isEmpty()) {
                ArrayNode arr = objectMapper.createArrayNode();
                for (DeltaFrame f : trailing) {
                    ObjectNode item = objectMapper.createObjectNode();
                    item.put("baseVersion", f.baseVersion());
                    item.put("stateVersion", f.version());
                    item.put("isPaused", f.isPaused());
                    item.set("delta", f.delta());
                    arr.add(item);
                }
                payload.set("trailingDeltas", arr);
            }
        }
        ObjectNode live = objectMapper.createObjectNode();
        room.cachedAiLiveProgress.forEach(live::set);
        payload.set("aiLiveProgress", live);
        return payload;
    }

    private record TargetedDelivery(WebSocketSession session, TextMessage message) {
    }
}
