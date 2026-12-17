/**
 * @file projectileVisualCatalog.js
 * @description 声明式发射物、枪口/炮口发射特效、3D 锥形丝带拖尾与命中特效配方库（按 WEAPON_STYLE_CODES 精准区分全 5 时代 × 全兵种）：
 * - 原始木箭（暖棕木杆+淡羽风迹）、古典长弓（金羽高速箭矢）、重弩钢矢（短粗钢锥+亮银尾风）、石尖/青铜标枪（长矛翻飞+金色轨迹）、投石巨石（翻滚灰岩+尘烟尾）；
 * - 蒸汽工业黑火药燧发/栓动步枪（明亮橙黄枪口火+白灰黑火药硝烟）、马克沁重机枪（连绵金红火链）、蒸汽装甲车机关炮（红橙曳光）、陆地战舰火炮（厚重炮口黑烟+红炽铁弹）、工业野战榴弹炮（长弧橙火炮弹+重烟）；
 * - 现代突击步枪（锐利金黄曳光）、现代狙击（亮白银蓝超音速气浪）、现代班用机枪（密集橙黄弹幕）、步战车30mm机关炮（高亮橘黄长曳光）、肩扛RPG（明显尾部喷焰背爆+尾烟柱）、破门霰弹（宽口炽热火扇）、现代MBT穿甲弹（炽白穿甲长矢）、自行榴弹炮（金红大口径弹丸）、现代CIWS近防炮（极密琥珀火链）、现代SAM导弹（红白导引弹体+双层尾烟）；
 * - 硅基外骨骼脉冲步枪（电光青脉冲针+离子火花）、激光脉冲狙击（刺目青白超长射线）、高斯旋转机枪（高速电青弹链+电磁电弧）、悬浮战车双联等离子炮（亮青紫等离子弹团）、反装甲等离子火箭（青紫离子推进弹）、磁浮轨炮（炫目冰蓝超高速实心轨弹+强电容电弧闪）、精准多管火箭（蓝青智能集束弹）、脉冲防空炮（高能紫青火链）、激光防空系统（笔直高能青白激光束）！
 */

import { PROJECTILE_KINDS, WEAPON_STYLE_CODES } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';

export const DEFAULT_PROJECTILE_VISUAL_PROFILES = Object.freeze({
    [WEAPON_STYLE_CODES.DEFAULT]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfde047,
        glowColorHex: 0xf59e0b,
        scale: [0.95, 0.95, 1.0],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xf59e0b, width: 0.011, opacity: 0.56, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfde047, scale: 0.85, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf59e0b, sparks: 4, debrisKind: 'default', volumeScale: 1.0, lightningCount: 0 },
    }),

    // ─── Era 0 & Era 1：弓箭、重弩、标枪、投石巨石 ───
    [WEAPON_STYLE_CODES.ARROW_PRIMITIVE]: Object.freeze({
        meshKind: 'arrow',
        coreColorHex: 0xc2935b,
        glowColorHex: 0xfef3c7,
        scale: [1.0, 1.0, 1.0],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef3c7, tailColorHex: 0xd6d3d1, width: 0.008, opacity: 0.36, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfef3c7, scale: 0.45, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xd97706, sparks: 2, debrisKind: 'wood', volumeScale: 0.75, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.ARROW_LONGBOW]: Object.freeze({
        meshKind: 'arrow',
        coreColorHex: 0xeab308,
        glowColorHex: 0xfef08a,
        scale: [1.05, 1.05, 1.18],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xfde68a, width: 0.010, opacity: 0.48, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfef08a, scale: 0.52, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf59e0b, sparks: 3, debrisKind: 'wood', volumeScale: 0.85, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.CROSSBOW_BOLT]: Object.freeze({
        meshKind: 'crossbow_bolt',
        coreColorHex: 0xd1d5db,
        glowColorHex: 0xf8fafc,
        scale: [1.05, 1.05, 1.0],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xf8fafc, tailColorHex: 0x94a3b8, width: 0.011, opacity: 0.58, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xe2e8f0, scale: 0.55, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xe2e8f0, sparks: 4, debrisKind: 'default', volumeScale: 0.9, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.JAVELIN_FLINT]: Object.freeze({
        meshKind: 'javelin',
        coreColorHex: 0xd97706,
        glowColorHex: 0xfbbf24,
        scale: [1.0, 1.0, 1.0],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfde68a, tailColorHex: 0xb45309, width: 0.012, opacity: 0.52, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfbbf24, scale: 0.6, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xd97706, sparks: 4, debrisKind: 'wood', volumeScale: 1.0, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.JAVELIN_PILUM]: Object.freeze({
        meshKind: 'javelin',
        coreColorHex: 0xf59e0b,
        glowColorHex: 0xfef08a,
        scale: [1.12, 1.12, 1.16],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xd97706, width: 0.014, opacity: 0.62, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfde047, scale: 0.68, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf59e0b, sparks: 5, debrisKind: 'default', volumeScale: 1.05, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.BOULDER_CATAPULT]: Object.freeze({
        meshKind: 'boulder',
        coreColorHex: 0x9ca3af,
        glowColorHex: 0x78716c,
        scale: [1.15, 1.15, 1.15],
        spinSpeed: 6.5,
        isEnergy: false,
        ribbon: { headColorHex: 0xd6d3d1, tailColorHex: 0x78716c, width: 0.024, opacity: 0.42, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xd6d3d1, scale: 0.9, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0x78716c, sparks: 6, debrisKind: 'stone', volumeScale: 1.18, lightningCount: 0 },
    }),

    // ─── Era 2：蒸汽工业黑火药、马克沁、装甲车、陆地战舰、工业榴弹炮与高炮 ───
    [WEAPON_STYLE_CODES.MUSKET_INDUSTRIAL]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfbbf24,
        glowColorHex: 0xf97316,
        scale: [1.05, 1.05, 0.92],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xd6d3d1, width: 0.012, opacity: 0.56, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xfb923c, scale: 1.05, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 4, debrisKind: 'default', volumeScale: 0.95, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.SNIPER_INDUSTRIAL]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfef9c3,
        glowColorHex: 0xf59e0b,
        scale: [0.95, 0.95, 1.48],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfffbeb, tailColorHex: 0xd6d3d1, width: 0.014, opacity: 0.68, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xfef08a, scale: 1.15, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xfde047, sparks: 5, debrisKind: 'default', volumeScale: 1.0, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.MG_MAXIM]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xf97316,
        glowColorHex: 0xfde047,
        scale: [1.02, 1.02, 1.16],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfdba74, tailColorHex: 0xea580c, width: 0.013, opacity: 0.66, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xf97316, scale: 1.0, smokePuffs: 1, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 4, debrisKind: 'default', volumeScale: 0.95, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.AUTOCANNON_STEAM]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfb923c,
        glowColorHex: 0xf59e0b,
        scale: [1.22, 1.22, 1.38],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfed7aa, tailColorHex: 0xc2410c, width: 0.016, opacity: 0.70, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.2, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 6, debrisKind: 'default', volumeScale: 1.05, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.AT_GRENADE_INDUSTRIAL]: Object.freeze({
        meshKind: 'at_rocket',
        coreColorHex: 0xf97316,
        glowColorHex: 0xfde047,
        scale: [0.95, 0.95, 0.92],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0x78716c, width: 0.018, opacity: 0.66, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xfb923c, scale: 1.25, smokePuffs: 3, smokeDark: false, backblast: true, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 8, debrisKind: 'default', volumeScale: 1.15, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.STORMTROOPER_SHOT]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfb923c,
        glowColorHex: 0xfef08a,
        scale: [1.32, 1.08, 0.82],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xf97316, width: 0.017, opacity: 0.64, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xfb923c, scale: 1.35, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 6, debrisKind: 'default', volumeScale: 1.05, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.LANDSHIP_CANNON]: Object.freeze({
        meshKind: 'shell',
        coreColorHex: 0xf97316,
        glowColorHex: 0xfef08a,
        scale: [1.18, 1.18, 1.18],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfdba74, tailColorHex: 0x57534e, width: 0.022, opacity: 0.68, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.55, smokePuffs: 4, smokeDark: true, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 9, debrisKind: 'stone', volumeScale: 1.15, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.HOWITZER_INDUSTRIAL]: Object.freeze({
        meshKind: 'shell',
        coreColorHex: 0xea580c,
        glowColorHex: 0xfbbf24,
        scale: [1.26, 1.26, 1.32],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfed7aa, tailColorHex: 0x57534e, width: 0.024, opacity: 0.62, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.75, smokePuffs: 5, smokeDark: true, backblast: false, electricArc: false },
        impact: { colorHex: 0xea580c, sparks: 12, debrisKind: 'stone', volumeScale: 1.22, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.FLAK_STEAM]: Object.freeze({
        meshKind: 'shell',
        coreColorHex: 0xfbbf24,
        glowColorHex: 0xf97316,
        scale: [0.95, 0.95, 1.15],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0x475569, width: 0.017, opacity: 0.64, doubleLayer: false, smokeLike: true },
        muzzle: { colorHex: 0xfbbf24, scale: 1.35, smokePuffs: 3, smokeDark: true, backblast: false, electricArc: false },
        impact: { colorHex: 0x334155, sparks: 8, debrisKind: 'default', volumeScale: 1.15, lightningCount: 0 },
    }),

    // ─── Era 3：现代机械化（各兵种专属弹形、枪口火与拖尾） ───
    [WEAPON_STYLE_CODES.RIFLE_MODERN]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfde047,
        glowColorHex: 0xf59e0b,
        scale: [0.95, 0.95, 1.15],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xf59e0b, width: 0.010, opacity: 0.54, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfde047, scale: 0.85, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xfde047, sparks: 4, debrisKind: 'default', volumeScale: 0.95, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.SNIPER_MODERN]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xf8fafc,
        glowColorHex: 0x93c5fd,
        scale: [0.82, 0.82, 1.85],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xffffff, tailColorHex: 0x93c5fd, width: 0.013, opacity: 0.78, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfffbeb, scale: 1.05, smokePuffs: 1, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xe0f2fe, sparks: 6, debrisKind: 'default', volumeScale: 1.0, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.MG_MODERN]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfbbf24,
        glowColorHex: 0xf97316,
        scale: [1.05, 1.05, 1.28],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xf97316, width: 0.013, opacity: 0.64, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfbbf24, scale: 1.0, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf59e0b, sparks: 4, debrisKind: 'default', volumeScale: 0.95, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.AUTOCANNON_IFV]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfdba74,
        glowColorHex: 0xea580c,
        scale: [1.26, 1.26, 1.56],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfff7ed, tailColorHex: 0xf97316, width: 0.016, opacity: 0.76, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xf97316, scale: 1.25, smokePuffs: 1, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 7, debrisKind: 'default', volumeScale: 1.05, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.AT_ROCKET_MODERN]: Object.freeze({
        meshKind: 'at_rocket',
        coreColorHex: 0xf97316,
        glowColorHex: 0xfef08a,
        scale: [1.08, 1.08, 1.14],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xd6d3d1, width: 0.022, opacity: 0.80, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.4, smokePuffs: 4, smokeDark: false, backblast: true, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 10, debrisKind: 'default', volumeScale: 1.18, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.BREACHER_SHOTGUN]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfef08a,
        glowColorHex: 0xf97316,
        scale: [1.45, 1.12, 0.72],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfffbeb, tailColorHex: 0xf97316, width: 0.018, opacity: 0.70, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfbbf24, scale: 1.45, smokePuffs: 2, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 7, debrisKind: 'default', volumeScale: 1.05, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.TANK_MBT_AP]: Object.freeze({
        meshKind: 'shell',
        coreColorHex: 0xfffbeb,
        glowColorHex: 0xf97316,
        scale: [1.05, 1.05, 1.42],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfffbeb, tailColorHex: 0xf97316, width: 0.019, opacity: 0.84, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfbbf24, scale: 1.65, smokePuffs: 3, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 10, debrisKind: 'default', volumeScale: 1.15, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.SPG_HOWITZER]: Object.freeze({
        meshKind: 'shell',
        coreColorHex: 0xf97316,
        glowColorHex: 0xfde047,
        scale: [1.22, 1.22, 1.38],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xea580c, width: 0.024, opacity: 0.74, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.85, smokePuffs: 4, smokeDark: true, backblast: false, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 14, debrisKind: 'stone', volumeScale: 1.25, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.AA_CIWS_MODERN]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xfef08a,
        glowColorHex: 0xf97316,
        scale: [0.98, 0.98, 1.48],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfffbeb, tailColorHex: 0xf97316, width: 0.013, opacity: 0.82, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0xfde047, scale: 1.1, smokePuffs: 1, smokeDark: false, backblast: false, electricArc: false },
        impact: { colorHex: 0xfbbf24, sparks: 6, debrisKind: 'default', volumeScale: 1.0, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.SAM_MODERN]: Object.freeze({
        meshKind: 'sam_missile',
        coreColorHex: 0xf8fafc,
        glowColorHex: 0xf97316,
        scale: [1.0, 1.0, 1.0],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xe2e8f0, width: 0.026, opacity: 0.85, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.5, smokePuffs: 4, smokeDark: false, backblast: true, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 12, debrisKind: 'default', volumeScale: 1.2, lightningCount: 0 },
    }),

    // ─── Era 4：硅基霸权（离子脉冲、激光狙击、高斯弹链、等离子火箭、磁浮轨炮、精准多管火箭、激光防空） ───
    [WEAPON_STYLE_CODES.PLASMA_EXO_RIFLE]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0x67e8f9,
        glowColorHex: 0x06b6d4,
        scale: [0.95, 0.95, 1.38],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xecfeff, tailColorHex: 0x06b6d4, width: 0.013, opacity: 0.82, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0x22d3ee, scale: 0.95, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x22d3ee, sparks: 5, debrisKind: 'energy', volumeScale: 1.0, lightningCount: 1 },
    }),
    [WEAPON_STYLE_CODES.LASER_PULSE_SNIPER]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xe0f2fe,
        glowColorHex: 0x38bdf8,
        scale: [0.80, 0.80, 2.35],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xffffff, tailColorHex: 0x38bdf8, width: 0.016, opacity: 0.92, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0x7dd3fc, scale: 1.25, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x38bdf8, sparks: 8, debrisKind: 'energy', volumeScale: 1.08, lightningCount: 2 },
    }),
    [WEAPON_STYLE_CODES.GAUSS_ROTARY_MG]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0x38bdf8,
        glowColorHex: 0x818cf8,
        scale: [1.05, 1.05, 1.48],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xbae6fd, tailColorHex: 0x6366f1, width: 0.014, opacity: 0.82, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0x38bdf8, scale: 1.15, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x6366f1, sparks: 6, debrisKind: 'energy', volumeScale: 1.0, lightningCount: 1 },
    }),
    [WEAPON_STYLE_CODES.HOVER_PLASMA_CANNON]: Object.freeze({
        meshKind: 'railgun_slug',
        coreColorHex: 0x67e8f9,
        glowColorHex: 0xa855f7,
        scale: [0.92, 0.92, 1.05],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xe0f2fe, tailColorHex: 0xa855f7, width: 0.018, opacity: 0.86, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0x38bdf8, scale: 1.35, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0xa855f7, sparks: 8, debrisKind: 'energy', volumeScale: 1.12, lightningCount: 2 },
    }),
    [WEAPON_STYLE_CODES.PLASMA_AT_MISSILE]: Object.freeze({
        meshKind: 'at_rocket',
        coreColorHex: 0x38bdf8,
        glowColorHex: 0xc084fc,
        scale: [1.12, 1.12, 1.22],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xecfeff, tailColorHex: 0x818cf8, width: 0.022, opacity: 0.88, doubleLayer: true, smokeLike: false },
        muzzle: { colorHex: 0x38bdf8, scale: 1.45, smokePuffs: 1, smokeDark: false, backblast: true, electricArc: true },
        impact: { colorHex: 0x38bdf8, sparks: 12, debrisKind: 'energy', volumeScale: 1.22, lightningCount: 2 },
    }),
    [WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG]: Object.freeze({
        meshKind: 'railgun_slug',
        coreColorHex: 0xecfeff,
        glowColorHex: 0x06b6d4,
        scale: [1.22, 1.22, 1.75],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xffffff, tailColorHex: 0x06b6d4, width: 0.026, opacity: 0.96, doubleLayer: true, smokeLike: false },
        muzzle: { colorHex: 0x67e8f9, scale: 1.9, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x22d3ee, sparks: 14, debrisKind: 'energy', volumeScale: 1.30, lightningCount: 3 },
    }),
    [WEAPON_STYLE_CODES.MLRS_SMART_ROCKET]: Object.freeze({
        meshKind: 'tactical_missile',
        coreColorHex: 0x38bdf8,
        glowColorHex: 0x22d3ee,
        scale: [0.76, 0.76, 0.76],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xecfeff, tailColorHex: 0x0ea5e9, width: 0.024, opacity: 0.88, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0x38bdf8, scale: 1.65, smokePuffs: 3, smokeDark: false, backblast: true, electricArc: true },
        impact: { colorHex: 0x22d3ee, sparks: 14, debrisKind: 'energy', volumeScale: 1.28, lightningCount: 2 },
    }),
    [WEAPON_STYLE_CODES.PULSE_AA_BOLT]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xa5f3fc,
        glowColorHex: 0x818cf8,
        scale: [1.05, 1.05, 1.78],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xecfeff, tailColorHex: 0x818cf8, width: 0.015, opacity: 0.86, doubleLayer: false, smokeLike: false },
        muzzle: { colorHex: 0x67e8f9, scale: 1.25, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x818cf8, sparks: 8, debrisKind: 'energy', volumeScale: 1.08, lightningCount: 2 },
    }),
    [WEAPON_STYLE_CODES.LASER_SAM_BEAM]: Object.freeze({
        meshKind: 'tracer',
        coreColorHex: 0xffffff,
        glowColorHex: 0x22d3ee,
        scale: [0.95, 0.95, 2.55],
        spinSpeed: 0,
        isEnergy: true,
        ribbon: { headColorHex: 0xffffff, tailColorHex: 0x06b6d4, width: 0.019, opacity: 0.96, doubleLayer: true, smokeLike: false },
        muzzle: { colorHex: 0x67e8f9, scale: 1.5, smokePuffs: 0, smokeDark: false, backblast: false, electricArc: true },
        impact: { colorHex: 0x22d3ee, sparks: 10, debrisKind: 'energy', volumeScale: 1.15, lightningCount: 3 },
    }),
    [WEAPON_STYLE_CODES.DRONE_TACTICAL_MISSILE]: Object.freeze({
        meshKind: 'tactical_missile',
        coreColorHex: 0xf8fafc,
        glowColorHex: 0xf97316,
        scale: [0.88, 0.88, 0.88],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfef08a, tailColorHex: 0xe2e8f0, width: 0.024, opacity: 0.84, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 1.35, smokePuffs: 3, smokeDark: false, backblast: true, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 12, debrisKind: 'default', volumeScale: 1.2, lightningCount: 0 },
    }),
    [WEAPON_STYLE_CODES.SILO_BALLISTIC_MISSILE]: Object.freeze({
        meshKind: 'tactical_missile',
        coreColorHex: 0xf8fafc,
        glowColorHex: 0xf97316,
        scale: [1.35, 1.35, 1.35],
        spinSpeed: 0,
        isEnergy: false,
        ribbon: { headColorHex: 0xfffbeb, tailColorHex: 0xf1f5f9, width: 0.036, opacity: 0.92, doubleLayer: true, smokeLike: true },
        muzzle: { colorHex: 0xf97316, scale: 2.1, smokePuffs: 6, smokeDark: true, backblast: true, electricArc: false },
        impact: { colorHex: 0xf97316, sparks: 18, debrisKind: 'stone', volumeScale: 1.45, lightningCount: 0 },
    }),
});

export function mergeProjectileVisualProfileMap(baseMap, patchMap) {
    const out = {};
    const src = baseMap || DEFAULT_PROJECTILE_VISUAL_PROFILES;
    for (const [k, v] of Object.entries(src)) {
        out[k] = {
            ...v,
            scale: Array.isArray(v.scale) ? [...v.scale] : [1, 1, 1],
            ribbon: v.ribbon ? { ...v.ribbon } : undefined,
            muzzle: v.muzzle ? { ...v.muzzle } : undefined,
            impact: v.impact ? { ...v.impact } : undefined,
        };
    }
    if (patchMap && typeof patchMap === 'object') {
        for (const [k, v] of Object.entries(patchMap)) {
            if (!v || typeof v !== 'object') continue;
            const prev = out[k] || out[WEAPON_STYLE_CODES.DEFAULT];
            out[k] = {
                ...prev,
                ...v,
                scale: Array.isArray(v.scale) ? [...v.scale] : [...(prev.scale || [1, 1, 1])],
                ribbon: v.ribbon ? { ...(prev.ribbon || {}), ...v.ribbon } : prev.ribbon,
                muzzle: v.muzzle ? { ...(prev.muzzle || {}), ...v.muzzle } : prev.muzzle,
                impact: v.impact ? { ...(prev.impact || {}), ...v.impact } : prev.impact,
            };
        }
    }
    return out;
}

/**
 * 依据 weaponStyle（若旧调用未写入 weaponStyle 则自动按 projectileKind + isEnergy 回退）解析发射物全套视觉配方。
 */
export function resolveProjectileVisualProfile(profilesMap, weaponStyle = 0, projectileKind = 0, isEnergy = false) {
    const map = profilesMap || DEFAULT_PROJECTILE_VISUAL_PROFILES;
    if (weaponStyle > 0 && map[weaponStyle]) {
        return map[weaponStyle];
    }
    switch (projectileKind) {
        case PROJECTILE_KINDS.ARROW:
            return map[WEAPON_STYLE_CODES.ARROW_LONGBOW] || map[0];
        case PROJECTILE_KINDS.JAVELIN:
            return map[WEAPON_STYLE_CODES.JAVELIN_PILUM] || map[0];
        case PROJECTILE_KINDS.BOULDER:
            return map[WEAPON_STYLE_CODES.BOULDER_CATAPULT] || map[0];
        case PROJECTILE_KINDS.SNIPER_ROUND:
            return map[isEnergy ? WEAPON_STYLE_CODES.LASER_PULSE_SNIPER : WEAPON_STYLE_CODES.SNIPER_MODERN] || map[0];
        case PROJECTILE_KINDS.MG_BURST:
            return map[isEnergy ? WEAPON_STYLE_CODES.GAUSS_ROTARY_MG : WEAPON_STYLE_CODES.MG_MODERN] || map[0];
        case PROJECTILE_KINDS.AUTOCANNON:
            return map[isEnergy ? WEAPON_STYLE_CODES.HOVER_PLASMA_CANNON : WEAPON_STYLE_CODES.AUTOCANNON_IFV] || map[0];
        case PROJECTILE_KINDS.AT_ROCKET:
            return map[isEnergy ? WEAPON_STYLE_CODES.PLASMA_AT_MISSILE : WEAPON_STYLE_CODES.AT_ROCKET_MODERN] || map[0];
        case PROJECTILE_KINDS.TANK_AP:
            return map[isEnergy ? WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG : WEAPON_STYLE_CODES.TANK_MBT_AP] || map[0];
        case PROJECTILE_KINDS.ARTILLERY_SHELL:
            return map[isEnergy ? WEAPON_STYLE_CODES.MLRS_SMART_ROCKET : WEAPON_STYLE_CODES.SPG_HOWITZER] || map[0];
        case PROJECTILE_KINDS.AA_MG:
            return map[isEnergy ? WEAPON_STYLE_CODES.PULSE_AA_BOLT : WEAPON_STYLE_CODES.AA_CIWS_MODERN] || map[0];
        case PROJECTILE_KINDS.AA_FLAK:
            return map[WEAPON_STYLE_CODES.FLAK_STEAM] || map[0];
        case PROJECTILE_KINDS.AA_LASER:
            return map[WEAPON_STYLE_CODES.LASER_SAM_BEAM] || map[0];
        case PROJECTILE_KINDS.AA_MISSILE:
            return map[WEAPON_STYLE_CODES.SAM_MODERN] || map[0];
        case PROJECTILE_KINDS.DRONE_MISSILE:
            return map[WEAPON_STYLE_CODES.DRONE_TACTICAL_MISSILE] || map[0];
        case PROJECTILE_KINDS.ENERGY_BEAM:
            return map[WEAPON_STYLE_CODES.PLASMA_EXO_RIFLE] || map[0];
        default:
            return map[isEnergy ? WEAPON_STYLE_CODES.PLASMA_EXO_RIFLE : WEAPON_STYLE_CODES.RIFLE_MODERN] || map[0];
    }
}
