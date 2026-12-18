import { ANIM_ACTION_MODES as MODE, LIMB_IDS as LIMB } from './rigConstants.js';

export const RAGDOLL_BONE_COUNT = 10;
export const RAGDOLL_TEXTURE_ROWS = 96;

export const RAGDOLL_GLSL = /* glsl */ `
#ifdef VOXEL_RAGDOLL
uniform highp sampler2D uRagdollBones;
#endif
float limbWoundBit(float limb) {
    if (limb == ${LIMB.LEFT_ARM}.0 || limb == ${LIMB.SHIELD_ARM}.0 || limb == ${LIMB.ZOMBIE_ARM_L}.0) return 1.0;
    if (limb == ${LIMB.RIGHT_ARM}.0 || limb == ${LIMB.BOW_DRAW_ARM}.0 || limb == ${LIMB.ZOMBIE_ARM_R}.0) return 2.0;
    if (limb == ${LIMB.LEFT_LEG}.0) return 4.0;
    if (limb == ${LIMB.RIGHT_LEG}.0) return 8.0;
    return 0.0;
}
bool hideLostLimb(float limb, float mask) {
    float bit = limbWoundBit(limb);
    return bit > 0.0 && mod(floor(max(0.0, mask) / bit + 0.01), 2.0) > 0.5;
}
bool applyRagdoll(inout vec3 p, inout vec3 n, float limb) {
#ifdef VOXEL_RAGDOLL
    if (floor(aAnimState.w + 0.0001) != ${MODE.RAGDOLL}.0) return false;
    float wound = limbWoundBit(limb);
    float bone = 0.0;
    if (limb == ${LIMB.HEAD}.0) bone = 1.0;
    else if (wound == 1.0) bone = aLimbJoint.w >= 0.5 ? 3.0 : 2.0;
    else if (wound == 2.0) bone = aLimbJoint.w >= 0.5 ? 5.0 : 4.0;
    else if (wound == 4.0) bone = aLimbMeta.w > 0.0 ? 7.0 : 6.0;
    else if (wound == 8.0) bone = aLimbMeta.w > 0.0 ? 9.0 : 8.0;
    float u = (bone * 4.0 + 0.5) / ${RAGDOLL_BONE_COUNT * 4}.0;
    float v = (aAnimState.x + 0.5) / ${RAGDOLL_TEXTURE_ROWS}.0;
    float d = 1.0 / ${RAGDOLL_BONE_COUNT * 4}.0;
    vec3 c0 = texture2D(uRagdollBones, vec2(u, v)).xyz;
    vec3 c1 = texture2D(uRagdollBones, vec2(u + d, v)).xyz;
    vec3 c2 = texture2D(uRagdollBones, vec2(u + d * 2.0, v)).xyz;
    vec3 translation = texture2D(uRagdollBones, vec2(u + d * 3.0, v)).xyz;
    mat3 rotation = mat3(c0, c1, c2);
    p = rotation * p + translation;
    n = normalize(rotation * n);
    return true;
#else
    return false;
#endif
}`;
