/**
 * @file eraCatalog.js
 * @description 五时代文明演进字典（原始部落 → 古典铁器 → 蒸汽工业 → 现代机械化 → 硅基霸权）：
 * - 统一定义各时代自然演进门槛、建筑解锁、兵种属性/近战标记/护甲穿甲层级、物流模式、初始编制与中英双语本地化名称；
 * - 提供 O(1) 零分配查表 `getEraRoleSpec(roleCode, eraIndex)`，供 20 Hz 战场仿真内核高频读取。
 */

import { WORLD_SITE_KINDS } from './sovereignty/worldSiteCatalog.js';
import { INDUSTRY_SITE_PROFILES } from './industryCatalog.js';
import { BATTLEFIELD_ROLES } from './battlefield/battlefieldCatalog.js';
import { ERA_IDS, resolveEraIndex } from './eras/eraIndex.js';
import { ERA_ADVANCE_PLAN_COUNT } from './eraResearchCatalog.js';

export { ERA_IDS, ERA_ORDER, ERA_INDEX_BY_ID, MAX_ERA_INDEX, normalizeEraId, resolveEraIndex, getFactionEraIndex, isComputeEraActive } from './eras/eraIndex.js';
export { ERA_STRATEGIC_PLANS, getEraStrategicPlanById, getEraStrategicPlans } from './eras/eraStrategicPlans.js';
export { getEraSiteLabel, formatEraSiteDisplayName } from './eras/eraSitePresentation.js';
export { computeEraArmorDamageMultiplier, getEraRoleSpec } from './eras/eraUnitSpecifications.js';

/**
 * 各建筑类型的最低解锁时代索引（0..4）。
 */
export const SITE_UNLOCK_ERA_MAP = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 0,
    [WORLD_SITE_KINDS.FARMLAND]: 0,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 0,
    [WORLD_SITE_KINDS.FARMSTEAD]: 0,
    [WORLD_SITE_KINDS.GRANARY]: 0,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 0,
    [WORLD_SITE_KINDS.FORTIFICATION]: 0,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 0,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 1,
    [WORLD_SITE_KINDS.CITY_WALL]: 0,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 2,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 3,
    [WORLD_SITE_KINDS.LANDMINE]: 0,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 0,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 0,
    [WORLD_SITE_KINDS.BARRACKS]: 1,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 2,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 2,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 2,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 2,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 2,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 3,
    [WORLD_SITE_KINDS.AIRBASE]: 3,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 3,
    [WORLD_SITE_KINDS.SERVER_NODE]: 4,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 4,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 4,
});

/**
 * 各兵种槽位的最低解锁时代索引（0..4）。
 * - 弓兵、战车、投矛手和盾卫从原始时代可用。工业时代的对应训练槽位会生产新兵种。
 * - 防空机枪车(AA_VEHICLE) Era 2 解锁，防空导弹车(SAM_VEHICLE) Era 3 解锁，与固定防空阵地严格分科！
 */
export const ROLE_UNLOCK_ERA_MAP = Object.freeze({
    [BATTLEFIELD_ROLES.CIVILIAN]: 0,
    [BATTLEFIELD_ROLES.WORKER]: 0,
    [BATTLEFIELD_ROLES.MILITIA]: 0,
    [BATTLEFIELD_ROLES.RIFLEMAN]: 0,
    [BATTLEFIELD_ROLES.PIONEER]: 0,
    [BATTLEFIELD_ROLES.CAPTAIN]: 0,
    [BATTLEFIELD_ROLES.ARCHER]: 0,
    [BATTLEFIELD_ROLES.CHARIOT]: 0,
    [BATTLEFIELD_ROLES.ROCKET_TROOPER]: 0,
    [BATTLEFIELD_ROLES.VANGUARD]: 0,
    [BATTLEFIELD_ROLES.MG_TROOPER]: 1,
    [BATTLEFIELD_ROLES.TANK]: 1,
    [BATTLEFIELD_ROLES.ARTILLERY]: 1,
    [BATTLEFIELD_ROLES.ANTI_TANK_GUN]: 2,
    [BATTLEFIELD_ROLES.HOWITZER]: 2,
    [BATTLEFIELD_ROLES.AA_VEHICLE]: 2,
    [BATTLEFIELD_ROLES.SAM_VEHICLE]: 3,
});

/**
 * 五时代完整档案与自然演进门槛（须完成人口 + 建筑 + 产值 + 时代科研策略计划 + 沉淀时长 5 项门槛才可跃迁！）：
 * - 1 游戏日 = 60 秒；原始 12 日 → 古典 16 日 → 工业 20 日 → 现代 25 日，彻底杜绝 10 日速通现代！
 */
export const ERA_CATALOG = Object.freeze([
    {
        index: 0,
        id: ERA_IDS.PRIMITIVE,
        zh: '原始部落',
        shortZh: '原始',
        en: 'Primitive Tribe',
        shortEn: 'Primitive',
        color: '#d97706',
        accentHex: 0xd97706,
        descZh: '长矛武士、弓箭兵、原始战车、投矛猎手与巨盾勇士共同奠定部落火种，需推进多项科研策略计划方可迈入古典。',
        descEn: 'Spearmen, archers, tribal chariots, javelin hunters, and shieldbearers laying the spark of civilization.',
        unlockHighlightZh: '解锁：兵营（演武校场）、木帆码头升级、长弓兵、青铜战车、破甲标枪手、重甲盾卫、重装铁骑与投石机',
        unlockHighlightEn: 'Next unlocks: Barracks, Wooden Sail Dock, Longbowmen, Bronze Chariots, Peltasts, Hoplites, Heavy Cavalry & Catapults',
        allowedConvoyModes: Object.freeze(['road', 'sea']),
        nextRequirements: Object.freeze({
            populationUnits: 46,
            operationalSites: 11,
            requiredSiteKinds: Object.freeze([]),
            economyScore: 3200,
            minDwellSec: 720, // 12 游戏日
            minCompletedPlans: ERA_ADVANCE_PLAN_COUNT,
            minResearchedTechs: 0,
        }),
    },
    {
        index: 1,
        id: ERA_IDS.CLASSICAL,
        zh: '古典铁器',
        shortZh: '古典',
        en: 'Classical Iron',
        shortEn: 'Classical',
        color: '#94a3b8',
        accentHex: 0x94a3b8,
        descZh: '石砌城堡、校场练兵与铁器冶炼兴起；盾矛方阵、长弓箭雨、青铜战车、破甲标枪手、重装铁骑与投石机纵横疆场。',
        descEn: 'Stone keeps, hoplites, longbow volleys, bronze war chariots, armor-piercing peltasts, heavy cavalry, and catapults.',
        unlockHighlightZh: '解锁：民用/军工厂、高射机枪塔、防空炮车、火器步兵、神枪手、蒸汽装甲车、反坦爆破兵、早期坦克与蒸汽专列',
        unlockHighlightEn: 'Next unlocks: Factories, AA MG Turret, AA Gun Vehicle, Riflemen, Sharpshooters, Armored Cars, AT Grenadiers & Steam Trains',
        allowedConvoyModes: Object.freeze(['road', 'sea']),
        nextRequirements: Object.freeze({
            populationUnits: 60,
            operationalSites: 16,
            requiredSiteKinds: Object.freeze([WORLD_SITE_KINDS.BARRACKS]),
            economyScore: 8800,
            minDwellSec: 960, // 16 游戏日
            minCompletedPlans: ERA_ADVANCE_PLAN_COUNT,
            minResearchedTechs: 0,
        }),
    },
    {
        index: 2,
        id: ERA_IDS.INDUSTRIAL,
        zh: '蒸汽工业',
        shortZh: '工业',
        en: 'Steam Industrial',
        shortEn: 'Industrial',
        color: '#ea580c',
        accentHex: 0xea580c,
        descZh: '红砖烟囱与钢铁铁路改写战争形态：栓动步兵、神枪手、蒸汽装甲车、反坦爆破兵、重机枪、高射机枪塔与蒸汽专列登场。',
        descEn: 'Brick factories and iron railways unleash rifles, sharpshooters, armored cars, AT grenadiers, AA turrets, early tanks, and steam trains.',
        unlockHighlightZh: '解锁：油料库、空军基地、防空导弹阵地、防空导弹车、精确狙击兵、步兵战车、火箭兵、现代主战坦克与重型空运',
        unlockHighlightEn: 'Next unlocks: Fuel Depot, Airbase, SAM Battery, SAM Vehicle, Snipers, IFVs, Rocket Troopers, MBTs & Heavy Airlift',
        allowedConvoyModes: Object.freeze(['road', 'rail', 'sea']),
        nextRequirements: Object.freeze({
            populationUnits: 74,
            operationalSites: 22,
            requiredSiteKinds: Object.freeze([WORLD_SITE_KINDS.CIVILIAN_FACTORY, WORLD_SITE_KINDS.MILITARY_FACTORY]),
            anyRequiredSiteKinds: true,
            economyScore: 19000,
            minDwellSec: 1200, // 20 游戏日
            minCompletedPlans: ERA_ADVANCE_PLAN_COUNT,
            minResearchedTechs: 0,
        }),
    },
    {
        index: 3,
        id: ERA_IDS.MODERN,
        zh: '现代机械化',
        shortZh: '现代',
        en: 'Modern Mechanized',
        shortEn: 'Modern',
        color: '#38bdf8',
        accentHex: 0x38bdf8,
        descZh: '合成机械化师、步兵战车、火箭兵反甲集群、分层防空（导弹阵地+机枪塔+双型防空车）与无人航空打击全面成型。',
        descEn: 'Combined-arms MBTs, IFVs, rocket troopers, layered SAM/CIWS air defense, heavy airlift, and UAV strikes.',
        unlockHighlightZh: '解锁：算力节点、认知塔、战略导弹井、外骨骼步兵、激光狙击兵、脉冲突击战车、反装甲导弹兵与磁轨主战坦克',
        unlockHighlightEn: 'Next unlocks: Compute Nodes, Cognitive Towers, Missile Silos, Exosuits, Pulse Snipers, Hover IFVs & Railgun MBTs',
        allowedConvoyModes: Object.freeze(['road', 'rail', 'air', 'sea']),
        nextRequirements: Object.freeze({
            populationUnits: 90,
            operationalSites: 28,
            requiredSiteKinds: Object.freeze([WORLD_SITE_KINDS.AIRBASE, WORLD_SITE_KINDS.FUEL_DEPOT, WORLD_SITE_KINDS.MILITARY_FACTORY]),
            anyRequiredSiteKinds: true,
            economyScore: 36000,
            minDwellSec: 1500, // 25 游戏日
            minCompletedPlans: ERA_ADVANCE_PLAN_COUNT,
            minResearchedTechs: 4,
        }),
    },
    {
        index: 4,
        id: ERA_IDS.SILICON,
        zh: '硅基霸权',
        shortZh: '硅基',
        en: 'Silicon Hegemony',
        shortEn: 'Silicon',
        color: '#22d3ee',
        accentHex: 0x22d3ee,
        descZh: '算力核心与智能杀伤链统治陆空战场，外骨骼集群、激光狙击、脉冲突击战车、反装甲导弹兵与磁轨装甲实现绝对代差碾压。',
        descEn: 'Compute spires and autonomous kill-chains rule land and sky with exosuits, pulse snipers, hover IFVs, and railgun tanks.',
        unlockHighlightZh: '已达终极文明形态 · 硅基科技霸权全开',
        unlockHighlightEn: 'Apex Civilization Reached · Full Silicon Hegemony Unlocked',
        allowedConvoyModes: Object.freeze(['road', 'rail', 'air', 'sea']),
        nextRequirements: null,
    },
]);

export function getEraDefinition(eraIndexOrId) {
    const idx = resolveEraIndex(eraIndexOrId, 3);
    return ERA_CATALOG[idx] || ERA_CATALOG[3];
}

export function getSiteUnlockEra(kind) {
    return SITE_UNLOCK_ERA_MAP[kind] ?? INDUSTRY_SITE_PROFILES[kind]?.minEra ?? 0;
}

export function isSiteKindUnlockedForEra(kind, eraIndex) {
    return resolveEraIndex(eraIndex, 3) >= getSiteUnlockEra(kind);
}

export function isRoleUnlockedForEra(roleCode, eraIndex) {
    const req = ROLE_UNLOCK_ERA_MAP[roleCode] ?? 0;
    return resolveEraIndex(eraIndex, 3) >= req;
}

export function getAllowedConvoyModesForEra(eraIndex) {
    return getEraDefinition(eraIndex).allowedConvoyModes;
}

/**
 * 各起始时代开局单位编制。
 */
const INITIAL_COMPOSITION_BY_ERA = Object.freeze({
    0: Object.freeze([
        { role: BATTLEFIELD_ROLES.RIFLEMAN, count: 5 },
        { role: BATTLEFIELD_ROLES.ARCHER, count: 3 },
        { role: BATTLEFIELD_ROLES.CHARIOT, count: 2 },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, count: 2 },
        { role: BATTLEFIELD_ROLES.VANGUARD, count: 2 },
        { role: BATTLEFIELD_ROLES.PIONEER, count: 2 },
        { role: BATTLEFIELD_ROLES.WORKER, count: 6 },
        { role: BATTLEFIELD_ROLES.CIVILIAN, count: 10 },
        { role: BATTLEFIELD_ROLES.MILITIA, count: 4 },
    ]),
    1: Object.freeze([
        { role: BATTLEFIELD_ROLES.RIFLEMAN, count: 6 },
        { role: BATTLEFIELD_ROLES.ARCHER, count: 4 },
        { role: BATTLEFIELD_ROLES.CHARIOT, count: 2 },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, count: 3 },
        { role: BATTLEFIELD_ROLES.VANGUARD, count: 3 },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, count: 3 },
        { role: BATTLEFIELD_ROLES.TANK, count: 2 },
        { role: BATTLEFIELD_ROLES.ARTILLERY, count: 1 },
        { role: BATTLEFIELD_ROLES.PIONEER, count: 2 },
        { role: BATTLEFIELD_ROLES.WORKER, count: 6 },
        { role: BATTLEFIELD_ROLES.CIVILIAN, count: 10 },
        { role: BATTLEFIELD_ROLES.MILITIA, count: 6 },
    ]),
    2: Object.freeze([
        { role: BATTLEFIELD_ROLES.RIFLEMAN, count: 8 },
        { role: BATTLEFIELD_ROLES.ARCHER, count: 4 },
        { role: BATTLEFIELD_ROLES.CHARIOT, count: 3 },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, count: 3 },
        { role: BATTLEFIELD_ROLES.VANGUARD, count: 3 },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, count: 3 },
        { role: BATTLEFIELD_ROLES.TANK, count: 3 },
        { role: BATTLEFIELD_ROLES.ARTILLERY, count: 2 },
        { role: BATTLEFIELD_ROLES.AA_VEHICLE, count: 1 },
        { role: BATTLEFIELD_ROLES.PIONEER, count: 2 },
        { role: BATTLEFIELD_ROLES.WORKER, count: 6 },
        { role: BATTLEFIELD_ROLES.CIVILIAN, count: 10 },
        { role: BATTLEFIELD_ROLES.MILITIA, count: 6 },
    ]),
    3: Object.freeze([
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
    ]),
    4: Object.freeze([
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
    ]),
});

export function getInitialFactionCompositionForEra(eraIndex = 3) {
    const idx = resolveEraIndex(eraIndex, 3);
    return INITIAL_COMPOSITION_BY_ERA[idx] || INITIAL_COMPOSITION_BY_ERA[3];
}

/**
 * 各起始时代首都额外配套设施（过滤掉高于起始时代的现代建筑）。
 */
export function getInitialCapitalFacilitiesForEra(eraIndex = 0) {
    const base = [
        { kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, level: 1 },
        { kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, level: 1 },
        { kind: WORLD_SITE_KINDS.GRANARY, level: 1 },
        { kind: WORLD_SITE_KINDS.FARMSTEAD, level: 1 },
    ];
    // 直接以 Era 3 现代 / Era 4 硅基开局时，首都默认配建 1 座空军基地跑道 + 1 座货运停车场（Era 0~2 演进局仍须亲手修建停车场/机场！）
    if (Number(eraIndex) >= 3) {
        base.push({ kind: WORLD_SITE_KINDS.AIRBASE, level: 1 });
        base.push({ kind: WORLD_SITE_KINDS.MOTOR_POOL, level: 1 });
    }
    return base;
}
