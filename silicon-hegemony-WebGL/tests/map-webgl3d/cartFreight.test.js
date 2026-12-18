import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { packCart, cartHandoff } from '@silicon-hegemony/core/game/battlefield/logistics/cartFreight.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { cartStackSupport } from '../../src/map-webgl3d/convoys/cartFreight.js';
import { HELD_CRATE_EDGE } from '../../src/assets/people/cargoCrate.js';

test('六箱城际货单在复合坡面从上层逐一卸下，手持与车载交接位置一致', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const surface = (x, y) => 0.095 * (x - 0.5) * W - 0.066 * (y - 0.5) * H;
    const c = { mode: 'road', eraIndex: 1, x: 0.5, y: 0.5, yaw: 1.23, status: 'unloading',
        purpose: 'transfer', cargoKind: 'grain', shipment: { cargo: { grain: 118 } } };
    c.cartBoxes = packCart(c);
    const h = c.cargoHandling = { operation: c.status, moved: 0 };
    const scale = getSurfaceConvoyBodyScale(c);
    const config = { enabled: true, battlefieldSim: { convoys: [c] }, sampleSurfaceElev: surface };
    const matrix = new Matrix4();
    for (let n = 5; n >= 0; n--) {
        h.phase = 'walkToCargo';
        layer.sync(config);
        assert.equal(layer.cartBoxesMesh.count, n + 1);
        assert.equal(layer.cartCargoGrainMesh.count, 0);
        layer.cartBoxesMesh.getMatrixAt(n, matrix);
        const points = cartHandoff({ vehicle: [c.x, c.y], accessYaw: c.yaw, scale }, n);
        const support = cartStackSupport(points, surface, 0);
        const centre = new Vector3(support.x, support.floor + 0.16 * m / (Math.cos(support.pitch) * Math.cos(support.roll)), support.z);
        assert.ok(centre.distanceTo(new Vector3().setFromMatrixPosition(matrix)) / m < 0.001);
        assert.ok(Math.abs(new Vector3().setFromMatrixScale(matrix).x * HELD_CRATE_EDGE / m - 0.4) < 0.001);
        for (const stage of ['lift', 'carryCargo', 'place']) {
            h.phase = stage;
            layer.sync(config);
            assert.equal(layer.cartBoxesMesh.count, n);
        }
        h.moved++;
    }
});
