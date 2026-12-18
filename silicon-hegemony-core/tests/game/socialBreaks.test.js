import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK, UNIT_INTENT_KINDS as INTENT } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_HEIGHT_METRES as H, PLANE_WIDTH_METRES as W } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getSocialFocus, stepSocialBreak, trackGreeting } from '../../src/game/battlefield/society/socialBreaks.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

function pair(x = 1.1, y = 1.1) {
    const sim = new BattlefieldSimulation({ capacity: 8 });
    for (const i of [0, 1]) {
        sim.alive[i] = 1;
        sim.unitUid[i] = 101 + i;
        sim.role[i] = i === 0 ? ROLE.CIVILIAN : ROLE.WORKER;
        sim.taskState[i] = TASK.SOCIAL_GATHER;
        sim.taskTimer[i] = 4;
        sim.x[i] = sim.goalX[i] = 0.5 + i * x / W;
        sim.y[i] = sim.goalY[i] = 0.5 + i * y / H;
    }
    const frame = { sim, cellHead: [0], nextUnit: [1, -1], hashW: 1, hashH: 1, dt: 0.1, isCellPassable: () => true,
        state: {}, RW: 1, RH: 1, terrainCost: [1] };
    const step = () => {
        for (const i of [0, 1]) stepSocialBreak(frame, { i, spec: { speed: 0.012 } });
        sim.simTimeSec += frame.dt;
    };
    return { sim, frame, step };
}

test('break partners turn face to face in metres, persist across save and reject reused slots', () => {
    const { sim, step } = pair();
    for (let i = 0; i < 18; i += 1) step();
    assert.equal(getSocialFocus(sim, 0), 1);
    assert.equal(getSocialFocus(sim, 1), 0);
    assert.ok(Math.abs(sim.yaw[0] - Math.PI / 4) < 0.005);
    assert.ok(Math.abs(sim.yaw[1] + 3 * Math.PI / 4) < 0.005);
    assert.equal(sim.intentKind[0], INTENT.SOCIAL_CHAT);
    const snapshot = captureBattlefieldSnapshot(sim);
    const copy = new BattlefieldSimulation({ capacity: 8 });
    hydrateBattlefieldSnapshot(copy, snapshot);
    assert.equal(getSocialFocus(copy, 0), 1);
    copy.unitUid[1] += 50;
    assert.equal(getSocialFocus(copy, 0), -1);
    assert.equal(getSocialFocus(copy, 1), -1);
    delete snapshot.units.socialPeerSlot;
    delete snapshot.units.socialPeerUid;
    hydrateBattlefieldSnapshot(copy, snapshot);
    assert.equal(getSocialFocus(copy, 0), -1);
});

test('people walk into conversational range, stop talking when assigned work and never speak through barriers', () => {
    const { sim, step } = pair(3.8, 0);
    step();
    assert.ok(sim.x[0] > 0.5 && sim.x[0] < 0.5 + 0.16 / W);
    assert.equal(getSocialFocus(sim, 0), -1);
    for (let i = 0; i < 24; i += 1) step();
    assert.equal(getSocialFocus(sim, 0), 1);
    assert.ok((sim.x[1] - sim.x[0]) * W > 1.3);
    sim.taskState[1] = TASK.WORKER_BUILD_OR_REPAIR;
    assert.equal(getSocialFocus(sim, 0), -1);
    const blocked = pair(), working = pair(), passenger = pair(), busy = pair();
    blocked.frame.isCellPassable = () => false;
    working.sim.taskState[1] = TASK.WORKER_BUILD_OR_REPAIR;
    passenger.sim.embarkedFerryId[1] = 17;
    busy.sim.equipmentCrewByUnit.set(1, { equipment: 3 });
    for (const setup of [pair(16, 0), pair(0, 12), blocked, working, passenger, busy]) {
        stepSocialBreak(setup.frame, { i: 0, spec: { speed: 0.012 } });
        assert.equal(getSocialFocus(setup.sim, 0), -1);
        assert.notEqual(setup.sim.intentKind[0], INTENT.SOCIAL_CHAT);
    }
});

test('militia greet nearby allies only and keep tracking the original person', () => {
    const { frame, sim } = pair(6, 0);
    sim.role.set([ROLE.MILITIA, ROLE.CAPTAIN]);
    sim.taskState[0] = TASK.MILITIA_SALUTE;
    assert.equal(trackGreeting(frame, 0, true), false);
    sim.x[1] = 0.5 + 3 / W;
    assert.equal(trackGreeting(frame, 0, true), true);
    assert.ok(sim.yaw[0] > 0 && sim.yaw[0] <= 0.39);
    sim.embarkedFerryId[1] = 3;
    assert.equal(trackGreeting(frame, 0), false);
    assert.equal(getSocialFocus(sim, 0), -1);
});
