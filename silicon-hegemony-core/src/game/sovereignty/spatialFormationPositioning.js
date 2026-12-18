/**
 * @file spatialFormationPositioning.js
 * @description 军团真实连续地图坐标 (spatial.planeX, spatial.planeY) 初始化、查询与主权安全边界约束。
 */

import { ENTITY_CATEGORIES, ENTITY_STATES, indexWorldEntities } from '../totalWarSandboxSchema.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from '../formations/formationCatalog.js';
import { syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { getAlliedFactionIds } from '../diplomacySystem.js';
import { findNearestControlledPoint, querySovereigntyAtPlane } from './sovereigntyField.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

export function clampPlane01(v) {
    return Math.max(0.005, Math.min(0.995, Number(v) || 0.5));
}

function deterministicJitter(id) {
    let h = 2166136261;
    const s = String(id || '');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    const ang = ((h >>> 0) % 360) * (Math.PI / 180);
    const rad = 0.004 + (((h >>> 8) & 255) / 255) * 0.008;
    return [Math.cos(ang) * rad, Math.sin(ang) * rad];
}

export function isLiveGroundFormation(entity) {
    return Boolean(
        entity
        && entity.state !== ENTITY_STATES.DEAD
        && (entity.hp ?? 1) > 0
        && isFormationEntity(entity)
        && !isAirFormation(entity)
        && !isNavalFormation(entity)
        && (entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE),
    );
}

/**
 * 为所有编队初始化/补全真实连续地图坐标 (spatial.planeX, spatial.planeY)，
 * 并确保开局落点处于本势力主权覆盖范围内。
 */
export function ensureFormationSpatialCoordinates(state) {
    const entitiesById = state?.totalWarSandbox?.entities?.byId;
    const regionsById = state?.campaignMap?.regionsById;
    if (!entitiesById || !regionsById) return;

    for (const id in entitiesById) {
        if (!Object.hasOwn(entitiesById, id)) continue;
        const entity = entitiesById[id];
        if (!entity || entity.state === ENTITY_STATES.DEAD || !isFormationEntity(entity)) continue;
        if (Number.isFinite(entity.spatial?.planeX) && Number.isFinite(entity.spatial?.planeY)) {
            continue;
        }
        const reg = regionsById[entity.territoryId];
        if (!reg || !Number.isFinite(reg.planeX) || !Number.isFinite(reg.planeY)) continue;

        const [jx, jy] = deterministicJitter(entity.id);
        let px = clampPlane01(reg.planeX + jx);
        let py = clampPlane01(reg.planeY + jy);

        if (state.sovereigntyField && entity.factionId) {
            const probe = querySovereigntyAtPlane(state, px, py);
            if (!probe.isLand || probe.ownerFactionId !== entity.factionId) {
                const safe = findNearestControlledPoint(state, entity.factionId, reg.planeX, reg.planeY, {
                    maxRadiusCells: 24,
                    avoidBorderMargin: true,
                });
                if (safe) {
                    px = safe.planeX;
                    py = safe.planeY;
                }
            }
        }

        if (!Object.isFrozen(entity)) {
            entity.spatial = {
                planeX: Number(px.toFixed(5)),
                planeY: Number(py.toFixed(5)),
                headingX: 1,
                headingY: 0,
            };
        }
    }
}

export function getFormationPlanePos(state, entity) {
    if (Number.isFinite(entity?.spatial?.planeX) && Number.isFinite(entity?.spatial?.planeY)) {
        return [entity.spatial.planeX, entity.spatial.planeY];
    }
    const reg = state?.campaignMap?.regionsById?.[entity?.territoryId];
    if (reg && Number.isFinite(reg.planeX) && Number.isFinite(reg.planeY)) {
        return [reg.planeX, reg.planeY];
    }
    return [0.5, 0.5];
}

/**
 * 校验并保证所有存活地面编队永远停留在己方/同盟真实主权格内（绝不会飘进他人区块）。
 */
export function enforceFormationSpatialBounds(state, nowMs = 0) {
    if (!state?.sovereigntyField || !state?.totalWarSandbox?.entities?.byId) return false;
    const entitiesById = state.totalWarSandbox.entities.byId;
    const sandbox = state.totalWarSandbox;
    let anyMoved = false;
    const touchedTerritories = new Set();

    const alliedCache = new Map();
    const getAllies = (fid) => {
        if (!alliedCache.has(fid)) alliedCache.set(fid, getAlliedFactionIds(state, fid));
        return alliedCache.get(fid);
    };

    for (const id in entitiesById) {
        if (!Object.hasOwn(entitiesById, id)) continue;
        const entity = entitiesById[id];
        if (!isLiveGroundFormation(entity) || !entity.factionId) continue;

        const [px, py] = getFormationPlanePos(state, entity);
        const probe = querySovereigntyAtPlane(state, px, py);
        const allies = getAllies(entity.factionId);
        const inFriendly = probe.isLand && (
            probe.ownerFactionId === entity.factionId
            || (probe.ownerFactionId && allies.includes(probe.ownerFactionId))
        );

        let nextPx = px;
        let nextPy = py;
        let nextRegionId = probe.regionId || entity.territoryId;

        if (!inFriendly) {
            const safe = findNearestControlledPoint(state, entity.factionId, px, py, {
                alliedIds: allies,
                maxRadiusCells: 48,
                avoidBorderMargin: false,
            });
            if (safe) {
                nextPx = safe.planeX;
                nextPy = safe.planeY;
                const safeProbe = querySovereigntyAtPlane(state, nextPx, nextPy);
                if (safeProbe.regionId) nextRegionId = safeProbe.regionId;
            } else {
                entitiesById[id] = {
                    ...entity,
                    hp: 0,
                    state: ENTITY_STATES.DEAD,
                    missionId: null,
                    metadata: {
                        ...(entity.metadata || {}),
                        shattered: true,
                        annihilatedReason: 'encircled',
                        annihilatedAtMs: nowMs,
                    },
                };
                if (entity.territoryId) touchedTerritories.add(entity.territoryId);
                markPendingRenderEntityDelta(sandbox.render, id);
                anyMoved = true;
                continue;
            }
        }

        const posChanged = Math.abs(nextPx - px) > 1e-4 || Math.abs(nextPy - py) > 1e-4;
        const regionChanged = nextRegionId && nextRegionId !== entity.territoryId;
        if (posChanged || regionChanged || !entity.spatial) {
            if (entity.territoryId) touchedTerritories.add(entity.territoryId);
            if (nextRegionId) touchedTerritories.add(nextRegionId);
            entitiesById[id] = {
                ...entity,
                territoryId: nextRegionId || entity.territoryId,
                spatial: {
                    ...(entity.spatial || {}),
                    planeX: Number(nextPx.toFixed(5)),
                    planeY: Number(nextPy.toFixed(5)),
                },
            };
            markPendingRenderEntityDelta(sandbox.render, id);
            anyMoved = true;
        }
    }

    if (anyMoved) {
        sandbox.entities = indexWorldEntities(Object.values(entitiesById));
        touchedTerritories.forEach((tid) => {
            if (!Object.isFrozen(state.territories?.[tid])) {
                syncTerritoryArmyFromLiveFormations(state, tid);
            }
        });
    }
    return anyMoved;
}
