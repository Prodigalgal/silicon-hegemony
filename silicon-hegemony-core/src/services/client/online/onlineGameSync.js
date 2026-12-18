import { computeGameStateDelta, stripCampaignMapForCheckpoint } from '../gameStateDelta.js';
import { buildMcpCommandReceipt } from '../../mcpCommandReceipt.js';
import { STRATEGIC_COMMAND_VERSION, usesStrategicCommand } from '../../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { snapshotBattlefieldForState } from '../../../game/battlefield/battlefieldRegistry.js';
import {
    appendChatMessage,
    leaveRoomState,
    setChatHistory,
    setConnected,
    setLobbyState,
    setPingMs,
    setRoomIdentity,
    setServerInfo,
    setStateVersion,
} from '../../../store/roomSlice.js';
import { buildMatchChronicleReport } from '../../../game/matchChronicleAnalytics.js';
import {
    _applyMarkAiFailure,
    _applyMarkAiThinking,
    _applySubmitAiDecision,
    _applySubmitPlayerOperations,
    aiLiveProgressBatchUpdated,
    remoteDeltasApplied,
    remoteStateSynced,
    resetGame as resetGameAction,
    setPaused as setPausedAction,
} from '../../../store/gameSlice.js';
import { saveStoredIdentity } from './onlinePlayerPreferences.js';
import { setUserInfo } from '../../../store/userSlice.js';
import { showSnackbar } from '../../../store/uiSlice.js';
import { AIServiceController } from '../../../ai/runtime/AIServiceController.js';
import { replaceTelemetrySeries, resetHistory } from '../../../store/historySlice.js';

const CHECKPOINT_INTERVAL_MS = 30_000;
const CHECKPOINT_DELTA_BUDGET = 1_048_576;

export function buildOnlineGameState(game) {
    // Local decision explanations and the recovery ledger remain in the local save, not room checkpoints/deltas.
    const records = Object.entries(game?.aiDecisionRecords ?? {});
    const localReviews = records.some(([, record]) => record && Object.hasOwn(record, 'civicReview'));
    const wire = localReviews ? { ...game, aiDecisionRecords: Object.fromEntries(records.map(([id, record]) => {
        if (!record || !Object.hasOwn(record, 'civicReview')) return [id, record];
        const { civicReview: _localReview, ...shared } = record;
        return [id, shared];
    })) } : game;
    const battlefieldSnapshot = snapshotBattlefieldForState(game, { includePrivateHistory: false });
    if (battlefieldSnapshot) return { ...wire, battlefieldSnapshot };
    const existing = game?.battlefieldSnapshot;
    if (!Object.hasOwn(existing?.state?.maps ?? {}, 'humanCostByFaction')) return wire;
    const { humanCostByFaction: _privateHistory, ...maps } = existing.state.maps;
    return { ...wire, battlefieldSnapshot: { ...existing, state: { ...existing.state, maps } } };
}

/**
 * 房主高频调用：计算 prev -> next 的紧凑增量补丁；若无实质变化则零流量跳过，
 * 否则发送 publish_delta，并每 30 秒静默提交一次持久化 checkpoint（不广播）。
 */
export function publishDeltaFromState(onlineClient, nextGame, { forceCheckpoint = false } = {}) {
    const room = onlineClient.getState?.()?.room;
    if (!room?.isHost || onlineClient.awaitingHostSync || !nextGame || onlineClient.ws?.readyState !== WebSocket.OPEN) {
        return false;
    }
    const wireGame = buildOnlineGameState(nextGame);
    if (!onlineClient.lastPublishedGame) {
        onlineClient.lastPublishedGame = wireGame;
        return false;
    }
    const delta = computeGameStateDelta(onlineClient.lastPublishedGame, wireGame);
    if (delta) {
        const baseVersion = onlineClient.lastSyncedVersion;
        const nextVersion = baseVersion + 1;
        const sent = onlineClient._sendRaw({
            type: 'publish_delta',
            baseVersion,
            stateVersion: nextVersion,
            isPaused: Boolean(nextGame.isPaused),
            simulationDay: Number(nextGame.turn?.number) || 1,
            delta,
        });
        if (!sent) return false;
        onlineClient.lastSyncedVersion = nextVersion;
        onlineClient.lastPublishedGame = wireGame;
        onlineClient.checkpointDeltaSize += JSON.stringify(delta).length;
        onlineClient.dispatch(setStateVersion(nextVersion));
    }

    const now = Date.now();
    if (forceCheckpoint || now - onlineClient.lastCheckpointWallMs >= CHECKPOINT_INTERVAL_MS
        || onlineClient.checkpointDeltaSize >= CHECKPOINT_DELTA_BUDGET) {
        const checkpointGame = wireGame.campaignMap === onlineClient.lastCheckpointCampaignMap
            ? stripCampaignMapForCheckpoint(wireGame)
            : wireGame;
        const sent = onlineClient._sendRaw({
            type: 'publish_checkpoint',
            stateVersion: onlineClient.lastSyncedVersion,
            isPaused: Boolean(nextGame.isPaused),
            game: checkpointGame,
        });
        if (sent) {
            onlineClient.lastCheckpointWallMs = now;
            onlineClient.lastCheckpointCampaignMap = wireGame.campaignMap;
            onlineClient.checkpointDeltaSize = 0;
        }
    }

    if ((nextGame.winner || nextGame.gameStatus === 'finished') && !onlineClient.matchFinishedReported) {
        onlineClient.matchFinishedReported = true;
        onlineClient._publishMatchFinishedReport(nextGame);
    }
    return Boolean(delta);
}

export function publishMatchFinishedReport(onlineClient, game) {
    try {
        const telemetrySeries = onlineClient.getState?.()?.history?.telemetrySeries || [];
        const report = buildMatchChronicleReport(game, telemetrySeries, {
            language: 'zh',
            aiConfigurations: onlineClient.getAiConfigurations(),
        });
        onlineClient._sendRaw({
            type: 'publish_match_finished',
            report,
            telemetrySeries,
        });
    } catch {
        // ignore report serialization failure
    }
}

export function publishTelemetry(onlineClient, telemetrySeries) {
    const room = onlineClient.getState?.()?.room;
    if (!room?.isHost || !Array.isArray(telemetrySeries) || telemetrySeries.length === 0) {
        return;
    }
    onlineClient._sendRaw({ type: 'publish_telemetry', telemetrySeries });
}

export function publishAiLiveProgress(onlineClient, batch) {
    if (!batch || typeof batch !== 'object' || Object.keys(batch).length === 0) return;
    onlineClient._sendRaw({ type: 'publish_ai_live_progress', batch });
}

export function requestFullSync(onlineClient) {
    onlineClient._sendRaw({ type: 'request_full_sync' });
}

// Stamp requests at the transport boundary. Never take a version or session
// from action fields, which are under the sender's control.
function wireMetadata(onlineClient, meta) {
    const game = onlineClient.getState?.()?.game?.game;
    return usesStrategicCommand(game)
        ? { ...meta, strategicCommandVersion: STRATEGIC_COMMAND_VERSION, battlefieldSessionId: game.battlefieldSessionId }
        : meta;
}

function checkHostSession(onlineClient, game, meta, room = null) {
    if (onlineClient.awaitingHostSync || !game) throw new Error('房主正在同步，请稍后重试。');
    if (meta?.expectedHostPlayerId && room?.hostPlayerId && meta.expectedHostPlayerId !== room.hostPlayerId) {
        throw new Error('对局房主已变化，请重新获取计划。');
    }
    if (!usesStrategicCommand(game)) return;
    if (meta?.strategicCommandVersion !== STRATEGIC_COMMAND_VERSION) throw new Error('战略指挥版本不匹配，请更新客户端。');
    if (!game.battlefieldSessionId || meta.battlefieldSessionId !== game.battlefieldSessionId) {
        throw new Error('指令所属对局已失效，请刷新对局。');
    }
}

function checkRelayedPlayerSeat(room, fromPlayerId, factionId) {
    if (!fromPlayerId || !Array.isArray(room?.players) || room.players.length === 0) return;
    const seat = room.players.find((player) => player?.id === fromPlayerId);
    if (!seat || seat.factionId !== factionId) {
        throw new Error('你只能指挥自己认领的势力。');
    }
}

function checkRelayedAiSeat(room, fromPlayerId, factionId) {
    if (!fromPlayerId || !Array.isArray(room?.players) || room.players.length === 0) return;
    const seat = room.players.find((player) => player?.id === fromPlayerId);
    if (!seat) throw new Error('你无权为该 AI 势力提交推理决策。');
    if (room.players.some((player) => player?.factionId === factionId)) {
        throw new Error('你无权为该 AI 势力提交推理决策。');
    }
    const aiOwner = room.factionsConfig?.[factionId]?.aiOwnerPlayerId;
    if (aiOwner ? aiOwner !== fromPlayerId : fromPlayerId !== room.hostPlayerId) {
        throw new Error('你无权为该 AI 势力提交推理决策。');
    }
}

export function submitPlayerOperations(onlineClient, { factionId, actions = [], metadata = {} }) {
    return onlineClient._sendRequest({
        type: 'submit_player_operations',
        factionId,
        actions,
        metadata: wireMetadata(onlineClient, metadata),
    });
}

export function submitAiThinking(onlineClient, { factionId, meta = null }) {
    return onlineClient._sendRequest({
        type: 'submit_ai_thinking',
        factionId,
        meta,
    });
}

export function submitAiDecision(onlineClient, { factionId, decision, aiMeta = null }) {
    return onlineClient._sendRequest({
        type: 'submit_ai_decision',
        factionId,
        decision,
        aiMeta: wireMetadata(onlineClient, aiMeta),
    });
}

export function submitAiFailure(onlineClient, { factionId, errorMessage }) {
    return onlineClient._sendRequest({
        type: 'submit_ai_failure',
        factionId,
        errorMessage,
    });
}

export function handleHostRelayedPlayerOperations(onlineClient, msg) {
    const room = onlineClient.getState?.()?.room;
    if (!room?.isHost) return;
    try {
        const game = onlineClient.getState?.()?.game?.game;
        checkRelayedPlayerSeat(room, msg.fromPlayerId, msg.factionId);
        checkHostSession(onlineClient, game, msg.metadata, room);
        if (usesStrategicCommand(game) && (!Array.isArray(msg.actions) || !msg.actions.length
            || msg.actions.some(action => action?.type === 'SANDBOX_AUTONOMY_GOAL' && !action.requestId))) {
            throw new Error('远程提交目标需要有效的指令和 requestId。');
        }
        onlineClient.dispatch(_applySubmitPlayerOperations({
            factionId: msg.factionId,
            actions: Array.isArray(msg.actions) ? msg.actions : [],
            metadata: msg.metadata || {},
        }));
        const nextGame = onlineClient.getState?.()?.game?.game;
        onlineClient.publishDeltaFromState(nextGame);
        const feedback = nextGame?.playerOperationFeedback;
        const rejected = usesStrategicCommand(game) && (!feedback || (!feedback.accepted && !feedback.deferred && feedback.rejected));
        onlineClient._sendRaw({
            type: 'relay_action_ack',
            relayId: msg.relayId,
            ok: !rejected,
            ...(rejected ? { error: feedback?.rejectedReasons?.join('；') || '指令未被受理。' } : {}),
            playerOperationFeedback: feedback ?? null,
        });
    } catch (err) {
        onlineClient._sendRaw({
            type: 'relay_action_ack',
            relayId: msg.relayId,
            ok: false,
            error: err?.message || '操作执行失败。',
        });
    }
}

export function handleHostRelayedAiEvent(onlineClient, type, msg) {
    const room = onlineClient.getState?.()?.room;
    if (!room?.isHost) return;
    const factionId = msg.factionId;
    if (!factionId) return;
    if (type === 'relay_ai_thinking') {
        onlineClient.dispatch(_applyMarkAiThinking({ factionId, meta: msg.meta ?? null }));
    } else if (type === 'relay_ai_decision') {
        const commandId = msg.aiMeta?.source === 'mcp' ? msg.aiMeta.mcpCommandId : null;
        try {
            const gameBefore = onlineClient.getState?.()?.game?.game;
            checkRelayedAiSeat(room, msg.fromPlayerId, factionId);
            checkHostSession(onlineClient, gameBefore, msg.aiMeta, room);
            let receipt = buildMcpCommandReceipt(gameBefore, factionId, commandId, msg.aiMeta?.mcpBatchKey);
            if (!receipt) {
                onlineClient.dispatch(_applySubmitAiDecision({
                    factionId,
                    decision: msg.decision,
                    aiMeta: msg.aiMeta ?? null,
                }));
                if (msg.relayId) {
                    receipt = buildMcpCommandReceipt(onlineClient.getState?.()?.game?.game, factionId, commandId);
                }
            }
            if (msg.relayId) {
                onlineClient._sendRaw({
                    type: 'relay_action_ack',
                    relayId: msg.relayId,
                    ok: Boolean(receipt),
                    ...(receipt ? { aiDecisionReceipt: receipt } : { error: '房主未生成该命令的引擎回执。' }),
                });
            }
        } catch (error) {
            if (!msg.relayId) {
                console.warn('忽略失效的远程 AI 指令：', error?.message);
                return;
            }
            onlineClient._sendRaw({
                type: 'relay_action_ack',
                relayId: msg.relayId,
                ok: false,
                error: error?.message || '房主处理命令失败。',
            });
        }
    } else if (type === 'relay_ai_failure') {
        onlineClient.dispatch(_applyMarkAiFailure({
            factionId,
            errorMessage: msg.errorMessage || '远程玩家 AI 决策失败',
        }));
    }
    const nextGame = onlineClient.getState?.()?.game?.game;
    if (nextGame) {
        onlineClient.publishDeltaFromState(nextGame);
    }
}

export function handleMessage(onlineClient, msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
        case 'pong': {
            if (Number.isFinite(msg.ts)) {
                onlineClient.dispatch(setPingMs(Math.max(0, Date.now() - msg.ts)));
            }
            return;
        }
        case 'welcome': {
            onlineClient.playerId = msg.playerId || onlineClient.playerId;
            onlineClient.playerToken = msg.playerToken || onlineClient.playerToken;
            const playerName = msg.playerName || onlineClient.getPlayerName();
            saveStoredIdentity({ playerId: onlineClient.playerId, playerToken: onlineClient.playerToken, playerName });
            onlineClient.dispatch(setUserInfo({ id: onlineClient.playerId, name: playerName }));
            onlineClient.dispatch(setServerInfo(msg.serverInfo || null));
            onlineClient.dispatch(setConnected(true));
            onlineClient.reconnectAttempts = 0;
            return;
        }
        case 'action_ack': {
            const pending = onlineClient.pendingRequests.get(msg.requestId);
            if (pending) {
                clearTimeout(pending.timer);
                onlineClient.pendingRequests.delete(msg.requestId);
                pending.resolve(msg);
            } else if (!msg.ok && msg.error) {
                onlineClient.dispatch(showSnackbar({ message: msg.error, severity: 'warning' }));
            }
            return;
        }
        case 'room_joined': {
            onlineClient.dispatch(setRoomIdentity({
                roomId: msg.roomId,
                roomCode: msg.roomCode,
                myFactionId: msg.myFactionId ?? null,
                isHost: Boolean(msg.isHost),
            }));
            if (msg.lobby) {
                onlineClient.dispatch(setLobbyState({ ...msg.lobby, myPlayerId: onlineClient.playerId }));
                onlineClient.syncLocalAiConfigurationsToController();
            }
            return;
        }
        case 'room_left': {
            AIServiceController.resetSession();
            onlineClient._resetSyncCursors();
            onlineClient.dispatch(leaveRoomState());
            onlineClient.dispatch(resetGameAction());
            onlineClient.dispatch(resetHistory());
            return;
        }
        case 'lobby_state': {
            if (msg.lobby) {
                const prevHost = onlineClient.getState?.()?.room?.isHost;
                onlineClient.dispatch(setLobbyState({ ...msg.lobby, myPlayerId: onlineClient.playerId }));
                onlineClient.syncLocalAiConfigurationsToController();
                const nowHost = onlineClient.getState?.()?.room?.isHost;
                if (prevHost && !nowHost) {
                    onlineClient.lastPublishedGame = null;
                    onlineClient.awaitingHostSync = false;
                } else if (!prevHost && nowHost && onlineClient.getState?.()?.game?.game) {
                    // 并发转发时全量包可能先于大厅通知到达。
                    onlineClient.awaitingHostSync = true;
                    onlineClient.requestFullSync();
                }
            }
            return;
        }
        case 'chat_history': {
            onlineClient.dispatch(setChatHistory(msg.messages || []));
            return;
        }
        case 'chat_message': {
            if (msg.message) {
                onlineClient.dispatch(appendChatMessage(msg.message));
            }
            return;
        }
        case 'telemetry_sync': {
            if (Array.isArray(msg.telemetrySeries)) {
                onlineClient.dispatch(replaceTelemetrySeries(msg.telemetrySeries));
            }
            return;
        }
        case 'ai_live_progress': {
            if (msg.batch) {
                onlineClient.dispatch(aiLiveProgressBatchUpdated(msg.batch));
            }
            return;
        }
        case 'sync_up_to_date': {
            onlineClient.pendingGapResync = false;
            if (Number.isFinite(msg.stateVersion)) {
                onlineClient.lastSyncedVersion = msg.stateVersion;
                onlineClient.dispatch(setStateVersion(msg.stateVersion));
            }
            return;
        }
        case 'game_full_sync': {
            onlineClient.pendingGapResync = false;
            const authoritative = Boolean(onlineClient.getState?.()?.room?.isHost);
            onlineClient.dispatch(remoteStateSynced({ ...msg, authoritative }));
            const nextVer = Number(msg.stateVersion) || 0;
            onlineClient.lastSyncedVersion = nextVer;
            if (authoritative) {
                const syncedGame = onlineClient.getState()?.game?.game ?? null;
                onlineClient.lastPublishedGame = syncedGame ? buildOnlineGameState(syncedGame) : null;
                onlineClient.lastCheckpointCampaignMap = msg.game?.campaignMap;
                onlineClient.checkpointDeltaSize = 0;
                onlineClient.awaitingHostSync = false;
            }
            onlineClient.dispatch(setStateVersion(nextVer));
            return;
        }
        case 'game_delta_sync': {
            const currentGame = onlineClient.getState?.()?.game?.game;
            if (!currentGame?.campaignMap) {
                onlineClient.requestFullSync();
                return;
            }
            const baseVer = Number(msg.baseVersion) || 0;
            const nextVer = Number(msg.stateVersion) || 0;
            if (nextVer <= onlineClient.lastSyncedVersion) {
                return;
            }
            if (baseVer !== onlineClient.lastSyncedVersion) {
                if (!onlineClient.pendingGapResync) {
                    onlineClient.pendingGapResync = true;
                    onlineClient.requestMissingDeltas(onlineClient.lastSyncedVersion);
                }
                return;
            }
            onlineClient.pendingGapResync = false;
            onlineClient.dispatch(remoteDeltasApplied({
                delta: msg.delta,
                isPaused: msg.isPaused,
            }));
            onlineClient.lastSyncedVersion = nextVer;
            onlineClient.dispatch(setStateVersion(nextVer));
            return;
        }
        case 'game_delta_batch': {
            const currentGame = onlineClient.getState?.()?.game?.game;
            if (!currentGame?.campaignMap) {
                onlineClient.requestFullSync();
                return;
            }
            const fromVer = Number(msg.fromVersion) || 0;
            const toVer = Number(msg.toVersion ?? msg.stateVersion) || 0;
            if (toVer <= onlineClient.lastSyncedVersion) {
                onlineClient.pendingGapResync = false;
                return;
            }
            if (fromVer !== onlineClient.lastSyncedVersion) {
                onlineClient.requestFullSync();
                return;
            }
            onlineClient.pendingGapResync = false;
            onlineClient.dispatch(remoteDeltasApplied({
                deltas: msg.deltas || [],
                isPaused: msg.isPaused,
                aiLiveProgress: msg.aiLiveProgress,
            }));
            onlineClient.lastSyncedVersion = toVer;
            onlineClient.dispatch(setStateVersion(toVer));
            return;
        }
        case 'game_tick_sync': {
            const currentGame = onlineClient.getState?.()?.game?.game;
            if (!currentGame?.campaignMap) {
                onlineClient.requestFullSync();
                return;
            }
            onlineClient.dispatch(remoteStateSynced({
                ...msg,
                authoritative: Boolean(onlineClient.getState?.()?.room?.isHost),
            }));
            if (Number.isFinite(msg.stateVersion)) {
                onlineClient.lastSyncedVersion = msg.stateVersion;
                onlineClient.dispatch(setStateVersion(msg.stateVersion));
            }
            return;
        }
        case 'relay_player_operations': {
            onlineClient._handleHostRelayedPlayerOperations(msg);
            return;
        }
        case 'relay_ai_thinking':
        case 'relay_ai_decision':
        case 'relay_ai_failure': {
            onlineClient._handleHostRelayedAiEvent(msg.type, msg);
            return;
        }
        case 'host_connection_status': {
            if (msg.hostConnected === false) {
                onlineClient.dispatch(setPausedAction(true));
                onlineClient.dispatch(showSnackbar({ message: '房主暂时离线，战局已自动暂停等待重连。', severity: 'warning' }));
            }
            return;
        }
        case 'game_reset_to_lobby': {
            AIServiceController.resetSession();
            onlineClient._resetSyncCursors();
            onlineClient.dispatch(resetGameAction());
            onlineClient.dispatch(resetHistory());
            if (msg.lobby) {
                onlineClient.dispatch(setLobbyState({ ...msg.lobby, myPlayerId: onlineClient.playerId }));
            }
            return;
        }
        case 'error': {
            if (msg.message) {
                onlineClient.dispatch(showSnackbar({ message: msg.message, severity: 'error' }));
            }
            return;
        }
        default:
            break;
    }
}
