import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Raycaster, Vector3 } from 'three';
import {
    VEHICLE_ALTITUDE_WORLD_SCALE,
    getAirConvoyAltitude,
    intersectAircraftBody,
    intersectSurfaceConvoy,
} from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { passengerRampHeight } from '../../src/map-webgl3d/convoys/passengerRampRendering.js';
import { worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';

const GROUND_Y = 0.70;

function createConvoy(id, mode, x, options = {}) {
    return { id, mode, x, y: 0.51, factionId: 'red', status: 'enroute', eraIndex: 3, yaw: 0.62, cargoScale: 1, ...options };
}

function render(convoys, airSorties = []) {
    const layer = new WebglSandboxConvoysLayer();
    layer.sync({
        battlefieldSim: { convoys, airSorties },
        factions: { red: { color: '#831843' } },
        sampleSurfaceElev: () => GROUND_Y,
        elapsedSec: 1,
        enabled: true,
    });
    layer.group.updateMatrixWorld(true);
    return layer;
}

function hitsInstance(meshes, idx, from, to) {
    const offset = new Vector3().subVectors(to, from);
    const raycaster = new Raycaster(from, offset.clone().normalize(), 0, offset.length());
    return raycaster.intersectObjects(meshes).some((hit) => hit.instanceId === idx);
}

test('船和运输机的实体跳板端点与乘员脚下高度一致', () => {
    const ferryRamp = { deck: [0.48, 0.51], shore: [0.476, 0.51], deckHeight: 0.17, width: 0.25, deployment: 1 };
    const airRamp = { deck: [0.52, 0.506], shore: [0.52, 0.503], deckHeight: 0.051,
        deckGround: [0.52, 0.51], width: 0.16, deployment: 1 };
    const ferry = createConvoy(6, 'sea', 0.485, { status: 'disembarking', passengerTransfer: { ramp: ferryRamp } });
    const plane = createConvoy(7, 'air', 0.52, { status: 'boarding', passengerTransfer: { ramp: airRamp } });
    const layer = render([ferry, plane]);
    try {
        assert.equal(layer.passengerRampMesh.count, 2);
        const matrix = new Matrix4();
        for (const [index, ramp] of [ferryRamp, airRamp].entries()) {
            layer.passengerRampMesh.getMatrixAt(index, matrix);
            for (const [z, point] of [[-0.5, ramp.deck], [0.5, ramp.shore]]) {
                const surface = new Vector3(0, 0, z).applyMatrix4(matrix);
                const [x, y] = worldToPlane(surface.x, surface.z);
                assert.ok(Math.abs(x - point[0]) < 1e-6 && Math.abs(y - point[1]) < 1e-6);
                assert.ok(Math.abs(surface.y - passengerRampHeight(ramp, x, y, () => GROUND_Y)) < 1e-6);
            }
        }
    } finally {
        layer.dispose();
    }
});

test('沙盘载具的视网格与受击投影贴合货车、马车、不同年代船体和列车尾部', () => {
    const cart = createConvoy(1, 'road', 0.4, { eraIndex: 0 });
    const truck = createConvoy(2, 'road', 0.45, { cargoScale: 2.2 });
    const rail = createConvoy(3, 'rail', 0.5, { cargoScale: 2.2 });
    const oldFerry = createConvoy(4, 'sea', 0.55, { eraIndex: 0 });
    const newFerry = createConvoy(5, 'sea', 0.6);
    const layer = render([cart, truck, rail, oldFerry, newFerry]);
    try {
        assert.equal(layer.wagonMesh.count, 3);
        for (const [vehicle, meshes, idx, inside, outside] of [
            [cart, [layer.cartMesh, layer.cartTrimMesh, layer.cartAccentMesh], 0, [0, -0.25], [0.46, 0]],
            [truck, [layer.truckMesh, layer.truckTrimMesh, layer.truckAccentMesh], 0, [0, 0.20], [0.21, 0]],
            [rail, [layer.trainMesh, layer.trainTrimMesh, layer.trainAccentMesh], 0, [0, -0.2], [0.19, 0]],
            [rail, [layer.wagonMesh, layer.wagonTrimMesh], 2, [0, 0], [0.19, 0]],
            [oldFerry, [layer.woodenFerryMesh, layer.woodenFerryTrimMesh, layer.woodenFerryAccentMesh], 0, [0, 0.55], [0.35, 0.65]],
            [newFerry, [layer.modernFerryMesh, layer.modernFerryTrimMesh, layer.modernFerryAccentMesh], 0, [0, 0.68], [0.31, 0.77]],
        ]) {
            const modelMatrix = new Matrix4();
            meshes[0].getMatrixAt(idx, modelMatrix);
            for (const [point, expected] of [[inside, true], [outside, false]]) {
                const world = new Vector3(point[0], 0, point[1]).applyMatrix4(modelMatrix);
                const from = new Vector3(world.x, 3, world.z);
                const to = new Vector3(world.x, -1, world.z);
                const [x, y] = worldToPlane(world.x, world.z);
                const label = `${vehicle.mode}/${vehicle.eraIndex}/${idx} at ${point.join(',')}`;
                assert.equal(hitsInstance(meshes, idx, from, to), expected, label);
                assert.equal(Number.isFinite(intersectSurfaceConvoy(vehicle, vehicle.eraIndex, x, y, x, y)), expected, label);
            }
        }
    } finally {
        layer.dispose();
    }
});

test('防空受击体积与旋转后的可见机翼贴合，并沿用旧快照的起飞姿态', () => {
    const plane = createConvoy(1, 'air', 0.46, { cargoScale: 1.8, z: 0.031, pitch: -0.22, roll: 0.4 });
    const legacy = createConvoy(2, 'air', 0.53, { originX: 0.5, originY: 0.51, targetX: 0.7, targetY: 0.51, yaw: Math.PI / 2 });
    const drone = { id: 3, factionId: 'red', kind: 'silicon_ucav', x: 0.57, y: 0.54, z: 0.027, yaw: -1.3, pitch: 0.24, roll: -0.43 };
    const layer = render([plane, legacy], [drone]);
    try {
        const planeMeshes = [layer.planeMesh, layer.planeTrimMesh, layer.planeAccentMesh];
        const droneMeshes = [layer.droneMesh, layer.droneTrimMesh, layer.droneAccentMesh];
        for (const [aircraft, meshes, idx, altitude, inside, outside] of [
            [plane, planeMeshes, 0, plane.z, [0.42, -0.05], [0.72, 0.20]],
            [legacy, planeMeshes, 1, getAirConvoyAltitude(legacy), [0.42, -0.05], [0.72, 0.20]],
            [drone, droneMeshes, 0, drone.z, [0.60, -0.13], [0.60, 0.11]],
        ]) {
            const modelMatrix = new Matrix4();
            meshes[0].getMatrixAt(idx, modelMatrix);
            for (const [point, expected] of [[inside, true], [outside, false]]) {
                const from = new Vector3(point[0], -0.30, point[1]).applyMatrix4(modelMatrix);
                const to = new Vector3(point[0], 0.42, point[1]).applyMatrix4(modelMatrix);
                const label = `aircraft ${aircraft.id} at ${point.join(',')}`;
                const planePoint = (world) => [...worldToPlane(world.x, world.z), (world.y - GROUND_Y - 0.09) / VEHICLE_ALTITUDE_WORLD_SCALE];
                assert.equal(hitsInstance(meshes, idx, from, to), expected, label);
                const hitAt = intersectAircraftBody(aircraft, altitude, ...planePoint(from), ...planePoint(to));
                assert.equal(Number.isFinite(hitAt), expected, label);
            }
        }
    } finally {
        layer.dispose();
    }
});
