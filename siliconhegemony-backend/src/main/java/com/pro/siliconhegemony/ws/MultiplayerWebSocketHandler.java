package com.pro.siliconhegemony.ws;

import com.pro.siliconhegemony.ReleaseVersion;
import com.pro.siliconhegemony.security.CryptoUtils;
import com.pro.siliconhegemony.service.RoomRelayService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PingMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.ByteBuffer;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;

@Component
public class MultiplayerWebSocketHandler extends TextWebSocketHandler {

    private final RoomRelayService roomService;
    private final ObjectMapper objectMapper;
    private final ExecutorService virtualRelayExecutor;

    private final ConcurrentHashMap<String, ClientSession> clientsBySessionId = new ConcurrentHashMap<>();

    public MultiplayerWebSocketHandler(
            RoomRelayService roomService,
            ObjectMapper objectMapper,
            @Qualifier("virtualRelayExecutor") ExecutorService virtualRelayExecutor
    ) {
        this.roomService = roomService;
        this.objectMapper = objectMapper;
        this.virtualRelayExecutor = virtualRelayExecutor;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession rawSession) {
        WebSocketSession safeSession = new ConcurrentWebSocketSessionDecorator(rawSession, 30_000, 8 * 1024 * 1024);
        clientsBySessionId.put(rawSession.getId(), new ClientSession(safeSession));
    }

    @Override
    protected void handleTextMessage(WebSocketSession rawSession, TextMessage message) {
        ClientSession client = clientsBySessionId.get(rawSession.getId());
        if (client == null) return;
        // 保留同一连接的到达顺序，避免高版本增量抢在其基线前执行。
        processMessage(client, message.getPayload());
    }

    private void processMessage(ClientSession client, String rawJson) {
        JsonNode msg;
        try {
            msg = objectMapper.readTree(rawJson);
        } catch (Exception e) {
            sendError(client.session, null, "无法解析消息 JSON。");
            return;
        }
        if (msg == null || !msg.isObject()) return;

        String type = msg.path("type").asString("");
        String requestId = msg.hasNonNull("requestId") ? msg.get("requestId").asString() : null;

        try {
            switch (type) {
                case "ping" -> {
                    ObjectNode pong = objectMapper.createObjectNode();
                    pong.put("type", "pong");
                    pong.put("ts", msg.path("ts").asLong(System.currentTimeMillis()));
                    pong.put("serverTs", System.currentTimeMillis());
                    roomService.sendJsonAsync(client.session, pong);
                    return;
                }
                case "hello" -> {
                    String pid = msg.path("playerId").asString("").trim();
                    String tok = msg.path("playerToken").asString("").trim();
                    String pname = msg.path("playerName").asString("").trim();
                    client.playerId = pid.isEmpty() ? "pl_" + CryptoUtils.randomHex(6) : truncate(pid, 64);
                    client.playerToken = tok.isEmpty() ? CryptoUtils.randomHex(18) : truncate(tok, 128);
                    if (!pname.isEmpty()) client.playerName = truncate(pname, 28);

                    ObjectNode welcome = objectMapper.createObjectNode();
                    welcome.put("type", "welcome");
                    welcome.put("playerId", client.playerId);
                    welcome.put("playerToken", client.playerToken);
                    welcome.put("playerName", client.playerName);
                    ObjectNode info = roomService.getStats();
                    info.put("version", ReleaseVersion.value());
                    info.put("mode", "pure-relay");
                    info.put("syncProtocol", "incremental-delta");
                    info.put("deltaHistoryLimit", RoomRelayService.DELTA_HISTORY_LIMIT);
                    info.put("runtime", "JDK " + Runtime.version().feature() + " + Spring Boot 4.2 + Virtual Threads");
                    info.put("virtualThreads", Thread.currentThread().isVirtual());
                    ObjectNode ai = objectMapper.createObjectNode();
                    ai.put("hasServerDefaultKey", false);
                    ai.put("clientInitiatedOnly", true);
                    info.set("ai", ai);
                    welcome.set("serverInfo", info);
                    roomService.sendJsonAsync(client.session, welcome);
                    return;
                }
                case "join_room" -> {
                    if (client.playerId == null) {
                        client.playerId = msg.path("playerId").asString("").isBlank()
                                ? "pl_" + CryptoUtils.randomHex(6)
                                : truncate(msg.path("playerId").asString("").trim(), 64);
                        client.playerToken = msg.path("playerToken").asString("").isBlank()
                                ? CryptoUtils.randomHex(18)
                                : truncate(msg.path("playerToken").asString("").trim(), 128);
                    }
                    String pname = msg.path("playerName").asString("").trim();
                    if (!pname.isEmpty()) client.playerName = truncate(pname, 28);
                    String target = msg.path("roomIdOrCode").asString(
                            msg.path("roomId").asString(msg.path("roomCode").asString(""))
                    );
                    long lastStateVersion = msg.path("lastStateVersion").asLong(0L);
                    if (client.roomId != null) {
                        roomService.handleDisconnect(client.roomId, client.playerId, client.session);
                    }
                    ObjectNode joined = roomService.joinRoom(
                            target, client.playerId, client.playerToken, client.playerName,
                            msg.path("password").asString(""), lastStateVersion, client.session,
                            msg.path("strategicCommandVersion").asInt(0)
                    );
                    client.roomId = joined.path("roomId").asString();
                    if (requestId != null) {
                        ObjectNode ack = objectMapper.createObjectNode();
                        ack.put("type", "action_ack");
                        ack.put("requestId", requestId);
                        ack.put("ok", true);
                        ack.put("roomId", client.roomId);
                        ack.put("roomCode", joined.path("roomCode").asString());
                        roomService.sendJsonAsync(client.session, ack);
                    }
                    return;
                }
                case "leave_room" -> {
                    if (client.roomId != null && client.playerId != null) {
                        roomService.leaveRoom(client.roomId, client.playerId);
                        client.roomId = null;
                    }
                    roomService.sendJsonAsync(client.session, objectMapper.createObjectNode().put("type", "room_left"));
                    return;
                }
                default -> {
                    // room-scoped relay commands below
                }
            }

            if (client.roomId == null || client.playerId == null) {
                sendError(client.session, requestId, "请先加入房间。");
                return;
            }

            switch (type) {
                case "claim_faction" -> {
                    String fid = msg.hasNonNull("factionId") ? msg.get("factionId").asString() : null;
                    roomService.claimFaction(client.roomId, client.playerId, fid);
                    sendOkAck(client.session, requestId);
                }
                case "claim_ai_runner" -> {
                    roomService.claimAiRunner(
                            client.roomId,
                            client.playerId,
                            msg.path("factionId").asString(""),
                            msg.path("bind").asBoolean(true)
                    );
                    sendOkAck(client.session, requestId);
                }
                case "set_ready" -> {
                    roomService.setReady(client.roomId, client.playerId, msg.path("isReady").asBoolean(false));
                    sendOkAck(client.session, requestId);
                }
                case "set_player_status" -> roomService.setPlayerStatus(client.roomId, client.playerId, msg.path("status").asString("idle"));
                case "update_faction_config" -> {
                    roomService.updateFactionConfig(client.roomId, client.playerId, msg.path("factionId").asString(""), msg.get("config"));
                    sendOkAck(client.session, requestId);
                }
                case "update_room_settings" -> {
                    roomService.updateRoomSettings(client.roomId, client.playerId, msg.get("settings"));
                    sendOkAck(client.session, requestId);
                }
                case "set_ai_control_switch" -> {
                    roomService.setAiControlSwitch(client.roomId, client.playerId, msg.path("key").asString(""), msg.path("enabled").asBoolean(true));
                    sendOkAck(client.session, requestId);
                }
                case "publish_full_state" -> {
                    roomService.publishFullState(client.roomId, client.playerId, msg);
                    sendOkAck(client.session, requestId);
                }
                case "publish_delta" -> roomService.publishDelta(client.roomId, client.playerId, msg);
                case "publish_checkpoint" -> roomService.publishCheckpoint(client.roomId, client.playerId, msg);
                case "publish_tick_state" -> roomService.publishTickState(client.roomId, client.playerId, msg);
                case "publish_telemetry" -> roomService.publishTelemetry(client.roomId, client.playerId, msg.get("telemetrySeries"));
                case "publish_ai_live_progress" -> roomService.publishAiLiveProgress(client.roomId, client.playerId, msg.get("batch"));
                case "publish_match_finished" -> {
                    roomService.publishMatchFinished(client.roomId, client.playerId, msg);
                    sendOkAck(client.session, requestId);
                }
                case "submit_player_operations" -> roomService.relayPlayerOperations(
                        client.roomId, client.playerId, requestId,
                        msg.path("factionId").asString(""), msg.get("actions"), msg.get("metadata")
                );
                case "relay_action_ack" -> roomService.handleRelayActionAck(client.roomId, client.playerId, msg);
                case "submit_ai_thinking" -> {
                    roomService.relayPlayerAiEvent(client.roomId, client.playerId, "relay_ai_thinking", msg);
                    sendOkAck(client.session, requestId);
                }
                case "submit_ai_decision" -> {
                    boolean waitForHost = roomService.relayPlayerAiEvent(client.roomId, client.playerId, "relay_ai_decision", msg);
                    if (!waitForHost) {
                        sendOkAck(client.session, requestId);
                    }
                }
                case "submit_ai_failure" -> {
                    roomService.relayPlayerAiEvent(client.roomId, client.playerId, "relay_ai_failure", msg);
                    sendOkAck(client.session, requestId);
                }
                case "reset_game" -> {
                    roomService.resetToLobby(client.roomId, client.playerId);
                    sendOkAck(client.session, requestId);
                }
                case "chat_message" -> roomService.addChatMessage(client.roomId, client.playerId, msg.path("text").asString(""));
                case "sync_ack" -> roomService.acknowledgeSyncVersion(client.roomId, client.playerId, msg.path("stateVersion").asLong(0L));
                case "request_missing_deltas" -> roomService.requestMissingDeltas(client.roomId, client.playerId, msg.path("sinceVersion").asLong(0L));
                case "request_full_sync" -> roomService.sendFullSyncToPlayer(client.roomId, client.playerId);
                default -> sendError(client.session, requestId, "未知消息类型：" + type);
            }
        } catch (Exception e) {
            sendError(client.session, requestId, e.getMessage() != null ? e.getMessage() : "指令执行失败。");
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession rawSession, CloseStatus status) {
        ClientSession removed = clientsBySessionId.remove(rawSession.getId());
        if (removed != null && removed.roomId != null && removed.playerId != null) {
            roomService.handleDisconnect(removed.roomId, removed.playerId, removed.session);
        }
    }

    @Scheduled(fixedDelay = 25_000L)
    public void sendHeartbeats() {
        PingMessage ping = new PingMessage(ByteBuffer.wrap(new byte[]{1}));
        for (ClientSession client : clientsBySessionId.values()) {
            if (client.session.isOpen()) {
                virtualRelayExecutor.execute(() -> {
                    try { client.session.sendMessage(ping); } catch (Exception ignored) {}
                });
            }
        }
    }

    private void sendOkAck(WebSocketSession session, String requestId) {
        if (requestId == null) return;
        ObjectNode ack = objectMapper.createObjectNode();
        ack.put("type", "action_ack");
        ack.put("requestId", requestId);
        ack.put("ok", true);
        roomService.sendJsonAsync(session, ack);
    }

    private void sendError(WebSocketSession session, String requestId, String message) {
        ObjectNode err = objectMapper.createObjectNode();
        if (requestId != null) {
            err.put("type", "action_ack");
            err.put("requestId", requestId);
            err.put("ok", false);
            err.put("error", message);
        } else {
            err.put("type", "error");
            err.put("message", message);
        }
        roomService.sendJsonAsync(session, err);
    }

    private static String truncate(String s, int maxLen) {
        return s.length() <= maxLen ? s : s.substring(0, maxLen);
    }

    private static final class ClientSession {
        final WebSocketSession session;
        volatile String playerId;
        volatile String playerToken;
        volatile String playerName = "指挥官";
        volatile String roomId;

        ClientSession(WebSocketSession session) {
            this.session = session;
        }
    }
}
