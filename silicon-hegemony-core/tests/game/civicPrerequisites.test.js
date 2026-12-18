import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { buildCivicPrerequisiteGraph, getCivicConstructionForFaction,
    getCivicResearchFacilityStatus, validateCivicPrerequisiteGraph } from '../../src/game/civicPrerequisites.js';
import { advanceTechnologyResearch, getTechnologyAvailability, selectResearchTechnology } from '../../src/game/technologySystem.js';
import { selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { getEraStrategicPlanById } from '../../src/game/eraCatalog.js';
import { applyWorkerProgressToSite, constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { BUILDABLE_SITE_COST_MAP as COST } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { ownsRegionPoint, stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionSnapshot.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

const FID = 'faction_1';
const TOPIC = 'civic_materials_standards';
const ASSAY = 'ind_laboratory_assay';
const site = (kind, regionId, options = {}) => ({ id: kind, kind, regionId, ownerFactionId: FID, status: 'operational',
    hp: 100, maxHp: 100, buildProgress: 1, ...options });
const small = () => ({ pixelSandboxEnabled: true, worldSites: { byId: {} },
    factions: { [FID]: { id: FID, era: { index: 2 }, totalPopulation: 50000 } },
    territories: { one: { owner: FID }, two: { owner: FID } } });

test('catalog is reachable per starting era and rejects unknown nodes, cross-kind cycles and era-only dead ends', () => {
    assert.deepEqual(validateCivicPrerequisiteGraph(buildCivicPrerequisiteGraph()), []);
    assert.deepEqual(validateCivicPrerequisiteGraph([
        { id: 'tech:B', all: ['site:B', 'site:ghost'] },
        { id: 'site:B', any: ['era:B'] },
        { id: 'era:B', all: ['tech:B'] },
        { id: 'site:later', eligible: era => era === 1 },
        { id: 'tech:early', all: ['site:later'], eligible: era => era === 0 },
    ], 1), [
        'cycle:tech:B -> site:B -> era:B -> tech:B', 'unknown:tech:B:site:ghost',
        'unreachable:era0:era:B', 'unreachable:era0:site:B', 'unreachable:era0:tech:B',
        'unreachable:era0:tech:early', 'unreachable:era1:era:B', 'unreachable:era1:site:B', 'unreachable:era1:tech:B',
    ]);
});

test('operational requirements are AND, same-region, physical, owned and checked live', () => {
    const state = small(), byId = state.worldSites.byId;
    byId.masonry_kiln = site('masonry_kiln', 'one');
    byId.quarry = site('quarry', 'two');
    assert.equal(getCivicResearchFacilityStatus(state, FID, TOPIC).ready, false);
    byId.quarry.regionId = 'one';
    for (const options of [{ status: 'constructing' }, { blueprint: true }, { hp: 49 }, { disabled: true },
        { decommission: { draining: true } }, { ownerFactionId: 'faction_2' }]) {
        byId.quarry = site('quarry', 'one', options);
        assert.equal(getCivicResearchFacilityStatus(state, FID, TOPIC).ready, false, JSON.stringify(options));
    }
    byId.quarry = site('quarry', 'one');
    assert.equal(getCivicResearchFacilityStatus(state, FID, TOPIC).ready, true);
    assert.equal(getCivicConstructionForFaction(state, FID, 'smelter', 'one').ready, false);
    state.territories.one.owner = 'faction_2';
    assert.equal(getCivicResearchFacilityStatus(state, FID, TOPIC).ready, false);
});

test('ordinary research pauses and resumes unchanged across a save and records one completion', () => {
    const state = small(), faction = state.factions[FID];
    const missing = getTechnologyAvailability(faction, TOPIC, state);
    assert.equal(missing.reason, 'missing_facilities');
    assert.equal(missing.missingFacilities.length, 2);
    assert.equal(selectResearchTechnology(faction, TOPIC, { state }).ok, false);
    assert.equal(faction.technology, undefined);
    state.worldSites.byId = { quarry: site('quarry', 'one'), masonry_kiln: site('masonry_kiln', 'one') };
    assert.ok(selectResearchTechnology(faction, TOPIC, { state, nowMs: 0 }).ok);
    advanceTechnologyResearch(state, { nowMs: 10_000 });
    const progress = faction.technology.researching.progress;
    state.worldSites.byId.quarry.disabled = true;
    advanceTechnologyResearch(state, { nowMs: 20_000 });
    assert.equal(faction.technology.researching.phase, 'waiting_prerequisites');
    assert.equal(faction.technology.researching.progress, progress);
    const restored = JSON.parse(JSON.stringify(state)), restoredFaction = restored.factions[FID];
    restored.worldSites.byId.quarry.disabled = false;
    advanceTechnologyResearch(restored, { nowMs: 20_000 });
    assert.equal(restoredFaction.technology.researching.progress, progress);
    const events = advanceTechnologyResearch(restored, { nowMs: 30_000, tickMs: 1_000_000 }).events;
    assert.equal(events.filter(event => event.technologyId === TOPIC).length, 1);
    assert.equal(advanceTechnologyResearch(restored, { nowMs: 30_000 }).events.length, 0);
    assert.equal(getCivicConstructionForFaction(restored, FID, 'smelter', 'one').ready, true);
    restored.worldSites.byId.quarry.hp = 0;
    assert.ok(restoredFaction.technology.completed.includes(TOPIC));
    assert.equal(getCivicConstructionForFaction(restored, FID, 'smelter', 'one').ready, false);
});

test('selected era plan pauses with facilities down and does not lose the ahead-of-era progress', () => {
    const state = small(), faction = state.factions[FID];
    faction.era = { index: 1, id: 'classical' };
    state.realtime = { lastEraCheckAtMs: 0 };
    assert.equal(selectFactionEraPlan(state, FID, ASSAY).code, 'missing_facilities');
    state.worldSites.byId = { quarry: site('quarry', 'one'), masonry_kiln: site('masonry_kiln', 'one') };
    assert.ok(selectFactionEraPlan(state, FID, ASSAY).ok);
    state.simulationTimeMs = 2000;
    stepAutonomousEraProgression(state, null, { force: true });
    const progressed = faction.era.plans.progressById[ASSAY];
    assert.ok(progressed > 0);
    state.worldSites.byId.masonry_kiln.decommission = {};
    state.simulationTimeMs = 4000;
    stepAutonomousEraProgression(state, null, { force: true });
    assert.equal(faction.era.plans.activePlanId, ASSAY);
    assert.equal(faction.era.plans.activePlanPhase, 'waiting_prerequisites');
    assert.equal(faction.era.plans.progressById[ASSAY], progressed);
    delete state.worldSites.byId.masonry_kiln.decommission;
    state.simulationTimeMs = 6000;
    stepAutonomousEraProgression(state, null, { force: true });
    assert.ok(faction.era.plans.progressById[ASSAY] > progressed);
    assert.ok(faction.era.plans.progressById[ASSAY] < getEraStrategicPlanById(ASSAY).cost);
});

function world(t) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{ name: 'A', isHuman: true }, { name: 'B' }], {
        startMode: 'PROCEDURAL_CAMPAIGN', pixelSandbox: true, startingEra: 'modern',
        frontierFounding: true, regionCount: 44, mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental',
    }));
    const sim = ensureBattlefieldSimulation(state);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(s => s.kind === 'city' && s.ownerFactionId === FID);
    const faction = state.factions[FID];
    faction.money = 25000;
    faction.industryResearchIds = ['mod_industrial_inventory'];
    return { engine, state, sim, city, faction };
}

test('a waiting authorized construction goal can prioritize a legal era foundation without preempting credited or selected research', t => {
    const { state, sim, city, faction } = world(t);
    faction.industryResearchIds = [];
    state.aiControls = { localFactionPlannerEnabled: false };
    const regionId = city.regionId;
    const { goalId } = executeAutonomyGoal(sim, state, FID, { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'build_structures', siteKind: 'smelter', count: 1, regionIds: [regionId], moneyBudget: 2000 }, { actor: 'player' });
    const goal = sim.autonomyGoals.get(goalId);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_research']);
    assert.ok(goal.missingPrerequisites.some(row => row.ids?.includes('mod_industrial_inventory')));
    state.realtime.lastEraCheckAtMs = 0;
    state.simulationTimeMs = 1000;
    stepAutonomousEraProgression(state, sim, { force: true });
    assert.equal(faction.era.plans.activePlanId, 'mod_industrial_inventory');
    assert.equal(faction.era.plans.activePlanOrigin, 'civic_support');
    assert.ok(faction.era.plans.progressById.mod_industrial_inventory > 0);
    const other = 'mod_silicon_compute';
    assert.ok(selectFactionEraPlan(state, FID, other).ok);
    state.simulationTimeMs += 1000;
    stepAutonomousEraProgression(state, sim, { force: true });
    assert.equal(faction.era.plans.activePlanId, other);
    assert.ok(faction.era.plans.progressById[other] > 0);
    assert.equal(faction.era.plans.activePlanOrigin, undefined);
});

test('a local government with a quarry plans the civic bottleneck only when its planner is on', () => {
    const state = small(), faction = state.factions[FID];
    faction.era = { id: 'modern', index: 3 };
    state.worldSites.byId.quarry = site('quarry', 'one');
    state.realtime = { lastEraCheckAtMs: 0 };
    state.simulationTimeMs = 1000;
    state.aiControls = { localFactionPlannerEnabled: false };
    stepAutonomousEraProgression(state, null, { force: true });
    assert.notEqual(faction.era.plans.activePlanId, 'mod_industrial_inventory');
    const alreadyWorking = faction.era.plans.activePlanId;
    state.aiControls.localFactionPlannerEnabled = true;
    state.simulationTimeMs += 1000;
    stepAutonomousEraProgression(state, null, { force: true });
    assert.equal(faction.era.plans.activePlanId, alreadyWorking, 'credited work must finish first');
    faction.era.plans.progressById[alreadyWorking] = getEraStrategicPlanById(alreadyWorking).cost - 0.01;
    state.simulationTimeMs += 1000;
    stepAutonomousEraProgression(state, null, { force: true });
    assert.equal(faction.era.plans.activePlanId, 'mod_industrial_inventory');
    assert.equal(faction.era.plans.activePlanOrigin, 'civic_support');
});

test('a scoped MCP research view reports the own disabled site and never leaks it to another faction', t => {
    const { state, city } = world(t);
    const regionId = city.regionId;
    state.worldSites.byId['own-private-kiln'] = { ...city, ...site('masonry_kiln', regionId),
        id: 'own-private-kiln', disabled: true };
    const blocker = factionId => buildMcpFactionSnapshot(state, factionId).board.research.facilityBlocked
        .find(row => row.id === TOPIC).missingFacilities;
    assert.ok(blocker(FID).some(row => row.siteId === 'own-private-kiln' && row.status === 'disabled'));
    assert.ok(blocker('faction_2').every(row => row.siteId !== 'own-private-kiln' && row.regionId !== regionId));
});

test('budget for the main build cannot be consumed by its support work', t => {
    const { state, sim, city, faction } = world(t);
    const plan = getSiteConstructionPlan('smelter', 3);
    const cargoBudget = plan.materialsRequired * Object.values(plan.constructionRecipe).reduce((sum, x) => sum + x, 0);
    const before = faction.money;
    const { goalId } = executeAutonomyGoal(sim, state, FID, { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'build_structures', siteKind: 'smelter', count: 1, regionIds: [city.regionId],
        moneyBudget: 2000, cargoBudget }, { actor: 'player' });
    const goal = sim.autonomyGoals.get(goalId);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'cargo_budget_exhausted']);
    assert.equal(faction.money, before);
    assert.equal(goal.moneyUsed, 0);
    assert.equal(goal.cargoUsed, 0);
    assert.equal(goal.prerequisiteSiteIds, undefined);
});

function completeConstruction(state, siteId, at) {
    const current = state.worldSites.byId[siteId];
    if (current.materialsDelivered < current.materialsRequired) {
        const delivered = applyWorkerProgressToSite(state, siteId, {
            mode: 'build', power: current.materialsRequired - current.materialsDelivered, workerFactionId: FID,
        });
        assert.equal(delivered.ok, true);
    }
    for (let n = 0; n < 260; n++) {
        const pulse = applyWorkerProgressToSite(state, siteId, {
            mode: 'build_labor', power: 1.5, nowSec: at + n, workerFactionId: FID,
        });
        if (pulse.completed) return;
    }
    assert.fail('real authority did not complete build');
}

test('real strategic goal stages both supports, retains money/material accounting and pauses a real smelter', t => {
    const { state, sim, city, faction } = world(t);
    const mid = city.regionId;
    const spot = findNonOverlappingSiteSpot(state, {
        factionId: FID, desiredX: city.planeX, desiredY: city.planeY, kind: 'smelter', maxRingWorld: 12,
        acceptSpot: (x, y) => ownsRegionPoint(state, FID, mid, x, y),
    });
    assert.ok(spot);
    const money = faction.money;
    const denied = constructWorldSiteAtPoint(state, { factionId: FID, kind: 'smelter', planeX: spot[0], planeY: spot[1] });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'waiting_building_prerequisites');
    assert.equal(faction.money, money);
    const goalRequest = { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'build_structures',
        siteKind: 'smelter', count: 1, regionIds: [mid], moneyBudget: 2000, cargoBudget: 1000 };
    const response = executeAutonomyGoal(sim, state, FID, goalRequest, { actor: 'player' });
    assert.equal(response.ok, true, JSON.stringify(response));
    const goal = sim.autonomyGoals.get(response.goalId);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_prerequisites']);
    const [kilnId] = goal.prerequisiteSiteIds;
    assert.equal(state.worldSites.byId[kilnId].kind, 'masonry_kiln');
    assert.deepEqual(goal.siteIds, []);
    completeConstruction(state, kilnId, 1);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_prerequisites']);
    const [, quarryId] = goal.prerequisiteSiteIds;
    assert.equal(state.worldSites.byId[quarryId].kind, 'quarry');
    completeConstruction(state, quarryId, 150);
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['blocked', 'waiting_building_research']);
    assert.equal(faction.technology.researching.technologyId, TOPIC);
    advanceTechnologyResearch(state, { nowMs: 400_000, tickMs: 1_000_000 });
    assert.deepEqual(stepConstructionObjective(sim, state, goal), ['active', 'building_underway']);
    const smelterId = goal.siteIds[0], smelter = state.worldSites.byId[smelterId];
    assert.equal(smelter.status, 'constructing');
    const bill = COST.masonry_kiln + COST.quarry + COST.smelter;
    assert.equal(goal.moneyUsed, bill);
    assert.equal(faction.money, money - bill);
    assert.equal(goal.completedCount, 0);
    let work = applyWorkerProgressToSite(state, smelterId, { mode: 'build', power: smelter.materialsRequired, workerFactionId: FID });
    assert.ok(work.ok);
    work = applyWorkerProgressToSite(state, smelterId, { mode: 'build_labor', power: 1, nowSec: 401, workerFactionId: FID });
    assert.ok(work.ok);
    const paidProgress = smelter.buildProgress;
    state.worldSites.byId[quarryId].disabled = true;
    work = applyWorkerProgressToSite(state, smelterId, { mode: 'build_labor', power: 1, nowSec: 402, workerFactionId: FID });
    assert.equal(work.code, 'waiting_building_prerequisites');
    assert.equal(smelter.buildProgress, paidProgress);
    assert.equal(smelter.materialsDelivered, smelter.materialsRequired);
    const restored = JSON.parse(JSON.stringify(state));
    restored.worldSites.byId[quarryId].disabled = false;
    work = applyWorkerProgressToSite(restored, smelterId, { mode: 'build_labor', power: 1, nowSec: 403, workerFactionId: FID });
    assert.ok(work.ok);
    assert.ok(restored.worldSites.byId[smelterId].buildProgress > paidProgress);
    assert.equal(restored.factions[FID].money, money - bill);
    const reloadedSim = new BattlefieldSimulation();
    hydrateBattlefieldSnapshot(reloadedSim, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    const restoredGoal = reloadedSim.autonomyGoals.get(goal.id);
    assert.deepEqual(restoredGoal.prerequisiteSiteIds, [kilnId, quarryId]);
    completeConstruction(restored, smelterId, 404);
    assert.deepEqual(stepConstructionObjective(reloadedSim, restored, restoredGoal), ['completed', 'building_count_reached']);
    assert.deepEqual(restoredGoal.siteIds, [smelterId]);
    assert.equal(restored.worldSites.byId[smelterId].status, 'operational');
    assert.equal(restored.factions[FID].money, money - bill);
});

