import test from 'node:test';
import assert from 'node:assert/strict';
import { getEraRoleSpec, isRoleUnlockedForEra } from '../../src/game/eraCatalog.js';
import { BATTLEFIELD_ROLES as R, CARRY_KINDS as C, BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { footVelocityBlend, movementSpeedMetres } from '../../src/game/battlefield/unitLocomotion.js';
import { getGroundDriveProfile, getGroundWheelbase, groundSpeedToPlane, integrateGroundDrive,
    signedAngle } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { updateUnitStridePhases } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { stepSurfaceConvoyRoute } from '../../src/game/battlefield/logistics/surfaceConvoyMotion.js';
import { advanceAirLeg } from '../../src/game/battlefield/logistics/airConvoyMotion.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';

test('metric push-off limits for every playable biped, on either axis, diagonal, loaded and reversing', t => {
    let count = 0;
    for (const role of Object.values(R)) for (let era = 0; era < 5; era++) {
        if (!isRoleUnlockedForEra(role, era)) continue;
        const spec = getEraRoleSpec(role, era);
        if (spec.isVehicle || spec.isMounted) continue;
        count++;
        for (const yaw of [0, Math.PI / 4, Math.PI / 2, -1.8]) {
            const [dx, dy] = groundSpeedToPlane(4.3, yaw);
            const sim = { role: [role], vx: [0], vy: [0], carryKind: [C.NONE] };
            const push = () => movementSpeedMetres(dx, dy) * footVelocityBlend(sim, 0, dx, dy, dt, 0.8) / dt;
            const free = push();
            assert.ok(Math.abs(free - 6) < 1e-6);
            sim.carryKind[0] = C.GRAIN;
            assert.ok(push() < free);
            sim.carryKind[0] = C.NONE;
            sim.vx[0] = -dx / 4; sim.vy[0] = -dy / 4;
            assert.ok(Math.abs(push() - 9) < 1e-6);
            sim.vx[0] = -dx * 6; sim.vy[0] = -dy * 6;
            assert.equal(footVelocityBlend(sim, 0, dx, dy, dt, 0.7), 0.7, 'external impulse keeps its own damping');
        }
    }
    t.diagnostic(count + ' human and stylized biped variants');
    assert.ok(count >= 64);
});

test('every mounted and ground vehicle profile limits actual lateral acceleration even before braking ends', t => {
    let count = 0;
    for (let era = 0; era < 5; era++) for (const role of Object.values(R)) {
        if (!isRoleUnlockedForEra(role, era)) continue;
        const spec = getEraRoleSpec(role, era);
        if (!spec.isVehicle && !spec.isMounted) continue;
        const drive = getGroundDriveProfile(role, era, spec);
        const wheelbase = getGroundWheelbase(role, era, drive);
        for (const traction of [0.42, 1]) {
            const speed = 11, yaw = 3.14;
            const [vx, vy] = groundSpeedToPlane(9, yaw + 1.4);
            const step = integrateGroundDrive({ x: 0.5, y: 0.5, yaw, speed, dt, vx, vy, drive, wheelbase, traction });
            const turn = signedAngle(step.yaw - yaw);
            const arc = (speed + step.speed) * dt / 2;
            assert.ok(turn > 0 && turn * speed * speed / arc <= drive.grip * traction + 1e-7);
            assert.ok(Math.abs(step.speed - speed) <= dt * drive.brake + 1e-6);
            assert.ok(Math.abs(step.steer) <= drive.steerLimit + 1e-6);
        }
        count++;
    }
    t.diagnostic(count + ' ground and mounted profiles');
    assert.ok(count >= 24);
});

test('wheeled travel and yaw accumulate across wrap, not redeployment', () => {
    const sim = { aliveIndices: [0], aliveListLen: 1, alive: [1], role: [R.CHARIOT], unitEra: [3],
        x: [0.5], prevX: [0.5], y: [0.5 - 0.22 / H], prevY: [0.5], yaw: [-Math.PI + 0.02], prevYaw: [Math.PI - 0.02],
        groundTurn: [0], groundTravel: [0], stridePhase: [0], prevStridePhase: [0] };
    updateUnitStridePhases(sim);
    assert.ok(Math.abs(sim.groundTurn[0] - 0.04) < 1e-6);
    const travel = sim.groundTravel[0];
    assert.ok(travel > 0);
    sim.y[0] = 0.7;
    updateUnitStridePhases(sim);
    assert.equal(sim.groundTravel[0], travel);
    assert.ok(Math.abs(sim.groundTurn[0] - 0.04) < 1e-6);
});

test('surface body spans both sides of a bend, stays on the fixed route, and brakes into its stop', () => {
    const x = 0.5 + 42 / W, y = 0.5 + 46 / H;
    const train = { mode: 'rail', x: 0.5, y: 0.5, yaw: 0, waypointIdx: 1,
        speed: 9 / Math.sqrt(W * H), waypoints: [[0.5, 0.5], [0.5, y], [x, y]] };
    let state = 'moving', steps = 0, wasTurning = false;
    while (state === 'moving' && steps++ < 1800) {
        const prev = train.yaw;
        const speed = movementSpeedMetres(train.vx ?? 0, train.vy ?? 0);
        state = stepSurfaceConvoyRoute({}, train, dt);
        const current = movementSpeedMetres(train.vx, train.vy);
        const turn = Math.abs(signedAngle(train.yaw - prev));
        assert.ok(turn * Math.max(speed, current) / dt <= 1.25 + 1e-7);
        assert.ok(speed - current <= 1.75 * dt * 2 + 1e-5);
        assert.ok(train.x === 0.5 || train.y === y);
        if (train.y < y && turn > 0) wasTurning = true;
    }
    assert.ok(wasTurning);
    assert.equal(state, 'arrived');
    assert.ok(Math.hypot((train.x - x) * W, (train.y - y) * H) < 0.065);
});

test('an airborne transport respects its lateral budget and holds the full pose on a paused runway', () => {
    const plane = { x: 0.5, y: 0.5, yaw: 0, vx: 0, vy: 36 / H, z: 0.036 };
    const waypoint = [0.63, 0.4], cruise = 52 / Math.sqrt(W * H);
    const before = { ...plane };
    advanceAirLeg(plane, waypoint, cruise, 0, true);
    assert.deepEqual(plane, before);
    for (let tick = 0; tick < 110; tick++) {
        const speed = movementSpeedMetres(plane.vx, plane.vy);
        const step = advanceAirLeg(plane, waypoint, cruise, dt, false);
        assert.ok(Math.abs(step) * Math.max(speed, movementSpeedMetres(plane.vx, plane.vy)) / dt <= 9.81 * Math.tan(0.52) + 1e-8);
    }
});
