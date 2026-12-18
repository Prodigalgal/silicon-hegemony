/**
 * @file tacticalTilePathfinding.js
 * @description 细粒度战术微地块寻路、兵团锚定与越界撤退/包围全歼结算：
 *              保证每一支陆军编队始终拥有精确 `tileId`，且严格驻扎在己方/盟友实控微地块内，
 *              彻底消灭兵牌漂移或错位到他人领地的问题。
 */

import { getAlliedFactionIds, isAtWar } from '../diplomacySystem.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from '../formations/formationCatalog.js';
import {
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import {
    getTileOwner,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    isTileControlledByFactionOrAlly,
} from './tacticalTileState.js';
import { findLandHexPath } from '../campaignMap/hexPathing.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

export function isLiveGroundFormationEntity(entity) {
    return Boolean(
        entity
        && entity.state !== ENTITY_STATES.DEAD
        && isFormationEntity(entity)
        && !isAirFormation(entity)
        && !isNavalFormation(entity),
    );
}

/**
 * 在己方/盟友实控微地块图上执行六边形最短路径 A* 搜索（自动优先沿己方铁路与平原六角格推进）。
 * 可选允许终点为中立或交战敌方微地块（用于突击前自动行军到接敌边缘格）。
 */
export function findFriendlyTilePath(state, fromTileId, toTileId, factionId, {
    alliedIds = null,
    allowTargetTile = false,
    maxSteps = 96,
    preferRail = true,
} = {}) {
    if (!hasTacticalTileMap(state) || !fromTileId || !toTileId) return null;
    if (fromTileId === toTileId) return [fromTileId];
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);
    return findLandHexPath(state.campaignMap, fromTileId, toTileId, {
        allowedPredicate: (nbId) => isTileControlledByFactionOrAlly(state, nbId, factionId, allies),
        allowTargetTile,
        maxSteps,
        preferRail,
        useTerrainCost: true,
    });
}

/**
 * 查找距离 startTileId 最近的己方/盟友实控微地块（用于失地后撤退或修复滞留编队）。
 */
export function findNearestFriendlyTile(state, startTileId, factionId, alliedIds = null, maxDepth = 4) {
    if (!hasTacticalTileMap(state) || !startTileId || !factionId) return null;
    const adj = state.campaignMap.tileAdjacencyById || {};
    const tilesById = state.campaignMap.tilesById || {};
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);
    const visited = new Set([startTileId]);
    const queue = [[startTileId, 0]];
    let head = 0;
    while (head < queue.length) {
        const [cur, d] = queue[head];
        head += 1;
        if (d > 0 && !isImpassableObstacleTile(tilesById[cur]) && isTileControlledByFactionOrAlly(state, cur, factionId, allies)) {
            return cur;
        }
        if (d >= maxDepth) continue;
        const nbs = adj[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (!visited.has(nb) && !isImpassableObstacleTile(tilesById[nb])) {
                visited.add(nb);
                queue.push([nb, d + 1]);
            }
        }
    }
    return null;
}

/**
 * 为指定行政大省内某势力挑选最合理的落脚微地块（优先省会核心格，或接敌边界格；严格跳过山脉障碍格）。
 */
export function pickDefaultTileForState(state, stateId, factionId, { preferFrontline = false } = {}) {
    const reg = state?.campaignMap?.regionsById?.[stateId];
    if (!reg || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) return null;
    const adj = state.campaignMap.tileAdjacencyById || {};
    const tilesById = state.campaignMap.tilesById || {};
    const allies = factionId ? getAlliedFactionIds(state, factionId) : [];

    const passableTiles = reg.tileIds.filter((tid) => !isImpassableObstacleTile(tilesById[tid]));
    const baseTiles = passableTiles.length > 0 ? passableTiles : reg.tileIds;

    const validTiles = factionId
        ? baseTiles.filter((tid) => isTileControlledByFactionOrAlly(state, tid, factionId, allies))
        : baseTiles.filter((tid) => !getTileOwner(state, tid));

    const pool = validTiles.length > 0 ? validTiles : baseTiles;
    if (preferFrontline && factionId) {
        const frontTile = pool.find((tid) => (adj[tid] || []).some((nb) => {
            if (isImpassableObstacleTile(tilesById[nb])) return false;
            const nbOwner = getTileOwner(state, nb);
            return nbOwner !== factionId && (!nbOwner || isAtWar(state, factionId, nbOwner));
        }));
        if (frontTile) return frontTile;
    }
    if (reg.hubTileId && pool.includes(reg.hubTileId)) {
        return reg.hubTileId;
    }
    return pool[0] || null;
}

/**
 * 确保所有陆军/空军/海军编队拥有精确 `tileId` 与对齐该微地块质心的 `spatial` 坐标。
 */
export function ensureFormationTileAnchors(state) {
    if (!hasTacticalTileMap(state)) return false;
    const byId = state?.totalWarSandbox?.entities?.byId;
    if (!byId) return false;
    const { tilesById, regionsById = {} } = state.campaignMap;
    const occupiedCountByTile = new Map();
    let changed = false;

    const entities = Object.values(byId);
    for (let i = 0; i < entities.length; i += 1) {
        const e = entities[i];
        if (!e || e.state === ENTITY_STATES.DEAD || !isFormationEntity(e)) continue;
        const curTile = e.tileId ? tilesById[e.tileId] : null;
        const groundOnMountain = !isAirFormation(e) && !isNavalFormation(e) && isImpassableObstacleTile(curTile);
        if (curTile && !groundOnMountain && (!e.territoryId || !regionsById[e.territoryId]?.tileIds?.length || curTile.stateId === e.territoryId)) {
            occupiedCountByTile.set(e.tileId, (occupiedCountByTile.get(e.tileId) || 0) + 1);
            continue;
        }
        const reg = regionsById[e.territoryId];
        if (!reg || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) continue;

        const passableStateTiles = reg.tileIds.filter((tid) => !isImpassableObstacleTile(tilesById[tid]));
        const fallbackPool = passableStateTiles.length > 0 ? passableStateTiles : reg.tileIds;

        let chosenTileId = null;
        if (isAirFormation(e) || isNavalFormation(e)) {
            chosenTileId = (reg.hubTileId && !isImpassableObstacleTile(tilesById[reg.hubTileId]))
                ? reg.hubTileId
                : fallbackPool[0];
        } else {
            const allies = e.factionId ? getAlliedFactionIds(state, e.factionId) : [];
            const ownedInState = e.factionId
                ? fallbackPool.filter((tid) => isTileControlledByFactionOrAlly(state, tid, e.factionId, allies))
                : fallbackPool.filter((tid) => !getTileOwner(state, tid));
            const candidates = ownedInState.length > 0 ? ownedInState : fallbackPool;
            // 将开局多个师自然分散摆放在省内不同微地块（优先省会与最空旷格），画面层次分明
            candidates.sort((a, b) => {
                const cntA = occupiedCountByTile.get(a) || 0;
                const cntB = occupiedCountByTile.get(b) || 0;
                if (cntA !== cntB) return cntA - cntB;
                const hubA = a === reg.hubTileId ? -1 : 0;
                const hubB = b === reg.hubTileId ? -1 : 0;
                return hubA - hubB;
            });
            chosenTileId = candidates[0];
        }

        const tile = chosenTileId ? tilesById[chosenTileId] : null;
        if (!tile) continue;
        occupiedCountByTile.set(tile.id, (occupiedCountByTile.get(tile.id) || 0) + 1);
        byId[e.id] = {
            ...e,
            tileId: tile.id,
            territoryId: tile.stateId || e.territoryId,
            spatial: {
                planeX: tile.planeX,
                planeY: tile.planeY,
                headingX: e.spatial?.headingX ?? 1,
                headingY: e.spatial?.headingY ?? 0,
            },
        };
        changed = true;
    }
    return changed;
}

/**
 * 强约束校验：任何陆军编队若脚下微地块被敌方夺占，立刻向相邻己方微地块撤退；
 * 若已被四面合围、无任何相邻己方退路，则直接判定“包围全歼”并记录战报！
 */
export function enforceFormationTileBounds(state, nowMs = 0) {
    if (!hasTacticalTileMap(state)) return { retreatedIds: [], annihilatedIds: [] };
    const sandbox = state.totalWarSandbox;
    const byId = sandbox?.entities?.byId;
    if (!byId) return { retreatedIds: [], annihilatedIds: [] };
    const { tilesById } = state.campaignMap;
    const retreatedIds = [];
    const annihilatedIds = [];

    const entities = Object.values(byId);
    for (let i = 0; i < entities.length; i += 1) {
        const e = entities[i];
        if (!isLiveGroundFormationEntity(e) || !e.tileId) continue;
        const tile = tilesById[e.tileId];
        if (!tile) continue;
        const tileOwner = getTileOwner(state, e.tileId);

        if (!e.factionId) {
            // 中立地方武装脚下格子被任何势力占领后直接解散
            if (tileOwner) {
                byId[e.id] = { ...e, hp: 0, state: ENTITY_STATES.DEAD, missionId: null };
                annihilatedIds.push(e.id);
                markPendingRenderEntityDelta(sandbox.render, e.id);
            }
            continue;
        }

        const allies = getAlliedFactionIds(state, e.factionId);
        if (!isImpassableObstacleTile(tile) && isTileControlledByFactionOrAlly(state, e.tileId, e.factionId, allies)) {
            continue;
        }

        // 优先撤往 1 格直连己方/盟友微地块（严格不穿墙越敌！）
        const retreatTileId = findNearestFriendlyTile(state, e.tileId, e.factionId, allies, 1);
        if (retreatTileId && tilesById[retreatTileId]) {
            const destTile = tilesById[retreatTileId];
            const dx = destTile.planeX - tile.planeX;
            const dy = destTile.planeY - tile.planeY;
            const len = Math.hypot(dx, dy) || 1;
            byId[e.id] = {
                ...e,
                tileId: destTile.id,
                territoryId: destTile.stateId,
                state: ENTITY_STATES.IDLE,
                missionId: null,
                spatial: {
                    planeX: destTile.planeX,
                    planeY: destTile.planeY,
                    headingX: Number((dx / len).toFixed(4)),
                    headingY: Number((dy / len).toFixed(4)),
                    lastMovedFromTileId: e.tileId,
                    lastMovedAtMs: nowMs,
                },
            };
            retreatedIds.push(e.id);
            markPendingRenderEntityDelta(sandbox.render, e.id);
        } else {
            // 四面合围、无路可退 -> 真正的口袋围歼！
            byId[e.id] = {
                ...e,
                hp: 0,
                state: ENTITY_STATES.DEAD,
                missionId: null,
            };
            annihilatedIds.push(e.id);
            markPendingRenderEntityDelta(sandbox.render, e.id);
            if (Array.isArray(sandbox.combatEvents?.recent)) {
                sandbox.combatEvents.recent.unshift({
                    id: `pocket_${nowMs}_${e.id}`,
                    type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                    factionId: tileOwner,
                    victimFactionId: e.factionId,
                    territoryId: tile.stateId,
                    tileId: tile.id,
                    targetEntityId: e.id,
                    message: `${e.metadata?.formationName || e.id} 在 ${tile.name} 被合围断路，成建制歼灭！`,
                    occurredAtMs: nowMs,
                });
                if (sandbox.combatEvents.recent.length > 80) {
                    sandbox.combatEvents.recent.length = 80;
                }
            }
        }
    }

    // 同步从关联活跃任务中剥离已撤退或被歼灭的编队，防止旧任务继续把兵牌拉回失守前线
    if ((retreatedIds.length > 0 || annihilatedIds.length > 0) && sandbox?.missions?.byId) {
        const displacedSet = new Set([...retreatedIds, ...annihilatedIds]);
        let missionsDirty = false;
        const activeStatuses = new Set([
            MISSION_STATUSES.QUEUED,
            MISSION_STATUSES.PREPARING,
            MISSION_STATUSES.RUNNING,
            MISSION_STATUSES.PAUSED,
        ]);
        Object.keys(sandbox.missions.byId).forEach((mid) => {
            const m = sandbox.missions.byId[mid];
            if (!m || !activeStatuses.has(m.status) || !Array.isArray(m.assignedEntityIds)) return;
            const rem = m.assignedEntityIds.filter((eid) => !displacedSet.has(eid));
            if (rem.length === m.assignedEntityIds.length) return;
            sandbox.missions.byId[mid] = {
                ...m,
                assignedEntityIds: rem,
                ...(rem.length === 0 ? { status: MISSION_STATUSES.CANCELLED, failureReason: '驻守微地块易手，部队撤退或失联，任务中止。' } : {}),
            };
            missionsDirty = true;
        });
        if (missionsDirty) {
            sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
        }
        sandbox.entities = indexWorldEntities(Object.values(byId));
    }

    return { retreatedIds, annihilatedIds };
}
