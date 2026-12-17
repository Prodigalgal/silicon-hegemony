import { Vector3 } from 'three';
import { ANIM_ACTION_MODES, evaluateVoxelLimbTransform, LIMB_IDS } from '../../assets/rigAssetCatalog.js';
import { armReachForSlot } from './handInteractions.js';

import { HELD_CRATE_EDGE } from '../../assets/people/cargoCrate.js';
export { HELD_CRATE_EDGE };
const left = new Vector3();
const right = new Vector3();
const across = new Vector3();
const forward = new Vector3();
const up = new Vector3();
const center = new Vector3();
const carryStance = [0, 0, 0, ANIM_ACTION_MODES.CARRY_CRATE];

export function describeUnitHands(bundle, dimensions) {
    const anchors = [null, null];
    for (const geometry of Object.values(bundle)) {
        for (const hand of geometry.userData.handAnchors ?? []) {
            const left = hand.meta[0] === LIMB_IDS.LEFT_ARM || hand.meta[0] === LIMB_IDS.SHIELD_ARM;
            anchors[left ? 0 : 1] ??= hand;
        }
    }
    if (!anchors.every(Boolean)) return null;
    const [l, r] = anchors.map((hand) =>
        evaluateVoxelLimbTransform(hand.point, hand.pivot, hand.meta, carryStance, 0, { joint: hand.joint }));
    const size = Math.hypot(
        (r[0] - l[0]) * dimensions.widthScale,
        (r[1] - l[1]) * dimensions.heightScale,
        (r[2] - l[2]) * dimensions.lengthScale,
    );
    return { anchors, crateSize: size };
}

function locateHand(out, hand, root, offset, anim, rig, controls, clock, armReach = null) {
    const [x, y, z] = evaluateVoxelLimbTransform(hand.point, hand.pivot, hand.meta, anim, clock,
        { joint: hand.joint, rig, controls, armReach });
    return out.set(
        root[offset] * x + root[offset + 4] * y + root[offset + 8] * z + root[offset + 12],
        root[offset + 1] * x + root[offset + 5] * y + root[offset + 9] * z + root[offset + 13],
        root[offset + 2] * x + root[offset + 6] * y + root[offset + 10] * z + root[offset + 14],
    );
}

export function sampleHandPositions(bucket, slot, clock, leftOut, rightOut, allowSingleHand = false) {
    if (!bucket.hands) return false;
    const root = bucket.hullMesh.instanceMatrix.array;
    const off = slot * 4;
    const rig = bucket.rigStateAttr.array.subarray(off, off + 4);
    const anim = bucket.animStateAttr.array.subarray(off, off + 4);
    const controls = bucket.rigControlsAttr.array.subarray(off, off + 4);
    const missing = controls[0] & 3;
    if (missing === 3 || (missing && !allowSingleHand)) return false;
    const arms = armReachForSlot(bucket, slot);
    locateHand(leftOut, bucket.hands.anchors[0], root, slot * 16, anim, rig, controls, clock, arms);
    locateHand(rightOut, bucket.hands.anchors[1], root, slot * 16, anim, rig, controls, clock, arms);
    return true;
}

export function writeHeldCargoMatrix(out, offset, root, rootOffset, bucket, slot, clock) {
    if (!bucket.hands) return false;
    const { anchors, crateSize } = bucket.hands;
    const rig = bucket.rigStateAttr.array.subarray(slot * 4, slot * 4 + 4);
    const anim = bucket.animStateAttr.array.subarray(slot * 4, slot * 4 + 4);
    const controls = bucket.rigControlsAttr.array.subarray(slot * 4, slot * 4 + 4);
    const injuries = controls[0] & 3;
    up.fromArray(root, rootOffset + 4);
    const crateWidth = crateSize * up.length() / bucket.heightScale;
    if (crateWidth < 1e-5 || injuries === 3) return false;
    if (!(injuries & 1)) locateHand(left, anchors[0], root, rootOffset, anim, rig, controls, clock);
    if (!(injuries & 2)) locateHand(right, anchors[1], root, rootOffset, anim, rig, controls, clock);
    if (injuries) {
        across.fromArray(root, rootOffset).normalize();
        if (injuries === 1) center.copy(right).addScaledVector(across, -crateWidth * 0.5);
        else center.copy(left).addScaledVector(across, crateWidth * 0.5);
    } else {
        across.subVectors(right, left).normalize();
        center.addVectors(left, right).multiplyScalar(0.5);
    }
    forward.crossVectors(across, up).normalize();
    if (forward.lengthSq() < 0.5) return false;
    up.crossVectors(forward, across);
    const scale = crateWidth / HELD_CRATE_EDGE;
    across.multiplyScalar(scale);
    up.multiplyScalar(scale);
    forward.multiplyScalar(scale);
    across.toArray(out, offset);
    up.toArray(out, offset + 4);
    forward.toArray(out, offset + 8);
    center.toArray(out, offset + 12);
    out[offset + 3] = out[offset + 7] = out[offset + 11] = 0;
    out[offset + 15] = 1;
    return true;
}
