import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { ArtAssetRegistry, UNIT_ASSET_IDS as ASSET } from '../../src/assets/index.js';
import { LIMB_IDS as L } from '../../src/assets/rig/rigConstants.js';

const worker = ASSET.WORKER_MODERN;
const source = (url, settings = {}) => ({ assets: { [worker]: { source: 'gltf', url, ...settings } } });
const pose = (settings) => ({ unitPresentation: { [worker]: settings } });

function glbUrl() {
    // Three node names share one primitive. Only the extras on the head declare a joint.
    const nodes = [
        { name: 'hull_body', mesh: 0, translation: [0, 1, 0] },
        { name: 'accent_cap', mesh: 0, translation: [0, 1.6, 0], extras: { rigSocket: 'head' } },
        { name: 'dark_glove', mesh: 0, translation: [-0.226, 0.762, 0] },
    ];
    const bin = Buffer.from(new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.15, 0]).buffer);
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes,
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.1, 0.15, 0] }],
        bufferViews: [{ buffer: 0, byteLength: bin.byteLength }], buffers: [{ byteLength: bin.byteLength }],
    }));
    const padded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
    const header = Buffer.from(new Uint32Array([0x46546c67, 2, 28 + padded.length + bin.length, padded.length, 0x4e4f534a]).buffer);
    const chunk = Buffer.from(new Uint32Array([bin.length, 0x004e4942]).buffer);
    return 'data:model/gltf-binary;base64,' + Buffer.concat([header, padded, chunk, bin]).toString('base64');
}

test('a binary glTF binds by node, retargets in place, preserves materials and returns to the built-in model', async (t) => {
    if (!globalThis.ProgressEvent) {
        globalThis.ProgressEvent = class extends Event {};
        t.after(() => { delete globalThis.ProgressEvent; });
    }
    const registry = new ArtAssetRegistry();
    const acquire = () => registry.acquireGeometryBundle(worker, { clone: false });
    t.after(() => registry.dispose());
    const rigSockets = { hull_body: 'body', dark_glove: 'leftHand' };
    const loaded = await registry.applyManifestPatch(source(glbUrl(), { rigSockets }));
    assert.deepEqual(loaded, { loadedExternal: 1, errors: [] });
    const before = acquire();
    assert.equal(before.accent.getAttribute('aLimbMeta').getX(0), L.HEAD);
    assert.equal(before.hull.getAttribute('position').count, 3);
    assert.equal(before.dark.getAttribute('aLimbMeta').getX(0), L.LEFT_ARM);
    const copy = registry.acquireGeometryBundle(worker);
    copy.dark.userData.handAnchors[0].point[1] = 42;
    assert.ok(Math.abs(before.dark.userData.handAnchors[0].point[1] - 0.381) < 1e-5);
    Object.values(copy).forEach((g) => g.dispose());
    const result = await registry.applyManifestPatch(pose({ skeleton: { knee: 0.46, shoulders: 0.5, grip: 0.8 } }));
    assert.equal(result.loadedExternal, 0);
    const after = acquire();
    assert.equal(after.hull.getAttribute('position').count, 3);
    assert.ok(Math.abs(after.dark.getAttribute('position').getY(0) - 0.4) < 1e-5);
    assert.ok(Math.abs(after.dark.getAttribute('position').getX(0) + 0.125) < 1e-5);
    assert.deepEqual(after.accent.getAttribute('color').array, before.accent.getAttribute('color').array);
    await registry.applyManifestPatch(pose({ animation: { gaze: 0.28 } }));
    assert.equal(after, acquire());
    await assert.rejects(registry.applyManifestPatch(pose({ costume: { hat: 'cap' } })), /external model/);
    const bad = await registry.applyManifestPatch(source(glbUrl(), { rigSockets: { ...rigSockets, not_a_mesh: 'head' } }));
    assert.match(bad.errors[0], /Unknown rig mesh/);
    assert.equal(after, acquire());
    await registry.applyManifestPatch({ assets: { [worker]: { source: 'procedural' } } });
    assert.ok(acquire().hull.getAttribute('position').count > 3);
    assert.equal(acquire().hull.userData.figureSkeleton.sizes.grip, 0.8);
    assert.equal(registry.getUnitAnimation(worker).gaze, 0.28);
    assert.equal(registry.getInventorySnapshot().externalGltfAssets, 0);
});

test('a GLB vehicle keeps its geometry while hinge and axle bindings are replaced without downloading again', async (t) => {
    if (!globalThis.ProgressEvent) {
        globalThis.ProgressEvent = class extends Event {};
        t.after(() => { delete globalThis.ProgressEvent; });
    }
    const registry = new ArtAssetRegistry();
    t.after(() => registry.dispose());
    const id = registry.resolveUnitArchetype(11, 3).assetId;
    const acquire = () => registry.acquireGeometryBundle(id, { clone: false });
    const rigSockets = { hull_body: 'body', accent_cap: 'door1', dark_glove: 'leftWheel1' };
    const result = await registry.applyManifestPatch({ assets: { [id]: { source: 'gltf', url: glbUrl(), rigSockets } } });
    assert.deepEqual(result, { loadedExternal: 1, errors: [] });
    const start = acquire();
    const wheel = start.dark.getAttribute('position').getX(0);
    const pivot = [...start.dark.userData.vehicleSkeleton.bones.leftWheel1.pivot];
    pivot[0] -= 0.03;
    const updated = await registry.applyManifestPatch({ unitPresentation: {
        [id]: { mounts: { door1: { swing: -1.02 }, leftWheel1: { pivot } } },
    } });
    assert.deepEqual(updated, { loadedExternal: 0, errors: [] });
    const bound = acquire();
    assert.equal(bound.hull.getAttribute('position').count, 3);
    assert.ok(Math.abs(bound.dark.getAttribute('position').getX(0) - wheel + 0.03) < 1e-6);
    assert.ok(Math.abs(bound.accent.getAttribute('aLimbMeta').getY(0) + 1.02) < 1e-6);
    assert.equal(bound.dark.getAttribute('aLimbMeta').getX(0), L.ROAD_WHEEL);
    await registry.applyManifestPatch({ unitPresentation: { [id]: null } });
    assert.ok(Math.abs(acquire().dark.getAttribute('position').getX(0) - wheel) < 1e-6);
});

test('an obsolete asset response is disposed and cannot override a later load or rollback', async (t) => {
    const jobs = [];
    const modelLoader = (url, schema, { fallbackBundle: bundle }) => new Promise((resolve) => {
        jobs.push(() => {
            const result = Object.fromEntries(Object.entries(bundle).map(([slot, g]) => [slot, g.clone()]));
            let disposed = 0;
            for (const g of Object.values(result)) g.addEventListener('dispose', () => disposed++);
            resolve(result);
            return () => disposed;
        });
    });
    const registry = new ArtAssetRegistry({ modelLoader });
    t.after(() => registry.dispose());
    const first = registry.applyManifestPatch(source('/old.glb'));
    const second = registry.applyManifestPatch(source('/new.glb'));
    jobs[1]();
    assert.equal((await second).loadedExternal, 1);
    const current = registry.acquireGeometryBundle(worker, { clone: false });
    const disposed = jobs[0]();
    assert.equal((await first).loadedExternal, 0);
    assert.equal(disposed(), 3);
    assert.equal(registry.acquireGeometryBundle(worker, { clone: false }), current);
    const pending = registry.applyManifestPatch(source('/late.glb'));
    await registry.applyManifestPatch({ assets: { [worker]: { source: 'procedural' } } });
    jobs[2]();
    assert.equal((await pending).loadedExternal, 0);
    assert.equal(registry.getInventorySnapshot().externalGltfAssets, 0);
});

test('unrelated animation patches never retry failed downloads or resurrect previous socket maps', async (t) => {
    let requests = 0;
    const registry = new ArtAssetRegistry({ modelLoader: async () => {
        requests++;
        throw new Error('deliberate local fixture failure');
    } });
    t.after(() => registry.dispose());
    const ready = registry.acquireGeometryBundle(worker, { clone: false });
    const result = await registry.applyManifestPatch(source('/bad.glb', { rigSockets: { cap: 'head' } }));
    assert.equal(result.errors.length, 1);
    await registry.applyManifestPatch(pose({ animation: { gaze: 0.28 } }));
    assert.equal(requests, 1);
    assert.equal(registry.acquireGeometryBundle(worker, { clone: false }), ready);
    await registry.applyManifestPatch({ assets: { [worker]: { source: 'procedural' } } });
    assert.equal(registry.manifest.assets[worker].rigSockets, null);
});

test('incompatible animation families cannot invalidate the bind pose of an existing actor', async (t) => {
    const registry = new ArtAssetRegistry();
    t.after(() => registry.dispose());
    const before = registry.revision;
    await assert.rejects(registry.applyManifestPatch({ unitOverrides: {
        [worker]: { rigProfileId: 'tracked_modern' },
    } }), /Incompatible rig/);
    await assert.rejects(registry.applyManifestPatch({ rigProfiles: { biped_worker: { strideRate: NaN } } }), /strideRate/);
    assert.equal(registry.revision, before);
});
