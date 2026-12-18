/**
 * @file crisisCatalog.js
 * @description 全球突发事件与危机剧本目录及统一修正解析器（零外部依赖，防止循环引用）。
 */

const DEFAULT_DEMAND_MULTS = Object.freeze({
    food: 1.0,
    power: 1.0,
    fuel: 1.0,
    medicine: 1.0,
    chips: 1.0,
});

const DEFAULT_LINE_EFFICIENCY_MULTS = Object.freeze({
    food_processing: 1.0,
    power_grid: 1.0,
    fuel_refining: 1.0,
    materials_plant: 1.0,
    ammunition_workshop: 1.0,
    medical_supply: 1.0,
    chip_fab: 1.0,
    data_center: 1.0,
});

export const DEFAULT_CRISIS_MODIFIERS = Object.freeze({
    taxMult: 1.0,
    tradeMult: 1.0,
    buildCostMult: 1.0,
    computeGainMult: 1.0,
    researchSpeedMult: 1.0,
    cyberCostMult: 1.0,
    supplyCapacityMult: 1.0,
    highTechUpkeepMult: 1.0,
    attackerCombatMult: 1.0,
    combatAttritionMult: 1.0,
    nonCombatAttritionMult: 1.0,
    manpowerRecoveryMult: 1.0,
    airDefenseMult: 1.0,
    reconStrikeDurationMult: 1.0,
    vehicleDurationMult: 1.0,
    warExhaustionAccumMult: 1.0,
    warExhaustionRecoverMult: 1.0,
    satisfactionDelta: 0,
    tensionDeltaPerTick: 0,
    populationGrowthMode: 'normal',
    demandMults: DEFAULT_DEMAND_MULTS,
    lineEfficiencyMults: DEFAULT_LINE_EFFICIENCY_MULTS,
});

function defineCrisis(def) {
    return Object.freeze({
        ...def,
        effectsZh: Object.freeze([...(def.effectsZh || [])]),
        effectsEn: Object.freeze([...(def.effectsEn || [])]),
        modifiers: Object.freeze({
            ...DEFAULT_CRISIS_MODIFIERS,
            ...(def.modifiers || {}),
            demandMults: Object.freeze({
                ...DEFAULT_DEMAND_MULTS,
                ...(def.modifiers?.demandMults || {}),
            }),
            lineEfficiencyMults: Object.freeze({
                ...DEFAULT_LINE_EFFICIENCY_MULTS,
                ...(def.modifiers?.lineEfficiencyMults || {}),
            }),
        }),
    });
}

export const CRISIS_TYPES = Object.freeze({
    FORAGE_DROUGHT: defineCrisis({
        id: 'FORAGE_DROUGHT',
        name: '旱季失收',
        enName: 'Dry Season Crop Failure',
        description: '河谷水位陡降，沿岸聚落收成锐减，各地必须从更远的粮源调运口粮。',
        enDescription: 'Falling rivers ruin floodplain harvests, forcing settlements to draw provisions from farther away.',
        duration: 3,
        severity: 'warning',
        effectsZh: ['粮食需求 +20%', '税收 -14%', '民心 -0.6/周期'],
        effectsEn: ['Food Demand +20%', 'Tax Yield -14%', 'Satisfaction -0.6/tick'],
        modifiers: {
            taxMult: 0.86,
            satisfactionDelta: -0.6,
            demandMults: { food: 1.20 },
        },
    }),
    ABUNDANT_MIGRATION: defineCrisis({
        id: 'ABUNDANT_MIGRATION',
        name: '丰饶迁徙季',
        enName: 'Season of Plenty',
        description: '猎物与野生食物随季节回到聚落周边，各地生产和储备逐步复苏。',
        enDescription: 'Wild food returns to the lands around settlements, helping clans rebuild stores and recover.',
        duration: 3,
        severity: 'info',
        effectsZh: ['粮食产线 +25%', '兵员补充 +20%', '民心 +0.8/周期'],
        effectsEn: ['Food Output +25%', 'Reinforcement +20%', 'Satisfaction +0.8/tick'],
        modifiers: {
            manpowerRecoveryMult: 1.20,
            satisfactionDelta: 0.8,
            lineEfficiencyMults: { food_processing: 1.25 },
        },
    }),
    CARAVAN_ROUTES: defineCrisis({
        id: 'CARAVAN_ROUTES',
        name: '古道通商',
        enName: 'Caravan Roads Reopen',
        description: '商队重新连接分散的城邦，集市得到新货源，沿途驿站也开始承担更多补给。',
        enDescription: 'Caravans reconnect distant city-states, bringing new goods to their markets and supplies to waystations.',
        duration: 4,
        severity: 'info',
        effectsZh: ['贸易红利 +32%', '税收 +10%', '补给承载 +12%'],
        effectsEn: ['Trade Bonus +32%', 'Tax Yield +10%', 'Supply Capacity +12%'],
        modifiers: { tradeMult: 1.32, taxMult: 1.10, supplyCapacityMult: 1.12 },
    }),
    HARVEST_RUST: defineCrisis({
        id: 'HARVEST_RUST',
        name: '城邦麦荒',
        enName: 'City-State Grain Scarcity',
        description: '一季收成普遍偏低，城邦粮仓库存不足，守备和长途补给都受到影响。',
        enDescription: 'A poor harvest leaves city granaries depleted, straining garrisons and long-distance supply.',
        duration: 4,
        severity: 'warning',
        effectsZh: ['粮食产线 -25%', '粮食需求 +10%', '补给承载 -12%'],
        effectsEn: ['Food Output -25%', 'Food Demand +10%', 'Supply Capacity -12%'],
        modifiers: {
            supplyCapacityMult: 0.88,
            demandMults: { food: 1.10 },
            lineEfficiencyMults: { food_processing: 0.75 },
        },
    }),
    FACTORY_CREDIT_BOOM: defineCrisis({
        id: 'FACTORY_CREDIT_BOOM',
        name: '机器工业投资潮',
        enName: 'Machine Industry Investment Boom',
        description: '大型机床和标准零件开始批量生产，建造费用下降，工厂涌入更多订单。',
        enDescription: 'Machine tools and standardized parts enter mass production, lowering building costs and attracting orders.',
        duration: 4,
        severity: 'info',
        effectsZh: ['建造成本 -12%', '建材产线 +20%', '贸易红利 +16%'],
        effectsEn: ['Build Cost -12%', 'Materials Output +20%', 'Trade Bonus +16%'],
        modifiers: { buildCostMult: 0.88, tradeMult: 1.16, lineEfficiencyMults: { materials_plant: 1.20 } },
    }),
    COAL_ROUTE_BOTTLENECK: defineCrisis({
        id: 'COAL_ROUTE_BOTTLENECK',
        name: '煤运枢纽拥堵',
        enName: 'Coal Freight Bottleneck',
        description: '各地工厂和铁路同时抢运燃料，货运枢纽积压，机械化运输与后勤调度被迫减速。',
        enDescription: 'Factories and railroads compete for fuel. Freight yards back up, slowing vehicle movements and logistics.',
        duration: 4,
        severity: 'warning',
        effectsZh: ['燃料需求 +18%', '补给承载 -16%', '载具机动耗时 +15%'],
        effectsEn: ['Fuel Demand +18%', 'Supply Capacity -16%', 'Vehicle Move Time +15%'],
        modifiers: { supplyCapacityMult: 0.84, vehicleDurationMult: 1.15, demandMults: { fuel: 1.18 } },
    }),
    THE_AWAKENING: defineCrisis({
        id: 'THE_AWAKENING',
        name: '旧网苏醒',
        enName: 'Legacy Net Awakening',
        description: '失控的旧时代底层算力网络在高度工业化战区引发算力震荡与局部电网过载，但赛博渗透成本骤降。',
        enDescription: 'A rogue legacy AI network destabilizes industrialized grids and compute clusters while lowering cyber infiltration costs.',
        duration: 5,
        severity: 'error',
        effectsZh: ['电力需求 +22%', '数据中心 -18%', '算力产出 -28%', '赛博行动消耗 -25%', '高工业省概率短时停电'],
        effectsEn: ['Power Demand +22%', 'Data Center -18%', 'Compute Gain -28%', 'Cyber Cost -25%', 'Heavy-Industry Blackout Risk'],
        modifiers: {
            cyberCostMult: 0.75,
            computeGainMult: 0.72,
            demandMults: { power: 1.22 },
            lineEfficiencyMults: { data_center: 0.82 },
        },
    }),
    BIO_PLAGUE: defineCrisis({
        id: 'BIO_PLAGUE',
        name: '生化瘟疫',
        enName: 'Bio-Plague Outbreak',
        description: '致命病原体在跨国交通与货运枢纽间扩散，医疗资源告急，民心与兵员补充受挫。',
        enDescription: 'A lethal pathogen spreads across transport hubs and freight corridors, straining medical stocks, morale, and troop reinforcement.',
        duration: 5,
        severity: 'error',
        effectsZh: ['医药需求 +50%', '民心 -1.0/周期', '缺药人口加速衰减', '非战斗损耗 +25%', '兵员补员速率 -35%'],
        effectsEn: ['Medicine Demand +50%', 'Satisfaction -1.0/tick', 'Population Decline', 'Non-Combat Attrition +25%', 'Reinforce Rate -35%'],
        modifiers: {
            satisfactionDelta: -1.0,
            populationGrowthMode: 'plague',
            nonCombatAttritionMult: 1.25,
            manpowerRecoveryMult: 0.65,
            demandMults: { medicine: 1.50 },
        },
    }),
    MARKET_CRASH: defineCrisis({
        id: 'MARKET_CRASH',
        name: '全球股灾',
        enName: 'Global Market Crash',
        description: '主权信用与供应链金融接连爆雷，各国财政税收与国际贸易遭遇剧烈萎缩。',
        enDescription: 'Sovereign credit and supply-chain markets seize up, shrinking tax revenue, trade dividends, and construction budgets.',
        duration: 4,
        severity: 'error',
        effectsZh: ['税收产出 -35%', '贸易红利 -50%', '建造成本 +20%', '材料与民生工业 -15%'],
        effectsEn: ['Tax Yield -35%', 'Trade Bonus -50%', 'Build Cost +20%', 'Materials & Civilian -15%'],
        modifiers: {
            taxMult: 0.65,
            tradeMult: 0.50,
            buildCostMult: 1.20,
            lineEfficiencyMults: { materials_plant: 0.85, food_processing: 0.85, medical_supply: 0.85 },
        },
    }),
    SOLAR_STORM: defineCrisis({
        id: 'SOLAR_STORM',
        name: '太阳耀斑风暴',
        enName: 'Severe Solar Flare',
        description: '强地磁暴席卷近地轨道与高压输电网，防空雷达、侦察链路与超级算力同时受损。',
        enDescription: 'Extreme geomagnetic storms disrupt power grids, compute nodes, air-defense radars, and strategic guidance links.',
        duration: 4,
        severity: 'warning',
        effectsZh: ['电网效率 -28%', '数据中心 -25%', '算力产出 -35%', '侦察/打击耗时 +30%', '防空拦截效能 -15%'],
        effectsEn: ['Power Grid -28%', 'Data Center -25%', 'Compute Gain -35%', 'Recon/Strike Time +30%', 'Air Defense -15%'],
        modifiers: {
            computeGainMult: 0.65,
            reconStrikeDurationMult: 1.30,
            airDefenseMult: 0.85,
            lineEfficiencyMults: { power_grid: 0.72, data_center: 0.75 },
        },
    }),
    SILICON_EMBARGO: defineCrisis({
        id: 'SILICON_EMBARGO',
        name: '全球芯片断供',
        enName: 'Global Silicon Embargo',
        description: '核心光刻设备与高纯硅供应链断裂，高精尖武器维护及科技研发步履维艰。',
        enDescription: 'Critical semiconductor supply chains fracture, crippling chip fabs, R&D speed, and high-tech unit upkeep.',
        duration: 5,
        severity: 'warning',
        effectsZh: ['晶圆产线 -40%', '芯片需求 +25%', '科技研发速度 -30%', '高精尖编队维护 +20%'],
        effectsEn: ['Chip Fab -40%', 'Chip Demand +25%', 'Research Speed -30%', 'High-Tech Upkeep +20%'],
        modifiers: {
            researchSpeedMult: 0.70,
            highTechUpkeepMult: 1.20,
            demandMults: { chips: 1.25 },
            lineEfficiencyMults: { chip_fab: 0.60 },
        },
    }),
    ENERGY_SHOCK: defineCrisis({
        id: 'ENERGY_SHOCK',
        name: '全球能源危机',
        enName: 'Global Energy Shock',
        description: '主要炼油与海上油气走廊受阻，燃料奇缺并拖累装甲机动与全局补给承载。',
        enDescription: 'Global refining and tanker corridors tighten, spiking fuel demand and slowing mechanized maneuver.',
        duration: 5,
        severity: 'error',
        effectsZh: ['燃料产线 -35%', '燃料需求 +35%', '战区补给承载 -18%', '载具机动耗时 +22%'],
        effectsEn: ['Fuel Refining -35%', 'Fuel Demand +35%', 'Supply Cap -18%', 'Vehicle Move Time +22%'],
        modifiers: {
            supplyCapacityMult: 0.82,
            vehicleDurationMult: 1.22,
            demandMults: { fuel: 1.35 },
            lineEfficiencyMults: { fuel_refining: 0.65 },
        },
    }),
    CLIMATE_EXTREME: defineCrisis({
        id: 'CLIMATE_EXTREME',
        name: '极端寒潮风暴',
        enName: 'Extreme Polar Vortex',
        description: '异常极地涡旋吞噬温带与高纬度战区，农业减产、能源耗竭且前线冻伤剧增。',
        enDescription: 'A severe hemispheric cold wave hammers crop yields, spikes heating power needs, and deepens frontline attrition.',
        duration: 5,
        severity: 'warning',
        effectsZh: ['粮食产线 -30%', '粮/电需求 +20%', '补给承载 -15%', '战斗与非战斗损耗 +20%'],
        effectsEn: ['Food Output -30%', 'Food/Power Demand +20%', 'Supply Cap -15%', 'All Attrition +20%'],
        modifiers: {
            supplyCapacityMult: 0.85,
            combatAttritionMult: 1.20,
            nonCombatAttritionMult: 1.20,
            demandMults: { food: 1.20, power: 1.20 },
            lineEfficiencyMults: { food_processing: 0.70 },
        },
    }),
    ARMS_RACE_BOOM: defineCrisis({
        id: 'ARMS_RACE_BOOM',
        name: '军备竞赛狂潮',
        enName: 'Global Arms Race',
        description: '各国军工复合体进入战时超负荷运转，军火产能与攻势狂热飙升，和平迅速远离。',
        enDescription: 'Military-industrial complexes surge worldwide, boosting ammo output and offensive fervor while stoking tension.',
        duration: 5,
        severity: 'warning',
        effectsZh: ['弹药产线 +35%', '厌战累积 -25%', '攻方战力 +10%', '全球外交紧张度 +3/周期'],
        effectsEn: ['Ammo Output +35%', 'War Exhaustion Gain -25%', 'Attacker Power +10%', 'Global Tension +3/tick'],
        modifiers: {
            warExhaustionAccumMult: 0.75,
            attackerCombatMult: 1.10,
            tensionDeltaPerTick: 3,
            lineEfficiencyMults: { ammunition_workshop: 1.35 },
        },
    }),
    QUANTUM_BREAKTHROUGH: defineCrisis({
        id: 'QUANTUM_BREAKTHROUGH',
        name: '量子算力跃迁',
        enName: 'Quantum Compute Leap',
        description: '新型算力架构突破物理极限，各国科研、芯片与基建建造进入黄金窗口期。',
        enDescription: 'Breakthrough photonic-quantum architectures accelerate global R&D, fabrication yields, and infrastructure builds.',
        duration: 4,
        severity: 'info',
        effectsZh: ['科技研发速度 +45%', '算力产出 +35%', '数据中心与晶圆 +20%', '设施建造成本 -15%'],
        effectsEn: ['Research Speed +45%', 'Compute Gain +35%', 'Data & Chip Fabs +20%', 'Build Cost -15%'],
        modifiers: {
            researchSpeedMult: 1.45,
            computeGainMult: 1.35,
            buildCostMult: 0.85,
            lineEfficiencyMults: { data_center: 1.20, chip_fab: 1.20 },
        },
    }),
    GLOBAL_PEACE_SUMMIT: defineCrisis({
        id: 'GLOBAL_PEACE_SUMMIT',
        name: '全球停火与贸易复苏',
        enName: 'Global Detente & Trade Pact',
        description: '多边峰会重塑贸易走廊与边境降级机制，经济与民心迅速回暖，战端受国际舆论遏制。',
        enDescription: 'A multilateral detente reopens shipping lanes, boosts civic morale and commerce, and restrains offensive escalation.',
        duration: 4,
        severity: 'info',
        effectsZh: ['贸易红利 +40%', '税收 +12%', '民心 +1.2/周期', '厌战消退 +35%', '紧张度 -3/周期', '攻方战力 -10%'],
        effectsEn: ['Trade Bonus +40%', 'Tax Yield +12%', 'Satisfaction +1.2/tick', 'Exhaustion Recovery +35%', 'Tension -3/tick', 'Attacker Power -10%'],
        modifiers: {
            tradeMult: 1.40,
            taxMult: 1.12,
            satisfactionDelta: 1.2,
            warExhaustionRecoverMult: 1.35,
            tensionDeltaPerTick: -3,
            attackerCombatMult: 0.90,
        },
    }),
    ZOMBIE_OUTBREAK: defineCrisis({
        id: 'ZOMBIE_OUTBREAK',
        name: '丧尸狂潮爆发',
        enName: 'Global Zombie Outbreak',
        description: '前线人员突变为高韧性丧尸。活体单位只要被丧尸攻击一次即刻感染转化！封闭装甲载具可抵御感染并承受减免后的扑咬伤害。',
        enDescription: 'Frontline units mutate into resilient zombies. Any exposed biological unit attacked once is immediately infected and turned. Enclosed armored vehicles resist infection and take reduced bite damage.',
        duration: 6,
        severity: 'error',
        effectsZh: ['前线地面人员突变', '被丧尸攻击一次即刻感染转化', '封闭装甲载具免疫感染并减免扑咬伤害', '各势力的部队都会反击'],
        effectsEn: ['Frontline ground units turn', 'A single zombie attack immediately infects and converts exposed units', 'Enclosed armored vehicles resist infection with reduced bite damage', 'Forces from all factions fight back'],
        modifiers: {
            satisfactionDelta: -1.2,
            demandMults: { medicine: 1.45, ammo: 1.25 },
        },
    }),
});

const CRISES_BY_ERA = Object.freeze({
    primitive: Object.freeze([CRISIS_TYPES.FORAGE_DROUGHT, CRISIS_TYPES.ABUNDANT_MIGRATION]),
    classical: Object.freeze([CRISIS_TYPES.CARAVAN_ROUTES, CRISIS_TYPES.HARVEST_RUST]),
    industrial: Object.freeze([CRISIS_TYPES.FACTORY_CREDIT_BOOM, CRISIS_TYPES.COAL_ROUTE_BOTTLENECK]),
    modern: Object.freeze([
        CRISIS_TYPES.BIO_PLAGUE,
        CRISIS_TYPES.MARKET_CRASH,
        CRISIS_TYPES.ENERGY_SHOCK,
        CRISIS_TYPES.CLIMATE_EXTREME,
        CRISIS_TYPES.ARMS_RACE_BOOM,
        CRISIS_TYPES.GLOBAL_PEACE_SUMMIT,
    ]),
    silicon: Object.freeze([
        CRISIS_TYPES.THE_AWAKENING,
        CRISIS_TYPES.SOLAR_STORM,
        CRISIS_TYPES.SILICON_EMBARGO,
        CRISIS_TYPES.QUANTUM_BREAKTHROUGH,
        CRISIS_TYPES.ZOMBIE_OUTBREAK,
    ]),
});

export function listCrisisProfiles() {
    return Object.values(CRISIS_TYPES);
}

export function listCrisisProfilesForEra(eraId) {
    return CRISES_BY_ERA[eraId] ?? CRISES_BY_ERA.modern;
}

export function getCrisisProfile(crisisOrType) {
    if (!crisisOrType) return null;
    const rawType = typeof crisisOrType === 'string'
        ? crisisOrType
        : (crisisOrType.type || crisisOrType.id);
    if (!rawType) return null;
    return CRISIS_TYPES[String(rawType).trim().toUpperCase()] ?? null;
}

export function resolveGlobalCrisisModifiers(state) {
    const profile = getCrisisProfile(state?.activeCrisis);
    return profile ? profile.modifiers : DEFAULT_CRISIS_MODIFIERS;
}

export function createActiveCrisisState(crisisType, nowMs = 0, overrides = {}) {
    const profile = getCrisisProfile(crisisType);
    if (!profile) return null;
    const rawDuration = overrides.turns_left ?? overrides.duration ?? profile.duration;
    const duration = Math.max(1, Math.round(Number(rawDuration) || profile.duration));
    return {
        id: profile.id,
        type: profile.id,
        name: profile.name,
        enName: profile.enName,
        description: profile.description,
        enDescription: profile.enDescription,
        severity: profile.severity,
        effectsZh: [...profile.effectsZh],
        effectsEn: [...profile.effectsEn],
        total_turns: duration,
        tickProgress: 0,
        startedAtMs: Number.isFinite(Number(nowMs)) ? Number(nowMs) : 0,
        ...overrides,
        turns_left: duration,
        duration,
    };
}
