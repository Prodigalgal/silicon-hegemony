import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, BATTLEFIELD_STEP_DT as STEP, CARRY_KINDS, SOCIETY_TASK_STATES as TASK }
    from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES, GRIP_AT }
    from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { getReceivingBays, getReceivingPose, OPENING_SEC, PLACED_SEC, RECEIVED_SEC, CLOSED_SEC, RECEIVING_CRATE_OFFSET,
    RECEIVING_CRATE_TRAVEL, RECEIVING_TRAY_TRAVEL } from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H }
    from '@silicon-hegemony/core/game/physicalScale.js';
import { CARGO_GRIPS, HELD_CRATE_EDGE } from '../../src/assets/people/cargoCrate.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { grainTransferPose } from '../../src/map-webgl3d/units/workerAction.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';

const near = (a, b, tolerance = 0.001 * m) => assert.ok(Math.abs(a - b) < tolerance, (a - b) / m + ' m');

test('a reassigned bay cannot take the crate from its previous carrier', () => {
    const load = { id: 3, uid: 7, bayKey: 'a#1' };
    const record = { worker: 0, uid: 7, loadId: 3, bay: { key: load.bayKey } };
    const sim = { unitUid: [7], harvestLoads: new Map([[0, load]]), receivingBays: new Map() };
    for (const owner of [{ worker: 1 }, { uid: 9 }, { loadId: 4 }]) {
        sim.receivingBays.set(load.bayKey, { ...record, ...owner });
        const pose = grainTransferPose(sim, 0, 0.5, 0.5, 0, false);
        assert.equal(pose.phase, 'carryCargo');
        assert.equal(pose.receiving, undefined);
    }
});

for (const [direction, title] of [
    [undefined, '平民双手托粮箱，放稳后松手，原箱随托板滑进仓内'],
    ['pickup', '工人等托板伸出后双手取料，收板后持原箱离开'],
    ['return', '工人托住退料箱，放稳后松手，原箱滑回仓内'],
]) test(title, t => {
    const pickup = direction === 'pickup';
    const role = direction ? ROLE.WORKER : ROLE.CIVILIAN;
    const duration = pickup ? CLOSED_SEC : RECEIVED_SEC;
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const box = new Matrix4(), body = new Matrix4(), center = new Vector3(), point = new Vector3();
    const hands = [new Vector3(), new Vector3()];
    let samples = 0, maxGripError = 0;
    for (const [eraIndex, category, modelExpansion, slot, gap] of [
        [0, 'material_warehouse', 0, 0, 0.065],
        [1, 'granary', 1, 4, -0.065],
        [2, 'material_warehouse', 2, 1, 0],
        [3, 'granary', 0, 1, 0.045],
        [4, 'granary', 3, 5, -0.065],
    ]) {
        const kind = direction ? 'material_warehouse' : category;
        const index = direction ? slot % 2 : slot;
        const site = { id: 'store', kind, modelExpansion, planeX: 0.22, planeY: 0.81, modelYaw: 0.71 + eraIndex };
        const bay = getReceivingBays(site, null, eraIndex)[index];
        const sin = Math.sin(bay.yaw), cos = Math.cos(bay.yaw);
        const wx = (bay.threshold[0] - 0.5) * W, wz = (bay.threshold[1] - 0.5) * H;
        const outward = p => (p.x - wx) * sin + (p.z - wz) * cos;
        const sim = new BattlefieldSimulation({ capacity: 8, seed: 29 });
        const i = sim.spawnUnit({ role, factionId: 'blue', eraIndex, exactPosition: true,
            x: bay.stand[0] + sin * gap * m / W, y: bay.stand[1] + cos * gap * m / H });
        sim.yaw[i] = sim.prevYaw[i] = bay.yaw - Math.PI + 0.04;
        sim.fatigue[i] = 0.86;
        sim.carryKind[i] = pickup ? CARRY_KINDS.NONE : direction ? CARRY_KINDS.MATERIALS : CARRY_KINDS.GRAIN;
        sim.taskTargetSiteId[i] = site.id;
        const uid = sim.unitUid[i];
        const record = { worker: i, uid, loadId: 15, bay, direction };
        sim.receivingBays.set(bay.key, record);
        const transfer = { uid, id: record.loadId, bayKey: bay.key, direction };
        if (direction) sim.workMaterialOrdersByUnit.set(i, { unitUid: uid, id: transfer.id, transfer });
        else sim.harvestLoads.set(i, transfer);
        const ground = 1.25;
        const surface = () => ground;
        if (eraIndex !== 0) surface.siteGrades = new Map([[site.id, ground + m * 0.03]]);
        const floor = (surface.siteGrades?.get(site.id) ?? ground) + bay.floorY;
        const last = new Map();
        function continuous(key, p, limit) {
            if (last.has(key)) near(last.get(key).distanceTo(p), 0, limit * m);
            last.set(key, p.clone());
        }
        // Render three frames per simulation step, including both task transitions.
        for (let frame = -1; frame <= Math.round(duration / STEP * 3) + 1; frame++) {
            const time = frame / 3 * STEP;
            record.prevElapsed = Math.max(0, Math.floor(frame / 3) * STEP);
            record.elapsed = Math.min(duration, record.prevElapsed + STEP);
            record.phase = record.elapsed < OPENING_SEC ? 'opening' : record.elapsed < PLACED_SEC ? 'placing' : 'intake';
            sim.taskState[i] = frame < 0 ? TASK.CIV_HAUL_HARVEST : TASK.CIV_UNLOAD_HARVEST;
            if (direction) sim.taskState[i] = pickup ? TASK.WORKER_FETCH_MAT : TASK.WORKER_HAUL_TO_SITE;
            sim.taskTimer[i] = duration - record.elapsed;
            if (time > duration) {
                sim.taskState[i] = pickup ? TASK.WORKER_HAUL_TO_SITE : TASK.IDLE;
                sim.carryKind[i] = pickup ? CARRY_KINDS.MATERIALS : CARRY_KINDS.NONE;
                sim.harvestLoads.delete(i);
                sim.workMaterialOrdersByUnit.delete(i);
                record.phase = 'closing';
            }
            sim.simTimeSec = 1 + Math.floor(frame / 3) * STEP;
            sim.accumulatorSec = ((frame + 3) % 3) * STEP / 3;
            layer.sync({ battlefieldSim: sim, sampleSurfaceElev: surface, renderDt: STEP / 3, detailScale: 3 });
            const bucket = layer.getUnitBucket(role, eraIndex);
            assert.ok(sampleHandPositions(bucket, 0, sim.simTimeSec + sim.accumulatorSec, ...hands));
            hands.forEach((hand, side) => continuous(side, hand, 0.06));
            bucket.hullMesh.getMatrixAt(0, body);
            continuous('chest', point.set(0, 0.6, 0.06).applyMatrix4(body), 0.055);
            const { extension, place, intake } = getReceivingPose(bay, record, time);
            if (!pickup && time >= RECEIVED_SEC) {
                assert.equal(layer.carryCrateMesh.count, 0);
                continue;
            }
            assert.equal(layer.carryCrateMesh.count, 1);
            layer.carryCrateMesh.getMatrixAt(0, box);
            near(point.setFromMatrixScale(box).x * HELD_CRATE_EDGE, CARGO_EDGE_METRES * m);
            center.setFromMatrixPosition(box);
            continuous('crate', center, 0.035);
            const bottom = center.y - CARGO_HEIGHT_METRES * m / 2;
            const lip = extension * RECEIVING_TRAY_TRAVEL;
            if (outward(center) - CARGO_EDGE_METRES * m / 2 <= lip) assert.ok(bottom >= floor - 0.001 * m);
            if (place >= 1 - GRIP_AT) {
                near(bottom, floor);
                near(outward(center), RECEIVING_CRATE_OFFSET - RECEIVING_CRATE_TRAVEL * intake);
                near((center.x - wx) * cos - (center.z - wz) * sin, 0);
            }
            for (const [side, hand] of hands.entries()) {
                const error = hand.distanceTo(point.fromArray(CARGO_GRIPS[side]).applyMatrix4(box));
                if (place <= 1 - GRIP_AT) {
                    maxGripError = Math.max(maxGripError, error);
                    samples++;
                }
                if (intake > 0) assert.ok(error > 0.12 * m);
                if (outward(hand) < lip + 0.03 * m) assert.ok(hand.y > floor + 0.04 * m);
            }
        }
    }
    t.diagnostic(samples + ' grip samples, worst error ' + (maxGripError * 1000 / m).toFixed(3) + ' mm');
    assert.ok(maxGripError < 0.015 * m);
});
