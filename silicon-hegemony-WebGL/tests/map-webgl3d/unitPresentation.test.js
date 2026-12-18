import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { ArtAssetRegistry, UNIT_ASSET_IDS as ASSET, extractGeometryBundleFromObject3D } from '../../src/assets/index.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS as L, evaluateVoxelLimbTransform } from '../../src/assets/rigAssetCatalog.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { HUMAN_BEARINGS, speakingGesture } from '../../src/map-webgl3d/units/humanPresence.js';
import { describeHumanFigure } from '../../src/assets/people/humanFigure.js';
import { DEFAULT_CLIPS } from '../../src/assets/animation/humanClips.js';
import { samplePoseTrack } from '../../src/assets/animation/poseTracks.js';

function context(t) {
    const registry = new ArtAssetRegistry();
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 76 });
    const layer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const spawn = (role, x) => sim.spawnUnit({ role, x, y: 0.5, factionId: 'red', eraIndex: 3, exactPosition: true });
    const worker = spawn(R.WORKER, 0.5), civilian = spawn(R.CIVILIAN, 0.50041);
    const floor = () => 0.2;
    function draw(time, zoom = 3, paused = false) {
        sim.simTimeSec = time;
        layer.sync({ battlefieldSim: sim, detailScale: zoom, isPaused: paused, sampleSurfaceElev: floor, renderDt: 1 / 60, elapsedSec: 157 });
    }
    draw(0);
    t.after(() => { layer.dispose(); registry.dispose(); });
    return { registry, sim, layer, worker, civilian, draw, bucket: layer.getUnitBucket(R.WORKER, 3) };
}

const patch = (registry, settings) => registry.applyManifestPatch({ unitPresentation: { [ASSET.WORKER_MODERN]: settings } }, { loadExternalModels: false });

test('a clip edit changes the sampled physical pose at a fixed work time with no rebuild or state mutation', async (t) => {
    const { registry, sim, worker, bucket, draw } = context(t);
    sim.taskState[worker] = TASK.WORKER_BUILD_OR_REPAIR;
    sim.taskTimer[worker] = 0.525;
    draw(2);
    const mesh = bucket.hullMesh.geometry, before = bucket.hullMesh.instanceMatrix.array.slice(0, 16);
    const track = [[0, 0.1, 0.09, 0, 0], [0.5, 0.96, 0.38, 0.14, 0.07], [1, 0.1, 0.09, 0, 0]];
    await patch(registry, { clips: { hammer: track } });
    track[1][1] = 0;
    draw(2);
    assert.equal(bucket.hullMesh.geometry, mesh);
    assert.notDeepEqual(bucket.hullMesh.instanceMatrix.array.slice(0, 16), before);
    assert.equal(Math.floor(bucket.animStateAttr.getW(0)), MODE.WORK_HAMMER);
    assert.ok(Math.abs(bucket.animStateAttr.getZ(0) - 0.96) < 1e-4);
    assert.ok(Math.abs(sim.taskTimer[worker] - 0.525) < 1e-5);
    await assert.rejects(patch(registry, { clips: { hammer: [[0, 0, 0, 0, 0], [1, 1, 0, 0, 0]] } }), /endpoints/);
    await assert.rejects(patch(registry, { clips: { hammer: [track[0], track[1], track[1], track[2]] } }), /Invalid key/);
    await patch(registry, { clips: { hammer: null } });
    draw(2);
    assert.equal(bucket.animation.clips.hammer, DEFAULT_CLIPS.hammer);
    assert.deepEqual(bucket.hullMesh.instanceMatrix.array.slice(0, 16), before);
});

test('all animation tracks respect the author’s key extents, exact contact holds, and continuous loop endpoints', () => {
    for (const [name, track] of Object.entries(DEFAULT_CLIPS)) {
        const { frames } = track;
        if (track.loop) assert.deepEqual(samplePoseTrack(track, 0), samplePoseTrack(track, 1), name);
        for (let i = 1; i < frames.length; i++) {
            const a = frames[i - 1], b = frames[i];
            for (let step = 0; step <= 40; step++) {
                const sample = samplePoseTrack(track, a[0] + (b[0] - a[0]) * step / 40);
                for (const [index, v] of Object.values(sample).entries()) {
                    assert.ok(v >= Math.min(a[index + 1], b[index + 1]) - 1e-7 && v <= Math.max(a[index + 1], b[index + 1]) + 1e-7, name);
                }
            }
        }
    }
});

test('every playable biped has a distinct model, a named body hierarchy, foot and hand joints, and zoom-dependent detail', (t) => {
    const registry = new ArtAssetRegistry();
    t.after(() => registry.dispose());
    const ids = new Set();
    for (const role of Object.keys(HUMAN_BEARINGS).map(Number)) {
        for (let era = 0; era < 5; era += 1) {
            if (!isRoleUnlockedForEra(role, era)) continue;
            const { assetId } = registry.resolveUnitArchetype(role, era);
            const model = describeHumanFigure(role, era);
            for (const part of Object.values(model.layers).flat()) {
                assert.ok(part.socket && !Object.hasOwn(part, 'limb') && !Object.hasOwn(part, 'pivot') && !Object.hasOwn(part, 'joint'));
            }
            const { hull, accent, dark } = registry.acquireGeometryBundle(assetId, { clone: false });
            assert.deepEqual(hull.userData.humanFigure, { role, era, hat: model.hat }, assetId);
            ids.add(assetId);
            const { bones } = hull.userData.figureSkeleton;
            for (const side of ['left', 'right']) {
                assert.equal(bones[side + 'Hand'].parent, side + 'Forearm');
                assert.equal(bones[side + 'Foot'].parent, side + 'Shin');
            }
            assert.ok(accent.userData.authoredColors && dark.userData.authoredColors);
            for (const g of [accent, dark]) {
                const [far, mid, near] = g.userData.detailVertexCounts;
                assert.ok(0 < far && far < mid && mid < near && near === g.getAttribute('position').count, assetId);
            }
        }
    }
    assert.equal(ids.size, 64);
});

test('changing an animation does not rebuild a mesh, and rebinding a skeleton updates grips without changing simulation state', async (t) => {
    const { registry, sim, worker, bucket, layer, draw } = context(t);
    const geom = bucket.hullMesh.geometry, oldArm = bucket.hands.anchors[0].point;
    const uid = sim.unitUid[worker], actor = bucket.hullMesh;
    const control = layer.getUnitBucket(R.CIVILIAN, 3).hullMesh.geometry;
    const frame = bucket.hullMesh.instanceMatrix.array.slice(0, 16);
    await patch(registry, { animation: { gaze: 0, idleWeight: 0, restBreath: 0 } });
    draw(1);
    assert.equal(bucket.hullMesh.geometry, geom);
    assert.ok(Math.abs(bucket.rigControlsAttr.getZ(0)) < 1e-7);
    assert.notDeepEqual(bucket.hullMesh.instanceMatrix.array.slice(0, 16), frame);
    await patch(registry, { skeleton: { shoulders: 0.48, knee: 0.445, grip: 0.791 } });
    sim.carryKind[worker] = CARRY_KINDS.GRAIN;
    draw(2);
    assert.equal(bucket.hullMesh, actor);
    assert.notEqual(bucket.hullMesh.geometry, geom);
    assert.notDeepEqual(bucket.hands.anchors[0].point, oldArm);
    assert.ok(Math.abs(bucket.hands.anchors[0].point[1] * 2 - 0.791) < 1e-5);
    assert.ok(Math.abs(bucket.legs[0].knee * 2 - 0.445) < 1e-5);
    assert.equal(layer.renderedCargoCrates, 1);
    assert.ok(Math.abs(bucket.rigControlsAttr.getZ(0)) < 1e-7);
    await patch(registry, { costume: { hat: 'beret', helmet: 0xad2210 } });
    draw(3, 0.65, true);
    const hat = bucket.accentMesh.geometry;
    assert.equal(hat.userData.humanFigure.hat, 'beret');
    assert.equal(bucket.hullMesh.geometry.userData.figureSkeleton.sizes.grip, 0.791);
    assert.equal(hat.drawRange.count, hat.userData.detailVertexCounts[0]);
    draw(3, 3, true);
    assert.equal(hat.drawRange.count, hat.getAttribute('position').count);
    assert.equal(sim.unitUid[worker], uid);
    assert.equal(layer.getUnitBucket(R.CIVILIAN, 3).hullMesh.geometry, control);
    await patch(registry, null);
    assert.equal(bucket.hullMesh.geometry.userData.figureSkeleton.sizes.knee, 0.426);
    assert.equal(bucket.animation.gaze, 1);
});

test('an invalid skeleton or an incompatible binding rejects a whole patch without replacing live meshes', async (t) => {
    const { registry, bucket } = context(t);
    const mesh = bucket.hullMesh.geometry, revision = registry.revision;
    await assert.rejects(patch(registry, { skeleton: { shoulder: 1.28, elbow: 1.14 } }), /overlap/);
    await assert.rejects(patch(registry, { animation: { headTurn: NaN } }), /animation/);
    await assert.rejects(registry.applyManifestPatch({ unitPresentation: {
        [ASSET.WORKER_MODERN]: { costume: { helmet: 0xf3b88a } },
        [ASSET.TANK_MODERN]: { skeleton: { knee: 0.416 } },
    } }), /biped/);
    assert.equal(registry.revision, revision);
    assert.equal(bucket.hullMesh.geometry, mesh);
});

test('imported named meshes and already rigged submeshes keep separate pivots through slot merging', (t) => {
    const { registry } = context(t);
    const template = registry.acquireGeometryBundle(ASSET.WORKER_MODERN, { clone: false });
    const root = new Group(), mat = new MeshStandardMaterial();
    const hat = new Mesh(new BoxGeometry(0.2, 0.11, 0.2), mat);
    hat.name = 'accent_hat';
    hat.position.y = 1.67;
    root.add(hat);
    const hand = new Mesh(new BoxGeometry(0.10, 0.127, 0.11), mat);
    hand.name = 'accent_glove';
    hand.userData.rigSocket = 'leftHand';
    hand.position.set(-0.226, 0.771, 0.01);
    root.add(hand);
    const body = new Mesh(template.hull.clone(), mat);
    body.name = 'hull_tunic';
    body.position.y = 0.03;
    root.add(body);
    const settings = { fallbackBundle: template, rigSockets: { accent_hat: 'head' } };
    const bundle = extractGeometryBundleFromObject3D(root, 'unit_voxel', settings);
    t.after(() => { for (const geo of Object.values(bundle)) geo.dispose(); for (const m of root.children) m.geometry.dispose(); mat.dispose(); });
    const meta = bundle.accent.getAttribute('aLimbMeta');
    assert.equal(meta.getX(0), L.HEAD);
    assert.equal(meta.getX(meta.count - 1), L.LEFT_ARM);
    assert.equal(bundle.accent.userData.handAnchors.length, 1);
    assert.ok(Math.abs(bundle.hull.getAttribute('aLimbPivot').getY(0) - template.hull.getAttribute('aLimbPivot').getY(0) - 0.03) < 1e-5);
    const p = [0, 0.831, 0.11];
    const turned = evaluateVoxelLimbTransform(p, [0, 0.716, 0], [meta.getX(0), 1, 0, 0], [0, 0, 0, 0], 0, { controls: [0, 0, 0.52, 0] });
    assert.ok(turned[0] > 0.04);
    assert.throws(() => extractGeometryBundleFromObject3D(root, 'unit_voxel', { ...settings, rigSockets: { accent_hat: 'missing' } }), /Unknown rig socket/);
});

test('resting alone, taking turns and looking at a companion use the simulation clock and distinct instance slots', (t) => {
    const { sim, worker, civilian, draw, bucket } = context(t);
    sim.taskState[worker] = sim.taskState[civilian] = TASK.SOCIAL_GATHER;
    sim.taskTimer[worker] = sim.taskTimer[civilian] = 5;
    draw(1);
    assert.equal(Math.floor(bucket.animStateAttr.getW(0)), MODE.REST);
    sim.socialPeerSlot[worker] = civilian + 1;
    sim.socialPeerSlot[civilian] = worker + 1;
    sim.socialPeerUid[worker] = sim.unitUid[civilian];
    sim.socialPeerUid[civilian] = sim.unitUid[worker];
    sim.prevYaw[worker] = sim.yaw[worker] = 0;
    let a = false, b = false;
    for (let f = 1; f <= 90; f += 1) {
        const time = 1 + f / 30;
        draw(time);
        const own = speakingGesture(sim, worker, civilian, time).amount, peer = speakingGesture(sim, civilian, worker, time).amount;
        assert.ok(own * peer < 1e-6);
        a ||= own > 0.5;
        b ||= peer > 0.5;
        assert.equal(Math.floor(bucket.animStateAttr.getW(0)), MODE.SOCIETY_TALK);
    }
    assert.ok(a && b);
    assert.ok(bucket.rigControlsAttr.getZ(0) > 0.5);
    draw(4, 3, true);
    const snapshot = bucket.rigControlsAttr.array.slice(0, 4);
    draw(4, 2, true);
    assert.deepEqual(bucket.rigControlsAttr.array.slice(0, 4), snapshot);
});
