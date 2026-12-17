import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

function buildState() {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [{ name: '甲', isHuman: true }, { name: '乙', isHuman: false }],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: 'PROD-RESEARCH-DEP',
            archetype: 'continental',
            regionCount: 32,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: ERA_IDS.MODERN,
        },
    );
    const state = engine.initializeState(raw);
    state.pixelSandboxEnabled = true;
    return state;
}

function summaryFor(state, faction, levels) {
    const settlement = {
        id: 'settlement:probe',
        factionId: faction.id,
        territoryId: 'probe_region',
        population: 900000,
        industry: {},
        storage: {
            [RESOURCE_TYPES.POWER]: 800,
            [RESOURCE_TYPES.FUEL]: 400,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 600,
            [RESOURCE_TYPES.METAL]: 400,
            [RESOURCE_TYPES.COAL]: 400,
            [RESOURCE_TYPES.CRUDE_OIL]: 400,
            [RESOURCE_TYPES.CHIPS]: 10,
            [RESOURCE_TYPES.COMPUTE]: 10,
            [RESOURCE_TYPES.AMMUNITION]: 0,
        },
    };
    const territory = {
        id: 'probe_region',
        owner: faction.id,
        factories: 2,
        civilian_factories: 2,
        supply_depots: 2,
        is_capital: true,
        satisfaction: 85,
        terrain: 'PLAINS',
        server_node_level: 2,
    };
    return calculateSettlementProductionLineSummary(
        state, settlement, territory, settlement.storage, levels, null, 0,
    );
}

test('工业与军工产线需要对应科研：未研究时低效，研究完成后满产', () => {
    const state = buildState();
    const faction = state.factions.faction_1;
    faction.era = { ...(faction.era || {}), index: 3, id: 'modern' };
    const levels = {
        city: 1,
        military_factory: 2,
        refinery: 1,
        server_node: 1,
        eraTierByKind: { military_factory: 3, refinery: 3, server_node: 4 },
    };

    faction.industryResearchIds = [];
    const before = summaryFor(state, faction, levels);
    const ammoBefore = Number(before.production.ammunition) || 0;
    const fuelBefore = Number(before.production.fuel) || 0;
    const chipsBefore = Number(before.production.chips) || 0;

    faction.industryResearchIds = [
        'mod_combined_mechanized', 'mod_industrial_inventory', 'sil_microgrid_mesh', 'sil_federated_compute',
    ];
    const after = summaryFor(state, faction, levels);
    const ammoAfter = Number(after.production.ammunition) || 0;
    const fuelAfter = Number(after.production.fuel) || 0;
    const chipsAfter = Number(after.production.chips) || 0;

    assert.ok(ammoBefore > 0, '未研究时弹药仍应保留低效产能，避免断供死局');
    assert.ok(ammoAfter > ammoBefore, `完成军工科研后弹药产能应提升（${ammoBefore} -> ${ammoAfter}）`);
    assert.ok(fuelBefore > 0);
    assert.ok(fuelAfter > fuelBefore, `完成炼油科研后燃油产能应提升（${fuelBefore} -> ${fuelAfter}）`);
    assert.ok(chipsBefore > 0);
    assert.ok(chipsAfter > chipsBefore, `完成数字科研后芯片产能应提升（${chipsBefore} -> ${chipsAfter}）`);
});

test('前工业时代为手工作坊，物资生产不受科研门槛影响', () => {
    const state = buildState();
    const faction = state.factions.faction_1;
    faction.era = { ...(faction.era || {}), index: 1, id: 'classical' };
    const levels = { city: 1, military_factory: 1, eraTierByKind: { military_factory: 2 } };

    faction.industryResearchIds = [];
    const noResearch = summaryFor(state, faction, levels);
    faction.industryResearchIds = ['clas_torsion_siege'];
    const researched = summaryFor(state, faction, levels);
    assert.equal(noResearch.production.ammunition, researched.production.ammunition,
        '古典手工弹药生产不应被科研门槛削减');
});
