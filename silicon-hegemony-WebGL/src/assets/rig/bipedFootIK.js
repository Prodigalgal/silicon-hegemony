import { LEG_JOINT } from './bipedAnatomy.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function solveBipedFoot(upper, lower, x, y, z, out) {
    const roll = clamp(Math.atan2(x, Math.max(1e-5, -y)), -0.58, 0.58);
    const down = Math.max(0.001, Math.cos(roll) * -y + Math.sin(roll) * x);
    const distance = clamp(Math.hypot(down, z), Math.abs(upper - lower) + 0.0003, upper + lower - 0.00008);
    const fromVertical = Math.atan2(-z, down);
    const triangle = Math.acos(clamp((upper * upper + distance * distance - lower * lower) / (2 * upper * distance), -1, 1));
    const flex = Math.PI - Math.acos(clamp((upper * upper + lower * lower - distance * distance) / (2 * upper * lower), -1, 1));
    out[0] = fromVertical - triangle;
    out[1] = flex;
    out[2] = roll;
    return out;
}

function rotateX(point, angle) {
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const y = point[1], z = point[2];
    point[1] = cos * y - sin * z;
    point[2] = sin * y + cos * z;
}

function rotateZ(point, angle) {
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const x = point[0], y = point[1];
    point[0] = cos * x - sin * y;
    point[1] = sin * x + cos * y;
}

export function evaluatePlantedLeg(position, pivot, joint, kneeDrop, angles, bootRoll, scales) {
    const [hipPitch, flex, hipRoll, bootPitch] = angles;
    const hip = pivot.map((value, axis) => value * scales[axis]);
    const point = position.map((value, axis) => value * scales[axis]);
    const kneeY = hip[1] - kneeDrop * scales[1];
    const boot = joint[3] === LEG_JOINT.BOOT;
    const foot = boot ? joint.slice(0, 3).map((value, axis) => value * scales[axis]) : null;
    const leg = foot ? [...foot] : point;
    if (kneeDrop > 0) {
        leg[0] -= hip[0]; leg[1] -= kneeY; leg[2] -= hip[2];
        rotateX(leg, flex);
        leg[0] += hip[0]; leg[1] += kneeY; leg[2] += hip[2];
    }
    for (let axis = 0; axis < 3; axis += 1) leg[axis] -= hip[axis];
    rotateX(leg, hipPitch);
    rotateZ(leg, hipRoll);
    for (let axis = 0; axis < 3; axis += 1) leg[axis] += hip[axis];
    if (foot) {
        for (let axis = 0; axis < 3; axis += 1) point[axis] -= foot[axis];
        rotateX(point, bootPitch);
        rotateZ(point, bootRoll);
        for (let axis = 0; axis < 3; axis += 1) leg[axis] += point[axis];
    }
    return leg.map((value, axis) => value / scales[axis]);
}

export const BIPED_FOOT_GLSL = /* glsl */ `
#ifdef VOXEL_BIPED_FEET
attribute vec4 aLeftFoot;
attribute vec4 aRightFoot;

vec3 plantedLegPoint(vec3 point, vec3 hip, float kneeY, vec3 angle, bool belowKnee) {
    if (belowKnee) {
        vec3 knee = vec3(hip.x, kneeY, hip.z);
        point = knee + voxelRotX(point - knee, angle.y);
    }
    return hip + voxelRotZ(voxelRotX(point - hip, angle.x), angle.z);
}

void applyPlantedLeg(inout vec3 p, inout vec3 n, bool left) {
    vec4 angles = left ? aLeftFoot : aRightFoot;
    vec3 scale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vec3 hip = aLimbPivot * scale;
    float kneeY = hip.y - aLimbMeta.w * scale.y;
    bool belowKnee = aLimbMeta.w > 0.0;
    vec3 localNormal = n / scale;
    if (aLimbJoint.w == ${LEG_JOINT.BOOT}.0) {
        float bootRoll = left ? aRigState.z : aRigState.w;
        vec3 ankle = aLimbJoint.xyz * scale;
        vec3 contact = plantedLegPoint(ankle, hip, kneeY, angles.xyz, true);
        p = (contact + voxelRotZ(voxelRotX(p * scale - ankle, angles.w), bootRoll)) / scale;
        n = normalize(voxelRotZ(voxelRotX(localNormal, angles.w), bootRoll) * scale);
    } else {
        p = plantedLegPoint(p * scale, hip, kneeY, angles.xyz, belowKnee) / scale;
        if (belowKnee) localNormal = voxelRotX(localNormal, angles.y);
        n = normalize(voxelRotZ(voxelRotX(localNormal, angles.x), angles.z) * scale);
    }
}
#endif
`;
