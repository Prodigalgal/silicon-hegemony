/**
 * @file hexPathing.js
 * @description 纯正六角格寻路与陆路铁路走廊规划模块：
 *              1. `findLandHexPath`：严格沿 `tileAdjacencyById` 相邻六边形陆地格网执行 A* 寻路，
 *                 绝不跨越海洋、湖泊或非相邻跳格，并支持地形代价与铁路优先加权；
 *              2. `buildHexRailCorridors`：为每条州际铁路规划真实陆地六角格路径 `tilePath`，
 *                 自动剔除无法经陆地六角格连通的跨海伪铁路，输出 `railTileEdgeKeys` 与 `railTileIds`
 *                 供 3D 静态轨、动态铁路补给流与部队铁路提速共享。
 */

const TERRAIN_PATH_COST = Object.freeze({
    PLAINS: 1.0,
    URBAN: 0.92,
    DESERT: 1.15,
    FOREST: 1.24,
    SWAMP: 1.48,
    MOUNTAINS: Infinity,
    MOUNTAIN: Infinity,
});

export function isMountainTerrain(terrain) {
    const k = String(terrain || '').trim().toUpperCase();
    return k === 'MOUNTAINS' || k === 'MOUNTAIN';
}

export function isImpassableObstacleTile(tileOrTerrain) {
    if (!tileOrTerrain) return false;
    const terrain = typeof tileOrTerrain === 'string' ? tileOrTerrain : tileOrTerrain.terrain;
    return isMountainTerrain(terrain);
}

export function makeTileEdgeKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function hexHeuristic(aTile, bTile) {
    if (!aTile || !bTile) return 0;
    if (Number.isInteger(aTile.q) && Number.isInteger(aTile.r) && Number.isInteger(bTile.q) && Number.isInteger(bTile.r)) {
        const dq = bTile.q - aTile.q;
        const dr = bTile.r - aTile.r;
        const ds = -dq - dr;
        return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds)) * 0.58;
    }
    return Math.hypot((bTile.planeX ?? 0) - (aTile.planeX ?? 0), (bTile.planeY ?? 0) - (aTile.planeY ?? 0)) * 28;
}

/**
 * 在陆地六角格图 (`tileAdjacencyById`) 上执行严格六边形步进 A* 最短路径搜索。
 * 每一步必然经过共享六边形边，绝不会跨越海湾、海峡或非邻接格。
 */
export function findLandHexPath(campaignMap, fromTileId, toTileId, {
    allowedPredicate = null,
    allowTargetTile = true,
    maxSteps = 96,
    preferRail = false,
    useTerrainCost = true,
    railEdgeSet = null,
} = {}) {
    const tilesById = campaignMap?.tilesById;
    const adj = campaignMap?.tileAdjacencyById;
    if (!tilesById || !adj || !fromTileId || !toTileId) return null;
    if (!tilesById[fromTileId] || !tilesById[toTileId]) return null;
    if (isImpassableObstacleTile(tilesById[fromTileId]) || isImpassableObstacleTile(tilesById[toTileId])) return null;
    if (fromTileId === toTileId) return [fromTileId];

    const goalTile = tilesById[toTileId];
    const resolvedRailSet = preferRail
        ? (railEdgeSet instanceof Set
            ? railEdgeSet
            : (Array.isArray(campaignMap?.railTileEdgeKeys) && campaignMap.railTileEdgeKeys.length > 0
                ? new Set(campaignMap.railTileEdgeKeys)
                : null))
        : null;

    const gScore = new Map([[fromTileId, 0]]);
    const hops = new Map([[fromTileId, 0]]);
    const parent = new Map([[fromTileId, null]]);
    const closed = new Set();

    // 轻量二叉堆优先队列（避免大规模地球 2,123 格时 O(N^2) 扫描）
    const heap = [{ id: fromTileId, f: hexHeuristic(tilesById[fromTileId], goalTile) }];
    const pushHeap = (node) => {
        heap.push(node);
        let idx = heap.length - 1;
        while (idx > 0) {
            const p = (idx - 1) >> 1;
            if (heap[p].f <= heap[idx].f) break;
            const tmp = heap[p];
            heap[p] = heap[idx];
            heap[idx] = tmp;
            idx = p;
        }
    };
    const popHeap = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length > 0 && last) {
            heap[0] = last;
            let idx = 0;
            const n = heap.length;
            while (true) {
                let smallest = idx;
                const l = idx * 2 + 1;
                const r = l + 1;
                if (l < n && heap[l].f < heap[smallest].f) smallest = l;
                if (r < n && heap[r].f < heap[smallest].f) smallest = r;
                if (smallest === idx) break;
                const tmp = heap[idx];
                heap[idx] = heap[smallest];
                heap[smallest] = tmp;
                idx = smallest;
            }
        }
        return top;
    };

    while (heap.length > 0) {
        const current = popHeap();
        const curId = current.id;
        if (closed.has(curId)) continue;
        closed.add(curId);

        if (curId === toTileId) {
            const path = [];
            let node = curId;
            while (node !== null) {
                path.unshift(node);
                node = parent.get(node);
            }
            return path;
        }

        const curHops = hops.get(curId) || 0;
        if (curHops >= maxSteps) continue;

        const curG = gScore.get(curId) ?? 0;
        const nbs = adj[curId] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nbId = nbs[i];
            if (closed.has(nbId)) continue;
            const isDest = nbId === toTileId;
            if (allowedPredicate && !(allowTargetTile && isDest) && !allowedPredicate(nbId)) {
                continue;
            }
            const nbTile = tilesById[nbId];
            if (!nbTile || isImpassableObstacleTile(nbTile)) continue;

            let stepCost = useTerrainCost
                ? (TERRAIN_PATH_COST[String(nbTile.terrain || 'PLAINS').toUpperCase()] ?? 1.0)
                : 1.0;
            if (resolvedRailSet && resolvedRailSet.has(makeTileEdgeKey(curId, nbId))) {
                stepCost *= 0.65;
            }

            const tentativeG = curG + stepCost;
            if (tentativeG < (gScore.get(nbId) ?? Infinity)) {
                gScore.set(nbId, tentativeG);
                hops.set(nbId, curHops + 1);
                parent.set(nbId, curId);
                pushHeap({ id: nbId, f: tentativeG + hexHeuristic(nbTile, goalTile) });
            }
        }
    }

    return null;
}

/**
 * 为地图上的所有州际铁路走廊计算真实六角格陆路 `tilePath`：
 * - 起点/终点严格锚定在两端行政省的枢纽六角格 `hubTileId`；
 * - 严格沿陆地六角格步进，若两端被海峡/海湾隔断或绕行过远则自动剔除跨海伪铁路；
 * - 同步汇总 `railTileEdgeKeys` 与 `railTileIds`，供行军提速、静态轨与 3D 铁路补给流复用。
 */
export function buildHexRailCorridors({
    regionsById = {},
    tilesById = {},
    tileAdjacencyById = {},
    rails = [],
    maxRailHops = 22,
} = {}) {
    if (!tilesById || !tileAdjacencyById || !Array.isArray(rails) || rails.length === 0) {
        return {
            rails: Array.isArray(rails) ? rails : [],
            railPairKeys: Array.isArray(rails) ? rails.map((r) => r.pairKey).filter(Boolean) : [],
            railTileEdgeKeys: [],
            railTileIds: [],
        };
    }

    // 重置 hasRail，仅对真正陆地连通且生成有效六角格路径的省份标记有铁路
    Object.values(regionsById).forEach((reg) => {
        if (reg) reg.hasRail = false;
    });

    const mapLike = { tilesById, tileAdjacencyById };
    const railEdgeSet = new Set();
    const railTileSet = new Set();
    const resolvedRails = [];
    const seenPairKeys = new Set();

    for (let i = 0; i < rails.length; i += 1) {
        const link = rails[i];
        const fromReg = regionsById[link?.fromId];
        const toReg = regionsById[link?.toId];
        if (!fromReg || !toReg || fromReg.id === toReg.id) continue;

        const pairKey = link.pairKey || (fromReg.id < toReg.id ? `${fromReg.id}|${toReg.id}` : `${toReg.id}|${fromReg.id}`);
        if (seenPairKeys.has(pairKey)) continue;

        const fromHub = fromReg.hubTileId || fromReg.tileIds?.[0] || null;
        const toHub = toReg.hubTileId || toReg.tileIds?.[0] || null;
        if (!fromHub || !toHub || !tilesById[fromHub] || !tilesById[toHub]) continue;
        if (fromHub === toHub) continue;

        const tilePath = findLandHexPath(mapLike, fromHub, toHub, {
            maxSteps: maxRailHops,
            preferRail: true,
            useTerrainCost: true,
            railEdgeSet,
        });
        if (!tilePath || tilePath.length < 2) continue;

        // 防止绕过巨大内海/海峡的超长离谱绕路铁路
        const tFrom = tilesById[fromHub];
        const tTo = tilesById[toHub];
        if (Number.isInteger(tFrom.q) && Number.isInteger(tFrom.r) && Number.isInteger(tTo.q) && Number.isInteger(tTo.r)) {
            const dq = tTo.q - tFrom.q;
            const dr = tTo.r - tFrom.r;
            const directHexDist = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(-dq - dr));
            if (directHexDist >= 2 && (tilePath.length - 1) > Math.max(directHexDist * 2.4 + 2, 10)) {
                continue;
            }
        }

        seenPairKeys.add(pairKey);
        fromReg.hasRail = true;
        toReg.hasRail = true;
        for (let k = 0; k < tilePath.length; k += 1) {
            railTileSet.add(tilePath[k]);
            if (k + 1 < tilePath.length) {
                railEdgeSet.add(makeTileEdgeKey(tilePath[k], tilePath[k + 1]));
            }
        }

        resolvedRails.push({
            fromId: fromReg.id,
            toId: toReg.id,
            pairKey,
            fromTileId: fromHub,
            toTileId: toHub,
            tilePath,
        });
    }

    return {
        rails: resolvedRails,
        railPairKeys: resolvedRails.map((r) => r.pairKey),
        railTileEdgeKeys: [...railEdgeSet],
        railTileIds: [...railTileSet],
    };
}
