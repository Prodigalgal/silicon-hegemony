/**
 * @file src/store/gameSlice.js
 * @description (修复) 将默认 isPaused 设置为 false，游戏开局即运行。
 * [v1.3] 新增 mapMode 状态管理，支持多维度地图视图切换。
 */

import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import { PLAYER_CONTROL_GUARD_REASON, RealtimeSimulationEngine } from '../engine/RealtimeSimulationEngine.js';
import { getEngineInstance, setEngineInstance } from '../engine/engineInstance.js';
import { createInitialGameState } from '../game/utils.js';
import { sanitizeGameForLoad } from '../services/saveGameStorage.js';

setEngineInstance(new RealtimeSimulationEngine());

const initialState = {
    game: null,
    isPaused: false, // [修复] 默认为 false，游戏默认继续
    // [v1.3] 地图显示模式: 'POLITICAL'(默认), 'SUPPLY', 'ECONOMIC', 'MILITARY'
    mapMode: 'POLITICAL',
    view: {
        selectedTerritory: null,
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
            );
            const finalState = engine.initializeState(newInitialState);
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
    async (deltaMs, { getState, rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            const currentState = getState().game.game;
            if (!currentState) return null;
            const newState = engine.advanceSimulation(currentState, deltaMs);
            return newState;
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
    async (factionId, { getState, rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            const currentState = getState().game.game;
            const newState = engine.markAiThinking(currentState, factionId);
            return newState;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const markAiFailure = createAsyncThunk(
    'game/markAiFailure',
    async ({ factionId, errorMessage }, { getState, rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            const currentState = getState().game.game;
            const newState = engine.markAiFailure(currentState, factionId, errorMessage);
            return newState;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const submitAiDecision = createAsyncThunk(
    'game/submitAiDecision',
    async ({ factionId, decision }, { getState, rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            const currentState = getState().game.game;
            const newState = engine.submitAiDecision(currentState, factionId, decision);
            return newState;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

export const submitPlayerOperations = createAsyncThunk(
    'game/submitPlayerOperations',
    async ({ factionId, actions, metadata }, { getState, rejectWithValue }) => {
        try {
            const engine = getEngineInstance();
            const currentState = getState().game.game;
            if (!currentState) return null;
            const faction = currentState.factions?.[factionId];
            if (!faction || !faction.isHuman) {
                return rejectWithValue(PLAYER_CONTROL_GUARD_REASON);
            }
            const newState = engine.submitPlayerOperations(currentState, factionId, actions, metadata);
            return newState;
        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

const gameSlice = createSlice({
    name: 'game',
    initialState,
    reducers: {
        gameStarted: (state, action) => {
            state.game = action.payload;
            state.animationQueue = action.payload.animationQueue || [];
            state.isPaused = false; // [修复] 确保重置后也是运行状态
            if (state.game) state.game.isPaused = false;
            state.mapMode = 'POLITICAL'; // 重置地图模式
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
        territorySelected: (state, action) => {
            state.view.selectedTerritory = action.payload;
            if (!action.payload) {
                state.view.playerActionDraft = null;
            }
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
            setEngineInstance(new RealtimeSimulationEngine());
            const payload = action.payload ?? {};
            const loadedGame = sanitizeGameForLoad(payload.game);
            state.game = loadedGame;
            state.animationQueue = [];
            state.isPaused = true;
            state.mapMode = payload.ui?.mapMode ?? 'POLITICAL';
            state.view = {
                selectedTerritory: payload.ui?.selectedTerritory ?? null,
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
            state.isPaused = false; // [修复] 重置后继续
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(startGame.fulfilled, (state, action) => {
                if (action.payload) {
                    state.game = action.payload;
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
            })
            .addCase(advanceSimulation.fulfilled, (state, action) => {
                if (action.payload) {
                    state.game = action.payload;
                    state.animationQueue = action.payload.animationQueue || [];
                    state.isPaused = Boolean(action.payload.isPaused);
                }
            })
            .addCase(markAiThinking.fulfilled, (state, action) => {
                state.game = action.payload;
                state.animationQueue = action.payload.animationQueue || [];
            })
            .addCase(markAiFailure.fulfilled, (state, action) => {
                state.game = action.payload;
                state.animationQueue = action.payload.animationQueue || [];
            })
            .addCase(submitAiDecision.fulfilled, (state, action) => {
                state.game = action.payload;
                state.animationQueue = action.payload.animationQueue || [];
            })
            .addCase(submitPlayerOperations.fulfilled, (state, action) => {
                if (action.payload) {
                    state.game = action.payload;
                    state.animationQueue = action.payload.animationQueue || [];
                }
            });
    },
});

export const {
    gameStarted,
    togglePause,
    setPaused,
    setMapMode, // [v1.3] 导出
    prepareFactionTurn,
    simulationSpeedChanged,
    territorySelected,
    playerActionDraftSet,
    playerActionDraftCleared,
    highlightTerritories,
    gameLoadedFromSave,
    animationCompleted,
    resetGame,
} = gameSlice.actions;

export default gameSlice.reducer;
