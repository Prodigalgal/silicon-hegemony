import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { getAirfieldRunwayFootprint, getSiteFootprint, makeRectangularFootprint } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { apronParkingPose, apronPoint, getAirfieldApron } from '@silicon-hegemony/core/game/sovereignty/sites/airfieldApronGeometry.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ROW_WORK_SEC } from '@silicon-hegemony/core/game/battlefield/society/cropWork.js';
import { buildSiteGroundworks, syncSiteGroundworks } from '../../src/map-webgl3d/sites/webglSiteGroundworks.js';
import { WebglWorldSitesLayer } from '../../src/map-webgl3d/webglWorldSitesLayer.js';
import { SANDTABLE_WIDTH, SANDTABLE_DEPTH, planeToWorld } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { getTerrainPeakUnderFootprint } from '../../src/map-webgl3d/terrain/footprintElevation.js';

const peaks = (base) => ({
    sampleBorderElev: (x) => x > 0.502 && x < 0.507 ? base + 0.58 : base,
    sampleRawGround(x) { return this.sampleBorderElev(x); },
    sampleFootprintPeak: () => base + 0.58,
    sampleSurfaceNormal: (_x, _y, out) => { out[0] = out[2] = 0; out[1] = 1; return out; },
});

function footprintPoint({ x, y, cos, sin, scale }, { x: dx, z: dz }) {
    return [x + (cos * dx + sin * dz) * scale / SANDTABLE_WIDTH,
        y + (-sin * dx + cos * dz) * scale / SANDTABLE_DEPTH];
}

test('山脚地基只取占地内的最高点，并保留穿过占地的真实山脊', () => {
    const grid = { width: 1, height: 1, elevations: [0.8, 0.8, 0.8, 3.8], diagonals: [0] };
    const smallSite = makeRectangularFootprint(0.15, 0.15, SANDTABLE_WIDTH * 0.1, SANDTABLE_DEPTH * 0.1, 0);
    const heightAt = (x, y) => 0.8 + 3 * Math.min(x, y);
    const peak = getTerrainPeakUnderFootprint(smallSite, grid, heightAt);
    assert.ok(Math.abs(peak - 1.4) < 1e-9, `占地以外的山峰不能把地基抬到 3.8，实际标高 ${peak}`);

    const ridges = [
        { y: 0.42, elevations: [1.7, 0.7, 0.7, 1.7], sample: (x, y) => 1.7 - Math.abs(x - y) },
        { y: 0.55, elevations: [0.7, 1.7, 1.7, 0.7], sample: (x, y) => 1.7 - Math.abs(x + y - 1) },
    ];
    ridges.forEach(({ y, elevations, sample }, diagonal) => {
        const footprint = makeRectangularFootprint(0.3, y, SANDTABLE_WIDTH * 0.3, SANDTABLE_DEPTH * 0.3, 0);
        const corners = footprint.shape.corners.map((corner) => sample(...footprintPoint(footprint, corner)));
        assert.ok(Math.max(...corners, sample(footprint.x, footprint.y)) < 1.7);
        const actual = getTerrainPeakUnderFootprint(footprint, { ...grid, elevations, diagonals: [diagonal] }, sample);
        assert.ok(Math.abs(actual - 1.7) < 1e-9, `模型底面必须盖过占地边界与地形对角线的交点 ${actual}`);
    });
});

test('崎岖地面上的农田和作业点共用标高，三条田垄分别收割、再生并在拆除后消失', t => {
    const field = { id: 'field', kind: 'farmland', planeX: 0.5, planeY: 0.5, modelYaw: 0.6,
        ownerFactionId: 'a', status: 'operational', level: 1 };
    const data = { campaignMap: { seed: 'crop-fixture', regionsById: {} }, factions: { a: { era: { index: 3 } } },
        worldSites: { byId: { field }, revision: 1, structureRevision: 1 } };
    const runtime = { state: { data }, worldGroup: new THREE.Group(), naturalGround: peaks(0.7) };
    const layer = new WebglWorldSitesLayer();
    t.after(() => layer.dispose());
    syncSiteGroundworks(runtime);
    const grade = runtime.siteGroundworks.grades.get(field.id);
    assert.ok(grade > 1.28);
    const footprint = getSiteFootprint(field);
    for (const corner of footprint.shape.corners) {
        assert.ok(Math.abs(runtime.sampleSurfaceElev(...footprintPoint(footprint, corner)) - grade) < 1e-9);
    }
    layer.sync({ ...data, sampleSurfaceElev: runtime.sampleSurfaceElev });
    assert.equal(layer._cropMesh.count, 3);
    const transform = new THREE.Matrix4();
    const height = index => {
        layer._cropMesh.getMatrixAt(index, transform);
        assert.ok(Math.abs(transform.elements[13] - grade) < metresToWorld(0.03));
        return transform.elements[5];
    };
    const full = height(1);
    const middle = { worker: 0, uid: 14, readyAt: 0 };
    const sim = { simTimeSec: 20, cropRows: new Map([['field', { rows: [{}, middle, {}] }]]),
        alive: [1], unitUid: [14], taskState: [TASK.CIV_FARMING], taskTimer: [ROW_WORK_SEC / 2] };
    const draw = () => layer.animate({ elapsedSec: sim.simTimeSec, dt: 0.05, battlefieldSim: sim });
    draw();
    assert.ok(height(1) < full * 0.55 && height(1) > full * 0.45);
    sim.taskState[0] = TASK.CIV_LIFT_HARVEST;
    draw();
    assert.ok(height(1) < full * 0.05);
    Object.assign(middle, { worker: -1, sownAt: 20, readyAt: 68 });
    sim.simTimeSec = 44;
    draw();
    assert.ok(height(1) < full * 0.55 && height(1) > full * 0.45);
    assert.equal(height(0), full);
    assert.equal(height(2), full);
    sim.simTimeSec = 68;
    draw();
    assert.equal(height(1), full);
    layer.sync({ ...data, worldSites: { byId: {}, revision: 2, structureRevision: 2 }, sampleSurfaceElev: runtime.sampleSurfaceElev });
    assert.equal(layer._cropMesh?.count ?? 0, 0);
});

test('地基盖过模型内部的山脊，扩建后模型和单位从同一平台高度采样', () => {
    const building = { id: 'home', kind: 'residential_block', planeX: 0.5, planeY: 0.5,
        modelYaw: Math.PI / 6, status: 'constructing', modelExpansion: 1, level: 2, buildProgress: 0.35 };
    const data = { campaignMap: { seed: 'grade-fixture', regionsById: {} },
        worldSites: { byId: { home: building }, revision: 2, structureRevision: 2 } };
    const runtime = { state: { data }, worldGroup: new THREE.Group(), naturalGround: peaks(0.7) };
    const layer = new WebglWorldSitesLayer();
    try {
        syncSiteGroundworks(runtime);
        const grade = runtime.siteGroundworks.grades.get(building.id);
        assert.ok(grade > 1.28);
        const footprint = getSiteFootprint(building);
        for (const corner of footprint.shape.corners) {
            assert.ok(Math.abs(runtime.sampleSurfaceElev(...footprintPoint(footprint, corner)) - grade) < 1e-9);
        }
        assert.equal(runtime.sampleSurfaceSlope(0.5, 0.5), 0);
        assert.equal(runtime.sampleSurfaceElev(0.55, 0.55), 0.7);
        const xz = planeToWorld(footprint.x, footprint.y);
        const ray = new THREE.Raycaster(new THREE.Vector3(xz[0], 4, xz[2]), new THREE.Vector3(0, -1, 0));
        assert.ok(Math.abs(ray.intersectObject(runtime.siteGroundworks.mesh)[0].point.y - grade) < 1e-6);
        const syncLayer = () => layer.sync({ ...data, sampleSurfaceElev: runtime.sampleSurfaceElev });
        syncLayer();
        assert.equal(layer._siteElevCache.get(building.id).placeElev, grade);
        const sampler = runtime.sampleSurfaceElev;
        data.worldSites.revision += 1;
        building.buildProgress += 0.1;
        syncSiteGroundworks(runtime);
        assert.equal(runtime.sampleSurfaceElev, sampler);
        data.worldSites.structureRevision += 1;
        runtime.naturalGround = peaks(0.9);
        syncSiteGroundworks(runtime);
        syncLayer();
        assert.ok(layer._siteElevCache.get(building.id).placeElev > 1.48);
        runtime.state.data = { ...data, battlefieldSessionId: 'another-save',
            worldSites: { ...data.worldSites, byId: { home: { ...building, planeX: 0.58 } } } };
        syncSiteGroundworks(runtime);
        assert.equal(runtime.sampleSurfaceElev(0.5, 0.5), 0.9);
        assert.ok(runtime.sampleSurfaceElev(0.58, 0.5) > 1.48);
    } finally {
        runtime.siteGroundworks?.mesh.geometry.dispose();
        runtime.siteGroundworks?.mesh.material.dispose();
        layer.dispose();
    }
});

test('长跑道施工时保留整段找平，完工增加与中心线一致的路面和标线', () => {
    const runway = { x: 0.5, y: 0.5, yaw: Math.PI / 3, length: 15, width: 1.75 };
    const airport = { id: 'airbase', kind: 'airbase', planeX: 0.5, planeY: 0.55, status: 'constructing', runway };
    const data = { worldSites: { byId: { airbase: airport } } };
    const early = buildSiteGroundworks(data, peaks(0.6));
    airport.status = 'operational';
    const complete = buildSiteGroundworks(data, peaks(0.6));
    try {
        assert.equal(complete.runwayCount, 1);
        assert.equal(complete.longestRunway, 15);
        const footprint = getAirfieldRunwayFootprint(airport);
        for (const corner of footprint.shape.corners) {
            const point = footprintPoint(footprint, corner);
            assert.ok(Math.abs(complete.sampleElev(...point) - complete.sampleElev(runway.x, runway.y)) < 1e-8);
            assert.equal(complete.sampleElev(...point), early.sampleElev(...point));
        }
        assert.ok(complete.mesh.geometry.getAttribute('position').count > early.mesh.geometry.getAttribute('position').count);
    } finally {
        for (const works of [early, complete]) {
            works.mesh.geometry.dispose();
            works.mesh.material.dispose();
        }
    }
});

test('滑行道和三个机位跟跑道共用标高，完工后生成各机位的铺装和引导线', () => {
    const runway = { x: 0.5, y: 0.5, yaw: Math.PI / 6, length: metresToWorld(420), width: metresToWorld(28),
        apron: { size: 'heavy', bays: 3, side: -1, reverse: true } };
    const airport = { id: 'airbase', kind: 'airbase', planeX: 0.55, planeY: 0.67, status: 'operational', runway };
    const natural = peaks(0.7);
    natural.sampleFootprintPeak = ({ x, y }) => x + y > 0.99 ? 1.6 : 0.7;
    const ground = buildSiteGroundworks({ worldSites: { byId: { airbase: airport } } }, natural);
    try {
        const apron = getAirfieldApron(runway);
        const grade = ground.sampleElev(runway.x, runway.y);
        assert.deepEqual([ground.runwayCount, ground.apronCount, ground.parkingBayCount], [1, 1, 3]);
        for (const bay of [1, 2, 3]) {
            const stand = apronParkingPose(apron, bay);
            assert.ok(Math.abs(ground.sampleElev(stand.planeX, stand.planeY) - grade) < 1e-8);
            assert.equal(ground.findAirfieldAt(stand.planeX, stand.planeY), airport.id);
            const center = planeToWorld(stand.planeX, stand.planeY);
            const ray = new THREE.Raycaster(new THREE.Vector3(center[0], 6, center[2]), new THREE.Vector3(0, -1, 0));
            assert.ok(ray.intersectObject(ground.mesh)[0].point.y > grade, 'painted apron is an actual surface above the grading mesh');
        }
        const [x, y] = apronPoint(apron, 4, apron.lane);
        assert.ok(Math.abs(ground.sampleElev(x, y) - grade) < 1e-8);
    } finally {
        ground.mesh.geometry.dispose();
        ground.mesh.material.dispose();
    }
});
