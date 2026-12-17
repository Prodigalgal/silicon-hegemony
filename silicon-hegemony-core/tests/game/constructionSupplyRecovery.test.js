import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { availableSettlementFreight } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { WORK_MATERIAL_UNITS } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { queueOrApplyMutation, flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { stepHarvestDelivery } from '../../src/game/battlefield/society/harvestDelivery.js';
import { packHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { stepUnitBlackboardDecay } from '../../src/game/battlefield/simulation/battlefieldTargeting.js';
import { CIVILIAN_JOB_STATUSES, CIVILIAN_JOB_TYPES, createCivilianJob, indexCivilianJobs } from '../../src/game/totalWarSandboxSchema.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';

const FACTION = 'faction_1';
const SOURCE = 'sector_001';
const DEST = 'sector_002';
const city = (state, region) => state.worldSites.byId[`site:city:${region}`];
const settlement = (state, region) => state.totalWarSandbox.settlements.byId[`settlement:${region}`];
const materials = (state, region) => settlement(state, region).storage.industrial_materials;

function createGame(t) {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'bf_construction_supply_scenario';
    const state = engine.initializeState(raw);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastSocietyConvertSec = 600;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i] && [BATTLEFIELD_ROLES.WORKER, BATTLEFIELD_ROLES.PIONEER].includes(sim.role[i])) sim.killUnit(i, -1);
    }
    return { engine, state, sim };
}

function buildWorksite(state, region) {
    const center = city(state, region);
    const result = constructWorldSiteAtPoint(state, {
        factionId: FACTION, kind: 'barracks', planeX: center.planeX + 0.022, planeY: center.planeY,
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.site.regionId, region);
    return result.site;
}

test('缺料工地等到实体车队入库，工人领料读档后继续施工并只扣一次', (t) => {
    const { engine, state, sim } = createGame(t);
    for (const id of state.totalWarSandbox.settlements.byFactionId[FACTION]) {
        const stock = state.totalWarSandbox.settlements.byId[id];
        stock.storage.industrial_materials = stock.territoryId === SOURCE ? 100 : 0;
    }
    const site = buildWorksite(state, DEST);
    const progress = site.buildProgress;
    const center = city(state, DEST);
    const worker = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.WORKER, x: center.planeX - 0.007, y: center.planeY,
        campaignMap: state.campaignMap,
    });
    assert.ok(worker >= 0);
    assert.equal(queueTransportVehicleBuild(sim, state, FACTION, 'road', { immediate: true, chargeCost: false }).ok, true);
    let current = engine.advanceSimulation(state, 250);
    assert.equal(sim.workMaterialOrdersByUnit.get(worker)?.stage, 'waiting');
    const waiting = sim.getUnitDetailSnapshot(worker, current).workMaterialOrder;
    assert.equal(waiting?.status, 'waiting');
    assert.equal(waiting.siteId, site.id);
    const ownReport = buildMcpFactionSnapshot(current, FACTION).board.pixelSandbox;
    assert.deepEqual(ownReport.society.workMaterials.orders, [waiting]);
    const rivalReport = buildMcpFactionSnapshot(current, 'faction_2').board.pixelSandbox;
    assert.equal(rivalReport.society.workMaterials, null);
    assert.equal(current.worldSites.byId[site.id].buildProgress, progress);

    let convoy;
    let arrived;
    for (let i = 0; i < 420 && !arrived; i += 1) {
        current = engine.advanceSimulation(current, 250);
        convoy ??= sim.convoys.find((row) => row.shipment?.targetTerritory === DEST && row.shipment.cargo.industrial_materials);
        arrived = sim.settlementShipmentHistory[FACTION]?.find((row) => row.convoyId === convoy?.id);
        assert.equal(current.worldSites.byId[site.id].buildProgress, progress);
        if (!arrived) assert.equal(materials(current, DEST), 0);
    }
    assert.equal(arrived?.status, 'delivered');
    assert.equal(arrived.originTerritory, SOURCE);
    const delivered = arrived.deliveredCargo.industrial_materials;
    assert.equal(delivered, WORK_MATERIAL_UNITS * site.materialsRequired);
    assert.equal(materials(current, SOURCE), 100 - delivered);

    for (let i = 0; i < 60 && sim.workMaterialOrdersByUnit.get(worker)?.stage !== 'loaded'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    const order = sim.workMaterialOrdersByUnit.get(worker);
    assert.equal(order?.stage, 'loaded');
    assert.equal(sim.carryKind[worker], CARRY_KINDS.MATERIALS);
    assert.equal(materials(current, DEST), delivered - WORK_MATERIAL_UNITS);
    const saved = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    const loaded = gameReducer(undefined, gameLoadedFromSave(saved));
    current = gameReducer(loaded, setPaused(false)).game;
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    const restored = getBattlefieldSimulation(current.battlefieldSessionId);
    assert.equal(restored.workMaterialOrdersByUnit.get(worker)?.id, order.id);
    assert.equal(restored.unitUid[worker], order.unitUid);
    assert.equal(materials(current, DEST), delivered - WORK_MATERIAL_UNITS);

    const phases = new Set();
    for (let i = 0; i < 520 && !current.worldSites.byId[site.id].materialsStockUsed; i += 1) {
        current = engine.advanceSimulation(current, 250);
        const load = restored.workMaterialOrdersByUnit.get(worker);
        if (load?.siteDrop) {
            const info = restored.getUnitDetailSnapshot(worker, current);
            assert.equal(info.workMaterialOrder.direction, 'site');
            phases.add(info.workMaterialOrder.phase);
            assert.equal(info.carryKind, CARRY_KINDS.MATERIALS);
            assert.equal(restored.constructionBoxes.has(order.id), false);
        }
    }
    assert.ok(phases.has('placing') && phases.has('unpacking'));
    assert.equal(current.worldSites.byId[site.id].materialsStockUsed, WORK_MATERIAL_UNITS);
    assert.equal(restored.carryKind[worker], CARRY_KINDS.NONE);
    assert.equal(restored.constructionBoxes.get(order.id)?.siteId, site.id);
    const acceptedAt = current.worldSites.byId[site.id].buildProgress;
    assert.ok(restored.getUnitDetailSnapshot(worker, current).preparingTool);
    current = engine.advanceSimulation(current, 250);
    assert.equal(current.worldSites.byId[site.id].buildProgress, acceptedAt);
    for (let i = 0; i < 2250 && current.worldSites.byId[site.id].status !== 'operational'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(current.worldSites.byId[site.id].status, 'operational');
    assert.equal(current.worldSites.byId[site.id].materialsStockUsed, WORK_MATERIAL_UNITS * site.materialsRequired);
    current = engine.advanceSimulation(current, 250);
    assert.ok([...restored.constructionBoxes.values()].every(box => box.siteId !== site.id));
});

test('工人尚未取货时损失，原仓收到已预留那一箱的退回', (t) => {
    const { engine, state, sim } = createGame(t);
    const site = buildWorksite(state, DEST);
    const center = city(state, DEST);
    const worker = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.WORKER, x: center.planeX - 0.032,
        y: center.planeY + 0.015, campaignMap: state.campaignMap,
    });
    const before = Object.fromEntries(state.totalWarSandbox.settlements.byFactionId[FACTION].map((id) => {
        const s = state.totalWarSandbox.settlements.byId[id];
        return [s.territoryId, s.storage.industrial_materials];
    }));
    const reserved = engine.advanceSimulation(state, 250);
    const order = sim.workMaterialOrdersByUnit.get(worker);
    assert.equal(order?.stage, 'reserved');
    assert.equal(order.targetSiteId, site.id);
    assert.equal(materials(reserved, order.territoryId), before[order.territoryId] - WORK_MATERIAL_UNITS);
    sim.killUnit(worker, -1);
    const current = engine.advanceSimulation(reserved, 250);
    assert.equal(materials(current, order.territoryId), before[order.territoryId]);
    assert.equal(sim.workMaterialOrdersByUnit.has(worker), false);
    assert.equal(current.worldSites.byId[site.id].buildProgress, site.buildProgress);
});

for (const [demand, expectedRations, reason] of [
    [null, 12, 'food_stock_forecast'], [6, 12, 'civic_prepared_food_relief'], [8, 16, 'civic_prepared_food_relief'],
]) {
test(`城市同时缺粮和缺料时优先送粮：需求 ${demand ?? '未生成经济摘要'}，补给 ${expectedRations}`, (t) => {
    const { engine, state, sim } = createGame(t);
    for (const id of state.totalWarSandbox.settlements.byFactionId[FACTION]) {
        const stock = state.totalWarSandbox.settlements.byId[id];
        stock.storage.industrial_materials = stock.territoryId === SOURCE ? 100 : 0;
    }
    const site = buildWorksite(state, DEST);
    const pioneer = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.PIONEER, x: site.planeX - 0.004, y: site.planeY,
        campaignMap: state.campaignMap,
    });
    let current = state;
    for (let i = 0; i < 85 && !sim.onSiteMaterialNeeds.has(site.id); i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    const need = sim.onSiteMaterialNeeds.get(site.id);
    assert.equal(need?.unitUid, sim.unitUid[pioneer]);
    assert.equal(current.worldSites.byId[site.id].buildProgress, site.buildProgress);
    const report = buildMcpFactionSnapshot(current, FACTION).board.pixelSandbox;
    assert.equal(report.society.workMaterials.onSiteNeeds[0].siteId, site.id);
    assert.equal(sim.workMaterialOrdersByUnit.size, 0);

    // Relief supplies two cycles, not a full truck by default. Control the
    // live demand and local mill inputs to test both legal road load sizes.
    for (const id of current.totalWarSandbox.settlements.byFactionId[FACTION]) {
        const town = current.totalWarSandbox.settlements.byId[id];
        town.storage.food = town.territoryId === SOURCE ? 100 : 24;
    }
    const destination = settlement(current, DEST);
    destination.storage.food = destination.storage.grain = 0;
    const townEconomy = current.totalWarSandbox.economy.bySettlementId;
    if (demand == null) delete townEconomy[destination.id];
    else townEconomy[destination.id] = { ...townEconomy[destination.id], demand: { food: demand } };
    const donor = settlement(current, SOURCE);
    const protectedFood = donor.storage.food - availableSettlementFreight(current, donor, 'food');
    assert.ok(protectedFood >= 24);
    assert.equal(queueTransportVehicleBuild(sim, current, FACTION, 'road', { count: 2, immediate: true, chargeCost: false }).ok, true);
    const dispatched = new Map();
    let firstFoodAccepted = false;
    for (let i = 0; i < 950 && current.worldSites.byId[site.id].status !== 'operational'; i += 1) {
        current = engine.advanceSimulation(current, 250);
        for (const convoy of sim.convoys) {
            if (convoy.shipment?.targetTerritory !== DEST) continue;
            if (!firstFoodAccepted && convoy.shipment.cargo.food > 0) {
                firstFoodAccepted = true;
                assert.equal(settlement(current, SOURCE).storage.food, 100 - expectedRations);
                assert.equal(settlement(current, DEST).storage.food, 0, 'manifest is not inventory');
            }
            dispatched.set(convoy.id, { ...convoy.shipment, cargo: { ...convoy.shipment.cargo } });
        }
    }
    const required = WORK_MATERIAL_UNITS * site.materialsRequired;
    const [foodOrder, materialOrder] = [...dispatched.values()];
    assert.equal(foodOrder.dispatchReason, reason);
    assert.equal(foodOrder.originTerritory, SOURCE);
    assert.deepEqual([foodOrder.cargo, materialOrder.cargo], [{ food: expectedRations }, { industrial_materials: required }]);
    const deliveries = sim.settlementShipmentHistory[FACTION]?.filter((entry) => entry.targetTerritory === DEST);
    const rationReceipts = deliveries.filter(entry => entry.deliveredCargo.food > 0);
    assert.deepEqual(rationReceipts.map(entry => entry.deliveredCargo.food), [expectedRations]);
    const settled = new Set(deliveries.map(entry => entry.convoyId));
    const stillOnTrucks = sim.convoys.filter(c => !settled.has(c.id) && c.shipment?.originTerritory === SOURCE)
        .reduce((total, c) => total + (c.shipment.cargo.food ?? 0), 0);
    // A measured route may book another delivery before the worksite finishes.
    // Account for those real manifests without crediting stock before delivery.
    assert.equal(settlement(current, SOURCE).storage.food + settlement(current, DEST).storage.food + stillOnTrucks, 100);
    assert.ok(settlement(current, SOURCE).storage.food >= protectedFood);
    const delivery = deliveries.find((entry) => entry.deliveredCargo.industrial_materials > 0);
    assert.deepEqual(delivery?.deliveredCargo, { industrial_materials: required });
    assert.equal(current.worldSites.byId[site.id].status, 'operational');
    const used = current.worldSites.byId[site.id].materialsStockUsed;
    assert.ok(used >= WORK_MATERIAL_UNITS);
    assert.equal(materials(current, DEST) + used, delivery.deliveredCargo.industrial_materials);
    assert.equal(sim.onSiteMaterialNeeds.has(site.id), false);
});
}

test('交粮延迟结算时重验位置、仓容、归属和人员身份，粮食与收入只结算一次', t => {
    const { sim, state } = createGame(t);
    const site = city(state, DEST);
    const store = settlement(state, DEST).storage;
    const shape = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 3 });
    const [x, y] = getSiteFootprintWorkPoint(shape, Math.PI, metresToWorld(0.82));
    const i = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.CIVILIAN, x, y, exactPosition: true });
    const normal = {};
    siteFootprintDistance(shape, x, y, normal);
    sim.yaw[i] = Math.atan2(-normal.x, -normal.y);
    sim.taskTargetSiteId[i] = site.id;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    const money = state.factions[FACTION].money;
    const enqueue = (uid = sim.unitUid[i]) => {
        sim.taskState[i] = SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST;
        sim.taskTimer[i] = 0;
        queueOrApplyMutation(sim, state, { type: 'harvest_delivery', siteId: site.id, factionId: FACTION,
            unitIndex: i, unitUid: uid, food: 14, money: 10 }, true);
    };
    for (const reason of ['moved', 'moving', 'full', 'captured', 'reused']) {
        sim.x[i] = x;
        sim.vx[i] = 0;
        site.ownerFactionId = FACTION;
        store.food = 0;
        enqueue(sim.unitUid[i] + Number(reason === 'reused'));
        if (reason === 'moved') sim.x[i] += 0.02;
        if (reason === 'moving') sim.vx[i] = 0.003;
        if (reason === 'captured') site.ownerFactionId = 'faction_2';
        if (reason === 'full') store.food = 1e6;
        const food = store.food;
        flushPendingSocietyMutations(sim, state);
        assert.equal(settlement(state, DEST).storage.food, food, reason);
        assert.equal(sim.carryKind[i], CARRY_KINDS.GRAIN, reason);
        assert.equal(state.factions[FACTION].money, money, reason);
    }
    enqueue();
    enqueue();
    flushPendingSocietyMutations(sim, state);
    assert.equal(settlement(state, DEST).storage.food, 14);
    assert.equal(state.factions[FACTION].money, money + 10);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
});

test('原粮满仓、延迟重复提交和同人新批次均按实际在途货物结算', t => {
    const { sim, state } = createGame(t);
    const site = city(state, DEST);
    const shape = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 3 });
    const [x, y] = getSiteFootprintWorkPoint(shape, Math.PI, metresToWorld(0.82));
    const i = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.CIVILIAN, x, y, exactPosition: true });
    const normal = {};
    siteFootprintDistance(shape, x, y, normal);
    sim.yaw[i] = Math.atan2(-normal.x, -normal.y);
    const storage = () => settlement(state, DEST).storage;
    const initialFood = storage().food;
    const cash = () => state.factions[FACTION].money;
    const initialMoney = cash();
    const unit = { i, fid: FACTION, spec: { harvestMult: 1 } };
    const farm = { id: 'field', regionId: DEST };
    const first = packHarvest(sim, unit, farm, { yield: 14 });
    const enqueue = load => {
        sim.taskTargetSiteId[i] = site.id;
        sim.taskState[i] = SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST;
        sim.taskTimer[i] = 0;
        queueOrApplyMutation(sim, state, { type: 'harvest_delivery', siteId: site.id, factionId: FACTION,
            unitIndex: i, unitUid: sim.unitUid[i], harvestId: load.id, food: 999, money: 999 }, true);
    };
    enqueue(first);
    storage().grain = 1e6;
    flushPendingSocietyMutations(sim, state);
    assert.equal(storage().grain, 1e6);
    assert.equal(cash(), initialMoney);
    assert.equal(sim.harvestLoads.get(i), first);
    storage().grain = 0;
    enqueue(first);
    enqueue(first);
    flushPendingSocietyMutations(sim, state);
    assert.equal(storage().grain, 14);
    const next = packHarvest(sim, unit, farm, { yield: 19 });
    enqueue(first);
    flushPendingSocietyMutations(sim, state);
    assert.equal(storage().grain, 14);
    assert.equal(sim.harvestLoads.get(i), next);
    enqueue(next);
    flushPendingSocietyMutations(sim, state);
    assert.equal(storage().food, initialFood);
    assert.equal(storage().grain, 33);
    assert.equal(sim.societyStats[FACTION].grainStored, 33);
    assert.equal(cash(), initialMoney + first.money + next.money);
});

test('平民过度紧张时暂缓交粮，恢复后完成整段卸货才入库', t => {
    const { sim, state } = createGame(t);
    const site = city(state, DEST);
    settlement(state, DEST).storage.food = 0;
    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 3 });
    const [x, y] = getSiteFootprintWorkPoint(footprint, Math.PI, metresToWorld(0.82));
    const i = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.CIVILIAN, x, y, exactPosition: true });
    const normal = {};
    siteFootprintDistance(footprint, x, y, normal);
    sim.yaw[i] = Math.atan2(-normal.x, -normal.y);
    sim.tension[i] = 1;
    sim._nextRand = () => 0;
    sim.aliveIndices[0] = i;
    sim.aliveListLen = 1;
    sim.taskTargetSiteId[i] = site.id;
    sim.taskState[i] = SOCIETY_TASK_STATES.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    const frame = { sim, state, dt: 0.05, isCellPassable: () => true };
    const unit = { i, fid: FACTION, spec: { harvestMult: 1 }, operationalSites: [] };
    let unloadingTicks = 0;
    for (let tick = 0; tick < 45; tick++) {
        stepUnitBlackboardDecay(sim, 0.05);
        const delivery = stepHarvestDelivery(frame, unit, metresToWorld(0.28));
        if (tick < 15) assert.equal(sim.taskState[i], SOCIETY_TASK_STATES.CIV_HAUL_HARVEST);
        if (sim.taskState[i] === SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST) unloadingTicks++;
        assert.equal(sim.carryKind[i], CARRY_KINDS.GRAIN);
        assert.equal(settlement(state, DEST).storage.food, 0);
        if (delivery) {
            queueOrApplyMutation(sim, state, delivery, false);
            break;
        }
    }
    assert.equal(unloadingTicks, 21);
    assert.equal(settlement(state, DEST).storage.food, 14);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
});

test('像素沙盘以实际送粮结算，旧省域产粮工单读入后退出', (t) => {
    const { engine, state, sim } = createGame(t);
    const storage = settlement(state, DEST).storage;
    storage.food = 0;
    const oldJob = createCivilianJob({
        id: 'civilian_job_legacy',
        factionId: FACTION, territoryId: DEST, settlementId: settlement(state, DEST).id,
        type: CIVILIAN_JOB_TYPES.GATHER_FOOD, status: CIVILIAN_JOB_STATUSES.RUNNING, durationMs: 1,
    });
    state.totalWarSandbox.civilianJobs = indexCivilianJobs([oldJob]);
    let current = engine.advanceSimulation(state, 250);
    assert.equal(current.totalWarSandbox.civilianJobs.byId[oldJob.id].status, CIVILIAN_JOB_STATUSES.FAILED);
    assert.equal(settlement(current, DEST).storage.food, 0);

    const dropSite = city(current, DEST);
    const wall = getSiteFootprint(dropSite, { campaignMap: current.campaignMap, eraIndex: 3 });
    const [x, y] = getSiteFootprintWorkPoint(wall, Math.PI, metresToWorld(10));
    const farmer = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.CIVILIAN, x, y, exactPosition: true, campaignMap: state.campaignMap,
    });
    sim.taskState[farmer] = SOCIETY_TASK_STATES.CIV_HAUL_HARVEST;
    sim.taskTargetSiteId[farmer] = dropSite.id;
    sim.carryKind[farmer] = CARRY_KINDS.GRAIN;
    sim.goalX[farmer] = sim.x[farmer];
    sim.goalY[farmer] = sim.y[farmer];
    const statsBefore = sim.societyStats[FACTION]?.harvestsDelivered ?? 0;
    const originFood = settlement(current, SOURCE).storage.food;
    sim.taskTimer[farmer] = 1.5; // Old saves can contain a fully elapsed queue timer.
    for (let tick = 0; tick < 8; tick++) current = engine.advanceSimulation(current, 250);
    assert.ok(siteFootprintDistance(wall, sim.x[farmer], sim.y[farmer]) > metresToWorld(5));
    assert.equal(settlement(current, DEST).storage.food, 0);
    assert.equal(sim.carryKind[farmer], CARRY_KINDS.GRAIN);
    assert.equal(sim.societyStats[FACTION]?.harvestsDelivered ?? 0, statsBefore);
    for (let tick = 0; tick < 120 && sim.taskState[farmer] !== SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST; tick++) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(sim.taskState[farmer], SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST);
    assert.ok(siteFootprintDistance(wall, sim.x[farmer], sim.y[farmer]) <= metresToWorld(0.92));
    assert.equal(settlement(current, DEST).storage.food, 0);
    for (let tick = 0; tick < 6 && sim.carryKind[farmer] === CARRY_KINDS.GRAIN; tick++) current = engine.advanceSimulation(current, 250);
    const foodAfterHarvest = settlement(current, DEST).storage.food;
    assert.ok(foodAfterHarvest >= 14);
    assert.equal(sim.societyStats[FACTION].harvestsDelivered, statsBefore + 1);
    assert.equal(settlement(current, SOURCE).storage.food, originFood);
    current = engine.advanceSimulation(current, 250);
    assert.equal(settlement(current, DEST).storage.food, foodAfterHarvest);
    assert.equal(Object.keys(current.totalWarSandbox.civilianJobs.byId).length, 1);
});
