import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { advanceHoof, createHoofTrack, mountedRhythm } from '../../assets/animation/mountedGait.js';
import { writeMountBone, RIDER_SPINE } from '../../assets/rig/mountedRig.js';
import { angleDiff } from './voxelUnitMatrices.js';
import { writeMountedReins } from './mountedReins.js';

const root = new Matrix4(), inverse = new Matrix4(), pose = new Matrix4(), offset = new Matrix4();
const right = new Vector3(), up = new Vector3(), forward = new Vector3(), anchor = new Vector3();
const hip = new Vector3(), knee = new Vector3(), ankle = new Vector3(), axis = new Vector3(), bend = new Vector3();
const down = new Vector3(0, -1, 0), rotation = new Quaternion(), facing = new Quaternion();
const segment = new Vector3(), pivot = new Vector3(), euler = new Euler();

function ground(frame, x, z) {
    return frame.surface ? frame.surface(x / W + 0.5, z / H + 0.5) : frame.elevation;
}

// Fit a rigid sole to the terrain. Use its actual width and length and
// lift the centre if any of its four corners would clip through a ridge.
function placeSole(frame, foot, leg) {
    const { x, z, yaw } = foot;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const w = leg.width / 2, d = leg.depth / 2;
    const cross = ground(frame, x + w * c, z - w * s) - ground(frame, x - w * c, z + w * s);
    const rise = ground(frame, x + d * s, z + d * c) - ground(frame, x - d * s, z - d * c);
    forward.set(s, Math.max(-0.75, Math.min(0.75, rise / (2 * d))), c).normalize();
    right.set(c, Math.max(-0.75, Math.min(0.75, cross / (2 * w))), -s);
    up.crossVectors(forward, right).normalize();
    right.crossVectors(up, forward);
    let height = ground(frame, x, z);
    for (let a = -1; a <= 1; a += 2) for (let b = -1; b <= 1; b += 2) {
        const dx = a * w, dz = b * d;
        const y = ground(frame, x + right.x * dx + forward.x * dz, z + right.z * dx + forward.z * dz);
        height = Math.max(height, y - right.y * dx - forward.y * dz);
    }
    anchor.set(x, height + foot.lift, z);
    pose.makeBasis(right, up, forward).scale(frame.rig.scale).setPosition(anchor);
    pose.multiply(offset.makeTranslation(-leg.sole.x, -leg.sole.y, -leg.sole.z));
    ankle.copy(leg.ankle).applyMatrix4(pose);
}

function placeSegment(frame, bone, origin, start, end, length) {
    segment.subVectors(end, start);
    const scale = segment.length() / length;
    segment.normalize().applyQuaternion(facing);
    rotation.setFromUnitVectors(down, segment).premultiply(frame.rotation);
    pivot.copy(frame.rig.scale);
    pivot.y *= scale;
    pose.compose(start, rotation, pivot).multiply(offset.makeTranslation(-origin.x, -origin.y, -origin.z));
    writeMountBone(frame.mount, frame.slot, bone, pose.premultiply(inverse));
}

function solveChain(frame, leg, index) {
    const { upper, lower } = leg;
    hip.copy(leg.hip).applyMatrix4(root);
    axis.subVectors(ankle, hip);
    const reach = axis.length();
    axis.normalize();
    // The shoulder glides along the barrel as the foot travels past it.
    // Leave a small amount of flex at full extension to avoid a knee flip.
    const length = Math.max(Math.abs(upper - lower) + m * 0.01, Math.min(reach, upper + lower - m * 0.003));
    hip.addScaledVector(axis, reach - length);
    bend.set(Math.sin(frame.yaw), 0, Math.cos(frame.yaw));
    bend.addScaledVector(axis, -axis.dot(bend)).normalize();
    const along = (upper * upper - lower * lower + length * length) / (2 * length);
    const height = Math.sqrt(Math.max(0, upper * upper - along * along));
    knee.copy(hip).addScaledVector(axis, along).addScaledVector(bend, index < 2 ? height : -height);
    placeSegment(frame, index * 3, leg.hip, hip, knee, leg.upperBind);
    placeSegment(frame, index * 3 + 1, leg.knee, knee, ankle, leg.lowerBind);
}

function writeSeat(frame, phase, bank, pitch) {
    if (!frame.saddle) pose.identity();
    else {
        const { trot, gallop, blend } = frame.gait;
        // Counter the horse's pitch about the seat. At a trot the rider
        // rises on alternate beats. A gallop holds the torso farther forward.
        const rise = (0.5 - 0.5 * Math.cos(phase - 0.55)) * trot * (1 - gallop) * 0.064 * m * blend;
        const lean = (0.065 + 0.20 * gallop + 0.045 * Math.sin(phase)) * blend - pitch * 0.63;
        const { x, y, z } = frame.rig.scale;
        pose.makeScale(1 / x, 1 / y, 1 / z)
            .multiply(offset.makeRotationFromEuler(euler.set(lean, 0, -bank * 0.55, 'YXZ')))
            .scale(frame.rig.scale);
        pivot.set(0, 0.63, -0.04).applyMatrix4(pose);
        pose.setPosition(-pivot.x, 0.63 + rise / y - pivot.y, -0.04 - pivot.z);
    }
    writeMountBone(frame.mount, frame.slot, RIDER_SPINE, pose);
}

export function writeMountedPose(bucket, sim, unit, slot, x, z, elevation, yaw, phase, speed, pitch, bank, time, surface) {
    const mount = bucket.mount;
    const uid = sim.unitUid?.[unit] ?? unit;
    let frame = mount.tracks.get(unit);
    if (!frame || frame.uid !== uid || frame.sim !== sim) {
        frame = { uid, sim, mount, rig: mount.rig, feet: Array.from({ length: 4 }, createHoofTrack),
            saddle: bucket.rigProfileId === 'cavalry_mount', rotation: new Quaternion() };
        mount.tracks.set(unit, frame);
    }
    const dt = time - frame.time;
    const turn = angleDiff(frame.yaw ?? yaw, yaw);
    const reset = !(dt >= 0 && dt <= 0.24) || Math.abs(turn) > 0.45 || Math.hypot(x - frame.x, z - frame.z) > 2.6 * m;
    const turnRate = reset ? 0 : dt > 1e-6 ? turn / dt : frame.turnRate;
    const gait = mountedRhythm(phase, speed, turnRate);
    Object.assign(frame, { slot, x, z, elevation, yaw, time, surface, reset, dt: reset ? 0 : dt, turnRate, gait });
    root.fromArray(bucket.hullMesh.instanceMatrix.array, slot * 16);
    inverse.copy(root).invert();
    frame.rotation.setFromAxisAngle(up.set(0, 1, 0), yaw);
    facing.copy(frame.rotation).invert();
    for (let n = 0; n < 4; n++) {
        const leg = frame.rig.legs[n];
        hip.copy(leg.hip).applyMatrix4(root);
        frame.hipX = hip.x;
        frame.hipZ = hip.z;
        const foot = advanceHoof(frame.feet[n], frame, leg.socket, n);
        placeSole(frame, foot, leg);
        writeMountBone(mount, slot, n * 3 + 2, pose.premultiply(inverse));
        solveChain(frame, leg, n);
    }
    writeSeat(frame, phase, bank, pitch);
    if (frame.rig.reins?.hand) writeMountedReins(bucket, slot, time);
}
