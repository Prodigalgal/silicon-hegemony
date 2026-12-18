/**
 * @file technologyCatalog.js
 * @description Modern grand-strategy technology catalog.
 */

export const TECHNOLOGY_DOMAINS = Object.freeze({
    CIVILIAN_CITY: 'civilian_city',
    INDUSTRY_LOGISTICS: 'industry_logistics',
    COMPUTE_AI: 'compute_ai',
    CYBER_EW: 'cyber_ew',
    CONVENTIONAL_MILITARY: 'conventional_military',
    STRATEGIC_WEAPONS: 'strategic_weapons',
    DIPLOMACY_GOVERNANCE: 'diplomacy_governance',
});

export const TECHNOLOGY_IDS = Object.freeze({
    MODULAR_CITY_SERVICES: 'modular_city_services',
    SMOKE_PROJECTION: 'smoke_projection',
    SMART_GRID: 'smart_grid',
    AUTOMATED_LOGISTICS: 'automated_logistics',
    CIVIC_MATERIALS_STANDARDS: 'civic_materials_standards',
    AI_COMMAND_ASSIST: 'ai_command_assist',
    SEMICONDUCTOR_FABRICATION: 'semiconductor_fabrication',
    CYBER_DEFENSE_MESH: 'cyber_defense_mesh',
    DRONE_COORDINATION: 'drone_coordination',
    PRECISION_FIRES: 'precision_fires',
    INTEGRATED_AIR_DEFENSE: 'integrated_air_defense',
    STRATEGIC_DETERRENCE_PROTOCOL: 'strategic_deterrence_protocol',
    CRISIS_DIPLOMACY: 'crisis_diplomacy',
});

export const TECHNOLOGY_PROFILES = Object.freeze({
    [TECHNOLOGY_IDS.MODULAR_CITY_SERVICES]: Object.freeze({
        id: TECHNOLOGY_IDS.MODULAR_CITY_SERVICES,
        domain: TECHNOLOGY_DOMAINS.CIVILIAN_CITY,
        tier: 1,
        nameKey: 'technology.modular_city_services.name',
        descriptionKey: 'technology.modular_city_services.description',
        cost: 85,
        prerequisites: [],
        unlocks: ['settlement_job_efficiency'],
        modifiers: {
            civilianStability: 0.08,
            foodProduction: 0.12,
            medicineProduction: 0.14,
            medicineDemand: -0.12,
        },
        risks: [],
        aiTags: ['stability', 'city', 'shortage_response'],
    }),
    [TECHNOLOGY_IDS.SMART_GRID]: Object.freeze({
        id: TECHNOLOGY_IDS.SMART_GRID,
        domain: TECHNOLOGY_DOMAINS.INDUSTRY_LOGISTICS,
        tier: 1,
        nameKey: 'technology.smart_grid.name',
        descriptionKey: 'technology.smart_grid.description',
        cost: 95,
        prerequisites: [],
        unlocks: ['power_priority'],
        modifiers: {
            powerProduction: 0.18,
            materialsProduction: 0.08,
        },
        risks: ['cyber_grid_dependency'],
        aiTags: ['power', 'industry', 'data_center'],
    }),
    [TECHNOLOGY_IDS.AUTOMATED_LOGISTICS]: Object.freeze({
        id: TECHNOLOGY_IDS.AUTOMATED_LOGISTICS,
        domain: TECHNOLOGY_DOMAINS.INDUSTRY_LOGISTICS,
        tier: 2,
        nameKey: 'technology.automated_logistics.name',
        descriptionKey: 'technology.automated_logistics.description',
        cost: 145,
        prerequisites: [TECHNOLOGY_IDS.SMART_GRID],
        unlocks: ['logistics_priority', 'extra_operation_slot'],
        modifiers: {
            fuelProduction: 0.14,
            fuelDemand: -0.15,
            missionLogistics: 0.16,
        },
        risks: [],
        aiTags: ['logistics', 'fuel', 'mission_efficiency'],
    }),
    [TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS]: Object.freeze({
        id: TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS,
        domain: TECHNOLOGY_DOMAINS.INDUSTRY_LOGISTICS,
        tier: 1,
        nameKey: 'technology.civic_materials_standards.name',
        descriptionKey: 'technology.civic_materials_standards.description',
        cost: 82,
        prerequisites: [],
        unlocks: ['civil_materials_facility'],
        modifiers: { materialsProduction: 0.04 },
        risks: [],
        aiTags: ['materials', 'industry'],
    }),
    [TECHNOLOGY_IDS.AI_COMMAND_ASSIST]: Object.freeze({
        id: TECHNOLOGY_IDS.AI_COMMAND_ASSIST,
        domain: TECHNOLOGY_DOMAINS.COMPUTE_AI,
        tier: 1,
        nameKey: 'technology.ai_command_assist.name',
        descriptionKey: 'technology.ai_command_assist.description',
        cost: 110,
        prerequisites: [],
        unlocks: ['local_planner_bonus', 'extra_action_point_cap'],
        modifiers: {
            researchOutput: 0.15,
            commandThroughput: 2,
        },
        risks: ['automation_overreach'],
        aiTags: ['ai', 'compute', 'planning'],
    }),
    [TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION]: Object.freeze({
        id: TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION,
        domain: TECHNOLOGY_DOMAINS.COMPUTE_AI,
        tier: 2,
        nameKey: 'technology.semiconductor_fabrication.name',
        descriptionKey: 'technology.semiconductor_fabrication.description',
        cost: 170,
        prerequisites: [TECHNOLOGY_IDS.AI_COMMAND_ASSIST],
        unlocks: ['chip_production_line'],
        modifiers: {
            chipProduction: 0.24,
            computeProduction: 0.18,
        },
        risks: ['supply_chain_target'],
        aiTags: ['chips', 'compute', 'industry'],
    }),
    [TECHNOLOGY_IDS.CYBER_DEFENSE_MESH]: Object.freeze({
        id: TECHNOLOGY_IDS.CYBER_DEFENSE_MESH,
        domain: TECHNOLOGY_DOMAINS.CYBER_EW,
        tier: 1,
        nameKey: 'technology.cyber_defense_mesh.name',
        descriptionKey: 'technology.cyber_defense_mesh.description',
        cost: 100,
        prerequisites: [],
        unlocks: ['cyber_resilience'],
        modifiers: {
            cyberDefense: 0.18,
        },
        risks: [],
        aiTags: ['cyber', 'defense', 'blackout_response'],
    }),
    [TECHNOLOGY_IDS.DRONE_COORDINATION]: Object.freeze({
        id: TECHNOLOGY_IDS.DRONE_COORDINATION,
        domain: TECHNOLOGY_DOMAINS.CONVENTIONAL_MILITARY,
        tier: 1,
        nameKey: 'technology.drone_coordination.name',
        descriptionKey: 'technology.drone_coordination.description',
        cost: 105,
        prerequisites: [],
        unlocks: ['drone_doctrine'],
        modifiers: {
            reconPower: 0.16,
            attackBonus: 0.05,
        },
        risks: ['electronic_warfare_exposure'],
        aiTags: ['recon', 'drone', 'war'],
    }),
    [TECHNOLOGY_IDS.PRECISION_FIRES]: Object.freeze({
        id: TECHNOLOGY_IDS.PRECISION_FIRES,
        domain: TECHNOLOGY_DOMAINS.CONVENTIONAL_MILITARY,
        tier: 2,
        nameKey: 'technology.precision_fires.name',
        descriptionKey: 'technology.precision_fires.description',
        cost: 155,
        prerequisites: [TECHNOLOGY_IDS.DRONE_COORDINATION],
        unlocks: ['fire_mission_bonus'],
        modifiers: {
            attackBonus: 0.12,
            ammunitionEfficiency: 0.18,
        },
        risks: [],
        aiTags: ['attack', 'ammunition', 'frontline'],
    }),
    [TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE]: Object.freeze({
        id: TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE,
        domain: TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS,
        tier: 1,
        nameKey: 'technology.integrated_air_defense.name',
        descriptionKey: 'technology.integrated_air_defense.description',
        cost: 120,
        prerequisites: [],
        unlocks: ['air_defense_network'],
        modifiers: {
            airDefenseCoverage: 0.18,
        },
        risks: ['power_dependency'],
        aiTags: ['defense', 'missile', 'air_defense'],
    }),
    [TECHNOLOGY_IDS.STRATEGIC_DETERRENCE_PROTOCOL]: Object.freeze({
        id: TECHNOLOGY_IDS.STRATEGIC_DETERRENCE_PROTOCOL,
        domain: TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS,
        tier: 2,
        nameKey: 'technology.strategic_deterrence_protocol.name',
        descriptionKey: 'technology.strategic_deterrence_protocol.description',
        cost: 180,
        prerequisites: [TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE],
        unlocks: ['missile_stockpile_management'],
        modifiers: {
            escalationControl: 0.14,
            interceptCoordination: 0.14,
            attackBonus: 0.08,
        },
        risks: ['arms_race_pressure'],
        aiTags: ['missile', 'deterrence', 'escalation'],
    }),
    [TECHNOLOGY_IDS.SMOKE_PROJECTION]: Object.freeze({
        id: TECHNOLOGY_IDS.SMOKE_PROJECTION,
        domain: TECHNOLOGY_DOMAINS.CONVENTIONAL_MILITARY,
        tier: 1, minimumEraIndex: 3,
        nameKey: 'technology.smoke_projection.name', descriptionKey: 'technology.smoke_projection.description',
        cost: 90, prerequisites: [], unlocks: ['map_smoke_item'], modifiers: {}, risks: [], aiTags: [],
    }),
    [TECHNOLOGY_IDS.CRISIS_DIPLOMACY]: Object.freeze({
        id: TECHNOLOGY_IDS.CRISIS_DIPLOMACY,
        domain: TECHNOLOGY_DOMAINS.DIPLOMACY_GOVERNANCE,
        tier: 1,
        nameKey: 'technology.crisis_diplomacy.name',
        descriptionKey: 'technology.crisis_diplomacy.description',
        cost: 90,
        prerequisites: [],
        unlocks: ['war_goal_deescalation'],
        modifiers: {
            diplomacyBuffer: 0.14,
            civilianStability: 0.05,
            commandQueueCap: 2,
        },
        risks: [],
        aiTags: ['diplomacy', 'war_goal', 'deescalation'],
    }),
});

export const CIVILIAN_TECH_IDS = Object.freeze([TECHNOLOGY_IDS.MODULAR_CITY_SERVICES, TECHNOLOGY_IDS.SMART_GRID,
    TECHNOLOGY_IDS.AUTOMATED_LOGISTICS,TECHNOLOGY_IDS.AI_COMMAND_ASSIST,TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION,
    TECHNOLOGY_IDS.CRISIS_DIPLOMACY, TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS]);

export const TECHNOLOGY_PROFILE_VALUES = Object.freeze(Object.values(TECHNOLOGY_PROFILES));

export function listTechnologyProfiles() {
    return TECHNOLOGY_PROFILE_VALUES.map((profile) => ({ ...profile }));
}

export function getTechnologyProfile(technologyId) {
    const profile = TECHNOLOGY_PROFILES[technologyId];
    return profile ? { ...profile } : null;
}

export function isKnownTechnologyId(technologyId) {
    return Boolean(TECHNOLOGY_PROFILES[technologyId]);
}
