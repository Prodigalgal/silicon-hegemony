import {
    ACTIVE_MISSION_STATUSES,
    DEFAULT_LOCAL_SPREAD,
    ENTITY_ACTION_KIND_CODES,
    ENTITY_ACTION_PULSE_MS,
    ENTITY_CATEGORY_CODES,
    ENTITY_STATE_CODES,
    MISSION_STATUS_CODES,
    TERMINAL_ENTITY_STATES,
    compareDescriptorId,
} from './sandboxDescriptorSettings.js';
import {
    isMissionAllowed,
    isTerritoryAllowed,
    normalizeFactionColor,
    resolveEntityPosition,
    resolveTerritoryPosition,
    vectorToArray,
} from './sandboxDescriptorGeometry.js';
import { Vector3 } from 'three';
import { COMBAT_EVENT_TYPES, MISSION_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { resolveCombatEventTargetPosition } from './sandboxCombatEffects.js';

export function buildEntityDescriptors(totalWarSandboxState, territories, factions, definitionsById, options) {
    const entities = Object.values(totalWarSandboxState?.entities?.byId || {});
    const missionsById = totalWarSandboxState?.missions?.byId || {};
    return entities
        .filter((entity) => entity?.id && !TERMINAL_ENTITY_STATES.has(entity.state))
        .filter((entity) => isTerritoryAllowed(entity.territoryId, options.allowedTerritoryIds))
        .map((entity) => {
            const mission = entity.missionId ? missionsById[entity.missionId] : null;
            const movement = resolveEntityMovementDescriptor(entity, mission, territories, definitionsById, options.radius);
            const position = resolveEntityPosition(entity, territories, definitionsById, options.radius);
            if (!position) {
                return null;
            }

            return {
                id: entity.id,
                type: entity.type,
                category: entity.category,
                categoryCode: ENTITY_CATEGORY_CODES[entity.category] ?? -1,
                factionId: entity.factionId,
                territoryId: entity.territoryId,
                missionId: entity.missionId,
                state: entity.state,
                stateCode: ENTITY_STATE_CODES[entity.state] ?? -1,
                hpRatio: entity.maxHp > 0 ? Math.max(0, Math.min(1, entity.hp / entity.maxHp)) : 0,
                color: normalizeFactionColor(factions?.[entity.factionId]?.color),
                position: applyEntityLocalOffset(position, entity.position, options.radius),
                movement,
                heading: Number.isFinite(entity.heading) ? entity.heading : 0,
            };
        })
        .filter(Boolean)
        .sort((left, right) => compareDescriptorId(left.id, right.id));
}

export function resolveEntityMovementDescriptor(entity, mission, territories, definitionsById, radius) {
    if (!mission || !ACTIVE_MISSION_STATUSES.has(mission.status)) {
        return null;
    }

    const originPosition = resolveMissionOriginPosition(entity, mission, territories, definitionsById, radius);
    const targetPosition = resolveTerritoryPosition(mission.targetTerritoryId, territories, definitionsById, radius);
    if (!originPosition || !targetPosition) {
        return null;
    }

    const rawProgress = Number.isFinite(mission.progress) ? mission.progress : 0;
    const progress = Math.max(0, Math.min(1, rawProgress));
    return {
        fromPosition: originPosition,
        missionId: mission.id,
        missionType: mission.type,
        progress,
        status: mission.status,
        statusCode: MISSION_STATUS_CODES[mission.status] ?? -1,
        targetPosition,
        targetTerritoryId: mission.targetTerritoryId,
    };
}

function resolveMissionOriginPosition(entity, mission, territories, definitionsById, radius) {
    const origin = mission.metadata?.entityOriginsById?.[entity.id];
    if (origin?.position) {
        const originEntity = {
            ...entity,
            position: origin.position,
            territoryId: origin.territoryId || entity.territoryId,
        };
        return resolveEntityPosition(originEntity, territories, definitionsById, radius);
    }

    const sourceTerritoryId = mission.sourceTerritoryIds?.[0] || entity.territoryId;
    return resolveTerritoryPosition(sourceTerritoryId, territories, definitionsById, radius);
}

export function applyEntityLocalOffset(position, entityPosition, radius) {
    if (!Number.isFinite(entityPosition?.localX) && !Number.isFinite(entityPosition?.localY)) {
        return position;
    }
    if (!Array.isArray(position) || position.length < 3 || !position.every(Number.isFinite)) {
        return position;
    }

    const base = new Vector3(position[0], position[1], position[2]);
    const surfaceRadius = base.length() || radius;
    const normal = base.clone().normalize();
    const east = new Vector3(normal.z, 0, -normal.x);
    if (east.lengthSq() < 0.000001) {
        east.set(1, 0, 0);
    } else {
        east.normalize();
    }
    const north = new Vector3().crossVectors(east, normal).normalize();
    const localX = Number.isFinite(entityPosition.localX) ? entityPosition.localX : 0.5;
    const localY = Number.isFinite(entityPosition.localY) ? entityPosition.localY : 0.5;
    const spread = Number.isFinite(entityPosition.localSpread) ? entityPosition.localSpread : DEFAULT_LOCAL_SPREAD;
    const shifted = base
        .add(east.multiplyScalar((localX - 0.5) * spread))
        .add(north.multiplyScalar((localY - 0.5) * spread))
        .normalize()
        .multiplyScalar(surfaceRadius);

    return vectorToArray(shifted);
}

export function buildEntityActionDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    const entitiesById = totalWarSandboxState?.entities?.byId || {};
    const missionActions = Object.values(totalWarSandboxState?.missions?.byId || {})
        .filter((mission) => mission?.id && ACTIVE_MISSION_STATUSES.has(mission.status))
        .filter((mission) => isMissionAllowed(mission, options.allowedTerritoryIds))
        .flatMap((mission) => buildMissionEntityActionDescriptors(mission, entitiesById, territories, definitionsById, options));
    const combatActions = buildCombatEntityActionDescriptors(totalWarSandboxState, territories, definitionsById, options);

    return [...missionActions, ...combatActions]
        .filter(Boolean)
        .sort((left, right) => (
            (left.occurredAtMs ?? left.actionUntilMs ?? 0) - (right.occurredAtMs ?? right.actionUntilMs ?? 0)
            || compareDescriptorId(left.id, right.id)
        ));
}

function buildMissionEntityActionDescriptors(mission, entitiesById, territories, definitionsById, options) {
    const actionKind = resolveMissionEntityActionKind(mission);
    if (!actionKind) {
        return [];
    }

    const targetPosition = resolveTerritoryPosition(mission.targetTerritoryId, territories, definitionsById, options.radius);
    return mission.assignedEntityIds
        .map((entityId) => {
            const entity = entitiesById?.[entityId];
            if (!entity || TERMINAL_ENTITY_STATES.has(entity.state)) {
                return null;
            }
            if (!isTerritoryAllowed(entity.territoryId, options.allowedTerritoryIds)) {
                return null;
            }

            return {
                actionCode: ENTITY_ACTION_KIND_CODES[actionKind],
                actionKind,
                actionUntilMs: null,
                actorEntityId: entity.id,
                eventId: null,
                id: `${mission.id}:${entity.id}:${actionKind}`,
                missionId: mission.id,
                occurredAtMs: mission.startedAtMs ?? mission.createdAtMs ?? null,
                source: 'mission',
                targetPosition,
                targetTerritoryId: mission.targetTerritoryId,
            };
        })
        .filter(Boolean);
}

function resolveMissionEntityActionKind(mission) {
    if (mission.type === MISSION_TYPES.CONSTRUCT_BUILDING || mission.type === MISSION_TYPES.REPAIR_BUILDING) {
        return 'work';
    }
    if (mission.type === MISSION_TYPES.STRATEGIC_STRIKE) {
        return 'attack';
    }
    return null;
}

function buildCombatEntityActionDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    const events = Array.isArray(totalWarSandboxState?.combatEvents?.recent)
        ? totalWarSandboxState.combatEvents.recent
        : [];
    const entitiesById = totalWarSandboxState?.entities?.byId || {};

    return events.flatMap((event) => {
        if (!event?.id || !isTerritoryAllowed(event.territoryId, options.allowedTerritoryIds)) {
            return [];
        }

        const actionKind = resolveCombatEventActionKind(event.type);
        if (!actionKind) {
            return [];
        }

        const actorEntityIds = resolveCombatActionActorIds(event);
        if (actorEntityIds.length === 0) {
            return [];
        }

        const targetPosition = resolveCombatEventTargetPosition(event, entitiesById, territories, definitionsById, options.radius);
        return actorEntityIds
            .map((entityId, index) => {
                const entity = entitiesById?.[entityId];
                if (!entity || TERMINAL_ENTITY_STATES.has(entity.state)) {
                    return null;
                }
                if (!isTerritoryAllowed(entity.territoryId, options.allowedTerritoryIds)) {
                    return null;
                }

                return {
                    actionCode: ENTITY_ACTION_KIND_CODES[actionKind],
                    actionKind,
                    actionUntilMs: Number.isFinite(event.occurredAtMs)
                        ? event.occurredAtMs + ENTITY_ACTION_PULSE_MS
                        : null,
                    actorEntityId: entity.id,
                    combatEventType: event.type,
                    eventId: event.id,
                    id: `${event.id}:${entity.id}:${actionKind}:${index}`,
                    missionId: event.missionId || null,
                    occurredAtMs: Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null,
                    source: 'combat_event',
                    targetEntityId: event.targetEntityId || null,
                    targetPosition,
                    targetTerritoryId: event.territoryId || null,
                };
            })
            .filter(Boolean);
    });
}

function resolveCombatEventActionKind(eventType) {
    if ([
        COMBAT_EVENT_TYPES.SHOT_FIRED,
        COMBAT_EVENT_TYPES.HIT,
        COMBAT_EVENT_TYPES.MISS,
        COMBAT_EVENT_TYPES.OUT_OF_RANGE,
        COMBAT_EVENT_TYPES.MISSILE_LAUNCHED,
        COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED,
        COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
    ].includes(eventType)) {
        return 'attack';
    }
    if (eventType === COMBAT_EVENT_TYPES.BUILDING_DAMAGED) {
        return 'work';
    }
    return null;
}

function resolveCombatActionActorIds(event) {
    const sourceEntityIds = Array.isArray(event.sourceEntityIds)
        ? event.sourceEntityIds.filter((entityId) => typeof entityId === 'string' && entityId.length > 0)
        : [];
    if (Array.isArray(event.interceptorEntityIds) && event.interceptorEntityIds.length > 0) {
        return [...new Set(event.interceptorEntityIds.filter((entityId) => typeof entityId === 'string' && entityId.length > 0))];
    }
    if (event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED && sourceEntityIds.length > 1) {
        return [...new Set(sourceEntityIds.slice(1))];
    }
    return [...new Set(sourceEntityIds)];
}
