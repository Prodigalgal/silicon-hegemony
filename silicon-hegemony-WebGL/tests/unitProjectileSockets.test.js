import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Triangle, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { ATTACK_ANIM_KINDS as A, BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { evaluateVoxelLimbTransform, LIMB_IDS as L } from '../src/assets/rigAssetCatalog.js';
import { ACTION_EQUIPMENT } from '../src/assets/rig/actionEquipment.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { resolveUnitSocket } from '../src/map-webgl3d/units/projectileSockets.js';
import { armReachForSlot } from '../src/map-webgl3d/units/handInteractions.js';
import { sampleHandPositions } from '../src/map-webgl3d/units/unitCarriedCargo.js';

function scene(t) {
    const sim = new BattlefieldSimulation({ seed: 42, capacity: 128 });
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    layer.group.position.set(0.12, -0.5, 0.77);
    layer.group.rotation.y = 0.52;
    function spawn(role, eraIndex, kind = A.GUN_FIRE, x = 0.5) {
        const id = sim.spawnUnit({ role, eraIndex, factionId: 'blue', x, y: 0.5, exactPosition: true });
        assert.ok(id >= 0);
        sim.yaw[id] = sim.prevYaw[id] = 0.83;
        sim.turretYaw[id] = sim.prevTurretYaw[id] = -0.34;
        sim.aimElevation[id] = sim.prevAimElevation[id] = 0.31;
        sim.attackAnimKind[id] = kind;
        sim.fireRecoil[id] = sim.attackAnimPhase[id] = 0.67;
        return id;
    }
    const sync = groundBounds => layer.sync({ battlefieldSim: sim, sampleSurfaceElev: () => 0.27, groundBounds });
    const locate = (id, shot = 0) => resolveUnitSocket(layer, id, sim.unitUid[id], shot);
    return { layer, sim, spawn, sync, locate };
}

// Check the triangles actually submitted for drawing, independently of the authored sockets.
function posedVertices(layer, bucket, mesh, limb, tag) {
    const { position, aLimbMeta: meta, aLimbPivot: pivot, aLimbJoint: joint } = mesh.geometry.attributes;
    const matrix = new Matrix4();
    mesh.getMatrixAt(0, matrix);
    mesh.updateWorldMatrix(true, false);
    matrix.premultiply(mesh.matrixWorld);
    const vertices = [];
    for (let i = 0; i < Math.min(position.count, mesh.geometry.drawRange.count); i++) {
        if (meta.getX(i) !== limb || (tag != null && meta.getW(i) !== tag)) continue;
        const read = attr => attr.array.subarray(i * attr.itemSize, (i + 1) * attr.itemSize);
        const local = evaluateVoxelLimbTransform(read(position), read(pivot), read(meta),
            bucket.animStateAttr.array, layer._limbTimeUniform.value, {
                armReach: armReachForSlot(bucket, 0), joint: read(joint), rig: bucket.rigStateAttr.array, controls: bucket.rigControlsAttr.array,
            });
        vertices.push(new Vector3(...local).applyMatrix4(matrix));
    }
    return vertices;
}

test('五个时代的发射挂点跟随可见道具、转台和多联模型的三角面', t => {
    const { layer, spawn, sync, locate, sim } = scene(t);
    const cases = [];
    for (let era = 0; era <= 4; era++) {
        function add(role, limb, shots = 1, kind = A.CANNON_BLAST, tag) {
            cases.push({ role, era, limb, shots, tag, id: spawn(role, era, kind) });
        }
        if (era < 2) {
            add(R.ARCHER, L.LEFT_ARM, 1, A.BOW_DRAW, ACTION_EQUIPMENT.PERSONAL);
            if (era === 1) add(R.MG_TROOPER, L.RIGHT_ARM, 1, A.CROSSBOW_RELEASE, ACTION_EQUIPMENT.PERSONAL);
            continue;
        }
        for (const role of [R.RIFLEMAN, R.ARCHER, R.MG_TROOPER, R.MILITIA, R.ROCKET_TROOPER, R.VANGUARD, R.CAPTAIN, R.PIONEER]) {
            const tag = role === R.PIONEER || role === R.CAPTAIN ? ACTION_EQUIPMENT.FIREARM : ACTION_EQUIPMENT.PERSONAL;
            add(role, L.RIGHT_ARM, 1, A.GUN_FIRE, tag);
        }
        add(R.TANK, L.BARREL, era === 4 ? 2 : 1);
        add(R.CHARIOT, L.BARREL, era === 4 ? 2 : 1);
        add(R.ARTILLERY, L.BARREL);
        add(R.AA_VEHICLE, era === 4 ? L.ROTARY_BARREL : L.BARREL, 2);
        add(R.SAM_VEHICLE, L.BARREL, [3, 4, 1][era - 2]);
        add(R.ANTI_TANK_GUN, L.BARREL);
        add(R.HOWITZER, L.BARREL);
    }
    const triangle = new Triangle(), nearest = new Vector3();
    for (const phase of [0.67, 0.22]) {
        sim.fireRecoil.fill(phase);
        sim.attackAnimPhase.fill(phase);
        sim.simTimeSec += 0.25;
        sync();
        for (const { role, era, limb, id, tag, shots } of cases) {
            const bucket = layer.getUnitBucket(role, era);
            const vertices = posedVertices(layer, bucket, tag ? bucket.darkMesh : bucket.accentMesh, limb, tag);
            const seen = new Set();
            for (let shot = 0; shot < shots; shot++) {
                const point = new Vector3().copy(locate(id, shot));
                seen.add(point.toArray().join(','));
                let distance = Infinity;
                for (let v = 0; v < vertices.length; v += 3) {
                    triangle.set(vertices[v], vertices[v + 1], vertices[v + 2]);
                    distance = Math.min(distance, triangle.closestPointToPoint(point, nearest).distanceTo(point));
                }
                assert.ok(distance < 1e-6, `role=${role} era=${era} phase=${phase} distance=${distance}`);
            }
            assert.equal(seen.size, shots);
            assert.deepEqual(locate(id, 0), locate(id, shots));
        }
    }
});

test('投掷点跟随实际道具中心和抛臂动画', t => {
    const { layer, sim, spawn, sync, locate } = scene(t);
    const spear = spawn(R.ROCKET_TROOPER, 0, A.JAVELIN_THROW);
    const stone = spawn(R.ARTILLERY, 1, A.CATAPULT_THROW);
    const check = (id, role, era, limb, tag) => {
        const bucket = layer.getUnitBucket(role, era);
        const vertices = posedVertices(layer, bucket, tag ? bucket.darkMesh : bucket.accentMesh, limb, tag);
        // The last faceted solid on the arm has two octagonal rings. Weight each distinct
        // corner once, regardless of how many triangles meet there.
        const corners = new Map();
        for (let i = vertices.length - 1; i >= 0 && corners.size < (tag ? 8 : 16); i--) {
            const v = vertices[i];
            corners.set(v.toArray().join(','), v);
        }
        const center = [...corners.values()].reduce((p, v) => p.add(v), new Vector3()).divideScalar(corners.size);
        assert.ok(center.distanceTo(locate(id)) < 1e-6);
        return center;
    };
    sync();
    const before = check(spear, R.ROCKET_TROOPER, 0, L.RIGHT_ARM, ACTION_EQUIPMENT.PERSONAL);
    const loaded = check(stone, R.ARTILLERY, 1, L.CATAPULT_ARM);
    sim.fireRecoil.fill(0.4);
    sim.attackAnimPhase.fill(0.4);
    sync();
    assert.ok(before.distanceTo(check(spear, R.ROCKET_TROOPER, 0, L.RIGHT_ARM, ACTION_EQUIPMENT.PERSONAL)) > 1e-5);
    assert.ok(loaded.distanceTo(check(stone, R.ARTILLERY, 1, L.CATAPULT_ARM)) > 1e-5);
});

test('早期战车跟随副手的手部，离座后回到车栏', t => {
    const { layer, sim, spawn, sync, locate } = scene(t);
    const car = spawn(R.CHARIOT, 1, A.BOW_DRAW);
    const archer = spawn(R.ARCHER, 1, A.BOW_DRAW);
    const passenger = { equipment: car, index: archer, uid: sim.unitUid[archer], phase: 'seated', seat: 1 };
    sim.embarkedFerryId[archer] = 9;
    sim.equipmentCrewByUnit.set(archer, passenger);
    sim.equipmentCrews.set(car, { uid: sim.unitUid[car], role: R.CHARIOT, era: 1, openPlatform: true,
        factionIdx: sim.factionIdx[car], members: [null, passenger], cabinId: 9 });
    sync();
    const hand = new Vector3();
    assert.ok(sampleHandPositions(layer.getUnitBucket(R.ARCHER, 1), 0, sim.simTimeSec, new Vector3(), hand));
    layer.group.localToWorld(hand);
    const seated = locate(car);
    assert.ok(hand.distanceTo(seated) < 1e-6);
    sim.equipmentCrews.delete(car);
    sim.equipmentCrewByUnit.delete(archer);
    sim.embarkedFerryId[archer] = -1;
    sync();
    assert.ok(hand.distanceTo(locate(car)) > 1e-5);
});

test('视野剔除、实例压缩、身份变化和图层隐藏时拒绝旧挂点', t => {
    const { layer, sim, spawn, sync, locate } = scene(t);
    const first = spawn(R.RIFLEMAN, 3, A.GUN_FIRE, 0.3);
    const second = spawn(R.RIFLEMAN, 3, A.GUN_FIRE, 0.6);
    sync();
    const before = locate(second);
    assert.ok(before && locate(first));
    assert.equal(resolveUnitSocket(layer, second, sim.unitUid[first], 0), null);
    sync({ minPx: 0.5, maxPx: 1, minPy: 0, maxPy: 1 });
    assert.equal(locate(first), null);
    assert.ok(new Vector3().copy(before).distanceTo(locate(second)) < 1e-5);
    layer.sync({ battlefieldSim: sim, enabled: false });
    assert.equal(locate(second), null);
});
