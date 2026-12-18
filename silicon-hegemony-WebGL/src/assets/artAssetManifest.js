/**
 * @file artAssetManifest.js
 * @description 声明式美术、骨骼与特效资产清单（全 5 时代差异化建模 + 外部 art-manifest.json 热覆盖合并器）：
 * - 集中声明全 5 时代（0 原始部落 / 1 古典铁器 / 2 蒸汽工业 / 3 现代机械化 / 4 硅基霸权）单位建模与骨骼动画档案；
 * - 集中声明建筑时代路由、阵地炮塔、3D 发射物、3A 破坏 VFX 配方与兵种色板；
 * - 任意 assetId 均可在外部 `art-manifest.json` 改为 `{ source: "gltf", url: "/assets/models/xxx.glb" }` 无缝热替换。
 */

import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { INDUSTRY_SITE_PROFILES } from '@silicon-hegemony/core/game/industryCatalog.js';
import {
    CONVOY_ASSET_IDS,
    PROJECTILE_ASSET_IDS,
    SITE_ASSET_IDS,
    SITE_TURRET_ASSET_IDS,
    STRUCTURE_ASSET_IDS,
    TACTICAL_UNIT_ASSET_IDS,
    UNIT_ASSET_IDS,
} from './artAssetContracts.js';
import {
    DEFAULT_UNIT_RIG_PROFILES,
    mergeRigProfileMap,
} from './rigAssetCatalog.js';
import {
    DEFAULT_PROJECTILE_VISUAL_PROFILES,
    mergeProjectileVisualProfileMap,
} from './projectileVisualCatalog.js';
import {
    DEFAULT_CONVOY_VFX_PROFILES,
    DEFAULT_UNIT_PALETTE_PROFILES,
    DEFAULT_UNIT_VFX_PROFILES,
    mergeVfxProfileMap,
} from './vfxProfileCatalog.js';

import { mergeUnitPresentation } from './unitPresentation.js';

const R = BATTLEFIELD_ROLES;
const medicArchetype = (assetId) => ({ role: R.MEDIC, assetId, rigProfileId: 'biped_worker',
    maxCount: 100, baseScale: 0.19, accentHex: 0xdce6dd, darkHex: 0x3a4945, roughness: 0.76 });
const technicianArchetype = (assetId) => Object.freeze({ role: R.REPAIR_TECHNICIAN, assetId,
    rigProfileId: 'biped_worker', maxCount: 85, baseScale: 0.19, accentHex: 0xdbab72, darkHex: 0x363c40, roughness: 0.78 });
const FIELD_GUN_ARCHETYPES = Object.freeze([
    { role: R.ANTI_TANK_GUN, assetId: UNIT_ASSET_IDS.ANTI_TANK_GUN, rigProfileId: 'wheeled_industrial', maxCount: 90, baseScale: 0.27, accentHex: 0x8e9777, darkHex: 0x262b25, roughness: 0.63, metalness: 0.31 },
    { role: R.HOWITZER, assetId: UNIT_ASSET_IDS.FIELD_HOWITZER, rigProfileId: 'wheeled_industrial', maxCount: 90, baseScale: 0.27, accentHex: 0xb9a789, darkHex: 0x34342d, roughness: 0.61, metalness: 0.34 },
]);

// ─── 全 5 时代差异化单位建模与骨骼档案路由表 ───
const ERA0_UNIT_ARCHETYPES = Object.freeze([
    { role: R.RIFLEMAN, assetId: UNIT_ASSET_IDS.SPEARMAN_ANCIENT, rigProfileId: 'biped_primitive', maxCount: 720, baseScale: 0.19, accentHex: 0xf4cfa8, darkHex: 0x78350f, roughness: 0.68, metalness: 0.10 },
    { role: R.ARCHER, assetId: UNIT_ASSET_IDS.ARCHER_ANCIENT, rigProfileId: 'biped_archer', maxCount: 280, baseScale: 0.20, accentHex: 0xfef08a, darkHex: 0x713f12, roughness: 0.68, metalness: 0.10 },
    { role: R.MG_TROOPER, assetId: UNIT_ASSET_IDS.ARCHER_ANCIENT, rigProfileId: 'biped_archer', maxCount: 240, baseScale: 0.20, targetWorldRadius: 0.056, accentHex: 0xf0c9a0, darkHex: 0x713f12, roughness: 0.68, metalness: 0.10 },
    { role: R.CHARIOT, assetId: UNIT_ASSET_IDS.CHARIOT_ANCIENT, rigProfileId: 'chariot_team', maxCount: 200, baseScale: 0.25, targetWorldRadius: 0.205, accentHex: 0xd97706, darkHex: 0x5c3a21, roughness: 0.68, metalness: 0.16 },
    { role: R.ROCKET_TROOPER, assetId: UNIT_ASSET_IDS.JAVELIN_ANCIENT, rigProfileId: 'biped_javelin', maxCount: 240, baseScale: 0.19, accentHex: 0xfbbf24, darkHex: 0x6b3f1a, roughness: 0.68, metalness: 0.12 },
    { role: R.VANGUARD, assetId: UNIT_ASSET_IDS.SHIELDBEARER_ANCIENT, rigProfileId: 'biped_shieldbearer', maxCount: 240, baseScale: 0.20, accentHex: 0xf59e0b, darkHex: 0x451a03, roughness: 0.66, metalness: 0.18 },
    { role: R.TANK, assetId: UNIT_ASSET_IDS.CAVALRY_ANCIENT, rigProfileId: 'cavalry_mount', maxCount: 200, baseScale: 0.23, targetWorldRadius: 0.145, includeAccentFootprint: true, accentHex: 0xe2e8f0, darkHex: 0x5c3a21, roughness: 0.66, metalness: 0.16 },
    { role: R.ARTILLERY, assetId: UNIT_ASSET_IDS.CATAPULT_ANCIENT, rigProfileId: 'catapult_siege', maxCount: 140, baseScale: 0.30, accentHex: 0xd6d3d1, darkHex: 0x451a03, roughness: 0.72, metalness: 0.10 },
    { role: R.AA_VEHICLE, assetId: UNIT_ASSET_IDS.FLAK_TRUCK_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.29, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.64, metalness: 0.24 },
    { role: R.SAM_VEHICLE, assetId: UNIT_ASSET_IDS.SAM_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.27, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.64, metalness: 0.24 },
    { role: R.MILITIA, assetId: UNIT_ASSET_IDS.CLUB_MILITIA_ANCIENT, rigProfileId: 'biped_club', maxCount: 280, baseScale: 0.19, accentHex: 0xfed7aa, darkHex: 0x78350f, roughness: 0.70, metalness: 0.08 },
    { role: R.PIONEER, assetId: UNIT_ASSET_IDS.PIONEER_PRIMITIVE, rigProfileId: 'biped_primitive', maxCount: 120, baseScale: 0.19, accentHex: 0xfbbf24, darkHex: 0x6b3f1a, roughness: 0.70, metalness: 0.08 },
    { role: R.CAPTAIN, assetId: UNIT_ASSET_IDS.TRIBAL_CHIEF_ANCIENT, rigProfileId: 'biped_captain_melee', maxCount: 96, baseScale: 0.20, accentHex: 0xfde047, darkHex: 0x572b12, roughness: 0.62, metalness: 0.18 },
    { role: R.WORKER, assetId: UNIT_ASSET_IDS.WORKER_PRIMITIVE, rigProfileId: 'biped_worker', maxCount: 260, baseScale: 0.19, accentHex: 0xf4cfa8, darkHex: 0x78350f, roughness: 0.72, metalness: 0.06 },
    { role: R.CIVILIAN, assetId: UNIT_ASSET_IDS.CIVILIAN_PRIMITIVE, rigProfileId: 'biped_civilian', maxCount: 420, baseScale: 0.19, accentHex: 0xfde68a, darkHex: 0x7c2d12, roughness: 0.74, metalness: 0.05 },
    { role: R.ZOMBIE, assetId: UNIT_ASSET_IDS.ZOMBIE_HORDE_PRIMITIVE, rigProfileId: 'biped_zombie', maxCount: 480, baseScale: 0.19, accentHex: 0xa3e635, darkHex: 0x1f2920, roughness: 0.76, metalness: 0.08 },
]);

const ERA1_UNIT_ARCHETYPES = Object.freeze([
    { role: R.RIFLEMAN, assetId: UNIT_ASSET_IDS.HOPLITE_CLASSICAL, rigProfileId: 'biped_classical_hoplite', maxCount: 720, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x475569, roughness: 0.56, metalness: 0.30 },
    { role: R.ARCHER, assetId: UNIT_ASSET_IDS.LONGBOW_CLASSICAL, rigProfileId: 'biped_archer', maxCount: 280, baseScale: 0.20, accentHex: 0xfde047, darkHex: 0x451a03, roughness: 0.62, metalness: 0.18 },
    { role: R.MG_TROOPER, assetId: UNIT_ASSET_IDS.CROSSBOW_CLASSICAL, rigProfileId: 'biped_crossbow', maxCount: 260, baseScale: 0.19, targetWorldRadius: 0.056, accentHex: 0xd1d5db, darkHex: 0x334155, roughness: 0.54, metalness: 0.34 },
    { role: R.CHARIOT, assetId: UNIT_ASSET_IDS.WAR_CHARIOT_CLASSICAL, rigProfileId: 'chariot_team', maxCount: 200, baseScale: 0.25, targetWorldRadius: 0.205, accentHex: 0xfacc15, darkHex: 0x3f2e1f, roughness: 0.54, metalness: 0.32 },
    { role: R.ROCKET_TROOPER, assetId: UNIT_ASSET_IDS.PELTAST_CLASSICAL, rigProfileId: 'biped_javelin', maxCount: 240, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x334155, roughness: 0.58, metalness: 0.28 },
    { role: R.VANGUARD, assetId: UNIT_ASSET_IDS.TOWER_SHIELD_CLASSICAL, rigProfileId: 'biped_shieldbearer', maxCount: 240, baseScale: 0.20, accentHex: 0xfacc15, darkHex: 0x334155, roughness: 0.50, metalness: 0.38 },
    { role: R.TANK, assetId: UNIT_ASSET_IDS.CAVALRY_ANCIENT, rigProfileId: 'cavalry_mount', maxCount: 200, baseScale: 0.23, targetWorldRadius: 0.145, includeAccentFootprint: true, accentHex: 0xe2e8f0, darkHex: 0x5c3a21, roughness: 0.60, metalness: 0.24 },
    { role: R.ARTILLERY, assetId: UNIT_ASSET_IDS.CATAPULT_ANCIENT, rigProfileId: 'catapult_siege', maxCount: 140, baseScale: 0.30, accentHex: 0xd6d3d1, darkHex: 0x451a03, roughness: 0.72, metalness: 0.12 },
    { role: R.AA_VEHICLE, assetId: UNIT_ASSET_IDS.FLAK_TRUCK_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.29, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.64, metalness: 0.24 },
    { role: R.SAM_VEHICLE, assetId: UNIT_ASSET_IDS.SAM_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.27, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.64, metalness: 0.24 },
    { role: R.MILITIA, assetId: UNIT_ASSET_IDS.LEVY_MILITIA_CLASSICAL, rigProfileId: 'biped_primitive', maxCount: 280, baseScale: 0.19, accentHex: 0xcbd5e1, darkHex: 0x57534e, roughness: 0.64, metalness: 0.22 },
    { role: R.PIONEER, assetId: UNIT_ASSET_IDS.SAPPER_CLASSICAL, rigProfileId: 'biped_primitive', maxCount: 120, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x475569, roughness: 0.60, metalness: 0.26 },
    { role: R.CAPTAIN, assetId: UNIT_ASSET_IDS.CENTURION_CLASSICAL, rigProfileId: 'biped_captain_melee', maxCount: 96, baseScale: 0.20, accentHex: 0xfacc15, darkHex: 0x1e293b, roughness: 0.48, metalness: 0.42 },
    { role: R.WORKER, assetId: UNIT_ASSET_IDS.MASON_CLASSICAL, rigProfileId: 'biped_worker', maxCount: 260, baseScale: 0.19, accentHex: 0xd6d3d1, darkHex: 0x57534e, roughness: 0.66, metalness: 0.18 },
    { role: R.CIVILIAN, assetId: UNIT_ASSET_IDS.PEASANT_CLASSICAL, rigProfileId: 'biped_civilian', maxCount: 420, baseScale: 0.19, accentHex: 0xfef08a, darkHex: 0x713f12, roughness: 0.70, metalness: 0.08 },
    { role: R.ZOMBIE, assetId: UNIT_ASSET_IDS.ZOMBIE_HORDE_CLASSICAL, rigProfileId: 'biped_zombie', maxCount: 480, baseScale: 0.19, accentHex: 0xa3e635, darkHex: 0x1f2920, roughness: 0.76, metalness: 0.08 },
]);

const ERA2_UNIT_ARCHETYPES = Object.freeze([
    { ...FIELD_GUN_ARCHETYPES[0], assetId: UNIT_ASSET_IDS.ANTI_TANK_GUN_INDUSTRIAL },
    { ...FIELD_GUN_ARCHETYPES[1], assetId: UNIT_ASSET_IDS.FIELD_HOWITZER_INDUSTRIAL },
    { role: R.RIFLEMAN, assetId: UNIT_ASSET_IDS.RIFLEMAN_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 900, baseScale: 0.19, accentHex: 0xe7d3b0, darkHex: 0x3b2f2f, roughness: 0.66, metalness: 0.18 },
    { role: R.ARCHER, assetId: UNIT_ASSET_IDS.SHARPSHOOTER_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 280, baseScale: 0.19, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.62, metalness: 0.24 },
    { role: R.MG_TROOPER, assetId: UNIT_ASSET_IDS.MAXIM_MG_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 280, baseScale: 0.19, accentHex: 0xd97706, darkHex: 0x27272a, roughness: 0.60, metalness: 0.28 },
    { role: R.CHARIOT, assetId: UNIT_ASSET_IDS.ARMORED_CAR_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 200, baseScale: 0.28, accentHex: 0xd97706, darkHex: 0x1f242b, roughness: 0.56, metalness: 0.34 },
    { role: R.ROCKET_TROOPER, assetId: UNIT_ASSET_IDS.AT_GRENADIER_INDUSTRIAL, rigProfileId: 'biped_rocket', maxCount: 260, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x292524, roughness: 0.64, metalness: 0.24 },
    { role: R.VANGUARD, assetId: UNIT_ASSET_IDS.STORMTROOPER_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 240, baseScale: 0.20, accentHex: 0x94a3b8, darkHex: 0x1c1917, roughness: 0.52, metalness: 0.36 },
    { role: R.TANK, assetId: UNIT_ASSET_IDS.LANDSHIP_INDUSTRIAL, rigProfileId: 'tracked_landship', maxCount: 220, baseScale: 0.27, accentHex: 0xd97706, darkHex: 0x27272a, roughness: 0.58, metalness: 0.34 },
    { role: R.ARTILLERY, assetId: UNIT_ASSET_IDS.HOWITZER_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 160, baseScale: 0.28, accentHex: 0xd97706, darkHex: 0x292524, roughness: 0.58, metalness: 0.32 },
    { role: R.AA_VEHICLE, assetId: UNIT_ASSET_IDS.FLAK_TRUCK_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.29, accentHex: 0xeab308, darkHex: 0x1f242b, roughness: 0.58, metalness: 0.30 },
    { role: R.SAM_VEHICLE, assetId: UNIT_ASSET_IDS.SAM_INDUSTRIAL, rigProfileId: 'wheeled_industrial', maxCount: 120, baseScale: 0.27, accentHex: 0xf59e0b, darkHex: 0x1f242b, roughness: 0.56, metalness: 0.30 },
    { role: R.MILITIA, assetId: UNIT_ASSET_IDS.MILITIA_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 320, baseScale: 0.19, accentHex: 0xfde68a, darkHex: 0x3f3f46, roughness: 0.68, metalness: 0.14 },
    { role: R.PIONEER, assetId: UNIT_ASSET_IDS.PIONEER_INDUSTRIAL, rigProfileId: 'biped_industrial', maxCount: 120, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x27272a, roughness: 0.62, metalness: 0.22 },
    { role: R.CAPTAIN, assetId: UNIT_ASSET_IDS.OFFICER_INDUSTRIAL, rigProfileId: 'biped_captain', maxCount: 96, baseScale: 0.20, accentHex: 0xfacc15, darkHex: 0x18181b, roughness: 0.54, metalness: 0.32 },
    { role: R.WORKER, assetId: UNIT_ASSET_IDS.WORKER_INDUSTRIAL, rigProfileId: 'biped_worker', maxCount: 260, baseScale: 0.19, accentHex: 0xf59e0b, darkHex: 0x1e293b, roughness: 0.66, metalness: 0.18 },
    { role: R.CIVILIAN, assetId: UNIT_ASSET_IDS.CIVILIAN_INDUSTRIAL, rigProfileId: 'biped_civilian', maxCount: 420, baseScale: 0.19, accentHex: 0xf4cfa8, darkHex: 0x27272a, roughness: 0.68, metalness: 0.12 },
    { role: R.ZOMBIE, assetId: UNIT_ASSET_IDS.ZOMBIE_HORDE_INDUSTRIAL, rigProfileId: 'biped_zombie', maxCount: 480, baseScale: 0.19, accentHex: 0xa3e635, darkHex: 0x1f2920, roughness: 0.76, metalness: 0.08 },
]);

const ERA3_UNIT_ARCHETYPES = Object.freeze([
    ...FIELD_GUN_ARCHETYPES,
    { role: R.RIFLEMAN, assetId: UNIT_ASSET_IDS.RIFLEMAN_MODERN, rigProfileId: 'biped_modern', maxCount: 900, baseScale: 0.19, accentHex: 0xf4cfa8, darkHex: 0x262930, roughness: 0.62, metalness: 0.14 },
    { role: R.MG_TROOPER, assetId: UNIT_ASSET_IDS.MG_TROOPER_MODERN, rigProfileId: 'biped_modern', maxCount: 280, baseScale: 0.19, accentHex: 0xf0c9a0, darkHex: 0x1e293b, roughness: 0.62, metalness: 0.14 },
    { role: R.TANK, assetId: UNIT_ASSET_IDS.TANK_MODERN, rigProfileId: 'tracked_modern', maxCount: 220, baseScale: 0.27, accentHex: 0xd6d3d1, darkHex: 0x1e2024, roughness: 0.58, metalness: 0.22 },
    { role: R.ARTILLERY, assetId: UNIT_ASSET_IDS.ARTILLERY_MODERN, rigProfileId: 'tracked_modern', maxCount: 160, baseScale: 0.28, accentHex: 0xb8bec8, darkHex: 0x1f242b, roughness: 0.60, metalness: 0.20 },
    { role: R.AA_VEHICLE, assetId: UNIT_ASSET_IDS.AA_VEHICLE_MODERN, rigProfileId: 'aa_modern', maxCount: 120, baseScale: 0.29, accentHex: 0xe2e8f0, darkHex: 0x1c1f24, roughness: 0.58, metalness: 0.20 },
    { role: R.PIONEER, assetId: UNIT_ASSET_IDS.PIONEER_MODERN, rigProfileId: 'biped_modern', maxCount: 120, baseScale: 0.19, accentHex: 0x38bdf8, darkHex: 0x0f172a, roughness: 0.62, metalness: 0.14 },
    { role: R.CAPTAIN, assetId: UNIT_ASSET_IDS.CAPTAIN_MODERN, rigProfileId: 'biped_captain', maxCount: 96, baseScale: 0.20, accentHex: 0xfacc15, darkHex: 0x111827, roughness: 0.56, metalness: 0.24 },
    { role: R.WORKER, assetId: UNIT_ASSET_IDS.WORKER_MODERN, rigProfileId: 'biped_worker', maxCount: 260, baseScale: 0.19, accentHex: 0xfde047, darkHex: 0x1e3a5f, roughness: 0.64, metalness: 0.12 },
    { role: R.CIVILIAN, assetId: UNIT_ASSET_IDS.CIVILIAN_MODERN, rigProfileId: 'biped_civilian', maxCount: 420, baseScale: 0.19, accentHex: 0xf4cfa8, darkHex: 0x451a03, roughness: 0.66, metalness: 0.08 },
    { role: R.MILITIA, assetId: UNIT_ASSET_IDS.MILITIA_MODERN, rigProfileId: 'biped_modern', maxCount: 320, baseScale: 0.19, accentHex: 0xfed7aa, darkHex: 0x27272a, roughness: 0.66, metalness: 0.10 },
    { role: R.ARCHER, assetId: UNIT_ASSET_IDS.SNIPER_MODERN, rigProfileId: 'biped_modern', maxCount: 280, baseScale: 0.19, accentHex: 0x93c5fd, darkHex: 0x1e293b, roughness: 0.60, metalness: 0.18 },
    { role: R.CHARIOT, assetId: UNIT_ASSET_IDS.IFV_MODERN, rigProfileId: 'wheeled_ifv', maxCount: 200, baseScale: 0.28, accentHex: 0xcbd5e1, darkHex: 0x1c1f24, roughness: 0.56, metalness: 0.24 },
    { role: R.ROCKET_TROOPER, assetId: UNIT_ASSET_IDS.ROCKET_TROOPER_MODERN, rigProfileId: 'biped_rocket', maxCount: 260, baseScale: 0.19, accentHex: 0xfb923c, darkHex: 0x1f2937, roughness: 0.62, metalness: 0.16 },
    { role: R.VANGUARD, assetId: UNIT_ASSET_IDS.BREACHER_MODERN, rigProfileId: 'biped_modern', maxCount: 240, baseScale: 0.20, accentHex: 0x38bdf8, darkHex: 0x111827, roughness: 0.54, metalness: 0.26 },
    { role: R.SAM_VEHICLE, assetId: UNIT_ASSET_IDS.SAM_VEHICLE_MODERN, rigProfileId: 'aa_modern', maxCount: 120, baseScale: 0.27, accentHex: 0xf8fafc, darkHex: 0x1e293b, roughness: 0.54, metalness: 0.24 },
    { role: R.ZOMBIE, assetId: UNIT_ASSET_IDS.ZOMBIE_HORDE, rigProfileId: 'biped_zombie', maxCount: 480, baseScale: 0.19, accentHex: 0xa3e635, darkHex: 0x1f2920, roughness: 0.76, metalness: 0.08 },
]);

const ERA4_UNIT_ARCHETYPES = Object.freeze([
    { ...FIELD_GUN_ARCHETYPES[0], assetId: UNIT_ASSET_IDS.ANTI_TANK_GUN_SILICON },
    { ...FIELD_GUN_ARCHETYPES[1], assetId: UNIT_ASSET_IDS.FIELD_HOWITZER_SILICON },
    { role: R.RIFLEMAN, assetId: UNIT_ASSET_IDS.RIFLEMAN_SILICON, rigProfileId: 'biped_silicon_exo', maxCount: 900, baseScale: 0.19, accentHex: 0x67e8f9, darkHex: 0x0f172a, roughness: 0.34, metalness: 0.62, emissiveHex: 0x083344 },
    { role: R.ARCHER, assetId: UNIT_ASSET_IDS.SNIPER_SILICON, rigProfileId: 'biped_silicon_exo', maxCount: 280, baseScale: 0.19, accentHex: 0x38bdf8, darkHex: 0x0f172a, roughness: 0.32, metalness: 0.64, emissiveHex: 0x0c4a6e },
    { role: R.MG_TROOPER, assetId: UNIT_ASSET_IDS.MG_TROOPER_SILICON, rigProfileId: 'biped_silicon_exo', maxCount: 280, baseScale: 0.19, accentHex: 0x818cf8, darkHex: 0x0f172a, roughness: 0.34, metalness: 0.64, emissiveHex: 0x1e1b4b },
    { role: R.CHARIOT, assetId: UNIT_ASSET_IDS.IFV_SILICON, rigProfileId: 'hover_ifv', maxCount: 200, baseScale: 0.28, accentHex: 0x22d3ee, darkHex: 0x0f172a, roughness: 0.30, metalness: 0.68, emissiveHex: 0x083344 },
    { role: R.ROCKET_TROOPER, assetId: UNIT_ASSET_IDS.ROCKET_TROOPER_SILICON, rigProfileId: 'biped_rocket', maxCount: 260, baseScale: 0.19, accentHex: 0xa855f7, darkHex: 0x0f172a, roughness: 0.34, metalness: 0.62, emissiveHex: 0x3b0764 },
    { role: R.VANGUARD, assetId: UNIT_ASSET_IDS.VANGUARD_SILICON, rigProfileId: 'biped_silicon_aegis', maxCount: 240, baseScale: 0.20, accentHex: 0x67e8f9, darkHex: 0x0f172a, roughness: 0.30, metalness: 0.68, emissiveHex: 0x164e63 },
    { role: R.TANK, assetId: UNIT_ASSET_IDS.TANK_SILICON, rigProfileId: 'hover_railgun_tank', maxCount: 220, baseScale: 0.27, accentHex: 0x67e8f9, darkHex: 0x0f172a, roughness: 0.28, metalness: 0.72, emissiveHex: 0x083344 },
    { role: R.ARTILLERY, assetId: UNIT_ASSET_IDS.ARTILLERY_SILICON, rigProfileId: 'mlrs_carrier', maxCount: 160, baseScale: 0.28, accentHex: 0x38bdf8, darkHex: 0x0f172a, roughness: 0.32, metalness: 0.66, emissiveHex: 0x0c4a6e },
    { role: R.AA_VEHICLE, assetId: UNIT_ASSET_IDS.AA_VEHICLE_SILICON, rigProfileId: 'aa_silicon_pulse', maxCount: 120, baseScale: 0.29, accentHex: 0x818cf8, darkHex: 0x0f172a, roughness: 0.30, metalness: 0.68, emissiveHex: 0x1e1b4b },
    { role: R.SAM_VEHICLE, assetId: UNIT_ASSET_IDS.SAM_VEHICLE_SILICON, rigProfileId: 'aa_silicon_pulse', maxCount: 120, baseScale: 0.27, accentHex: 0x22d3ee, darkHex: 0x0f172a, roughness: 0.28, metalness: 0.70, emissiveHex: 0x083344 },
    { role: R.MILITIA, assetId: UNIT_ASSET_IDS.MILITIA_SILICON, rigProfileId: 'biped_silicon_exo', maxCount: 320, baseScale: 0.19, accentHex: 0x38bdf8, darkHex: 0x1e293b, roughness: 0.38, metalness: 0.56, emissiveHex: 0x0c4a6e },
    { role: R.PIONEER, assetId: UNIT_ASSET_IDS.PIONEER_SILICON, rigProfileId: 'biped_silicon_exo', maxCount: 120, baseScale: 0.19, accentHex: 0x67e8f9, darkHex: 0x0f172a, roughness: 0.34, metalness: 0.62, emissiveHex: 0x164e63 },
    { role: R.CAPTAIN, assetId: UNIT_ASSET_IDS.CAPTAIN_SILICON, rigProfileId: 'biped_captain', maxCount: 96, baseScale: 0.20, accentHex: 0x67e8f9, darkHex: 0x0f172a, roughness: 0.28, metalness: 0.74, emissiveHex: 0x164e63 },
    { role: R.WORKER, assetId: UNIT_ASSET_IDS.WORKER_SILICON, rigProfileId: 'biped_worker', maxCount: 260, baseScale: 0.19, accentHex: 0x38bdf8, darkHex: 0x0f172a, roughness: 0.38, metalness: 0.56, emissiveHex: 0x0c4a6e },
    { role: R.CIVILIAN, assetId: UNIT_ASSET_IDS.CIVILIAN_SILICON, rigProfileId: 'biped_civilian', maxCount: 420, baseScale: 0.19, accentHex: 0x7dd3fc, darkHex: 0x1e293b, roughness: 0.40, metalness: 0.46, emissiveHex: 0x0c4a6e },
    { role: R.ZOMBIE, assetId: UNIT_ASSET_IDS.ZOMBIE_HORDE_SILICON, rigProfileId: 'biped_zombie', maxCount: 480, baseScale: 0.19, accentHex: 0xa3e635, darkHex: 0x1f2920, roughness: 0.76, metalness: 0.08 },
]);

export const DEFAULT_ART_ASSET_MANIFEST = Object.freeze({
    schemaVersion: 2,
    packId: 'silicon-hegemony-default-procedural',
    packVersion: '2.0.0',
    description: '5-Era decoupled art, rig, turret & projectile visual manifest (procedural PBR fallback + GLB/glTF slot override ready)',

    // 1. 全 5 时代单位合批桶清单（每个时代拥有专属建模、骨骼档案与材质质感！）
    unitEraArchetypes: Object.freeze({
        0: Object.freeze([...ERA0_UNIT_ARCHETYPES, medicArchetype(UNIT_ASSET_IDS.MEDIC_EARLY), technicianArchetype(UNIT_ASSET_IDS.REPAIR_TECHNICIAN_PRIMITIVE)]),
        1: Object.freeze([...ERA1_UNIT_ARCHETYPES, medicArchetype(UNIT_ASSET_IDS.MEDIC_CLASSICAL), technicianArchetype(UNIT_ASSET_IDS.REPAIR_TECHNICIAN_CLASSICAL)]),
        2: Object.freeze([...ERA2_UNIT_ARCHETYPES, medicArchetype(UNIT_ASSET_IDS.MEDIC_INDUSTRIAL), technicianArchetype(UNIT_ASSET_IDS.REPAIR_TECHNICIAN_INDUSTRIAL)]),
        3: Object.freeze([...ERA3_UNIT_ARCHETYPES, medicArchetype(UNIT_ASSET_IDS.MEDIC_MODERN), technicianArchetype(UNIT_ASSET_IDS.REPAIR_TECHNICIAN)]),
        4: Object.freeze([...ERA4_UNIT_ARCHETYPES, medicArchetype(UNIT_ASSET_IDS.MEDIC_SILICON), technicianArchetype(UNIT_ASSET_IDS.REPAIR_TECHNICIAN_SILICON)]),
    }),

    // 向后兼容视图（供既有调用方/测试读取现代与古代基础合批桶）
    unitBuckets: Object.freeze({
        modern: ERA3_UNIT_ARCHETYPES,
        ancient: Object.freeze([
            ERA0_UNIT_ARCHETYPES[0],  // SPEARMAN_ANCIENT (RIFLEMAN)
            ERA1_UNIT_ARCHETYPES[2],  // CROSSBOW_CLASSICAL (MG_TROOPER)
            ERA0_UNIT_ARCHETYPES[1],  // ARCHER_ANCIENT (ARCHER)
            ERA0_UNIT_ARCHETYPES[3],  // CHARIOT_ANCIENT (CHARIOT)
            ERA0_UNIT_ARCHETYPES[4],  // JAVELIN_ANCIENT (ROCKET_TROOPER)
            ERA0_UNIT_ARCHETYPES[5],  // SHIELDBEARER_ANCIENT (VANGUARD)
            ERA1_UNIT_ARCHETYPES[6],  // CAVALRY_ANCIENT (TANK)
            ERA1_UNIT_ARCHETYPES[7],  // CATAPULT_ANCIENT (ARTILLERY)
            ERA0_UNIT_ARCHETYPES[10], // CLUB_MILITIA_ANCIENT (MILITIA)
            ERA0_UNIT_ARCHETYPES[12], // TRIBAL_CHIEF_ANCIENT (CAPTAIN)
            ERA0_UNIT_ARCHETYPES[15], // ZOMBIE_HORDE (ZOMBIE)
        ]),
    }),

    // 2. 建筑设施时代路由表
    siteArchetypes: Object.freeze([
        ...Object.keys(INDUSTRY_SITE_PROFILES).map((siteKind) => ({ siteKind, minEra: 0, maxEra: 9, assetId: `site.${siteKind}`, roughness: 0.76, metalness: 0.16 })),
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: true, minEra: 0, maxEra: 0, assetId: SITE_ASSET_IDS.CAPITAL_PRIMITIVE, roughness: 0.86, metalness: 0.04 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: true, minEra: 1, maxEra: 1, assetId: SITE_ASSET_IDS.CAPITAL_CLASSICAL, roughness: 0.78, metalness: 0.10 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: true, minEra: 2, maxEra: 3, assetId: SITE_ASSET_IDS.CAPITAL_MODERN, roughness: 0.62, metalness: 0.16 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: true, minEra: 4, maxEra: 9, assetId: SITE_ASSET_IDS.CAPITAL_SILICON, roughness: 0.34, metalness: 0.62 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: false, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.TOWN_ANCIENT, roughness: 0.82, metalness: 0.06 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: false, minEra: 2, maxEra: 3, assetId: SITE_ASSET_IDS.TOWN_MODERN, roughness: 0.64, metalness: 0.14 },
        { siteKind: WORLD_SITE_KINDS.CITY, isCapital: false, minEra: 4, maxEra: 9, assetId: SITE_ASSET_IDS.TOWN_SILICON, roughness: 0.34, metalness: 0.60 },
        { siteKind: WORLD_SITE_KINDS.FARMSTEAD, minEra: 0, maxEra: 3, assetId: SITE_ASSET_IDS.FARMSTEAD_ANCIENT, roughness: 0.86, metalness: 0.04 },
        { siteKind: WORLD_SITE_KINDS.FARMSTEAD, minEra: 4, maxEra: 9, assetId: SITE_ASSET_IDS.FARMSTEAD_SILICON, roughness: 0.42, metalness: 0.45 },
        { siteKind: WORLD_SITE_KINDS.GRANARY, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.GRANARY_ANCIENT, roughness: 0.86, metalness: 0.04 },
        { siteKind: WORLD_SITE_KINDS.GRANARY, minEra: 2, maxEra: 9, assetId: SITE_ASSET_IDS.GRANARY_MODERN, roughness: 0.48, metalness: 0.42 },
        { siteKind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.WAREHOUSE_ANCIENT, roughness: 0.86, metalness: 0.04 },
        { siteKind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, minEra: 2, maxEra: 9, assetId: SITE_ASSET_IDS.WAREHOUSE_MODERN, roughness: 0.62, metalness: 0.28 },
        { siteKind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.RESIDENTIAL_ANCIENT, roughness: 0.88, metalness: 0.03 },
        { siteKind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, minEra: 2, maxEra: 3, assetId: SITE_ASSET_IDS.RESIDENTIAL_MODERN, roughness: 0.64, metalness: 0.08 },
        { siteKind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, minEra: 4, maxEra: 9, assetId: SITE_ASSET_IDS.RESIDENTIAL_SILICON, roughness: 0.36, metalness: 0.54 },
        { siteKind: WORLD_SITE_KINDS.HOSPITAL, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.HOSPITAL, roughness: 0.82, metalness: 0.06 },
        { siteKind: WORLD_SITE_KINDS.REPAIR_WORKSHOP, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.REPAIR_WORKSHOP, roughness: 0.81, metalness: 0.19 },
        { siteKind: WORLD_SITE_KINDS.FORTIFICATION, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.FORT_ANCIENT, roughness: 0.85, metalness: 0.05 },
        { siteKind: WORLD_SITE_KINDS.FORTIFICATION, minEra: 2, maxEra: 3, assetId: SITE_ASSET_IDS.FORT_MODERN, roughness: 0.76, metalness: 0.24 },
        { siteKind: WORLD_SITE_KINDS.FORTIFICATION, minEra: 4, maxEra: 9, assetId: SITE_ASSET_IDS.FORT_SILICON, roughness: 0.36, metalness: 0.66 },
        { siteKind: WORLD_SITE_KINDS.TIMBER_BARRICADE, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.TIMBER_BARRICADE, roughness: 0.87, metalness: 0.04 },
        { siteKind: WORLD_SITE_KINDS.SANDBAG_WALL, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.SANDBAG_WALL, roughness: 0.90, metalness: 0.02 },
        { siteKind: WORLD_SITE_KINDS.CITY_WALL, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.CITY_WALL, roughness: 0.82, metalness: 0.08 },
        { siteKind: WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.SANDBAG_EMPLACEMENT, roughness: 0.91, metalness: 0.02 },
        { siteKind: WORLD_SITE_KINDS.CONCRETE_BUNKER, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.CONCRETE_BUNKER, roughness: 0.72, metalness: 0.18 },
        { siteKind: WORLD_SITE_KINDS.LANDMINE, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.LANDMINE, roughness: 0.64, metalness: 0.34 },
        { siteKind: WORLD_SITE_KINDS.BARRACKS, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.BARRACKS, roughness: 0.72, metalness: 0.14 },
        { siteKind: WORLD_SITE_KINDS.MILITARY_FACTORY, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.MIL_FACTORY, roughness: 0.66, metalness: 0.34 },
        { siteKind: WORLD_SITE_KINDS.CIVILIAN_FACTORY, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.CIV_FACTORY, roughness: 0.60, metalness: 0.24 },
        { siteKind: WORLD_SITE_KINDS.AMMO_DEPOT, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.AMMO_DEPOT, roughness: 0.76, metalness: 0.20 },
        { siteKind: WORLD_SITE_KINDS.FUEL_DEPOT, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.FUEL_DEPOT, roughness: 0.44, metalness: 0.48 },
        { siteKind: WORLD_SITE_KINDS.SUPPLY_DEPOT, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.SUPPLY_DEPOT, roughness: 0.68, metalness: 0.22 },
        { siteKind: WORLD_SITE_KINDS.AIRBASE, hasRunway: true, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.AIRFIELD_APRON, roughness: 0.64, metalness: 0.30 },
        { siteKind: WORLD_SITE_KINDS.AIRBASE, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.AIRBASE, roughness: 0.64, metalness: 0.30 },
        { siteKind: WORLD_SITE_KINDS.NAVAL_BASE, minEra: 0, maxEra: 1, assetId: SITE_ASSET_IDS.NAVAL_BASE_ANCIENT, roughness: 0.84, metalness: 0.05 },
        { siteKind: WORLD_SITE_KINDS.NAVAL_BASE, minEra: 2, maxEra: 9, assetId: SITE_ASSET_IDS.NAVAL_BASE, roughness: 0.66, metalness: 0.26 },
        { siteKind: WORLD_SITE_KINDS.SERVER_NODE, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.SERVER_NODE, roughness: 0.32, metalness: 0.68 },
        { siteKind: WORLD_SITE_KINDS.PROPAGANDA_TOWER, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.SERVER_NODE, roughness: 0.32, metalness: 0.68 },
        { siteKind: WORLD_SITE_KINDS.MISSILE_SILO, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.MISSILE_SILO, roughness: 0.56, metalness: 0.42 },
        { siteKind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.AIR_DEFENSE_SAM, roughness: 0.54, metalness: 0.42 },
        { siteKind: WORLD_SITE_KINDS.AA_MG_TURRET, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.AA_MG_TURRET, roughness: 0.70, metalness: 0.30 },
        { siteKind: WORLD_SITE_KINDS.MOTOR_POOL, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.MOTOR_POOL, roughness: 0.76, metalness: 0.18 },
        { siteKind: WORLD_SITE_KINDS.FARMLAND, minEra: 0, maxEra: 9, assetId: SITE_ASSET_IDS.FARMLAND, roughness: 0.90, metalness: 0.02 },
    ]),

    ruinAsset: Object.freeze({
        assetId: SITE_ASSET_IDS.RUIN_RUBBLE,
        roughness: 0.92,
        metalness: 0.06,
    }),

    // 3. 资产来源表（支持按任意 assetId 覆盖为外部 GLB）
    assets: Object.freeze({
        [CONVOY_ASSET_IDS.WOODEN_CART]: { source: 'procedural', schema: 'horse_cart' },
        [CONVOY_ASSET_IDS.SUPPORT_TRUCK]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.LOCOMOTIVE]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.CARGO_WAGON]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.FUEL_TANKER]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.MUNITIONS_BOXCAR]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.CARGO_PLANE]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.STRIKE_DRONE]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.AIRDROP_CRATE]: { source: 'procedural', schema: 'airdrop_crate' },
        [CONVOY_ASSET_IDS.WOODEN_FERRY]: { source: 'procedural', schema: 'vehicle_tri' },
        [CONVOY_ASSET_IDS.MODERN_FERRY]: { source: 'procedural', schema: 'vehicle_tri' },
        [PROJECTILE_ASSET_IDS.TACTICAL_MISSILE]: { source: 'procedural', schema: 'missile_tri' },
        [PROJECTILE_ASSET_IDS.SAM_MISSILE]: { source: 'procedural', schema: 'missile_tri' },
        [PROJECTILE_ASSET_IDS.ARROW_SHAFT]: { source: 'procedural', schema: 'projectile_single' },
        [PROJECTILE_ASSET_IDS.CROSSBOW_BOLT]: { source: 'procedural', schema: 'projectile_single' },
        [PROJECTILE_ASSET_IDS.JAVELIN_SPEAR]: { source: 'procedural', schema: 'projectile_single' },
        [PROJECTILE_ASSET_IDS.BOULDER_ROCK]: { source: 'procedural', schema: 'projectile_single' },
        [PROJECTILE_ASSET_IDS.AT_ROCKET_ROUND]: { source: 'procedural', schema: 'projectile_single' },
        [PROJECTILE_ASSET_IDS.RAILGUN_SLUG]: { source: 'procedural', schema: 'projectile_single' },
        [SITE_TURRET_ASSET_IDS.AA_MG]: { source: 'procedural', schema: 'turret_pair' },
        [SITE_TURRET_ASSET_IDS.SAM]: { source: 'procedural', schema: 'turret_pair' },
        [SITE_TURRET_ASSET_IDS.MISSILE_SILO]: { source: 'procedural', schema: 'turret_pair' },
        [TACTICAL_UNIT_ASSET_IDS.INFANTRY]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.ARMOR]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.ARTILLERY]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.SUPPORT]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.BOARD_EVENT_CARRIER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.AIRCRAFT]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.CARRIER_FIGHTER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.BOMBER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.NAVAL]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.STRATEGIC_SHIP]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.DESTROYER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.SUBMARINE]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.CARRIER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.ANTI_SUBMARINE_SHIP]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.HELICOPTER]: { source: 'procedural', schema: 'vehicle_tri' },
        [TACTICAL_UNIT_ASSET_IDS.MOBILE_MISSILE_LAUNCHER]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.CAPITAL_CITADEL]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.FORTIFICATION]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.AIR_DEFENSE]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.MISSILE_SILO]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.MILITARY_FACTORY]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.CIVILIAN_FACTORY]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.SUPPLY_DEPOT]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.SERVER_NODE]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.AIRBASE]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.NAVAL_BASE]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.URBAN_DISTRICT]: { source: 'procedural', schema: 'vehicle_tri' },
        [STRUCTURE_ASSET_IDS.RAIL_STATION]: { source: 'procedural', schema: 'vehicle_tri' },
    }),

    // 4. 骨骼动画档案库、发射物视觉配方库、3A 受击/战损 VFX 配方与视觉色板
    rigProfiles: DEFAULT_UNIT_RIG_PROFILES,
    projectileVisuals: DEFAULT_PROJECTILE_VISUAL_PROFILES,
    vfxProfiles: Object.freeze({
        units: DEFAULT_UNIT_VFX_PROFILES,
        convoys: DEFAULT_CONVOY_VFX_PROFILES,
    }),
    palettes: DEFAULT_UNIT_PALETTE_PROFILES,
});

function mergeUnitBucketList(baseList, patchMap) {
    if (!patchMap || typeof patchMap !== 'object') {
        return baseList.map((item) => ({ ...item }));
    }
    return baseList.map((item) => {
        const override = patchMap[item.assetId];
        return override && typeof override === 'object'
            ? { ...item, ...override, role: item.role, assetId: item.assetId }
            : { ...item };
    });
}

/**
 * 将外部 art-manifest.json 覆盖补丁与内置默认清单安全合并，输出标准只读运行时配置。
 */
export function mergeArtAssetManifest(baseManifest, externalPatch) {
    const base = baseManifest || DEFAULT_ART_ASSET_MANIFEST;
    const patch = externalPatch && typeof externalPatch === 'object' ? externalPatch : {};

    const mergedAssets = { ...(base.assets || {}) };
    if (patch.assets && typeof patch.assets === 'object') {
        for (const [assetId, entry] of Object.entries(patch.assets)) {
            if (!entry || typeof entry !== 'object') continue;
            mergedAssets[assetId] = {
                ...(mergedAssets[assetId] || {}),
                ...(entry.source === 'procedural' ? { url: null, rigSockets: null, transform: null } : {}),
                ...structuredClone(entry),
            };
        }
    }

    const baseEraMap = base.unitEraArchetypes || DEFAULT_ART_ASSET_MANIFEST.unitEraArchetypes;
    const rigProfiles = mergeRigProfileMap(base.rigProfiles, patch.rigProfiles);
    const mergedEraArchetypes = {};
    for (let era = 0; era <= 4; era += 1) {
        const baseList = baseEraMap[era] || [];
        const eraPatch = patch.unitEraOverrides?.[era] || patch.unitOverrides;
        mergedEraArchetypes[era] = mergeUnitBucketList(baseList, eraPatch);
        for (const [index, unit] of mergedEraArchetypes[era].entries()) {
            const before = base.rigProfiles[baseList[index].rigProfileId];
            const after = rigProfiles[unit.rigProfileId];
            if (!after || before?.locomotion !== after.locomotion) {
                throw new TypeError(`Incompatible rig "${unit.rigProfileId}" for asset "${unit.assetId}"`);
            }
        }
    }

    const mergedSiteArchetypes = (base.siteArchetypes || []).map((rule) => {
        const override = patch.siteOverrides?.[rule.assetId];
        return override && typeof override === 'object'
            ? { ...rule, ...override, assetId: rule.assetId }
            : { ...rule };
    });

    return {
        schemaVersion: Number(patch.schemaVersion) || base.schemaVersion || 2,
        packId: typeof patch.packId === 'string' && patch.packId.trim() ? patch.packId.trim() : base.packId,
        packVersion: typeof patch.packVersion === 'string' && patch.packVersion.trim() ? patch.packVersion.trim() : base.packVersion,
        description: typeof patch.description === 'string' ? patch.description : base.description,
        unitEraArchetypes: mergedEraArchetypes,
        unitPresentation: mergeUnitPresentation(base.unitPresentation, patch.unitPresentation, mergedEraArchetypes),
        unitBuckets: {
            modern: mergeUnitBucketList(base.unitBuckets?.modern || ERA3_UNIT_ARCHETYPES, patch.unitOverrides),
            ancient: mergeUnitBucketList(base.unitBuckets?.ancient || DEFAULT_ART_ASSET_MANIFEST.unitBuckets.ancient, patch.unitOverrides),
        },
        siteArchetypes: mergedSiteArchetypes,
        ruinAsset: { ...(base.ruinAsset || {}), ...(patch.ruinAsset || {}) },
        assets: mergedAssets,
        rigProfiles,
        projectileVisuals: mergeProjectileVisualProfileMap(base.projectileVisuals, patch.projectileVisuals),
        vfxProfiles: {
            units: mergeVfxProfileMap(base.vfxProfiles?.units, patch.vfxProfiles?.units),
            convoys: mergeVfxProfileMap(base.vfxProfiles?.convoys, patch.vfxProfiles?.convoys),
        },
        palettes: {
            ...(base.palettes || DEFAULT_UNIT_PALETTE_PROFILES),
            ...(patch.palettes && typeof patch.palettes === 'object' ? patch.palettes : {}),
        },
    };
}
