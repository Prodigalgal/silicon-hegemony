/**
 * @file tacticalRailNetwork.js
 * @description 六角格动态铁路网络核心图算法与状态辅助（零循环依赖）：
 *              1. 管理每个微地块的铁路建成/损毁状态（`tacticalTiles.railByTileId` / `railEdges`）；
 *              2. 开局仅在各势力首都及直连首府支线铺设起始干线，后续扩张需由玩家或 AI 主动修筑铁路；
 *              3. 提供严格沿己方完好建成铁轨步进的寻路、连通边集与“一键接轨走廊”规划。
 */

import { getAlliedFactionIds } from '../diplomacySystem.js';
import { isImpassableObstacleTile } from '../campaignMap/hexPathing.js';

export const RAIL_TILE_BUILD_COST = 220;
export const RAIL_TILE_BUILD_SUPPLIES = 40;
export const RAIL_TILE_REPAIR_COST = 95;
export const RAIL_TILE_REPAIR_SUPPLIES = 18;
export const RAIL_TILE_BUILD_TIME_MS = 7500;
export const RAIL_TILE_REPAIR_TIME_MS = 3600;
export const RAIL_TROOP_SPEED_MULT = 2.25;
export const RAIL_TROOP_AP_DISCOUNT_MULT = 0.5;
export const RAIL_AUTO_EXTEND_MAX_HOPS = 12;

const RAIL_TERRAIN_BUILD_MULT = Object.freeze({
    PLAINS: 1.0,
    URBAN: 1.0,
    DESERT: 1.15,
    FOREST: 1.25,
    SWAMP: 1.35,
    MOUNTAINS: 1.55,
    MOUNTAIN: 1.55,
});

export function resolveRailConstructionQuote(tile = null, { isRepair = false } = {}) {
    const terrain = String(tile?.terrain || 'PLAINS').toUpperCase();
    const mult = RAIL_TERRAIN_BUILD_MULT[terrain] ?? 1.0;
    if (isRepair) {
        return {
            moneyCost: Math.round(RAIL_TILE_REPAIR_COST * (0.7 + mult * 0.3)),
            supplyCost: Math.round(RAIL_TILE_REPAIR_SUPPLIES * (0.7 + mult * 0.3)),
            durationMs: Math.round(RAIL_TILE_REPAIR_TIME_MS * (0.75 + mult * 0.25)),
            terrainMult: mult,
        };
    }
    return {
        moneyCost: Math.round(RAIL_TILE_BUILD_COST * mult),
        supplyCost: Math.round(RAIL_TILE_BUILD_SUPPLIES * mult),
        durationMs: Math.round(RAIL_TILE_BUILD_TIME_MS * mult),
        terrainMult: mult,
    };
}

export function makeRailEdgeKey(aId, bId) {
    if (!aId || !bId || aId === bId) return '';
    return aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
}

export function isRailEntryBuilt(entry) {
    if (!entry) return false;
    if (typeof entry === 'number') return entry > 0;
    return Number(entry.level) > 0;
}

export function isRailEntryUnderConstruction(entry) {
    if (!entry || typeof entry !== 'object') return false;
    return Boolean(entry.underConstruction);
}

export function isRailEntryIntact(entry) {
    if (!isRailEntryBuilt(entry)) return false;
    if (typeof entry === 'number') return true;
    return !entry.damaged && !entry.underConstruction;
}

export function hasBuiltRailAtTile(state, tileId) {
    if (!tileId) return false;
    const entry = state?.tacticalTiles?.railByTileId?.[tileId];
    return isRailEntryBuilt(entry);
}

export function hasIntactRailAtTile(state, tileId) {
    if (!tileId) return false;
    const entry = state?.tacticalTiles?.railByTileId?.[tileId];
    return isRailEntryIntact(entry);
}

export function isDamagedRailAtTile(state, tileId) {
    if (!tileId) return false;
    const entry = state?.tacticalTiles?.railByTileId?.[tileId];
    return isRailEntryBuilt(entry) && !isRailEntryUnderConstruction(entry) && Boolean(entry?.damaged);
}

export function isUnderConstructionRailAtTile(state, tileId) {
    if (!tileId) return false;
    const entry = state?.tacticalTiles?.railByTileId?.[tileId];
    return isRailEntryUnderConstruction(entry);
}

/**
 * 评估一段六角格陆路行军路径的已建成完好铁路覆盖率，决定是否享受铁路战略快运（2.25x 移速 + 省 50% AP）。
 */
export function computeRouteRailCoverage(state, tilePath = [], factionId = null) {
    if (!Array.isArray(tilePath) || tilePath.length < 2) {
        return { railEdges: 0, totalEdges: 0, railRatio: 0, isRailCorridor: false, speedMult: 1.0, apCost: 1.0 };
    }
    const activeRailEdges = getActiveRailEdgeSet(state);
    const ownerByTileId = state?.tacticalTiles?.ownerByTileId || null;
    const totalEdges = tilePath.length - 1;
    let railEdges = 0;
    for (let i = 0; i < totalEdges; i += 1) {
        const a = tilePath[i];
        const b = tilePath[i + 1];
        if (factionId && ownerByTileId && ownerByTileId[a] !== factionId && ownerByTileId[b] !== factionId) {
            continue;
        }
        if (activeRailEdges.has(makeRailEdgeKey(a, b))) {
            railEdges += 1;
        }
    }
    const railRatio = totalEdges > 0 ? railEdges / totalEdges : 0;
    const isRailCorridor = railEdges > 0 && railRatio >= 0.5;
    return {
        railEdges,
        totalEdges,
        railRatio,
        isRailCorridor,
        speedMult: isRailCorridor ? RAIL_TROOP_SPEED_MULT : 1.0,
        apCost: isRailCorridor ? RAIL_TROOP_AP_DISCOUNT_MULT : 1.0,
    };
}

/**
 * 由 `railByTileId` 与六角格邻接表重建所有已连通无向铁轨边（含损毁边，供渲染断轨警示）。
 */
export function rebuildRailEdges(railByTileId = {}, tileAdjacencyById = {}) {
    const edgeSet = new Set();
    for (const tid in railByTileId) {
        if (!Object.hasOwn(railByTileId, tid)) continue;
        if (!isRailEntryBuilt(railByTileId[tid])) continue;
        const nbs = tileAdjacencyById[tid] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (!isRailEntryBuilt(railByTileId[nb])) continue;
            const key = makeRailEdgeKey(tid, nb);
            if (key) edgeSet.add(key);
        }
    }
    return [...edgeSet];
}

/**
 * 获取当前完好可通车的铁轨边集合（供陆军行军提速与补给专列调度统一读取）。
 */
export function getActiveRailEdgeSet(state) {
    const tt = state?.tacticalTiles;
    const tileAdj = state?.campaignMap?.tileAdjacencyById || {};
    if (tt?.railByTileId) {
        const active = new Set();
        const edges = Array.isArray(tt.railEdges) ? tt.railEdges : rebuildRailEdges(tt.railByTileId, tileAdj);
        for (let i = 0; i < edges.length; i += 1) {
            const edge = edges[i];
            const sep = edge.indexOf('|');
            if (sep <= 0) continue;
            const a = edge.slice(0, sep);
            const b = edge.slice(sep + 1);
            if (isRailEntryIntact(tt.railByTileId[a]) && isRailEntryIntact(tt.railByTileId[b])) {
                active.add(edge);
            }
        }
        return active;
    }
    if (Array.isArray(state?.campaignMap?.railTileEdgeKeys)) {
        return new Set(state.campaignMap.railTileEdgeKeys);
    }
    return new Set();
}

function findShortOwnedHexPath(startTileId, targetTileId, ownerByTileId, tileAdjacencyById, factionId, maxSteps = 8, tilesById = null) {
    if (!startTileId || !targetTileId) return null;
    if (tilesById && (isImpassableObstacleTile(tilesById[startTileId]) || isImpassableObstacleTile(tilesById[targetTileId]))) return null;
    if (startTileId === targetTileId) return [startTileId];
    const parent = new Map([[startTileId, null]]);
    const dist = new Map([[startTileId, 0]]);
    const queue = [startTileId];
    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        const d = dist.get(cur) || 0;
        if (d >= maxSteps) continue;
        const nbs = tileAdjacencyById[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (parent.has(nb)) continue;
            if (ownerByTileId[nb] !== factionId) continue;
            if (tilesById && isImpassableObstacleTile(tilesById[nb])) continue;
            parent.set(nb, cur);
            dist.set(nb, d + 1);
            if (nb === targetTileId) {
                const path = [];
                let ptr = nb;
                while (ptr) {
                    path.push(ptr);
                    ptr = parent.get(ptr);
                }
                path.reverse();
                return path;
            }
            queue.push(nb);
        }
    }
    return null;
}

/**
 * 为新开局构建初始铁路网络：
 * - 每个活跃势力的首都核心格必建铁路总站；
 * - 若首都周边存在同属己方且陆路相邻的核心大省，铺通 1~2 条起始骨干支线（最长 7 格），
 *   让开局即具备真实的首都铁路干线与补给专列运行，同时后续扩张区需由玩家/AI 主动修筑铁路。
 */
export function createInitialRailNetwork(campaignMap, territories = {}, ownerByTileId = {}) {
    const railByTileId = {};
    if (!campaignMap?.tilesById || !campaignMap?.regionsById) {
        return { railByTileId, railEdges: [] };
    }
    const { regionsById, tilesById, tileAdjacencyById = {} } = campaignMap;
    const byFaction = new Map();

    Object.values(territories || {}).forEach((t) => {
        if (!t?.owner) return;
        if (!byFaction.has(t.owner)) byFaction.set(t.owner, []);
        byFaction.get(t.owner).push(t);
    });

    byFaction.forEach((ownedStates, factionId) => {
        const capital = ownedStates.find((t) => t.is_capital) || ownedStates[0];
        if (!capital) return;
        const capReg = regionsById[capital.id];
        const capHubId = capReg?.hubTileId || capReg?.tileIds?.find((tid) => ownerByTileId[tid] === factionId);
        if (!capHubId || !tilesById[capHubId]) return;

        railByTileId[capHubId] = { level: 1, damaged: false };

        const otherHubs = ownedStates
            .filter((t) => t.id !== capital.id)
            .map((t) => {
                const reg = regionsById[t.id];
                const hid = reg?.hubTileId || reg?.tileIds?.find((tid) => ownerByTileId[tid] === factionId);
                const tile = hid ? tilesById[hid] : null;
                if (!tile) return null;
                const d = Math.hypot(tile.planeX - tilesById[capHubId].planeX, tile.planeY - tilesById[capHubId].planeY);
                return { tileId: hid, dist: d };
            })
            .filter(Boolean)
            .sort((a, b) => a.dist - b.dist);

        let connectedBranches = 0;
        for (let i = 0; i < otherHubs.length && connectedBranches < 2; i += 1) {
            const path = findShortOwnedHexPath(capHubId, otherHubs[i].tileId, ownerByTileId, tileAdjacencyById, factionId, 7, tilesById);
            if (path && path.length >= 2) {
                path.forEach((tid) => {
                    railByTileId[tid] = { level: 1, damaged: false };
                });
                connectedBranches += 1;
            }
        }

        // 若势力开局仅 1 省，延展 1~2 格始发编组支线，开局即可编组运行铁路专列（跳过山脉障碍格）
        if (connectedBranches === 0) {
            const capNbs = (tileAdjacencyById[capHubId] || []).filter((nb) => (
                ownerByTileId[nb] === factionId && !isImpassableObstacleTile(tilesById[nb])
            ));
            const sortedNbs = [...capNbs].sort((a, b) => {
                const ta = tilesById[a];
                const tb = tilesById[b];
                const aScore = (ta?.isCoast ? 2 : 0) + ((tileAdjacencyById[a] || []).some((n) => ownerByTileId[n] !== factionId) ? 3 : 0);
                const bScore = (tb?.isCoast ? 2 : 0) + ((tileAdjacencyById[b] || []).some((n) => ownerByTileId[n] !== factionId) ? 3 : 0);
                return bScore - aScore;
            });
            if (sortedNbs[0]) {
                railByTileId[sortedNbs[0]] = { level: 1, damaged: false };
                const hop2 = (tileAdjacencyById[sortedNbs[0]] || []).find((nb) => (
                    nb !== capHubId && ownerByTileId[nb] === factionId && !isImpassableObstacleTile(tilesById[nb])
                ));
                if (hop2) {
                    railByTileId[hop2] = { level: 1, damaged: false };
                }
            }
        }
    });

    const railEdges = rebuildRailEdges(railByTileId, tileAdjacencyById);
    return { railByTileId, railEdges };
}

/**
 * 严格沿己方/盟友控制且完好未交火的已建铁路网执行最短路径搜索。
 */
export function findFriendlyRailPath(
    state,
    startTileId,
    targetTileId,
    factionId,
    { alliedIds = null, allowCombatTarget = false, maxSteps = 80 } = {},
) {
    const tt = state?.tacticalTiles;
    const tilesById = state?.campaignMap?.tilesById;
    if (!tt?.ownerByTileId || !tilesById || !startTileId || !targetTileId || !factionId) return null;
    const ownerByTileId = tt.ownerByTileId;
    const railByTileId = tt.railByTileId || {};
    const combatByTileId = tt.combatByTileId || {};
    const tileAdj = state.campaignMap?.tileAdjacencyById || {};
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);
    const friendlySet = new Set([factionId, ...allies]);

    const isPassableRailTile = (tid, isGoal = false) => {
        if (isImpassableObstacleTile(tilesById[tid])) return false;
        if (!isRailEntryIntact(railByTileId[tid])) return false;
        const own = ownerByTileId[tid];
        if (!own || !friendlySet.has(own)) return false;
        if ((!isGoal || !allowCombatTarget) && combatByTileId[tid]) {
            return false;
        }
        return true;
    };

    if (!isPassableRailTile(startTileId, startTileId === targetTileId)) return null;
    if (startTileId === targetTileId) return [startTileId];
    if (!isPassableRailTile(targetTileId, true)) return null;

    const parent = new Map([[startTileId, null]]);
    const dist = new Map([[startTileId, 0]]);
    const queue = [startTileId];

    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        const d = dist.get(cur) || 0;
        if (d >= maxSteps) continue;
        const nbs = tileAdj[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (parent.has(nb)) continue;
            const isGoal = nb === targetTileId;
            if (!isPassableRailTile(nb, isGoal)) continue;
            parent.set(nb, cur);
            dist.set(nb, d + 1);
            if (isGoal) {
                const path = [];
                let ptr = nb;
                while (ptr) {
                    path.push(ptr);
                    ptr = parent.get(ptr);
                }
                path.reverse();
                return path;
            }
            queue.push(nb);
        }
    }
    return null;
}

/**
 * 寻找从目标友方格回到己方既有完好铁路网的最短己方陆地路径（用于“一键接轨走廊”铺设）。
 * 返回需要新建/抢修的六角格列表（从靠近既有铁路网一端向目标格排序）。
 */
export function findShortestFriendlyHexPathToRailNetwork(
    state,
    targetTileId,
    factionId,
    { maxSteps = RAIL_AUTO_EXTEND_MAX_HOPS } = {},
) {
    const tt = state?.tacticalTiles;
    const tileAdj = state?.campaignMap?.tileAdjacencyById || {};
    const tilesById = state?.campaignMap?.tilesById || {};
    if (!tt?.ownerByTileId || !targetTileId || !factionId) return null;
    if (isImpassableObstacleTile(tilesById[targetTileId])) return null;
    const ownerByTileId = tt.ownerByTileId;
    const railByTileId = tt.railByTileId || {};
    if (ownerByTileId[targetTileId] !== factionId) return null;
    if (isRailEntryIntact(railByTileId[targetTileId])) return [];

    const parent = new Map([[targetTileId, null]]);
    const dist = new Map([[targetTileId, 0]]);
    const queue = [targetTileId];

    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        const d = dist.get(cur) || 0;
        if (d >= maxSteps) continue;
        const nbs = tileAdj[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (parent.has(nb)) continue;
            if (isImpassableObstacleTile(tilesById[nb])) continue;
            if (ownerByTileId[nb] !== factionId) continue;
            parent.set(nb, cur);
            dist.set(nb, d + 1);
            if (isRailEntryIntact(railByTileId[nb])) {
                const toBuild = [];
                let ptr = cur;
                while (ptr) {
                    toBuild.push(ptr);
                    ptr = parent.get(ptr);
                }
                return toBuild;
            }
            queue.push(nb);
        }
    }
    return null;
}

/**
 * 战火易手或战略打击造成单格铁轨损毁（保留路基但中断通车，占领方可低成本抢修）。
 */
export function damageRailAtTile(tacticalTiles, tileId) {
    if (!tacticalTiles?.railByTileId || !tileId) return false;
    const entry = tacticalTiles.railByTileId[tileId];
    if (!isRailEntryIntact(entry)) return false;
    tacticalTiles.railByTileId = {
        ...tacticalTiles.railByTileId,
        [tileId]: { level: Math.max(1, Number(entry.level) || 1), damaged: true },
    };
    tacticalTiles.railRevision = (Number(tacticalTiles.railRevision) || 0) + 1;
    tacticalTiles.structureRevision = (Number(tacticalTiles.structureRevision) || 0) + 1;
    return true;
}
