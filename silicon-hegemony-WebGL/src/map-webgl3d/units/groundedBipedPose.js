import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { getBipedStrideMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { LEG_JOINT } from '../../assets/rig/bipedAnatomy.js';
import { solveBipedFoot } from '../../assets/rig/bipedFootIK.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS as LIMB } from '../../assets/rig/rigConstants.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../webglSandtableLayout.js';
import { passengerRampHeight } from '../convoys/passengerRampRendering.js';
import { writeYXZMatrixSC } from './voxelUnitMatrices.js';
import { samplePivotFoot } from '../../assets/animation/pivotFoot.js';
import { residentialFloorHeight } from './unitMechanicalPose.js';

const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const smooth = (value) => value * value * (3 - 2 * value);
const constrainedPoses = new Set([MODE.PARACHUTE_DANGLE, MODE.CLIMB_STEP]);

export function describeBipedLegs(bundle) {
    const legs = [Object.create(null), Object.create(null)];
    for (const geometry of [bundle.dark, bundle.hull, bundle.accent]) {
        const pivot = geometry.getAttribute('aLimbPivot');
        const joint = geometry.getAttribute('aLimbJoint');
        const meta = geometry.getAttribute('aLimbMeta');
        const positions = geometry.getAttribute('position');
        for (let vertex = 0; joint && meta && pivot && vertex < joint.count; vertex += 1) {
            const id = meta.getX(vertex);
            if (id !== LIMB.LEFT_LEG && id !== LIMB.RIGHT_LEG) continue;
            const kind = joint.getW(vertex);
            const leg = legs[id === LIMB.LEFT_LEG ? 0 : 1];
            if (kind === LEG_JOINT.SHIN && leg.knee == null) leg.knee = joint.getY(vertex);
            if (kind === LEG_JOINT.BOOT) {
                leg.hip ??= [pivot.getX(vertex), pivot.getY(vertex), pivot.getZ(vertex)];
                leg.ankle ??= [joint.getX(vertex), joint.getY(vertex), joint.getZ(vertex)];
                leg.sole = Math.min(leg.sole ?? Infinity, positions.getY(vertex));
                leg.toe = Math.max(leg.toe ?? -Infinity, positions.getZ(vertex));
            }
        }
    }
    return legs.every((leg) => leg.hip && leg.sole < leg.ankle[1] && leg.knee > leg.ankle[1] && leg.hip[1] > leg.knee) ? legs : null;
}

export function canGroundBipedPose(bucket, mode, carried, missingLimbs, support = null) {
    return Boolean(bucket.legs && bucket.leftFootAttr && !carried
        && (!(missingLimbs & 12) || (support && (missingLimbs & 12) !== 12)) && !constrainedPoses.has(mode));
}

export function bipedStepOffset(phase, stride, duty) {
    const cycle = phase - Math.floor(phase);
    if (cycle < duty) return { stance: true, offset: stride * (duty * 0.5 - cycle), lift: 0 };
    const swing = (cycle - duty) / (1 - duty);
    return { stance: false, offset: stride * duty * (smooth(swing) - 0.5), lift: Math.sin(Math.PI * swing) ** 1.5 };
}

export function createBipedPoseBuffers(capacity) {
    return {
        actor: new Uint32Array(capacity), stance: new Float32Array(capacity), clock: new Float64Array(capacity),
        id: new Uint32Array(capacity), footX: new Float32Array(capacity * 2), footZ: new Float32Array(capacity * 2),
        grounded: new Uint8Array(capacity * 2),
    };
}

// Stance is a simulation decision, but easing through the intermediate
// poses is visual only. Use the simulation clock so pausing and seeking
// cannot advance the skeleton, and never inherit a recycled actor's pose.
export function sampleStance(pose, unit, uid, time, target) {
    const elapsed = time - pose.clock[unit];
    const previous = pose.stance[unit];
    const step = Math.max(0, elapsed) * 3.65;
    pose.stance[unit] = pose.actor[unit] !== uid || elapsed < 0 || elapsed > 0.65
        ? target : previous + clamp(target - previous, -step, step);
    pose.actor[unit] = uid;
    pose.clock[unit] = time;
    return pose.stance[unit];
}

export function settleProne(root, off, bucket, wx, wz, base, sin, cos, t, sample) {
    const hip = bucket.legs[0].hip[1];
    const forward = metresToWorld(0.75);
    const at = d => sample?.((wx + d * sin) / SANDTABLE_WIDTH + 0.5, (wz + d * cos) / SANDTABLE_DEPTH + 0.5);
    const front = at(forward), back = at(-forward);
    const grade = Number.isFinite(front - back) ? clamp((front - back) / (2 * forward), -0.42, 0.42) : 0;
    // A ridge under the chest or shins raises the pelvis. Do not align to
    // a single noisy centre normal.
    const support = Math.max(base, Number.isFinite(front) ? front - grade * forward : base,
        Number.isFinite(back) ? back + grade * forward : base);
    const oldPitch = Math.atan2(-root[off + 9], Math.hypot(root[off + 8], root[off + 10]));
    const newPitch = oldPitch + (1.435 - Math.atan(grade) - oldPitch) * t;
    const roll = Math.atan2(root[off + 1] / bucket.widthScale, root[off + 5] / bucket.heightScale) * (1 - t);
    const { widthScale: sx, heightScale: sy, lengthScale: sz } = bucket;
    // Move the knee towards its contact patch first, then hinge the thigh
    // over it. Interpolating hip height and rearward reach independently
    // folds the knee *through* the terrain halfway down.
    const leg = bucket.legs[0];
    const upper = (hip - leg.knee) * sy, lower = (leg.knee - leg.ankle[1]) * sy;
    const heel = (leg.ankle[1] - leg.sole) * sy;
    const start = root[off + 13] + root[off + 5] * hip - base;
    const drop = clamp(start - heel, metresToWorld(0.16), (upper + lower) * 0.98);
    const projection = (upper * upper - lower * lower + drop * drop) / (2 * drop);
    const rest = metresToWorld(0.145);
    const from = Math.acos(clamp(projection / upper, -1, 1));
    const to = -Math.acos(clamp((metresToWorld(0.24) - rest) / upper, -1, 1));
    const bend = from + (to - from) * t;
    const knee = rest + (start - projection - rest) * (1 - smooth(Math.min(1, t / 0.55)));
    const y = base + (support - base) * t + knee + upper * Math.cos(bend);
    const toe = heel * Math.cos(0.58 * t) + (leg.toe - leg.ankle[2]) * sz * Math.sin(0.58 * t);
    const trail = Math.sqrt(Math.max(0, lower * lower - (knee - toe) ** 2)) - upper * Math.sin(bend);
    writeYXZMatrixSC(root, off, wx, y, wz, sin, cos, newPitch, roll, sx, sy, sz);
    root[off + 12] -= root[off + 4] * hip;
    root[off + 13] -= root[off + 5] * hip;
    root[off + 14] -= root[off + 6] * hip;
    return trail / Math.hypot(1, grade * t);
}

const angles = [0, 0, 0];
const terrainNormal = [0, 1, 0];
const targets = new Float64Array(10);
function columnY(matrix, offset, local) {
    return matrix[offset + 13] + matrix[offset + 1] * local[0] + matrix[offset + 5] * local[1] + matrix[offset + 9] * local[2];
}

export function writeGroundedBipedPose({ layer, sim, bucket, unit, slot, root, phase, move, speed, run, carry, suppressed,
    yawSin, yawCos, sx, sy, sz, baseElev, surface, surfaceNormal, ramp, visit, doorAnchor, deltaX = 0, deltaZ = 0, pivotTurn, soleTargets, prone = 0, trail = 0, support = null }) {
    const off = slot * 16;
    const pose = layer._bipedPose;
    const identity = sim.unitUid?.[unit] ?? unit + 1;
    const sameUnit = pose.id[unit] === identity;
    pose.id[unit] = identity;
    const moving = prone < 0.1 && !soleTargets && speed > 0.13 && move > 0.055;
    const amount = moving ? clamp(speed / 0.65, 0.14, 1) : 0;
    const stride = metresToWorld(getBipedStrideMetres(bucket.cfg.role, speed, carry, suppressed)) * amount * (support ? 0.66 : 1);
    // The torso can keep facing a focus while the pelvis moves sideways or
    // backwards. Use resolved displacement (including collision slides), not
    // a guessed forward stride. Ignore teleports and fall back to velocity.
    let dx = (sim.x?.[unit] - sim.prevX?.[unit]) * SANDTABLE_WIDTH;
    let dz = (sim.y?.[unit] - sim.prevY?.[unit]) * SANDTABLE_DEPTH;
    let length = Math.hypot(dx, dz);
    if (!(length > 1e-7 && length < metresToWorld(1))) {
        dx = (sim.vx?.[unit] ?? 0) * SANDTABLE_WIDTH;
        dz = (sim.vy?.[unit] ?? 0) * SANDTABLE_DEPTH;
        length = Math.hypot(dx, dz);
    }
    const advance = length > 1e-7 ? (yawSin * dx + yawCos * dz) / length : 1;
    const strafe = length > 1e-7 ? (yawCos * dx - yawSin * dz) / length : 0;
    const duty = support ? 0.72 : 0.63 - run * 0.18 + (carry || suppressed ? 0.045 : 0);
    const amplitude = metresToWorld(0.075 + run * 0.105) * amount * (suppressed ? 0.58 : 1);
    const groundAt = (x, z) => {
        const px = x / SANDTABLE_WIDTH + 0.5, py = z / SANDTABLE_DEPTH + 0.5;
        if (ramp) return passengerRampHeight(ramp, px, py, surface);
        const y = surface?.(px, py);
        const terrain = Number.isFinite(y) ? y : baseElev;
        return visit ? residentialFloorHeight(visit, px, py, terrain, doorAnchor, true) : terrain;
    };

    const torsoPitch = Math.atan2(root[off + 9], Math.hypot(root[off + 8], root[off + 10]));
    let pelvisLower = 0;
    const stationPhase = moving && sim.equipmentCrewByUnit?.get(unit)?.phase;
    if (stationPhase === 'approach' || stationPhase === 'clearing') {
        // Keep some flex through the passing pose. Otherwise releasing the
        // trailing boot at a jog can lift the pelvis in a single frame.
        const leg = bucket.legs[0];
        const length = (leg.hip[1] - leg.ankle[1]) * sy;
        const reach = Math.min(length * 0.78, stride * duty * 0.5);
        const dip = length - Math.sqrt(length * length - reach * reach);
        const bend = dip * (0.87 + 0.12 * Math.cos(2 * phase - duty * TAU));
        pelvisLower = Math.max(0, root[off + 13] - baseElev - bucket.groundOffset + bend);
    }
    for (let side = 0; side < 2; side += 1) {
        const leg = bucket.legs[side];
        const queued = unit * 2 + side;
        if (support && side !== support.foot) { pose.grounded[queued] = 0; continue; }
        const step = bipedStepOffset(phase / TAU + side * 0.5, stride, duty);
        const inwardLimit = Math.abs(leg.ankle[0] * sx) * 0.72;
        const lateral = step.offset * strafe;
        const sideOffset = leg.ankle[0] * sx + (side ? Math.max(-inwardLimit, lateral) : Math.min(inwardLimit, lateral));
        const kneeling = Math.floor(bucket.animStateAttr.getW(slot)) === MODE.MEDIC_TREAT;
        const forward = leg.ankle[2] * sz + step.offset * advance - trail + (kneeling ? metresToWorld(side ? -0.116 : 0.24) : 0);
        const turn = !moving && pivotTurn && samplePivotFoot(pivotTurn, Math.atan2(yawSin, yawCos), side);
        const legCos = turn ? Math.cos(turn.yaw) : yawCos;
        const legSin = turn ? Math.sin(turn.yaw) : yawSin;
        let x = root[off + 12] - deltaX + legCos * sideOffset + legSin * forward;
        let z = root[off + 14] - deltaZ - legSin * sideOffset + legCos * forward;
        const locked = moving && step.stance && sameUnit && pose.grounded[queued]
            && Math.hypot(x - pose.footX[queued], z - pose.footZ[queued]) < Math.max(metresToWorld(0.19), stride * 0.36);
        if (locked) { x = pose.footX[queued]; z = pose.footZ[queued]; }
        if (soleTargets) { x = soleTargets[side].x; z = soleTargets[side].z; }
        pose.footX[queued] = x;
        pose.footZ[queued] = z;
        pose.grounded[queued] = Number(moving && step.stance);

        let nx = 0, ny = 1, nz = 0;
        if (surfaceNormal && !ramp && (!visit || visit.phase === 'approach')) {
            surfaceNormal(x / SANDTABLE_WIDTH + 0.5, z / SANDTABLE_DEPTH + 0.5, terrainNormal);
            if (Number.isFinite(terrainNormal[1]) && terrainNormal[1] > 0.38) [nx, ny, nz] = terrainNormal;
        } else if (ramp) {
            const sampleStep = metresToWorld(0.28);
            nx = (groundAt(x - sampleStep, z) - groundAt(x + sampleStep, z)) / (sampleStep * 2);
            nz = (groundAt(x, z - sampleStep) - groundAt(x, z + sampleStep)) / (sampleStep * 2);
        }
        const ground = soleTargets?.[side].y ?? groundAt(x, z);
        const slopeCosine = ny / Math.hypot(nx, ny, nz);
        const lift = (leg.ankle[1] - leg.sole) * sy / Math.max(0.75, slopeCosine);
        // A toe-down boot needs the projected sole-to-toe envelope, not a
        // fixed ankle lift: broad boots would otherwise clip in the low pose.
        const toePitch = 0.58 * prone;
        const toeRise = (leg.toe - leg.ankle[2]) * sz * Math.sin(toePitch);
        const y = ground + lift * Math.cos(toePitch) + toeRise + amplitude * step.lift + (turn ? metresToWorld(turn.lift) : 0);
        const hx = root[off + 12] + root[off] * leg.hip[0] + root[off + 4] * leg.hip[1] + root[off + 8] * leg.hip[2];
        const hz = root[off + 14] + root[off + 2] * leg.hip[0] + root[off + 6] * leg.hip[1] + root[off + 10] * leg.hip[2];
        const legLength = (leg.hip[1] - leg.ankle[1]) * sy;
        const maxDown = Math.sqrt(Math.max(legLength ** 2 * 0.33, (legLength * 0.989) ** 2 - (hx - x) ** 2 - (hz - z) ** 2));
        pelvisLower = Math.max(pelvisLower, columnY(root, off, leg.hip) - y - maxDown);

        const nUp = (nx * root[off + 4] + ny * root[off + 5] + nz * root[off + 6]) / sy;
        const nFront = (nx * root[off + 8] + ny * root[off + 9] + nz * root[off + 10]) / sz;
        const nRight = (nx * root[off] + ny * root[off + 1] + nz * root[off + 2]) / sx;
        const offTarget = side * 5;
        targets[offTarget] = x; targets[offTarget + 1] = y; targets[offTarget + 2] = z;
        // Counter-rotate the full torso bend, including deep squats. Only the terrain
        // component should be limited, otherwise the toe folds through the floor.
        const bootPitch = Math.atan2(nFront, Math.hypot(nUp, nRight));
        targets[offTarget + 3] = torsoPitch + clamp(bootPitch - torsoPitch, -0.46, 0.46) + toePitch;
        targets[offTarget + 4] = clamp(Math.atan2(-nRight, nUp), -0.44, 0.44);
    }

    root[off + 13] -= Math.min(metresToWorld(0.26), pelvisLower);
    for (let side = 0; side < 2; side += 1) {
        const leg = bucket.legs[side];
        if (support && side !== support.foot) continue;
        const tp = side * 5;
        const x = targets[tp] - root[off + 12], y = targets[tp + 1] - root[off + 13], z = targets[tp + 2] - root[off + 14];
        const lx = (x * root[off] + y * root[off + 1] + z * root[off + 2]) / sx - leg.hip[0] * sx;
        const ly = (x * root[off + 4] + y * root[off + 5] + z * root[off + 6]) / sy - leg.hip[1] * sy;
        const lz = (x * root[off + 8] + y * root[off + 9] + z * root[off + 10]) / sz - leg.hip[2] * sz;
        solveBipedFoot((leg.hip[1] - leg.knee) * sy, (leg.knee - leg.ankle[1]) * sy, lx, ly, lz, angles);
        const attr = side === 0 ? bucket.leftFootAttr : bucket.rightFootAttr;
        attr.setXYZW(slot, angles[0], angles[1], angles[2], targets[tp + 3]);
        bucket.rigStateAttr.array[slot * 4 + side + 2] = targets[tp + 4];
    }
    bucket.rigControlsAttr.array[slot * 4 + 1] = -1;
}
