import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    areGameMapViewModelsEqual,
    buildGameMapViewSignature,
    selectDisplayedGameMapViewModel,
} from '../../src/store/renderSnapshotSelectors.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

test('renderSnapshot 地图签名会忽略实时 HUD 与 AI 噪音字段', () => {
    const state = buildState();
    const base = selectDisplayedGameMapViewModel(state);
    const noisy = selectDisplayedGameMapViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                aiStates: {
                    faction_1: { status: 'thinking' },
                },
                log: [
                    { id: 'log_1', message: 'new event' },
                ],
                simulationTimeMs: 32000,
                worldEvents: [
                    { id: 'event_1', summary: 'new event' },
                ],
            },
        },
    });

    assert.equal(noisy.signature, base.signature);
    assert.equal(areGameMapViewModelsEqual(base, noisy), true);
});

test('renderSnapshot 地图签名会跟随地图模式与地块视觉字段变化', () => {
    const state = buildState();
    const base = selectDisplayedGameMapViewModel(state);
    const economicView = selectDisplayedGameMapViewModel({
        ...state,
        game: {
            ...state.game,
            mapMode: 'ECONOMIC',
        },
    });
    const ownerChanged = selectDisplayedGameMapViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                territories: {
                    ...state.game.game.territories,
                    alpha: {
                        ...state.game.game.territories.alpha,
                        owner: 'faction_2',
                    },
                },
            },
        },
    });

    assert.notEqual(economicView.signature, base.signature);
    assert.notEqual(ownerChanged.signature, base.signature);
    assert.equal(areGameMapViewModelsEqual(base, ownerChanged), false);
});

test('renderSnapshot 只把当前选中地块相关 operation 纳入签名', () => {
    const game = buildGame();
    const selectedSignature = buildGameMapViewSignature(game, 'POLITICAL', 'alpha');
    const unrelatedOperationSignature = buildGameMapViewSignature({
        ...game,
        operations: {
            ...game.operations,
            op_2: {
                id: 'op_2',
                sourceTerritoryId: 'bravo',
                status: 'running',
                targetTerritoryId: 'charlie',
                type: 'SCOUT',
                updatedAt: 2,
            },
        },
    }, 'POLITICAL', 'alpha');
    const relatedOperationSignature = buildGameMapViewSignature({
        ...game,
        operations: {
            ...game.operations,
            op_3: {
                id: 'op_3',
                sourceTerritoryId: 'alpha',
                status: 'running',
                targetTerritoryId: 'bravo',
                type: 'ATTACK',
                updatedAt: 3,
            },
        },
    }, 'POLITICAL', 'alpha');

    assert.equal(unrelatedOperationSignature, selectedSignature);
    assert.notEqual(relatedOperationSignature, selectedSignature);
});

test('renderSnapshot 地图签名会跟随 Total War 实体位置和 Mission 变化', () => {
    const game = buildGame();
    const base = buildGameMapViewSignature(game, 'POLITICAL', null);
    const movedEntity = buildGameMapViewSignature({
        ...game,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            entities: {
                ...game.totalWarSandbox.entities,
                byId: {
                    ...game.totalWarSandbox.entities.byId,
                    unit_alpha: {
                        ...game.totalWarSandbox.entities.byId.unit_alpha,
                        missionId: 'mission_1',
                        position: {
                            ...game.totalWarSandbox.entities.byId.unit_alpha.position,
                            longitude: 121.5,
                        },
                        state: 'moving',
                    },
                },
            },
            missions: {
                ...game.totalWarSandbox.missions,
                byId: {
                    mission_1: {
                        assignedEntityIds: ['unit_alpha'],
                        factionId: 'faction_1',
                        id: 'mission_1',
                        progress: 0.5,
                        status: 'running',
                        targetTerritoryId: 'bravo',
                        type: 'ASSAULT_TERRITORY',
                    },
                },
            },
        },
    }, 'POLITICAL', null);
    const combatEffect = buildGameMapViewSignature({
        ...game,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            combatEvents: {
                recent: [
                    {
                        id: 'shot_1',
                        occurredAtMs: 1000,
                        targetEntityId: 'unit_bravo',
                        territoryId: 'bravo',
                        type: 'shot_fired',
                    },
                ],
            },
        },
    }, 'POLITICAL', null);

    assert.notEqual(movedEntity, base);
    assert.notEqual(combatEffect, base);
});

test('renderSnapshot 地图签名只在 combat action pulse 活跃状态变化时跟随模拟时间', () => {
    const game = {
        ...buildGame(),
        simulationTimeMs: 1200,
        totalWarSandbox: {
            ...buildGame().totalWarSandbox,
            combatEvents: {
                recent: [
                    {
                        id: 'shot_1',
                        occurredAtMs: 1000,
                        sourceEntityIds: ['unit_alpha'],
                        targetEntityId: 'unit_bravo',
                        territoryId: 'bravo',
                        type: 'shot_fired',
                    },
                ],
            },
        },
    };
    const activeSignature = buildGameMapViewSignature(game, 'POLITICAL', null);
    const stillActiveSignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 1800,
    }, 'POLITICAL', null);
    const expiredSignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 2600,
    }, 'POLITICAL', null);

    assert.equal(stillActiveSignature, activeSignature);
    assert.notEqual(expiredSignature, activeSignature);
});

test('renderSnapshot 地图签名按 visual-only 平民、补给和死亡 pulse 边界更新', () => {
    const game = {
        ...buildGame(),
        simulationTimeMs: 2200,
        totalWarSandbox: {
            ...buildGame().totalWarSandbox,
            civilianJobs: {
                byId: {
                    job_build: {
                        assignedAgentIds: ['agent_1'],
                        createdAtMs: 1000,
                        factionId: 'faction_1',
                        id: 'job_build',
                        settlementId: 'settlement_alpha',
                        startedAtMs: 1200,
                        status: 'running',
                        territoryId: 'alpha',
                        type: 'BUILD_HOUSING',
                    },
                    job_done: {
                        assignedAgentIds: ['agent_2'],
                        factionId: 'faction_1',
                        id: 'job_done',
                        settlementId: 'settlement_alpha',
                        status: 'completed',
                        territoryId: 'alpha',
                        type: 'REST',
                    },
                },
            },
            combatEvents: {
                recent: [
                    {
                        id: 'destroy_1',
                        destroyedEntityIds: ['unit_bravo'],
                        factionId: 'faction_2',
                        occurredAtMs: 2000,
                        targetEntityId: 'unit_bravo',
                        territoryId: 'bravo',
                        type: 'entity_destroyed',
                    },
                ],
            },
            supplyLogistics: {
                recent: [
                    {
                        id: 'supply_loaded_1',
                        ammunitionAmount: 8,
                        factionId: 'faction_1',
                        occurredAtMs: 2100,
                        settlementId: 'settlement_alpha',
                        territoryId: 'alpha',
                        truckId: 'supply_truck_alpha',
                        type: 'supply_truck_loaded',
                    },
                ],
            },
        },
    };
    const activeSignature = buildGameMapViewSignature(game, 'POLITICAL', null);
    const regularTickSignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 2600,
    }, 'POLITICAL', null);
    const expiredDeathSignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 3901,
    }, 'POLITICAL', null);
    const expiredSupplySignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 3902,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            combatEvents: {
                recent: [],
            },
        },
    }, 'POLITICAL', null);
    const activeSupplyOnlySignature = buildGameMapViewSignature({
        ...game,
        simulationTimeMs: 2600,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            combatEvents: {
                recent: [],
            },
        },
    }, 'POLITICAL', null);
    const civilianJobChangedSignature = buildGameMapViewSignature({
        ...game,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            civilianJobs: {
                byId: {
                    ...game.totalWarSandbox.civilianJobs.byId,
                    job_build: {
                        ...game.totalWarSandbox.civilianJobs.byId.job_build,
                        type: 'PATROL',
                    },
                },
            },
        },
    }, 'POLITICAL', null);

    assert.equal(regularTickSignature, activeSignature);
    assert.notEqual(expiredDeathSignature, activeSignature);
    assert.notEqual(expiredSupplySignature, activeSupplyOnlySignature);
    assert.notEqual(civilianJobChangedSignature, activeSignature);
});

test('renderSnapshot 地图签名会跟随现代经济库存和短缺变化', () => {
    const game = buildGame();
    const base = buildGameMapViewSignature(game, 'POLITICAL', null);
    const storageChanged = buildGameMapViewSignature({
        ...game,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            settlements: {
                ...game.totalWarSandbox.settlements,
                byId: {
                    ...game.totalWarSandbox.settlements.byId,
                    settlement_alpha: {
                        ...game.totalWarSandbox.settlements.byId.settlement_alpha,
                        storage: {
                            ...game.totalWarSandbox.settlements.byId.settlement_alpha.storage,
                            [RESOURCE_TYPES.POWER]: 9,
                        },
                    },
                },
            },
        },
    }, 'POLITICAL', null);
    const shortageChanged = buildGameMapViewSignature({
        ...game,
        totalWarSandbox: {
            ...game.totalWarSandbox,
            economy: {
                ...game.totalWarSandbox.economy,
                bySettlementId: {
                    settlement_alpha: {
                        shortages: {
                            [RESOURCE_TYPES.POWER]: {
                                severity: 6,
                            },
                        },
                    },
                },
            },
        },
    }, 'POLITICAL', null);

    assert.notEqual(storageChanged, base);
    assert.notEqual(shortageChanged, base);
});

test('renderSnapshot 会按 history viewingTurn 返回历史地图数据', () => {
    const liveGame = buildGame();
    const snapshotGame = {
        ...buildGame(),
        turnSeed: 'snapshot-seed',
        territories: {
            ...liveGame.territories,
            alpha: {
                ...liveGame.territories.alpha,
                owner: 'faction_2',
            },
        },
    };
    const state = {
        game: {
            game: liveGame,
            mapMode: 'POLITICAL',
            view: { selectedTerritory: null },
        },
        history: {
            snapshots: [snapshotGame],
            viewingTurn: 0,
        },
    };

    const viewModel = selectDisplayedGameMapViewModel(state);

    assert.equal(viewModel.data, snapshotGame);
    assert.equal(viewModel.signature, buildGameMapViewSignature(snapshotGame, 'POLITICAL', null));
});

function buildState() {
    return {
        game: {
            game: buildGame(),
            mapMode: 'POLITICAL',
            view: { selectedTerritory: null },
        },
        history: {
            snapshots: [],
            viewingTurn: -1,
        },
    };
}

function buildGame() {
    return {
        aiStates: {},
        factions: {
            faction_1: {
                color: '#00ff88',
                id: 'faction_1',
                isHuman: true,
                name: 'Faction One',
            },
            faction_2: {
                color: '#ff3366',
                id: 'faction_2',
                isHuman: false,
                name: 'Faction Two',
            },
        },
        log: [],
        mapDisplayTerritoryIds: ['alpha', 'bravo'],
        operations: {},
        playableTerritoryIds: ['alpha', 'bravo', 'charlie'],
        simulationTimeMs: 0,
        startView: {
            countryName: 'Testland',
            latitude: 31.123456,
            longitude: 121.987654,
            scope: 'COUNTRY',
        },
        totalWarSandbox: {
            combatEvents: { recent: [] },
            economy: {
                bySettlementId: {},
            },
            entities: {
                byId: {
                    unit_alpha: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'unit_alpha',
                        maxHp: 100,
                        missionId: null,
                        position: {
                            latitude: 31,
                            longitude: 121,
                            localX: 0.5,
                            localY: 0.5,
                        },
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                },
            },
            missions: { byId: {} },
            settlements: {
                byId: {
                    settlement_alpha: {
                        id: 'settlement_alpha',
                        storage: {
                            [RESOURCE_TYPES.FOOD]: 120,
                            [RESOURCE_TYPES.POWER]: 24,
                        },
                    },
                },
            },
        },
        territories: {
            alpha: buildTerritory('alpha', 'Alpha', 'faction_1', 31, 121),
            bravo: buildTerritory('bravo', 'Bravo', 'faction_2', 32, 122),
            charlie: buildTerritory('charlie', 'Charlie', null, 33, 123),
        },
        turnSeed: 'live-seed',
        worldEvents: [],
    };
}

function buildTerritory(id, name, owner, latitude, longitude) {
    return {
        army: {
            militia: 2000,
            regulars: 8000,
        },
        civilian_factories: 1,
        factories: 2,
        fort_level: 1,
        has_supply_shortage: false,
        id,
        is_blackout: false,
        is_capital: owner === 'faction_1',
        is_sabotaged: false,
        is_supplied: true,
        latitude,
        lobbying_fatigue: 0,
        longitude,
        money_yield: 120,
        name,
        owner,
        population: 1000000,
        propaganda_towers: 0,
        satisfaction: 68,
        server_node_level: 1,
        supply: 80,
        supply_depots: 1,
        terrain: 'PLAINS',
    };
}
