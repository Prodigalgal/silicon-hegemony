import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getRepairStand } from '@silicon-hegemony/core/game/battlefield/simulation/repairWorkSite.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../../src/map-webgl3d/webglSandtableLayout.js';
function probe(era, slope, fatigue = 0) {
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ capacity: 32 });
    const entries = [['hammer', -1], ['spade', 0.1], ['beam', 0.33], ['mallet', 0.65], ['float', 0.93], ['hoe'], ['spanner']];
    sim._lastStateRef = { worldSites: { byId: {} } };
    const checks = entries.map(([prop, progress], n) => {
        const role = prop === 'hoe' ? R.CIVILIAN : prop === 'spanner' ? R.REPAIR_TECHNICIAN : R.WORKER;
        const i = sim.spawnUnit({ role, factionId:'blue', eraIndex: era, x: 0.44 + n * 0.01, y: 0.5, exactPosition: true });
        assert.ok(i >= 0);
        assert.equal(sim.role[i], role);
        sim.yaw[i] = sim.prevYaw[i] = 0.35;
        sim.fatigue[i] = fatigue;
        if (role === R.WORKER) sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
        if (role === R.CIVILIAN) sim.taskState[i] = TASK.CIV_FARMING;
        let repair;
        if (role === R.REPAIR_TECHNICIAN) {
            const vehicle = sim.spawnUnit({ role: R.CHARIOT, eraIndex: 3, factionId: 'blue', exactPosition: true, x: 0.51, y: 0.5 });
            const workPort = { side: -1, forward: -0.15 };
            const stand = getRepairStand(sim, vehicle, workPort);
            [sim.x[i], sim.y[i]] = stand.point;
            [sim.prevX[i], sim.prevY[i]] = stand.point;
            sim.yaw[i] = sim.prevYaw[i] = stand.yaw;
            sim.repairTechnicians.set(i, { target: vehicle, uid: sim.unitUid[i] });
            repair = { phase: 'field', uid: sim.unitUid[vehicle], mechanic: i, mechanicUid: sim.unitUid[i], workPort };
            sim.groundRepairByVehicle.set(vehicle, repair);
        }
        if (progress > 0) {
            sim.taskTargetSiteId[i] = 'site' + n;
            sim._lastStateRef.worldSites.byId['site'+n] = {status:'constructing',buildProgress:progress,planeX:sim.x[i],planeY:0.51};
        }
        return {prop, progress, role, i, repair, right:0, left:0, min:1, count:0};
    });
    const ground = (x,y) => (y - 0.5) * SANDTABLE_DEPTH * slope;
    const a = new Vector3(), b = new Vector3(), goal = new Vector3(), matrix = new Matrix4();
    for (let step = 0; step <= 60; step++) {
        const frame = step / 60;
        sim.simTimeSec = frame * 2.5 + 0.01;
        for (const c of checks) {
            sim.taskTimer[c.i] = (1-frame) * (c.progress>=0 ? 0.85 : 1.05);
            if (c.repair) c.repair.fieldElapsed = c.repair.prevFieldElapsed = 0.21 + frame * 3.65;
        }
        layer.sync({battlefieldSim:sim, detailScale:3, sampleSurfaceElev:ground, enabled:true, renderDt:1/60});
        for (const c of checks) {
            const bucket = layer.getUnitBucket(c.role,era);
            const slot = bucket.unitIndices.indexOf(c.i);
            const model = layer._hands.props.get(c.prop + '-' + era);
            if (!model?.mesh.count) continue;
            c.count++;
            sampleHandPositions(bucket, slot, sim.simTimeSec, a, b);
            model.mesh.getMatrixAt(0,matrix);
            for(const side of ['left','right']){
                if (!model.grips[side]) continue;
                goal.fromArray(model.grips[side]).applyMatrix4(matrix);
                const drift = goal.distanceTo(side === 'left'?a:b)*16;
                if(drift>c[side]){c[side] = drift;c[side+'Frame'] = frame;}
            }
            goal.set(0,0,0).applyMatrix4(matrix);
            c.min = Math.min(c.min, 16*(goal.y - ground(goal.x/SANDTABLE_WIDTH+0.5,goal.z/SANDTABLE_DEPTH+0.5)));
        }
    }
    for (const c of checks) sim.taskState[c.i] = TASK.IDLE;
    sim.repairTechnicians.clear();
    layer.sync({ battlefieldSim: sim, detailScale: 3, sampleSurfaceElev: ground });
    for (const { mesh } of layer._hands.props.values()) assert.equal(mesh.count, 0, mesh.name);
    layer.dispose();
    return checks;
}

test('seven props sit on the grips through each cycle, fresh or tired, on flat and sloped terrain in every era', t => {
    let worst = 0;
    for (let era = 0; era <= 4; era++) {
        for (const fatigue of [0, 1]) for (const slope of [-0.21, -0.12, 0, 0.21]) {
            for (const sample of probe(era, slope, fatigue)) {
                const report = JSON.stringify({ era, slope, fatigue, ...sample });
                worst = Math.max(worst, sample.left, sample.right);
                assert.equal(sample.count, 61, report);
                assert.ok(sample.left < 0.015 && sample.right < 0.015, report);
                if (['spade', 'hoe'].includes(sample.prop)) assert.ok(sample.min > -0.003 && sample.min < 0.016, report);
            }
        }
    }
    t.diagnostic('Maximum grip deviation ' + (worst * 1000).toFixed(3) + ' mm');
});
