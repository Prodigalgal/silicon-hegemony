import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { LIMB_INJURY as L } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { metresToWorld as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { mobilityAidSupport, sampleMobilityAidPhase } from '../../src/map-webgl3d/units/mobilityAidPose.js';
import { armReachForSlot } from '../../src/map-webgl3d/units/handInteractions.js';
import { evaluateReachingArm } from '../../src/assets/rig/armReach.js';
import { LIMB_IDS } from '../../src/assets/rig/rigConstants.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';

test('aid switches to the available hand and only swings while the intact foot is loaded', () => {
    assert.deepEqual(mobilityAidSupport({ rehabilitated: true, missingLimbs: L.LEFT_LEG }), { side: 1, foot: 1 });
    assert.deepEqual(mobilityAidSupport({ rehabilitated: true, missingLimbs: L.LEFT_LEG | L.RIGHT_ARM }), { side: 0, foot: 1 });
    assert.equal(mobilityAidSupport({ rehabilitated: false, missingLimbs: L.LEFT_LEG }), null);
    assert.equal(mobilityAidSupport({ rehabilitated: true, missingLimbs: L.LEFT_LEG | L.RIGHT_LEG }), null);
    const phase = 0.31 * 2 * Math.PI;
    assert.ok(sampleMobilityAidPhase(phase, 0, true, false).lift > 0.08);
    assert.ok(sampleMobilityAidPhase(phase, 0, true, true).lift < 0.05);
    assert.equal(sampleMobilityAidPhase(0.83 * 2 * Math.PI, 0, true, false).lift, 0);
});

test('rendered aid grip meets the usable wrist and its stationary tip follows flat and inclined ground', t => {
    const sim = new BattlefieldSimulation({ capacity: 12, seed: 1926 });
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const actor = sim.spawnUnit({ role: BATTLEFIELD_ROLES.CIVILIAN, factionId: 'blue', eraIndex: 3, x: 0.5, y: 0.5, exactPosition: true });
    const uid = sim.unitUid[actor];
    const wound = { uid, rehabilitated: true, stabilized: true, missingLimbs: L.RIGHT_LEG, recoveredAt: 0 };
    sim.medicalWoundsByUnit.set(actor, wound);
    const bucket = layer.getUnitBucket(BATTLEFIELD_ROLES.CIVILIAN, 3);
    sim.simTimeSec = 3;
    for (const slope of [0, 0.14, -0.18]) {
        const surface = px => slope * (px - 0.5) * W;
        sim.simTimeSec += 1;
        sim.stepCount++;
        layer.sync({ battlefieldSim: sim, detailScale: 2.5, isPaused: true, sampleSurfaceElev: surface });
        const aid = layer._hands.props.get('mobility-aid-3');
        assert.equal(aid.mesh.count, 1);
        assert.equal(aid.uids[0], uid);
        const aidMatrix = new Matrix4(), torso = new Matrix4();
        aid.mesh.getMatrixAt(0, aidMatrix);
        bucket.hullMesh.getMatrixAt(0, torso);
        const tip = new Vector3().applyMatrix4(aidMatrix);
        assert.ok(Math.abs(tip.y - surface(tip.x / W + 0.5, tip.z / D + 0.5)) < m(0.001));
        const handle = new Vector3(0, 0.91, 0).applyMatrix4(aidMatrix);
        const arm = bucket.hands.anchors[0], row = armReachForSlot(bucket, 0);
        const wrist = new Vector3(...evaluateReachingArm(arm.point, arm.pivot, [...arm.joint, 2],
            LIMB_IDS.LEFT_ARM, row)).applyMatrix4(torso);
        assert.ok(handle.distanceTo(wrist) < m(0.002));
        assert.equal(layer._bipedPose.grounded[actor * 2 + 1], 0, 'missing foot never owns an IK ground contact');
    }
    const flat = () => 0;
    const sampleMotion = (travel, phase) => {
        sim.prevY[actor] = sim.y[actor];
        sim.y[actor] += m(travel) / D;
        sim.vy[actor] = m(0.45) / D;
        sim.prevStridePhase[actor] = sim.stridePhase[actor] = phase * 2 * Math.PI;
        sim.stepCount++;
        sim.simTimeSec += 0.1;
        layer.sync({ battlefieldSim: sim, detailScale: 2.5, isPaused: false, sampleSurfaceElev: flat });
        const aid = layer._hands.props.get('mobility-aid-3');
        assert.equal(aid.mesh.count, 1);
        const matrix = new Matrix4();
        aid.mesh.getMatrixAt(0, matrix);
        return new Vector3().applyMatrix4(matrix);
    };
    sampleMotion(0.04, 0.30); // The existing contact is released into the swing.
    const planted = sampleMotion(0.04, 0.67);
    const kept = sampleMotion(0.04, 0.79);
    assert.ok(planted.distanceTo(kept) < m(0.001), 'planted support must not move with the model');
    const swing = sampleMotion(0.04, 0.30);
    assert.ok(swing.y > m(0.07), 'unloaded support should clear the terrain');
    sim.unitUid[actor] += 1000;
    sim.stepCount++;
    layer.sync({ battlefieldSim: sim, detailScale: 1, isPaused: true, sampleSurfaceElev: () => 0 });
    assert.equal(layer._hands.props.get('mobility-aid-3').mesh.count, 0);
});

