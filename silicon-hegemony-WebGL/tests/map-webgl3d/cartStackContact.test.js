import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { GRIP_AT, cargoTransferPlan } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { cartHandoff } from '@silicon-hegemony/core/game/battlefield/logistics/cartFreight.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { ROAD_LOADING } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { CARGO_GRIPS } from '../../src/assets/people/cargoCrate.js';

test('逐层测量装卸两列三层货箱时手掌、下层箱和伸出尾板的间距', t => {
    const layer = new WebglVoxelUnitsLayer(), traffic = new WebglSandboxConvoysLayer();
    t.after(() => { layer.dispose(); traffic.dispose(); });
    const sim = new BattlefieldSimulation({ capacity: 12, seed: 181 });
    const i = sim.spawnUnit({ role: R.WORKER, factionId: 'blue', x: 0.5, y: 0.5, eraIndex: 1, exactPosition: true });
    const c = { id: 2, x: 0.5, y: 0.5, mode: 'road', eraIndex: 1, gateProgress: 1, cargoKind: 'grain' };
    sim.convoys.push(c);
    const scale = getSurfaceConvoyBodyScale(c);
    const gate = ROAD_LOADING.cart;
    const matrix = new Matrix4(), inverse = new Matrix4(), local = new Matrix4();
    const grip = new Vector3(), last = new Vector3(), hands = [new Vector3(), new Vector3()];
    layer.carryCrateMesh.geometry.computeBoundingBox();
    const box = new Box3(), center = new Vector3();
    let samples = 0, handError = 0, tail = 0, lower = 0, jump = 0, adjacent = 0;
    const gripped = Array(3).fill(0);
    for (const grade of [0, 0.12, -0.12]) for (const yaw of [0, -1.47, 2.67]) {
        c.yaw = yaw;
        const surface = (x, y) => grade * ((x - c.x) * W * 0.56 + (y - c.y) * H);
        const config = { battlefieldSim: sim, enabled: true, sampleSurfaceElev: surface, detailScale: 3, renderDt: 0.025 };
        traffic.sync(config);
        traffic.cartMesh.getMatrixAt(0, inverse);
        inverse.invert();
        for (let n = 0; n < 6; n++) for (const loading of [true, false]) {
            c.status = loading ? 'loading' : 'unloading';
            const points = cartHandoff({ dock: [0.5, 0.49], vehicle: [c.x, c.y], scale, accessYaw: yaw, support: 'cart' }, n);
            const transfer = cargoTransferPlan(c, points);
            const hand = { unitUid: sim.unitUid[i], transfer, points, phase: loading ? 'place' : 'lift' };
            sim.cargoHandlingByUnit.set(i, hand);
            sim.x[i] = sim.prevX[i] = points.deck[0];
            sim.y[i] = sim.prevY[i] = points.deck[1];
            sim.yaw[i] = sim.prevYaw[i] = yaw;
            sim.taskState[i] = TASK.WORKER_HANDLING_CARGO;
            sim.unitEra[i] = n % 2;
            for (let frame = 0; frame <= 50; frame++) {
                const u = (loading ? 50 - frame : frame) / 50;
                hand.age = (loading ? transfer.drop : transfer.pickup).seconds * frame / 50;
                sim.carryKind[i] = u >= GRIP_AT ? transfer.kind : 0;
                sim.simTimeSec += 0.025;
                layer.sync(config);
                assert.equal(layer.carryCrateMesh.count, 1);
                layer.carryCrateMesh.getMatrixAt(0, matrix);
                center.setFromMatrixPosition(matrix);
                if (frame) jump = Math.max(jump, center.distanceTo(last) / m);
                last.copy(center);
                local.multiplyMatrices(inverse, matrix);
                box.copy(layer.carryCrateMesh.geometry.boundingBox).applyMatrix4(local);
                if (box.min.z < gate.hingeZ && box.max.z > -gate.rear) {
                    tail = Math.max(tail, (gate.topY - box.min.y) * scale / m);
                }
                if (box.max.z > points.slot.z / scale - 0.2 * m / scale) {
                    lower = Math.max(lower, (points.slot.floor - box.min.y * scale) / m);
                    if (n % 2) adjacent = Math.max(adjacent, -0.046 - box.min.x * scale / m);
                }
                if (u < GRIP_AT) continue;
                const bucket = layer.getUnitBucket(R.WORKER, sim.unitEra[i]);
                assert.ok(sampleHandPositions(bucket, 0, sim.simTimeSec, ...hands));
                for (const [side, p] of hands.entries()) {
                    const error = grip.fromArray(CARGO_GRIPS[side]).applyMatrix4(matrix).distanceTo(p) / m;
                    gripped[n >> 1] = Math.max(gripped[n >> 1], error);
                    handError = Math.max(handError, error);
                    samples++;
                }
            }
        }
    }
    t.diagnostic(JSON.stringify({ samples, gripped, lower, tail, jump, adjacent }));
    assert.ok(handError < 0.015 && tail < 0.002 && lower < 0.002 && adjacent < 0.002 && jump < 0.084);
});
