/**
 * @file src/store/gameSlice.js
 * @description (修复) 将默认 isPaused 设置为 false，游戏开局即运行。
 * [v1.3] 新增 mapMode 状态管理，支持多维度地图视图切换。
 */

import { createSlice, createAsyncThunk, isDraft, original } from '@reduxjs/toolkit';

function unwrapPlainGame(game) {
    return game && isDraft(game) ? original(game) : game;
}

function clearFactionLiveProgress(state, factionId) {
    if (factionId && state.aiLiveProgress && factionId in state.aiLiveProgress) {
        delete state.aiLiveProgress[factionId];
    }
}
import { PLAYER_CONTROL_GUARD_REASON, RealtimeSimulationEngine } from '../engine/RealtimeSimulationEngine.js';
import { getEngineInstance, setEngineInstance } from '../engine/engineInstance.js';
import { createInitialGameState } from '../game/utils.js';
import { buildCampaignCatalogAdapter } from '../game/campaignMap/campaignMapGenerator.js';
import { setTerritoryCatalog } from '../game/territoryCatalog.js';
import { sanitizeGameForLoad } from '../services/saveGameStorage.js';
import { getBattlefieldSimulation, restoreBattlefieldForState } from '../game/battlefield/battlefieldRegistry.js';
import {
    AI_CONTROL_SWITCH_KEYS,
    normalizeAiControlSwitches,
} from '../ai/policy/aiControlSwitches.js';
import { getOnlineActionBridge } from '../services/client/onlineActionBridge.js';
import { applyGameStateDeltas } from '../services/client/gameStateDelta.js';
import { retirePixelGroundFormations } from '../game/formations/retirePixelGroundFormations.js';
import { ensureWorldSites } from '../game/sovereignty/worldSites.js';
import { restoreAirfieldParking } from '../game/missions/airNaval/airfieldParking.js';
import { retireLegacyJobs } from '../engine/realtime/realtimeOperations.js';
import { enableStrategicCommand } from '../game/battlefield/autonomy/strategicCommandPolicy.js';

setEngineInstance(new RealtimeSimulationEngine());

const initialState = {
    game: null,
    aiLiveProgress: {},
    isPaused: false, // [修复] 默认为 false，游戏默认继续
    // [v1.3] 地图显示模式: 'POLITICAL'(默认), 'SUPPLY', 'ECONOMIC', 'MILITARY'
    mapMode: 'POLITICAL',
    view: {
        selectedTerritory: null,
        selectedTileId: null,
        selectedFormationId: null,
        selectedFormationIds: [],
        highlightedTerritories: [],
        playerActionDraft: null,
    },
    animationQueue: [],
};

export const startGame = createAsyncThunk(
    'game/startGame',
    async (setupConfig, { rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            let newInitialState = createInitialGameState(
                setupConfig.factionsConfig,
                setupConfig.startLocationConfig,
                { aiControls: setupConfig.aiControls },
            );
            const finalState = engine.initializeState(enableStrategicCommand(newInitialState));
            return finalState;
        } catch (error) {
            console.error("[错误][Thunk:startGame]", error);
            return rejectWithValue(error.message);
        }
    }
);

export const executeFactionTurn = createAsyncThunk(
    'game/executeFactionTurn',
    async (_turnPayload, { getState }) => {
        return getState().game.game;
    }
);

export const advanceSimulation = createAsyncThunk(
    'game/advanceSimulation',
    async (deltaMs, { dispatch, getState, rejectWithValue }) => {
        try {
            if (!getState()?.game?.game) return null;
            await dispatch(gameSlice.actions._applyAdvanceSimulation(deltaMs));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const endTurn = createAsyncThunk(
    'game/endTurn',
    async (_factionId, { getState }) => {
        return getState().game.game;
    }
);

export const markAiThinking = createAsyncThunk(
    'game/markAiThinking',
    async (payload, { dispatch, getState, rejectWithValue }) => {
        try {
            const state = getState();
            if (!state?.game?.game) return null;
            const factionId = typeof payload === 'string' ? payload : payload?.factionId;
            const meta = typeof payload === 'object' && payload !== null ? (payload.meta ?? null) : null;
            const onlineBridge = getOnlineActionBridge();
            if (onlineBridge?.isOnline && state?.room?.isOnline) {
                if (!state?.room?.isHost) {
                    await onlineBridge.submitAiThinking({ factionId, meta });
                    return getState().game.game;
                }
                await dispatch(gameSlice.actions._applyMarkAiThinking(payload));
                const nextGame = getState().game.game;
                onlineBridge.publishDeltaFromState?.(nextGame);
                return nextGame;
            }
            await dispatch(gameSlice.actions._applyMarkAiThinking(payload));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const markAiFailure = createAsyncThunk(
    'game/markAiFailure',
    async ({ factionId, errorMessage }, { dispatch, getState, rejectWithValue }) => {
        try {
            const state = getState();
            if (!state?.game?.game) return null;
            const onlineBridge = getOnlineActionBridge();
            if (onlineBridge?.isOnline && state?.room?.isOnline) {
                if (!state?.room?.isHost) {
                    await onlineBridge.submitAiFailure({ factionId, errorMessage });
                    return getState().game.game;
                }
                await dispatch(gameSlice.actions._applyMarkAiFailure({ factionId, errorMessage }));
                const nextGame = getState().game.game;
                onlineBridge.publishDeltaFromState?.(nextGame);
                return nextGame;
            }
            await dispatch(gameSlice.actions._applyMarkAiFailure({ factionId, errorMessage }));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const submitAiDecision = createAsyncThunk(
    'game/submitAiDecision',
    async ({ factionId, decision, aiMeta = null }, { dispatch, getState, rejectWithValue }) => {
        try {
            const state = getState();
            if (!state?.game?.game) return null;
            const onlineBridge = getOnlineActionBridge();
            if (onlineBridge?.isOnline && state?.room?.isOnline) {
                if (!state?.room?.isHost) {
                    const ack = await onlineBridge.submitAiDecision({ factionId, decision, aiMeta });
                    if (ack?.ok === false) return rejectWithValue(ack.error || '房主未受理 AI 指令。');
                    if (aiMeta?.mcpCommandId) return { aiDecisionReceipt: ack?.aiDecisionReceipt ?? null };
                    return getState().game.game;
                }
                await dispatch(gameSlice.actions._applySubmitAiDecision({ factionId, decision, aiMeta }));
                const nextGame = getState().game.game;
                onlineBridge.publishDeltaFromState?.(nextGame);
                return nextGame;
            }
            await dispatch(gameSlice.actions._applySubmitAiDecision({ factionId, decision, aiMeta }));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const submitPlayerOperations = createAsyncThunk(
    'game/submitPlayerOperations',
    async ({ factionId, actions, metadata }, { dispatch, getState, rejectWithValue }) => {
        try {
            const state = getState();
            const currentState = state?.game?.game;
            if (!currentState) return null;
            const onlineBridge = getOnlineActionBridge();
            if (onlineBridge?.isOnline && state?.room?.isOnline) {
                if (metadata?.expectedHostPlayerId && metadata.expectedHostPlayerId !== state.room.hostPlayerId) {
                    return rejectWithValue('对局房主已变化，请重新获取计划。');
                }
                if (!state?.room?.isHost) {
                    const ack = await onlineBridge.submitPlayerOperations({ factionId, actions, metadata });
                    if (!ack?.ok) {
                        return rejectWithValue(ack?.error || PLAYER_CONTROL_GUARD_REASON);
                    }
                    return {
                        ...getState().game.game,
                        playerOperationFeedback: ack.playerOperationFeedback ?? null,
                    };
                }
                if (state.room.myFactionId !== factionId) {
                    return rejectWithValue(PLAYER_CONTROL_GUARD_REASON);
                }
                await dispatch(gameSlice.actions._applySubmitPlayerOperations({ factionId, actions, metadata }));
                const nextGame = getState().game.game;
                onlineBridge.publishDeltaFromState?.(nextGame);
                return nextGame;
            }
            const faction = currentState.factions?.[factionId];
            if (!faction || !faction.isHuman) {
                return rejectWithValue(PLAYER_CONTROL_GUARD_REASON);
            }
            await dispatch(gameSlice.actions._applySubmitPlayerOperations({ factionId, actions, metadata }));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const applySandboxInjection = createAsyncThunk(
    'game/applySandboxInjection',
    async (payload, { dispatch, getState, rejectWithValue }) => {
        try {
            const state = getState();
            if (!state?.game?.game) return null;
            const onlineBridge = getOnlineActionBridge();
            if (onlineBridge?.isOnline && state?.room?.isOnline) {
                if (!state?.room?.isHost) {
                    return rejectWithValue('仅房主可执行联机沙盒注入指令。');
                }
                await dispatch(gameSlice.actions._applySandboxInjection(payload));
                const nextGame = getState().game.game;
                onlineBridge.publishDeltaFromState?.(nextGame);
                return nextGame;
            }
            await dispatch(gameSlice.actions._applySandboxInjection(payload));
            return getState().game.game;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    },
);

const gameSlice = createSlice({
    name: 'game',
    initialState,
    reducers: {
        gameStarted: (state, action) => {
            state.game = enableStrategicCommand({ ...action.payload });
            state.aiLiveProgress = {};
            state.animationQueue = action.payload.animationQueue || [];
            state.isPaused = false; // [修复] 确保重置后也是运行状态
            if (state.game) state.game.isPaused = false;
            state.mapMode = 'POLITICAL'; // 重置地图模式
            state.view.selectedTerritory = null;
            state.view.selectedTileId = null;
            state.view.selectedFormationId = null;
            state.view.selectedFormationIds = [];
        },
        remoteStateSynced: (state, action) => {
            const payload = action.payload || {};
            const incomingGame = payload.game;
            if (!incomingGame || typeof incomingGame !== 'object') {
                return;
            }
            const existingCampaignMap = state.game?.campaignMap ?? null;
            const nextCampaignMap = incomingGame.campaignMap ?? existingCampaignMap;
            let mergedGame = {
                ...incomingGame,
                ...(nextCampaignMap ? { campaignMap: nextCampaignMap } : {}),
            };
            if (Array.isArray(payload.trailingDeltas) && payload.trailingDeltas.length > 0) {
                mergedGame = applyGameStateDeltas(mergedGame, payload.trailingDeltas);
            }
            if (mergedGame.campaignMap && (incomingGame.campaignMap || mergedGame.campaignMap !== existingCampaignMap)) {
                setTerritoryCatalog(buildCampaignCatalogAdapter(mergedGame.campaignMap));
            }
            if (payload.authoritative) {
                retirePixelGroundFormations(mergedGame);
                enableStrategicCommand(mergedGame);
                retireLegacyJobs(mergedGame);
            }
            if (mergedGame.battlefieldSnapshot) {
                restoreBattlefieldForState(mergedGame, mergedGame.battlefieldSnapshot, { replica: !payload.authoritative });
            } else if (payload.authoritative && !getBattlefieldSimulation(mergedGame.battlefieldSessionId)) {
                restoreBattlefieldForState(mergedGame, null);
            }
            state.game = mergedGame;
            state.isPaused = Boolean(payload.isPaused ?? mergedGame.isPaused);
            state.animationQueue = Array.isArray(mergedGame.animationQueue) ? mergedGame.animationQueue : [];
            if (payload.aiLiveProgress && typeof payload.aiLiveProgress === 'object') {
                state.aiLiveProgress = { ...payload.aiLiveProgress };
            } else if (mergedGame.aiStates && state.aiLiveProgress) {
                for (const fid of Object.keys(state.aiLiveProgress)) {
                    if (mergedGame.aiStates[fid]?.status !== 'thinking') {
                        delete state.aiLiveProgress[fid];
                    }
                }
            }
        },
        remoteDeltasApplied: (state, action) => {
            const payload = action.payload || {};
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const frames = Array.isArray(payload.deltas)
                ? payload.deltas
                : (payload.delta ? [payload.delta] : []);
            if (frames.length === 0) return;
            const nextGame = applyGameStateDeltas(plain, frames);
            if (nextGame.campaignMap && nextGame.campaignMap !== plain.campaignMap) {
                setTerritoryCatalog(buildCampaignCatalogAdapter(nextGame.campaignMap));
            }
            if (nextGame.battlefieldSnapshot && nextGame.battlefieldSnapshot !== plain.battlefieldSnapshot) {
                restoreBattlefieldForState(nextGame, nextGame.battlefieldSnapshot, { replica: true });
            }
            state.game = nextGame;
            state.isPaused = Boolean(payload.isPaused ?? nextGame.isPaused);
            state.animationQueue = Array.isArray(nextGame.animationQueue) ? nextGame.animationQueue : [];
            if (payload.aiLiveProgress && typeof payload.aiLiveProgress === 'object') {
                state.aiLiveProgress = { ...payload.aiLiveProgress };
            } else if (nextGame.aiStates && state.aiLiveProgress) {
                for (const fid of Object.keys(state.aiLiveProgress)) {
                    if (nextGame.aiStates[fid]?.status !== 'thinking') {
                        delete state.aiLiveProgress[fid];
                    }
                }
            }
        },
        togglePause: (state) => {
            state.isPaused = !state.isPaused;
            if (state.game) state.game.isPaused = state.isPaused;
        },
        setPaused: (state, action) => {
            state.isPaused = action.payload;
            if (state.game) state.game.isPaused = action.payload;
        },
        // [v1.3] 设置地图显示模式
        setMapMode: (state, action) => {
            state.mapMode = action.payload;
        },
        prepareFactionTurn: (state, action) => {
            if (state.game) {
                const { logEntry } = action.payload;
                state.game.turn.phase = 'realtime';
                state.game.turn.factionId = null;
                state.game.gameStatus = 'realtime_running';
                if(logEntry) {
                    state.game.log.unshift({
                        ...logEntry,
                        message: `[已忽略旧回合入口] ${logEntry.message ?? ''}`,
                    });
                }
            }
        },
        simulationSpeedChanged: (state, action) => {
            if (state.game) state.game.simulationSpeed = action.payload;
        },
        /**
         * 切换 AI 三层开关中的一项。开关只影响世界自动运转的部分：
         * 已有 Mission 与玩家直接指令不受影响，保证关闭 AI 后游戏仍可推进。
         */
        aiControlSwitchChanged: (state, action) => {
            const { key, enabled } = action.payload || {};
            if (!state.game || !AI_CONTROL_SWITCH_KEYS.includes(key)) {
                return;
            }

            state.game.aiControls = normalizeAiControlSwitches({
                ...(state.game.aiControls || {}),
                [key]: enabled !== false,
            });
        },
        territorySelected: (state, action) => {
            const payload = action.payload;
            if (payload && typeof payload === 'object') {
                state.view.selectedTerritory = payload.territoryId ?? null;
                state.view.selectedTileId = payload.tileId ?? null;
            } else {
                state.view.selectedTerritory = payload ?? null;
                state.view.selectedTileId = null;
            }
            if (!state.view.selectedTerritory) {
                state.view.selectedTileId = null;
                state.view.playerActionDraft = null;
            }
        },
        tileSelected: (state, action) => {
            const payload = action.payload;
            if (payload && typeof payload === 'object') {
                state.view.selectedTileId = payload.tileId ?? null;
                if (payload.territoryId !== undefined) {
                    state.view.selectedTerritory = payload.territoryId ?? null;
                }
            } else {
                state.view.selectedTileId = payload ?? null;
            }
        },
        formationSelected: (state, action) => {
            const id = action.payload || null;
            state.view.selectedFormationId = id;
            state.view.selectedFormationIds = id ? [id] : [];
        },
        formationSelectionToggled: (state, action) => {
            const id = action.payload || null;
            if (!id) return;
            const prev = Array.isArray(state.view.selectedFormationIds)
                ? state.view.selectedFormationIds
                : (state.view.selectedFormationId ? [state.view.selectedFormationId] : []);
            const next = prev.includes(id)
                ? prev.filter((item) => item !== id)
                : [...prev, id];
            state.view.selectedFormationIds = next;
            state.view.selectedFormationId = next[next.length - 1] ?? null;
        },
        formationsSelected: (state, action) => {
            const raw = Array.isArray(action.payload) ? action.payload.filter(Boolean) : [];
            const unique = [...new Set(raw)];
            state.view.selectedFormationIds = unique;
            state.view.selectedFormationId = unique[0] ?? null;
        },
        playerActionDraftSet: (state, action) => {
            state.view.playerActionDraft = {
                ...(action.payload ?? {}),
                createdAt: Date.now(),
            };
        },
        playerActionDraftCleared: (state) => {
            state.view.playerActionDraft = null;
        },
        highlightTerritories: (state, action) => {
            state.view.highlightedTerritories = action.payload;
        },
        gameLoadedFromSave: (state, action) => {
            const payload = action.payload ?? {};
            const loadedGame = enableStrategicCommand(sanitizeGameForLoad(payload.game));
            if (loadedGame?.pixelSandboxEnabled) {
                retireLegacyJobs(loadedGame);
                ensureWorldSites(loadedGame);
                restoreAirfieldParking(loadedGame);
            }
            const sim = restoreBattlefieldForState(loadedGame, payload.battlefield, { newSession: true });
            if (sim) loadedGame.battlefieldSummary = sim.buildSummarySnapshot();
            setEngineInstance(new RealtimeSimulationEngine());
            if (loadedGame?.campaignMap) {
                setTerritoryCatalog(buildCampaignCatalogAdapter(loadedGame.campaignMap));
            }
            state.game = loadedGame;
            state.aiLiveProgress = {};
            state.animationQueue = [];
            state.isPaused = true;
            state.mapMode = payload.ui?.mapMode ?? 'POLITICAL';
            state.view = {
                selectedTerritory: payload.ui?.selectedTerritory ?? null,
                selectedTileId: null,
                selectedFormationId: null,
                selectedFormationIds: [],
                highlightedTerritories: [],
                playerActionDraft: null,
            };
            if (state.game) {
                state.game.isPaused = true;
                state.game.animationQueue = [];
            }
        },
        animationCompleted: (state, action) => {
            if (Array.isArray(state.animationQueue)) {
                state.animationQueue = state.animationQueue.filter(anim => anim.key !== action.payload);
            }
            if (Array.isArray(state.game?.animationQueue)) {
                state.game.animationQueue = state.game.animationQueue.filter(anim => anim.key !== action.payload);
            }
        },
        resetGame: (state) => {
            setEngineInstance(new RealtimeSimulationEngine());
            Object.assign(state, initialState);
            state.aiLiveProgress = {};
            state.isPaused = false; // [修复] 重置后继续
        },
        aiLiveProgressBatchUpdated: (state, action) => {
            const batch = action.payload;
            if (!batch || typeof batch !== 'object') {
                return;
            }
            const aiStates = state.game?.aiStates;
            if (!aiStates) {
                return;
            }
            if (!state.aiLiveProgress || typeof state.aiLiveProgress !== 'object') {
                state.aiLiveProgress = {};
            }
            for (const [factionId, progress] of Object.entries(batch)) {
                const aiState = aiStates[factionId];
                if (!aiState || aiState.status !== 'thinking' || !progress || typeof progress !== 'object') {
                    continue;
                }
                state.aiLiveProgress[factionId] = {
                    ...(state.aiLiveProgress[factionId] || aiState.activeRequest || {
                        source: 'llm',
                        startedAtWallMs: Date.now(),
                    }),
                    ...progress,
                };
            }
        },
        aiThinkingProgressUpdated: (state, action) => {
            const { factionId, progress } = action.payload || {};
            const aiState = state.game?.aiStates?.[factionId];
            if (!aiState || aiState.status !== 'thinking' || !progress) {
                return;
            }
            aiState.activeRequest = {
                ...(aiState.activeRequest || {
                    source: 'llm',
                    startedAtWallMs: Date.now(),
                }),
                ...progress,
            };
        },
        localSimulationCommitted: (state, action) => {
            const { sessionId, values, removed, clearFaction } = action.payload ?? {};
            const current = unwrapPlainGame(state.game);
            if (!current || current.battlefieldSessionId !== sessionId) return;
            if (values?.campaignMap && values.campaignMap !== current.campaignMap) {
                setTerritoryCatalog(buildCampaignCatalogAdapter(values.campaignMap));
            }
            const game = { ...current, ...values };
            for (const key of removed ?? []) delete game[key];
            state.game = game;
            state.isPaused = Boolean(game.isPaused);
            state.animationQueue = game.animationQueue || [];
            if (clearFaction) clearFactionLiveProgress(state, clearFaction);
        },
        _applyAdvanceSimulation: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const newState = getEngineInstance().advanceSimulation(plain, action.payload);
            if (newState) {
                state.game = newState;
                state.animationQueue = newState.animationQueue || [];
                state.isPaused = Boolean(newState.isPaused);
            }
        },
        _applyMarkAiThinking: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const payload = action.payload;
            const factionId = typeof payload === 'string' ? payload : payload?.factionId;
            const meta = typeof payload === 'object' && payload !== null ? (payload.meta ?? null) : null;
            clearFactionLiveProgress(state, factionId);
            const newState = getEngineInstance().markAiThinking(plain, factionId, meta);
            state.game = newState;
            state.animationQueue = newState.animationQueue || [];
        },
        _applyMarkAiFailure: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const { factionId, errorMessage } = action.payload || {};
            clearFactionLiveProgress(state, factionId);
            const newState = getEngineInstance().markAiFailure(plain, factionId, errorMessage);
            state.game = newState;
            state.animationQueue = newState.animationQueue || [];
        },
        _applySubmitAiDecision: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const { factionId, decision, aiMeta = null } = action.payload || {};
            clearFactionLiveProgress(state, factionId);
            const newState = getEngineInstance().submitAiDecision(plain, factionId, decision, aiMeta);
            state.game = newState;
            state.animationQueue = newState.animationQueue || [];
        },
        _applySubmitPlayerOperations: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const { factionId, actions, metadata } = action.payload || {};
            const newState = getEngineInstance().submitPlayerOperations(plain, factionId, actions, metadata);
            if (newState) {
                state.game = newState;
                state.animationQueue = newState.animationQueue || [];
            }
        },
        _applySandboxInjection: (state, action) => {
            const plain = unwrapPlainGame(state.game);
            if (!plain) return;
            const newState = getEngineInstance().applySandboxInjection(plain, action.payload);
            if (newState) {
                state.game = newState;
                state.animationQueue = newState.animationQueue || [];
            }
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(startGame.fulfilled, (state, action) => {
                if (action.payload) {
                    state.game = action.payload;
                    state.aiLiveProgress = {};
                    state.animationQueue = action.payload.animationQueue || [];
                    state.isPaused = false; // [修复] 启动后继续
                    state.game.isPaused = false;
                }
            })
            .addCase(executeFactionTurn.fulfilled, (state, action) => {
                state.game = action.payload;
                state.animationQueue = action.payload.animationQueue || [];
            })
            .addCase(endTurn.fulfilled, (state, action) => {
                state.game = action.payload;
                state.animationQueue = action.payload.animationQueue || [];
            });
    },
});

export const {
    gameStarted,
    remoteStateSynced,
    togglePause,
    setPaused,
    setMapMode, // [v1.3] 导出
    prepareFactionTurn,
    simulationSpeedChanged,
    aiControlSwitchChanged,
    territorySelected,
    tileSelected,
    formationSelected,
    formationSelectionToggled,
    formationsSelected,
    playerActionDraftSet,
    playerActionDraftCleared,
    highlightTerritories,
    gameLoadedFromSave,
    animationCompleted,
    resetGame,
    aiLiveProgressBatchUpdated,
    aiThinkingProgressUpdated,
    remoteDeltasApplied,
    localSimulationCommitted,
    _applyMarkAiThinking,
    _applyMarkAiFailure,
    _applySubmitAiDecision,
    _applySubmitPlayerOperations,
} = gameSlice.actions;

export default gameSlice.reducer;
