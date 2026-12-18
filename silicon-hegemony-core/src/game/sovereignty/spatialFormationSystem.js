/**
 * @file spatialFormationSystem.js
 * @description 纯自由坐标军团任务编排器与统一导出门面：
 * - 定位与边界约束见 spatialFormationPositioning.js；
 * - 指令下发见 spatialPointOrders.js；
 * - 对称空间交火与防守反推见 spatialPointCombat.js；
 * - 本模块负责每 tick 推进 MOVE_TO_POINT 行军与 ADVANCE_TO_POINT 无抵抗/交火扩张。
 */

import {
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { getAttackerSpearheadWeight } from '../combat/frontlineSectors.js';
import { getAlliedFactionIds, summarizeDiplomacy } from '../diplomacySystem.js';
import {
    expandSovereigntyFrontier,
    findNearestControlledPoint,
    getBaseMapRaster,
    querySovereigntyAtPlane,
} from './sovereigntyField.js';
import { syncDerivedTerritoriesAndSitesFromSovereignty } from './worldSites.js';
import {
    clampPlane01,
    enforceFormationSpatialBounds,
    ensureFormationSpatialCoordinates,
    getFormationPlanePos,
    isLiveGroundFormation,
} from './spatialFormationPositioning.js';
import { resolveSpatialPointEngagement } from './spatialPointCombat.js';
import { appendMissionEvent } from '../missions/missionState.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

export {
    ensureFormationSpatialCoordinates,
    getFormationPlanePos,
    enforceFormationSpatialBounds,
} from './spatialFormationPositioning.js';
export { createSpatialPointMission } from './spatialPointOrders.js';

const ENGAGEMENT_RADIUS_PLANE = 0.068;
const ARRIVAL_TOLERANCE_PLANE = 0.014;
const BASE_MARCH_SPEED_PER_SEC = 0.052;
const BASE_UNOPPOSED_ADVANCE_SPEED_PER_SEC = 0.036;

const TERRAIN_SPEED_MULT = Object.freeze({
    PLAINS: 1.08,
    URBAN: 0.96,
    DESERT: 0.92,
    FOREST: 0.82,
    SWAMP: 0.68,
    MOUNTAINS: 0.60,
    MOUNTAIN: 0.60,
});

function stepMoveToPointMission(state, {
    mission,
    attackers,
    tx,
    ty,
    allies,
    sec,
    touchedTerritories,
    releaseAndFinish,
}) {
    const sandbox = state.totalWarSandbox;
    const entitiesById = sandbox.entities.byId;
    const missionsById = sandbox.missions.byId;
    let allArrived = true;
    let bestDist = 0;

    attackers.forEach((unit) => {
        const [ux, uy] = getFormationPlanePos(state, unit);
        const dx = tx - ux;
        const dy = ty - uy;
        const dist = Math.hypot(dx, dy);
        if (dist <= ARRIVAL_TOLERANCE_PLANE) return;
        allArrived = false;

        const curProbe = querySovereigntyAtPlane(state, ux, uy);
        const speedMult = TERRAIN_SPEED_MULT[String(curProbe.terrain || 'PLAINS').toUpperCase()] ?? 1.0;
        const step = Math.min(dist, BASE_MARCH_SPEED_PER_SEC * speedMult * sec);
        const candX = clampPlane01(ux + (dx / dist) * step);
        const candY = clampPlane01(uy + (dy / dist) * step);
        const candProbe = querySovereigntyAtPlane(state, candX, candY);

        let nextX = ux;
        let nextY = uy;
        let nextRegionId = unit.territoryId;

        const candFriendly = candProbe.isLand && (
            candProbe.ownerFactionId === mission.factionId
            || (candProbe.ownerFactionId && allies.includes(candProbe.ownerFactionId))
        );
        if (candFriendly) {
            nextX = candX;
            nextY = candY;
            if (candProbe.regionId) nextRegionId = candProbe.regionId;
        } else {
            const safe = findNearestControlledPoint(state, mission.factionId, candX, candY, {
                alliedIds: allies,
                maxRadiusCells: 10,
            });
            if (safe && Math.hypot(safe.planeX - tx, safe.planeY - ty) < dist - 0.001) {
                nextX = safe.planeX;
                nextY = safe.planeY;
                const sp = querySovereigntyAtPlane(state, nextX, nextY);
                if (sp.regionId) nextRegionId = sp.regionId;
            } else {
                allArrived = true;
                return;
            }
        }

        if (unit.territoryId) touchedTerritories.add(unit.territoryId);
        if (nextRegionId) touchedTerritories.add(nextRegionId);
        entitiesById[unit.id] = {
            ...unit,
            territoryId: nextRegionId,
            spatial: {
                planeX: Number(nextX.toFixed(5)),
                planeY: Number(nextY.toFixed(5)),
                headingX: Number((dx / dist).toFixed(4)),
                headingY: Number((dy / dist).toFixed(4)),
            },
        };
        markPendingRenderEntityDelta(sandbox.render, unit.id);
        bestDist = Math.max(bestDist, Math.hypot(tx - nextX, ty - nextY));
    });

    if (allArrived) {
        releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, '军团已抵达目标坐标阵地。');
    } else {
        const initDist = Math.max(0.02, Number(mission.metadata?.initialDistance) || 0.15);
        missionsById[mission.id] = {
            ...mission,
            progress: Number(Math.max(0.05, Math.min(0.98, 1 - bestDist / initDist)).toFixed(3)),
        };
    }
}

export function advanceSpatialPointMissions(state, deltaMs = 1000, nowMs = 0) {
    if (!state?.sovereigntyField || !state?.totalWarSandbox?.missions?.byId) {
        return { activeCount: 0, sovereigntyChanged: false };
    }
    ensureFormationSpatialCoordinates(state);

    const sandbox = state.totalWarSandbox;
    const entitiesById = sandbox.entities.byId;
    const missionsById = sandbox.missions.byId;
    const sec = Math.max(0.1, Math.min(3.5, (Number(deltaMs) || 1000) / 1000));
    const raster = getBaseMapRaster(state.campaignMap);
    if (!raster) return { activeCount: 0, sovereigntyChanged: false };

    const pointMissions = Object.values(missionsById).filter((m) => (
        m
        && (m.status === MISSION_STATUSES.RUNNING || m.status === MISSION_STATUSES.PREPARING)
        && (m.type === MISSION_TYPES.MOVE_TO_POINT || m.type === MISSION_TYPES.ADVANCE_TO_POINT)
    ));

    if (pointMissions.length === 0) {
        if (state.sovereigntyField.activeFrontCells?.length > 0) {
            state.sovereigntyField = { ...state.sovereigntyField, activeFrontCells: [] };
        }
        return { activeCount: 0, sovereigntyChanged: false };
    }

    const atWarCache = new Map();
    const alliedCache = new Map();
    const getAtWarSet = (fid) => {
        if (!atWarCache.has(fid)) atWarCache.set(fid, new Set(summarizeDiplomacy(state, fid)?.atWarWith ?? []));
        return atWarCache.get(fid);
    };
    const getAllies = (fid) => {
        if (!alliedCache.has(fid)) alliedCache.set(fid, getAlliedFactionIds(state, fid));
        return alliedCache.get(fid);
    };

    const allLiveGround = Object.values(entitiesById).filter(isLiveGroundFormation);
    let sovereigntyChanged = false;
    let missionListDirty = false;
    const activeFrontCells = [];
    const touchedTerritories = new Set();

    const releaseAndFinish = (mission, status, reasonText) => {
        missionsById[mission.id] = {
            ...mission,
            status,
            progress: status === MISSION_STATUSES.COMPLETED ? 1 : mission.progress,
            metadata: { ...(mission.metadata || {}), completedAtMs: nowMs, finishReason: reasonText },
        };
        (mission.assignedEntityIds || []).forEach((eid) => {
            const e = entitiesById[eid];
            if (!e || e.state === ENTITY_STATES.DEAD) return;
            entitiesById[eid] = { ...e, state: ENTITY_STATES.IDLE, missionId: e.missionId === mission.id ? null : e.missionId };
            markPendingRenderEntityDelta(sandbox.render, eid);
        });
        appendMissionEvent(sandbox, {
            type: status === MISSION_STATUSES.COMPLETED ? 'mission_completed' : 'mission_failed',
            missionId: mission.id,
            factionId: mission.factionId,
            territoryIds: [mission.targetTerritoryId].filter(Boolean),
            message: reasonText,
            occurredAtMs: nowMs,
        });
        missionListDirty = true;
    };

    for (let mi = 0; mi < pointMissions.length; mi += 1) {
        const mission = pointMissions[mi];
        const attackers = (mission.assignedEntityIds || []).map((id) => entitiesById[id]).filter(isLiveGroundFormation);
        if (attackers.length === 0) {
            releaseAndFinish(mission, MISSION_STATUSES.FAILED, '执行任务的编队已丧失战斗力。');
            continue;
        }

        const tx = clampPlane01(mission.metadata?.targetPlaneX);
        const ty = clampPlane01(mission.metadata?.targetPlaneY);
        const allies = getAllies(mission.factionId);
        const atWarSet = getAtWarSet(mission.factionId);

        if (mission.type === MISSION_TYPES.MOVE_TO_POINT) {
            stepMoveToPointMission(state, { mission, attackers, tx, ty, allies, sec, touchedTerritories, releaseAndFinish });
            continue;
        }

        const [ox, oy] = attackers.reduce((acc, u) => {
            const [ux, uy] = getFormationPlanePos(state, u);
            return [acc[0] + ux / attackers.length, acc[1] + uy / attackers.length];
        }, [0, 0]);
        const distToTarget = Math.hypot(tx - ox, ty - oy);
        const targetProbe = querySovereigntyAtPlane(state, tx, ty);
        const nearbyEnemies = allLiveGround.filter((e) => {
            if (!e.factionId || e.factionId === mission.factionId || allies.includes(e.factionId)) return false;
            const hostile = atWarSet.has(e.factionId) || (targetProbe.ownerFactionId === e.factionId && targetProbe.ownerFactionId !== null);
            if (!hostile) return false;
            const [ex, ey] = getFormationPlanePos(state, e);
            return Math.hypot(ex - ox, ey - oy) <= ENGAGEMENT_RADIUS_PLANE || Math.hypot(ex - tx, ey - ty) <= ENGAGEMENT_RADIUS_PLANE * 0.7;
        });

        const curProbe = querySovereigntyAtPlane(state, ox, oy);
        const terrainSpeed = TERRAIN_SPEED_MULT[String(curProbe.terrain || 'PLAINS').toUpperCase()] ?? 1.0;
        const totalAttackerPower = attackers.reduce((s, u) => s + getAttackerSpearheadWeight(u) * (getFormationStanceModifiers(u).attackMult ?? 1), 0);

        if (nearbyEnemies.length > 0) {
            const combatFlipped = resolveSpatialPointEngagement(state, {
                mission, attackers, nearbyEnemies, totalAttackerPower, ox, oy, tx, ty,
                targetProbe, terrainSpeed, sec, nowMs, atWarSet, allies,
                activeFrontCells, touchedTerritories, releaseAndFinish,
            });
            if (combatFlipped) sovereigntyChanged = true;
            continue;
        }

        const cellBudget = Math.max(8, Math.min(34, Math.round((10 + totalAttackerPower * 2.4) * terrainSpeed * sec)));
        const expRes = expandSovereigntyFrontier(state, {
            factionId: mission.factionId,
            originPlaneX: ox,
            originPlaneY: oy,
            targetPlaneX: tx,
            targetPlaneY: ty,
            budgetCells: cellBudget,
            searchRadiusCells: 22,
            atWarFactionIds: atWarSet,
            alliedFactionIds: allies,
        });
        if (expRes.flippedCount > 0) {
            sovereigntyChanged = true;
            expRes.flippedCells.slice(0, 6).forEach(([fx, fy]) => activeFrontCells.push([fx, fy]));
        }

        const moveStep = BASE_UNOPPOSED_ADVANCE_SPEED_PER_SEC * terrainSpeed * sec;
        attackers.forEach((u) => {
            const [ux, uy] = getFormationPlanePos(state, u);
            const goalX = expRes.flippedCount > 0 ? expRes.leadingPlaneX : tx;
            const goalY = expRes.flippedCount > 0 ? expRes.leadingPlaneY : ty;
            const dx = goalX - ux;
            const dy = goalY - uy;
            const d = Math.hypot(dx, dy);
            if (d < 0.002) return;
            const step = Math.min(d, moveStep);
            const safe = findNearestControlledPoint(state, mission.factionId, clampPlane01(ux + (dx / d) * step), clampPlane01(uy + (dy / d) * step), {
                alliedIds: allies,
                maxRadiusCells: 8,
            });
            if (safe) {
                const sp = querySovereigntyAtPlane(state, safe.planeX, safe.planeY);
                if (u.territoryId) touchedTerritories.add(u.territoryId);
                if (sp.regionId) touchedTerritories.add(sp.regionId);
                entitiesById[u.id] = {
                    ...u,
                    territoryId: sp.regionId || u.territoryId,
                    spatial: { planeX: safe.planeX, planeY: safe.planeY, headingX: Number((dx / d).toFixed(4)), headingY: Number((dy / d).toFixed(4)) },
                };
                markPendingRenderEntityDelta(sandbox.render, u.id);
            }
        });

        if ((expRes.reachedTarget && distToTarget <= ARRIVAL_TOLERANCE_PLANE * 2.2) || expRes.blockedByNonHostile) {
            releaseAndFinish(
                mission,
                MISSION_STATUSES.COMPLETED,
                expRes.blockedByNonHostile ? '已推进至非交战国边境线，战线自动止步并完成划界驻防。' : '军团已完成目标坐标范围占领并转入就地防卫。',
            );
            continue;
        }
        if (expRes.flippedCount === 0 && distToTarget <= ARRIVAL_TOLERANCE_PLANE * 2.0) {
            releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, '军团已抵达目标坐标并巩固控制区。');
            continue;
        }
        const stallTicks = expRes.flippedCount === 0 ? ((mission.metadata?.stallTicks || 0) + 1) : 0;
        if (stallTicks >= 3) {
            releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, '前方已无可扩展空间，战线停驻并完结推进任务。');
            continue;
        }
        const initDist = Math.max(0.02, Number(mission.metadata?.initialDistance) || 0.15);
        missionsById[mission.id] = {
            ...mission,
            progress: Number(Math.max(0.05, Math.min(0.97, 1 - distToTarget / initDist)).toFixed(3)),
            metadata: { ...(mission.metadata || {}), stallTicks },
        };
    }

    if (sovereigntyChanged || activeFrontCells.length > 0) {
        state.sovereigntyField = { ...state.sovereigntyField, activeFrontCells: activeFrontCells.slice(0, 64) };
    }
    if (sovereigntyChanged) {
        syncDerivedTerritoriesAndSitesFromSovereignty(state, nowMs);
        enforceFormationSpatialBounds(state, nowMs);
    }
    if (missionListDirty) {
        sandbox.missions = indexMissions(Object.values(missionsById));
    }
    if (touchedTerritories.size > 0) {
        sandbox.entities = indexWorldEntities(Object.values(entitiesById));
        touchedTerritories.forEach((tid) => {
            if (!Object.isFrozen(state.territories?.[tid])) {
                syncTerritoryArmyFromLiveFormations(state, tid);
            }
        });
    }

    return { activeCount: pointMissions.length, sovereigntyChanged };
}
