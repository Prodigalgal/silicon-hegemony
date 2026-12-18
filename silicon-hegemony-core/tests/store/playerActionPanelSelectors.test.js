import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    arePlayerActionPanelViewModelsEqual,
    selectPlayerActionPanelViewModel,
} from '../../src/store/playerActionPanelSelectors.js';
import { TECHNOLOGY_IDS } from '../../src/game/technologyCatalog.js';

test('playerActionPanel selector 会忽略 simulation/log/AI 噪音', () => {
    const state = buildState();
    const base = selectPlayerActionPanelViewModel(state);
    const noisy = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                aiStates: {
                    faction_2: { factionId: 'faction_2', status: 'thinking' },
                },
                log: [{ id: 'log_1', message: 'noise' }],
                simulationTimeMs: 90000,
                worldEvents: [{ id: 'event_1', title: 'noise' }],
            },
        },
    });

    assert.equal(noisy.signature, base.signature);
    assert.equal(arePlayerActionPanelViewModelsEqual(base, noisy), true);
    assert.strictEqual(noisy, base);
    assert.strictEqual(noisy.territories, base.territories);
    assert.strictEqual(noisy.playerTerritories, base.playerTerritories);
});

test('playerActionPanel selector 会按国家聚焦范围裁剪地块选项并统计玩家队列', () => {
    const viewModel = selectPlayerActionPanelViewModel({
        ...buildState(),
        game: {
            ...buildState().game,
            game: {
                ...buildGame(),
                mapDisplayTerritoryIds: ['alpha', 'bravo'],
            },
        },
    });

    assert.equal(viewModel.gameAvailable, true);
    assert.equal(viewModel.activeFactionId, 'faction_1');
    assert.deepEqual(Object.keys(viewModel.territories).sort(), ['alpha', 'bravo']);
    assert.deepEqual(viewModel.playerTerritories.map((territory) => territory.id), ['alpha']);
    assert.deepEqual(viewModel.enemyTerritories.map((territory) => territory.id), ['bravo']);
    assert.equal(viewModel.runningCount, 1);
    assert.equal(viewModel.queuedCount, 1);
    assert.equal(viewModel.otherFactions[0].id, 'faction_2');
});

test('playerActionPanel selector 会把 active Mission 纳入执行队列统计', () => {
    const state = buildState();
    const viewModel = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                totalWarSandbox: {
                    missions: {
                        byId: {
                            mission_1: {
                                factionId: 'faction_1',
                                id: 'mission_1',
                                status: 'preparing',
                            },
                            mission_2: {
                                factionId: 'faction_1',
                                id: 'mission_2',
                                status: 'queued',
                            },
                            mission_3: {
                                factionId: 'faction_2',
                                id: 'mission_3',
                                status: 'running',
                            },
                        },
                    },
                },
            },
        },
    });

    assert.equal(viewModel.runningCount, 2);
    assert.equal(viewModel.queuedCount, 2);
});

test('playerActionPanel selector 会跟随玩家可操作字段变化', () => {
    const state = buildState();
    const base = selectPlayerActionPanelViewModel(state);
    const changedAp = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    ...state.game.game.factions,
                    faction_1: {
                        ...state.game.game.factions.faction_1,
                        actionPoints: 12,
                    },
                },
            },
        },
    });
    const draft = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            view: {
                ...state.game.view,
                playerActionDraft: {
                    params: { territory_id: 'alpha' },
                    type: 'BUILD_CIVILIAN_FACTORY',
                },
            },
        },
    });
    const changedArmy = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                territories: {
                    ...state.game.game.territories,
                    alpha: {
                        ...state.game.game.territories.alpha,
                        army: {
                            militia: 200,
                            regulars: 5000,
                        },
                    },
                },
            },
        },
    });
    const changedTechnology = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    ...state.game.game.factions,
                    faction_1: {
                        ...state.game.game.factions.faction_1,
                        technology: {
                            completed: [],
                            progressByTechnologyId: {
                                [TECHNOLOGY_IDS.SMART_GRID]: 42,
                            },
                            researching: {
                                technologyId: TECHNOLOGY_IDS.SMART_GRID,
                                progress: 42,
                                cost: 95,
                            },
                            unlocked: [],
                        },
                    },
                },
            },
        },
    });

    assert.notEqual(changedAp.signature, base.signature);
    assert.notEqual(changedArmy.signature, base.signature);
    assert.notEqual(changedTechnology.signature, base.signature);
    assert.notEqual(draft.signature, base.signature);
    assert.notStrictEqual(changedAp, base);
    assert.strictEqual(changedAp.territories, base.territories);
    assert.strictEqual(changedAp.playerTerritories, base.playerTerritories);
    assert.notStrictEqual(changedArmy, base);
    assert.notStrictEqual(changedArmy.territories, base.territories);
    assert.notStrictEqual(changedArmy.playerTerritories, base.playerTerritories);
    assert.notStrictEqual(draft, base);
    assert.strictEqual(draft.territories, base.territories);
    assert.strictEqual(draft.playerTerritories, base.playerTerritories);
    assert.equal(changedAp.activeFaction.actionPoints, 12);
    assert.equal(changedArmy.territories.alpha.army.regulars, 5000);
    assert.equal(changedTechnology.activeFaction.technology.researching.technologyId, TECHNOLOGY_IDS.SMART_GRID);
    assert.equal(draft.playerActionDraft.type, 'BUILD_CIVILIAN_FACTORY');
});

test('playerActionPanel selector 会分段复用与面板无关的阵营和地块变化', () => {
    const state = buildState();
    const base = selectPlayerActionPanelViewModel(state);
    const changedOtherFactionAp = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    ...state.game.game.factions,
                    faction_2: {
                        ...state.game.game.factions.faction_2,
                        actionPoints: 99,
                    },
                },
            },
        },
    });
    const changedTerritoryNoise = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                territories: {
                    ...state.game.game.territories,
                    charlie: {
                        ...state.game.game.territories.charlie,
                        satisfaction: 12,
                    },
                },
            },
        },
    });

    assert.strictEqual(changedOtherFactionAp, base);
    assert.strictEqual(changedTerritoryNoise, base);
    assert.strictEqual(changedTerritoryNoise.territories, base.territories);
    assert.strictEqual(changedTerritoryNoise.enemyTerritories, base.enemyTerritories);
});

test('playerActionPanel selector 在纯 AI 局不会暴露可控阵营', () => {
    const state = buildState();
    const viewModel = selectPlayerActionPanelViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    faction_1: {
                        ...state.game.game.factions.faction_1,
                        isHuman: false,
                    },
                    faction_2: state.game.game.factions.faction_2,
                },
            },
        },
    });

    assert.equal(viewModel.activeFaction, null);
    assert.equal(viewModel.activeFactionId, null);
    assert.deepEqual(viewModel.playerTerritories, []);
});

function buildState() {
    return {
        game: {
            game: buildGame(),
            view: {
                playerActionDraft: null,
                selectedTerritory: 'alpha',
            },
        },
    };
}

function buildGame() {
    return {
        aiStates: {},
        factions: {
            faction_1: {
                actionPoints: 8,
                color: '#00ff88',
                commandQueueCap: 6,
                computing_power: 40,
                generals: [
                    {
                        id: 'general_1',
                        location: 'alpha',
                        name: 'General One',
                    },
                ],
                id: 'faction_1',
                isHuman: true,
                money: 1500,
                name: 'Human One',
                reservedComputingPower: 2,
                reservedMoney: 50,
                techLevel: 0,
            },
            faction_2: {
                actionPoints: 8,
                color: '#ff3366',
                id: 'faction_2',
                isHuman: false,
                name: 'AI Two',
            },
        },
        log: [],
        mapDisplayTerritoryIds: [],
        operations: {
            op_1: {
                factionId: 'faction_1',
                id: 'op_1',
                status: 'running',
                type: 'ATTACK',
            },
            op_2: {
                factionId: 'faction_1',
                id: 'op_2',
                status: 'queued',
                type: 'BUILD_CIVILIAN_FACTORY',
            },
            op_3: {
                factionId: 'faction_2',
                id: 'op_3',
                status: 'running',
                type: 'SCOUT',
            },
        },
        playerOperationFeedback: {
            accepted: 1,
            deferred: 0,
            rejected: 0,
        },
        simulationTimeMs: 0,
        territories: {
            alpha: {
                army: {
                    militia: 100,
                    regulars: 3000,
                },
                generalId: 'general_1',
                id: 'alpha',
                name: 'Alpha',
                owner: 'faction_1',
                supply: 20,
            },
            bravo: {
                army: {
                    militia: 900,
                    regulars: 0,
                },
                id: 'bravo',
                name: 'Bravo',
                owner: 'faction_2',
                supply: 10,
            },
            charlie: {
                army: {
                    militia: 500,
                    regulars: 0,
                },
                id: 'charlie',
                name: 'Charlie',
                owner: null,
                supply: 8,
            },
        },
        turn: {
            number: 3,
            phase: 'realtime_running',
        },
        worldEvents: [],
    };
}
