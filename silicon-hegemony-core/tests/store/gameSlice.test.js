import test from 'node:test';
import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import gameReducer, {
    advanceSimulation,
    aiLiveProgressBatchUpdated,
    aiThinkingProgressUpdated,
    animationCompleted,
    formationSelectionToggled,
    formationsSelected,
    gameLoadedFromSave,
    gameStarted,
    markAiFailure,
    markAiThinking,
    playerActionDraftSet,
    submitAiDecision,
    submitPlayerOperations,
    territorySelected,
} from '../../src/store/gameSlice.js';
import { PLAYER_CONTROL_GUARD_REASON, RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('animationCompleted 会同步移除顶层和嵌套 game state 的动画队列项', () => {
    const state = {
        animationQueue: [
            { key: 'done-animation', type: 'ATTACK' },
            { key: 'keep-animation', type: 'MOVE' },
        ],
        game: {
            animationQueue: [
                { key: 'done-animation', type: 'ATTACK' },
                { key: 'keep-animation', type: 'MOVE' },
            ],
        },
        isPaused: false,
        mapMode: 'POLITICAL',
        view: {
            highlightedTerritories: [],
            selectedTerritory: null,
            playerActionDraft: null,
        },
    };

    const nextState = gameReducer(state, animationCompleted('done-animation'));

    assert.deepEqual(nextState.animationQueue.map((animation) => animation.key), ['keep-animation']);
    assert.deepEqual(nextState.game.animationQueue.map((animation) => animation.key), ['keep-animation']);
});

test('territorySelected 支持传入 null 清空地图选中态', () => {
    const state = {
        animationQueue: [],
        game: null,
        isPaused: false,
        mapMode: 'POLITICAL',
        view: {
            highlightedTerritories: [],
            selectedTerritory: 'territory_1',
            playerActionDraft: { type: 'BUILD_FACTORY' },
        },
    };

    const nextState = gameReducer(state, territorySelected(null));

    assert.equal(nextState.view.selectedTerritory, null);
    assert.equal(nextState.view.playerActionDraft, null);
});

test('gameLoadedFromSave 会恢复存档并清理 transient animation 与 thinking AI', () => {
    const state = {
        animationQueue: [{ key: 'old' }],
        game: null,
        isPaused: false,
        mapMode: 'POLITICAL',
        view: {
            highlightedTerritories: ['x'],
            selectedTerritory: null,
            playerActionDraft: null,
        },
    };

    const nextState = gameReducer(state, gameLoadedFromSave({
        game: {
            gameStatus: 'realtime_running',
            simulationTimeMs: 5000,
            isPaused: false,
            animationQueue: [{ key: 'loaded-animation' }],
            aiStates: {
                faction_2: { factionId: 'faction_2', status: 'thinking', cooldownUntilMs: 0, startedThinkingAtMs: 4500 },
            },
        },
        ui: {
            mapMode: 'SUPPLY',
            selectedTerritory: 'territory_7',
        },
    }));

    assert.equal(nextState.isPaused, true);
    assert.equal(nextState.mapMode, 'SUPPLY');
    assert.equal(nextState.view.selectedTerritory, 'territory_7');
    assert.deepEqual(nextState.animationQueue, []);
    assert.deepEqual(nextState.game.animationQueue, []);
    assert.equal(nextState.game.aiStates.faction_2.status, 'cooldown');
});

test('playerActionDraftSet 会记录玩家操作草案', () => {
    const state = {
        animationQueue: [],
        game: null,
        isPaused: false,
        mapMode: 'POLITICAL',
        view: {
            highlightedTerritories: [],
            selectedTerritory: 'territory_1',
            playerActionDraft: null,
        },
    };

    const nextState = gameReducer(state, playerActionDraftSet({
        type: 'BUILD_FORTIFICATION',
        params: { territory_id: 'territory_1' },
    }));

    assert.equal(nextState.view.playerActionDraft.type, 'BUILD_FORTIFICATION');
    assert.deepEqual(nextState.view.playerActionDraft.params, { territory_id: 'territory_1' });
});

test('submitPlayerOperations thunk 会拒绝控制 AI 阵营', async () => {
    const action = await submitPlayerOperations({
        factionId: 'faction_2',
        actions: [{ type: 'BUILD_CIVILIAN_FACTORY', territory_id: 'territory_1' }],
        metadata: {},
    })(
        () => {},
        () => ({
            game: {
                game: {
                    factions: {
                        faction_1: { id: 'faction_1', isHuman: true },
                        faction_2: { id: 'faction_2', isHuman: false },
                    },
                },
            },
        }),
        undefined,
    );

    assert.equal(action.type, 'game/submitPlayerOperations/rejected');
    assert.equal(action.payload, PLAYER_CONTROL_GUARD_REASON);
});

test('formationSelectionToggled 与 formationsSelected 会同步维护多选军团列表和主选中军团', () => {
    const baseState = {
        animationQueue: [],
        game: null,
        isPaused: false,
        mapMode: 'POLITICAL',
        view: {
            highlightedTerritories: [],
            selectedTerritory: 'territory_1',
            selectedFormationId: null,
            selectedFormationIds: [],
            playerActionDraft: null,
        },
    };

    const s1 = gameReducer(baseState, formationSelectionToggled('corps_a'));
    assert.deepEqual(s1.view.selectedFormationIds, ['corps_a']);
    assert.equal(s1.view.selectedFormationId, 'corps_a');

    const s2 = gameReducer(s1, formationSelectionToggled('corps_b'));
    assert.deepEqual(s2.view.selectedFormationIds, ['corps_a', 'corps_b']);
    assert.equal(s2.view.selectedFormationId, 'corps_b');

    const s3 = gameReducer(s2, formationSelectionToggled('corps_b'));
    assert.deepEqual(s3.view.selectedFormationIds, ['corps_a']);
    assert.equal(s3.view.selectedFormationId, 'corps_a');

    const s4 = gameReducer(s3, formationsSelected(['corps_c', 'corps_d', 'corps_c']));
    assert.deepEqual(s4.view.selectedFormationIds, ['corps_c', 'corps_d']);
    assert.equal(s4.view.selectedFormationId, 'corps_c');
});

test('advanceSimulation 与 markAiThinking / aiThinkingProgressUpdated 交替派发时绝不互相覆写 thinking 状态', async () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const initial = engine.initializeState(createInitialGameState([
        { name: 'Player', isHuman: true },
        { name: 'AI Two', isHuman: false },
    ], undefined, {}));

    const testStore = configureStore({
        reducer: { game: gameReducer },
        middleware: (getDefault) => getDefault({ immutableCheck: false, serializableCheck: false }),
    });
    testStore.dispatch(gameStarted(initial));

    const markPromise = testStore.dispatch(markAiThinking({
        factionId: 'faction_2',
        meta: { source: 'llm', model: 'mock-model', stage: 'connecting', startedAtWallMs: 1000 },
    }));
    testStore.dispatch(aiThinkingProgressUpdated({
        factionId: 'faction_2',
        progress: { stage: 'streaming_output', reasoningChars: 120, contentChars: 48, livePreview: '{"commandIntents":' },
    }));
    const simPromise = testStore.dispatch(advanceSimulation(1000));
    await Promise.all([markPromise, simPromise]);

    const aiState = testStore.getState().game.game.aiStates.faction_2;
    assert.equal(aiState.status, 'thinking');
    assert.equal(aiState.activeRequest.stage, 'streaming_output');
    assert.equal(aiState.activeRequest.reasoningChars, 120);
    assert.equal(aiState.activeRequest.contentChars, 48);

    await testStore.dispatch(submitAiDecision({
        factionId: 'faction_2',
        decision: { commandIntents: [], reasoningSummary: 'done' },
        aiMeta: { source: 'llm', model: 'mock-model', latencyMs: 50 },
    }));
    const afterDecision = testStore.getState().game.game.aiStates.faction_2;
    assert.equal(afterDecision.status, 'cooldown');
    assert.equal(afterDecision.activeRequest, null);
});

test('aiLiveProgressBatchUpdated 只更新 aiLiveProgress 而不变更 state.game.game 引用，并在提交或失败后清理', async () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const initial = engine.initializeState(createInitialGameState([
        { name: 'Player', isHuman: true },
        { name: 'AI Two', isHuman: false },
    ], undefined, {}));

    const testStore = configureStore({
        reducer: { game: gameReducer },
        middleware: (getDefault) => getDefault({ immutableCheck: false, serializableCheck: false }),
    });
    testStore.dispatch(gameStarted(initial));

    await testStore.dispatch(markAiThinking({
        factionId: 'faction_2',
        meta: { source: 'llm', model: 'mock-model', stage: 'connecting', startedAtWallMs: 1000 },
    }));
    const gameRefBeforeProgress = testStore.getState().game.game;

    testStore.dispatch(aiLiveProgressBatchUpdated({
        faction_2: { stage: 'reasoning', reasoningChars: 340, contentChars: 0, livePreview: 'eval route' },
    }));

    assert.equal(testStore.getState().game.game, gameRefBeforeProgress);
    assert.equal(testStore.getState().game.aiLiveProgress.faction_2.stage, 'reasoning');
    assert.equal(testStore.getState().game.aiLiveProgress.faction_2.reasoningChars, 340);

    await testStore.dispatch(submitAiDecision({
        factionId: 'faction_2',
        decision: { commandIntents: [], reasoningSummary: 'done' },
        aiMeta: { source: 'llm', model: 'mock-model', latencyMs: 40 },
    }));
    assert.equal(testStore.getState().game.aiLiveProgress.faction_2, undefined);

    await testStore.dispatch(markAiThinking({
        factionId: 'faction_2',
        meta: { source: 'llm', model: 'mock-model', stage: 'connecting', startedAtWallMs: 2000 },
    }));
    testStore.dispatch(aiLiveProgressBatchUpdated({
        faction_2: { stage: 'reasoning', reasoningChars: 120, contentChars: 0 },
    }));
    assert.equal(testStore.getState().game.aiLiveProgress.faction_2.reasoningChars, 120);

    await testStore.dispatch(markAiFailure({
        factionId: 'faction_2',
        errorMessage: 'mock error',
    }));
    assert.equal(testStore.getState().game.aiLiveProgress.faction_2, undefined);
});
