import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { constructionStocks } from '../../src/game/battlefield/strategy/constructionPlanning.js';
import { getSiteNavigation, firstSiteAlongRoute, getSiteRouteGuide } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H, planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getWorkerMaterialsForProgress, unassignedConstructionBatches, findWorkWarehouse } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { planFieldConvoyCargo } from '../../src/game/battlefield/logistics/fieldConvoyCargo.js';
import { resolveWorkTerritory, WORK_HAUL_RADIUS_METRES, workDistanceMetres } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { hasPhysicalWorldSiteBuilding, BUILDABLE_SITE_COST_MAP } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { indexOperationalProductionSites } from '../../src/game/industrialProducers.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { canEquipMilitiaAt, equipCivilianMilitia, commissionMilitia } from '../../src/game/battlefield/society/militiaEquipment.js';
import { canTrainWorkforceAt, completeWorkforceTraining } from '../../src/game/battlefield/society/workforceTraining.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { pickBestWorkJobForWorker } from '../../src/game/battlefield/society/societySiteJobs.js';

const factionId = 'faction_1';

function opening(t, mapSeed = 'GRASS-101', startingEra = 'primitive') {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed, pixelSandbox: true, frontierFounding: true, startingEra,
    });
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sites = Object.values(state.worldSites.byId).filter(site => site.ownerFactionId === factionId);
    const warehouse = sites.find(site => site.kind === 'material_warehouse');
    const { byId, byFactionId } = state.totalWarSandbox.settlements;
    const stock = byId[byFactionId[factionId][0]];
    return { state, sim, sites, warehouse, stock };
}

test('仓库和城中心的首个空位均越界时，继续在同城选址建设林场', t => {
    const state = buildProceduralCampaignGameState(
        Array.from({ length: 8 }, (_, i) => ({ name: 'Player' + i, isHuman: false })),
        { mapSeed: 'PLAINS-8', pixelSandbox: true, frontierFounding: true, startingEra: 'primitive' },
    );
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const id = 'faction_2';
    const city = Object.values(state.worldSites.byId).find(x => x.kind === 'city' && x.ownerFactionId === id);
    // Faction 1 has already placed its first site. The next ring starts across the boundary.
    state.worldSites.nextSiteSeq = 42;
    const { suggestedBuild } = assessFactionStrategicSituation(state, id, null, sim);
    assert.equal(suggestedBuild?.need.kind, 'forestry_camp');
    const location = querySovereigntyAtPlane(state, ...suggestedBuild.spot);
    assert.equal(location.regionId, city.regionId);
    assert.equal(location.ownerFactionId, id);
    assert.ok(workDistanceMetres(city, ...suggestedBuild.spot) < WORK_HAUL_RADIUS_METRES);
});

test('开拓模式的领地覆盖荒野地名时不凭空产生城市和人口，旧档的空城也不能挪用首都库存', t => {
    const { state, sim, sites, warehouse, stock } = opening(t);
    assert.equal(sites.filter(s => s.kind === 'city').length, 1);
    const marker = state.worldSites.byId['site:city:sector_024'];
    assert.equal(querySovereigntyAtPlane(state, marker.planeX, marker.planeY).ownerFactionId, factionId);
    assert.equal(hasPhysicalWorldSiteBuilding(marker), false);
    assert.equal(Object.hasOwn(marker, 'population'), false);
    assert.equal(marker.moneyYield, 0);
    marker.ownerFactionId = factionId;
    const before = { ...stock.storage };
    const decide = () => assessFactionStrategicSituation(state, factionId, null, sim);
    const { suggestedBuild, recommendedDirectives } = decide();
    assert.equal(suggestedBuild?.need.kind, 'forestry_camp');
    assert.equal(suggestedBuild.need.minCost, BUILDABLE_SITE_COST_MAP.forestry_camp);
    assert.ok(workDistanceMetres(warehouse, ...suggestedBuild.spot) < 130);
    assert.equal(querySovereigntyAtPlane(state, ...suggestedBuild.spot).regionId, stock.territoryId);
    assert.ok(recommendedDirectives.some(d => d.type === 'AUTONOMY_GOAL' && d.kind === 'build_structures' && d.siteKind === 'forestry_camp'));
    assert.deepEqual(stock.storage, before);
    const held = state.factions[factionId].money;
    state.factions[factionId].reservedMoney = held;
    assert.equal(decide().suggestedBuild, null);
    state.factions[factionId].reservedMoney = 0;
    stock.storage.logs = 3;
    assert.equal(decide().bottlenecks.find(n => n.kind === 'forestry_camp').affordable, false);
    for (const key of Object.keys(stock.storage)) stock.storage[key] = 0;
    assert.equal(decide().suggestedBuild, null);
});

test('领料半径按米计算，邻接的荒野林场只能由可达的己方聚落结算一次', t => {
    const { state, sites, warehouse, stock } = opening(t);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const distance = WORK_HAUL_RADIUS_METRES + 2;
        assert.ok(workDistanceMetres(warehouse, warehouse.planeX + dx * distance / W,
            warehouse.planeY + dy * distance / H) > WORK_HAUL_RADIUS_METRES);
    }
    const marker = state.worldSites.byId['site:city:sector_024'];
    const camp = { ...marker, ownerFactionId: factionId, kind: 'forestry_camp', id: 'camp', level: 1 };
    state.worldSites.byId.camp = camp;
    const worker = { x: warehouse.planeX, y: warehouse.planeY };
    const candidate = findWorkWarehouse(state, factionId, [warehouse], worker, camp);
    assert.equal(candidate?.settlement.id, stock.id);
    assert.equal(resolveWorkTerritory(state, camp, factionId), stock.territoryId);
    const levels = indexOperationalProductionSites(state);
    assert.equal(levels.get(stock.territoryId)?.forestry_camp, 1);
    assert.equal(levels.get(marker.regionId)?.forestry_camp, undefined);
    for (const site of sites) site.status = 'ruined';
    assert.equal(resolveWorkTerritory(state, camp, factionId), null);
    assert.equal(indexOperationalProductionSites(state).get(stock.territoryId)?.forestry_camp, undefined);
    assert.equal(findWorkWarehouse(state, factionId, sites, worker, camp), null);
});

test('两批材料只派两次货，工人、工兵和车队共享在途数量，返程后允许补派', t => {
    const { state, sim, warehouse, stock, sites } = opening(t);
    const target = { ...warehouse, id: 'test:camp', kind: 'forestry_camp', status: 'constructing',
        ...getSiteConstructionPlan('forestry_camp', 0) };
    assert.equal(target.materialsRequired, 2);
    const request = () => planFieldConvoyCargo(state, factionId, stock.territoryId, 'construction', 1, target, sim);
    const order = { targetSiteId: target.id, factionId, stage: 'reserving' };
    sim.workMaterialOrdersByUnit.set(0, order);
    assert.deepEqual(request().cargo, target.constructionRecipe);
    order.stage = 'loaded';
    const budget = constructionStocks(state, factionId, sites, [target], null, sim);
    assert.equal(budget.get(stock.territoryId).available.logs, stock.storage.logs - 2);
    const fieldCargo = request();
    sim.convoys.push({ purpose: 'construction', factionId, targetSiteId: target.id, fieldCargo: { ...fieldCargo, reserved: true } });
    assert.equal(unassignedConstructionBatches(sim, target, factionId), 0);
    assert.equal(constructionStocks(state, factionId, sites, [target], null, sim).get(stock.territoryId).available.logs, stock.storage.logs);
    assert.equal(request(), null);
    const before = { ...stock.storage };
    assert.equal(getWorkerMaterialsForProgress(sim, state, { factionId }, target), null);
    assert.deepEqual(stock.storage, before);
    order.stage = 'returning';
    assert.equal(unassignedConstructionBatches(sim, target, factionId), 1);
    assert.deepEqual(request().cargo, target.constructionRecipe);
});

test('两箱工料优先由附近的空闲工人搬运，不按出生顺序占满岗位', () => {
    const site = { kind: 'forestry_camp', id: 'camp', planeX: 0.5, planeY: 0.5, materialsRequired: 2 };
    const jobs = [{ site, mode: 'build', priority: 2 }];
    const sim = { x: [0.38, 0.49, 0.48], y: [0.5, 0.5, 0.5], taskState: Array(3).fill(TASK.IDLE) };
    const counts = new Map();
    const pick = i => pickBestWorkJobForWorker(jobs, counts, sim.x[i], sim.y[i], sim, [0, 1, 2]);
    assert.equal(pick(0), null);
    assert.equal(pick(1), jobs[0]);
    sim.taskState[1] = TASK.WORKER_FETCH_MAT;
    counts.set(site.id, 1);
    assert.equal(pick(2), jobs[0]);
    counts.set(site.id, 2);
    assert.equal(pick(0), null);
});

test('和平期征召和转正共用库存下限，延迟结算重验资源，战时可消耗储备', t => {
    const { state, sim, sites, stock } = opening(t);
    const hub = sites.find(s => s.kind === 'city');
    const f = sim.factionIdxById.get(factionId);
    const i = sim.role.findIndex((r, k) => r === ROLE.CIVILIAN && sim.alive[k] && sim.factionIdx[k] === f);
    assert.ok(i >= 0);
    const request = { unitIndex: i, unitUid: sim.unitUid[i], factionId, siteId: hub.id };
    const current = () => state.totalWarSandbox.settlements.byId[stock.id].storage;
    const assign = task => {
        sim.taskState[i] = task;
        sim.taskTargetSiteId[i] = hub.id;
    };
    current().infantry_equipment = 5;
    current().food = 12;
    assert.equal(canEquipMilitiaAt(state, factionId, hub), false);
    current().food = 14;
    const untouched = [state.factions[factionId].money, current().infantry_equipment, current().food];
    assign(TASK.CIV_ENLIST_MILITIA);
    assert.equal(canEquipMilitiaAt(state, factionId, hub), false);
    assert.equal(equipCivilianMilitia(sim, state, request), false);
    assert.equal(sim.role[i], ROLE.CIVILIAN);
    assert.deepEqual([state.factions[factionId].money, current().infantry_equipment, current().food], untouched);
    state.factions[factionId].industryResearchIds = ['prim_unit_militia'];
    assert.ok(canEquipMilitiaAt(state, factionId, hub));
    const before = state.factions[factionId].money;
    assign(TASK.CIV_ENLIST_MILITIA);
    current().infantry_equipment = 4;
    assert.equal(equipCivilianMilitia(sim, state, request), false);
    assert.equal(state.factions[factionId].money, before);
    current().infantry_equipment = 5;
    assign(TASK.CIV_ENLIST_MILITIA);
    assert.ok(equipCivilianMilitia(sim, state, request));
    assert.equal(current().infantry_equipment, 4);
    const promote = () => commissionMilitia(sim, state, { ...request, cost: 60, role: ROLE.RIFLEMAN });
    assign(TASK.MILITIA_UPGRADE_REGULAR);
    assert.equal(promote(), false);
    assert.equal(current().food, 13);
    sim.warMask[f] = 1 << sim.factionIdxById.get('faction_2');
    assign(TASK.MILITIA_UPGRADE_REGULAR);
    assert.equal(promote(), false, 'militia training is not rifleman training');
    assert.equal(sim.role[i], ROLE.MILITIA);
    assert.equal(current().infantry_equipment, 4);
    state.factions[factionId].industryResearchIds.push('prim_unit_rifleman');
    assign(TASK.MILITIA_UPGRADE_REGULAR);
    assert.ok(promote());
    assert.equal(current().infantry_equipment, 3);
    assert.equal(current().food, 12);
});

test('现代征召和转正只消耗所选兵种的对应库存，弹药种类不能互代', t => {
    const { state, sim, sites, stock } = opening(t, 'GRASS-101', 'modern');
    const hub = sites.find(site => site.kind === 'city');
    const f = sim.factionIdxById.get(factionId);
    const unitIndex = sim.role.findIndex((role, i) => role === ROLE.CIVILIAN && sim.alive[i] && sim.factionIdx[i] === f);
    assert.ok(unitIndex >= 0);
    const faction = state.factions[factionId];
    assert.equal(faction.era.index, 3);
    faction.money = 2_000;
    faction.industryResearchIds = ['mod_unit_militia', 'mod_unit_rocket_trooper'];
    const stockNow = () => state.totalWarSandbox.settlements.byId[stock.id].storage;
    Object.assign(stockNow(), { [R.INFANTRY_EQUIPMENT]: 20, [R.FOOD]: 40, [R.STONE_AMMUNITION]: 9,
        [R.BULLET_AMMUNITION]: 0, [R.SHELL_AMMUNITION]: 15, [R.MISSILE_AMMUNITION]: 17 });
    const request = { unitIndex, unitUid: sim.unitUid[unitIndex], factionId, siteId: hub.id };
    const assign = task => { sim.taskState[unitIndex] = task; sim.taskTargetSiteId[unitIndex] = hub.id; };
    const ledger = () => JSON.stringify([state.factions[factionId].money, sim.role[unitIndex], stockNow()]);
    const before = ledger();
    assign(TASK.CIV_ENLIST_MILITIA);
    assert.equal(equipCivilianMilitia(sim, state, request), false);
    assert.equal(ledger(), before);
    stockNow()[R.BULLET_AMMUNITION] = 6;
    assign(TASK.CIV_ENLIST_MILITIA);
    assert.ok(equipCivilianMilitia(sim, state, request));
    assert.equal(stockNow()[R.BULLET_AMMUNITION], 4);
    assert.equal(stockNow()[R.MISSILE_AMMUNITION], 17);

    const promote = () => commissionMilitia(sim, state, { ...request, cost: 60, role: ROLE.ROCKET_TROOPER });
    stockNow()[R.MISSILE_AMMUNITION] = 0;
    const promotedBefore = ledger();
    assign(TASK.MILITIA_UPGRADE_REGULAR);
    assert.equal(promote(), false);
    assert.equal(ledger(), promotedBefore);
    stockNow()[R.MISSILE_AMMUNITION] = 17;
    assign(TASK.MILITIA_UPGRADE_REGULAR);
    assert.ok(promote());
    assert.equal(sim.role[unitIndex], ROLE.ROCKET_TROOPER);
    assert.equal(stockNow()[R.MISSILE_AMMUNITION], 15);
    assert.equal(stockNow()[R.BULLET_AMMUNITION], 4);
    assert.equal(stockNow()[R.SHELL_AMMUNITION], 15);
    assert.equal(stockNow()[R.STONE_AMMUNITION], 9);
});

test('转职时缺工具或武器则保留原职业，同批多人不能领用最后一套装备两次', t => {
    const { state, sim, sites, stock } = opening(t);
    const hub = sites.find(s => s.kind === 'city');
    const f = sim.factionIdxById.get(factionId);
    const candidates = Array.from(sim.alive.keys()).filter(i => sim.alive[i] && sim.factionIdx[i] === f && sim.role[i] === ROLE.CIVILIAN);
    state.factions[factionId].industryResearchIds = ['prim_unit_militia'];
    const [first, second, recruit] = candidates;
    assert.ok(Number.isInteger(recruit));
    const storage = () => state.totalWarSandbox.settlements.byId[stock.id].storage;
    function order(unitIndex, task) {
        sim.taskTargetSiteId[unitIndex] = hub.id;
        sim.taskState[unitIndex] = task;
        return { unitIndex, unitUid: sim.unitUid[unitIndex], task, factionId, siteId: hub.id };
    }
    storage().wood = 1;
    storage().infantry_equipment = 0;
    storage().food = 20;
    const before = state.factions[factionId].money;
    const training = candidates.slice(0, 2).map(i => order(i, TASK.CIV_TRAIN_WORKER));
    assert.ok(completeWorkforceTraining(sim, state, training[0]));
    assert.equal(completeWorkforceTraining(sim, state, training[1]), false);
    assert.equal(sim.role[first], ROLE.WORKER);
    assert.equal(sim.role[second], ROLE.CIVILIAN);
    assert.equal(storage().wood, 0);
    assert.equal(state.factions[factionId].money, before - 15);

    storage().wood = 1;
    sim.warMask[f] = 1 << sim.factionIdxById.get('faction_2');
    assert.equal(canTrainWorkforceAt(state, factionId, hub, TASK.WORKER_TRAIN_PIONEER), false);
    assert.equal(equipCivilianMilitia(sim, state, order(recruit, TASK.CIV_ENLIST_MILITIA)), false);
    assert.equal(sim.role[recruit], ROLE.CIVILIAN);
    storage().infantry_equipment = 1;
    assert.equal(completeWorkforceTraining(sim, state, order(first, TASK.WORKER_TRAIN_PIONEER)), false);
    assert.equal(sim.role[first], ROLE.WORKER);
    assert.equal(storage().infantry_equipment, 1);
    assert.equal(state.factions[factionId].money, before - 15);
    state.factions[factionId].industryResearchIds.push('prim_unit_pioneer');
    assert.ok(completeWorkforceTraining(sim, state, order(first, TASK.WORKER_TRAIN_PIONEER)));
    assert.equal(sim.role[first], ROLE.PIONEER);
    assert.equal(storage().infantry_equipment, 0);
    assert.equal(storage().wood, 0);
    assert.equal(equipCivilianMilitia(sim, state, order(recruit, TASK.CIV_ENLIST_MILITIA)), false);
    assert.equal(state.factions[factionId].money, before - 75);
});

test('仓库门前预判点落在墙内时，步行路线仍能绕开前方建筑到达库门', t => {
    const { state } = opening(t, 'HARBOR-04');
    const index = getSiteNavigation(state);
    const origin = [0.8111346364, 0.0880084932];
    const door = [0.7973570048, 0.1011422049];
    const radius = 0.35 / 16;
    const holder = {};
    const guide = getSiteRouteGuide(index, holder, ...origin, ...door, radius, 0);
    assert.ok(guide && planeDistanceMetres(origin, guide) > 0.5);
    const { route } = holder.siteRoute;
    assert.deepEqual(route.at(-1), door);
    for (let i = 1; i < route.length; i++) {
        assert.equal(firstSiteAlongRoute(index, ...route[i - 1], ...route[i], radius), null);
    }
});
