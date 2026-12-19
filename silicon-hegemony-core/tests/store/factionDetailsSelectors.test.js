import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_STATES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createMission,
    createWorldEntity,
    indexMissions,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import {
    areFactionDetailsViewModelsEqual,
    selectFactionDetailsViewModel,
} from '../../src/store/factionDetailsSelectors.js';

test('沙盘势力面板以当前仓库为准，单独列出平民在途的原粮', () => {
    const state = buildState();
    const game = state.game.game;
    const fid = 'faction_1';
    game.pixelSandboxEnabled = true;
    game.territories.capital.latitude = 31;
    game.territories.alpha.latitude = 32;
    game.battlefieldSummary = { factionTotals: { [fid]: { grainInTransit: 14 } } };
    game.totalWarSandbox.economy = { byFactionId: { [fid]: { stockpile: { grain: 0, food: 200 } } } };
    game.totalWarSandbox.settlements = { byId: {
        town: { id: 'town', territoryId: 'capital', factionId: fid, storage: { grain: 23, food: 18 } },
        village: { id: 'village', territoryId: 'alpha', factionId: fid, storage: { grain: 5, food: 10 } },
    } };
    const snapshot = selectFactionDetailsViewModel(state, fid);
    assert.equal(snapshot.modernResources.grain, 28);
    assert.equal(snapshot.modernResources.food, 28);
    assert.equal(snapshot.modernResources.grainInTransit, 14);
    assert.equal(snapshot.resourceLedger.byResource.food.production, 0);
    const changed = selectFactionDetailsViewModel({ ...state, game: { ...state.game,
        game: { ...game, battlefieldSummary: { factionTotals: { [fid]: { grainInTransit: 33 } } } } } }, fid);
    assert.equal(changed.modernResources.grainInTransit, 33);
    assert.notEqual(changed.signature, snapshot.signature);
});

test('沙盘国力读取活体名册和两条科研进度，产线按当前归属刷新', () => {
    const state = buildState();
    const game = state.game.game;
    const factionId = 'faction_1';
    game.pixelSandboxEnabled = true;
    game.territories.capital.latitude = 31;
    game.territories.bravo.latitude = 32;
    game.battlefieldSummary = { factionTotals: { [factionId]: { civilian: 12, worker: 3, rifleman: 2, tank: 2, zombie: 1 } } };
    game.factions[factionId].era = { index: 0, plans: { activePlanId: 'prim_bronze_hearth', progressById: {} } };
    game.factions[factionId].technology = { researching: { technologyId: 'civic_materials_standards' },
        progressByTechnologyId: { civic_materials_standards: 14 } };
    game.totalWarSandbox.settlements = { byId: {
        home: { id: 'home', territoryId: 'capital', factionId, storage: {} },
        captured: { id: 'captured', territoryId: 'bravo', factionId, storage: {} },
    } };
    const line = (type, power) => ({ type, slots: 1, output: { power } });
    game.totalWarSandbox.economy = { bySettlementId: {
        home: { factionId, productionLines: { lines: [line('power_grid', 2), line('civic_power_plant', 0)] } },
        captured: { factionId, productionLines: { lines: [line('power_grid', 128)] } },
    } };
    game.totalWarSandbox.productionQueue = [{ id: 'order-1', factionId, territoryId: 'capital',
        branch: 'helicopter_wing', zhTitle: '直升机', enTitle: 'Helicopter', status: 'training', progress: 0.25 }];
    const before = selectFactionDetailsViewModel(state, factionId);
    assert.equal(before.totalPopulation, 17);
    assert.equal(before.computeActive, false);
    assert.equal(before.eraResearch.id, 'prim_bronze_hearth');
    assert.equal(before.technology.researching.id, 'civic_materials_standards');
    assert.equal(before.manufacturingOrders[0].progress, 25);
    assert.deepEqual(before.productionLines.map(({ type, output }) => [type, output]), [
        ['power_grid', { power: 2 }], ['civic_power_plant', {}],
    ]);

    const updated = structuredClone(state);
    const next = updated.game.game;
    next.totalWarSandbox.economy.bySettlementId.home.productionLines.lines = [line('civic_power_plant', 2), line('power_grid', 0)];
    const after = selectFactionDetailsViewModel(updated, factionId);
    assert.notEqual(before.signature, after.signature);
    assert.deepEqual(after.productionLines.map(({ type, output }) => [type, output]), [
        ['power_grid', {}], ['civic_power_plant', { power: 2 }],
    ]);
    const progressed = structuredClone(updated);
    progressed.game.game.factions[factionId].era.plans.progressById.prim_bronze_hearth = 12;
    const research = selectFactionDetailsViewModel(progressed, factionId);
    assert.notEqual(after.signature, research.signature);
    assert.ok(research.eraResearch.progressPercent > 0);
});

test('factionDetails selector 会忽略 simulation/log/worldEvents/AI 噪音', () => {
    const state = buildState();
    const base = selectFactionDetailsViewModel(state, 'faction_1');
    const noisy = selectFactionDetailsViewModel({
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
    }, 'faction_1');

    assert.strictEqual(noisy, base);
    assert.equal(noisy.signature, base.signature);
    assert.equal(areFactionDetailsViewModelsEqual(base, noisy), true);
});

test('factionDetails selector 会跟随 faction 资源、军力和将领变化', () => {
    const state = buildState();
    const base = selectFactionDetailsViewModel(state, 'faction_1');
    const changedFaction = selectFactionDetailsViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                factions: {
                    ...state.game.game.factions,
                    faction_1: {
                        ...state.game.game.factions.faction_1,
                        generals: [
                            ...state.game.game.factions.faction_1.generals,
                            {
                                id: 'general_2',
                                location: 'delta',
                                name: 'General Two',
                                trait: 'logistics_expert',
                            },
                        ],
                        money: 2300,
                        totalArmy: {
                            militia: 200,
                            regulars: 5000,
                        },
                    },
                },
            },
        },
    }, 'faction_1');

    assert.notEqual(changedFaction.signature, base.signature);
    assert.equal(changedFaction.money, 2300);
    assert.equal(changedFaction.armyBreakdown.total, 5200);
    assert.equal(changedFaction.generals.length, 2);
});

test('factionDetails selector 只对选中 faction 的 controlled territory 展示字段敏感', () => {
    const state = buildState();
    const base = selectFactionDetailsViewModel(state, 'faction_1');
    const unrelatedTerritory = selectFactionDetailsViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                territories: {
                    ...state.game.game.territories,
                    bravo: {
                        ...state.game.game.territories.bravo,
                        supply: 99,
                    },
                },
            },
        },
    }, 'faction_1');
    const changedControlledTerritory = selectFactionDetailsViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                territories: {
                    ...state.game.game.territories,
                    alpha: {
                        ...state.game.game.territories.alpha,
                        factories: 7,
                        supply: 26,
                    },
                },
            },
        },
    }, 'faction_1');

    assert.strictEqual(unrelatedTerritory, base);
    assert.strictEqual(unrelatedTerritory.controlledTerritories, base.controlledTerritories);
    assert.equal(unrelatedTerritory.signature, base.signature);
    assert.equal(areFactionDetailsViewModelsEqual(base, unrelatedTerritory), true);
    assert.notEqual(changedControlledTerritory.signature, base.signature);
    assert.equal(changedControlledTerritory.stats.totalSupply, 41);
    assert.equal(changedControlledTerritory.stats.totalFactories, 10);
    assert.deepEqual(
        changedControlledTerritory.controlledTerritories.map((territory) => territory.id),
        ['capital', 'alpha'],
    );
});

test('factionDetails selector 会把 controlled territory 的 sandbox 实体 summary 暴露给 UI', () => {
    const state = buildState();
    const viewModel = selectFactionDetailsViewModel(state, 'faction_1');
    const capital = viewModel.controlledTerritories.find((territory) => territory.id === 'capital');

    assert.deepEqual({
        activeMissions: capital.entitySummary.activeMissions,
        buildings: capital.entitySummary.buildings,
        total: capital.entitySummary.total,
        units: capital.entitySummary.units,
        vehicles: capital.entitySummary.vehicles,
    }, {
        activeMissions: 1,
        buildings: 1,
        total: 3,
        units: 1,
        vehicles: 1,
    });
});

test('factionDetails selector 会跟随 sandbox 实体变化刷新 controlled territory summary', () => {
    const state = buildState();
    const base = selectFactionDetailsViewModel(state, 'faction_1');
    const changed = selectFactionDetailsViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...state.game.game,
                totalWarSandbox: {
                    ...state.game.game.totalWarSandbox,
                    entities: indexWorldEntities([
                        ...Object.values(state.game.game.totalWarSandbox.entities.byId),
                        createWorldEntity({
                            id: 'alpha_vehicle_1',
                            type: VEHICLE_ENTITY_TYPES.ARMORED_CAR,
                            factionId: 'faction_1',
                            territoryId: 'alpha',
                        }),
                    ]),
                },
            },
        },
    }, 'faction_1');

    assert.notEqual(changed.signature, base.signature);
    assert.equal(
        changed.controlledTerritories.find((territory) => territory.id === 'alpha').entitySummary.vehicles,
        1,
    );
});

test('factionDetails selector 会跟随 room commander 配置变化', () => {
    const state = buildState();
    const base = selectFactionDetailsViewModel(state, 'faction_2');
    const changedCommander = selectFactionDetailsViewModel({
        ...state,
        room: {
            ...state.room,
            factionsConfig: {
                ...state.room.factionsConfig,
                faction_2: {
                    commanderName: 'Commander New',
                    isHuman: false,
                },
            },
        },
    }, 'faction_2');

    assert.notEqual(changedCommander.signature, base.signature);
    assert.equal(changedCommander.commanderName, 'Commander New');
});

test('factionDetails selector 会按 history viewingTurn 返回历史势力详情', () => {
    const liveGame = buildGame();
    const snapshotGame = {
        ...buildGame(),
        factions: {
            ...buildGame().factions,
            faction_1: {
                ...buildGame().factions.faction_1,
                money: 77,
                name: 'Snapshot Faction',
            },
        },
    };
    const viewModel = selectFactionDetailsViewModel({
        game: {
            game: liveGame,
            view: {},
        },
        history: {
            snapshots: [snapshotGame],
            viewingTurn: 0,
        },
        room: buildRoom(),
    }, 'faction_1');

    assert.equal(viewModel.name, 'Snapshot Faction');
    assert.equal(viewModel.money, 77);
});

function buildState() {
    return {
        game: {
            game: buildGame(),
            view: {},
        },
        history: {
            snapshots: [],
            viewingTurn: -1,
        },
        room: buildRoom(),
    };
}

function buildRoom() {
    return {
        factionsConfig: {
            faction_1: {
                commanderName: 'Player',
                isHuman: true,
            },
            faction_2: {
                commanderName: 'Commander Old',
                isHuman: false,
            },
        },
    };
}

function buildGame() {
    return {
        aiStates: {},
        factions: {
            faction_1: {
                avgSatisfaction: 71,
                color: '#00ff88',
                computing_power: 40,
                doctrine: null,
                generals: [
                    {
                        id: 'general_1',
                        location: 'capital',
                        name: 'General One',
                        trait: 'iron_will',
                    },
                ],
                id: 'faction_1',
                isHuman: true,
                money: 1500,
                name: 'Human One',
                techLevel: 0,
                totalArmy: {
                    militia: 100,
                    regulars: 3000,
                },
                totalPopulation: 1200000,
            },
            faction_2: {
                avgSatisfaction: 55,
                color: '#ff3366',
                computing_power: 25,
                id: 'faction_2',
                isHuman: false,
                money: 900,
                name: 'AI Two',
                techLevel: 1,
                totalArmy: {
                    militia: 900,
                    regulars: 0,
                },
                totalPopulation: 800000,
            },
        },
        log: [],
        simulationTimeMs: 0,
        totalWarSandbox: buildTotalWarSandbox(),
        territories: {
            alpha: {
                army: {
                    militia: 100,
                    regulars: 3000,
                },
                factories: 4,
                fort_level: 1,
                generalId: null,
                has_supply_shortage: false,
                id: 'alpha',
                is_blackout: false,
                is_capital: false,
                owner: 'faction_1',
                population: 500000,
                sabotaged_turns: 0,
                satisfaction: 70,
                server_node_level: 1,
                supply: 20,
            },
            bravo: {
                army: {
                    militia: 900,
                    regulars: 0,
                },
                factories: 2,
                fort_level: 0,
                generalId: null,
                id: 'bravo',
                is_capital: false,
                owner: 'faction_2',
                population: 300000,
                satisfaction: 55,
                server_node_level: 0,
                supply: 10,
            },
            capital: {
                army: {
                    militia: 50,
                    regulars: 800,
                },
                factories: 3,
                fort_level: 2,
                generalId: 'general_1',
                id: 'capital',
                is_capital: true,
                owner: 'faction_1',
                population: 700000,
                satisfaction: 73,
                server_node_level: 2,
                supply: 15,
            },
        },
        worldEvents: [],
    };
}

function buildTotalWarSandbox() {
    const entities = [
        createWorldEntity({
            id: 'capital_unit_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'capital',
            missionId: 'mission_1',
        }),
        createWorldEntity({
            id: 'capital_vehicle_1',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'capital',
            missionId: 'mission_1',
        }),
        createWorldEntity({
            id: 'capital_building_1',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_1',
            territoryId: 'capital',
        }),
        createWorldEntity({
            id: 'alpha_dead_1',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'alpha',
            state: ENTITY_STATES.DEAD,
        }),
        createWorldEntity({
            id: 'bravo_unit_1',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'bravo',
        }),
    ];

    return {
        entities: indexWorldEntities(entities),
        missions: indexMissions([
            createMission({
                id: 'mission_1',
                type: MISSION_TYPES.MUSTER_FORCE,
                factionId: 'faction_1',
                sourceTerritoryIds: ['capital'],
                targetTerritoryId: 'capital',
                assignedEntityIds: ['capital_unit_1', 'capital_vehicle_1'],
            }),
        ]),
    };
}

test('factionDetails selector 暴露实时战略/经济/现代科技与本地化领土名并忽略噪音', () => {
    const state = buildState();
    state.game.game.factions.faction_1.doctrine = 'INDUSTRIAL_WARFARE';
    state.game.game.factions.faction_1.doctrineLevel = 2;
    state.game.game.factions.faction_1.warExhaustion = 18.5;
    state.game.game.territories.capital.name = '新都心';

    const vm = selectFactionDetailsViewModel(state, 'faction_1');
    assert.equal(vm.strategy.doctrine, 'INDUSTRIAL_WARFARE');
    assert.equal(vm.strategy.doctrineLevel, 2);
    assert.equal(vm.strategy.warExhaustion, 18.5);
    assert.equal(typeof vm.economyBreakdown.netIncome, 'number');
    assert.ok(Array.isArray(vm.technology.availableIds));
    assert.equal(vm.controlledTerritories.find((t) => t.id === 'capital').name, '新都心');
});

test('factionDetails selector 在战役模式下输出非零军费/全设施维护/税率/危机/外交通行字段并保持噪音参考稳定', () => {
    const state = buildState();
    const game = state.game.game;
    game.campaignMap = { seed: 42 };
    game.turn = { number: 14, season: 2 };
    game.activeCrisis = { id: 'SILICON_SHORTAGE', name: '算力饥荒', turns_left: 6 };
    game.coalitionTarget = 'faction_1';
    game.diplomaticTies = {
        faction_1: {
            faction_2: { type: 'TRADE', turns_left: 8 },
        },
    };
    game.factions.faction_1.tax_rate = 'HIGH';
    game.factions.faction_1.attack_bonus = 2;
    game.factions.faction_1.reputation_penalty = { turns: 3, value: -15 };
    game.territories.alpha.civilian_factories = 2;
    game.territories.alpha.supply_depots = 1;
    game.territories.alpha.propaganda_towers = 1;
    game.territories.alpha.hasRail = true;
    game.territories.alpha.satisfaction = 15;
    game.totalWarSandbox = {
        ...game.totalWarSandbox,
        entities: indexWorldEntities([
            ...Object.values(game.totalWarSandbox?.entities?.byId || {}),
            createWorldEntity({
                id: 'alpha_infantry_1',
                type: UNIT_ENTITY_TYPES.INFANTRY,
                factionId: 'faction_1',
                territoryId: 'alpha',
                hp: 5000,
                maxHp: 5000,
            }),
        ]),
    };

    const vm = selectFactionDetailsViewModel(state, 'faction_1');
    assert.ok(vm.economyBreakdown.militaryUpkeep > 0, `expected militaryUpkeep > 0, got ${vm.economyBreakdown.militaryUpkeep}`);
    assert.ok(vm.economyBreakdown.facilityUpkeep > 0, `expected facilityUpkeep > 0, got ${vm.economyBreakdown.facilityUpkeep}`);
    assert.ok(vm.economyBreakdown.taxIncome > 0, `expected taxIncome > 0, got ${vm.economyBreakdown.taxIncome}`);
    assert.equal(typeof vm.economyBreakdown.netIncome, 'number');
    assert.equal(vm.strategy.taxRate, 'HIGH');
    assert.equal(vm.strategy.attackBonus, 2);
    assert.equal(vm.strategy.season, 2);
    assert.equal(vm.isCoalitionTarget, true);
    assert.equal(vm.reputationPenalty?.turns, 3);
    assert.equal(vm.reputationPenalty?.value, -15);
    assert.equal(vm.activeCrisis?.id, 'SILICON_SHORTAGE');
    assert.equal(vm.diplomacy.activePacts.length, 1);
    assert.equal(vm.diplomacy.activePacts[0].type, 'TRADE');

    const alphaVm = vm.controlledTerritories.find((t) => t.id === 'alpha');
    assert.ok(alphaVm.facilityUpkeep > 0);
    assert.equal(alphaVm.propagandaTowers, 1);
    assert.equal(alphaVm.hasRail, true);
    assert.equal(alphaVm.rebellionRisk, true);

    const noisyVm = selectFactionDetailsViewModel({
        ...state,
        game: {
            ...state.game,
            game: {
                ...game,
                aiStates: { faction_2: { status: 'thinking' } },
                log: [{ id: 'noise_log', message: 'tick' }],
                simulationTimeMs: 123456,
                worldEvents: [{ id: 'evt', title: 'noise' }],
            },
        },
    }, 'faction_1');
    assert.strictEqual(noisyVm, vm);
});
