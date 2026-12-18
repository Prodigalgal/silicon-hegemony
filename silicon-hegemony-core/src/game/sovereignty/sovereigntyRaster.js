import {
    CONTINUOUS_BIOME,
    SOVEREIGNTY_CHUNK_H,
    SOVEREIGNTY_CHUNK_W,
    SOVEREIGNTY_CHUNKS_X,
    SOVEREIGNTY_H,
    SOVEREIGNTY_W,
} from './terrain/terrainGrid.js';
import { buildGeneratedLandscape } from './terrain/landscapeGeneration.js';

export { SOVEREIGNTY_W, SOVEREIGNTY_H, SOVEREIGNTY_CHUNK_W, SOVEREIGNTY_CHUNK_H, SOVEREIGNTY_CHUNKS_X, SOVEREIGNTY_CHUNKS_Y, SOVEREIGNTY_TOTAL_CHUNKS, SOVEREIGNTY_SEA_SLOT, SOVEREIGNTY_MOUNTAIN_SLOT, SOVEREIGNTY_NEUTRAL_SLOT, CONTINUOUS_BIOME } from './terrain/terrainGrid.js';

const baseRasterCache = new WeakMap();

const originalRasterByEditedMap = new WeakMap();

export function getOriginalMapRaster(campaignMap) {
    if (!campaignMap?.sandboxTerrainByCell) return getBaseMapRaster(campaignMap);
    let original = originalRasterByEditedMap.get(campaignMap);
    if (!original) {
        original = getBaseMapRaster({ ...campaignMap, sandboxTerrainByCell: null });
        originalRasterByEditedMap.set(campaignMap, original);
    }
    return original;
}

export function withSandboxTerrainEdits(campaignMap, edits) {
    const next = {
        ...campaignMap,
        sandboxTerrainByCell: edits,
        sandboxTerrainRevision: (campaignMap.sandboxTerrainRevision ?? 0) + 1,
    };
    originalRasterByEditedMap.set(next, getOriginalMapRaster(campaignMap));
    return next;
}

/**
 * 缓存 240x150 地理栅格，沙盒笔刷沿用同一张底图的多边形和构造山脉。
 */
export function getBaseMapRaster(campaignMap) {
    if (!campaignMap?.regionsById) return null;
    const cached = baseRasterCache.get(campaignMap);
    if (cached) return cached;
    const W = SOVEREIGNTY_W;
    const H = SOVEREIGNTY_H;
    const total = W * H;
    const sandboxTerrain = campaignMap.sandboxTerrainByCell;
    const edits = sandboxTerrain ? Object.entries(sandboxTerrain) : [];
    const original = sandboxTerrain ? getOriginalMapRaster(campaignMap) : null;
    if (original && edits.length === 0) {
        baseRasterCache.set(campaignMap, original);
        return original;
    }
    const { regionIds, regionIndexById, regionGrid, terrainCost, organicNoise, regionCellCounts, regionBBoxes, tectonic } = original
        ? {
            regionIds: original.regionIds,
            regionIndexById: original.regionIndexById,
            regionGrid: original.regionGrid.slice(),
            terrainCost: original.terrainCost.slice(),
            organicNoise: original.organicNoise,
            regionCellCounts: new Int32Array(original.regionIds.length),
            regionBBoxes: new Array(original.regionIds.length).fill(null),
            tectonic: {
                mountainMask: original.mountainMask.slice(),
                elevationGrid: original.elevationGrid.slice(),
                foothillField: original.foothillField.slice(),
                biomeGrid: original.biomeGrid.slice(),
                climateColdGrid: original.climateColdGrid,
                mountainRanges: original.mountainRanges,
            },
        }
        : buildGeneratedLandscape(campaignMap);
    if (original) {
        for (const [key, edit] of edits) {
            const idx = Number(key);
            if (!Number.isInteger(idx) || idx < 0 || idx >= total || !edit) continue;
            if (edit.kind === 'water') {
                regionGrid[idx] = -1;
                terrainCost[idx] = 99;
                tectonic.mountainMask[idx] = 0;
                tectonic.elevationGrid[idx] = 0;
                tectonic.foothillField[idx] = 0;
                tectonic.biomeGrid[idx] = CONTINUOUS_BIOME.PLAINS;
                continue;
            }
            const regionIdx = regionIndexById.get(edit.regionId);
            if (regionIdx === undefined) continue;
            regionGrid[idx] = regionIdx;
            const mountain = edit.kind === 'mountain';
            tectonic.mountainMask[idx] = mountain ? 1 : 0;
            tectonic.foothillField[idx] = mountain ? 0.88 : 0;
            tectonic.elevationGrid[idx] = mountain ? 0.88 + organicNoise[idx] * 0.06 : 0.44 + organicNoise[idx] * 0.06;
            tectonic.biomeGrid[idx] = mountain ? CONTINUOUS_BIOME.MOUNTAINS
                : (edit.kind === 'forest' ? CONTINUOUS_BIOME.FOREST : CONTINUOUS_BIOME.PLAINS);
        }
        let mountainCells = 0;
        let landCells = 0;
        for (let i = 0; i < total; i += 1) {
            const rIdx = regionGrid[i];
            if (rIdx < 0) continue;
            const gx = i % W;
            const gy = Math.floor(i / W);
            const bounds = regionBBoxes[rIdx] ?? (regionBBoxes[rIdx] = { minX: gx, maxX: gx, minY: gy, maxY: gy });
            bounds.minX = Math.min(bounds.minX, gx);
            bounds.maxX = Math.max(bounds.maxX, gx);
            bounds.maxY = gy;
            regionCellCounts[rIdx] += 1;
            landCells += 1;
            mountainCells += tectonic.mountainMask[i] ? 1 : 0;
        }
        tectonic.landCellCount = landCells;
        tectonic.mountainCellCount = mountainCells;
        tectonic.mountainRatio = mountainCells / Math.max(1, landCells);
    }
    // 将连续山脉与雨影生态同步写入地形移动阻力（山脉强制设为 Infinity 不可通行障碍）
    for (let i = 0; i < total; i += 1) {
        if (regionGrid[i] < 0) continue;
        if (tectonic.mountainMask[i]) {
            terrainCost[i] = Infinity;
        } else {
            const b = tectonic.biomeGrid[i];
            const bCost = b === CONTINUOUS_BIOME.SWAMP
                ? 1.42
                : (b === CONTINUOUS_BIOME.FOREST ? 1.22 : (b === CONTINUOUS_BIOME.DESERT ? 1.12 : 1.0));
            terrainCost[i] = bCost * (0.88 + organicNoise[i] * 0.24);
        }
    }

    // 预计算距海距离场 seaDist (0=海域, 1=临水岸边, 2+=干燥内陆) 与距山脉距离场 mountainDist (0=山体, 1=山脚, 2+=开阔谷地)
    const seaDist = new Int16Array(total);
    seaDist.fill(-1);
    const distQueue = new Int32Array(total);
    let qH = 0;
    let qT = 0;
    let seaCellCount = 0;
    for (let gy = 0; gy < H; gy += 1) {
        const row = gy * W;
        for (let gx = 0; gx < W; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0) {
                seaDist[idx] = 0;
                distQueue[qT++] = idx;
                seaCellCount += 1;
            }
        }
    }
    const hasSea = seaCellCount > 0;
    if (hasSea) {
        while (qH < qT) {
            const cur = distQueue[qH++];
            const nd = seaDist[cur] + 1;
            const gx = cur % W;
            const gy = (cur - gx) / W;
            if (gx > 0 && seaDist[cur - 1] < 0) { seaDist[cur - 1] = nd; distQueue[qT++] = cur - 1; }
            if (gx + 1 < W && seaDist[cur + 1] < 0) { seaDist[cur + 1] = nd; distQueue[qT++] = cur + 1; }
            if (gy > 0 && seaDist[cur - W] < 0) { seaDist[cur - W] = nd; distQueue[qT++] = cur - W; }
            if (gy + 1 < H && seaDist[cur + W] < 0) { seaDist[cur + W] = nd; distQueue[qT++] = cur + W; }
        }
    } else {
        seaDist.fill(999);
    }

    const mountainDist = new Int16Array(total);
    mountainDist.fill(-1);
    qH = 0;
    qT = 0;
    for (let i = 0; i < total; i += 1) {
        if (tectonic.mountainMask[i]) {
            mountainDist[i] = 0;
            distQueue[qT++] = i;
        }
    }
    if (qT > 0) {
        while (qH < qT) {
            const cur = distQueue[qH++];
            const nd = mountainDist[cur] + 1;
            const gx = cur % W;
            const gy = (cur - gx) / W;
            if (gx > 0 && mountainDist[cur - 1] < 0) { mountainDist[cur - 1] = nd; distQueue[qT++] = cur - 1; }
            if (gx + 1 < W && mountainDist[cur + 1] < 0) { mountainDist[cur + 1] = nd; distQueue[qT++] = cur + 1; }
            if (gy > 0 && mountainDist[cur - W] < 0) { mountainDist[cur - W] = nd; distQueue[qT++] = cur - W; }
            if (gy + 1 < H && mountainDist[cur + W] < 0) { mountainDist[cur + W] = nd; distQueue[qT++] = cur + W; }
        }
    } else {
        mountainDist.fill(999);
    }

    // 同步预计算平滑海岸陆地场 smoothLand（与 3D 连续地形构建器 100% 共享同一海岸等值面！）
    let smoothCur = new Float32Array(total);
    let smoothNext = new Float32Array(total);
    for (let i = 0; i < total; i += 1) {
        smoothCur[i] = regionGrid[i] >= 0 ? 1.0 : 0.0;
    }
    for (let pass = 0; pass < 2; pass += 1) {
        for (let gy = 0; gy < H; gy += 1) {
            const y0 = Math.max(0, gy - 1);
            const y1 = Math.min(H - 1, gy + 1);
            for (let gx = 0; gx < W; gx += 1) {
                const x0 = Math.max(0, gx - 1);
                const x1 = Math.min(W - 1, gx + 1);
                let sum = 0;
                let wSum = 0;
                for (let ny = y0; ny <= y1; ny += 1) {
                    const row = ny * W;
                    for (let nx = x0; nx <= x1; nx += 1) {
                        const wgt = (nx === gx && ny === gy) ? 2.0 : ((nx === gx || ny === gy) ? 1.2 : 0.7);
                        sum += smoothCur[row + nx] * wgt;
                        wSum += wgt;
                    }
                }
                smoothNext[gy * W + gx] = sum / wSum;
            }
        }
        const tmp = smoothCur;
        smoothCur = smoothNext;
        smoothNext = tmp;
    }

    const raster = {
        width: W,
        height: H,
        regionIds,
        regionIndexById,
        regionGrid,
        terrainCost,
        organicNoise,
        regionCellCounts,
        regionBBoxes,
        mountainMask: tectonic.mountainMask,
        elevationGrid: tectonic.elevationGrid,
        climateColdGrid: tectonic.climateColdGrid,
        foothillField: tectonic.foothillField,
        biomeGrid: tectonic.biomeGrid,
        mountainRanges: tectonic.mountainRanges,
        landCellCount: tectonic.landCellCount,
        mountainCellCount: tectonic.mountainCellCount,
        mountainRatio: tectonic.mountainRatio,
        seaDist,
        mountainDist,
        hasSea,
        smoothLand: smoothCur,
    };
    baseRasterCache.set(campaignMap, raster);
    return raster;
}

export function planeToGrid(planeX, planeY, width = SOVEREIGNTY_W, height = SOVEREIGNTY_H) {
    const px = Math.max(0, Math.min(0.999999, Number(planeX) || 0));
    const py = Math.max(0, Math.min(0.999999, Number(planeY) || 0));
    return [
        Math.max(0, Math.min(width - 1, Math.floor(px * width))),
        Math.max(0, Math.min(height - 1, Math.floor(py * height))),
    ];
}

export function gridToPlane(gx, gy, width = SOVEREIGNTY_W, height = SOVEREIGNTY_H) {
    return [
        Number(((gx + 0.5) / width).toFixed(5)),
        Number(((gy + 0.5) / height).toFixed(5)),
    ];
}

export function getChunkIndexForCell(gx, gy) {
    const cx = Math.floor(gx / SOVEREIGNTY_CHUNK_W);
    const cy = Math.floor(gy / SOVEREIGNTY_CHUNK_H);
    return cy * SOVEREIGNTY_CHUNKS_X + cx;
}
