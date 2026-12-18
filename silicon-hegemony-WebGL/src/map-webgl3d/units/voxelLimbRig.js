/**
 * @file voxelLimbRig.js
 * @description 向后兼容导出桥接层：权威骨骼关节与动画档案库已解耦迁移至 `src/assets/rigAssetCatalog.js`。
 */

export {
    ANIM_ACTION_MODES,
    DEFAULT_UNIT_RIG_PROFILES,
    LIMB_IDS,
    MAX_LIMB_ID,
    applyLimbRigShader,
    attachAnimStateAttribute,
    commitAnimStateRange,
    createAnimStateAttribute,
    detachAnimStateAttribute,
    ensureLimbRigGeometryAttributes,
    evaluateVoxelLimbTransform,
    mergeRigProfileMap,
    normalizeUnitRigBundle,
    packAnimModeAndCrouch,
    resolveUnitRigProfile,
    validateRigAttributes,
} from '../../assets/rigAssetCatalog.js';
