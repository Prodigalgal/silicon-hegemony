import { Matrix4, Quaternion, Vector3 } from 'three';
import { LIMB_INJURY as LIMB, medicalRecoveryMode } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { metresToWorld as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { armReachForSlot, ensureHandPropModel, reachHands } from './handInteractions.js';
import { evaluateReachingArm } from '../../assets/rig/armReach.js';
import { LIMB_IDS } from '../../assets/rig/rigConstants.js';
import { SANDTABLE_DEPTH as D, SANDTABLE_WIDTH as W } from '../webglSandtableLayout.js';

const TAU = Math.PI * 2;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const M = m(1);
const root = new Matrix4(), matrix = new Matrix4();
const hand = [new Vector3(), new Vector3()];
const tip = new Vector3(), grip = new Vector3(), lane = new Vector3(), scale = new Vector3();
const localX = new Vector3(), localZ = new Vector3(), desiredForward = new Vector3();
const basis = new Matrix4(), rotation = new Quaternion();

export function mobilityAidSupport(wound) {
    if (medicalRecoveryMode(wound) !== 'mobility_aid') return null;
    const foot = wound.missingLimbs & LIMB.LEFT_LEG ? 1 : 0;
    let side = foot;
    if (wound.missingLimbs & (side ? LIMB.RIGHT_ARM : LIMB.LEFT_ARM)) side = 1 - side;
    return { side, foot };
}

export function sampleMobilityAidPhase(phase, foot, moving, reducedMotion) {
    const raw = phase / TAU + foot * 0.5;
    const cycle = raw - Math.floor(raw);
    const swing = moving && cycle >= 0.09 && cycle < 0.54;
    const t = swing ? (cycle - 0.09) / 0.45 : 0;
    return { planted: !swing, reach: swing ? -0.12 + 0.35 * (t * t * (3 - 2 * t)) : 0.23,
        lift: swing ? (reducedMotion ? 0.045 : 0.10) * Math.sin(Math.PI * t) : 0 };
}

// The cane is a presentation-only prop. Its tip checks the same rendered
// terrain as the foot. One cached contact per unit slot, verified by UID.
export function placeMobilityAid(layer, bucket, slot, index, uid, support, phase, moving, x, y, z, yaw, surface, reducedMotion) {
    if (!support || !bucket.hands || !bucket.reachData || !uid) return false;
    const { side, foot } = support;
    const hands = layer._hands;
    const model = ensureHandPropModel(layer, bucket, 'mobility-aid');
    if (model.count >= model.mesh.instanceMatrix.count) return false;
    const gait = sampleMobilityAidPhase(phase, foot, moving, reducedMotion);
    const tx = x + m(side ? 0.32 : -0.32) * Math.cos(yaw) + m(gait.reach) * Math.sin(yaw);
    const tz = z - m(side ? 0.32 : -0.32) * Math.sin(yaw) + m(gait.reach) * Math.cos(yaw);
    let contact = hands.mobilityContacts.get(index);
    if (!contact || contact.uid !== uid || contact.side !== side || !contact.planted || !gait.planted || !moving
        || Math.hypot(contact.x - tx, contact.z - tz) > m(0.42)) {
        contact = { x: tx, z: tz, uid, side, planted: gait.planted };
        hands.mobilityContacts.set(index, contact);
    }
    const terrain = surface?.(contact.x / W + 0.5, contact.z / D + 0.5);
    tip.set(contact.x, (Number.isFinite(terrain) ? terrain : y) + m(gait.lift), contact.z);
    root.fromArray(bucket.hullMesh.instanceMatrix.array, slot * 16);
    for (let i = 0; i < 2; i++) hand[i].fromArray(bucket.hands.anchors[i].point).applyMatrix4(root);
    grip.copy(tip);
    grip.y += clamp((hand[side].y - y) + m(0.07), m(0.66), m(1.06));
    // Prefer the natural wrist position when it is far from the support tip.
    grip.x += clamp(hand[side].x - tip.x, -m(0.14), m(0.14));
    grip.z += clamp(hand[side].z - tip.z, -m(0.14), m(0.14));
    hand[side].copy(grip);
    if (!reachHands(hands, bucket, slot, hand[0], hand[1])) return false;
    const anchor = bucket.hands.anchors[side];
    grip.fromArray(evaluateReachingArm(anchor.point, anchor.pivot, [...anchor.joint, 2],
        side ? LIMB_IDS.RIGHT_ARM : LIMB_IDS.LEFT_ARM, armReachForSlot(bucket, slot))).applyMatrix4(root);
    lane.subVectors(grip, tip);
    const length = lane.length();
    if (!(length > m(0.40) && length < m(1.4))) return false;
    lane.divideScalar(length);
    desiredForward.set(Math.sin(yaw), 0, Math.cos(yaw));
    localX.crossVectors(lane, desiredForward).normalize();
    localZ.crossVectors(localX, lane).normalize();
    rotation.setFromRotationMatrix(basis.makeBasis(localX, lane, localZ));
    matrix.compose(tip, rotation, scale.set(M, length / 0.91, M));
    model.ids[model.count] = index;
    model.uids[model.count] = uid;
    model.mesh.setMatrixAt(model.count++, matrix);
    return true;
}

