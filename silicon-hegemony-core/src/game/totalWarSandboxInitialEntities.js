import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    CIVILIAN_AGENT_ROLES,
    createCivilianAgent,
    createEmptyTotalWarSandboxState,
    createOccupationState,
    createSettlement,
    createWorldEntity,
    indexCivilianAgents,
    indexSettlements,
    indexWorldEntities,
} from './totalWarSandboxSchema.js';
import { divideAmmunitionBudget, RESOURCE_TYPES } from './economyResourceCatalog.js';
import { getFactionEraIndex } from './eras/eraIndex.js';

const MAX_ENTITIES_PER_TERRITORY = 18;
const POPULATION_PER_HOUSE_ENTITY = 450000;
const POPULATION_PER_AGENT = 180000;
const SOLDIERS_PER_UNIT_ENTITY = 8000;
const ENTITY_LOCAL_POSITIONS = Object.freeze([
    [0.28, 0.32],
    [0.50, 0.30],
    [0.72, 0.34],
    [0.34, 0.52],
    [0.58, 0.52],
    [0.78, 0.56],
    [0.26, 0.72],
    [0.48, 0.74],
    [0.70, 0.74],
    [0.40, 0.42],
    [0.62, 0.42],
    [0.86, 0.42],
    [0.16, 0.48],
    [0.20, 0.64],
    [0.84, 0.68],
    [0.40, 0.86],
    [0.58, 0.86],
    [0.74, 0.86],
]);

export function buildInitialTotalWarSandboxState(territories = {}, factions = {}) {
    const sandbox = createEmptyTotalWarSandboxState();
    const entities = Object.values(territories || {})
        .flatMap((territory) => buildInitialTerritoryEntities(territory));
    const settlements = Object.values(territories || {})
        .map((territory) => buildInitialSettlement(territory, getFactionEraIndex(factions[territory?.owner], 3)))
        .filter(Boolean);
    const agents = Object.values(territories || {})
        .flatMap((territory) => buildInitialCivilianAgents(territory));

    sandbox.entities = indexWorldEntities(entities);
    sandbox.settlements = indexSettlements(settlements);
    sandbox.agents = indexCivilianAgents(agents);
    sandbox.occupation.byTerritoryId = Object.values(territories || {}).reduce((acc, territory) => {
        if (territory?.id) {
            acc[territory.id] = createOccupationState({
                territoryId: territory.id,
                controllerFactionId: territory.owner ?? null,
                status: territory.owner ? 'controlled' : 'neutral',
                progressByFactionId: territory.owner ? { [territory.owner]: 1 } : {},
            });
        }
        return acc;
    }, {});

    return sandbox;
}

export function buildInitialSettlement(territory = {}, eraIndex = 3) {
    if (!territory?.id || !territory.owner) {
        return null;
    }

    const population = Math.max(0, Number(territory.population) || 0);
    const housingCapacity = Math.max(population, Math.ceil(population / POPULATION_PER_HOUSE_ENTITY) * POPULATION_PER_HOUSE_ENTITY);

    return createSettlement({
        id: buildInitialSettlementId(territory.id),
        factionId: territory.owner,
        territoryId: territory.id,
        name: `${territory.name || territory.id} Settlement`,
        population,
        housingCapacity,
        storage: {
            [RESOURCE_TYPES.FOOD]: Math.max(40, Math.round(population / 50000)),
            [RESOURCE_TYPES.GRAIN]: Math.max(40, Math.round(population / 50000)),
            [RESOURCE_TYPES.POWER]: Math.max(55, 24 + Number(territory.civilian_factories || 0) * 8 + Number(territory.server_node_level || 0) * 10),
            [RESOURCE_TYPES.FUEL]: Math.max(46, Number(territory.factories || 0) * 12 + Number(territory.supply_depots || 0) * 8),
            [RESOURCE_TYPES.METAL]: Math.max(24, 18 + Number(territory.factories || 0) * 12 + (territory.is_capital ? 28 : 0)),
            [RESOURCE_TYPES.WOOD]: territory.is_capital ? 48 : 22,
            [RESOURCE_TYPES.LOGS]: territory.is_capital ? 28 : 12,
            [RESOURCE_TYPES.ORE]: territory.is_capital ? 36 : 16,
            [RESOURCE_TYPES.STONE]: territory.is_capital ? 32 : 16,
            [RESOURCE_TYPES.CRUDE_OIL]: territory.is_capital ? 24 : 8,
            [RESOURCE_TYPES.COAL]: territory.is_capital ? 28 : 12,
            [RESOURCE_TYPES.MASONRY]: territory.is_capital ? 28 : 12,
            [RESOURCE_TYPES.MACHINE_PARTS]: territory.is_capital ? 20 : 6,
            [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: territory.is_capital ? 24 : 8,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: Math.max(35, Number(territory.civilian_factories || 0) * 18 + 35),
            ...divideAmmunitionBudget(Math.max(64, Number(territory.factories || 0) * 14 + (territory.is_capital ? 20 : 0)), eraIndex, 0),
            [RESOURCE_TYPES.MEDICINE]: Math.max(15, Math.round(population / 180000)),
            [RESOURCE_TYPES.CHIPS]: Math.max(8, Number(territory.server_node_level || 0) * 8 + (territory.is_capital ? 12 : 0)),
            [RESOURCE_TYPES.COMPUTE]: Math.max(15, Number(territory.server_node_level || 0) * 18 + (territory.is_capital ? 20 : 0)),
        },
        industry: {
            civilian: Number(territory.civilian_factories || 0),
            military: Number(territory.factories || 0),
            logistics: Number(territory.supply_depots || 0),
            power: territory.is_capital ? 1 : 0,
            data: Number(territory.server_node_level || 0),
            chip: territory.is_capital && Number(territory.server_node_level || 0) > 0 ? 1 : 0,
        },
        safety: Math.max(35, Math.min(100, 58 + Number(territory.fort_level || 0) * 8)),
        expansionPressure: Math.max(0, Math.min(100, Math.round(population / Math.max(1, housingCapacity) * 100) - 75)),
        jobCapacity: territory.is_capital ? 3 : 2,
    });
}

export function buildInitialCivilianAgents(territory = {}) {
    if (!territory?.id || !territory.owner) {
        return [];
    }

    const population = Math.max(0, Number(territory.population) || 0);
    const workerCount = clampInteger(Math.ceil(population / POPULATION_PER_AGENT), 1, territory.is_capital ? 6 : 4);
    const rolePlans = [
        CIVILIAN_AGENT_ROLES.WORKER,
        ...(territory.civilian_factories || territory.factories ? [CIVILIAN_AGENT_ROLES.ENGINEER] : []),
        ...(territory.supply_depots ? [CIVILIAN_AGENT_ROLES.LOGISTICIAN] : []),
        ...(territory.fort_level || territory.is_capital ? [CIVILIAN_AGENT_ROLES.GUARD] : []),
    ];

    return Array.from({ length: workerCount }, (_, index) => {
        const role = rolePlans[index % rolePlans.length] || CIVILIAN_AGENT_ROLES.WORKER;
        return createCivilianAgent({
            id: buildInitialAgentId(territory.id, index),
            factionId: territory.owner,
            territoryId: territory.id,
            settlementId: buildInitialSettlementId(territory.id),
            role,
            needs: {
                food: 82,
                housing: 86,
                safety: Math.max(45, Math.min(100, 60 + Number(territory.fort_level || 0) * 6)),
                rest: 78,
            },
            productivity: role === CIVILIAN_AGENT_ROLES.WORKER ? 1 : 1.15,
        });
    });
}

export function buildInitialTerritoryEntities(territory = {}) {
    if (!territory?.id) {
        return [];
    }

    const entityPlans = [
        ...buildPopulationEntityPlans(territory),
        ...buildMilitaryEntityPlans(territory),
        ...buildInfrastructureEntityPlans(territory),
    ];

    return entityPlans
        .slice(0, MAX_ENTITIES_PER_TERRITORY)
        .map((plan, index) => {
            const [localX, localY] = ENTITY_LOCAL_POSITIONS[index % ENTITY_LOCAL_POSITIONS.length];
            return createWorldEntity({
                id: buildInitialEntityId(territory.id, plan.type, index),
                type: plan.type,
                factionId: territory.owner ?? null,
                territoryId: territory.id,
                position: {
                    longitude: territory.longitude,
                    latitude: territory.latitude,
                    localX,
                    localY,
                },
                heading: plan.heading ?? 0,
                metadata: {
                    source: 'initial_generation',
                    role: plan.role,
                    representedCount: plan.representedCount ?? 1,
                },
            });
        });
}

function buildPopulationEntityPlans(territory) {
    const population = Math.max(0, Number(territory.population) || 0);
    const houseCount = clampInteger(Math.ceil(population / POPULATION_PER_HOUSE_ENTITY), 1, 4);

    return createRepeatedPlans(BUILDING_ENTITY_TYPES.HOUSE, houseCount, {
        role: 'population',
        representedCount: Math.max(1, Math.round(population / houseCount)),
    });
}

function buildMilitaryEntityPlans(territory) {
    const regulars = Math.max(0, Number(territory.army?.regulars) || 0);
    const militia = Math.max(0, Number(territory.army?.militia) || 0);
    const plans = [];
    const infantryCount = clampInteger(Math.ceil(regulars / SOLDIERS_PER_UNIT_ENTITY), 0, 6);
    const militiaCount = clampInteger(Math.ceil(militia / SOLDIERS_PER_UNIT_ENTITY), 0, 6);

    plans.push(...createRepeatedPlans(UNIT_ENTITY_TYPES.INFANTRY, infantryCount, {
        role: 'regular_force',
        representedCount: Math.max(1, Math.round(regulars / Math.max(1, infantryCount))),
    }));
    plans.push(...createRepeatedPlans(UNIT_ENTITY_TYPES.MILITIA, militiaCount, {
        role: 'local_militia',
        representedCount: Math.max(1, Math.round(militia / Math.max(1, militiaCount))),
    }));

    if (territory.owner && territory.is_capital) {
        plans.push({ type: UNIT_ENTITY_TYPES.ENGINEER, role: 'capital_engineer', representedCount: 1 });
        plans.push({ type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, role: 'capital_supply', representedCount: 1 });
    }

    if (territory.owner && regulars >= 70000) {
        plans.push({ type: VEHICLE_ENTITY_TYPES.ARMORED_CAR, role: 'rapid_response', representedCount: 1 });
    }

    if (territory.owner && (territory.is_capital || regulars >= 120000 || (territory.factories || 0) >= 2)) {
        plans.push({ type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, role: 'strategic_fire_unit', representedCount: 1 });
    }

    return plans;
}

function buildInfrastructureEntityPlans(territory) {
    const plans = [];

    if (territory.is_capital) {
        plans.push({ type: BUILDING_ENTITY_TYPES.COMMAND_CENTER, role: 'capital_command', representedCount: 1 });
        plans.push({ type: BUILDING_ENTITY_TYPES.BARRACKS, role: 'capital_barracks', representedCount: 1 });
    }

    if (territory.owner && (territory.is_capital || (territory.factories || 0) >= 3)) {
        plans.push({ type: BUILDING_ENTITY_TYPES.MISSILE_SILO, role: 'strategic_deterrence', representedCount: 1 });
    }

    if (territory.owner && (territory.is_capital || (territory.fort_level || 0) >= 2 || (territory.server_node_level || 0) >= 2)) {
        plans.push({ type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE, role: 'air_defense', representedCount: 1 });
    }

    plans.push(...createRepeatedPlans(BUILDING_ENTITY_TYPES.MILITARY_FACTORY, territory.factories || 0, {
        role: 'military_factory',
        representedCount: 1,
    }));
    plans.push(...createRepeatedPlans(BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY, territory.civilian_factories || 0, {
        role: 'civilian_factory',
        representedCount: 1,
    }));
    plans.push(...createRepeatedPlans(BUILDING_ENTITY_TYPES.SUPPLY_DEPOT, territory.supply_depots || 0, {
        role: 'supply_depot',
        representedCount: 1,
    }));
    plans.push(...createRepeatedPlans(BUILDING_ENTITY_TYPES.FORTIFICATION, territory.fort_level || 0, {
        role: 'fortification',
        representedCount: 1,
    }));

    if ((territory.server_node_level || 0) > 0) {
        plans.push({
            type: BUILDING_ENTITY_TYPES.SERVER_NODE,
            role: 'server_node',
            representedCount: territory.server_node_level,
        });
    }

    return plans;
}

function createRepeatedPlans(type, count, defaults = {}) {
    return Array.from({ length: clampInteger(count, 0, MAX_ENTITIES_PER_TERRITORY) }, () => ({
        type,
        ...defaults,
    }));
}

function buildInitialEntityId(territoryId, type, index) {
    return `initial:${sanitizeIdPart(territoryId)}:${type}:${index + 1}`;
}

function buildInitialSettlementId(territoryId) {
    return `settlement:${sanitizeIdPart(territoryId)}`;
}

function buildInitialAgentId(territoryId, index) {
    return `agent:${sanitizeIdPart(territoryId)}:${index + 1}`;
}

function sanitizeIdPart(value) {
    return String(value || 'unknown')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'unknown';
}

function clampInteger(value, min, max) {
    const number = Math.floor(Number(value) || 0);
    return Math.max(min, Math.min(max, number));
}
