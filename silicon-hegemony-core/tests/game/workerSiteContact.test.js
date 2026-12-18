import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, SOCIETY_TASK_STATES as TASK, ROLE_SPEC_BY_CODE, CARRY_KINDS } from '../../src/game/battlefield/battlefieldCatalog.js';
import { makeRectangularFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { CONSTRUCTION_PULSE_SEC } from '../../src/game/sovereignty/siteConstructionWork.js';
import { metresToWorld as m } from '../../src/game/physicalScale.js';
import { workTimerRate, TOOL_PICKUP_SEC, toolPickupRate } from '../../src/game/battlefield/society/activityTiming.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { workerAtFace } from '../../src/game/battlefield/society/workerSiteContact.js';
import { stepSocietyWorker } from '../../src/game/battlefield/society/societyWorkers.js';
import { SITE_DROP_SEC, constructionDropPose, remainingBatch, sweepConstructionBoxes } from '../../src/game/battlefield/society/constructionDelivery.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { WORK_MATERIAL_UNITS } from '../../src/game/battlefield/society/workMaterialLedger.js';

function fixture(distance, { progress = 0.31, fatigue = 0, yaw = 0.72, loaded = false } = {}) {
    const sim = new BattlefieldSimulation({ capacity: 8 });
    const wall = makeRectangularFootprint(0.5, 0.5, m(18), m(5), yaw);
    const site = { id: 'shed', ownerFactionId: 'blue', status: 'constructing', planeX: 0.5, planeY: 0.5,
        materialsDelivered: 4, materialsRequired: 4, buildProgress: progress };
    sim._siteIndex.footprintsById.set(site.id, wall);
    const x = d => 0.5 + m(6 * wall.cos - (2.5 + d) * wall.sin) / W;
    const y = d => 0.5 - m(6 * wall.sin + (2.5 + d) * wall.cos) / H;
    const i = sim.spawnUnit({ role: R.WORKER, x: x(distance), y: y(distance), factionId: 'blue', exactPosition: true });
    sim.taskState[i] = loaded ? TASK.WORKER_HAUL_TO_SITE : TASK.WORKER_BUILD_OR_REPAIR;
    sim.taskTargetSiteId[i] = site.id;
    sim.taskTimer[i] = CONSTRUCTION_PULSE_SEC;
    sim.traitFlags[i] = 0;
    sim.fatigue[i] = fatigue;
    sim.yaw[i] = yaw;
    sim.goalX[i] = x(0.82);
    sim.goalY[i] = y(0.82);
    if (loaded) {
        sim.carryKind[i] = CARRY_KINDS.MATERIALS;
        site.materialsDelivered = 0;
        site.buildProgress = 0.08;
        sim.workMaterialOrdersByUnit.set(i, { stage: 'loaded', id: 13, targetSiteId: site.id, factionId: 'blue',
            unitIndex: i, unitUid: sim.unitUid[i], amount: WORK_MATERIAL_UNITS });
    }
    const state = sim._lastStateRef = { worldSites: { byId: { shed: site } } };
    const frame = { sim, dt: 0.05, state, isCellPassable: () => true, terrainCost: [1], RW: 1, RH: 1,
        _footprints: sim._siteIndex.footprintsById, deferStateWrites: true, resolveWorkerTarget: () => site,
        computeWorkPointForTarget: () => [x(0.82), y(0.82)] };
    const tick = () => {
        sim.stepCount++;
        sim.simTimeSec += frame.dt;
        stepSocietyWorker(frame, { i, fid: 'blue', spec: ROLE_SPEC_BY_CODE[R.WORKER], ux: sim.x[i], uy: sim.y[i], ownJobs: [] });
    };
    return { sim, i, tick, site, state, wall, mutations: sim.pendingSocietyMutations };
}

test('a worker must close the gap and face the nearest part of a rotated wall before advancing the timer', () => {
    for (const distance of [0.37, 3.8]) {
        const { i, sim, tick, wall } = fixture(distance);
        const initial = sim.taskTimer[i];
        tick();
        assert.equal(sim.taskTimer[i], initial);
        for (let k = 0; k < 160 && sim.taskTimer[i] === initial; k++) tick();
        assert.ok(sim.taskTimer[i] < initial);
        const gap = siteFootprintDistance(wall, sim.x[i], sim.y[i]);
        assert.ok(gap >= m(0.72) && gap <= m(0.92));
        assert.ok(workerAtFace(wall, sim.x[i], sim.y[i], sim.yaw[i]));
        sim.yaw[i] += Math.PI;
        const remaining = sim.taskTimer[i];
        tick();
        assert.equal(sim.taskTimer[i], remaining);
    }
});

test('the handoff keeps one material order and cannot complete while the worker is still approaching', () => {
    const { sim, i, site, state, mutations, tick } = fixture(3.6, { loaded: true });
    tick();
    assert.equal(sim.taskState[i], TASK.WORKER_HAUL_TO_SITE);
    assert.equal(sim.carryKind[i], CARRY_KINDS.MATERIALS);
    for (let k = 0; k < 160 && sim.taskState[i] !== TASK.WORKER_BUILD_OR_REPAIR; k++) tick();
    assert.equal(sim.taskState[i], TASK.WORKER_BUILD_OR_REPAIR);
    const order = sim.workMaterialOrdersByUnit.get(i);
    for (let k = 0; k < 32 && !order.siteDrop?.elapsed; k++) tick();
    assert.equal(order.siteDrop?.elapsed, 0.05);
    const drop = order.siteDrop;
    assert.ok(Math.abs(Math.cos(drop.face - drop.yaw)) < 1e-5);
    const phases = new Set();
    for (let k = 1; k < Math.round(SITE_DROP_SEC / 0.05); k++) {
        assert.equal(sim.carryKind[i], CARRY_KINDS.MATERIALS);
        assert.equal(sim.constructionBoxes.size, 0);
        assert.equal(mutations.length, 0);
        const pose = constructionDropPose(drop);
        phases.add(pose.open === 1 ? 'release' : pose.open > 0 ? 'open' : pose.unpack > 0 ? 'reach' : 'place');
        tick();
    }
    assert.deepEqual([...phases], ['place', 'reach', 'open', 'release']);
    assert.equal(mutations.length, 1);
    assert.equal(site.materialsDelivered, 0);
    for (let k = 0; k < 30; k++) tick();
    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].orderId, 13);
    assert.equal(mutations[0].type, 'worker_site_progress');
    mutations.push({ ...mutations[0] });
    flushPendingSocietyMutations(sim, state);
    assert.equal(site.materialsDelivered, 1);
    assert.equal(site.materialsStockUsed, WORK_MATERIAL_UNITS);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
    assert.equal(sim.constructionBoxes.size, 1);
    const box = sim.constructionBoxes.get(13);
    assert.equal(remainingBatch(site, box), 1);
    assert.deepEqual([box.x, box.y, box.yaw], [drop.x, drop.y, drop.yaw]);
    tick();
    assert.equal(mutations.length, 0);
    for (let k = 0; k < 430 && sim.constructionBoxes.size; k++) {
        tick();
        flushPendingSocietyMutations(sim, state);
        sweepConstructionBoxes(sim, state);
    }
    assert.equal(sim.constructionBoxes.size, 0);
    assert.ok(Math.abs(site.buildProgress - 0.31) < 1e-5);
});

test('送达回执提交前离开、掉头、工地移动、旋转、扩建或登车，均不消耗建材', () => {
    for (const interrupt of [
        ({ sim, i }) => { sim.x[i] += m(1) / W; },
        ({ sim, i }) => { sim.yaw[i] += 0.2; },
        ({ site }) => { site.planeX += m(1) / W; },
        ({ site }) => { site.modelYaw = Math.PI / 2; },
        ({ site }) => { site.modelExpansion = 1; },
        ({ site }) => { site.waterYaw = Math.PI / 3; },
        ({ sim, i }) => { sim.embarkedFerryId[i] = 2; },
    ]) {
        const f = fixture(0.82, { loaded: true });
        for (let k = 0; k < 80 && !f.mutations.length; k++) f.tick();
        assert.equal(f.mutations.length, 1);
        interrupt(f);
        flushPendingSocietyMutations(f.sim, f.state);
        assert.equal(f.site.materialsDelivered, 0);
        assert.equal(f.sim.constructionBoxes.size, 0);
        assert.equal(f.sim.carryKind[f.i], CARRY_KINDS.MATERIALS);
        assert.equal(f.sim.workMaterialOrdersByUnit.get(f.i).stage, 'returning');
    }
});

test('construction rhythm follows stage and bounded fatigue while equal effort earns equal work', () => {
    for (const [progress, seconds] of [[0.1, 1.15], [0.3, 1.3], [0.7, 0.85], [0.95, 1]]) {
        for (const fatigue of [0, 0.55, 1]) {
            const { tick, sim, site, mutations } = fixture(0.82, { progress, fatigue });
            for (let k = 0; k < 60 && !mutations.length; k++) tick();
            assert.equal(mutations[0].type, 'worker_site_labor');
            assert.equal(mutations[0].seconds, seconds);
            const expected = seconds / (1 - 0.27 * fatigue ** 2);
            assert.ok(Math.abs(sim.simTimeSec - expected) < 0.05, [progress, fatigue, expected, sim.simTimeSec]);
            assert.equal(workTimerRate(site, false, 4), workTimerRate(site, false, 1));
            assert.equal(workTimerRate(site, true, fatigue), 1);
        }
    }
});

test('准备时间不计入施工，疲劳只延长取工具和作业时间', () => {
    for (const fatigue of [0, 0.55, 1]) {
        const { sim, i, tick, site, mutations } = fixture(0.82, { progress: 0.31, fatigue });
        sim.taskTimer[i] = CONSTRUCTION_PULSE_SEC + TOOL_PICKUP_SEC;
        const duration = TOOL_PICKUP_SEC / toolPickupRate(fatigue);
        const steps = Math.ceil(duration / 0.05 - 1e-5);
        for (let k = 0; k < steps; k++) tick();
        assert.ok(Math.abs(sim.taskTimer[i] - CONSTRUCTION_PULSE_SEC) < 1e-5);
        assert.equal(mutations.length, 0);
        assert.equal(site.buildProgress, 0.31);
        for (let n = 0; n < 50 && !mutations.length; n++) tick();
        assert.equal(mutations[0].seconds, 1.3);
        const expected = 1.3 / (1 - 0.27 * fatigue ** 2);
        assert.ok(Math.abs(sim.simTimeSec - steps * 0.05 - expected) < 0.05);
    }
});

test('原有箱子占位时改放另一侧，开盖中途保存并恢复后只交付一次', () => {
    const { sim, i, tick, wall, state, site } = fixture(0.82, { loaded: true, yaw: 0 });
    const first = { x: sim.x[i] + m(0.48) / W, y: sim.y[i], siteX: site.planeX, siteY: site.planeY,
        siteId: site.id, factionId: 'blue', batch: 1, yaw: Math.PI / 2 };
    site.materialsDelivered = 1;
    sim.constructionBoxes.set(12, first);
    for (let n = 0; n < 39; n++) tick();
    const pose = constructionDropPose(sim.workMaterialOrdersByUnit.get(i).siteDrop);
    assert.ok(pose.open > 0 && pose.open < 1);
    hydrateBattlefieldSnapshot(sim, captureBattlefieldSnapshot(sim));
    sim._siteIndex.footprintsById.set(site.id, wall);
    const drop = sim.workMaterialOrdersByUnit.get(i).siteDrop;
    assert.deepEqual(constructionDropPose(drop), pose);
    assert.ok(drop.x < sim.x[i]);
    for (let n = 0; n < 45 && !sim.pendingSocietyMutations.length; n++) tick();
    flushPendingSocietyMutations(sim, state);
    assert.equal(site.materialsDelivered, 2);
    assert.equal(sim.constructionBoxes.size, 2);
    site.buildProgress = 0.31;
    sweepConstructionBoxes(sim, state);
    assert.deepEqual([...sim.constructionBoxes.keys()], [13]);
    site.status = 'ruined';
    sweepConstructionBoxes(sim, state);
    assert.equal(sim.constructionBoxes.size, 0);
});
