/**
 * @file sovereigntyField.js
 * @description 双层领土架构核心门面与实时空间查询/战线扩张/守军反推原语：
 * - 底层地理栅格与编解码已拆分至 sovereigntyRaster.js / sovereigntyCodec.js / sovereigntyAnalysis.js；
 * - 本模块专注 O(1) 主权查询、最近实控落点检索、连续有机前沿扩张（遇非交战国界自动止步）及守军反推收复。
 */

import {
    CONTINUOUS_BIOME,
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_NEUTRAL_SLOT,
    SOVEREIGNTY_SEA_SLOT,
    getBaseMapRaster,
    getChunkIndexForCell,
    gridToPlane,
    planeToGrid,
} from './sovereigntyRaster.js';
import {
    commitOwnerGridEdits,
    decodeOwnerGrid,
    getFactionForSlot,
    getSlotForFaction,
} from './sovereigntyCodec.js';

export {
    CONTINUOUS_BIOME,
    SOVEREIGNTY_W,
    SOVEREIGNTY_H,
    SOVEREIGNTY_CHUNK_W,
    SOVEREIGNTY_CHUNK_H,
    SOVEREIGNTY_CHUNKS_X,
    SOVEREIGNTY_CHUNKS_Y,
    SOVEREIGNTY_TOTAL_CHUNKS,
    SOVEREIGNTY_SEA_SLOT,
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_NEUTRAL_SLOT,
    getBaseMapRaster,
    planeToGrid,
    gridToPlane,
    getChunkIndexForCell,
} from './sovereigntyRaster.js';

export {
    encodeChunkRle,
    decodeChunkRleInto,
    decodeOwnerGrid,
    buildFactionPalette,
    getSlotForFaction,
    getFactionForSlot,
    cloneSovereigntyFieldForMutation,
    createInitialSovereigntyField,
    ensureSovereigntyField,
    commitOwnerGridEdits,
} from './sovereigntyCodec.js';

export {
    computeSovereigntyRegionStats,
    computeSovereigntyConnectivityMask,
} from './sovereigntyAnalysis.js';

/**
 * O(1) 查询地图任意连续坐标 (planeX, planeY) 的真实主权归属与底层地理信息。
 */
export function querySovereigntyAtPlane(state, planeX, planeY) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster) {
        return {
            gx: 0,
            gy: 0,
            cellIdx: -1,
            isLand: false,
            isMountain: false,
            isPassable: false,
            elevation: 0,
            biome: CONTINUOUS_BIOME.PLAINS,
            ownerSlot: SOVEREIGNTY_SEA_SLOT,
            ownerFactionId: null,
            regionId: null,
            terrain: 'PLAINS',
        };
    }
    const W = field.width;
    const H = field.height;
    let gx = Math.floor(planeX * W);
    let gy = Math.floor(planeY * H);
    if (gx < 0) gx = 0; else if (gx >= W) gx = W - 1;
    if (gy < 0) gy = 0; else if (gy >= H) gy = H - 1;
    const cellIdx = gy * W + gx;
    const rIdx = raster.regionGrid[cellIdx];
    const grid = decodeOwnerGrid(field);
    const isMountain = rIdx >= 0 && Boolean(raster.mountainMask?.[cellIdx]);
    const ownerSlot = isMountain ? SOVEREIGNTY_MOUNTAIN_SLOT : (grid ? grid[cellIdx] : SOVEREIGNTY_SEA_SLOT);
    const isLand = rIdx >= 0 && ownerSlot !== SOVEREIGNTY_SEA_SLOT;
    const regionId = rIdx >= 0 ? raster.regionIds[rIdx] : null;
    const region = regionId ? state.campaignMap.regionsById[regionId] : null;
    const elevation = raster.elevationGrid ? raster.elevationGrid[cellIdx] : 0.45;
    const biome = isMountain
        ? CONTINUOUS_BIOME.MOUNTAINS
        : (raster.biomeGrid ? raster.biomeGrid[cellIdx] : CONTINUOUS_BIOME.PLAINS);
    return {
        gx,
        gy,
        cellIdx,
        isLand,
        isMountain,
        isPassable: isLand && !isMountain,
        elevation,
        biome,
        ownerSlot,
        ownerFactionId: (isLand && !isMountain) ? getFactionForSlot(field, ownerSlot) : null,
        regionId,
        terrain: isMountain ? 'MOUNTAINS' : (region?.terrain || 'PLAINS'),
    };
}

/**
 * 零分配快速空间探测：直接返回坐标 (planeX, planeY) 处的主权槽位（-1 表示海域/山脉不可通行，0 表示中立，>0 表示势力槽位）。
 */
export function samplePassableOwnerSlotAtPlane(raster, grid, W, H, planeX, planeY) {
    if (!raster || !grid) return -1;
    let gx = Math.floor(planeX * W);
    let gy = Math.floor(planeY * H);
    if (gx < 0) gx = 0; else if (gx >= W) gx = W - 1;
    if (gy < 0) gy = 0; else if (gy >= H) gy = H - 1;
    const idx = gy * W + gx;
    if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) return -1;
    const slot = grid[idx];
    if (slot === SOVEREIGNTY_SEA_SLOT || slot === SOVEREIGNTY_MOUNTAIN_SLOT) return -1;
    return slot;
}

/**
 * 查找距离 (planeX, planeY) 最近的己方（或同盟）陆地坐标，保证部队/兵牌永远落在真实实控领土内部。
 */
export function findNearestControlledPoint(state, factionId, planeX, planeY, {
    alliedIds = null,
    maxRadiusCells = 48,
    avoidBorderMargin = false,
} = {}) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster || !factionId) return null;

    const grid = decodeOwnerGrid(field);
    if (!grid) return null;
    const W = field.width;
    const H = field.height;
    const regionGrid = raster.regionGrid;

    let allowedMask = 0;
    let allowedSet = null;
    const addSlot = (s) => {
        if (s <= 0) return;
        if (s < 31) allowedMask |= (1 << s);
        else {
            if (!allowedSet) allowedSet = new Set();
            allowedSet.add(s);
        }
    };
    addSlot(getSlotForFaction(field, factionId));
    if (alliedIds) {
        alliedIds.forEach((aid) => addSlot(getSlotForFaction(field, aid)));
    }
    if (allowedMask === 0 && !allowedSet) return null;

    let cx = Math.floor(planeX * W);
    let cy = Math.floor(planeY * H);
    if (cx < 0) cx = 0; else if (cx >= W) cx = W - 1;
    if (cy < 0) cy = 0; else if (cy >= H) cy = H - 1;

    const isAllowedSlot = (s) => (s > 0 && ((s < 31 && (allowedMask & (1 << s)) !== 0) || (allowedSet !== null && allowedSet.has(s))));
    const isAllowedCell = (gx, gy) => {
        if (gx < 0 || gx >= W || gy < 0 || gy >= H) return false;
        const idx = gy * W + gx;
        return regionGrid[idx] >= 0 && isAllowedSlot(grid[idx]);
    };
    const isInterior = (gx, gy) => (
        isAllowedCell(gx, gy)
        && isAllowedCell(gx - 1, gy)
        && isAllowedCell(gx + 1, gy)
        && isAllowedCell(gx, gy - 1)
        && isAllowedCell(gx, gy + 1)
    );

    if (isAllowedCell(cx, cy) && (!avoidBorderMargin || isInterior(cx, cy))) {
        return { planeX, planeY, gx: cx, gy: cy, exact: true };
    }

    let fallbackGx = -1;
    let fallbackGy = -1;
    for (let r = 1; r <= maxRadiusCells; r += 1) {
        let bestDistSq = Infinity;
        let bestGx = -1;
        let bestGy = -1;
        const r2 = r * r;

        const testPt = (nx, ny, d2) => {
            if (!isAllowedCell(nx, ny)) return;
            if (avoidBorderMargin && !isInterior(nx, ny)) {
                if (fallbackGx < 0) { fallbackGx = nx; fallbackGy = ny; }
                return;
            }
            if (d2 < bestDistSq) {
                bestDistSq = d2;
                bestGx = nx;
                bestGy = ny;
            }
        };

        const xMin = cx - r < 0 ? 0 : cx - r;
        const xMax = cx + r >= W ? W - 1 : cx + r;
        const topY = cy - r;
        const botY = cy + r;
        if (topY >= 0 && topY < H) {
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const dx = nx - cx;
                testPt(nx, topY, dx * dx + r2);
            }
        }
        if (botY >= 0 && botY < H) {
            for (let nx = xMin; nx <= xMax; nx += 1) {
                const dx = nx - cx;
                testPt(nx, botY, dx * dx + r2);
            }
        }
        const yMin = cy - r + 1 < 0 ? 0 : cy - r + 1;
        const yMax = cy + r - 1 >= H ? H - 1 : cy + r - 1;
        const leftX = cx - r;
        const rightX = cx + r;
        if (leftX >= 0 && leftX < W) {
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const dy = ny - cy;
                testPt(leftX, ny, r2 + dy * dy);
            }
        }
        if (rightX >= 0 && rightX < W) {
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const dy = ny - cy;
                testPt(rightX, ny, r2 + dy * dy);
            }
        }

        if (bestGx >= 0) {
            const [px, py] = gridToPlane(bestGx, bestGy, W, H);
            return { planeX: px, planeY: py, gx: bestGx, gy: bestGy, exact: false };
        }
    }
    if (fallbackGx >= 0) {
        const [px, py] = gridToPlane(fallbackGx, fallbackGy, W, H);
        return { planeX: px, planeY: py, gx: fallbackGx, gy: fallbackGy, exact: false };
    }

    let globalBestD2 = Infinity;
    let globalGx = -1;
    let globalGy = -1;
    for (let gy = 0; gy < H; gy += 1) {
        const row = gy * W;
        const dy = gy - cy;
        const dy2 = dy * dy;
        for (let gx = 0; gx < W; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0 || !isAllowedSlot(grid[idx])) continue;
            const dx = gx - cx;
            const d2 = dx * dx + dy2;
            if (d2 < globalBestD2) {
                globalBestD2 = d2;
                globalGx = gx;
                globalGy = gy;
            }
        }
    }
    if (globalGx >= 0) {
        const [px, py] = gridToPlane(globalGx, globalGy, W, H);
        return { planeX: px, planeY: py, gx: globalGx, gy: globalGy, exact: false };
    }
    return null;
}

function emptyExpandResult(originPlaneX, originPlaneY) {
    return {
        flippedCount: 0,
        flippedCells: [],
        hitHostileFactionIds: [],
        blockedByNonHostile: false,
        reachedTarget: false,
        leadingPlaneX: originPlaneX,
        leadingPlaneY: originPlaneY,
    };
}

/**
 * 沿真实连续空间前线向目标坐标 (targetPlaneX, targetPlaneY) 扩张主权领土格：
 * - 严格从相邻己方/同盟边界连续推进（两栖/空降滩头模式除外），绝不隔空飞地；
 * - 遇到非交战第三方领土立即硬性止步（自动形成干净的和平国界，绝不继续侵蚀扩张！）；
 * - 仅允许占领中立格 (slot=0) 或已宣战敌国格 (atWarSlots)。
 */
export function expandSovereigntyFrontier(state, {
    factionId,
    originPlaneX,
    originPlaneY,
    targetPlaneX,
    targetPlaneY,
    budgetCells = 12,
    searchRadiusCells = 24,
    atWarFactionIds = null,
    alliedFactionIds = null,
    beachheadMode = false,
} = {}) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster || !factionId || budgetCells <= 0) {
        return emptyExpandResult(originPlaneX, originPlaneY);
    }

    const ownSlot = getSlotForFaction(field, factionId);
    const baseGrid = ownSlot > 0 ? decodeOwnerGrid(field) : null;
    if (!baseGrid) {
        return emptyExpandResult(originPlaneX, originPlaneY);
    }

    const W = field.width;
    const H = field.height;
    const friendlySlots = new Set([ownSlot]);
    if (alliedFactionIds) {
        alliedFactionIds.forEach((aid) => {
            const s = getSlotForFaction(field, aid);
            if (s > 0) friendlySlots.add(s);
        });
    }
    const atWarSlots = new Set();
    if (atWarFactionIds) {
        atWarFactionIds.forEach((wid) => {
            const s = getSlotForFaction(field, wid);
            if (s > 0 && !friendlySlots.has(s)) atWarSlots.add(s);
        });
    }

    const [ox, oy] = planeToGrid(originPlaneX, originPlaneY, W, H);
    const [tx, ty] = planeToGrid(targetPlaneX, targetPlaneY, W, H);
    const dirLen = Math.hypot(tx - ox, ty - oy) || 1;
    const ux = (tx - ox) / dirLen;
    const uy = (ty - oy) / dirLen;

    const minX = Math.max(0, Math.min(ox, tx) - searchRadiusCells);
    const maxX = Math.min(W - 1, Math.max(ox, tx) + searchRadiusCells);
    const minY = Math.max(0, Math.min(oy, ty) - searchRadiusCells);
    const maxY = Math.min(H - 1, Math.max(oy, ty) + searchRadiusCells);

    const workingGrid = new Uint8Array(baseGrid);
    const dirtyChunks = new Set();
    const flippedCells = [];
    const hitHostileSlots = new Set();
    let touchedNonHostileOther = false;
    const { regionGrid, terrainCost, mountainMask } = raster;

    if (beachheadMode) {
        const targetSlot = workingGrid[ty * W + tx];
        if (regionGrid[ty * W + tx] >= 0 && !mountainMask?.[ty * W + tx] && !friendlySlots.has(targetSlot) && (targetSlot === SOVEREIGNTY_NEUTRAL_SLOT || atWarSlots.has(targetSlot))) {
            for (let dy = -3; dy <= 3 && flippedCells.length < budgetCells; dy += 1) {
                const ny = ty + dy;
                if (ny < 0 || ny >= H) continue;
                for (let dx = -3; dx <= 3 && flippedCells.length < budgetCells; dx += 1) {
                    if (dx * dx + dy * dy > 9) continue;
                    const nx = tx + dx;
                    if (nx < 0 || nx >= W) continue;
                    const idx = ny * W + nx;
                    const cur = workingGrid[idx];
                    if (regionGrid[idx] >= 0 && !mountainMask?.[idx] && (cur === SOVEREIGNTY_NEUTRAL_SLOT || atWarSlots.has(cur))) {
                        if (atWarSlots.has(cur)) hitHostileSlots.add(cur);
                        workingGrid[idx] = ownSlot;
                        dirtyChunks.add(getChunkIndexForCell(nx, ny));
                        flippedCells.push([nx, ny]);
                    }
                }
            }
        }
    }

    const maxRounds = Math.min(4, Math.max(1, Math.ceil(budgetCells / 8)));
    for (let round = 0; round < maxRounds && flippedCells.length < budgetCells; round += 1) {
        const candidates = [];
        for (let gy = minY; gy <= maxY; gy += 1) {
            const row = gy * W;
            for (let gx = minX; gx <= maxX; gx += 1) {
                const idx = row + gx;
                if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
                const curSlot = workingGrid[idx];
                if (curSlot === SOVEREIGNTY_SEA_SLOT || curSlot === SOVEREIGNTY_MOUNTAIN_SLOT || friendlySlots.has(curSlot)) continue;

                let friendlyNeighbors = 0;
                if (gx > 0 && friendlySlots.has(workingGrid[idx - 1])) friendlyNeighbors += 1;
                if (gx + 1 < W && friendlySlots.has(workingGrid[idx + 1])) friendlyNeighbors += 1;
                if (gy > 0 && friendlySlots.has(workingGrid[idx - W])) friendlyNeighbors += 1;
                if (gy + 1 < H && friendlySlots.has(workingGrid[idx + W])) friendlyNeighbors += 1;
                if (friendlyNeighbors === 0) continue;

                if (curSlot !== SOVEREIGNTY_NEUTRAL_SLOT && !atWarSlots.has(curSlot)) {
                    touchedNonHostileOther = true;
                    continue;
                }

                const dxO = gx - ox;
                const dyO = gy - oy;
                const distToTarget = Math.hypot(gx - tx, gy - ty);
                const projAlong = dxO * ux + dyO * uy;
                const perpDist = Math.abs(-dxO * uy + dyO * ux);
                if (perpDist > searchRadiusCells * 0.72 && distToTarget > searchRadiusCells * 0.55) continue;

                const tCost = terrainCost[idx] || 1.0;
                const corridorBonus = projAlong >= -2 ? -perpDist * 0.65 : -perpDist * 1.15 - Math.abs(projAlong) * 0.6;
                const score = -distToTarget * 1.35 - Math.hypot(dxO, dyO) * 0.35 + corridorBonus + friendlyNeighbors * 2.1 - (tCost - 1.0) * 5.2;
                candidates.push({ gx, gy, idx, curSlot, score });
            }
        }
        if (candidates.length === 0) break;
        candidates.sort((a, b) => b.score - a.score);
        const remaining = budgetCells - flippedCells.length;
        const roundLimit = round === maxRounds - 1 ? remaining : Math.min(remaining, Math.max(4, Math.ceil(budgetCells / maxRounds)));
        for (let i = 0; i < Math.min(roundLimit, candidates.length); i += 1) {
            const c = candidates[i];
            if (atWarSlots.has(c.curSlot)) hitHostileSlots.add(c.curSlot);
            workingGrid[c.idx] = ownSlot;
            dirtyChunks.add(getChunkIndexForCell(c.gx, c.gy));
            flippedCells.push([c.gx, c.gy]);
        }
    }

    if (dirtyChunks.size > 0) {
        commitOwnerGridEdits(state, workingGrid, dirtyChunks);
    }

    let leadingPlaneX = originPlaneX;
    let leadingPlaneY = originPlaneY;
    if (flippedCells.length > 0) {
        let bestD2 = Infinity;
        let leadGx = ox;
        let leadGy = oy;
        for (let i = 0; i < flippedCells.length; i += 1) {
            const [fx, fy] = flippedCells[i];
            const d2 = (fx - tx) * (fx - tx) + (fy - ty) * (fy - ty);
            if (d2 < bestD2) {
                bestD2 = d2;
                leadGx = fx;
                leadGy = fy;
            }
        }
        [leadingPlaneX, leadingPlaneY] = gridToPlane(leadGx, leadGy, W, H);
    }

    const reachedTarget = friendlySlots.has(workingGrid[ty * W + tx]);
    return {
        flippedCount: flippedCells.length,
        flippedCells,
        hitHostileFactionIds: [...hitHostileSlots].map((s) => getFactionForSlot(field, s)).filter(Boolean),
        blockedByNonHostile: flippedCells.length === 0 && touchedNonHostileOther && !reachedTarget,
        reachedTarget,
        leadingPlaneX,
        leadingPlaneY,
    };
}

/**
 * 守军反推收复：当进攻方失利或被防守姿态守军压制时，在交火点附近将敌占格推回守军主权。
 */
export function reclaimSovereigntyAroundPoint(state, {
    defenderFactionId,
    attackerFactionId,
    centerPlaneX,
    centerPlaneY,
    budgetCells = 8,
    radiusCells = 14,
} = {}) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field || !raster || !defenderFactionId || !attackerFactionId || budgetCells <= 0) {
        return { flippedCount: 0, flippedCells: [] };
    }
    const defSlot = getSlotForFaction(field, defenderFactionId);
    const atkSlot = getSlotForFaction(field, attackerFactionId);
    const baseGrid = (defSlot > 0 && atkSlot > 0 && defSlot !== atkSlot) ? decodeOwnerGrid(field) : null;
    if (!baseGrid) return { flippedCount: 0, flippedCells: [] };

    const W = field.width;
    const H = field.height;
    const [cx, cy] = planeToGrid(centerPlaneX, centerPlaneY, W, H);
    const minX = Math.max(0, cx - radiusCells);
    const maxX = Math.min(W - 1, cx + radiusCells);
    const minY = Math.max(0, cy - radiusCells);
    const maxY = Math.min(H - 1, cy + radiusCells);

    const workingGrid = new Uint8Array(baseGrid);
    const dirtyChunks = new Set();
    const flippedCells = [];
    const regionGrid = raster.regionGrid;
    const candidates = [];

    for (let gy = minY; gy <= maxY; gy += 1) {
        const row = gy * W;
        for (let gx = minX; gx <= maxX; gx += 1) {
            const idx = row + gx;
            if (regionGrid[idx] < 0 || workingGrid[idx] !== atkSlot) continue;
            let defNeighbors = 0;
            if (gx > 0 && workingGrid[idx - 1] === defSlot) defNeighbors += 1;
            if (gx + 1 < W && workingGrid[idx + 1] === defSlot) defNeighbors += 1;
            if (gy > 0 && workingGrid[idx - W] === defSlot) defNeighbors += 1;
            if (gy + 1 < H && workingGrid[idx + W] === defSlot) defNeighbors += 1;
            if (defNeighbors === 0) continue;
            candidates.push({ gx, gy, idx, score: defNeighbors * 2.5 - Math.hypot(gx - cx, gy - cy) });
        }
    }

    candidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < Math.min(budgetCells, candidates.length); i += 1) {
        const c = candidates[i];
        workingGrid[c.idx] = defSlot;
        dirtyChunks.add(getChunkIndexForCell(c.gx, c.gy));
        flippedCells.push([c.gx, c.gy]);
    }
    if (dirtyChunks.size > 0) {
        commitOwnerGridEdits(state, workingGrid, dirtyChunks);
    }
    return { flippedCount: flippedCells.length, flippedCells };
}
