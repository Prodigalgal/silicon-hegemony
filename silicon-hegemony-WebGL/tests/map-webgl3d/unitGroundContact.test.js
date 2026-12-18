import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { BATTLEFIELD_ROLES as ROLE, BATTLEFIELD_STEP_DT, CARRY_KINDS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { getBipedStrideMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { getEraRoleSpec, isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { getDefaultArtAssetRegistry } from '../../src/assets/index.js';
import { evaluateVoxelLimbTransform, LIMB_IDS as LIMB } from '../../src/assets/rigAssetCatalog.js';
import { LEG_JOINT } from '../../src/assets/rig/bipedAnatomy.js';
import { describeBipedLegs } from '../../src/map-webgl3d/units/groundedBipedPose.js';
import { resolveUnitBodyScale } from '../../src/map-webgl3d/units/voxelUnitMatrices.js';
import { HELD_CRATE_EDGE } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../../src/map-webgl3d/webglSandtableLayout.js';

function vertexRows(geometry, select) {
    const attributes = ['position', 'aLimbPivot', 'aLimbMeta', 'aLimbJoint'].map((name) => geometry.getAttribute(name));
    return Array.from({ length: attributes[0].count }, (_, index) =>
        attributes.map(({ array, itemSize }) => Array.from(array.subarray(index * itemSize, (index + 1) * itemSize))))
        .filter(([, , meta, joint]) => select(meta, joint));
}

test('each playable biped has two complete legs and a proportional hip height independent of equipment', (t) => {
    const registry = getDefaultArtAssetRegistry();
    let tested = 0;
    for (let era = 0; era < 5; era += 1) {
        for (const role of Object.values(ROLE)) {
            if (!isRoleUnlockedForEra(role, era)) continue;
            const stats = getEraRoleSpec(role, era);
            if (stats.isVehicle || stats.isMounted) continue;
            const archetype = registry.resolveUnitArchetype(role, era);
            const bundle = registry.acquireGeometryBundle(archetype.assetId, { clone: false });
            const legs = describeBipedLegs(bundle);
            assert.ok(legs, archetype.assetId);
            const scale = resolveUnitBodyScale(bundle, archetype, era);
            const headY = Math.max(...Object.values(bundle)
                .flatMap((geometry) => vertexRows(geometry, ([limb]) => limb === LIMB.HEAD).map(([position]) => position[1])));
            const height = getGroundUnitDimensions(role, era).height;
            for (const leg of legs) {
                assert.ok(Math.abs((headY - leg.sole) * scale.heightScale - height) < 1e-6, archetype.assetId);
                const hip = (leg.hip[1] - leg.sole) * scale.heightScale / height;
                assert.ok(hip >= 0.44 && hip <= 0.49, `${archetype.assetId} hip-to-height ratio ${hip}`);
            }
            tested += 1;
        }
    }
    assert.equal(tested, 64);
    t.diagnostic(`${tested} playable biped role-era pairs`);
});

test('walking biped soles seat on an incline and each stance ankle remains planted while the root advances', () => {
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ seed: 42, capacity: 32 });
    const unit = sim.spawnUnit({ factionId: 'red', role: ROLE.RIFLEMAN, eraIndex: 3, x: 0.5, y: 0.5, yaw: 0 });
    const slopeX = 0.22, slopeZ = 0.15;
    const ground = (x, z) => 0.40 + slopeX * x + slopeZ * z;
    const normal = new Vector3(-slopeX, 1, -slopeZ).normalize().toArray();
    const frame = () => layer.sync({ battlefieldSim: sim, enabled: true, renderDt: 0.04, elapsedSec: 1,
        sampleSurfaceElev: (x, z) => ground((x - 0.5) * SANDTABLE_WIDTH, (z - 0.5) * SANDTABLE_DEPTH),
        sampleSurfaceNormal: (_x, _z, out) => { [out[0], out[1], out[2]] = normal; } });
    sim.yaw[unit] = sim.prevYaw[unit] = 0;
    sim.accumulatorSec = BATTLEFIELD_STEP_DT;
    try {
        frame();
        const bucket = layer.getUnitBucket(ROLE.RIFLEMAN, 3);
        const { hullMesh, animStateAttr, rigStateAttr, rigControlsAttr, leftFootAttr, rightFootAttr } = bucket;
        const roots = new Matrix4();
        const scales = () => new Vector3().setFromMatrixScale(roots).toArray();
        const boots = Object.values({ hull: hullMesh, dark: bucket.darkMesh, accent: bucket.accentMesh })
            .flatMap(({ geometry }) => vertexRows(geometry, ([limb], joint) =>
                (limb === LIMB.LEFT_LEG || limb === LIMB.RIGHT_LEG) && joint[3] === LEG_JOINT.BOOT));
        assert.ok(boots.length > 0);
        const transform = (point, pivot, meta, joint) => {
            hullMesh.getMatrixAt(0, roots);
            const posed = evaluateVoxelLimbTransform(point, pivot, meta, animStateAttr.array, 1, {
                joint, rig: rigStateAttr.array, controls: rigControlsAttr.array, instanceScales: scales(),
                leftFoot: leftFootAttr.array, rightFoot: rightFootAttr.array,
            });
            return new Vector3(...posed).applyMatrix4(roots);
        };
        const checkSoles = () => {
            for (const [point, pivot, meta, joint] of boots) {
                if (Math.abs(point[1] - bucket.legs[meta[0] - LIMB.LEFT_LEG].sole) > 1e-6) continue;
                const world = transform(point, pivot, meta, joint);
                const gap = (world.y - ground(world.x, world.z)) * METRES_PER_WORLD_UNIT;
                assert.ok(Math.abs(gap) < 0.022, `sole gap ${gap}m on inclined ground`);
            }
        };
        checkSoles();
        assert.ok(Math.abs(leftFootAttr.getW(0)) > 0.1);
        const [, pivot, meta, joint] = boots.find(([, , [limb]]) => limb === LIMB.LEFT_LEG);
        const leftAnkle = () => transform(joint.slice(0, 3), pivot, meta, joint);
        const speed = 1.45;
        sim.vy[unit] = metresToWorld(speed) / SANDTABLE_DEPTH;
        sim.prevStridePhase[unit] = sim.stridePhase[unit] = 0.16 * Math.PI * 2;
        frame();
        const planted = leftAnkle();
        const step = 0.15;
        sim.prevY[unit] = sim.y[unit];
        sim.y[unit] += metresToWorld(step * getBipedStrideMetres(ROLE.RIFLEMAN, speed)) / SANDTABLE_DEPTH;
        sim.prevStridePhase[unit] = sim.stridePhase[unit];
        sim.stridePhase[unit] += step * Math.PI * 2;
        frame();
        assert.ok(leftAnkle().distanceTo(planted) < metresToWorld(0.018), 'planted ankle must stay fixed in world space');
        const [, rightPivot, rightMeta, rightJoint] = boots.find(([, , [limb]]) => limb === LIMB.RIGHT_LEG);
        const airborne = transform(rightJoint.slice(0, 3), rightPivot, rightMeta, rightJoint);
        const ankleHeight = (bucket.legs[1].ankle[1] - bucket.legs[1].sole) * scales()[1];
        assert.ok(airborne.y > ground(airborne.x, airborne.z) + ankleHeight + metresToWorld(0.04), 'swing foot must clear the terrain');
    } finally {
        layer.dispose();
    }
});

test('in-place tank yaw moves the two tread loops equally in opposite directions', () => {
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ seed: 88, capacity: 32 });
    const index = sim.spawnUnit({ factionId: 'red', role: ROLE.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
    sim.accumulatorSec = BATTLEFIELD_STEP_DT;
    sim.groundTurn[index] = 0.12;
    try {
        layer.sync({ battlefieldSim: sim, enabled: true, renderDt: 0.05, sampleSurfaceElev: () => 0.4 });
        const bucket = layer.getUnitBucket(ROLE.TANK, 3);
        const scales = [bucket.widthScale, bucket.heightScale, bucket.lengthScale];
        const links = vertexRows(bucket.darkMesh.geometry, ([limb, , offset]) => limb === LIMB.TRACK_LINK
            && offset > 0.24 && offset < 0.35);
        assert.ok(links.some(([, [x]]) => x < 0) && links.some(([, [x]]) => x > 0));
        for (const [, pivot, meta, joint] of links) {
            const resolved = evaluateVoxelLimbTransform(pivot, pivot, meta, bucket.animStateAttr.array, 1, {
                joint, rig: bucket.rigStateAttr.array, controls: bucket.rigControlsAttr.array, instanceScales: scales,
            });
            const distance = (resolved[2] - pivot[2]) * scales[2];
            assert.ok(Math.abs(distance - pivot[0] * scales[0] * 0.12) < 1e-6);
            assert.ok(Math.abs(resolved[1] - pivot[1]) < 1e-6, 'lower track stays parallel to the road');
        }
    } finally {
        layer.dispose();
    }
});

test('cargo stays centred in the worker grip during carry and placement without changing size', () => {
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ seed: 77, capacity: 32 });
    const worker = sim.spawnUnit({ factionId: 'red', role: ROLE.WORKER, eraIndex: 3, x: 0.5, y: 0.5 });
    sim.carryKind[worker] = CARRY_KINDS.MATERIALS;
    const person = new Matrix4();
    const crate = new Matrix4();
    const sync = () => layer.sync({ battlefieldSim: sim, enabled: true, renderDt: 0.05, sampleSurfaceElev: () => 0.4 });
    try {
        sync();
        const bucket = layer.getUnitBucket(ROLE.WORKER, 3);
        const checkGrip = () => {
            bucket.hullMesh.getMatrixAt(0, person);
            layer.carryCrateMesh.getMatrixAt(0, crate);
            const centres = bucket.hands.anchors.map((hand) => {
                const posed = evaluateVoxelLimbTransform(hand.point, hand.pivot, hand.meta, bucket.animStateAttr.array, sim.simTimeSec, {
                    joint: hand.joint, controls: bucket.rigControlsAttr.array, rig: bucket.rigStateAttr.array,
                });
                return new Vector3(...posed).applyMatrix4(person);
            });
            const position = new Vector3().setFromMatrixPosition(crate);
            assert.ok(centres[0].add(centres[1]).multiplyScalar(0.5).distanceTo(position) < 2e-6);
            return [position.y, new Vector3().setFromMatrixScale(crate).x * HELD_CRATE_EDGE];
        };
        const [carryHeight, width] = checkGrip();
        sim.cargoHandlingByUnit.set(worker, { phase: 'place', age: 0.05 });
        sync();
        const [placeHeight, placeWidth] = checkGrip();
        assert.ok(Math.abs(placeHeight - carryHeight) > metresToWorld(0.03));
        assert.ok(Math.abs(placeWidth - width) < 2e-6);
    } finally {
        layer.dispose();
    }
});
