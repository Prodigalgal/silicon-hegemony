import {
    DCOST8,
    DX8,
    DY8,
    getContinuousNavGrid,
    getContinuousSeaNavGrid,
    LAND_PATH_CACHE_LIMIT,
    OCTILE_DIAG_DELTA,
    SEA_PATH_CACHE_LIMIT,
} from './continuousNavigationGrid.js';
import {
    clampToPassablePlanePoint,
    findNearestPassableNavCell,
    findNearestSeaPoint,
    hasClearLineOnRaster,
    hasClearSeaLineOnRaster,
    isRasterPointPassable,
    isSeaPlanePoint,
    lineCrossesMountain,
} from './terrainPassability.js';

// 模块级世代复用 A* 工作区（零每次调用 81KB 分配与 27k fill 开销）
let _astarCap = 0;

let _astarG = new Float32Array(0);

let _astarParent = new Int32Array(0);

let _astarSeen = new Uint32Array(0);

let _astarClosed = new Uint32Array(0);

let _astarStamp = 1;

let _heapCap = 16384;

let _heapNodes = new Int32Array(_heapCap);

let _heapF = new Float32Array(_heapCap);

let _heapLen = 0;

function ensureAstarScratch(total) {
    if (total > _astarCap) {
        _astarCap = total;
        _astarG = new Float32Array(total);
        _astarParent = new Int32Array(total);
        _astarSeen = new Uint32Array(total);
        _astarClosed = new Uint32Array(total);
        _astarStamp = 1;
    } else {
        _astarStamp += 1;
        if (_astarStamp >= 0xfffffff0) {
            _astarSeen.fill(0);
            _astarClosed.fill(0);
            _astarStamp = 1;
        }
    }
    _heapLen = 0;
    return _astarStamp;
}

function pushHeap(node, f) {
    let i = _heapLen;
    if (i >= _heapCap) {
        _heapCap <<= 1;
        const nextN = new Int32Array(_heapCap);
        const nextF = new Float32Array(_heapCap);
        nextN.set(_heapNodes);
        nextF.set(_heapF);
        _heapNodes = nextN;
        _heapF = nextF;
    }
    _heapLen = i + 1;
    while (i > 0) {
        const p = (i - 1) >> 1;
        const pf = _heapF[p];
        if (pf <= f) break;
        _heapNodes[i] = _heapNodes[p];
        _heapF[i] = pf;
        i = p;
    }
    _heapNodes[i] = node;
    _heapF[i] = f;
}

function popHeap() {
    const top = _heapNodes[0];
    const len = _heapLen - 1;
    _heapLen = len;
    if (len > 0) {
        const lastN = _heapNodes[len];
        const lastF = _heapF[len];
        let i = 0;
        while (true) {
            const l = (i << 1) + 1;
            if (l >= len) break;
            const r = l + 1;
            let sm = i;
            let smF = lastF;
            const lf = _heapF[l];
            if (lf < smF) {
                sm = l;
                smF = lf;
            }
            if (r < len) {
                const rf = _heapF[r];
                if (rf < smF) {
                    sm = r;
                    smF = rf;
                }
            }
            if (sm === i) break;
            _heapNodes[i] = _heapNodes[sm];
            _heapF[i] = smF;
            i = sm;
        }
        _heapNodes[i] = lastN;
        _heapF[i] = lastF;
    }
    return top;
}

function spliceEndpointsOntoCoreWaypoints(raster, corePts, sx, sy, ex, ey, checkClearFn, startEndC, startEndLooseC, finalC) {
    const n = corePts.length;
    const out = new Array(n);
    for (let i = 0; i < n; i += 1) {
        out[i] = [corePts[i][0], corePts[i][1]];
    }
    if (out.length >= 2 && checkClearFn(raster, sx, sy, out[1][0], out[1][1], startEndC)) {
        out[0] = [sx, sy];
    } else if (checkClearFn(raster, sx, sy, out[0][0], out[0][1], startEndLooseC)) {
        out.unshift([sx, sy]);
    } else {
        return null;
    }
    const lastIdx = out.length - 1;
    if (out.length >= 2 && checkClearFn(raster, out[lastIdx - 1][0], out[lastIdx - 1][1], ex, ey, startEndC)) {
        out[lastIdx] = [ex, ey];
    } else if (checkClearFn(raster, out[lastIdx][0], out[lastIdx][1], ex, ey, startEndLooseC)) {
        out.push([ex, ey]);
    } else {
        return null;
    }
    let totalLen = 0;
    for (let i = 1; i < out.length; i += 1) {
        if (finalC !== null && !checkClearFn(raster, out[i - 1][0], out[i - 1][1], out[i][0], out[i][1], finalC)) {
            return null;
        }
        const dx = out[i][0] - out[i - 1][0];
        const dy = out[i][1] - out[i - 1][1];
        totalLen += Math.sqrt(dx * dx + dy * dy);
    }
    return { waypoints: out, length: totalLen };
}

/**
 * 连续陆地避山 A* 寻路：
 * 返回严格绕开海洋与山脉脊线的平滑航点数组 [[px, py], ...]。
 */
export function findContinuousLandPath(campaignMap, startX, startY, endX, endY, { maxExpansions = 14000, detailed = false } = {}) {
    const nav = getContinuousNavGrid(campaignMap, detailed);
    if (!nav) {
        return { ok: false, waypoints: [], length: 0, detouredMountain: false };
    }
    const { width: NW, height: NH, passable, cost, componentId, raster, pathCache } = nav;
    const [sx, sy] = clampToPassablePlanePoint(campaignMap, startX, startY, 28, { minMountainDist: 1, minSeaDist: 1 });
    const [ex, ey] = clampToPassablePlanePoint(campaignMap, endX, endY, 28, { minMountainDist: 1, minSeaDist: 1 });
    if (!isRasterPointPassable(raster, sx, sy) || !isRasterPointPassable(raster, ex, ey)) {
        return { ok: false, waypoints: [], length: 0, detouredMountain: false };
    }

    if (hasClearLineOnRaster(raster, sx, sy, ex, ey, 0.92)) {
        const dx = ex - sx;
        const dy = ey - sy;
        return {
            ok: true,
            waypoints: [[sx, sy], [ex, ey]],
            length: Math.sqrt(dx * dx + dy * dy),
            detouredMountain: false,
        };
    }

    const startCell = findNearestPassableNavCell(nav, (sx * NW) | 0, (sy * NH) | 0);
    const goalCell = findNearestPassableNavCell(nav, (ex * NW) | 0, (ey * NH) | 0);
    const retryDetailed = () => detailed ? { ok: false, waypoints: [], length: 0, detouredMountain: false }
        : findContinuousLandPath(campaignMap, sx, sy, ex, ey, { maxExpansions, detailed: true });
    if (startCell < 0 || goalCell < 0) return retryDetailed();
    if (startCell === goalCell) {
        if (hasClearLineOnRaster(raster, sx, sy, ex, ey, 0.15)) {
            const dx = ex - sx;
            const dy = ey - sy;
            return { ok: true, waypoints: [[sx, sy], [ex, ey]], length: Math.sqrt(dx * dx + dy * dy), detouredMountain: false };
        }
        return retryDetailed();
    }

    // O(1) 连通分量早拒：跨海/被封闭山脉阻隔的不可达查询直接纳秒返回（零 14,000 节点展开！）
    if (componentId[startCell] !== componentId[goalCell]) {
        return retryDetailed();
    }

    // 走廊 LRU 缓存命中（所有单位与军团共享已验证成功的避山走廊缓存，消除 5000 展开调用重复算路！）
    const cacheKey = startCell * NW * NH + goalCell;
    const cachedCore = pathCache.get(cacheKey);
    if (cachedCore) {
        pathCache.delete(cacheKey);
        pathCache.set(cacheKey, cachedCore);
        const spliced = spliceEndpointsOntoCoreWaypoints(
            raster, cachedCore.corePts, sx, sy, ex, ey,
            hasClearLineOnRaster, 0.35, 0.20, 0.0,
        ) || spliceEndpointsOntoCoreWaypoints(
            raster, cachedCore.corePts, sx, sy, ex, ey,
            hasClearLineOnRaster, 0.12, 0.0, 0.0,
        );
        if (spliced) return { ok: true, ...spliced, detouredMountain: lineCrossesMountain(raster, sx, sy, ex, ey) };
    }

    const total = NW * NH;
    const stamp = ensureAstarScratch(total);

    const gxGoal = goalCell % NW;
    const gyGoal = (goalCell - gxGoal) / NW;

    _astarSeen[startCell] = stamp;
    _astarG[startCell] = 0;
    _astarParent[startCell] = -1;
    const sxN = startCell % NW;
    const syN = (startCell - sxN) / NW;
    const h0x = sxN > gxGoal ? sxN - gxGoal : gxGoal - sxN;
    const h0y = syN > gyGoal ? syN - gyGoal : gyGoal - syN;
    pushHeap(startCell, (h0x + h0y) + OCTILE_DIAG_DELTA * (h0x < h0y ? h0x : h0y));

    let found = false;
    let expansions = 0;

    while (_heapLen > 0 && expansions < maxExpansions) {
        const cur = popHeap();
        if (_astarClosed[cur] === stamp) continue;
        _astarClosed[cur] = stamp;
        expansions += 1;

        if (cur === goalCell) {
            found = true;
            break;
        }

        const cx = cur % NW;
        const cy = (cur - cx) / NW;
        const rowC = cy * NW;
        const baseG = _astarG[cur];

        for (let d = 0; d < 8; d += 1) {
            const nx = cx + DX8[d];
            const ny = cy + DY8[d];
            if (nx < 0 || nx >= NW || ny < 0 || ny >= NH) continue;
            const nIdx = ny * NW + nx;
            if (!passable[nIdx] || _astarClosed[nIdx] === stamp) continue;
            if (d >= 4) {
                if (!passable[rowC + nx] || !passable[ny * NW + cx]) continue;
            }
            const nextG = baseG + DCOST8[d] * cost[nIdx];
            if (_astarSeen[nIdx] !== stamp || nextG < _astarG[nIdx]) {
                _astarSeen[nIdx] = stamp;
                _astarG[nIdx] = nextG;
                _astarParent[nIdx] = cur;
                const hx = nx > gxGoal ? nx - gxGoal : gxGoal - nx;
                const hy = ny > gyGoal ? ny - gyGoal : gyGoal - ny;
                pushHeap(nIdx, nextG + (hx + hy) + OCTILE_DIAG_DELTA * (hx < hy ? hx : hy));
            }
        }
    }

    if (!found) {
        return { ok: false, waypoints: [], length: 0, detouredMountain: false };
    }

    const rawPts = [];
    let cursor = goalCell;
    const invNW = 1 / NW;
    const invNH = 1 / NH;
    while (cursor >= 0) {
        const cx = cursor % NW;
        const cy = (cursor - cx) / NW;
        rawPts.push([(cx + 0.5) * invNW, (cy + 0.5) * invNH]);
        if (cursor === startCell) break;
        cursor = _astarParent[cursor];
    }
    rawPts.reverse();

    // 先对网格中心骨架做贪心拉直（用于安全缓存复用于相同 (startCell, goalCell) 走廊）
    const corePruned = [rawPts[0]];
    let anchor = 0;
    while (anchor < rawPts.length - 1) {
        let furthest = anchor + 1;
        const axP = rawPts[anchor][0];
        const ayP = rawPts[anchor][1];
        for (let probe = rawPts.length - 1; probe > anchor + 1; probe -= 1) {
            if (hasClearLineOnRaster(raster, axP, ayP, rawPts[probe][0], rawPts[probe][1], 0.92)) {
                furthest = probe;
                break;
            }
        }
        corePruned.push(rawPts[furthest]);
        anchor = furthest;
    }

    const detouredMtn = lineCrossesMountain(raster, sx, sy, ex, ey);
    if (pathCache.size >= LAND_PATH_CACHE_LIMIT) {
        const firstKey = pathCache.keys().next().value;
        if (firstKey !== undefined) pathCache.delete(firstKey);
    }
    pathCache.set(cacheKey, { corePts: corePruned });

    const spliced = spliceEndpointsOntoCoreWaypoints(
        raster, corePruned, sx, sy, ex, ey,
        hasClearLineOnRaster, 0.35, 0.20, 0.0,
    ) || spliceEndpointsOntoCoreWaypoints(
        raster, corePruned, sx, sy, ex, ey,
        hasClearLineOnRaster, 0.12, 0.0, 0.0,
    );
    if (!spliced) return retryDetailed();
    return {
        ok: true,
        waypoints: spliced.waypoints,
        length: spliced.length,
        detouredMountain: detouredMtn,
    };
}

/**
 * 连续海域 A* 导航（严格仅在海域格子穿行，绝不穿越陆地或半岛，并做海域视线拉直平滑）。
 */
export function findContinuousSeaPath(campaignMap, startX, startY, endX, endY, {
    maxExpansions = 16000, detailed = false, clearanceMetres = 0,
} = {}) {
    const nav = getContinuousSeaNavGrid(campaignMap, detailed, clearanceMetres);
    if (!nav) {
        return { ok: false, waypoints: [], length: 0 };
    }
    const { width: NW, height: NH, passable, cost, componentId, raster, pathCache } = nav;
    const sPt = isSeaPlanePoint(campaignMap, startX, startY)
        ? [startX, startY]
        : findNearestSeaPoint(campaignMap, startX, startY, 22);
    const ePt = isSeaPlanePoint(campaignMap, endX, endY)
        ? [endX, endY]
        : findNearestSeaPoint(campaignMap, endX, endY, 22);
    if (!sPt || !ePt) {
        return { ok: false, waypoints: [], length: 0 };
    }
    const [sx, sy] = sPt;
    const [ex, ey] = ePt;
    if (clearanceMetres > 0 && (!hasClearSeaLineOnRaster(raster, sx, sy, sx, sy, 0)
        || !hasClearSeaLineOnRaster(raster, ex, ey, ex, ey, 0))) {
        return { ok: false, waypoints: [], length: 0 };
    }

    if (hasClearSeaLineOnRaster(raster, sx, sy, ex, ey, 0.50)) {
        const dx = ex - sx;
        const dy = ey - sy;
        return {
            ok: true,
            waypoints: [[sx, sy], [ex, ey]],
            length: Math.sqrt(dx * dx + dy * dy),
        };
    }

    const startCell = findNearestPassableNavCell(nav, (sx * NW) | 0, (sy * NH) | 0, 14);
    const goalCell = findNearestPassableNavCell(nav, (ex * NW) | 0, (ey * NH) | 0, 14);
    const retryDetailed = () => detailed ? { ok: false, waypoints: [], length: 0 }
        : findContinuousSeaPath(campaignMap, sx, sy, ex, ey, { maxExpansions, detailed: true, clearanceMetres });
    if (startCell < 0 || goalCell < 0) return retryDetailed();
    if (startCell === goalCell) {
        if (!hasClearSeaLineOnRaster(raster, sx, sy, ex, ey, 0)) return retryDetailed();
        const dx = ex - sx;
        const dy = ey - sy;
        return { ok: true, waypoints: [[sx, sy], [ex, ey]], length: Math.sqrt(dx * dx + dy * dy) };
    }

    if (componentId[startCell] !== componentId[goalCell]) {
        return retryDetailed();
    }

    const cacheKey = startCell * NW * NH + goalCell;
    const cachedCore = pathCache.get(cacheKey);
    if (cachedCore) {
        pathCache.delete(cacheKey);
        pathCache.set(cacheKey, cachedCore);
        const spliced = spliceEndpointsOntoCoreWaypoints(
            raster, cachedCore, sx, sy, ex, ey,
            hasClearSeaLineOnRaster, 0.25, 0.0, 0.0,
        );
        if (spliced) {
            return { ok: true, waypoints: spliced.waypoints, length: spliced.length };
        }
    }

    const total = NW * NH;
    const stamp = ensureAstarScratch(total);

    const gxGoal = goalCell % NW;
    const gyGoal = (goalCell - gxGoal) / NW;

    _astarSeen[startCell] = stamp;
    _astarG[startCell] = 0;
    _astarParent[startCell] = -1;
    const sxN = startCell % NW;
    const syN = (startCell - sxN) / NW;
    const h0x = sxN > gxGoal ? sxN - gxGoal : gxGoal - sxN;
    const h0y = syN > gyGoal ? syN - gyGoal : gyGoal - syN;
    pushHeap(startCell, (h0x + h0y) + OCTILE_DIAG_DELTA * (h0x < h0y ? h0x : h0y));

    let found = false;
    let expansions = 0;
    while (_heapLen > 0 && expansions < maxExpansions) {
        const cur = popHeap();
        if (_astarClosed[cur] === stamp) continue;
        _astarClosed[cur] = stamp;
        expansions += 1;
        if (cur === goalCell) {
            found = true;
            break;
        }
        const cx = cur % NW;
        const cy = (cur - cx) / NW;
        const rowC = cy * NW;
        const baseG = _astarG[cur];
        for (let d = 0; d < 8; d += 1) {
            const nx = cx + DX8[d];
            const ny = cy + DY8[d];
            if (nx < 0 || nx >= NW || ny < 0 || ny >= NH) continue;
            const nIdx = ny * NW + nx;
            if (!passable[nIdx] || _astarClosed[nIdx] === stamp) continue;
            if (d >= 4) {
                if (!passable[rowC + nx] || !passable[ny * NW + cx]) continue;
            }
            const nextG = baseG + DCOST8[d] * cost[nIdx];
            if (_astarSeen[nIdx] !== stamp || nextG < _astarG[nIdx]) {
                _astarSeen[nIdx] = stamp;
                _astarG[nIdx] = nextG;
                _astarParent[nIdx] = cur;
                const hx = nx > gxGoal ? nx - gxGoal : gxGoal - nx;
                const hy = ny > gyGoal ? ny - gyGoal : gyGoal - ny;
                pushHeap(nIdx, nextG + (hx + hy) + OCTILE_DIAG_DELTA * (hx < hy ? hx : hy));
            }
        }
    }
    if (!found) {
        return { ok: false, waypoints: [], length: 0 };
    }

    const rawPts = [];
    let cursor = goalCell;
    const invNW = 1 / NW;
    const invNH = 1 / NH;
    while (cursor >= 0) {
        const cx = cursor % NW;
        const cy = (cursor - cx) / NW;
        rawPts.push([(cx + 0.5) * invNW, (cy + 0.5) * invNH]);
        if (cursor === startCell) break;
        cursor = _astarParent[cursor];
    }
    rawPts.reverse();

    const corePruned = [rawPts[0]];
    let anchor = 0;
    while (anchor < rawPts.length - 1) {
        let furthest = anchor + 1;
        const axP = rawPts[anchor][0];
        const ayP = rawPts[anchor][1];
        for (let probe = rawPts.length - 1; probe > anchor + 1; probe -= 1) {
            if (hasClearSeaLineOnRaster(raster, axP, ayP, rawPts[probe][0], rawPts[probe][1], 0.50)) {
                furthest = probe;
                break;
            }
        }
        corePruned.push(rawPts[furthest]);
        anchor = furthest;
    }

    if (pathCache.size >= SEA_PATH_CACHE_LIMIT) {
        const firstKey = pathCache.keys().next().value;
        if (firstKey !== undefined) pathCache.delete(firstKey);
    }
    pathCache.set(cacheKey, corePruned);

    const spliced = spliceEndpointsOntoCoreWaypoints(
        raster, corePruned, sx, sy, ex, ey,
        hasClearSeaLineOnRaster, 0.25, 0.0, 0.0,
    );
    if (!spliced) return retryDetailed();
    return {
        ok: true,
        waypoints: spliced.waypoints,
        length: spliced.length,
    };
}
