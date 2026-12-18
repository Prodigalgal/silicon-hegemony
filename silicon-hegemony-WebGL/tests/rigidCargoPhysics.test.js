import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { emitCurbsideUnloadCrates } from '@silicon-hegemony/core/game/battlefield/logistics/convoyRoadMotion.js';
import { RigidCargoWorld } from '../src/map-webgl3d/physics/rigidCargoWorld.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { advanceWreckRigidBodies, prepareWreckRigidBodies, removeWreckRigidBodies, writeWreckPiece } from '../src/map-webgl3d/units/wreckRigidBodies.js';

function makeBox(world, x, y, z, { vx = 0, vy = 0, vz = 0 } = {}) {
    return world.addBox({
        position: { x, y, z }, velocity: { x: vx, y: vy, z: vz },
        twist: { x: 0, y: 0, z: 0 }, halfWidth: 0.2, halfHeight: 0.16, mass: 27,
    });
}

test('Rapier keeps two actual crates stacked across a terrain patch edge', t => {
    const world = new RigidCargoWorld();
    t.after(() => world.dispose());
    const bottom = makeBox(world, 8, 0.3, -0.1);
    const top = makeBox(world, 8, 1.55, -0.1);
    const flat = () => 0;
    for (let i = 0; i < 180; i++) world.step(1 / 60, flat);
    assert.ok(Math.abs(bottom.translation().y - 0.16) < 0.015);
    assert.ok(Math.abs(top.translation().y - 0.48) < 0.02);
    assert.ok(world.terrain.tiles.size >= 2);
    assert.ok(Math.abs(top.linvel().y) < 0.04);
    world.removeBox(top);
    assert.equal(world.bodies.size, 1);
});

test('detached vehicle parts move separately under gravity and stop advancing while paused', t => {
    const geometry = new BoxGeometry(1, 0.4, 1.4);
    const bucket = { bodyScale: 1, widthScale: 0.22, heightScale: 0.22, lengthScale: 0.32,
        hullMesh: { geometry }, accentMesh: { geometry } };
    const item = { wx: 0, wy: 0.64, wz: 0, yaw: 0, turretYaw: 0, scale: 1, role: 2, era: 3,
        isVehicle: true, fallSign: 1, hitDirX: 1, hitDirZ: 0, initVx: 0, initVz: 0,
        partVx: 0.5, partVy: 1.15, partVz: 0.2, partSpinX: 2, partSpinZ: 3 };
    const layer = {};
    prepareWreckRigidBodies(layer, item, bucket, () => 0.64);
    t.after(() => {
        layer._wreckDynamics.dispose();
        geometry.dispose();
    });
    const { hull, part } = item.wreckPhysics;
    const start = part.body.translation();
    const terrain = () => 0.64;
    for (let i = 0; i < 150; i++) advanceWreckRigidBodies(layer, 1 / 60, terrain);
    const at = part.body.translation();
    assert.ok(at.y < start.y && at.x > start.x + 0.2);
    assert.ok(Math.abs(at.x - hull.body.translation().x) > 0.1);
    const matrix = new Float32Array(16);
    writeWreckPiece(matrix, 0, part, 0.22, 0.22, 0.32);
    assert.ok(matrix.every(Number.isFinite));
    advanceWreckRigidBodies(layer, 0, terrain);
    assert.deepEqual(part.body.translation(), at);
    removeWreckRigidBodies(layer, item);
    assert.equal(layer._wreckDynamics.bodies.size, 0);
});

test('the same release travels down slope at 30 and 60 FPS and holds while paused', t => {
    const slope = x => -0.65 * x;
    function run(fps) {
        const world = new RigidCargoWorld();
        t.after(() => world.dispose());
        const box = makeBox(world, -0.45, 1.65, 3, { vx: 1.15 });
        for (let i = 0; i < 2 * fps; i++) world.step(1 / fps, slope);
        const at = box.translation();
        for (let i = 0; i < 40; i++) world.step(0, slope);
        assert.deepEqual(box.translation(), at);
        assert.ok(at.x > 1, 'crate should move down the slope after landing');
        assert.ok(at.y > slope(at.x) + 0.12);
        return at;
    }
    assert.deepEqual(run(30), run(60));
});

test('the unloading event releases matching-scale crates by the tailgate and renders their rigid poses', t => {
    const ribbon = new WebglRibbonTrailsLayer();
    t.after(() => ribbon.dispose());
    const convoy = { mode: 'road', eraIndex: 3, x: 0.5, y: 0.5, yaw: 0, targetX: 0.52, targetY: 0.51, ammoPayload: 72 };
    const sim = { pendingSupplyDrops: [], simTimeSec: 2, stepCount: 40 };
    emitCurbsideUnloadCrates(sim, convoy, 3, 'ammo');
    assert.equal(sim.pendingSupplyDrops.length, 3);
    for (const item of sim.pendingSupplyDrops) {
        assert.ok(item.fromY < convoy.y && item.toY < item.fromY);
        assert.ok(item.releaseMetres > 0.9 && item.releaseMetres < 2.3);
    }
    const sampleSurfaceElev = (_x, y) => (y - 0.5) * 45 + 0.64;
    const sync = (dt, isPaused = false) => ribbon.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev, dt, isPaused });
    sync(1 / 60);
    assert.equal(ribbon.supplyCrates.backend, 'rapier');
    assert.equal(ribbon.renderedSupplyDrops, 3);
    const box = ribbon.supplyCrates.crates[0];
    const starting = box.body.translation();
    for (let i = 0; i < 90; i++) sync(1 / 60);
    const at = box.body.translation();
    assert.ok(at.y < starting.y - 0.5);
    assert.ok(at.z < starting.z - 0.2);
    const mesh = ribbon.supplyCrates.mesh;
    const position = new Vector3(), size = new Vector3();
    const drawMatrix = new Matrix4();
    mesh.getMatrixAt(2, drawMatrix);
    drawMatrix.decompose(position, new Quaternion(), size);
    assert.ok(Math.abs(position.y * 16 - at.y) < 1e-5);
    mesh.geometry.computeBoundingBox();
    const { min, max } = mesh.geometry.boundingBox;
    const drawnWidthMetres = (max.x - min.x) * size.x * 16;
    assert.ok(Math.abs(drawnWidthMetres - 0.40) < 0.03);
    sync(1 / 60, true);
    assert.deepEqual(at, box.body.translation());
    assert.equal(convoy.ammoPayload, 72);
    for (let i = 0; i < 360; i++) sync(1 / 60);
    assert.equal(ribbon.renderedSupplyDrops, 0);
    assert.equal(ribbon.supplyCrates.physics.bodies.size, 0);
    assert.equal(ribbon.supplyCrates.physics.terrain.tiles.size, 0);
    ribbon.clear();
    assert.equal(ribbon.supplyCrates.physics, null);
});
