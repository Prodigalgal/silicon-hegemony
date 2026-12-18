import { ACTION_TYPES } from './constants.js';
import { COMMAND_INTENT_TYPES } from './totalWarSandboxSchema.js';
import { readAutonomyGoalCommand } from './battlefield/autonomy/autonomyGoalPolicy.js';

const AI_BUILD_ACTION_BY_BUILDING_TYPE = Object.freeze({
    civilian_factory: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
    military_factory: ACTION_TYPES.BUILD_FACTORY,
    fortification: ACTION_TYPES.BUILD_FORTIFICATION,
    supply_depot: ACTION_TYPES.BUILD_SUPPLY_DEPOT,
    airbase: ACTION_TYPES.BUILD_AIRBASE,
    naval_base: ACTION_TYPES.BUILD_NAVAL_BASE,
});

export const AI_MISSION_INTENT_AP_COST = 1;

const COMMAND_TYPE_ALIASES = Object.freeze({
    NAVAL_OPERATION: COMMAND_INTENT_TYPES.NAVAL_OP,
    DISPATCH_SUPPLY: COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY,
    AIRLIFT_SUPPLY: COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY,
    ROAD_SUPPLY: COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY,
    SANDBOX_ASSAULT_SECTOR: COMMAND_INTENT_TYPES.ASSAULT_SECTOR,
    SANDBOX_GARRISON_LINE: COMMAND_INTENT_TYPES.GARRISON_FRONTLINE,
    SANDBOX_PATROL_AREA: COMMAND_INTENT_TYPES.PATROL_AREA,
    SANDBOX_RETREAT_CORPS: COMMAND_INTENT_TYPES.RETREAT_REGROUP,
    SANDBOX_FOUND_CITY: COMMAND_INTENT_TYPES.FOUND_CITY,
    SANDBOX_DISPATCH_LOGISTICS: COMMAND_INTENT_TYPES.DISPATCH_LOGISTICS,
});

export function normalizeAiCommandIntent(rawIntent = {}, factionId, index = 0) {
    if (!rawIntent || typeof rawIntent !== 'object' || Array.isArray(rawIntent) || !factionId) {
        return null;
    }

    const rawType = String(rawIntent.type ?? rawIntent.intentType ?? rawIntent.commandType ?? '').trim().toUpperCase();
    const type = COMMAND_TYPE_ALIASES[rawType] ?? rawType;
    if (!Object.values(COMMAND_INTENT_TYPES).includes(type)) {
        return null;
    }

    const intent = {
        type,
        factionId,
        createdBy: 'ai',
        reason: rawIntent.reason ?? rawIntent.intentSummary ?? rawIntent.objective ?? '',
        priority: normalizePriority(rawIntent.priority),
        intentId: rawIntent.intentId ?? rawIntent.id ?? rawIntent.proposalId ?? `intent_${index + 1}`,
    };

    if (type === COMMAND_INTENT_TYPES.AUTONOMY_GOAL) {
        return { ...intent, ...readAutonomyGoalCommand(rawIntent) };
    }
    if (type === COMMAND_INTENT_TYPES.BUILD) {
        intent.territoryId = normalizeString(rawIntent.territoryId ?? rawIntent.territory_id ?? rawIntent.targetTerritory);
        intent.buildingType = normalizeBuildingType(rawIntent.buildingType ?? rawIntent.building_type);
        intent.originalActionType = AI_BUILD_ACTION_BY_BUILDING_TYPE[intent.buildingType] ?? null;
    } else if ([
        COMMAND_INTENT_TYPES.MOVE,
        COMMAND_INTENT_TYPES.SUPPLY,
        COMMAND_INTENT_TYPES.ASSAULT,
        COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        COMMAND_INTENT_TYPES.AIRBORNE_DROP,
        COMMAND_INTENT_TYPES.AIR_SORTIE,
        COMMAND_INTENT_TYPES.NAVAL_OP,
    ].includes(type)) {
        intent.sourceTerritories = normalizeSourceTerritories(rawIntent.sourceTerritories ?? rawIntent.source_territories ?? rawIntent.fromTerritoryId ?? rawIntent.from_territory_id);
        intent.targetTerritory = normalizeString(rawIntent.targetTerritory ?? rawIntent.target_territory ?? rawIntent.toTerritoryId ?? rawIntent.to_territory_id);
        intent.entityPolicy = normalizeEntityPolicy(rawIntent.entityPolicy ?? rawIntent.entity_policy ?? rawIntent.unitPolicy ?? rawIntent.unit_policy);
        if (type === COMMAND_INTENT_TYPES.SUPPLY) {
            intent.amount = normalizeCargoAmount(rawIntent.amount ?? rawIntent.cargoAmount ?? rawIntent.cargo_amount ?? rawIntent.requestedSupplyAmount ?? rawIntent.requested_supply_amount);
            intent.resourceType = normalizeString(rawIntent.resourceType ?? rawIntent.resource_type);
        } else if (type === COMMAND_INTENT_TYPES.AIR_SORTIE) {
            const airMission = normalizeString(rawIntent.airMission ?? rawIntent.air_mission);
            if (airMission) intent.airMission = airMission.toLowerCase();
            const airStationId = normalizeString(rawIntent.airStationId ?? rawIntent.air_station_id);
            if (airStationId) intent.airStationId = airStationId;
        } else if (type === COMMAND_INTENT_TYPES.NAVAL_OP) {
            const navalMission = normalizeString(rawIntent.navalMission ?? rawIntent.naval_mission);
            if (navalMission) intent.navalMission = navalMission.toLowerCase();
        }
    } else if (type === COMMAND_INTENT_TYPES.STRIKE) {
        intent.sourceTerritories = normalizeSourceTerritories(rawIntent.sourceTerritories ?? rawIntent.source_territories ?? rawIntent.fromTerritoryId ?? rawIntent.from_territory_id);
        intent.targetTerritory = normalizeString(rawIntent.targetTerritory ?? rawIntent.target_territory ?? rawIntent.toTerritoryId ?? rawIntent.to_territory_id);
        intent.weaponType = normalizeString(rawIntent.weaponType ?? rawIntent.weapon_type);
        intent.entityPolicy = normalizeEntityPolicy(rawIntent.entityPolicy ?? rawIntent.entity_policy ?? rawIntent.launcherPolicy ?? rawIntent.launcher_policy);
    } else if (type === COMMAND_INTENT_TYPES.RECON) {
        intent.sourceTerritories = normalizeSourceTerritories(rawIntent.sourceTerritories ?? rawIntent.source_territories ?? rawIntent.fromTerritoryId ?? rawIntent.from_territory_id);
        intent.targetTerritory = normalizeString(rawIntent.targetTerritory ?? rawIntent.target_territory ?? rawIntent.territoryId ?? rawIntent.territory_id);
        intent.entityPolicy = normalizeEntityPolicy(rawIntent.entityPolicy ?? rawIntent.entity_policy);
    } else if (type === COMMAND_INTENT_TYPES.REPAIR) {
        intent.targetEntityId = normalizeString(rawIntent.targetEntityId ?? rawIntent.target_entity_id);
        intent.territoryId = normalizeString(rawIntent.territoryId ?? rawIntent.territory_id);
        intent.entityPolicy = normalizeEntityPolicy(rawIntent.entityPolicy ?? rawIntent.entity_policy);
    } else if (type === COMMAND_INTENT_TYPES.SET_STANCE) {
        const rawIds = rawIntent.formationIds ?? rawIntent.formation_ids ?? [];
        intent.formationIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        intent.formationId = normalizeString(rawIntent.formationId ?? rawIntent.formation_id);
        intent.stance = normalizeString(rawIntent.stance) ?? 'defend';
    } else if (type === COMMAND_INTENT_TYPES.SPLIT_FORMATION) {
        intent.formationId = normalizeString(rawIntent.formationId ?? rawIntent.formation_id);
        const ratio = Number(rawIntent.ratio);
        intent.ratio = Number.isFinite(ratio) ? ratio : 0.5;
    } else if (type === COMMAND_INTENT_TYPES.MERGE_FORMATIONS) {
        const rawIds = rawIntent.formationIds ?? rawIntent.formation_ids ?? [];
        intent.formationIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
    } else if (type === COMMAND_INTENT_TYPES.MOVE_TO_POINT || type === COMMAND_INTENT_TYPES.ADVANCE_TO_POINT) {
        const rawIds = rawIntent.entityIds ?? rawIntent.entity_ids ?? rawIntent.formationIds ?? rawIntent.formation_ids ?? [];
        intent.entityIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        intent.targetPlaneX = Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x ?? rawIntent.target_x ?? rawIntent.planeX);
        intent.targetPlaneY = Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y ?? rawIntent.target_y ?? rawIntent.planeY);
    } else if (type === COMMAND_INTENT_TYPES.BUILD_AT_POINT) {
        intent.kind = normalizeString(rawIntent.kind ?? rawIntent.buildingType ?? rawIntent.building_type ?? rawIntent.siteKind ?? rawIntent.site_kind);
        intent.planeX = Number(rawIntent.planeX ?? rawIntent.plane_x ?? rawIntent.target_x ?? rawIntent.x);
        intent.planeY = Number(rawIntent.planeY ?? rawIntent.plane_y ?? rawIntent.target_y ?? rawIntent.y);
    } else if (
        type === COMMAND_INTENT_TYPES.MOVE_TO_TILE
        || type === COMMAND_INTENT_TYPES.ASSAULT_TILE
        || type === COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE
    ) {
        const rawIds = rawIntent.entityIds ?? rawIntent.entity_ids ?? rawIntent.formationIds ?? rawIntent.formation_ids ?? [];
        intent.entityIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        intent.targetTileId = normalizeString(rawIntent.targetTileId ?? rawIntent.target_tile_id ?? rawIntent.tileId ?? rawIntent.tile_id);
        intent.targetStateId = normalizeString(rawIntent.targetStateId ?? rawIntent.target_state_id ?? rawIntent.targetTerritory ?? rawIntent.to_territory_id);
        intent.targetPlaneX = Number.isFinite(Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x))
            ? Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x)
            : null;
        intent.targetPlaneY = Number.isFinite(Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y))
            ? Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y)
            : null;
    } else if (type === COMMAND_INTENT_TYPES.BUILD_TILE_DEFENSE) {
        intent.kind = normalizeString(rawIntent.kind ?? rawIntent.defenseKind ?? rawIntent.defense_kind ?? rawIntent.siteKind) ?? 'fortification';
        intent.tileId = normalizeString(rawIntent.tileId ?? rawIntent.tile_id ?? rawIntent.targetTileId);
        intent.planeX = Number.isFinite(Number(rawIntent.planeX ?? rawIntent.plane_x)) ? Number(rawIntent.planeX ?? rawIntent.plane_x) : null;
        intent.planeY = Number.isFinite(Number(rawIntent.planeY ?? rawIntent.plane_y)) ? Number(rawIntent.planeY ?? rawIntent.plane_y) : null;
    } else if (type === COMMAND_INTENT_TYPES.BUILD_RAILWAY) {
        intent.tileId = normalizeString(rawIntent.tileId ?? rawIntent.tile_id ?? rawIntent.targetTileId);
        intent.stateId = normalizeString(rawIntent.stateId ?? rawIntent.state_id ?? rawIntent.territoryId ?? rawIntent.territory_id);
        intent.autoConnectCorridor = Boolean(rawIntent.autoConnectCorridor ?? rawIntent.auto_connect_corridor);
        intent.repairAllInState = Boolean(rawIntent.repairAllInState ?? rawIntent.repair_all_in_state);
        intent.planeX = Number.isFinite(Number(rawIntent.planeX ?? rawIntent.plane_x)) ? Number(rawIntent.planeX ?? rawIntent.plane_x) : null;
        intent.planeY = Number.isFinite(Number(rawIntent.planeY ?? rawIntent.plane_y)) ? Number(rawIntent.planeY ?? rawIntent.plane_y) : null;
    } else if (type === COMMAND_INTENT_TYPES.DISPATCH_RAIL_SUPPLY) {
        const rawMode = normalizeString(rawIntent.transportMode ?? rawIntent.transport_mode ?? rawIntent.mode);
        const inferredFromAlias = String(rawIntent.type ?? '').trim().toUpperCase() === 'AIRLIFT_SUPPLY'
            ? 'air'
            : (String(rawIntent.type ?? '').trim().toUpperCase() === 'ROAD_SUPPLY' ? 'road' : 'auto');
        intent.originTileId = normalizeString(rawIntent.originTileId ?? rawIntent.origin_tile_id);
        intent.targetTileId = normalizeString(rawIntent.targetTileId ?? rawIntent.target_tile_id ?? rawIntent.tileId ?? rawIntent.tile_id);
        intent.targetTerritory = normalizeString(rawIntent.targetTerritory ?? rawIntent.target_territory ?? rawIntent.territoryId ?? rawIntent.territory_id);
        intent.transportMode = (rawMode === 'rail' || rawMode === 'road' || rawMode === 'air' || rawMode === 'auto')
            ? rawMode
            : inferredFromAlias;
        const scaleNum = Number(rawIntent.cargoScale ?? rawIntent.cargo_scale);
        intent.cargoScale = Number.isFinite(scaleNum) && scaleNum > 0 ? Math.max(0.45, Math.min(2.25, scaleNum)) : null;
    } else if (type === COMMAND_INTENT_TYPES.FOUND_PROVINCE) {
        intent.targetTileId = normalizeString(rawIntent.targetTileId ?? rawIntent.target_tile_id ?? rawIntent.tileId ?? rawIntent.tile_id);
        intent.planeX = Number.isFinite(Number(rawIntent.planeX ?? rawIntent.plane_x)) ? Number(rawIntent.planeX ?? rawIntent.plane_x) : null;
        intent.planeY = Number.isFinite(Number(rawIntent.planeY ?? rawIntent.plane_y)) ? Number(rawIntent.planeY ?? rawIntent.plane_y) : null;
    } else if (type === COMMAND_INTENT_TYPES.PRODUCE_FORMATION) {
        intent.territoryId = normalizeString(rawIntent.territoryId ?? rawIntent.territory_id ?? rawIntent.targetTerritory);
        intent.tileId = normalizeString(rawIntent.tileId ?? rawIntent.tile_id);
        intent.branch = normalizeString(rawIntent.branch ?? rawIntent.formationBranch ?? rawIntent.formation_branch);
        intent.entityType = normalizeString(rawIntent.entityType ?? rawIntent.entity_type);
    } else if (type === COMMAND_INTENT_TYPES.ASSAULT_SECTOR) {
        intent.target = rawIntent.target ?? null;
        intent.siteId = normalizeString(rawIntent.siteId ?? rawIntent.site_id);
        intent.territoryId = normalizeString(rawIntent.territoryId ?? rawIntent.territory_id);
        intent.targetPlaneX = Number.isFinite(Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x))
            ? Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x)
            : null;
        intent.targetPlaneY = Number.isFinite(Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y))
            ? Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y)
            : null;
        intent.forceRatio = Number.isFinite(Number(rawIntent.forceRatio ?? rawIntent.force_ratio))
            ? Number(rawIntent.forceRatio ?? rawIntent.force_ratio)
            : 0.65;
        intent.corpsId = Number.isInteger(Number(rawIntent.corpsId ?? rawIntent.corps_id))
            ? Number(rawIntent.corpsId ?? rawIntent.corps_id)
            : null;
    } else if (type === COMMAND_INTENT_TYPES.GARRISON_FRONTLINE) {
        intent.from = rawIntent.from ?? null;
        intent.to = rawIntent.to ?? null;
        intent.fromPlaneX = Number.isFinite(Number(rawIntent.fromPlaneX ?? rawIntent.from_plane_x)) ? Number(rawIntent.fromPlaneX ?? rawIntent.from_plane_x) : null;
        intent.fromPlaneY = Number.isFinite(Number(rawIntent.fromPlaneY ?? rawIntent.from_plane_y)) ? Number(rawIntent.fromPlaneY ?? rawIntent.from_plane_y) : null;
        intent.toPlaneX = Number.isFinite(Number(rawIntent.toPlaneX ?? rawIntent.to_plane_x)) ? Number(rawIntent.toPlaneX ?? rawIntent.to_plane_x) : null;
        intent.toPlaneY = Number.isFinite(Number(rawIntent.toPlaneY ?? rawIntent.to_plane_y)) ? Number(rawIntent.toPlaneY ?? rawIntent.to_plane_y) : null;
        intent.forceRatio = Number.isFinite(Number(rawIntent.forceRatio ?? rawIntent.force_ratio))
            ? Number(rawIntent.forceRatio ?? rawIntent.force_ratio)
            : 0.5;
    } else if (type === COMMAND_INTENT_TYPES.PATROL_AREA) {
        intent.center = rawIntent.center ?? rawIntent.target ?? null;
        intent.radius = Number.isFinite(Number(rawIntent.radius)) ? Number(rawIntent.radius) : 0.042;
        intent.forceRatio = Number.isFinite(Number(rawIntent.forceRatio ?? rawIntent.force_ratio))
            ? Number(rawIntent.forceRatio ?? rawIntent.force_ratio)
            : 0.35;
    } else if (type === COMMAND_INTENT_TYPES.RETREAT_REGROUP) {
        intent.corpsId = Number.isInteger(Number(rawIntent.corpsId ?? rawIntent.corps_id))
            ? Number(rawIntent.corpsId ?? rawIntent.corps_id)
            : null;
    } else if (type === COMMAND_INTENT_TYPES.FOUND_CITY) {
        intent.target = rawIntent.target ?? null;
        intent.targetPlaneX = Number.isFinite(Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x ?? rawIntent.planeX))
            ? Number(rawIntent.targetPlaneX ?? rawIntent.target_plane_x ?? rawIntent.planeX)
            : null;
        intent.targetPlaneY = Number.isFinite(Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y ?? rawIntent.planeY))
            ? Number(rawIntent.targetPlaneY ?? rawIntent.target_plane_y ?? rawIntent.planeY)
            : null;
    } else if (type === COMMAND_INTENT_TYPES.DISPATCH_LOGISTICS) {
        intent.target = rawIntent.target ?? null;
        intent.targetSiteId = normalizeString(rawIntent.targetSiteId ?? rawIntent.target_site_id ?? rawIntent.siteId);
        intent.targetTerritory = normalizeString(rawIntent.targetTerritory ?? rawIntent.target_territory_id);
        intent.originTerritory = normalizeString(rawIntent.originTerritory ?? rawIntent.origin_territory_id);
        intent.resource = normalizeString(rawIntent.resource);
        intent.amount = rawIntent.amount ?? null;
        intent.corpsId = Number.isInteger(Number(rawIntent.corpsId ?? rawIntent.corps_id))
            ? Number(rawIntent.corpsId ?? rawIntent.corps_id)
            : null;
        intent.mode = normalizeString(rawIntent.mode ?? rawIntent.transportMode ?? rawIntent.transport_mode) ?? 'auto';
        const cs = Number(rawIntent.cargoScale ?? rawIntent.cargo_scale);
        intent.cargoScale = Number.isFinite(cs) && cs > 0 ? Math.max(0.5, Math.min(2.2, cs)) : 1.0;
    }

    if (Number.isFinite(Number(rawIntent.durationMs)) && Number(rawIntent.durationMs) > 0) {
        intent.durationMs = Math.floor(Number(rawIntent.durationMs));
    }

    return intent;
}

export function readAiCommandIntents(decision = {}) {
    const rawStrategic = decision?.strategicOrders ?? decision?.strategic_orders ?? [];
    const rawIntents = decision?.commandIntents
        ?? decision?.command_intents
        ?? decision?.missionIntents
        ?? decision?.mission_intents
        ?? decision?.intents
        ?? [];
    return [
        ...(Array.isArray(rawStrategic) ? rawStrategic : []),
        ...(Array.isArray(rawIntents) ? rawIntents : []),
    ];

}

export function normalizeAiCommandIntents(decision = {}, factionId) {
    return readAiCommandIntents(decision)
        .map((intent, index) => normalizeAiCommandIntent(intent, factionId, index))
        .filter(Boolean)
        .sort((left, right) => right.priority - left.priority);
}

export function getAiMissionIntentActionPointCost(intent = {}) {
    if (
        intent?.type === COMMAND_INTENT_TYPES.SET_STANCE
        || intent?.type === COMMAND_INTENT_TYPES.SPLIT_FORMATION
        || intent?.type === COMMAND_INTENT_TYPES.MERGE_FORMATIONS
    ) {
        return 0;
    }
    return AI_MISSION_INTENT_AP_COST;
}

function normalizeSourceTerritories(value) {
    if (Array.isArray(value)) {
        return [...new Set(value.map(normalizeString).filter(Boolean))];
    }
    const single = normalizeString(value);
    return single ? [single] : [];
}

function normalizeEntityPolicy(entityPolicy = {}) {
    const count = Number(entityPolicy?.count);
    if (!Number.isFinite(count) || count <= 0) {
        return { count: 1, assignment: 'auto' };
    }

    return {
        count: Math.max(1, Math.floor(count)),
        assignment: 'auto',
    };
}

function normalizeBuildingType(value) {
    return String(value || '').trim().toLowerCase();
}

function normalizeCargoAmount(value) {
    const amount = Number(value);
    return Number.isFinite(amount) && amount > 0
        ? Math.max(1, Math.floor(amount))
        : null;
}

function normalizeString(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizePriority(value) {
    const priority = Number(value);
    return Number.isFinite(priority) ? priority : 0;
}
