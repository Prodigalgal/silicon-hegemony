import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { stepTacticalDoctrineCoordinator } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { stepAiTransportVehicleProduction } from '../../src/game/battlefield/doctrine/autonomousForceOperations.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { buildTransportFleetSnapshot, getFactionVehicleAvailability, getTransportVehicleProfile, queueTransportVehicleBuild,
    stepTransportFleetProduction } from '../../src/game/battlefield/transportFleet.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';

const fid = 'faction_1';

function opening(t, startingEra) {
    const state = buildProceduralCampaignGameState([{ name: 'A', isHuman: false }, { name: 'B', isHuman: true }], {
        mapSeed: 'VALLEY-207', startingEra, pixelSandbox: true, frontierFounding: true,
    });
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sites = state.worldSites.byId;
    const city = Object.values(sites).find(site => site.ownerFactionId === fid && site.kind === 'city');
    const stock = () => getSettlementCargoEndpoint(state, city.regionId).settlement.storage;
    const plan = preferredBuildKinds => assessFactionStrategicSituation(state, fid, null, sim, { preferredBuildKinds });
    function add(kind) {
        sites[kind] = { ...city, kind, id: kind, isCapital: false };
        state.worldSites.revision++;
    }
    return { state, sim, sites, city, stock, plan, add };
}

test('现代首城先保留炼油零件，零件供应恢复后在有库存的领土建车厂', t => {
    const { state, city, stock, plan, add } = opening(t, 'modern');
    const faction = state.factions[fid];
    const preferred = ['vehicle_factory'];
    assert.equal(stock().machine_parts, 18);
    assert.notEqual(plan(preferred).suggestedBuild.need.kind, 'vehicle_factory');
    faction.industryResearchIds = ['mod_combined_mechanized', 'mod_industrial_inventory'];
    for (const kind of ['forestry_camp', 'quarry', 'masonry_kiln', 'ore_mine', 'smelter', 'sawmill',
        'coal_mine', 'civilian_factory', 'oil_well']) add(kind);
    assert.equal(plan(preferred).suggestedBuild.need.kind, 'refinery');
    add('refinery');
    stock().machine_parts = 2;
    assert.equal(plan(preferred).suggestedBuild.need.kind, 'machine_works');
    add('machine_works');
    stock().machine_parts = 4.5;
    const { need, spot } = plan().suggestedBuild;
    assert.equal(need.kind, 'vehicle_factory');
    assert.equal(querySovereigntyAtPlane(state, ...spot).regionId, city.regionId);
    const built = constructWorldSiteAtPoint(state, { factionId: fid, kind: need.kind,
        planeX: spot[0], planeY: spot[1], placement: { onlyNew: true, maxRingWorld: 0 } });
    assert.ok(built.ok, built.error);
    assert.equal(built.site.status, 'constructing');
    assert.equal(built.site.regionId, city.regionId);
    assert.ok(!plan().bottlenecks.some(need => need.kind === 'vehicle_factory'));
});

test('原始开局完成车马科研后可在车马驿站制造并发运马车', t => {
    const { state, sim, add, plan, stock } = opening(t, 'primitive');
    for (const kind of ['forestry_camp', 'quarry', 'sawmill']) add(kind);
    state.factions[fid].industryResearchIds = ['prim_bow_chariot'];
    assert.equal(plan().suggestedBuild.need.kind, 'motor_pool');
    assert.equal(stepAiTransportVehicleProduction(sim, state, fid, plan()), false);
    add('motor_pool');
    state.factions[fid].industryResearchIds = [];
    assert.equal(stepAiTransportVehicleProduction(sim, state, fid, plan()), false);
    state.factions[fid].industryResearchIds = ['prim_bow_chariot'];
    const before = { ...stock() };
    const cash = state.factions[fid].money;
    const profile = getTransportVehicleProfile('road', 0);
    assert.ok(stepAiTransportVehicleProduction(sim, state, fid, plan()));
    assert.equal(state.factions[fid].money, cash - profile.cost);
    assert.equal(stock().wood, before.wood - 6);
    assert.equal(stock().metal, before.metal - 1);
    assert.equal(stock().fuel, before.fuel);
    const available = () => getFactionVehicleAvailability(sim, fid, 'road');
    assert.equal(available().available, 0);
    assert.equal(available().building, 1);
    stepTransportFleetProduction(sim, state, profile.buildSec - 0.5);
    assert.equal(available().available, 0);
    stepTransportFleetProduction(sim, state, 0.5);
    assert.equal(available().available, 1);
    assert.equal(sim.transportFleetByFaction.get(fid).road.crewManaged, 1);
});

test('古典时代玩家可凭驿路科研下单，缺料拒绝，进入蒸汽时代后已下单的马车可完工', t => {
    const { state, sim, add, stock } = opening(t, 'classical');
    add('motor_pool');
    state.factions[fid].isHuman = true;
    const snapshot = () => buildTransportFleetSnapshot(sim, state)[fid].road;
    const order = () => queueTransportVehicleBuild(sim, state, fid, 'road', { siteId: 'motor_pool' });
    assert.ok(snapshot().requiredResearch.some(plan => plan.zh === '驿路分段'));
    assert.equal(order().ok, false);
    state.factions[fid].industryResearchIds = ['clas_post_roads'];
    assert.equal(snapshot().hasFacility, true);
    stock().wood = 5;
    const cash = state.factions[fid].money;
    assert.match(order().error, /库存不足/);
    assert.equal(state.factions[fid].money, cash);
    stock().wood = 6;
    assert.ok(order().ok);
    assert.equal(stock().wood, 0);
    state.factions[fid].era.index = 2;
    assert.equal(snapshot().hasFacility, false);
    stepTransportFleetProduction(sim, state, 5.5);
    assert.equal(snapshot().available, 1);
});

test('同轮新开工的采石场先承诺木料，AI 不抢用施工库存', t => {
    const { state, sim, sites, add, stock } = opening(t, 'primitive');
    add('forestry_camp');
    add('vehicle_factory');
    state.factions[fid].industryResearchIds = ['prim_bow_chariot'];
    stock().wood = 8;
    sim.simTimeSec = 5;
    stepTacticalDoctrineCoordinator(sim, state);
    const quarry = Object.values(sites).find(site => site.ownerFactionId === fid && site.kind === 'quarry');
    assert.equal(quarry?.status, 'constructing');
    assert.equal(stock().wood, 8);
    assert.equal(getFactionVehicleAvailability(sim, fid, 'road').building, 0);
    stock().wood++;
    sim.simTimeSec += 2;
    stepTacticalDoctrineCoordinator(sim, state);
    assert.equal(stock().wood, quarry.materialsRequired * quarry.constructionRecipe.wood);
    assert.equal(getFactionVehicleAvailability(sim, fid, 'road').building, 1);
});

function twoTowns() {
    const faction = { id: fid, era: { index: 3 }, money: 300, industryResearchIds: ['mod_combined_mechanized'] };
    const sites = {};
    const settlements = { byTerritoryId: {}, byId: {} };
    const territories = {};
    for (const town of ['north', 'south']) {
        territories[town] = { id: town, owner: fid };
        settlements.byTerritoryId[town] = town;
        settlements.byId[town] = { id: town, factionId: fid, storage: { ...getTransportVehicleProfile('road', 3).materials } };
        sites[town] = { id: town, kind: 'vehicle_factory', regionId: town, ownerFactionId: fid, status: 'operational', hp: 100 };
    }
    const state = { pixelSandboxEnabled: true, factions: { [fid]: faction }, territories,
        worldSites: { byId: sites }, totalWarSandbox: { settlements } };
    const sim = { convoys: [], summaryRevision: 0 };
    const build = () => stepAiTransportVehicleProduction(sim, state, fid, { ownCitiesCount: 2 });
    return { state, faction, sites, settlements, sim, build };
}

test('首厂库存已承诺时从另一座合格车厂扣款排产，不跨聚落拼凑原料', () => {
    const { state, sites, settlements, sim, build } = twoTowns();
    sites.project = { ...sites.north, id: 'project', kind: 'refinery', status: 'constructing',
        ...getSiteConstructionPlan('refinery', 3), materialsDelivered: 7 };
    const north = { ...settlements.byId.north.storage };
    settlements.byId.south.storage.fuel = 1;
    assert.equal(build(), false);
    settlements.byId.south.storage.fuel = 2;
    assert.ok(build());
    assert.equal(sim.transportFleetByFaction.get(fid).buildQueue[0].siteId, 'south');
    assert.deepEqual(getSettlementCargoEndpoint(state, 'north').settlement.storage, north);
    for (const key of Object.keys(north)) assert.equal(getSettlementCargoEndpoint(state, 'south').settlement.storage[key], 0);
    assert.equal(state.factions[fid].money, 180);
    assert.equal(build(), false);
});

test('车厂不能绕过人类控制、规划开关、科研、可用资金或领土归属', () => {
    const { state, faction, sites, sim, build } = twoTowns();
    faction.isHuman = true;
    assert.equal(build(), false);
    faction.isHuman = false;
    state.aiControls = { localFactionPlannerEnabled: false };
    assert.equal(build(), false);
    state.aiControls.localFactionPlannerEnabled = true;
    faction.industryResearchIds = [];
    assert.equal(build(), false);
    faction.industryResearchIds = ['mod_combined_mechanized'];
    faction.reservedMoney = 200;
    assert.equal(build(), false);
    faction.reservedMoney = 0;
    sites.north.status = 'constructing';
    state.territories.south.owner = 'faction_2';
    assert.equal(build(), false);
    assert.equal(state.factions[fid].money, 300);
    assert.equal(getFactionVehicleAvailability(sim, fid, 'road').building, 0);
});
