import { isClearRasterSegment } from './rasterSegment.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../../physicalScale.js';

export function isPassablePlanePoint(campaignMap, px, py) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) return false;
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || px > 1 || py < 0 || py > 1) return false;
    const W = raster.width;
    const H = raster.height;
    let gx = (px * W) | 0;
    let gy = (py * H) | 0;
    if (gx >= W) gx = W - 1;
    if (gy >= H) gy = H - 1;
    const idx = gy * W + gx;
    return raster.regionGrid[idx] >= 0 && !raster.mountainMask?.[idx];
}

export function clampToPassablePlanePoint(campaignMap, px, py, maxRadiusCells = 28, {
    minMountainDist = 0,
    minSeaDist = 0,
} = {}) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) return [px, py];
    const W = raster.width;
    const H = raster.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const mtnDist = minMountainDist > 0 ? (raster.mountainDist || null) : null;
    const sDist = (minSeaDist > 0 && raster.hasSea) ? (raster.seaDist || null) : null;
    const wantMargin = Boolean(mtnDist || sDist);

    let gx0 = Math.floor(px * W);
    let gy0 = Math.floor(py * H);
    if (gx0 < 0) gx0 = 0;
    else if (gx0 >= W) gx0 = W - 1;
    if (gy0 < 0) gy0 = 0;
    else if (gy0 >= H) gy0 = H - 1;

    const idx0 = gy0 * W + gx0;
    if (
        regionGrid[idx0] >= 0
        && !mountainMask?.[idx0]
        && (!mtnDist || mtnDist[idx0] >= minMountainDist)
        && (!sDist || sDist[idx0] >= minSeaDist)
    ) {
        return [
            px < 0.004 ? 0.004 : (px > 0.996 ? 0.996 : px),
            py < 0.004 ? 0.004 : (py > 0.996 ? 0.996 : py),
        ];
    }

    let fallbackIdx = -1;
    let fallbackD2 = Infinity;
    for (let r = 1; r <= maxRadiusCells; r += 1) {
        let bestIdx = -1;
        let bestD2 = Infinity;

        // 仅遍历环 r 的 4 条边界边（零内部空转）
        const topY = gy0 - r;
        const botY = gy0 + r;
        const xMin = gx0 - r < 0 ? 0 : gx0 - r;
        const xMax = gx0 + r >= W ? W - 1 : gx0 + r;

        if (topY >= 0 && topY < H) {
            const rowOff = topY * W;
            const dy2 = r * r;
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const idx = rowOff + nx;
                if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                const dx = nx - gx0;
                const d2 = dx * dx + dy2;
                if ((!mtnDist || mtnDist[idx] >= minMountainDist) && (!sDist || sDist[idx] >= minSeaDist)) {
                    if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
                } else if (wantMargin && d2 < fallbackD2) {
                    fallbackD2 = d2; fallbackIdx = idx;
                }
            }
        }
        if (botY >= 0 && botY < H) {
            const rowOff = botY * W;
            const dy2 = r * r;
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const idx = rowOff + nx;
                if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                const dx = nx - gx0;
                const d2 = dx * dx + dy2;
                if ((!mtnDist || mtnDist[idx] >= minMountainDist) && (!sDist || sDist[idx] >= minSeaDist)) {
                    if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
                } else if (wantMargin && d2 < fallbackD2) {
                    fallbackD2 = d2; fallbackIdx = idx;
                }
            }
        }
        const leftX = gx0 - r;
        const rightX = gx0 + r;
        const yMin = gy0 - r + 1 < 0 ? 0 : gy0 - r + 1;
        const yMax = gy0 + r - 1 >= H ? H - 1 : gy0 + r - 1;
        if (leftX >= 0 && leftX < W) {
            const dx2 = r * r;
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const idx = ny * W + leftX;
                if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                const dy = ny - gy0;
                const d2 = dx2 + dy * dy;
                if ((!mtnDist || mtnDist[idx] >= minMountainDist) && (!sDist || sDist[idx] >= minSeaDist)) {
                    if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
                } else if (wantMargin && d2 < fallbackD2) {
                    fallbackD2 = d2; fallbackIdx = idx;
                }
            }
        }
        if (rightX >= 0 && rightX < W) {
            const dx2 = r * r;
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const idx = ny * W + rightX;
                if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                const dy = ny - gy0;
                const d2 = dx2 + dy * dy;
                if ((!mtnDist || mtnDist[idx] >= minMountainDist) && (!sDist || sDist[idx] >= minSeaDist)) {
                    if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
                } else if (wantMargin && d2 < fallbackD2) {
                    fallbackD2 = d2; fallbackIdx = idx;
                }
            }
        }

        if (bestIdx >= 0) {
            const bx = bestIdx % W;
            const by = (bestIdx - bx) / W;
            return [(bx + 0.5) / W, (by + 0.5) / H];
        }
    }
    if (fallbackIdx >= 0) {
        const bx = fallbackIdx % W;
        const by = (fallbackIdx - bx) / W;
        return [(bx + 0.5) / W, (by + 0.5) / H];
    }
    return [px, py];
}

export function findNearestPassableNavCell(nav, nx0, ny0, maxR = 16) {
    const { width: NW, height: NH, passable } = nav;
    const cx = nx0 < 0 ? 0 : (nx0 >= NW ? NW - 1 : nx0);
    const cy = ny0 < 0 ? 0 : (ny0 >= NH ? NH - 1 : ny0);
    if (passable[cy * NW + cx]) return cy * NW + cx;
    for (let r = 1; r <= maxR; r += 1) {
        let best = -1;
        let bestD2 = Infinity;
        const topY = cy - r;
        const botY = cy + r;
        const xMin = cx - r < 0 ? 0 : cx - r;
        const xMax = cx + r >= NW ? NW - 1 : cx + r;
        const r2 = r * r;
        if (topY >= 0 && topY < NH) {
            const rowOff = topY * NW;
            for (let x = xMin; x <= xMax; x += 1) {
                const idx = rowOff + x;
                if (passable[idx]) {
                    const dx = x - cx;
                    const d2 = dx * dx + r2;
                    if (d2 < bestD2) { bestD2 = d2; best = idx; }
                }
            }
        }
        if (botY >= 0 && botY < NH) {
            const rowOff = botY * NW;
            for (let x = xMin; x <= xMax; x += 1) {
                const idx = rowOff + x;
                if (passable[idx]) {
                    const dx = x - cx;
                    const d2 = dx * dx + r2;
                    if (d2 < bestD2) { bestD2 = d2; best = idx; }
                }
            }
        }
        const leftX = cx - r;
        const rightX = cx + r;
        const yMin = cy - r + 1 < 0 ? 0 : cy - r + 1;
        const yMax = cy + r - 1 >= NH ? NH - 1 : cy + r - 1;
        if (leftX >= 0 && leftX < NW) {
            for (let y = yMin; y <= yMax; y += 1) {
                const idx = y * NW + leftX;
                if (passable[idx]) {
                    const dy = y - cy;
                    const d2 = r2 + dy * dy;
                    if (d2 < bestD2) { bestD2 = d2; best = idx; }
                }
            }
        }
        if (rightX >= 0 && rightX < NW) {
            for (let y = yMin; y <= yMax; y += 1) {
                const idx = y * NW + rightX;
                if (passable[idx]) {
                    const dy = y - cy;
                    const d2 = r2 + dy * dy;
                    if (d2 < bestD2) { bestD2 = d2; best = idx; }
                }
            }
        }
        if (best >= 0) return best;
    }
    return -1;
}

export function isRasterPointPassable(raster, px, py) {
    if (px < 0 || px >= 1 || py < 0 || py >= 1) return false;
    const W = raster.width;
    const H = raster.height;
    let gx = (px * W) | 0;
    let gy = (py * H) | 0;
    if (gx >= W) gx = W - 1;
    if (gy >= H) gy = H - 1;
    const idx = gy * W + gx;
    return raster.regionGrid[idx] >= 0 && !raster.mountainMask?.[idx];
}

export function hasClearLineOnRaster(raster, ax, ay, bx, by, clearanceCells = 0.58) {
    return isClearRasterSegment(raster, ax, ay, bx, by, clearanceCells);
}

export function hasClearLandLine(campaignMap, ax, ay, bx, by, opts = {}) {
    const raster = campaignMap?.regionGrid ? campaignMap : getBaseMapRaster(campaignMap);
    if (!raster) return false;
    if (!isRasterPointPassable(raster, ax, ay) || !isRasterPointPassable(raster, bx, by)) {
        return false;
    }
    const clearanceCells = typeof opts === 'number'
        ? opts
        : (Number.isFinite(opts?.clearanceCells) ? opts.clearanceCells : 0.90);
    return hasClearLineOnRaster(raster, ax, ay, bx, by, clearanceCells);
}

export function lineCrossesMountain(raster, ax, ay, bx, by) {
    const mountainMask = raster.mountainMask;
    if (!mountainMask) return false;
    const W = raster.width;
    const H = raster.height;
    const dx = bx - ax;
    const dy = by - ay;
    const lenG = Math.sqrt(dx * dx * W * W + dy * dy * H * H);
    const steps = lenG * 2.0 > 3 ? Math.ceil(lenG * 2.0) : 3;
    const invSteps = 1 / steps;
    const stepX = dx * invSteps;
    const stepY = dy * invSteps;
    let px = ax;
    let py = ay;
    for (let s = 1; s < steps; s += 1) {
        px += stepX;
        py += stepY;
        let gx = (px * W) | 0;
        let gy = (py * H) | 0;
        if (gx < 0) gx = 0; else if (gx >= W) gx = W - 1;
        if (gy < 0) gy = 0; else if (gy >= H) gy = H - 1;
        if (mountainMask[gy * W + gx]) return true;
    }
    return false;
}

export function isSeaPlanePoint(campaignMap, px, py) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster || !raster.hasSea) return false;
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || px > 1 || py < 0 || py > 1) return false;
    const W = raster.width;
    const H = raster.height;
    let gx = (px * W) | 0;
    let gy = (py * H) | 0;
    if (gx >= W) gx = W - 1;
    if (gy >= H) gy = H - 1;
    return raster.regionGrid[gy * W + gx] < 0;
}

export function hasClearSeaLineOnRaster(raster, ax, ay, bx, by, clearanceCells = 0.45) {
    return isClearRasterSegment(raster, ax, ay, bx, by, clearanceCells, true);
}

/**
 * 搜索距离临岸坐标最近的开放海域泊位点 [waterX, waterY]（优先距岸 1~2 格、避免船体插进岛岸）。
 */
export function findNearestSeaPoint(campaignMap, px, py, maxRadiusCells = 24) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster || !raster.hasSea) return null;
    const W = raster.width;
    const H = raster.height;
    const regionGrid = raster.regionGrid;
    let gx0 = Math.floor(px * W);
    let gy0 = Math.floor(py * H);
    if (gx0 < 0) gx0 = 0; else if (gx0 >= W) gx0 = W - 1;
    if (gy0 < 0) gy0 = 0; else if (gy0 >= H) gy0 = H - 1;

    let bestSeaIdx = -1;
    let bestDeepIdx = -1;
    let bestD2 = Infinity;
    let bestDeepD2 = Infinity;

    const testCell = (nx, ny, d2) => {
        const idx = ny * W + nx;
        if (regionGrid[idx] >= 0) return;
        if (d2 < bestD2) {
            bestD2 = d2;
            bestSeaIdx = idx;
        }
        if (
            regionGrid[idx - 1] < 0
            && regionGrid[idx + 1] < 0
            && regionGrid[idx - W] < 0
            && regionGrid[idx + W] < 0
            && d2 < bestDeepD2
        ) {
            bestDeepD2 = d2;
            bestDeepIdx = idx;
        }
    };

    if (gx0 >= 1 && gx0 < W - 1 && gy0 >= 1 && gy0 < H - 1) {
        testCell(gx0, gy0, 0);
    }

    for (let r = 1; r <= maxRadiusCells; r += 1) {
        const r2 = r * r;
        const xMin = gx0 - r < 1 ? 1 : gx0 - r;
        const xMax = gx0 + r >= W - 1 ? W - 2 : gx0 + r;
        const topY = gy0 - r;
        const botY = gy0 + r;
        if (topY >= 1 && topY < H - 1) {
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const dx = nx - gx0;
                testCell(nx, topY, dx * dx + r2);
            }
        }
        if (botY >= 1 && botY < H - 1) {
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const dx = nx - gx0;
                testCell(nx, botY, dx * dx + r2);
            }
        }
        const yMin = gy0 - r + 1 < 1 ? 1 : gy0 - r + 1;
        const yMax = gy0 + r - 1 >= H - 1 ? H - 2 : gy0 + r - 1;
        const leftX = gx0 - r;
        const rightX = gx0 + r;
        if (leftX >= 1 && leftX < W - 1) {
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const dy = ny - gy0;
                testCell(leftX, ny, r2 + dy * dy);
            }
        }
        if (rightX >= 1 && rightX < W - 1) {
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const dy = ny - gy0;
                testCell(rightX, ny, r2 + dy * dy);
            }
        }
        if (bestDeepIdx >= 0 && r >= 2) break;
    }

    const pick = bestDeepIdx >= 0 ? bestDeepIdx : bestSeaIdx;
    if (pick < 0) return null;
    const bx = pick % W;
    const by = (pick - bx) / W;
    return [(bx + 0.5) / W, (by + 0.5) / H];
}

/**
 * 计算临海码头朝向最近海水的 Three.js Y 轴旋转弧度（本地 +X 栈桥直指蓝海）。
 */
export function computeWaterfrontFacingYaw(campaignMap, px, py, worldW = SANDTABLE_WORLD_W, worldH = SANDTABLE_WORLD_H) {
    const seaPt = findNearestSeaPoint(campaignMap, px, py, 16);
    if (!seaPt) return 0;
    const dxW = (seaPt[0] - px) * worldW;
    const dzW = (seaPt[1] - py) * worldH;
    if (dxW * dxW + dzW * dzW < 1e-8) return 0;
    return Math.round(Math.atan2(-dzW, dxW) * 10000) / 10000;
}

const _CONTOUR_ANGLES = new Float32Array([
    0.55, -0.55,
    1.05, -1.05,
    1.55, -1.55,
    2.15, -2.15,
    2.75, -2.75,
]);

/**
 * 零分配贴山等高线切向绕行引导（当单步 A* 预算暂时耗尽或近距贴山阻挡时使用）：
 * 沿左右两侧探查无山脉/无海域且尽量远离山脚的切向导引点，绝不退化为直撞山体！
 */
export function computeTerrainContourTarget(raster, ux, uy, targetX, targetY, unitIdx = 0, out = [0, 0]) {
    if (!raster?.regionGrid) {
        out[0] = targetX;
        out[1] = targetY;
        return out;
    }
    const W = raster.width;
    const H = raster.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const mountainDist = raster.mountainDist || null;
    const seaDist = raster.hasSea ? (raster.seaDist || null) : null;

    const dx = targetX - ux;
    const dy = targetY - uy;
    const baseAng = Math.atan2(dy, dx);
    const handSign = (unitIdx & 1) === 0 ? 1 : -1;
    const probeDist = 0.015;

    let bestScore = -Infinity;
    let bestX = ux;
    let bestY = uy;
    for (let k = 0; k < _CONTOUR_ANGLES.length; k += 1) {
        const off = _CONTOUR_ANGLES[k] * handSign;
        const ang = baseAng + off;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const midX = ux + ca * (probeDist * 0.5);
        const midY = uy + sa * (probeDist * 0.5);
        const px = ux + ca * probeDist;
        const py = uy + sa * probeDist;
        if (px <= 0.004 || px >= 0.996 || py <= 0.004 || py >= 0.996) continue;
        const mgx = Math.min(W - 1, Math.max(0, (midX * W) | 0));
        const mgy = Math.min(H - 1, Math.max(0, (midY * H) | 0));
        const mIdx = mgy * W + mgx;
        if (regionGrid[mIdx] < 0 || mountainMask?.[mIdx]) continue;
        const gx = Math.min(W - 1, Math.max(0, (px * W) | 0));
        const gy = Math.min(H - 1, Math.max(0, (py * H) | 0));
        const cIdx = gy * W + gx;
        if (regionGrid[cIdx] < 0 || mountainMask?.[cIdx]) continue;

        const mtnClear = mountainDist ? Math.min(4, mountainDist[cIdx]) : 3;
        const seaClear = seaDist ? Math.min(3, seaDist[cIdx]) : 3;
        const align = Math.cos(off);
        const prefHand = (k & 1) === 0 ? 0.12 : 0;
        const score = align * 1.45 + mtnClear * 0.42 + seaClear * 0.22 + prefHand;
        if (score > bestScore) {
            bestScore = score;
            bestX = px;
            bestY = py;
        }
    }
    out[0] = bestX;
    out[1] = bestY;
    return out;
}
