export const ERA_ADVANCE_PLAN_COUNT = 40;
export const ERA_AHEAD_RESEARCH_EFFICIENCY = 0.55;
// 科研周期整体放缓：配合扩充后的科研树与更高的晋升门槛，把每时代推进时间拉长到原先的 10 倍以上。
export const ERA_PLAN_RESEARCH_SPEED_SCALE = 0.42;

export const ERA_RESEARCH_BRANCHES = Object.freeze({
    foundation: { zh: '共通基础', en: 'Foundations' },
    economy: { zh: '民生经济', en: 'Civil Economy' },
    defense: { zh: '军备防务', en: 'Defense' },
    logistics: { zh: '交通科研', en: 'Logistics & Science' },
});

const FOUNDATION_EFFECTS = {
    treasury: (cost) => ({ treasuryBonus: Math.round(cost * 0.75) }),
    output: (cost) => ({ economicOutput: Math.round(cost * 2.2) }),
    research: () => ({ researchSpeed: 0.012 }),
    combat: () => ({ attackBonus: 0.01 }),
};

// Each group supplies three complementary foundations. The four original plans remain available independently.
const FOUNDATIONS_BY_ERA = [
    [
        ['seasonal_seed', '节令选种', 'Seasonal Seed Selection', 'output'],
        ['rain_cistern', '雨水窖藏', 'Rainwater Cisterns', 'output'],
        ['basket_granary', '编筐分仓', 'Woven Grain Bins', 'treasury'],
        ['wooden_palisades', '聚落木栅', 'Settlement Palisades', 'treasury'],
        ['watch_pairs', '双岗警戒', 'Paired Lookouts', 'combat'],
        ['hide_workshops', '皮革工坊', 'Leather Workshops', 'treasury'],
        ['path_markers', '行路界标', 'Trail Markers', 'research'],
        ['ferry_landings', '浅滩渡场', 'Shallow Ferry Landings', 'treasury'],
        ['knot_ledgers', '结绳账册', 'Knotted Ledgers', 'research'],
        ['clay_measures', '陶罐度量', 'Clay Measures', 'output'],
        ['stone_quarry', '石料采场', 'Quarry Surveys', 'output'],
        ['shared_hearths', '公共火塘', 'Shared Hearths', 'treasury'],
    ],
    [
        ['canal_survey', '渠系勘测', 'Canal Surveys', 'output'],
        ['stone_piers', '石砌桥墩', 'Stone Bridge Piers', 'output'],
        ['public_grain', '公仓粮券', 'Public Granary Vouchers', 'treasury'],
        ['fort_gates', '城门工事', 'Fortified City Gates', 'treasury'],
        ['cohort_drill', '队列操练', 'Cohort Drill', 'combat'],
        ['field_infirmary', '行营医帐', 'Camp Infirmaries', 'treasury'],
        ['post_roads', '驿路分段', 'Relay Roads', 'research'],
        ['harbor_ledgers', '港务账簿', 'Harbor Ledgers', 'treasury'],
        ['star_tables', '航星表', 'Navigation Star Tables', 'research'],
        ['civil_register', '户籍书吏', 'Civil Registries', 'output'],
        ['mint_standards', '钱币成色', 'Coinage Standards', 'output'],
        ['guild_apprentices', '行会学徒', 'Guild Apprenticeships', 'treasury'],
    ],
    [
        ['shift_logs', '工厂轮班记录', 'Factory Shift Logs', 'output'],
        ['laboratory_assay', '标准化材料检验', 'Materials Assays', 'research'],
        ['boiler_inspection', '锅炉安检', 'Boiler Inspections', 'treasury'],
        ['reserve_barracks', '预备役营房', 'Reserve Barracks', 'treasury'],
        ['field_signals', '野战旗号', 'Field Signals', 'combat'],
        ['workshop_gauges', '通用量规', 'Workshop Gauges', 'research'],
        ['rail_switches', '铁路分岔规范', 'Rail Switching Standards', 'output'],
        ['telegraph_routes', '长途电报线路', 'Telegraph Routes', 'research'],
        ['canal_warehouses', '运河转运仓', 'Canal Warehouses', 'treasury'],
        ['power_meters', '工区用电计量', 'Industrial Power Meters', 'output'],
        ['technical_schools', '工科夜校', 'Technical Night Schools', 'research'],
        ['factory_mutuals', '工厂互助金', 'Factory Mutual Funds', 'treasury'],
    ],
    [
        ['industrial_inventory', '全国库存普查', 'National Inventory Survey', 'output'],
        ['civil_repair_crews', '城市抢修队', 'Civil Repair Crews', 'treasury'],
        ['power_balancing', '分区电力调峰', 'Regional Grid Balancing', 'output'],
        ['reserves_recovery', '装备检修储备', 'Equipment Recovery Reserves', 'treasury'],
        ['joint_exercises', '联合演训', 'Joint Exercises', 'combat'],
        ['distributed_dispatch', '分布式调度', 'Distributed Dispatch', 'research'],
        ['container_manifests', '标准货柜清单', 'Container Manifests', 'output'],
        ['air_traffic_control', '区域航管', 'Regional Air Traffic Control', 'research'],
        ['backup_networks', '骨干网备份', 'Backbone Network Redundancy', 'research'],
        ['chip_testing', '芯片验证平台', 'Chip Validation Platforms', 'research'],
        ['automated_inspection', '自动化巡检', 'Automated Inspection', 'output'],
        ['infrastructure_bonds', '基建专项融资', 'Infrastructure Bonds', 'treasury'],
    ],
];

const SPECIALIZATIONS_BY_ERA = [
    {
        economy: [
            ['seed_exchange', '部族种苗交换', 'Tribal Seed Exchange', 'output'],
            ['river_terraces', '河谷梯田', 'River Terraces', 'output'],
            ['market_days', '周期集市', 'Market Days', 'treasury'],
            ['community_stores', '聚落公仓', 'Settlement Storehouses', 'treasury'],
        ],
        defense: [
            ['rally_calls', '聚落集结号', 'Settlement Rally Calls', 'combat'],
            ['hill_drill', '山地巡守演练', 'Hill Watch Drills', 'combat'],
            ['reserve_wood', '寨墙维修储材', 'Palisade Material Reserves', 'treasury'],
            ['frontier_watch', '边地联防议约', 'Frontier Watch Accord', 'combat'],
        ],
        logistics: [
            ['route_caches', '运粮中转窖', 'Trail Supply Caches', 'treasury'],
            ['boat_crews', '渡船班次', 'Ferry Crews', 'output'],
            ['route_charts', '简绘山河图', 'Early Terrain Charts', 'research'],
            ['seasonal_records', '季节观测记录', 'Seasonal Observations', 'research'],
        ],
    },
    {
        economy: [
            ['canal_districts', '渠区共管', 'Canal Districts', 'output'],
            ['public_works', '城邦公共工程', 'City Public Works', 'output'],
            ['harvest_credit', '收成信贷', 'Harvest Credit', 'treasury'],
            ['market_courts', '商事仲裁庭', 'Market Courts', 'treasury'],
        ],
        defense: [
            ['watch_beacons', '联城烽燧', 'Allied Watch Beacons', 'combat'],
            ['cohort_rotations', '驻防轮替', 'Garrison Rotations', 'combat'],
            ['frontier_depots', '边地储备仓', 'Frontier Depots', 'treasury'],
            ['citadel_council', '城防议事制度', 'Citadel Councils', 'combat'],
        ],
        logistics: [
            ['post_passes', '驿传通证', 'Postal Passes', 'treasury'],
            ['freight_receipts', '联港货单', 'Interport Freight Receipts', 'output'],
            ['portolans', '联岛航线图', 'Island Route Charts', 'research'],
            ['survey_corps', '地形测绘院', 'Survey Corps', 'research'],
        ],
    },
    {
        economy: [
            ['factory_census', '工场普查', 'Factory Census', 'output'],
            ['cooperative_grids', '厂区联营电网', 'Cooperative Industrial Grids', 'output'],
            ['freight_insurance', '货运保险', 'Freight Insurance', 'treasury'],
            ['municipal_credit', '市政信用体系', 'Municipal Credit', 'treasury'],
        ],
        defense: [
            ['mobilization_plans', '动员值班表', 'Mobilization Rosters', 'combat'],
            ['factory_armories', '厂区装备储备', 'Factory Equipment Reserves', 'treasury'],
            ['field_repair', '机动修理分队', 'Mobile Repair Crews', 'combat'],
            ['mechanized_drill', '机械化协同操演', 'Mechanized Coordination Drills', 'combat'],
        ],
        logistics: [
            ['intermodal_freight', '铁水联运', 'Rail-Water Freight', 'output'],
            ['interlocking', '站场联锁', 'Rail Interlocking', 'research'],
            ['radio_weather', '无线气象通报', 'Radio Weather Notices', 'research'],
            ['central_dispatch', '铁路集中调度', 'Central Rail Dispatch', 'treasury'],
        ],
    },
    {
        economy: [
            ['industrial_benchmarks', '产业产能标定', 'Industrial Capacity Benchmarks', 'output'],
            ['distributed_storage', '城市分布式储能', 'Distributed Urban Storage', 'output'],
            ['procurement_exchange', '协同采购平台', 'Cooperative Procurement', 'treasury'],
            ['recovery_funds', '产业复苏基金', 'Industrial Recovery Funds', 'treasury'],
        ],
        defense: [
            ['airspace_exercises', '协同空域演训', 'Coordinated Airspace Exercises', 'combat'],
            ['dispersal_program', '阵地分散保障', 'Dispersed Basing Support', 'treasury'],
            ['readiness_monitoring', '装备完好率监测', 'Readiness Monitoring', 'combat'],
            ['joint_reserve_staff', '联合后备参谋部', 'Joint Reserve Staff', 'combat'],
        ],
        logistics: [
            ['multimodal_clearance', '空海联运通关', 'Multimodal Freight Clearance', 'treasury'],
            ['sensor_fusion', '多传感数据融合', 'Sensor Data Fusion', 'research'],
            ['compute_scheduling', '算力分级调度', 'Compute Scheduling', 'research'],
            ['autonomous_network', '自适应物流网络', 'Adaptive Logistics Network', 'output'],
        ],
    },
];

const FOUNDATIONS_COST_BY_ERA = [75, 105, 144, 196];

// 扩充科研树：每个时代再追加 3 个"分阶段"基础课题与每分支 3 个分阶段专项课题（各分四期），
// 让每个时代的可研究计划从 28 项扩展到 76 项，给长期国策留出纵深与取舍空间。
const RESEARCH_STAGES = Object.freeze([
    ['i', '一期', 'Phase I'],
    ['ii', '二期', 'Phase II'],
    ['iii', '三期', 'Phase III'],
    ['iv', '四期', 'Phase IV'],
]);

function expandStagedThemes(themes) {
    return themes.flatMap(([id, zh, en, effect]) => RESEARCH_STAGES.map(([stage, zhStage, enStage]) => [
        `${id}_${stage}`,
        `${zh}·${zhStage}`,
        `${en} (${enStage})`,
        effect,
    ]));
}

const EXTRA_FOUNDATION_THEMES_BY_ERA = [
    [
        ['tribal_farming', '部族垦殖', 'Tribal Cultivation', 'output'],
        ['clan_herding', '氏族畜群', 'Clan Herds', 'treasury'],
        ['stone_shelters', '石垒居所', 'Stone Shelters', 'output'],
    ],
    [
        ['aqueduct_survey', '渡槽勘测', 'Aqueduct Surveys', 'output'],
        ['forum_census', '广场户籍', 'Forum Censuses', 'treasury'],
        ['legion_staff', '军团幕府', 'Legion Staff', 'combat'],
    ],
    [
        ['railway_academy', '铁路学院', 'Railway Academy', 'research'],
        ['materials_lab', '材料试验室', 'Materials Laboratory', 'research'],
        ['reserve_depot', '预备仓储', 'Reserve Depots', 'treasury'],
    ],
    [
        ['operations_research', '运筹学中心', 'Operations Research Center', 'research'],
        ['logistics_sim', '后勤仿真', 'Logistics Simulation', 'output'],
        ['procurement_grid', '集中采购网', 'Central Procurement Grid', 'treasury'],
    ],
];

const EXTRA_SPECIALIZATION_THEMES_BY_ERA = [
    {
        economy: [
            ['tribal_barley', '部族大麦', 'Tribal Barley', 'output'],
            ['hide_trade', '皮毛互市', 'Hide Barter', 'treasury'],
            ['flint_tools', '燧石工具', 'Flint Tools', 'output'],
        ],
        defense: [
            ['spear_drill', '长矛操练', 'Spear Drills', 'combat'],
            ['boundary_watch', '界碑巡守', 'Boundary Wardens', 'combat'],
            ['smoke_signals', '狼烟联络', 'Smoke Signals', 'combat'],
        ],
        logistics: [
            ['river_forage', '河谷采集', 'River Foraging', 'output'],
            ['portage_crews', '陆运抬工', 'Portage Crews', 'treasury'],
            ['season_tracks', '季节驿道', 'Seasonal Tracks', 'research'],
        ],
    },
    {
        economy: [
            ['grain_exchange', '粮食交易所', 'Grain Exchanges', 'treasury'],
            ['textile_works', '织造工坊', 'Textile Workshops', 'output'],
            ['marble_quarry', '大理石矿场', 'Marble Quarries', 'output'],
        ],
        defense: [
            ['wall_garrison', '城墙驻防', 'Wall Garrisons', 'combat'],
            ['siege_trains', '攻城器械队', 'Siege Trains', 'combat'],
            ['mercenary_terms', '雇佣兵约', 'Mercenary Contracts', 'treasury'],
        ],
        logistics: [
            ['cobbled_roads', '石砌驿道', 'Cobbled Roads', 'research'],
            ['freight_weighing', '货运称量', 'Freight Weighing', 'treasury'],
            ['coastal_pilots', '近海引水', 'Coastal Pilots', 'output'],
        ],
    },
    {
        economy: [
            ['steam_mills', '蒸汽磨坊', 'Steam Mills', 'output'],
            ['coal_exchange', '煤炭交易所', 'Coal Exchange', 'treasury'],
            ['factory_housing', '工人住区', 'Factory Housing', 'output'],
        ],
        defense: [
            ['trench_doctrine', '堑壕操典', 'Trench Doctrine', 'combat'],
            ['rifle_works', '步枪工场', 'Rifle Works', 'combat'],
            ['medical_corps', '战地医疗队', 'Medical Corps', 'treasury'],
        ],
        logistics: [
            ['signal_corps', '通信兵团', 'Signal Corps', 'research'],
            ['rail_sidings', '铁路编组站', 'Rail Sidings', 'output'],
            ['coal_bunkers', '燃料补给站', 'Coal Bunkers', 'treasury'],
        ],
    },
    {
        economy: [
            ['industrial_parks', '现代产业园', 'Modern Industrial Parks', 'output'],
            ['credit_unions', '产业信用社', 'Industrial Credit Unions', 'treasury'],
            ['urban_transit', '城市轨交', 'Urban Transit', 'output'],
        ],
        defense: [
            ['combined_arms', '合成兵种体系', 'Combined Arms System', 'combat'],
            ['electronic_warfare', '电子战分队', 'Electronic Warfare Units', 'combat'],
            ['reserve_reform', '预备役改革', 'Reserve Reform', 'treasury'],
        ],
        logistics: [
            ['container_hubs', '集装箱枢纽', 'Container Hubs', 'output'],
            ['air_cargo', '航空货运网', 'Air Cargo Network', 'research'],
            ['regional_control', '区域管制中心', 'Regional Control Centers', 'research'],
        ],
    },
];
const ERA_ID_PREFIXES = ['prim', 'clas', 'ind', 'mod'];
const branchFoundations = { economy: 0, defense: 3, logistics: 6 };
const branchOriginalPlan = { economy: 0, defense: 1, logistics: 3 };
const noPrerequisites = Object.freeze([]);

export const SILICON_ERA_RESEARCH = Object.freeze([
    ['sil_neuromorphic_lab', '神经形态验证室', 'Neuromorphic Validation Lab', 'foundation', 245, 'research', []],
    ['sil_energy_audit', '算力能源审计', 'Compute Energy Audits', 'foundation', 254, 'output', []],
    ['sil_civic_automation', '公共设施自动维护', 'Civic Infrastructure Automation', 'economy', 262, 'treasury', ['sil_energy_audit']],
    ['sil_recovery_network', '自修复基础设施', 'Self-Repairing Infrastructure', 'economy', 284, 'output', ['sil_civic_automation']],
    ['sil_joint_simulation', '合成参谋仿真', 'Joint Staff Simulation', 'defense', 262, 'combat', ['sil_neuromorphic_lab']],
    ['sil_resilient_command', '弹性指挥系统', 'Resilient Command Systems', 'defense', 284, 'combat', ['sil_joint_simulation']],
    ['sil_microgrid_mesh', '网状微电网', 'Mesh Microgrids', 'logistics', 262, 'output', ['sil_energy_audit']],
    ['sil_federated_compute', '联邦算力协作', 'Federated Computing', 'logistics', 284, 'research', ['sil_microgrid_mesh']],
].map(([id, zh, en, branch, cost, effect, prerequisites]) => Object.freeze({
    id, zh, en, branch, cost,
    eraIndex: 4,
    prerequisites: Object.freeze(prerequisites),
    bonus: Object.freeze(FOUNDATION_EFFECTS[effect](cost)),
})));

export function buildEraResearchPlans(eraIndex, originalPlans) {
    const prefix = ERA_ID_PREFIXES[eraIndex];
    const baseCost = FOUNDATIONS_COST_BY_ERA[eraIndex];
    const makePlan = ([id, zh, en, effect], branch, cost, prerequisites) => Object.freeze({
        id: `${prefix}_${id}`,
        eraIndex,
        zh,
        en,
        branch,
        cost,
        prerequisites,
        bonus: Object.freeze(FOUNDATION_EFFECTS[effect](cost)),
    });
    const foundations = [
        ...FOUNDATIONS_BY_ERA[eraIndex],
        ...expandStagedThemes(EXTRA_FOUNDATION_THEMES_BY_ERA[eraIndex]),
    ].map((entry, index) => (
        makePlan(entry, 'foundation', baseCost * 2 + (index % 3) * 10, noPrerequisites)
    ));
    const specializations = [];
    for (const [branch, entries] of Object.entries(SPECIALIZATIONS_BY_ERA[eraIndex])) {
        const start = branchFoundations[branch];
        let prerequisites = Object.freeze([
            originalPlans[branchOriginalPlan[branch]].id,
            ...foundations.slice(start, start + 3).map((plan) => plan.id),
        ]);
        const branchEntries = [
            ...entries,
            ...expandStagedThemes(EXTRA_SPECIALIZATION_THEMES_BY_ERA[eraIndex][branch]),
        ];
        for (const [index, entry] of branchEntries.entries()) {
            const plan = makePlan(entry, branch, baseCost * 2 + 20 + index * 12, prerequisites);
            specializations.push(plan);
            prerequisites = Object.freeze([plan.id]);
        }
    }
    return Object.freeze([
        ...originalPlans.map((plan) => Object.freeze({ ...plan, branch: 'foundation', prerequisites: noPrerequisites })),
        ...foundations,
        ...specializations,
    ]);
}

export function getEraResearchEfficiency(currentEraIndex, planEraIndex) {
    const gap = planEraIndex - currentEraIndex;
    if (gap === 0) return 1;
    return gap === 1 ? ERA_AHEAD_RESEARCH_EFFICIENCY : 0;
}

/** Most next-era projects can be previewed/researched; exceptional projects can set a lower bound. */
export function getEraProjectEfficiency(currentEra, project) {
    return !project || currentEra < (project.minResearchEra ?? 0) ? 0 : getEraResearchEfficiency(currentEra, project.eraIndex);
}
