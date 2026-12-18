import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { calculateFactionEconomyBreakdown, calculateTerritoryEconomyMetrics } from '../../src/engine/realtime/realtimeEconomy.js';
import {
    getTileTerrainProductionProfile,
    resolveBuildingTileSynergy,
    resolveTerritoryTerrainProductionProfile,
} from '../../src/game/terrainProductionBonuses.js';
import { FORMATION_BRANCHES, isFormationEntity } from '../../src/game/formations/formationCatalog.js';
import { getFormationProductionQuote, listTerritoryProductionOrders } from '../../src/game/formations/armyProductionSystem.js';
import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createBasicMockState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    return { engine, state };
}

test('不同地形区域产生显著差异化的资源产出与税收加成', () => {
    const { state } = createBasicMockState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    const territory = state.territories.Alpha;
    territory.factories = 2;
    territory.civilian_factories = 2;
    territory.server_node_level = 2;
    settlement.industry = { civilian: 2, military: 2, logistics: 1, power: 2, data: 2, chip: 2 };
    const fullStock = {
        [RESOURCE_TYPES.FOOD]: 200,
        [RESOURCE_TYPES.POWER]: 200,
        [RESOURCE_TYPES.FUEL]: 200,
        [RESOURCE_TYPES.WOOD]: 200,
        [RESOURCE_TYPES.METAL]: 200,
        [RESOURCE_TYPES.MASONRY]: 200,
        [RESOURCE_TYPES.CRUDE_OIL]: 200,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 200,
        [RESOURCE_TYPES.BULLET_AMMUNITION]: 200,
        [RESOURCE_TYPES.MEDICINE]: 200,
        [RESOURCE_TYPES.CHIPS]: 200,
        [RESOURCE_TYPES.COMPUTE]: 200,
    };

    const evalTerrain = (terrain, isCoast = false) => {
        const t = { ...territory, terrain, isCoast };
        return {
            lines: calculateSettlementProductionLineSummary(state, settlement, t, fullStock),
            econ: calculateTerritoryEconomyMetrics(state, t, state.factions[t.owner]),
        };
    };

    const plains = evalTerrain('PLAINS');
    const mountains = evalTerrain('MOUNTAINS');
    const desert = evalTerrain('DESERT');
    const swamp = evalTerrain('SWAMP');
    const urban = evalTerrain('URBAN');
    const forest = evalTerrain('FOREST');
    const plainsCoast = evalTerrain('PLAINS', true);

    assert.ok(plains.lines.production[RESOURCE_TYPES.FOOD] > mountains.lines.production[RESOURCE_TYPES.FOOD], '平原粮食产出应显著高于山地');
    assert.ok(mountains.lines.production[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] > plains.lines.production[RESOURCE_TYPES.INDUSTRIAL_MATERIALS], '山地工业建材应显著高于平原');
    assert.ok(mountains.lines.production[RESOURCE_TYPES.BULLET_AMMUNITION] > plains.lines.production[RESOURCE_TYPES.BULLET_AMMUNITION], '山地军工弹药应高于平原');
    assert.ok(forest.lines.production[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] > plains.lines.production[RESOURCE_TYPES.INDUSTRIAL_MATERIALS], '森林林木建材应高于平原');
    assert.ok(desert.lines.production[RESOURCE_TYPES.FUEL] > plains.lines.production[RESOURCE_TYPES.FUEL], '荒漠燃油开采应显著高于平原');
    assert.ok(desert.lines.production[RESOURCE_TYPES.POWER] > plains.lines.production[RESOURCE_TYPES.POWER], '荒漠光伏电力应高于平原');
    assert.ok(swamp.lines.production[RESOURCE_TYPES.MEDICINE] > plains.lines.production[RESOURCE_TYPES.MEDICINE], '沼泽医药产出应显著高于平原');
    assert.ok(urban.lines.production[RESOURCE_TYPES.CHIPS] > plains.lines.production[RESOURCE_TYPES.CHIPS], '都会芯片产出应高于平原');
    assert.ok(urban.lines.production[RESOURCE_TYPES.COMPUTE] > plains.lines.production[RESOURCE_TYPES.COMPUTE], '都会算力产出应高于平原');
    assert.ok(urban.econ.taxIncome > desert.econ.taxIncome, '都会税收应显著高于荒漠');
    assert.ok(plainsCoast.econ.taxIncome > plains.econ.taxIncome, '沿海应获得海贸税收加成');

    const mtnSyn = resolveBuildingTileSynergy({ terrain: 'MOUNTAINS' }, 'military_factory');
    assert.ok(mtnSyn && mtnSyn.bonus >= 0.25, '山地建军工厂应触发高额协同加成');
    assert.equal(getTileTerrainProductionProfile({ terrain: 'DESERT' }).terrainKey, 'DESERT');
});

test('单省开拓开局经全局平衡后具备稳健正现金流', () => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Player Frontier', isHuman: true },
        { name: 'AI Frontier', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'BALANCE-FRONTIER-01',
        regionCount: 24,
        archetype: 'continental',
        frontierSingleProvinceStart: true,
    }));

    const breakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.ok(breakdown.taxIncome > breakdown.totalUpkeep, `单省开局税收(${breakdown.taxIncome})应高于总维护费(${breakdown.totalUpkeep})`);
    assert.ok(breakdown.netIncome >= 20, `单省开局净结余(${breakdown.netIncome})应健康为正`);
    const cap = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    const prof = resolveTerritoryTerrainProductionProfile(state, cap);
    assert.ok(prof.tileCount > 0 && prof.taxMult > 0.7);
});

test('生产军队需要真实资金、兵员、物资与整训时间，工厂升级可加速，支持中途取消退款', () => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createInitialGameState([
        { name: 'Red Republic', isHuman: true },
        { name: 'Blue Union', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'ARMY-PROD-TEST-01',
        pixelSandbox: false,
        regionCount: 24,
        archetype: 'continental',
        frontierSingleProvinceStart: true,
    }));

    const cap = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(cap, '应存在玩家首都行省');

    const quoteBase = getFormationProductionQuote(state, 'faction_1', cap.id, FORMATION_BRANCHES.ARMORED_DIVISION);
    assert.equal(quoteBase.ok, true);
    assert.ok(quoteBase.moneyCost >= 400);
    assert.ok(quoteBase.materialsCost >= 40);
    assert.ok(quoteBase.durationMs >= 5000);

    // 军工工厂升级后应明显缩短整训时间
    const boostedState = {
        ...state,
        territories: {
            ...state.territories,
            [cap.id]: { ...cap, factories: (cap.factories || 0) + 2 },
        },
    };
    const quoteBoosted = getFormationProductionQuote(boostedState, 'faction_1', cap.id, FORMATION_BRANCHES.ARMORED_DIVISION);
    assert.ok(quoteBoosted.durationMs < quoteBase.durationMs, '提升军工工厂等级应缩短军队整训工期');

    const moneyBefore = state.factions.faction_1.money;
    const popBefore = state.territories[cap.id].population;
    const formationsBefore = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && isFormationEntity(e)).length;

    // 下达装甲师生产订单
    state = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.PRODUCE_FORMATION,
        territory_id: cap.id,
        branch: FORMATION_BRANCHES.ARMORED_DIVISION,
    }]);

    assert.equal(state.playerOperationFeedback.accepted, 1);
    assert.ok(state.factions.faction_1.money < moneyBefore, '下单应立即扣除资金');
    assert.ok(state.territories[cap.id].population < popBefore, '下单应立即扣除领地兵员人口');

    const formationsRightAfter = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && isFormationEntity(e)).length;
    assert.equal(formationsRightAfter, formationsBefore, '军队生产需要真实整训时间，下单瞬间不应凭空成军');

    const queue = listTerritoryProductionOrders(state.totalWarSandbox, cap.id);
    assert.equal(queue.length, 1);
    assert.equal(queue[0].branch, FORMATION_BRANCHES.ARMORED_DIVISION);

    // 推进半程时间，进度增加但仍未完成
    state = engine.advanceSimulation(state, Math.round(queue[0].durationMs * 0.45));
    const midQueue = listTerritoryProductionOrders(state.totalWarSandbox, cap.id);
    assert.equal(midQueue.length, 1);
    assert.ok(midQueue[0].progress > 0.3 && midQueue[0].progress < 0.9);

    // 推进至整训竣工，新编装甲师正式成军上场！
    state = engine.advanceSimulation(state, queue[0].durationMs + 1000);
    assert.equal(listTerritoryProductionOrders(state.totalWarSandbox, cap.id).length, 0);
    const formationsAfterDone = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && isFormationEntity(e)).length;
    assert.equal(formationsAfterDone, formationsBefore + 1, '整训竣工后应生成新编装甲师实体');

    // 测试下单后取消并获得 75% 退款
    const moneyPreCancel = state.factions.faction_1.money;
    state = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.PRODUCE_FORMATION,
        territory_id: cap.id,
        branch: FORMATION_BRANCHES.INFANTRY_DIVISION,
    }]);
    const orderId = listTerritoryProductionOrders(state.totalWarSandbox, cap.id)[0]?.id;
    assert.ok(orderId);
    const moneyAfterQueue = state.factions.faction_1.money;
    state = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.CANCEL_FORMATION_PRODUCTION,
        order_id: orderId,
    }]);
    assert.equal(listTerritoryProductionOrders(state.totalWarSandbox, cap.id).length, 0);
    assert.ok(state.factions.faction_1.money > moneyAfterQueue && state.factions.faction_1.money < moneyPreCancel, '取消生产应返还 75% 资金');
});
