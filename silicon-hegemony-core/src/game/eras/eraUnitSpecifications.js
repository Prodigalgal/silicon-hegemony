import { getGroundUnitDimensions } from '../battlefield/groundUnitDimensions.js';
import { BATTLEFIELD_ROLES, COMBAT_BEHAVIOR_STYLES, ROLE_SPEC_BY_CODE } from '../battlefield/battlefieldCatalog.js';
import { MAX_ERA_INDEX } from './eraIndex.js';

/**
 * 跨时代护甲/穿甲压制倍率（penetrationTier vs armorTier）：
 * - 低代兵种攻击高代装甲遭遇剧烈衰减（长矛捅坦克仅 10% 刮痧），高代碾压低代享额外破甲加成！
 */
export function computeEraArmorDamageMultiplier(penetrationTier = 0, armorTier = 0) {
    const diff = (Number(penetrationTier) || 0) - (Number(armorTier) || 0);
    if (diff >= 2) return 1.22;
    if (diff >= 0) return 1.0;
    if (diff === -1) return 0.55;
    if (diff === -2) return 0.26;
    return 0.10;
}

/**
 * 各时代 × 10 大基础槽位的完整属性覆盖矩阵。
 * - Era 3 保持与 ROLE_SPEC_BY_CODE 完全一致，保障既有现代玩法与 484 条测试零漂移！
 */
const ERA_ROLE_OVERRIDES = Object.freeze({
    // ===== Era 0: 原始部落 =====
    0: {
        [BATTLEFIELD_ROLES.RIFLEMAN]: {
            zh: '长矛武士', en: 'Spearman', shortZh: '矛', shortEn: 'SP',
            hp: 96, speed: 0.0046, range: 0.0048, aggroRange: 0.032, damage: 22, fireIntervalSec: 0.76,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.18, meleeKnockback: 0.0014,
            weaponKind: 'melee_spear', behaviorStyle: COMBAT_BEHAVIOR_STYLES.SPEAR_THRUST,
            antiCavalryBonus: 1.65,
            armorTier: 0, penetrationTier: 0, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARCHER]: {
            zh: '弓箭兵', en: 'Tribal Archer', shortZh: '弓', shortEn: 'AR',
            hp: 76, speed: 0.0050, range: 0.024, aggroRange: 0.028, damage: 18, fireIntervalSec: 1.05,
            maxAmmo: 24, isMelee: false, accuracyBonus: 0.04,
            weaponKind: 'arrow', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            meleeWeaponKind: 'melee_blade', meleeDamageMult: 0.5,
            swiftMobility: true,
            armorTier: 0, penetrationTier: 0, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CHARIOT]: {
            zh: '原始战车', en: 'Tribal Chariot', shortZh: '车', shortEn: 'CH',
            hp: 155, speed: 0.0074, range: 0.020, aggroRange: 0.028, damage: 17, fireIntervalSec: 0.92,
            maxAmmo: 22, isMelee: false,
            weaponKind: 'arrow', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH,
            isMounted: true, cavalryClass: 'light', swiftMobility: true, knockbackResist: 0.35,
            meleeWeaponKind: 'melee_chariot', meleeRange: 0.0042,
            meleeChargeMult: 1.42, chargeBonusMult: 1.55, meleeKnockback: 0.0032, chargeCooldownSec: 3.2,
            armorTier: 1, penetrationTier: 1, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ROCKET_TROOPER]: {
            zh: '投矛猎手', en: 'Javelin Hunter', shortZh: '投矛', shortEn: 'JV',
            hp: 88, speed: 0.0048, range: 0.021, aggroRange: 0.027, damage: 20, fireIntervalSec: 1.25,
            maxAmmo: 16, isMelee: false, antiVehicleBonus: 1.85,
            weaponKind: 'javelin', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            meleeWeaponKind: 'melee_spear', meleeDamageMult: 0.6,
            armorTier: 0, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.VANGUARD]: {
            zh: '巨盾勇士', en: 'Shieldbearer', shortZh: '盾', shortEn: 'SH',
            hp: 148, speed: 0.0041, range: 0.0044, aggroRange: 0.030, damage: 18, fireIntervalSec: 0.86,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.06, meleeKnockback: 0.0024,
            weaponKind: 'melee_shield', behaviorStyle: COMBAT_BEHAVIOR_STYLES.SHIELD_WALL,
            frontalShieldReduction: 0.50, frontalShieldArcCos: 0.35, knockbackResist: 0.65,
            armorTier: 1, penetrationTier: 0, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.MILITIA]: {
            zh: '石棒乡勇', en: 'Clubman', shortZh: '勇', shortEn: 'CL',
            hp: 74, speed: 0.0042, range: 0.0042, aggroRange: 0.028, damage: 15, fireIntervalSec: 0.88,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.12, meleeKnockback: 0.0018,
            weaponKind: 'melee_club', behaviorStyle: COMBAT_BEHAVIOR_STYLES.BRAWLER_SMASH,
            bluntStagger: 0.16,
            armorTier: 0, penetrationTier: 0, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.PIONEER]: {
            zh: '部落斥候', en: 'Tribal Scout', shortZh: '斥', shortEn: 'SC',
            hp: 88, speed: 0.0053, range: 0.0044, aggroRange: 0.024, damage: 12, fireIntervalSec: 0.92,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.12, meleeKnockback: 0.0011,
            weaponKind: 'melee_club', behaviorStyle: COMBAT_BEHAVIOR_STYLES.BRAWLER_SMASH,
            swiftMobility: true, siegeBonus: 1.55,
            armorTier: 0, penetrationTier: 0, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CAPTAIN]: {
            zh: '部落酋长', en: 'Tribal Chief', shortZh: '酋', shortEn: 'CH',
            hp: 185, speed: 0.0050, range: 0.0048, aggroRange: 0.030, damage: 24, fireIntervalSec: 0.78,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.14, meleeKnockback: 0.0020,
            weaponKind: 'melee_blade', behaviorStyle: COMBAT_BEHAVIOR_STYLES.BLADE_DUEL,
            knockbackResist: 0.45, rallyAura: true,
            armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.WORKER]: {
            zh: '木石工匠', en: 'Tribal Builder', shortZh: '匠', shortEn: 'WK',
            hp: 58, speed: 0.0034, workSpeedMult: 0.88, armorTier: 0, penetrationTier: 0,
        },
        [BATTLEFIELD_ROLES.CIVILIAN]: {
            zh: '采集族人', en: 'Forager', shortZh: '族', shortEn: 'CV',
            hp: 46, speed: 0.0028, harvestMult: 0.90, armorTier: 0, penetrationTier: 0,
        },
    },
    // ===== Era 1: 古典铁器 =====
    1: {
        [BATTLEFIELD_ROLES.RIFLEMAN]: {
            zh: '铁盾矛兵', en: 'Iron Phalanx', shortZh: '矛', shortEn: 'SP',
            hp: 132, speed: 0.0047, range: 0.0050, aggroRange: 0.034, damage: 28, fireIntervalSec: 0.72,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.16, meleeKnockback: 0.0016,
            weaponKind: 'melee_spear', behaviorStyle: COMBAT_BEHAVIOR_STYLES.SPEAR_THRUST,
            antiCavalryBonus: 1.75, frontalShieldReduction: 0.25, frontalShieldArcCos: 0.45, knockbackResist: 0.35,
            armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARCHER]: {
            zh: '长弓兵', en: 'Longbowman', shortZh: '弓', shortEn: 'LB',
            hp: 96, speed: 0.0051, range: 0.029, aggroRange: 0.033, damage: 24, fireIntervalSec: 1.02,
            maxAmmo: 26, isMelee: false, accuracyBonus: 0.04,
            weaponKind: 'arrow', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            meleeWeaponKind: 'melee_blade', meleeDamageMult: 0.5,
            swiftMobility: true,
            armorTier: 0, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CHARIOT]: {
            zh: '青铜战车', en: 'Bronze Chariot', shortZh: '车', shortEn: 'CH',
            hp: 190, speed: 0.0086, range: 0.023, aggroRange: 0.030, damage: 21, fireIntervalSec: 0.84,
            maxAmmo: 26, isMelee: false,
            weaponKind: 'arrow', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH,
            isMounted: true, cavalryClass: 'light', swiftMobility: true, knockbackResist: 0.40,
            meleeWeaponKind: 'melee_chariot', meleeRange: 0.0046,
            meleeChargeMult: 1.46, chargeBonusMult: 1.70, meleeKnockback: 0.0036, chargeCooldownSec: 3.4,
            armorTier: 1, penetrationTier: 1, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ROCKET_TROOPER]: {
            zh: '破甲标枪手', en: 'Armor Peltast', shortZh: '标枪', shortEn: 'PL',
            hp: 112, speed: 0.0049, range: 0.024, aggroRange: 0.029, damage: 26, fireIntervalSec: 1.20,
            maxAmmo: 16, isMelee: false, antiVehicleBonus: 1.90,
            weaponKind: 'javelin', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            meleeWeaponKind: 'melee_spear', meleeDamageMult: 0.6,
            armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.VANGUARD]: {
            zh: '重甲盾卫', en: 'Heavy Hoplite', shortZh: '盾', shortEn: 'HP',
            hp: 195, speed: 0.0042, range: 0.0048, aggroRange: 0.032, damage: 24, fireIntervalSec: 0.82,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.06, meleeKnockback: 0.0026,
            weaponKind: 'melee_shield', behaviorStyle: COMBAT_BEHAVIOR_STYLES.SHIELD_WALL,
            frontalShieldReduction: 0.55, frontalShieldArcCos: 0.35, knockbackResist: 0.72,
            armorTier: 2, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.MG_TROOPER]: {
            zh: '弓弩手', en: 'Crossbowman', shortZh: '弩', shortEn: 'AR',
            hp: 96, speed: 0.0042, range: 0.025, aggroRange: 0.028, damage: 19, fireIntervalSec: 0.94,
            maxAmmo: 26, isMelee: false,
            weaponKind: 'crossbow', behaviorStyle: COMBAT_BEHAVIOR_STYLES.STANDARD,
            meleeWeaponKind: 'melee_blade', meleeDamageMult: 0.5,
            armorTier: 0, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.TANK]: {
            zh: '重装铁骑', en: 'Heavy Cavalry', shortZh: '骑', shortEn: 'CV',
            hp: 195, speed: 0.0072, range: 0.0058, aggroRange: 0.048, damage: 34, fireIntervalSec: 1.55,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.32, meleeKnockback: 0.0046,
            weaponKind: 'melee_cavalry', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CAVALRY_CYCLE,
            isMounted: true, cavalryClass: 'heavy', knockbackImmune: true, knockbackResist: 1.0,
            chargeBonusMult: 1.75,
            armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARTILLERY]: {
            zh: '投石机', en: 'Catapult', shortZh: '投', shortEn: 'CT',
            hp: 145, speed: 0.0032, range: 0.040, aggroRange: 0.042, damage: 46, fireIntervalSec: 3.1,
            maxAmmo: 10, isMelee: false,
            weaponKind: 'boulder', siegeBonus: 1.65,
            armorTier: 1, penetrationTier: 2, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.MILITIA]: {
            zh: '铁矛乡勇', en: 'Militia Levy', shortZh: '勇', shortEn: 'ML',
            hp: 92, speed: 0.0042, range: 0.0046, aggroRange: 0.028, damage: 18, fireIntervalSec: 0.85,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.12, meleeKnockback: 0.0012,
            weaponKind: 'melee_spear', behaviorStyle: COMBAT_BEHAVIOR_STYLES.SPEAR_THRUST,
            antiCavalryBonus: 1.45,
            armorTier: 0, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.PIONEER]: {
            zh: '攻城工兵', en: 'Siege Sapper', shortZh: '工', shortEn: 'PI',
            hp: 112, speed: 0.0049, range: 0.0046, aggroRange: 0.025, damage: 16, fireIntervalSec: 0.88,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.10, meleeKnockback: 0.0018,
            weaponKind: 'melee_club', behaviorStyle: COMBAT_BEHAVIOR_STYLES.BRAWLER_SMASH,
            bluntStagger: 0.18, siegeBonus: 2.15,
            armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CAPTAIN]: {
            zh: '百夫长', en: 'Centurion', shortZh: '将', shortEn: 'CN',
            hp: 235, speed: 0.0052, range: 0.0050, aggroRange: 0.032, damage: 28, fireIntervalSec: 0.76,
            maxAmmo: 0, isMelee: true, meleeChargeMult: 1.14, meleeKnockback: 0.0022,
            weaponKind: 'melee_blade', behaviorStyle: COMBAT_BEHAVIOR_STYLES.BLADE_DUEL,
            knockbackResist: 0.50, rallyAura: true,
            armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.WORKER]: { zh: '石匠工徒', en: 'Mason', hp: 68, speed: 0.0035, workSpeedMult: 1.0, armorTier: 0, penetrationTier: 0 },
        [BATTLEFIELD_ROLES.CIVILIAN]: { zh: '城邦农夫', en: 'Peasant', hp: 54, speed: 0.0030, harvestMult: 1.05, armorTier: 0, penetrationTier: 0 },
    },
    // ===== Era 2: 蒸汽工业 =====
    2: {
        [BATTLEFIELD_ROLES.RIFLEMAN]: {
            zh: '栓动步兵', en: 'Line Infantry', shortZh: '步', shortEn: 'IN',
            hp: 135, speed: 0.0048, range: 0.022, aggroRange: 0.028, damage: 22, fireIntervalSec: 0.78,
            maxAmmo: 24, isMelee: false,
            weaponKind: 'musket', armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARCHER]: {
            zh: '线列神枪手', en: 'Sharpshooter', shortZh: '狙', shortEn: 'SH',
            hp: 108, speed: 0.0050, range: 0.033, aggroRange: 0.036, damage: 32, fireIntervalSec: 1.32,
            maxAmmo: 22, isMelee: false, accuracyBonus: 0.04,
            weaponKind: 'sniper', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CHARIOT]: {
            zh: '蒸汽装甲车', en: 'Armored Car', shortZh: '装', shortEn: 'AC',
            hp: 220, speed: 0.0076, range: 0.025, aggroRange: 0.030, damage: 21, fireIntervalSec: 0.68,
            maxAmmo: 26, isMelee: false,
            weaponKind: 'autocannon', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH,
            swiftMobility: true, knockbackResist: 0.55,
            armorTier: 2, penetrationTier: 2, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ROCKET_TROOPER]: {
            zh: '反坦爆破兵', en: 'AT Grenadier', shortZh: '反坦', shortEn: 'AT',
            hp: 126, speed: 0.0047, range: 0.025, aggroRange: 0.030, damage: 29, fireIntervalSec: 1.95,
            maxAmmo: 14, isMelee: false, antiVehicleBonus: 2.00,
            weaponKind: 'at_rocket', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 1, penetrationTier: 3, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.VANGUARD]: {
            zh: '钢铁突击兵', en: 'Stormtrooper', shortZh: '突', shortEn: 'ST',
            hp: 198, speed: 0.0043, range: 0.017, aggroRange: 0.025, damage: 24, fireIntervalSec: 0.78,
            maxAmmo: 22, isMelee: false,
            weaponKind: 'breacher_shotgun', frontalShieldReduction: 0.28, frontalShieldArcCos: 0.45, knockbackResist: 0.45,
            armorTier: 2, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.MG_TROOPER]: {
            zh: '重机枪班', en: 'Maxim MG', shortZh: '机', shortEn: 'MG',
            hp: 142, speed: 0.0042, range: 0.026, aggroRange: 0.029, damage: 24, fireIntervalSec: 0.70,
            maxAmmo: 28, isMelee: false,
            weaponKind: 'mg', armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.TANK]: {
            zh: '早期坦克', en: 'Landship Tank', shortZh: '坦', shortEn: 'TK',
            hp: 265, speed: 0.0062, range: 0.025, aggroRange: 0.030, damage: 38, fireIntervalSec: 3.50,
            maxAmmo: 12, isMelee: false, knockbackImmune: true, knockbackResist: 1.0,
            weaponKind: 'tank_ap', armorTier: 2, penetrationTier: 2, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ARTILLERY]: {
            zh: '野战榴弹炮', en: 'Field Howitzer', shortZh: '炮', shortEn: 'AR',
            hp: 185, speed: 0.0042, range: 0.047, aggroRange: 0.049, damage: 54, fireIntervalSec: 2.85,
            maxAmmo: 10, isMelee: false,
            weaponKind: 'artillery', armorTier: 1, penetrationTier: 3, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.AA_VEHICLE]: {
            zh: '蒸汽高射炮车', en: 'Steam Flak Truck', shortZh: '高炮', shortEn: 'FL',
            hp: 195, speed: 0.0060, range: 0.031, aggroRange: 0.034, damage: 19, fireIntervalSec: 1.15,
            maxAmmo: 24, isMelee: false,
            weaponKind: 'aa_mg', armorTier: 1, penetrationTier: 2, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.MILITIA]: {
            zh: '火枪民兵', en: 'Rifle Militia', shortZh: '民', shortEn: 'ML',
            hp: 96, speed: 0.0043, range: 0.018, aggroRange: 0.024, damage: 15, fireIntervalSec: 0.92,
            maxAmmo: 16, isMelee: false,
            weaponKind: 'musket', armorTier: 0, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.PIONEER]: {
            zh: '铁路工兵', en: 'Rail Pioneer', shortZh: '工', shortEn: 'PI',
            hp: 128, speed: 0.0050, range: 0.016, aggroRange: 0.023, damage: 14, fireIntervalSec: 0.92,
            maxAmmo: 14, isMelee: false, workSpeedMult: 1.25,
            weaponKind: 'musket', armorTier: 1, penetrationTier: 1, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CAPTAIN]: {
            zh: '蒸汽团长', en: 'Regiment Cmdr', shortZh: '官', shortEn: 'CM',
            hp: 255, speed: 0.0053, range: 0.021, aggroRange: 0.026, damage: 20, fireIntervalSec: 0.80,
            maxAmmo: 22, isMelee: false,
            weaponKind: 'musket', armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.WORKER]: { zh: '产业工人', en: 'Factory Worker', hp: 78, speed: 0.0037, workSpeedMult: 1.22, armorTier: 0, penetrationTier: 0 },
        [BATTLEFIELD_ROLES.CIVILIAN]: { zh: '城镇市民', en: 'Townsfolk', hp: 62, speed: 0.0031, harvestMult: 1.20, armorTier: 0, penetrationTier: 0 },
    },
    // ===== Era 3: 现代机械化（锚定 ROLE_SPEC_BY_CODE 基准值；步兵移速 +20%） =====
    3: {
        [BATTLEFIELD_ROLES.RIFLEMAN]: {
            zh: '突击步兵', en: 'Assault Infantry', shortZh: '步', shortEn: 'IN',
            hp: 145, speed: 0.0050, range: 0.023, aggroRange: 0.028, damage: 24, fireIntervalSec: 1.00,
            maxAmmo: 60, isMelee: false,
            weaponKind: 'rifle', burstShots: 5, burstIntervalSec: 0.07, burstDamageScale: 0.36,
            armorTier: 1, penetrationTier: 3, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARCHER]: {
            zh: '精确狙击兵', en: 'Marksman Sniper', shortZh: '狙', shortEn: 'SN',
            weaponKind: 'sniper', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 1, penetrationTier: 3, isMelee: false, accuracyBonus: 0.04,
        },
        [BATTLEFIELD_ROLES.CHARIOT]: {
            zh: '步兵战车', en: 'Assault IFV', shortZh: '战车', shortEn: 'IFV',
            weaponKind: 'autocannon', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH,
            swiftMobility: true, knockbackResist: 0.65,
            armorTier: 2, penetrationTier: 3, isMelee: false, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ROCKET_TROOPER]: {
            zh: '火箭兵', en: 'Rocket Trooper', shortZh: '火箭', shortEn: 'RK',
            weaponKind: 'at_rocket', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 1, penetrationTier: 4, isMelee: false, antiVehicleBonus: 2.15,
        },
        [BATTLEFIELD_ROLES.VANGUARD]: {
            zh: '重装防爆步兵', en: 'Heavy Breacher', shortZh: '重步', shortEn: 'BR',
            weaponKind: 'breacher_shotgun', frontalShieldReduction: 0.42, frontalShieldArcCos: 0.38, knockbackResist: 0.68,
            armorTier: 2, penetrationTier: 3, isMelee: false,
        },
        [BATTLEFIELD_ROLES.MG_TROOPER]: {
            zh: '反坦重火力', en: 'Heavy AT/MG', shortZh: '重', shortEn: 'MG',
            hp: 155, speed: 0.0043, range: 0.027, aggroRange: 0.032, damage: 26, fireIntervalSec: 1.05,
            maxAmmo: 70, isMelee: false,
            weaponKind: 'mg', burstShots: 7, burstIntervalSec: 0.055, burstDamageScale: 0.28,
            armorTier: 1, penetrationTier: 3, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.TANK]: {
            zh: '主战坦克', en: 'Main Battle Tank', shortZh: '坦', shortEn: 'TK',
            weaponKind: 'tank_ap', knockbackImmune: true, knockbackResist: 1.0,
            armorTier: 3, penetrationTier: 3, isMelee: false,
        },
        [BATTLEFIELD_ROLES.ARTILLERY]: {
            zh: '自行火炮', en: 'Self-Propelled Gun', shortZh: '炮', shortEn: 'AR',
            weaponKind: 'artillery', armorTier: 2, penetrationTier: 3, isMelee: false,
        },
        [BATTLEFIELD_ROLES.AA_VEHICLE]: {
            zh: '防空机枪车', en: 'AA Gun Vehicle', shortZh: '机防', shortEn: 'AAG',
            weaponKind: 'aa_mg', armorTier: 2, penetrationTier: 3, isMelee: false, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.SAM_VEHICLE]: {
            zh: '防空导弹车', en: 'SAM Vehicle', shortZh: '导防', shortEn: 'SAM',
            weaponKind: 'aa_missile', armorTier: 2, penetrationTier: 3, isMelee: false, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.PIONEER]: {
            zh: '战地工兵', en: 'Combat Pioneer', shortZh: '工', shortEn: 'PI',
            weaponKind: 'rifle', armorTier: 1, penetrationTier: 2, isMelee: false,
        },
        [BATTLEFIELD_ROLES.CAPTAIN]: {
            zh: '合成军团长', en: 'Corps Commander', shortZh: '官', shortEn: 'CM',
            weaponKind: 'rifle', armorTier: 2, penetrationTier: 3, isMelee: false,
        },
        [BATTLEFIELD_ROLES.MILITIA]: {
            zh: '自治民兵', en: 'Home Guard', shortZh: '民', shortEn: 'ML',
            weaponKind: 'rifle', armorTier: 1, penetrationTier: 2, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.WORKER]: { zh: '建筑工人', en: 'Worker', workSpeedMult: 1.45, armorTier: 0, penetrationTier: 0 },
        [BATTLEFIELD_ROLES.CIVILIAN]: { zh: '普通群众', en: 'Civilian', harvestMult: 1.38, armorTier: 0, penetrationTier: 0 },
    },
    // ===== Era 4: 硅基霸权 =====
    4: {
        [BATTLEFIELD_ROLES.RIFLEMAN]: {
            zh: '外骨骼步兵', en: 'Exo Trooper', shortZh: '外', shortEn: 'EX',
            hp: 195, speed: 0.0055, range: 0.027, aggroRange: 0.032, damage: 34, fireIntervalSec: 0.95,
            maxAmmo: 66, isMelee: false,
            weaponKind: 'energy_rifle', burstShots: 5, burstIntervalSec: 0.065, burstDamageScale: 0.40,
            armorTier: 2, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.ARCHER]: {
            zh: '激光狙击兵', en: 'Pulse Sniper', shortZh: '光狙', shortEn: 'PS',
            hp: 158, speed: 0.0058, range: 0.041, aggroRange: 0.044, damage: 48, fireIntervalSec: 1.12,
            maxAmmo: 28, isMelee: false, accuracyBonus: 0.05,
            weaponKind: 'energy_sniper', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 2, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CHARIOT]: {
            zh: '脉冲突击战车', en: 'Hover Assault IFV', shortZh: '脉冲车', shortEn: 'HV',
            hp: 325, speed: 0.0102, range: 0.032, aggroRange: 0.036, damage: 32, fireIntervalSec: 0.54,
            maxAmmo: 34, isMelee: false,
            weaponKind: 'energy_autocannon', behaviorStyle: COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH,
            swiftMobility: true, knockbackResist: 0.72,
            armorTier: 3, penetrationTier: 4, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ROCKET_TROOPER]: {
            zh: '反装甲导弹兵', en: 'Plasma AT Trooper', shortZh: '反甲', shortEn: 'PM',
            hp: 180, speed: 0.0054, range: 0.033, aggroRange: 0.037, damage: 44, fireIntervalSec: 1.68,
            maxAmmo: 18, isMelee: false, antiVehicleBonus: 2.25,
            weaponKind: 'energy_rocket', behaviorStyle: COMBAT_BEHAVIOR_STYLES.ARCHER_KITE,
            armorTier: 2, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.VANGUARD]: {
            zh: '泰坦护盾兵', en: 'Aegis Exo-Guard', shortZh: '盾甲', shortEn: 'AE',
            hp: 300, speed: 0.0050, range: 0.023, aggroRange: 0.029, damage: 36, fireIntervalSec: 0.66,
            maxAmmo: 30, isMelee: false,
            weaponKind: 'energy_rifle', frontalShieldReduction: 0.50, frontalShieldArcCos: 0.35,
            knockbackImmune: true, knockbackResist: 1.0,
            armorTier: 3, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.MG_TROOPER]: {
            zh: '电磁重火力', en: 'Gauss Gunner', shortZh: '磁', shortEn: 'GS',
            hp: 205, speed: 0.0048, range: 0.031, aggroRange: 0.035, damage: 36, fireIntervalSec: 0.95,
            maxAmmo: 78, isMelee: false,
            weaponKind: 'energy_mg', burstShots: 7, burstIntervalSec: 0.05, burstDamageScale: 0.30,
            armorTier: 2, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.TANK]: {
            zh: '磁轨主战坦克', en: 'Railgun MBT', shortZh: '轨', shortEn: 'RT',
            hp: 450, speed: 0.0084, range: 0.034, aggroRange: 0.038, damage: 64, fireIntervalSec: 2.70,
            maxAmmo: 18, isMelee: false, knockbackImmune: true, knockbackResist: 1.0,
            weaponKind: 'railgun', armorTier: 4, penetrationTier: 4, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.ARTILLERY]: {
            zh: '制导火箭炮', en: 'Precision MLRS', shortZh: '导', shortEn: 'ML',
            hp: 265, speed: 0.0056, range: 0.058, aggroRange: 0.060, damage: 80, fireIntervalSec: 2.25,
            maxAmmo: 14, isMelee: false,
            weaponKind: 'guided_rocket', armorTier: 3, penetrationTier: 4, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.AA_VEHICLE]: {
            zh: '脉冲防空炮车', en: 'Pulse AA Vehicle', shortZh: '脉防', shortEn: 'PA',
            hp: 295, speed: 0.0076, range: 0.040, aggroRange: 0.043, damage: 32, fireIntervalSec: 0.88,
            maxAmmo: 30, isMelee: false,
            weaponKind: 'energy_aa', armorTier: 3, penetrationTier: 4, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.SAM_VEHICLE]: {
            zh: '激光防空导弹车', en: 'Laser SAM Vehicle', shortZh: '光导', shortEn: 'LS',
            hp: 305, speed: 0.0074, range: 0.044, aggroRange: 0.046, damage: 46, fireIntervalSec: 2.05,
            maxAmmo: 20, isMelee: false,
            weaponKind: 'aa_missile', armorTier: 3, penetrationTier: 4, isVehicle: true,
        },
        [BATTLEFIELD_ROLES.PIONEER]: {
            zh: '纳米工程班', en: 'Nano Engineer', shortZh: '工', shortEn: 'NE',
            hp: 175, speed: 0.0058, range: 0.020, aggroRange: 0.026, damage: 20, fireIntervalSec: 0.78,
            maxAmmo: 22, isMelee: false,
            weaponKind: 'energy_rifle', armorTier: 2, penetrationTier: 3, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.CAPTAIN]: {
            zh: '硅基指挥官', en: 'Silicon Cmdr', shortZh: '统', shortEn: 'SC',
            hp: 340, speed: 0.0059, range: 0.026, aggroRange: 0.031, damage: 30, fireIntervalSec: 0.64,
            maxAmmo: 28, isMelee: false,
            weaponKind: 'energy_rifle', armorTier: 3, penetrationTier: 4, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.MILITIA]: {
            zh: '智能义勇队', en: 'Cyber Guard', shortZh: '卫', shortEn: 'CG',
            hp: 136, speed: 0.0049, range: 0.022, aggroRange: 0.026, damage: 22, fireIntervalSec: 0.76,
            maxAmmo: 24, isMelee: false,
            weaponKind: 'energy_rifle', armorTier: 2, penetrationTier: 3, isVehicle: false,
        },
        [BATTLEFIELD_ROLES.WORKER]: { zh: '自动工程工', en: 'Auto Builder', hp: 135, speed: 0.0040, workSpeedMult: 1.80, armorTier: 1, penetrationTier: 0 },
        [BATTLEFIELD_ROLES.CIVILIAN]: { zh: '硅基公民', en: 'Citizen', hp: 96, speed: 0.0034, harvestMult: 1.65, armorTier: 0, penetrationTier: 0 },
    },
});

const roleCount = ROLE_SPEC_BY_CODE.length;
const ERA_ROLE_SPEC_LUT = new Array((MAX_ERA_INDEX + 1) * roleCount);

for (let eraIdx = 0; eraIdx < 5; eraIdx += 1) {
    const eraMap = ERA_ROLE_OVERRIDES[eraIdx] || {};
    for (let roleCode = 0; roleCode < roleCount; roleCode += 1) {
        const base = ROLE_SPEC_BY_CODE[roleCode] || ROLE_SPEC_BY_CODE[0];
        const ov = eraMap[roleCode] || null;
        const merged = {
            ...base,
            ...(ov || {}),
            eraIndex: eraIdx,
            worldRadius: getGroundUnitDimensions(roleCode, eraIdx).radius,
            aggroRange: ov?.aggroRange ?? (roleCode === BATTLEFIELD_ROLES.ZOMBIE ? 0.145 : Math.max(base.range || 0.015, 0.024)),
            isMelee: Boolean(ov?.isMelee ?? base.isMelee),
            meleeChargeMult: ov?.meleeChargeMult ?? base.meleeChargeMult ?? 1.12,
            meleeKnockback: ov?.meleeKnockback ?? 0.0014,
            antiVehicleBonus: ov?.antiVehicleBonus ?? base.antiVehicleBonus ?? 1.0,
            antiCavalryBonus: ov?.antiCavalryBonus ?? base.antiCavalryBonus ?? 1.0,
            chargeBonusMult: ov?.chargeBonusMult ?? base.chargeBonusMult ?? 1.0,
            siegeBonus: ov?.siegeBonus ?? base.siegeBonus ?? 1.0,
            bluntStagger: ov?.bluntStagger ?? base.bluntStagger ?? 0,
            frontalShieldReduction: ov?.frontalShieldReduction ?? base.frontalShieldReduction ?? 0,
            frontalShieldArcCos: ov?.frontalShieldArcCos ?? base.frontalShieldArcCos ?? 0.35,
            knockbackImmune: Boolean(ov?.knockbackImmune ?? base.knockbackImmune ?? false),
            knockbackResist: ov?.knockbackImmune
                ? 1.0
                : Math.max(0, Math.min(1, ov?.knockbackResist ?? base.knockbackResist ?? 0)),
            isMounted: Boolean(ov?.isMounted ?? base.isMounted ?? false),
            cavalryClass: ov?.cavalryClass ?? base.cavalryClass ?? null,
            swiftMobility: Boolean(ov?.swiftMobility ?? base.swiftMobility ?? false),
            rallyAura: Boolean(ov?.rallyAura ?? base.rallyAura ?? (roleCode === BATTLEFIELD_ROLES.CAPTAIN)),
            behaviorStyle: ov?.behaviorStyle ?? base.behaviorStyle ?? (
                roleCode === BATTLEFIELD_ROLES.ZOMBIE ? COMBAT_BEHAVIOR_STYLES.ZOMBIE_POUNCE : COMBAT_BEHAVIOR_STYLES.STANDARD
            ),
            accuracyBonus: ov?.accuracyBonus ?? base.accuracyBonus ?? 0,
            workSpeedMult: ov?.workSpeedMult ?? 1.0,
            harvestMult: ov?.harvestMult ?? 1.0,
            weaponKind: ov?.weaponKind ?? base.weaponKind ?? (
                roleCode === BATTLEFIELD_ROLES.ARTILLERY ? 'artillery'
                    : (roleCode === BATTLEFIELD_ROLES.TANK ? 'tank_ap'
                        : (roleCode === BATTLEFIELD_ROLES.MG_TROOPER ? 'mg'
                            : (roleCode === BATTLEFIELD_ROLES.AA_VEHICLE ? 'aa_mg'
                                : (roleCode === BATTLEFIELD_ROLES.SAM_VEHICLE ? 'aa_missile'
                                    : (roleCode === BATTLEFIELD_ROLES.ARCHER ? 'sniper'
                                        : (roleCode === BATTLEFIELD_ROLES.CHARIOT ? 'autocannon'
                                            : (roleCode === BATTLEFIELD_ROLES.ROCKET_TROOPER ? 'at_rocket' : 'rifle')))))))
            ),
            armorTier: ov?.armorTier ?? base.armorTier ?? (base.isVehicle ? 2 : 1),
            penetrationTier: ov?.penetrationTier ?? base.penetrationTier ?? (base.isVehicle ? 3 : 1),
            shortZh: ov?.shortZh ?? (base.zh ? base.zh.slice(0, 1) : '兵'),
            shortEn: ov?.shortEn ?? (base.en ? base.en.slice(0, 2).toUpperCase() : 'UN'),
        };
        ERA_ROLE_SPEC_LUT[eraIdx * roleCount + roleCode] = Object.freeze(merged);
    }
}

export function getEraRoleSpec(roleCode, eraIndex = 3) {
    const e = eraIndex >= 0 && eraIndex <= MAX_ERA_INDEX ? (eraIndex | 0) : 3;
    const r = roleCode >= 0 && roleCode < roleCount ? (roleCode | 0) : 0;
    return ERA_ROLE_SPEC_LUT[e * roleCount + r];
}
