import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { PRODUCTION_FOCUS_PRESETS } from '../../src/game/productionFocusSystem.js';
import {
    advanceEconomySimulation,
    createEmptyEconomyRoot,
    isEconomyRootReady,
    normalizeEconomyRoot,
    summarizeEconomyState,
    transferSettlementResources,
} from '../../src/game/economyResourceSystem.js';
import {
    BUILDING_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createEconomyState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    return { engine, state };
}

test('economy root helpers 会规范化可序列化根', () => {
    const empty = createEmptyEconomyRoot();

    assert.equal(isEconomyRootReady(empty), true);
    assert.equal(isEconomyRootReady({ bySettlementId: {}, byFactionId: {}, recent: {} }), false);
    assert.deepEqual(normalizeEconomyRoot({
        bySettlementId: { settlement_alpha: { stockpileAfter: { food: 1 } } },
        recent: [{ id: 'event_1', type: 'resource_shortage' }, null],
        lastTickAtMs: 1200,
    }).recent, [{ id: 'event_1', type: 'resource_shortage' }]);
});

test('advanceEconomySimulation 会生产消耗现代资源并写入 settlement summary', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    const beforePower = settlement.storage[RESOURCE_TYPES.POWER];

    const result = advanceEconomySimulation(state, { nowMs: 10000 });
    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.deepEqual(result.events, []);
    assert.ok(summary.production[RESOURCE_TYPES.POWER] > 0);
    assert.equal(summary.productionLines.activeLineCount > 0, true);
    assert.ok(summary.demand[RESOURCE_TYPES.FOOD] > 0);
    assert.notEqual(settlement.storage[RESOURCE_TYPES.POWER], beforePower);
    assert.equal(settlement.productionLineSummary.activeLineCount, summary.productionLines.activeLineCount);
    assert.equal(state.totalWarSandbox.economy.byFactionId[settlement.factionId].settlementCount > 0, true);
    assert.equal(state.totalWarSandbox.economy.byFactionId[settlement.factionId].productionLineCount > 0, true);
});

test('transferSettlementResources 会在 settlement 库存之间转运弹药', () => {
    const { state } = createEconomyState();
    const sourceSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const targetSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Bravo;
    const sourceSettlement = state.totalWarSandbox.settlements.byId[sourceSettlementId];
    const targetSettlement = state.totalWarSandbox.settlements.byId[targetSettlementId];
    sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 11;
    targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 2;

    const result = transferSettlementResources(state, {
        amount: 8,
        nowMs: 12000,
        resourceType: RESOURCE_TYPES.SHELL_AMMUNITION,
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });

    assert.equal(result.ok, true);
    assert.equal(result.transferredAmount, 8);
    assert.equal(result.sourceSettlementId, sourceSettlementId);
    assert.equal(result.targetSettlementId, targetSettlementId);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 3);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 10);
    assert.equal(sourceSettlement.updatedAtMs, 12000);
    assert.equal(targetSettlement.updatedAtMs, 12000);
    assert.equal(result.sourceStockpileBefore[RESOURCE_TYPES.SHELL_AMMUNITION], 11);
    assert.equal(result.targetStockpileAfter[RESOURCE_TYPES.SHELL_AMMUNITION], 10);
});

test('transferSettlementResources 库存不足时按可用量转运', () => {
    const { state } = createEconomyState();
    const sourceSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const targetSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 3;
    targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 0;

    const result = transferSettlementResources(state, {
        amount: 8,
        resourceType: RESOURCE_TYPES.SHELL_AMMUNITION,
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });

    assert.equal(result.ok, true);
    assert.equal(result.transferredAmount, 3);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 0);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 3);
});

test('transferSettlementResources 会转运电力并遵守 storage cap', () => {
    const { state } = createEconomyState();
    const sourceSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Alpha];
    const targetSettlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId.Bravo];
    sourceSettlement.storage[RESOURCE_TYPES.POWER] = 40;
    targetSettlement.storage[RESOURCE_TYPES.POWER] = 255;

    const result = transferSettlementResources(state, {
        amount: 20,
        resourceType: RESOURCE_TYPES.POWER,
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });

    assert.equal(result.ok, true);
    assert.equal(result.resourceType, RESOURCE_TYPES.POWER);
    assert.equal(result.transferredAmount, 5);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.POWER], 35);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.POWER], 260);
});

test('advanceEconomySimulation 会记录资源短缺事件并进入 economy summary', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.POWER] = 0;
    settlement.industry.power = 0;
    settlement.industry.civilian = 0;
    settlement.industry.military = 8;
    state.territories.Alpha.server_node_level = 8;

    const result = advanceEconomySimulation(state, { nowMs: 10000 });
    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];
    const economySummary = summarizeEconomyState(state.totalWarSandbox);

    assert.ok(summary.shortages[RESOURCE_TYPES.POWER].severity > 0);
    assert.ok(result.events.some((event) => (
        event.type === 'resource_shortage'
        && event.resourceType === RESOURCE_TYPES.POWER
        && event.settlementId === settlementId
    )));
    assert.equal(economySummary.settlementShortageCount > 0, true);
    assert.equal(economySummary.shortageCountsByResource[RESOURCE_TYPES.POWER] > 0, true);
    assert.equal(economySummary.productionLineCount > 0, true);
});

test('advanceEconomySimulation 会用 settlement 导弹库存 给同地块防空阵地补拦截弹', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'air_defense_alpha',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 1, interceptorCooldownUntilMs: 9000 },
        }),
    ]);

    const result = advanceEconomySimulation(state, { nowMs: 10000 });

    const entity = state.totalWarSandbox.entities.byId.air_defense_alpha;
    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.equal(entity.metadata.interceptorAmmo, 4);
    assert.equal(entity.metadata.interceptorAmmoSourceSettlementId, settlementId);
    assert.equal(entity.metadata.interceptorResuppliedAtMs, 10000);
    assert.deepEqual(summary.interceptorResupply.resuppliedEntityIds, ['air_defense_alpha']);
    assert.equal(summary.interceptorResupply.ammunitionSpent, 3);
    assert.equal(settlement.interceptorResupplySummary.ammunitionSpent, 3);
    assert.equal(summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION], settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION]);
    assert.ok(summary.consumed[RESOURCE_TYPES.MISSILE_AMMUNITION] >= 3);
    assert.ok(result.events.some((event) => (
        event.type === 'interceptor_resupply'
        && event.settlementId === settlementId
        && event.ammunitionSpent === 3
        && event.resuppliedEntityIds.includes('air_defense_alpha')
    )));
});

test('advanceEconomySimulation 会保留最近的拦截弹补给事件供诊断追溯', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'air_defense_alpha',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 3, interceptorCooldownUntilMs: 0 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });
    advanceEconomySimulation(state, { nowMs: 20000 });

    const latestSummary = state.totalWarSandbox.economy.bySettlementId[settlementId];
    const resupplyEvents = state.totalWarSandbox.economy.recent.filter((event) => event.type === 'interceptor_resupply');

    assert.equal(latestSummary.interceptorResupply.ammunitionSpent, 0);
    assert.equal(resupplyEvents.length, 1);
    assert.equal(resupplyEvents[0].occurredAtMs, 10000);
    assert.deepEqual(resupplyEvents[0].resuppliedEntityIds, ['air_defense_alpha']);
});

test('advanceEconomySimulation 不会在无弹药或防空冷却中补拦截弹', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    settlement.storage[RESOURCE_TYPES.POWER] = 0;
    settlement.storage[RESOURCE_TYPES.FUEL] = 0;
    settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = 0;
    settlement.industry.military = 0;
    state.territories.Alpha.factories = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'air_defense_empty_stock',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 0 },
        }),
        createWorldEntity({
            id: 'air_defense_cooling',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 20000 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });

    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];
    assert.equal(state.totalWarSandbox.entities.byId.air_defense_empty_stock.metadata.interceptorAmmo, 0);
    assert.equal(state.totalWarSandbox.entities.byId.air_defense_cooling.metadata.interceptorAmmo, 0);
    assert.deepEqual(summary.interceptorResupply.resuppliedEntityIds, []);
    assert.equal(summary.interceptorResupply.ammunitionSpent, 0);
    assert.equal(settlement.interceptorResupplySummary, undefined);
});

test('advanceEconomySimulation 会使用本 tick 弹药生产线产出补拦截弹', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    settlement.storage[RESOURCE_TYPES.POWER] = 200;
    settlement.storage[RESOURCE_TYPES.FUEL] = 200;
    settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = 200;
    // Only the dedicated missile line contributes to this receipt.
    settlement.industry.military = 36;
    settlement.storage[RESOURCE_TYPES.METAL] = 220;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'air_defense_alpha',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 0 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });

    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];
    assert.equal(state.totalWarSandbox.entities.byId.air_defense_alpha.metadata.interceptorAmmo, 4);
    assert.ok(summary.production[RESOURCE_TYPES.MISSILE_AMMUNITION] >= 4);
    assert.equal(summary.interceptorResupply.ammunitionSpent, 4);
});

test('advanceEconomySimulation 会在生产线取向变化后记录 economy event', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];

    const baseline = advanceEconomySimulation(state, { nowMs: 10000 });
    assert.equal(baseline.events.some((event) => event.type === 'production_focus_applied'), false);

    settlement.productionLineFocus = {
        preset: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
        updatedAtMs: 12000,
        updatedByFactionId: settlement.factionId,
    };
    const focused = advanceEconomySimulation(state, { nowMs: 20000 });
    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.equal(summary.productionLines.focus.preset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.ok(focused.events.some((event) => (
        event.type === 'production_focus_applied'
        && event.settlementId === settlementId
        && event.focusPreset === PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY
    )));
});

test('advanceEconomySimulation 会用 settlement 导弹库存 给同地块发射平台补导弹库存', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_alpha',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { missileStockpile: 0 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });

    const entity = state.totalWarSandbox.entities.byId.silo_alpha;
    const summary = state.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.equal(entity.metadata.missileStockpile, 3);
    assert.equal(entity.metadata.missileStockpileSourceSettlementId, settlementId);
    assert.equal(entity.metadata.missileStockpileResuppliedAtMs, 10000);
    assert.deepEqual(summary.interceptorResupply.launcherResuppliedEntityIds, ['silo_alpha']);
    assert.equal(summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION], settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION]);
});

test('advanceEconomySimulation 不给敌方地块的发射平台补弹', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_enemy',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_99',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 0 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });

    const entity = state.totalWarSandbox.entities.byId.silo_enemy;
    assert.equal(entity.metadata.missileStockpile, 0);
});

test('advanceEconomySimulation 会给同地块的移动发射车补导弹库存', () => {
    const { state } = createEconomyState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { missileStockpile: 1 },
        }),
    ]);

    advanceEconomySimulation(state, { nowMs: 10000 });

    const entity = state.totalWarSandbox.entities.byId.launcher_alpha;
    assert.equal(entity.metadata.missileStockpile, 3);
});

test('a freshly initialized campaign posts successive typed balances directly into the settlement ledger', () => {
    const {state}=createEconomyState();
    const id=state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const town=state.totalWarSandbox.settlements.byId[id];
    // This fresh setup has no serialized input. The public economy tick alone
    // owns credits/debits; a second tick must start where the previous one ended.
    let before={...town.storage};
    for (const nowMs of [10000,20000,30000]) {
        advanceEconomySimulation(state,{nowMs});
        const entry=state.totalWarSandbox.economy.bySettlementId[id];
        assert.equal(entry.stockpileBefore.ammunition,undefined);
        assert.equal(town.storage.early_ammunition,undefined);
        for (const key of AMMUNITION_RESOURCE_TYPES) {
            assert.equal(entry.stockpileBefore[key],before[key]);
            assert.equal(entry.stockpileAfter[key],town.storage[key]);
            assert.ok(Number.isFinite(town.storage[key]) && town.storage[key]>=0);
        }
        assert.ok(entry.production[RESOURCE_TYPES.BULLET_AMMUNITION]>0);
        before={...town.storage};
    }
});
