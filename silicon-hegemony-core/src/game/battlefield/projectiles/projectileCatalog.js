import { PROJECTILE_PHYSICS_MODES, ROLE_SPEC_BY_CODE } from '../battlefieldCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getEraRoleSpec } from '../../eraCatalog.js';

export const MAX_PROJECTILES = 520;

export const MAX_IMPACTS = 96;

export const GROUND_UNIT_RADII = ROLE_SPEC_BY_CODE.map(({ worldRadius }) => worldRadius);

export const GROUND_UNIT_RADIUS_SQ = GROUND_UNIT_RADII.map((radius) => radius * radius);

export const MAX_UNIT_WORLD_RADIUS = Math.max(...GROUND_UNIT_RADII);

export const PROJECTILE_KINDS = Object.freeze({
    RIFLE_TRACER: 0,
    MG_BURST: 1,
    TANK_AP: 2,
    ARTILLERY_SHELL: 3,
    AA_MISSILE: 4,
    ARROW: 5,
    BOULDER: 6,
    ENERGY_BEAM: 7,
    AA_FLAK: 8,
    AA_LASER: 9,
    DRONE_MISSILE: 10,
    AA_MG: 11,        // 防空速射机枪（纯直线弹道曳光火链，严禁拐弯）
    AT_ROCKET: 12,    // 火箭兵肩扛反坦火箭弹 / 硅基反装甲等离子火箭（对载具特攻，直线助推）
    JAVELIN: 13,      // 投矛猎手 / 破甲标枪手重型破甲标枪（抛物线，对载具/战车特攻）
    SNIPER_ROUND: 14, // 精确狙击兵 / 线列神枪手高速精准狙击弹（纯直线高初速）
    AUTOCANNON: 15,   // 步兵战车 / 蒸汽装甲车高速机关炮弹（纯直线高射速）
});

/**
 * 单位×时代专属发射物与攻击特效样式编码（零 GC 写入 ProjectilePool TypedArray，供 WebGL 资产注册表按样式渲染专属弹体、枪口特效、尾迹与命中特效！）：
 * 不破坏任何既有 PROJECTILE_KINDS 物理契约。
 */
export const WEAPON_STYLE_CODES = Object.freeze({
    DEFAULT: 0,
    ARROW_PRIMITIVE: 1,
    ARROW_LONGBOW: 2,
    CROSSBOW_BOLT: 3,
    JAVELIN_FLINT: 4,
    JAVELIN_PILUM: 5,
    BOULDER_CATAPULT: 6,
    MUSKET_INDUSTRIAL: 7,
    SNIPER_INDUSTRIAL: 8,
    MG_MAXIM: 9,
    AUTOCANNON_STEAM: 10,
    AT_GRENADE_INDUSTRIAL: 11,
    STORMTROOPER_SHOT: 12,
    LANDSHIP_CANNON: 13,
    HOWITZER_INDUSTRIAL: 14,
    FLAK_STEAM: 15,
    RIFLE_MODERN: 16,
    SNIPER_MODERN: 17,
    MG_MODERN: 18,
    AUTOCANNON_IFV: 19,
    AT_ROCKET_MODERN: 20,
    BREACHER_SHOTGUN: 21,
    TANK_MBT_AP: 22,
    SPG_HOWITZER: 23,
    AA_CIWS_MODERN: 24,
    SAM_MODERN: 25,
    PLASMA_EXO_RIFLE: 26,
    LASER_PULSE_SNIPER: 27,
    GAUSS_ROTARY_MG: 28,
    HOVER_PLASMA_CANNON: 29,
    PLASMA_AT_MISSILE: 30,
    RAILGUN_HYPER_SLUG: 31,
    MLRS_SMART_ROCKET: 32,
    PULSE_AA_BOLT: 33,
    LASER_SAM_BEAM: 34,
    DRONE_TACTICAL_MISSILE: 35,
    SILO_BALLISTIC_MISSILE: 36,
});

export function resolveWeaponStyleCode(weaponKind = 'rifle', unitEra = 3, _role = 0) {
    const era = Number.isFinite(unitEra) ? (unitEra | 0) : 3;
    switch (weaponKind) {
        case 'arrow':
            return era <= 0 ? WEAPON_STYLE_CODES.ARROW_PRIMITIVE : WEAPON_STYLE_CODES.ARROW_LONGBOW;
        case 'crossbow':
            return WEAPON_STYLE_CODES.CROSSBOW_BOLT;
        case 'javelin':
            return era <= 0 ? WEAPON_STYLE_CODES.JAVELIN_FLINT : WEAPON_STYLE_CODES.JAVELIN_PILUM;
        case 'boulder':
            return WEAPON_STYLE_CODES.BOULDER_CATAPULT;
        case 'musket':
            return WEAPON_STYLE_CODES.MUSKET_INDUSTRIAL;
        case 'breacher_shotgun':
            return era <= 2 ? WEAPON_STYLE_CODES.STORMTROOPER_SHOT : WEAPON_STYLE_CODES.BREACHER_SHOTGUN;
        case 'rifle':
            return era <= 2 ? WEAPON_STYLE_CODES.MUSKET_INDUSTRIAL : (era >= 4 ? WEAPON_STYLE_CODES.PLASMA_EXO_RIFLE : WEAPON_STYLE_CODES.RIFLE_MODERN);
        case 'sniper':
            return era <= 2 ? WEAPON_STYLE_CODES.SNIPER_INDUSTRIAL : (era >= 4 ? WEAPON_STYLE_CODES.LASER_PULSE_SNIPER : WEAPON_STYLE_CODES.SNIPER_MODERN);
        case 'mg':
            return era <= 2 ? WEAPON_STYLE_CODES.MG_MAXIM : (era >= 4 ? WEAPON_STYLE_CODES.GAUSS_ROTARY_MG : WEAPON_STYLE_CODES.MG_MODERN);
        case 'autocannon':
            return era <= 2 ? WEAPON_STYLE_CODES.AUTOCANNON_STEAM : (era >= 4 ? WEAPON_STYLE_CODES.HOVER_PLASMA_CANNON : WEAPON_STYLE_CODES.AUTOCANNON_IFV);
        case 'at_rocket':
            return era <= 2 ? WEAPON_STYLE_CODES.AT_GRENADE_INDUSTRIAL : WEAPON_STYLE_CODES.AT_ROCKET_MODERN;
        case 'energy_rocket':
            return WEAPON_STYLE_CODES.PLASMA_AT_MISSILE;
        case 'tank_ap':
            return era <= 2 ? WEAPON_STYLE_CODES.LANDSHIP_CANNON : WEAPON_STYLE_CODES.TANK_MBT_AP;
        case 'artillery':
            return era <= 2 ? WEAPON_STYLE_CODES.HOWITZER_INDUSTRIAL : WEAPON_STYLE_CODES.SPG_HOWITZER;
        case 'guided_rocket':
            return WEAPON_STYLE_CODES.MLRS_SMART_ROCKET;
        case 'aa_mg':
            return era <= 2 ? WEAPON_STYLE_CODES.FLAK_STEAM : (era >= 4 ? WEAPON_STYLE_CODES.PULSE_AA_BOLT : WEAPON_STYLE_CODES.AA_CIWS_MODERN);
        case 'aa_flak':
            return WEAPON_STYLE_CODES.FLAK_STEAM;
        case 'aa_missile':
            return era >= 4 ? WEAPON_STYLE_CODES.LASER_SAM_BEAM : WEAPON_STYLE_CODES.SAM_MODERN;
        case 'aa_laser':
            return WEAPON_STYLE_CODES.LASER_SAM_BEAM;
        case 'energy_rifle':
            return WEAPON_STYLE_CODES.PLASMA_EXO_RIFLE;
        case 'energy_sniper':
            return WEAPON_STYLE_CODES.LASER_PULSE_SNIPER;
        case 'energy_mg':
            return WEAPON_STYLE_CODES.GAUSS_ROTARY_MG;
        case 'energy_autocannon':
            return WEAPON_STYLE_CODES.HOVER_PLASMA_CANNON;
        case 'energy_aa':
            return WEAPON_STYLE_CODES.PULSE_AA_BOLT;
        case 'railgun':
            return WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG;
        default:
            return WEAPON_STYLE_CODES.DEFAULT;
    }
}

/**
 * 权威「武器 -> 飞行物」唯一绑定表（杜绝任何单位/建筑发射错飞行物或后期搞串！）：
 * 每个 weaponKind 严格锁定 projectileKind、物理模式、初速、重力、穿甲与特攻属性。
 */
export const WEAPON_PROJECTILE_BINDINGS = Object.freeze({
    melee_spear: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    melee_club: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    melee_shield: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    melee_blade: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    melee_cavalry: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    melee_bite: Object.freeze({ projectileKind: null, physics: PROJECTILE_PHYSICS_MODES.MELEE }),
    arrow: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ARROW,
        physics: PROJECTILE_PHYSICS_MODES.PARABOLIC,
        speed: 0.022,
        gravity: 0.028,
        armorPiercing: 0.48,
        splashRadius: 0,
        baseSpread: 0.24,
        isMissile: 0,
        isEnergy: 0,
    }),
    crossbow: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ARROW,
        physics: PROJECTILE_PHYSICS_MODES.PARABOLIC,
        speed: 0.029,
        gravity: 0.012,
        armorPiercing: 0.68,
        splashRadius: 0,
        baseSpread: 0.17,
        isMissile: 0,
        isEnergy: 0,
    }),
    musket: Object.freeze({
        projectileKind: PROJECTILE_KINDS.RIFLE_TRACER,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.033,
        gravity: 0.0008,
        armorPiercing: 0.56,
        splashRadius: 0,
        baseSpread: 0.16,
        isMissile: 0,
        isEnergy: 0,
    }),
    breacher_shotgun: Object.freeze({
        projectileKind: PROJECTILE_KINDS.RIFLE_TRACER,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.035,
        gravity: 0.0007,
        armorPiercing: 0.68,
        splashRadius: 0.0014,
        baseSpread: 0.18,
        isMissile: 0,
        isEnergy: 0,
    }),
    javelin: Object.freeze({
        projectileKind: PROJECTILE_KINDS.JAVELIN,
        physics: PROJECTILE_PHYSICS_MODES.PARABOLIC,
        speed: 0.017,
        gravity: 0.024,
        armorPiercing: 0.86,
        splashRadius: 0,
        baseSpread: 0.20,
        isMissile: 0,
        isEnergy: 0,
        defaultAntiVehicleMult: 1.85,
    }),
    boulder: Object.freeze({
        projectileKind: PROJECTILE_KINDS.BOULDER,
        physics: PROJECTILE_PHYSICS_MODES.PARABOLIC,
        speed: 0.014,
        gravity: 0.020,
        armorPiercing: 0.72,
        splashRadius: 0.0064,
        baseSpread: 0.24,
        isMissile: 0,
        isEnergy: 0,
    }),
    rifle: Object.freeze({
        projectileKind: PROJECTILE_KINDS.RIFLE_TRACER,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.038,
        gravity: 0.0006,
        armorPiercing: 0.58,
        splashRadius: 0,
        baseSpread: 0.14,
        isMissile: 0,
        isEnergy: 0,
    }),
    sniper: Object.freeze({
        projectileKind: PROJECTILE_KINDS.SNIPER_ROUND,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.056,
        gravity: 0.0004,
        armorPiercing: 0.78,
        splashRadius: 0,
        baseSpread: 0.06,
        isMissile: 0,
        isEnergy: 0,
    }),
    mg: Object.freeze({
        projectileKind: PROJECTILE_KINDS.MG_BURST,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.041,
        gravity: 0.0006,
        armorPiercing: 0.75,
        splashRadius: 0,
        baseSpread: 0.18,
        isMissile: 0,
        isEnergy: 0,
    }),
    autocannon: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AUTOCANNON,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.045,
        gravity: 0.0007,
        armorPiercing: 0.78,
        splashRadius: 0.0018,
        baseSpread: 0.13,
        isMissile: 0,
        isEnergy: 0,
    }),
    at_rocket: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AT_ROCKET,
        physics: PROJECTILE_PHYSICS_MODES.ROCKET_STRAIGHT,
        speed: 0.026,
        gravity: 0.0008,
        armorPiercing: 1.0,
        splashRadius: 0.0034,
        baseSpread: 0.09,
        isMissile: 0,
        isEnergy: 0,
        defaultAntiVehicleMult: 2.15,
    }),
    energy_rocket: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AT_ROCKET,
        physics: PROJECTILE_PHYSICS_MODES.ROCKET_STRAIGHT,
        speed: 0.030,
        gravity: 0.0004,
        armorPiercing: 1.0,
        splashRadius: 0.0038,
        baseSpread: 0.07,
        isMissile: 0,
        isEnergy: 1,
        defaultAntiVehicleMult: 2.25,
    }),
    tank_ap: Object.freeze({
        projectileKind: PROJECTILE_KINDS.TANK_AP,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.050,
        gravity: 0.0009,
        armorPiercing: 1.0,
        splashRadius: 0.0028,
        baseSpread: 0.09,
        isMissile: 0,
        isEnergy: 0,
    }),
    artillery: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        physics: PROJECTILE_PHYSICS_MODES.PARABOLIC,
        speed: 0.018,
        gravity: 0.022,
        armorPiercing: 0.85,
        splashRadius: 0.0074,
        baseSpread: 0.22,
        isMissile: 0,
        isEnergy: 0,
    }),
    guided_rocket: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        physics: PROJECTILE_PHYSICS_MODES.GUIDED_MISSILE,
        speed: 0.021,
        gravity: 0.020,
        armorPiercing: 1.0,
        splashRadius: 0.0080,
        baseSpread: 0.08,
        isMissile: 1,
        isEnergy: 1,
    }),
    aa_mg: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AA_MG,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.064,
        gravity: 0.0005,
        armorPiercing: 0.76,
        splashRadius: 0,
        baseSpread: 0.09,
        isMissile: 0,
        isEnergy: 0,
    }),
    aa_flak: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AA_FLAK,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.068,
        gravity: 0.0009,
        armorPiercing: 0.85,
        splashRadius: 0.012,
        baseSpread: 0.14,
        isMissile: 0,
        isEnergy: 0,
    }),
    aa_missile: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AA_MISSILE,
        physics: PROJECTILE_PHYSICS_MODES.GUIDED_MISSILE,
        speed: 0.028,
        gravity: 0.0005,
        armorPiercing: 1.0,
        splashRadius: 0.010,
        baseSpread: 0.05,
        isMissile: 1,
        isEnergy: 0,
    }),
    aa_laser: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AA_LASER,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.105,
        gravity: 0,
        armorPiercing: 1.0,
        splashRadius: 0.004,
        baseSpread: 0.02,
        isMissile: 0,
        isEnergy: 1,
    }),
    energy_rifle: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ENERGY_BEAM,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.052,
        gravity: 0,
        armorPiercing: 0.82,
        splashRadius: 0,
        baseSpread: 0.08,
        isMissile: 0,
        isEnergy: 1,
    }),
    energy_sniper: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ENERGY_BEAM,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.068,
        gravity: 0,
        armorPiercing: 0.92,
        splashRadius: 0,
        baseSpread: 0.04,
        isMissile: 0,
        isEnergy: 1,
    }),
    energy_mg: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ENERGY_BEAM,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.054,
        gravity: 0,
        armorPiercing: 0.90,
        splashRadius: 0,
        baseSpread: 0.11,
        isMissile: 0,
        isEnergy: 1,
    }),
    energy_autocannon: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ENERGY_BEAM,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.058,
        gravity: 0,
        armorPiercing: 0.90,
        splashRadius: 0.0022,
        baseSpread: 0.08,
        isMissile: 0,
        isEnergy: 1,
    }),
    energy_aa: Object.freeze({
        projectileKind: PROJECTILE_KINDS.AA_MG,
        physics: PROJECTILE_PHYSICS_MODES.BALLISTIC_STRAIGHT,
        speed: 0.068,
        gravity: 0,
        armorPiercing: 0.85,
        splashRadius: 0.0024,
        baseSpread: 0.07,
        isMissile: 0,
        isEnergy: 1,
    }),
    railgun: Object.freeze({
        projectileKind: PROJECTILE_KINDS.ENERGY_BEAM,
        physics: PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT,
        speed: 0.072,
        gravity: 0,
        armorPiercing: 1.0,
        splashRadius: 0.0034,
        baseSpread: 0.05,
        isMissile: 0,
        isEnergy: 1,
    }),
    drone_missile: Object.freeze({
        projectileKind: PROJECTILE_KINDS.DRONE_MISSILE,
        physics: PROJECTILE_PHYSICS_MODES.GUIDED_MISSILE,
        speed: 0.023,
        gravity: 0.0004,
        armorPiercing: 1.0,
        splashRadius: 0.0072,
        baseSpread: 0.04,
        isMissile: 1,
        isEnergy: 0,
        defaultAntiGroundMult: 1.85,
    }),
});

/**
 * 权威「防空设施/防空载具 -> 允许武器」硬性分科绑定表（防空导弹阵地绝不射机枪，防空机枪阵地绝不射导弹！）。
 */
export const FACILITY_WEAPON_BINDINGS = Object.freeze({
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: Object.freeze({
        allowedProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MISSILE, PROJECTILE_KINDS.AA_LASER]),
        forbiddenProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MG, PROJECTILE_KINDS.AA_FLAK]),
    }),
    [WORLD_SITE_KINDS.AA_MG_TURRET]: Object.freeze({
        allowedProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MG, PROJECTILE_KINDS.AA_FLAK]),
        forbiddenProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MISSILE, PROJECTILE_KINDS.AA_LASER]),
    }),
    aa_vehicle: Object.freeze({
        allowedProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MG, PROJECTILE_KINDS.AA_FLAK]),
        forbiddenProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MISSILE, PROJECTILE_KINDS.AA_LASER]),
    }),
    sam_vehicle: Object.freeze({
        allowedProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MISSILE, PROJECTILE_KINDS.AA_LASER]),
        forbiddenProjectileKinds: Object.freeze([PROJECTILE_KINDS.AA_MG, PROJECTILE_KINDS.AA_FLAK]),
    }),
});

export function getWeaponProjectileBinding(weaponKind) {
    return WEAPON_PROJECTILE_BINDINGS[weaponKind] || WEAPON_PROJECTILE_BINDINGS.rifle;
}

export function resolveUnitProjectileBinding(roleCode, eraIndex = 3) {
    const spec = getEraRoleSpec(roleCode, eraIndex);
    const binding = getWeaponProjectileBinding(spec.weaponKind);
    return {
        roleCode,
        eraIndex,
        weaponKind: spec.weaponKind,
        projectileKind: binding.projectileKind,
        physics: binding.physics,
        antiVehicleBonus: spec.antiVehicleBonus ?? binding.defaultAntiVehicleMult ?? 1.0,
    };
}

export const IMPACT_KINDS = Object.freeze({
    SPARK: 0,
    TANK_HIT: 1,
    ARTILLERY_BLAST: 2,
    MUZZLE: 3,
    RESUPPLY: 4,
    MELEE_CLASH: 5,
    ERA_ASCEND: 6,
    FLAK_BURST: 7,
    SAM_AIRBURST: 8,
    AA_LASER_HIT: 9,
    MISSILE_LAUNCH: 10,    // 导弹发射冷/热点火助推烟羽与火星爆发
    MISSILE_HIT: 11,       // 导弹命中地面/建筑多阶段高温火球与蘑菇云
    MISSILE_INTERCEPT: 12, // 导弹在空中被敌方防空火力成功击落引爆
    BOULDER_IMPACT: 13,       // 投石器巨石落地碎裂飞石与土尘冲击（绝不复用近战刀光或现代火球！）
    MELEE_SPEAR_THRUST: 14,   // 长矛/铁盾矛兵直线穿刺矛芒（锐利前刺，绝非弯月刀光！）
    MELEE_BLUNT_SMASH: 15,    // 石棒/攻城工兵钝器重砸震尘与木石碎屑（零刀光！）
    MELEE_SHIELD_BASH: 16,    // 巨盾勇士/重甲盾卫正面盾墙冲击波与钝击震退（零刀光！）
    MELEE_CAVALRY_CHARGE: 17, // 重装铁骑夹枪纵马贯阵冲锋枪芒 + 踏尘冲击浪
    MELEE_ZOMBIE_BITE: 18,    // 丧尸剧毒爪击/扑咬翠绿裂痕
    SHIELD_BLOCK: 19,         // 盾兵正面盾防格挡/弹开箭矢与近战劈刺的金蓝护盾火花
    LANDMINE_BLAST: 20,
    STRUCTURE_COLLAPSE: 21,
    CARGO_LANDING: 22,
    ARMOR_BLOCK: 23,          // 装甲阻挡轻武器/低穿弹药的金属迸溅火花（零穿甲伤害）
    ARMOR_RICOCHET: 24,       // 穿甲弹撞击倾斜装甲发生真实跳弹的定向拉丝火花
});

export const IMPACT_SURFACES = Object.freeze({
    UNSPECIFIED: 0,
    TERRAIN: 1,
    WATER: 2,
    UNIT: 3,
    STRUCTURE: 4,
    VEHICLE: 5,
    AIR: 6,
});

export const IMPACT_MATERIALS = Object.freeze({
    UNSPECIFIED: 0,
    SOIL: 1,
    SAND: 2,
    MUD: 3,
    STONE: 4,
    WOOD: 5,
    METAL: 6,
    FLESH: 7,
});

export function getGroundImpactSurface(raster, x, y) {
    if (!raster?.hasSea) return IMPACT_SURFACES.TERRAIN;
    const gx = Math.max(0, Math.min(raster.width - 1, Math.floor(x * raster.width)));
    const gy = Math.max(0, Math.min(raster.height - 1, Math.floor(y * raster.height)));
    return raster.regionGrid[gy * raster.width + gx] < 0 ? IMPACT_SURFACES.WATER : IMPACT_SURFACES.TERRAIN;
}

export function isMeleeImpactKind(kind) {
    return kind === IMPACT_KINDS.MELEE_CLASH
        || kind === IMPACT_KINDS.MELEE_SPEAR_THRUST
        || kind === IMPACT_KINDS.MELEE_BLUNT_SMASH
        || kind === IMPACT_KINDS.MELEE_SHIELD_BASH
        || kind === IMPACT_KINDS.MELEE_CAVALRY_CHARGE
        || kind === IMPACT_KINDS.MELEE_ZOMBIE_BITE;
}
