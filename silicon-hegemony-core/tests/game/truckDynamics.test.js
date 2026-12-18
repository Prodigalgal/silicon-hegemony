import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H, METRES_PER_WORLD_UNIT as M } from '../../src/game/physicalScale.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getConvoyDriveProfile, getRoadConvoyWheelbase, groundSpeedToPlane, integrateGroundDrive } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { updateRoadVehicleMotion } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { roadLoadFraction, hasRoadFreight } from '../../src/game/battlefield/logistics/roadPayload.js';
import { cabDoorPose, cabClimbPose } from '../../src/game/battlefield/logistics/truckCab.js';
import { assignTransportCrew, waitForTransportCrew } from '../../src/game/battlefield/logistics/transportCrew.js';
import { stepEquipmentCrews } from '../../src/game/battlefield/simulation/equipmentCrew.js';

const truck = () => ({ id: 5, eraIndex: 3, mode: 'road', status: 'enroute', cargoScale: 1, x: 0.5, y: 0.5, yaw: 0, speed: 0 });

function advance(c, target, steeringHint = 0) {
    const [vx, vy] = groundSpeedToPlane(target, c.yaw);
    Object.assign(c, { prevX: c.x, prevY: c.y, prevYaw: c.yaw });
    Object.assign(c, integrateGroundDrive({ ...c, vx, vy, dt, drive: getConvoyDriveProfile(c),
        wheelbase: getRoadConvoyWheelbase(c), steeringHint }));
    updateRoadVehicleMotion(c, dt);
}

test('cargo transfer, occupied seats and a connected tow affect vehicle dynamics only while carried', t => {
    const c = truck();
    const empty = { ...c, status: 'returning' };
    assert.equal(roadLoadFraction(empty), 0);
    assert.equal(roadLoadFraction({ ...c, status: 'unloading', cargoHandling: { phase: 'lift', transfer: {} } }), 0);
    assert.equal(roadLoadFraction({ ...c, purpose: 'road_troops', carriedUnitIndices: [1, 2, 3] }), 0.25);
    assert.equal(roadLoadFraction({ ...c, purpose: 'repair_recovery', towSlack: 0.1 }), 1);
    assert.equal(hasRoadFreight({ ...c, purpose: 'repair_recovery', towSlack: 0.1 }), false);
    assert.equal(roadLoadFraction({ ...c, cargoScale: 100 }), 1);
    assert.ok(getConvoyDriveProfile(c).grip < getConvoyDriveProfile(empty).grip);
    for (const vehicle of [empty, c]) {
        for (let i = 0; i < 20; i++) advance(vehicle, 8);
        assert.ok(vehicle.suspension.pitch < -0.01);
    }
    assert.ok(empty.speed > c.speed);
    const brakingDistance = vehicle => {
        for (let i = 0; i < 100; i++) advance(vehicle, 8);
        assert.equal(vehicle.speed, 8);
        const y = vehicle.y;
        for (let i = 0; i < 60 && vehicle.speed > 0; i++) advance(vehicle, 0);
        assert.equal(vehicle.speed, 0);
        assert.ok(vehicle.suspension.pitch > 0.02 && vehicle.suspension.pitch <= 0.034);
        for (let i = 0; i < 50; i++) advance(vehicle, 0);
        assert.equal(vehicle.suspension.pitch, 0);
        return (vehicle.y - y) * M * H;
    };
    const light = brakingDistance(empty), heavy = brakingDistance(c);
    t.diagnostic(`8 m/s braking distance: empty ${light.toFixed(3)} m, full ${heavy.toFixed(3)} m`);
    assert.ok(heavy > light && light > 7 && heavy < 10);
});

test('turn lean is signed through the yaw seam, reverse braking flips pitch, teleport clears momentum', () => {
    for (const direction of [-1, 1]) {
        const c = { ...truck(), yaw: direction * 3.12, speed: 5 };
        for (let i = 0; i < 18; i++) advance(c, 5, direction * 0.1);
        assert.ok(c.suspension.roll * direction > 0.025 && Math.abs(c.suspension.roll) < 0.048);
        const saved = structuredClone(c);
        for (const copy of [saved, c]) for (let i = 0; i < 20; i++) advance(copy, 5, -direction * 0.1);
        assert.deepEqual(c.suspension, saved.suspension);
        c.x += 2 / W;
        updateRoadVehicleMotion(c, dt);
        assert.equal(c.suspension, undefined);
    }
    const c = { ...truck(), speed: -2 };
    for (let i = 0; i < 10; i++) advance(c, -2);
    for (let i = 0; i < 8; i++) advance(c, 0);
    assert.ok(c.suspension.pitch < -0.01);
});

test('driver reaches the actual side door, follows the swing and both steps, then closes before dispatch', () => {
    for (const yaw of [0, 1.23, -2.96]) {
        const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
        const campaignMap = { regionsById: { home }, adjacencyById: {} };
        const sim = new BattlefieldSimulation({ seed: 12, capacity: 20 });
        const state = { campaignMap, worldSites: { byId: {} }, factions: { blue: { id: 'blue', era: { index: 3 } } } };
        const index = sim.spawnUnit({ role: BATTLEFIELD_ROLES.CIVILIAN, factionId: 'blue', eraIndex: 3,
            x: 0.498, y: 0.5, exactPosition: true, campaignMap });
        assert.ok(index >= 0);
        sim._rebuildSpatialHash();
        sim._syncSiteSpatialCache(state);
        const c = { ...truck(), yaw, factionIdx: sim.factionIdx[index] };
        sim.convoys.push(c);
        assignTransportCrew(sim, c, true, null);
        const crew = sim.equipmentCrews.get(c.crewKey);
        let opening = 0, climbing = 0;
        for (let i = 0; i < 250; i++) {
            sim.simTimeSec += dt;
            stepEquipmentCrews(sim, state, dt);
            const member = crew.members[0];
            if (!waitForTransportCrew(sim, state, c)) break;
            if (member?.phase !== 'opening' && member?.phase !== 'mounting') continue;
            const pose = member.phase === 'opening' ? cabDoorPose(crew.accessOpen) : cabClimbPose(member.progress);
            if (member.phase === 'opening') opening++;
            else {
                assert.equal(crew.accessOpen, 1);
                climbing++;
            }
            const x = (sim.x[index] - c.x) * W / crew.cabScale;
            const z = (sim.y[index] - c.y) * H / crew.cabScale;
            assert.ok(Math.abs(x * Math.cos(yaw) - z * Math.sin(yaw) - pose.x) < 0.0001);
            assert.ok(Math.abs(z * Math.cos(yaw) + x * Math.sin(yaw) - pose.z) < 0.0001);
        }
        assert.ok(opening >= 20 && climbing >= 30, JSON.stringify({ opening, climbing, crew }));
        assert.equal(crew.members[0].phase, 'seated');
        assert.equal(sim.embarkedFerryId[index], crew.cabinId);
        assert.equal(crew.accessOpen, 0);
        assert.equal(waitForTransportCrew(sim, state, c), false);
    }
});
