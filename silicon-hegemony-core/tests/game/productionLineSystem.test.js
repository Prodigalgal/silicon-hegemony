import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { RESOURCE_TYPES, resolveSettlementStorageCap } from '../../src/game/economyResourceCatalog.js';
import { PRODUCTION_FOCUS_PRESETS } from '../../src/game/productionFocusSystem.js';
import { civilianInputOrder, describeCivilianProvision, essentialReserve } from '../../src/game/civilianProvisionPolicy.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createProductionLineState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    const territory = state.territories[settlement.territoryId];
    return { state, settlement, territory };
}

test('calculateSettlementProductionLineSummary 会从城市产业派生生产线产出和输入需求', () => {
    const { state, settlement, territory } = createProductionLineState();

    const summary = calculateSettlementProductionLineSummary(state, settlement, territory, settlement.storage);

    assert.equal(summary.activeLineCount > 0, true);
    assert.equal(summary.totalSlots > 0, true);
    assert.equal(summary.production[RESOURCE_TYPES.POWER] > 0, true);
    assert.equal(summary.production[RESOURCE_TYPES.FOOD] > 0, true);
    assert.equal(summary.demand[RESOURCE_TYPES.POWER] > 0, true);
    assert.equal(summary.lines.some((line) => line.type === 'power_grid' && line.efficiency > 0), true);
});

test('沙盘加工需有原粮与设施，电力不足、仓满、超额加成均不能凭空产粮', () => {
    const { state, settlement, territory } = createProductionLineState();
    state.pixelSandboxEnabled = true;
    const faction = state.factions[settlement.factionId];
    faction.era = { index: 3 };
    const mill = (stock, sites = { granary: 1 }) =>
        calculateSettlementProductionLineSummary(state, settlement, territory, stock, sites);
    const empty = mill({ power: 100 });
    assert.equal(empty.production.food, 0);
    assert.ok(empty.bottlenecksByResource.grain);
    assert.equal(mill({ power: 100, grain: 30 }, {}).production.food, 0);
    const cap = resolveSettlementStorageCap('food', settlement, territory);
    const full = mill({ grain: 40, food: cap, power: 60 });
    assert.equal(full.inputConsumed.grain, 0);
    assert.equal(full.production.food, 0);
    faction.technology.modifiers.foodProduction = 5;
    const limited = mill({ grain: 0.68, power: 10 });
    assert.equal(limited.inputConsumed.grain, 0.68);
    assert.equal(limited.production.food, 0.68);
    const capped = mill({ grain: 30, food: cap - 0.25, power: 10 });
    assert.equal(capped.inputConsumed.grain, 0.25);
    assert.equal(capped.production.food, 0.25);
    settlement.population = 0;
    assert.equal(mill({ grain: 4 }).production.food, 0);
    faction.era.index = 0;
    assert.ok(mill({ grain: 4 }).production.food > 0);
});

test('calculateSettlementProductionLineSummary 会把输入不足记录为生产线瓶颈', () => {
    const { state, settlement, territory } = createProductionLineState();
    const emptyStockpile = {
        [RESOURCE_TYPES.FOOD]: 0,
        [RESOURCE_TYPES.POWER]: 0,
        [RESOURCE_TYPES.FUEL]: 0,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0,
        [RESOURCE_TYPES.BULLET_AMMUNITION]: 0,
        [RESOURCE_TYPES.MEDICINE]: 0,
        [RESOURCE_TYPES.CHIPS]: 0,
        [RESOURCE_TYPES.COMPUTE]: 0,
    };

    const summary = calculateSettlementProductionLineSummary(state, settlement, territory, emptyStockpile);

    assert.equal(summary.bottleneckCount > 0, true);
    assert.equal(Object.keys(summary.bottlenecksByResource).length > 0, true);
    assert.equal(summary.lines.some((line) => line.bottlenecks.length > 0), true);
});

test('calculateSettlementProductionLineSummary 会读取科技 modifier 提升相关生产线效率', () => {
    const { state, settlement, territory } = createProductionLineState();
    const baseline = calculateSettlementProductionLineSummary(state, settlement, territory, settlement.storage);
    state.factions[settlement.factionId].technology.modifiers.powerProduction = 0.5;

    const upgraded = calculateSettlementProductionLineSummary(state, settlement, territory, settlement.storage);

    assert.equal(upgraded.production[RESOURCE_TYPES.POWER] > baseline.production[RESOURCE_TYPES.POWER], true);
});

test('calculateSettlementProductionLineSummary 会按生产线取向重排槽位但保持总槽位稳定', () => {
    const { state, settlement, territory } = createProductionLineState();
    settlement.storage[RESOURCE_TYPES.POWER] = 500;
    settlement.storage[RESOURCE_TYPES.FUEL] = 500;
    settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = 500;
    const baseline = calculateSettlementProductionLineSummary(state, settlement, territory, settlement.storage);

    settlement.productionLineFocus = {
        preset: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
    };
    const focused = calculateSettlementProductionLineSummary(state, settlement, territory, settlement.storage);
    const baselineAmmo = baseline.lines.find((line) => line.type === 'ammunition_workshop');
    const focusedAmmo = focused.lines.find((line) => line.type === 'ammunition_workshop');
    const baselineFood = baseline.lines.find((line) => line.type === 'food_processing');
    const focusedFood = focused.lines.find((line) => line.type === 'food_processing');

    assert.equal(focused.focus.preset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.equal(focused.totalSlots, baseline.totalSlots);
    assert.equal(focusedAmmo.slots > baselineAmmo.slots, true);
    assert.equal(focusedAmmo.output[RESOURCE_TYPES.BULLET_AMMUNITION] > baselineAmmo.output[RESOURCE_TYPES.BULLET_AMMUNITION], true);
    assert.equal(focusedFood.slots < baselineFood.slots, true);
});


test('civilian input priority allocates scarce power without creating power or food', () => {
    const { state, settlement, territory } = createProductionLineState();
    state.pixelSandboxEnabled = true;
    state.factions[settlement.factionId].era = {index:3};
    settlement.population = 0;
    const stocks = { grain: 20, power: 0.55, ore: 25, medicine: 18, food: 0, fuel: 0, industrial_materials: 0 };
    const levels = { smelter: 5, granary: 1 };
    const order = civilianInputOrder(state, stocks, { food: 5 });
    const calc = (inventory, priority) => calculateSettlementProductionLineSummary(state, settlement, territory,
        inventory, levels, null, 0, null, priority);
    const defaultLines = calc(stocks,[]);
    const essential = calc(stocks,order);
    assert.deepEqual(order,['power_grid','food_processing']);
    assert.ok(essential.production.food > defaultLines.production.food);
    assert.ok(essential.inputConsumed.power <= stocks.power);
    assert.equal(essential.totalSlots,defaultLines.totalSlots);
    assert.equal(calc({...stocks, grain:0},order).production.food,0);
    assert.equal(civilianInputOrder(state,{food:25},{food:3}).length,0);
    assert.equal(essentialReserve('medicine',3),6);
    assert.deepEqual(describeCivilianProvision({food:2},{food:4},{food:2},order).food,
        {requested:4,used:2,unmet:2,reserve:12,stock:2,productionPrioritized:true});
});
