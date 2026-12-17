import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, BATTLEFIELD_STEP_DT as dt, CARRY_KINDS as CARRY, SOCIETY_TASK_STATES as TASK,
    UNIT_ORDER_MODES as ORDER } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { getUnitExertionDelta, getUnitPerformance } from '../../src/game/battlefield/unitPerformance.js';
import { civilianGaitSpeed, interactionSpeed, movementSpeedMetres, regularGaitSpeed } from '../../src/game/battlefield/unitLocomotion.js';
import { crewFatigue, travelPace } from '../../src/game/battlefield/movementPace.js';
import { steerUnitToward } from '../../src/game/battlefield/society/societyLocalMovement.js';
import { normalizeAngle, walkingPivot } from '../../src/game/battlefield/society/walkingTurn.js';
import { planWalkingExit, sideStep } from '../../src/game/battlefield/society/walkingDetour.js';
import { computeRegularUnitDesiredVelocity, integrateRegularUnitMotion } from '../../src/game/battlefield/simulation/battlefieldUnitMovement.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { stepUnitBlackboardDecay } from '../../src/game/battlefield/simulation/battlefieldTargeting.js';
import { LIMB_INJURY } from '../../src/game/battlefield/simulation/medicalWounds.js';
import { updateRoadVehicleMotion } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { PLANE_WIDTH_METRES as width, PLANE_HEIGHT_METRES as height } from '../../src/game/battlefield/navigation/planarCourse.js';

const open = () => true;
const terrainCost = new Float32Array([1]);
const flat = { width: 1, height: 1, terrainCost, regionGrid: new Int16Array(1), mountainMask: new Uint8Array(1) };

function fixture(role = ROLE.WORKER) {
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 27 });
    const index = sim.spawnUnit({ factionId: 'blue', role, eraIndex: 3, exactPosition: true, x: 0.5, y: 0.5 });
    sim._rebuildSpatialHash(true);
    return { sim, index };
}

test('岸边受阻的运粮人按负重步速步行退出，改变任务即放弃旧绕行点', () => {
    const { sim, index: i } = fixture(ROLE.CIVILIAN);
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY.GRAIN;
    const coast = { width: 5, height: 5, hasSea: true, seaDist: new Uint8Array(25).fill(1), regionGrid: new Int16Array(25) };
    coast.regionGrid[11] = -1;
    coast.seaDist[10] = 6; // An apparent shortcut on the other side of a water cell.
    coast.seaDist[13] = 4;
    const tx = 0.5, ty = 0.55;
    planWalkingExit(sim, i, coast, tx, ty, open);
    assert.equal(sim.x[i], 0.5);
    assert.equal(sim.y[i], 0.5);
    assert.ok(sim._societyPathByUnit.get(i).exit[0] > 0.5);
    let walked = 0;
    for (let n = 0; n < 34 && walked < 10; n++) {
        sim.stepCount++;
        const x = sim.x[i], y = sim.y[i];
        steerUnitToward(sim, i, tx, ty, 0.006, dt, open, terrainCost, 1, 1);
        sim.simTimeSec += dt;
        if (walkingPivot(sim, i)) {
            assert.equal(sim.x[i], x);
            assert.equal(sim.y[i], y);
            continue;
        }
        assert.ok(sim.x[i] > x);
        walked++;
        assert.ok(movementSpeedMetres(sim.x[i] - x, sim.y[i] - y) <= dt * 1.21);
    }
    assert.equal(walked, 10);
    steerUnitToward(sim, i, 0.6, 0.6, 0.006, dt, open, terrainCost, 1, 1);
    assert.equal(sim._societyPathByUnit.has(i), false);
});

test('负重掉头先减速，双脚转过最短弧后才起步，旧转身不会传给复用槽位', () => {
    for (const role of [ROLE.WORKER, ROLE.CIVILIAN]) {
        const { sim, index: i } = fixture(role);
        sim.carryKind[i] = role === ROLE.WORKER ? CARRY.MATERIALS : CARRY.GRAIN;
        sim.taskState[i] = role === ROLE.WORKER ? TASK.WORKER_HAUL_TO_SITE : TASK.CIV_HAUL_HARVEST;
        const sign = role === ROLE.WORKER ? 1 : -1;
        sim.yaw[i] = 1.9 * sign;
        sim.vx[i] = Math.sin(sim.yaw[i]) / width;
        sim.vy[i] = Math.cos(sim.yaw[i]) / height;
        let turning = 0, braking = 0, restarted = false;
        for (let n = 0; n < 35; n++) {
            sim.stepCount++;
            const x = sim.x[i], y = sim.y[i], yaw = sim.yaw[i];
            steerUnitToward(sim, i, 0.5 - sign * 16 / width, 0.5, 0.006, dt, open, terrainCost, 1, 1);
            const angle = normalizeAngle(sim.yaw[i] - yaw);
            assert.ok(Math.abs(angle) <= 3 * dt + 1e-6);
            const arc = walkingPivot(sim, i);
            if (arc) {
                turning++;
                assert.ok(angle * sign > 0);
                assert.equal(sim.x[i], x);
                assert.equal(sim.y[i], y);
                assert.equal(movementSpeedMetres(sim.vx[i], sim.vy[i]), 0);
                sim.unitUid[i]++;
                assert.equal(walkingPivot(sim, i), null);
                sim.unitUid[i]--;
            } else if (turning) {
                assert.ok(sign * sim.vx[i] < 0);
                restarted = true;
                break;
            } else {
                braking++;
                assert.ok(sign * sim.vx[i] > 0);
            }
        }
        assert.ok(braking > 0 && turning >= 18 && restarted);
    }
});

test('狭窄拐角的侧步按实际米数旋转，身体朝向跟随新速度，无路时停步', () => {
    const { sim, index: i } = fixture();
    for (let accept = 1; accept <= 5; accept++) {
        sim.x[i] = sim.y[i] = 0.5;
        sim.vx[i] = 0;
        sim.vy[i] = 1.2 / height;
        let tries = 0;
        sideStep(sim, i, () => ++tries === accept, dt);
        const speed = accept > 4 ? 0 : 1.2;
        assert.ok(Math.abs(movementSpeedMetres(sim.vx[i], sim.vy[i]) - speed) < 1e-5);
        assert.ok(Math.abs((sim.x[i] - 0.5 - sim.vx[i] * dt) * width) < 0.0002);
        assert.ok(Math.abs((sim.y[i] - 0.5 - sim.vy[i] * dt) * height) < 0.0002);
    }
});

test('worker pacing uses physical metres on either map axis, honours task changes and stops at rest', t => {
    const { sim, index: i } = fixture();
    function move(task, metres, fatigue, north = false, cargo = CARRY.NONE) {
        sim.x[i] = sim.y[i] = 0.5;
        sim.vx[i] = sim.vy[i] = 0;
        sim.fatigue[i] = fatigue;
        sim.taskState[i] = task;
        sim.carryKind[i] = cargo;
        const x = 0.5 + (north ? 0 : metres / width);
        const y = 0.5 + (north ? metres / height : 0);
        for (let step = 0; step < 30; step++)
            steerUnitToward(sim, i, x, y, 0.006, dt, open, terrainCost, 1, 1, null, 0.0001);
        return movementSpeedMetres(sim.vx[i], sim.vy[i]);
    }
    const idle = move(TASK.IDLE, 50, 0);
    const near = move(TASK.WORKER_FETCH_MAT, 7, 0);
    const far = move(TASK.WORKER_FETCH_MAT, 50, 0);
    const tired = move(TASK.WORKER_FETCH_MAT, 50, 1);
    const load = move(TASK.WORKER_HAUL_TO_SITE, 50, 0, false, CARRY.MATERIALS);
    const flee = move(TASK.CIV_FLEE_REFUGE, 50, 0);
    assert.ok(idle < near && near < far && far < flee);
    assert.ok(idle <= tired && tired < far && load < far);
    assert.ok(Math.abs(move(TASK.WORKER_FETCH_MAT, 50, 0, true) - far) < 1e-5);
    assert.ok(Math.abs(idle - 0.864) < 0.001 && Math.abs(flee - 3.85) < 0.001);
    assert.equal(move(TASK.IDLE, 0, 0), 0);
    t.diagnostic('m/s idle, 7 m job, 50 m job, exhausted, loaded, emergency = ' +
        [idle, near, far, tired, load, flee].map(v => v.toFixed(3)).join(', '));
});

test('pioneers hurry to line work empty-handed, keep load limits and release urgency for the next unit', () => {
    const { sim, index: i } = fixture(ROLE.PIONEER);
    const other = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, exactPosition: true, x: 0.5, y: 0.5 });
    const site = { id: 'job', kind: WORLD_SITE_KINDS.SANDBAG_WALL, ownerFactionId: 'blue', defensiveLineId: 1,
        status: 'constructing', planeX: 0.5 + 60 / width, planeY: 0.5 };
    const state = { worldSites: { byId: { job: site } } };
    sim._siteIndex.coverWorkByFaction.set('blue', [site]);
    const goal = sim._desVelOut;
    const scan = { nearestHostile: -1, assaultSiteIdx: -1, hasTargetSite: false };
    function pace(index) {
        const role = sim.role[index];
        const spec = getEraRoleSpec(role, 3);
        computeRegularUnitDesiredVelocity(sim, index, role, spec, sim.factionIdx[index], 0, ORDER.LOOSE_PATROL,
            sim.x[index], sim.y[index], 0, 0, dt, state, flat, scan, false, open, goal);
        return regularGaitSpeed(sim, index, spec, ORDER.LOOSE_PATROL, false, goal.metres, goal.assigned, goal.urgentWork);
    }

    const profile = getUnitPerformance(ROLE.PIONEER);
    assert.equal(pace(i), profile.jog);
    assert.equal(sim.taskState[i], TASK.WORKER_BUILD_OR_REPAIR);
    assert.equal(sim.taskTimer[i], 0);
    assert.equal(pace(other), getUnitPerformance(ROLE.RIFLEMAN).stroll);
    assert.equal(goal.urgentWork, false);
    sim.fatigue[i] = 1;
    assert.ok(pace(i) < profile.jog);
    sim.fatigue[i] = 0;
    sim.carryKind[i] = CARRY.MATERIALS;
    assert.equal(pace(i), profile.loaded);
    assert.equal(sim.taskState[i], TASK.WORKER_HAUL_TO_SITE);
    sim.carryKind[i] = CARRY.NONE;
    delete site.defensiveLineId;
    assert.equal(pace(i), profile.march);
    sim.x[i] = site.planeX - 16 / width;
    assert.ok(pace(i) < profile.march);
});

test('步兵后退射击时面向敌人，以受限速度倒走', () => {
    const { sim, index: i } = fixture(ROLE.RIFLEMAN);
    const spec = getEraRoleSpec(ROLE.RIFLEMAN, 3);
    sim.yaw[i] = 0;
    const initialStride = sim.stridePhase[i];
    for (let k = 0; k < 40; k++) {
        integrateRegularUnitMotion(sim, i, spec, ORDER.RETREAT, sim.x[i], sim.y[i], dt, flat, open,
            0, -spec.speed, 0, 0, false, true, false, { metres: 65 }, true);
    }
    assert.ok(sim.y[i] < 0.5);
    assert.equal(sim.yaw[i], 0);
    assert.ok(sim.stridePhase[i] < initialStride);
    assert.ok(movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 1.6);
});

test('fatigue accrues from actual movement and recovers, without restoring injured gait to the healthy floor', () => {
    const { sim, index: i } = fixture(ROLE.RIFLEMAN);
    const spec = getEraRoleSpec(ROLE.RIFLEMAN, 3);
    const step = (mode, desired) => {
        integrateRegularUnitMotion(sim, i, spec, mode, sim.x[i], sim.y[i], dt, flat, open, desired, 0, 0, 0, false, false, false,
            { metres: 65 });
        stepUnitBlackboardDecay(sim, dt);
    };
    const velocity = () => movementSpeedMetres(sim.vx[i], sim.vy[i]);
    for (let k = 0; k < 40; k++) step(ORDER.ROUTING, spec.speed);
    const fresh = velocity();
    for (let k = 0; k < 900; k++) step(ORDER.ROUTING, spec.speed);
    assert.ok(sim.fatigue[i] > 0.6 && fresh > velocity() * 1.2);
    for (let k = 0; k < 520; k++) step(ORDER.LOOSE_PATROL, 0);
    assert.ok(velocity() < 0.001 && sim.fatigue[i] === 0);
    const idle = regularGaitSpeed(sim, i, spec, ORDER.LOOSE_PATROL, false, 100);
    sim.medicalWoundsByUnit.set(i, { uid: sim.unitUid[i], missingLimbs: LIMB_INJURY.LEFT_LEG });
    assert.ok(regularGaitSpeed(sim, i, spec, ORDER.LOOSE_PATROL, false, 100) < idle * 0.40);
});

test('limits remain finite across every era and role, including exhausted or legacy records', () => {
    const { sim, index: i } = fixture();
    for (const role of Object.values(ROLE)) for (let era = 0; era < 5; era++) {
        sim.role[i] = role;
        sim.unitEra[i] = era;
        const spec = getEraRoleSpec(role, era);
        const profile = getUnitPerformance(role);
        for (const order of Object.values(ORDER)) {
            sim.fatigue[i] = 0;
            const peak = regularGaitSpeed(sim, i, spec, order, true, 120);
            sim.fatigue[i] = 1;
            const tired = regularGaitSpeed(sim, i, spec, order, true, 120);
            assert.ok(tired > 0 && peak >= tired && peak <= (profile.run ?? 14), role + '/' + era);
        }
    }
    assert.equal(travelPace(1, 3, Infinity, -1), 3);
    assert.equal(travelPace(1, 3, NaN, 2, 0.2), 1);
    assert.equal(travelPace(1, 0, 100, 0), 0);
    sim.role[i] = ROLE.CIVILIAN;
    sim.taskState[i] = TASK.CIV_FLEE_REFUGE;
    sim.carryKind[i] = CARRY.GRAIN;
    assert.ok(civilianGaitSpeed(sim, i, true, 100) <= getUnitPerformance(ROLE.CIVILIAN).loaded);
    assert.ok(interactionSpeed(sim, i, 2.4, 10) > interactionSpeed(sim, i, 2.4, 0.5));
});

test('driver fatigue ignores reused seats, and a rested draft horse can recover after a long haul', () => {
    const { sim, index } = fixture();
    const seat = { index, uid: sim.unitUid[index], phase: 'seated' };
    sim.fatigue[index] = 0.8;
    assert.ok(crewFatigue(sim, { members: [seat] }) > 0.79);
    seat.uid++;
    assert.equal(crewFatigue(sim, { members: [seat] }), 0);
    const c = { eraIndex: 0, mode: 'road', x: 0.5, prevX: 0.5, y: 0.5, yaw: 0, status: 'enroute', cargoScale: 1 };
    for (let k = 0; k < 900; k++) {
        c.prevY = c.y;
        c.y += dt * 2.5 / height;
        updateRoadVehicleMotion(c, dt);
    }
    assert.ok(c.draftFatigue > 0.1);
    c.prevY = c.y;
    for (let k = 0; k < 200; k++) updateRoadVehicleMotion(c, dt);
    assert.equal(c.draftFatigue, 0);
});

test('inspection uses the same speed limits and exertion recovers on a stroll but grows on a long march', () => {
    const { sim, index } = fixture(ROLE.WORKER);
    const unit = getUnitPerformance(ROLE.WORKER);
    sim.fatigue[index] = 0.74;
    const info = sim.getUnitDetailSnapshot(index, { factions: {} });
    assert.equal(info.fatiguePct, 74);
    assert.equal(info.movementBounds.maximum, unit.run);
    assert.equal(info.movementBounds.minimum, civilianGaitSpeed(sim, index, false, 45));
    const delta = speed => getUnitExertionDelta(unit, false, false, speed, dt);
    assert.ok(delta(0) < delta(unit.stroll) && delta(unit.stroll) < 0);
    assert.ok(delta(unit.march) > 0 && delta(unit.march) < delta(unit.run));
});
