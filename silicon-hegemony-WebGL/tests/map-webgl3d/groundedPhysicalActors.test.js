import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, UNIT_INTENT_KINDS as INTENT, UNIT_ORDER_MODES as ORDER,
    SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { isStanceCapableRole } from '@silicon-hegemony/core/game/battlefield/simulation/infantryStance.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { voxelPoseForSlot } from '../../src/map-webgl3d/units/posedUnitPicking.js';
import { armReachForSlot } from '../../src/map-webgl3d/units/handInteractions.js';
import { solveHeldProp } from '../../src/map-webgl3d/units/heldPropPose.js';
import { chassisContacts, fitChassis } from '../../src/map-webgl3d/units/vehicleGrounding.js';
import { SOCIETY_ACTION_POSES } from '../../src/map-webgl3d/units/societyActionPoses.js';
import { ANIM_ACTION_MODES as MODE, evaluateVoxelLimbTransform, LIMB_IDS as L } from '../../src/assets/rigAssetCatalog.js';
import { evaluateReachingArm, REACH_ROW } from '../../src/assets/rig/armReach.js';
import { ACTION_EQUIPMENT as EQUIP } from '../../src/assets/rig/actionEquipment.js';
import { evaluateVehicleJoint } from '../../src/assets/rig/vehicleJoints.js';

function fixture(t) {
    const layer = new WebglVoxelUnitsLayer(), sim = new BattlefieldSimulation({ capacity: 256, seed: 1926 });
    t.after(() => layer.dispose());
    const spawn = (role, era = 3) => {
        const i = sim.spawnUnit({ role, eraIndex: era, factionId: 'blue', x: 0.5, y: 0.5, exactPosition: true });
        assert.ok(i >= 0);
        sim.prevYaw[i] = sim.yaw[i] = 0;
        return i;
    };
    const sync = (time = 4) => {
        sim.simTimeSec = time;
        layer.sync({ battlefieldSim: sim, detailScale: 3, isPaused: true, sampleSurfaceElev: () => 0 });
    };
    return { sim, layer, spawn, sync };
}

function* models(layer) {
    for (let era = 0; era < 5; era++) for (const role of Object.values(R)) {
        if (isRoleUnlockedForEra(role, era)) yield layer.getUnitBucket(role, era);
    }
}

function checkContact(b, mode, amount, pose, angles) {
    const prop = b.hullMesh.geometry.userData.heldProp;
    b.animStateAttr.setXYZW(0, pose, 0.74, amount, mode);
    b.rigStateAttr.setY(0, 0.17);
    b.hullMesh.setMatrixAt(0, new Matrix4().makeRotationX(pose / 4));
    const solved = solveHeldProp(b, 0, prop, angles, 0);
    if (mode === MODE.NONE && prop.tag === EQUIP.FIREARM) return assert.equal(solved, false);
    assert.ok(solved && angles.every(Number.isFinite), b.assetId);
    const [a, r] = b.hands.anchors;
    const joint = (hand, point, limb, tag = 0) => new Vector3(...evaluateReachingArm(point, hand.pivot, hand.joint, limb, angles, tag));
    const right = joint(r, r.point, L.RIGHT_ARM);
    const left = joint(a, a.point, L.LEFT_ARM);
    if (prop.kind !== 'arc') assert.ok(right.distanceTo(joint(r, r.point, L.RIGHT_ARM, prop.tag)) < 1e-6);
    if (prop.shield || prop.kind === 'arc') assert.ok(left.distanceTo(joint(a, a.point, L.LEFT_ARM, prop.tag)) < 1e-6);
    if (prop.support) {
        // Evaluate the actual authored second socket under the same rigid
        // transform as the mesh, independently of the IK's target coordinates.
        const p = [r.point[0], r.point[1] - Math.sin(prop.tilt) * prop.support, r.point[2] + Math.cos(prop.tilt) * prop.support];
        const error = left.distanceTo(joint(r, p, L.RIGHT_ARM, prop.tag));
        assert.ok(error < 0.0004, b.assetId + ' mode ' + mode + ' second grip gap ' + error);
        assert.ok(Math.abs(left.distanceTo(right) - prop.support) < 0.0004);
    }
}

test('the whole held-item catalogue keeps wrist and support contacts at different clip phases and rig proportions', async t => {
    const { layer } = fixture(t);
    let count = 0, coupled = 0;
    const angles = new Float32Array(REACH_ROW);
    for (const b of models(layer)) {
        const prop = b.hullMesh.geometry.userData.heldProp;
        if (!prop) continue;
        count++;
        if (prop.support) coupled++;
        for (const mode of [MODE.NONE, MODE.READY_WEAPON, MODE.GUN_RECOIL, MODE.RELOAD_WEAPON]) {
            for (const amount of [0.03, 0.36, 0.67, 0.98]) checkContact(b, mode, amount, amount * 5.74, angles);
        }
        for (const m of [MODE.STOW_GEAR, MODE.WORK_HAMMER, MODE.CARRY_CRATE, MODE.OPEN_DOOR, MODE.BACK_CARRY, MODE.CLIMB_STEP]) {
            b.animStateAttr.setW(0, m);
            assert.equal(solveHeldProp(b, 0, prop, angles, 0), false);
        }
    }
    const b = layer.getUnitBucket(R.RIFLEMAN, 3);
    await layer.assetRegistry.applyManifestPatch({ unitPresentation: { [b.assetId]: { skeleton: { shoulders: 0.52, grip: 0.72 } } } });
    try {
        checkContact(b, MODE.READY_WEAPON, 0.5, 0.37, angles);
    } finally {
        await layer.assetRegistry.applyManifestPatch({ unitPresentation: { [b.assetId]: null } });
    }
    t.diagnostic(count + ' personal item variants, ' + coupled + ' with coupled wrists');
    assert.equal(count, 39);
    assert.equal(coupled, 19);
});

function minimumHeight(bucket, slot, clock) {
    const root = new Matrix4(), p = new Vector3();
    const state = voxelPoseForSlot(bucket, slot);
    let lowest = Infinity, top = -Infinity;
    for (const mesh of [bucket.hullMesh, bucket.accentMesh, bucket.darkMesh]) {
        mesh.getMatrixAt(slot, root);
        const { position, aLimbJoint, aLimbMeta, aLimbPivot } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i++) {
            const read = attr => Array.from(attr.array.subarray(i * attr.itemSize, (i + 1) * attr.itemSize));
            state.joint = read(aLimbJoint);
            p.fromArray(evaluateVoxelLimbTransform(read(position), read(aLimbPivot), read(aLimbMeta), state.anim, clock, state)).applyMatrix4(root);
            lowest = Math.min(lowest, p.y / M);
            top = Math.max(top, p.y / M);
        }
    }
    return { lowest, top };
}

test('every prone-capable model lies low without sinking its boots, arms or personal mesh into the floor', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    const cases = [];
    for (const b of models(layer)) {
        if (!isStanceCapableRole(b.cfg.role)) continue;
        const i = spawn(b.cfg.role, b.eraIndex);
        sim.stance[i] = 0;
        sim.intentKind[i] = INTENT.ALERT_ENEMY;
        cases.push([b, i]);
    }
    sync();
    for (const [, i] of cases) sim.stance[i] = 2;
    for (let tick = 1; tick <= 10; tick++) {
        const clock = 4 + tick * 0.055;
        sync(clock);
        for (const [b, i] of cases) {
            const slot = layer._unitSlots[i];
            assert.ok(armReachForSlot(b, slot), b.assetId);
            const { lowest, top } = minimumHeight(b, slot, clock);
            assert.ok(lowest >= -0.015 && lowest < 0.045 && (tick < 10 || top < 0.94),
                b.assetId + ' step ' + tick + ': ' + lowest + ' .. ' + top);
        }
    }
    t.diagnostic(cases.length + ' prone-capable models × ten samples checked vertex by vertex');
    assert.ok(cases.length >= 29);
});

test('stance changes blend through a crouch on simulation time; paused and recycled slots are stable', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    const i = spawn(R.RIFLEMAN);
    const bucket = layer.getUnitBucket(R.RIFLEMAN, 3);
    sync(1);
    const root = () => bucket.hullMesh.instanceMatrix.array.slice(0, 16);
    const headY = () => root()[13] + root()[5] * 0.72;
    const stand = headY();
    sim.stance[i] = 2;
    sync(1.27);
    const crouch = headY();
    assert.ok(crouch < stand - 0.18 * M && crouch > 0.8 * M);
    const paused = root();
    sync(1.27);
    assert.deepEqual(root(), paused);
    sync(1.62);
    assert.ok(headY() < crouch - 0.4 * M);
    sim.unitUid[i]++;
    sim.stance[i] = 0;
    sync(1.62);
    assert.ok(headY() > 1.35 * M);
});

test('sideways and backward displacement place the leading boot in the actual direction of travel', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    const ids = [[0, 1], [0, -1], [-1, 0], [1, 0]].map(([x, z]) => {
        const i = spawn(R.RIFLEMAN);
        sim.vx[i] = 1.3 * x * M / W;
        sim.vy[i] = 1.3 * z * M / D;
        sim.prevX[i] = sim.x[i] - 0.05 * sim.vx[i];
        sim.prevY[i] = sim.y[i] - 0.05 * sim.vy[i];
        sim.stridePhase[i] = sim.prevStridePhase[i] = 0;
        return i;
    });
    sync();
    const p = layer._bipedPose;
    const [forward, back, left, right] = ids;
    assert.ok(p.footZ[2 * forward] - p.footZ[2 * back] > 0.38 * M);
    assert.ok(p.footX[2 * left] - p.footX[2 * right] < -0.18 * M);
    for (const i of [left, right]) assert.ok(p.footX[2 * i] < p.footX[2 * i + 1]);
});

test('all task states have a mapped pose and hand ownership passes between work and personal props', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    for (const task of Object.values(TASK)) assert.ok(Object.hasOwn(SOCIETY_ACTION_POSES, task));
    assert.equal(SOCIETY_ACTION_POSES[TASK.MILITIA_DEFEND_ENGAGE], MODE.READY_WEAPON);
    const i = spawn(R.RIFLEMAN);
    const b = layer.getUnitBucket(R.RIFLEMAN, 3);
    sim.entrenchment[i] = 0.38;
    sim.orderMode[i] = ORDER.CORPS_HOLD;
    sync(2);
    assert.equal(Math.floor(b.animStateAttr.getW(0)), MODE.FARM_HOE);
    assert.equal(layer._hands.props.get('spade-3').mesh.count, 1);
    const first = armReachForSlot(b, 0).slice();
    assert.equal(first[15], 0);
    sync(2.41);
    assert.notDeepEqual(armReachForSlot(b, 0), first);
    sim.entrenchment[i] = 1;
    sync(2.81);
    assert.equal(layer._hands.props.get('spade-3').mesh.count, 0);
    assert.ok(armReachForSlot(b, 0)[15] > 0);
    sim.entrenchment[i] = 0.81;
    sim.orderMode[i] = ORDER.RETREAT;
    sync(3);
    assert.equal(layer._hands.props.get('spade-3').mesh.count, 0);
});

test('every non-mounted chassis has a multi-point support plane; tyres settle separately on a warped incline', t => {
    const { layer } = fixture(t);
    let chassis = 0, wheels = 0, floating = 0;
    const slope = (x, z) => 0.2 + ((x - 0.5) * W * 0.073 - (z - 0.5) * D * 0.118);
    const warp = (x, z) => slope(x, z) + (x - 0.5) * W * (z - 0.5) * D * 0.22;
    const yaw = 1.418;
    for (const b of models(layer)) {
        if (!b.rigProfile.isVehicle || b.rigProfile.isMounted) continue;
        const contact = chassisContacts(b);
        assert.ok(contact && contact.points.length >= 3, b.assetId);
        chassis++;
        if (contact.hover) floating++;
        const root = b.hullMesh.instanceMatrix.array;
        for (const sample of [slope, warp]) {
            fitChassis(root, 0, b, contact, 0, 0, 0.2, Math.sin(yaw), Math.cos(yaw), 0, 0, contact.hover ? 0.28 * M : 0, sample);
            const matrix = new Matrix4().fromArray(root);
            const state = voxelPoseForSlot(b, 0);
            for (const p of contact.points) {
                let position = [p.x, p.y, p.z];
                if (p.channel) {
                    if (sample === slope) wheels++;
                    const bone = Object.values(b.hullMesh.geometry.userData.vehicleSkeleton.bones)
                        .find(bone => bone.limb === L.ROAD_WHEEL && bone.joint?.[0] === p.channel);
                    position = evaluateVehicleJoint(position, bone.pivot, [L.ROAD_WHEEL, bone.amp, bone.phaseOff, 0],
                        bone.joint, [0, 0, 0, 0], [0, 0, 0, 0], 0, state.instanceScales, state.leftFoot, state.rightFoot);
                }
                const v = new Vector3(...position).applyMatrix4(matrix);
                const gap = (v.y - sample(0.5 + v.x / W, 0.5 + v.z / D)) / M;
                if (contact.hover) assert.ok(gap >= 0.279, b.assetId);
                else if (sample === slope || p.channel) assert.ok(Math.abs(gap) < 0.008, b.assetId + ' wheel gap ' + gap);
            }
        }
    }
    t.diagnostic(chassis + ' chassis, ' + wheels + ' suspended wheels, ' + floating + ' hover variants');
    assert.equal(chassis, 21);
    assert.equal(floating, 4);
    assert.ok(wheels >= 48);
});

test('an ordinary sprung axle accumulates distinct left and right arcs and still rolls in reverse', () => {
    const pose = (side, travel, turn) => {
        const pivot = [side * 0.5, 0.2, 0];
        const v = evaluateVehicleJoint([pivot[0], 0, 0], pivot, [L.ROAD_WHEEL, 0.2, 0, 0], [0, 0, 0, 0],
            [0, 0, travel, 0], [0, 0, turn, 0], 0);
        return Math.atan2(-v[2], 0.2 - v[1]);
    };
    for (const sign of [-1, 1]) {
        assert.ok(Math.abs(pose(1, sign * 0.2, sign * 0.1) - sign * 0.75) < 1e-8);
        assert.ok(Math.abs(pose(-1, sign * 0.2, sign * 0.1) - sign * 1.25) < 1e-8);
    }
});

test('a pioneer changes work props from founding progress even before the site exists', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    const i = spawn(R.PIONEER);
    const mission = { unitIdx: i, status: 'building', buildElapsedSec: 2.4, buildDurationSec: 24 };
    sim.pioneerMissions.push(mission);
    sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
    const bucket = layer.getUnitBucket(R.PIONEER, 3);
    for (const [progress, tool] of [[0.10, 'spade'], [0.32, 'beam'], [0.66, 'mallet'], [0.93, 'float']]) {
        mission.buildElapsedSec = progress * 24;
        sync(5 + mission.buildElapsedSec);
        assert.equal(layer._hands.props.get(tool + '-3')?.mesh.count, 1, tool);
        assert.ok(armReachForSlot(bucket, 0));
    }
    assert.equal(mission.buildElapsedSec, 0.93 * 24);
});

test('readiness changes over simulation time, remains fixed on pause and never leaks through a recycled slot', t => {
    const { layer, sim, spawn, sync } = fixture(t);
    const i = spawn(R.RIFLEMAN);
    const bucket = layer.getUnitBucket(R.RIFLEMAN, 3);
    const frame = time => {
        sync(time);
        return armReachForSlot(bucket, 0)[13];
    };
    const idle = frame(2);
    sim.intentKind[i] = INTENT.ALERT_ENEMY;
    const half = frame(2.075);
    assert.equal(frame(2.075), half);
    const up = frame(2.21);
    assert.ok(idle < half && half < up);
    sim.unitUid[i]++;
    sim.intentKind[i] = INTENT.NONE;
    assert.equal(frame(2.21), idle);
});
