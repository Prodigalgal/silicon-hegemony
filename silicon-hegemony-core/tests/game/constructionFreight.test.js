import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { getFactionVehicleAvailability, queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { stepSandboxLogistics } from '../../src/game/battlefield/sandboxLogistics.js';
import { sweepConvoyCargoHandling } from '../../src/game/battlefield/logistics/convoyCargoHandling.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';

const fid = 'faction_1';
const dt = 0.05;

function fixture(t) {
    const state = buildProceduralCampaignGameState([{ name: 'A', isHuman: false }, { name: 'B', isHuman: true }], {
        mapSeed: 'VALLEY-207', startingEra: 'modern', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 123 });
    sim.seeded = true;
    sim._lastSocietyConvertSec = 600;
    const own = Object.values(state.worldSites.byId).filter(s => s.ownerFactionId === fid);
    const city = own.find(s => s.kind === 'city');
    const pool = own.find(s => s.kind === 'motor_pool');
    const target = findNonOverlappingSiteSpot(state, { factionId: fid, kind: 'barracks',
        desiredX: city.planeX - 0.038, desiredY: city.planeY + 0.008, maxRingWorld: 10.5, existingSites: own });
    assert.ok(target);
    const built = constructWorldSiteAtPoint(state, { factionId: fid, kind: 'barracks', planeX: target[0], planeY: target[1] });
    assert.ok(built.ok, built.error);
    const site = () => state.worldSites.byId[built.site.id];
    const settlement = () => getSettlementCargoEndpoint(state, city.regionId).settlement;
    const stock = () => settlement().storage;
    const before = { ...stock() };
    const spawn = (role, x, y) => sim.spawnUnit({ factionId: fid, role, x, y, campaignMap: state.campaignMap, exactPosition: true });
    const driver = spawn(ROLE.CIVILIAN, pool.planeX + 0.005, pool.planeY);
    const builder = spawn(ROLE.WORKER, site().planeX - 0.004, site().planeY);
    assert.ok(queueTransportVehicleBuild(sim, state, fid, 'road', { immediate: true, chargeCost: false }).ok);
    const step = () => sim._fixedStep(dt, state);
    step();
    const c = sim.convoys.find(v => v.shipment?.constructionSiteId === site().id);
    assert.equal(c?.status, 'pickup');
    const history = () => sim.settlementShipmentHistory[fid]?.filter(row => row.convoyId === c.id) ?? [];
    const available = () => getFactionVehicleAvailability(sim, fid, 'road').available;
    function until(done, seconds, tick = step) {
        for (let n = 0; n < seconds / dt && !done(); n++) tick();
        assert.ok(done(), [sim.simTimeSec, c.status, c.cargoHandling?.phase, c.shipmentRecovery?.reason].join(' '));
    }
    return { sim, state, site, stock, settlement, before, driver, builder, spawn, c, history, available, step, until };
}

test('自动施工车等司机坐稳，仓库装货，候工者靠近车尾接箱并送到工地，空车回库', t => {
    const { sim, site, stock, settlement, before, driver, builder, c, history, available, step, until } = fixture(t);
    const initial = site().buildProgress;
    const { shipment } = c;
    assert.equal(available(), 0);
    assert.equal(shipment.batches, 4);
    assert.equal(sim.taskState[builder], TASK.WORKER_BUILD_OR_REPAIR);
    until(() => shipment.reserved, 30, () => {
        assert.equal(stock().fuel, before.fuel);
        assert.equal(stock().industrial_materials, before.industrial_materials);
        assert.equal(c.x, c.originX);
        step();
    });
    const crew = sim.equipmentCrews.get(c.crewKey);
    assert.equal(crew.members[0].phase, 'seated');
    assert.equal(sim.embarkedFerryId[driver], crew.cabinId);
    assert.deepEqual(settlement().workReservations.orders[shipment.reservation.reservationKey], shipment.cargo);
    until(() => shipment.pickedUp, 50);
    assert.equal(settlement().workReservations, undefined);
    assert.equal(c.cargoHandling.phase, 'complete');
    assert.equal(c.cargoHandling.siteId, shipment.originSiteId);
    until(() => c.cargoHandling.siteId === site().id, 55);
    const h = c.cargoHandling;
    assert.equal(h.unitUid, sim.unitUid[builder]);
    assert.equal(sim.cargoHandlingByUnit.get(builder), h);
    const distance = ([x, y]) => Math.hypot((sim.x[builder] - x) * W, (sim.y[builder] - y) * H);
    until(() => h.phase === 'lift', 30);
    assert.ok(distance(h.transfer.pickup.point) < 0.12);
    until(() => h.phase === 'carryCargo', 5);
    assert.equal(sim.carryKind[builder], CARRY_KINDS.MATERIALS);
    until(() => h.phase === 'place', 30);
    assert.ok(distance(h.transfer.drop.point) < 0.12);
    // Displacement during the drop must interrupt contact and delay receipt.
    sim.x[builder] -= 0.5 / W;
    step();
    assert.equal(h.phase, 'carryCargo');
    until(() => c.payloadDelivered, 12, () => {
        assert.equal(site().materialsDelivered, 0);
        assert.equal(history().length, 0);
        step();
    });
    assert.equal(site().buildProgress, initial);
    assert.equal(site().materialsDelivered, shipment.batches);
    assert.equal(site().materialsStockUsed, 12);
    assert.equal(sim.cargoHandlersBySite.has(site().id), false);
    assert.equal(sim.cargoHandlingByUnit.has(builder), false);
    assert.equal(sim.carryKind[builder], CARRY_KINDS.NONE);
    until(() => !sim.convoys.includes(c), 55);
    assert.equal(c.returnParkingSiteId, c.homeParkingSiteId);
    assert.equal(available(), 1);
    assert.equal(history().length, 1);
    assert.deepEqual(history()[0].deliveredCargo, shipment.cargo);
    assert.equal(stock().industrial_materials, before.industrial_materials - 12);
    assert.equal(stock().fuel, before.fuel - shipment.tripCost.amount);
    assert.ok(site().buildProgress > initial);
});

test('司机在延迟扣款提交前失效，释放车辆，材料和燃料都不扣', t => {
    const { sim, state, c, driver, stock, before, available, until } = fixture(t);
    until(() => c.status === 'awaiting_payload', 30, () => sim._fixedStep(dt, state, { deferStateWrites: true }));
    sim.killUnit(driver, -1);
    flushPendingSocietyMutations(sim, state);
    assert.equal(c.shipment.reserved, false);
    assert.equal(available(), 1);
    assert.equal(sim.equipmentCrews.has(c.crewKey), false);
    assert.equal(stock().fuel, before.fuel);
    assert.equal(stock().industrial_materials, before.industrial_materials);
});

test('候工者优先，受伤后空闲工人重新走到车尾接货，中途撤销释放人手', t => {
    const { sim, state, c, site, builder, spawn, step, until, history } = fixture(t);
    until(() => c.status === 'unloading', 95);
    const spare = spawn(ROLE.WORKER, c.x - 0.002, c.y);
    sim._rebuildSpatialHash();
    stepSandboxLogistics(sim, state, dt);
    const h = c.cargoHandling;
    assert.equal(h.unitUid, sim.unitUid[builder]);
    until(() => h.phase === 'carryCargo', 30);
    sim.medicalWoundsByUnit.set(builder, { uid: sim.unitUid[builder], missingLimbs: 1 });
    sweepConvoyCargoHandling(sim, state);
    assert.equal(sim.carryKind[builder], CARRY_KINDS.NONE);
    assert.equal(sim.cargoHandlingByUnit.has(builder), false);
    sim.taskState[spare] = TASK.IDLE;
    sim.taskTargetSiteId[spare] = null;
    stepSandboxLogistics(sim, state, dt);
    assert.equal(h.unitUid, sim.unitUid[spare]);
    assert.equal(h.phase, 'walkToCargo');
    assert.equal(h.moved, 0);
    assert.equal(sim.carryKind[spare], CARRY_KINDS.NONE);
    const id = site().id;
    delete state.worldSites.byId[id];
    step();
    assert.equal(sim.cargoHandlingByUnit.has(spare), false);
    assert.equal(sim.cargoHandlersBySite.has(id), false);
    assert.equal(c.shipmentRecovery.reason, 'construction_changed');
    assert.equal(history().length, 0);
    until(() => c.payloadDelivered, 145);
    assert.deepEqual(history()[0].returnedCargo, c.shipment.cargo);
});

test('装车前工地撤销，只解锁货物一次，保留已经支付的行程消耗', t => {
    const { c, state, site, stock, before, settlement, history, until } = fixture(t);
    until(() => c.status === 'loading', 35);
    delete state.worldSites.byId[site().id];
    until(() => c.payloadDelivered, 1);
    assert.equal(settlement().workReservations, undefined);
    assert.equal(history().length, 1);
    assert.deepEqual(history()[0].returnedCargo, c.shipment.cargo);
    assert.equal(stock().industrial_materials, before.industrial_materials);
    assert.equal(stock().fuel, before.fuel - c.shipment.tripCost.amount);
});

test('无人接货时不生成人手或抢占其他工单，超时后实体退货再回库', t => {
    const { sim, state, site, c, before, stock, builder, history, available, until } = fixture(t);
    until(() => c.status === 'unloading', 100);
    sim.workMaterialOrdersByUnit.set(builder, { targetSiteId: 'other', stage: 'reserved' });
    const uid = sim._nextUnitUid;
    const arrival = sim.simTimeSec;
    until(() => c.shipmentRecovery, 125, () => {
        sim.simTimeSec += dt;
        stepSandboxLogistics(sim, state, dt);
        assert.equal(sim.cargoHandlersBySite.has(site().id), false);
        assert.equal(sim._nextUnitUid, uid);
    });
    assert.ok(sim.simTimeSec - arrival >= 120);
    assert.equal(c.shipmentRecovery.reason, 'handler_unavailable');
    assert.equal(history().length, 0);
    assert.equal(stock().industrial_materials, before.industrial_materials - 12);
    sim.workMaterialOrdersByUnit.delete(builder);
    until(() => !sim.convoys.includes(c), 150);
    assert.equal(available(), 1);
    assert.equal(history().length, 1);
    assert.equal(history()[0].status, 'returned');
    assert.equal(history()[0].arrivalSiteId, c.shipment.originSiteId);
    assert.deepEqual(history()[0].returnedCargo, c.shipment.cargo);
    assert.equal(site().materialsDelivered, 0);
    // After the convoy turns back the builder can reserve a batch on foot.
    const order = sim.workMaterialOrdersByUnit.get(builder);
    assert.equal(order?.targetSiteId, site().id);
    assert.equal(stock().industrial_materials + order.cargo.industrial_materials, before.industrial_materials);
    assert.equal(stock().fuel, before.fuel - c.shipment.tripCost.amount);
});
