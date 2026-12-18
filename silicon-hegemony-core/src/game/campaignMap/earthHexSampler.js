/**
 * @file earthHexSampler.js
 * @description 真实地球 / 单国 GeoJSON 地图规则六边形采样器：
 *              1. 在等距沙盘度量空间铺设无变形尖顶六角格网，将真实陆地与行政省区多边形（含内孔飞地）
 *                 高效采样为纯正六边形战术微地块 (Tactical Tiles)；
 *              2. 对狭长半岛/岛屿（如日本、意大利、朝鲜半岛、英伦等）采用中心+6 翼点采样防止断岛；
 *              3. 保证小面积行政区（如北京、上海、港澳、新加坡等）尽量获得专属核心微地块，
 *                 并输出与程序战役图完全同构的 `hexGrid` / `tilesById` / `tileAdjacencyById` / `tileBorders`。
 */

import {
    HEX_ASPECT,
    HEX_DIRECTIONS,
    axialToPlane,
    computeHexPlaneArea,
    getHexPolygonPlane,
    getHexRingCoords,
    makeHexKey,
    planeToAxial,
} from './hexGridMath.js';

const SQRT3 = Math.sqrt(3);
const GRID_COLS = 32;
const GRID_ROWS = 20;

function pointInRing(px, py, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const xi = ring[i][0];
        const yi = ring[i][1];
        const xj = ring[j][0];
        const yj = ring[j][1];
        const hit = ((yi > py) !== (yj > py))
            && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
        if (hit) inside = !inside;
    }
    return inside;
}

function pointInRegionGeometry(px, py, entry) {
    if (px < entry.minX || px > entry.maxX || py < entry.minY || py > entry.maxY) return false;
    const parts = entry.parts;
    for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (!pointInRing(px, py, part.outer)) continue;
        let inHole = false;
        const holes = part.holes || [];
        for (let h = 0; h < holes.length; h += 1) {
            if (pointInRing(px, py, holes[h])) {
                inHole = true;
                break;
            }
        }
        if (!inHole) return true;
    }
    return false;
}

function buildRegionSpatialIndex(regionsById, regionIds) {
    const buckets = Array.from({ length: GRID_COLS * GRID_ROWS }, () => []);
    let gMinX = 1;
    let gMaxX = 0;
    let gMinY = 1;
    let gMaxY = 0;
    let totalLandBboxArea = 0;

    for (let i = 0; i < regionIds.length; i += 1) {
        const rid = regionIds[i];
        const reg = regionsById[rid];
        if (!reg) continue;
        const rawParts = Array.isArray(reg.polygonParts) && reg.polygonParts.length > 0
            ? reg.polygonParts
            : (Array.isArray(reg.polygons) && reg.polygons.length > 0
                ? reg.polygons.map((outer) => ({ outer, holes: [] }))
                : (Array.isArray(reg.polygon) && reg.polygon.length >= 3
                    ? [{ outer: reg.polygon, holes: [] }]
                    : []));
        if (rawParts.length === 0) continue;

        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (let p = 0; p < rawParts.length; p += 1) {
            const outer = rawParts[p].outer || [];
            for (let k = 0; k < outer.length; k += 1) {
                const x = outer[k][0];
                const y = outer[k][1];
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
        if (minX > maxX || minY > maxY) continue;
        if (minX < gMinX) gMinX = minX;
        if (maxX > gMaxX) gMaxX = maxX;
        if (minY < gMinY) gMinY = minY;
        if (maxY > gMaxY) gMaxY = maxY;
        totalLandBboxArea += (maxX - minX) * (maxY - minY);

        const entry = {
            id: rid,
            minX,
            maxX,
            minY,
            maxY,
            parts: rawParts,
            areaHint: (maxX - minX) * (maxY - minY),
        };
        const c0 = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(minX * GRID_COLS)));
        const c1 = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(maxX * GRID_COLS)));
        const r0 = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(minY * GRID_ROWS)));
        const r1 = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(maxY * GRID_ROWS)));
        for (let rr = r0; rr <= r1; rr += 1) {
            for (let cc = c0; cc <= c1; cc += 1) {
                buckets[rr * GRID_COLS + cc].push(entry);
            }
        }
    }

    // 同一格桶内按外接矩形面积从小到大排序，避免大区边界误遮盖飞地或小城市省
    for (let i = 0; i < buckets.length; i += 1) {
        if (buckets[i].length > 1) {
            buckets[i].sort((a, b) => a.areaHint - b.areaHint);
        }
    }

    return {
        buckets,
        bounds: {
            minX: Math.max(0.005, gMinX - 0.015),
            maxX: Math.min(0.995, gMaxX + 0.015),
            minY: Math.max(0.005, gMinY - 0.015),
            maxY: Math.min(0.995, gMaxY + 0.015),
        },
        totalLandBboxArea,
    };
}

function queryRegionAtPoint(index, px, py) {
    if (px < 0 || px > 1 || py < 0 || py > 1) return null;
    const c = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(px * GRID_COLS)));
    const r = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(py * GRID_ROWS)));
    const list = index.buckets[r * GRID_COLS + c];
    for (let i = 0; i < list.length; i += 1) {
        if (pointInRegionGeometry(px, py, list[i])) {
            return list[i].id;
        }
    }
    return null;
}

function resolveEarthHexRadius({ isCountryScope, regionCount, bounds }) {
    const spanX = Math.max(0.08, bounds.maxX - bounds.minX);
    const spanY = Math.max(0.08, bounds.maxY - bounds.minY);
    const metricArea = spanX * HEX_ASPECT * spanY;

    if (isCountryScope) {
        // 单国战区：按规模铺设 ~180~520 块标准正六边形（测试小图也快速轻量）
        const targetCells = Math.max(120, Math.min(540, Math.max(regionCount * 9, 260)));
        const rEst = Math.sqrt((metricArea * 0.56) / (targetCells * 1.5 * SQRT3));
        return Math.max(0.014, Math.min(0.036, Number(rEst.toFixed(5))));
    }

    // 全球地球视图：约 1000~1450 块陆地六边形（兼顾大洲轮廓精度与 60fps 渲染）
    if (regionCount <= 24) {
        const rEst = Math.sqrt((metricArea * 0.45) / (180 * 1.5 * SQRT3));
        return Math.max(0.018, Math.min(0.038, Number(rEst.toFixed(5))));
    }
    return 0.0112;
}

/**
 * 将真实世界/单国 GeoJSON 行政省区采样为规则六边形战术微地块集合。
 */
export function sampleGeoRegionsToHexTiles({
    regionsById = {},
    regionIds = [],
    railPairKeys = [],
    isCountryScope = false,
} = {}) {
    if (!Array.isArray(regionIds) || regionIds.length === 0) return null;

    const spatialIndex = buildRegionSpatialIndex(regionsById, regionIds);
    const radius = resolveEarthHexRadius({
        isCountryScope,
        regionCount: regionIds.length,
        bounds: spatialIndex.bounds,
    });
    const layout = {
        orientation: 'pointy',
        radius,
        originX: 0.5,
        originY: 0.5,
        aspect: Number(HEX_ASPECT.toFixed(6)),
    };

    const { minX, maxX, minY, maxY } = spatialIndex.bounds;
    const minMy = minY - 0.5 - radius;
    const maxMy = maxY - 0.5 + radius;
    const minMx = (minX - 0.5) * HEX_ASPECT - radius * SQRT3;
    const maxMx = (maxX - 0.5) * HEX_ASPECT + radius * SQRT3;
    const rMin = Math.floor(minMy / (1.5 * radius)) - 1;
    const rMax = Math.ceil(maxMy / (1.5 * radius)) + 1;

    // 1. 逐格采样：先查格心，若格心落海再探 6 个半半径翼点以保真狭长半岛与岛链
    const probeOffsets = [];
    for (let k = 0; k < 6; k += 1) {
        const ang = (Math.PI / 3) * k;
        probeOffsets.push([(Math.cos(ang) * radius * 0.52) / HEX_ASPECT, Math.sin(ang) * radius * 0.52]);
    }

    const stateIdByHexKey = new Map();
    const coordByHexKey = new Map();
    const countByStateId = new Map();

    for (let r = rMin; r <= rMax; r += 1) {
        const my = 1.5 * radius * r;
        const py = 0.5 + my;
        if (py < minY - radius || py > maxY + radius) continue;
        const qMin = Math.floor(minMx / (SQRT3 * radius) - r * 0.5) - 1;
        const qMax = Math.ceil(maxMx / (SQRT3 * radius) - r * 0.5) + 1;
        for (let q = qMin; q <= qMax; q += 1) {
            const mx = SQRT3 * radius * (q + r * 0.5);
            const px = 0.5 + mx / HEX_ASPECT;
            if (px < minX - radius || px > maxX + radius) continue;
            // 严控陆地六角格中心落在沙盘安全边框内，杜绝越界负坐标或超出 [0, 1] 边缘
            if (px < 0.012 || px > 0.988 || py < 0.012 || py > 0.988) continue;

            let hitStateId = queryRegionAtPoint(spatialIndex, px, py);
            if (!hitStateId) {
                for (let p = 0; p < 6; p += 1) {
                    hitStateId = queryRegionAtPoint(spatialIndex, px + probeOffsets[p][0], py + probeOffsets[p][1]);
                    if (hitStateId) break;
                }
            }
            if (!hitStateId) continue;

            const hKey = makeHexKey(q, r);
            stateIdByHexKey.set(hKey, hitStateId);
            coordByHexKey.set(hKey, { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r });
            countByStateId.set(hitStateId, (countByStateId.get(hitStateId) || 0) + 1);
        }
    }

    // 2. 小省兜底：若某行政省（如北京/上海/港澳/小岛）未被格心覆盖，为其分配最近空海格或邻省多余格（远洋飞地跳过防角落幽灵格）
    for (let i = 0; i < regionIds.length; i += 1) {
        const rid = regionIds[i];
        if ((countByStateId.get(rid) || 0) > 0) continue;
        const reg = regionsById[rid];
        if (!reg || reg.isOutOfFrame || !Number.isFinite(reg.planeX) || !Number.isFinite(reg.planeY)) continue;
        if (reg.planeX < 0.015 || reg.planeX > 0.985 || reg.planeY < 0.015 || reg.planeY > 0.985) continue;
        const centerAx = planeToAxial(reg.planeX, reg.planeY, layout);
        if (!centerAx) continue;

        let claimedKey = null;
        let claimedCoord = null;
        for (let ring = 0; ring <= 2 && !claimedKey; ring += 1) {
            const ringCoords = getHexRingCoords(centerAx.q, centerAx.r, ring);
            for (let k = 0; k < ringCoords.length; k += 1) {
                const c = ringCoords[k];
                const [cpx, cpy] = axialToPlane(c.q, c.r, layout);
                if (cpx < 0.012 || cpx > 0.988 || cpy < 0.012 || cpy > 0.988) continue;
                const hKey = makeHexKey(c.q, c.r);
                const prevOwner = stateIdByHexKey.get(hKey);
                if (!prevOwner) {
                    claimedKey = hKey;
                    claimedCoord = c;
                    break;
                }
                if ((countByStateId.get(prevOwner) || 0) >= 2) {
                    countByStateId.set(prevOwner, countByStateId.get(prevOwner) - 1);
                    claimedKey = hKey;
                    claimedCoord = c;
                    break;
                }
            }
        }
        if (claimedKey && claimedCoord) {
            stateIdByHexKey.set(claimedKey, rid);
            coordByHexKey.set(claimedKey, claimedCoord);
            countByStateId.set(rid, 1);
        }
    }

    if (stateIdByHexKey.size === 0) return null;

    // 3. 排序构建确定性微地块字典（由北至南、由西至东）
    const sortedHexKeys = [...stateIdByHexKey.keys()].sort((ka, kb) => {
        const a = coordByHexKey.get(ka);
        const b = coordByHexKey.get(kb);
        if (a.r !== b.r) return a.r - b.r;
        return a.q - b.q;
    });

    const tileIds = [];
    const tilesById = {};
    const tileIdByHexKey = {};
    const tileAdjacencyById = {};
    const tileCountByState = {};
    const hexArea = computeHexPlaneArea(layout);

    regionIds.forEach((rid) => {
        if (regionsById[rid]) {
            regionsById[rid].tileIds = [];
            regionsById[rid].hubTileId = null;
        }
    });

    sortedHexKeys.forEach((hKey, idx) => {
        const coord = coordByHexKey.get(hKey);
        const stateId = stateIdByHexKey.get(hKey);
        const reg = regionsById[stateId];
        if (!reg) return;

        const tileId = `tile_${String(idx + 1).padStart(4, '0')}`;
        const localOrd = (tileCountByState[stateId] || 0) + 1;
        tileCountByState[stateId] = localOrd;
        const [px, py] = axialToPlane(coord.q, coord.r, layout);
        const poly = getHexPolygonPlane(coord.q, coord.r, layout);

        tileIds.push(tileId);
        tileIdByHexKey[hKey] = tileId;
        tileAdjacencyById[tileId] = [];
        reg.tileIds.push(tileId);

        tilesById[tileId] = {
            id: tileId,
            index: idx,
            q: coord.q,
            r: coord.r,
            hexKey: hKey,
            stateId,
            name: `${reg.name}·${localOrd}区`,
            enName: `${reg.enName || reg.name} #${localOrd}`,
            terrain: reg.terrain || 'PLAINS',
            isCoast: false,
            isHub: false,
            elevation: reg.terrain === 'MOUNTAINS' ? 0.78 : (reg.isCoast ? 0.34 : 0.48),
            planeX: px,
            planeY: py,
            radius,
            area: Number((hexArea * 1000).toFixed(4)),
            polygon: poly,
        };
    });

    // 4. 精确六向邻接、共享矢量边与海岸判定
    const railSet = new Set(railPairKeys || []);
    const tileBorders = [];

    for (let i = 0; i < tileIds.length; i += 1) {
        const tid = tileIds[i];
        const tile = tilesById[tid];
        let neighborCount = 0;
        for (let dirIdx = 0; dirIdx < 6; dirIdx += 1) {
            const dir = HEX_DIRECTIONS[dirIdx];
            const nbKey = makeHexKey(tile.q + dir.dq, tile.r + dir.dr);
            const nbTid = tileIdByHexKey[nbKey];
            if (!nbTid) continue;
            neighborCount += 1;
            tileAdjacencyById[tid].push(nbTid);
            if (tid < nbTid) {
                const nbTile = tilesById[nbTid];
                const sameState = tile.stateId === nbTile.stateId;
                const statePairKey = tile.stateId < nbTile.stateId
                    ? `${tile.stateId}|${nbTile.stateId}`
                    : `${nbTile.stateId}|${tile.stateId}`;
                tileBorders.push({
                    leftId: tid,
                    rightId: nbTid,
                    leftStateId: tile.stateId,
                    rightStateId: nbTile.stateId,
                    sameState,
                    pairKey: `${tid}|${nbTid}`,
                    a: tile.polygon[dirIdx],
                    b: tile.polygon[(dirIdx + 1) % 6],
                    isRiver: false,
                    isRail: !sameState && railSet.has(statePairKey),
                });
            }
        }
        tile.isCoast = neighborCount < 6;
    }

    // 5. 为每个行政省推举最接近省心的枢纽核心格 (hubTileId)
    regionIds.forEach((rid) => {
        const reg = regionsById[rid];
        if (!reg || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) return;
        let bestTid = reg.tileIds[0];
        let bestD = Infinity;
        for (let i = 0; i < reg.tileIds.length; i += 1) {
            const t = tilesById[reg.tileIds[i]];
            if (!t) continue;
            const d = Math.hypot(t.planeX - reg.planeX, t.planeY - reg.planeY);
            if (d < bestD) {
                bestD = d;
                bestTid = t.id;
            }
        }
        reg.hubTileId = bestTid;
        const hubTile = tilesById[bestTid];
        if (hubTile) {
            hubTile.isHub = true;
            hubTile.name = `${reg.name}·城心`;
            hubTile.enName = `${reg.enName || reg.name} Core`;
        }
    });

    return {
        tileShape: 'hex',
        tileCount: tileIds.length,
        hexGrid: {
            ...layout,
            tileIdByHexKey,
        },
        tileIds,
        tilesById,
        tileAdjacencyById,
        tileBorders,
    };
}
