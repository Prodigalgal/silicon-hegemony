import { getGroundUnitDimensions } from './groundUnitDimensions.js';

/**
 * @file battlefieldCatalog.js
 * @description 动态像素沙盒（WorldBox 风格）混编个体兵种表、容量上限与初始编组配置。
 * 彻底去 `k` 化：每个槽位代表 1 名真实活体像素士兵或 1 台真实微缩载具。
 */

export const MAX_BATTLEFIELD_UNITS = 1800;
export const MAX_UNITS_PER_FACTION = 340;
export const BATTLEFIELD_STEP_DT = 0.05; // 20 Hz 固定逻辑步长
export const ZOMBIE_FACTION_ID = 'zombie_horde';
export const SANDBOX_NEUTRAL_FACTION_ID = 'sandbox_neutral';
export const ZOMBIE_BALANCE = Object.freeze({
    outbreakRatio: 0.06,
    outbreakMin: 2,
    outbreakMax: 12,
    maxHorde: 260,
    bitesToTurn: 1,
    biteRecoverySec: 7,
    newlyTurnedCooldownSec: 1.25,
    extraReach: 0.0011,
    vehicleDamageMultiplier: 0.40,
});

export const BATTLEFIELD_ROLES = Object.freeze({
    RIFLEMAN: 0,
    MG_TROOPER: 1,
    TANK: 2,
    ARTILLERY: 3,
    AA_VEHICLE: 4,
    PIONEER: 5,
    CAPTAIN: 6,
    WORKER: 7,
    CIVILIAN: 8,
    MILITIA: 9,
    // ---- 新增跨五时代同步升级兵种与专职防空导弹车 ----
    ARCHER: 10,          // 弓箭兵 → 长弓兵 → 线列神枪手 → 精确狙击兵 → 激光狙击兵
    CHARIOT: 11,         // 原始战车 → 青铜战车 → 蒸汽装甲车 → 步兵战车 → 脉冲突击战车
    ROCKET_TROOPER: 12,  // 投矛猎手 → 破甲标枪手 → 反坦爆破兵 → 火箭兵 → 反装甲导弹兵（对载具特攻）
    VANGUARD: 13,        // 巨盾勇士 → 重甲盾卫 → 钢铁突击兵 → 重装防爆步兵 → 泰坦护盾兵
    SAM_VEHICLE: 14,     // 机动防空导弹车 → 激光防空导弹车（专发防空导弹，与防空机枪车严格分科）
    ZOMBIE: 15,          // 全球丧尸事件感染体
    ANTI_TANK_GUN: 16,
    HOWITZER: 17,
    MEDIC: 18,
    REPAIR_TECHNICIAN: 19,
});

/**
 * 权威弹道物理运动模式枚举（杜绝任何子弹/激光违背物理拐弯！）：
 * - ballistic_straight: 枪弹/机炮/防空机枪/高炮/坦克穿甲弹 — 纯牛顿直线初速 + 真实重力微坠，严禁横向拐弯；
 * - beam_straight: 激光/硅基能量束 — 绝对笔直光束，零重力、零拐弯；
 * - parabolic: 弓箭/投矛/投石/重炮榴弹 — 纯牛顿自由落体抛物线；
 * - rocket_straight: 肩扛反坦火箭弹 — 直线固体火箭助推加速 + 微重力，严禁横向拐弯；
 * - guided_missile: 空地导弹/地空拦截导弹/制导火箭炮 — 唯一允许有限过载比例导引平顺转弯的制导武器！
 */
export const PROJECTILE_PHYSICS_MODES = Object.freeze({
    MELEE: 'melee',
    BALLISTIC_STRAIGHT: 'ballistic_straight',
    BEAM_STRAIGHT: 'beam_straight',
    PARABOLIC: 'parabolic',
    ROCKET_STRAIGHT: 'rocket_straight',
    GUIDED_MISSILE: 'guided_missile',
});

/**
 * 近战基础判定。远程单位使用 unitComposure 中的独立评分。
 * - 0★ 新兵: 50%
 * - 1★ 老兵: 67%
 * - 2★ 精锐: 83%
 * - 3★ 满星英雄: 100%（严格上限 <= 1.0）
 */
export const BASE_UNIT_HIT_RATE = 0.50;
export const MAX_UNIT_HIT_RATE = 1.00;
export const MAX_VETERAN_STAR_RANK = 3;

export function computeUnitHitRate(veteranRank = 0, traitFlags = 0, roleSpec = null) {
    const rank = Math.max(0, Math.min(MAX_VETERAN_STAR_RANK, Number(veteranRank) || 0));
    const starGain = (rank / MAX_VETERAN_STAR_RANK) * (MAX_UNIT_HIT_RATE - BASE_UNIT_HIT_RATE);
    const sharpBonus = ((Number(traitFlags) || 0) & UNIT_TRAITS.SHARPSHOOTER) !== 0 ? 0.05 : 0;
    const roleBonus = Number.isFinite(roleSpec?.accuracyBonus) ? roleSpec.accuracyBonus : 0;
    return Math.max(0.25, Math.min(MAX_UNIT_HIT_RATE, BASE_UNIT_HIT_RATE + starGain + sharpBonus + roleBonus));
}

export function isVehicleTargetRole(roleCode) {
    const r = Number(roleCode);
    if (r === BATTLEFIELD_ROLES.CHARIOT) return true;
    if (r === BATTLEFIELD_ROLES.ARTILLERY) return true;
    if (r === BATTLEFIELD_ROLES.AA_VEHICLE) return true;
    if (r === BATTLEFIELD_ROLES.SAM_VEHICLE) return true;
    if (r === BATTLEFIELD_ROLES.ANTI_TANK_GUN || r === BATTLEFIELD_ROLES.HOWITZER) return true;
    if (r === BATTLEFIELD_ROLES.TANK) return true; // 含古典铁骑/早期坦克/主战坦克/磁轨坦克均属载具/重骑机动目标
    return false;
}

export const SOCIETY_TASK_STATES = Object.freeze({
    IDLE: 0,
    WORKER_FETCH_MAT: 1,
    WORKER_HAUL_TO_SITE: 2,
    WORKER_BUILD_OR_REPAIR: 3,
    CIV_FARMING: 4,
    CIV_HAUL_HARVEST: 5,
    CIV_ENLIST_MILITIA: 6,
    MILITIA_DEFEND_ENGAGE: 7,
    MILITIA_UPGRADE_REGULAR: 8,
    CIV_RECLAIM_FARM: 9,
    CIV_TRAIN_WORKER: 10,
    WORKER_TRAIN_PIONEER: 11,
    CIV_REST_HOME: 12,
    SOCIAL_GATHER: 13,
    MILITIA_SALUTE: 14,
    CIV_FLEE_REFUGE: 15,
    WORKER_HANDLING_CARGO: 16,
    CIV_UNLOAD_HARVEST: 17,
    CIV_LIFT_HARVEST: 18,
    CIV_LIGHT_DUTY: 19,
});

/**
 * 个体性格与特质位掩码（零 GC Uint8Array 存储，赋予每名小人独特性格差异）。
 */
export const UNIT_TRAITS = Object.freeze({
    NONE: 0,
    BRAVE: 1,        // 勇敢：抗压制、士气衰减减半、绝不轻易溃逃
    CAUTIOUS: 2,     // 谨慎：更积极寻找森林/工事掩体与规避炮击
    DILIGENT: 4,     // 勤劳：工人搬料与建筑施工/农夫耕作提速 +25%
    SHARPSHOOTER: 8, // 神射手：攻击散布更小、老兵晋升更快
});

/**
 * 关节级攻击动作类型（同步 WebGL 独立武器枢轴前刺/盾击/骑枪冲锋/钝器重砸/刃器斜劈/丧尸扑咬）。
 */
export const ATTACK_ANIM_KINDS = Object.freeze({
    NONE: 0,
    THRUST: 1,          // 长矛/标枪拉回水平直刺
    CLEAVE: 2,          // 酋长战斧/百夫长短剑斜劈（仅刃器触发 3D 曲面弯月刀光）
    BOW_DRAW: 3,        // 弓箭手拉弓仰射撒放
    CATAPULT_THROW: 4,  // 投石机木臂蓄力 110° 猛弹抛石
    GUN_FIRE: 5,        // 步枪/机枪/能量步枪射击
    CANNON_BLAST: 6,    // 坦克/火炮主炮后坐与炮口制退焰
    SHIELD_BASH: 7,     // 巨盾勇士/重甲盾卫沉身举盾猛推盾击
    LANCE_CHARGE: 8,    // 重装铁骑伏身夹枪纵马贯阵冲刺
    BLUNT_SMASH: 9,     // 石棒乡勇/攻城工兵高举重锤/木棒过顶砸击
    BITE_LUNGE: 10,     // 丧尸狂暴前扑撕咬
    JAVELIN_THROW: 11,
    CROSSBOW_RELEASE: 12,
    SHOULDER_LAUNCH: 13,
});

/**
 * 兵种专属战场行为模式枚举（驱动不同兵种的移动与攻防 AI 差异化）。
 */
export const COMBAT_BEHAVIOR_STYLES = Object.freeze({
    STANDARD: 'standard',
    SPEAR_THRUST: 'spear_thrust',         // 枪兵：直逼敌阵反复直刺、正面架矛反骑
    SHIELD_WALL: 'shield_wall',           // 盾兵：举盾稳步推进、盾面向敌、近身盾击震退
    BRAWLER_SMASH: 'brawler_smash',       // 石棒/工兵：迎面挥砸钝击、工兵破拆建筑
    BLADE_DUEL: 'blade_duel',             // 酋长/百夫长：挥刃横劈压阵鼓舞
    CAVALRY_CYCLE: 'cavalry_cycle',       // 重骑兵：加速冲锋→撞击破阵→斜向脱离拉距→回马再冲
    CHARIOT_SKIRMISH: 'chariot_skirmish', // 轻骑战车/突击车：高速侧翼绕行游射，绝不停死在原地
    ARCHER_KITE: 'archer_kite',           // 弓箭/标枪/狙击手：远距射击，近战贴脸时灵巧拉扯后撤
    ZOMBIE_POUNCE: 'zombie_pounce',       // 丧尸：狂暴扑咬
});

/**
 * WorldBox 级微型头顶意图标枚举（零字符串存储，直接映射 Uint8Array 黑板与 2D 离屏 Sprite 图集）。
 */
export const UNIT_INTENT_KINDS = Object.freeze({
    NONE: 0,
    ALERT_ENEMY: 1,    // ! 发现敌军 / 警觉拦截 / 平民遇袭惊逃
    SUPPRESSED: 2,     // ⚡ 遭炮火/机枪压制卧倒散开
    TAKE_COVER: 3,     // 🛡 抢占树林/工事/坦克掩体
    WORK_BUILD: 4,     // 🔧 工人/工兵奔赴施工抢修
    HARVEST_FARM: 5,   // 🌾 群众丰收交粮 / 开垦农田
    SOCIAL_CHAT: 6,    // 💬 歇脚聚聊 / 换岗敬礼
    RALLY_PROMOTE: 7,  // 🎺 军团长吹哨鼓舞 / 职业晋升转职
    LOW_AMMO: 8,       // ✖ 弹药告罄求援
});

/**
 * 小队级微战术角色槽位（零 GC Uint8Array 存储）。
 */
export const SQUAD_MICRO_ROLES = Object.freeze({
    FREE: 0,
    TANK_ESCORT_L: 1,
    TANK_ESCORT_R: 2,
    OVERWATCH_A: 3,
    OVERWATCH_B: 4,
    COVER_AMBUSH: 5,
});

export const CARRY_KINDS = Object.freeze({
    NONE: 0,
    MATERIALS: 1,
    GRAIN: 2,
    GEAR: 3,
});

export function isCorpsEligibleRole(roleCode) {
    return (roleCode >= BATTLEFIELD_ROLES.RIFLEMAN && roleCode <= BATTLEFIELD_ROLES.AA_VEHICLE)
        || (roleCode >= BATTLEFIELD_ROLES.ARCHER && roleCode <= BATTLEFIELD_ROLES.SAM_VEHICLE)
        || roleCode === BATTLEFIELD_ROLES.ANTI_TANK_GUN || roleCode === BATTLEFIELD_ROLES.HOWITZER;
}

export function isSocietyManagedRole(roleCode) {
    return roleCode === BATTLEFIELD_ROLES.WORKER
        || roleCode === BATTLEFIELD_ROLES.CIVILIAN
        || roleCode === BATTLEFIELD_ROLES.MILITIA;
}

export const UNIT_ORDER_MODES = Object.freeze({
    LOOSE_PATROL: 0,
    GARRISON_LINE: 1,
    RALLY_TO_CAPTAIN: 2,
    CORPS_MARCH: 3,
    CORPS_HOLD: 4,
    RETREAT: 5,
    ROUTING: 6,
});

export const ROLE_KEY_BY_CODE = Object.freeze([
    'rifleman',
    'mg_trooper',
    'tank',
    'artillery',
    'aa_vehicle',
    'pioneer',
    'captain',
    'worker',
    'civilian',
    'militia',
    'archer',
    'chariot',
    'rocket_trooper',
    'vanguard',
    'sam_vehicle',
    'zombie',
    'anti_tank_gun',
    'howitzer',
    'medic',
    'repair_technician',
]);

export const ROLE_CODE_BY_KEY = Object.freeze({
    rifleman: BATTLEFIELD_ROLES.RIFLEMAN,
    mg_trooper: BATTLEFIELD_ROLES.MG_TROOPER,
    tank: BATTLEFIELD_ROLES.TANK,
    artillery: BATTLEFIELD_ROLES.ARTILLERY,
    aa_vehicle: BATTLEFIELD_ROLES.AA_VEHICLE,
    pioneer: BATTLEFIELD_ROLES.PIONEER,
    captain: BATTLEFIELD_ROLES.CAPTAIN,
    worker: BATTLEFIELD_ROLES.WORKER,
    civilian: BATTLEFIELD_ROLES.CIVILIAN,
    militia: BATTLEFIELD_ROLES.MILITIA,
    archer: BATTLEFIELD_ROLES.ARCHER,
    chariot: BATTLEFIELD_ROLES.CHARIOT,
    rocket_trooper: BATTLEFIELD_ROLES.ROCKET_TROOPER,
    vanguard: BATTLEFIELD_ROLES.VANGUARD,
    sam_vehicle: BATTLEFIELD_ROLES.SAM_VEHICLE,
    zombie: BATTLEFIELD_ROLES.ZOMBIE,
    anti_tank_gun: BATTLEFIELD_ROLES.ANTI_TANK_GUN,
    howitzer: BATTLEFIELD_ROLES.HOWITZER,
    medic: BATTLEFIELD_ROLES.MEDIC,
    repair_technician: BATTLEFIELD_ROLES.REPAIR_TECHNICIAN,
});

/**
 * 各兵种在归一化战役平面 [0..1] 下的物理与混编参数（Era 3 现代基准）。
 * - 步兵全系移速上调 +20%（0.0042 -> 0.0050），依然严格慢于坦克/战车/防空车/卡车，保持统一单调速度阶梯！
 */
export const ROLE_SPEC_BY_CODE = Object.freeze([
    // 0: rifleman 步兵小人（步兵移速 +20%：0.0042 -> 0.0050；统一微型沙盘人体比例尺）
    {
        code: 0,
        key: 'rifleman',
        zh: '步兵',
        en: 'Rifleman',
        speed: 0.0050,
        radius: 0.00044,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.RIFLEMAN).radius,
        mass: 1.0,
        hp: 145,
        maxAmmo: 28,
        range: 0.023,
        damage: 24,
        fireIntervalSec: 0.68,
        paintRadius: 2,
        formationRank: 0.0007,
        isVehicle: false,
    },
    // 1: mg_trooper 重机枪/反坦班（步兵系移速 +20%：0.0036 -> 0.0043）
    {
        code: 1,
        key: 'mg_trooper',
        zh: '重火力',
        en: 'MG/AT',
        speed: 0.0043,
        radius: 0.00048,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.MG_TROOPER).radius,
        mass: 1.2,
        hp: 155,
        maxAmmo: 32,
        range: 0.027,
        damage: 26,
        fireIntervalSec: 0.65,
        paintRadius: 2,
        formationRank: -0.001,
        isVehicle: false,
    },
    // 2: tank 主战坦克（0.0076；主炮射速折半：fireIntervalSec 3.10）
    {
        code: 2,
        key: 'tank',
        zh: '坦克',
        en: 'Tank',
        speed: 0.0076,
        radius: 0.00142,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.TANK).radius,
        mass: 4.5,
        hp: 340,
        maxAmmo: 14,
        range: 0.028,
        damage: 46,
        fireIntervalSec: 3.10,
        paintRadius: 3,
        formationRank: 0.005,
        isVehicle: true,
    },
    // 3: artillery 自行火炮
    {
        code: 3,
        key: 'artillery',
        zh: '火炮',
        en: 'Artillery',
        speed: 0.0052,
        radius: 0.00142,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.ARTILLERY).radius,
        mass: 3.8,
        hp: 210,
        maxAmmo: 10,
        range: 0.052,
        damage: 62,
        fireIntervalSec: 2.6,
        paintRadius: 1,
        formationRank: -0.0065,
        isVehicle: true,
    },
    // 4: aa_vehicle 自行防空机枪车（专发防空机枪与高炮弹幕，与防空导弹车严格分科！）
    {
        code: 4,
        key: 'aa_vehicle',
        zh: '防空机枪车',
        en: 'AA Gun Vehicle',
        speed: 0.0068,
        radius: 0.00124,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.AA_VEHICLE).radius,
        mass: 3.2,
        hp: 235,
        maxAmmo: 26,
        range: 0.034,
        damage: 22,
        fireIntervalSec: 1.05,
        paintRadius: 1,
        formationRank: -0.0045,
        isVehicle: true,
    },
    // 5: pioneer 工兵开拓班（步兵系移速 +20%：0.0044 -> 0.0053）
    {
        code: 5,
        key: 'pioneer',
        zh: '工兵',
        en: 'Pioneer',
        speed: 0.0053,
        radius: 0.00047,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.PIONEER).radius,
        mass: 1.3,
        hp: 145,
        maxAmmo: 14,
        range: 0.017,
        damage: 14,
        fireIntervalSec: 0.95,
        paintRadius: 2,
        formationRank: -0.0028,
        isVehicle: false,
    },
    // 6: captain 军团长/战旗指挥官（步兵系移速 +20%：0.0046 -> 0.0055）
    {
        code: 6,
        key: 'captain',
        zh: '军团长',
        en: 'Captain',
        speed: 0.0055,
        radius: 0.00052,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.CAPTAIN).radius,
        mass: 1.5,
        hp: 310,
        maxAmmo: 28,
        range: 0.023,
        damage: 24,
        fireIntervalSec: 0.72,
        paintRadius: 3,
        formationRank: 0.0,
        isVehicle: false,
    },
    // 7: worker 智能建筑工人（稳健搬料步速 0.0038）
    {
        code: 7,
        key: 'worker',
        zh: '工人',
        en: 'Worker',
        speed: 0.0038,
        radius: 0.00044,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.WORKER).radius,
        mass: 1.0,
        hp: 90,
        maxAmmo: 0,
        range: 0,
        damage: 0,
        fireIntervalSec: 2.0,
        paintRadius: 0,
        formationRank: 0,
        isVehicle: false,
        isNonCombatant: true,
    },
    // 8: civilian 普通群众（舒缓市井步速 0.0032）
    {
        code: 8,
        key: 'civilian',
        zh: '群众',
        en: 'Civilian',
        speed: 0.0032,
        radius: 0.00038,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.CIVILIAN).radius,
        mass: 0.9,
        hp: 70,
        maxAmmo: 0,
        range: 0,
        damage: 0,
        fireIntervalSec: 2.0,
        paintRadius: 0,
        formationRank: 0,
        isVehicle: false,
        isNonCombatant: true,
    },
    // 9: militia 自治民兵（步兵系移速 +20%：0.0038 -> 0.0046）
    {
        code: 9,
        key: 'militia',
        zh: '民兵',
        en: 'Militia',
        speed: 0.0046,
        radius: 0.00042,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.MILITIA).radius,
        mass: 1.0,
        hp: 105,
        maxAmmo: 18,
        range: 0.020,
        damage: 16,
        fireIntervalSec: 0.88,
        paintRadius: 1,
        formationRank: 0,
        isVehicle: false,
        isAutonomousMilitia: true,
    },
    // 10: archer 远程精确射手系（原始弓箭兵 → 现代精确狙击兵，长射程高精度点杀）
    {
        code: 10,
        key: 'archer',
        zh: '精确狙击兵',
        en: 'Marksman',
        speed: 0.0053,
        radius: 0.00043,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.ARCHER).radius,
        mass: 0.95,
        hp: 120,
        maxAmmo: 22,
        range: 0.036,
        damage: 38,
        fireIntervalSec: 1.28,
        accuracyBonus: 0.04,
        paintRadius: 2,
        formationRank: -0.0024,
        isVehicle: false,
    },
    // 11: chariot 战车/步兵战车系（原始战车 → 现代步兵战车，高速机动压制步兵与侧翼包抄）
    {
        code: 11,
        key: 'chariot',
        zh: '步兵战车',
        en: 'Assault IFV',
        speed: 0.0092,
        radius: 0.00130,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.CHARIOT).radius,
        mass: 3.4,
        hp: 255,
        maxAmmo: 28,
        range: 0.027,
        damage: 24,
        fireIntervalSec: 0.62,
        paintRadius: 2,
        formationRank: 0.0042,
        isVehicle: true,
    },
    // 12: rocket_trooper 反载具特攻火箭兵系（原始投矛猎手 → 现代火箭兵，对所有载具类单位强力特攻 2.15x！）
    {
        code: 12,
        key: 'rocket_trooper',
        zh: '火箭兵',
        en: 'Rocket Trooper',
        speed: 0.0049,
        radius: 0.00046,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.ROCKET_TROOPER).radius,
        mass: 1.15,
        hp: 138,
        maxAmmo: 14,
        range: 0.029,
        damage: 34,
        fireIntervalSec: 1.85,
        antiVehicleBonus: 2.15,
        paintRadius: 2,
        formationRank: 0.0008,
        isVehicle: false,
    },
    // 13: vanguard 重盾先锋/重装防爆步兵系（原始巨盾勇士 → 现代重装防爆步兵，前排高甲承伤破阵）
    {
        code: 13,
        key: 'vanguard',
        zh: '重装防爆步兵',
        en: 'Heavy Breacher',
        speed: 0.0045,
        radius: 0.00050,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.VANGUARD).radius,
        mass: 1.6,
        hp: 225,
        maxAmmo: 24,
        range: 0.019,
        damage: 28,
        fireIntervalSec: 0.74,
        paintRadius: 2,
        formationRank: 0.0052,
        isVehicle: false,
    },
    // 14: sam_vehicle 机动防空导弹车（专发地空追踪导弹拦截无人机/运输机/来袭导弹，与防空机枪车严格分科！）
    {
        code: 14,
        key: 'sam_vehicle',
        zh: '防空导弹车',
        en: 'SAM Vehicle',
        speed: 0.0066,
        radius: 0.00136,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.SAM_VEHICLE).radius,
        mass: 3.4,
        hp: 240,
        maxAmmo: 16,
        range: 0.036,
        damage: 36,
        fireIntervalSec: 2.45,
        paintRadius: 1,
        formationRank: -0.0054,
        isVehicle: true,
    },
    // 15: zombie 丧尸感染体，狂暴疾驰，只要攻击到活体目标一次即刻感染转化。
    {
        code: 15,
        key: 'zombie',
        zh: '丧尸',
        en: 'Zombie',
        speed: 0.0054,
        radius: 0.00045,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.ZOMBIE).radius,
        mass: 1.32,
        hp: 135,
        maxAmmo: 0,
        range: 0.0026,
        damage: 22,
        fireIntervalSec: 0.90,
        paintRadius: 0,
        formationRank: 0.006,
        isVehicle: false,
        isMelee: true,
        weaponKind: 'melee_bite',
        meleeChargeMult: 1.24,
        knockbackResist: 0.30,
    },
    {
        code: BATTLEFIELD_ROLES.ANTI_TANK_GUN,
        key: 'anti_tank_gun',
        zh: '反坦克炮',
        en: 'Anti-tank gun',
        speed: 0.0020,
        radius: 0.0010,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.ANTI_TANK_GUN).radius,
        mass: 2.8,
        hp: 150,
        maxAmmo: 14,
        range: 0.042,
        damage: 43,
        fireIntervalSec: 3.6,
        paintRadius: 2,
        formationRank: -0.004,
        isVehicle: true,
        isTowed: true,
        armorTier: 1,
        penetrationTier: 3,
        weaponKind: 'tank_ap',
        antiVehicleBonus: 2.35,
    },
    {
        code: BATTLEFIELD_ROLES.HOWITZER,
        key: 'howitzer',
        zh: '牵引榴弹炮',
        en: 'Towed howitzer',
        speed: 0.0016,
        radius: 0.0012,
        worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.HOWITZER).radius,
        mass: 3.3,
        hp: 178,
        maxAmmo: 12,
        range: 0.066,
        damage: 70,
        fireIntervalSec: 5.4,
        paintRadius: 2,
        formationRank: -0.007,
        isVehicle: true,
        isTowed: true,
        indirectFire: true,
        armorTier: 1,
        weaponKind: 'artillery',
    },
    {
        code: BATTLEFIELD_ROLES.MEDIC, key: 'medic', zh: '医疗兵', en: 'Medic',
        speed: 0.0037, radius: 0.0008, worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.MEDIC).radius,
        mass: 1, hp: 74, maxAmmo: 0, range: 0, damage: 0, fireIntervalSec: 1,
        paintRadius: 0, formationRank: 0, armorTier: 0, penetrationTier: 0, weaponKind: 'none', isVehicle: false,
    },
    {
        code: BATTLEFIELD_ROLES.REPAIR_TECHNICIAN, key: 'repair_technician', zh: '维修工', en: 'Repair technician',
        speed: 0.0037, radius: 0.0008, worldRadius: getGroundUnitDimensions(BATTLEFIELD_ROLES.REPAIR_TECHNICIAN).radius,
        mass: 1.05, hp: 82, maxAmmo: 0, range: 0, damage: 0, fireIntervalSec: 1,
        paintRadius: 0, formationRank: 0, armorTier: 0, penetrationTier: 0, weaponKind: 'none', isVehicle: false,
    },
]);

/**
 * 每国开局初始真实个体编制（Era 3 现代混编：含步兵、狙击、步战车、火箭兵、重装防爆步兵、重火力、坦克、火炮、防空机枪车、防空导弹车）。
 */
export const INITIAL_FACTION_COMPOSITION = Object.freeze([
    { role: BATTLEFIELD_ROLES.RIFLEMAN, count: 14 },
    { role: BATTLEFIELD_ROLES.ARCHER, count: 4 },
    { role: BATTLEFIELD_ROLES.CHARIOT, count: 3 },
    { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, count: 4 },
    { role: BATTLEFIELD_ROLES.VANGUARD, count: 3 },
    { role: BATTLEFIELD_ROLES.MG_TROOPER, count: 4 },
    { role: BATTLEFIELD_ROLES.TANK, count: 3 },
    { role: BATTLEFIELD_ROLES.ARTILLERY, count: 2 },
    { role: BATTLEFIELD_ROLES.AA_VEHICLE, count: 2 },
    { role: BATTLEFIELD_ROLES.SAM_VEHICLE, count: 1 },
    { role: BATTLEFIELD_ROLES.PIONEER, count: 2 },
    { role: BATTLEFIELD_ROLES.WORKER, count: 8 },
    { role: BATTLEFIELD_ROLES.CIVILIAN, count: 16 },
    { role: BATTLEFIELD_ROLES.MILITIA, count: 8 },
]);

export function formatCorpsCompositionText(counts = {}, language = 'zh', eraIndex = 3) {
    const eIdx = Number.isFinite(eraIndex) ? Math.max(0, Math.min(4, Math.floor(eraIndex))) : 3;
    const rifle = (counts.rifleman || 0) + (counts.captain || 0);
    const mg = counts.mg_trooper || 0;
    const arc = counts.archer || 0;
    const cha = counts.chariot || 0;
    const rkt = counts.rocket_trooper || 0;
    const van = counts.vanguard || 0;
    const tank = counts.tank || 0;
    const art = counts.artillery || 0;
    const aa = counts.aa_vehicle || 0;
    const sam = counts.sam_vehicle || 0;
    const pio = counts.pioneer || 0;
    const parts = [];
    if (eIdx <= 1) {
        if (language === 'en') {
            if (rifle > 0) parts.push(`${rifle} Spr`);
            if (van > 0) parts.push(`${van} Shd`);
            if (arc > 0) parts.push(`${arc} Arc`);
            if (rkt > 0) parts.push(`${rkt} Jav`);
            if (cha > 0) parts.push(`${cha} Chr`);
            if (mg > 0) parts.push(`${mg} Xbw`);
            if (tank > 0) parts.push(`${tank} Cav`);
            if (art > 0) parts.push(`${art} Cat`);
            if (aa > 0) parts.push(`${aa} Bal`);
            if (pio > 0) parts.push(`${pio} Sct`);
        } else {
            if (rifle > 0) parts.push(`${rifle}矛`);
            if (van > 0) parts.push(`${van}盾`);
            if (arc > 0) parts.push(`${arc}弓`);
            if (rkt > 0) parts.push(`${rkt}投矛`);
            if (cha > 0) parts.push(`${cha}战车`);
            if (mg > 0) parts.push(`${mg}弩`);
            if (tank > 0) parts.push(`${tank}骑`);
            if (art > 0) parts.push(`${art}投石`);
            if (aa > 0) parts.push(`${aa}弩车`);
            if (pio > 0) parts.push(`${pio}斥`);
        }
        return parts.join(' ') || (language === 'en' ? '0 Units' : '0单位');
    }
    if (eIdx >= 4) {
        const inf = rifle + mg;
        if (language === 'en') {
            if (inf > 0) parts.push(`${inf} Exo`);
            if (van > 0) parts.push(`${van} Aeg`);
            if (arc > 0) parts.push(`${arc} Snip`);
            if (rkt > 0) parts.push(`${rkt} AT`);
            if (cha > 0) parts.push(`${cha} IFV`);
            if (tank > 0) parts.push(`${tank} Rail`);
            if (art > 0) parts.push(`${art} MLRS`);
            if (aa + sam > 0) parts.push(`${aa + sam} AA`);
            if (pio > 0) parts.push(`${pio} Eng`);
        } else {
            if (inf > 0) parts.push(`${inf}外骨`);
            if (van > 0) parts.push(`${van}盾甲`);
            if (arc > 0) parts.push(`${arc}光狙`);
            if (rkt > 0) parts.push(`${rkt}反甲`);
            if (cha > 0) parts.push(`${cha}脉冲车`);
            if (tank > 0) parts.push(`${tank}磁坦`);
            if (art > 0) parts.push(`${art}导炮`);
            if (aa > 0) parts.push(`${aa}炮防`);
            if (sam > 0) parts.push(`${sam}导防`);
            if (pio > 0) parts.push(`${pio}工`);
        }
        return parts.join(' ') || (language === 'en' ? '0 Units' : '0单位');
    }
    const inf = rifle + mg;
    if (language === 'en') {
        if (inf > 0) parts.push(`${inf} Inf`);
        if (van > 0) parts.push(`${van} Brc`);
        if (arc > 0) parts.push(`${arc} Snp`);
        if (rkt > 0) parts.push(`${rkt} Rkt`);
        if (cha > 0) parts.push(`${cha} IFV`);
        if (tank > 0) parts.push(`${tank} Tnk`);
        if (art > 0) parts.push(`${art} Art`);
        if (aa > 0) parts.push(`${aa} AAG`);
        if (sam > 0) parts.push(`${sam} SAM`);
        if (pio > 0) parts.push(`${pio} Eng`);
    } else {
        if (inf > 0) parts.push(`${inf}步`);
        if (van > 0) parts.push(`${van}重步`);
        if (arc > 0) parts.push(`${arc}狙`);
        if (rkt > 0) parts.push(`${rkt}火箭`);
        if (cha > 0) parts.push(`${cha}战车`);
        if (tank > 0) parts.push(`${tank}坦`);
        if (art > 0) parts.push(`${art}炮`);
        if (aa > 0) parts.push(`${aa}机防`);
        if (sam > 0) parts.push(`${sam}导防`);
        if (pio > 0) parts.push(`${pio}工`);
    }
    return parts.join(' ') || (language === 'en' ? '0 Units' : '0单位');
}
