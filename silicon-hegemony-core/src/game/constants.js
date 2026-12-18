/**
 * @file constants.js
 * @description [v1.7.1] 调整季节周期。
 */

export const SERVER_URL = 'http://localhost:8080';
export const WEBSOCKET_URL = `${SERVER_URL}/ws-entry`;

export const MAP_BASE_WIDTH = 959;
export const MAP_BASE_HEIGHT = 593;

// ... (ACTION_TYPES, ESPIONAGE_SUBTYPES, COSTS, ACTION_POINT_COSTS 保持不变) ...

export const ACTION_TYPES = {
    RECRUIT: 'RECRUIT',
    DEPLOY_ENTITY: 'DEPLOY_ENTITY',
    SPLIT_FORMATION: 'SPLIT_FORMATION',
    MERGE_FORMATIONS: 'MERGE_FORMATIONS',
    SET_FORMATION_STANCE: 'SET_FORMATION_STANCE',
    ATTACK: 'ATTACK',
    AMPHIBIOUS_ASSAULT: 'AMPHIBIOUS_ASSAULT',
    AIR_SORTIE: 'AIR_SORTIE',
    NAVAL_OPERATION: 'NAVAL_OPERATION',
    STRATEGIC_STRIKE: 'STRATEGIC_STRIKE',
    MOVE: 'MOVE',
    BUILD_FACTORY: 'BUILD_FACTORY',
    BUILD_FORTIFICATION: 'BUILD_FORTIFICATION',
    BUILD_AIRBASE: 'BUILD_AIRBASE',
    BUILD_NAVAL_BASE: 'BUILD_NAVAL_BASE',
    PROPAGANDA: 'PROPAGANDA',
    BUILD_PROPAGANDA_TOWER: 'BUILD_PROPAGANDA_TOWER',
    PROPOSE_NON_AGGRESSION_PACT: 'PROPOSE_NON_AGGRESSION_PACT',
    PROPOSE_TRADE_AGREEMENT: 'PROPOSE_TRADE_AGREEMENT',
    SCOUT: 'SCOUT',
    SET_TAX_RATE: 'SET_TAX_RATE',
    LOBBYING: 'LOBBYING',
    ESPIONAGE: 'ESPIONAGE',
    BUILD_CIVILIAN_FACTORY: 'BUILD_CIVILIAN_FACTORY',
    RESEARCH_ATTACK: 'RESEARCH_ATTACK',
    RESEARCH_TECHNOLOGY: 'RESEARCH_TECHNOLOGY',
    MOVE_SUPPLY: 'MOVE_SUPPLY',
    BUILD_SUPPLY_DEPOT: 'BUILD_SUPPLY_DEPOT',
    ADJUST_PRODUCTION_FOCUS: 'ADJUST_PRODUCTION_FOCUS',
    CHOOSE_DOCTRINE: 'CHOOSE_DOCTRINE',
    RESEARCH_DOCTRINE: 'RESEARCH_DOCTRINE',
    RECRUIT_GENERAL: 'RECRUIT_GENERAL',
    MOVE_GENERAL: 'MOVE_GENERAL',
    CYBER_ATTACK_BLACKOUT: 'CYBER_ATTACK_BLACKOUT',
    CYBER_ATTACK_HEIST: 'CYBER_ATTACK_HEIST',
    CYBER_ATTACK_DEEPFAKE: 'CYBER_ATTACK_DEEPFAKE',
    COGNITIVE_DECOY: 'COGNITIVE_DECOY',
    AIRBORNE_DROP: 'AIRBORNE_DROP',
    SCORCHED_EARTH: 'SCORCHED_EARTH',
    CANCEL_MISSION: 'CANCEL_MISSION',
    DECLARE_WAR: 'DECLARE_WAR',
    PROPOSE_CEASEFIRE: 'PROPOSE_CEASEFIRE',
    PROPOSE_ALLIANCE: 'PROPOSE_ALLIANCE',
    RESPOND_DIPLOMACY: 'RESPOND_DIPLOMACY',
    SEND_DIPLOMATIC_CABLE: 'SEND_DIPLOMATIC_CABLE',
    CONFIGURE_THEATER_STAFF: 'CONFIGURE_THEATER_STAFF',
    APPLY_FACTION_PLAN: 'APPLY_FACTION_PLAN',
    RESOLVE_THEATER_EVENT: 'RESOLVE_THEATER_EVENT',
    MOVE_TO_POINT: 'MOVE_TO_POINT',
    ADVANCE_TO_POINT: 'ADVANCE_TO_POINT',
    BUILD_AT_POINT: 'BUILD_AT_POINT',
    MOVE_TO_TILE: 'MOVE_TO_TILE',
    ASSAULT_TILE: 'ASSAULT_TILE',
    FRONTLINE_ADVANCE: 'FRONTLINE_ADVANCE',
    BUILD_TILE_DEFENSE: 'BUILD_TILE_DEFENSE',
    BUILD_RAILWAY: 'BUILD_RAILWAY',
    DISPATCH_RAIL_SUPPLY: 'DISPATCH_RAIL_SUPPLY',
    FOUND_PROVINCE: 'FOUND_PROVINCE',
    USE_BOARD_PIECE_CHARGE: 'USE_BOARD_PIECE_CHARGE',
    RESUPPLY_BOARD_PIECE_CHARGE: 'RESUPPLY_BOARD_PIECE_CHARGE',
    PRODUCE_FORMATION: 'PRODUCE_FORMATION',
    CANCEL_FORMATION_PRODUCTION: 'CANCEL_FORMATION_PRODUCTION',
    SANDBOX_ASSAULT_SECTOR: 'SANDBOX_ASSAULT_SECTOR',
    SANDBOX_GARRISON_LINE: 'SANDBOX_GARRISON_LINE',
    SANDBOX_AUTONOMY_GOAL: 'SANDBOX_AUTONOMY_GOAL',
    SANDBOX_PATROL_AREA: 'SANDBOX_PATROL_AREA',
    SANDBOX_RETREAT_CORPS: 'SANDBOX_RETREAT_CORPS',
    SANDBOX_FOUND_CITY: 'SANDBOX_FOUND_CITY',
    SANDBOX_DISPATCH_LOGISTICS: 'SANDBOX_DISPATCH_LOGISTICS',
    SANDBOX_BUILD_VEHICLE: 'SANDBOX_BUILD_VEHICLE',
    SANDBOX_SELECT_ERA_PLAN: 'SANDBOX_SELECT_ERA_PLAN',
    SANDBOX_SET_CIVIL_FACTORY_MODE: 'SANDBOX_SET_CIVIL_FACTORY_MODE',
    SANDBOX_SET_CIVIC_PRODUCTION_FOCUS: 'SANDBOX_SET_CIVIC_PRODUCTION_FOCUS',
    SANDBOX_SET_CIVIC_TRADE: 'SANDBOX_SET_CIVIC_TRADE',
    SANDBOX_CIVIC_SHUTTLE: 'SANDBOX_CIVIC_SHUTTLE',
    SANDBOX_SELECT_CIVILIAN_TECH: 'SANDBOX_SELECT_CIVILIAN_TECH',
    SANDBOX_USE_SMOKE_ITEM: 'SANDBOX_USE_SMOKE_ITEM',
    SANDBOX_AIRDROP_TROOPS: 'SANDBOX_AIRDROP_TROOPS',
    SANDBOX_ROAD_TROOP_TRANSFER: 'SANDBOX_ROAD_TROOP_TRANSFER',
    SANDBOX_MEDICAL_AID: 'SANDBOX_MEDICAL_AID',
    SANDBOX_REPAIR_VEHICLE: 'SANDBOX_REPAIR_VEHICLE',
    SANDBOX_CHARIOT_CREW: 'SANDBOX_CHARIOT_CREW',
    SANDBOX_TRIGGER_REBELLION: 'SANDBOX_TRIGGER_REBELLION',
    SANDBOX_TRIGGER_ZOMBIE_OUTBREAK: 'SANDBOX_TRIGGER_ZOMBIE_OUTBREAK',
};

export const ESPIONAGE_SUBTYPES = {
    SABOTAGE: 'SABOTAGE',
    INCITE_UNREST: 'INCITE_UNREST',
    STEAL_FUNDS: 'STEAL_FUNDS',
};

export const COSTS = {
    BUILD_FACTORY: 380,
    BUILD_FORTIFICATION: 180,
    BUILD_AIRBASE: 380,
    BUILD_NAVAL_BASE: 420,
    PROPAGANDA: 100,
    SCOUT: 140,
    BUILD_PROPAGANDA_TOWER: 340,
    LOBBYING: 280,
    ESPIONAGE: 650,
    BUILD_CIVILIAN_FACTORY: 260,
    RESEARCH_ATTACK_BASE: 650,
    BUILD_SUPPLY_DEPOT: 200,
    RECRUIT_GENERAL: 900,
    DOCTRINE_LEVEL_BASE: 900,
    CYBER_BLACKOUT: 50,
    CYBER_HEIST: 100,
    CYBER_DEEPFAKE: 300,
    COGNITIVE_DECOY: 80,
};

export const ACTION_POINT_COSTS = {
    [ACTION_TYPES.RECRUIT]: 1,
    [ACTION_TYPES.DEPLOY_ENTITY]: 0,
    [ACTION_TYPES.SPLIT_FORMATION]: 0,
    [ACTION_TYPES.MERGE_FORMATIONS]: 0,
    [ACTION_TYPES.SET_FORMATION_STANCE]: 0,
    [ACTION_TYPES.ATTACK]: 1,
    [ACTION_TYPES.AMPHIBIOUS_ASSAULT]: 2,
    [ACTION_TYPES.AIRBORNE_DROP]: 2,
    [ACTION_TYPES.AIR_SORTIE]: 1,
    [ACTION_TYPES.NAVAL_OPERATION]: 1,
    [ACTION_TYPES.STRATEGIC_STRIKE]: 2,
    [ACTION_TYPES.MOVE]: 1,
    [ACTION_TYPES.SCORCHED_EARTH]: 1,
    [ACTION_TYPES.BUILD_FACTORY]: 1,
    [ACTION_TYPES.BUILD_FORTIFICATION]: 1,
    [ACTION_TYPES.BUILD_AIRBASE]: 1,
    [ACTION_TYPES.BUILD_NAVAL_BASE]: 1,
    [ACTION_TYPES.PROPAGANDA]: 1,
    [ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT]: 1,
    [ACTION_TYPES.PROPOSE_TRADE_AGREEMENT]: 1,
    [ACTION_TYPES.SCOUT]: 1,
    [ACTION_TYPES.BUILD_PROPAGANDA_TOWER]: 1,
    [ACTION_TYPES.SET_TAX_RATE]: 0,
    [ACTION_TYPES.LOBBYING]: 0,
    [ACTION_TYPES.ESPIONAGE]: 1,
    [ACTION_TYPES.BUILD_CIVILIAN_FACTORY]: 1,
    [ACTION_TYPES.RESEARCH_ATTACK]: 1,
    [ACTION_TYPES.RESEARCH_TECHNOLOGY]: 0,
    [ACTION_TYPES.MOVE_SUPPLY]: 1,
    [ACTION_TYPES.BUILD_SUPPLY_DEPOT]: 1,
    [ACTION_TYPES.ADJUST_PRODUCTION_FOCUS]: 0,
    [ACTION_TYPES.CHOOSE_DOCTRINE]: 0,
    [ACTION_TYPES.RESEARCH_DOCTRINE]: 1,
    [ACTION_TYPES.RECRUIT_GENERAL]: 1,
    [ACTION_TYPES.MOVE_GENERAL]: 1,
    [ACTION_TYPES.CYBER_ATTACK_BLACKOUT]: 0,
    [ACTION_TYPES.CYBER_ATTACK_HEIST]: 0,
    [ACTION_TYPES.CYBER_ATTACK_DEEPFAKE]: 1,
    [ACTION_TYPES.COGNITIVE_DECOY]: 1,
    [ACTION_TYPES.MOVE_TO_POINT]: 0,
    [ACTION_TYPES.ADVANCE_TO_POINT]: 0,
    [ACTION_TYPES.BUILD_AT_POINT]: 1,
    [ACTION_TYPES.MOVE_TO_TILE]: 0,
    [ACTION_TYPES.ASSAULT_TILE]: 0,
    [ACTION_TYPES.FRONTLINE_ADVANCE]: 0,
    [ACTION_TYPES.BUILD_TILE_DEFENSE]: 1,
    [ACTION_TYPES.CANCEL_MISSION]: 0,
    [ACTION_TYPES.DECLARE_WAR]: 0,
    [ACTION_TYPES.PROPOSE_CEASEFIRE]: 0,
    [ACTION_TYPES.PROPOSE_ALLIANCE]: 1,
    [ACTION_TYPES.RESPOND_DIPLOMACY]: 0,
    [ACTION_TYPES.SEND_DIPLOMATIC_CABLE]: 0,
    [ACTION_TYPES.CONFIGURE_THEATER_STAFF]: 0,
    [ACTION_TYPES.RESOLVE_THEATER_EVENT]: 0,
    [ACTION_TYPES.USE_BOARD_PIECE_CHARGE]: 0,
    [ACTION_TYPES.RESUPPLY_BOARD_PIECE_CHARGE]: 0,
    [ACTION_TYPES.PRODUCE_FORMATION]: 0,
    [ACTION_TYPES.CANCEL_FORMATION_PRODUCTION]: 0,
};

export const BATTLE_CONSTANTS = {
    MILITIA_POWER_MULTIPLIER: 0.5,
    MORALE_SATISFACTION_BASE: 75,
    MORALE_FORMULA_DIVISOR: 150,
    MILITIA_RECOVERY_RATE: 0.1,
    UNSUPPLIED_RECRUIT_PENALTY: 0.75,
    UNSUPPLIED_FORT_EFFICIENCY_DEBUFF: 0.5,
};

export const SUPPLY_CONSTANTS = {
    SUPPLY_PER_FACTORY: 75,
    TROOP_SUPPLY_SCALE: 1000,
    REGULAR_UPKEEP: 1.5,
    MILITIA_UPKEEP: 1,
    NO_SUPPLY_PENALTY: 0.5,
    ATTRITION_RATE: 0.1,
    DEPOT_ATTRITION_REDUCTION: 0.03,
};

export const RESEARCH_ATTACK_INCREMENT = 0.02;

export const INTRIGUE_CONSTANTS = {
    LOBBYING_BASE_EFFECT: 15,
    LOBBYING_FATIGUE_GAIN: 0.25,
    LOBBYING_FATIGUE_DECAY: 0.1,
    ESPIONAGE_BASE_SUCCESS_RATE: 0.7,
};

export const REBELLION_THRESHOLD = 20;
export const START_BALANCE = Object.freeze({
    NEUTRAL_MILITIA: { multiplier: 5.5, min: 1500, max: 65000 },
    OCCUPIED_MILITIA: { multiplier: 3.0, min: 1200, max: 35000 },
    CAPITAL_REGULARS: { multiplier: 7.5, min: 28000, max: 85000, threatRatio: 0.9, threatCap: 90000 },
});

export const REALTIME_RESOURCE_TUNING = Object.freeze({
    initialActionPoints: 8,
    actionPointCap: 16,
    actionPointTickMs: 8000,
    initialMoney: 1600,
    economyTickMs: 10000,
    researchTickMs: 10000,
    economyIncomeMultiplier: 0.28,
    initialOperationSlots: 2,
    commandQueueCap: 6,
});

export const BASE_ACTION_POINTS = REALTIME_RESOURCE_TUNING.initialActionPoints;
export const PACT_DURATION = 10;
export const TRADE_PACT_BONUS = 0.15;
export const COALITION_POWER_THRESHOLD = 0.6;
export const PROPAGANDA_EFFECT = 20;
export const CONQUERED_SATISFACTION_START = 25;
export const PROPAGANDA_TOWER_EFFECT = { INTERNAL: 3, EXTERNAL: -2 };
export const GARRISON_SUPPRESSION_THRESHOLD = 0.2;

export const RECRUITMENT_POLICIES = {
    PATRIOTIC: { threshold: 75, yield_percent: 0.10, penalty: -2, cost: 200 },
    WILLING: { threshold: 60, yield_percent: 0.15, penalty: -5, cost: 150 },
    STANDARD: { threshold: 40, yield_percent: 0.20, penalty: -10, cost: 100 },
    FORCED: { threshold: 0, yield_percent: 0.25, penalty: -15, cost: 50 },
};

export const BATTLE_SATISFACTION_MODIFIERS = {
    CRUSHING_VICTORY: 10,
    NORMAL_VICTORY: 5,
    PYRRHIC_VICTORY: 2,
    DEFEAT: -8,
};

export const PYRRHIC_VICTORY_LOSS_THRESHOLD = 0.6;

export const TAX_RATES = {
    LOW: { rate: 0.7, satisfaction_change: 2 },
    MEDIUM: { rate: 1.0, satisfaction_change: -1 },
    HIGH: { rate: 1.3, satisfaction_change: -3 },
};

export const TERRAIN_TYPES = {
    PLAINS: { name: "平原", move_cost: 1, attack_mod: 1.0, defend_mod: 1.0, attrition_mod: 1.0 },
    MOUNTAIN: { name: "山地", move_cost: 2, attack_mod: 0.7, defend_mod: 1.3, attrition_mod: 1.5 },
    MOUNTAINS: { name: "山地", move_cost: 2, attack_mod: 0.7, defend_mod: 1.3, attrition_mod: 1.5 },
    FOREST: { name: "森林", move_cost: 1.5, attack_mod: 0.9, defend_mod: 1.2, attrition_mod: 1.1 },
    DESERT: { name: "荒漠", move_cost: 1, attack_mod: 1.0, defend_mod: 0.9, attrition_mod: 2.0 },
    URBAN: { name: "都会", move_cost: 1, attack_mod: 0.8, defend_mod: 1.2, attrition_mod: 1.0 },
    SWAMP: { name: "沼泽", move_cost: 2, attack_mod: 0.8, defend_mod: 1.1, attrition_mod: 1.2 },
};

// [v1.7.1] 定义每个季节持续的回合数
export const TURNS_PER_SEASON = 10;

export function getTerrainProfile(terrainKey) {
    const normalized = String(terrainKey || 'PLAINS').trim().toUpperCase();
    if (normalized === 'MOUNTAIN' || normalized === 'MOUNTAINS') {
        return TERRAIN_TYPES.MOUNTAINS;
    }
    return TERRAIN_TYPES[normalized] || TERRAIN_TYPES.PLAINS;
}

export const SEASONS = {
    0: { name: "春季", supply_mod: 1.0, attrition_base: 0 },
    1: { name: "夏季", supply_mod: 1.1, attrition_base: 0.02 },
    2: { name: "秋季", supply_mod: 1.2, attrition_base: 0 },
    3: { name: "冬季", supply_mod: 0.7, attrition_base: 0.05 },
};

export const TECH_DOCTRINES = {
    INDUSTRIAL_WARFARE: {
        name: "钢铁洪流",
        description: "专注于重工业与正规军火力。",
        levels: [
            { name: "标准化生产", effect: "工厂建造消耗 -10%" },
            { name: "机械化步兵", effect: "正规军攻击力 +15%" },
            { name: "后勤列车", effect: "补给产出 +20%" },
            { name: "全面战争", effect: "正规军攻击力再 +15%，但民兵战斗力 -20%" },
        ],
    },
    CYBER_INSURGENCY: {
        name: "网络游击",
        description: "专注于非对称战争与破坏。",
        levels: [
            { name: "暗网通讯", effect: "谍报行动消耗 -20%" },
            { name: "人民战争", effect: "民兵战斗力 +20%" },
            { name: "深度渗透", effect: "谍报成功率 +15%" },
            { name: "系统过载", effect: "敌方在你的领土作战时攻击力 -20%" },
        ],
    },
    TECHNOCRACY: {
        name: "精英统治",
        description: "专注于高科技与精锐防御。",
        levels: [
            { name: "AI辅助设计", effect: "科研/招募将领消耗 -15%" },
            { name: "自动化炮塔", effect: "防御工事加成 +25%" },
            { name: "外骨骼军团", effect: "全军受到的地形损耗减半" },
            { name: "天基打击", effect: "攻击力 +10%，防御力 +10%" },
        ],
    },
};

const DOCTRINE_ID_ALIASES = Object.freeze({
    TECHOCRACY: 'TECHNOCRACY',
    TECHNOCRAT: 'TECHNOCRACY',
    TECHNO: 'TECHNOCRACY',
    TECH_OCRACY: 'TECHNOCRACY',
    INDUSTRIAL: 'INDUSTRIAL_WARFARE',
    INDUSTRIAL_WAR: 'INDUSTRIAL_WARFARE',
    INDUSTRY_WARFARE: 'INDUSTRIAL_WARFARE',
    STEEL_TIDE: 'INDUSTRIAL_WARFARE',
    CYBER: 'CYBER_INSURGENCY',
    CYBER_WARFARE: 'CYBER_INSURGENCY',
    CYBER_GUERRILLA: 'CYBER_INSURGENCY',
});

export function normalizeDoctrineId(raw) {
    if (typeof raw !== 'string') return raw;
    const trimmed = raw.trim();
    if (!trimmed) return raw;
    if (trimmed === '精英统治') return 'TECHNOCRACY';
    if (trimmed === '钢铁洪流' || trimmed === '工业战争') return 'INDUSTRIAL_WARFARE';
    if (trimmed === '网络游击' || trimmed === '信息游击' || trimmed === '赛博游击') return 'CYBER_INSURGENCY';
    const normalizedKey = trimmed.toUpperCase().replace(/[\s-]+/g, '_');
    if (TECH_DOCTRINES[normalizedKey]) {
        return normalizedKey;
    }
    return DOCTRINE_ID_ALIASES[normalizedKey] ?? raw;
}

export const GENERAL_TRAITS = {
    OFFENSIVE_EXPERT: { name: "进攻专家", description: "进攻时战斗力 +20%" },
    DEFENSIVE_MASTER: { name: "防守大师", description: "防御时战斗力 +25%" },
    LOGISTICS_GENIUS: { name: "后勤天才", description: "所在领土军队损耗 -30%" },
    CHARISMATIC_LEADER: { name: "魅力领袖", description: "所在领土每回合满意度 +2" },
    SIEGE_ENGINEER: { name: "攻城工程师", description: "无视敌方防御工事加成" },
    DESERT_FOX: { name: "沙漠之狐", description: "在荒漠作战战斗力 +30%，无视荒漠损耗" },
    MOUNTAIN_KING: { name: "山地之王", description: "在山地作战战斗力 +30%，移动消耗减半" },
};

export {
    CRISIS_TYPES,
    DEFAULT_CRISIS_MODIFIERS,
    createActiveCrisisState,
    getCrisisProfile,
    listCrisisProfiles,
    resolveGlobalCrisisModifiers,
} from './crisisCatalog.js';

export const CYBER_CONSTANTS = {
    CP_PER_NODE_LEVEL: 10,
};
