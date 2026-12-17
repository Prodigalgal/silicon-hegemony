import { LIMB_IDS as L } from './rigConstants.js';
import { ACTION_EQUIPMENT as TAG } from './actionEquipment.js';

// Two arm angle vectors followed by two independent wrist frames.
// All CPU readers and GPU texture lookups use this exact row layout.
export const REACH_ROW = 16;

// Solve in bind space. The inverse instance transform includes width, height, trunk lean and yaw.
// The hand anchor can be slightly in front of the elbow at rest, so keep that bias in the bend.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function solveArmReach(hand, target, palette, offset) {
    const { pivot, joint, point } = hand;
    const upper = pivot[1] - joint[1];
    const drop = joint[1] - point[1], forward = point[2] - joint[2];
    const lower = Math.hypot(drop, forward);
    if (upper <= 0 || lower <= 0) return Infinity;
    const x = target.x - pivot[0], y = target.y - pivot[1], z = target.z - pivot[2];
    const distance = Math.hypot(x, y, z);
    const reach = clamp(distance, Math.abs(upper - lower) + 0.004, upper + lower - 0.0001);
    const flex = Math.acos(clamp((reach * reach - upper * upper - lower * lower) / (2 * upper * lower), -1, 1));
    // Rotate near the sagittal plane. A small lateral angle avoids elbow flips as a hand crosses the torso.
    const armY = upper + lower * Math.cos(flex), armZ = lower * Math.sin(flex);
    const direct = Math.atan2(x, z);
    const slack = Math.asin(Math.min(1, 0.72 * Math.max(0, armY) / Math.max(0.00001, Math.hypot(x, z))));
    const yaw = clamp(Math.atan2(x, Math.max(0.15, z)), direct - slack, direct + slack);
    const lateral = x * Math.cos(yaw) - z * Math.sin(yaw);
    const depth = x * Math.sin(yaw) + z * Math.cos(yaw);
    const roll = Math.asin(clamp(lateral / Math.max(0.0001, armY), -0.98, 0.98));
    palette[offset] = Math.atan2(armZ, armY * Math.cos(roll)) - Math.atan2(depth, -y);
    palette[offset + 1] = yaw;
    palette[offset + 2] = roll;
    palette[offset + 3] = -flex + Math.atan2(forward, drop);
    return Math.abs(reach - distance);
}

export function evaluateReachingArm(pos, pivot, joint, limb, angles, tag = 0) {
    const off = limb === L.LEFT_ARM ? 0 : 4;
    const wrist = off + 8;
    if (joint[3] === 3 && (tag === TAG.PERSONAL || tag === TAG.FIREARM) && angles[wrist + 3] > 0) {
        const origin = [joint[0], angles[wrist + 3], 0.008];
        const grip = evaluateReachingArm(origin, pivot, joint, limb, angles);
        const x = pos[0] - origin[0], y = pos[1] - origin[1], z = pos[2] - origin[2];
        const rx = angles[wrist], ry = angles[wrist + 1], rz = angles[wrist + 2];
        const sx = x * Math.cos(rz) - y * Math.sin(rz), sy = y * Math.cos(rz) + x * Math.sin(rz);
        const f = z * Math.cos(rx) + sy * Math.sin(rx);
        return [grip[0] + sx * Math.cos(ry) + f * Math.sin(ry), grip[1] + sy * Math.cos(rx) - z * Math.sin(rx),
            grip[2] + f * Math.cos(ry) - sx * Math.sin(ry)];
    }
    let [x, y, z] = pos;
    if (joint[3] > 0) {
        const c = Math.cos(angles[off + 3]), s = Math.sin(angles[off + 3]);
        const dy = y - joint[1], dz = z - joint[2];
        y = joint[1] + c * dy - s * dz;
        z = joint[2] + s * dy + c * dz;
    }
    x -= pivot[0]; y -= pivot[1]; z -= pivot[2];
    const rx = angles[off], ry = angles[off + 1], rz = angles[off + 2];
    const x1 = x * Math.cos(rz) - y * Math.sin(rz), y1 = y * Math.cos(rz) + x * Math.sin(rz);
    const y2 = y1 * Math.cos(rx) - z * Math.sin(rx), z2 = z * Math.cos(rx) + y1 * Math.sin(rx);
    return [pivot[0] + x1 * Math.cos(ry) + z2 * Math.sin(ry), pivot[1] + y2, pivot[2] + z2 * Math.cos(ry) - x1 * Math.sin(ry)];
}

// A negative row key also requests independent foot planting.
export const ARM_REACH_GLSL = `
#ifdef VOXEL_ARM_REACH
uniform highp sampler2D uArmReach;
bool applyArmReach(inout vec3 p, inout vec3 n, float limb) {
    float row = abs(aRigControls.y) - 2.0;
    bool left = limb == ${L.LEFT_ARM}.0 || limb == ${L.SHIELD_ARM}.0;
    if (row < 0.0 || (!left && limb != ${L.RIGHT_ARM}.0 && limb != ${L.BOW_DRAW_ARM}.0)) return false;
    vec4 joints = texelFetch(uArmReach, ivec2(left ? 0 : 1, int(row)), 0);
    vec3 relative = vec3(0.0);
    bool prop = aLimbJoint.w == 3.0 && (aLimbMeta.w == ${TAG.PERSONAL}.0 || aLimbMeta.w == ${TAG.FIREARM}.0);
    if (prop) {
        vec4 frame = texelFetch(uArmReach, ivec2(left ? 2 : 3, int(row)), 0);
        prop = frame.w > 0.0;
        if (prop) {
            vec3 origin = vec3(aLimbJoint.x, frame.w, 0.008);
            relative = voxelRotY(voxelRotX(voxelRotZ(p - origin, frame.z), frame.x), frame.y);
            n = voxelRotY(voxelRotX(voxelRotZ(n, frame.z), frame.x), frame.y);
            p = origin;
        }
    }
    if (aLimbJoint.w > 0.5) {
        p = aLimbJoint.xyz + voxelRotX(p - aLimbJoint.xyz, joints.w);
        if (!prop) n = voxelRotX(n, joints.w);
    }
    p = aLimbPivot + voxelRotY(voxelRotX(voxelRotZ(p - aLimbPivot, joints.z), joints.x), joints.y);
    if (prop) p += relative;
    else n = voxelRotY(voxelRotX(voxelRotZ(n, joints.z), joints.x), joints.y);
    return true;
}
#endif`;
