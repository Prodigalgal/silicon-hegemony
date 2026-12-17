import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';

function syncLayer(layer, sim, detailScale) {
    return layer.sync({
        battlefieldSim: sim,
        sampleSurfaceElev: () => 0.4,
        detailScale,
        elapsedSec: 0,
        isPaused: true,
        enabled: true,
    });
}

function measureRenderedBody(bucket, includeTracks) {
    let result = 0;
    const transform = new THREE.Matrix4();
    const point = new THREE.Vector3();
    const center = new THREE.Vector3();
    for (const mesh of includeTracks ? [bucket.hullMesh, bucket.darkMesh] : [bucket.hullMesh]) {
        mesh.getMatrixAt(0, transform);
        center.setFromMatrixPosition(transform);
        const position = mesh.geometry.getAttribute('position');
        for (let i = 0; i < position.count; i += 1) {
            point.fromBufferAttribute(position, i).applyMatrix4(transform).sub(center);
            result = Math.max(result, Math.hypot(point.x, point.z));
        }
    }
    return result;
}

test('早期步兵、现代坦克与硅基火炮的渲染主体贴合单位实体尺寸，远近显示使用同一比例', () => {
    const sim = new BattlefieldSimulation({ seed: 85 });
    const layer = new WebglVoxelUnitsLayer();
    try {
        const cases = [
            { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0, x: 0.4 },
            { role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5 },
            { role: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 4, x: 0.6 },
        ];
        for (const { role, eraIndex, x } of cases) {
            assert.ok(sim.spawnUnit({ factionId: 'red', role, eraIndex, x, y: 0.5 }) >= 0);
        }

        for (const detailScale of [0.4, 1]) {
            assert.equal(syncLayer(layer, sim, detailScale), cases.length);
            for (const { role, eraIndex } of cases) {
                const bucket = layer.getUnitBucket(role, eraIndex);
                assert.equal(bucket.liveCount, 1);
                const expected = getGroundUnitDimensions(role, eraIndex).radius;
                const rendered = measureRenderedBody(bucket, role !== BATTLEFIELD_ROLES.RIFLEMAN);
                assert.ok(Math.abs(rendered - expected) < 0.004, `role=${role}, era=${eraIndex}, zoom=${detailScale}, rendered=${rendered}, physical=${expected}`);
            }
        }
    } finally {
        layer.dispose();
    }
});

test('地面单位用当前实例模型拾取，覆盖近远景、侧边空白和死亡后的残骸', () => {
    const sim = new BattlefieldSimulation({ seed: 17 });
    const tank = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
    const infantry = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0, x: 0.5, y: 0.506 });
    const layer = new WebglVoxelUnitsLayer();
    const ray = new THREE.Raycaster();
    const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
    const matrix = new THREE.Matrix4();
    const pickedPoint = new THREE.Vector3();
    const expectedTank = { unitIdx: tank, unitUid: sim.unitUid[tank] };
    const expectedInfantry = { unitIdx: infantry, unitUid: sim.unitUid[infantry] };
    try {
        for (const distance of [2, 35]) {
            assert.equal(syncLayer(layer, sim, distance < 10 ? 1 : 0.4), 2);
            camera.position.set(0, distance, 0);
            camera.up.set(0, 0, -1);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
            const pickHullAt = (bucket, localX, localY) => {
                bucket.hullMesh.getMatrixAt(0, matrix);
                pickedPoint.set(localX, localY, 0).applyMatrix4(matrix).project(camera);
                ray.setFromCamera(pickedPoint, camera);
                return layer.pickUnit(ray, sim);
            };

            assert.deepEqual(pickHullAt(layer.buckets[BATTLEFIELD_ROLES.TANK], 0.28, 0.28), expectedTank);
            assert.deepEqual(pickHullAt(layer.ancientBuckets[BATTLEFIELD_ROLES.RIFLEMAN], 0, 0.43), expectedInfantry);
            assert.equal(pickHullAt(layer.buckets[BATTLEFIELD_ROLES.TANK], 0.8, 0.28), null);
        }

        // 浅角度下，前景坦克先挡住同一视线内的步兵。
        ray.set(new THREE.Vector3(0, 0.47, -1), new THREE.Vector3(0, 0, 1));
        assert.deepEqual(layer.pickUnit(ray, sim), expectedTank);
        sim.killUnit(tank);
        assert.deepEqual(layer.pickUnit(ray, sim), expectedInfantry);
        syncLayer(layer, sim, 0.4);
        assert.deepEqual(layer.pickUnit(ray, sim), expectedInfantry);
    } finally {
        layer.dispose();
    }
});
