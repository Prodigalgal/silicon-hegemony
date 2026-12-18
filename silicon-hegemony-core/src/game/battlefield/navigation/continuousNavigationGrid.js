import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getSeaClearanceRaster } from './seaClearance.js';

const NAV_SCALE = 2;

const navGridCache = new WeakMap();

const seaNavGridCache = new WeakMap();
const detailedLandCache = new WeakMap();
const detailedSeaCache = new WeakMap();

export const LAND_PATH_CACHE_LIMIT = 512;

export const SEA_PATH_CACHE_LIMIT = 256;

export const DX8 = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);

export const DY8 = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);

export const DCOST8 = new Float32Array([1, 1, 1, 1, 1.4142, 1.4142, 1.4142, 1.4142]);

export const OCTILE_DIAG_DELTA = 1.4142 - 2;

/**
 * 一次性预计算导航网格 8 邻域（含严格防斜角穿山守卫）连通分量编号，
 * 使任意跨海/跨孤立山谷陆路不可达查询从 14,000 次节点展开降为 O(1) 纳秒级早拒！
 */
function computeConnectedComponents(NW, NH, passable) {
    const total = NW * NH;
    const comp = new Int16Array(total);
    const queue = new Int32Array(total);
    let compId = 0;
    for (let i = 0; i < total; i += 1) {
        if (!passable[i] || comp[i] !== 0) continue;
        compId += 1;
        comp[i] = compId;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        while (head < tail) {
            const cur = queue[head++];
            const cx = cur % NW;
            const cy = (cur - cx) / NW;
            const rowC = cy * NW;
            for (let d = 0; d < 8; d += 1) {
                const nx = cx + DX8[d];
                const ny = cy + DY8[d];
                if (nx < 0 || nx >= NW || ny < 0 || ny >= NH) continue;
                const nIdx = ny * NW + nx;
                if (!passable[nIdx] || comp[nIdx] !== 0) continue;
                if (d >= 4) {
                    if (!passable[rowC + nx] || !passable[ny * NW + cx]) continue;
                }
                comp[nIdx] = compId;
                queue[tail++] = nIdx;
            }
        }
    }
    return comp;
}

export function getContinuousNavGrid(campaignMap, detailed = false) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) return null;
    const cache = detailed ? detailedLandCache : navGridCache;
    const cached = cache.get(campaignMap);
    if (cached) return cached;

    const RW = raster.width;
    const RH = raster.height;
    const cellSize = detailed ? 1 : NAV_SCALE;
    const subcells = cellSize * cellSize;
    const NW = Math.floor(RW / cellSize);
    const NH = Math.floor(RH / cellSize);
    const total = NW * NH;

    const passable = new Uint8Array(total);
    const cost = new Float32Array(total);
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const terrainCost = raster.terrainCost;
    const mountainDist = raster.mountainDist || null;
    const seaDist = raster.seaDist || null;

    for (let ny = 0; ny < NH; ny += 1) {
        const ry0 = ny * cellSize;
        for (let nx = 0; nx < NW; nx += 1) {
            const rx0 = nx * cellSize;
            let landSubs = 0;
            let mountainSubs = 0;
            let costSum = 0;
            let minMtnD = 99;
            let minSeaD = 99;
            for (let sy = 0; sy < cellSize; sy += 1) {
                const row = (ry0 + sy) * RW;
                for (let sx = 0; sx < cellSize; sx += 1) {
                    const idx = row + rx0 + sx;
                    if (regionGrid[idx] >= 0) {
                        landSubs += 1;
                        if (mountainMask?.[idx]) {
                            mountainSubs += 1;
                            minMtnD = 0;
                        } else {
                            const tc = terrainCost[idx];
                            costSum += Number.isFinite(tc) ? tc : 1.2;
                            if (mountainDist && mountainDist[idx] < minMtnD) minMtnD = mountainDist[idx];
                            if (seaDist && seaDist[idx] < minSeaD) minSeaD = seaDist[idx];
                        }
                    } else {
                        minSeaD = 0;
                    }
                }
            }
            const nIdx = ny * NW + nx;
            // 全部 4 个子格皆为可通行陆地（零海域、零山脉子格）才标记为可通行，彻底杜绝车辆擦海入水或穿山！
            if (landSubs === subcells && mountainSubs === 0) {
                passable[nIdx] = 1;
                let c = Math.max(1, costSum / subcells);
                if (minMtnD <= 1) c += 2.6;
                else if (minMtnD === 2) c += 0.90;
                if (raster.hasSea && minSeaD <= 1) c += 1.65;
                cost[nIdx] = c;
            } else {
                passable[nIdx] = 0;
                cost[nIdx] = Infinity;
            }
        }
    }

    // 紧邻不可通行导航格的边缘再次叠加柔和排斥权重
    for (let ny = 1; ny < NH - 1; ny += 1) {
        const row = ny * NW;
        for (let nx = 1; nx < NW - 1; nx += 1) {
            const idx = row + nx;
            if (!passable[idx]) continue;
            if (!passable[idx - 1] || !passable[idx + 1] || !passable[idx - NW] || !passable[idx + NW]) {
                cost[idx] += 0.75;
            }
        }
    }

    const componentId = computeConnectedComponents(NW, NH, passable);
    const nav = {
        width: NW,
        height: NH,
        passable,
        cost,
        componentId,
        raster,
        pathCache: new Map(),
    };
    cache.set(campaignMap, nav);
    return nav;
}

/**
 * 构建并缓存 120×75 连续海洋导航栅格（regionGrid < 0 的蓝海区域可通航，贴岸浅水柔和增权避免船体擦岸穿岛）。
 */
export function getContinuousSeaNavGrid(campaignMap, detailed = false, clearanceMetres = 0) {
    const baseRaster = getBaseMapRaster(campaignMap);
    if (!baseRaster || !baseRaster.hasSea) return null;
    const raster = getSeaClearanceRaster(baseRaster, clearanceMetres);
    const cache = detailed ? detailedSeaCache : seaNavGridCache;
    const cached = cache.get(raster);
    if (cached) return cached;

    const RW = raster.width;
    const RH = raster.height;
    const cellSize = detailed ? 1 : NAV_SCALE;
    const subcells = cellSize * cellSize;
    const NW = Math.floor(RW / cellSize);
    const NH = Math.floor(RH / cellSize);
    const total = NW * NH;

    const passable = new Uint8Array(total);
    const cost = new Float32Array(total);
    const regionGrid = raster.regionGrid;

    for (let ny = 0; ny < NH; ny += 1) {
        const ry0 = ny * cellSize;
        for (let nx = 0; nx < NW; nx += 1) {
            const rx0 = nx * cellSize;
            let seaSubs = 0;
            for (let sy = 0; sy < cellSize; sy += 1) {
                const row = (ry0 + sy) * RW;
                for (let sx = 0; sx < cellSize; sx += 1) {
                    if (regionGrid[row + rx0 + sx] < 0) {
                        seaSubs += 1;
                    }
                }
            }
            const nIdx = ny * NW + nx;
            if (seaSubs === subcells) {
                passable[nIdx] = 1;
                cost[nIdx] = 1;
            } else {
                passable[nIdx] = 0;
                cost[nIdx] = Infinity;
            }
        }
    }

    for (let ny = 1; ny < NH - 1; ny += 1) {
        const row = ny * NW;
        for (let nx = 1; nx < NW - 1; nx += 1) {
            const idx = row + nx;
            if (!passable[idx]) continue;
            if (!passable[idx - 1] || !passable[idx + 1] || !passable[idx - NW] || !passable[idx + NW]) {
                cost[idx] += 0.65;
            }
        }
    }

    const componentId = computeConnectedComponents(NW, NH, passable);
    const nav = {
        width: NW,
        height: NH,
        passable,
        cost,
        componentId,
        raster,
        pathCache: new Map(),
    };
    cache.set(raster, nav);
    return nav;
}
