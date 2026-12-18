import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Matrix4, Ray, Triangle, Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import {
    getReceivingBays, getReceivingPose, OPENING_SEC, PLACED_SEC, RECEIVED_SEC, CLOSED_SEC,
    RECEIVING_CRATE_OFFSET, RECEIVING_CRATE_TRAVEL, RECEIVING_TRAY_TRAVEL,
} from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { planeToWorld } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { WebglWorldSitesLayer } from '../../src/map-webgl3d/webglWorldSitesLayer.js';

const map = { seed: 'receiving-test', regionsById: {} };
const grade = 0.784;
const epsilon = 0.0003; // metres, including float32 instance translations at the map edge
const site = (kind, id = 'store') => ({
    kind, id, ownerFactionId: 'blue', planeX: 0.917, planeY: 0.103, modelYaw: 1.357, status: 'operational',
});

function fixture(t) {
    const layer = new WebglWorldSitesLayer();
    t.after(() => layer.dispose());
    let revision = 0;
    const sync = (sites, era = 3) => {
        const sampleSurfaceElev = () => 0.62;
        sampleSurfaceElev.siteGrades = new Map(sites.map(s => [s.id, grade]));
        const args = {
            campaignMap: map, factions: { blue: { era: { index: era } }, red: { era: { index: 0 } } },
            worldSites: { revision: ++revision, byId: Object.fromEntries(sites.map(s => [s.id, s])) }, sampleSurfaceElev,
        };
        layer.sync(args);
        return args;
    };
    return { layer, sync };
}

// Read the actual instanced triangles in metres, relative to the simulation's
// threshold. This catches wrong yaw, hidden solid walls and mismatched grade.
function surfaces(bay, mesh, slot = bay.slot) {
    const world = new Matrix4();
    mesh.getMatrixAt(slot, world);
    const local = new Matrix4().makeRotationY(bay.yaw).scale(new Vector3(M, M, M))
        .setPosition(...planeToWorld(...bay.threshold, grade + bay.floorY)).invert().multiply(world);
    const positions = mesh.geometry.getAttribute('position');
    const point = index => new Vector3().fromBufferAttribute(positions, index).applyMatrix4(local);
    const triangles = [];
    for (let i = 0; i < positions.count; i += 3) triangles.push(new Triangle(point(i), point(i + 1), point(i + 2)));
    return triangles;
}

function distance(triangles, from, direction) {
    const ray = new Ray(new Vector3(...from), new Vector3(...direction));
    const point = new Vector3();
    let nearest = Infinity;
    for (const { a, b, c } of triangles) {
        if (ray.intersectTriangle(a, b, c, false, point)) nearest = Math.min(nearest, point.distanceTo(ray.origin));
    }
    return nearest;
}

function close(actual, expected) {
    assert.ok(Math.abs(actual - expected) < epsilon, `${actual} m, expected ${expected} m`);
}

function clear(triangles, min, max) {
    const box = new Box3(new Vector3(...min), new Vector3(...max)).expandByScalar(-epsilon);
    assert.equal(triangles.some(face => box.intersectsTriangle(face)), false, `obstruction between ${min} and ${max}`);
}

test('粮仓两面六口和物资仓库两口在各时代、旋转和扩建后均有净空和滑轨支撑', t => {
    const { layer, sync } = fixture(t);
    let inspected = 0;
    for (const kind of [SITE.GRANARY, SITE.MATERIAL_WAREHOUSE]) {
        const building = site(kind);
        for (const era of [0, 1, 2, 3, 4]) for (const [steps, yaw] of [0, 1.357, -2.72, Math.PI / 2].entries()) {
            building.modelExpansion = steps;
            building.modelYaw = yaw;
            sync([building], era);
            const model = [...layer._assetBuckets.values()].find(b => b.sites?.includes(building)).naturalMesh;
            const bays = getReceivingBays(building, map, era);
            assert.equal(layer.receivingBays.size, kind === SITE.GRANARY ? 6 : 2);
            const receivingBays = new Map(bays.map(bay => [bay.key, { bay, elapsed: OPENING_SEC }]));
            layer.animate({ battlefieldSim: { receivingBays } });
            for (const physical of bays) {
                const bay = layer.receivingBays.get(physical.key);
                assert.equal(bay.ancient, era < 2);
                assert.equal(bay.open, 1);
                assert.equal(bay.extension, 1);
                const buildingFaces = surfaces(bay, model, 0);
                const frame = surfaces(bay, bay.frameMesh);
                // The guard covers the stowed door without intersecting its handle.
                close(distance(frame, [0, 1.06, 0.126], [0, 0, 1]), 0.016);
                close(distance(frame, [0, 1.06, 0.056], [0, 0, -1]), 0.006);
                const tray = surfaces(bay, bay.trayMesh);
                const room = [...buildingFaces, ...frame, ...tray, ...surfaces(bay, bay.doorMesh)];
                clear(room, [-0.52, 0, -0.98], [0.52, 0.83, 0.62]);
                close(distance(room, [0, 0.45, 0], [0, 0, -1]), 0.98);
                close(distance(room, [0, 0.45, -0.4], [0, 1, 0]), 0.83 - 0.45);
                close(distance(frame, [0, 0.19, -0.82], [0, -1, 0]), 0.19);
                close(distance(tray, [0, 0.19, 0.34], [0, -1, 0]), 0.19);
                const underside = Math.min(...tray.map(face => face.a.y));
                clear(buildingFaces, [-0.45, underside, -0.95], [0.45, 0, 0.60]);
                for (const side of [-1, 1]) {
                    close(distance(room, [0, 0.45, -0.4], [side, 0, 0]), 0.52);
                    const foot = [side * 0.388, -0.4, -0.18];
                    close(distance(tray, foot, [0, 1, 0]), 0.4 + underside);
                    close(distance(buildingFaces, [foot[0], 0, foot[2]], [0, -1, 0]), -underside);
                }
                inspected++;
            }
        }
    }
    assert.equal(inspected, 160);
});

test('门和托板在模拟步之间连续运动，货箱滑行全程由托板或仓内底板支撑', t => {
    const { layer, sync } = fixture(t);
    const store = site(SITE.GRANARY);
    sync([store]);
    const [bay, idle] = [...layer.receivingBays.values()];
    const record = { bay: getReceivingBays(store, map)[0] };
    const sim = { receivingBays: new Map([[bay.key, record]]), accumulatorSec: BATTLEFIELD_STEP_DT / 2 };
    const frame = surfaces(bay, bay.frameMesh);
    for (let tick = 0; tick <= 160; tick++) {
        const time = CLOSED_SEC * tick / 160;
        record.prevElapsed = time - BATTLEFIELD_STEP_DT / 2;
        record.elapsed = time + BATTLEFIELD_STEP_DT / 2;
        layer.animate({ battlefieldSim: sim });
        const { open, extension, intake } = getReceivingPose(record.bay, record, time);
        const door = surfaces(bay, bay.doorMesh);
        const tray = surfaces(bay, bay.trayMesh);
        close(Math.min(...door.map(f => f.a.y)), open * 0.83);
        close(Math.max(...tray.map(f => f.a.z)), extension * RECEIVING_TRAY_TRAVEL / M);
        assert.equal(idle.open, 0);
        assert.equal(idle.extension, 0);
        if (time < PLACED_SEC || time > RECEIVED_SEC) continue;
        const z = (RECEIVING_CRATE_OFFSET - RECEIVING_CRATE_TRAVEL * intake) / M;
        const half = CARGO_EDGE_METRES / 2;
        const all = [...frame, ...door, ...tray];
        clear(all, [-half, 0, z - half], [half, CARGO_HEIGHT_METRES, z + half]);
        for (const dz of [-0.16, 0.16]) close(distance(all, [0, 0.16, z + dz], [0, -1, 0]), 0.16);
    }
});

test('收货口实例按材质复用，失去记录时关闭，扩容、清空和原场景恢复不残留旧实例', t => {
    const { layer, sync } = fixture(t);
    const granary = site(SITE.GRANARY);
    const warehouse = { ...site(SITE.MATERIAL_WAREHOUSE, 'other'), ownerFactionId: 'red' };
    sync([granary, warehouse]);
    const bay = layer.receivingBays.get('store#0');
    const record = { bay: getReceivingBays(granary, map)[0], elapsed: OPENING_SEC };
    const sim = { receivingBays: new Map([[bay.key, record]]) };
    const animate = () => layer.animate({ battlefieldSim: sim });
    animate();
    assert.equal(bay.open, 1);
    const version = bay.doorMesh.instanceMatrix.version;
    animate();
    assert.equal(bay.doorMesh.instanceMatrix.version, version);
    sim.receivingBays.clear();
    animate();
    assert.equal(bay.open, 0);
    assert.equal(bay.extension, 0);
    const extra = Array.from({ length: 10 }, (_, i) => site(SITE.GRANARY, `store-${i}`));
    sync([granary, warehouse, ...extra]);
    const larger = layer.receivingBays.get(bay.key);
    assert.equal(layer.staticGroup.children.filter(m => m.name.startsWith('receiving-')).length, 6);
    assert.equal(larger.doorMesh.count, 66);
    assert.notEqual(larger.doorMesh, bay.doorMesh);
    assert.equal(larger.doorMesh.geometry, bay.doorMesh.geometry);
    assert.equal(bay.doorMesh.parent, null);
    granary.modelExpansion = 1;
    sync([granary]);
    sim.receivingBays.set(bay.key, record);
    animate();
    assert.equal(layer.receivingBays.get(bay.key).open, 0);
    granary.status = 'constructing';
    warehouse.status = 'ruined';
    sync([granary, warehouse]);
    assert.equal(layer.receivingBays.size, 0);
    assert.equal(larger.trayMesh.visible, false);
    granary.status = 'operational';
    const args = sync([granary]);
    let disposed = 0;
    for (const resource of [larger.trayMesh, larger.trayMesh.material, larger.trayMesh.geometry]) {
        resource.addEventListener('dispose', () => disposed++);
    }
    layer.clear();
    assert.equal(disposed, 3);
    assert.equal(layer.receivingBays.size, 0);
    layer.sync(args);
    assert.equal(layer.receivingBays.size, 6);
    assert.notEqual(layer.receivingBays.get(bay.key).trayMesh, larger.trayMesh);
});
