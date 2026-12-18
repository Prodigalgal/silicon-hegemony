/**
 * @file tacticalTileCombat.js
 * @description 路线 A 战术微地块每 tick 行军、多角度夹击交火、占领翻色、包围合围与停火划界引擎：
 *              1. 严格守卫非交战国边界（多方竞争中立省时自动沿共享矢量微地块边完美瓜分停驻）；
 *              2. 支持多路协同钳击加成 (+15%~+45%)、河道渡河惩罚、微地块工事、包围断补惩罚 (-40%) 与守军反推；
 *              3. 停火时冻结精确实控线 (Line of Control)，立即停止所有敌对交火，零残留斜纹。
 */

import {
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { getAlliedFactionIds, isAtWar } from '../diplomacySystem.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { getAttackerSpearheadWeight } from '../combat/frontlineSectors.js';
import { appendMissionEvent } from '../missions/missionState.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import {
    cloneTacticalTilesForMutation,
    getTileOwner,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    isTileControlledByFactionOrAlly,
    syncMacroStatesFromTacticalTiles,
} from './tacticalTileState.js';
import {
    enforceFormationTileBounds,
    ensureFormationTileAnchors,
    findFriendlyTilePath,
    isLiveGroundFormationEntity,
} from './tacticalTilePathfinding.js';
import { computeTacticalBattleModifiers } from './tacticalFrontlines.js';
import { makeTileEdgeKey } from '../campaignMap/hexPathing.js';
import {
    RAIL_TROOP_SPEED_MULT,
    damageRailAtTile,
    getActiveRailEdgeSet,
} from './tacticalRailNetwork.js';

const TILE_MISSION_TYPES = new Set([
    MISSION_TYPES.MOVE_TO_TILE,
    MISSION_TYPES.ASSAULT_TILE,
    MISSION_TYPES.FRONTLINE_ADVANCE,
]);

const TERRAIN_HOP_SEC = Object.freeze({
    PLAINS: 1.6,
    URBAN: 1.8,
    DESERT: 1.9,
    FOREST: 2.2,
    SWAMP: 2.7,
    MOUNTAINS: 3.1,
    MOUNTAIN: 3.1,
});

function getUnitSpeedMult(entity) {
    const branch = entity?.metadata?.formationBranch || '';
    if (branch === 'armored_division' || branch === 'mechanized_corps') return 1.35;
    if (branch === 'artillery_brigade') return 0.85;
    return 1.0;
}

function getUnitCombatPower(entity) {
    const hpRatio = Math.max(0.12, (Number(entity?.hp) || 1) / Math.max(1, Number(entity?.maxHp) || 1));
    const spearhead = getAttackerSpearheadWeight(entity) || 1;
    const stanceMod = getFormationStanceModifiers(entity);
    return {
        attack: Math.max(0.4, spearhead * hpRatio * (stanceMod.attackMult ?? 1)),
        defense: Math.max(0.4, spearhead * hpRatio * (stanceMod.defenseMult ?? 1)),
    };
}

function moveUnitToTile(state, entity, destTile, touchedStates, nowMs = 0) {
    const sandbox = state.totalWarSandbox;
    const entitiesById = sandbox.entities.byId;
    const prevTile = state.campaignMap.tilesById?.[entity.tileId];
    const dx = prevTile ? (destTile.planeX - prevTile.planeX) : 1;
    const dy = prevTile ? (destTile.planeY - prevTile.planeY) : 0;
    const len = Math.hypot(dx, dy) || 1;

    if (entity.territoryId) touchedStates.add(entity.territoryId);
    if (destTile.stateId) touchedStates.add(destTile.stateId);

    const updated = {
        ...entity,
        tileId: destTile.id,
        territoryId: destTile.stateId,
        spatial: {
            planeX: destTile.planeX,
            planeY: destTile.planeY,
            headingX: Number((dx / len).toFixed(4)),
            headingY: Number((dy / len).toFixed(4)),
            lastMovedFromTileId: entity.tileId || null,
            lastMovedAtMs: nowMs,
        },
    };
    entitiesById[entity.id] = updated;
    markPendingRenderEntityDelta(sandbox.render, entity.id);
    return updated;
}

function pickNextFrontlineTargetTile(state, unitTileId, factionId, targetStateId, allies) {
    const { tileAdjacencyById = {}, tilesById = {}, regionsById = {} } = state.campaignMap;
    const nbs = tileAdjacencyById[unitTileId] || [];
    const targetReg = targetStateId ? regionsById[targetStateId] : null;
    const targetHub = targetReg?.hubTileId ? tilesById[targetReg.hubTileId] : null;

    const validAdj = nbs.filter((nbId) => {
        if (isImpassableObstacleTile(tilesById[nbId])) return false;
        const o = getTileOwner(state, nbId);
        if (isTileControlledByFactionOrAlly(state, nbId, factionId, allies)) return false;
        if (o && !isAtWar(state, factionId, o)) return false;
        if (targetStateId && tilesById[nbId]?.stateId !== targetStateId) {
            // 若本省内仍有可打微地块，优先打目标省；否则可顺势打通进入目标省的相邻敌格
            return false;
        }
        return true;
    });

    if (validAdj.length > 0) {
        validAdj.sort((a, b) => {
            const ta = tilesById[a];
            const tb = tilesById[b];
            const hubBonusA = ta?.isHub ? -0.05 : 0;
            const hubBonusB = tb?.isHub ? -0.05 : 0;
            const da = targetHub && ta ? Math.hypot(ta.planeX - targetHub.planeX, ta.planeY - targetHub.planeY) : 0;
            const db = targetHub && tb ? Math.hypot(tb.planeX - targetHub.planeX, tb.planeY - targetHub.planeY) : 0;
            return (da + hubBonusA) - (db + hubBonusB);
        });
        return { nextTargetTileId: validAdj[0], pathToStaging: [unitTileId] };
    }

    // 目标省里还有未占领但未直连当前格的敌/中立微地块 -> 找经己方陆路可达的下一个接敌口（跳过山脉障碍）
    if (targetReg && Array.isArray(targetReg.tileIds)) {
        const remaining = targetReg.tileIds.filter((tid) => {
            if (isImpassableObstacleTile(tilesById[tid])) return false;
            const o = getTileOwner(state, tid);
            return !isTileControlledByFactionOrAlly(state, tid, factionId, allies) && (!o || isAtWar(state, factionId, o));
        });
        for (let i = 0; i < remaining.length; i += 1) {
            const cand = remaining[i];
            const path = findFriendlyTilePath(state, unitTileId, cand, factionId, {
                alliedIds: allies,
                allowTargetTile: true,
                maxSteps: 28,
            });
            if (path && path.length >= 2) {
                return { nextTargetTileId: cand, pathToStaging: path.slice(0, -1) };
            }
        }
    }

    return null;
}

/**
 * 每 tick 推进全部战术微地块行军、单格突击与多角度集团军战线推进任务。
 */
export function advanceTacticalTileMissions(state, deltaMs = 1000, nowMs = 0) {
    if (!hasTacticalTileMap(state) || !state?.totalWarSandbox?.missions?.byId) {
        return { activeCount: 0, tilesChanged: false };
    }
    ensureFormationTileAnchors(state);

    const sandbox = state.totalWarSandbox;
    const entitiesById = sandbox.entities.byId;
    const missionsById = sandbox.missions.byId;
    const { tilesById, tileAdjacencyById = {} } = state.campaignMap;
    const activeRailSet = getActiveRailEdgeSet(state);
    const railEdgeSet = activeRailSet.size > 0 ? activeRailSet : null;
    const sec = Math.max(0.1, Math.min(3.5, (Number(deltaMs) || 1000) / 1000));

    const tileMissions = Object.values(missionsById).filter((m) => (
        m
        && (m.status === MISSION_STATUSES.RUNNING || m.status === MISSION_STATUSES.PREPARING)
        && TILE_MISSION_TYPES.has(m.type)
    ));

    if (tileMissions.length === 0) {
        const prevCombatKeys = Object.keys(state.tacticalTiles.combatByTileId || {});
        if (prevCombatKeys.length > 0) {
            const nextTt = cloneTacticalTilesForMutation(state.tacticalTiles);
            nextTt.combatByTileId = {};
            nextTt.revision = (Number(nextTt.revision) || 0) + 1;
            state.tacticalTiles = nextTt;
            syncMacroStatesFromTacticalTiles(state, nowMs);
        }
        return { activeCount: 0, tilesChanged: false };
    }

    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    let tilesChanged = false;
    let combatVisualChanged = false;
    let missionListDirty = false;
    const touchedStates = new Set();
    const activeBattleTiles = new Set();

    // 预先聚合本 tick 每个目标微地块面临的所有己方进攻轴与围攻任务数（支撑跨任务多角度钳击加成并杜绝守军双倍反伤！）
    const attackSourcesByTargetKey = new Map();
    const activeAxisCountByTargetTile = new Map();
    tileMissions.forEach((m) => {
        if (m.type === MISSION_TYPES.MOVE_TO_TILE) return;
        const dstTid = m.metadata?.targetTileId;
        if (!dstTid) return;
        const key = `${m.factionId}|${dstTid}`;
        if (!attackSourcesByTargetKey.has(key)) attackSourcesByTargetKey.set(key, new Set());
        const set = attackSourcesByTargetKey.get(key);
        let hasAdjacent = false;
        (m.assignedEntityIds || []).forEach((eid) => {
            const u = entitiesById[eid];
            if (isLiveGroundFormationEntity(u) && u.tileId && (tileAdjacencyById[u.tileId] || []).includes(dstTid)) {
                set.add(u.tileId);
                hasAdjacent = true;
            }
        });
        if (hasAdjacent) {
            activeAxisCountByTargetTile.set(dstTid, (activeAxisCountByTargetTile.get(dstTid) || 0) + 1);
        }
    });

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
            entitiesById[eid] = {
                ...e,
                state: ENTITY_STATES.IDLE,
                missionId: e.missionId === mission.id ? null : e.missionId,
            };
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

    const alliedCache = new Map();
    const getAllies = (fid) => {
        if (!alliedCache.has(fid)) alliedCache.set(fid, getAlliedFactionIds(state, fid));
        return alliedCache.get(fid);
    };

    for (let mi = 0; mi < tileMissions.length; mi += 1) {
        const mission = tileMissions[mi];
        const attackers = (mission.assignedEntityIds || [])
            .map((id) => entitiesById[id])
            .filter(isLiveGroundFormationEntity);
        if (attackers.length === 0) {
            releaseAndFinish(mission, MISSION_STATUSES.FAILED, '执行任务的编队已丧失战斗力。');
            continue;
        }

        const factionId = mission.factionId;
        const allies = getAllies(factionId);
        const targetTileId = mission.metadata?.targetTileId;
        const targetTile = targetTileId ? tilesById[targetTileId] : null;
        if (!targetTile || isImpassableObstacleTile(targetTile)) {
            releaseAndFinish(mission, MISSION_STATUSES.FAILED, targetTile ? '目标为不可通行的山脉障碍地块，陆军需绕道机动。' : '目标微地块无效。');
            continue;
        }

        const unitPathsById = { ...(mission.metadata?.unitPathsById || {}) };

        // --- A. 己方陆路行军 (MOVE_TO_TILE) ---
        if (mission.type === MISSION_TYPES.MOVE_TO_TILE) {
            const avgSpeed = attackers.reduce((s, u) => s + getUnitSpeedMult(u), 0) / attackers.length;
            const leadUnit = attackers[0];
            const leadPath = Array.isArray(unitPathsById[leadUnit.id]) ? unitPathsById[leadUnit.id] : null;
            const onHexRail = Boolean(
                railEdgeSet
                && leadPath
                && leadPath.length >= 2
                && railEdgeSet.has(makeTileEdgeKey(leadUnit.tileId, leadPath[1])),
            );
            const curTerrain = tilesById[leadUnit.tileId]?.terrain || 'PLAINS';
            const hopSec = (TERRAIN_HOP_SEC[String(curTerrain).toUpperCase()] ?? 1.8) / (avgSpeed * (onHexRail ? RAIL_TROOP_SPEED_MULT : 1.0));
            const moveStepSpeed = Number((1 / Math.max(0.25, hopSec)).toFixed(4));
            let stepProg = (Number(mission.metadata?.stepProgress) || 0) + sec / hopSec;
            let allArrived = true;
            let pathBlocked = false;

            if (stepProg >= 1) {
                stepProg -= Math.floor(stepProg);
                attackers.forEach((u) => {
                    if (u.tileId === targetTile.id) return;
                    let path = Array.isArray(unitPathsById[u.id]) ? [...unitPathsById[u.id]] : null;
                    if (!path || path[0] !== u.tileId) {
                        path = findFriendlyTilePath({ ...state, tacticalTiles: tt }, u.tileId, targetTile.id, factionId, { alliedIds: allies });
                    }
                    if (!path || path.length < 2) {
                        pathBlocked = true;
                        return;
                    }
                    const nextTileId = path[1];
                    if (isImpassableObstacleTile(tilesById[nextTileId]) || !isTileControlledByFactionOrAlly({ ...state, tacticalTiles: tt }, nextTileId, factionId, allies)) {
                        const reroute = findFriendlyTilePath({ ...state, tacticalTiles: tt }, u.tileId, targetTile.id, factionId, { alliedIds: allies });
                        if (!reroute || reroute.length < 2) {
                            pathBlocked = true;
                            return;
                        }
                        path = reroute;
                    }
                    const stepDest = tilesById[path[1]];
                    if (stepDest && !isImpassableObstacleTile(stepDest)) {
                        moveUnitToTile(state, u, stepDest, touchedStates, nowMs);
                        unitPathsById[u.id] = path.slice(1);
                    }
                });
            }

            allArrived = attackers.every((u) => entitiesById[u.id]?.tileId === targetTile.id);
            if (allArrived) {
                releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, `军团已抵达 ${targetTile.name} 阵地。`);
            } else if (pathBlocked) {
                releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, '前方陆路通道中断，编队已就近停驻防卫。');
            } else {
                const maxRem = Math.max(1, ...attackers.map((u) => Math.max(0, (unitPathsById[u.id]?.length || 1) - 1)));
                missionsById[mission.id] = {
                    ...mission,
                    progress: Number(Math.max(0.05, Math.min(0.95, 1 / (maxRem + 1 - Math.min(0.99, stepProg)))).toFixed(3)),
                    metadata: {
                        ...(mission.metadata || {}),
                        unitPathsById,
                        stepProgress: Number(stepProg.toFixed(3)),
                        moveStepSpeed,
                        stepUpdatedAtMs: nowMs,
                    },
                };
            }
            continue;
        }

        // --- B. 战术突击 (ASSAULT_TILE) & 多角度战线推进 (FRONTLINE_ADVANCE) ---
        const currentTargetOwner = tt.ownerByTileId[targetTile.id] ?? null;
        const targetAlreadyFriendly = Boolean(currentTargetOwner && (currentTargetOwner === factionId || allies.includes(currentTargetOwner)));
        const targetNonHostileThirdParty = Boolean(currentTargetOwner && !targetAlreadyFriendly && !isAtWar(state, factionId, currentTargetOwner));

        // 严守外交国界：第三方非交战国已抢占此格 -> 自动止步或绕选目标省其余合法格！
        if (targetAlreadyFriendly || targetNonHostileThirdParty) {
            if (mission.type === MISSION_TYPES.FRONTLINE_ADVANCE) {
                const nextPlan = pickNextFrontlineTargetTile(
                    { ...state, tacticalTiles: tt },
                    attackers[0].tileId,
                    factionId,
                    mission.metadata?.targetStateId || targetTile.stateId,
                    allies,
                );
                if (nextPlan) {
                    const nextDst = tilesById[nextPlan.nextTargetTileId];
                    const nextPaths = {};
                    attackers.forEach((u) => {
                        const p = findFriendlyTilePath({ ...state, tacticalTiles: tt }, u.tileId, nextPlan.nextTargetTileId, factionId, {
                            alliedIds: allies,
                            allowTargetTile: true,
                            maxSteps: 24,
                        });
                        nextPaths[u.id] = p && p.length >= 2 ? p.slice(0, -1) : [u.tileId];
                    });
                    missionsById[mission.id] = {
                        ...mission,
                        targetTerritoryId: nextDst?.stateId || mission.targetTerritoryId,
                        metadata: {
                            ...(mission.metadata || {}),
                            targetTileId: nextPlan.nextTargetTileId,
                            targetPlaneX: nextDst?.planeX ?? mission.metadata?.targetPlaneX,
                            targetPlaneY: nextDst?.planeY ?? mission.metadata?.targetPlaneY,
                            unitPathsById: nextPaths,
                            stepProgress: 0,
                        },
                    };
                    continue;
                }
            }
            releaseAndFinish(
                mission,
                MISSION_STATUSES.COMPLETED,
                targetNonHostileThirdParty
                    ? '已推进至非交战国边界线，战线严格止步并完成分界驻防。'
                    : `目标区域 ${targetTile.name} 已由友军控制，推进任务圆满完成。`,
            );
            continue;
        }

        // 先让尚未紧贴目标格的部队沿己方微地块向接敌口行进
        const adjacentAttackers = attackers.filter((u) => (tileAdjacencyById[u.tileId] || []).includes(targetTile.id));
        const marchingAttackers = attackers.filter((u) => !(tileAdjacencyById[u.tileId] || []).includes(targetTile.id));
        let nextMarchStepProg = Number(mission.metadata?.stepProgress) || 0;

        if (marchingAttackers.length > 0) {
            const leadMarcher = marchingAttackers[0];
            const leadPath = Array.isArray(unitPathsById[leadMarcher.id]) ? unitPathsById[leadMarcher.id] : null;
            const onHexRail = Boolean(
                railEdgeSet
                && leadPath
                && leadPath.length >= 2
                && railEdgeSet.has(makeTileEdgeKey(leadMarcher.tileId, leadPath[1])),
            );
            const hopBaseSec = onHexRail ? (1.5 / RAIL_TROOP_SPEED_MULT) : 1.5;
            const marchStepSpeed = Number((1 / Math.max(0.25, hopBaseSec)).toFixed(4));
            nextMarchStepProg += sec / hopBaseSec;
            if (nextMarchStepProg >= 1) {
                nextMarchStepProg -= Math.floor(nextMarchStepProg);
                marchingAttackers.forEach((u) => {
                    let path = Array.isArray(unitPathsById[u.id]) ? [...unitPathsById[u.id]] : null;
                    if (!path || path[0] !== u.tileId || path.length < 2) {
                        const full = findFriendlyTilePath({ ...state, tacticalTiles: tt }, u.tileId, targetTile.id, factionId, {
                            alliedIds: allies,
                            allowTargetTile: true,
                            maxSteps: 40,
                        });
                        path = full && full.length >= 2 ? full.slice(0, -1) : null;
                    }
                    if (path && path.length >= 2 && !isImpassableObstacleTile(tilesById[path[1]]) && isTileControlledByFactionOrAlly({ ...state, tacticalTiles: tt }, path[1], factionId, allies)) {
                        const dest = tilesById[path[1]];
                        if (dest) {
                            moveUnitToTile(state, u, dest, touchedStates, nowMs);
                            unitPathsById[u.id] = path.slice(1);
                        }
                    }
                });
            }
            if (adjacentAttackers.length === 0) {
                missionsById[mission.id] = {
                    ...mission,
                    metadata: {
                        ...(mission.metadata || {}),
                        unitPathsById,
                        stepProgress: Number(nextMarchStepProg.toFixed(3)),
                        moveStepSpeed: marchStepSpeed,
                        stepUpdatedAtMs: nowMs,
                    },
                };
                continue;
            }
        }

        // 真正进入微地块接触攻防！（实时查询存活守军，彻底杜绝过期快照幽灵反伤）
        activeBattleTiles.add(targetTile.id);
        const sourceTileSet = attackSourcesByTargetKey.get(`${factionId}|${targetTile.id}`)
            || new Set(adjacentAttackers.map((u) => u.tileId));
        const sourceTileIds = [...sourceTileSet];
        const mods = computeTacticalBattleModifiers({ ...state, tacticalTiles: tt }, targetTile.id, factionId, sourceTileIds);

        const defenders = Object.values(entitiesById).filter((e) => (
            isLiveGroundFormationEntity(e)
            && e.tileId === targetTile.id
            && e.factionId !== factionId
            && (!e.factionId || !allies.includes(e.factionId))
        ));

        const totalAtk = adjacentAttackers.reduce((s, u) => s + getUnitCombatPower(u).attack, 0) * mods.attackerTotalMult;
        const totalDef = defenders.reduce((s, u) => s + getUnitCombatPower(u).defense, 0) * mods.defenderTotalMult;

        const prevCombat = tt.combatByTileId[targetTile.id];
        const prevContenders = prevCombat?.contendersByFactionId
            ? { ...prevCombat.contendersByFactionId }
            : (prevCombat?.attackerFactionId
                ? {
                    [prevCombat.attackerFactionId]: {
                        progress: Number(prevCombat.progress) || 0,
                        momentum: Number(prevCombat.momentum) || 0,
                        sourceTileIds: Array.isArray(prevCombat.sourceTileIds) ? prevCombat.sourceTileIds : [],
                    },
                }
                : {});
        let progress = Number(prevContenders[factionId]?.progress) || 0;
        let momentum = 0;

        if (defenders.length === 0) {
            // 无守军微地块：快速推进占领（装甲师更快，山地更慢）
            const avgSpd = adjacentAttackers.reduce((s, u) => s + getUnitSpeedMult(u), 0) / Math.max(1, adjacentAttackers.length);
            const terrainSec = TERRAIN_HOP_SEC[String(targetTile.terrain || 'PLAINS').toUpperCase()] ?? 1.8;
            const gain = (sec / Math.max(0.85, terrainSec * 1.15)) * avgSpd * (0.85 + Math.min(0.8, totalAtk * 0.14));
            progress = Math.min(1, progress + gain);
            momentum = 0.72;
        } else {
            // 有守军交火：双向消耗 + 战线拉锯/反推；多路围攻时按轴数均摊守军火力，杜绝多轴重复反伤
            const axisShare = Math.max(1, activeAxisCountByTargetTile.get(targetTile.id) || 1);
            const ratio = totalAtk / Math.max(0.35, totalAtk + totalDef);
            momentum = Number(((ratio - 0.5) * 2).toFixed(3));
            const atkDmgTotal = Math.max(10, totalAtk * 26 * sec);
            const defDmgTotal = Math.max(10, (totalDef * 24 * sec) / axisShare);

            // 分摊伤害至守军
            const dmgPerDef = atkDmgTotal / defenders.length;
            let liveDefAfter = 0;
            defenders.forEach((d) => {
                const cur = entitiesById[d.id];
                if (!cur || cur.state === ENTITY_STATES.DEAD) return;
                const nextHp = Math.max(0, Math.round((Number(cur.hp) || 0) - dmgPerDef));
                const nextState = nextHp <= 0 ? ENTITY_STATES.DEAD : cur.state;
                entitiesById[cur.id] = {
                    ...cur,
                    hp: nextHp,
                    state: nextState,
                    missionId: nextHp <= 0 ? null : cur.missionId,
                };
                markPendingRenderEntityDelta(sandbox.render, cur.id);
                if (cur.territoryId) touchedStates.add(cur.territoryId);
                if (nextHp > 0) liveDefAfter += 1;
            });

            // 分摊反击伤害至攻方
            const dmgPerAtk = defDmgTotal / Math.max(1, adjacentAttackers.length);
            let liveAtkAfter = 0;
            adjacentAttackers.forEach((a) => {
                const cur = entitiesById[a.id];
                if (!cur || cur.state === ENTITY_STATES.DEAD) return;
                const nextHp = Math.max(0, Math.round((Number(cur.hp) || 0) - dmgPerAtk));
                const nextState = nextHp <= 0 ? ENTITY_STATES.DEAD : cur.state;
                entitiesById[cur.id] = {
                    ...cur,
                    hp: nextHp,
                    state: nextState,
                    missionId: nextHp <= 0 ? null : cur.missionId,
                };
                markPendingRenderEntityDelta(sandbox.render, cur.id);
                if (cur.territoryId) touchedStates.add(cur.territoryId);
                if (nextHp > 0) liveAtkAfter += 1;
            });

            if (liveDefAfter === 0) {
                progress = 1;
                momentum = 1;
            } else if (liveAtkAfter === 0) {
                progress = Math.max(0, progress - 0.25 * sec);
                momentum = -0.8;
            } else {
                const deltaProg = (ratio - 0.45) * 0.48 * sec;
                progress = Math.max(0, Math.min(1, progress + deltaProg));
            }
        }

        if (progress >= 1) {
            // 成功攻占微地块！
            const prevOwner = tt.ownerByTileId[targetTile.id] ?? null;
            const stateReg = state.campaignMap.regionsById?.[targetTile.stateId] || null;
            const prevStateOwner = state.territories?.[targetTile.stateId]?.owner ?? null;
            tt.ownerByTileId[targetTile.id] = factionId;
            delete tt.combatByTileId[targetTile.id];
            if (defenders.length > 0) {
                // 激战易手的六角格铁轨遭战火损毁，占领方需低成本抢修方可复通铁路专列
                damageRailAtTile(tt, targetTile.id);
            }
            tt.revision = (Number(tt.revision) || 0) + 1;
            tt.ownerRevision = (Number(tt.ownerRevision) || 0) + 1;
            tt.combatRevision = (Number(tt.combatRevision) || 0) + 1;
            tilesChanged = true;
            touchedStates.add(targetTile.stateId);

            // 检查是否已拿下整个行政省主导权（仅统计可通行的非山脉微地块，用于区分“单格攻克”与“全境占领”）
            const stateTiles = (stateReg?.tileIds || []).filter((tid) => !isImpassableObstacleTile(tilesById[tid]));
            const ownedByAtkCount = stateTiles.filter((tid) => tt.ownerByTileId[tid] === factionId).length;
            const stateFullyCaptured = stateTiles.length > 0 && ownedByAtkCount === stateTiles.length && prevStateOwner !== factionId;

            // 攻方存活先锋跨入新占领的微地块
            const surviving = adjacentAttackers
                .map((u) => entitiesById[u.id])
                .filter(isLiveGroundFormationEntity);
            surviving.forEach((u) => {
                moveUnitToTile(state, u, targetTile, touchedStates, nowMs);
            });

            if (Array.isArray(sandbox.combatEvents?.recent)) {
                sandbox.combatEvents.recent.unshift({
                    id: `tile_cap_${nowMs}_${targetTile.id}`,
                    type: COMBAT_EVENT_TYPES.OCCUPATION_CHANGED,
                    factionId,
                    previousOwnerId: prevOwner,
                    territoryId: targetTile.stateId,
                    tileId: targetTile.id,
                    isTileCapture: true,
                    stateFlipped: stateFullyCaptured,
                    contested: false,
                    collapsed: defenders.length > 0,
                    message: `${state.factions?.[factionId]?.name || factionId} 攻克 ${targetTile.name}${mods.flankDirections >= 2 ? `（${mods.flankDirections}路钳击）` : ''}${mods.isEncircled ? '（合围拔点）' : ''}！`,
                    occurredAtMs: nowMs,
                });
                if (sandbox.combatEvents.recent.length > 80) sandbox.combatEvents.recent.length = 80;
            }

            // 若是集团军战线推进，顺势寻找目标省的下一块相邻敌/中立微地块继续推进（并清理阵亡编队）！
            if (mission.type === MISSION_TYPES.FRONTLINE_ADVANCE && surviving.length > 0) {
                const nextPlan = pickNextFrontlineTargetTile(
                    { ...state, tacticalTiles: tt },
                    targetTile.id,
                    factionId,
                    mission.metadata?.targetStateId || targetTile.stateId,
                    allies,
                );
                if (nextPlan) {
                    const nextDst = tilesById[nextPlan.nextTargetTileId];
                    const liveAssigned = (mission.assignedEntityIds || [])
                        .map((id) => entitiesById[id])
                        .filter(isLiveGroundFormationEntity);
                    const nextPaths = {};
                    liveAssigned.forEach((u) => {
                        const p = u.tileId === targetTile.id
                            ? nextPlan.pathToStaging
                            : findFriendlyTilePath({ ...state, tacticalTiles: tt }, u.tileId, nextPlan.nextTargetTileId, factionId, {
                                alliedIds: allies,
                                allowTargetTile: true,
                                maxSteps: 28,
                            });
                        nextPaths[u.id] = p && p.length >= 2 ? (u.tileId === targetTile.id ? p : p.slice(0, -1)) : [u.tileId];
                    });
                    missionsById[mission.id] = {
                        ...mission,
                        assignedEntityIds: liveAssigned.map((u) => u.id),
                        progress: 0.5,
                        targetTerritoryId: nextDst?.stateId || mission.targetTerritoryId,
                        metadata: {
                            ...(mission.metadata || {}),
                            targetTileId: nextPlan.nextTargetTileId,
                            targetPlaneX: nextDst?.planeX ?? targetTile.planeX,
                            targetPlaneY: nextDst?.planeY ?? targetTile.planeY,
                            unitPathsById: nextPaths,
                            stepProgress: 0,
                            stallTicks: 0,
                        },
                    };
                    continue;
                }
            }

            releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, `已攻克并控制 ${targetTile.name}。`);
        } else {
            // 攻势遭守军彻底击退回零
            const stallTicks = progress <= 0.01 && momentum < -0.15 ? ((mission.metadata?.stallTicks || 0) + 1) : 0;
            if (stallTicks >= 3) {
                delete prevContenders[factionId];
                const remContenders = Object.entries(prevContenders).sort((a, b) => (b[1].progress || 0) - (a[1].progress || 0));
                if (remContenders.length === 0) {
                    delete tt.combatByTileId[targetTile.id];
                } else {
                    const [leadFid, leadInfo] = remContenders[0];
                    tt.combatByTileId[targetTile.id] = {
                        ...(tt.combatByTileId[targetTile.id] || {}),
                        attackerFactionId: leadFid,
                        progress: leadInfo.progress,
                        momentum: leadInfo.momentum,
                        sourceTileIds: leadInfo.sourceTileIds || [],
                        contendersByFactionId: prevContenders,
                        updatedAtMs: nowMs,
                    };
                }
                combatVisualChanged = true;
                releaseAndFinish(mission, MISSION_STATUSES.FAILED, `对 ${targetTile.name} 的进攻遭到守军顽强反推受挫。`);
                continue;
            }
            prevContenders[factionId] = {
                progress: Number(progress.toFixed(3)),
                momentum,
                sourceTileIds,
            };
            const sortedContenders = Object.entries(prevContenders)
                .sort((a, b) => (b[1].progress || 0) - (a[1].progress || 0));
            const [leadFid, leadInfo] = sortedContenders[0];
            const mergedSourceTiles = [...new Set(
                sortedContenders.flatMap(([, info]) => (Array.isArray(info.sourceTileIds) ? info.sourceTileIds : [])),
            )];
            tt.combatByTileId[targetTile.id] = {
                attackerFactionId: leadFid,
                defenderFactionId: currentTargetOwner,
                progress: leadInfo.progress,
                momentum: leadInfo.momentum,
                sourceTileIds: mergedSourceTiles,
                contendersByFactionId: prevContenders,
                flankDirections: mods.flankDirections,
                isEncircled: mods.isEncircled,
                updatedAtMs: nowMs,
            };
            combatVisualChanged = true;
            missionsById[mission.id] = {
                ...mission,
                progress: Number(Math.max(0.04, Math.min(0.98, progress)).toFixed(3)),
                metadata: {
                    ...(mission.metadata || {}),
                    unitPathsById,
                    stepProgress: Number(nextMarchStepProg.toFixed(3)),
                    stallTicks,
                },
            };
        }
    }

    // 清理本 tick 已无任务进攻的过期交火格
    for (const tid in tt.combatByTileId) {
        if (Object.hasOwn(tt.combatByTileId, tid) && !activeBattleTiles.has(tid)) {
            delete tt.combatByTileId[tid];
            combatVisualChanged = true;
        }
    }

    if (tilesChanged || combatVisualChanged) {
        if (combatVisualChanged && !tilesChanged) {
            tt.revision = (Number(tt.revision) || 0) + 1;
            tt.combatRevision = (Number(tt.combatRevision) || 0) + 1;
        }
        state.tacticalTiles = tt;
    }

    if (tilesChanged) {
        enforceFormationTileBounds(state, nowMs);
        syncMacroStatesFromTacticalTiles(state, nowMs);
    } else if (combatVisualChanged) {
        syncMacroStatesFromTacticalTiles(state, nowMs);
    }

    if (missionListDirty) {
        sandbox.missions = indexMissions(Object.values(missionsById));
    }
    if (touchedStates.size > 0 || tilesChanged) {
        sandbox.entities = indexWorldEntities(Object.values(entitiesById));
        touchedStates.forEach((sid) => {
            if (state.territories?.[sid] && !Object.isFrozen(state.territories[sid])) {
                syncTerritoryArmyFromLiveFormations(state, sid);
            }
        });
    }

    return { activeCount: tileMissions.length, tilesChanged };
}

/**
 * 停火 / 休战实控线冻结 (Line of Control Peace)：
 * 立即终止双方之间一切微地块进攻任务，清除交火态，以双方当下各自实际占领的微地块边线作为干净和平国界！
 */
export function applyTacticalCeasefireLineOfControl(state, factionAId, factionBId, nowMs = 0) {
    if (!hasTacticalTileMap(state) || !factionAId || !factionBId) return false;
    const sandbox = state.totalWarSandbox;
    const missionsById = sandbox?.missions?.byId || {};
    const entitiesById = sandbox?.entities?.byId || {};
    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    let changed = false;

    const isPair = (a, b) => (a === factionAId && b === factionBId) || (a === factionBId && b === factionAId);

    // 1. 清除双方在任意微地块上的活跃交火状态
    for (const tid in tt.combatByTileId) {
        if (!Object.hasOwn(tt.combatByTileId, tid)) continue;
        const c = tt.combatByTileId[tid];
        if (c && isPair(c.attackerFactionId, c.defenderFactionId)) {
            delete tt.combatByTileId[tid];
            changed = true;
        }
    }

    // 2. 终止双方互攻的微地块推进任务并释放编队回就地驻防
    let missionCancelled = false;
    Object.values(missionsById).forEach((m) => {
        if (!m || !TILE_MISSION_TYPES.has(m.type)) return;
        if (m.status !== MISSION_STATUSES.RUNNING && m.status !== MISSION_STATUSES.PREPARING) return;
        if (m.factionId !== factionAId && m.factionId !== factionBId) return;
        const targetOwner = m.metadata?.targetTileId ? tt.ownerByTileId[m.metadata.targetTileId] : null;
        if (targetOwner && isPair(m.factionId, targetOwner)) {
            missionsById[m.id] = {
                ...m,
                status: MISSION_STATUSES.COMPLETED,
                metadata: { ...(m.metadata || {}), completedAtMs: nowMs, finishReason: '双方签署停火协议，按当前实控微地块划定停火线。' },
            };
            (m.assignedEntityIds || []).forEach((eid) => {
                const e = entitiesById[eid];
                if (e && e.state !== ENTITY_STATES.DEAD) {
                    entitiesById[eid] = { ...e, state: ENTITY_STATES.IDLE, missionId: null };
                    markPendingRenderEntityDelta(sandbox.render, eid);
                }
            });
            missionCancelled = true;
            changed = true;
        }
    });

    if (changed) {
        tt.revision = (Number(tt.revision) || 0) + 1;
        tt.combatRevision = (Number(tt.combatRevision) || 0) + 1;
        state.tacticalTiles = tt;
        if (missionCancelled) {
            sandbox.missions = indexMissions(Object.values(missionsById));
            sandbox.entities = indexWorldEntities(Object.values(entitiesById));
        }
        syncMacroStatesFromTacticalTiles(state, nowMs);
    }
    return changed;
}
