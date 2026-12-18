import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { stepConstructionObjective, ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { BUILDABLE_SITE_COST_MAP as COST } from '../../src/game/sovereignty/worldSiteCatalog.js';

const OWNER = 'faction_1';
function scenario(t, {scope = 'both', moneyBudget = 2000, cargoBudget = 1000} = {}) {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        {name: 'Builder', isHuman: true}, {name: 'Other', isHuman: true},
    ], {pixelSandbox: true, startingEra: 'modern', regionCount: 48, frontierFounding: false,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT'}));
    const session = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(session));
    state.aiControls = {worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false};
    const faction = state.factions[OWNER];
    faction.money = 25000;
    faction.industryResearchIds = ['mod_industrial_inventory'];
    faction.technology = {completed: ['civic_materials_standards'], researching: null};
    const sites = state.worldSites.byId;
    const [a, b] = Object.values(sites).filter(s => s.kind === 'city' && s.ownerFactionId === OWNER)
        .sort((l, r) => l.regionId.localeCompare(r.regionId));
    function support(city, kind, disabled = false) {
        const point = findNonOverlappingSiteSpot(state, {kind, factionId: OWNER,
            existingSites: Object.values(sites), desiredX: city.planeX, desiredY: city.planeY, maxRingWorld: 18,
            acceptSpot: (x, y) => ownsRegionPoint(state, OWNER, city.regionId, x, y)});
        assert.ok(point, 'legal support fixture location');
        const id = 'fixture_' + city.regionId + '_' + kind;
        sites[id] = {...city, id, kind, isCapital: false, planeX: point[0], planeY: point[1],
            status: 'operational', hp: 100, maxHp: 100, level: 1, buildProgress: 1, eraTier: 3, disabled};
        return id;
    }
    support(a, 'masonry_kiln');
    const disabledQuarry = support(a, 'quarry', true);
    support(b, 'quarry');
    state.worldSites.structureRevision++;
    const regionIds = scope === 'both' ? [a.regionId, b.regionId] : scope === 'first' ? [a.regionId] : [b.regionId];
    state = engine.submitPlayerOperations(state, OWNER, [{type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
        kind: 'build_structures', siteKind: 'smelter', count: 1, regionIds, moneyBudget, cargoBudget}]);
    assert.equal(state.playerOperationFeedback.accepted, 1, JSON.stringify(state.playerOperationFeedback));
    assert.equal(state.playerOperationFeedback.rejected, 0);
    const sim = ensureBattlefieldSimulation(state);
    const goal = [...sim.autonomyGoals.values()].find(g => g.siteKind === 'smelter');
    assert.ok(goal);
    return {state, goal, disabledQuarry, a: a.regionId, b: b.regionId,
        step: () => stepConstructionObjective(sim, state, goal)};
}

test('an authorized second region opens one paid civic prerequisite; an owned worksite is not abandoned or charged twice', t => {
    const {state, goal, disabledQuarry, b, step} = scenario(t);
    const before = state.factions[OWNER].money;
    assert.deepEqual(step(), ['blocked', 'waiting_building_prerequisites']);
    const ids = goal.prerequisiteSiteIds ?? [];
    assert.equal(ids.length, 1, 'open the missing kiln in the authorized alternate region');
    const site = state.worldSites.byId[ids[0]];
    assert.equal(site.regionId, b);
    assert.equal(site.kind, 'masonry_kiln');
    assert.equal(site.status, 'constructing');
    assert.equal(state.worldSites.byId[disabledQuarry].disabled, true);
    assert.equal(goal.moneyUsed, COST.masonry_kiln);
    assert.equal(before - state.factions[OWNER].money, goal.moneyUsed);
    assert.equal(goal.cargoUsed, 12);
    assert.deepEqual(goal.siteIds, []);
    assert.equal(goal.completedCount ?? 0, 0);
    assert.ok(goal.missingPrerequisites.some(row => row.regionId === b && row.id === 'masonry_kiln'));
    // The other district becomes fully ready while our already-paid kiln is still being built.
    state.worldSites.byId[disabledQuarry].disabled = false;
    state.worldSites.structureRevision++;
    for (let i = 0; i < 2; i++) assert.deepEqual(step(), ['blocked', 'waiting_building_prerequisites']);
    assert.deepEqual(goal.prerequisiteSiteIds, [site.id]);
    assert.deepEqual(goal.siteIds, []);
    assert.equal(goal.moneyUsed, COST.masonry_kiln);
    assert.equal(goal.cargoUsed, 12);
    assert.equal(before - state.factions[OWNER].money, goal.moneyUsed);
});

test('a disabled site is not re-enabled and an excluded or lost district is never used', t => {
    for (const scope of ['first', 'both']) {
        const {state, goal, b, disabledQuarry, step} = scenario(t, {scope});
        if (scope === 'both') state.territories[b].owner = 'faction_2';
        const before = state.factions[OWNER].money;
        assert.deepEqual(step(), ['blocked', 'waiting_building_prerequisites']);
        assert.deepEqual(goal.prerequisiteSiteIds ?? [], []);
        assert.deepEqual(goal.siteIds, []);
        assert.equal(state.worldSites.byId[disabledQuarry].disabled, true);
        assert.equal(state.factions[OWNER].money, before);
        assert.equal(goal.moneyUsed, 0);
        assert.equal(goal.cargoUsed, 0);
    }
});

test('a primary-only budget cannot pay for an alternate prerequisite', t => {
    const {state, goal, step} = scenario(t, {moneyBudget: COST.smelter});
    const before = state.factions[OWNER].money;
    assert.deepEqual(step(), ['blocked', 'construction_budget_exhausted']);
    assert.equal(state.factions[OWNER].money, before);
    assert.equal(goal.moneyUsed, 0);
    assert.equal(goal.cargoUsed, 0);
    assert.deepEqual(goal.prerequisiteSiteIds ?? [], []);
    assert.deepEqual(goal.siteIds, []);
});

test('an alternate missing one support but with a different support explicitly shut down is not a spending target', t => {
    const {state, goal, b, step} = scenario(t);
    const quarry = Object.values(state.worldSites.byId).find(s => s.regionId === b && s.kind === 'quarry');
    assert.ok(quarry);
    quarry.disabled = true;
    state.worldSites.structureRevision++;
    const before = state.factions[OWNER].money;
    assert.deepEqual(step(), ['blocked', 'waiting_building_prerequisites']);
    assert.deepEqual(goal.prerequisiteSiteIds ?? [], []);
    assert.equal(state.factions[OWNER].money, before);
    assert.equal(goal.moneyUsed, 0);
    assert.equal(goal.cargoUsed, 0);
    assert.equal(quarry.disabled, true);
});
