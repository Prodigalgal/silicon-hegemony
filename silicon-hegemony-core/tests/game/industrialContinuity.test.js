import test from 'node:test';
import assert from 'node:assert/strict';
import { getSiteUnlockEra } from '../../src/game/eraCatalog.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { createResourceStockpile, resolveUnreservedStorageCap } from '../../src/game/economyResourceCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { constructionCommitments } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { constructionStocks, constructionSources } from '../../src/game/battlefield/strategy/constructionPlanning.js';
import { getEraStrategicPlans } from '../../src/game/eraCatalog.js';
import { civilianHousingCapacity } from '../../src/game/battlefield/society/housing.js';
import { parkedBetweenPatrols } from '../../src/game/battlefield/simulation/battlefieldPatrolMovement.js';
import { BATTLEFIELD_ROLES as ROLE, UNIT_ORDER_MODES as MODE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { resolveWorkTerritory, workRouteMetres, workDistanceMetres, WORK_HAUL_RADIUS_METRES } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { PLANE_WIDTH_METRES as W } from '../../src/game/battlefield/navigation/planarCourse.js';
import { firstSiteAlongRoute, getSiteNavigation, getSiteRouteGuide } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { hasClearLineOnRaster } from '../../src/game/battlefield/navigation/terrainPassability.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { indexOperationalProductionSites } from '../../src/game/industrialProducers.js';

const fid = 'faction_1';

function opening(t, startingEra = 'industrial') {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'VALLEY-207', startingEra, pixelSandbox: true, frontierFounding: true,
    });
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sites = Object.values(state.worldSites.byId).filter(site => site.ownerFactionId === fid);
    const city = sites.find(site => site.kind === 'city');
    const { byId, byTerritoryId } = state.totalWarSandbox.settlements;
    const town = byId[byTerritoryId[city.regionId]];
    const territory = state.territories[city.regionId];
    const plan = () => assessFactionStrategicSituation(state, fid, null, sim);
    const tick = () => {
        advanceEconomySimulation(state, { battlefield: sim });
        return state.totalWarSandbox.economy.bySettlementId[town.id];
    };
    return { state, sim, sites, city, town, territory, plan, tick };
}

test('工业开局先补林场和石料，科技尚未解锁的工厂不会直接开工', t => {
    const { state, city, plan } = opening(t);
    assert.equal(plan().suggestedBuild.need.kind, 'forestry_camp');
    const add = kind => {
        state.worldSites.byId[kind] = { ...city, kind, id: kind };
        state.worldSites.revision++;
    };
    add('forestry_camp');
    assert.equal(plan().suggestedBuild.need.kind, 'quarry');
    add('quarry');
    assert.ok(!plan().bottlenecks.some(b => b.kind === 'masonry_kiln' && b.affordable));
    state.factions[fid].industryResearchIds = getEraStrategicPlans(2).map(x => x.id);
    assert.equal(plan().suggestedBuild.need.kind, 'masonry_kiln');
});

test('HARBOR-04 首都狭小，AI 能在可达的己方荒野开工，产出只回到供料聚落', t => {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'HARBOR-04', startingEra: 'modern', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const factionId = 'faction_2';
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const plan = () => assessFactionStrategicSituation(state, factionId, null, sim).suggestedBuild;
    const build = ({ need, spot }) => constructWorldSiteAtPoint(state, {
        factionId, kind: need.kind, planeX: spot[0], planeY: spot[1], immediateOperational: true,
    });
    const forest = plan();
    assert.equal(forest.need.kind, 'forestry_camp');
    assert.ok(build(forest).ok);
    const quarry = plan();
    assert.equal(quarry.need.kind, 'quarry');
    const region = querySovereigntyAtPlane(state, ...quarry.spot);
    assert.equal(region.ownerFactionId, factionId);
    assert.ok(state.territories[region.regionId].isWilderness);
    assert.ok(build(quarry).ok);
    const site = Object.values(state.worldSites.byId).find(x => x.kind === 'quarry' && x.ownerFactionId === factionId);
    const home = resolveWorkTerritory(state, site, factionId);
    assert.ok(home && home !== region.regionId);
    const producers = indexOperationalProductionSites(state);
    assert.equal(producers.get(home)?.quarry, 1);
    assert.equal(producers.get(region.regionId)?.quarry, undefined);
    assert.notEqual(plan()?.need.kind, 'quarry');
});

test('产业起步不依赖自身产物，缺煤时砖窑可改烧木材且实际产量降低', t => {
    const { state, town, territory, sites } = opening(t);
    assert.equal(getSiteConstructionPlan('civilian_factory', 2).constructionRecipe.industrial_materials, undefined);
    assert.equal(getSiteConstructionPlan('ore_mine', 2).constructionRecipe.metal, undefined);
    assert.equal(getSiteConstructionPlan('coal_mine', 2).constructionRecipe.masonry, undefined);
    town.storage.industrial_materials = 0;
    const stocks = constructionStocks(state, fid, sites, [], null, null);
    assert.equal(constructionSources(stocks, 'civilian_factory', 2).length, 1);
    const bake = (coal, logs) => calculateSettlementProductionLineSummary(state, town, territory,
        createResourceStockpile({ stone: 20, coal, logs }), { masonry_kiln: 1 });
    const timber = bake(0, 10), regular = bake(10, 10);
    assert.ok(timber.production.masonry > 0 && timber.production.masonry < regular.production.masonry);
    assert.ok(timber.inputConsumed.logs > 0 && regular.inputConsumed.coal > 0);
    assert.equal(bake(0, 0).production.masonry, 0);
});

test('同一批建材从炼厂产出到工地领料期间不会被零件厂抢走，撤单后可继续加工', t => {
    const { state, sim, town, city, tick } = opening(t);
    state.factions[fid].industryResearchIds = getEraStrategicPlans(2).map((x) => x.id);
    const sites = state.worldSites.byId;
    const order = { ...city, id: 'project', kind: 'machine_works', status: 'constructing',
        ...getSiteConstructionPlan('machine_works', 2), materialsDelivered: 6 };
    sites.project = order;
    sites.smelter = { ...city, id: 'smelter', kind: 'smelter', level: 1 };
    sites.workshop = { ...city, id: 'workshop', kind: 'machine_works', level: 1 };
    town.storage.metal = 0;
    const need = () => constructionCommitments(state, sim, [order]).get(town.territoryId);
    assert.equal(need().metal, 3);
    assert.equal(tick().production.machine_parts, 0);
    assert.ok(town.storage.metal > 0);
    const next = tick();
    assert.ok(next.production.machine_parts > 0, '超出工地需求的金属可以立刻加工');
    assert.equal(town.storage.metal, 3);
    const shipment = { targetSiteId: order.id, factionId: fid, stage: 'reserving' };
    sim.workMaterialOrdersByUnit.set(0, shipment);
    assert.equal(need().metal, 3);
    shipment.stage = 'reserved';
    assert.equal(need(), undefined);
    shipment.stage = 'loaded';
    assert.equal(need(), undefined);
    delete sites.project;
    sim.workMaterialOrdersByUnit.clear();
    assert.ok(tick().production.machine_parts > 0);
});

test('库容含待取货箱，满仓不耗原料，缺谷物的磨坊不误报停电', t => {
    const { state, town, territory, tick } = opening(t);
    town.workReservations = { factionId: fid, orders: { truck: { wood: 4 } } };
    const wood = resolveUnreservedStorageCap('wood', town, territory);
    const saw = amount => calculateSettlementProductionLineSummary(state, town, territory,
        createResourceStockpile({ logs: 12, wood: amount }), { sawmill: 1 });
    assert.equal(saw(wood).inputConsumed.logs, 0);
    const partial = saw(wood - 1);
    assert.ok(partial.production.wood > 0 && partial.production.wood <= 1);
    assert.ok(partial.inputConsumed.logs > 0 && partial.inputConsumed.logs < 3);
    town.storage.grain = 0;
    town.storage.power = resolveUnreservedStorageCap('power', town, territory);
    const e = tick();
    assert.ok(e.shortages.grain);
    assert.equal(e.shortages.power, undefined);
    assert.equal(e.productionLines.lines.find(x => x.type === 'power_grid').inputConsumed.fuel, 0);
    assert.equal(e.production.chips, 0);
});

test('住房已到全势力上限时不再重复申请住宅', t => {
    const { state, plan } = opening(t);
    const home = Object.values(state.worldSites.byId).find(x => x.ownerFactionId === fid && x.kind === 'residential_block');
    home.level = 8;
    assert.equal(civilianHousingCapacity(1, 8), 84);
    state.battlefieldSummary.factionTotals[fid].civilian = 84;
    assert.ok(!plan().bottlenecks.some(b => b.kind === 'residential_block'));
});

test('和平空闲载具按单位轮休，低油保持停放，主动移动和非载具不受影响', () => {
    const sim = { unitFuel: [10], role: [ROLE.CHARIOT], unitEra: [2], unitUid: [1], simTimeSec: 0 };
    const rests = (mode = MODE.LOOSE_PATROL, active = 0, threat = false) => parkedBetweenPatrols(sim, 0, mode, active, threat);
    assert.ok(rests());
    assert.equal(rests(MODE.CORPS_MARCH), false);
    assert.equal(rests(MODE.LOOSE_PATROL, 1), false);
    assert.equal(rests(MODE.LOOSE_PATROL, 0, true), false);
    sim.simTimeSec = 133;
    assert.equal(rests(), false);
    sim.factionIds = [fid];
    sim.factionIdx = [0];
    const towns = { byFactionId: { [fid]: ['home'] }, byId: { home: { storage: { fuel: 12 } } } };
    assert.ok(parkedBetweenPatrols(sim, 0, MODE.LOOSE_PATROL, 0, false, towns));
    assert.ok(parkedBetweenPatrols(sim, 0, MODE.LOOSE_PATROL, 2, false, towns));
    assert.equal(parkedBetweenPatrols(sim, 0, MODE.LOOSE_PATROL, 2, true, towns), false);
    assert.equal(parkedBetweenPatrols(sim, 0, MODE.CORPS_MARCH, 2, false, towns), false);
    towns.byId.home.storage.fuel = 48;
    assert.equal(parkedBetweenPatrols(sim, 0, MODE.LOOSE_PATROL, 0, false, towns), false);
    sim.simTimeSec = 0;
    assert.equal(parkedBetweenPatrols(sim, 0, MODE.LOOSE_PATROL, 2, false, towns), false);
    sim.simTimeSec = 133;
    sim.unitFuel[0] = 1;
    assert.ok(rests());
    sim.role[0] = ROLE.WORKER;
    assert.equal(rests(), false);
});

test('停放中的实体载具不重复按出勤扣油，执行任务后恢复消耗', t => {
    const { state, town, territory, tick } = opening(t, 'modern');
    const vehicle = Object.values(state.totalWarSandbox.entities.byId)
        .find(x => x.factionId === fid && x.category === 'vehicle' && x.metadata.physicalUnit);
    assert.ok(vehicle);
    const demand = () => {
        town.storage.power = resolveUnreservedStorageCap('power', town, territory);
        return tick().demand.fuel;
    };
    const parked = demand();
    vehicle.state = 'moving';
    assert.ok(demand() > parked);
    vehicle.state = 'dead';
    assert.equal(demand(), parked);
});

test('沿岸仓库与工地直线相距约 207 米，跨水绕行超出人力供应范围', t => {
    const { state, sites } = opening(t);
    const depot = sites.find(x => x.kind === 'material_warehouse');
    const destination = [1418.55 / W, 0.5];
    assert.ok(workDistanceMetres(depot, ...destination) < WORK_HAUL_RADIUS_METRES);
    const path = workRouteMetres(state.campaignMap, depot, ...destination);
    assert.ok(Number.isFinite(path) && path > WORK_HAUL_RADIUS_METRES);
});

test('现代直开只给首都一次原粮，必须在磨坊加工，工业开局不变', t => {
    const { town, tick } = opening(t, 'modern');
    assert.equal(town.storage.grain, 144);
    const summary = tick();
    assert.ok(summary.production.food > 0 && summary.production.food <= summary.consumed.grain);
    assert.equal(town.storage.grain, 144 - summary.consumed.grain);
    assert.equal(summary.production.chips, 0, '库存充足时不会提前消耗建厂原料');
    town.storage.grain = 0;
    assert.equal(tick().production.food, 0);
    assert.equal(opening(t).town.storage.grain, 0);
});

test('城市加工留足首批建设材料，低油电网仅在有实际替代燃料时运行', t => {
    const { state, town, territory } = opening(t, 'modern');
    const run = (stock, levels) => calculateSettlementProductionLineSummary(state, town, territory,
        createResourceStockpile(stock), { city: 1, ...levels });
    const scarce = { power: 50, metal: 24, wood: 18, masonry: 12, chips: 24, industrial_materials: 32 };
    const scarceSummary = run(scarce, { civilian_factory: 1 });
    assert.equal(scarceSummary.inputConsumed.metal, 0);
    assert.equal(scarceSummary.inputConsumed.wood, 0);
    const materials = { ...scarce, metal: 40, wood: 30, masonry: 30, industrial_materials: 72 };
    const noNode = run(materials, { civilian_factory: 1 });
    assert.ok(noNode.production.industrial_materials > 0);
    assert.equal(noNode.production.chips, 0, 'regional industry counters do not replace an operating server node');
    assert.equal(noNode.lines.find(row => row.type === 'chip_fab'), undefined);
    const digital = opening(t, 'silicon');
    const ready = calculateSettlementProductionLineSummary(digital.state, digital.town, digital.territory,
        createResourceStockpile(materials), { city: 1, civilian_factory: 1, server_node: 1,
            eraTierByKind: { server_node: getSiteUnlockEra('server_node') } });
    assert.ok(ready.production.industrial_materials > 0 && ready.production.chips > 0);
    const grid = (stock, sites) => run(stock, sites).lines.find(line => line.type === 'power_grid');
    assert.equal(grid({}).output.power, 0);
    const coal = grid({ coal: 20 });
    const timber = grid({ logs: 20 }, { forestry_camp: 1 });
    assert.ok(coal.inputConsumed.coal > 0 && timber.inputConsumed.logs > 0);
    assert.ok(coal.output.power > timber.output.power && timber.output.power > 0);
    assert.equal(timber.inputConsumed.fuel, 0);
});

test('GRASS-101 的仓库外两处连续预判点都在建筑内，工人可以绕行到原目的地', t => {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'GRASS-101', startingEra: 'modern', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sites = [
        ['material_warehouse', '0008', 0.15291, 0.89298],
        ['sawmill', '0026', 0.15875, 0.89957],
        ['smelter', '0039', 0.16756, 0.90552],
        ['oil_well', '0067', 0.17544, 0.91299],
    ];
    state.worldSites = { byId: {} };
    for (const [kind, seq, planeX, planeY] of sites) {
        const id = 'site:' + kind + ':' + seq;
        state.worldSites.byId[id] = { id, kind, planeX, planeY, level: 1, status: 'operational', ownerFactionId: fid, hp: 100 };
    }
    const index = getSiteNavigation(state);
    const from = [0.1513008028, 0.8951354027], to = [0.1827045977, 0.9162374139];
    const radius = 0.35 / 16, holder = {};
    const guide = getSiteRouteGuide(index, holder, ...from, ...to, radius, 0);
    assert.ok(guide && guide[0] !== from[0]);
    const route = holder.siteRoute.route;
    assert.deepEqual(route.at(-1), to);
    for (let i = 1; i < route.length; i++) {
        assert.equal(firstSiteAlongRoute(index, ...route[i - 1], ...route[i], radius), null);
        assert.ok(hasClearLineOnRaster(index.raster, ...route[i - 1], ...route[i], 0));
    }
});
