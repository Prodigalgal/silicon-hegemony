/**
 * @file spatialPointOrders.js
 * @description 纯自由坐标任务下发 (MOVE_TO_POINT / ADVANCE_TO_POINT)：取消旧单、自动宣战与任务记录写入。
 */

import {
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { isFormationEntity } from '../formations/formationCatalog.js';
import { escalateHostilitiesToWar, getAlliedFactionIds } from '../diplomacySystem.js';
import { querySovereigntyAtPlane } from './sovereigntyField.js';
import { clampPlane01, getFormationPlanePos } from './spatialFormationPositioning.js';
import { appendMissionEvent } from '../missions/missionState.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

const BASE_MARCH_SPEED_PER_SEC = 0.052;

export function createSpatialPointMission(state, {
    factionId,
    entityIds = [],
    targetPlaneX,
    targetPlaneY,
    missionType = null,
    createdBy = 'player',
    reason = '',
    nowMs = 0,
} = {}) {
    if (!state?.sovereigntyField || !state?.totalWarSandbox?.entities?.byId) {
        return { ok: false, errors: ['当前战局未启用自由坐标主权场。'] };
    }
    const sandbox = state.totalWarSandbox;
    const probe = querySovereigntyAtPlane(state, targetPlaneX, targetPlaneY);
    if (!probe.isLand) {
        return { ok: false, errors: ['目标坐标位于海域或地图外，无法向该点行军。'] };
    }

    const validEntities = (Array.isArray(entityIds) ? entityIds : [])
        .map((id) => sandbox.entities.byId[id])
        .filter((e) => e && e.factionId === factionId && e.state !== ENTITY_STATES.DEAD && isFormationEntity(e));
    if (validEntities.length === 0) {
        return { ok: false, errors: ['未选择可出动的己方军团编制。'] };
    }

    const allies = getAlliedFactionIds(state, factionId);
    const targetOwner = probe.ownerFactionId;
    const targetIsFriendly = targetOwner === factionId || (targetOwner && allies.includes(targetOwner));
    const resolvedType = missionType || (targetIsFriendly ? MISSION_TYPES.MOVE_TO_POINT : MISSION_TYPES.ADVANCE_TO_POINT);

    if (
        resolvedType === MISSION_TYPES.ADVANCE_TO_POINT
        && targetOwner
        && targetOwner !== factionId
        && !allies.includes(targetOwner)
        && state.factions?.[targetOwner]
    ) {
        escalateHostilitiesToWar(state, factionId, targetOwner, {
            nowMs,
            targetTerritoryId: probe.regionId,
            reason: 'spatial_advance_order',
        });
    }

    const selectedSet = new Set(validEntities.map((e) => e.id));
    Object.values(sandbox.missions?.byId || {}).forEach((existing) => {
        if (!existing || existing.factionId !== factionId) return;
        if (
            existing.status !== MISSION_STATUSES.RUNNING
            && existing.status !== MISSION_STATUSES.PREPARING
            && existing.status !== MISSION_STATUSES.QUEUED
        ) {
            return;
        }
        const remaining = (existing.assignedEntityIds || []).filter((id) => !selectedSet.has(id));
        if (remaining.length === (existing.assignedEntityIds || []).length) return;
        sandbox.missions.byId[existing.id] = remaining.length === 0
            ? { ...existing, assignedEntityIds: [], status: MISSION_STATUSES.CANCELLED }
            : { ...existing, assignedEntityIds: remaining };
    });

    const tx = clampPlane01(targetPlaneX);
    const ty = clampPlane01(targetPlaneY);
    const avgOrigin = validEntities.reduce((acc, e) => {
        const [ex, ey] = getFormationPlanePos(state, e);
        return [acc[0] + ex / validEntities.length, acc[1] + ey / validEntities.length];
    }, [0, 0]);
    const dist = Math.hypot(tx - avgOrigin[0], ty - avgOrigin[1]);

    const seq = state.realtime?.nextMissionSeq ?? Object.keys(sandbox.missions?.byId || {}).length + 1;
    if (state.realtime && !Object.isFrozen(state.realtime)) {
        state.realtime.nextMissionSeq = seq + 1;
    }
    const missionId = `mission_pt_${String(seq).padStart(5, '0')}`;
    const sourceTerritoryIds = [...new Set(validEntities.map((e) => e.territoryId).filter(Boolean))];
    const entityOriginsById = {};
    validEntities.forEach((e) => {
        const [ex, ey] = getFormationPlanePos(state, e);
        entityOriginsById[e.id] = { territoryId: e.territoryId, planeX: ex, planeY: ey };
    });

    const mission = {
        id: missionId,
        type: resolvedType,
        factionId,
        status: MISSION_STATUSES.RUNNING,
        progress: 0.02,
        assignedEntityIds: validEntities.map((e) => e.id),
        sourceTerritoryIds,
        targetTerritoryId: probe.regionId || sourceTerritoryIds[0] || null,
        createdAtMs: nowMs,
        startedAtMs: nowMs,
        metadata: {
            createdBy,
            reason: reason || (resolvedType === MISSION_TYPES.MOVE_TO_POINT ? '自由坐标行军' : '自由坐标推进战线'),
            targetPlaneX: tx,
            targetPlaneY: ty,
            originPlaneX: Number(avgOrigin[0].toFixed(5)),
            originPlaneY: Number(avgOrigin[1].toFixed(5)),
            initialTargetOwner: targetOwner ?? null,
            initialDistance: Number(dist.toFixed(5)),
            durationMs: Math.max(4000, Math.round((dist / BASE_MARCH_SPEED_PER_SEC) * 1000)),
            entityOriginsById,
            spatialPointOrder: true,
        },
    };

    sandbox.missions.byId[missionId] = mission;
    validEntities.forEach((e) => {
        const cur = sandbox.entities.byId[e.id];
        if (!cur) return;
        sandbox.entities.byId[e.id] = {
            ...cur,
            missionId,
            state: resolvedType === MISSION_TYPES.MOVE_TO_POINT ? ENTITY_STATES.MOVING : ENTITY_STATES.ATTACKING,
        };
        markPendingRenderEntityDelta(sandbox.render, e.id);
    });
    sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId));

    appendMissionEvent(sandbox, {
        type: 'mission_started',
        missionId,
        factionId,
        territoryIds: [probe.regionId].filter(Boolean),
        message: resolvedType === MISSION_TYPES.MOVE_TO_POINT
            ? `军团向坐标 (${Math.round(tx * 1000)}, ${Math.round(ty * 1000)}) 机动。`
            : `军团向坐标 (${Math.round(tx * 1000)}, ${Math.round(ty * 1000)}) 展开战线推进。`,
        occurredAtMs: nowMs,
    });

    return { ok: true, mission };
}
