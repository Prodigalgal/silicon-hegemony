import assert from 'node:assert/strict';
import test from 'node:test';

import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { getEngineInstance, setEngineInstance } from '../../src/engine/engineInstance.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { enableStrategicCommand, STRATEGIC_COMMAND_VERSION } from '../../src/game/battlefield/autonomy/strategicCommandPolicy.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import {
    disposeBattlefieldSimulation,
    getBattlefieldSimulation,
    snapshotBattlefieldForState,
} from '../../src/game/battlefield/battlefieldRegistry.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { flushMedicalStateWrites } from '../../src/game/battlefield/simulation/medicalService.js';
import { getMedicalWound, recordMedicalTrauma, TRAUMA_HIT_ZONES } from '../../src/game/battlefield/simulation/medicalWounds.js';
import {
    districtRecoveryNeeds,
    humanCareSnapshot,
    recordHumanCareCost,
    sampleRegionalRecovery,
} from '../../src/game/battlefield/simulation/humanCostLedger.js';
import { ensureFactionTransportFleet, queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { DIPLOMACY_STATES, declareWar, getDiplomaticRelation, proposeCeasefire } from '../../src/game/diplomacySystem.js';
import { buildFactionPlanOptions, issueFactionPlanSelection } from '../../src/game/factionPlanOptions.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { SOVEREIGNTY_H, SOVEREIGNTY_W, withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { constructWorldSiteAtPoint, damageWorldSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import {
    buildOnlineGameState,
    handleHostRelayedAiEvent,
    handleHostRelayedPlayerOperations,
    handleMessage,
    publishDeltaFromState,
    submitAiDecision as buildRelayAiDecision,
    submitPlayerOperations as buildRelayPlayerOperations,
} from '../../src/services/client/online/onlineGameSync.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, gameStarted, setPaused } from '../../src/store/gameSlice.js';
import roomReducer, { setOnlineMode, setStateVersion } from '../../src/store/roomSlice.js';

const GLOBAL_SESSIONS_KEY = '__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__';
const OPEN_STATE = globalThis.WebSocket?.OPEN ?? 1;
const wireClone = (value) => JSON.parse(JSON.stringify(value));

let activeRuntimeClient = null;

/**
 * Isolates each virtual browser client's battlefield registry map and engine instance
 * inside a single Node process so Host and Guest maintain separate authoritative vs
 * replica BattlefieldSimulation instances under the same battlefieldSessionId.
 * Re-entrant for nested dispatches and synchronous cross-client loopback deliveries.
 */
function withClientRuntime(client, fn) {
    if (activeRuntimeClient === client) return fn();
    const registry = globalThis[GLOBAL_SESSIONS_KEY] ?? (globalThis[GLOBAL_SESSIONS_KEY] = new Map());
    const previousClient = activeRuntimeClient;
    const savedOutsideSessions = previousClient ? null : [...registry.entries()];
    const savedEngine = getEngineInstance();
    if (previousClient) {
        previousClient.sessions.clear();
        for (const [id, sim] of registry.entries()) previousClient.sessions.set(id, sim);
    }
    registry.clear();
    for (const [id, sim] of client.sessions.entries()) registry.set(id, sim);
    setEngineInstance(client.engine);
    activeRuntimeClient = client;
    try {
        return fn();
    } finally {
        client.sessions.clear();
        for (const [id, sim] of registry.entries()) client.sessions.set(id, sim);
        registry.clear();
        if (previousClient) {
            for (const [id, sim] of previousClient.sessions.entries()) registry.set(id, sim);
        } else {
            for (const [id, sim] of savedOutsideSessions) registry.set(id, sim);
        }
        setEngineInstance(savedEngine);
        activeRuntimeClient = previousClient;
    }
}

function disposeClientRuntime(client) {
    withClientRuntime(client, () => {
        for (const sessionId of [...client.sessions.keys()]) {
            disposeBattlefieldSimulation(sessionId);
        }
    });
}

class LoopbackRoomRelay {
    constructor({ roomId = 'rm_loopback', roomCode = 'SH-LOOP01', factionsConfig = {} } = {}) {
        this.roomId = roomId;
        this.roomCode = roomCode;
        this.status = 'lobby';
        this.hostPlayerId = null;
        this.isPaused = false;
        this.stateVersion = 0;
        this.checkpointVersion = 0;
        this.cachedGameState = null;
        this.cachedCampaignMap = null;
        this.deltaHistory = [];
        this.players = new Map();
        this.clients = new Map();
        this.connected = new Set();
        this.factionsConfig = structuredClone(factionsConfig);
        this.pendingRelays = new Map();
        this.relaySeq = 0;
        this.wireLog = [];
    }

    lobbyDto() {
        return {
            roomId: this.roomId,
            roomCode: this.roomCode,
            roomName: 'Loopback Acceptance Room',
            isPublic: false,
            hasPassword: false,
            status: this.status,
            maxPlayers: 8,
            factionCount: Math.max(2, Object.keys(this.factionsConfig).length),
            hostPlayerId: this.hostPlayerId,
            players: [...this.players.values()].map((seat) => ({ ...seat })),
            factionsConfig: structuredClone(this.factionsConfig),
        };
    }

    attachClient(client, { factionId = null, isHost = false } = {}) {
        const seat = {
            id: client.playerId,
            name: client.playerName,
            factionId,
            connected: true,
            isReady: true,
            lastSyncedVersion: 0,
        };
        this.players.set(client.playerId, seat);
        this.clients.set(client.playerId, client);
        this.connected.add(client.playerId);
        if (isHost || !this.hostPlayerId) this.hostPlayerId = client.playerId;
        client.attachRelay(this);
        this.deliverTo(client.playerId, {
            type: 'room_joined',
            roomId: this.roomId,
            roomCode: this.roomCode,
            myFactionId: factionId,
            isHost: this.hostPlayerId === client.playerId,
            lobby: this.lobbyDto(),
        });
        this.broadcastLobby(client.playerId);
    }

    broadcastLobby(excludePlayerId = null) {
        const msg = { type: 'lobby_state', lobby: this.lobbyDto() };
        for (const playerId of this.connected) {
            if (excludePlayerId && playerId === excludePlayerId) continue;
            this.deliverTo(playerId, msg);
        }
    }

    deliverTo(playerId, payload) {
        if (!this.connected.has(playerId)) return false;
        const client = this.clients.get(playerId);
        if (!client) return false;
        const frame = wireClone(payload);
        this.wireLog.push({ to: playerId, type: frame.type, payload: frame });
        client.receive(frame);
        return true;
    }

    buildMissingDeltas(sinceVersion) {
        if (sinceVersion === this.stateVersion) return [];
        if (sinceVersion <= 0 || sinceVersion > this.stateVersion || this.deltaHistory.length === 0) return null;
        const missing = [];
        let expectedBase = sinceVersion;
        for (const frame of this.deltaHistory) {
            if (frame.stateVersion <= sinceVersion) continue;
            if (frame.baseVersion !== expectedBase) return null;
            missing.push(frame);
            expectedBase = frame.stateVersion;
        }
        return expectedBase === this.stateVersion ? missing : null;
    }

    buildFullSyncPayload() {
        const trailing = this.stateVersion > this.checkpointVersion
            ? this.buildMissingDeltas(this.checkpointVersion)
            : null;
        return {
            type: 'game_full_sync',
            roomId: this.roomId,
            stateVersion: this.stateVersion,
            checkpointVersion: this.checkpointVersion,
            isPaused: this.isPaused,
            game: this.cachedGameState,
            ...(trailing?.length ? { trailingDeltas: trailing } : {}),
        };
    }

    buildCatchupPayload(sinceVersion) {
        if (sinceVersion > 0 && sinceVersion === this.stateVersion) {
            return { type: 'sync_up_to_date', roomId: this.roomId, stateVersion: this.stateVersion, isPaused: this.isPaused };
        }
        if (sinceVersion > 0) {
            const missing = this.buildMissingDeltas(sinceVersion);
            if (missing?.length) {
                return {
                    type: 'game_delta_batch',
                    roomId: this.roomId,
                    fromVersion: sinceVersion,
                    toVersion: this.stateVersion,
                    stateVersion: this.stateVersion,
                    isPaused: this.isPaused,
                    deltas: missing,
                };
            }
        }
        return this.buildFullSyncPayload();
    }

    disconnect(playerId) {
        this.connected.delete(playerId);
        const seat = this.players.get(playerId);
        if (!seat) return;
        seat.connected = false;
        const client = this.clients.get(playerId);
        if (client) client.ws.readyState = 3;
        if (playerId === this.hostPlayerId && this.status === 'running') {
            this.isPaused = true;
            if (this.cachedGameState) this.cachedGameState.isPaused = true;
            for (const otherId of this.connected) {
                this.deliverTo(otherId, {
                    type: 'host_connection_status',
                    roomId: this.roomId,
                    hostConnected: false,
                    isPaused: true,
                });
            }
        }
        this.broadcastLobby();
    }

    reconnect(playerId, { lastStateVersion = 0 } = {}) {
        const seat = this.players.get(playerId);
        const client = this.clients.get(playerId);
        if (!seat || !client) throw new Error('Unknown player seat');
        seat.connected = true;
        this.connected.add(playerId);
        client.ws.readyState = OPEN_STATE;
        this.deliverTo(playerId, {
            type: 'room_joined',
            roomId: this.roomId,
            roomCode: this.roomCode,
            myFactionId: seat.factionId,
            isHost: playerId === this.hostPlayerId,
            lobby: this.lobbyDto(),
        });
        if (this.cachedGameState && this.status === 'running') {
            const catchup = this.buildCatchupPayload(lastStateVersion);
            seat.lastSyncedVersion = this.stateVersion;
            this.deliverTo(playerId, catchup);
        }
        this.broadcastLobby(playerId);
    }

    leaveRoom(playerId, { deliverFullSyncBeforeLobby = false } = {}) {
        this.connected.delete(playerId);
        const seat = this.players.get(playerId);
        if (!seat) return;
        seat.connected = false;
        const client = this.clients.get(playerId);
        if (client) client.ws.readyState = 3;
        let promotedId = null;
        if (playerId === this.hostPlayerId) {
            const next = [...this.players.values()].find((candidate) => candidate.connected && candidate.id !== playerId)
                ?? [...this.players.values()].find((candidate) => candidate.id !== playerId)
                ?? null;
            this.hostPlayerId = next?.id ?? null;
            promotedId = next?.id ?? null;
        }
        if (deliverFullSyncBeforeLobby && promotedId && this.cachedGameState) {
            this.players.get(promotedId).lastSyncedVersion = this.stateVersion;
            this.deliverTo(promotedId, this.buildFullSyncPayload());
        }
        this.broadcastLobby();
        if (!deliverFullSyncBeforeLobby && promotedId && this.cachedGameState) {
            this.players.get(promotedId).lastSyncedVersion = this.stateVersion;
            this.deliverTo(promotedId, this.buildFullSyncPayload());
        }
    }

    setSeatFaction(playerId, factionId) {
        const seat = this.players.get(playerId);
        if (!seat) throw new Error('Unknown player seat');
        seat.factionId = factionId;
        this.broadcastLobby();
    }

    setAiRunner(factionId, ownerPlayerId) {
        this.factionsConfig[factionId] = {
            ...(this.factionsConfig[factionId] ?? {}),
            aiOwnerPlayerId: ownerPlayerId ?? null,
        };
        this.broadcastLobby();
    }

    handleClientSend(playerId, rawMsg) {
        const msg = wireClone(rawMsg);
        const seat = this.players.get(playerId);
        if (!seat || !this.connected.has(playerId)) {
            return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '未连接到房间。' };
        }
        switch (msg.type) {
            case 'publish_full_state': {
                if (playerId !== this.hostPlayerId) {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '仅房主可发布状态。' };
                }
                this.status = 'running';
                this.stateVersion = Math.max(this.stateVersion + 1, Number(msg.stateVersion) || 1);
                this.checkpointVersion = this.stateVersion;
                this.deltaHistory = [];
                this.isPaused = Boolean(msg.isPaused);
                this.cachedGameState = wireClone(msg.game);
                if (msg.game?.campaignMap) this.cachedCampaignMap = wireClone(msg.game.campaignMap);
                for (const p of this.players.values()) {
                    if (p.id === playerId || this.connected.has(p.id)) p.lastSyncedVersion = this.stateVersion;
                }
                this.broadcastLobby();
                const full = this.buildFullSyncPayload();
                for (const otherId of this.connected) {
                    if (otherId !== playerId) this.deliverTo(otherId, full);
                }
                return { type: 'action_ack', requestId: msg.requestId, ok: true, stateVersion: this.stateVersion };
            }
            case 'publish_delta': {
                if (playerId !== this.hostPlayerId || this.status !== 'running' || !msg.delta) return null;
                const baseVersion = Number(msg.baseVersion) || this.stateVersion;
                const nextVersion = Number(msg.stateVersion) || baseVersion + 1;
                if (nextVersion <= this.stateVersion) return null;
                const frame = { baseVersion, stateVersion: nextVersion, isPaused: Boolean(msg.isPaused), delta: msg.delta };
                this.deltaHistory.push(frame);
                this.stateVersion = nextVersion;
                this.isPaused = frame.isPaused;
                seat.lastSyncedVersion = nextVersion;
                for (const otherId of this.connected) {
                    if (otherId === playerId) continue;
                    const otherSeat = this.players.get(otherId);
                    if (otherSeat.lastSyncedVersion === baseVersion) {
                        this.deliverTo(otherId, {
                            type: 'game_delta_sync',
                            roomId: this.roomId,
                            baseVersion,
                            stateVersion: nextVersion,
                            isPaused: frame.isPaused,
                            delta: frame.delta,
                        });
                    } else {
                        this.deliverTo(otherId, this.buildCatchupPayload(otherSeat.lastSyncedVersion));
                    }
                    otherSeat.lastSyncedVersion = nextVersion;
                }
                return null;
            }
            case 'publish_checkpoint': {
                if (playerId !== this.hostPlayerId || this.status !== 'running' || !msg.game) return null;
                const ver = Number(msg.stateVersion) || this.stateVersion;
                if (ver < this.checkpointVersion) return null;
                const merged = wireClone(msg.game);
                if (merged.campaignMap) this.cachedCampaignMap = wireClone(merged.campaignMap);
                else if (this.cachedCampaignMap) merged.campaignMap = wireClone(this.cachedCampaignMap);
                this.cachedGameState = merged;
                this.checkpointVersion = ver;
                if (ver > this.stateVersion) this.stateVersion = ver;
                this.isPaused = Boolean(msg.isPaused);
                return null;
            }
            case 'request_full_sync': {
                if (this.cachedGameState) {
                    seat.lastSyncedVersion = this.stateVersion;
                    this.deliverTo(playerId, this.buildFullSyncPayload());
                }
                return null;
            }
            case 'request_missing_deltas': {
                if (this.cachedGameState) {
                    const catchup = this.buildCatchupPayload(Number(msg.sinceVersion) || 0);
                    seat.lastSyncedVersion = this.stateVersion;
                    this.deliverTo(playerId, catchup);
                }
                return null;
            }
            case 'submit_player_operations': {
                if (this.status !== 'running') {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '当前战局未在运行中。' };
                }
                if (!seat.factionId || seat.factionId !== msg.factionId) {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '你只能指挥自己认领的势力。' };
                }
                if (msg.metadata?.expectedHostPlayerId && msg.metadata.expectedHostPlayerId !== this.hostPlayerId) {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '对局房主已变化，请重新获取计划。' };
                }
                if (!this.hostPlayerId || !this.connected.has(this.hostPlayerId)) {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '房主当前离线，暂时无法处理指令。' };
                }
                const relayId = `rly_${++this.relaySeq}`;
                let ack = null;
                this.pendingRelays.set(relayId, (resolvedAck) => { ack = resolvedAck; });
                this.deliverTo(this.hostPlayerId, {
                    type: 'relay_player_operations',
                    roomId: this.roomId,
                    relayId,
                    fromPlayerId: playerId,
                    factionId: msg.factionId,
                    actions: msg.actions,
                    metadata: msg.metadata,
                });
                return ack ?? { type: 'action_ack', requestId: msg.requestId, ok: false, error: '房主未返回回执。' };
            }
            case 'submit_ai_decision': {
                if (this.status !== 'running') {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '当前战局未在运行中。' };
                }
                const isHumanClaimed = [...this.players.values()].some((p) => p.factionId === msg.factionId);
                const aiOwner = this.factionsConfig?.[msg.factionId]?.aiOwnerPlayerId;
                const authorized = !isHumanClaimed && (aiOwner ? aiOwner === playerId : playerId === this.hostPlayerId);
                if (!authorized) {
                    return { type: 'action_ack', requestId: msg.requestId, ok: false, error: '你无权为该 AI 势力提交推理决策。' };
                }
                const relayId = `rly_${++this.relaySeq}`;
                let ack = null;
                this.pendingRelays.set(relayId, (resolvedAck) => { ack = resolvedAck; });
                this.deliverTo(this.hostPlayerId, {
                    type: 'relay_ai_decision',
                    roomId: this.roomId,
                    relayId,
                    fromPlayerId: playerId,
                    factionId: msg.factionId,
                    decision: msg.decision,
                    aiMeta: msg.aiMeta,
                });
                return ack ?? { type: 'action_ack', requestId: msg.requestId, ok: false, error: '房主未返回 AI 回执。' };
            }
            case 'relay_action_ack': {
                if (playerId !== this.hostPlayerId) return null;
                const resolver = this.pendingRelays.get(msg.relayId);
                this.pendingRelays.delete(msg.relayId);
                resolver?.({
                    type: 'action_ack',
                    ok: Boolean(msg.ok),
                    ...(msg.error ? { error: msg.error } : {}),
                    ...(msg.playerOperationFeedback !== undefined ? { playerOperationFeedback: msg.playerOperationFeedback } : {}),
                    ...(msg.aiDecisionReceipt ? { aiDecisionReceipt: msg.aiDecisionReceipt } : {}),
                });
                return null;
            }
            default:
                return null;
        }
    }
}

function createVirtualClient(t, { playerId, playerName }) {
    const engine = new RealtimeSimulationEngine();
    const state = {
        game: gameReducer(undefined, { type: '@@INIT' }),
        room: roomReducer(undefined, setOnlineMode(true)),
    };
    const sessions = new Map();
    const client = {
        playerId,
        playerName,
        engine,
        sessions,
        relay: null,
        ws: { readyState: OPEN_STATE },
        lastSyncedVersion: 0,
        lastPublishedGame: null,
        lastCheckpointWallMs: 0,
        lastCheckpointCampaignMap: null,
        checkpointDeltaSize: 0,
        awaitingHostSync: false,
        pendingGapResync: false,
        matchFinishedReported: false,
        pendingRequests: new Map(),
        syncLocalAiConfigurationsToController() {},
        getPlayerName: () => playerName,
        getState: () => state,
        get game() { return state.game.game; },
        get room() { return state.room; },
        get sim() {
            return withClientRuntime(client, () => getBattlefieldSimulation(state.game.game?.battlefieldSessionId));
        },
        attachRelay(relay) {
            client.relay = relay;
            client.ws.readyState = OPEN_STATE;
        },
        dispatch(action) {
            if (!action || typeof action !== 'object') return action;
            return withClientRuntime(client, () => {
                if (action.type?.startsWith('game/')) {
                    state.game = gameReducer(state.game, action);
                } else if (action.type?.startsWith('room/')) {
                    state.room = roomReducer(state.room, action);
                }
                return action;
            });
        },
        _sendRaw(payload) {
            if (!client.relay || client.ws.readyState !== OPEN_STATE) return false;
            client.relay.handleClientSend(client.playerId, payload);
            return true;
        },
        _sendRequest(payload) {
            if (!client.relay || client.ws.readyState !== OPEN_STATE) {
                return { type: 'action_ack', ok: false, error: '联机通道未连接。' };
            }
            return client.relay.handleClientSend(client.playerId, { ...payload, requestId: `req_${Date.now()}` });
        },
        receive(msg) {
            withClientRuntime(client, () => handleMessage(client, msg));
        },
        _handleHostRelayedPlayerOperations(msg) {
            return handleHostRelayedPlayerOperations(client, msg);
        },
        _handleHostRelayedAiEvent(type, msg) {
            return handleHostRelayedAiEvent(client, type, msg);
        },
        requestFullSync() {
            return client._sendRaw({ type: 'request_full_sync' });
        },
        requestMissingDeltas(sinceVersion = client.lastSyncedVersion) {
            return client._sendRaw({ type: 'request_missing_deltas', sinceVersion });
        },
        publishFullState(gameState) {
            return withClientRuntime(client, () => {
                const enabled = enableStrategicCommand(gameState);
                client.dispatch(gameStarted(enabled));
                const nextVersion = Math.max(1, client.lastSyncedVersion + 1);
                client.lastSyncedVersion = nextVersion;
                const wireGame = buildOnlineGameState(client.game);
                client.lastPublishedGame = wireGame;
                client.lastCheckpointWallMs = Date.now();
                client.lastCheckpointCampaignMap = wireGame.campaignMap;
                client.checkpointDeltaSize = 0;
                client.awaitingHostSync = false;
                client.dispatch(setStateVersion(nextVersion));
                return client._sendRequest({
                    type: 'publish_full_state',
                    stateVersion: nextVersion,
                    isPaused: Boolean(client.game.isPaused),
                    game: wireGame,
                });
            });
        },
        publishDeltaFromState(nextGame, options = {}) {
            return withClientRuntime(client, () => publishDeltaFromState(client, nextGame ?? client.game, options));
        },
        publishDelta(options = {}) {
            return client.publishDeltaFromState(client.game, options);
        },
        advanceHost(dtMs = 250, { publish = true, forceCheckpoint = false } = {}) {
            return withClientRuntime(client, () => {
                assert.equal(client.room.isHost, true, 'Only host may advance authoritative simulation');
                const next = client.engine.advanceSimulation(client.game, dtMs);
                state.game = { ...state.game, game: next };
                if (publish) publishDeltaFromState(client, next, { forceCheckpoint });
                return next;
            });
        },
        ensureMutableGame() {
            if (state.game.game && Object.isFrozen(state.game.game)) {
                state.game = { ...state.game, game: structuredClone(state.game.game) };
            }
            return state.game.game;
        },
        submitDirectPlayerOps(factionId, actions, metadata = {}) {
            return withClientRuntime(client, () => {
                assert.equal(client.room.isHost, true, 'Direct ops require host authority');
                const next = client.engine.submitPlayerOperations(client.game, factionId, actions, metadata);
                state.game = { ...state.game, game: next };
                publishDeltaFromState(client, next);
                return next.playerOperationFeedback;
            });
        },
        submitRemotePlayerOps(factionId, actions, metadata = {}) {
            return withClientRuntime(client, () => buildRelayPlayerOperations(client, { factionId, actions, metadata }));
        },
        submitRemoteAiDecision(factionId, decision, aiMeta = {}) {
            return withClientRuntime(client, () => buildRelayAiDecision(client, { factionId, decision, aiMeta }));
        },
        snapshotPublic() {
            return withClientRuntime(client, () => snapshotBattlefieldForState(client.game, { includePrivateHistory: false }));
        },
    };
    t.after(() => disposeClientRuntime(client));
    return client;
}

function createSandboxGame(client, { mapSeed = 'LOOPBACK-DUAL-01', factionSpecs = [
    { name: 'Blue Union', isHuman: true },
    { name: 'Red Accord', isHuman: true },
], startingEra = ERA_IDS.MODERN, regionCount = 48, archetype = 'coastal_rim', sessionId = null } = {}) {
    return withClientRuntime(client, () => {
        const raw = buildProceduralCampaignGameState(factionSpecs, {
            pixelSandbox: true,
            startingEra,
            frontierFounding: false,
            regionCount,
            archetype,
            mapSeed,
        });
        if (sessionId) raw.battlefieldSessionId = sessionId;
        const initialized = client.engine.initializeState(enableStrategicCommand(raw));
        initialized.aiControls = {
            llmStrategyEnabled: true,
            worldAutonomyEnabled: false,
            localFactionPlannerEnabled: false,
        };
        return initialized;
    });
}

test('1. Host & guest delta sync for construction/production/research/transport/medical orders with single settlement', (t) => {
    const relay = new LoopbackRoomRelay({
        factionsConfig: {
            faction_1: { name: 'Blue Union' },
            faction_2: { name: 'Red Accord' },
        },
    });
    const host = createVirtualClient(t, { playerId: 'pl_host', playerName: 'HostCommander' });
    const guest = createVirtualClient(t, { playerId: 'pl_guest', playerName: 'GuestCommander' });
    relay.attachClient(host, { factionId: 'faction_1', isHost: true });
    relay.attachClient(guest, { factionId: 'faction_2', isHost: false });

    const initialGame = createSandboxGame(host, { mapSeed: 'DUAL-SYNC-ORDERS-01' });
    const f1Regions = Object.values(initialGame.territories).filter((row) => row.owner === 'faction_1').map((row) => row.id);
    const f2Regions = Object.values(initialGame.territories).filter((row) => row.owner === 'faction_2').map((row) => row.id);
    assert.ok(f1Regions.length >= 2 && f2Regions.length >= 2);
    const [f1Origin, f1Dest] = f1Regions;
    const [f2Origin, f2Dest] = f2Regions;

    withClientRuntime(host, () => {
        const sim = getBattlefieldSimulation(initialGame.battlefieldSessionId);
        initialGame.factions.faction_1.money = 12000;
        initialGame.factions.faction_2.money = 12000;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.food = 120;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.fuel = 40;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f1Dest}`].storage.food = 0;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f2Origin}`].storage.food = 120;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f2Origin}`].storage.fuel = 40;
        initialGame.totalWarSandbox.settlements.byId[`settlement:${f2Dest}`].storage.food = 0;
        assert.ok(queueTransportVehicleBuild(sim, initialGame, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false }).ok);
        assert.ok(queueTransportVehicleBuild(sim, initialGame, 'faction_2', 'road', { count: 1, immediate: true, chargeCost: false }).ok);
    });

    const startAck = host.publishFullState(initialGame);
    assert.equal(startAck.ok, true);
    assert.equal(guest.room.stateVersion, 1);
    assert.equal(guest.sim.isRemoteReplica, true);

    // A. Host submits research (via faction plan), construction, production, and road freight for faction_1.
    const researchSelection = withClientRuntime(host, () => {
        const options = buildFactionPlanOptions(host.game, 'faction_1');
        const option = options.find((row) => row.scope === 'research');
        assert.ok(option, 'Must expose an available research plan option');
        return issueFactionPlanSelection(host.game, 'faction_1', options, { optionId: option.id });
    });
    const hostResearchFb = host.submitDirectPlayerOps('faction_1', [{
        type: ACTION_TYPES.APPLY_FACTION_PLAN,
        selection: researchSelection,
        endpoint: false,
    }]);
    assert.equal(hostResearchFb.accepted, 1);
    const chosenTechId = host.game.factions.faction_1.technology.researching.technologyId;
    // Replaying the exact same plan must be rejected (single settlement).
    const replayResearchFb = host.submitDirectPlayerOps('faction_1', [{
        type: ACTION_TYPES.APPLY_FACTION_PLAN,
        selection: researchSelection,
        endpoint: false,
    }]);
    assert.equal(replayResearchFb.accepted, 0);

    const hostGoalFb = host.submitDirectPlayerOps('faction_1', [
        { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'build_structures', territoryId: f1Dest, siteKind: 'hospital', count: 1, requestId: 'host-build-hosp' },
        { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'production_target', territoryId: f1Origin, resourceType: 'wood', targetOutput: 2, requestId: 'host-prod-wood' },
    ]);
    assert.equal(hostGoalFb.accepted, 2);

    const f1MoneyAfterGoals = host.game.factions.faction_1.money;

    // B. Guest submits relayed construction, production, and transport stockpile goals for faction_2 + duplicate retry!
    const guestOrders = [
        { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'build_structures', territoryId: f2Dest, siteKind: 'residential_block', count: 1, requestId: 'guest-build-home-1' },
        { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'production_target', territoryId: f2Origin, resourceType: 'wood', targetOutput: 2, requestId: 'guest-prod-wood-1' },
        { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'stockpile_target', territoryId: f2Dest, resourceType: 'food', stockTarget: 16, requestId: 'guest-supply-food-1' },
    ];
    const guestAck = guest.submitRemotePlayerOps('faction_2', guestOrders);
    assert.equal(guestAck.ok, true, guestAck.error);
    assert.equal(guestAck.playerOperationFeedback.accepted, 3);
    const f2ReservedAfterFirst = host.game.factions.faction_2.reservedMoney ?? 0;
    const f2GoalCountAfterFirst = [...host.sim.autonomyGoals.values()].filter((g) => g.factionId === 'faction_2').length;
    assert.equal(f2GoalCountAfterFirst, 3);

    // Retry the exact same requestIds -> idempotent single settlement (no duplicate goals or double reservation).
    const retryAck = guest.submitRemotePlayerOps('faction_2', guestOrders);
    assert.equal(retryAck.ok, true, retryAck.error);
    assert.deepEqual(retryAck.playerOperationFeedback.goalReceipts, guestAck.playerOperationFeedback.goalReceipts);
    assert.equal([...host.sim.autonomyGoals.values()].filter((g) => g.factionId === 'faction_2').length, 3);
    assert.equal(host.game.factions.faction_2.reservedMoney ?? 0, f2ReservedAfterFirst);

    // C. Host dispatches a physical road shipment + triggers medical trauma on faction_1, then advances and publishes deltas.
    const f1OriginBeforeShip = host.game.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.food;
    const f1FuelBeforeShip = host.game.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.fuel;
    let convoyId = null;
    let injuredUid = null;
    withClientRuntime(host, () => {
        const mutableGame = host.ensureMutableGame();
        const sim = host.sim;
        const dispatch = dispatchSettlementSupplyOrder(sim, mutableGame, 'faction_1', {
            originTerritory: f1Origin,
            targetTerritory: f1Dest,
            resource: 'food',
            amount: 12,
            transportMode: 'road',
            keepReserve: false,
        });
        assert.equal(dispatch.ok, true, dispatch.error);
        convoyId = dispatch.convoy.id;
        assert.equal(mutableGame.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.food, f1OriginBeforeShip - 12);
        assert.equal(mutableGame.totalWarSandbox.settlements.byId[`settlement:${f1Origin}`].storage.fuel, f1FuelBeforeShip - 1);

        const city = Object.values(mutableGame.worldSites.byId).find((s) => s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === 'faction_1');
        const woundedIdx = sim.spawnUnit({
            factionId: 'faction_1', role: ROLE.CIVILIAN, x: city.planeX + 0.004, y: city.planeY,
            campaignMap: mutableGame.campaignMap, exactPosition: true, ignoreFactionLimit: true,
        });
        assert.ok(woundedIdx >= 0);
        injuredUid = sim.unitUid[woundedIdx];
        sim.hp[woundedIdx] = sim.maxHp[woundedIdx] * 0.45;
        const wound = recordMedicalTrauma(sim, woundedIdx, sim.maxHp[woundedIdx] * 0.55);
        assert.ok(wound);
        wound.fieldKit = 0;
        wound.requested = true;
    });
    host.publishDelta();
    for (let step = 0; step < 4; step += 1) host.advanceHost(250);

    // Verify Guest received incremental deltas (not full-sync fallback) and converged to identical public state.
    assert.ok(relay.wireLog.some((entry) => entry.to === guest.playerId && entry.type === 'game_delta_sync'));
    assert.equal(guest.room.stateVersion, host.room.stateVersion);
    assert.equal(guest.game.factions.faction_1.technology.researching.technologyId, chosenTechId);
    const hospitalGoal = [...host.sim.autonomyGoals.values()].find((goal) => (
        goal.factionId === 'faction_1' && goal.kind === 'build_structures' && goal.siteKind === 'hospital'
    ));
    assert.equal(hospitalGoal.siteIds.length, 1);
    assert.ok(hospitalGoal.moneyUsed > 0);
    assert.equal(host.game.factions.faction_1.money, f1MoneyAfterGoals - hospitalGoal.moneyUsed);
    assert.equal(guest.game.factions.faction_1.money, host.game.factions.faction_1.money);
    assert.equal(guest.game.factions.faction_1.reservedMoney ?? 0, host.game.factions.faction_1.reservedMoney ?? 0);
    assert.equal(guest.sim.autonomyGoals.size, host.sim.autonomyGoals.size);
    assert.ok(guest.sim.convoys.some((c) => c.id === convoyId));
    assert.ok(guest.sim.findUnitIdxByUid(injuredUid) >= 0);
    assert.equal(guest.sim.isRemoteReplica, true);
    assert.equal(withClientRuntime(guest, () => guest.sim.advanceRenderFrame(0.1, guest.game)), 0);
    assert.deepEqual(guest.snapshotPublic(), host.snapshotPublic());
    // Private humanCostByFaction created by recordMedicalTrauma on Host must NOT leak onto Guest replica.
    assert.ok(host.sim.humanCostByFaction.has('faction_1'));
    assert.equal(guest.sim.humanCostByFaction.size, 0);
});

test('2. Mid-transport & mid-medical-evacuation disconnect, reconnect, and host takeover preserve UIDs, seats, cargo, uncommitted stock, beds, and single billing', (t) => {
    const relay = new LoopbackRoomRelay({
        factionsConfig: {
            faction_1: { name: 'Blue Union' },
            faction_2: { name: 'Red Accord' },
        },
    });
    const host = createVirtualClient(t, { playerId: 'pl_host', playerName: 'HostOne' });
    const guest = createVirtualClient(t, { playerId: 'pl_guest', playerName: 'GuestTwo' });
    relay.attachClient(host, { factionId: 'faction_1', isHost: true });
    relay.attachClient(guest, { factionId: 'faction_2', isHost: false });

    const game = createSandboxGame(host, {
        mapSeed: 'MOTOR-POOL-LOOP-01',
        archetype: 'continental',
        regionCount: 44,
        sessionId: 'bf_dual_takeover_med_cargo',
    });

    const f1Territories = Object.values(game.territories).filter((row) => row.owner === 'faction_1');
    assert.ok(f1Territories.length >= 2);
    const originCity = Object.values(game.worldSites.byId).find((s) => s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === 'faction_1');
    const originRegion = originCity.regionId;
    const destCity = Object.values(game.worldSites.byId).find((s) => s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === 'faction_1' && s.regionId !== originRegion);
    assert.ok(originCity && destCity);
    const destRegion = destCity.regionId;

    const hospitalId = 'takeover-hospital';
    let cargoConvoyId = null;
    let evacCarId = null;
    let evacPatientIdx = -1;
    let evacPatientUid = null;
    let evacMedicIdx = -1;
    let evacMedicUid = null;
    let bedPatientIdx = -1;
    let bedPatientUid = null;
    let driverUid = null;

    withClientRuntime(host, () => {
        const sim = getBattlefieldSimulation(game.battlefieldSessionId);
        // Flatten a clean dry-land corridor around originCity for deterministic medical vehicle pickup/drive/admission.
        const footprint = getSiteFootprint(originCity, { campaignMap: game.campaignMap, eraIndex: 3 });
        const anchor = getSiteFootprintWorkPoint(footprint, 0.28, metresToWorld(6));
        const gx = Math.floor(anchor[0] * SOVEREIGNTY_W) + 6;
        const gy = Math.floor(anchor[1] * SOVEREIGNTY_H) + 7;
        const coords = (dx, dy) => [(gx + dx + 0.5) / SOVEREIGNTY_W, (gy + dy + 0.5) / SOVEREIGNTY_H];
        const ground = {};
        for (let dy = -4; dy <= 4; dy += 1) {
            for (let dx = -6; dx <= 12; dx += 1) {
                ground[(gy + dy) * SOVEREIGNTY_W + gx + dx] = { kind: 'land', regionId: originRegion };
            }
        }
        game.campaignMap = withSandboxTerrainEdits(game.campaignMap, ground);
        const [hx, hy] = coords(8, 0);
        const [px, py] = coords(-2, -1);
        game.worldSites.byId[hospitalId] = {
            id: hospitalId,
            kind: WORLD_SITE_KINDS.HOSPITAL,
            ownerFactionId: 'faction_1',
            regionId: originRegion,
            planeX: hx,
            planeY: hy,
            level: 1,
            hp: 325,
            maxHp: 325,
            status: 'operational',
        };
        game.worldSites.byId['takeover-motor-pool'] = {
            id: 'takeover-motor-pool',
            kind: WORLD_SITE_KINDS.MOTOR_POOL,
            ownerFactionId: 'faction_1',
            regionId: originRegion,
            planeX: px,
            planeY: py,
            level: 1,
            hp: 260,
            maxHp: 260,
            status: 'operational',
        };
        game.worldSites.structureRevision = (game.worldSites.structureRevision ?? 0) + 1;
        sim._syncSiteSpatialCache(game);

        const originStorage = game.totalWarSandbox.settlements.byId[`settlement:${originRegion}`].storage;
        const destStorage = game.totalWarSandbox.settlements.byId[`settlement:${destRegion}`].storage;
        Object.assign(originStorage, { medicine: 20, food: 80, fuel: 20, wood: 40 });
        Object.assign(destStorage, { medicine: 0, food: 0, fuel: 10 });

        assert.ok(sim.buildTransportVehicle(game, 'faction_1', 'road', { count: 2, immediate: true, chargeCost: false }).ok);
        ensureFactionTransportFleet(sim, 'faction_1').road.crewManaged = 1;

        // 1. Dispatch an inter-city food cargo convoy (12 food + 1 departure fuel).
        const cargoDispatch = dispatchSettlementSupplyOrder(sim, game, 'faction_1', {
            originTerritory: originRegion,
            targetTerritory: destRegion,
            resource: 'food',
            amount: 12,
            transportMode: 'road',
            keepReserve: false,
        });
        assert.equal(cargoDispatch.ok, true, cargoDispatch.error);
        cargoConvoyId = cargoDispatch.convoy.id;

        // 2. Spawn an already-admitted bed occupant inside the hospital (1/3 beds occupied).
        const spawnAt = (role, dx, dy) => {
            const [x, y] = coords(dx, dy);
            const idx = sim.spawnUnit({
                factionId: 'faction_1', role, x, y, campaignMap: game.campaignMap,
                exactPosition: true, ignoreFactionLimit: true,
            });
            assert.ok(idx >= 0);
            sim.aliveIndices[sim.aliveListLen++] = idx;
            return idx;
        };
        bedPatientIdx = spawnAt(ROLE.CIVILIAN, 7.8, 0.2);
        bedPatientUid = sim.unitUid[bedPatientIdx];
        sim.maxHp[bedPatientIdx] = 600;
        sim.hp[bedPatientIdx] = 10;
        sim.medicalWoundsByUnit.set(bedPatientIdx, {
            uid: bedPatientUid,
            stabilized: true,
            bleedPerSec: 0,
            inHospital: hospitalId,
        });

        // 3. Spawn field casualty, medic, and nearby driver for road medical evacuation.
        evacPatientIdx = spawnAt(ROLE.CIVILIAN, 0, 0);
        evacPatientUid = sim.unitUid[evacPatientIdx];
        evacMedicIdx = spawnAt(ROLE.MEDIC, 0.12, 0.09);
        evacMedicUid = sim.unitUid[evacMedicIdx];
        spawnAt(ROLE.CIVILIAN, -1.55, -1);
        sim.hp[evacPatientIdx] = sim.maxHp[evacPatientIdx] * 0.55;
        const trauma = recordMedicalTrauma(sim, evacPatientIdx, sim.maxHp[evacPatientIdx] * 0.45);
        Object.assign(trauma, { fieldKit: 0, requested: true });
        sim.medicalHospitals.set(hospitalId, { nextStaffAt: 10000 });
    });

    assert.equal(host.publishFullState(game).ok, true);

    // Step until the medical vehicle has loaded driver, embarked patient & medic, paid fuel once, and entered 'drive'.
    let evacCar = null;
    withClientRuntime(host, () => {
        const mutableGame = host.ensureMutableGame();
        const sim = host.sim;
        for (let frame = 0; frame < 2400; frame += 1) {
            sim._fixedStep(0.05, mutableGame, { deferStateWrites: true });
            flushMedicalStateWrites(sim, mutableGame);
            evacCar = sim.convoys.find((c) => c.purpose === 'medical_evacuation');
            if (evacCar?.medicalStage === 'drive'
                && sim.embarkedFerryId[evacPatientIdx] === evacCar.id
                && sim.embarkedFerryId[evacMedicIdx] === evacCar.id) {
                break;
            }
        }
        assert.ok(evacCar && evacCar.medicalStage === 'drive', 'Medical evacuation must reach mid-drive');
        evacCarId = evacCar.id;
        assert.equal(evacCar.medicalFuelLoaded, true);
        const crew = sim.equipmentCrews.get(evacCar.crewKey);
        const seatedDriver = crew?.members?.find((m) => m?.phase === 'seated');
        assert.ok(seatedDriver, 'Driver must be seated in medical vehicle before takeover');
        driverUid = seatedDriver.uid;
    });

    // Sync mid-evacuation checkpoint to room, then test Guest disconnect -> missed deltas -> reconnect batch catch-up.
    host.publishDelta({ forceCheckpoint: true });
    const versionBeforeGuestDrop = guest.room.stateVersion;
    relay.disconnect(guest.playerId);

    for (let tick = 0; tick < 3; tick += 1) {
        withClientRuntime(host, () => {
            const mutableGame = host.ensureMutableGame();
            host.sim._fixedStep(0.05, mutableGame, { deferStateWrites: true });
            flushMedicalStateWrites(host.sim, mutableGame);
        });
        host.publishDelta();
    }
    assert.ok(host.room.stateVersion >= versionBeforeGuestDrop + 3);

    // Guest reconnects with its lastSyncedVersion and catches up cleanly via game_delta_batch.
    relay.reconnect(guest.playerId, { lastStateVersion: guest.lastSyncedVersion });
    assert.ok(relay.wireLog.some((entry) => entry.to === guest.playerId && entry.type === 'game_delta_batch'));
    assert.equal(guest.room.stateVersion, host.room.stateVersion);
    assert.equal(guest.sim.embarkedFerryId[evacPatientIdx], evacCarId);
    assert.equal(guest.sim.embarkedFerryId[evacMedicIdx], evacCarId);

    // Record exact pre-takeover resource balances (uncommitted admission food/medicine & cargo not yet delivered).
    const preTakeoverOriginStorage = structuredClone(host.game.totalWarSandbox.settlements.byId[`settlement:${originRegion}`].storage);
    const preTakeoverDestStorage = structuredClone(host.game.totalWarSandbox.settlements.byId[`settlement:${destRegion}`].storage);
    assert.equal(getMedicalWound(host.sim, evacPatientIdx).inHospital, undefined);
    assert.equal(preTakeoverDestStorage.food, 0, 'In-transit cargo must not be credited prior to arrival');

    // Temporary Host disconnect pauses Guest, then Host reconnects.
    relay.disconnect(host.playerId);
    assert.equal(guest.getState().game.isPaused, true);
    relay.reconnect(host.playerId, { lastStateVersion: host.lastSyncedVersion });

    // Host leaves -> Guest takes over as authoritative Host (including out-of-order fullSync-before-lobby resilience).
    relay.leaveRoom(host.playerId, { deliverFullSyncBeforeLobby: true });
    assert.equal(guest.room.isHost, true);
    assert.equal(guest.awaitingHostSync, false);
    assert.equal(guest.sim.isRemoteReplica, false, 'Promoted host must hold an authoritative BattlefieldSimulation');

    // Verify all entities, UIDs, seats, cargo, uncommitted stock, and occupied hospital beds survived takeover intact.
    withClientRuntime(guest, () => {
        const mutableGame = guest.ensureMutableGame();
        const sim = guest.sim;
        assert.equal(sim.findUnitIdxByUid(evacPatientUid), evacPatientIdx);
        assert.equal(sim.findUnitIdxByUid(evacMedicUid), evacMedicIdx);
        assert.equal(sim.findUnitIdxByUid(bedPatientUid), bedPatientIdx);
        assert.equal(sim.embarkedFerryId[evacPatientIdx], evacCarId);
        assert.equal(sim.embarkedFerryId[evacMedicIdx], evacCarId);
        const restoredCar = sim.convoys.find((c) => c.id === evacCarId);
        assert.ok(restoredCar && restoredCar.medicalStage === 'drive' && restoredCar.medicalFuelLoaded);
        const restoredDriver = sim.equipmentCrews.get(restoredCar.crewKey)?.members?.find((m) => m?.phase === 'seated');
        assert.equal(restoredDriver?.uid, driverUid);

        const restoredCargo = sim.convoys.find((c) => c.id === cargoConvoyId);
        assert.ok(restoredCargo && restoredCargo.shipment?.cargo?.food === 12);
        assert.equal(getMedicalWound(sim, bedPatientIdx)?.inHospital, hospitalId);
        assert.equal(getMedicalWound(sim, evacPatientIdx)?.inHospital, undefined);
        assert.deepEqual(mutableGame.totalWarSandbox.settlements.byId[`settlement:${originRegion}`].storage, preTakeoverOriginStorage);
        assert.deepEqual(mutableGame.totalWarSandbox.settlements.byId[`settlement:${destRegion}`].storage, preTakeoverDestStorage);
        assert.equal(humanCareSnapshot(sim, mutableGame, 'faction_1', originRegion).clinics[originRegion].occupied, 1);

        // New authoritative host completes the medical evacuation and admits the patient ONCE!
        for (let frame = 0; frame < 2400; frame += 1) {
            sim._fixedStep(0.05, mutableGame, { deferStateWrites: true });
            flushMedicalStateWrites(sim, mutableGame);
            if (getMedicalWound(sim, evacPatientIdx)?.inHospital === hospitalId) break;
        }
        assert.equal(getMedicalWound(sim, evacPatientIdx)?.inHospital, hospitalId);

        const afterOrigin = mutableGame.totalWarSandbox.settlements.byId[`settlement:${originRegion}`].storage;
        // Departure fuel was already billed on the original host before takeover -> zero extra fuel charged on new host!
        assert.equal(afterOrigin.fuel, preTakeoverOriginStorage.fuel, 'Fuel must not be double-billed after host takeover');
        // Admission medicine (2) & food (2) billed exactly once upon actual hospital admission.
        assert.equal(afterOrigin.medicine, preTakeoverOriginStorage.medicine - 2);
        assert.equal(afterOrigin.food, preTakeoverOriginStorage.food - 2);

        const clinicView = humanCareSnapshot(sim, mutableGame, 'faction_1', originRegion);
        assert.equal(clinicView.clinics[originRegion].occupied, 2, 'Both pre-existing and newly admitted patients occupy beds');
        assert.equal(clinicView.admissionMedicine, 2);
        assert.equal(clinicView.admissionFood, 2);
        // Flushing again is idempotent (single settlement).
        flushMedicalStateWrites(sim, mutableGame);
        assert.equal(mutableGame.totalWarSandbox.settlements.byId[`settlement:${originRegion}`].storage.medicine, preTakeoverOriginStorage.medicine - 2);
    });

    // New host publishes post-takeover delta; former host rejoins as non-host guest and observes the completed admission.
    guest.publishDelta({ forceCheckpoint: true });
    relay.reconnect(host.playerId, { lastStateVersion: 0 });
    assert.equal(host.room.isHost, false);
    assert.equal(host.sim.isRemoteReplica, true);
    assert.equal(getMedicalWound(host.sim, evacPatientIdx)?.inHospital, hospitalId);
    assert.equal(getMedicalWound(host.sim, bedPatientIdx)?.inHospital, hospitalId);
    assert.deepEqual(host.snapshotPublic(), guest.snapshotPublic());
});

test('3. Permission matrix: same-faction seat vs opposing faction vs observer vs revoked seat and district/plan revocation', (t) => {
    const relay = new LoopbackRoomRelay({
        factionsConfig: {
            faction_1: { name: 'Blue Union' },
            faction_2: { name: 'Red Accord' },
            faction_3: { name: 'Neutral AI', aiOwnerPlayerId: 'pl_red' },
        },
    });
    const host = createVirtualClient(t, { playerId: 'pl_host', playerName: 'BlueHost' });
    const red = createVirtualClient(t, { playerId: 'pl_red', playerName: 'RedGuest' });
    const observer = createVirtualClient(t, { playerId: 'pl_obs', playerName: 'Spectator' });
    relay.attachClient(host, { factionId: 'faction_1', isHost: true });
    relay.attachClient(red, { factionId: 'faction_2', isHost: false });
    relay.attachClient(observer, { factionId: null, isHost: false });

    const game = createSandboxGame(host, {
        mapSeed: 'PERMISSION-MATRIX-01',
        factionSpecs: [
            { name: 'Blue Union', isHuman: true },
            { name: 'Red Accord', isHuman: true },
            { name: 'Neutral AI', isHuman: false },
        ],
    });
    const blueRegion = Object.values(game.territories).find((row) => row.owner === 'faction_1').id;
    const redRegion = Object.values(game.territories).find((row) => row.owner === 'faction_2').id;
    const aiRegion = Object.values(game.territories).find((row) => row.owner === 'faction_3').id;

    withClientRuntime(host, () => {
        const sim = getBattlefieldSimulation(game.battlefieldSessionId);
        assert.ok(recordHumanCareCost(sim, 'faction_1', blueRegion, { admissionMedicine: 6, admissionFood: 4 }));
        assert.ok(recordHumanCareCost(sim, 'faction_2', redRegion, { admissionMedicine: 14, admissionFood: 10 }));
        game.aiDecisionRecords = {
            local_private_review: {
                id: 'local_private_review',
                factionId: 'faction_1',
                reasoningSummary: 'public-summary-only',
                civicReview: { privateReason: 'host-local-secret' },
            },
        };
    });

    assert.equal(host.publishFullState(game).ok, true);

    // 1. Public wire projection strictly strips private humanCostByFaction and local civicReview.
    const wireJson = JSON.stringify(relay.wireLog.filter((entry) => entry.type === 'game_full_sync'));
    assert.doesNotMatch(wireJson, /humanCostByFaction|civicReview|host-local-secret/);
    assert.equal(red.sim.humanCostByFaction.size, 0);
    assert.equal(observer.sim.humanCostByFaction.size, 0);

    // 2. Private humanCostByFaction & MCP snapshot isolation across factions and remote replicas.
    withClientRuntime(host, () => {
        const blueLedger = humanCareSnapshot(host.sim, host.game, 'faction_1', blueRegion);
        assert.equal(blueLedger.admissionMedicine, 6);
        assert.equal(blueLedger.admissionFood, 4);
        assert.equal(humanCareSnapshot(host.sim, host.game, 'faction_1', redRegion), null);
        assert.equal(humanCareSnapshot(host.sim, host.game, 'faction_1').regions[redRegion], undefined);

        const redLedger = humanCareSnapshot(host.sim, host.game, 'faction_2', redRegion);
        assert.equal(redLedger.admissionMedicine, 14);
        assert.equal(humanCareSnapshot(host.sim, host.game, 'faction_2', blueRegion), null);

        const blueMcp = buildMcpFactionSnapshot(host.game, 'faction_1');
        const redMcp = buildMcpFactionSnapshot(host.game, 'faction_2');
        assert.equal(blueMcp.factionId, 'faction_1');
        assert.equal(redMcp.factionId, 'faction_2');
        assert.ok(blueMcp.assetCatalog.every((item) => item.type !== 'site' || host.game.worldSites.byId[item.id]?.ownerFactionId === 'faction_1'));
        assert.ok(redMcp.assetCatalog.every((item) => item.type !== 'site' || host.game.worldSites.byId[item.id]?.ownerFactionId === 'faction_2'));
        assert.doesNotMatch(JSON.stringify(redMcp), /host-local-secret/);
    });
    // Remote clients (even for their own faction!) never fabricate local private ledgers on non-authoritative replicas.
    assert.equal(withClientRuntime(red, () => humanCareSnapshot(red.sim, red.game, 'faction_2')), null);
    assert.equal(withClientRuntime(observer, () => humanCareSnapshot(observer.sim, observer.game, 'faction_1')), null);

    // 3. Command permission matrix: authorized seat succeeds; opposing faction and observer are rejected.
    const validRedOrder = [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'hold_region',
        territoryId: redRegion,
        requestId: 'red-own-hold-1',
    }];
    assert.equal(red.submitRemotePlayerOps('faction_2', validRedOrder).ok, true);

    const crossFactionAttempt = red.submitRemotePlayerOps('faction_1', [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'hold_region',
        territoryId: blueRegion,
        requestId: 'red-forged-blue-1',
    }]);
    assert.equal(crossFactionAttempt.ok, false);
    assert.match(crossFactionAttempt.error, /只能指挥自己认领的势力/);

    const observerAttempt = observer.submitRemotePlayerOps('faction_1', [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'hold_region',
        territoryId: blueRegion,
        requestId: 'obs-forged-1',
    }]);
    assert.equal(observerAttempt.ok, false);
    assert.match(observerAttempt.error, /只能指挥自己认领的势力/);

    // Direct host-side defense-in-depth rejects spoofed relayed packets even if relay check were bypassed.
    let directHostAck = null;
    withClientRuntime(host, () => {
        const originalSend = host._sendRaw;
        host._sendRaw = (msg) => { directHostAck = msg; return true; };
        try {
            handleHostRelayedPlayerOperations(host, {
                relayId: 'spoof_1',
                fromPlayerId: red.playerId,
                factionId: 'faction_1',
                actions: [{ type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'hold_region', territoryId: blueRegion, requestId: 'spoof-op' }],
                metadata: { strategicCommandVersion: STRATEGIC_COMMAND_VERSION, battlefieldSessionId: host.game.battlefieldSessionId },
            });
        } finally {
            host._sendRaw = originalSend;
        }
    });
    assert.equal(directHostAck.ok, false);
    assert.match(directHostAck.error, /只能指挥自己认领的势力/);

    // 4. Seat revocation immediately rejects subsequent commands & AI runner revocation rejects subsequent AI decisions.
    const aiHoldDecision = {
        commandIntents: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId: aiRegion, requestId: 'ai-f3-hold' }],
    };
    assert.equal(red.submitRemoteAiDecision('faction_3', aiHoldDecision, { source: 'mcp', mcpCommandId: 'mcp-f3-1' }).ok, true);

    relay.setSeatFaction(red.playerId, null);
    relay.setAiRunner('faction_3', null);
    assert.equal(red.room.myFactionId, null);

    const postRevokePlayerOp = red.submitRemotePlayerOps('faction_2', [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'hold_region',
        territoryId: redRegion,
        requestId: 'red-after-revoke',
    }]);
    assert.equal(postRevokePlayerOp.ok, false);
    assert.match(postRevokePlayerOp.error, /只能指挥自己认领的势力/);

    const postRevokeAiOp = red.submitRemoteAiDecision('faction_3', {
        commandIntents: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId: aiRegion, requestId: 'ai-f3-after-revoke' }],
    }, { source: 'mcp', mcpCommandId: 'mcp-f3-after-revoke' });
    assert.equal(postRevokeAiOp.ok, false);
    assert.match(postRevokeAiOp.error, /无权/);

    // Host-side defense-in-depth also rejects direct relayed AI decision after runner revocation.
    let directAiAck = null;
    withClientRuntime(host, () => {
        const originalSend = host._sendRaw;
        host._sendRaw = (msg) => { directAiAck = msg; return true; };
        try {
            handleHostRelayedAiEvent(host, 'relay_ai_decision', {
                relayId: 'spoof_ai_1',
                fromPlayerId: red.playerId,
                factionId: 'faction_3',
                decision: aiHoldDecision,
                aiMeta: {
                    source: 'mcp',
                    mcpCommandId: 'spoof-ai-cmd',
                    strategicCommandVersion: STRATEGIC_COMMAND_VERSION,
                    battlefieldSessionId: host.game.battlefieldSessionId,
                },
            });
        } finally {
            host._sendRaw = originalSend;
        }
    });
    assert.equal(directAiAck.ok, false);
    assert.match(directAiAck.error, /无权/);

    // 5. Endpoint plan scope revocation & district ownership revocation immediately invalidate subsequent re-queries.
    assert.equal(host.submitDirectPlayerOps('faction_1', [{
        type: ACTION_TYPES.CONFIGURE_THEATER_STAFF,
        endpointPlanScopes: ['research'],
    }]).accepted, 1);
    const grantedPlan = withClientRuntime(host, () => {
        const opts = buildFactionPlanOptions(host.game, 'faction_1');
        const researchOpt = opts.find((o) => o.scope === 'research');
        assert.ok(researchOpt);
        return issueFactionPlanSelection(host.game, 'faction_1', opts, { optionId: researchOpt.id });
    });
    assert.equal(host.submitDirectPlayerOps('faction_1', [{
        type: ACTION_TYPES.CONFIGURE_THEATER_STAFF,
        endpointPlanScopes: [],
    }]).accepted, 1);
    const revokedPlanFb = host.submitDirectPlayerOps('faction_1', [{
        type: ACTION_TYPES.APPLY_FACTION_PLAN,
        selection: grantedPlan,
        endpoint: true,
    }]);
    assert.equal(revokedPlanFb.accepted, 0);
    assert.match(revokedPlanFb.rejectedReasons[0], /授权/);

    // District ownership transfer immediately revokes former owner's private district query without leaking history to new owner.
    withClientRuntime(host, () => {
        const transferred = {
            ...host.game,
            territories: {
                ...host.game.territories,
                [blueRegion]: { ...host.game.territories[blueRegion], owner: 'faction_2' },
            },
        };
        assert.equal(humanCareSnapshot(host.sim, transferred, 'faction_1', blueRegion), null);
        assert.equal(humanCareSnapshot(host.sim, transferred, 'faction_1').regions[blueRegion], undefined);
        assert.equal(humanCareSnapshot(host.sim, transferred, 'faction_2', blueRegion).admissionMedicine, 0);
    });

    // Stale expectedHostPlayerId after host takeover is immediately rejected.
    relay.setSeatFaction(red.playerId, 'faction_2');
    const oldHostId = host.playerId;
    relay.leaveRoom(host.playerId);
    assert.equal(red.room.isHost, true);
    relay.reconnect(host.playerId, { lastStateVersion: 0 });
    const staleHostAttempt = host.submitRemotePlayerOps('faction_1', [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'hold_region',
        territoryId: blueRegion,
        requestId: 'stale-host-op',
    }], { expectedHostPlayerId: oldHostId });
    assert.equal(staleHostAttempt.ok, false);
    assert.match(staleHostAttempt.error, /房主已变化/);
});

test('4. Ceasefire / evacuation / shelter-recovery 3-save settlement comparison from one cold baseline (5.3)', (t) => {
    const OWNER = 'faction_1';
    const ENEMY = 'faction_2';
    const SOURCE = 'sector_001';
    const DISTRICT = 'sector_002';
    const STEP_MS = 250;
    const HORIZON_SEC = 240;
    const RELOAD_SEC = 60;

    // Build ONE shared war-damaged town baseline, then export a real cold save payload to seed all 3 branches identically.
    const seedEngine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([
        { name: 'Haven', isHuman: true },
        { name: 'Raider', isHuman: false },
    ], {
        pixelSandbox: true,
        startingEra: 'modern',
        frontierFounding: false,
        regionCount: 48,
        archetype: 'coastal_rim',
        mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'bf_three_save_ceasefire_baseline';
    const baseState = seedEngine.initializeState(enableStrategicCommand(raw));
    const baseSim = getBattlefieldSimulation(baseState.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(baseState.battlefieldSessionId));

    baseState.aiControls = { llmStrategyEnabled: false, worldAutonomyEnabled: false, localFactionPlannerEnabled: false };
    baseSim._lastSocietyConvertSec = 1000;
    baseSim._lastAutoLogisticsSec = 1000;
    for (let i = 0; i < baseSim.capacity; i += 1) {
        if (baseSim.alive[i]) baseSim.killUnit(i, -1);
    }
    baseSim.aliveListLen = 0;
    baseSim.humanCostByFaction.clear();
    baseState.factions[OWNER].money = 20000;

    const commitDiplomacyRelation = (targetState, res) => {
        assert.equal(res.ok, true, res.reason);
        targetState.totalWarSandbox = {
            ...targetState.totalWarSandbox,
            diplomacy: {
                ...(targetState.totalWarSandbox.diplomacy ?? {}),
                relations: {
                    ...(targetState.totalWarSandbox.diplomacy?.relations ?? {}),
                    [res.relationKey]: res.relation,
                },
            },
        };
    };

    // Active war between OWNER and ENEMY at t=0.
    commitDiplomacyRelation(baseState, declareWar(baseState, OWNER, ENEMY, { nowMs: 0, reason: 'border_raid' }));
    baseSim._refreshWarMask(baseState);

    for (const id of baseState.totalWarSandbox.settlements.byFactionId[OWNER]) {
        const row = baseState.totalWarSandbox.settlements.byId[id];
        Object.assign(row.storage, {
            medicine: row.territoryId === SOURCE ? 60 : 0,
            food: row.territoryId === SOURCE ? 180 : row.territoryId === DISTRICT ? 94 : 44,
            // Isolate relief from local medical production in the affected district.
            industrial_materials: row.territoryId === DISTRICT ? 0 : 100,
            wood: 100,
            stone: 100,
            fuel: 100,
        });
    }

    const city = baseState.worldSites.byId[`site:city:${DISTRICT}`];
    const place = (kind, dx, dy) => {
        const spot = findNonOverlappingSiteSpot(baseState, {
            factionId: OWNER,
            kind,
            desiredX: city.planeX + dx,
            desiredY: city.planeY + dy,
            existingSites: baseState.worldSites.byId,
            startRingWorld: 0.1,
            maxRingWorld: 6,
            ringStepWorld: 0.25,
            acceptSpot: (x, y) => querySovereigntyAtPlane(baseState, x, y).regionId === DISTRICT,
        });
        assert.ok(spot, kind);
        const result = constructWorldSiteAtPoint(baseState, {
            factionId: OWNER,
            kind,
            planeX: spot[0],
            planeY: spot[1],
            chargeCost: false,
            immediateOperational: true,
        });
        assert.ok(result.ok, `${kind}: ${result.error}`);
        return result.site;
    };
    const clinic = place('hospital', 0.024, 0.008);
    const home = place('residential_block', -0.024, 0.010);
    const farm = place('farmstead', -0.025, -0.018);
    assert.equal(damageWorldSite(baseState, home.id, 10000).destroyed, true);

    const workpoint = (site, metres) => getSiteFootprintWorkPoint(getSiteFootprint(site, {
        campaignMap: baseState.campaignMap,
        eraIndex: 3,
    }), 0.32, metresToWorld(metres));
    const spawn = (factionId, role, [x, y]) => {
        const idx = baseSim.spawnUnit({
            factionId, role, x, y, campaignMap: baseState.campaignMap,
            exactPosition: true, ignoreFactionLimit: true,
        });
        assert.ok(idx >= 0);
        baseSim.aliveIndices[baseSim.aliveListLen++] = idx;
        return idx;
    };

    const patient = spawn(OWNER, ROLE.WORKER, workpoint(clinic, 4));
    const patientUid = baseSim.unitUid[patient];
    baseSim.homeSiteId[patient] = home.id;
    baseSim.hp[patient] = baseSim.maxHp[patient] * 0.43;
    const wound = recordMedicalTrauma(baseSim, patient, baseSim.maxHp[patient] * 0.57, {
        hitZone: TRAUMA_HIT_ZONES.LEFT_LEG, forceAmputation: true,
    });
    assert.ok(wound);
    wound.fieldKit = 0;
    wound.requested = true;

    spawn(OWNER, ROLE.MEDIC, workpoint(clinic, 5));
    spawn(OWNER, ROLE.MEDIC, workpoint(clinic, 7));
    for (let n = 0; n < 5; n += 1) spawn(OWNER, ROLE.WORKER, workpoint(city, 8 + n));

    const resident = spawn(OWNER, ROLE.CIVILIAN, workpoint(city, 3));
    const residentUid = baseSim.unitUid[resident];
    baseSim.homeSiteId[resident] = home.id;
    baseSim.taskState[resident] = TASK.CIV_FLEE_REFUGE;
    const [farmX, farmY] = workpoint(farm, 2);
    baseSim.civilianRefuges.set(resident, {
        uid: residentUid,
        factionId: OWNER,
        siteId: city.id,
        slot: 0,
        room: false,
        phase: 'assembly',
        target: [baseSim.x[resident], baseSim.y[resident]],
        dangerAt: 0,
        sampleAt: 0,
        rescanAt: 0,
        suspended: { task: TASK.CIV_FARMING, siteId: farm.id, goalX: farmX, goalY: farmY },
    });

    // Place a hostile patrol right near the farmstead (within shelter hazard radius 0.022, out of town center fire)
    // so continued war keeps the resident pinned in shelter while a ceasefire clears warBits and releases shelter!
    const raider = spawn(ENEMY, ROLE.RIFLEMAN, [farm.planeX - 0.008, farm.planeY]);
    const raiderUid = baseSim.unitUid[raider];
    baseSim.ammo[raider] = 0;

    assert.ok(queueTransportVehicleBuild(baseSim, baseState, OWNER, 'road', {
        count: 2, immediate: true, chargeCost: false,
    }).ok);

    baseSim._lastStateRef = baseState;
    sampleRegionalRecovery(baseSim, baseState);
    const sharedBaselineSave = wireClone(buildSavePayload({ state: { game: { game: baseState } } }));
    disposeBattlefieldSimulation(baseState.battlefieldSessionId);

    function runBranch({ ceasefire, relief }) {
        const engine = new RealtimeSimulationEngine();
        let state = gameReducer(gameReducer(undefined, gameLoadedFromSave(wireClone(sharedBaselineSave))), setPaused(false)).game;
        let sim = getBattlefieldSimulation(state.battlefieldSessionId);
        t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
        sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = 1000;

        const opening = humanCareSnapshot(sim, state, OWNER, DISTRICT).recovery[DISTRICT][0];
        const residentSlot = sim.findUnitIdxByUid(residentUid);
        const patientSlot = sim.findUnitIdxByUid(patientUid);
        const raiderSlot = sim.findUnitIdxByUid(raiderUid);
        assert.ok(residentSlot >= 0 && patientSlot >= 0 && raiderSlot >= 0);

        if (ceasefire) {
            state = structuredClone(state);
            commitDiplomacyRelation(state, proposeCeasefire(state, OWNER, ENEMY, {
                nowMs: 0, durationMs: 600_000, reason: 'humanitarian_truce',
            }));
            sim._refreshWarMask(state);
        }
        if (relief) {
            const housing = districtRecoveryNeeds(sim, state, OWNER, DISTRICT).find((need) => need.siteKind === 'residential_block');
            assert.ok(housing);
            state = engine.submitPlayerOperations(state, OWNER, [
                { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'stockpile_target', territoryId: DISTRICT, resourceType: 'medicine', stockTarget: 12, priority: 3, cargoBudget: 96 },
                { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'stockpile_target', territoryId: DISTRICT, resourceType: 'food', stockTarget: 112, priority: 2, cargoBudget: 96 },
                { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: housing.kind, territoryId: DISTRICT, siteKind: housing.siteKind, count: housing.count, priority: housing.priority, moneyBudget: 5000 },
            ]);
            assert.equal(state.playerOperationFeedback.accepted, 3);
        }

        let leftRefugeSec = null;
        let patrolUid = raiderUid;
        for (let elapsedMs = 0; elapsedMs < HORIZON_SEC * 1000; elapsedMs += STEP_MS) {
            // The control branch models an ongoing patrol. Reinforce casualties
            // so losing the original scout does not end the local threat.
            let liveRaider = sim.findUnitIdxByUid(patrolUid);
            if (!ceasefire && liveRaider < 0) {
                liveRaider = sim.spawnUnit({
                    factionId: ENEMY, role: ROLE.RIFLEMAN, x: farm.planeX - 0.008, y: farm.planeY,
                    campaignMap: state.campaignMap, exactPosition: true, ignoreFactionLimit: true,
                });
                assert.ok(liveRaider >= 0);
                patrolUid = sim.unitUid[liveRaider];
            }
            if (!ceasefire && liveRaider >= 0 && sim.alive[liveRaider]) {
                sim.x[liveRaider] = farm.planeX - 0.008;
                sim.y[liveRaider] = farm.planeY;
                sim.vx[liveRaider] = sim.vy[liveRaider] = 0;
                sim.ammo[liveRaider] = 0;
            }
            if (elapsedMs === RELOAD_SEC * 1000) {
                const beforeReload = humanCareSnapshot(sim, state, OWNER, DISTRICT).recovery[DISTRICT];
                const midSave = wireClone(buildSavePayload({ state: { game: { game: state } } }));
                disposeBattlefieldSimulation(state.battlefieldSessionId);
                state = gameReducer(gameReducer(undefined, gameLoadedFromSave(midSave)), setPaused(false)).game;
                sim = getBattlefieldSimulation(state.battlefieldSessionId);
                sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = 1000;
                assert.deepEqual(humanCareSnapshot(sim, state, OWNER, DISTRICT).recovery[DISTRICT], beforeReload);
            }
            state = engine.advanceSimulation(state, STEP_MS);
            const liveResident = sim.findUnitIdxByUid(residentUid);
            if (liveResident >= 0 && !sim.civilianRefuges.has(liveResident)) {
                leftRefugeSec ??= Number(sim.simTimeSec.toFixed(2));
            }
        }

        const snapshot = humanCareSnapshot(sim, state, OWNER, DISTRICT);
        const liveResident = sim.findUnitIdxByUid(residentUid);
        const residency = Object.values(state.worldSites.byId).filter((site) => (
            site.kind === 'residential_block' && site.status === 'operational'
            && site.ownerFactionId === OWNER && site.regionId === DISTRICT
        )).length;
        const relation = getDiplomaticRelation(state, OWNER, ENEMY);
        return {
            opening,
            diplomacy: relation.state,
            leftRefugeSec,
            stillSheltering: liveResident >= 0 && sim.civilianRefuges.has(liveResident),
            cases: snapshot.civilians,
            costs: [snapshot.admissionMedicine, snapshot.admissionFood],
            residency,
            summary: snapshot.recovery[DISTRICT].at(-1),
            stamps: snapshot.recovery[DISTRICT].map((row) => row.atSec),
            receipts: (sim.settlementShipmentHistory[OWNER] ?? [])
                .filter(entry => entry.targetTerritory === DISTRICT && entry.status === 'delivered')
                .map(({ settledAtSec, deliveredCargo }) => ({ atSec: settledAtSec, ...deliveredCargo })),
            admittedAt: snapshot.recent.find(event => event.kind === 'admitted' && event.group === 'civilians')?.atSec,
            medicine: state.totalWarSandbox.settlements.byId[`settlement:${DISTRICT}`].storage.medicine,
            food: state.totalWarSandbox.settlements.byId[`settlement:${DISTRICT}`].storage.food,
        };
    }

    const ceasefireAndRelief = runBranch({ ceasefire: true, relief: true });
    const ceasefireOnly = runBranch({ ceasefire: true, relief: false });
    const continuedWar = runBranch({ ceasefire: false, relief: false });
    t.diagnostic(JSON.stringify({ ceasefireAndRelief, ceasefireOnly, continuedWar }));

    // All three cold-loaded saves share the exact same opening state and continuous 12s recovery timeline across t=60s reload.
    assert.deepEqual(ceasefireAndRelief.opening, ceasefireOnly.opening);
    assert.deepEqual(ceasefireOnly.opening, continuedWar.opening);
    const expectedStamps = Array.from({ length: 20 }, (_, index) => (index + 1) * 12);
    for (const branch of [ceasefireAndRelief, ceasefireOnly, continuedWar]) {
        assert.deepEqual(branch.stamps, expectedStamps);
    }

    // Diplomacy state contrast: A & B in ceasefire, C remains in active war.
    assert.equal(ceasefireAndRelief.diplomacy, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(ceasefireOnly.diplomacy, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(continuedWar.diplomacy, DIPLOMACY_STATES.WAR);

    // Branch A (ceasefire + relief): exits shelter, receives medicine, admits & recovers casualty once, rebuilds housing.
    assert.ok(ceasefireAndRelief.leftRefugeSec >= 6 && ceasefireAndRelief.leftRefugeSec <= 30);
    assert.equal(ceasefireAndRelief.stillSheltering, false);
    assert.equal(ceasefireAndRelief.cases.evacuated, 1);
    assert.equal(ceasefireAndRelief.cases.admitted, 1);
    assert.equal(ceasefireAndRelief.cases.recovered, 1);
    const medicineReceipt = ceasefireAndRelief.receipts.find(receipt => receipt.medicine > 0);
    assert.ok(medicineReceipt?.atSec > RELOAD_SEC && ceasefireAndRelief.admittedAt >= medicineReceipt.atSec);
    assert.deepEqual(ceasefireAndRelief.costs, [2, 2]);
    assert.equal(ceasefireAndRelief.residency, 1);
    assert.equal(ceasefireAndRelief.summary.unavailable, 0);

    // Branch B (ceasefire only, no relief): exits shelter and stabilizes field casualty, but zero inpatient admission/housing.
    assert.ok(ceasefireOnly.leftRefugeSec >= 6 && ceasefireOnly.leftRefugeSec <= 30);
    assert.equal(ceasefireOnly.stillSheltering, false);
    assert.equal(ceasefireOnly.cases.stabilized, 1);
    assert.equal(ceasefireOnly.cases.admitted, 0);
    assert.equal(ceasefireOnly.cases.recovered, 0);
    assert.deepEqual(ceasefireOnly.costs, [0, 0]);
    assert.equal(ceasefireOnly.residency, 0);
    assert.ok(ceasefireAndRelief.medicine > ceasefireOnly.medicine);
    assert.ok(ceasefireAndRelief.receipts.some(receipt => receipt.food > 0));
    assert.ok(!ceasefireOnly.receipts.some(receipt => receipt.medicine > 0));

    // Branch C (continued war): hostile presence keeps resident pinned in shelter, elevating unavailable population vs ceasefire.
    assert.equal(continuedWar.stillSheltering, true);
    assert.equal(continuedWar.leftRefugeSec, null);
    assert.equal(continuedWar.cases.admitted, 0);
    assert.equal(continuedWar.cases.recovered, 0);
    assert.equal(continuedWar.residency, 0);
    assert.ok(continuedWar.summary.unavailable > ceasefireAndRelief.summary.unavailable);
    assert.ok(continuedWar.summary.unavailable > ceasefireOnly.summary.unavailable);
    assert.ok(ceasefireAndRelief.summary.working > continuedWar.summary.working);
});
