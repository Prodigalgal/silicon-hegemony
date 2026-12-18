/**
 * @file OnlineGameClient.js
 * @description 纯转发 + 增量同步联机客户端（对接 JDK 25 + Spring Boot 4.2 虚拟线程后端）：
 * - 零 STOMP/SockJS 依赖，同源自适应 /silicon-hegemony/api/mp 与 wss://.../silicon-hegemony/ws
 * - 房主执行本地推演后仅计算并发送微小状态增量（publish_delta），服务端按每位玩家缺失版本精准补发
 * - 静默周期性提交 checkpoint（不广播，仅用于 SQLite 持久化与新加入/大幅掉线恢复）
 * - AI 请求完全由各玩家在自己浏览器发起（API Key 仅保存在本机 localStorage，绝不上传服务端）
 */

import { GameClient } from './GameClient.js';
import { enableStrategicCommand, STRATEGIC_COMMAND_VERSION } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { readLocalPlayerAiSecrets, readStoredIdentity, saveLocalPlayerAiSecret, saveStoredIdentity } from './online/onlinePlayerPreferences.js';
import { setUserInfo } from '../../store/userSlice.js';
import { AIServiceController } from '../../ai/runtime/AIServiceController.js';
import { leaveRoomState, resetRoom, setConnectionStatus, setOnlineMode, setServerInfo, setStateVersion } from '../../store/roomSlice.js';
import { clearOnlineActionBridge, setOnlineActionBridge } from './onlineActionBridge.js';
import {
    aiControlSwitchChanged,
    gameStarted,
    resetGame as resetGameAction,
    setPaused as setPausedAction,
    simulationSpeedChanged,
} from '../../store/gameSlice.js';
import { resetHistory } from '../../store/historySlice.js';
import { getEngineInstance, setEngineInstance } from '../../engine/engineInstance.js';
import { RealtimeSimulationEngine } from '../../engine/RealtimeSimulationEngine.js';
import { createInitialGameState, normalizeStartLocationConfig } from '../../game/utils.js';
import { DEFAULT_CAMPAIGN_REGION_COUNT } from '../../game/campaignMap/campaignMapGenerator.js';
import {
    handleHostRelayedAiEvent,
    handleHostRelayedPlayerOperations,
    handleMessage,
    publishAiLiveProgress,
    buildOnlineGameState,
    publishDeltaFromState,
    publishMatchFinishedReport,
    publishTelemetry,
    requestFullSync,
    submitAiDecision,
    submitAiFailure,
    submitAiThinking,
    submitPlayerOperations,
} from './online/onlineGameSync.js';

export { readLocalPlayerAiSecrets, saveLocalPlayerAiSecret } from './online/onlinePlayerPreferences.js';

const PING_INTERVAL_MS = 10_000;

const REQUEST_TIMEOUT_MS = 15_000;

export function resolveMultiplayerEndpoints(explicitBase = null) {
    const envOverride = explicitBase
        || globalThis.process?.env?.NEXT_PUBLIC_MP_SERVER_URL
        || '';
    const trimmed = String(envOverride || '').trim().replace(/\/+$/, '');
    if (trimmed) {
        const wsOrigin = trimmed.replace(/^http/i, 'ws');
        return {
            apiBase: `${trimmed}/api/mp`,
            wsUrl: `${wsOrigin}/ws`,
        };
    }

    if (typeof window !== 'undefined' && window.location) {
        const { protocol, host, pathname = '' } = window.location;
        const basePath = pathname.startsWith('/silicon-hegemony') ? '/silicon-hegemony' : '';
        const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
        return {
            apiBase: `${protocol}//${host}${basePath}/api/mp`,
            wsUrl: `${wsProto}//${host}${basePath}/ws`,
        };
    }

    return {
        apiBase: 'http://127.0.0.1:8080/silicon-hegemony/api/mp',
        wsUrl: 'ws://127.0.0.1:8080/silicon-hegemony/ws',
    };
}

export class OnlineGameClient extends GameClient {
    static instance = null;

    constructor(dispatch, getState, options = {}) {
        super(dispatch, getState);
        this.isOnline = true;
        this.onExitToMainMenu = options.onExitToMainMenu ?? null;
        this.explicitServerUrl = options.serverUrl ?? null;

        this.ws = null;
        this.connectPromise = null;
        this.isDisconnecting = false;
        this.reconnectAttempts = 0;
        this.reconnectTimer = null;
        this.pingTimer = null;
        this.pendingRequests = new Map();
        this.requestSeq = 0;
        this.activeRoomIdOrCode = null;
        this.activeRoomPassword = null;

        // 增量同步状态游标
        this.lastSyncedVersion = 0;
        this.lastPublishedGame = null;
        this.lastCheckpointWallMs = 0;
        this.matchFinishedReported = false;
        this.pendingGapResync = false;

        const stored = readStoredIdentity();
        this.playerId = stored.playerId;
        this.playerToken = stored.playerToken;
        if (stored.playerName) {
            this.dispatch(setUserInfo({ id: stored.playerId, name: stored.playerName }));
        }

        AIServiceController.init({ dispatch, getState });
        this.dispatch(setOnlineMode(true));
        setOnlineActionBridge(this);
        OnlineGameClient.instance = this;
    }

    static getInstance(dispatch, getState, options = {}) {
        if (!OnlineGameClient.instance || OnlineGameClient.instance.isDisconnecting) {
            OnlineGameClient.instance = new OnlineGameClient(dispatch, getState, options);
            return OnlineGameClient.instance;
        }
        OnlineGameClient.instance.dispatch = dispatch;
        OnlineGameClient.instance.getState = getState;
        if (options.onExitToMainMenu) {
            OnlineGameClient.instance.onExitToMainMenu = options.onExitToMainMenu;
        }
        AIServiceController.init({ dispatch, getState });
        OnlineGameClient.instance.dispatch(setOnlineMode(true));
        setOnlineActionBridge(OnlineGameClient.instance);
        return OnlineGameClient.instance;
    }

    getEndpoints() {
        return resolveMultiplayerEndpoints(this.explicitServerUrl);
    }

    getPlayerName() {
        const stateName = this.getState?.()?.user?.name;
        const clean = String(stateName || '').trim();
        return clean || '指挥官';
    }

    /**
     * 合并大厅公开势力配置与本机浏览器 localStorage 中私有的 AI 凭据（绝不上传服务端），
     * 并自动为战局中动态叛变分裂出的子阵营继承其原阵营的 AI 指挥端点。
     */
    getAiConfigurations() {
        const state = this.getState?.() || {};
        const room = state.room || {};
        const gameFactions = state.game?.game?.factions || {};
        const publicConfigs = room.factionsConfig || {};
        const localSecrets = readLocalPlayerAiSecrets();
        const fallbackDefault = localSecrets.defaultConfig || {};
        const merged = {};

        const buildMergedFor = (fid, cfg = {}, perFaction = {}, inheritedFrom = null) => ({
            ...cfg,
            providerId: perFaction.providerId || fallbackDefault.providerId || cfg.providerId || 'openai',
            aiExecutionMode: perFaction.aiExecutionMode || cfg.aiExecutionMode || (cfg.llmEnabled === false ? 'local_rules' : 'llm'),
            baseUrl: perFaction.baseUrl || cfg.baseUrl || fallbackDefault.baseUrl || '',
            model: perFaction.model || cfg.model || fallbackDefault.model || '',
            apiKey: perFaction.apiKey || fallbackDefault.apiKey || '',
            mcpToken: perFaction.mcpToken || '',
            mcpBridgeId: perFaction.mcpBridgeId || '',
            mcpBridgeSecret: perFaction.mcpBridgeSecret || '',
            mcpExpiresAtMs: perFaction.mcpExpiresAtMs || 0,
            reasoningEffort: perFaction.reasoningEffort || cfg.reasoningEffort || fallbackDefault.reasoningEffort || 'medium',
            timeoutSec: perFaction.timeoutSec || cfg.timeoutSec || fallbackDefault.timeoutSec || 120,
            ...(inheritedFrom ? { _inheritedFrom: inheritedFrom } : {}),
        });

        for (const [fid, cfg] of Object.entries(publicConfigs)) {
            merged[fid] = buildMergedFor(fid, cfg, localSecrets.byFactionId?.[fid] || {});
        }

        // 叛变/分裂产生的子阵营自动继承原阵营公开端点与本机密钥
        for (const [fid, faction] of Object.entries(gameFactions)) {
            if (merged[fid] || !faction || faction.isHuman) continue;
            const sourceId = faction.inheritedAiEndpointFrom || faction.parentFactionId || faction.rootOriginFactionId;
            if (!sourceId) continue;
            const sourcePublic = publicConfigs[sourceId];
            const sourceSecret = localSecrets.byFactionId?.[sourceId];
            if (sourcePublic || sourceSecret) {
                merged[fid] = buildMergedFor(fid, sourcePublic || {}, sourceSecret || {}, sourceId);
            }
        }
        return merged;
    }

    syncLocalAiConfigurationsToController() {
        AIServiceController.setAiConfigurations(this.getAiConfigurations());
    }

    saveLocalAiConfig(factionId, secretPatch) {
        const updated = saveLocalPlayerAiSecret(factionId, secretPatch);
        this.syncLocalAiConfigurationsToController();
        return updated;
    }

    /**
     * 判断某个 AI 势力是否由当前玩家客户端自行发起推理：
     * - 已被该玩家显式托管（aiOwnerPlayerId === myId）
     * - 叛变分裂出的子阵营自动沿原阵营归属由同一客户端继续托管
     * - 未被任何玩家托管且当前玩家是房主
     */
    isMyAiResponsibility(factionId) {
        const state = this.getState?.();
        const room = state?.room;
        const game = state?.game?.game;
        if (!room?.isOnline || !factionId) return false;
        const faction = game?.factions?.[factionId];
        if (!faction || faction.isHuman || faction.isDefeated) return false;
        const sourceId = faction.inheritedAiEndpointFrom || faction.parentFactionId || faction.rootOriginFactionId || null;
        const cfg = room.factionsConfig?.[factionId] || (sourceId ? room.factionsConfig?.[sourceId] : null);
        if (!cfg) return Boolean(room.isHost);
        const ownerId = cfg.aiOwnerPlayerId;
        if (ownerId) {
            return ownerId === this.playerId;
        }
        return Boolean(room.isHost);
    }

    async fetchServerStatus() {
        const { apiBase } = this.getEndpoints();
        const resp = await fetch(`${apiBase}/status`, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        this.dispatch(setServerInfo(data));
        return data;
    }

    async listRooms({ q = '', status = 'all', page = 1, pageSize = 8 } = {}) {
        const { apiBase } = this.getEndpoints();
        const params = new URLSearchParams();
        if (q && String(q).trim()) params.set('q', String(q).trim());
        if (status && status !== 'all') params.set('status', String(status));
        params.set('page', String(Math.max(1, Number(page) || 1)));
        params.set('pageSize', String(Math.max(1, Math.min(50, Number(pageSize) || 8))));
        const resp = await fetch(`${apiBase}/rooms?${params.toString()}`, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const rooms = Array.isArray(data?.rooms) ? data.rooms : [];
        return {
            rooms,
            total: Number.isFinite(data?.total) ? data.total : rooms.length,
            totalPublicRooms: Number.isFinite(data?.totalPublicRooms) ? data.totalPublicRooms : rooms.length,
            page: Number.isFinite(data?.page) ? data.page : 1,
            pageSize: Number.isFinite(data?.pageSize) ? data.pageSize : pageSize,
            totalPages: Number.isFinite(data?.totalPages) ? data.totalPages : 1,
            q: data?.q ?? '',
            status: data?.status ?? 'all',
        };
    }

    async fetchArchives({ q = '', page = 1, pageSize = 8 } = {}) {
        const { apiBase } = this.getEndpoints();
        const params = new URLSearchParams();
        if (q && String(q).trim()) params.set('q', String(q).trim());
        params.set('page', String(Math.max(1, Number(page) || 1)));
        params.set('pageSize', String(Math.max(1, Math.min(50, Number(pageSize) || 8))));
        const resp = await fetch(`${apiBase}/archives?${params.toString()}`, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const archives = Array.isArray(data?.archives) ? data.archives : [];
        return {
            archives,
            total: Number.isFinite(data?.total) ? data.total : archives.length,
            page: Number.isFinite(data?.page) ? data.page : 1,
            pageSize: Number.isFinite(data?.pageSize) ? data.pageSize : pageSize,
            totalPages: Number.isFinite(data?.totalPages) ? data.totalPages : 1,
            q: data?.q ?? '',
        };
    }

    async fetchArchiveDetail(matchId) {
        const { apiBase } = this.getEndpoints();
        const resp = await fetch(`${apiBase}/archives/${encodeURIComponent(matchId)}`, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        return data?.archive || null;
    }

    async fetchGlobalLadder({ q = '', page = 1, pageSize = 10 } = {}) {
        const { apiBase } = this.getEndpoints();
        const params = new URLSearchParams();
        if (q && String(q).trim()) params.set('q', String(q).trim());
        params.set('page', String(Math.max(1, Number(page) || 1)));
        params.set('pageSize', String(Math.max(1, Math.min(50, Number(pageSize) || 10))));
        const resp = await fetch(`${apiBase}/ladder?${params.toString()}`, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const items = Array.isArray(data?.items)
            ? data.items
            : Object.values(data?.ladder?.models || {}).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
        return {
            items,
            total: Number.isFinite(data?.total) ? data.total : items.length,
            totalModels: Number.isFinite(data?.totalModels) ? data.totalModels : items.length,
            page: Number.isFinite(data?.page) ? data.page : 1,
            pageSize: Number.isFinite(data?.pageSize) ? data.pageSize : pageSize,
            totalPages: Number.isFinite(data?.totalPages) ? data.totalPages : 1,
            q: data?.q ?? '',
            recordedMatches: Number.isFinite(data?.recordedMatches) ? data.recordedMatches : 0,
        };
    }

    connect() {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            return Promise.resolve();
        }
        if (this.connectPromise) {
            return this.connectPromise;
        }
        this.isDisconnecting = false;
        this.dispatch(setConnectionStatus({ status: 'connecting', isConnected: false }));

        const { wsUrl } = this.getEndpoints();
        this.connectPromise = new Promise((resolve, reject) => {
            let settled = false;
            const socket = new WebSocket(wsUrl);
            this.ws = socket;

            const timeoutId = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    try { socket.close(); } catch { /* ignore */ }
                    this.connectPromise = null;
                    reject(new Error('连接联机服务器超时。'));
                }
            }, 10_000);

            socket.addEventListener('open', () => {
                this._sendRaw({
                    type: 'hello',
                    playerId: this.playerId,
                    playerToken: this.playerToken,
                    playerName: this.getPlayerName(),
                });
            });

            socket.addEventListener('message', (event) => {
                let msg;
                try {
                    msg = JSON.parse(event.data);
                } catch {
                    return;
                }
                if (msg?.type === 'welcome' && !settled) {
                    settled = true;
                    clearTimeout(timeoutId);
                    this.connectPromise = null;
                    this._handleMessage(msg);
                    this._startPingLoop();
                    resolve(msg);
                    return;
                }
                this._handleMessage(msg);
            });

            socket.addEventListener('error', () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timeoutId);
                    this.connectPromise = null;
                    this.dispatch(setConnectionStatus({ status: 'error', isConnected: false }));
                    reject(new Error('无法连接到联机 WebSocket 服务器。'));
                }
            });

            socket.addEventListener('close', () => {
                clearTimeout(timeoutId);
                this._stopPingLoop();
                if (this.ws === socket) {
                    this.ws = null;
                }
                if (!settled) {
                    settled = true;
                    this.connectPromise = null;
                    reject(new Error('联机连接已关闭。'));
                }
                this._rejectPendingRequests('与联机服务器连接中断。');
                if (!this.isDisconnecting) {
                    this._scheduleReconnect();
                }
            });
        });

        return this.connectPromise;
    }

    disconnect() {
        this.isDisconnecting = true;
        this._stopPingLoop();
        AIServiceController.resetSession();
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this._rejectPendingRequests('客户端主动断开联机连接。');
        if (this.ws) {
            try { this.ws.close(1000, 'Client disconnect'); } catch { /* ignore */ }
            this.ws = null;
        }
        this.connectPromise = null;
        this.activeRoomIdOrCode = null;
        this.activeRoomPassword = null;
        this._resetSyncCursors();
        clearOnlineActionBridge(this);
        this.dispatch(resetRoom());
        this.dispatch(resetGameAction());
        this.dispatch(resetHistory());
        if (OnlineGameClient.instance === this) {
            OnlineGameClient.instance = null;
        }
    }

    _resetSyncCursors() {
        this.lastSyncedVersion = 0;
        this.lastPublishedGame = null;
        this.lastCheckpointWallMs = 0;
        this.lastCheckpointCampaignMap = null;
        this.checkpointDeltaSize = 0;
        this.awaitingHostSync = false;
        this.matchFinishedReported = false;
        this.pendingGapResync = false;
    }

    exitToMainMenu() {
        this.disconnect();
        this.onExitToMainMenu?.();
    }

    async createRoom(optionsOrName, legacyIsPublic = true, legacyMaxPlayers = 8) {
        await this.connect();
        const opts = typeof optionsOrName === 'object' && optionsOrName !== null
            ? optionsOrName
            : { name: optionsOrName, isPublic: legacyIsPublic, maxPlayers: legacyMaxPlayers };

        const playerName = this.getPlayerName();
        const { apiBase } = this.getEndpoints();
        const response = await fetch(`${apiBase}/rooms`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: opts.name || opts.roomName,
                isPublic: opts.isPublic !== false,
                password: opts.password || '',
                maxPlayers: opts.maxPlayers ?? 8,
                factionCount: opts.factionCount ?? 4,
                startLocationConfig: opts.startLocationConfig || null,
                aiControls: opts.aiControls || null,
                playerId: this.playerId,
                playerToken: this.playerToken,
                playerName,
                strategicCommandVersion: STRATEGIC_COMMAND_VERSION,
            }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(data?.error || `创建房间失败 (HTTP ${response.status})`);
        }
        if (data.playerId && data.playerToken) {
            this.playerId = data.playerId;
            this.playerToken = data.playerToken;
            saveStoredIdentity({ playerId: this.playerId, playerToken: this.playerToken, playerName });
            this.dispatch(setUserInfo({ id: this.playerId, name: playerName }));
        }
        await this.joinRoom(data.roomCode || data.roomId, opts.password || '');
        return data;
    }

    async joinRoom(roomIdOrCode, password = '') {
        await this.connect();
        const playerName = this.getPlayerName();
        saveStoredIdentity({ playerId: this.playerId, playerToken: this.playerToken, playerName });

        const targetTrimmed = String(roomIdOrCode || '').trim();
        const sameRoom = Boolean(this.activeRoomIdOrCode && this.activeRoomIdOrCode.toUpperCase() === targetTrimmed.toUpperCase());
        const hasLocalMap = Boolean(this.getState?.()?.game?.game?.campaignMap);
        // 断线重连同一房间且本地已有地图时上报 lastStateVersion，服务端仅补发缺失增量！
        const resumeVersion = sameRoom && hasLocalMap ? this.lastSyncedVersion : 0;
        if (!sameRoom) {
            this._resetSyncCursors();
        }

        const ack = await this._sendRequest({
            type: 'join_room',
            roomIdOrCode: targetTrimmed,
            password: password || '',
            playerName,
            lastStateVersion: resumeVersion,
            strategicCommandVersion: STRATEGIC_COMMAND_VERSION,
        });
        if (!ack?.ok) {
            throw new Error(ack?.error || '加入房间失败。');
        }
        this.activeRoomIdOrCode = ack.roomCode || ack.roomId || targetTrimmed;
        this.activeRoomPassword = password || '';
        return ack;
    }

    async leaveRoom() {
        this.activeRoomIdOrCode = null;
        this.activeRoomPassword = null;
        AIServiceController.resetSession();
        this._resetSyncCursors();
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this._sendRaw({ type: 'leave_room' });
        }
        this.dispatch(leaveRoomState());
        this.dispatch(resetGameAction());
        this.dispatch(resetHistory());
    }

    claimFaction(factionId) {
        return this._sendRequest({ type: 'claim_faction', factionId: factionId ?? null });
    }

    claimAiRunner(factionId, bind = true) {
        return this._sendRequest({ type: 'claim_ai_runner', factionId, bind: Boolean(bind) });
    }

    setReady(isReady) {
        return this._sendRequest({ type: 'set_ready', isReady: Boolean(isReady) });
    }

    setPlayerStatus(status) {
        this._sendRaw({ type: 'set_player_status', status });
    }

    sendFactionConfig(factionId, config) {
        // 严禁把 API Key 发往服务端，仅保存公开参数
        const safeConfig = { ...(config || {}) };
        delete safeConfig.apiKey;
        delete safeConfig.gatewayClientKey;
        return this._sendRequest({ type: 'update_faction_config', factionId, config: safeConfig });
    }

    updateRoomSettings(settings) {
        return this._sendRequest({ type: 'update_room_settings', settings });
    }

    /**
     * 房主在本地生成初始战局并通过纯转发通道发布首帧完整快照（后续推演全部走微小增量 publish_delta）。
     */
    async startGame(options = {}) {
        const room = this.getState?.()?.room;
        if (!room?.isHost) {
            throw new Error('仅房主可以开始对局。');
        }
        AIServiceController.resetSession();
        setEngineInstance(new RealtimeSimulationEngine());

        const claimedFactionIds = new Set(
            (room.players || []).map((p) => p.factionId).filter(Boolean),
        );
        const factionsConfig = [];
        const count = Math.max(2, Math.min(8, Number(room.factionCount) || 4));
        for (let i = 0; i < count; i += 1) {
            const fid = `faction_${i + 1}`;
            const raw = room.factionsConfig?.[fid] || {};
            factionsConfig.push({
                ...raw,
                id: fid,
                name: raw.name || `Faction ${i + 1}`,
                isHuman: claimedFactionIds.has(fid),
            });
        }

        const effectiveStartConfig = normalizeStartLocationConfig(
            options?.startLocationConfig || room.startLocationConfig || {
                startMode: 'PROCEDURAL_CAMPAIGN',
                useStrategicBoard: true,
                regionCount: DEFAULT_CAMPAIGN_REGION_COUNT,
                archetype: 'continental',
            },
        );
        const engine = getEngineInstance();
        const initial = createInitialGameState(
            factionsConfig,
            effectiveStartConfig,
            { aiControls: room.aiControls || undefined },
        );
        const finalState = engine.initializeState(enableStrategicCommand(initial));
        finalState.isPaused = false;

        this.syncLocalAiConfigurationsToController();
        this.dispatch(gameStarted(finalState));
        this.dispatch(resetHistory());

        const nextVersion = Math.max(1, this.lastSyncedVersion + 1);
        this.lastSyncedVersion = nextVersion;
        const wireGame = buildOnlineGameState(finalState);
        this.lastPublishedGame = wireGame;
        this.lastCheckpointWallMs = Date.now();
        this.lastCheckpointCampaignMap = wireGame.campaignMap;
        this.checkpointDeltaSize = 0;
        this.awaitingHostSync = false;
        this.matchFinishedReported = false;
        this.dispatch(setStateVersion(nextVersion));

        const ack = await this._sendRequest({
            type: 'publish_full_state',
            stateVersion: nextVersion,
            isPaused: false,
            game: wireGame,
            telemetrySeries: [],
        }, 25_000);
        if (!ack?.ok) {
            throw new Error(ack?.error || '发布初始战局状态失败。');
        }
        return ack;
    }

    resetGame() {
        AIServiceController.resetSession();
        this._resetSyncCursors();
        return this._sendRequest({ type: 'reset_game' });
    }

    publishDeltaFromState(nextGame, options) {
        return publishDeltaFromState(this, nextGame, options);
    }

    _publishMatchFinishedReport(game) {
        return publishMatchFinishedReport(this, game);
    }

    publishTelemetry(telemetrySeries) {
        return publishTelemetry(this, telemetrySeries);
    }

    publishAiLiveProgress(batch) {
        return publishAiLiveProgress(this, batch);
    }

    setPaused(isPaused) {
        const room = this.getState?.()?.room;
        if (!room?.isHost) return Promise.resolve({ ok: false, error: '仅房主可控制推演暂停。' });
        this.dispatch(setPausedAction(Boolean(isPaused)));
        const nextGame = this.getState?.()?.game?.game;
        if (nextGame) {
            this.publishDeltaFromState(nextGame, { forceCheckpoint: Boolean(isPaused) });
        }
        return Promise.resolve({ ok: true });
    }

    setSimulationSpeed(speed) {
        const room = this.getState?.()?.room;
        if (!room?.isHost) return Promise.resolve({ ok: false, error: '仅房主可调整推演速度。' });
        this.dispatch(simulationSpeedChanged(Number(speed) || 1));
        const nextGame = this.getState?.()?.game?.game;
        if (nextGame) {
            this.publishDeltaFromState(nextGame);
        }
        return Promise.resolve({ ok: true });
    }

    async setAiControlSwitch(key, enabled) {
        const room = this.getState?.()?.room;
        if (!room?.isHost) return { ok: false, error: '仅房主可切换 AI 控制开关。' };
        const ack = await this._sendRequest({ type: 'set_ai_control_switch', key, enabled: Boolean(enabled) });
        if (this.getState?.()?.game?.game) {
            this.dispatch(aiControlSwitchChanged({ key, enabled: Boolean(enabled) }));
            this.publishDeltaFromState(this.getState().game.game);
        }
        return ack;
    }

    updateGlobalAiRuntimeOptions(patch) {
        saveLocalPlayerAiSecret(null, patch);
        return AIServiceController.updateGlobalRuntimeOptions(patch);
    }

    async forceResetAiThinking(factionId) {
        const room = this.getState?.()?.room;
        if (!this.isMyAiResponsibility(factionId) && !room?.isHost) {
            return { reset: false, reason: 'not_authorized' };
        }
        return AIServiceController.forceResetThinkingFaction(factionId);
    }

    sendChatMessage(text) {
        const clean = String(text || '').trim();
        if (!clean) return;
        this._sendRaw({ type: 'chat_message', text: clean });
    }

    requestMissingDeltas(sinceVersion = this.lastSyncedVersion) {
        this._sendRaw({ type: 'request_missing_deltas', sinceVersion: Math.max(0, Number(sinceVersion) || 0) });
    }

    requestFullSync() {
        return requestFullSync(this);
    }

    submitPlayerOperations(options) {
        return submitPlayerOperations(this, options);
    }

    submitAiThinking(options) {
        return submitAiThinking(this, options);
    }

    submitAiDecision(options) {
        return submitAiDecision(this, options);
    }

    submitAiFailure(options) {
        return submitAiFailure(this, options);
    }

    /**
     * 玩家自行发起 AI 推理：仅对本客户端负责的 AI 势力调用 AIServiceController（使用本机浏览器 API Key）。
     */
    processAiDecision(factionId, gameState) {
        if (!this.isMyAiResponsibility(factionId)) {
            return;
        }
        const currentFaction = gameState?.factions?.[factionId];
        if (gameState?.gameStatus === 'realtime_running' && currentFaction && !currentFaction.isHuman && !currentFaction.isDefeated) {
            this.syncLocalAiConfigurationsToController();
            AIServiceController.generateRealtimeDecision(factionId, gameState);
        }
    }

    completeTurn() {
        // 实时增量同步推演
    }

    _sendRaw(payload) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return false;
        }
        try {
            this.ws.send(JSON.stringify(payload));
            return true;
        } catch {
            return false;
        }
    }

    async _sendRequest(payload, timeoutMs = REQUEST_TIMEOUT_MS) {
        await this.connect();
        const requestId = `req_${++this.requestSeq}_${Date.now()}`;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingRequests.delete(requestId);
                reject(new Error('服务器响应超时。'));
            }, timeoutMs);
            this.pendingRequests.set(requestId, { resolve, reject, timer });
            const sent = this._sendRaw({ ...payload, requestId });
            if (!sent) {
                clearTimeout(timer);
                this.pendingRequests.delete(requestId);
                reject(new Error('联机通道未连接。'));
            }
        });
    }

    _rejectPendingRequests(reason) {
        for (const [, entry] of this.pendingRequests.entries()) {
            clearTimeout(entry.timer);
            entry.reject(new Error(reason));
        }
        this.pendingRequests.clear();
    }

    _handleHostRelayedPlayerOperations(msg) {
        return handleHostRelayedPlayerOperations(this, msg);
    }

    _handleHostRelayedAiEvent(type, msg) {
        return handleHostRelayedAiEvent(this, type, msg);
    }

    _handleMessage(msg) {
        return handleMessage(this, msg);
    }

    _startPingLoop() {
        this._stopPingLoop();
        const sendPing = () => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this._sendRaw({ type: 'ping', ts: Date.now() });
            }
        };
        sendPing();
        this.pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
    }

    _stopPingLoop() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }

    _scheduleReconnect() {
        if (this.isDisconnecting || this.reconnectTimer) return;
        this.reconnectAttempts += 1;
        const delayMs = Math.min(10_000, 1000 * Math.pow(1.6, Math.min(this.reconnectAttempts - 1, 5)));
        this.dispatch(setConnectionStatus({
            status: 'reconnecting',
            isConnected: false,
            reconnectAttempts: this.reconnectAttempts,
        }));
        this.reconnectTimer = setTimeout(async () => {
            this.reconnectTimer = null;
            if (this.isDisconnecting) return;
            try {
                await this.connect();
                if (this.activeRoomIdOrCode) {
                    await this.joinRoom(this.activeRoomIdOrCode, this.activeRoomPassword || '');
                }
            } catch {
                if (!this.isDisconnecting) {
                    this._scheduleReconnect();
                }
            }
        }, delayMs);
    }
}
