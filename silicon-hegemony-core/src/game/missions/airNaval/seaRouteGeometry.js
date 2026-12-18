const CAMPAIGN_SEA_GEO_CACHE = new WeakMap();

function pointInRing(px, py, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const xi = ring[i][0];
        const yi = ring[i][1];
        const xj = ring[j][0];
        const yj = ring[j][1];
        if ((yi > py) !== (yj > py)) {
            const xIntersect = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
            if (px < xIntersect) inside = !inside;
        }
    }
    return inside;
}

function pointInRegionGeo(px, py, geoReg) {
    if (!geoReg || px < geoReg.minX || px > geoReg.maxX || py < geoReg.minY || py > geoReg.maxY) {
        return false;
    }
    for (let p = 0; p < geoReg.parts.length; p += 1) {
        const part = geoReg.parts[p];
        if (!pointInRing(px, py, part.outer)) continue;
        let inHole = false;
        for (let h = 0; h < part.holes.length; h += 1) {
            if (pointInRing(px, py, part.holes[h])) {
                inHole = true;
                break;
            }
        }
        if (!inHole) return true;
    }
    return false;
}

function getCampaignSeaGeometry(campaignMap) {
    if (!campaignMap?.regionsById || typeof campaignMap.regionsById !== 'object') {
        return null;
    }
    const cached = CAMPAIGN_SEA_GEO_CACHE.get(campaignMap);
    if (cached) return cached;

    const byId = {};
    const list = [];
    Object.values(campaignMap.regionsById).forEach((reg) => {
        if (!reg?.id) return;
        const rawParts = Array.isArray(reg.polygonParts) && reg.polygonParts.length > 0
            ? reg.polygonParts.filter((p) => Array.isArray(p?.outer) && p.outer.length >= 3)
            : ((Array.isArray(reg.polygons) && reg.polygons.length > 0
                ? reg.polygons
                : (Array.isArray(reg.polygon) ? [reg.polygon] : []))
                .filter((ring) => Array.isArray(ring) && ring.length >= 3)
                .map((outer) => ({ outer, holes: [] })));
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        rawParts.forEach((part) => {
            part.outer.forEach(([x, y]) => {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            });
        });
        const geoReg = {
            id: reg.id,
            planeX: Number(reg.planeX),
            planeY: Number(reg.planeY),
            parts: rawParts.map((part) => ({
                outer: part.outer,
                holes: Array.isArray(part.holes) ? part.holes : [],
            })),
            minX,
            maxX,
            minY,
            maxY,
        };
        byId[reg.id] = geoReg;
        if (geoReg.parts.length > 0) {
            list.push(geoReg);
        }
    });

    const landComponentById = {};
    const adjById = campaignMap.adjacencyById || {};
    let compId = 0;
    Object.keys(campaignMap.regionsById).forEach((startId) => {
        if (landComponentById[startId] !== undefined) return;
        const myComp = compId;
        compId += 1;
        landComponentById[startId] = myComp;
        const queue = [startId];
        for (let head = 0; head < queue.length; head += 1) {
            const cur = queue[head];
            const neighbors = adjById[cur] || [];
            for (let i = 0; i < neighbors.length; i += 1) {
                const nb = neighbors[i];
                if (campaignMap.regionsById[nb] && landComponentById[nb] === undefined) {
                    landComponentById[nb] = myComp;
                    queue.push(nb);
                }
            }
        }
    });

    const built = { byId, list, landComponentById, adjacencyById: adjById };
    CAMPAIGN_SEA_GEO_CACHE.set(campaignMap, built);
    return built;
}

function evaluateSeaArc(geo, fromId, toId, bend = 0) {
    const src = geo?.byId?.[fromId];
    const dst = geo?.byId?.[toId];
    if (
        !src || !dst
        || !Number.isFinite(src.planeX) || !Number.isFinite(src.planeY)
        || !Number.isFinite(dst.planeX) || !Number.isFinite(dst.planeY)
    ) {
        return { otherLandHits: 0, waterHits: 16 };
    }
    const dx = dst.planeX - src.planeX;
    const dy = dst.planeY - src.planeY;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-6 ? -dy / dist : 0;
    const ny = dist > 1e-6 ? dx / dist : 0;
    const ctrlX = (src.planeX + dst.planeX) * 0.5 + nx * (bend * dist);
    const ctrlY = (src.planeY + dst.planeY) * 0.5 + ny * (bend * dist);

    let otherLandHits = 0;
    let waterHits = 0;
    const steps = 16;
    for (let i = 1; i <= steps; i += 1) {
        const t = i / (steps + 1);
        const mt = 1 - t;
        const px = mt * mt * src.planeX + 2 * mt * t * ctrlX + t * t * dst.planeX;
        const py = mt * mt * src.planeY + 2 * mt * t * ctrlY + t * t * dst.planeY;

        let hitId = null;
        for (let r = 0; r < geo.list.length; r += 1) {
            const gReg = geo.list[r];
            if (pointInRegionGeo(px, py, gReg)) {
                hitId = gReg.id;
                break;
            }
        }
        if (hitId === null) {
            waterHits += 1;
        } else if (hitId !== fromId && hitId !== toId) {
            otherLandHits += 1;
        }
    }
    return { otherLandHits, waterHits };
}

export function pickPreferredSeaRouteBend(campaignMap, fromId, toId, absBend = 0.14) {
    const geo = getCampaignSeaGeometry(campaignMap);
    if (!geo || geo.list.length === 0 || !fromId || !toId || fromId === toId) {
        return 0;
    }
    const cleanBend = Math.abs(Number(absBend) || 0.14);
    const candidates = cleanBend > 0 ? [0, cleanBend, -cleanBend] : [0];
    let bestBend = 0;
    let bestEval = null;
    for (let i = 0; i < candidates.length; i += 1) {
        const b = candidates[i];
        const ev = evaluateSeaArc(geo, fromId, toId, b);
        if (
            !bestEval
            || ev.otherLandHits < bestEval.otherLandHits
            || (ev.otherLandHits === bestEval.otherLandHits && ev.waterHits > bestEval.waterHits)
        ) {
            bestEval = ev;
            bestBend = b;
        }
    }
    return bestBend;
}

export function isTerritoryCoastal(state, territoryId) {
    if (!territoryId) return false;
    const t = state?.territories?.[territoryId];
    const reg = state?.campaignMap?.regionsById?.[territoryId];
    if (typeof t?.isCoast === 'boolean') return t.isCoast;
    if (typeof reg?.isCoast === 'boolean') return reg.isCoast;
    if ((Number(t?.naval_bases) || 0) > 0 || (Number(t?.facilities?.navalBase) || 0) > 0) return true;
    // 无 campaignMap 且未显式标定海陆属性的纯测试 mock：仅允许显式 isCoast 或已有港口视为沿海
    return false;
}

export function hasClearSeaRoute(state, fromId, toId, { requireWaterCrossing = true } = {}) {
    if (!fromId || !toId || fromId === toId) return false;
    const geo = getCampaignSeaGeometry(state?.campaignMap);
    if (!geo) return true;
    if (!isTerritoryCoastal(state, fromId) || !isTerritoryCoastal(state, toId)) return false;

    const isLandAdjacent = (geo.adjacencyById[fromId] || []).includes(toId);
    if (requireWaterCrossing && isLandAdjacent) {
        return false;
    }
    if (!requireWaterCrossing && isLandAdjacent) {
        return true;
    }
    const fromGeo = geo.byId[fromId];
    const toGeo = geo.byId[toId];
    if (!fromGeo || !toGeo || fromGeo.parts.length === 0 || toGeo.parts.length === 0) {
        return true;
    }

    const straight = evaluateSeaArc(geo, fromId, toId, 0);
    if (straight.otherLandHits === 0 && straight.waterHits >= 2) {
        return true;
    }
    const onDifferentLandmass = geo.landComponentById[fromId] !== geo.landComponentById[toId];
    if (onDifferentLandmass) {
        const arcPos = evaluateSeaArc(geo, fromId, toId, 0.12);
        if (arcPos.otherLandHits === 0 && arcPos.waterHits >= 2) return true;
        const arcNeg = evaluateSeaArc(geo, fromId, toId, -0.12);
        if (arcNeg.otherLandHits === 0 && arcNeg.waterHits >= 2) return true;
    }
    return false;
}

export function computeTerritoryPlaneDistance(state, fromId, toId) {
    if (!fromId || !toId) return Number.POSITIVE_INFINITY;
    if (fromId === toId) return 0;
    const regA = state?.campaignMap?.regionsById?.[fromId];
    const regB = state?.campaignMap?.regionsById?.[toId];
    if (
        regA && regB
        && Number.isFinite(Number(regA.planeX)) && Number.isFinite(Number(regA.planeY))
        && Number.isFinite(Number(regB.planeX)) && Number.isFinite(Number(regB.planeY))
    ) {
        return Math.hypot(Number(regA.planeX) - Number(regB.planeX), Number(regA.planeY) - Number(regB.planeY));
    }
    const tA = state?.territories?.[fromId];
    const tB = state?.territories?.[toId];
    if (
        tA && tB
        && Number.isFinite(Number(tA.longitude)) && Number.isFinite(Number(tA.latitude))
        && Number.isFinite(Number(tB.longitude)) && Number.isFinite(Number(tB.latitude))
    ) {
        return Math.hypot(
            (Number(tA.longitude) - Number(tB.longitude)) / 360,
            (Number(tA.latitude) - Number(tB.latitude)) / 180,
        );
    }
    return 0.22;
}
