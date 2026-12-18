import { getEraStrategicPlanById } from './eras/eraStrategicPlans.js';

export const INDUSTRY_SITE_KINDS = Object.freeze({
    FORESTRY_CAMP: 'forestry_camp',
    ORE_MINE: 'ore_mine',
    QUARRY: 'quarry',
    COAL_MINE: 'coal_mine',
    OIL_WELL: 'oil_well',
    SAWMILL: 'sawmill',
    MASONRY_KILN: 'masonry_kiln',
    SMELTER: 'smelter',
    MACHINE_WORKS: 'machine_works',
    REFINERY: 'refinery',
    POWER_PLANT: 'power_plant',
    ARTILLERY_FACTORY: 'artillery_factory',
    TANK_FACTORY: 'tank_factory',
    VEHICLE_FACTORY: 'vehicle_factory',
    RAIL_WORKS: 'rail_works',
    SHIPYARD: 'shipyard',
    AIRCRAFT_FACTORY: 'aircraft_factory',
    MISSILE_FACTORY: 'missile_factory',
});

const K = INDUSTRY_SITE_KINDS;

const SITES = [
    [K.FORESTRY_CAMP, '林场', 'Forestry Camp', 'farm', 0, 140, 3, []],
    [K.ORE_MINE, '采矿场', 'Ore Mine', 'farm', 0, 190, 4, ['prim_bronze_hearth', 'clas_blast_iron', 'ind_laboratory_assay', 'mod_industrial_inventory', 'sil_energy_audit']],
    [K.QUARRY, '采石场', 'Quarry', 'farm', 0, 150, 3, []],
    [K.COAL_MINE, '煤矿', 'Coal Mine', 'industry', 2, 320, 5, ['ind_grid_radio', 'mod_industrial_inventory', 'sil_energy_audit']],
    [K.OIL_WELL, '油井', 'Oil Well', 'industry', 2, 380, 6, ['ind_grid_radio', 'mod_industrial_inventory', 'sil_energy_audit']],
    [K.SAWMILL, '锯木厂', 'Sawmill', 'industry', 0, 220, 4, ['prim_bow_chariot', 'clas_blast_iron', 'ind_workshop_gauges', 'mod_industrial_inventory', 'sil_civic_automation']],
    [K.MASONRY_KILN, '砖石窑', 'Masonry Kiln', 'industry', 0, 200, 3, ['prim_bronze_hearth', 'clas_blast_iron', 'ind_workshop_gauges', 'mod_industrial_inventory', 'sil_energy_audit']],
    [K.SMELTER, '冶炼厂', 'Smelter', 'industry', 0, 390, 6, ['prim_bronze_hearth', 'clas_blast_iron', 'ind_laboratory_assay', 'mod_industrial_inventory', 'sil_energy_audit']],
    [K.MACHINE_WORKS, '机械零件厂', 'Machine Works', 'industry', 2, 440, 6, ['ind_workshop_gauges', 'mod_industrial_inventory', 'sil_civic_automation']],
    [K.POWER_PLANT, '民用发电站', 'Civic Power Plant', 'industry', 2, 360, 5, []],
    [K.REFINERY, '炼油厂', 'Refinery', 'industry', 2, 510, 7, ['ind_tracked_armor', 'mod_industrial_inventory', 'sil_microgrid_mesh']],
    [K.ARTILLERY_FACTORY, '火炮工厂', 'Ordnance Factory', 'military', 1, 550, 7, ['clas_torsion_siege', 'ind_rifled_ordnance', 'mod_layered_sam', 'sil_joint_simulation']],
    [K.TANK_FACTORY, '坦克工厂', 'Tank Factory', 'military', 2, 690, 8, ['ind_tracked_armor', 'mod_combined_mechanized', 'sil_joint_simulation']],
    [K.VEHICLE_FACTORY, '车辆工厂', 'Vehicle Factory', 'industry', 0, 255, 5, ['prim_bow_chariot', 'clas_post_roads', 'ind_tracked_armor', 'mod_combined_mechanized', 'sil_civic_automation']],
    [K.RAIL_WORKS, '机车车辆厂', 'Rail Works', 'industry', 2, 550, 7, ['ind_high_pressure_rail', 'mod_distributed_dispatch', 'sil_microgrid_mesh']],
    [K.SHIPYARD, '造船厂', 'Shipyard', 'military', 0, 370, 6, ['prim_star_navigation', 'clas_maritime_guilds', 'ind_high_pressure_rail', 'mod_container_manifests', 'sil_federated_compute']],
    [K.AIRCRAFT_FACTORY, '飞机工厂', 'Aircraft Factory', 'military', 3, 720, 9, ['mod_uav_airlift', 'sil_joint_simulation']],
    [K.MISSILE_FACTORY, '导弹装备厂', 'Missile Equipment Plant', 'military', 3, 780, 9, ['mod_layered_sam', 'sil_resilient_command']],
];

export const INDUSTRY_SITE_PROFILES = Object.freeze(Object.fromEntries(SITES.map(
    ([kind, zh, en, model, minEra, cost, deliveries, research]) => [kind, Object.freeze({ zh, en, model, minEra, cost, deliveries, research })],
)));

const ARMORY_RESEARCH = ['prim_bow_chariot', 'clas_torsion_siege', 'ind_rifled_ordnance', 'mod_combined_mechanized', 'sil_joint_simulation'];

export function getIndustryResearchStatus(faction, kind, eraIndex = 3) {
    const ids = INDUSTRY_SITE_PROFILES[kind]?.research ?? (kind === 'military_factory' ? ARMORY_RESEARCH : []);
    if (ids.length === 0) return { unlocked: true, alternatives: [] };
    const plans = faction?.era?.plans;
    const archived = faction?.industryResearchIds ?? [];
    const completed = plans?.completedIds ?? [];
    const eligible = ids.map(getEraStrategicPlanById).filter((plan) => plan && plan.eraIndex <= eraIndex);
    const unlocked = eligible.some((plan) => archived.includes(plan.id) || (completed.includes(plan.id)
        && (plans.progressById?.[plan.id] == null || plans.progressById[plan.id] >= plan.cost)));
    const current = eligible.filter((plan) => plan.eraIndex === eraIndex);
    return { unlocked, alternatives: current.length ? current : eligible };
}

export function validateIndustryResearchCatalog(maxEra = 4) {
    const issues = [];
    const entries = [
        ...Object.entries(INDUSTRY_SITE_PROFILES).map(([kind, profile]) => ({
            kind,
            minEra: profile.minEra,
            research: profile.research,
        })),
        { kind: 'military_factory', minEra: 2, research: ARMORY_RESEARCH },
    ];
    for (const { kind, minEra, research } of entries) {
        for (const planId of research) {
            if (!getEraStrategicPlanById(planId)) {
                issues.push(`unknown_plan:${kind}:${planId}`);
            }
        }
        if (research.length === 0) continue;
        for (let era = minEra; era <= maxEra; era += 1) {
            const status = getIndustryResearchStatus({ era: { index: era } }, kind, era);
            if (!status.alternatives.length) {
                issues.push(`no_eligible_plan:${kind}:era${era}`);
            }
        }
    }
    return issues;
}
