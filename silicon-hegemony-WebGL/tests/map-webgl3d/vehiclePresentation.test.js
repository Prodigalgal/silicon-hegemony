import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { evaluateVehicleJoint } from '../../src/assets/rig/vehicleJoints.js';
import { LIMB_IDS as L } from '../../src/assets/rig/rigConstants.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';

function fixture(t) {
    const registry = new ArtAssetRegistry();
    const layer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    t.after(() => { layer.dispose(); registry.dispose(); });
    const patch = (id, changes) => registry.applyManifestPatch({ unitPresentation: { [id]: changes } });
    return { registry, layer, patch };
}

test('all ground vehicles have an independently bound model, skeleton and movement profile', (t) => {
    const { layer } = fixture(t);
    const seen = new Set();
    let wheels = 0, doors = 0;
    for (const role of [R.TANK, R.ARTILLERY, R.AA_VEHICLE, R.CHARIOT, R.SAM_VEHICLE, R.ANTI_TANK_GUN, R.HOWITZER]) {
        for (let era = 0; era < 5; era++) {
            if (!isRoleUnlockedForEra(role, era)) continue;
            const bucket = layer.getUnitBucket(role, era);
            const { assetId, widthScale, heightScale, lengthScale } = bucket;
            assert.ok(!seen.has(assetId), assetId);
            seen.add(assetId);
            const data = bucket.hullMesh.geometry.userData;
            assert.equal(data.vehicleDesign.era, era, assetId);
            assert.equal(data.vehicleSkeleton.version, 1);
            const scales = [widthScale, heightScale, lengthScale];
            const center = new Vector3();
            for (const bone of Object.values(data.vehicleSkeleton.bones)) {
                const { pivot, limb, amp, phaseOff = 0, kneeDrop = 0, joint = [0, 0, 0, 0] } = bone;
                const axle = limb === L.ROAD_WHEEL;
                if (axle) wheels++;
                else if (limb === L.ACCESS_X || limb === L.ACCESS_Y) doors++;
                else continue;
                const p = [...pivot];
                if (axle) p[2] += amp;
                else p[2] += 0.12;
                center.fromArray(pivot);
                for (let i = 0; i <= 24; i++) {
                    const fraction = i / 24;
                    const v = evaluateVehicleJoint(p, pivot, [limb, amp, phaseOff, kneeDrop], joint,
                        [0, 0, fraction * 2 * Math.PI * amp * heightScale, fraction], [0.93, 0], 0, scales);
                    const distance = new Vector3(...v).sub(center).multiply(new Vector3(...scales)).length();
                    const radius = axle ? amp * heightScale : 0.12 * lengthScale;
                    assert.ok(Math.abs(radius - distance) < 1e-7, assetId);
                }
            }
        }
    }
    assert.equal(seen.size, 24);
    assert.ok(wheels > 70 && doors >= 12);
    t.diagnostic(`${wheels} rolling wheels and ${doors} hinges through 25 samples each`);
});

test('paint, hinges and animation can change in any order, with selective rollback and no cross-era leak', async (t) => {
    const { registry, layer, patch } = fixture(t);
    const modern = layer.getUnitBucket(R.CHARIOT, 3), ancient = layer.getUnitBucket(R.CHARIOT, 1);
    const id = modern.assetId, orig = modern.hullMesh.geometry, other = ancient.hullMesh.geometry;
    const colors = modern.darkMesh.geometry.getAttribute('color').array.slice();
    await patch(id, { animation: { suspension: 0.67, bank: 0.83 } });
    assert.equal(modern.hullMesh.geometry, orig);
    assert.equal(modern.animation.bank, 0.83);
    await patch(id, { finish: { rim: 0xc08722 } });
    assert.notDeepEqual(modern.darkMesh.geometry.getAttribute('color').array, colors);
    const bones = () => modern.hullMesh.geometry.userData.vehicleSkeleton.bones;
    const rest = bones().door1;
    const pivot = [0.012, 0.202, -0.48];
    await patch(id, { mounts: { door1: { pivot, swing: -0.93 } } });
    pivot[0] = 1;
    assert.equal(bones().door1.pivot[0], 0.012);
    assert.equal(bones().door1.amp, -0.93);
    assert.equal(modern.animation.suspension, 0.67);
    const valid = modern.hullMesh.geometry;
    const revision = registry.revision;
    await assert.rejects(patch(id, { mounts: { door9: { swing: 1 } } }), /Unknown vehicle mount/);
    await assert.rejects(patch(id, { mounts: { door1: { pivot: [0, NaN, 0] } } }), /Invalid vehicle mount/);
    await assert.rejects(patch(id, { finish: { trim: 'red' } }), /finish/);
    await assert.rejects(patch('unit.worker.modern', { finish: { trim: 0 } }), /require a vehicle/);
    assert.equal(registry.revision, revision);
    assert.equal(modern.hullMesh.geometry, valid);
    await patch(id, { mounts: { door1: null } });
    assert.deepEqual(bones().door1, rest);
    assert.equal(ancient.hullMesh.geometry, other);
    await patch(id, null);
    assert.deepEqual(modern.darkMesh.geometry.getAttribute('color').array, colors);
    assert.equal(modern.animation.bank, 1);
});
