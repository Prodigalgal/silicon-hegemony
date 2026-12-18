import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { clampToPassablePlanePoint, findNearestPassableNavCell, findNearestSeaPoint } from './terrainPassability.js';
import { DX8, DY8, getContinuousSeaNavGrid } from './continuousNavigationGrid.js';
import { findContinuousSeaPath } from './continuousAStar.js';

// 模块级 BFS 世代缓冲（供连通分量与滩头 BFS 复用）
let _bfsCap = 0;

let _bfsStampArr = new Uint32Array(0);

let _bfsQueue = new Int32Array(0);

let _bfsEpoch = 1;

function ensureBfsScratch(total) {
    if (total > _bfsCap) {
        _bfsCap = total;
        _bfsStampArr = new Uint32Array(total);
        _bfsQueue = new Int32Array(total);
        _bfsEpoch = 1;
    } else {
        _bfsEpoch += 1;
        if (_bfsEpoch >= 0xfffffff0) {
            _bfsStampArr.fill(0);
            _bfsEpoch = 1;
        }
    }
    return _bfsEpoch;
}

/**
 * 为跨海岛屿上的目标点寻找最佳抢滩登岸滩头 [shorePoint, waterPoint]：
 * - 优先选取与目标点同岛陆路连通、且面朝出发海域距离最近的平坦海滩。
 */
export function findNearestLandingShorePoint(campaignMap, targetX, targetY, refWaterX, refWaterY, { maxRadiusCells = 46 } = {}) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster || !raster.hasSea || !raster.seaDist) return null;
    const W = raster.width;
    const H = raster.height;
    const [tx, ty] = clampToPassablePlanePoint(campaignMap, targetX, targetY, 20, { minMountainDist: 1, minSeaDist: 1 });
    let gx0 = (tx * W) | 0;
    let gy0 = (ty * H) | 0;
    if (gx0 < 0) gx0 = 0; else if (gx0 >= W) gx0 = W - 1;
    if (gy0 < 0) gy0 = 0; else if (gy0 >= H) gy0 = H - 1;

    const total = W * H;
    const startIdx = gy0 * W + gx0;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const seaDist = raster.seaDist;
    const mountainDist = raster.mountainDist;
    if (regionGrid[startIdx] < 0 || mountainMask?.[startIdx]) return null;

    const epoch = ensureBfsScratch(total);
    _bfsStampArr[startIdx] = epoch;
    let head = 0;
    let tail = 0;
    _bfsQueue[tail++] = startIdx;

    const candidates = [];
    const maxR2 = maxRadiusCells * maxRadiusCells;
    const invW = 1 / W;
    const invH = 1 / H;
    while (head < tail && head < 5600) {
        const cur = _bfsQueue[head++];
        const cx = cur % W;
        const cy = (cur - cx) / W;
        const sd = seaDist[cur];
        if (sd >= 1 && sd <= 2 && (!mountainDist || mountainDist[cur] >= 1)) {
            const px = (cx + 0.5) * invW;
            const py = (cy + 0.5) * invH;
            const drx = px - refWaterX;
            const dry = py - refWaterY;
            const dtx = px - tx;
            const dty = py - ty;
            const score = Math.sqrt(drx * drx + dry * dry) * 1.15 + Math.sqrt(dtx * dtx + dty * dty) * 0.45;
            candidates.push({ px, py, score });
        }
        for (let d = 0; d < 4; d += 1) {
            const nx = cx + DX8[d];
            const ny = cy + DY8[d];
            if (nx < 1 || nx >= W - 1 || ny < 1 || ny >= H - 1) continue;
            const dx0 = nx - gx0;
            const dy0 = ny - gy0;
            if (dx0 * dx0 + dy0 * dy0 > maxR2) continue;
            const nIdx = ny * W + nx;
            if (_bfsStampArr[nIdx] === epoch) continue;
            if (regionGrid[nIdx] < 0 || mountainMask?.[nIdx]) continue;
            _bfsStampArr[nIdx] = epoch;
            _bfsQueue[tail++] = nIdx;
        }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.score - b.score);

    const seaNav = getContinuousSeaNavGrid(campaignMap);
    const refSeaCell = seaNav ? findNearestPassableNavCell(seaNav, (refWaterX * seaNav.width) | 0, (refWaterY * seaNav.height) | 0, 14) : -1;
    const refSeaComp = refSeaCell >= 0 ? seaNav.componentId[refSeaCell] : -1;

    const probeLimit = Math.min(18, candidates.length);
    for (let i = 0; i < probeLimit; i += 1) {
        const cand = candidates[i];
        const waterPt = findNearestSeaPoint(campaignMap, cand.px, cand.py, 6);
        if (!waterPt) continue;
        if (seaNav && refSeaComp > 0) {
            const wCell = findNearestPassableNavCell(seaNav, (waterPt[0] * seaNav.width) | 0, (waterPt[1] * seaNav.height) | 0, 10);
            if (wCell < 0 || seaNav.componentId[wCell] !== refSeaComp) continue;
        }
        const seaTest = findContinuousSeaPath(campaignMap, refWaterX, refWaterY, waterPt[0], waterPt[1], { maxExpansions: 12000 });
        if (!seaTest.ok || seaTest.waypoints.length < 2) continue;
        const shorePt = clampToPassablePlanePoint(campaignMap, cand.px, cand.py, 6, { minMountainDist: 1, minSeaDist: 1 });
        return {
            shorePoint: shorePt,
            waterPoint: waterPt,
            seaPath: seaTest,
        };
    }
    return null;
}
