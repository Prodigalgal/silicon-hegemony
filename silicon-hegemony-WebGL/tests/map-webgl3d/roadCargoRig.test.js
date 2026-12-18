import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Matrix4, Vector3 } from 'three';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ROAD_LOADING, ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { getRoadPassengerRamp } from '@silicon-hegemony/core/game/battlefield/logistics/passengerRampTransfer.js';
import { passengerRampHeight } from '../../src/map-webgl3d/convoys/passengerRampRendering.js';
import { worldToPlane, SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { cargoTransferPlan } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { CONVOY_ASSET_IDS } from '../../src/assets/artAssetContracts.js';
import { hasTransferCrate } from '../../src/assets/animation/cargoContact.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';

function setup(t) {
    const assetRegistry = new ArtAssetRegistry();
    const layer = new WebglSandboxConvoysLayer({ assetRegistry });
    t.after(() => {
        layer.dispose();
        assetRegistry.dispose();
    });
    const convoys = [0, 3].map((eraIndex, index) => ({
        id: index + 10, factionId: 'blue', mode: 'road', eraIndex, status: 'unloading',
        x: 0.48 + index * 0.04, y: 0.5, yaw: 0, gateProgress: 1, cargoKind: 'grain',
        prevWheelAngle: 0.15, wheelAngle: 0.45, prevAxleAngles: [0.2, 0.1, 0.22, 0.12],
        axleAngles: [0.6, 0.3, 0.66, 0.36],
    }));
    const render = () => layer.sync({ battlefieldSim: { convoys, accumulatorSec: BATTLEFIELD_STEP_DT / 2 },
        sampleSurfaceElev: () => 0, enabled: true });
    return { convoys, layer, assetRegistry, render };
}

function matrix(mesh) {
    const result = new Matrix4();
    mesh.getMatrixAt(0, result);
    return result;
}

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

test('both wheels, both gate corners and the full width of each troop ramp share one sloping plane', t => {
    const { layer } = setup(t);
    const ground = (x, y) => 0.17 * (x - 0.5) * W - 0.11 * (y - 0.5) * D;
    for (const eraIndex of [0, 1, 2, 3, 4]) for (const yaw of [0, 0.61, 1.8, -2.74]) {
        const c = { id: 1, mode: 'road', eraIndex, x: 0.5, y: 0.5, yaw, purpose: 'road_troops', status: 'boarding' };
        const ramp = getRoadPassengerRamp({ campaignMap: { width: 8, height: 8, regionGrid: new Int16Array(64) } }, c);
        assert.ok(ramp);
        c.passengerTransfer = { ramp };
        ramp.deployment = 1;
        layer.sync({ battlefieldSim: { convoys: [c] }, sampleSurfaceElev: ground, enabled: true });
        const chassis = matrix(eraIndex <= 1 ? layer.cartMesh : layer.truckMesh);
        const { halfTrack, axleZ } = eraIndex <= 1 ? ROAD_WHEELS.cart : ROAD_WHEELS.truck;
        for (const x of [-halfTrack, halfTrack]) for (const z of [axleZ].flat()) {
            const p = new Vector3(x, 0, z).applyMatrix4(chassis);
            close(p.y, ground(...worldToPlane(p.x, p.z)));
        }
        const deck = ROAD_LOADING[ramp.support];
        const draw = matrix(layer.passengerRampMesh);
        for (const side of [-0.5, 0, 0.5]) for (const along of [-0.5, -0.2, 0, 0.5]) {
            const p = new Vector3(side, 0, along).applyMatrix4(draw);
            const [x, y] = worldToPlane(p.x, p.z);
            close(p.y, passengerRampHeight(ramp, x, y, ground));
            if (along === -0.5) {
                const q = p.applyMatrix4(chassis.clone().invert());
                close(q.y, deck.topY);
                close(q.z, -deck.rear);
            } else if (along === 0.5) close(p.y, ground(x, y));
        }
    }
});

test('road freight switches once between bed and hands when unloading or loading', t => {
    const { convoys, render, layer } = setup(t);
    for (const operation of ['unloading', 'loading']) {
        for (const c of convoys) {
            c.status = operation;
            c.cargoHandling = { operation, transfer: cargoTransferPlan(c, {
                dock: [0.5, 0.49], deck: [0.5, 0.5], support: c.eraIndex ? 'tailgate' : 'cart',
            }) };
        }
        for (const phase of ['walkToCargo', 'lift', 'carryCargo', 'place', 'complete']) {
            for (const c of convoys) c.cargoHandling.phase = phase;
            render();
            const onVehicle = operation === 'loading' ? phase === 'complete' : phase === 'walkToCargo';
            assert.equal(layer.cartCargoGrainMesh.count, Number(onVehicle));
            assert.equal(matrix(layer.truckCargoMesh).determinant() > 0, onVehicle);
            for (const c of convoys) assert.equal(hasTransferCrate(c.cargoHandling),
                !onVehicle && phase !== 'complete');
        }
    }
});

test('authored steering, individual wheel angles and gate survive colorless and partial truck replacements', t => {
    const { render, layer, assetRegistry } = setup(t);
    const id = CONVOY_ASSET_IDS.SUPPORT_TRUCK;
    const stock = assetRegistry.acquireGeometryBundle(id);
    const plain = assetRegistry.acquireGeometryBundle(id);
    t.after(() => {
        for (const model of [stock, plain]) for (const part of Object.values(model)) part?.dispose?.();
    });
    plain.secondary.deleteAttribute('color');
    plain.articulated.deleteAttribute('color');
    const { primary, secondary, accent } = plain;
    const axles = layer._truckMotionAttr.axles;
    for (const model of [null, plain, { primary, secondary, accent }, stock]) {
        if (model) assetRegistry.registerRuntimeBundleOverride(id, model);
        render();
        const trim = layer.truckTrimMesh, gate = layer.truckGateMesh;
        assert.equal(trim.material.vertexColors, !model || model === stock);
        assert.equal(gate.material.vertexColors, model !== plain);
        assert.equal(trim.geometry.getAttribute('aAxleAngles'), axles);
        const anchor = trim.geometry.getAttribute('aWheelPivot');
        const wheels = new Set(), steer = new Set();
        for (let i = 0; i < anchor.count; i++) {
            if (!anchor.getW(i)) continue;
            const key = [anchor.getX(i), anchor.getZ(i)].join(',');
            wheels.add(key);
            if (anchor.getW(i) === 2) steer.add(key);
        }
        assert.equal(wheels.size, 6);
        assert.equal(steer.size, 2);
        [0.4, 0.2, 0.44, 0.24].forEach((angle, i) => close(axles.array[i], angle));
        close(layer._cartWheelAttr.array[0], 0.1);
        close(layer._cartWheelAttr.array[1], -0.1);
        const relative = matrix(layer.truckMesh).invert().multiply(matrix(gate));
        const box = new Box3().setFromBufferAttribute(gate.geometry.getAttribute('position')).applyMatrix4(relative);
        close(box.max.y, ROAD_LOADING.tailgate.topY);
        close(box.min.z, -ROAD_LOADING.tailgate.rear);
    }
});
