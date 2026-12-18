import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { getUnitDetailSnapshot } from '../../src/game/battlefield/simulation/battlefieldInspection.js';
import { stepReceivingBays } from '../../src/game/battlefield/society/warehouseBays.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { stepHarvestDelivery } from '../../src/game/battlefield/society/harvestDelivery.js';
import { packHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { stepWorkerMaterialPickup, stepInterruptedWorkerMaterials } from '../../src/game/battlefield/society/workerMaterialMovement.js';
import { MATERIALS, WORK_MATERIAL_UNITS, startWorkerMaterialOrder, releaseWorkerMaterialOrder } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { canStoreShipmentCargo, creditSettlementCargo, getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { queueOrApplyMutation, flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { workerAtFace } from '../../src/game/battlefield/society/workerSiteContact.js';
import { getReceivingBays, getReceivingPose, RECEIVED_SEC, CLOSED_SEC } from '../../src/game/sovereignty/receivingBays.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, makeRectangularFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { advanceEconomySimulation, resolveSettlementStorageCap, settleStoredResource } from '../../src/game/economyResourceSystem.js';
import { createSettlement } from '../../src/game/sandboxSchema/sandboxRecords.js';
import { buildFactionResourceLedger, buildSettlementResourceLedger } from '../../src/game/sovereignty/resourceLedger.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../src/game/physicalScale.js';

const fid = 'faction_1';
const dt = 0.05;
function fixture(kind = 'granary') {
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'bf_bay_checks';
    const state = new RealtimeSimulationEngine().initializeState(raw);
    disposeBattlefieldSimulation(raw.battlefieldSessionId);
    const sim = new BattlefieldSimulation({ seed: 17, capacity: 32 });
    const site = { ...state.worldSites.byId['site:city:sector_002'], id: 'store', modelYaw: 0.38, kind };
    state.worldSites = { byId: { store: site } };
    const stock = () => state.totalWarSandbox.settlements.byId['settlement:sector_002'].storage;
    const frame = { sim, dt, state, sitesById: state.worldSites.byId, isCellPassable: () => true, terrainCost: [1], RW: 1, RH: 1 };
    const bay = getReceivingBays(site, state.campaignMap, 3)[0];
    const spawn = (point = bay.stand) => {
        const i = sim.spawnUnit({ role: R.CIVILIAN, factionId: fid, x: point[0], y: point[1], exactPosition: true, eraIndex: 3 });
        const unit = { i, fid, spec: getEraRoleSpec(R.CIVILIAN, 3), operationalSites: [site] };
        packHarvest(sim, unit, { id: 'field', regionId: site.regionId }, { yield: 14 });
        sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
        sim.taskTargetSiteId[i] = site.id;
        sim.yaw[i] = (bay?.yaw ?? 0) + Math.PI;
        return unit;
    };
    const step = (...people) => {
        const active = frame.sim;
        active.simTimeSec += dt;
        active.stepCount++;
        stepReceivingBays(active, state, dt);
        return people.map(u => stepHarvestDelivery(frame, u, u.spec.worldRadius)).find(Boolean);
    };
    return { sim, state, frame, bay, spawn, site, stock, step };
}

test('所有时代的收货口随仓库旋转和扩建，落点与实体外墙接触，旧门不会驱动新门', () => {
    for (const kind of ['granary', 'material_warehouse']) {
        const site = { id: 'gate', kind, planeX: 0.43, planeY: 0.68, modelYaw: 2.51 };
        for (let era = 0; era <= 4; era++) {
            let prev;
            for (let size = 0; size < 4; size++) {
                site.modelExpansion = size;
                const bays = getReceivingBays(site, null, era);
                assert.equal(bays.length, kind === 'granary' ? 6 : 2);
                const shape = getSiteFootprint(site, { eraIndex: era });
                for (const b of bays) {
                    assert.ok(workerAtFace(shape, ...b.stand, b.yaw + Math.PI));
                    assert.ok(!workerAtFace(shape, ...b.stand, b.yaw));
                    if (prev) assert.equal(getReceivingPose(b, { bay: prev[b.index], elapsed: 1 }).open, 0);
                }
                prev = bays;
            }
        }
    }
});

test('侧墙和旧存档卸粮标记都不能触发远程交粮，必须走到窗口并转身', () => {
    const { sim, state, site, step, spawn } = fixture('material_warehouse');
    const shape = getSiteFootprint(site, { eraIndex: 3 });
    const side = getSiteFootprintWorkPoint(shape, -site.modelYaw, metresToWorld(0.82));
    const u = spawn(side);
    sim.taskState[u.i] = TASK.CIV_UNLOAD_HARVEST;
    sim.taskTimer[u.i] = 0;
    const old = captureBattlefieldSnapshot(sim);
    delete old.state.maps.receivingBays;
    hydrateBattlefieldSnapshot(sim, old);
    const load = sim.harvestLoads.get(u.i);
    assert.ok(!step(u));
    assert.equal(sim.taskState[u.i], TASK.CIV_HAUL_HARVEST);
    assert.equal(sim.receivingBays.size, 0);
    const bay = getReceivingBays(site, state.campaignMap)[load.approach.index];
    [sim.x[u.i], sim.y[u.i]] = bay.stand;
    sim.yaw[u.i] = bay.yaw;
    assert.ok(!step(u));
    assert.equal(sim.receivingBays.size, 0);
    for (let n = 0; n < 25 && !sim.receivingBays.size; n++) step(u);
    assert.equal(sim.receivingBays.get(bay.key)?.phase, 'opening');
});

test('存读档保留放箱进度，入仓前不入账，延迟写入和重复回执只收一次', () => {
    const { sim, state, frame, bay, spawn, stock, step } = fixture();
    const u = spawn();
    const amount = sim.harvestLoads.get(u.i).amount;
    const food = stock().food;
    const phases = new Set();
    const ticks = Math.round(RECEIVED_SEC / dt);
    for (let n = 1; n <= ticks; n++) {
        const delivery = step(u);
        const hud = getUnitDetailSnapshot(frame.sim, u.i, state).harvest;
        assert.equal(hud.bayNumber, 1);
        phases.add(hud.phase);
        assert.equal(stock().grain, 0);
        assert.equal(Boolean(delivery), n === ticks);
        if (n === 24) {
            frame.sim = new BattlefieldSimulation({ seed: 55, capacity: sim.capacity });
            hydrateBattlefieldSnapshot(frame.sim, captureBattlefieldSnapshot(sim));
        }
        if (delivery) {
            assert.equal(delivery.bayKey, bay.key);
            assert.equal(getReceivingPose(bay, frame.sim.receivingBays.get(bay.key)).intake, 1);
            queueOrApplyMutation(frame.sim, state, delivery, true);
            queueOrApplyMutation(frame.sim, state, delivery, true);
        }
    }
    assert.deepEqual([...phases], ['opening', 'placing', 'intake']);
    const resumed = frame.sim;
    assert.ok(!step(u));
    assert.equal(stock().grain, 0);
    flushPendingSocietyMutations(resumed, state);
    assert.equal(stock().grain, amount);
    assert.equal(stock().food, food);
    assert.equal(resumed.societyStats[fid].harvestsDelivered, 1);
    assert.equal(resumed.harvestLoads.size, 0);
    assert.equal(resumed.receivingBays.get(bay.key).phase, 'closing');
    assert.equal(resumed.carryKind[u.i], CARRY_KINDS.NONE);
    for (let n = 0; n < Math.round((CLOSED_SEC - RECEIVED_SEC) / dt); n++) step();
    assert.equal(resumed.receivingBays.size, 0);
});

test('实收原粮按结算周期报告，旧库存的自然损耗与超容损失分列，不拿实时库存重复推算', () => {
    const { sim, state, spawn, stock, step } = fixture();
    const townId = 'settlement:sector_002';
    const getTown = () => state.totalWarSandbox.settlements.byId[townId];
    const territory = state.territories[getTown().territoryId];
    const cap = resolveSettlementStorageCap('grain', getTown(), territory);
    const delivered = [];
    for (let n = 0; n < 2; n++) {
        const u = spawn();
        let delivery;
        for (let k = 0; k < 65 && !delivery; k++) delivery = step(u);
        assert.ok(delivery);
        delivered.push(sim.harvestLoads.get(u.i).amount);
        queueOrApplyMutation(sim, state, delivery, false);
        for (let k = 0; k < 10; k++) step();
    }
    const received = delivered[0] + delivered[1];
    assert.equal(stock().grain, received);
    assert.equal(createSettlement(getTown()).harvestReceipts.grain, received);
    stock().grain += cap + 20;
    advanceEconomySimulation(state, { nowMs: 10000 });
    const summary = state.totalWarSandbox.economy.bySettlementId[townId];
    assert.equal(summary.stockpileBefore.grain, cap + 20 + received);
    assert.equal(summary.production.grain, 0);
    assert.equal(getTown().harvestReceipts, undefined);
    const { decay, overflow } = summary.storageLosses.grain;
    assert.ok(decay > 0 && overflow > 0);
    assert.equal(stock().grain, cap);
    assert.ok(Math.abs(summary.stockpileBefore.grain - summary.consumed.grain - decay - overflow - cap) < 1e-6);
    stock().grain = 0;
    const row = buildSettlementResourceLedger(state, getTown(), territory).rows.grain;
    assert.equal(row.stockpile, 0);
    assert.equal(row.productionSources.find(s => s.key === 'harvest').amount, received);
    assert.equal(row.consumptionSinks.find(s => s.key === 'decay').amount, decay);
    assert.equal(row.consumptionSinks.find(s => s.key === 'overflow').amount, overflow);
    const aggregate = buildFactionResourceLedger(state, fid).byResource.grain;
    assert.equal(aggregate.harvestReceived, received);
    assert.equal(aggregate.decay, decay);
    assert.equal(aggregate.overflow, overflow);
    advanceEconomySimulation(state, { nowMs: 20000 });
    const next = buildSettlementResourceLedger(state, getTown(), territory).rows.grain;
    assert.equal(next.harvestReceived + next.decay + next.overflow, 0);
    assert.deepEqual(settleStoredResource('grain', 336, 480), { after: 336, decay: 0, overflow: 0 });
    assert.deepEqual(settleStoredResource('grain', 352, 480), { after: 351.76, decay: 0.24, overflow: 0 });
});

test('仅开放一个窗口时按到达顺序等候，逃离或死亡及时让出，下一人真正贴近后才交货', () => {
    const { sim, state, frame, spawn, site, bay, stock, step } = fixture();
    const closed = getReceivingBays(site, state.campaignMap).slice(1);
    frame.isCellPassable = (x, y) => !closed.some(b => x === b.stand[0] && y === b.stand[1]);
    const first = spawn();
    const second = spawn([bay.stand[0] + Math.sin(bay.yaw) * metresToWorld(1.08) / W,
        bay.stand[1] + Math.cos(bay.yaw) * metresToWorld(1.08) / H]);
    for (let n = 0; n < 22; n++) step(first, second);
    const hud = getUnitDetailSnapshot(sim, second.i, state).harvest;
    assert.equal(hud.phase, 'waiting');
    assert.equal(hud.ahead, 1);
    assert.equal(sim.receivingBays.size, 1);
    sim.taskState[first.i] = TASK.CIV_FLEE_REFUGE;
    step(second);
    assert.equal(sim.receivingBays.get(bay.key).phase, 'closing');
    assert.ok(!sim.harvestLoads.get(first.i).bayKey);
    assert.equal(sim.taskState[first.i], TASK.CIV_FLEE_REFUGE);
    for (let n = 0; n < 95 && !sim.harvestLoads.get(second.i).bayKey; n++) step(second);
    assert.equal(sim.receivingBays.get(bay.key)?.worker, second.i);
    sim.killUnit(second.i, -1);
    assert.equal(sim.receivingBays.get(bay.key).phase, 'closing');
    for (let n = 0; n < 10; n++) step();
    assert.equal(sim.receivingBays.size, 0);
    assert.equal(stock().grain, 0);
});

function workerFixture(kind) {
    const setup = fixture(kind);
    const { sim, site, bay, frame, stock } = setup;
    stock()[MATERIALS] = 60;
    const target = { id: 'repair', regionId: site.regionId, planeX: site.planeX, planeY: site.planeY + 0.005,
        kind: 'barracks', status: 'constructing', ownerFactionId: fid };
    const [x, y] = bay?.stand ?? getSiteFootprintWorkPoint(getSiteFootprint(site), 0, metresToWorld(0.82));
    const i = sim.spawnUnit({ role: R.WORKER, factionId: fid, x, y, exactPosition: true, eraIndex: 3 });
    sim.taskTargetSiteId[i] = target.id;
    sim.taskState[i] = TASK.WORKER_FETCH_MAT;
    sim.yaw[i] = bay ? bay.yaw + Math.PI : 0;
    frame.computeWorkPointForTarget = () => [target.planeX, target.planeY];
    frame.computePerimeterWorkPoint = () => [x, y];
    const spec = getEraRoleSpec(R.WORKER, 3);
    const tick = (returning = false) => {
        setup.step();
        const unit = { i, fid, spec, ux: sim.x[i], uy: sim.y[i], operationalSites: [site] };
        if (returning) stepInterruptedWorkerMaterials(frame, unit, null, spec.worldRadius);
        else stepWorkerMaterialPickup(frame, unit, target, spec.worldRadius);
        return sim.workMaterialOrdersByUnit.get(i);
    };
    return { ...setup, tick, i, x, y };
}

test('待取的建材占用原仓仓位，存档后取消不会吞掉材料或重复退款', () => {
    const { sim, state, site, frame, stock, tick, i } = workerFixture('material_warehouse');
    const source = () => getSettlementCargoEndpoint(state, site.regionId);
    const { settlement, territory } = source();
    const cap = resolveSettlementStorageCap(MATERIALS, settlement, territory);
    stock()[MATERIALS] = cap - 1;
    const order = tick();
    assert.equal(order.stage, 'reserved');
    const town = createSettlement(source().settlement);
    state.totalWarSandbox.settlements.byId[town.id] = town;
    hydrateBattlefieldSnapshot(sim, captureBattlefieldSnapshot(sim));
    const row = buildSettlementResourceLedger(state, town, territory).rows[MATERIALS];
    assert.equal(row.reserved, 3);
    assert.equal(row.stockpile, cap - 4);
    assert.equal(row.fillRatio, (cap - 1) / cap);
    const cargo = { [MATERIALS]: 4 };
    assert.equal(canStoreShipmentCargo(source(), cargo), false);
    const incoming = creditSettlementCargo(state, source(), cargo);
    assert.deepEqual(incoming.creditedCargo, { [MATERIALS]: 1 });
    assert.deepEqual(incoming.remainder, { [MATERIALS]: 3 });
    frame.deferStateWrites = true;
    tick(true);
    sim.pendingSocietyMutations.push({ ...sim.pendingSocietyMutations[0] });
    flushPendingSocietyMutations(sim, state);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
    assert.equal(stock()[MATERIALS], cap);
    assert.equal(source().settlement.workReservations, undefined);
    assert.equal(sim.workMaterialOrdersByUnit.size, 0);
});

test('两名工人预留混合配方，各自只释放自己的木材和石料仓位', () => {
    const { sim, state, site, stock } = workerFixture('material_warehouse');
    const source = () => getSettlementCargoEndpoint(state, site.regionId);
    const held = () => buildFactionResourceLedger(state, fid).byResource;
    stock().wood = 10;
    stock().stone = 7;
    const orders = [2, 3].map((wood, n) => {
        const i = sim.spawnUnit({ role: R.WORKER, factionId: fid, x: site.planeX, y: site.planeY, eraIndex: 3 });
        const job = { id: 'job-' + n, constructionRecipe: { wood, stone: 1 } };
        sim.taskTargetSiteId[i] = job.id;
        const order = startWorkerMaterialOrder(sim, i, fid, job, { ...source(), site });
        queueOrApplyMutation(sim, state, { type: 'worker_material_reserve', unitIndex: i, orderId: order.id }, false);
        return order;
    });
    assert.deepEqual([stock().wood, stock().stone, held().wood.reserved, held().stone.reserved], [5, 5, 5, 2]);
    queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(orders[1]), false);
    assert.deepEqual([stock().wood, stock().stone, held().wood.reserved, held().stone.reserved], [8, 6, 2, 1]);
    queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(orders[0]), false);
    assert.deepEqual([stock().wood, stock().stone, held().wood.reserved, held().stone.reserved], [10, 7, 0, 0]);
    assert.equal(source().settlement.workReservations, undefined);
});

test('领料出库后才释放占用的仓位，延迟回执重复到达也只释放一次', () => {
    const { state, site, sim, frame, tick, stock } = workerFixture('material_warehouse');
    const source = () => getSettlementCargoEndpoint(state, site.regionId);
    const { settlement, territory } = source();
    const cap = resolveSettlementStorageCap(MATERIALS, settlement, territory);
    stock()[MATERIALS] = cap;
    const cargo = { [MATERIALS]: 3 };
    const order = tick();
    frame.deferStateWrites = true;
    for (let k = 0; k < 90 && order.stage === 'reserved'; k++) tick();
    assert.equal(order.stage, 'loaded');
    assert.equal(canStoreShipmentCargo(source(), cargo), false);
    const receipt = sim.pendingSocietyMutations[0];
    assert.equal(receipt.type, 'worker_material_picked_up');
    flushPendingSocietyMutations(sim, state);
    assert.equal(canStoreShipmentCargo(source(), cargo), true);
    queueOrApplyMutation(sim, state, receipt, false);
    assert.equal(stock()[MATERIALS], cap - 3);
    assert.equal(source().settlement.workReservations, undefined);
});

test('工人从物资仓库领料，反向伸板，取箱后才能上路。退料遇到临时满仓时整箱保留', () => {
    const { sim, state, stock, frame, tick, bay, i } = workerFixture('material_warehouse');
    const phases = new Set();
    for (let j = 1; j < Math.round(CLOSED_SEC / dt); j++) {
        const order = tick();
        assert.equal(order.stage, 'reserved');
        assert.equal(stock()[MATERIALS], 60 - WORK_MATERIAL_UNITS);
        assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
        const record = sim.receivingBays.get(bay.key);
        assert.equal(record.direction, 'pickup');
        phases.add(record.phase);
        if (j === 30) hydrateBattlefieldSnapshot(sim, captureBattlefieldSnapshot(sim));
    }
    assert.deepEqual([...phases], ['opening', 'dispatch', 'lifting', 'retracting']);
    const order = tick();
    assert.equal(order.stage, 'loaded');
    assert.equal(sim.carryKind[i], CARRY_KINDS.MATERIALS);
    assert.equal(sim.receivingBays.size, 0);
    frame.deferStateWrites = true;
    for (let j = 0; j < 60 && !sim.pendingSocietyMutations.length; j++) tick(true);
    assert.equal(order.stage, 'releasing');
    assert.equal(sim.carryKind[i], CARRY_KINDS.MATERIALS);
    stock()[MATERIALS] = 1e6;
    flushPendingSocietyMutations(sim, state);
    assert.equal(order.stage, 'returning');
    assert.equal(sim.carryKind[i], CARRY_KINDS.MATERIALS);
    assert.equal(stock()[MATERIALS], 1e6);
    stock()[MATERIALS] = 60 - WORK_MATERIAL_UNITS;
    for (let j = 0; j < 80 && !sim.pendingSocietyMutations.length; j++) tick(true);
    assert.equal(sim.pendingSocietyMutations.length, 1);
    sim.pendingSocietyMutations.push({ ...sim.pendingSocietyMutations[0] });
    flushPendingSocietyMutations(sim, state);
    assert.equal(stock()[MATERIALS], 60);
    assert.equal(sim.workMaterialOrdersByUnit.size, 0);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
});

test('城镇取料拒绝隔空装箱，紧贴墙面并停稳朝向后仍要花费实际搬运时间', () => {
    const { sim, x, y, site, i, tick } = workerFixture('city');
    const shape = getSiteFootprint(site);
    [sim.x[i], sim.y[i]] = getSiteFootprintWorkPoint(shape, 0, metresToWorld(4));
    const order = tick();
    assert.equal(order.stage, 'reserved');
    assert.equal(order.transfer.elapsed, 0);
    sim.x[i] = x;
    sim.y[i] = y;
    let phases = 0;
    for (let n = 0; n < 65 && order.stage !== 'loaded'; n++) {
        tick();
        if (order.transfer?.elapsed > 0) phases++;
    }
    assert.equal(order.stage, 'loaded');
    assert.equal(phases, 20);
});

test('工人和平民共用唯一可通行窗口，领料关门之后才允许下一箱原粮进仓', () => {
    const { sim, frame, bay, stock, state, site, spawn, tick, i, step } = workerFixture('material_warehouse');
    const other = getReceivingBays(site, state.campaignMap)[1];
    frame.isCellPassable = (x, y) => x !== other.stand[0] || y !== other.stand[1];
    const workerOrder = tick();
    const carrier = spawn([bay.stand[0] + Math.sin(bay.yaw) * metresToWorld(1.08) / W,
        bay.stand[1] + Math.cos(bay.yaw) * metresToWorld(1.08) / H]);
    for (let n = 0; n < 61; n++) {
        tick();
        assert.equal(stepHarvestDelivery(frame, carrier, carrier.spec.worldRadius), undefined);
        assert.equal(sim.receivingBays.get(bay.key).worker, i);
        assert.equal(sim.harvestLoads.get(carrier.i).approach.ahead, 1);
    }
    tick();
    assert.equal(workerOrder.stage, 'loaded');
    assert.equal(stock().grain, 0);
    let delivery;
    for (let n = 0; n < 150 && !delivery; n++) delivery = step(carrier);
    assert.equal(delivery.bayKey, bay.key);
    queueOrApplyMutation(sim, state, delivery, false);
    assert.ok(stock().grain > 0);
    assert.equal(stock()[MATERIALS], 60 - WORK_MATERIAL_UNITS);
});

for (const failure of ['移位', '扩建', '易主', '满仓', '错门', '登车']) {
    test('粮箱交接完成到结算之间出现' + failure + '，保留原批次且不入账', () => {
        const { sim, state, site, spawn, stock, step } = fixture();
        const u = spawn();
        const load = sim.harvestLoads.get(u.i);
        let delivery;
        for (let n = 0; n < 60 && !delivery; n++) delivery = step(u);
        assert.ok(delivery);
        if (failure === '移位') sim.x[u.i] += 0.01;
        if (failure === '扩建') site.modelExpansion = 2;
        if (failure === '易主') site.ownerFactionId = 'other';
        if (failure === '满仓') stock().grain = 1e6;
        if (failure === '错门') delivery.bayKey = site.id + '#3';
        if (failure === '登车') sim.embarkedFerryId[u.i] = 2;
        const before = stock().grain;
        queueOrApplyMutation(sim, state, delivery, true);
        flushPendingSocietyMutations(sim, state);
        assert.equal(stock().grain, before);
        assert.equal(sim.harvestLoads.get(u.i), load);
        assert.ok(!load.bayKey);
        assert.equal(sim.taskState[u.i], TASK.CIV_HAUL_HARVEST);
    });
}


test('a loaded citizen reroutes around a blocked city handoff stand and credits its original sack only on contact',()=>{
    const {sim,state,frame,spawn,site,stock,step}=fixture('city');
    const shape=getSiteFootprint(site,{campaignMap:state.campaignMap,eraIndex:3});
    const source=getSiteFootprintWorkPoint(shape,0,metresToWorld(5.5));
    const blocked=getSiteFootprintWorkPoint(shape,0,metresToWorld(.82));
    const wall=makeRectangularFootprint(blocked[0],blocked[1],metresToWorld(.58),metresToWorld(3.2),0);
    const navigation=getSiteNavigation(state);
    const entry={id:'physical-neighbor',footprint:wall};
    sim._siteNavigation={...navigation,buckets:Array.from(navigation.buckets,items=>[...(items??[]),entry])};
    frame._footprints=new Map([[site.id,shape]]);
    const u=spawn(source),load=sim.harvestLoads.get(u.i),initial=Number(stock().grain)||0;
    [sim.goalX[u.i],sim.goalY[u.i]]=blocked;
    assert.equal(firstSiteAlongRoute(sim._siteNavigation,...blocked,...blocked,metresToWorld(.26))?.id,entry.id);
    let delivery;
    for(let n=0;n<1500&&!delivery;n++){
        delivery=step(u);
        assert.equal(sim.harvestLoads.get(u.i),load);
        assert.equal(Number(stock().grain)||0,initial);
    }
    assert.ok(delivery,JSON.stringify({position:[sim.x[u.i],sim.y[u.i]],goal:[sim.goalX[u.i],sim.goalY[u.i]],
        load,decision:sim.civicDecisions.get(u.i)}));
    assert.equal(delivery.siteId,site.id);
    assert.equal(delivery.harvestId,load.id);
    assert.equal(sim.civicDecisions.get(u.i)?.reason,'harvest_intake_reselected');
    assert.ok(workerAtFace(shape,sim.x[u.i],sim.y[u.i],sim.yaw[u.i]));
    queueOrApplyMutation(sim,state,delivery,false);
    queueOrApplyMutation(sim,state,delivery,false);
    assert.equal(stock().grain,initial+load.amount);
    assert.equal(sim.harvestLoads.has(u.i),false);
});


test('an inaccessible city keeps the same sack until a real eligible backup accepts it; without a backup it just waits',()=>{
    for (const withBackup of [false,true]) {
        const {sim,state,frame,spawn,site,stock,step}=fixture('city');
        const shape=getSiteFootprint(site,{campaignMap:state.campaignMap,eraIndex:3});
        const source=getSiteFootprintWorkPoint(shape,0,metresToWorld(5.5));
        const goal=getSiteFootprintWorkPoint(shape,0,metresToWorld(.82));
        frame.isCellPassable=(x,y)=>siteFootprintDistance(shape,x,y)>metresToWorld(1.2);
        const u=spawn(source),load=sim.harvestLoads.get(u.i),initial=Number(stock().grain)||0;
        [sim.goalX[u.i],sim.goalY[u.i]]=goal;
        const backup={ ...site,id:'legal-granary',kind:'granary',planeX:source[0]+metresToWorld(8)/W,planeY:source[1]-metresToWorld(6)/H };
        if(withBackup){
            state.worldSites.byId[backup.id]=backup;
            u.operationalSites.push(backup);
        }
        sim._siteNavigation=getSiteNavigation(state);
        let delivery, waitingWithOriginal=false;
        for(let n=0;n<1900&&!delivery;n++){
            delivery=step(u);
            assert.equal(sim.harvestLoads.get(u.i),load);
            assert.equal(Number(stock().grain)||0,initial);
            if(load.waitingIntake && sim.taskTargetSiteId[u.i]===null) waitingWithOriginal=true;
        }
        if(!withBackup){
            assert.equal(delivery,undefined);
            assert.equal(waitingWithOriginal,true);
            assert.equal(sim.carryKind[u.i],CARRY_KINDS.GRAIN);
            assert.equal(sim.societyStats[fid].harvestsDelivered,0);
        } else {
            assert.ok(delivery,JSON.stringify({load,phase:sim.taskState[u.i],target:sim.taskTargetSiteId[u.i],
                current:[sim.x[u.i],sim.y[u.i]],goal:[sim.goalX[u.i],sim.goalY[u.i]],decision:sim.civicDecisions.get(u.i)}));
            assert.equal(delivery.siteId,backup.id);
            assert.equal(delivery.harvestId,load.id);
            assert.ok(delivery.bayKey);
            queueOrApplyMutation(sim,state,delivery,false);
            queueOrApplyMutation(sim,state,delivery,false);
            assert.equal(stock().grain,initial+load.amount);
        }
    }
});
