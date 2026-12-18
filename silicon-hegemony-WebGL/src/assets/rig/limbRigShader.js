import { BIPED_JOINT_GLSL } from './bipedJoints.js';
import { ACTION_EQUIPMENT, ACTION_EQUIPMENT_GLSL } from './actionEquipment.js';
import { STOWED_GEAR_GLSL } from './stowedGear.js';
import { BIPED_FOOT_GLSL } from './bipedFootIK.js';
import { RAGDOLL_GLSL } from './ragdollRig.js';
import { ANIM_ACTION_MODES, LIMB_IDS } from './rigConstants.js';
import { DRAFT_LEG_GLSL } from './draftHorse.js';
import { MOUNT_GLSL, RIDER_SPINE, DRAFT_HEAD } from './mountedRig.js';
import { VEHICLE_JOINT_GLSL } from './vehicleJoints.js';
import { ARM_REACH_GLSL } from './armReach.js';

const VOXEL_LIMB_COMMON_GLSL = /* glsl */ `
#include <common>
uniform float uLimbTime;
attribute vec3 aLimbPivot;
attribute vec4 aLimbMeta;
attribute vec4 aAnimState;
attribute vec4 aLimbJoint;
attribute vec4 aRigState;
attribute vec4 aRigControls;

vec3 voxelRotX(vec3 v, float a) {
    float s = sin(a);
    float c = cos(a);
    return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}

vec3 voxelRotY(vec3 v, float a) {
    float s = sin(a);
    float c = cos(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

vec3 voxelRotZ(vec3 v, float a) {
    float s = sin(a);
    float c = cos(a);
    return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}

${VEHICLE_JOINT_GLSL}
${DRAFT_LEG_GLSL}
${MOUNT_GLSL}
${BIPED_JOINT_GLSL}
${ACTION_EQUIPMENT_GLSL}
${STOWED_GEAR_GLSL}
${RAGDOLL_GLSL}
${BIPED_FOOT_GLSL}

void computeVoxelLimbPose(
    in float limbId,
    in float amp,
    in float phaseOff,
    in float kneeDrop,
    in vec4 animState,
    in float timeSec,
    out float rx,
    out float ry,
    out float rz,
    out float kneeRx,
    out vec3 trans
) {
    rx = 0.0;
    ry = 0.0;
    rz = 0.0;
    kneeRx = 0.0;
    trans = vec3(0.0);

    float phase = animState.x + phaseOff;
    float moveBlend = animState.y;
    float act = animState.z;
    float mode = floor(animState.w + 0.0001);
    float crouch = clamp((animState.w - mode) * 1.25, 0.0, 1.0);
    float prog = 1.0 - act;

    // 1 / 2: 人形左右腿（前后大步迈进 + 真实屈膝抬脚 + 压制猫腰屈膝 + 攻击跨步）
    if (limbId > 0.5 && limbId < 2.5) {
        float side = limbId < 1.5 ? 1.0 : -1.0;
        if (mode > 13.5 && mode < 14.5) {
            rx = sin(phase * 1.35 + side * 1.1) * 0.30 * amp;
            kneeRx = (0.28 + max(0.0, cos(phase * 1.35 + side * 1.1)) * 0.25) * amp;
        } else {
            float stride = sin(phase) * side;
            float lift = max(0.0, cos(phase) * side);
            rx = -stride * 0.66 * amp * moveBlend;
            kneeRx = (lift * 0.72 + max(0.0, -stride) * 0.34) * moveBlend * amp;
            if (crouch > 0.01) {
                rx -= crouch * 0.40;
                kneeRx += crouch * 0.82;
            }
            if (act > 0.01 && mode >= 3.5 && mode <= 8.5) {
                float lungeStep = sin(act * 3.14159265);
                rx -= side * lungeStep * 0.32;
                kneeRx += max(0.0, -side) * lungeStep * 0.28;
            }
        }
    }
    // 3: 人形左臂
    else if (limbId > 2.5 && limbId < 3.5) {
        if (mode > 15.5 && mode < 17.5) {
            rx = -0.45 - 0.76 * sin(act * 3.14159265);
            ry = 0.18;
        } else if (mode > 13.5 && mode < 14.5) {
            rx = -2.25;
            rz = -0.22 + sin(phase * 1.1) * 0.08;
        } else if (mode > 2.5 && mode < 3.5) {
            rx = -1.16 + sin(phase) * 0.08 * moveBlend;
            ry = 0.20;
        } else if (mode > 12.5 && mode < 13.5) {
            rx = -2.25 + sin(timeSec * 10.5 + phase) * 0.30;
            rz = -0.24;
        } else {
            rx = sin(phase) * 0.58 * amp * moveBlend;
            rz = -0.05 - sin(timeSec * 2.2 + phaseOff) * 0.03 * (1.0 - moveBlend);
            if (mode > 0.5 && mode < 2.5) {
                rx = -0.46 + act * 0.28;
            } else if (mode > 9.5 && mode < 10.5 && act > 0.01) {
                rx = -0.34 - act * act * 0.26;
            } else if (mode > 3.5 && mode < 6.5 && act > 0.01) {
                rx += sin(act * 3.14159265) * 0.42;
            }
        }
    }
    // 4: 人形右臂与主兵器/工具
    else if (limbId > 3.5 && limbId < 4.5) {
        if (mode > 14.5 && mode < 15.5) {
            rx = -1.32 * sin(act * 3.14159265);
            ry = -0.36 * act;
        } else if (mode > 15.5 && mode < 17.5) {
            rx = -0.45 - 0.76 * sin(act * 3.14159265);
            ry = -0.18;
        } else if (mode > 17.5 && mode < 18.5) {
            rx = -0.10 - 0.70 * act;
            rz = 0.045 + 0.23 * act;
        } else if (mode > 18.5 && mode < 19.5) {
            rx = -0.66 - 0.78 * act;
            ry = -0.20;
        } else if (mode > 19.5 && mode < 20.5) {
            rx = -1.82 * act;
            ry = 0.28;
        } else if (mode > 13.5 && mode < 14.5) {
            rx = -2.25;
            rz = 0.22 - sin(phase * 1.1) * 0.08;
        } else if (mode > 2.5 && mode < 3.5) {
            rx = -1.16 - sin(phase) * 0.08 * moveBlend;
            ry = -0.20;
        } else if (mode > 0.5 && mode < 1.5) {
            rx = -1.48 + act * 2.08;
        } else if (mode > 1.5 && mode < 2.5) {
            rx = -0.78 + act * 1.24;
        } else if (mode > 11.5 && mode < 12.5) {
            rx = -1.78 * act;
            ry = -0.32 * act;
            rz = 0.18 * act;
        } else if (mode > 12.5 && mode < 13.5) {
            rx = -2.25 - sin(timeSec * 10.5 + phase) * 0.30;
            rz = 0.24;
        } else {
            rx = -sin(phase) * 0.54 * amp * moveBlend;
            rz = 0.04 + sin(timeSec * 2.2 + phaseOff) * 0.025 * (1.0 - moveBlend);
            if (act > 0.01) {
                float swing = sin(act * 3.14159265);
                if (mode > 3.5 && mode < 4.5) {
                    float thrust = prog < 0.28
                        ? -sin((prog / 0.28) * 1.5707963) * 0.14
                        : sin(min(1.0, (prog - 0.28) / 0.52) * 3.14159265) * 0.46;
                    trans.z += thrust * max(0.55, amp);
                    rx += -0.22 * swing;
                    ry += -0.10 * swing;
                } else if (mode > 4.5 && mode < 5.5) {
                    float wind = prog < 0.34 ? sin((prog / 0.34) * 1.5707963) : 1.0;
                    float chop = prog >= 0.34 ? sin(min(1.0, (prog - 0.34) / 0.56) * 3.14159265) : 0.0;
                    rx += -1.18 * wind * (1.0 - chop * 0.85) + chop * 1.15;
                    ry += (0.5 - prog) * 1.35 * swing;
                    rz += chop * 0.36;
                } else if (mode > 5.5 && mode < 6.5) {
                    if (prog < 0.38) {
                        float u = sin((prog / 0.38) * 1.5707963);
                        rx -= u * 1.55;
                    } else {
                        float u = sin(min(1.0, (prog - 0.38) / 0.56) * 3.14159265);
                        rx += -1.55 * (1.0 - u) + u * 1.05;
                    }
                } else if (mode > 6.5 && mode < 7.5) {
                    trans.z += swing * 0.28;
                    rx -= swing * 0.24;
                } else if (mode > 9.5 && mode < 10.5) {
                    float kick = act * act;
                    rx -= kick * 0.38;
                    trans.z -= kick * 0.08;
                }
            }
        }
    }
    // 5 / 6: 战马 & 挽马左右前腿
    else if (limbId > 4.5 && limbId < 6.5) {
        float gallopEff = max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0.0);
        float p = phase * 1.25 + (limbId < 5.5 ? 0.0 : 0.88);
        float s = sin(p);
        float c = cos(p);
        rx = (-s * 0.84 - 0.08) * gallopEff * amp;
        kneeRx = (max(0.0, c) * 0.96 + max(0.0, s) * 0.28) * gallopEff * amp;
    }
    // 7 / 8: 战马 & 挽马左右后腿
    else if (limbId > 6.5 && limbId < 8.5) {
        float gallopEff = max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0.0);
        float p = phase * 1.25 + (limbId < 7.5 ? 3.05 : 3.88);
        float s = sin(p);
        float c = cos(p);
        rx = (-s * 0.80 + 0.06) * gallopEff * amp;
        kneeRx = -(max(0.0, c) * 0.82 + max(0.0, -s) * 0.24) * gallopEff * amp;
    }
    // 9: 战马/挽马颈首
    else if (limbId > 8.5 && limbId < 9.5) {
        float gallopEff = max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0.0);
        rx = (0.075 + sin(phase - 0.65) * 0.15) * gallopEff * amp
            + (1.0 - gallopEff) * sin(timeSec * 1.9 + phaseOff) * 0.06;
        if (mode > 3.5 && mode < 4.5 && act > 0.01) {
            rx += sin(act * 3.14159265) * 0.22;
        }
    }
    // 10: 马尾
    else if (limbId > 9.5 && limbId < 10.5) {
        rx = (0.34 + sin(phase + 1.1) * 0.28) * moveBlend * amp
            + sin(timeSec * 2.6 + phaseOff) * 0.07;
        ry = cos(timeSec * 2.1 + phaseOff) * (0.14 + moveBlend * 0.14);
    }
    // 11: 车轮 360° 真实滚动
    else if (limbId > 10.5 && limbId < 11.5) {
        rx = phase * 1.45 * amp;
    }
    // 13 / 14: 丧尸双臂
    else if (limbId > 12.5 && limbId < 14.5) {
        float isLeft = limbId < 13.5 ? 1.0 : -1.0;
        float zp = phase * 0.92 + (isLeft > 0.0 ? 0.0 : 2.35);
        rx = sin(zp) * (0.30 * moveBlend + 0.10) * amp;
        ry = cos(zp * 0.72) * 0.16 * isLeft;
        rz = isLeft * -0.06;
        if (mode > 7.5 && mode < 8.5 && act > 0.01) {
            float lunge = sin(act * 3.14159265);
            float slash = prog < 0.36
                ? -sin((prog / 0.36) * 1.5707963) * 0.85
                : (-0.85 + sin(min(1.0, (prog - 0.36) / 0.56) * 1.5707963) * 1.95);
            rx += slash;
            trans.z += lunge * 0.18;
        }
    }
    // 15: 持盾左臂 + 盾牌
    else if (limbId > 14.5 && limbId < 15.5) {
        rx = sin(phase) * 0.16 * amp * moveBlend;
        ry = 0.08 + cos(phase) * 0.08 * moveBlend;
        if (mode > 6.5 && mode < 7.5 && act > 0.01) {
            float bash = sin(act * 3.14159265);
            trans.z += bash * 0.34;
            ry -= bash * 0.26;
            rx -= bash * 0.14;
        } else if (mode > 3.5 && mode < 4.5 && act > 0.01) {
            float brace = sin(act * 3.14159265);
            ry += brace * 0.22;
            trans.z -= brace * 0.06;
        }
    }
    // 16: 弓弩拉弦右臂 + 利箭
    else if (limbId > 15.5 && limbId < 16.5) {
        rx = -sin(phase) * 0.38 * amp * moveBlend;
        if (mode > 8.5 && mode < 9.5 && act > 0.01) {
            float draw = sin(act * 3.14159265);
            trans.z -= draw * 0.24;
            rx -= draw * 0.28;
        }
    }
    // 17: 投石机木质抛臂
    else if (limbId > 16.5 && limbId < 17.5) {
        if (mode > 10.5 && mode < 11.5 && act > 0.01) {
            float whip = sin(min(1.0, act * 1.25) * 3.14159265);
            rx = whip * 1.65 * amp;
        }
    }
    // 18: 士兵头部
    else if (limbId > 17.5 && limbId < 18.5) {
        rx = sin(timeSec * 2.4 + phaseOff) * 0.04 * (1.0 - moveBlend)
            + sin(phase * 2.0) * 0.03 * moveBlend;
        ry = sin(timeSec * 1.3 + phaseOff * 1.7) * 0.08 * (1.0 - moveBlend);
    }
    // 19: 硅基磁浮推进裙/反重力喷口（悬浮脉动 + 加速偏转）
    else if (limbId > 18.5 && limbId < 19.5) {
        float pulse = sin(timeSec * 7.2 + phaseOff + animState.x * 0.5);
        trans.y += pulse * 0.025 * amp;
        rx = moveBlend * 0.24 * amp + pulse * 0.04;
    }
    // 20: 高斯/加特林旋转多管炮管（开火时绕 Z 轴高速旋转）
    else if (limbId > 19.5 && limbId < 20.5) {
        float spin = (mode > 9.5 && mode < 10.5 && act > 0.01)
            ? (timeSec * 26.0 + act * 6.2831853)
            : (timeSec * 1.5 * moveBlend);
        rz = spin * amp;
    }
    // 21: 硅基全息能量塔盾（待机脉冲呼吸 + 受击/盾击前推展开）
    else if (limbId > 20.5 && limbId < 21.5) {
        float pulse = sin(timeSec * 5.2 + phaseOff);
        trans.y += pulse * 0.02 * amp;
        if (act > 0.01 && ((mode > 6.5 && mode < 7.5) || (mode > 9.5 && mode < 10.5))) {
            float flare = sin(act * 3.14159265);
            trans.z += flare * 0.22 * amp;
            ry -= flare * 0.16;
        }
    }
}

${ARM_REACH_GLSL}

void applyVoxelLimbToPosAndNormal(inout vec3 p, inout vec3 n) {
    float limbId = aLimbMeta.x;
    if (aLimbMeta.w < 0.0 && !actionEquipmentVisible(aLimbMeta.w, floor(aAnimState.w + 0.0001))) {
        p = aLimbPivot;
        return;
    }
    // Local motion first. Then the same hand, elbow, shoulder and wound mask as the wearer.
    if (aLimbJoint.w == 3.0 && limbId == ${LIMB_IDS.ENERGY_SHIELD}.0) {
        limbId = ${LIMB_IDS.SHIELD_ARM}.0;
        p.z += 0.006 * sin(uLimbTime * 5.2);
    } else if (aLimbJoint.w == 3.0 && limbId == ${LIMB_IDS.ROTARY_BARREL}.0 && aLimbMeta.w <= 0.0) {
        limbId = ${LIMB_IDS.RIGHT_ARM}.0;
        float ratio = aRigState.x > 0.0 ? aRigState.x + 0.0255 / max(0.001, aLimbPivot.y - aLimbJoint.y) : 1.053;
        vec3 wrist = aLimbJoint.xyz + (aLimbJoint.xyz - aLimbPivot) * ratio;
        float spin = uLimbTime * 1.5 + aAnimState.z * 6.2831853;
        p = wrist + voxelRotZ(p - wrist, spin);
        n = voxelRotZ(n, spin);
    }
#ifdef VOXEL_RAGDOLL
    if (hideLostLimb(limbId, aRigControls.x)) { p = aLimbPivot; return; }
#endif
    if (applyRagdoll(p, n, limbId)) return;
    if (aLimbMeta.w == ${ACTION_EQUIPMENT.PERSONAL}.0 && aAnimState.w == ${ANIM_ACTION_MODES.STOW_GEAR}.0) {
        stowGear(p, n, limbId, aAnimState.z);
        return;
    }
#ifdef VOXEL_MOUNT
    bool mounted = gl_InstanceID < uMountCount;
    if (mounted && limbId == ${LIMB_IDS.HORSE_HEAD}.0) {
        transformMount(p, n, ${DRAFT_HEAD});
    }
    if (mounted && limbId < 0.5 && aLimbJoint.w == 5.0) {
        transformMount(p, n, int(aLimbJoint.x));
        return;
    }
    if (mounted && limbId == ${LIMB_IDS.BANNER}.0 && aLimbJoint.w == 3.0) {
        p.x += max(0.0, 0.82 - p.z) * sin(6.8 * uLimbTime - 9.5 * p.z) * 0.15;
        limbId = ${LIMB_IDS.RIGHT_ARM}.0;
    }
    if (mounted && limbId >= ${LIMB_IDS.HORSE_FL}.0 && limbId <= ${LIMB_IDS.HORSE_BR}.0) {
        int segment = aLimbJoint.w == 2.0 ? 2 : (aLimbMeta.w > 0.0 ? 1 : 0);
        transformMount(p, n, 3 * (int(limbId) - ${LIMB_IDS.HORSE_FL}) + segment);
        return;
    }
    if (mounted && limbId < 0.5 && aLimbJoint.w == 4.0) {
        transformMount(p, n, ${RIDER_SPINE});
        return;
    }
#endif
#ifdef VOXEL_BIPED_FEET
    if (limbId > 0.5 && limbId < 2.5 && aRigControls.y < -0.5) {
        applyPlantedLeg(p, n, limbId < 1.5);
        return;
    }
#endif
    if (aAnimState.w == ${ANIM_ACTION_MODES.DRAW_CART}.0 && aAnimState.z > 0.5 &&
        (aLimbJoint.w == -3.0 || (aLimbJoint.w == -2.0 && aAnimState.z < 2.0))) {
        p = vec3(0.0);
        return;
    }
    if (limbId < 0.5) return;
    if (limbId >= ${LIMB_IDS.TURRET}.0 || (limbId == ${LIMB_IDS.ROTARY_BARREL}.0 && aLimbMeta.w > 0.0)) {
        articulateVehicle(p, n);
        return;
    }
    float amp = aLimbMeta.y > 0.001 ? aLimbMeta.y : 1.0;
    float phaseOff = aLimbMeta.z;
    float kneeDrop = aLimbMeta.w;
    float mode = floor(aAnimState.w + 0.0001);
    bool draft = mode == ${ANIM_ACTION_MODES.DRAW_CART}.0;
    if (draft && (limbId == ${LIMB_IDS.LEFT_ARM}.0 || limbId == ${LIMB_IDS.RIGHT_ARM}.0 || limbId == ${LIMB_IDS.HORSE_HEAD}.0)) {
        applyDraftHarness(p, n, limbId);
        return;
    }
    if (draft && limbId >= ${LIMB_IDS.HORSE_FL}.0 && limbId <= ${LIMB_IDS.HORSE_BR}.0) {
        applyDraftLeg(p, n, limbId <= ${LIMB_IDS.HORSE_FR}.0 ? aRigState : aRigControls);
        return;
    }
    if ((limbId == ${LIMB_IDS.LEFT_ARM}.0 || limbId == ${LIMB_IDS.RIGHT_ARM}.0) && !actionEquipmentVisible(kneeDrop, mode)) {
        p = aLimbPivot;
        return;
    }

#ifdef VOXEL_ARM_REACH
    if (applyArmReach(p, n, limbId)) return;
#endif
    if (limbId > 11.5 && limbId < 12.5) {
        vec3 rel = p - aLimbPivot;
        float dist = length(rel.xz);
        float wPhase = uLimbTime * 6.8 - dist * 9.5 + aAnimState.x * (draft ? 0.5 : 0.45) + phaseOff;
        float windAmp = (0.16 + aAnimState.y * 0.26) * amp;
        float flutterX = sin(wPhase) * dist * windAmp;
        float flutterY = cos(wPhase * 0.82) * dist * windAmp * 0.28;
        p.x += flutterX;
        p.y += flutterY;
        return;
    }

    float rx, ry, rz, kneeRx;
    vec3 trans;
    computeVoxelLimbPose(limbId, amp, phaseOff, kneeDrop, aAnimState, uLimbTime, rx, ry, rz, kneeRx, trans);
    float phase = aAnimState.x + phaseOff;
    refineBipedPose(limbId, mode, aAnimState.z, aAnimState.y, phase, rx, ry, rz, kneeRx);
#ifdef VOXEL_DRAFT_ACCENTS
    if (draft && limbId == ${LIMB_IDS.HORSE_TAIL}.0) rx += aDraftAccent.w;
#endif
    if (limbId == ${LIMB_IDS.HEAD}.0) {
        ry += aRigControls.z;
        rx += aRigControls.w;
    }
    moveBipedJoint(p, n, mode, aAnimState.z, phase, kneeRx, limbId);

    if (kneeDrop > 0.001 && abs(kneeRx) > 0.0001) {
        vec3 kneePivot = vec3(aLimbPivot.x, aLimbPivot.y - kneeDrop, aLimbPivot.z);
        p = kneePivot + voxelRotX(p - kneePivot, kneeRx);
        n = voxelRotX(n, kneeRx);
    }

    vec3 rel = p - aLimbPivot;
    if (abs(rz) > 0.0001) {
        rel = voxelRotZ(rel, rz);
        n = voxelRotZ(n, rz);
    }
    if (abs(rx) > 0.0001) {
        rel = voxelRotX(rel, rx);
        n = voxelRotX(n, rx);
    }
    if (abs(ry) > 0.0001) {
        rel = voxelRotY(rel, ry);
        n = voxelRotY(n, ry);
    }
    p = aLimbPivot + rel + trans;
#ifdef VOXEL_MOUNT
    if (mounted && (limbId == ${LIMB_IDS.HEAD}.0 || limbId == ${LIMB_IDS.LEFT_ARM}.0 || limbId == ${LIMB_IDS.RIGHT_ARM}.0))
        transformMount(p, n, ${RIDER_SPINE});
#endif
}
`;

export function applyLimbRigShader(material, timeUniform, ragdollUniform = null, hasFootRig = false, reachUniform = null, mount = null, axles = false) {
    if (!material) return material;
    const uTime = timeUniform || { value: 0 };
    const prevCompile = material.onBeforeCompile;
    material.userData = material.userData || {};
    material.userData.limbRigEnabled = true;
    material.userData.limbTimeUniform = uTime;
    const reach = Boolean(hasFootRig && reachUniform);
    const defines = `${ragdollUniform ? '#define VOXEL_RAGDOLL\n' : ''}${hasFootRig ? '#define VOXEL_BIPED_FEET\n' : ''}${reach ? '#define VOXEL_ARM_REACH\n' : ''}`;
    if (axles && !hasFootRig) material.defines = { ...material.defines, VOXEL_AXLES: 1 };
    if (mount) material.defines = { ...material.defines, VOXEL_MOUNT: 1 };
    material.customProgramCacheKey = () => `voxel_limb_rig:${Number(Boolean(ragdollUniform))}:${Number(hasFootRig)}:${Number(reach)}:${Number(Boolean(mount))}:${Number(axles)}`;
    material.defaultAttributeValues = { ...material.defaultAttributeValues,
        aLimbJoint: [0, 0, 0, 0], aRigState: [0, 0, 0, 0], aRigControls: [0, 0, 0, 0] };
    material.onBeforeCompile = (shader, renderer) => {
        if (typeof prevCompile === 'function') prevCompile(shader, renderer);
        shader.uniforms.uLimbTime = uTime;
        if (ragdollUniform) shader.uniforms.uRagdollBones = ragdollUniform;
        if (reach) shader.uniforms.uArmReach = reachUniform;
        if (mount) {
            shader.uniforms.uMountBones = mount.texture;
            shader.uniforms.uMountCount = mount.count;
        }
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `${defines}${VOXEL_LIMB_COMMON_GLSL}`)
            .replace(
                '#include <beginnormal_vertex>',
                `#include <beginnormal_vertex>
                vec3 voxelRigPosTmp = position;
                applyVoxelLimbToPosAndNormal(voxelRigPosTmp, objectNormal);`,
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                transformed = voxelRigPosTmp;`,
            );
    };
    return material;
}
