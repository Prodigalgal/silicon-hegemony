import {
    ENTITY_ACTION_KIND_CODES,
    VISUAL_ENTITY_LIMIT,
    VISUAL_ENTITY_PULSE_MS,
    compareDescriptorId,
} from './sandboxDescriptorSettings.js';
import {
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_TYPES,
    COMBAT_EVENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { isTerritoryAllowed, resolveEntityPosition, resolveTerritoryPosition } from './sandboxDescriptorGeometry.js';
import { resolveCombatEventTargetPosition } from './sandboxCombatEffects.js';

export function buildVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    return [
        ...buildCivilianVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options),
        ...buildSupplyLogisticsVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options),
        ...buildDestroyedVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options),
    ]
        .filter(Boolean)
        .slice(0, VISUAL_ENTITY_LIMIT)
        .sort((left, right) => (
            (right.occurredAtMs ?? 0) - (left.occurredAtMs ?? 0)
            || compareDescriptorId(left.id, right.id)
        ));
}

function buildCivilianVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    const jobs = Object.values(totalWarSandboxState?.civilianJobs?.byId || {})
        .filter((job) => job?.id && job.status === CIVILIAN_JOB_STATUSES.RUNNING)
        .filter((job) => isTerritoryAllowed(job.territoryId, options.allowedTerritoryIds))
        .sort((left, right) => (
            (left.startedAtMs ?? left.createdAtMs ?? 0) - (right.startedAtMs ?? right.createdAtMs ?? 0)
            || compareDescriptorId(left.id, right.id)
        ));

    return jobs.flatMap((job) => {
        const position = resolveTerritoryPosition(job.territoryId, territories, definitionsById, options.radius);
        if (!position) {
            return [];
        }

        const actionKind = resolveCivilianJobVisualActionKind(job.type);
        const state = actionKind === 'walk' ? ENTITY_STATES.MOVING : actionKind === 'work' ? ENTITY_STATES.BUILDING : ENTITY_STATES.IDLE;
        const agentIds = Array.isArray(job.assignedAgentIds) && job.assignedAgentIds.length > 0
            ? job.assignedAgentIds
            : [`${job.id}:agent`];
        return agentIds.slice(0, 2).map((agentId, index) => ({
            actionCode: ENTITY_ACTION_KIND_CODES[actionKind],
            actionKind,
            actionUntilMs: null,
            category: ENTITY_CATEGORIES.UNIT,
            factionId: job.factionId || null,
            id: `${job.id}:${agentId}:civilian_visual`,
            jobId: job.id,
            jobType: job.type,
            localOffsetSeed: `${job.id}:${agentId}:${index}`,
            occurredAtMs: job.startedAtMs ?? job.createdAtMs ?? null,
            position,
            source: 'civilian_job',
            state,
            territoryId: job.territoryId,
            type: actionKind === 'walk' ? UNIT_ENTITY_TYPES.RECON : UNIT_ENTITY_TYPES.ENGINEER,
        }));
    });
}

function buildSupplyLogisticsVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    const events = Array.isArray(totalWarSandboxState?.supplyLogistics?.recent)
        ? totalWarSandboxState.supplyLogistics.recent
        : [];
    const entitiesById = totalWarSandboxState?.entities?.byId || {};
    return events.flatMap((event) => {
        if (!event?.id || !event.truckId) {
            return [];
        }
        if (!isTerritoryAllowed(event.territoryId, options.allowedTerritoryIds)) {
            return [];
        }

        const truck = entitiesById[event.truckId] || null;
        const baseEntity = truck || {
            category: ENTITY_CATEGORIES.VEHICLE,
            factionId: event.factionId,
            id: event.truckId,
            position: null,
            territoryId: event.territoryId,
            type: 'supply_truck',
        };
        const position = resolveEntityPosition(baseEntity, territories, definitionsById, options.radius)
            || resolveTerritoryPosition(event.territoryId, territories, definitionsById, options.radius);
        if (!position) {
            return [];
        }

        const occurredAtMs = Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null;
        return [{
            actionCode: ENTITY_ACTION_KIND_CODES.work,
            actionKind: 'work',
            actionUntilMs: occurredAtMs === null ? null : occurredAtMs + VISUAL_ENTITY_PULSE_MS,
            ammunitionAmount: Number.isFinite(event.ammunitionAmount) ? event.ammunitionAmount : null,
            category: ENTITY_CATEGORIES.VEHICLE,
            eventId: event.id,
            factionId: event.factionId || truck?.factionId || null,
            id: `${event.id}:${event.truckId}:supply_visual`,
            localOffsetSeed: `${event.id}:${event.truckId}`,
            logisticsEventType: event.type,
            occurredAtMs,
            position,
            resuppliedEntityIds: Array.isArray(event.resuppliedEntityIds) ? [...event.resuppliedEntityIds] : [],
            settlementId: event.settlementId || null,
            source: 'supply_logistics_event',
            state: ENTITY_STATES.BUILDING,
            targetEntityId: event.truckId,
            territoryId: event.territoryId || truck?.territoryId || null,
            truckId: event.truckId,
            type: 'supply_truck',
        }];
    });
}

function resolveCivilianJobVisualActionKind(jobType) {
    if (jobType === CIVILIAN_JOB_TYPES.PATROL) {
        return 'walk';
    }
    if (jobType === CIVILIAN_JOB_TYPES.REST) {
        return 'idle';
    }
    return 'work';
}

function buildDestroyedVisualEntityDescriptors(totalWarSandboxState, territories, definitionsById, options) {
    const events = Array.isArray(totalWarSandboxState?.combatEvents?.recent)
        ? totalWarSandboxState.combatEvents.recent
        : [];
    const entitiesById = totalWarSandboxState?.entities?.byId || {};
    return events.flatMap((event) => {
        if (!event?.id || event.type !== COMBAT_EVENT_TYPES.ENTITY_DESTROYED) {
            return [];
        }
        if (!isTerritoryAllowed(event.territoryId, options.allowedTerritoryIds)) {
            return [];
        }

        const entityIds = resolveDestroyedVisualEntityIds(event);
        if (entityIds.length === 0) {
            return [];
        }

        const fallbackPosition = resolveCombatEventTargetPosition(event, entitiesById, territories, definitionsById, options.radius);
        return entityIds.map((entityId, index) => {
            const entity = entitiesById?.[entityId] || null;
            const position = entity
                ? resolveEntityPosition(entity, territories, definitionsById, options.radius)
                : fallbackPosition;
            if (!position) {
                return null;
            }

            return {
                actionCode: ENTITY_ACTION_KIND_CODES.death,
                actionKind: 'death',
                actionUntilMs: Number.isFinite(event.occurredAtMs)
                    ? event.occurredAtMs + VISUAL_ENTITY_PULSE_MS
                    : null,
                category: entity?.category || ENTITY_CATEGORIES.UNIT,
                combatEventType: event.type,
                eventId: event.id,
                factionId: entity?.factionId || event.factionId || null,
                id: `${event.id}:${entityId}:tombstone_visual:${index}`,
                localOffsetSeed: `${event.id}:${entityId}:${index}`,
                occurredAtMs: Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null,
                position,
                source: 'tombstone_event',
                state: ENTITY_STATES.DEAD,
                targetEntityId: entityId,
                territoryId: entity?.territoryId || event.territoryId || null,
                type: entity?.type || UNIT_ENTITY_TYPES.INFANTRY,
            };
        });
    });
}

function resolveDestroyedVisualEntityIds(event = {}) {
    const ids = [];
    if (typeof event.targetEntityId === 'string' && event.targetEntityId.length > 0) {
        ids.push(event.targetEntityId);
    }
    if (Array.isArray(event.destroyedEntityIds)) {
        ids.push(...event.destroyedEntityIds.filter((entityId) => typeof entityId === 'string' && entityId.length > 0));
    }
    return [...new Set(ids)];
}
