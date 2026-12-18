import { Vector3 } from 'three';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';
import { actionEquipmentVisible } from '../../assets/rig/actionEquipment.js';
import { REACH_ROW, solveArmReach } from '../../assets/rig/armReach.js';

const left = new Vector3(), right = new Vector3(), span = new Vector3();
const mid = new Vector3(), delta = new Vector3(), axis = new Vector3();
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const pausedHands = new Set([MODE.STOW_GEAR, MODE.RAGDOLL, MODE.DRAW_CART]);
const manual = new Set([MODE.RELOAD_WEAPON, MODE.CROSSBOW_SPAN, MODE.BOLT_CYCLE, MODE.RAMROD_LOAD]);
const strike = new Set([MODE.MELEE_CLEAVE, MODE.MELEE_THRUST, MODE.MELEE_SMASH, MODE.SHIELD_BASH, MODE.JAVELIN_RELEASE]);

function radius(hand) {
    return hand.pivot[1] - hand.joint[1] + Math.hypot(hand.joint[1] - hand.point[1], hand.joint[2] - hand.point[2]) - 0.001;
}

function rayLimit(direction, origin, centre, length) {
    const offset = axis.subVectors(origin, centre);
    const along = direction.dot(offset);
    const square = direction.lengthSq();
    if (square < 1e-9) return 1;
    return (Math.sqrt(Math.max(0, along * along - square * (offset.lengthSq() - length * length))) - along) / square;
}

// Translate the entire rigid frame, never its individual grips. In the
// primary hand's space the other shoulder is shifted by -span; their two
// reach spheres intersect in a lens. Project into that lens from its centre.
const primary = new Vector3(), support = new Vector3();
function fitPair(a, b) {
    primary.fromArray(b.pivot);
    support.fromArray(a.pivot).sub(span);
    mid.lerpVectors(primary, support, 0.5);
    delta.subVectors(right, mid);
    const t = Math.min(1, rayLimit(delta, mid, primary, radius(b)), rayLimit(delta, mid, support, radius(a)));
    right.copy(mid).addScaledVector(delta, Math.max(0, t));
    left.copy(right).add(span);
}

function frame(data, at, pitch, yaw, roll, hand) {
    data[at] = pitch; data[at + 1] = yaw; data[at + 2] = roll; data[at + 3] = hand.point[1];
}

// Purely visual, in the avatar's bind frame. The authored model supplies
// the grip spacing; no per-role arm lengths, interaction rules or world motion.
export function solveHeldProp(bucket, slot, prop, data, offset, ready = null) {
    const [a, b] = bucket.hands.anchors;
    const anim = bucket.animStateAttr;
    const mode = Math.floor(anim.getW(slot) + 0.0001);
    if (pausedHands.has(mode) || !actionEquipmentVisible(prop.tag, mode)) return false;
    const missing = bucket.rigControlsAttr.getX(slot) & 3;
    if ((prop.kind === 'arc' && (missing & 1)) || (!prop.shield && prop.kind !== 'arc' && (missing & 2))) return false;
    const coupled = prop.support && !(missing & 1);
    const phase = anim.getX(slot), gait = anim.getY(slot), amount = clamp(anim.getZ(slot), 0, 1);
    const active = mode !== MODE.NONE && mode !== MODE.SEARCH;
    const cycle = Math.sin(Math.PI * amount);
    const swing = Math.sin(phase) * gait, bounce = (1 - Math.cos(2 * phase)) * 0.006 * gait;
    const shoulder = b.pivot[1];
    const root = bucket.hullMesh.instanceMatrix.array;
    const pitch = Math.atan2(-root[slot * 16 + 9], Math.hypot(root[slot * 16 + 8], root[slot * 16 + 10]));
    const low = clamp((pitch - 0.6) / 0.73, 0, 1);
    const raised = Math.max(low, ready ?? Number(active));
    const motion = active && mode !== MODE.READY_WEAPON && !manual.has(mode) ? amount : 0;
    const sweep = strike.has(mode) ? cycle : 0;
    const adjust = manual.has(mode) ? cycle : 0;
    left.set(a.pivot[0] - 0.012, a.point[1] + 0.027 + Math.abs(swing) * 0.034, 0.052 + 0.095 * swing);
    right.set(b.pivot[0] + 0.012, b.point[1] + 0.027 + Math.abs(swing) * 0.034, 0.052 - 0.095 * swing);
    let leftPitch = 0, leftYaw = 0, leftRoll = 0, rightPitch = 0, rightYaw = 0, rightRoll = 0;
    if (prop.kind === 'long') {
        const lift = raised - adjust * 0.52 * (1 - low);
        const face = coupled ? -1.06 + lift * 0.89 + swing * 0.046 : -0.14;
        const tilt = 0.26 * (1 - lift) - raised * bucket.rigStateAttr.getY(slot) - pitch
            - 0.09 * motion + 0.07 * swing - 0.32 * adjust;
        rightPitch = tilt - prop.tilt;
        rightYaw = face;
        right.set(coupled ? 0.061 - 0.042 * lift : b.pivot[0] + 0.025,
            shoulder - 0.141 + 0.108 * lift + bounce + 0.043 * low,
            0.143 - 0.036 * lift - 0.022 * motion + 0.02 * adjust - 0.082 * low);
        if (coupled) {
            span.set(Math.sin(face) * Math.cos(tilt), -Math.sin(tilt), Math.cos(face) * Math.cos(tilt)).multiplyScalar(prop.support);
            fitPair(a, b);
        }
    } else if (prop.kind === 'arc') {
        const draw = mode === MODE.BOW_DRAW ? amount : 0;
        left.set(-0.11 + raised * 0.084, shoulder - 0.18 + raised * 0.16 + bounce, 0.124 + raised * 0.119);
        left.x -= 0.115 * low;
        left.y += 0.076 * low;
        left.z -= 0.166 * low;
        leftPitch = -pitch;
        leftRoll = 0.13 * (1 - raised) - 1.46 * low;
        if (active) right.set(left.x + 0.018 + draw * 0.071, left.y + draw * 0.024, left.z - 0.074 - draw * 0.119);
    } else {
        const long = prop.kind === 'staff';
        const lift = mode === MODE.JAVELIN_RELEASE ? 0.16 * motion : 0.055 * sweep;
        right.set(b.pivot[0] + 0.029 - 0.04 * sweep, shoulder - 0.167 + 0.091 * raised + bounce + lift,
            0.123 + 0.132 * sweep - 0.032 * swing);
        right.x += 0.084 * low;
        right.z -= low * (0.077 + 0.132 * sweep);
        right.y += 0.068 * low;
        const fold = clamp((pitch - 0.12) / 1.22, 0, 1);
        rightPitch = ((long ? 0.17 : 0.53) + 0.97 * sweep - 0.15 * swing) * (1 - fold) - pitch + 1.35 * fold;
        rightRoll = -0.14 + 0.3 * sweep;
    }
    if (prop.shield) {
        left.set(a.pivot[0] - 0.006 + 0.047 * raised, shoulder - 0.126 + 0.071 * raised + bounce,
            0.177 + 0.041 * raised + (mode === MODE.SHIELD_BASH ? 0.064 * sweep : 0));
        leftYaw = 0.12 + 0.31 * raised;
        left.x -= low * 0.128;
        left.z -= low * 0.236;
        left.y += 0.057 * low;
        leftPitch = -pitch - 0.035 + low * 1.47;
    }
    frame(data, offset + 8, leftPitch, leftYaw, leftRoll, a);
    frame(data, offset + 12, rightPitch, rightYaw, rightRoll, b);
    const error = solveArmReach(a, left, data, offset) + solveArmReach(b, right, data, offset + 4);
    return Number.isFinite(error);
}

function readiness(system, bucket, slot, time) {
    const i = bucket.unitIndices[slot], uid = bucket.unitUids[slot] || i + 1;
    const mode = Math.floor(bucket.animStateAttr.getW(slot) + 0.0001);
    const goal = mode === MODE.NONE ? 0 : mode === MODE.SEARCH ? 0.36 : 1;
    const dt = time - system.heldTime[i];
    let t = system.readiness[i];
    if (system.heldUid[i] !== uid || dt > 0.45 || dt < 0) t = goal;
    else t += clamp(goal - t, -dt * 4.2, dt * 6.4);
    system.heldTime[i] = time;
    system.heldUid[i] = uid;
    system.readiness[i] = t;
    return t * t * (3 - 2 * t);
}

export function syncHeldProps(layer, clock) {
    const system = layer._hands;
    for (const bucket of layer._allBuckets) {
        const prop = bucket.hullMesh.geometry.userData.heldProp;
        if (!prop || !bucket.hands || !bucket.reachData) continue;
        for (let slot = 0; slot < bucket.liveCount; slot++) {
            if (system.count * REACH_ROW >= system.data.length) return;
            const key = bucket.rigControlsAttr.getY(slot);
            // Doors, tools, cargo, medical assistance and seats own their hands.
            if (Math.abs(key) >= 2) continue;
            const ready = readiness(system, bucket, slot, clock);
            if (!solveHeldProp(bucket, slot, prop, system.data, system.count * REACH_ROW, ready)) continue;
            bucket.rigControlsAttr.setY(slot, (key < -0.5 ? -1 : 1) * (system.count + 2));
            system.count++;
        }
    }
}
