import {
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    indexWorldEntities,
    updateWorldEntityInIndexes,
} from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { FIELD_SUPPLY_MAX, readEntityFieldSupply } from '../supplyLineRules.js';
import { getNavalMissionPose } from './airNaval/navalMissionMotion.js';
import { getAirMissionPose } from './airNaval/airMissionMotion.js';

export function buildEntityOriginsById(sandbox, assignedEntityIds = []) {
    return assignedEntityIds.reduce((originsById, entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity) {
            return originsById;
        }

        originsById[entityId] = {
            territoryId: entity.territoryId || null,
            position: {
                longitude: Number.isFinite(entity.position?.longitude) ? entity.position.longitude : null,
                latitude: Number.isFinite(entity.position?.latitude) ? entity.position.latitude : null,
                localX: Number.isFinite(entity.position?.localX) ? entity.position.localX : 0.5,
                localY: Number.isFinite(entity.position?.localY) ? entity.position.localY : 0.5,
                altitude: Number.isFinite(entity.position?.altitude) ? entity.position.altitude : 0,
            },
        };
        return originsById;
    }, {});
}

export function applyMissionEntityAssignment(sandbox, mission, status) {
    const nextState = status === MISSION_STATUSES.RUNNING
        ? resolveRunningEntityState(mission.type)
        : ENTITY_STATES.ASSIGNED;

    mission.assignedEntityIds.forEach((entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity || entity.state === ENTITY_STATES.DEAD || entity.state === ENTITY_STATES.DISABLED
            || (entity.missionId && entity.missionId !== mission.id) || entity.factionId !== mission.factionId
            || (status === MISSION_STATUSES.RUNNING && entity.metadata?.worldSiteId && entity.missionId !== mission.id)) {
            return;
        }
        const nextEntity = {
            ...entity,
            missionId: mission.id,
            state: nextState,
        };
        sandbox.entities.byId[entityId] = nextEntity;
        // 增量更新索引，避免为少量改动重建 1.5 万实体的全量索引。
        updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });
}

function resolveRunningEntityState(missionType) {
    if (missionType === MISSION_TYPES.CONSTRUCT_BUILDING || missionType === MISSION_TYPES.REPAIR_BUILDING) {
        return ENTITY_STATES.BUILDING;
    }
    if (missionType === MISSION_TYPES.STRATEGIC_STRIKE || missionType === MISSION_TYPES.AIR_SORTIE) {
        return ENTITY_STATES.ATTACKING;
    }
    if (
        missionType === MISSION_TYPES.MOVE_TO_TERRITORY
        || missionType === MISSION_TYPES.SUPPLY_CONVOY
        || missionType === MISSION_TYPES.RECON
        || missionType === MISSION_TYPES.ASSAULT_TERRITORY
        || missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT
        || missionType === MISSION_TYPES.NAVAL_OPERATION
    ) {
        return ENTITY_STATES.MOVING;
    }
    return ENTITY_STATES.ASSIGNED;
}

export function updateAssignedEntityPositions(sandbox, territories, mission, progress) {
    if (![
        MISSION_TYPES.MOVE_TO_TERRITORY,
        MISSION_TYPES.SUPPLY_CONVOY,
        MISSION_TYPES.RECON,
        MISSION_TYPES.ASSAULT_TERRITORY,
        MISSION_TYPES.AMPHIBIOUS_ASSAULT,
    ].includes(mission.type)) {
        return;
    }

    const target = territories?.[mission.targetTerritoryId];
    if (!target) {
        return;
    }

    const routeIds = (
        (mission.type === MISSION_TYPES.MOVE_TO_TERRITORY || mission.type === MISSION_TYPES.SUPPLY_CONVOY)
        && Array.isArray(mission.metadata?.routeTerritoryIds)
        && mission.metadata.routeTerritoryIds.length >= 2
    )
        ? mission.metadata.routeTerritoryIds.filter((tid) => Boolean(territories?.[tid]))
        : null;

    mission.assignedEntityIds.forEach((entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity) {
            return;
        }

        const origin = mission.metadata?.entityOriginsById?.[entityId] || createFallbackEntityOrigin(territories, mission, entity);
        const nextPos = routeIds && routeIds.length >= 2
            ? interpolateEntityPositionAlongRoute(routeIds, territories, origin?.position || entity.position, progress)
            : interpolateEntityPosition(origin?.position || entity.position, target, progress);
        sandbox.entities.byId[entityId] = {
            ...entity,
            position: nextPos,
        };
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });
}

function interpolateEntityPositionAlongRoute(routeIds, territories, basePosition = {}, progress = 0) {
    const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
    const segCount = routeIds.length - 1;
    const scaled = clamped * segCount;
    const segIdx = Math.min(segCount - 1, Math.floor(scaled));
    const localT = Math.max(0, Math.min(1, scaled - segIdx));
    const fromT = territories?.[routeIds[segIdx]] || {};
    const toT = territories?.[routeIds[segIdx + 1]] || {};
    const fromLon = segIdx === 0 && Number.isFinite(basePosition.longitude) ? basePosition.longitude : fromT.longitude;
    const fromLat = segIdx === 0 && Number.isFinite(basePosition.latitude) ? basePosition.latitude : fromT.latitude;
    return {
        longitude: interpolateNumber(fromLon, toT.longitude, localT),
        latitude: interpolateNumber(fromLat, toT.latitude, localT),
        localX: basePosition.localX ?? 0.5,
        localY: basePosition.localY ?? 0.5,
        altitude: 0,
    };
}

function createFallbackEntityOrigin(territories, mission, entity) {
    const sourceTerritoryId = mission.sourceTerritoryIds?.[0] || entity.territoryId;
    const sourceTerritory = territories?.[sourceTerritoryId];
    if (!sourceTerritory) {
        return {
            territoryId: entity.territoryId || null,
            position: entity.position,
        };
    }

    return {
        territoryId: sourceTerritoryId,
        position: {
            longitude: sourceTerritory.longitude,
            latitude: sourceTerritory.latitude,
            localX: Number.isFinite(entity.position?.localX) ? entity.position.localX : 0.5,
            localY: Number.isFinite(entity.position?.localY) ? entity.position.localY : 0.5,
            altitude: Number.isFinite(entity.position?.altitude) ? entity.position.altitude : 0,
        },
    };
}

export function moveAssignedEntitiesToTarget(sandbox, territories, mission) {
    const target = territories?.[mission.targetTerritoryId];
    if (!target) {
        return;
    }

    const srcId = mission.sourceTerritoryIds?.[0] ?? null;
    const srcT = srcId ? territories?.[srcId] : null;
    let carriedCount = 0;
    let carriedSum = 0;

    mission.assignedEntityIds.forEach((entityId, index) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity) {
            return;
        }
        carriedSum += readEntityFieldSupply(entity, srcT);
        carriedCount += 1;

        sandbox.entities.byId[entityId] = {
            ...entity,
            territoryId: mission.targetTerritoryId,
            position: {
                longitude: target.longitude,
                latitude: target.latitude,
                localX: 0.38 + (index % 3) * 0.12,
                localY: 0.44 + (Math.floor(index / 3) % 3) * 0.12,
                altitude: 0,
            },
        };
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });
    if (carriedCount > 0 && !Object.isFrozen(target) && target.owner === mission.factionId && target.supply_line_connected === false) {
        const avgCarried = carriedSum / carriedCount;
        const topped = Math.min(FIELD_SUPPLY_MAX, Math.round(Math.max(Number(target.field_supply) || 0, avgCarried * 0.85)));
        if (topped > 0) {
            target.field_supply = topped;
            target.is_supplied = true;
            target.supply_source = 'field';
            if ((Number(target.supply_load_ratio) || 0) >= 1.9) {
                target.supply_load_ratio = 0.85;
            }
            target.has_supply_shortage = false;
            target.supply_shortage_severity = 0;
        }
    }
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
}

function parkedAircraftChanges(entity, mission, pose) {
    const plan = mission.metadata.airFlightPlansById[entity.id];
    const arrived = plan.transfer && !plan.groundRecall && pose.elapsed >= plan.totalSec - 1e-7;
    const stand = arrived ? plan.endStand : plan.stand;
    const siteId = arrived ? plan.arrivalSiteId : plan.siteId;
    const spatial = { ...entity.spatial, planeX: pose.planeX, planeY: pose.planeY, yaw: pose.yaw };
    for (const key of ['airfieldId', 'airfieldParkingBay', 'carrierId', 'deckBay']) delete spatial[key];
    if (stand.carrierId) {
        spatial.carrierId = stand.carrierId;
        spatial.deckBay = stand.deckBay;
    } else {
        spatial.airfieldId = siteId;
        if (stand.parkingBay) spatial.airfieldParkingBay = stand.parkingBay;
    }
    return { spatial, ...(arrived && { territoryId: plan.arrivalTerritoryId }),
        ...(arrived && !stand.carrierId && entity.metadata.crewAssemblySiteId
            && { metadata: { ...entity.metadata, crewAssemblySiteId: siteId } }) };
}

export function releaseMissionEntities(sandbox, mission) {
    mission.assignedEntityIds.forEach((entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity || entity.state === ENTITY_STATES.DEAD || entity.factionId !== mission.factionId
            || (entity.missionId && entity.missionId !== mission.id)) {
            return;
        }
        const ship = getNavalMissionPose(entity, mission);
        const aircraft = getAirMissionPose(entity, mission);
        sandbox.entities.byId[entityId] = {
            ...entity,
            ...(ship && { spatial: { ...entity.spatial, planeX: ship.planeX, planeY: ship.planeY, yaw: ship.yaw } }),
            ...(aircraft?.onGround && parkedAircraftChanges(entity, mission, aircraft)),
            missionId: null,
            state: entity.state === ENTITY_STATES.DISABLED ? ENTITY_STATES.DISABLED : ENTITY_STATES.IDLE,
        };
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
}

function interpolateEntityPosition(position = {}, target = {}, progress = 0) {
    const eased = Math.max(0, Math.min(1, progress));
    const longitude = interpolateNumber(position.longitude, target.longitude, eased);
    const latitude = interpolateNumber(position.latitude, target.latitude, eased);

    return {
        longitude,
        latitude,
        localX: position.localX ?? 0.5,
        localY: position.localY ?? 0.5,
        altitude: position.altitude ?? 0,
    };
}

function interpolateNumber(from, to, progress) {
    if (!Number.isFinite(from)) {
        return Number.isFinite(to) ? to : null;
    }
    if (!Number.isFinite(to)) {
        return from;
    }
    return from + (to - from) * progress;
}
