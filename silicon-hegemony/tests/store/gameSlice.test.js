import test from 'node:test';
import assert from 'node:assert/strict';
import gameReducer, {
    animationCompleted,
    gameLoadedFromSave,
    playerActionDraftSet,
    submitPlayerOperations,
    territorySelected,
} from '../../src/store/gameSlice.js';
import { PLAYER_CONTROL_GUARD_REASON } from '../../src/engine/RealtimeSimulationEngine.js';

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
