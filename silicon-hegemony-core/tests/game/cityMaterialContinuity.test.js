import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { createResourceStockpile } from '../../src/game/economyResourceCatalog.js';
import { getSiteUnlockEra } from '../../src/game/eraCatalog.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';

const nodeTier = getSiteUnlockEra('server_node');

function opening(stock = {}, era = 3) {
    const town = { id: 'town', territoryId: 'home', factionId: 'blue', population: 1000000,
        industry: { chip: 1, data: 1, power: 2, logistics: 1 },
        storage: createResourceStockpile({ food: 160, grain: 300, power: 76, fuel: 86, logs: 28, metal: 56, wood: 52,
            masonry: 24, medicine: 55, chips: 48, compute: 74, industrial_materials: 150, ...stock }) };
    const territory = { id: 'home', owner: 'blue', latitude: 0, is_capital: true, server_node_level: 1 };
    const buildings = Object.fromEntries(['a', 'b', 'c', 'd'].map(id => [id, { id, category: 'building' }]));
    const sites = {};
    const state = {
        pixelSandboxEnabled: true,
        factions: { blue: { era: { index: era }, industryResearchIds: ['mod_combined_mechanized', 'mod_industrial_inventory', 'mod_distributed_dispatch', 'ind_laboratory_assay', 'ind_workshop_gauges', 'ind_grid_radio', 'ind_tracked_armor', 'sil_energy_audit', 'sil_civic_automation', 'sil_federated_compute', 'sil_microgrid_mesh', 'sil_joint_simulation'] } },
        territories: { home: territory },
        worldSites: { byId: sites },
        totalWarSandbox: {
            settlements: { byId: { town }, byTerritoryId: { home: 'town' } },
            entities: { byId: buildings, byTerritoryId: { home: Object.keys(buildings) } },
        },
    };
    const add = (kind, { id = kind, ...overrides } = {}) => {
        sites[id] = { id, kind, status: 'operational', regionId: 'home', ownerFactionId: 'blue', ...overrides };
        return id;
    };
    add('city');
    let nowMs = 0;
    const tick = () => {
        nowMs += 10000;
        advanceEconomySimulation(state, { nowMs });
        return state.totalWarSandbox.economy.bySettlementId.town;
    };
    return { town, sites, add, tick };
}

function line(summary, type) {
    return summary.productionLines.lines.find(item => item.type === type);
}

function reserveCivilianFuelDepots(add) {
    const plan = getSiteConstructionPlan('fuel_depot', 3);
    assert.equal(plan.materialsRequired * plan.constructionRecipe.industrial_materials, 4);
    return ['yard-west', 'yard-east', 'yard-south'].map(id =>
        add('fuel_depot', { id, status: 'constructing', ...plan }));
}

test('现代城市在首座民厂投产前能持续维护和供应，材料账逐期守恒', () => {
    const { town, add, tick } = opening();
    let medicineMade = 0;
    for (let period = 1; period <= 195; period++) {
        if (period === 15) add('forestry_camp');
        const before = town.storage.industrial_materials;
        const summary = tick();
        assert.equal(summary.production.industrial_materials, 0);
        assert.equal(town.storage.industrial_materials, Number((before - summary.consumed.industrial_materials).toFixed(2)));
        const spent = summary.productionLines.lines.reduce((sum, item) => sum + item.inputConsumed.industrial_materials, 0);
        assert.equal(summary.consumed.industrial_materials, Number((spent + 0.4).toFixed(2)));
        for (const key of ['industrial_materials', 'medicine', 'power', 'chips', 'compute']) {
            assert.ok(town.storage[key] > 0, key);
            assert.equal(summary.shortages[key], undefined, key);
        }
        medicineMade += summary.production.medicine;
    }
    assert.ok(medicineMade > 0, '药品用到安全线后须恢复生产');
    add('civilian_factory');
    const commissioned = tick();
    assert.ok(commissioned.production.industrial_materials > 0);
    for (const key of ['power', 'metal', 'masonry', 'wood']) {
        assert.ok(line(commissioned, 'materials_plant').inputConsumed[key] > 0, key);
    }
});

test('扣除工地待领料和本期维护后才安排非紧急加工，撤单后释放余量', () => {
    const { add, sites, tick } = opening({ industrial_materials: 36.4, chips: 12, crude_oil: 32 }, nodeTier);
    const depots = reserveCivilianFuelDepots(add);
    add('refinery');
    add('server_node', { eraTier: nodeTier });
    const held = tick();
    assert.equal(held.stockpileAfter.industrial_materials, 36);
    assert.equal(held.consumed.industrial_materials, 0.4);
    assert.equal(held.shortages.industrial_materials, undefined);
    const deferred = ['power_grid', 'fuel_refining', 'chip_fab'];
    for (const type of deferred) assert.equal(line(held, type).inputDemand.industrial_materials, 0, type);
    for (const id of depots) delete sites[id];
    const released = tick();
    for (const type of deferred) assert.ok(line(released, type).inputConsumed.industrial_materials > 0, type);
});

test('仅够施工和当期维护时不挪用库存，缺料和维护不足仍如实记录', () => {
    const { add, tick } = opening({ industrial_materials: 12.4, medicine: 0, chips: 0 });
    reserveCivilianFuelDepots(add);
    const maintained = tick();
    assert.equal(maintained.stockpileAfter.industrial_materials, 12);
    assert.equal(maintained.consumed.industrial_materials, 0.4);
    assert.equal(maintained.production.medicine, 0);
    assert.equal(maintained.production.chips, 0);
    assert.ok(maintained.shortages.industrial_materials.amount > 0);
    const unpaid = tick();
    assert.equal(unpaid.stockpileAfter.industrial_materials, 12);
    assert.equal(unpaid.consumed.industrial_materials, 0);
    assert.equal(unpaid.shortages.industrial_materials.severity, 1);
});

test('芯片线只花扣除施工、维护及储备后的余量，允许部分开工', () => {
    const { add, tick } = opening({ industrial_materials: 60.9, power: 240, metal: 90, chips: 30 }, nodeTier);
    reserveCivilianFuelDepots(add);
    add('server_node', { eraTier: nodeTier });
    const summary = tick();
    assert.equal(line(summary, 'chip_fab').inputConsumed.industrial_materials, 0.5);
    assert.ok(summary.production.chips > 0);
    assert.equal(summary.stockpileAfter.industrial_materials, 60);
    assert.equal(summary.shortages.industrial_materials, undefined);
});

test('紧缺时先付本期维护，剩余材料可立即补药，其他补库让出原料', () => {
    const { add, tick } = opening({ industrial_materials: 0.6, medicine: 0, chips: 0, crude_oil: 32 }, nodeTier);
    add('refinery');
    add('server_node', { eraTier: nodeTier });
    const summary = tick();
    assert.equal(summary.consumed.industrial_materials, 0.6);
    assert.equal(summary.productionLines.inputConsumed.industrial_materials, 0.2);
    assert.equal(line(summary, 'medical_supply').inputConsumed.industrial_materials, 0.2);
    assert.ok(summary.production.medicine > 0);
    assert.equal(summary.stockpileAfter.industrial_materials, 0);
    assert.ok(summary.shortages.industrial_materials.amount > 0);
});

test('现代首厂投产前的电网只烧实际富余原木，药品和算力不超额补库，工业时代不改配方', () => {
    const run = era => {
        const { add, tick } = opening({ compute: 330 }, era);
        add('forestry_camp');
        return tick();
    };
    const modern = run(3);
    const grid = line(modern, 'power_grid');
    assert.ok(grid.inputConsumed.logs > 0 && grid.output.power > 0);
    assert.equal(grid.inputConsumed.industrial_materials, 0);
    assert.equal(modern.production.medicine, 0);
    assert.equal(modern.production.compute, 0);
    const industrial = run(2);
    const normal = line(industrial, 'power_grid');
    assert.equal(normal.inputConsumed.logs, 0);
    assert.ok(normal.inputConsumed.industrial_materials > 0);
    assert.ok(normal.output.power > grid.output.power);
    assert.ok(industrial.production.medicine > 0);
});

test('没有电力和燃料时即使有民厂和充足建材也无法加工', () => {
    const { town, add, tick } = opening({ power: 0, logs: 0, fuel: 0, chips: 0, medicine: 0 });
    town.population = 0;
    add('civilian_factory');
    const summary = tick();
    assert.ok(summary.shortages.power.amount > 0);
    for (const key of ['industrial_materials', 'medicine', 'chips', 'power']) assert.equal(summary.production[key], 0, key);
    assert.equal(summary.productionLines.inputConsumed.industrial_materials, 0);
    assert.equal(summary.consumed.industrial_materials, 0.4);
});

test('数字产线仅由实际已营运且时代合格的设施开工；断电时保留已具备的产线明细', () => {
    const { add, sites, tick, town } = opening({ chips: 0, compute: 0 }, nodeTier);
    const hasChipLine = summary => line(summary, 'chip_fab');
    assert.equal(hasChipLine(tick()), undefined);
    add('server_node', { eraTier: nodeTier - 1 });
    assert.equal(hasChipLine(tick()), undefined);
    sites.server_node.eraTier = nodeTier;
    sites.server_node.status = 'constructing';
    assert.equal(hasChipLine(tick()), undefined);
    sites.server_node.status = 'operational';
    const available = tick();
    assert.ok(hasChipLine(available).inputConsumed.power > 0 && available.production.chips > 0);
    // An inhabited city's baseline generation is independent of the fuel grid.
    town.population = 0;
    Object.assign(town.storage, { power: 0, fuel: 0, logs: 0, coal: 0 });
    const blackout = tick();
    assert.ok(hasChipLine(blackout), 'a commissioned line is not hidden simply because input is missing');
    assert.equal(blackout.production.chips, 0);
    assert.equal(hasChipLine(blackout).inputConsumed.industrial_materials, 0);
});
