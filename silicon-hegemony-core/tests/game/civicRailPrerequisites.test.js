import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { getCivicConstructionStatus, getCivicResearchFacilityStatus, listMissingCivicSupportProjects } from '../../src/game/civicPrerequisites.js';
import { advanceTechnologyResearch } from '../../src/game/technologySystem.js';
import { selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { getEraStrategicPlanById } from '../../src/game/eraCatalog.js';
import { applyWorkerProgressToSite } from '../../src/game/sovereignty/worldSites.js';
import { BUILDABLE_SITE_COST_MAP as COST } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';

const FID = 'faction_1', RAIL = 'ind_high_pressure_rail', ALT = 'mod_distributed_dispatch';
const facility = (kind, regionId, values = {}) => ({ id: kind, kind, regionId, ownerFactionId: FID,
    status: 'operational', hp: 100, maxHp: 100, buildProgress: 1, ...values });

test('rail research and the industrial site require real same-region mills; a legitimate modern license is independent', () => {
    const state = { pixelSandboxEnabled: true, factions: { [FID]: { era: { index: 2 } } },
        territories: { a: { owner: FID }, b: { owner: FID } },
        worldSites: { byId: { smelter: facility('smelter', 'a'), machine: facility('machine_works', 'b') } } };
    const f = state.factions[FID], sites = state.worldSites.byId;
    const gate = (era, region) => getCivicConstructionStatus(state, FID, 'rail_works', era, region);
    assert.equal(getCivicResearchFacilityStatus(state, FID, RAIL).ready, false);
    sites.machine.regionId = 'a';
    assert.equal(getCivicResearchFacilityStatus(state, FID, RAIL).ready, true);
    assert.equal(gate(2, 'a').ready, false);
    const cost = getEraStrategicPlanById(RAIL).cost;
    f.era.plans = { completedIds: [RAIL], progressById: { [RAIL]: cost - .1 } };
    assert.equal(gate(2, 'a').ready, false, 'a premature receipt is not a license');
    f.era.plans.progressById[RAIL] = cost;
    assert.equal(gate(2, 'a').ready, true);
    assert.equal(gate(2, 'b').ready, false);
    sites.machine.civilDispatch = { mode: 'paused' };
    assert.equal(gate(2, 'a').missing[0].status, 'disabled');
    assert.ok(f.era.plans.completedIds.includes(RAIL));
    f.industryResearchIds = [ALT];
    assert.equal(gate(2, 'a').ready, false);
    assert.equal(gate(3, 'b').ready, true, 'a modern completion does not require the industrial branch');
    f.industryResearchIds = ['sil_microgrid_mesh'];
    assert.equal(gate(3, 'b').ready, false);
    assert.equal(gate(4, 'b').ready, true);
    state.pixelSandboxEnabled = false;
    assert.equal(gate(2, 'b').ready, true, 'pre-existing non-sandbox route is not migrated');
});

function finishSite(state, id, t) {
    const site = state.worldSites.byId[id];
    const material = applyWorkerProgressToSite(state, id, { mode: 'build', power: site.materialsRequired, workerFactionId: FID });
    assert.equal(material.ok, true, JSON.stringify(material));
    for (let i = 0; i < 250; i++) {
        const result = applyWorkerProgressToSite(state, id, { mode: 'build_labor', power: 2,
            nowSec: t + i, workerFactionId: FID });
        assert.equal(result.ok, true, JSON.stringify(result));
        if (result.completed) return;
    }
    assert.fail('site never completed: ' + id);
}

test('a single real strategic order builds the nested civilian chain, waits on utilities, and cold-resumes one paid rail works', t => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createInitialGameState([{ name: 'Civic', isHuman: true }, { name: 'Observer' }], {
        startMode: 'PROCEDURAL_CAMPAIGN', pixelSandbox: true, startingEra: 'industrial',
        frontierFounding: true, regionCount: 44, mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental',
    }));
    const sim = ensureBattlefieldSimulation(state), sessionId = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(sessionId));
    const f = state.factions[FID], city = Object.values(state.worldSites.byId).find(s => s.kind === 'city' && s.ownerFactionId === FID);
    assert.ok(city);
    const region = city.regionId;
    f.money = 25_000;
    f.industryResearchIds = ['ind_workshop_gauges'];
    const expected = ['masonry_kiln', 'quarry', 'smelter', 'machine_works'];
    assert.deepEqual(listMissingCivicSupportProjects(state, FID, 'rail_works', 2, region), expected);
    const request = { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'build_structures', siteKind: 'rail_works',
        count: 1, regionIds: [region], cargoBudget: 1_000 };
    const res = executeAutonomyGoal(sim, state, FID, request, { actor: 'player' });
    assert.equal(res.ok, true, JSON.stringify(res));
    const goal = sim.autonomyGoals.get(res.goalId);
    const bill = [...expected, 'rail_works'].reduce((sum, kind) => sum + COST[kind], 0);
    assert.equal(goal.moneyBudget, bill);
    let stamp = 50;
    function stage(kind) {
        const answer = stepConstructionObjective(sim, state, goal);
        const id = goal.prerequisiteSiteIds?.at(-1);
        assert.equal(state.worldSites.byId[id]?.kind, kind, JSON.stringify({ answer, missing: goal.missingPrerequisites }));
        finishSite(state, id, stamp);
        stamp += 300;
        return id;
    }
    assert.equal(selectFactionEraPlan(state, FID, RAIL).code, 'missing_facilities');
    stage('masonry_kiln'); stage('quarry');
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_research']);
    assert.equal(f.technology.researching.technologyId, 'civic_materials_standards');
    advanceTechnologyResearch(state, { nowMs: 400_000, tickMs: 1_000_000 });
    stage('smelter');
    const parts = stage('machine_works');
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_research']);
    assert.ok(selectFactionEraPlan(state, FID, RAIL).ok);
    state.realtime.lastEraCheckAtMs = 0;
    state.simulationTimeMs = 2_000;
    stepAutonomousEraProgression(state, sim, { force: true });
    const credited = f.era.plans.progressById[RAIL];
    assert.ok(credited > 0);
    state.worldSites.byId[parts].disabled = true;
    state.simulationTimeMs = 4_000;
    stepAutonomousEraProgression(state, sim, { force: true });
    assert.equal(f.era.plans.activePlanPhase, 'waiting_prerequisites');
    assert.equal(f.era.plans.progressById[RAIL], credited);
    delete state.worldSites.byId[parts].disabled;
    f.era.plans.progressById[RAIL] = getEraStrategicPlanById(RAIL).cost - .01;
    state.simulationTimeMs = 6_000;
    stepAutonomousEraProgression(state, sim, { force: true });
    assert.equal(f.era.plans.completedIds.filter(id => id === RAIL).length, 1);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['active', 'building_underway']);
    const [rail] = goal.siteIds;
    assert.equal(goal.moneyUsed, bill);
    assert.equal(f.money, 25_000 - bill);
    const site = state.worldSites.byId[rail];
    const batch = applyWorkerProgressToSite(state, rail, { mode: 'build', power: 1, workerFactionId: FID });
    assert.equal(batch.ok, true);
    state.worldSites.byId[parts].disabled = true;
    const blocked = applyWorkerProgressToSite(state, rail, { mode: 'build', power: 1, workerFactionId: FID });
    assert.equal(blocked.code, 'waiting_building_prerequisites');
    assert.equal(site.materialsDelivered, 1);
    state = JSON.parse(JSON.stringify(state));
    delete state.worldSites.byId[parts].disabled;
    finishSite(state, rail, stamp);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['completed', 'building_count_reached']);
    assert.equal(state.worldSites.byId[rail].status, 'operational');
    assert.equal(state.factions[FID].money, 25_000 - bill);
    assert.equal(goal.completedCount, 1);
});

