import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { validateIndustryResearchCatalog } from '../../src/game/industryCatalog.js';
import { computeFactionShortageEffects } from '../../src/game/resourceShortageEffects.js';
import {
    calculateResearchOutput,
    normalizeFactionTechnologyState,
    summarizeTechnologyState,
} from '../../src/game/technologySystem.js';
import { createInitialFactionEraState, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { TECHNOLOGY_IDS } from '../../src/game/technologyCatalog.js';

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
            [RESOURCE_TYPES.BULLET_AMMUNITION]: 0,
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
    const ammoBefore = Number(before.production.bullet_ammunition) || 0;
    const fuelBefore = Number(before.production.fuel) || 0;
    const chipsBefore = Number(before.production.chips) || 0;

    faction.industryResearchIds = [
        'mod_combined_mechanized', 'mod_industrial_inventory', 'sil_microgrid_mesh', 'sil_federated_compute',
    ];
    const after = summaryFor(state, faction, levels);
    const ammoAfter = Number(after.production.bullet_ammunition) || 0;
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
    assert.equal(noResearch.production.bullet_ammunition, researched.production.bullet_ammunition,
        '古典手工弹药生产不应被科研门槛削减');
});

test('产业科研目录完整无孤立引用，电力/芯片/算力短缺与科技修正真实作用于科技与时代策略推进', () => {
    assert.deepEqual(validateIndustryResearchCatalog(), []);

    // P2.3 + P2.5: 存档仅包含 completed 时自动补齐 modifiers 与 unlocked，汇总覆盖多领域和设施门控
    const hydrated = normalizeFactionTechnologyState({
        completed: [TECHNOLOGY_IDS.SMART_GRID, TECHNOLOGY_IDS.AI_COMMAND_ASSIST, TECHNOLOGY_IDS.PRECISION_FIRES],
    });
    assert.equal(hydrated.modifiers.powerProduction, 0.18);
    assert.equal(hydrated.modifiers.researchOutput, 0.15);
    assert.equal(hydrated.modifiers.ammunitionEfficiency, 0.18);
    assert.ok(hydrated.unlocked.includes('power_priority'));
    assert.ok(hydrated.unlocked.includes('fire_mission_bonus'));

    const state = buildState();
    const faction = state.factions.faction_1;
    faction.era = createInitialFactionEraState(3);
    faction.technology = normalizeFactionTechnologyState({ completed: [] });
    state.totalWarSandbox.economy.byFactionId.faction_1 = { shortages: {} };
    const cleanOutput = calculateResearchOutput(state, 'faction_1');

    // 电力短缺在工业/现代显著拖慢研发，但绝不归零
    state.totalWarSandbox.economy.byFactionId.faction_1 = {
        shortages: { [RESOURCE_TYPES.POWER]: { maxSeverity: 0.85 } },
    };
    const powerEffects = computeFactionShortageEffects(state, 'faction_1');
    assert.ok(powerEffects.powerResearchMult < 0.85);
    assert.ok(powerEffects.powerIndustryMult < 0.75);
    const powerShortOutput = calculateResearchOutput(state, 'faction_1');
    assert.ok(powerShortOutput < cleanOutput && powerShortOutput >= 1);

    // 科技 researchOutput 修正同步加速时代策略推进，短缺则放缓时代策略推进
    state.realtime = { ...(state.realtime || {}), lastEraCheckAtMs: 0 };
    state.simulationTimeMs = 0;
    const baseEraState = structuredClone(state);
    baseEraState.totalWarSandbox.economy.byFactionId.faction_1 = { shortages: {} };
    baseEraState.simulationTimeMs = 10_000;
    stepAutonomousEraProgression(baseEraState, null, { force: true });
    const activeId = baseEraState.factions.faction_1.era.plans.activePlanId;
    const baseProgress = baseEraState.factions.faction_1.era.plans.progressById[activeId];

    const boostedEraState = structuredClone(state);
    boostedEraState.totalWarSandbox.economy.byFactionId.faction_1 = { shortages: {} };
    boostedEraState.factions.faction_1.technology = normalizeFactionTechnologyState({
        completed: [TECHNOLOGY_IDS.AI_COMMAND_ASSIST],
    });
    boostedEraState.simulationTimeMs = 10_000;
    stepAutonomousEraProgression(boostedEraState, null, { force: true });
    const boostedProgress = boostedEraState.factions.faction_1.era.plans.progressById[activeId];
    assert.ok(boostedProgress > baseProgress, `AI_COMMAND_ASSIST 应加速时代策略推进 (${boostedProgress} > ${baseProgress})`);

    const powerShortEraState = structuredClone(state);
    powerShortEraState.simulationTimeMs = 10_000;
    stepAutonomousEraProgression(powerShortEraState, null, { force: true });
    const shortProgress = powerShortEraState.factions.faction_1.era.plans.progressById[activeId];
    assert.ok(shortProgress < baseProgress, `电力短缺应拖慢时代策略推进 (${shortProgress} < ${baseProgress})`);

    // P2.5: 带 state 的 summarizeTechnologyState 严格过滤缺失设施的科技并报告分域与缺失项
    const techSummary = summarizeTechnologyState(boostedEraState.factions, boostedEraState);
    const f1Summary = techSummary.factions.find((row) => row.factionId === 'faction_1');
    assert.equal(f1Summary.completedByDomain.compute_ai, 1);
    assert.equal(f1Summary.modifiers.researchOutput, 0.15);
    assert.equal(f1Summary.available.includes(TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS), false);
    assert.ok(f1Summary.facilityBlocked.some((row) => row.id === TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS));
});
