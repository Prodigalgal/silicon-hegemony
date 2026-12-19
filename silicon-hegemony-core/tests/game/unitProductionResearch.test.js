import assert from 'node:assert/strict';
import test from 'node:test';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES as RESOURCE } from '../../src/game/economyResourceCatalog.js';
import { getEraStrategicPlans, isRoleUnlockedForEra } from '../../src/game/eraCatalog.js';
import { createInitialFactionEraState, selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { getUnitProductionPlan, getUnitProductionResearch, hasUnitProductionResearch, listUnitProductionPlans } from '../../src/game/eras/unitProductionResearch.js';
import { getEraProjectEfficiency } from '../../src/game/eraResearchCatalog.js';
import { BATTLEFIELD_ROLES as R, ROLE_SPEC_BY_CODE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { REGULAR_RECRUIT_ROLES } from '../../src/game/battlefield/society/militiaEquipment.js';
import { GROUND_EQUIPMENT_PROFILES, queueGroundEquipmentProduction } from '../../src/game/battlefield/logistics/groundEquipmentProduction.js';
import { listPlayerDeployableFormationProfiles, isFormationUnlockedInEra } from '../../src/game/formations/formationCatalog.js';
import { isPixelFormationProfile } from '../../src/game/formations/pixelFormationRules.js';
import { getFormationProductionQuote, enqueueArmyProduction } from '../../src/game/formations/armyProductionSystem.js';
import { sanitizeGameForSave, sanitizeGameForLoad } from '../../src/services/saveGameStorage.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { advanceArmyProductionQueues } from '../../src/game/formations/armyProductionSystem.js';
import { getSiteConstructionDuration } from '../../src/game/sovereignty/siteConstructionWork.js';
import { constructWorldSiteAtPoint, applyWorkerProgressToSite } from '../../src/game/sovereignty/worldSites.js';
import { readRegionalObjective, stepEquipmentObjective } from '../../src/game/battlefield/autonomy/regionalObjectives.js';
import { createFourFactionSandboxState } from './battlefieldSandboxFixtures.js';

const eras = ['primitive', 'classical', 'industrial', 'modern', 'silicon'];
function smallState(era) {
    return { factions: Object.fromEntries(['blue','red'].map(id => [id, { id, name: id, money: 2000, era: createInitialFactionEraState(era) }])),
        territories: {}, realtime: { lastEraCheckAtMs: 0 }, worldEvents: [], simulationTimeMs: 0 };
}
function finish(state, id, key) {
    const faction = state.factions[id];
    if (faction.era.plans.completedIds.includes(key)) return;
    const selected = selectFactionEraPlan(state, id, key);
    assert.equal(selected.ok, true, key + ': ' + selected.error);
    for (let i = 0; i < 80 && !faction.era.plans.completedIds.includes(key); i++) {
        state.simulationTimeMs += 30_000;
        stepAutonomousEraProgression(state, null, { force: true });
    }
    assert.ok(faction.era.plans.completedIds.includes(key), 'not completed: ' + key);
}

for (const [era, name] of eras.entries()) {
    test(`${name}: every producible troop slot has a distinct project, selectable and completable in the actual research system`, () => {
        const troops = [R.MILITIA, R.PIONEER, ...REGULAR_RECRUIT_ROLES].filter(role => isRoleUnlockedForEra(role, era))
            .map(role => ROLE_SPEC_BY_CODE[role].key);
        const factories = Object.entries(GROUND_EQUIPMENT_PROFILES).filter(([, row]) => row.minEra <= era).map(([k]) => k);
        const formations = listPlayerDeployableFormationProfiles().filter(p => isPixelFormationProfile(p) && isFormationUnlockedInEra(p, era)).map(p => p.id);
        // Integrated by a separate candidate. The reserved ID must participate in the same coverage check after both land.
        const keys = new Set([...troops, ...factories, ...formations, ...(era >= 3 ? ['heavy_event_carrier'] : [])]);
        const projects = listUnitProductionPlans(era);
        assert.equal(projects.length, [7, 9, 13, 23, 26][era]);
        assert.deepEqual(new Set(projects.map(p => p.productionKey)), keys);
        assert.equal(new Set(projects.map(p => p.id)).size, keys.size);
        assert.deepEqual(getEraStrategicPlans(era).filter(p => p.productionKey), projects);
        for (const plan of projects) {
            const state = smallState(era), faction = state.factions.blue;
            const locked = getUnitProductionResearch(faction, plan.productionKey);
            assert.equal(locked.reason, 'unit_research_required');
            assert.ok(locked.error.includes(plan.zh) && locked.errorEn.includes(plan.en));
            assert.equal(selectFactionEraPlan(state, 'blue', plan.id).code, 'missing_prerequisites');
            for (const prerequisite of plan.prerequisites) finish(state, 'blue', prerequisite);
            assert.equal(hasUnitProductionResearch(faction, plan.productionKey), false, 'the foundation alone does not license the unit');
            finish(state, 'blue', plan.id);
            assert.ok(hasUnitProductionResearch(faction, plan.productionKey));
            assert.ok(hasUnitProductionResearch(JSON.parse(JSON.stringify(faction)), plan.productionKey));
        }
    });
}

test('a heavy carrier is modern-only, cannot be pre-researched from industrial, and cannot borrow another era or another faction’s license', () => {
    const state = smallState(2), faction = state.factions.blue;
    assert.equal(getEraProjectEfficiency(2, getUnitProductionPlan('heavy_event_carrier', 3)), 0);
    assert.ok(getEraProjectEfficiency(2, getUnitProductionPlan('fighter_wing', 3)) > 0);
    assert.equal(selectFactionEraPlan(state, 'blue', 'mod_unit_heavy_event_carrier').code, 'research_era_required');
    assert.equal(getUnitProductionResearch(faction, 'heavy_event_carrier').reason, 'unit_unavailable_in_era');
    faction.era = createInitialFactionEraState(3);
    state.factions.red.industryResearchIds = ['mod_unit_heavy_event_carrier'];
    faction.industryResearchIds = ['mod_unit_missile_brigade', 'sil_unit_heavy_event_carrier'];
    assert.equal(hasUnitProductionResearch(faction, 'heavy_event_carrier'), false);
    const plan = getUnitProductionPlan('heavy_event_carrier', 3);
    faction.era.plans.completedIds.push(plan.id);
    faction.era.plans.progressById[plan.id] = plan.cost - 1;
    assert.equal(hasUnitProductionResearch(faction, 'heavy_event_carrier'), false);
    faction.industryResearchIds.push(plan.id);
    assert.equal(hasUnitProductionResearch(faction, 'heavy_event_carrier'), false, 'a stale archive entry cannot override an unfinished project');
});

test('factory, player, territory quote, AI and regional authority reject an unresearched model without money, cargo, or queue changes', () => {
    const state = createFourFactionSandboxState('UNIT-RESEARCH-PRODUCTION');
    const id = 'faction_1', faction = state.factions[id];
    faction.era = createInitialFactionEraState(3);
    const home = Object.values(state.territories).find(t => t.owner === id);
    const sim = { groundEquipmentOrders: [], autonomyGoals: new Map() };
    const old = () => JSON.stringify([faction.money, home.population, state.totalWarSandbox.settlements, state.totalWarSandbox.productionQueue, sim.groundEquipmentOrders]);
    const before = old();
    faction.industryResearchIds = ['mod_container_manifests', 'mod_uav_airlift', 'mod_combined_mechanized'];
    for (const [type] of Object.entries(GROUND_EQUIPMENT_PROFILES)) {
        assert.equal(queueGroundEquipmentProduction(sim, state, id, type, 1).reason, 'unit_research_required', type);
    }
    for (const p of listPlayerDeployableFormationProfiles().filter(p => isPixelFormationProfile(p) && isFormationUnlockedInEra(p, 3))) {
        assert.equal(getFormationProductionQuote(state, id, home.id, p.id).reason, 'unit_research_required', p.id);
        for (const createdBy of ['player', 'ai']) {
            const admission = enqueueArmyProduction(state, id, { branch: p.id, territoryId: home.id, createdBy });
            assert.equal(admission.ok, false);
            assert.ok(admission.errors.some(e => e.includes(getUnitProductionPlan(p.id, 3).zh)));
        }
        const goal = readRegionalObjective(sim, state, id, { kind: 'equipment_target', regionIds: [home.id], equipmentKind: p.id, count: 1 });
        assert.ok(goal.error.includes(getUnitProductionPlan(p.id, 3).zh));
    }
    assert.equal(old(), before);
});

function coastalFixture(t) {
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red' }], {
        startingEra: 'modern', pixelSandbox: true, mapSeed: 'ERA-ROSTER-SEA', regionCount: 32, archetype: 'coastal_rim',
    });
    raw.battlefieldSessionId = 'bf_unit_research_queue';
    const state = new RealtimeSimulationEngine().initializeState(raw);
    t.after(() => disposeBattlefieldSimulation(raw.battlefieldSessionId));
    const id = 'faction_1', f = state.factions[id];
    const port = Object.values(state.worldSites.byId).find(s => s.kind === 'naval_base' && s.ownerFactionId === id);
    f.money = 100000;
    // Setup has the shipyard license only, never a model license.
    f.industryResearchIds = ['mod_container_manifests'];
    const region = port.regionId;
    const settlement = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[region]];
    for (const key of ['metal','wood','fuel','machine_parts','industrial_materials', ...AMMUNITION_RESOURCE_TYPES]) settlement.storage[key] = 10000;
    let yard;
    for (let i = 0; i < 24 && !yard; i++) {
        const angle = i * Math.PI / 12;
        const result = constructWorldSiteAtPoint(state, { factionId: id, kind: 'shipyard',
            planeX: port.planeX + 0.018 * Math.cos(angle), planeY: port.planeY + 0.018 * Math.sin(angle) });
        if (result.ok && result.site.regionId === region) yard = result.site;
    }
    assert.ok(yard);
    assert.ok(applyWorkerProgressToSite(state, yard.id, { power: 99, workerFactionId: id }).ok);
    for (let sec = 1; sec <= Math.ceil(getSiteConstructionDuration(yard)) + 2 && yard.status === 'constructing'; sec++) {
        applyWorkerProgressToSite(state, yard.id, { mode: 'build_labor', power: 1, nowSec: sec, workerFactionId: id });
    }
    assert.equal(yard.status, 'operational');
    return { state, id, f, region, yard };
}
test('a research-licensed modeled ship debits only its own typed factory stock', t => {
    const { state, id, f, region } = coastalFixture(t);
    const branch = 'destroyer', plan = getUnitProductionPlan(branch, 3);
    for (const pre of plan.prerequisites) finish(state, id, pre);
    finish(state, id, plan.id);
    assert.ok(hasUnitProductionResearch(f, branch));
    state.territories[region].population = 17;
    const storage = () => state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[region]].storage;
    const snapshot = () => JSON.stringify([state.factions[id].money, state.territories[region].population,
        state.totalWarSandbox.productionQueue, storage()]);
    const typed = RESOURCE.SHELL_AMMUNITION;
    storage()[typed] = 0;
    storage().ammunition = 10_000; // Deliberately invalid synthetic input must not count.
    const old = snapshot();
    const denied = getFormationProductionQuote(state, id, region, branch);
    assert.equal(denied.ok, false);
    assert.equal(denied.ammoResource, typed);
    assert.equal(denied.lacksFuelOrAmmo, true);
    assert.equal(enqueueArmyProduction(state, id, { branch, territoryId: region }).ok, false);
    assert.equal(snapshot(), old, 'refusal leaves warehouse, treasury, population, and queue untouched');

    const amount = denied.ammoCost;
    assert.ok(amount > 0);
    storage()[typed] = amount;
    const otherBins = Object.fromEntries(AMMUNITION_RESOURCE_TYPES.filter(key => key !== typed).map(key => [key, storage()[key]]));
    const quote = getFormationProductionQuote(state, id, region, branch);
    assert.ok(quote.ok, quote.error);
    assert.equal(quote.manpowerCost, 0);
    assert.ok(quote.crewRequired > 0);
    assert.deepEqual(Object.fromEntries(Object.entries(quote.cargoCost).filter(([key]) => AMMUNITION_RESOURCE_TYPES.includes(key))), { [typed]: amount });
    const accepted = enqueueArmyProduction(state, id, { branch, territoryId: region });
    assert.ok(accepted.ok, accepted.errors?.join('; '));
    assert.equal(accepted.order.costs.cargo[typed], amount);
    assert.equal(state.territories[region].population, 17);
    assert.equal(storage()[typed], 0);
    for (const [key, before] of Object.entries(otherBins)) assert.equal(storage()[key], before);
    assert.equal(Object.hasOwn(storage(), 'ammunition'), false);
});

test('legal completed unit research allows a paid order; old save keeps already paid order and existing ships, but no new orders without research', t => {
    const { state, id, f, region } = coastalFixture(t);
    const request = { branch: 'destroyer', territoryId: region };
    const plan = getUnitProductionPlan(request.branch, 3);
    assert.equal(enqueueArmyProduction(state, id, request).ok, false);
    for (const pre of plan.prerequisites) finish(state, id, pre);
    finish(state, id, plan.id);
    assert.ok(hasUnitProductionResearch(f, request.branch));
    const paid = enqueueArmyProduction(state, id, request);
    assert.equal(paid.ok, true, paid.errors?.join(', '));
    const saved = sanitizeGameForSave(state);
    const oldFaction = saved.factions[id];
    oldFaction.industryResearchIds = oldFaction.industryResearchIds.filter(key => key !== plan.id);
    oldFaction.era.plans.completedIds = oldFaction.era.plans.completedIds.filter(key => key !== plan.id);
    delete oldFaction.era.plans.progressById[plan.id];
    const loaded = sanitizeGameForLoad(JSON.parse(JSON.stringify(saved)));
    const ships = Object.values(loaded.totalWarSandbox.entities.byId).filter(e => e.factionId === id && e.metadata?.formationBranch === 'naval_fleet');
    assert.ok(ships.length, 'starting ship kept without license');
    const existing = ships[0].id;
    const queued = loaded.totalWarSandbox.productionQueue.filter(o => o.id === paid.order.id);
    assert.equal(queued.length, 1);
    const ledger = () => JSON.stringify([loaded.factions[id].money, loaded.territories[region].population,
        loaded.totalWarSandbox.settlements.byId[loaded.totalWarSandbox.settlements.byTerritoryId[region]].storage]);
    const before = ledger();
    assert.equal(enqueueArmyProduction(loaded, id, request).ok, false);
    assert.equal(ledger(), before);
    const complete = advanceArmyProductionQueues(loaded, queued[0].durationMs + 1, loaded.simulationTimeMs);
    assert.ok(complete.completed.some(unit => unit.metadata.formationBranch === 'destroyer' && unit.factionId === id));
    assert.equal(ledger(), before, 'a completing, grandfathered order must not charge again');
    assert.ok(loaded.totalWarSandbox.entities.byId[existing]);
});

// The vehicle candidate fixes existing modeled equipment routing in the same integration batch.
// Do not silently omit this cross-candidate test once its branch has actually joined.
test('integrated: real licensed ship goal queues a modeled ship, never a road vehicle', {
    skip: !listPlayerDeployableFormationProfiles().some(p => p.id === 'heavy_event_carrier') && 'requires the sibling modeled-equipment routing change',
}, t => {
    const { state, id, region } = coastalFixture(t), plan = getUnitProductionPlan('destroyer', 3);
    const sim = { autonomyGoals: new Map(), summaryRevision: 0, simTimeSec: 0 };
    const request = { kind: 'equipment_target', regionIds: [region], equipmentKind: 'destroyer', count: 1 };
    assert.ok(readRegionalObjective(sim, state, id, request).error);
    for (const pre of plan.prerequisites) finish(state, id, pre);
    finish(state, id, plan.id);
    const admitted = readRegionalObjective(sim, state, id, request);
    assert.ok(!admitted.error, admitted.error);
    const goal = { ...request, ...admitted, factionId: id, id: 'research_ship_fixture', moneyBudget: 100000, cargoBudget: 100000, moneyUsed: 0, cargoUsed: 0, attempts: [] };
    assert.deepEqual(stepEquipmentObjective(sim, state, goal), ['active','equipment_in_production']);
    assert.equal(goal.pendingCount, 1);
    assert.equal(state.totalWarSandbox.productionQueue.find(o => o.goalId === goal.id)?.branch, 'destroyer');
});
