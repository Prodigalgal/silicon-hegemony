import { normalizeCargoResourceType } from '../strategicAmmunitionLedger.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    validateCommandIntentShape,
} from '../totalWarSandboxSchema.js';
import { COSTS } from '../constants.js';
import { getAdjacentTerritories, hasSupplyLine } from '../mapUtils.js';
import {
    areFactionsAllied,
    canShareTerritoryAccess,
    getAlliedFactionIds,
    getTerritoryControllerIds,
    hasTerritoryControlShare,
    isTerritoryPartitioned,
} from '../diplomacySystem.js';
import { getStrategicWeaponProfile, selectStrategicWeaponProfileForEntity, STRATEGIC_LAUNCHER_ENTITY_TYPES } from '../strategicWeaponCatalog.js';
import { isStrategicLauncherOperational } from '../strategicLauncherSites.js';
import { isStrategicLauncherReady } from '../strategicCoverage.js';
import { hasOperationalStrategicCrew } from '../battlefield/simulation/strategicEquipmentCrew.js';
import { AIR_FORMATION_ENTITY_TYPES, NAVAL_FORMATION_ENTITY_TYPES, isAirFormation } from '../formations/formationCatalog.js';
import { getFactionEraIndex, isSiteKindUnlockedForEra } from '../eraCatalog.js';
import { resolveBuildingCost } from '../unifiedModifiers.js';
import { MISSION_EVENT_LIMIT, ensureTotalWarSandbox } from './missionState.js';
import {
    AIR_MISSION_MODES,
    NAVAL_MISSION_MODES,
    getActiveTheaterAirControl,
    hasClearSeaRoute,
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    isWithinRawAmphibiousDistance,
    isWithinRawNavalDistance,
    normalizeAirMissionMode,
    normalizeNavalMissionMode,
    supportsAirMission,
    supportsNavalMission,
    territoryHasNavalBaseOrFleet,
} from './airNavalMission.js';

export const COMMAND_TO_MISSION_TYPE = Object.freeze({
    [COMMAND_INTENT_TYPES.BUILD]: MISSION_TYPES.CONSTRUCT_BUILDING,
    [COMMAND_INTENT_TYPES.MUSTER]: MISSION_TYPES.MUSTER_FORCE,
    [COMMAND_INTENT_TYPES.MOVE]: MISSION_TYPES.MOVE_TO_TERRITORY,
    [COMMAND_INTENT_TYPES.ASSAULT]: MISSION_TYPES.ASSAULT_TERRITORY,
    [COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT]: MISSION_TYPES.AMPHIBIOUS_ASSAULT,
    [COMMAND_INTENT_TYPES.AIRBORNE_DROP]: MISSION_TYPES.AIRBORNE_DROP,
    [COMMAND_INTENT_TYPES.AIR_SORTIE]: MISSION_TYPES.AIR_SORTIE,
    [COMMAND_INTENT_TYPES.NAVAL_OP]: MISSION_TYPES.NAVAL_OPERATION,
    [COMMAND_INTENT_TYPES.STRIKE]: MISSION_TYPES.STRATEGIC_STRIKE,
    [COMMAND_INTENT_TYPES.SUPPLY]: MISSION_TYPES.SUPPLY_CONVOY,
    [COMMAND_INTENT_TYPES.RECON]: MISSION_TYPES.RECON,
    [COMMAND_INTENT_TYPES.REPAIR]: MISSION_TYPES.REPAIR_BUILDING,
});

export const BUILDING_TYPE_BY_INTENT = Object.freeze({
    barracks: BUILDING_ENTITY_TYPES.BARRACKS,
    civilian_factory: BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY,
    command_center: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
    fortification: BUILDING_ENTITY_TYPES.FORTIFICATION,
    house: BUILDING_ENTITY_TYPES.HOUSE,
    military_factory: BUILDING_ENTITY_TYPES.MILITARY_FACTORY,
    missile_silo: BUILDING_ENTITY_TYPES.MISSILE_SILO,
    server_node: BUILDING_ENTITY_TYPES.SERVER_NODE,
    supply_depot: BUILDING_ENTITY_TYPES.SUPPLY_DEPOT,
    air_defense_site: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    airbase: BUILDING_ENTITY_TYPES.AIRBASE,
    naval_base: BUILDING_ENTITY_TYPES.NAVAL_BASE,
});

const BUILDING_COST_BY_TYPE = Object.freeze({
    [BUILDING_ENTITY_TYPES.BARRACKS]: 280,
    [BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY]: COSTS.BUILD_CIVILIAN_FACTORY,
    [BUILDING_ENTITY_TYPES.COMMAND_CENTER]: 450,
    [BUILDING_ENTITY_TYPES.FORTIFICATION]: COSTS.BUILD_FORTIFICATION,
    [BUILDING_ENTITY_TYPES.HOUSE]: 180,
    [BUILDING_ENTITY_TYPES.MILITARY_FACTORY]: COSTS.BUILD_FACTORY,
    [BUILDING_ENTITY_TYPES.MISSILE_SILO]: 600,
    [BUILDING_ENTITY_TYPES.SERVER_NODE]: 350,
    [BUILDING_ENTITY_TYPES.SUPPLY_DEPOT]: COSTS.BUILD_SUPPLY_DEPOT,
    [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE]: 320,
    [BUILDING_ENTITY_TYPES.AIRBASE]: COSTS.BUILD_AIRBASE,
    [BUILDING_ENTITY_TYPES.NAVAL_BASE]: COSTS.BUILD_NAVAL_BASE,
});

const AIR_AND_NAVAL_TYPES = [...AIR_FORMATION_ENTITY_TYPES, ...NAVAL_FORMATION_ENTITY_TYPES];
const GROUND_EXCLUDE_AIR_NAVAL = [VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, ...AIR_AND_NAVAL_TYPES];

const REQUIRED_ASSIGNMENT_BY_MISSION_TYPE = Object.freeze({
    [MISSION_TYPES.CONSTRUCT_BUILDING]: { categories: [ENTITY_CATEGORIES.UNIT], preferredTypes: [UNIT_ENTITY_TYPES.ENGINEER, UNIT_ENTITY_TYPES.INFANTRY], count: 1 },
    [MISSION_TYPES.ASSAULT_TERRITORY]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], preferredTypes: [VEHICLE_ENTITY_TYPES.TANK, VEHICLE_ENTITY_TYPES.ARMORED_CAR, UNIT_ENTITY_TYPES.INFANTRY, UNIT_ENTITY_TYPES.MILITIA], excludeTypes: GROUND_EXCLUDE_AIR_NAVAL, count: 1 },
    [MISSION_TYPES.AMPHIBIOUS_ASSAULT]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], preferredTypes: [UNIT_ENTITY_TYPES.INFANTRY, VEHICLE_ENTITY_TYPES.TANK, VEHICLE_ENTITY_TYPES.ARMORED_CAR, UNIT_ENTITY_TYPES.MILITIA], excludeTypes: GROUND_EXCLUDE_AIR_NAVAL, count: 1 },
    [MISSION_TYPES.AIRBORNE_DROP]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], preferredTypes: [UNIT_ENTITY_TYPES.INFANTRY, UNIT_ENTITY_TYPES.RECON, VEHICLE_ENTITY_TYPES.ARMORED_CAR, UNIT_ENTITY_TYPES.MILITIA], excludeTypes: GROUND_EXCLUDE_AIR_NAVAL, count: 1 },
    [MISSION_TYPES.AIR_SORTIE]: { categories: [ENTITY_CATEGORIES.VEHICLE], preferredTypes: AIR_FORMATION_ENTITY_TYPES, restrictToPreferred: true, count: 1 },
    [MISSION_TYPES.NAVAL_OPERATION]: { categories: [ENTITY_CATEGORIES.VEHICLE], preferredTypes: NAVAL_FORMATION_ENTITY_TYPES, restrictToPreferred: true, count: 1 },
    [MISSION_TYPES.STRATEGIC_STRIKE]: { categories: [ENTITY_CATEGORIES.VEHICLE, ENTITY_CATEGORIES.BUILDING], preferredTypes: [BUILDING_ENTITY_TYPES.MISSILE_SILO, ...STRATEGIC_LAUNCHER_ENTITY_TYPES.filter((type) => type !== BUILDING_ENTITY_TYPES.MISSILE_SILO)], restrictToPreferred: true, count: 1 },
    [MISSION_TYPES.MOVE_TO_TERRITORY]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], excludeTypes: AIR_AND_NAVAL_TYPES, count: 1 },
    [MISSION_TYPES.MUSTER_FORCE]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], count: 1 },
    [MISSION_TYPES.PATROL]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], count: 1 },
    [MISSION_TYPES.RECON]: { categories: [ENTITY_CATEGORIES.UNIT, ENTITY_CATEGORIES.VEHICLE], preferredTypes: [UNIT_ENTITY_TYPES.RECON, VEHICLE_ENTITY_TYPES.DRONE, UNIT_ENTITY_TYPES.INFANTRY], excludeTypes: NAVAL_FORMATION_ENTITY_TYPES, count: 1 },
    [MISSION_TYPES.REPAIR_BUILDING]: { categories: [ENTITY_CATEGORIES.UNIT], preferredTypes: [UNIT_ENTITY_TYPES.ENGINEER], count: 1 },
    [MISSION_TYPES.SUPPLY_CONVOY]: { categories: [ENTITY_CATEGORIES.VEHICLE, ENTITY_CATEGORIES.UNIT], preferredTypes: [VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, UNIT_ENTITY_TYPES.INFANTRY], excludeTypes: AIR_AND_NAVAL_TYPES, count: 1 },
});

export function validateCommandIntent(state, intent) {
    const shape = validateCommandIntentShape(intent);
    const errors = [...shape.errors];
    const faction = state.factions?.[intent.factionId];
    const missionType = COMMAND_TO_MISSION_TYPE[intent.type] ?? intent.missionType;
    const targetTerritoryId = resolveTargetTerritoryId(intent);
    const sourceTerritoryIds = resolveSourceTerritoryIds(intent);
    const adjacencyById = state?.campaignMap?.adjacencyById || null;
    const getLandNeighbors = (tid) => (adjacencyById ? (adjacencyById[tid] || []) : getAdjacentTerritories(tid));

    if (missionType === MISSION_TYPES.SUPPLY_CONVOY && !normalizeCargoResourceType(intent.resourceType ?? intent.resource_type)) {
        errors.push('supply convoy requires an explicit catalog resource');
    }
    if (!faction) {
        errors.push('intent.factionId does not exist');
    }
    if (!missionType) {
        errors.push('intent.type cannot be mapped to a mission type');
    }
    if (targetTerritoryId && !state.territories?.[targetTerritoryId]) {
        errors.push('intent target territory does not exist');
    }
    if ([
        MISSION_TYPES.MOVE_TO_TERRITORY,
        MISSION_TYPES.SUPPLY_CONVOY,
        MISSION_TYPES.RECON,
        MISSION_TYPES.ASSAULT_TERRITORY,
        MISSION_TYPES.AMPHIBIOUS_ASSAULT,
        MISSION_TYPES.AIRBORNE_DROP,
        MISSION_TYPES.AIR_SORTIE,
        MISSION_TYPES.NAVAL_OPERATION,
        MISSION_TYPES.STRATEGIC_STRIKE,
    ].includes(missionType) && !targetTerritoryId) {
        errors.push('intent target territory is required for mission');
    }
    if ([
        MISSION_TYPES.MOVE_TO_TERRITORY,
        MISSION_TYPES.SUPPLY_CONVOY,
        MISSION_TYPES.CONSTRUCT_BUILDING,
        MISSION_TYPES.ASSAULT_TERRITORY,
        MISSION_TYPES.AMPHIBIOUS_ASSAULT,
        MISSION_TYPES.AIRBORNE_DROP,
        MISSION_TYPES.AIR_SORTIE,
        MISSION_TYPES.NAVAL_OPERATION,
        MISSION_TYPES.STRATEGIC_STRIKE,
    ].includes(missionType) && sourceTerritoryIds.length === 0) {
        errors.push('intent source territory is required for mission');
    }
    const alliedIds = getAlliedFactionIds(state, intent.factionId);
    const canOperateFromTerritory = (tid) => {
        const t = state.territories?.[tid];
        if (!t) return false;
        if (hasTerritoryControlShare(t, intent.factionId)) return true;
        // 军事同盟领土允许借道、派兵协防、运输补给及从盟友前线联合出击
        if (canShareTerritoryAccess(state, intent.factionId, t)) {
            return (
                missionType === MISSION_TYPES.MOVE_TO_TERRITORY
                || missionType === MISSION_TYPES.SUPPLY_CONVOY
                || missionType === MISSION_TYPES.ASSAULT_TERRITORY
                || missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT
                || missionType === MISSION_TYPES.AIRBORNE_DROP
                || missionType === MISSION_TYPES.RECON
            );
        }
        return false;
    };
    sourceTerritoryIds.forEach((territoryId) => {
        const territory = state.territories?.[territoryId];
        if (!territory) {
            errors.push(`source territory does not exist: ${territoryId}`);
        } else if (!canOperateFromTerritory(territoryId)) {
            // 突围豁免：若该势力尚有待命机动部队意外滞留在他国地块中，允许签发 MOVE 撤回至己方或同盟相邻领土，避免彻底锁死
            const hasStrandedIdleUnit = missionType === MISSION_TYPES.MOVE_TO_TERRITORY
                && targetTerritoryId
                && canShareTerritoryAccess(state, intent.factionId, state.territories?.[targetTerritoryId])
                && getLandNeighbors(territoryId).includes(targetTerritoryId)
                && (state.totalWarSandbox?.entities?.byTerritoryId?.[territoryId] || []).some((eid) => {
                    const e = state.totalWarSandbox?.entities?.byId?.[eid];
                    return (
                        e
                        && e.factionId === intent.factionId
                        && e.state === ENTITY_STATES.IDLE
                        && !e.missionId
                        && (e.category === ENTITY_CATEGORIES.UNIT || e.category === ENTITY_CATEGORIES.VEHICLE)
                    );
                });
            if (!hasStrandedIdleUnit) {
                errors.push(`source territory is not controlled by faction: ${territoryId}`);
            }
        }
    });
    if ((missionType === MISSION_TYPES.MOVE_TO_TERRITORY || missionType === MISSION_TYPES.SUPPLY_CONVOY) && targetTerritoryId) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (targetTerritory && !canShareTerritoryAccess(state, intent.factionId, targetTerritory)) {
            errors.push(`${missionType === MISSION_TYPES.SUPPLY_CONVOY ? 'supply' : 'move'} target is not controlled by faction: ${targetTerritoryId}`);
        } else if (targetTerritory && canShareTerritoryAccess(state, intent.factionId, targetTerritory) && sourceTerritoryIds.length > 0) {
            const hasContiguousLandRoute = sourceTerritoryIds.some((sourceId) => {
                const srcTerritory = state.territories?.[sourceId];
                if (!srcTerritory) return false;
                if (!canShareTerritoryAccess(state, intent.factionId, srcTerritory)) {
                    return getLandNeighbors(sourceId).includes(targetTerritoryId);
                }
                return hasSupplyLine(sourceId, targetTerritoryId, intent.factionId, state.territories, adjacencyById, {
                    alliedFactionIds: alliedIds,
                });
            });
            if (!hasContiguousLandRoute) {
                errors.push(`${missionType === MISSION_TYPES.SUPPLY_CONVOY ? 'supply' : 'move'} target must be connected by a contiguous land route`);
            }
        }
    }
    if (missionType === MISSION_TYPES.ASSAULT_TERRITORY && targetTerritoryId) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        const partitioned = isTerritoryPartitioned(targetTerritory);
        const otherControllers = partitioned
            ? getTerritoryControllerIds(targetTerritory).filter((cid) => cid !== intent.factionId)
            : (targetTerritory?.owner && targetTerritory.owner !== intent.factionId ? [targetTerritory.owner] : []);
        if (targetTerritory?.owner === intent.factionId && !partitioned) {
            errors.push('assault target is already controlled by faction');
        } else if (otherControllers.length > 0 && otherControllers.every((cid) => areFactionsAllied(state, intent.factionId, cid))) {
            errors.push('cannot assault allied territory; dissolve alliance or declare war first');
        }
        const hasAdjacentSource = sourceTerritoryIds.some((territoryId) => getLandNeighbors(territoryId).includes(targetTerritoryId));
        if (sourceTerritoryIds.length > 0 && !hasAdjacentSource) {
            errors.push('assault target must be adjacent to at least one source territory');
        }
    }
    if (missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT && targetTerritoryId) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (targetTerritory?.owner === intent.factionId) {
            errors.push('amphibious assault target is already controlled by faction');
        }
        if (!isTerritoryCoastal(state, targetTerritoryId)) {
            errors.push('amphibious assault target must be coastal territory');
        }
        const qualifyingSources = sourceTerritoryIds.filter((tid) => territoryHasNavalBaseOrFleet(state, intent.factionId, tid));
        if (sourceTerritoryIds.length > 0 && qualifyingSources.length === 0) {
            errors.push('amphibious assault requires a coastal naval base or stationed naval fleet at source');
        } else if (qualifyingSources.length > 0 && !qualifyingSources.some((tid) => isWithinAmphibiousRange(state, tid, targetTerritoryId))) {
            const allLandAdjacent = qualifyingSources.every((tid) => getLandNeighbors(tid).includes(targetTerritoryId));
            const withinRawDist = qualifyingSources.some((tid) => isWithinRawAmphibiousDistance(state, tid, targetTerritoryId));
            if (allLandAdjacent) {
                errors.push('amphibious assault target is land-adjacent; use land assault');
            } else if (withinRawDist && !qualifyingSources.some((tid) => hasClearSeaRoute(state, tid, targetTerritoryId, { requireWaterCrossing: true }))) {
                errors.push('amphibious assault route cannot cross intervening land');
            } else {
                errors.push('amphibious assault target is out of amphibious range');
            }
        }
    }
    if (missionType === MISSION_TYPES.AIRBORNE_DROP && targetTerritoryId) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (targetTerritory?.owner === intent.factionId) {
            errors.push('airborne drop target is already controlled by faction');
        }
        const hasAirLaunchpad = sourceTerritoryIds.some((tid) => {
            const t = state.territories?.[tid];
            if (!t || t.owner !== intent.factionId) return false;
            if ((t.airbases ?? t.facilities?.airbase ?? 0) > 0) return true;
            return (state.totalWarSandbox?.entities?.byTerritoryId?.[tid] || []).some((eid) => {
                const e = state.totalWarSandbox?.entities?.byId?.[eid];
                return e && e.factionId === intent.factionId && e.state !== ENTITY_STATES.DEAD && isAirFormation(e);
            });
        });
        if (sourceTerritoryIds.length > 0 && !hasAirLaunchpad) {
            errors.push('airborne drop requires an airbase or stationed air wing at source');
        } else if (sourceTerritoryIds.length > 0 && !sourceTerritoryIds.some((tid) => isWithinAirRange(state, tid, targetTerritoryId))) {
            errors.push('airborne drop target is out of air range');
        }
        const airCtrl = getActiveTheaterAirControl(state, targetTerritoryId);
        if (airCtrl && airCtrl.factionId && airCtrl.factionId !== intent.factionId && airCtrl.mission === AIR_MISSION_MODES.AIR_SUPERIORITY) {
            errors.push('airborne drop blocked by hostile air superiority over target');
        }
    }
    if (missionType === MISSION_TYPES.AIR_SORTIE && targetTerritoryId) {
        if (intent.airMission !== undefined && intent.airMission !== null && !normalizeAirMissionMode(intent.airMission)) {
            errors.push('intent.airMission is unsupported');
        }
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (normalizeAirMissionMode(intent.airMission) === AIR_MISSION_MODES.STRATEGIC_BOMBING && targetTerritory?.owner === intent.factionId) {
            errors.push('strategic bombing target cannot be owned territory');
        }
        if (normalizeAirMissionMode(intent.airMission) === AIR_MISSION_MODES.TRANSFER) {
            if (!state.pixelSandboxEnabled || !state.campaignMap || !intent.airStationId || targetTerritory?.owner !== intent.factionId) {
                errors.push('舰载机转场需要选择本方领地内的航母或机场。');
            }
        } else if (sourceTerritoryIds.length > 0 && !sourceTerritoryIds.some((tid) => isWithinAirRange(state, tid, targetTerritoryId)
            || state.totalWarSandbox?.entities?.byTerritoryId?.[tid]?.some((id) => {
                const unit = state.totalWarSandbox.entities.byId[id];
                return unit?.spatial?.carrierId && unit.factionId === intent.factionId && isWithinAirRange(state, tid, targetTerritoryId, unit);
            }))) {
            errors.push('air sortie target is out of air range');
        }
    }
    if (missionType === MISSION_TYPES.NAVAL_OPERATION && targetTerritoryId) {
        if (intent.navalMission !== undefined && intent.navalMission !== null && !normalizeNavalMissionMode(intent.navalMission)) {
            errors.push('intent.navalMission is unsupported');
        }
        const navalMode = normalizeNavalMissionMode(intent.navalMission);
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (
            (navalMode === NAVAL_MISSION_MODES.BLOCKADE || navalMode === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT)
            && targetTerritory?.owner === intent.factionId
        ) {
            errors.push('hostile naval operation target is already controlled by faction');
        }
        if (!isTerritoryCoastal(state, targetTerritoryId)) {
            errors.push('naval operation target must be coastal territory');
        }
        const coastalSources = sourceTerritoryIds.filter((tid) => isTerritoryCoastal(state, tid));
        if (sourceTerritoryIds.length > 0 && coastalSources.length === 0) {
            errors.push('naval operation source must be coastal territory');
        } else if (coastalSources.length > 0 && !coastalSources.some((tid) => isWithinNavalRange(state, tid, targetTerritoryId))) {
            const withinRawDist = coastalSources.some((tid) => isWithinRawNavalDistance(state, tid, targetTerritoryId));
            if (withinRawDist && !coastalSources.some((tid) => hasClearSeaRoute(state, tid, targetTerritoryId, { requireWaterCrossing: false }))) {
                errors.push('naval operation route cannot cross intervening land');
            } else {
                errors.push('naval operation target is out of naval range');
            }
        }
    }
    if (missionType === MISSION_TYPES.STRATEGIC_STRIKE && targetTerritoryId) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        if (targetTerritory?.owner === intent.factionId) {
            errors.push('strategic strike target is already controlled by faction');
        }
        if (intent.weaponType && !getStrategicWeaponProfile(intent.weaponType)) {
            errors.push('intent.weaponType is unsupported');
        }
    }
    if (intent.type === COMMAND_INTENT_TYPES.BUILD) {
        const buildingType = normalizeBuildingType(intent.buildingType);
        if (!BUILDING_TYPE_BY_INTENT[buildingType]) {
            errors.push('intent.buildingType is unsupported');
        }
        if (BUILDING_TYPE_BY_INTENT[buildingType] === BUILDING_ENTITY_TYPES.NAVAL_BASE && targetTerritoryId && !isTerritoryCoastal(state, targetTerritoryId)) {
            errors.push('naval base can only be built on coastal territory');
        }
        if (buildingType === BUILDING_ENTITY_TYPES.MISSILE_SILO) {
            if (!isSiteKindUnlockedForEra(buildingType, getFactionEraIndex(faction))) {
                errors.push('导弹发射井需达到硅基时代。');
            }
            if (state.pixelSandboxEnabled) {
                errors.push('请在地图上选择导弹发射井的施工位置。');
            }
        }
        const baseCost = BUILDING_COST_BY_TYPE[BUILDING_TYPE_BY_INTENT[buildingType]] ?? 0;
        const cost = resolveBuildingCost(faction, baseCost, state);
        if ((faction?.money ?? 0) < cost) {
            errors.push(`insufficient money for building: ${cost}`);
        }
    }

    return [...new Set(errors)];
}

export function resolveSourceTerritoryIds(intent) {
    const sourceTerritories = Array.isArray(intent.sourceTerritories) ? intent.sourceTerritories : [];
    if (intent.territoryId) {
        return [intent.territoryId];
    }
    return [...new Set(sourceTerritories.filter((territoryId) => typeof territoryId === 'string' && territoryId.trim()))];
}

export function resolveTargetTerritoryId(intent) {
    return intent.targetTerritory || intent.territoryId || null;
}

export function normalizeBuildingType(buildingType) {
    return String(buildingType || '').trim().toLowerCase();
}

export function normalizeWeaponType(weaponType) {
    const normalized = String(weaponType || '').trim().toLowerCase();
    return getStrategicWeaponProfile(normalized)?.id ?? null;
}

export function normalizeInterceptionPolicy(value) {
    return value === 'force_intercept' || value === 'force_impact' ? value : null;
}

export function normalizeStrategicSalvoSize(value) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue)
        ? Math.max(1, Math.min(8, Math.floor(numericValue)))
        : 1;
}

export function getMissionEntityEligibility(state, intent, missionType, targetTerritoryId) {
    if (missionType === MISSION_TYPES.AIR_SORTIE) {
        const mode = normalizeAirMissionMode(intent.airMission);
        return (entity) => supportsAirMission(entity, mode) && hasOperationalStrategicCrew(state, entity)
            && (mode === AIR_MISSION_MODES.TRANSFER || isWithinAirRange(state, entity.territoryId, targetTerritoryId, entity));
    }
    if (missionType === MISSION_TYPES.NAVAL_OPERATION) {
        const mode = normalizeNavalMissionMode(intent.navalMission);
        return (entity) => supportsNavalMission(entity, mode) && hasOperationalStrategicCrew(state, entity)
            && isWithinNavalRange(state, entity.territoryId, targetTerritoryId);
    }
    if (missionType === MISSION_TYPES.STRATEGIC_STRIKE) {
        const weaponType = normalizeWeaponType(intent.weaponType);
        return (entity) => isStrategicLauncherOperational(state, entity) && isStrategicLauncherReady(entity) && hasOperationalStrategicCrew(state, entity)
            && Boolean(selectStrategicWeaponProfileForEntity(entity, weaponType));
    }
    return null;
}

export function selectAssignableEntities(sandbox, factionId, sourceTerritoryIds, missionType, entityPolicy = {}, isEligible = null) {
    const requirement = REQUIRED_ASSIGNMENT_BY_MISSION_TYPE[missionType];
    if (!requirement) {
        return [];
    }

    const sourceSet = new Set(sourceTerritoryIds);
    const preferredTypeSet = new Set(requirement.preferredTypes || []);
    const preferredRank = new Map((requirement.preferredTypes || []).map((type, index) => [type, index]));
    const excludeTypeSet = new Set(requirement.excludeTypes || []);
    const categorySet = new Set(requirement.categories || []);
    const restrictToPreferred = Boolean(requirement.restrictToPreferred && preferredTypeSet.size > 0);
    const requestedCount = Math.max(1, Number(entityPolicy.count) || requirement.count || 1);
    const explicitIds = isEligible && Array.isArray(entityPolicy.entityIds) && entityPolicy.entityIds.length > 0
        ? new Set(entityPolicy.entityIds)
        : null;
    const candidates = Object.values(sandbox.entities?.byId || {})
        .filter((entity) => entity?.factionId === factionId)
        .filter((entity) => sourceSet.size === 0 || sourceSet.has(entity.territoryId))
        .filter((entity) => entity.state === ENTITY_STATES.IDLE && !entity.missionId)
        .filter((entity) => !excludeTypeSet.has(entity.type))
        .filter((entity) => !restrictToPreferred || preferredTypeSet.has(entity.type))
        .filter((entity) => categorySet.size === 0 || categorySet.has(entity.category))
        .filter((entity) => (!explicitIds || explicitIds.has(entity.id)) && (!isEligible || isEligible(entity)))
        .sort((left, right) => {
            const leftPreferred = preferredTypeSet.has(left.type) ? 0 : 1;
            const rightPreferred = preferredTypeSet.has(right.type) ? 0 : 1;
            const leftRank = preferredRank.get(left.type) ?? Number.MAX_SAFE_INTEGER;
            const rightRank = preferredRank.get(right.type) ?? Number.MAX_SAFE_INTEGER;
            return leftPreferred - rightPreferred || leftRank - rightRank || left.id.localeCompare(right.id);
        });

    return candidates.slice(0, requestedCount).map((entity) => entity.id);
}

export function validateAssignment(missionType, assignedEntityIds) {
    const requirement = REQUIRED_ASSIGNMENT_BY_MISSION_TYPE[missionType];
    if (!requirement) {
        return null;
    }

    const requiredCount = requirement.count || 1;
    return assignedEntityIds.length >= requiredCount
        ? null
        : `not enough assignable entities for mission: ${missionType}`;
}

export function reserveMissionCost(state, intent) {
    if (intent.type !== COMMAND_INTENT_TYPES.BUILD) {
        return;
    }

    const faction = state.factions?.[intent.factionId];
    const buildingType = BUILDING_TYPE_BY_INTENT[normalizeBuildingType(intent.buildingType)];
    const baseCost = BUILDING_COST_BY_TYPE[buildingType] ?? 0;
    const cost = resolveBuildingCost(faction, baseCost, state);
    if (cost > 0 && faction) {
        faction.money -= cost;
    }
}

export function recordCommandIntent(state, intent, result, options) {
    const sandbox = state.totalWarSandbox;
    sandbox.commandIntents.recent = [
        {
            ...intent,
            accepted: true,
            missionId: result.missionId,
            status: result.status,
            submittedAtMs: resolveNow(state, options),
        },
        ...(sandbox.commandIntents.recent || []),
    ].slice(0, MISSION_EVENT_LIMIT);
}

export function recordRejectedCommandIntent(state, intent, errors, options) {
    ensureTotalWarSandbox(state);
    state.totalWarSandbox.commandIntents.recent = [
        {
            ...intent,
            accepted: false,
            errors,
            status: 'rejected',
            submittedAtMs: resolveNow(state, options),
        },
        ...(state.totalWarSandbox.commandIntents.recent || []),
    ].slice(0, MISSION_EVENT_LIMIT);
}

export function nextMissionId(state) {
    const next = state.realtime.nextMissionId ?? 1;
    state.realtime.nextMissionId = next + 1;
    return `mission_${String(next).padStart(5, '0')}`;
}

export function resolveNow(state, options) {
    return Number.isFinite(options.nowMs) ? options.nowMs : (state.simulationTimeMs ?? 0);
}
