import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import {
    AIRCRAFT_BODY_PROJECTILE_OFFSET_Z,
    CONVOY_WAGON_SPACING,
    VEHICLE_ALTITUDE_WORLD_SCALE,
    getAirConvoyBodyScale,
    getStrikeAircraftBodyScale,
    getSurfaceConvoyBodyScale,
} from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../src/game/sovereignty/worldSiteCatalog.js';

const STEP = 0.05;

function setup() {
    const sim = new BattlefieldSimulation({ capacity: 12, seed: 71 });
    const friendly = sim.registerFaction('blue');
    const hostile = sim.registerFaction('red');
    sim.warMask[friendly] = 1 << hostile;
    return { sim, friendly, hostile };
}

function localPlanePoint(vehicle, side, forward) {
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);
    return [
        vehicle.x + (side * cos + forward * sin) / SANDTABLE_WORLD_W,
        vehicle.y + (-side * sin + forward * cos) / SANDTABLE_WORLD_H,
    ];
}

function stepShot(sim, factionIdx, from, to, {
    kind = PROJECTILE_KINDS.TANK_AP,
    targetAirType = 0,
    targetAirId = -1,
} = {}) {
    const [x, y, z = 0.004] = from;
    const idx = sim.projectiles._spawnRaw({
        kind,
        factionIdx,
        x,
        y,
        z,
        vx: (to[0] - x) / STEP,
        vy: (to[1] - y) / STEP,
        vz: ((to[2] ?? z) - z) / STEP,
        gravity: 0,
        damage: 12,
        armorPiercing: 1,
        splashRadius: 0,
        maxLifeSec: 2,
        targetAirType,
        targetAirId,
    });
    sim.projectiles.step(STEP, sim, {});
    return idx;
}

function surfaceTarget(sim, hostile, options) {
    const vehicle = {
        id: sim.convoys.length + 1,
        factionId: 'red',
        factionIdx: hostile,
        mode: 'road',
        status: 'enroute',
        eraIndex: 3,
        cargoScale: 1,
        hp: 100,
        x: 0.5,
        y: 0.5,
        yaw: Math.PI / 3,
        ...options,
    };
    sim.convoys.push(vehicle);
    return vehicle;
}

test('直射弹沿同一模拟步扫过近舷时，按固定车体、航向和船艏轮廓区分命中与擦过', () => {
    const { sim, friendly, hostile } = setup();
    const truck = surfaceTarget(sim, hostile, { cargoScale: 0.5 });
    const scaleTruck = getSurfaceConvoyBodyScale(truck);
    const outside = (z) => localPlanePoint(truck, 0.21 * scaleTruck, z);
    assert.equal(sim.projectiles.alive[stepShot(sim, friendly, outside(-0.7), outside(0.7))], 1);
    assert.equal(truck.hp, 100);

    truck.cargoScale = 2.2;
    assert.equal(getSurfaceConvoyBodyScale(truck), scaleTruck);
    assert.equal(sim.projectiles.alive[stepShot(sim, friendly, outside(-0.7), outside(0.7))], 1);
    const inside = (z) => localPlanePoint(truck, 0.13 * scaleTruck, z);
    assert.equal(sim.projectiles.alive[stepShot(sim, friendly, inside(-0.7), inside(0.7))], 0);
    assert.ok(truck.hp < 100);

    const ferry = surfaceTarget(sim, hostile, { mode: 'sea', y: 0.57, yaw: -Math.PI / 4 });
    const scale = getSurfaceConvoyBodyScale(ferry);
    const fore = 0.78 * scale;
    const emptyBow = stepShot(sim, friendly, localPlanePoint(ferry, 0.42 * scale, fore), localPlanePoint(ferry, 0.28 * scale, fore));
    assert.equal(sim.projectiles.alive[emptyBow], 1);
    assert.equal(ferry.hp, 100, '外接矩形内的船艏空角应可穿过');

    const bowHit = stepShot(sim, friendly, localPlanePoint(ferry, 0.40 * scale, fore), localPlanePoint(ferry, -0.40 * scale, fore));
    assert.equal(sim.projectiles.alive[bowHit], 0);
    assert.ok(ferry.hp < 100, '跨过船艏本体应命中');
});

test('铁路直射覆盖车厢与车厢之间的空隙，命中特效沿后车厢发生', () => {
    const { sim, friendly, hostile } = setup();
    const train = surfaceTarget(sim, hostile, { mode: 'rail', cargoScale: 2.2 });
    const scale = getSurfaceConvoyBodyScale(train);
    const thirdWagon = -3 * CONVOY_WAGON_SPACING * scale;
    const gap = thirdWagon + CONVOY_WAGON_SPACING * scale / 2;
    stepShot(sim, friendly, localPlanePoint(train, -0.30, gap), localPlanePoint(train, 0.30, gap));
    assert.equal(train.hp, 100);

    const impactFrom = localPlanePoint(train, -0.30, thirdWagon);
    const impactTo = localPlanePoint(train, 0.30, thirdWagon);
    assert.equal(sim.projectiles.alive[stepShot(sim, friendly, impactFrom, impactTo)], 0);
    assert.ok(train.hp < 100);
    const impactX = sim.projectiles.impX[0];
    const impactY = sim.projectiles.impY[0];
    assert.ok(Math.abs(impactX - train.x) > 0.004);
    assert.ok(impactX >= Math.min(impactFrom[0], impactTo[0]) && impactX <= Math.max(impactFrom[0], impactTo[0]));
    assert.ok(impactY >= Math.min(impactFrom[1], impactTo[1]) && impactY <= Math.max(impactFrom[1], impactTo[1]));
});

function shootAircraftLocal(sim, friendly, aircraft, {
    kind,
    from: [fromSide, fromHeight, fromForward],
    to: [toSide, toHeight, toForward],
}) {
    const transport = aircraft.mode === 'air';
    const scale = transport ? getAirConvoyBodyScale(aircraft.cargoScale, aircraft.z) : getStrikeAircraftBodyScale(aircraft, aircraft.z);
    const baseHeight = aircraft.z + AIRCRAFT_BODY_PROJECTILE_OFFSET_Z;
    const from = [...localPlanePoint(aircraft, fromSide * scale, fromForward * scale), baseHeight + fromHeight * scale / VEHICLE_ALTITUDE_WORLD_SCALE];
    const to = [...localPlanePoint(aircraft, toSide * scale, toForward * scale), baseHeight + toHeight * scale / VEHICLE_ALTITUDE_WORLD_SCALE];
    return stepShot(sim, friendly, from, to, {
        kind,
        targetAirType: transport ? 2 : 1,
        targetAirId: aircraft.id,
    });
}

test('高速防空直射弹扫过后掠翼尖空处会脱靶，穿过机翼和货舱会命中', () => {
    const { sim, friendly, hostile } = setup();
    const drone = { id: 7, x: 0.5, y: 0.57, z: 0.034, yaw: -0.4, hp: 100, factionIdx: hostile, state: 'cruising' };
    sim.airSorties.push(drone);
    const wingMiss = shootAircraftLocal(sim, friendly, drone, {
        kind: PROJECTILE_KINDS.AA_MG,
        from: [0.60, -0.16, 0.11],
        to: [0.60, 0.16, 0.11],
    });
    assert.equal(sim.projectiles.alive[wingMiss], 1);
    assert.equal(drone.hp, 100);
    const wingHit = shootAircraftLocal(sim, friendly, drone, {
        kind: PROJECTILE_KINDS.AA_MG,
        from: [0.60, -0.16, -0.13],
        to: [0.60, 0.16, -0.13],
    });
    assert.equal(sim.projectiles.alive[wingHit], 0);
    assert.equal(drone.hp, 88);

    const transport = surfaceTarget(sim, hostile, { mode: 'air', z: 0.029, cargoScale: 1.8 });
    const laser = shootAircraftLocal(sim, friendly, transport, {
        kind: PROJECTILE_KINDS.AA_LASER,
        from: [-0.3, 0.027, 0.40],
        to: [0.3, 0.027, 0.40],
    });
    assert.equal(sim.projectiles.alive[laser], 0);
    assert.equal(transport.hp, 88);
});

test('防空激光出手时计算提前量，直线弹道能追上匀速横过的运输机', () => {
    const { sim, friendly, hostile } = setup();
    const aircraft = surfaceTarget(sim, hostile, { mode: 'air', z: 0.036, vx: 0.036, vy: 0.012, vz: 0 });
    const idx = sim.projectiles.fireAntiAir({
        kind: PROJECTILE_KINDS.AA_LASER,
        factionIdx: friendly,
        startX: aircraft.x,
        startY: 0.41,
        startZ: 0.008,
        targetX: aircraft.x,
        targetY: aircraft.y,
        targetZ: aircraft.z,
        targetVx: aircraft.vx,
        targetVy: aircraft.vy,
        targetVz: aircraft.vz,
        targetAirType: 2,
        targetAirId: aircraft.id,
        hitRate: 1,
        jitterSeed: 11,
    });
    const vx = sim.projectiles.vx[idx];
    const vy = sim.projectiles.vy[idx];
    for (let step = 0; step < 30 && sim.projectiles.alive[idx]; step += 1) {
        aircraft.x += aircraft.vx * STEP;
        aircraft.y += aircraft.vy * STEP;
        sim.projectiles.step(STEP, sim, {});
        assert.equal(sim.projectiles.vx[idx], vx);
        assert.equal(sim.projectiles.vy[idx], vy);
    }
    assert.ok(aircraft.hp < 100);
});
