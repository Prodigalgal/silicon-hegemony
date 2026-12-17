import { Vector3 } from 'three';
import { LIMB_IDS } from './rigConstants.js';
import { TRACK_LOOP_GLSL, trackLoopPose } from './trackLoop.js';

const xAxis = new Vector3(1, 0, 0);
const yAxis = new Vector3(0, 1, 0);
const zAxis = new Vector3(0, 0, 1);

export function turretJoint(pivot, traverse = 1) {
    return { limb: LIMB_IDS.TURRET, pivot, amp: traverse };
}

// The barrel first rotates and recoils at its trunnions, then follows the turret.
export function barrelJoint(turretPivot, trunnion, builtElevation = 0, recoilTravel = 0.09, traverse = 1, spin = 0) {
    return { limb: spin > 0 ? LIMB_IDS.ROTARY_BARREL : LIMB_IDS.BARREL, pivot: turretPivot, joint: [...trunnion, traverse],
        amp: recoilTravel, phaseOff: builtElevation, kneeDrop: spin };
}

export function accessJoint(pivot, swing, { axis = 'y', turret = null, traverse = 1 } = {}) {
    return { limb: axis === 'x' ? LIMB_IDS.ACCESS_X : LIMB_IDS.ACCESS_Y, pivot,
        amp: swing, joint: turret ? [...turret, traverse] : undefined };
}

export function radarJoint(pivot, rate = 1.6) {
    return { limb: LIMB_IDS.RADAR, pivot, amp: rate };
}

export function roadWheelJoint(pivot, radius, steer = false, trackX = 0) {
    return { limb: LIMB_IDS.ROAD_WHEEL, pivot, amp: radius, phaseOff: Number(steer), kneeDrop: trackX };
}

// Negative bearing selects the twin roll offsets of the horse cart. Its wheels
// have no steering joint and the fourth rig component still operates the gate.
export function cartWheelJoint(pivot, radius) {
    return { ...roadWheelJoint(pivot, radius), joint: [0, 0, 0, -1] };
}

export function sideCabinDoor(x, y, z, height, length) {
    const joint = accessJoint([x, y, z + length * 0.5], 1.35);
    return [
        { x, y, z, w: 0.020, h: height, d: length, ...joint, decorative: true },
        { x: x - 0.014, y: y + height * 0.16, z: z - length * 0.31,
            w: 0.022, h: 0.024, d: length * 0.26, ...joint, decorative: true },
    ];
}

export function evaluateVehicleJoint(position, pivotArray, meta, jointArray, rig, controls, time, scales = [1, 1, 1], axleA = null, axleB = null) {
    const [limb, setting, setting2, spin] = meta;
    const [yaw, elevation, travel, access] = rig;
    const [steering, recoil] = controls;
    const pivot = new Vector3(...pivotArray);
    const joint = new Vector3(jointArray[0], jointArray[1], jointArray[2]);
    const p = new Vector3(...position);
    const turn = (center, axis, angle) => p.sub(center).applyAxisAngle(axis, angle).add(center);
    if (limb === LIMB_IDS.TURRET) {
        turn(pivot, yAxis, yaw * setting);
    } else if (limb === LIMB_IDS.BARREL || limb === LIMB_IDS.ROTARY_BARREL) {
        p.sub(joint).applyAxisAngle(xAxis, setting2);
        if (spin > 0 && recoil > 0.01) p.applyAxisAngle(zAxis, time * spin);
        p.z -= setting * recoil * recoil;
        p.applyAxisAngle(xAxis, -elevation).add(joint);
        turn(pivot, yAxis, yaw * jointArray[3]);
    } else if (limb === LIMB_IDS.ACCESS_X || limb === LIMB_IDS.ACCESS_Y) {
        const eased = access * access * (3 - 2 * access);
        const size = new Vector3(...scales);
        p.multiply(size);
        turn(pivot.multiply(size), limb === LIMB_IDS.ACCESS_X ? xAxis : yAxis, setting * eased);
        if (jointArray[3] > 0) turn(joint.multiply(size), yAxis, yaw * jointArray[3]);
        p.divide(size);
    } else if (limb === LIMB_IDS.RADAR) {
        turn(pivot, yAxis, time * setting);
    } else if (limb === LIMB_IDS.ROAD_WHEEL) {
        const arc = spin !== 0 || jointArray[3] < 0 ? spin * steering : pivot.x * (controls[2] ?? 0);
        const roll = (travel - arc * scales[0]) / (setting * scales[1])
            + (jointArray[3] < 0 ? rig[pivot.x < 0 ? 0 : 1] : 0);
        const steer = setting2 * Math.atan2(steering * jointArray[3] * scales[2], Math.max(0.1, 1 - steering * pivot.x * scales[0]));
        // The tyre is authored round in YZ. Both radial axes use its fitted height.
        p.sub(pivot).multiply(new Vector3(scales[0], scales[1], scales[1]))
            .applyAxisAngle(xAxis, roll).applyAxisAngle(yAxis, steer).divide(new Vector3(...scales)).add(pivot);
        const channel = jointArray[0] - 1;
        if (channel >= 0 && channel < 8) p.y += (channel < 4 ? axleA : axleB)?.[channel % 4] ?? 0;
    } else if (limb === LIMB_IDS.TRACK_LINK) {
        const shifted = setting2 + (travel - spin * scales[0] * steering) / scales[2];
        const [y, z, angle] = trackLoopPose(shifted, setting, joint.x, joint.y, joint.z);
        p.sub(pivot).applyAxisAngle(xAxis, angle - jointArray[3]).add(new Vector3(pivot.x, y, z));
    }
    return p.toArray();
}

export const VEHICLE_JOINT_GLSL = /* glsl */ `
${TRACK_LOOP_GLSL}

#ifdef VOXEL_AXLES
attribute vec4 aLeftFoot;
attribute vec4 aRightFoot;
#endif

vec3 vehicleInstanceScale() {
    #ifdef USE_INSTANCING
        return max(vec3(1e-5), vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));
    #else
        return vec3(1.0);
    #endif
}

void articulateVehicle(inout vec3 p, inout vec3 n) {
    int limb = int(aLimbMeta.x);
    float setting = aLimbMeta.y;
    float yaw = aRigState.x;
    vec3 pivot = aLimbPivot;
    vec3 joint = aLimbJoint.xyz;
    float bearing = aLimbJoint.w;

    if (limb == ${LIMB_IDS.TURRET}) {
        p = pivot + voxelRotY(p - pivot, yaw * setting);
        n = voxelRotY(n, yaw * setting);
    } else if (limb == ${LIMB_IDS.BARREL} || limb == ${LIMB_IDS.ROTARY_BARREL}) {
        float builtElevation = aLimbMeta.z;
        float recoil = setting * aRigControls.y * aRigControls.y;
        vec3 slide = voxelRotX(vec3(0.0, 0.0, recoil), -aRigState.y);
        vec3 barrel = voxelRotX(p - joint, builtElevation);
        n = voxelRotX(n, builtElevation);
        if (aLimbMeta.w > 0.0 && aRigControls.y > 0.01) {
            float spin = uLimbTime * aLimbMeta.w;
            barrel = voxelRotZ(barrel, spin);
            n = voxelRotZ(n, spin);
        }
        p = joint + voxelRotX(barrel, -aRigState.y) - slide;
        n = voxelRotX(n, -aRigState.y);
        p = pivot + voxelRotY(p - pivot, yaw * bearing);
        n = voxelRotY(n, yaw * bearing);
    } else if (limb == ${LIMB_IDS.ACCESS_Y} || limb == ${LIMB_IDS.ACCESS_X}) {
        float swing = setting * smoothstep(0.0, 1.0, aRigState.w);
        vec3 scales = vehicleInstanceScale();
        vec3 relative = (p - pivot) * scales;
        n /= scales;
        relative = limb == ${LIMB_IDS.ACCESS_X} ? voxelRotX(relative, swing) : voxelRotY(relative, swing);
        n = limb == ${LIMB_IDS.ACCESS_X} ? voxelRotX(n, swing) : voxelRotY(n, swing);
        p = pivot * scales + relative;
        if (bearing > 0.0) {
            p = joint * scales + voxelRotY(p - joint * scales, yaw * bearing);
            n = voxelRotY(n, yaw * bearing);
        }
        p /= scales;
        n *= scales;
    } else if (limb == ${LIMB_IDS.RADAR}) {
        float scan = uLimbTime * setting;
        p = pivot + voxelRotY(p - pivot, scan);
        n = voxelRotY(n, scan);
    } else if (limb == ${LIMB_IDS.ROAD_WHEEL}) {
        vec3 scales = vehicleInstanceScale();
        float steering = aRigControls.x;
        float arc = aLimbMeta.w != 0.0 || bearing < 0.0 ? aLimbMeta.w * steering : pivot.x * aRigControls.z;
        float roll = (aRigState.z - arc * scales.x) / (setting * scales.y);
        if (bearing < 0.0) roll += pivot.x < 0.0 ? aRigState.x : aRigState.y;
        float steer = aLimbMeta.z * atan(steering * bearing * scales.z, max(0.1, 1.0 - steering * pivot.x * scales.x));
        p = pivot + voxelRotY(voxelRotX((p - pivot) * scales.xyy, roll), steer) / scales;
        n = voxelRotY(voxelRotX(n / scales.xyy, roll), steer) * scales;
#ifdef VOXEL_AXLES
        int channel = int(joint.x) - 1;
        if (channel >= 0 && channel < 8) p.y += channel < 4 ? aLeftFoot[channel] : aRightFoot[channel - 4];
#endif
    } else if (limb == ${LIMB_IDS.TRACK_LINK}) {
        vec3 scales = vehicleInstanceScale();
        float travel = aRigState.z - aLimbMeta.w * scales.x * aRigControls.x;
        vec3 plate = trackLoopPose(aLimbMeta.z + travel / scales.z, setting, joint.x, joint.y, joint.z);
        float rotation = plate.z - bearing;
        p = vec3(pivot.x, plate.x, plate.y) + voxelRotX(p - pivot, rotation);
        n = voxelRotX(n, rotation);
    }
}
`;
