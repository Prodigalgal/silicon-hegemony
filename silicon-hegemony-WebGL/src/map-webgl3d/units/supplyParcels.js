import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three';
import { MAX_BATTLEFIELD_UNITS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { ANIM_ACTION_MODES } from '../../assets/rigAssetCatalog.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';
import { reachHands } from './handInteractions.js';
import { sampleHandPositions } from './unitCarriedCargo.js';

const release = 0.23, caught = 0.84;
const cloth = [0xd8aa74, 0xefca8b, 0xbba379, 0xa6b280, 0x8ecfe0].map(c => new Color(c));
const left = new Vector3(), right = new Vector3(), shoulder = new Vector3(), direction = new Vector3();
const start = new Vector3(), end = new Vector3(), parcel = new Vector3();
const root = new Matrix4(), matrix = new Matrix4();
const clamp = t => Math.max(0, Math.min(1, t));

function createParcels(layer) {
    const geometry = mergeBoxSpecs([
        { w: 0.23, h: 0.115, d: 0.156, color: 0xe9ddce },
        { w: 0.24, h: 0.031, d: 0.165, y: 0.043, color: 0xffffff },
        ...[-0.07, 0.07].map(x => ({ x, w: 0.025, h: 0.129, d: 0.172, color: 0x6d5848 })),
        { w: 0.043, h: 0.016, d: 0.041, y: 0.067, color: 0xffd76b },
    ], true);
    geometry.scale(M, M, M);
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
        Math.ceil(MAX_BATTLEFIELD_UNITS / 2));
    mesh.name = 'supply-parcels';
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    layer.group.add(mesh);
    return { mesh, poses: new WeakMap() };
}

// Both endpoints must have a visible, live instance this frame. Slot indices
// alone survive culling and can refer to somebody else after compaction.
function participant(layer, i, uid) {
    const bucket = layer._unitBuckets[i], slot = layer._unitSlots[i];
    if (!bucket?.hands || slot >= bucket.liveCount || bucket.unitIndices[slot] !== i
        || bucket.unitUids[slot] !== uid || !bucket.hullMesh.material.visible
        || (bucket.rigControlsAttr.getX(slot) & 3) === 3
        || Math.abs(bucket.rigControlsAttr.getY(slot)) >= 2) return null;
    return bucket;
}

function poseHand(layer, bucket, slot, clock, toward, lift, blend, out, pose, key) {
    bucket.hullMesh.getMatrixAt(slot, root);
    const missing = bucket.rigControlsAttr.getX(slot) & 3;
    // Keep the same hand when the actor turns through the facing direction.
    const side = missing ? missing & 1 : (pose[key] ??= Number(direction.setFromMatrixColumn(root, 0).dot(toward) >= 0));
    const grip = side ? right : left;
    shoulder.fromArray(bucket.hands.anchors[side].pivot).applyMatrix4(root);
    if (!sampleHandPositions(bucket, slot, clock, left, right, true)) return false;
    if (blend > 0) {
        // Keep the reaching hand on the near side and leave the other at its current pose.
        shoulder.addScaledVector(toward, M * (0.22 + 0.20 * lift));
        shoulder.y -= M * (0.45 - 0.41 * lift);
        grip.lerp(shoulder, blend);
        if (!reachHands(layer._hands, bucket, slot, left, right)) return false;
        const attr = bucket.animStateAttr;
        const mode = attr.getW(slot);
        if (mode !== ANIM_ACTION_MODES.STOW_GEAR) attr.setW(slot, ANIM_ACTION_MODES.CARRY_CRATE + mode - Math.floor(mode));
        sampleHandPositions(bucket, slot, clock, left, right, true);
    }
    out.copy(grip);
    out.y += M * 0.065;
    return true;
}

function freeParcelHands(bucket, slot) {
    const data = bucket.hullMesh.geometry.userData;
    const attr = bucket.animStateAttr;
    if (data.heldProp && Math.floor(attr.getW(slot)) === ANIM_ACTION_MODES.NONE) {
        attr.setXYZW(slot, data.leftGearWidth ?? 0, attr.getY(slot), 1, ANIM_ACTION_MODES.STOW_GEAR);
    }
}

const toward = new Vector3();
export function syncSupplyParcels(layer, sim, clock) {
    if (!sim.supplyShares?.length && !layer._parcels) return;
    const { mesh, poses } = layer._parcels ??= createParcels(layer);
    let count = 0;
    for (const event of sim.supplyShares ?? []) {
        const { from, to, fromUid, toUid, startedAt, duration } = event;
        const t = (clock - startedAt) / duration;
        if (!(t >= 0 && t < 1) || count >= mesh.instanceMatrix.count) continue;
        const donor = participant(layer, from, fromUid), receiver = participant(layer, to, toUid);
        const a = layer._unitSlots[from], b = layer._unitSlots[to];
        // Stow before reaching. The exchange is still taking place if only
        // one endpoint is in view, but no reaching hand should follow a
        // stale or culled slot.
        if (donor) freeParcelHands(donor, a);
        if (receiver) freeParcelHands(receiver, b);
        if (!donor || !receiver) continue;
        if (!poses.has(event)) poses.set(event, {});
        const pose = poses.get(event);
        start.fromArray(donor.hullMesh.instanceMatrix.array, a * 16 + 12);
        end.fromArray(receiver.hullMesh.instanceMatrix.array, b * 16 + 12);
        toward.subVectors(end, start).setY(0).normalize();
        const flight = clamp((t - release) / (caught - release));
        const lift = clamp(t / release);
        if (!poseHand(layer, donor, a, clock, toward, lift, clamp(1 - flight * 2), start, pose, 'givingHand')) continue;
        const catchBlend = clamp((t - 0.32) / (caught - 0.32));
        const lower = clamp((t - caught) / (1 - caught));
        if (!poseHand(layer, receiver, b, clock, toward.negate(), 0.84 - 0.7 * lower, catchBlend, end, pose, 'takingHand')) continue;
        // Freeze the launch point while allowing the receiving hand to move.
        if (t >= release) {
            pose.origin ??= start.clone();
            start.copy(pose.origin);
        }
        parcel.lerpVectors(start, end, flight);
        const span = Math.hypot(end.x - start.x, end.z - start.z);
        parcel.y += 4 * flight * (1 - flight) * Math.min(0.82 * M, 0.12 * M + span * 0.15);
        matrix.makeRotationY(Math.atan2(end.x - start.x, end.z - start.z) + flight * Math.PI);
        mesh.setMatrixAt(count, matrix.setPosition(parcel));
        mesh.setColorAt(count++, cloth[donor.eraIndex] ?? cloth[3]);
    }
    commitInstancedRange(mesh, count);
}

export function disposeSupplyParcels(layer) {
    const mesh = layer._parcels?.mesh;
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
    layer._parcels = null;
}
