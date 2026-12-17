import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { cargoTransferPlan, GRIP_AT, CARGO_EDGE_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { GATE_STANDOFF, ROAD_LOADING } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { metresToWorld, METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { SANDTABLE_DEPTH as D, SANDTABLE_WIDTH as W, worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { CARGO_GRIPS, HELD_CRATE_EDGE } from '../../src/assets/people/cargoCrate.js';
import { samplePivotFoot } from '../../src/assets/animation/pivotFoot.js';

test('turning steps alternate support through the yaw seam and finish at the simulated heading', () => {
    for (const angle of [-3.05, 1.2, 2.7]) {
        const pivot = { start: Math.sign(angle) * 2.8, angle };
        let previous;
        for (let n = 0; n <= 100; n++) {
            const yaw = pivot.start + angle * n / 100;
            const feet = [0, 1].map(side => samplePivotFoot(pivot, Math.atan2(Math.sin(yaw), Math.cos(yaw)), side));
            assert.ok(feet.some(foot => foot.lift < 1e-6));
            if (n === 0 || n === 100) assert.ok(feet.every(foot => Math.abs(foot.yaw - yaw) < 1e-6));
            if (previous) assert.ok(feet.every((foot, i) => Math.abs(foot.yaw - previous[i].yaw) < 0.11));
            previous = feet;
        }
    }
});

function poseAt(sim, id, eraIndex, status, phase, progress) {
    const cart = eraIndex <= 1;
    const cv = { eraIndex, mode: 'road', status };
    const scale = getSurfaceConvoyBodyScale(cv);
    const back = (cart ? ROAD_LOADING.cart : ROAD_LOADING.tailgate).rear * scale + metresToWorld(GATE_STANDOFF);
    const points = { dock: [0.5, 0.5], deck: [0.5, 0.5], accessYaw: 0, support: cart ? 'cart' : 'tailgate',
        scale, vehicle: [0.5, 0.5 + back / D] };
    const transfer = cargoTransferPlan(cv, points);
    const station = phase === 'place' ? transfer.drop : transfer.pickup;
    sim.cargoHandlingByUnit.set(id, { phase, age: station.seconds * progress, points, transfer, unitUid: sim.unitUid[id] });
    sim.yaw[id] = sim.prevYaw[id] = station.yaw;
    sim.taskState[id] = TASK.WORKER_HANDLING_CARGO;
    sim.carryKind[id] = (phase === 'place' ? 1 - progress : progress) >= GRIP_AT ? transfer.kind : 0;
}

test('each worker grasps both handles through ground and tailgate transfers on grades in both directions', (t) => {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 21 });
    const ids = Array.from({ length: 5 }, (_, eraIndex) => sim.spawnUnit({
        role: ROLE.WORKER, factionId: 'blue', eraIndex, x: 0.5, y: 0.5, exactPosition: true,
    }));
    const mat = new Matrix4(), hands = [new Vector3(), new Vector3()], goal = new Vector3();
    let worst = 0, samples = 0;
    for (const grade of [0, -0.12, 0.12]) for (const status of ['loading', 'unloading']) {
        const ground = (x, y) => ((y - 0.5) * D + (x - 0.5) * W * 0.5) * grade;
        for (const phase of ['lift', 'place']) {
            const last = ids.map(() => new Vector3());
            for (let frame = 0; frame <= 50; frame++) {
                ids.forEach((id, era) => poseAt(sim, id, era, status, phase, frame / 50));
                sim.simTimeSec += 0.02;
                layer.sync({ battlefieldSim: sim, enabled: true, detailScale: 3, sampleSurfaceElev: ground, renderDt: 0.02 });
                assert.equal(layer.carryCrateMesh.count, ids.length);
                const contactTime = phase === 'place' ? (50 - frame) / 50 : frame / 50;
                for (let era = 0; era < ids.length; era++) {
                    const bucket = layer.getUnitBucket(ROLE.WORKER, era);
                    layer.carryCrateMesh.getMatrixAt(era, mat);
                    const width = goal.setFromMatrixScale(mat).x * M * HELD_CRATE_EDGE;
                    assert.ok(Math.abs(width - CARGO_EDGE_METRES) < 1e-5);
                    goal.setFromMatrixPosition(mat);
                    if (frame > 0) assert.ok(last[era].distanceTo(goal) * M < 0.095);
                    last[era].copy(goal);
                    const low = (phase === 'lift') === (status === 'loading');
                    if (contactTime <= GRIP_AT) {
                        const { points } = sim.cargoHandlingByUnit.get(ids[era]);
                        const normalOffset = low ? 0 : ROAD_LOADING[points.support].topY * points.scale;
                        for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) {
                            goal.set(x, -0.112, z).applyMatrix4(mat);
                            const rise = goal.y - ground(...worldToPlane(goal.x, goal.z));
                            const separation = rise / Math.hypot(1, grade, grade * 0.5) - normalOffset;
                            assert.ok(Math.abs(separation) * M < 0.002, `era ${era} ${status} ${phase} separated by ${separation * M}m`);
                        }
                    }
                    if (contactTime < GRIP_AT) continue;
                    assert.ok(sampleHandPositions(bucket, 0, sim.simTimeSec, ...hands));
                    for (const [i, hand] of hands.entries()) {
                        const delta = goal.fromArray(CARGO_GRIPS[i]).applyMatrix4(mat).distanceTo(hand) * M;
                        worst = Math.max(worst, delta);
                        samples++;
                    }
                }
            }
        }
    }
    t.diagnostic(`${samples} grip samples, worst error ${(worst * 1000).toFixed(3)} mm`);
    assert.ok(worst < 0.015);
});
