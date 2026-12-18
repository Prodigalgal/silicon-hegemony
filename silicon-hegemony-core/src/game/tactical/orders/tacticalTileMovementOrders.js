import {
    ensureFormationTileAnchors,
    findFriendlyTilePath,
    isLiveGroundFormationEntity,
    pickDefaultTileForState,
} from '../tacticalTilePathfinding.js';
import { createMission, ENTITY_STATES, indexMissions, indexWorldEntities, MISSION_STATUSES, MISSION_TYPES } from '../../totalWarSandboxSchema.js';
import {
    getTileOwner,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    isTileControlledByFactionOrAlly,
    pickTileAtPlane,
} from '../tacticalTileState.js';
import { getAlliedFactionIds, isAtWar } from '../../diplomacySystem.js';
import { makeHexKey } from '../../campaignMap/hexGridMath.js';
import { allocateFormationsAcrossFrontline } from '../tacticalFrontlines.js';
import { nextMissionId } from '../../missions/missionOrders.js';
import { markPendingRenderEntityDelta } from '../../../engine/renderDeltaTracker.js';
import { appendMissionEvent } from '../../missions/missionState.js';
import { computeRouteRailCoverage } from '../tacticalRailNetwork.js';
import { consumeFormationAp, readFormationApState } from '../../formations/formationApRules.js';

function pickEligibleGroundUnits(state, factionId, entityIds = [], sourceStateIds = [], targetTile = null) {
    const entitiesById = state?.totalWarSandbox?.entities?.byId || {};
    const tilesById = state?.campaignMap?.tilesById || {};
    const requested = Array.isArray(entityIds) && entityIds.length > 0 ? entityIds : null;

    if (requested) {
        return requested
            .map((id) => entitiesById[id])
            .filter((e) => (
                isLiveGroundFormationEntity(e)
                && e.factionId === factionId
                && e.tileId
                && tilesById[e.tileId]
            ));
    }

    const srcSet = Array.isArray(sourceStateIds) && sourceStateIds.length > 0 ? new Set(sourceStateIds) : null;
    const idleCandidates = Object.values(entitiesById).filter((e) => (
        isLiveGroundFormationEntity(e)
        && e.factionId === factionId
        && e.state === ENTITY_STATES.IDLE
        && !e.missionId
        && e.tileId
        && tilesById[e.tileId]
        && (!srcSet || srcSet.has(e.territoryId))
    ));
    if (targetTile) {
        idleCandidates.sort((a, b) => {
            const ta = tilesById[a.tileId];
            const tb = tilesById[b.tileId];
            const da = ta ? Math.hypot(ta.planeX - targetTile.planeX, ta.planeY - targetTile.planeY) : 9;
            const db = tb ? Math.hypot(tb.planeX - targetTile.planeX, tb.planeY - targetTile.planeY) : 9;
            return da - db;
        });
    }
    return idleCandidates.slice(0, srcSet ? 4 : 2);
}

function detachEntitiesFromPreviousMissions(sandbox, entities) {
    const missionsById = sandbox.missions.byId;
    const entitiesById = sandbox.entities.byId;
    const touchedMissions = new Set();

    entities.forEach((unit) => {
        if (unit.missionId && missionsById[unit.missionId]) {
            const prev = missionsById[unit.missionId];
            const rem = (prev.assignedEntityIds || []).filter((eid) => eid !== unit.id);
            missionsById[prev.id] = {
                ...prev,
                assignedEntityIds: rem,
                status: rem.length === 0 ? MISSION_STATUSES.CANCELLED : prev.status,
            };
            touchedMissions.add(prev.id);
        }
        entitiesById[unit.id] = { ...unit, missionId: null, state: ENTITY_STATES.IDLE };
    });

    return touchedMissions.size > 0;
}

/**
 * 统一创建细粒度战术微地块任务（MOVE_TO_TILE / ASSAULT_TILE / FRONTLINE_ADVANCE）。
 */
export function createTacticalTileMission(state, {
    factionId,
    entityIds = [],
    sourceStateIds = [],
    targetTileId = null,
    targetQ = null,
    targetR = null,
    targetStateId = null,
    targetPlaneX = null,
    targetPlaneY = null,
    missionType = MISSION_TYPES.ASSAULT_TILE,
    createdBy = 'player',
    reason = '',
    nowMs = 0,
} = {}) {
    if (!hasTacticalTileMap(state) || !state?.totalWarSandbox?.missions?.byId) {
        return { ok: false, errors: ['当前地图未启用战术微地块系统。'] };
    }
    if (!factionId || !state.factions?.[factionId]) {
        return { ok: false, errors: ['无效的指挥势力。'] };
    }

    ensureFormationTileAnchors(state);
    const { tilesById, regionsById = {}, tileAdjacencyById = {}, hexGrid = null } = state.campaignMap;
    const allies = getAlliedFactionIds(state, factionId);

    // 解析目标微地块（兼容 tileId / 六角轴向坐标 (q, r) / 平面坐标 / stateId）
    let resolvedTile = targetTileId ? tilesById[targetTileId] : null;
    if (!resolvedTile && Number.isInteger(Number(targetQ)) && Number.isInteger(Number(targetR)) && targetQ !== null && targetR !== null && hexGrid?.tileIdByHexKey) {
        const tidFromHex = hexGrid.tileIdByHexKey[makeHexKey(Number(targetQ), Number(targetR))];
        if (tidFromHex) resolvedTile = tilesById[tidFromHex] || null;
    }
    if (!resolvedTile && Number.isFinite(Number(targetPlaneX)) && Number.isFinite(Number(targetPlaneY))) {
        resolvedTile = pickTileAtPlane(state.campaignMap, Number(targetPlaneX), Number(targetPlaneY));
    }
    let resolvedStateId = targetStateId || resolvedTile?.stateId || null;
    if (!resolvedTile && resolvedStateId && regionsById[resolvedStateId]) {
        const reg = regionsById[resolvedStateId];
        if (missionType === MISSION_TYPES.MOVE_TO_TILE) {
            const defTid = pickDefaultTileForState(state, resolvedStateId, factionId, { preferFrontline: false });
            resolvedTile = defTid ? tilesById[defTid] : null;
        } else {
            // 优先选目标省内与己方接壤的微地块，否则选省会核心格（跳过不可通行山脉）
            const borderTileId = (reg.tileIds || []).find((tid) => {
                if (isImpassableObstacleTile(tilesById[tid])) return false;
                const o = getTileOwner(state, tid);
                if (isTileControlledByFactionOrAlly(state, tid, factionId, allies)) return false;
                if (o && !isAtWar(state, factionId, o)) return false;
                return (tileAdjacencyById[tid] || []).some((nb) => !isImpassableObstacleTile(tilesById[nb]) && isTileControlledByFactionOrAlly(state, nb, factionId, allies));
            });
            const fallbackTid = (reg.hubTileId && !isImpassableObstacleTile(tilesById[reg.hubTileId]))
                ? reg.hubTileId
                : (reg.tileIds || []).find((tid) => !isImpassableObstacleTile(tilesById[tid]));
            resolvedTile = tilesById[borderTileId || fallbackTid || reg.tileIds?.[0]] || null;
        }
    }

    if (!resolvedTile) {
        return { ok: false, errors: ['未定位到有效的陆地目标微地块。'] };
    }
    if (isImpassableObstacleTile(resolvedTile)) {
        return { ok: false, errors: ['山脉地块属于不可通行障碍，无法占领、驻扎或直接穿行，陆军需绕道机动。'] };
    }
    resolvedStateId = resolvedStateId || resolvedTile.stateId;

    const targetOwner = getTileOwner(state, resolvedTile.id);
    const targetIsFriendly = isTileControlledByFactionOrAlly(state, resolvedTile.id, factionId, allies);
    let effectiveType = missionType;
    if (effectiveType === MISSION_TYPES.MOVE_TO_TILE && !targetIsFriendly) {
        effectiveType = MISSION_TYPES.ASSAULT_TILE;
    } else if (effectiveType === MISSION_TYPES.ASSAULT_TILE && targetIsFriendly) {
        effectiveType = MISSION_TYPES.MOVE_TO_TILE;
    }

    // 严格外交约束：对和平/停火第三方实控微地块禁止擅自越界进攻
    if (effectiveType !== MISSION_TYPES.MOVE_TO_TILE && targetOwner && !targetIsFriendly && !isAtWar(state, factionId, targetOwner)) {
        const ownerName = state.factions?.[targetOwner]?.name || targetOwner;
        return { ok: false, errors: [`目标微地块由非交战势力「${ownerName}」控制，请先宣战再发起进攻。`] };
    }

    const units = pickEligibleGroundUnits(state, factionId, entityIds, sourceStateIds, resolvedTile);
    if (units.length === 0) {
        return { ok: false, errors: ['没有可调遣的空闲陆军编队。'] };
    }

    const sandbox = state.totalWarSandbox;
    const missionsById = sandbox.missions.byId;
    const entitiesById = sandbox.entities.byId;
    detachEntitiesFromPreviousMissions(sandbox, units);

    // 1. 集团军多角度战线推进：自动为各师分派不同接敌进攻口与主攻目标微地块
    if (effectiveType === MISSION_TYPES.FRONTLINE_ADVANCE) {
        const effectiveEnemyId = targetOwner && !targetIsFriendly ? targetOwner : null;
        const allocations = allocateFormationsAcrossFrontline(state, factionId, units.map((u) => u.id), {
            targetStateId: resolvedStateId,
            targetTileId: resolvedTile.id,
            enemyFactionId: effectiveEnemyId,
        });
        if (allocations.length === 0) {
            return { ok: false, errors: ['当前陆路无法接敌该目标战线，请先打通相邻通道或使用两栖登陆。'] };
        }

        // 将共享同一 (stagingTileId -> targetTileId) 轴线的师归并为一个协同任务，不同方向形成多路并行钳击！
        const byAxis = new Map();
        allocations.forEach((alloc) => {
            const axisKey = `${alloc.stagingTileId}->${alloc.targetTileId}`;
            if (!byAxis.has(axisKey)) {
                byAxis.set(axisKey, {
                    stagingTileId: alloc.stagingTileId,
                    targetTileId: alloc.targetTileId,
                    targetStateId: alloc.targetStateId,
                    unitPathsById: {},
                    unitIds: [],
                });
            }
            const bucket = byAxis.get(axisKey);
            bucket.unitIds.push(alloc.formationId);
            bucket.unitPathsById[alloc.formationId] = alloc.pathToStaging;
        });

        const createdMissions = [];
        byAxis.forEach((bucket) => {
            const dstTile = tilesById[bucket.targetTileId];
            const firstUnit = entitiesById[bucket.unitIds[0]];
            const missionId = nextMissionId(state, 'frontline_advance');
            const mission = createMission({
                id: missionId,
                type: MISSION_TYPES.FRONTLINE_ADVANCE,
                factionId,
                status: MISSION_STATUSES.RUNNING,
                sourceTerritoryIds: [...new Set(bucket.unitIds.map((id) => entitiesById[id]?.territoryId).filter(Boolean))],
                targetTerritoryId: bucket.targetStateId || dstTile?.stateId || resolvedStateId,
                assignedEntityIds: bucket.unitIds,
                progress: 0,
                startedAtMs: nowMs,
                metadata: {
                    createdBy,
                    reason: reason || `集团军多角度推进至 ${dstTile?.name || bucket.targetTileId}`,
                    targetTileId: bucket.targetTileId,
                    targetStateId: bucket.targetStateId || resolvedStateId,
                    stagingTileId: bucket.stagingTileId,
                    unitPathsById: bucket.unitPathsById,
                    targetPlaneX: dstTile?.planeX ?? resolvedTile.planeX,
                    targetPlaneY: dstTile?.planeY ?? resolvedTile.planeY,
                    originTileId: firstUnit?.tileId ?? null,
                    stepProgress: 0,
                    stallTicks: 0,
                },
            });
            missionsById[mission.id] = mission;
            bucket.unitIds.forEach((eid) => {
                const cur = entitiesById[eid];
                if (!cur) return;
                entitiesById[eid] = { ...cur, state: ENTITY_STATES.ATTACKING, missionId: mission.id };
                markPendingRenderEntityDelta(sandbox.render, eid);
            });
            createdMissions.push(mission);
        });

        sandbox.missions = indexMissions(Object.values(missionsById));
        sandbox.entities = indexWorldEntities(Object.values(entitiesById));
        appendMissionEvent(sandbox, {
            type: 'mission_started',
            missionId: createdMissions[0].id,
            factionId,
            territoryIds: [resolvedStateId].filter(Boolean),
            message: `集团军展开 ${createdMissions.length} 路战线协同推进（${units.length} 编队 -> ${state.territories?.[resolvedStateId]?.name || resolvedStateId}）。`,
            occurredAtMs: nowMs,
        });

        return { ok: true, mission: createdMissions[0], missions: createdMissions, axisCount: createdMissions.length };
    }

    // 2. 单格精确机动 (MOVE_TO_TILE) 或 单格指定突击 (ASSAULT_TILE)
    const unitPathsById = {};
    const validUnitIds = [];
    for (let i = 0; i < units.length; i += 1) {
        const u = units[i];
        if (effectiveType === MISSION_TYPES.MOVE_TO_TILE) {
            const path = findFriendlyTilePath(state, u.tileId, resolvedTile.id, factionId, { alliedIds: allies });
            if (path && path.length >= 1) {
                unitPathsById[u.id] = path;
                validUnitIds.push(u.id);
            }
        } else {
            const directAdj = (tileAdjacencyById[u.tileId] || []).includes(resolvedTile.id);
            if (directAdj) {
                unitPathsById[u.id] = [u.tileId];
                validUnitIds.push(u.id);
            } else {
                const path = findFriendlyTilePath(state, u.tileId, resolvedTile.id, factionId, {
                    alliedIds: allies,
                    allowTargetTile: true,
                });
                if (path && path.length >= 2) {
                    unitPathsById[u.id] = path.slice(0, -1); // 先沿己方地块走到接敌边缘格
                    validUnitIds.push(u.id);
                }
            }
        }
    }

    if (validUnitIds.length === 0) {
        return {
            ok: false,
            errors: [effectiveType === MISSION_TYPES.MOVE_TO_TILE
                ? '目标微地块与部队之间缺乏己方连通陆路。'
                : '部队无法经己方陆路接近该目标微地块。'],
        };
    }

    const leadMovePath = effectiveType === MISSION_TYPES.MOVE_TO_TILE && validUnitIds.length > 0
        ? unitPathsById[validUnitIds[0]]
        : null;
    const railCoverage = effectiveType === MISSION_TYPES.MOVE_TO_TILE && Array.isArray(leadMovePath)
        ? computeRouteRailCoverage(state, leadMovePath, factionId)
        : { isRailCorridor: false, railRatio: 0, speedMult: 1.0, apCost: 1.0 };

    const missionId = nextMissionId(state, effectiveType === MISSION_TYPES.MOVE_TO_TILE ? 'move_tile' : 'assault_tile');
    const mission = createMission({
        id: missionId,
        type: effectiveType,
        factionId,
        status: MISSION_STATUSES.RUNNING,
        sourceTerritoryIds: [...new Set(validUnitIds.map((id) => entitiesById[id]?.territoryId).filter(Boolean))],
        targetTerritoryId: resolvedTile.stateId,
        assignedEntityIds: validUnitIds,
        progress: 0,
        startedAtMs: nowMs,
        metadata: {
            createdBy,
            reason: reason || `${effectiveType === MISSION_TYPES.MOVE_TO_TILE ? (railCoverage.isRailCorridor ? '铁路快运至' : '机动至') : '突击'} ${resolvedTile.name}`,
            targetTileId: resolvedTile.id,
            targetStateId: resolvedTile.stateId,
            unitPathsById,
            targetPlaneX: resolvedTile.planeX,
            targetPlaneY: resolvedTile.planeY,
            usesRail: Boolean(railCoverage.isRailCorridor),
            railRatio: Number((railCoverage.railRatio || 0).toFixed(2)),
            railSpeedMult: railCoverage.speedMult,
            apCost: railCoverage.apCost,
            stepProgress: 0,
            stallTicks: 0,
        },
    });
    missionsById[mission.id] = mission;
    validUnitIds.forEach((eid) => {
        const cur = entitiesById[eid];
        if (!cur) return;
        const nextEntity = {
            ...cur,
            state: effectiveType === MISSION_TYPES.MOVE_TO_TILE ? ENTITY_STATES.MOVING : ENTITY_STATES.ATTACKING,
            missionId: mission.id,
        };
        if (effectiveType === MISSION_TYPES.MOVE_TO_TILE && railCoverage.apCost > 0) {
            const { ap } = readFormationApState(nextEntity);
            if (ap >= railCoverage.apCost) {
                consumeFormationAp(nextEntity, railCoverage.apCost);
            }
        }
        entitiesById[eid] = nextEntity;
        markPendingRenderEntityDelta(sandbox.render, eid);
    });
    sandbox.missions = indexMissions(Object.values(missionsById));
    sandbox.entities = indexWorldEntities(Object.values(entitiesById));

    appendMissionEvent(sandbox, {
        type: 'mission_started',
        missionId: mission.id,
        factionId,
        territoryIds: [resolvedTile.stateId].filter(Boolean),
        message: effectiveType === MISSION_TYPES.MOVE_TO_TILE
            ? `${validUnitIds.length} 支编队${railCoverage.isRailCorridor ? '沿铁路快运' : '向'} ${resolvedTile.name} 机动${railCoverage.isRailCorridor ? `（省50%AP · ${railCoverage.speedMult}x提速）` : ''}。`
            : `${validUnitIds.length} 支编队向 ${resolvedTile.name} 发起战术推进。`,
        occurredAtMs: nowMs,
    });

    return { ok: true, mission, missions: [mission], usesRail: Boolean(railCoverage.isRailCorridor), apCost: railCoverage.apCost };
}
