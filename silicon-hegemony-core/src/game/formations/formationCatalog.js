/**
 * @file formationCatalog.js
 * @description 师/军团级兵团编制目录与军标/行动点/战斗编制参数定义。
 */

import { ENTITY_DEFAULT_STATS, UNIT_ENTITY_TYPES, VEHICLE_ENTITY_TYPES } from '../totalWarSandboxSchema.js';

export const FORMATION_BRANCHES = Object.freeze({
    INFANTRY_DIVISION: 'infantry_division',
    ARMORED_DIVISION: 'armored_division',
    ARTILLERY_BRIGADE: 'artillery_brigade',
    AIR_DEFENSE_BRIGADE: 'air_defense_brigade',
    MISSILE_BRIGADE: 'missile_brigade',
    HEAVY_EVENT_CARRIER: 'heavy_event_carrier',
    LOGISTICS_CORPS: 'logistics_corps',
    RECON_WING: 'recon_wing',
    GARRISON_BRIGADE: 'garrison_brigade',
    FIGHTER_WING: 'fighter_wing',
    CARRIER_FIGHTER: 'carrier_fighter',
    STRIKE_WING: 'strike_wing',
    NAVAL_FLEET: 'naval_fleet',
    STRATEGIC_SHIP: 'strategic_ship',
    DESTROYER: 'destroyer',
    SUBMARINE: 'submarine',
    CARRIER: 'carrier',
    ANTI_SUBMARINE_SHIP: 'anti_submarine_ship',
    HELICOPTER_WING: 'helicopter_wing',
});

function defineSpecializedFleet(profile) {
    return Object.freeze({
        domain: 'naval',
        symbolKey: 'naval',
        productionFacility: 'navalBase',
        maxAp: 4,
        apRegenPerCycle: 1.6,
        hp: ENTITY_DEFAULT_STATS[profile.entityType].hp,
        ...profile,
    });
}

export const FORMATION_BRANCH_PROFILES = Object.freeze({
    [FORMATION_BRANCHES.INFANTRY_DIVISION]: Object.freeze({
        id: FORMATION_BRANCHES.INFANTRY_DIVISION,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
        symbolKey: 'infantry',
        codePrefix: 'ID',
        zhTitle: '步兵师',
        enTitle: 'Infantry Div',
        maxAp: 3,
        apRegenPerCycle: 1.5,
        baseStrength: 10000,
        hp: 1050,
        role: 'line_infantry',
        deployCostMoney: 320,
        manpowerCost: 8000,
        materialsCost: 32,
        fuelCost: 4,
        ammoCost: 16,
        trainDurationMs: 6500,
        upkeepMoneyPerTick: 6,
    }),
    [FORMATION_BRANCHES.ARMORED_DIVISION]: Object.freeze({
        id: FORMATION_BRANCHES.ARMORED_DIVISION,
        entityType: VEHICLE_ENTITY_TYPES.TANK,
        symbolKey: 'armor',
        codePrefix: 'AD',
        zhTitle: '装甲师',
        enTitle: 'Armored Div',
        maxAp: 4,
        apRegenPerCycle: 2.0,
        baseStrength: 6000,
        hp: 1450,
        role: 'spearhead_armor',
        deployCostMoney: 560,
        manpowerCost: 5500,
        materialsCost: 68,
        fuelCost: 24,
        ammoCost: 26,
        trainDurationMs: 11000,
        upkeepMoneyPerTick: 11,
    }),
    [FORMATION_BRANCHES.ARTILLERY_BRIGADE]: Object.freeze({
        id: FORMATION_BRANCHES.ARTILLERY_BRIGADE,
        entityType: VEHICLE_ENTITY_TYPES.ARMORED_CAR,
        symbolKey: 'artillery',
        codePrefix: 'AB',
        zhTitle: '重炮机械旅',
        enTitle: 'Artillery Brig',
        maxAp: 3,
        apRegenPerCycle: 1.5,
        baseStrength: 4500,
        hp: 840,
        role: 'fire_support',
        deployCostMoney: 420,
        manpowerCost: 4000,
        materialsCost: 48,
        fuelCost: 12,
        ammoCost: 28,
        trainDurationMs: 8500,
        upkeepMoneyPerTick: 8,
    }),
    [FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE]: Object.freeze({
        id: FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
        entityType: UNIT_ENTITY_TYPES.ENGINEER,
        symbolKey: 'air_defense',
        codePrefix: 'SAM',
        zhTitle: '野战工程防空旅',
        enTitle: 'Air Defense Brig',
        maxAp: 3,
        apRegenPerCycle: 1.5,
        baseStrength: 3500,
        hp: 800,
        role: 'air_defense_support',
        deployCostMoney: 360,
        manpowerCost: 3200,
        materialsCost: 38,
        fuelCost: 8,
        ammoCost: 20,
        trainDurationMs: 7500,
        upkeepMoneyPerTick: 7,
    }),
    [FORMATION_BRANCHES.MISSILE_BRIGADE]: Object.freeze({
        id: FORMATION_BRANCHES.MISSILE_BRIGADE,
        entityType: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
        symbolKey: 'missile',
        codePrefix: 'MB',
        zhTitle: '导弹发射车旅',
        enTitle: 'Mobile Missile Brigade',
        maxAp: 3,
        apRegenPerCycle: 1.5,
        baseStrength: 2800,
        hp: 900,
        role: 'strategic_strike',
        minEraIndex: 3,
        productionFacility: 'militaryFactory',
        capabilityZh: '机动战略发射平台',
        capabilityEn: 'Mobile strategic launcher',
        deployCostMoney: 640,
        manpowerCost: 2400,
        materialsCost: 72,
        fuelCost: 18,
        ammoCost: 36,
        trainDurationMs: 13000,
        upkeepMoneyPerTick: 12,
    }),
    [FORMATION_BRANCHES.HEAVY_EVENT_CARRIER]: Object.freeze({
        id: FORMATION_BRANCHES.HEAVY_EVENT_CARRIER, entityType: VEHICLE_ENTITY_TYPES.HEAVY_EVENT_CARRIER,
        symbolKey: 'logistics', codePrefix: 'HC', zhTitle: '重型导弹发射车', enTitle: 'Heavy Missile Carrier',
        role: 'board_event_carrier', domain: 'land', gameUseCapacity: 1, factoryKind: 'vehicle_factory',
        capabilityZh: '每次装载可行动一次，耗尽后可在车辆工厂补给', capabilityEn: 'One map action per load; resupply at a vehicle factory',
        minEraIndex: 3, productionFacility: 'militaryFactory', baseStrength: 1,
        maxAp: 2, apRegenPerCycle: 0, hp: ENTITY_DEFAULT_STATS[VEHICLE_ENTITY_TYPES.HEAVY_EVENT_CARRIER].hp,
        deployCostMoney: 520, manpowerCost: 800, materialsCost: 50, fuelCost: 6,
        ammoCost: 0, trainDurationMs: 11500, upkeepMoneyPerTick: 4,
    }),
    [FORMATION_BRANCHES.LOGISTICS_CORPS]: Object.freeze({
        id: FORMATION_BRANCHES.LOGISTICS_CORPS,
        entityType: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
        symbolKey: 'logistics',
        codePrefix: 'LOG',
        zhTitle: '后勤保障纵队',
        enTitle: 'Logistics Corps',
        maxAp: 4,
        apRegenPerCycle: 2.0,
        baseStrength: 3200,
        hp: 680,
        role: 'logistics',
        deployCostMoney: 240,
        manpowerCost: 2500,
        materialsCost: 28,
        fuelCost: 10,
        ammoCost: 4,
        trainDurationMs: 5500,
        upkeepMoneyPerTick: 4,
    }),
    [FORMATION_BRANCHES.RECON_WING]: Object.freeze({
        id: FORMATION_BRANCHES.RECON_WING,
        entityType: UNIT_ENTITY_TYPES.RECON,
        symbolKey: 'recon',
        codePrefix: 'REC',
        zhTitle: '侦察信息联队',
        enTitle: 'Recon Wing',
        maxAp: 4,
        apRegenPerCycle: 2.0,
        baseStrength: 2000,
        hp: 600,
        role: 'recon',
        deployCostMoney: 260,
        manpowerCost: 2000,
        materialsCost: 26,
        fuelCost: 10,
        ammoCost: 8,
        trainDurationMs: 5500,
        upkeepMoneyPerTick: 4,
    }),
    [FORMATION_BRANCHES.GARRISON_BRIGADE]: Object.freeze({
        id: FORMATION_BRANCHES.GARRISON_BRIGADE,
        entityType: UNIT_ENTITY_TYPES.MILITIA,
        symbolKey: 'garrison',
        codePrefix: 'GAR',
        zhTitle: '地方守备旅',
        enTitle: 'Garrison Brig',
        maxAp: 3,
        apRegenPerCycle: 1.5,
        baseStrength: 5500,
        hp: 760,
        role: 'garrison',
        deployCostMoney: 180,
        manpowerCost: 4500,
        materialsCost: 18,
        fuelCost: 0,
        ammoCost: 8,
        trainDurationMs: 4500,
        upkeepMoneyPerTick: 3,
    }),
    [FORMATION_BRANCHES.FIGHTER_WING]: Object.freeze({
        id: FORMATION_BRANCHES.FIGHTER_WING,
        entityType: VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT,
        symbolKey: 'fighter',
        codePrefix: 'FTR',
        domain: 'air',
        minEraIndex: 3,
        zhTitle: '制空战机联队',
        enTitle: 'Fighter Wing',
        maxAp: 4,
        apRegenPerCycle: 2.0,
        baseStrength: 1800,
        hp: 760,
        role: 'air_superiority',
        deployCostMoney: 440,
        manpowerCost: 1600,
        materialsCost: 52,
        fuelCost: 22,
        ammoCost: 18,
        trainDurationMs: 10500,
        upkeepMoneyPerTick: 9,
    }),
    [FORMATION_BRANCHES.CARRIER_FIGHTER]: Object.freeze({
        id: FORMATION_BRANCHES.CARRIER_FIGHTER,
        entityType: VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER,
        symbolKey: 'fighter',
        codePrefix: 'CF',
        domain: 'air',
        minEraIndex: 4,
        zhTitle: '舰载战斗机',
        enTitle: 'Carrier Fighter',
        capabilityZh: '可在机场与航母间转场，折翼停放，展开后起飞',
        capabilityEn: 'Transfers between airfields and carriers, with folding wings for deck parking',
        maxAp: 4,
        apRegenPerCycle: 1.9,
        baseStrength: 1850,
        hp: 785,
        role: 'air_superiority',
        sortiePower: 70,
        airRangeMultiplier: 0.95,
        deployCostMoney: 515,
        manpowerCost: 1,
        materialsCost: 61,
        fuelCost: 24,
        ammoCost: 18,
        trainDurationMs: 13800,
        upkeepMoneyPerTick: 10,
    }),
    [FORMATION_BRANCHES.STRIKE_WING]: Object.freeze({
        id: FORMATION_BRANCHES.STRIKE_WING,
        entityType: VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT,
        symbolKey: 'strike_air',
        codePrefix: 'STK',
        domain: 'air',
        minEraIndex: 3,
        zhTitle: '攻击轰炸联队',
        enTitle: 'Strike Wing',
        maxAp: 4,
        apRegenPerCycle: 1.8,
        baseStrength: 2200,
        hp: 840,
        role: 'air_strike',
        deployCostMoney: 520,
        manpowerCost: 2000,
        materialsCost: 64,
        fuelCost: 26,
        ammoCost: 28,
        trainDurationMs: 12000,
        upkeepMoneyPerTick: 11,
    }),
    [FORMATION_BRANCHES.NAVAL_FLEET]: Object.freeze({
        id: FORMATION_BRANCHES.NAVAL_FLEET,
        entityType: VEHICLE_ENTITY_TYPES.WARSHIP,
        symbolKey: 'naval',
        codePrefix: 'NAV',
        domain: 'naval',
        minEraIndex: 3,
        zhTitle: '海军特混舰队',
        enTitle: 'Naval Task Force',
        maxAp: 4,
        apRegenPerCycle: 1.6,
        baseStrength: 4500,
        hp: 1280,
        role: 'naval_control',
        deployCostMoney: 600,
        manpowerCost: 4200,
        materialsCost: 78,
        fuelCost: 28,
        ammoCost: 26,
        trainDurationMs: 14500,
        upkeepMoneyPerTick: 12,
    }),
    [FORMATION_BRANCHES.STRATEGIC_SHIP]: defineSpecializedFleet({
        id: FORMATION_BRANCHES.STRATEGIC_SHIP,
        entityType: VEHICLE_ENTITY_TYPES.STRATEGIC_SHIP,
        codePrefix: 'SC',
        zhTitle: '战略舰',
        enTitle: 'Strategic Ship',
        role: 'shore_support',
        capabilityZh: '重型岸炮支援',
        capabilityEn: 'Heavy shore support',
        minEraIndex: 4,
        baseStrength: 4600,
        navalPower: 124,
        shoreSupport: 150,
        deployCostMoney: 1020,
        manpowerCost: 4000,
        materialsCost: 122,
        fuelCost: 42,
        ammoCost: 46,
        trainDurationMs: 23500,
        upkeepMoneyPerTick: 20,
    }),
    [FORMATION_BRANCHES.DESTROYER]: defineSpecializedFleet({
        id: FORMATION_BRANCHES.DESTROYER,
        entityType: VEHICLE_ENTITY_TYPES.DESTROYER,
        codePrefix: 'DD',
        zhTitle: '驱逐舰',
        enTitle: 'Destroyer',
        role: 'surface_escort',
        capabilityZh: '制海与护航',
        capabilityEn: 'Sea control and escort',
        minEraIndex: 3,
        maxAp: 5,
        apRegenPerCycle: 2,
        baseStrength: 2800,
        navalPower: 106,
        antiSubBonus: 0.25,
        shoreSupport: 64,
        deployCostMoney: 620,
        manpowerCost: 2200,
        materialsCost: 76,
        fuelCost: 25,
        ammoCost: 25,
        trainDurationMs: 13000,
        upkeepMoneyPerTick: 11,
    }),
    [FORMATION_BRANCHES.SUBMARINE]: defineSpecializedFleet({
        id: FORMATION_BRANCHES.SUBMARINE,
        entityType: VEHICLE_ENTITY_TYPES.SUBMARINE,
        codePrefix: 'SS',
        zhTitle: '潜艇',
        enTitle: 'Submarine',
        role: 'commerce_interdiction',
        capabilityZh: '水下封锁，遇反潜舰失去隐蔽优势',
        capabilityEn: 'Covert blockade, countered by anti-submarine ships',
        minEraIndex: 3,
        baseStrength: 1660,
        navalPower: 94,
        blockadeBonus: 1.35,
        submerged: true,
        shoreSupport: 0,
        deployCostMoney: 730,
        manpowerCost: 1250,
        materialsCost: 89,
        fuelCost: 20,
        ammoCost: 28,
        trainDurationMs: 16500,
        upkeepMoneyPerTick: 12,
    }),
    [FORMATION_BRANCHES.CARRIER]: defineSpecializedFleet({
        id: FORMATION_BRANCHES.CARRIER,
        entityType: VEHICLE_ENTITY_TYPES.CARRIER,
        codePrefix: 'CV',
        zhTitle: '航母',
        enTitle: 'Aircraft Carrier',
        role: 'fleet_air_support',
        capabilityZh: '可搭载四架舰载战斗机，停航时开放甲板起降',
        capabilityEn: 'Carries four aircraft and operates its flight deck while stationary',
        minEraIndex: 4,
        baseStrength: 5100,
        navalPower: 112,
        shoreSupport: 44,
        carrierAirSupport: 76,
        deployCostMoney: 1200,
        manpowerCost: 4600,
        materialsCost: 150,
        fuelCost: 50,
        ammoCost: 42,
        trainDurationMs: 27000,
        upkeepMoneyPerTick: 24,
    }),
    [FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP]: defineSpecializedFleet({
        id: FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
        entityType: VEHICLE_ENTITY_TYPES.ANTI_SUBMARINE_SHIP,
        codePrefix: 'ASW',
        zhTitle: '反潜舰',
        enTitle: 'Anti-submarine Ship',
        role: 'submarine_counter',
        capabilityZh: '克制潜艇，优先打击潜航舰',
        capabilityEn: 'Counters submarines and prioritizes submerged targets',
        minEraIndex: 3,
        baseStrength: 2310,
        navalPower: 72,
        antiSubBonus: 0.85,
        shoreSupport: 0,
        deployCostMoney: 570,
        manpowerCost: 1800,
        materialsCost: 70,
        fuelCost: 21,
        ammoCost: 18,
        trainDurationMs: 12500,
        upkeepMoneyPerTick: 10,
    }),
    [FORMATION_BRANCHES.HELICOPTER_WING]: Object.freeze({
        id: FORMATION_BRANCHES.HELICOPTER_WING,
        entityType: VEHICLE_ENTITY_TYPES.HELICOPTER,
        codePrefix: 'HEL',
        symbolKey: 'strike_air',
        domain: 'air',
        zhTitle: '直升机联队',
        enTitle: 'Helicopter Wing',
        role: 'rotary_air_support',
        capabilityZh: '短程近距空中支援',
        capabilityEn: 'Short-range close air support',
        minEraIndex: 3,
        productionFacility: 'airbase',
        maxAp: 4,
        apRegenPerCycle: 2,
        baseStrength: 1440,
        hp: ENTITY_DEFAULT_STATS[VEHICLE_ENTITY_TYPES.HELICOPTER].hp,
        airRangeMultiplier: 0.64,
        sortiePower: 52,
        deployCostMoney: 480,
        manpowerCost: 1200,
        materialsCost: 57,
        fuelCost: 22,
        ammoCost: 21,
        trainDurationMs: 11000,
        upkeepMoneyPerTick: 10,
    }),
});

const BRANCH_BY_ENTITY_TYPE = new Map(Object.values(FORMATION_BRANCH_PROFILES).map((profile) => [profile.entityType, profile.id]));
BRANCH_BY_ENTITY_TYPE.set(VEHICLE_ENTITY_TYPES.DRONE, FORMATION_BRANCHES.RECON_WING);

export function resolveFormationBranchByEntityType(entityType) {
    return BRANCH_BY_ENTITY_TYPE.get(entityType) || FORMATION_BRANCHES.INFANTRY_DIVISION;
}

export function getFormationProfile(branchOrEntityType, { strict = false } = {}) {
    const branch = Object.hasOwn(FORMATION_BRANCH_PROFILES, branchOrEntityType)
        ? branchOrEntityType
        : BRANCH_BY_ENTITY_TYPE.get(branchOrEntityType);
    return FORMATION_BRANCH_PROFILES[branch] ?? (strict ? null : FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.INFANTRY_DIVISION]);
}

export function isFormationUnlockedInEra(profile, eraIndex) {
    return Boolean(profile && eraIndex >= (profile.minEraIndex ?? 0));
}

export function listPlayerDeployableFormationProfiles() {
    return [
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.INFANTRY_DIVISION],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.ARMORED_DIVISION],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.ARTILLERY_BRIGADE],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.MISSILE_BRIGADE],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.FIGHTER_WING],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.CARRIER_FIGHTER],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.STRIKE_WING],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.NAVAL_FLEET],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.DESTROYER],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.SUBMARINE],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.CARRIER],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.STRATEGIC_SHIP],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.HELICOPTER_WING],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.RECON_WING],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.HEAVY_EVENT_CARRIER],
        FORMATION_BRANCH_PROFILES[FORMATION_BRANCHES.LOGISTICS_CORPS],
    ];
}

export const AIR_FORMATION_ENTITY_TYPES = Object.freeze(Object.values(FORMATION_BRANCH_PROFILES)
    .filter((profile) => profile.domain === 'air').map((profile) => profile.entityType));
export const NAVAL_FORMATION_ENTITY_TYPES = Object.freeze(Object.values(FORMATION_BRANCH_PROFILES)
    .filter((profile) => profile.domain === 'naval').map((profile) => profile.entityType));

export function isAirFormation(entity = {}) {
    if (!entity) return false;
    const branch = entity.metadata?.formationBranch;
    return FORMATION_BRANCH_PROFILES[branch]?.domain === 'air' || AIR_FORMATION_ENTITY_TYPES.includes(entity.type);
}

export function isNavalFormation(entity = {}) {
    if (!entity) return false;
    const branch = entity.metadata?.formationBranch;
    return FORMATION_BRANCH_PROFILES[branch]?.domain === 'naval' || NAVAL_FORMATION_ENTITY_TYPES.includes(entity.type);
}

export function isGroundCombatFormation(entity = {}) {
    return isFormationEntity(entity) && !isAirFormation(entity) && !isNavalFormation(entity);
}

export function buildFormationDisplayLabel(ordinal, profile, lang = 'zh') {
    const title = lang === 'en' ? profile.enTitle : profile.zhTitle;
    return lang === 'en' ? `${ordinal} ${title}` : `第${ordinal}${title}`;
}

export const FORMATION_STANCES = Object.freeze({
    DEFEND: 'defend',
    COUNTERATTACK: 'counterattack',
    ATTACK: 'attack',
});

export const VALID_FORMATION_STANCES = new Set(Object.values(FORMATION_STANCES));

export function normalizeFormationStance(stance) {
    const key = String(stance || '').trim().toLowerCase();
    return VALID_FORMATION_STANCES.has(key) ? key : FORMATION_STANCES.DEFEND;
}

export function getFormationStance(entity = {}) {
    return normalizeFormationStance(entity?.metadata?.stance);
}

export function isFormationEntity(entity = {}) {
    if (!entity || !entity.id || entity.state === 'dead') return false;
    if (entity.metadata?.isFacilityAnchor || entity.metadata?.physicalUnit) return false;
    if (entity.metadata?.isFormation) return true;
    return entity.category === 'unit' || entity.category === 'vehicle';
}

export function isPhysicalStrategicUnit(entity) {
    return Boolean(entity?.id && entity.state !== 'dead' && (entity.hp ?? 1) > 0
        && entity.metadata?.physicalUnit && !entity.metadata?.isFacilityAnchor);
}
