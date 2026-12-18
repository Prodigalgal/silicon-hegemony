import { Euler, Vector3 } from 'three';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS as LIMB } from './rigConstants.js';
import { applyInfantryWeaponShoulder, getInfantryWeaponElbow, INFANTRY_WEAPON_GLSL } from './infantryWeaponJoints.js';
import { CONTACT_JOINTS_GLSL, sampleContactArm } from './contactJoints.js';

const armLimbs = new Set([LIMB.LEFT_ARM, LIMB.RIGHT_ARM, LIMB.SHIELD_ARM, LIMB.BOW_DRAW_ARM,
    LIMB.ZOMBIE_ARM_L, LIMB.ZOMBIE_ARM_R]);

function armPoint(part, offset) {
    return new Vector3(0, offset, 0).applyEuler(new Euler(part.rx ?? 0, part.ry ?? 0, part.rz ?? 0))
        .add(new Vector3(part.x, part.y, part.z ?? 0));
}

export function articulateBipedParts(parts) {
    const arms = new Map();
    for (const layer of Object.values(parts)) {
        for (const part of layer) {
            if (!part.pivot || part.type || !armLimbs.has(part.limb) || part.h < 0.17 || part.w > 0.19 || part.d > 0.19) continue;
            const key = part.pivot.join(',');
            if ((arms.get(key)?.part.h ?? 0) >= part.h) continue;
            const shoulder = new Vector3(...part.pivot);
            const direction = armPoint(part, part.h * 0.5).distanceToSquared(shoulder)
                < armPoint(part, -part.h * 0.5).distanceToSquared(shoulder) ? -1 : 1;
            const elbow = armPoint(part, 0);
            arms.set(key, { part, direction, elbow, wrist: armPoint(part, part.h * 0.50 * direction) });
        }
    }
    return Object.fromEntries(Object.entries(parts).map(([name, layer]) => [name, layer.flatMap((part) => {
        const arm = armLimbs.has(part.limb) && part.pivot && arms.get(part.pivot.join(','));
        if (!arm) return [part];
        const { elbow, direction, wrist } = arm;
        if (arm.part === part) {
            const [ux, uy, uz] = armPoint(part, -part.h * 0.24 * direction);
            const [fx, fy, fz] = armPoint(part, part.h * 0.24 * direction);
            return [
                { ...part, x: ux, y: uy, z: uz, h: part.h * 0.52 },
                { ...part, x: fx, y: fy, z: fz, h: part.h * 0.52, w: part.w * 0.94,
                    joint: [...elbow, 1], handAnchor: wrist.toArray() },
            ];
        }
        const grip = new Vector3(part.x ?? 0, part.y ?? 0, part.z ?? 0);
        const forearm = grip.clone().sub(elbow).dot(wrist.clone().sub(elbow));
        // Keep shoulder pads and shoulder-mounted equipment on their original joint.
        return [forearm > 0 ? { ...part, joint: [...elbow, 3] } : part];
    })]));
}

export function refineBipedPose(limb, mode, act, move, phase, elevation, pose) {
    const left = limb < 3.5 || limb === LIMB.SHIELD_ARM || limb === LIMB.ZOMBIE_ARM_L ? 1 : -1;
    const cycle = Math.sin(act * Math.PI * 2);
    const pulse = Math.sin(act * Math.PI);
    if (limb <= LIMB.RIGHT_LEG && mode === MODE.RIDING_BACK) {
        const sit = Math.min(1, act / 0.45), lift = Math.max(0, (act - 0.45) / 0.55);
        pose.rx = -0.06 - 1.75 * sit + 0.45 * lift;
        pose.ry = -left * 0.32 * sit;
        pose.rz = -left * (0.06 + 0.18 * sit);
        pose.kneeRx = 0.11 + 0.29 * sit + 0.91 * lift;
    } else if (limb <= LIMB.RIGHT_LEG && mode === MODE.PATIENT_PRONE) {
        pose.rx = -0.06;
        pose.rz = -left * 0.06;
        pose.kneeRx = 0.11;
    } else if (limb <= LIMB.RIGHT_LEG && mode === MODE.CLIMB_STEP) {
        const step = (0.5 + 0.5 * Math.sin(act * Math.PI * 3 + left * Math.PI / 2)) * (0.50 + pulse * 0.5);
        pose.rx = -0.90 * step;
        pose.kneeRx = 1.48 * step;
    } else if (limb <= LIMB.RIGHT_LEG && mode === MODE.MEDIC_TREAT) {
        const a = Math.min(1, Math.max(0, act / 0.35));
        const lower = a * a * (3 - 2 * a);
        pose.rx = (left > 0 ? -0.73 : 0.16) * lower;
        pose.kneeRx = (left > 0 ? 1.21 : 0.85) * lower;
    } else if (limb === LIMB.HEAD) {
        if (mode >= MODE.CARE_GUARD_LEFT && mode <= MODE.CARE_GUARD_BODY) {
            pose.rx += 0.23 * act;
            pose.ry *= 0.28;
        } else if (mode === MODE.PATIENT_PRONE) {
            pose.rx = 0.07 + 0.15 * act;
            pose.ry *= 0.16;
        } else if (mode === MODE.CREW_OBSERVE || mode === MODE.READY_WEAPON || mode === MODE.GUN_RECOIL
            || (mode >= MODE.JAVELIN_RELEASE && mode <= MODE.SHIELDED_FIRE)) {
            pose.rx = -elevation * 0.52;
            pose.ry = mode === MODE.CREW_OBSERVE ? cycle * 0.34 : pose.ry * 0.24;
        } else if (mode === MODE.CREW_LOAD || mode === MODE.RELOAD_WEAPON || mode === MODE.PLACE_BEAM) {
            pose.rx += 0.13 + pulse * 0.19;
        }
    } else if (armLimbs.has(limb) && limb !== LIMB.ZOMBIE_ARM_L && limb !== LIMB.ZOMBIE_ARM_R) {
        if (mode === MODE.REST) {
            pose.rx = -0.16 + 0.065 * left;
            pose.ry = left * 0.27;
            pose.rz = -left * (0.08 + 0.03 * act);
        } else if (mode === MODE.CLIMB_STEP) {
            pose.rx = -1.38 - 0.56 * Math.sin(act * Math.PI * 3 + left * 1.15);
            pose.ry = left * 0.15;
        } else if (mode === MODE.CREW_CRANK) {
            pose.rx = -0.87 + left * cycle * 0.24;
            pose.ry = left * (0.20 + 0.16 * Math.cos(act * Math.PI * 2));
            pose.rz = -left * 0.11;
        } else if (mode === MODE.CREW_LOAD || mode === MODE.PLACE_BEAM) {
            pose.rx = -0.44 - pulse * (mode === MODE.PLACE_BEAM ? 1.46 : 0.86);
            pose.ry = left * 0.24;
        } else if (mode === MODE.CREW_OBSERVE) {
            pose.rx = -0.95 - 0.35 * pulse;
            pose.ry = left * 0.18;
        } else if (mode === MODE.CREW_PUSH) {
            pose.rx = -1.15 - Math.sin(phase) * 0.08;
            pose.ry = left * 0.11;
        } else if (mode === MODE.OPERATE_LEVER || mode === MODE.ASSEMBLE) {
            pose.rx = -0.58 - (left < 0 ? 0.64 * pulse : 0.18 * pulse);
            pose.ry = left * 0.24;
        } else if (mode === MODE.READY_WEAPON) {
            pose.rx = -0.40 - elevation * 0.58 + Math.sin(phase) * 0.06 * move;
            pose.ry = left * 0.16;
        } else if (mode === MODE.RELOAD_WEAPON) {
            pose.rx = -0.34 - (left > 0 ? 0.42 * pulse : 0.08 * cycle);
            pose.ry = left * (0.12 + pulse * 0.26);
        } else if (mode === MODE.MEDIC_SMOKE) {
            pose.rx = -0.72 - pulse * (left > 0 ? 0.21 : 0.55);
            pose.ry = left * (0.18 + cycle * 0.08);
        }
        sampleContactArm(mode, left > 0, act, pose);
        applyInfantryWeaponShoulder(mode, left > 0, act, elevation, pose);
    }
    return pose;
}

export function evaluateBipedJoint(position, pivot, joint, mode, act, phase, move, kneeRx, limb, wristRatio = 0) {
    const [x, y, z, kind] = joint;
    const p = new Vector3(...position);
    const center = new Vector3(x, y, z);
    const xAxis = new Vector3(1, 0, 0);
    const turn = (anchor, radians) => p.sub(anchor).applyAxisAngle(xAxis, radians).add(anchor);
    let bend = -0.13 - move * (0.16 + 0.22 * Math.max(0, Math.sin(phase)));
    if (kind === 4) return turn(center, -kneeRx * 0.52 + Math.sin(phase) * 0.12 * move).toArray();
    if (kind === 2 && limb <= LIMB.RIGHT_LEG) return [...position];
    if (kind === 2) return turn(center, -kneeRx * 0.52 + Math.sin(phase) * 0.12 * move).toArray();
    const pulse = Math.sin(act * Math.PI);
    if (mode === MODE.CREW_OBSERVE) bend = -0.91;
    else if (mode === MODE.SALUTE && limb === LIMB.RIGHT_ARM) bend = -0.13 - 0.78 * act;
    else if (mode === MODE.SOCIETY_TALK && limb === LIMB.RIGHT_ARM) bend = -0.18 - 0.82 * act;
    else if (mode === MODE.REST) bend = limb === LIMB.LEFT_ARM ? -0.37 : -0.24;
    else if (mode === MODE.CREW_LOAD || mode === MODE.RELOAD_WEAPON || mode === MODE.CLIMB_STEP) bend = -0.27 - pulse * 0.58;
    else if (mode === MODE.CREW_CRANK || mode === MODE.GUN_RECOIL || mode === MODE.READY_WEAPON) bend = -0.31 + 0.10 * pulse;
    else if (mode === MODE.OPEN_DOOR || mode === MODE.OPERATE_LEVER) bend = -0.30 - 0.40 * pulse;
    else if (mode === MODE.MEDIC_SMOKE) bend = -0.86 + 0.37 * pulse;
    bend = sampleContactArm(mode, limb === LIMB.LEFT_ARM || limb === LIMB.SHIELD_ARM, act) ?? bend;
    bend = getInfantryWeaponElbow(mode, limb === LIMB.LEFT_ARM || limb === LIMB.SHIELD_ARM, act, bend);
    if (kind === 3) {
        const wrist = center.clone().sub(new Vector3(...pivot)).multiplyScalar(wristRatio > 0 ? wristRatio : 0.88).add(center);
        const grip = (mode === MODE.OPEN_DOOR || mode === MODE.CREW_CRANK) ? 0.21 * Math.sin(act * Math.PI * 2) : 0;
        turn(wrist, 0.12 * pulse + grip);
    }
    return turn(center, bend).toArray();
}

export const BIPED_JOINT_GLSL = /* glsl */ `
${INFANTRY_WEAPON_GLSL}
${CONTACT_JOINTS_GLSL}
void refineBipedPose(float limb, float mode, float act, float move, float phase,
    inout float rx, inout float ry, inout float rz, inout float kneeRx) {
    float left = limb < 3.5 || limb == ${LIMB.SHIELD_ARM}.0 || limb == ${LIMB.ZOMBIE_ARM_L}.0 ? 1.0 : -1.0;
    float cycle = sin(act * 6.2831853);
    float pulse = sin(act * 3.14159265);
    if (limb <= 2.0 && mode == ${MODE.RIDING_BACK}.0) {
        float sit = min(1.0, act / 0.45);
        float lift = max(0.0, (act - 0.45) / 0.55);
        rx = -0.06 - 1.75 * sit + 0.45 * lift;
        ry = -left * 0.32 * sit;
        rz = -left * (0.06 + 0.18 * sit);
        kneeRx = 0.11 + 0.29 * sit + 0.91 * lift;
    } else if (limb <= 2.0 && mode == ${MODE.PATIENT_PRONE}.0) {
        rx = -0.06;
        rz = -left * 0.06;
        kneeRx = 0.11;
    } else if (limb <= 2.0 && mode == ${MODE.CLIMB_STEP}.0) {
        float step = (0.5 + 0.5 * sin(act * 9.424778 + left * 1.5707963)) * (0.50 + pulse * 0.5);
        rx = -0.90 * step;
        kneeRx = 1.48 * step;
    } else if (limb <= 2.0 && mode == ${MODE.MEDIC_TREAT}.0) {
        float lower = smoothstep(0.0, 0.35, act);
        rx = (left > 0.0 ? -0.73 : 0.16) * lower;
        kneeRx = (left > 0.0 ? 1.21 : 0.85) * lower;
    } else if (limb == ${LIMB.HEAD}.0) {
        if (mode >= ${MODE.CARE_GUARD_LEFT}.0 && mode <= ${MODE.CARE_GUARD_BODY}.0) {
            rx += 0.23 * act;
            ry *= 0.28;
        } else if (mode == ${MODE.PATIENT_PRONE}.0) {
            rx = 0.07 + 0.15 * act;
            ry *= 0.16;
        } else if (mode == ${MODE.CREW_OBSERVE}.0 || mode == ${MODE.READY_WEAPON}.0 || mode == ${MODE.GUN_RECOIL}.0
            || (mode >= ${MODE.JAVELIN_RELEASE}.0 && mode <= ${MODE.SHIELDED_FIRE}.0)) {
            rx = -aRigState.y * 0.52;
            ry = mode == ${MODE.CREW_OBSERVE}.0 ? cycle * 0.34 : ry * 0.24;
        } else if (mode == ${MODE.CREW_LOAD}.0 || mode == ${MODE.RELOAD_WEAPON}.0 || mode == ${MODE.PLACE_BEAM}.0) {
            rx += 0.13 + pulse * 0.19;
        }
    } else if (limb == ${LIMB.LEFT_ARM}.0 || limb == ${LIMB.RIGHT_ARM}.0 || limb == ${LIMB.SHIELD_ARM}.0 || limb == ${LIMB.BOW_DRAW_ARM}.0) {
        if (mode == ${MODE.REST}.0) {
            rx = -0.16 + 0.065 * left;
            ry = left * 0.27;
            rz = -left * (0.08 + 0.03 * act);
        } else if (mode == ${MODE.CLIMB_STEP}.0) {
            rx = -1.38 - 0.56 * sin(act * 9.424778 + left * 1.15);
            ry = left * 0.15;
        } else if (mode == ${MODE.CREW_CRANK}.0) {
            rx = -0.87 + left * cycle * 0.24;
            ry = left * (0.20 + 0.16 * cos(act * 6.2831853));
            rz = -left * 0.11;
        } else if (mode == ${MODE.CREW_LOAD}.0 || mode == ${MODE.PLACE_BEAM}.0) {
            rx = -0.44 - pulse * (mode == ${MODE.PLACE_BEAM}.0 ? 1.46 : 0.86);
            ry = left * 0.24;
        } else if (mode == ${MODE.CREW_OBSERVE}.0) {
            rx = -0.95 - 0.35 * pulse;
            ry = left * 0.18;
        } else if (mode == ${MODE.CREW_PUSH}.0) {
            rx = -1.15 - sin(phase) * 0.08;
            ry = left * 0.11;
        } else if (mode == ${MODE.OPERATE_LEVER}.0 || mode == ${MODE.ASSEMBLE}.0) {
            rx = -0.58 - (left < 0.0 ? 0.64 * pulse : 0.18 * pulse);
            ry = left * 0.24;
        } else if (mode == ${MODE.READY_WEAPON}.0) {
            rx = -0.40 - aRigState.y * 0.58 + sin(phase) * 0.06 * move;
            ry = left * 0.16;
        } else if (mode == ${MODE.RELOAD_WEAPON}.0) {
            rx = -0.34 - (left > 0.0 ? 0.42 * pulse : 0.08 * cycle);
            ry = left * (0.12 + pulse * 0.26);
        } else if (mode == ${MODE.MEDIC_SMOKE}.0) {
            rx = -0.72 - pulse * (left > 0.0 ? 0.21 : 0.55);
            ry = left * (0.18 + cycle * 0.08);
        }
        vec4 angles;
        if (contactArm(mode, left > 0.0, act, angles)) {
            rx = angles.x;
            ry = angles.y;
            rz = angles.z;
        } else if (infantryWeaponAngles(mode, left > 0.0, act, angles)) {
            rx = angles.x - aRigState.y * 0.36;
            ry = angles.y;
            rz = angles.z;
        }
    }
}

void moveBipedJoint(inout vec3 p, inout vec3 n, float mode, float act, float phase, float kneeRx, float limb) {
    float kind = aLimbJoint.w;
    if (kind < 0.5) return;
    float bend = -0.13 - aAnimState.y * (0.16 + 0.22 * max(0.0, sin(phase)));
    if (kind == 2.0 && limb <= ${LIMB.RIGHT_LEG}.0) return;
    if (kind == 2.0 || kind == 4.0) {
        bend = -kneeRx * 0.52 + sin(phase) * 0.12 * aAnimState.y;
    } else {
        float pulse = sin(act * 3.14159265);
        if (mode == ${MODE.CREW_OBSERVE}.0) bend = -0.91;
        else if (mode == ${MODE.SALUTE}.0 && limb == ${LIMB.RIGHT_ARM}.0) bend = -0.13 - 0.78 * act;
        else if (mode == ${MODE.SOCIETY_TALK}.0 && limb == ${LIMB.RIGHT_ARM}.0) bend = -0.18 - 0.82 * act;
        else if (mode == ${MODE.REST}.0) bend = limb == ${LIMB.LEFT_ARM}.0 ? -0.37 : -0.24;
        else if (mode == ${MODE.CREW_LOAD}.0 || mode == ${MODE.RELOAD_WEAPON}.0 || mode == ${MODE.CLIMB_STEP}.0) bend = -0.27 - pulse * 0.58;
        else if (mode == ${MODE.CREW_CRANK}.0 || mode == ${MODE.GUN_RECOIL}.0 || mode == ${MODE.READY_WEAPON}.0) bend = -0.31 + 0.10 * pulse;
        else if (mode == ${MODE.OPEN_DOOR}.0 || mode == ${MODE.OPERATE_LEVER}.0) bend = -0.30 - 0.40 * pulse;
        else if (mode == ${MODE.MEDIC_SMOKE}.0) bend = -0.86 + 0.37 * pulse;
        vec4 angles;
        bool left = limb == ${LIMB.LEFT_ARM}.0 || limb == ${LIMB.SHIELD_ARM}.0;
        if (contactArm(mode, left, act, angles)) bend = angles.w;
        else if (infantryWeaponAngles(mode, left, act, angles)) bend = angles.w;
        if (kind == 3.0) {
            float wristRatio = aRigState.x > 0.0 ? aRigState.x : 0.88;
            vec3 wrist = aLimbJoint.xyz + (aLimbJoint.xyz - aLimbPivot) * wristRatio;
            float grip = 0.12 * pulse;
            if (mode == ${MODE.OPEN_DOOR}.0 || mode == ${MODE.CREW_CRANK}.0) grip += 0.21 * sin(act * 6.2831853);
            p = wrist + voxelRotX(p - wrist, grip);
            n = voxelRotX(n, grip);
        }
    }
    p = aLimbJoint.xyz + voxelRotX(p - aLimbJoint.xyz, bend);
    n = voxelRotX(n, bend);
}
`;
