import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { describeEquipmentCrew, equipmentLacksCrew, stepEquipmentCrews, staffStartingEquipment,
    detachEquipmentCrew } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { restoreBattlefieldForState, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { snapshotOccupiedCrew } from '../../src/game/battlefield/simulation/vehicleOccupantSurvival.js';
import { orderChariotCrew } from '../../src/game/battlefield/simulation/chariotRelief.js';
import { stationPoint } from '../../src/game/battlefield/simulation/crewAccess.js';
import { getGroundDriveProfile } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { splitPlayerActionsByCommandIntent } from '../../src/game/playerCommandIntentAdapter.js';
import { submitPlayerDirectActions } from '../../src/engine/realtime/realtimePlayerDeployment.js';

function fixture(era = 1, yaw = 0) {
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const state = { pixelSandboxEnabled: true, campaignMap: { regionsById: { home }, adjacencyById: {} },
        worldSites: { byId: {} }, factions: { red: { id: 'red', era: { index: era } } } };
    const sim = new BattlefieldSimulation({ seed: 40, capacity: 24 });
    sim.seeded = true;
    const car = sim.spawnUnit({ role: R.CHARIOT, eraIndex: era, x: 0.5, y: 0.5, factionId: 'red', exactPosition: true });
    sim.prevYaw[car] = sim.yaw[car] = yaw;
    assert.equal(staffStartingEquipment(sim, state, car), 2);
    sim._syncSiteSpatialCache(state);
    sim._rebuildSpatialHash();
    const add = (x = 0.5 - 0.3 / W, y = 0.5 - 9 / H) =>
        sim.spawnUnit({ role: R.ARCHER, eraIndex: era, x, y, factionId: 'red', exactPosition: true });
    const crew = sim.equipmentCrews.get(car);
    const issue = (mode, id) => orderChariotCrew(sim, state, 'red', sim.unitUid[car], mode, id);
    return { sim, state, car, crew, add, issue };
}

function tick(sim, state) {
    sim.simTimeSec += dt;
    sim.prevX.set(sim.x);
    sim.prevY.set(sim.y);
    sim.prevYaw.set(sim.yaw);
    sim._rebuildSpatialHash();
    stepEquipmentCrews(sim, state, dt);
    sim._resolveSolidCollisions(state);
}

function clone(sim, state) {
    const copy = new BattlefieldSimulation({ seed: 40, capacity: 24 });
    hydrateBattlefieldSnapshot(copy, captureBattlefieldSnapshot(sim));
    copy._syncSiteSpatialCache(state);
    return copy;
}

test('下车命令先制动，后退踩踏板，落地取回装备并让开车尾。空车保持停放直至重新征召', () => {
    for (const era of [0, 1]) for (const yaw of [0, -1.2, 2.91]) {
        const { sim, state, car, crew, issue } = fixture(era, yaw);
        const ids = crew.members.map(m => m.index);
        const { brake } = getGroundDriveProfile(R.CHARIOT, era, getEraRoleSpec(R.CHARIOT, era));
        const raster = getBaseMapRaster(state.campaignMap);
        sim.vx[car] = 3.6 * Math.sin(yaw) / W;
        sim.vy[car] = 3.6 * Math.cos(yaw) / H;
        assert.ok(issue('park').ok);
        assert.equal(issue('park').ok, false);
        let copy, onStep = 0, gear = 0, clearing = 0;
        for (let k = 0; k < 190; k++) {
            tick(sim, state);
            if (crew.deckOrder?.stage === 'braking') sim._stepRegularUnits(dt, state, raster, true);
            const [driver] = crew.members;
            if (copy) {
                tick(copy, state);
                assert.deepEqual(describeEquipmentCrew(copy, car), describeEquipmentCrew(sim, car));
                for (const i of ids) assert.deepEqual([copy.x[i], copy.y[i]], [sim.x[i], sim.y[i]]);
            }
            if ((k + 1) * dt < 3.6 / brake) {
                assert.equal(driver.phase, 'seated');
                const speed = Math.hypot(sim.vx[car] * W, sim.vy[car] * H);
                assert.ok(Math.abs(speed - (3.6 - (k + 1) * dt * brake)) < 0.001);
            }
            if (driver?.phase === 'dismounting') {
                assert.ok(!sim.vx[car] && !sim.vy[car]);
                if (driver.progress > 0) {
                    onStep++;
                    assert.equal(sim.embarkedFerryId[driver.index], crew.cabinId);
                    assert.equal(snapshotOccupiedCrew(sim, car).length, 2);
                    if (!copy && driver.progress < 0.6) copy = clone(sim, state);
                } else {
                    assert.equal(snapshotOccupiedCrew(sim, car).length, 0);
                    assert.equal(sim.embarkedFerryId[driver.index], -1);
                    gear++;
                }
            }
            if (driver?.phase === 'clearing') clearing++;
        }
        assert.ok(crew.parked && equipmentLacksCrew(sim, car) && onStep > 45 && gear >= 15 && clearing > 8);
        assert.equal(sim.equipmentCrewByUnit.size, 0);
        assert.equal(crew.members.filter(Boolean).length, 0);
        assert.ok(Math.abs(Math.hypot((sim.x[car] - 0.5) * W, (sim.y[car] - 0.5) * H) - 3.6 ** 2 / (2 * brake)) < 0.03);
        assert.ok(issue('resume').ok);
        for (let k = 0; k < 180 && equipmentLacksCrew(sim, car); k++) tick(sim, state);
        assert.deepEqual(crew.members.map(m => m?.index).sort(), ids.sort());
        assert.equal(equipmentLacksCrew(sim, car), false);
    }
});

test('轮换时先等替班者到达，存档恢复保留候补且不重复占位，另一岗保持原人', () => {
    const { sim, state, car, crew, add, issue } = fixture();
    const [old, other] = crew.members;
    const sub = add();
    assert.ok(issue('relieve', old.uid).ok);
    tick(sim, state);
    assert.equal(crew.relief?.index, sub);
    assert.equal(crew.members[0].phase, 'seated');
    assert.equal(snapshotOccupiedCrew(sim, car).length, 2);
    const copy = clone(sim, state);
    assert.equal(copy.equipmentCrewByUnit.get(sub), copy.equipmentCrews.get(car).relief);
    for (let k = 0; k < 350; k++) {
        for (const s of [sim, copy]) tick(s, state);
        assert.deepEqual(describeEquipmentCrew(copy, car), describeEquipmentCrew(sim, car));
        assert.equal(crew.members[1], other);
        if (old.phase === 'dismounting' && crew.relief) {
            assert.ok(Math.abs((sim.x[sub] - sim.x[car]) * W) < 0.45);
            assert.ok(Math.abs((sim.y[sub] - sim.y[car]) * H) < 4.7);
        }
    }
    assert.equal(crew.members[0]?.index, sub);
    assert.equal(sim.equipmentCrewByUnit.has(old.index), false);
    assert.equal(sim.equipmentCrewByUnit.size, 2);
    assert.equal(sim.embarkedFerryId[old.index], -1);
    assert.equal(equipmentLacksCrew(sim, car), false);
});

test('后方有人则等待，允许撤销。候补丢失或载具移除时不遗留预约', () => {
    const { sim, state, crew, car, add, issue } = fixture();
    const block = add(...stationPoint(crew, 0, true));
    assert.ok(issue('park').ok);
    tick(sim, state);
    assert.equal(crew.deckOrder.stage, 'blocked');
    assert.equal(crew.members[0].phase, 'seated');
    assert.ok(issue('resume').ok);
    sim.y[block] -= 8 / H;
    assert.ok(issue('relieve', crew.members[0].uid).ok);
    tick(sim, state);
    assert.equal(crew.relief.index, block);
    sim.killUnit(block);
    tick(sim, state);
    assert.ok(!crew.relief && !crew.deckOrder && !equipmentLacksCrew(sim, car));
    const next = add();
    assert.ok(issue('relieve', crew.members[0].uid).ok);
    tick(sim, state);
    assert.equal(crew.relief.index, next);
    detachEquipmentCrew(sim, state, car);
    assert.equal(sim.equipmentCrewByUnit.size, 0);
    assert.equal(sim.embarkedFerryId[next], -1);
});

test('本地自主换班仅选择附近健康、疲劳较低的人员，危险重现时撤销候补', () => {
    const { sim, state, car, crew, add } = fixture();
    const injured = add();
    const tired = add(0.5, 0.5 - 10 / H);
    const fit = add(0.5, 0.5 - 13 / H);
    sim.medicalWoundsByUnit.set(injured, { uid: sim.unitUid[injured], missingLimbs: 4 });
    sim.fatigue[tired] = 0.8;
    sim.fatigue[crew.members[1].index] = 0.93;
    sim.lastThreatAge[car] = 15;
    tick(sim, state);
    assert.equal(crew.relief?.index, fit);
    assert.equal(crew.deckOrder.seat, 1);
    sim.lastThreatAge[car] = 0;
    tick(sim, state);
    assert.ok(!crew.relief && !crew.deckOrder && !equipmentLacksCrew(sim, car));
    assert.ok(!sim.equipmentCrewByUnit.has(fit));
});

test('下车中车辆移位不会把人员拖走，地面乘员也不再计入车上人数', () => {
    const { sim, state, car, crew, issue } = fixture();
    const ids = crew.members.map(m => m.index);
    assert.ok(issue('park').ok);
    for (let n = 0; n < 19; n++) tick(sim, state);
    assert.ok(crew.members.every(m => m.phase === 'dismounting' && m.progress > 0.5));
    const before = ids.map(i => sim.x[i]);
    sim.x[car] += 10 / W;
    tick(sim, state);
    for (const [k, i] of ids.entries()) {
        assert.ok(Math.abs(sim.x[i] - before[k]) * W < 0.08);
        assert.equal(sim.embarkedFerryId[i], -1);
        assert.ok(!sim.equipmentCrewByUnit.has(i));
    }
    assert.equal(snapshotOccupiedCrew(sim, car).length, 0);
});

test('旧存档恢复露天车厢，提前离岗的乘员从当前踏板高度原路下车', () => {
    const { sim, state, car, crew, issue } = fixture(0);
    delete crew.openPlatform;
    delete crew.clearanceRadius;
    const loaded = clone(sim, state);
    assert.equal(loaded.equipmentCrews.get(car).openPlatform, true);
    assert.ok(loaded.equipmentCrews.get(car).clearanceRadius > 0);
    assert.equal(issue('park').ok, false);
    const park = () => orderChariotCrew(loaded, state, 'red', loaded.unitUid[car], 'park');
    assert.ok(park().ok);
    for (let n = 0; n < 170; n++) tick(loaded, state);
    const savedCrew = loaded.equipmentCrews.get(car);
    assert.ok(savedCrew.parked);
    assert.ok(orderChariotCrew(loaded, state, 'red', loaded.unitUid[car], 'resume').ok);
    for (let n = 0; n < 120 && !(savedCrew.members[0]?.progress > 0.44); n++) tick(loaded, state);
    const person = savedCrew.members[0];
    assert.equal(person.phase, 'mounting');
    const progress = person.progress;
    assert.ok(park().ok);
    tick(loaded, state);
    assert.equal(person.phase, 'dismounting');
    assert.ok(person.progress < progress && person.progress > progress - 0.04);
    for (let n = 0; n < 170; n++) tick(loaded, state);
    assert.ok(savedCrew.parked && !loaded.equipmentCrewByUnit.size);
});

test('玩家不能取代本地乘员管理，模拟仍检查所属阵营及乘员 UID', t => {
    const { sim, state, car, crew } = fixture();
    const live = restoreBattlefieldForState(state, captureBattlefieldSnapshot(sim), { newSession: true });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const issue = (faction, mode, member, id = sim.unitUid[car]) => {
        const action = { type: 'SANDBOX_CHARIOT_CREW', mode, member_uid: member, unit_uid: id };
        const { directActions } = splitPlayerActionsByCommandIntent([action], faction);
        assert.equal(directActions.length, 1);
        return submitPlayerDirectActions(state, faction, directActions).accepted.length;
    };
    assert.equal(issue('blue', 'park'), 0);
    assert.equal(issue('red', 'park', null, sim.unitUid[car] + 2 ** 32), 0);
    assert.equal(issue('red', 'relieve', 9999), 0);
    assert.equal(issue('red', 'unknown'), 0);
    assert.equal(issue('red', 'relieve', crew.members[0].uid), 0);
    assert.equal(issue('red', 'resume'), 0);
    assert.equal(issue('red', 'park'), 0);
    const local = (mode, uid) => orderChariotCrew(live, state, 'red', live.unitUid[car], mode, uid);
    assert.equal(local('relieve', 9999).ok, false);
    assert.ok(local('relieve', crew.members[0].uid).ok);
    assert.equal(live.equipmentCrews.get(car).deckOrder.seat, 0);
    assert.ok(local('resume').ok);
    assert.ok(local('park').ok);
});
