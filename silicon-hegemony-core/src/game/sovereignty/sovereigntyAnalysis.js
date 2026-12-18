/**
 * @file sovereigntyAnalysis.js
 * @description 上层主权场空间统计与几何连通性分析：
 * - 单次全图扫描计算底层区块内各方占比与实控几何质心；
 * - 基于首都/补给枢纽坐标的 4 邻接 BFS 连通性检查（用于精准识别孤立合围口袋）。
 */

import { getBaseMapRaster, planeToGrid } from './sovereigntyRaster.js';
import { decodeOwnerGrid, getFactionForSlot, getSlotForFaction } from './sovereigntyCodec.js';

const regionStatsCache = new WeakMap();
let _statScratchCap = 0;
let _statCounts = new Int32Array(0);
let _statSumX = new Float64Array(0);
let _statSumY = new Float64Array(0);
let _statFactionTotals = new Int32Array(32);

/**
 * 一次性快速扫描整个 240x150 上层主权场，统计每个底层地理区块内各方实际控制占比、总格数及真实几何质心。
 * 同一 (field.chunks, revision, palette.length) 下 WeakMap 缓存直返（O(1)）。
 */
export function computeSovereigntyRegionStats(state) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster) {
        return null;
    }
    const numSlots = field.palette.length;
    const rev = field.revision ?? 0;
    const cached = regionStatsCache.get(field.chunks);
    if (cached && cached.revision === rev && cached.numSlots === numSlots && cached.raster === raster) {
        return cached.stats;
    }

    const grid = decodeOwnerGrid(field);
    if (!grid) return null;

    const W = field.width;
    const H = field.height;
    const numRegions = raster.regionIds.length;
    const needed = numRegions * numSlots;

    if (needed > _statScratchCap) {
        _statScratchCap = needed;
        _statCounts = new Int32Array(needed);
        _statSumX = new Float64Array(needed);
        _statSumY = new Float64Array(needed);
    } else {
        _statCounts.fill(0, 0, needed);
        _statSumX.fill(0, 0, needed);
        _statSumY.fill(0, 0, needed);
    }
    if (numSlots > _statFactionTotals.length) {
        _statFactionTotals = new Int32Array(numSlots);
    } else {
        _statFactionTotals.fill(0, 0, numSlots);
    }

    const counts = _statCounts;
    const sumX = _statSumX;
    const sumY = _statSumY;
    const factionTotalCells = _statFactionTotals;
    const regionGrid = raster.regionGrid;

    for (let gy = 0; gy < H; gy += 1) {
        const row = gy * W;
        const gyMid = gy + 0.5;
        for (let gx = 0; gx < W; gx += 1) {
            const idx = row + gx;
            const rIdx = regionGrid[idx];
            if (rIdx < 0) continue;
            const slot = grid[idx];
            if (slot >= numSlots) continue;
            const off = rIdx * numSlots + slot;
            counts[off] += 1;
            sumX[off] += gx + 0.5;
            sumY[off] += gyMid;
            if (slot > 0) factionTotalCells[slot] += 1;
        }
    }

    const byTerritoryId = {};
    const factionCellCounts = {};
    const palette = field.palette;
    for (let s = 1; s < numSlots; s += 1) {
        const fid = palette[s];
        if (fid) factionCellCounts[fid] = factionTotalCells[s];
    }

    const invW = 1 / W;
    const invH = 1 / H;
    const regionsById = state.campaignMap.regionsById;

    for (let rIdx = 0; rIdx < numRegions; rIdx += 1) {
        const tid = raster.regionIds[rIdx];
        const totalLand = Math.max(1, raster.regionCellCounts[rIdx]);
        const invTotalLand = 1 / totalLand;
        const shares = {};
        const centroids = {};
        let majorityFactionId = null;
        let majorityShare = 0;
        const baseOff = rIdx * numSlots;
        const neutralCells = counts[baseOff];

        for (let s = 1; s < numSlots; s += 1) {
            const c = counts[baseOff + s];
            if (c <= 0) continue;
            const fid = palette[s];
            if (!fid) continue;
            const share = Math.round(c * invTotalLand * 10000) / 10000;
            shares[fid] = share;
            const invC = 1 / c;
            centroids[fid] = [
                Math.round(sumX[baseOff + s] * invC * invW * 100000) / 100000,
                Math.round(sumY[baseOff + s] * invC * invH * 100000) / 100000,
            ];
            if (share > majorityShare) {
                majorityShare = share;
                majorityFactionId = fid;
            }
        }

        const region = regionsById[tid];
        let hubControllerId = null;
        if (region && Number.isFinite(region.planeX) && Number.isFinite(region.planeY)) {
            let hx = Math.floor(region.planeX * W);
            let hy = Math.floor(region.planeY * H);
            if (hx < 0) hx = 0; else if (hx >= W) hx = W - 1;
            if (hy < 0) hy = 0; else if (hy >= H) hy = H - 1;
            hubControllerId = getFactionForSlot(field, grid[hy * W + hx]);
        }

        byTerritoryId[tid] = {
            territoryId: tid,
            totalCells: totalLand,
            neutralShare: Math.round(neutralCells * invTotalLand * 10000) / 10000,
            shares,
            centroids,
            hubControllerId,
            majorityFactionId,
            majorityShare,
        };
    }

    const stats = {
        byTerritoryId,
        factionCellCounts,
    };
    regionStatsCache.set(field.chunks, { revision: rev, numSlots, raster, stats });
    return stats;
}

/**
 * 几何包围/孤立口袋检测（基于上层真实主权场 4 邻接连通性 BFS）：
 * 从各势力的首都/补给枢纽出发，找出与后方补给网断开的孤立口袋坐标集合。
 */
export function computeSovereigntyConnectivityMask(state, factionId) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster || !factionId) return null;

    const ownSlot = getSlotForFaction(field, factionId);
    if (ownSlot <= 0) return null;
    const grid = decodeOwnerGrid(field);
    if (!grid) return null;

    const W = field.width;
    const H = field.height;
    const connected = new Uint8Array(W * H);
    const queue = new Int32Array(W * H);
    let head = 0;
    let tail = 0;

    const sitesById = state.worldSites?.byId || null;
    if (sitesById) {
        Object.values(sitesById).forEach((site) => {
            if (!site || site.ownerFactionId !== factionId) return;
            if (!site.isCapital && site.kind !== 'supply_depot' && site.kind !== 'naval_base') return;
            const [sx, sy] = planeToGrid(site.planeX, site.planeY, W, H);
            const idx = sy * W + sx;
            if (grid[idx] === ownSlot && !connected[idx]) {
                connected[idx] = 1;
                queue[tail] = idx;
                tail += 1;
            }
        });
    }
    if (tail === 0) {
        Object.values(state.territories || {}).forEach((t) => {
            if (!t || t.owner !== factionId || !t.is_capital) return;
            const reg = state.campaignMap?.regionsById?.[t.id];
            if (!reg) return;
            const [sx, sy] = planeToGrid(reg.planeX, reg.planeY, W, H);
            const idx = sy * W + sx;
            if (grid[idx] === ownSlot && !connected[idx]) {
                connected[idx] = 1;
                queue[tail] = idx;
                tail += 1;
            }
        });
    }

    while (head < tail) {
        const cur = queue[head];
        head += 1;
        const gx = cur % W;
        const gy = (cur - gx) / W;
        if (gx > 0) {
            const n = cur - 1;
            if (!connected[n] && grid[n] === ownSlot) {
                connected[n] = 1;
                queue[tail] = n;
                tail += 1;
            }
        }
        if (gx + 1 < W) {
            const n = cur + 1;
            if (!connected[n] && grid[n] === ownSlot) {
                connected[n] = 1;
                queue[tail] = n;
                tail += 1;
            }
        }
        if (gy > 0) {
            const n = cur - W;
            if (!connected[n] && grid[n] === ownSlot) {
                connected[n] = 1;
                queue[tail] = n;
                tail += 1;
            }
        }
        if (gy + 1 < H) {
            const n = cur + W;
            if (!connected[n] && grid[n] === ownSlot) {
                connected[n] = 1;
                queue[tail] = n;
                tail += 1;
            }
        }
    }

    return connected;
}
