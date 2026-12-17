import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3, Ray, Triangle } from 'three';
import { ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { TRUCK_CAB } from '@silicon-hegemony/core/game/battlefield/logistics/truckCab.js';
import { BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as H, worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { cabDriverContact } from '../../src/map-webgl3d/units/truckCabContact.js';
import { CONVOY_ASSET_IDS } from '../../src/assets/artAssetContracts.js';
import { truckRide, TRUCK_TRAVEL } from '../../src/map-webgl3d/convoys/truckSuspension.js';

const { halfTrack, axleZ } = ROAD_WHEELS.truck;
const truck = () => ({ id: 1, mode: 'road', eraIndex: 3, status: 'enroute', factionId: 'blue', x: 0.5, y: 0.5, yaw: 0 });
const matrix = (mesh, slot = 0) => {
    const mat = new Matrix4();
    mesh.getMatrixAt(slot, mat);
    return mat;
};
function setup(t) {
    const c = truck();
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const sim = { convoys: [c], accumulatorSec: dt / 2, equipmentCrews: new Map() };
    const render = (surface, time = 0) => layer.sync({ battlefieldSim: sim, elapsedSec: time, sampleSurfaceElev: surface, enabled: true });
    return { c, layer, sim, render };
}

test('all six suspension channels reach a single raised patch, including under load transfer on cross slopes', t => {
    const { c, layer, render } = setup(t);
    let worst = 0;
    for (const yaw of [0, 0.54, -2.86]) for (const axle of [0, 1, 2]) for (const side of [-1, 1]) {
        c.yaw = yaw;
        c.suspension = { prevPitch: 0.01, pitch: 0.024, prevRoll: -0.015, roll: -0.023 };
        const scale = getSurfaceConvoyBodyScale(c);
        const cx = (Math.cos(yaw) * halfTrack * side + Math.sin(yaw) * axleZ[axle]) * scale;
        const cz = (Math.cos(yaw) * axleZ[axle] - Math.sin(yaw) * halfTrack * side) * scale;
        const ground = (x, y) => {
            const dx = (x - 0.5) * W, dz = (y - 0.5) * H;
            return 0.1 * dx - 0.06 * dz + 0.081 * m * Math.exp(-((dx - cx) ** 2 + (dz - cz) ** 2) / (0.47 * m) ** 2);
        };
        render(ground);
        const body = matrix(layer.truckMesh);
        const attr = name => layer.truckTrimMesh.geometry.getAttribute(name);
        const travel = [...attr('aFrontMiddleTravel').array.slice(0, 4), ...attr('aRearTravel').array.slice(0, 2)];
        for (let i = 0; i < 6; i++) {
            const p = new Vector3(i % 2 ? halfTrack : -halfTrack, travel[i], axleZ[i >> 1]).applyMatrix4(body);
            worst = Math.max(worst, Math.abs(ground(...worldToPlane(p.x, p.z)) - p.y) / m);
        }
        render(ground, 600);
        assert.deepEqual(matrix(layer.truckMesh), body);
        assert.deepEqual([...attr('aFrontMiddleTravel').array.slice(0, 4), ...attr('aRearTravel').array.slice(0, 2)], travel);
    }
    t.diagnostic(`108 wheel contacts, worst residual ${(worst * 1000).toFixed(3)} mm`);
    assert.ok(worst < 0.0006);
});

test('extension stops at a deep rut, parked cargo ignores residual lean, a reused slot resets all wheels', t => {
    const { c, layer, render, sim } = setup(t);
    const scale = getSurfaceConvoyBodyScale(c);
    const rut = (x, y) => Math.hypot((x - 0.5) * W + halfTrack * scale, (y - 0.5) * H - axleZ[1] * scale) < 0.42 * m ? -0.6 * m : 0;
    render(rut);
    const rig = layer._truckMotionAttr;
    assert.ok(Math.abs(rig.frontMiddle.getZ(0) + TRUCK_TRAVEL.extension) < 1e-6);
    assert.ok(rig.frontMiddle.getY(0) <= TRUCK_TRAVEL.compression + 1e-6);
    c.suspension = { pitch: 0.03, roll: -0.04 };
    c.gateProgress = 0.5;
    const parked = truckRide(null, 0, 0, 0, scale, 0.2, c, 1);
    assert.ok(Math.abs(parked.pitch) + Math.abs(parked.roll) < 1e-9);
    c.gateProgress = 0;
    c.cargoHandling = { operation: 'loading', phase: 'complete' };
    const dispatched = truckRide(null, 0, 0, 0, scale, 0, c, 1);
    assert.equal(dispatched.pitch, c.suspension.pitch);
    assert.equal(dispatched.roll, c.suspension.roll);
    sim.convoys = [truck()];
    render(() => 0);
    for (const attr of [rig.frontMiddle, rig.rear]) assert.ok(attr.array.every(v => v === 0));
    assert.ok(truckRide(() => NaN, 0, 0, 1.5, scale, NaN, c, 1).travel.every(Number.isFinite));
});

test('the real driver hand target tracks the moving handle, with a clear doorway and conditional seated figure', t => {
    const { c, layer, sim, render } = setup(t);
    c.crewKey = 'transport:1';
    const member = { index: 0, phase: 'opening', uid: 96 };
    const crew = { anchor: c, cabScale: getSurfaceConvoyBodyScale(c), members: [member] };
    sim.equipmentCrews.set(c.crewKey, crew);
    sim.alive = [1];
    sim.unitUid = [96];
    const ground = (x, y) => 0.12 * (x - 0.5) * W - 0.05 * (y - 0.5) * H;
    const parts = layer._convoyPartModels[CONVOY_ASSET_IDS.SUPPORT_TRUCK].meshes;
    for (const yaw of [0, 1.77, -2.3]) for (let n = 0; n <= 20; n++) {
        c.yaw = yaw;
        crew.accessOpen = n / 20;
        crew.prevAccessOpen = Math.max(0, n - 1) / 20;
        render(ground);
        const anchor = new Vector3().fromArray(TRUCK_CAB.handle).applyMatrix4(matrix(parts.access));
        const target = new Vector3();
        cabDriverContact(target, crew, member, 0.5, 0, ground, 0);
        assert.ok(target.distanceTo(anchor) < 1e-6);
        assert.equal(matrix(parts.control).determinant(), 0);
    }
    const ray = new Ray(new Vector3(-0.32, 0.215, 0.19), new Vector3(1, 0, 0));
    const triangle = new Triangle(), hit = new Vector3();
    for (const mesh of [layer.truckMesh, layer.truckTrimMesh]) {
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i += 3) {
            triangle.setFromAttributeAndIndices(pos, i, i + 1, i + 2);
            if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) assert.ok(hit.x > -0.12);
        }
    }
    member.phase = 'seated';
    render(ground);
    assert.deepEqual(matrix(parts.control), matrix(layer.truckMesh));
    sim.unitUid[0]++;
    render(ground);
    assert.equal(matrix(parts.control).determinant(), 0);
});
