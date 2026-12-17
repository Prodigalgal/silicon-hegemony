import assert from 'node:assert/strict';
import test from 'node:test';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { mountedHeading, chooseMountedCourse, continueMountedCourse, mountedPathBlocked } from '../../src/game/battlefield/navigation/mountedCourse.js';
import { getGroundDriveProfile, integrateGroundDrive, signedAngle } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { makeRectangularFootprint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { withParkedVehicle } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { updateUnitStridePhases } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { mountedStride, MOUNT_TURN_RADIUS, hasHorseGait } from '../../src/game/battlefield/mountedGait.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

const drive = getGroundDriveProfile(ROLE.TANK, 1, getEraRoleSpec(ROLE.TANK, 1));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' vs ' + expected);

test('坐骑按实走距离和步幅推进相位，转身换脚但不虚增里程，存读档保留步态', () => {
    assert.equal(hasHorseGait(ROLE.TANK, 2), false);
    assert.equal(hasHorseGait(ROLE.CHARIOT, 3), false);
    for (const [role, eraIndex] of [[ROLE.TANK, 1], [ROLE.CHARIOT, 0], [ROLE.CHARIOT, 1]]) {
        const sim = new BattlefieldSimulation({ capacity: 16, seed: 372 });
        const i = sim.spawnUnit({ role, eraIndex, x: 0.4, y: 0.4, factionId: 'a', exactPosition: true });
        sim._rebuildSpatialHash();
        sim.prevYaw[i] = sim.yaw[i] = 0;
        sim.prevStridePhase[i] = 0;
        for (const speed of [1.65, 4, 8.8]) {
            sim.vy[i] = speed / H;
            sim.y[i] = sim.prevY[i] + sim.vy[i] / 20;
            const measured = (sim.y[i] - sim.prevY[i]) * H;
            updateUnitStridePhases(sim);
            close(sim.stridePhase[i], measured * Math.PI * 2 / mountedStride(speed));
        }
        sim.prevY[i] = sim.y[i];
        sim.vy[i] = 0;
        sim.prevYaw[i] = Math.PI - 0.04;
        sim.yaw[i] = -Math.PI + 0.04;
        const travel = sim.groundTravel[i];
        updateUnitStridePhases(sim);
        const turn = signedAngle(sim.yaw[i] - sim.prevYaw[i]);
        close(sim.stridePhase[i], turn * MOUNT_TURN_RADIUS * Math.PI * 2 / mountedStride(0));
        assert.equal(sim.groundTravel[i], travel);
        close(sim.groundTurn[i], role === ROLE.CHARIOT ? turn : 0);
        const restored = new BattlefieldSimulation({ capacity: 16, seed: 372 });
        hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
        assert.equal(restored.stridePhase[i], sim.stridePhase[i]);
        assert.equal(restored.groundTurn[i], sim.groundTurn[i]);
        sim.prevStridePhase[i] = sim.stridePhase[i];
        sim.x[i] += 0.15;
        updateUnitStridePhases(sim);
        assert.equal(sim.stridePhase[i], sim.prevStridePhase[i]);
        assert.equal(sim.groundTravel[i], travel);
        assert.equal(restored.groundTurn[i], sim.groundTurn[i]);
    }
});

test('两代战车按包含马和车辕的整车避让半径判断窄路', () => {
    for (const [gap, expected] of [[4, [false, false]], [4.55, [true, false]], [5, [true, true]]]) {
        let index = { buckets: [] };
        for (const side of [-1, 1]) {
            const wall = makeRectangularFootprint(0.5 + side * (gap / 2 + 4) / W, 0.5 + 8 / H,
                metresToWorld(8), metresToWorld(10), 0);
            index = withParkedVehicle(index, wall);
        }
        const passed = [0, 1].map(era => chooseMountedCourse({
            x: [0.5], y: [0.5], role: [ROLE.CHARIOT], unitEra: [era], chargeTimer: [1],
            chargeDirX: [0], chargeDirY: [0], _siteNavigation: index,
        }, 0, 0, () => true));
        assert.deepEqual(passed, expected, String(gap));
    }
});

test('坐骑沿八个方向起步、绕开阻挡及恢复行进时，转角和探路距离与地图长宽比无关', () => {
    for (let n = 0; n < 8; n++) {
        const yaw = n * Math.PI / 4;
        const dx = Math.sin(yaw) / W, dy = Math.cos(yaw) / H;
        const sim = { x: [0.5], y: [0.5], vx: [dx * 8], vy: [dy * 8], yaw: [yaw],
            role: [ROLE.TANK], unitEra: [1], chargeTimer: [0.5], chargeDirX: [0], chargeDirY: [0] };
        const heading = () => Math.atan2(sim.chargeDirX[0] * W, sim.chargeDirY[0] * H);
        for (const metres of [10, 0, -10]) {
            close(signedAngle(mountedHeading(sim, 0, 0.5 + dx * metres, 0.5 + dy * metres) - yaw), 0);
        }
        const samples = [];
        assert.ok(chooseMountedCourse(sim, 0, yaw, (x, y) => {
            samples.push(Math.hypot((x - 0.5) * W, (y - 0.5) * H));
            return samples.length > 1;
        }));
        close(samples[0], 2.625);
        close(samples.at(-1), 5.25);
        close(signedAngle(heading() - yaw), 0.16);
        assert.ok(continueMountedCourse(sim, 0, 0.5 - dx, 0.5 - dy, () => true));
        close(signedAngle(heading() - yaw), 0.16);
        assert.equal(continueMountedCourse(sim, 0, 0.5, 0.5, () => false), false);
    }
});

test('高速坐骑急转时先减速，切向速度、侧向加速度和行进弧长均有界', () => {
    const dt = 0.05;
    let state = { x: 0.5, y: 0.5, speed: 9, yaw: 0 };
    for (let step = 0; step < 40; step++) {
        const next = integrateGroundDrive({ ...state, drive, vx: 9 / W, vy: 0, dt, reverseAllowed: false });
        const turn = signedAngle(next.yaw - state.yaw);
        const travel = (state.speed + next.speed) * dt / 2;
        assert.ok(next.speed >= 0 && next.speed >= state.speed - drive.brake * dt - 1e-7);
        assert.ok(turn >= 0 && turn * state.speed / dt <= drive.grip + 1e-7);
        close(Math.hypot((next.x - state.x) * W, (next.y - state.y) * H),
            turn > 1e-7 ? travel * 2 * Math.sin(turn / 2) / turn : travel);
        state = next;
    }
    assert.ok(state.yaw > 0.9 && state.yaw < Math.PI / 2);
});

test('坐骑只在制动距离内避让，贴墙静止时也能转向离开', () => {
    const clear = (_x, y) => y < 0.5 + 6 / H;
    const blocked = speed => mountedPathBlocked(null, 0.5, 0.5, 0, speed, drive.brake, 0.05, 0, clear);
    assert.equal(blocked(9), true);
    assert.equal(blocked(2), false);
    const pivot = integrateGroundDrive({ x: 0.5, y: 0.5, yaw: 0, speed: 0, dt: 0.05, drive,
        vx: Math.sin(0.4) / W, vy: Math.cos(0.4) / H, goalDistance: 0, reverseAllowed: false });
    assert.ok(pivot.yaw > 0 && pivot.yaw <= drive.pivot * 0.05);
    assert.deepEqual([pivot.x, pivot.y, pivot.speed], [0.5, 0.5, 0]);
});
