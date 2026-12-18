import { Matrix4, Vector3 } from 'three';
import { actionEquipmentVisible } from '../../assets/rig/actionEquipment.js';
import { evaluateVoxelLimbTransform, LIMB_IDS } from '../../assets/rigAssetCatalog.js';
import { voxelPoseForSlot } from './posedUnitPicking.js';

const instance = new Matrix4(), world = new Vector3();
const parts = ['accentMesh', 'darkMesh', 'hullMesh'];

function sample(layer, bucket, slot, mesh, socket) {
    const { point, pivot, meta, joint } = socket;
    const state = voxelPoseForSlot(bucket, slot, joint);
    const posed = evaluateVoxelLimbTransform(point, pivot, meta, state.anim, layer._limbTimeUniform.value, state);
    mesh.getMatrixAt(slot, instance);
    mesh.updateWorldMatrix(true, false);
    world.fromArray(posed).applyMatrix4(instance).applyMatrix4(mesh.matrixWorld);
    const { x, y, z } = world;
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

function sampleHand(layer, bucket, slot, side) {
    const hand = bucket.hands?.anchors[side];
    if (!hand || !bucket.hullMesh.visible || (bucket.rigControlsAttr.getX(slot) & (1 << side))) return null;
    return sample(layer, bucket, slot, bucket.hullMesh, hand);
}

// The reverse index is written with each live instance. Verify both directions
// since culling, death, and slot reuse can all leave a stale reverse entry.
export function resolveUnitSocket(layer, unitIndex, unitUid, shotId = 0) {
    const bucket = layer?.group.visible && layer._unitBuckets[unitIndex];
    if (!bucket) return null;
    const slot = layer._unitSlots[unitIndex];
    if (slot >= bucket.liveCount || bucket.unitIndices[slot] !== unitIndex || bucket.unitUids[slot] !== unitUid) return null;

    // An occupied open deck uses the passenger's free hand. The model also
    // provides a rail socket for uncrewed carts and distant views.
    const rider = bucket.deckShooter?.[slot];
    if (rider >= 0) {
        const crew = layer._unitBuckets[rider], seat = layer._unitSlots[rider];
        if (seat < crew.liveCount && crew.unitIndices[seat] === rider) {
            const hand = sampleHand(layer, crew, seat, 1);
            if (hand) return hand;
        }
    }
    for (const key of parts) {
        const mesh = bucket[key];
        const sockets = mesh.geometry.userData.projectileSockets;
        if (!mesh.visible || !sockets?.length) continue;
        const socket = sockets[(shotId >>> 0) % sockets.length];
        const [limb, , , tag] = socket.meta;
        if (limb === LIMB_IDS.LEFT_ARM || limb === LIMB_IDS.RIGHT_ARM) {
            const side = Number(limb === LIMB_IDS.RIGHT_ARM);
            if (bucket.rigControlsAttr.getX(slot) & (1 << side)) return sampleHand(layer, bucket, slot, 1 - side);
            if (!actionEquipmentVisible(tag, Math.floor(bucket.animStateAttr.getW(slot) + 0.0001))) {
                return sampleHand(layer, bucket, slot, side);
            }
        }
        return sample(layer, bucket, slot, mesh, socket);
    }
    return null;
}
