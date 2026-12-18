import { getBaseMapRaster, planeToGrid, SOVEREIGNTY_MOUNTAIN_SLOT, SOVEREIGNTY_SEA_SLOT } from '../sovereigntyRaster.js';
import {
    computeWorldDistBetweenPlane,
    getMinSiteSpacingWorld,
    hasPhysicalWorldSiteBuilding,
    isWaterfrontSiteKind,
    SANDTABLE_WORLD_H,
    SANDTABLE_WORLD_W,
    WORLD_SITE_KINDS,
} from '../worldSiteCatalog.js';
import { getSiteFootprint, getSitePlacementFootprints, isDenseSiteWorld, siteFootprintOverlapsCell, siteFootprintsOverlap } from '../worldSiteGeometry.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { querySovereigntyAtPlane } from '../sovereigntyField.js';
import { decodeOwnerGrid, getSlotForFaction } from '../sovereigntyCodec.js';

const FACILITY_SITE_RING_ANGLES = 18;

const SITE_STREET_CLEARANCE = 0.56;
const FOUNDATION_MARGIN = metresToWorld(3);
const MOUNTAIN_BUFFER_CELLS = 2;

export function isMountainBuildingCell(raster, index) {
    return Boolean(raster.mountainMask?.[index]) || (raster.mountainDist?.[index] ?? Infinity) <= MOUNTAIN_BUFFER_CELLS;
}

/**
 * 校验坐标 (px, py) 的建筑占地轮廓是否严格满足陆海/山脉地形规则：
 * 建筑占地和地基边缘须避开山脉与山脚缓冲区。码头的栈桥可以伸入水域。
 */
export function isSitePlacementValidOnTerrain(stateOrRaster, px, py, kind, {
    allowRelaxedCoast = false,
    requireWaterfrontForNaval = false,
    footprint = null,
    factionId = null,
} = {}) {
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0.012 || px > 0.988 || py < 0.012 || py > 0.988) {
        return false;
    }
    const raster = stateOrRaster?.regionGrid
        ? stateOrRaster
        : getBaseMapRaster(stateOrRaster?.campaignMap);
    if (!raster) return true;

    const W = raster.width;
    const H = raster.height;
    const [gx, gy] = planeToGrid(px, py, W, H);
    const idx = gy * W + gx;
    if (raster.regionGrid[idx] < 0 || isMountainBuildingCell(raster, idx)) {
        return false;
    }

    const seaDistVal = raster.seaDist ? raster.seaDist[idx] : 99;
    const smoothVal = raster.smoothLand ? raster.smoothLand[idx] : 1.0;

    const isNaval = isWaterfrontSiteKind(kind);
    if (isNaval) {
        // 军港/码头：必须避开山脉，若地图存在海域则严格紧贴真实海岸水际线（seaDist === 1，放松后 <= 2），绝不建在内陆腹地！
        const maxCoastalDist = allowRelaxedCoast ? 2 : 1;
        if (requireWaterfrontForNaval && raster.hasSea && seaDistVal > maxCoastalDist) {
            return false;
        }
        // 候选码头还未取得朝向时先检查锚点，定向后再检查完整模型。
        if (!footprint) return true;
    } else if (!allowRelaxedCoast) {
        if (raster.hasSea && seaDistVal < 2) return false;
        if (smoothVal < 0.56) return false;
    } else if (smoothVal < 0.44) {
        return false;
    }

    const cmap = stateOrRaster?.campaignMap;
    const shape = footprint || getSiteFootprint({ kind, planeX: px, planeY: py }, {
        campaignMap: cmap,
        eraIndex: getFactionEraIndex(stateOrRaster?.factions?.[factionId], 3),
        reserveAirfieldLand: true,
    });
    if (!shape) return true;

    const bound = shape.radius + FOUNDATION_MARGIN;
    const [minX, minY] = planeToGrid(shape.x - bound / SANDTABLE_WORLD_W, shape.y - bound / SANDTABLE_WORLD_H, W, H);
    const [maxX, maxY] = planeToGrid(shape.x + bound / SANDTABLE_WORLD_W, shape.y + bound / SANDTABLE_WORLD_H, W, H);
    const halfWidth = SANDTABLE_WORLD_W / (2 * W);
    const halfDepth = SANDTABLE_WORLD_H / (2 * H);
    for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
            const cell = y * W + x;
            const centerX = (x + 0.5) / W;
            const centerY = (y + 0.5) / H;
            if (isMountainBuildingCell(raster, cell) && siteFootprintOverlapsCell(
                shape, centerX, centerY, halfWidth + FOUNDATION_MARGIN, halfDepth + FOUNDATION_MARGIN,
            )) {
                return false;
            }
            const water = raster.regionGrid[cell] < 0 || (!allowRelaxedCoast && raster.smoothLand && raster.smoothLand[cell] < 0.48);
            if (!isNaval && water && siteFootprintOverlapsCell(shape, centerX, centerY, halfWidth, halfDepth)) return false;
        }
    }
    return true;
}

/**
 * 若玩家点击紧邻己方海岸线的浅水处或近岸陆地修建军港/码头，自动吸附至最近己方实控水际线坐标（优先 seaDist === 1 让栈桥直插蓝海！）。
 */
export function findNearestOwnedWaterfrontSpot(state, factionId, planeX, planeY, maxRadiusCells = 7, requireOwnership = true) {
    const raster = getBaseMapRaster(state?.campaignMap);
    const field = state?.sovereigntyField;
    if (!raster || !field?.chunks || !factionId) return null;
    const W = raster.width;
    const H = raster.height;
    const [cx, cy] = planeToGrid(planeX, planeY, W, H);
    let best = null;
    let bestScore = Infinity;
    for (let dy = -maxRadiusCells; dy <= maxRadiusCells; dy += 1) {
        const ny = cy + dy;
        if (ny < 1 || ny >= H - 1) continue;
        for (let dx = -maxRadiusCells; dx <= maxRadiusCells; dx += 1) {
            const nx = cx + dx;
            if (nx < 1 || nx >= W - 1) continue;
            const nIdx = ny * W + nx;
            if (raster.regionGrid[nIdx] < 0 || isMountainBuildingCell(raster, nIdx)) continue;
            const sd = (raster.hasSea && raster.seaDist) ? raster.seaDist[nIdx] : 1;
            if (raster.hasSea && sd > 2) continue;
            const px = (nx + 0.5) / W;
            const py = (ny + 0.5) / H;
            const probe = querySovereigntyAtPlane(state, px, py);
            if (!probe.isLand || probe.isMountain || (requireOwnership && probe.ownerFactionId !== factionId)) continue;
            // 强优先 seaDist === 1 的紧贴海面水际线格，确保木栈桥与桥墩真实伸向大海！
            const score = dx * dx + dy * dy + (sd - 1) * 28;
            if (score < bestScore) {
                bestScore = score;
                best = [clampPlane(px), clampPlane(py)];
            }
        }
    }
    return best;
}

/**
 * 为沿海码头计算离岸深水泊位坐标与指向蓝海的栈桥朝向角（Three.js Y 轴旋转弧度，本地 +X 栈桥直指海水）。
 */
export function computeDockWaterfrontMetadata(raster, px, py, maxRadiusCells = 14) {
    if (!raster?.hasSea || !raster.regionGrid) return null;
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
    const sx = ((pick % W) + 0.5) / W;
    const sy = (((pick - (pick % W)) / W) + 0.5) / H;
    const dxW = (sx - px) * SANDTABLE_WORLD_W;
    const dzW = (sy - py) * SANDTABLE_WORLD_H;
    const waterYaw = (dxW * dxW + dzW * dzW) > 1e-8 ? Math.round(Math.atan2(-dzW, dxW) * 10000) / 10000 : 0;
    return {
        waterX: clampPlane(sx),
        waterY: clampPlane(sy),
        waterYaw,
    };
}

/**
 * 在 168×105 真实世界尺度下，围绕目标坐标搜索首个合法、非山脉、非水域（码头除外）、归属匹配且与任何既有建筑均不堆叠的空地。
 */
export function findNonOverlappingSiteSpot(stateLite, {
    factionId = null,
    kind = WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    desiredX = 0.5,
    desiredY = 0.5,
    existingSites = [],
    requireOwnership = true,
    allowExactDesired = true,
    allowOccupyFarmland = kind !== WORLD_SITE_KINDS.FARMLAND,
    startRingWorld = 1.6,
    maxRingWorld = 11.5,
    ringStepWorld = 0.95,
    angleSeed = 0,
    siteId = makeSiteId(kind, stateLite?.worldSites?.nextSiteSeq ?? 1),
    acceptSpot = null,
    modelYaw,
    level = 1,
    isCapital = false,
} = {}) {
    const isNaval = isWaterfrontSiteKind(kind);
    const raster = stateLite?.campaignMap ? getBaseMapRaster(stateLite.campaignMap) : null;
    const field = stateLite?.sovereigntyField || null;
    const grid = (stateLite?.campaignMap && field) ? decodeOwnerGrid(field) : null;
    const ownSlot = (grid && requireOwnership) ? getSlotForFaction(field, factionId) : -1;
    const FW = field?.width || 0;
    const FH = field?.height || 0;
    const regionGrid = raster?.regionGrid || null;
    const mountainMask = raster?.mountainMask || null;

    const campaignMap = stateLite?.campaignMap || null;
    const factions = stateLite?.factions;
    const footprintOptions = { campaignMap, isDenseWorld: isDenseSiteWorld(campaignMap), reserveAirfieldLand: true };
    const candidateEra = getFactionEraIndex(factions?.[factionId], 3);
    const candidateSite = { id: siteId, kind, level, isCapital, planeX: 0, planeY: 0, modelYaw };
    // 只预建搜索半径内的候选碰撞轮廓。
    const maxBoundW = maxRingWorld + 7.5;
    const maxBoundSq = maxBoundW * maxBoundW;
    const nearby = [];
    const pushSite = (s) => {
        if (!s || !hasPhysicalWorldSiteBuilding(s)) return;
        if (allowOccupyFarmland && s.kind === WORLD_SITE_KINDS.FARMLAND) return;
        const ddx = (s.planeX - desiredX) * SANDTABLE_WORLD_W;
        const ddy = (s.planeY - desiredY) * SANDTABLE_WORLD_H;
        if (!s.runway && ddx * ddx + ddy * ddy > maxBoundSq) return;
        footprintOptions.eraIndex = getFactionEraIndex(factions?.[s.ownerFactionId], 3);
        const footprints = getSitePlacementFootprints(s, footprintOptions);
        if (footprints.length === 0) nearby.push({ site: s, footprint: null });
        for (const footprint of footprints) {
            const limit = maxBoundW + footprint.radius;
            const dx = (footprint.x - desiredX) * SANDTABLE_WORLD_W;
            const dy = (footprint.y - desiredY) * SANDTABLE_WORLD_H;
            if (dx * dx + dy * dy <= limit * limit) nearby.push({ site: s, footprint });
        }
    };
    if (Array.isArray(existingSites)) {
        for (let i = 0; i < existingSites.length; i += 1) pushSite(existingSites[i]);
    } else if (existingSites && typeof existingSites === 'object') {
        for (const id in existingSites) {
            if (Object.hasOwn(existingSites, id)) pushSite(existingSites[id]);
        }
    }
    footprintOptions.eraIndex = candidateEra;

    const searchPass = (allowRelaxedCoast) => {
        const isClearAt = (px, py) => {
            if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0.015 || px > 0.985 || py < 0.015 || py > 0.985) {
                return false;
            }
            if (raster && isNaval && !isSitePlacementValidOnTerrain(raster, px, py, kind, {
                allowRelaxedCoast,
                requireWaterfrontForNaval: true,
            })) {
                return false;
            }
            if (grid && regionGrid) {
                let gx = Math.floor(px * FW);
                let gy = Math.floor(py * FH);
                if (gx < 0) gx = 0; else if (gx >= FW) gx = FW - 1;
                if (gy < 0) gy = 0; else if (gy >= FH) gy = FH - 1;
                const cIdx = gy * FW + gx;
                if (regionGrid[cIdx] < 0 || mountainMask?.[cIdx]) return false;
                const slot = grid[cIdx];
                if (slot === SOVEREIGNTY_SEA_SLOT || slot === SOVEREIGNTY_MOUNTAIN_SLOT) return false;
                if (requireOwnership && (ownSlot <= 0 || slot !== ownSlot)) return false;
            }
            candidateSite.planeX = px;
            candidateSite.planeY = py;
            if (isNaval) candidateSite.waterYaw = computeDockWaterfrontMetadata(raster, px, py)?.waterYaw;
            const footprint = getSiteFootprint(candidateSite, footprintOptions);
            if (raster && !isSitePlacementValidOnTerrain(raster, px, py, kind, {
                allowRelaxedCoast,
                requireWaterfrontForNaval: isNaval,
                footprint,
            })) {
                return false;
            }
            for (const other of nearby) {
                const overlaps = footprint && other.footprint
                    ? siteFootprintsOverlap(footprint, other.footprint, SITE_STREET_CLEARANCE)
                    : computeWorldDistBetweenPlane(px, py, other.site.planeX, other.site.planeY) < getMinSiteSpacingWorld(kind, other.site.kind);
                if (overlaps) return false;
            }
            // An unsuitable free spot must not hide other candidates on this ring.
            return !acceptSpot || acceptSpot(px, py);
        };

        const clampedDesiredX = clampPlane(desiredX);
        const clampedDesiredY = clampPlane(desiredY);
        if (allowExactDesired && isClearAt(clampedDesiredX, clampedDesiredY)) {
            return [clampedDesiredX, clampedDesiredY];
        }

        const baseAng = (Number(angleSeed) || 0) * 2.3999632;
        const invW = 1 / SANDTABLE_WORLD_W;
        const invH = 1 / SANDTABLE_WORLD_H;
        for (let radW = startRingWorld; radW <= maxRingWorld; radW += ringStepWorld) {
            const samples = Math.max(FACILITY_SITE_RING_ANGLES, Math.round(radW * 5));
            const stepAng = (Math.PI * 2) / samples;
            for (let a = 0; a < samples; a += 1) {
                const ang = baseAng + a * stepAng;
                const cx = clampPlane(clampedDesiredX + Math.cos(ang) * radW * invW);
                const cy = clampPlane(clampedDesiredY + Math.sin(ang) * radW * invH);
                if (isClearAt(cx, cy)) {
                    return [cx, cy];
                }
            }
        }
        return null;
    };

    return searchPass(false) || searchPass(true);
}

export function clampPlane(v) {
    const n = Number(v);
    const clamped = Number.isFinite(n) ? (n < 0.005 ? 0.005 : (n > 0.995 ? 0.995 : n)) : 0.5;
    return Math.round(clamped * 100000) / 100000;
}

export function makeSiteId(kind, seq) {
    return `site:${kind}:${String(seq).padStart(4, '0')}`;
}
