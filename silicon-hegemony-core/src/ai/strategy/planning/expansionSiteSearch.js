import { getBaseMapRaster } from '../../../game/sovereignty/sovereigntyRaster.js';
import { WORLD_SITE_KINDS } from '../../../game/sovereignty/worldSiteCatalog.js';
import { querySovereigntyAtPlane } from '../../../game/sovereignty/sovereigntyField.js';
import { findNonOverlappingSiteSpot } from '../../../game/sovereignty/worldSites.js';

const _coastalSpotCache = new WeakMap();

const _wildernessCityCache = new WeakMap();

export const r2 = (v) => Math.round(v * 100) * 0.01;

export const r3 = (v) => Math.round(v * 1000) * 0.001;

export const r4 = (v) => Math.round(v * 10000) * 0.0001;

/**
 * 在己方实控海岸线附近搜索合法非重叠码头选址（紧邻蓝海，确保轮渡可以直接出海；按主权/建筑修订缓存）。
 */
export function findCoastalOwnedBuildSpot(state, factionId, originX, originY) {
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!raster || !raster.hasSea) return null;
    const { width: RW, height: RH, regionGrid, mountainMask } = raster;
    const ox = Math.max(0, Math.min(RW - 1, Math.floor(originX * RW)));
    const oy = Math.max(0, Math.min(RH - 1, Math.floor(originY * RH)));

    const fieldChunks = state?.sovereigntyField?.chunks || null;
    const cacheKey = `${factionId}|${ox}|${oy}|${state?.worldSites?.revision ?? 0}|${state?.sovereigntyField?.revision ?? 0}`;
    if (fieldChunks) {
        let map = _coastalSpotCache.get(fieldChunks);
        if (map && map.has(cacheKey)) {
            return map.get(cacheKey);
        }
    }

    const byId = state?.worldSites?.byId || {};
    const existingSites = [];
    for (const id in byId) {
        if (!Object.hasOwn(byId, id)) continue;
        const s = byId[id];
        if (s && s.kind !== WORLD_SITE_KINDS.FARMLAND) existingSites.push(s);
    }
    const maxR = 42;
    const minSiteD2 = 0.022 * 0.022;
    const seaDist = raster.seaDist || null;
    let best = null;
    let bestDistSq = Infinity;

    const yMin = Math.max(2, oy - maxR);
    const yMax = Math.min(RH - 3, oy + maxR);
    const xMin = Math.max(2, ox - maxR);
    const xMax = Math.min(RW - 3, ox + maxR);
    for (let gy = yMin; gy <= yMax; gy += 2) {
        const dy = gy - oy;
        const dySq = dy * dy;
        if (dySq >= bestDistSq) continue;
        const rowOff = gy * RW;
        for (let gx = xMin; gx <= xMax; gx += 2) {
            const idx = rowOff + gx;
            if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
            if (seaDist) {
                if (seaDist[idx] > 1) continue;
            } else {
                let nearSea = false;
                for (let sdy = -1; sdy <= 1 && !nearSea; sdy += 1) {
                    const r2Off = (gy + sdy) * RW;
                    for (let sdx = -1; sdx <= 1; sdx += 1) {
                        if (regionGrid[r2Off + gx + sdx] < 0) {
                            nearSea = true;
                            break;
                        }
                    }
                }
                if (!nearSea) continue;
            }
            const dx = gx - ox;
            const dSq = dx * dx + dySq;
            if (dSq >= bestDistSq) continue;
            const px = (gx + 0.5) / RW;
            const py = (gy + 0.5) / RH;
            const probe = querySovereigntyAtPlane(state, px, py);
            if (!probe.isPassable || probe.ownerFactionId !== factionId) continue;
            let tooClose = false;
            for (let si = 0; si < existingSites.length; si += 1) {
                const s = existingSites[si];
                const sdx = s.planeX - px;
                const sdy = s.planeY - py;
                if (sdx * sdx + sdy * sdy < minSiteD2) {
                    tooClose = true;
                    break;
                }
            }
            if (tooClose) continue;
            bestDistSq = dSq;
            best = [r4(px), r4(py)];
        }
    }
    if (fieldChunks) {
        let map = _coastalSpotCache.get(fieldChunks);
        if (!map) {
            map = new Map();
            _coastalSpotCache.set(fieldChunks, map);
        }
        if (map.size > 64) map.clear();
        map.set(cacheKey, best);
    }
    return best;
}

/**
 * 面向敌国/前线方向或腹地安全方向智能挑选非重叠己方建设点。
 */
export function findDirectionalOwnedBuildSpot(state, factionId, originX, originY, kind, {
    towardX = null,
    towardY = null,
    isFrontlineFacing = false,
    sim = null,
    isChokepointPreferred = false,
} = {}) {
    if (kind === WORLD_SITE_KINDS.NAVAL_BASE) {
        return findCoastalOwnedBuildSpot(state, factionId, originX, originY);
    }
    const sitesById = state?.worldSites?.byId || {};
    let desiredX = originX;
    let desiredY = originY;
    const hasFacing = Number.isFinite(towardX) && Number.isFinite(towardY);

    // 1. 山口/峡谷咽喉卡位选址（修复传参顺序，并核验该咽喉点属己方实控）
    let chokepointPicked = false;
    if (isFrontlineFacing && isChokepointPreferred && hasFacing && sim?.influenceField?.findBestChokepointNear) {
        const choke = sim.influenceField.findBestChokepointNear(originX, originY, towardX, towardY);
        if (choke) {
            const cProbe = querySovereigntyAtPlane(state, choke[0], choke[1]);
            if (cProbe.isPassable && cProbe.ownerFactionId === factionId) {
                desiredX = choke[0];
                desiredY = choke[1];
                chokepointPicked = true;
            }
        }
    }

    // 2. 城市分区规划：军事/防卫设施面向敌境前推；农庄/粮仓/居民楼/民厂则退居远离敌境的腹地安全区！
    if (!chokepointPicked && hasFacing) {
        const dx = towardX - originX;
        const dy = towardY - originY;
        const len = Math.hypot(dx, dy);
        if (len > 0.015) {
            if (isFrontlineFacing) {
                const offset = Math.min(0.048, Math.max(0.022, len * 0.24));
                const candX = originX + (dx / len) * offset;
                const candY = originY + (dy / len) * offset;
                const probe = querySovereigntyAtPlane(state, candX, candY);
                if (probe.isPassable && probe.ownerFactionId === factionId) {
                    desiredX = candX;
                    desiredY = candY;
                }
            } else {
                const rearOffset = Math.min(0.036, Math.max(0.016, len * 0.14));
                const candX = originX - (dx / len) * rearOffset;
                const candY = originY - (dy / len) * rearOffset;
                const probe = querySovereigntyAtPlane(state, candX, candY);
                if (probe.isPassable && probe.ownerFactionId === factionId) {
                    desiredX = candX;
                    desiredY = candY;
                }
            }
        }
    }
    const spot = findNonOverlappingSiteSpot(state, {
        factionId,
        kind,
        desiredX,
        desiredY,
        existingSites: sitesById,
        requireOwnership: true,
        allowExactDesired: isFrontlineFacing,
        startRingWorld: chokepointPicked ? 0.6 : (isFrontlineFacing ? 1.8 : 3.2),
        maxRingWorld: 12.2,
        ringStepWorld: 0.95,
        angleSeed: (state?.worldSites?.nextSiteSeq || 1) + (isFrontlineFacing ? 3 : 1),
    });
    return spot ? [r4(spot[0]), r4(spot[1])] : null;
}

/**
 * 多前沿评分式荒野新主城选址（支持主权/建筑修订缓存与外部复用 allCities，消除每 1.5s 重复 504 探针扫描）。
 */
export function findBestWildernessCitySpot(state, originX, originY, { rivalAnchors = [], originAnchors = null, allCities = null, cacheFactionId = null } = {}) {
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!raster) return null;

    const fieldChunks = state?.sovereigntyField?.chunks || null;
    const wKey = cacheFactionId
        ? `${cacheFactionId}|${state?.worldSites?.revision ?? 0}|${state?.sovereigntyField?.revision ?? 0}`
        : null;
    if (fieldChunks && wKey) {
        const wMap = _wildernessCityCache.get(fieldChunks);
        if (wMap && wMap.has(wKey)) {
            return wMap.get(wKey);
        }
    }

    let cities = allCities;
    if (!cities) {
        cities = [];
        const byId = state?.worldSites?.byId || {};
        for (const id in byId) {
            if (!Object.hasOwn(byId, id)) continue;
            const s = byId[id];
            if (s && s.kind === WORLD_SITE_KINDS.CITY) cities.push(s);
        }
    }
    const RW = raster.width;
    const RH = raster.height;
    const mountainMask = raster.mountainMask;
    const regionGrid = raster.regionGrid;
    const minCitySepSq = 0.072 * 0.072;

    const searchOrigins = Array.isArray(originAnchors) && originAnchors.length > 0
        ? originAnchors
        : [[originX, originY]];

    let bestSpot = null;
    let bestScore = -Infinity;

    for (let oi = 0; oi < searchOrigins.length; oi += 1) {
        const oxBase = searchOrigins[oi][0];
        const oyBase = searchOrigins[oi][1];
        for (let ring = 1; ring <= 6; ring += 1) {
            const rad = 0.076 + ring * 0.036;
            const count = 14;
            for (let a = 0; a < count; a += 1) {
                const ang = (a / count) * Math.PI * 2 + ring * 0.37 + oi * 0.45;
                const px = oxBase + Math.cos(ang) * rad;
                const py = oyBase + Math.sin(ang) * rad;
                if (px < 0.05 || px > 0.95 || py < 0.05 || py > 0.95) continue;

                const probe = querySovereigntyAtPlane(state, px, py);
                if (!probe.isPassable || probe.ownerFactionId !== null) continue;
                let tooCloseCity = false;
                for (let ci = 0; ci < cities.length; ci += 1) {
                    const cdx = cities[ci].planeX - px;
                    const cdy = cities[ci].planeY - py;
                    if (cdx * cdx + cdy * cdy < minCitySepSq) {
                        tooCloseCity = true;
                        break;
                    }
                }
                if (tooCloseCity) continue;

                const gx = Math.max(2, Math.min(RW - 3, (px * RW) | 0));
                const gy = Math.max(2, Math.min(RH - 3, (py * RH) | 0));
                let passableNeighbors = 0;
                for (let dy = -2; dy <= 2; dy += 1) {
                    const rowOff = (gy + dy) * RW;
                    for (let dx = -2; dx <= 2; dx += 1) {
                        const idx = rowOff + gx + dx;
                        if (regionGrid[idx] >= 0 && !mountainMask?.[idx]) {
                            passableNeighbors += 1;
                        }
                    }
                }

                let minRivalDistSq = 0.25;
                for (let r = 0; r < rivalAnchors.length; r += 1) {
                    const rdx = rivalAnchors[r][0] - px;
                    const rdy = rivalAnchors[r][1] - py;
                    const rd2 = rdx * rdx + rdy * rdy;
                    if (rd2 < minRivalDistSq) minRivalDistSq = rd2;
                }
                const minRivalDist = Math.sqrt(minRivalDistSq);
                const safeRivalBonus = minRivalDist < 0.095 ? -0.38 : Math.min(0.28, minRivalDist * 0.55);
                const openBonus = (passableNeighbors / 25) * 0.62;
                const frontierBonus = oi > 0 ? 0.08 : 0;
                const distPenalty = rad * 0.95;
                const score = openBonus + safeRivalBonus + frontierBonus - distPenalty;
                if (score > bestScore) {
                    bestScore = score;
                    bestSpot = [r4(px), r4(py)];
                }
            }
        }
    }
    if (fieldChunks && wKey) {
        let wMap = _wildernessCityCache.get(fieldChunks);
        if (!wMap) {
            wMap = new Map();
            _wildernessCityCache.set(fieldChunks, wMap);
        }
        if (wMap.size > 32) wMap.clear();
        wMap.set(wKey, bestSpot);
    }
    return bestSpot;
}
