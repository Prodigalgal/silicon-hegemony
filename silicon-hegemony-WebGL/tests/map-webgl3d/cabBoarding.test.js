import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { cabHandle, cabDoorPose, cabClimbPose, TRUCK_CAB } from '@silicon-hegemony/core/game/battlefield/logistics/truckCab.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { evaluatePlantedLeg } from '../../src/assets/rig/bipedFootIK.js';
import { LEG_JOINT } from '../../src/assets/rig/bipedAnatomy.js';

function soleAt(bucket, side, matrix) {
    const leg = bucket.legs[side];
    const angles = side ? bucket.rightFootAttr : bucket.leftFootAttr;
    const scales = new Vector3().setFromMatrixScale(matrix).toArray();
    const local = evaluatePlantedLeg([leg.ankle[0], leg.sole, leg.ankle[2]], leg.hip, [...leg.ankle, LEG_JOINT.BOOT],
        leg.hip[1] - leg.knee, angles.array, bucket.rigStateAttr.array[2 + side], scales);
    return new Vector3(...local).applyMatrix4(matrix);
}

test('civilian and worker hands pull the side handle and their feet successively plant on both steps', t => {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ seed: 33, capacity: 32 });
    const scale = getSurfaceConvoyBodyScale({ mode: 'road', eraIndex: 3 });
    const left = new Vector3(), right = new Vector3(), goal = new Vector3(), matrix = new Matrix4();
    let maxGrip = 0, maxStep = 0, grips = 0, plants = 0;
    for (const role of [ROLE.CIVILIAN, ROLE.WORKER]) {
        const unit = sim.spawnUnit({ factionId: 'blue', role, eraIndex: 3, x: 0.5, y: 0.5, exactPosition: true });
        const crew = { anchor: { x: 0.5, y: 0.5, yaw: 0 }, cabScale: scale };
        const member = { equipment: 'driver', uid: sim.unitUid[unit], index: unit, seat: 0 };
        sim.equipmentCrews.set('driver', crew);
        sim.equipmentCrewByUnit.set(unit, member);
        sim.accumulatorSec = dt;
        for (let i = -50; i <= 99; i++) {
            const progress = Math.max(0, i / 100);
            const open = Math.min(1, 1 + i / 50);
            const pose = i < 0 ? cabDoorPose(open) : cabClimbPose(progress);
            member.phase = i < 0 ? 'opening' : 'mounting';
            member.progress = progress;
            crew.accessOpen = open;
            sim.yaw[unit] = sim.prevYaw[unit] = pose.yaw;
            sim.x[unit] = sim.prevX[unit] = 0.5 + pose.x * scale / W;
            sim.y[unit] = sim.prevY[unit] = 0.5 + pose.z * scale / H;
            sim.simTimeSec += 0.02;
            layer.sync({ battlefieldSim: sim, enabled: true, renderDt: 0.02, detailScale: 3, sampleSurfaceElev: () => 0 });
            const bucket = layer.getUnitBucket(role, 3);
            bucket.hullMesh.getMatrixAt(0, matrix);
            if (i < 0 && open >= 0.1) {
                assert.ok(sampleHandPositions(bucket, 0, sim.simTimeSec, left, right));
                goal.fromArray(cabHandle(open)).multiplyScalar(scale);
                maxGrip = Math.max(maxGrip, left.distanceTo(goal) / m);
                grips++;
            }
            for (const [side, start, end, height] of [[0, 41, 62, TRUCK_CAB.lowerStep], [1, 61, 73, TRUCK_CAB.upperStep]]) {
                if (i < start || i > end) continue;
                assert.ok(bucket.rigControlsAttr.getY(0) < 0);
                const sole = soleAt(bucket, side, matrix);
                maxStep = Math.max(maxStep, Math.abs(sole.y - height * scale) / m);
                plants++;
            }
        }
        sim.killUnit(unit, -1);
        sim.equipmentCrewByUnit.delete(unit);
    }
    t.diagnostic(`${grips} handle contacts, ${plants} step contacts, worst errors ${(maxGrip * 1000).toFixed(2)} and ${(maxStep * 1000).toFixed(2)} mm`);
    assert.ok(maxGrip < 0.02);
    assert.ok(maxStep < 0.02);
});
