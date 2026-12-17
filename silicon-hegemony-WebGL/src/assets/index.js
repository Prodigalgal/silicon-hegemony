export {
    ASSET_DOMAINS,
    ASSET_SLOT_SCHEMAS,
    CONVOY_ASSET_IDS,
    PROJECTILE_ASSET_IDS,
    SITE_ASSET_IDS,
    SITE_TURRET_ASSET_IDS,
    STRUCTURE_ASSET_IDS,
    TACTICAL_UNIT_ASSET_IDS,
    UNIT_ASSET_IDS,
    resolvePublicAssetUrl,
    validateGeometryBundle,
} from './artAssetContracts.js';
export {
    DEFAULT_ART_ASSET_MANIFEST,
    mergeArtAssetManifest,
} from './artAssetManifest.js';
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
} from './rigAssetCatalog.js';
export {
    DEFAULT_PROJECTILE_VISUAL_PROFILES,
    mergeProjectileVisualProfileMap,
    resolveProjectileVisualProfile,
} from './projectileVisualCatalog.js';
export {
    DEFAULT_CONVOY_VFX_PROFILES,
    DEFAULT_UNIT_PALETTE_PROFILES,
    DEFAULT_UNIT_VFX_PROFILES,
    mergeVfxProfileMap,
    resolveUnitCombatVfxProfile,
} from './vfxProfileCatalog.js';
export {
    PROCEDURAL_ASSET_FACTORIES,
    getProceduralAssetEntry,
    listProceduralAssetIds,
    mergeBufferGeometries,
} from './proceduralAssetPack.js';
export {
    extractGeometryBundleFromObject3D,
    loadGltfGeometryBundle,
} from './gltfBundleLoader.js';
export {
    ArtAssetRegistry,
    getDefaultArtAssetRegistry,
} from './ArtAssetRegistry.js';
