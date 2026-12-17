/**
 * @file campaignMapGeoAdapter.js
 * @description 将真实世界 / 单一国家 GeoJSON 行政区目录适配为素板战略地图 (campaignMap) 数据结构，
 *              支持跨日界线展开、主块聚簇聚焦、多边形简化与国别/州省铁路干线提取。
 */

import { sampleGeoRegionsToHexTiles } from './earthHexSampler.js';
import { resolvePreSampledEarthHexMap } from './earthHexAtlas.js';
import { buildHexRailCorridors } from './hexPathing.js';

const THEATER_ASPECT = 168 / 105; // 与 3D 沙盘 (168x105) 及 hexGridMath.HEX_ASPECT 严格对齐，零横纵拉伸

function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}

function unwrapLonNear(lon, refLon) {
    let val = Number(lon) || 0;
    while (val - refLon > 180) val -= 360;
    while (val - refLon < -180) val += 360;
    return val;
}

function resolveWeightedMedianLonLat(defs) {
    if (defs.length === 0) return [0, 20];
    const lons = defs.map((d) => Number(d.longitude) || 0).sort((a, b) => a - b);
    const lats = defs.map((d) => Number(d.latitude) || 0).sort((a, b) => a - b);
    return [lons[Math.floor(lons.length * 0.5)], lats[Math.floor(lats.length * 0.5)]];
}

function selectPrimaryClusterDefs(defs, isCountryScope) {
    if (defs.length === 0) return [];
    if (!isCountryScope) {
        const populated = defs.filter((d) => (Number(d.latitude) || 0) > -58);
        return populated.length > 0 ? populated : defs;
    }
    if (defs.length === 1) return [...defs];

    const [medLon, medLat] = resolveWeightedMedianLonLat(defs);
    const cosLat = Math.max(0.32, Math.cos((clamp(medLat, -65, 65) * Math.PI) / 180));
    const items = defs.map((def) => ({
        def,
        ulon: unwrapLonNear(def.longitude, medLon),
        lat: Number(def.latitude) || 0,
    }));

    // 2D 经纬度连通分量聚簇（自动剥离挪威布韦岛/法属海外省等跨洋远端飞地，同时保留俄罗斯/智利/印尼等连续大国版图）
    const n = items.length;
    const visited = new Uint8Array(n);
    const clusters = [];
    const maxLinkDeg = 22;

    for (let i = 0; i < n; i += 1) {
        if (visited[i]) continue;
        visited[i] = 1;
        const queue = [i];
        const comp = [];
        for (let head = 0; head < queue.length; head += 1) {
            const cur = queue[head];
            comp.push(items[cur]);
            const a = items[cur];
            for (let j = 0; j < n; j += 1) {
                if (visited[j]) continue;
                const b = items[j];
                const dLon = (a.ulon - b.ulon) * cosLat;
                const dLat = a.lat - b.lat;
                if (Math.hypot(dLon, dLat) <= maxLinkDeg) {
                    visited[j] = 1;
                    queue.push(j);
                }
            }
        }
        clusters.push(comp);
    }

    clusters.sort((a, b) => {
        if (b.length !== a.length) return b.length - a.length;
        const popA = a.reduce((sum, it) => sum + (Number(it.def.basePopulation) || 0), 0);
        const popB = b.reduce((sum, it) => sum + (Number(it.def.basePopulation) || 0), 0);
        return popB - popA;
    });
    return clusters[0].map((item) => item.def);
}

function collectFeatureVertexBounds(feature, refLon, cosLat, acc) {
    const geom = feature?.geometry;
    if (!geom) return false;
    const rings = [];
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
        rings.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
        for (let i = 0; i < geom.coordinates.length; i += 1) {
            if (Array.isArray(geom.coordinates[i]?.[0])) {
                rings.push(geom.coordinates[i][0]);
            }
        }
    }
    let found = false;
    for (let r = 0; r < rings.length; r += 1) {
        const ring = rings[r];
        for (let k = 0; k < ring.length; k += 1) {
            const lon = Number(ring[k]?.[0]);
            const lat = Number(ring[k]?.[1]);
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
            const ulon = unwrapLonNear(lon, refLon);
            const mx = (ulon - refLon) * cosLat;
            const my = -lat;
            if (mx < acc.minX) acc.minX = mx;
            if (mx > acc.maxX) acc.maxX = mx;
            if (my < acc.minY) acc.minY = my;
            if (my > acc.maxY) acc.maxY = my;
            found = true;
        }
    }
    return found;
}

function buildProjectionTransform(clusterDefs, isCountryScope, featuresById = null) {
    if (!isCountryScope) {
        const minLon = -180;
        const maxLon = 180;
        const minLat = -58;
        const maxLat = 78;
        return {
            isCountryScope: false,
            refLon: 0,
            project: (lon, lat) => {
                const clampedLon = clamp(Number(lon) || 0, minLon, maxLon);
                const clampedLat = clamp(Number(lat) || 0, minLat, maxLat);
                const px = 0.035 + ((clampedLon - minLon) / (maxLon - minLon)) * 0.93;
                const py = 0.05 + ((maxLat - clampedLat) / (maxLat - minLat)) * 0.90;
                return [clamp(px, 0.01, 0.99), clamp(py, 0.01, 0.99)];
            },
        };
    }

    const [refLon, refLat] = resolveWeightedMedianLonLat(clusterDefs);
    const cosLat = Math.max(0.32, Math.cos((clamp(refLat, -65, 65) * Math.PI) / 180));

    const bounds = {
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
    };

    clusterDefs.forEach((def) => {
        const usedVertices = featuresById ? collectFeatureVertexBounds(featuresById[def.id], refLon, cosLat, bounds) : false;
        if (!usedVertices) {
            const ulon = unwrapLonNear(def.longitude, refLon);
            const mx = (ulon - refLon) * cosLat;
            const my = -(Number(def.latitude) || 0);
            if (mx < bounds.minX) bounds.minX = mx;
            if (mx > bounds.maxX) bounds.maxX = mx;
            if (my < bounds.minY) bounds.minY = my;
            if (my > bounds.maxY) bounds.maxY = my;
        }
    });

    const rawSpanX = Math.max(0.05, bounds.maxX - bounds.minX);
    const rawSpanY = Math.max(0.05, bounds.maxY - bounds.minY);
    const padLon = Math.max(0.06, Math.min(2.0, rawSpanX * 0.085));
    const padLat = Math.max(0.06, Math.min(1.6, rawSpanY * 0.085));
    const minX = bounds.minX - padLon;
    const maxX = bounds.maxX + padLon;
    const minY = bounds.minY - padLat;
    const maxY = bounds.maxY + padLat;

    const spanX = Math.max(0.18, maxX - minX);
    const spanY = Math.max(0.14, maxY - minY);
    const viewW = 0.92;
    const viewH = 0.88;
    const scale = Math.min((viewW * THEATER_ASPECT) / spanX, viewH / spanY);
    const normW = (spanX * scale) / THEATER_ASPECT;
    const normH = spanY * scale;
    const offX = 0.5 - normW * 0.5;
    const offY = 0.5 - normH * 0.5;

    return {
        isCountryScope: true,
        refLon,
        cosLat,
        project: (lon, lat) => {
            const ulon = unwrapLonNear(lon, refLon);
            const mx = (ulon - refLon) * cosLat;
            const my = -(Number(lat) || 0);
            const px = offX + ((mx - minX) * scale) / THEATER_ASPECT;
            const py = offY + (my - minY) * scale;
            return [px, py];
        },
    };
}

const QUANT_OFFSET = 500000;
const QUANT_STRIDE = 1048576; // 2^20: (qx+5e5)*2^20 + (qy+5e5) 严格落在 JS 53-bit 安全整数内

function encodeQuantPt(qx, qy) {
    return (qx + QUANT_OFFSET) * QUANT_STRIDE + (qy + QUANT_OFFSET);
}

function signedRingArea(ring) {
    let area2 = 0;
    const n = ring.length;
    for (let i = 0; i < n; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        area2 += a[0] * b[1] - b[0] * a[1];
    }
    return area2 * 0.5;
}

function simplifyArcDouglasPeucker(points, epsSq) {
    const n = points.length;
    if (n <= 2) return points;
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length > 0) {
        const [a, b] = stack.pop();
        if (b <= a + 1) continue;
        const ax = points[a][0];
        const ay = points[a][1];
        const bx = points[b][0];
        const by = points[b][1];
        const dx = bx - ax;
        const dy = by - ay;
        const d2 = dx * dx + dy * dy;
        let maxD = -1;
        let best = -1;
        for (let i = a + 1; i < b; i += 1) {
            let t = d2 > 1e-12 ? ((points[i][0] - ax) * dx + (points[i][1] - ay) * dy) / d2 : 0;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
            const ex = points[i][0] - (ax + t * dx);
            const ey = points[i][1] - (ay + t * dy);
            const dist2 = ex * ex + ey * ey;
            if (dist2 > maxD) {
                maxD = dist2;
                best = i;
            }
        }
        if (maxD > epsSq && best > a && best < b) {
            keep[best] = 1;
            stack.push([a, best], [best, b]);
        }
    }
    const out = [];
    for (let i = 0; i < n; i += 1) {
        if (keep[i]) out.push(points[i]);
    }
    return out;
}

function compareChainForwardVsReverse(ids) {
    const n = ids.length;
    for (let i = 0, j = n - 1; i < j; i += 1, j -= 1) {
        if (ids[i] !== ids[j]) return ids[i] < ids[j] ? 1 : -1;
    }
    return 1;
}

function hashIdChain(ids) {
    let h = 2166136261;
    for (let i = 0; i < ids.length; i += 1) {
        const v = ids[i];
        h ^= (v & 0xffff);
        h = Math.imul(h, 16777619);
        h ^= Math.floor(v / 65536) & 0xffff;
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function ringBoundsArea(ring) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ring.length; i += 1) {
        const [x, y] = ring[i];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    return {
        bbox: [minX, minY, maxX, maxY],
        spanSq: (maxX - minX) * (maxY - minY),
    };
}

/**
 * 拓扑保真共享弧段（Watertight Topo-Arc）地图重构引擎：
 * 1. 先将全图所有国家/省区多边形（含内环飞地孔洞）投影并量化到统一拓扑格网；
 * 2. 自动识别所有三省交界点、海岸汇合点与分叉节点，将每条共享国界/省界切分为唯一规范弧段；
 * 3. 每条共享弧段仅执行一次方向无关 Douglas-Peucker 简化，再按原绕序装回相邻两省多边形，
 *    确保所有相邻国界与省界逐顶点严格咬合，彻底消除松垮、双线错位与白缝漏底；
 * 4. 同步导出共享矢量边界弧段 sharedBorderArcs 与纯海岸/外缘弧段 coastBorderArcs，
 *    供 3D 渲染单线描边与零误差静态红蓝对峙战线直接复用。
 */
function buildWatertightGeoPolygons(defs, featuresById, projection, fallbackRadius) {
    const isCountry = projection.isCountryScope;
    const Q = isCountry ? 20000 : 36000;
    const dpEps = isCountry ? 0.00034 : 0.00062;
    const dpEpsSq = dpEps * dpEps;
    const minSpanSq = isCountry ? 0.000006 : 0.000004;

    const neighborsByPt = new Map();
    const regionRawParts = new Map();

    const addUndirectedEdge = (idA, idB) => {
        if (idA === idB) return;
        let sa = neighborsByPt.get(idA);
        if (!sa) {
            sa = new Set();
            neighborsByPt.set(idA, sa);
        }
        sa.add(idB);
        let sb = neighborsByPt.get(idB);
        if (!sb) {
            sb = new Set();
            neighborsByPt.set(idB, sb);
        }
        sb.add(idA);
    };

    const projectAndQuantizeRing = (rawRing, wantClockwise) => {
        if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
        const pts = [];
        const ids = [];
        for (let i = 0; i < rawRing.length; i += 1) {
            const lon = rawRing[i][0];
            const lat = rawRing[i][1];
            const [px, py] = projection.project(lon, lat);
            if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
            if (px < -0.18 || px > 1.18 || py < -0.18 || py > 1.18) continue;
            if (!isCountry && pts.length > 0 && Math.abs(px - pts[pts.length - 1][0]) > 0.35) {
                return null;
            }
            const qx = Math.round(px * Q);
            const qy = Math.round(py * Q);
            const id = encodeQuantPt(qx, qy);
            if (ids.length === 0 || ids[ids.length - 1] !== id) {
                ids.push(id);
                pts.push([Number((qx / Q).toFixed(5)), Number((qy / Q).toFixed(5))]);
            }
        }
        if (ids.length > 1 && ids[0] === ids[ids.length - 1]) {
            ids.pop();
            pts.pop();
        }
        if (ids.length < 3) return null;

        // 统一外环为顺时针 (signedArea > 0)、内环孔洞为逆时针 (signedArea < 0)，
        // 保证共享弧段两侧相邻省必然呈严格正/反向配对
        const area = signedRingArea(pts);
        if (Math.abs(area) < 1e-10) return null;
        if ((wantClockwise && area < 0) || (!wantClockwise && area > 0)) {
            pts.reverse();
            ids.reverse();
        }

        // 记录局部重复访问点（自触碰颈部），避免被错误简化掉
        const seen = new Set();
        const selfPins = [];
        for (let i = 0; i < ids.length; i += 1) {
            const id = ids[i];
            if (seen.has(id)) selfPins.push(id);
            else seen.add(id);
            addUndirectedEdge(id, ids[(i + 1) % ids.length]);
        }

        const stats = ringBoundsArea(pts);
        return { pts, ids, selfPins, spanSq: stats.spanSq };
    };

    // 1. 投影并收集全图全部多边形外环与内孔
    const selfPinSet = new Set();
    defs.forEach((def) => {
        const feature = featuresById?.[def.id] || null;
        const geom = feature?.geometry;
        const rawPolys = [];
        if (geom?.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
            rawPolys.push(geom.coordinates);
        } else if (geom?.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
            geom.coordinates.forEach((poly) => {
                if (Array.isArray(poly?.[0])) rawPolys.push(poly);
            });
        }

        const parts = [];
        let bestPart = null;
        let bestSpan = -1;
        rawPolys.forEach((polyCoords) => {
            const outer = projectAndQuantizeRing(polyCoords[0], true);
            if (!outer) return;
            outer.selfPins.forEach((id) => selfPinSet.add(id));
            const holes = [];
            for (let h = 1; h < polyCoords.length; h += 1) {
                const hole = projectAndQuantizeRing(polyCoords[h], false);
                if (hole && hole.spanSq >= minSpanSq * 0.35) {
                    hole.selfPins.forEach((id) => selfPinSet.add(id));
                    holes.push(hole);
                }
            }
            const part = { outer, holes };
            if (outer.spanSq > bestSpan) {
                bestSpan = outer.spanSq;
                bestPart = part;
            }
            if (outer.spanSq >= minSpanSq) {
                parts.push(part);
            }
        });
        if (parts.length === 0 && bestPart) {
            parts.push(bestPart);
        }
        regionRawParts.set(def.id, { def, parts, hadRawGeom: rawPolys.length > 0 });
    });

    // 2. 判定拓扑节点（度数 != 2 的三省交界点、海岸分叉点与自触碰点）
    const junctions = new Set(selfPinSet);
    neighborsByPt.forEach((set, ptId) => {
        if (set.size !== 2) {
            junctions.add(ptId);
        }
    });

    // 3. 将每个环按拓扑节点切分为规范无向弧段，并建立共享关系索引
    const arcBuckets = new Map();
    const uniqueArcs = [];

    const internCanonicalArc = (chainIds, chainPts, regionId, isOuter) => {
        const dir = compareChainForwardVsReverse(chainIds);
        const reversed = dir < 0;
        const canonIds = reversed ? [...chainIds].reverse() : chainIds;
        const canonPts = reversed ? [...chainPts].reverse() : chainPts;
        const n = canonIds.length;
        const h = hashIdChain(canonIds);
        const bucketKey = `${canonIds[0]}_${canonIds[n - 1]}_${n}_${h}`;

        let bucket = arcBuckets.get(bucketKey);
        if (!bucket) {
            bucket = [];
            arcBuckets.set(bucketKey, bucket);
        }

        let matchedArc = null;
        for (let b = 0; b < bucket.length; b += 1) {
            const candidate = uniqueArcs[bucket[b]];
            if (candidate.ids.length !== n) continue;
            let same = true;
            for (let k = 0; k < n; k += 1) {
                if (candidate.ids[k] !== canonIds[k]) {
                    same = false;
                    break;
                }
            }
            if (same) {
                matchedArc = candidate;
                break;
            }
        }

        if (!matchedArc) {
            const arcIdx = uniqueArcs.length;
            matchedArc = {
                arcIdx,
                ids: canonIds,
                pts: canonPts,
                simplified: null,
                forwardRegionId: null,
                reverseRegionId: null,
                owners: [],
            };
            uniqueArcs.push(matchedArc);
            bucket.push(arcIdx);
        }

        // 顺时针外环中：正向遍历者位于弧段左侧（-v），反向遍历者位于弧段右侧（+v）
        if (!reversed) {
            if (!matchedArc.forwardRegionId) matchedArc.forwardRegionId = regionId;
        } else if (!matchedArc.reverseRegionId) {
            matchedArc.reverseRegionId = regionId;
        }
        matchedArc.owners.push({ regionId, reversed, isOuter });
        return { arcIdx: matchedArc.arcIdx, reversed };
    };

    const splitRingIntoArcRefs = (ring, regionId, isOuter) => {
        const { ids, pts } = ring;
        const n = ids.length;
        const jIndices = [];
        for (let i = 0; i < n; i += 1) {
            if (junctions.has(ids[i])) jIndices.push(i);
        }
        // 独立海岛/孤环：固定选取最左与最右极值点作为对称锚点，保证闭合曲线不变形
        if (jIndices.length === 0) {
            let minIdx = 0;
            let maxIdx = 0;
            for (let i = 1; i < n; i += 1) {
                if (ids[i] < ids[minIdx]) minIdx = i;
                if (ids[i] > ids[maxIdx]) maxIdx = i;
            }
            if (minIdx !== maxIdx) {
                jIndices.push(Math.min(minIdx, maxIdx), Math.max(minIdx, maxIdx));
            } else {
                jIndices.push(0);
            }
        }

        const refs = [];
        const startIdx = jIndices[0];
        let curIds = [ids[startIdx]];
        let curPts = [pts[startIdx]];
        const jSet = new Set(jIndices);
        for (let step = 1; step <= n; step += 1) {
            const idx = (startIdx + step) % n;
            curIds.push(ids[idx]);
            curPts.push(pts[idx]);
            if (step === n || jSet.has(idx)) {
                refs.push(internCanonicalArc(curIds, curPts, regionId, isOuter));
                curIds = [ids[idx]];
                curPts = [pts[idx]];
            }
        }
        return refs;
    };

    const regionArcParts = new Map();
    regionRawParts.forEach(({ parts, hadRawGeom }, regionId) => {
        const arcParts = parts.map((part) => ({
            outerRefs: splitRingIntoArcRefs(part.outer, regionId, true),
            holeRefs: part.holes.map((h) => splitRingIntoArcRefs(h, regionId, false)),
        }));
        regionArcParts.set(regionId, { arcParts, hadRawGeom });
    });

    // 4. 对每条唯一规范弧段仅执行一次 Douglas-Peucker 简化（双侧相邻省严丝合缝共用完全相同顶点！）
    for (let i = 0; i < uniqueArcs.length; i += 1) {
        const arc = uniqueArcs[i];
        arc.simplified = simplifyArcDouglasPeucker(arc.pts, dpEpsSq);
    }

    const rebuildRingFromArcRefs = (refs) => {
        const out = [];
        for (let r = 0; r < refs.length; r += 1) {
            const { arcIdx, reversed } = refs[r];
            const pts = uniqueArcs[arcIdx].simplified;
            if (!pts || pts.length < 2) continue;
            if (!reversed) {
                const start = out.length === 0 ? 0 : 1;
                for (let k = start; k < pts.length; k += 1) {
                    out.push(pts[k]);
                }
            } else {
                const start = out.length === 0 ? pts.length - 1 : pts.length - 2;
                for (let k = start; k >= 0; k -= 1) {
                    out.push(pts[k]);
                }
            }
        }
        if (out.length > 2) {
            const f = out[0];
            const l = out[out.length - 1];
            if (f[0] === l[0] && f[1] === l[1]) {
                out.pop();
            }
        }
        return out.length >= 3 ? out : null;
    };

    // 5. 提取共享内陆省/国界矢量弧段与海岸/外缘弧段（彻底杜绝重复描边与静态战线栅格锯齿！）
    const sharedBorderArcs = [];
    const coastBorderArcs = [];
    const coastalRegionIds = new Set();
    const countryByRegionId = new Map(defs.map((d) => [d.id, d.countryName || '']));

    for (let i = 0; i < uniqueArcs.length; i += 1) {
        const arc = uniqueArcs[i];
        const pts = arc.simplified;
        if (!pts || pts.length < 2) continue;
        const leftId = arc.forwardRegionId;
        const rightId = arc.reverseRegionId;
        if (leftId && rightId && leftId !== rightId) {
            sharedBorderArcs.push({
                leftId,
                rightId,
                sameCountry: Boolean(countryByRegionId.get(leftId) && countryByRegionId.get(leftId) === countryByRegionId.get(rightId)),
                points: pts,
            });
        } else {
            const singleId = leftId || rightId || arc.owners[0]?.regionId || null;
            if (singleId) {
                coastalRegionIds.add(singleId);
                coastBorderArcs.push({
                    regionId: singleId,
                    points: pts,
                });
            }
        }
    }

    // 6. 重组各战区多边形、孔洞及外接包围盒
    const geometryByRegionId = new Map();
    defs.forEach((def) => {
        const [rawX, rawY] = projection.project(def.longitude, def.latitude);
        const rec = regionArcParts.get(def.id);
        const polygons = [];
        const polygonParts = [];

        if (rec && rec.arcParts.length > 0) {
            rec.arcParts.forEach((ap) => {
                const outer = rebuildRingFromArcRefs(ap.outerRefs);
                if (!outer) return;
                const holes = ap.holeRefs.map((hr) => rebuildRingFromArcRefs(hr)).filter(Boolean);
                polygons.push(outer);
                polygonParts.push({ outer, holes });
            });
        }

        const isOutOfFrame = Boolean(
            projection.isCountryScope
            && polygons.length === 0
            && (rawX < -0.05 || rawX > 1.05 || rawY < -0.05 || rawY > 1.05),
        );
        const planeX = isOutOfFrame ? Number(rawX.toFixed(4)) : Number(clamp(rawX, 0.02, 0.98).toFixed(4));
        const planeY = isOutOfFrame ? Number(rawY.toFixed(4)) : Number(clamp(rawY, 0.03, 0.97).toFixed(4));

        if (!isOutOfFrame && polygons.length === 0 && !rec?.hadRawGeom) {
            // 仅当完全没有 GeoJSON 几何数据时（如单测 Mock Catalog）回退紧凑素板多边形
            const sides = 8;
            const r = clamp(fallbackRadius, 0.005, 0.07);
            const fallback = [];
            for (let s = 0; s < sides; s += 1) {
                const ang = (s / sides) * Math.PI * 2 + Math.PI / 8;
                fallback.push([
                    Number((planeX + Math.cos(ang) * r * 0.92).toFixed(4)),
                    Number((planeY + Math.sin(ang) * r * 1.12).toFixed(4)),
                ]);
            }
            polygons.push(fallback);
            polygonParts.push({ outer: fallback, holes: [] });
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        polygons.forEach((ring) => {
            ring.forEach(([x, y]) => {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
            });
        });
        if (!Number.isFinite(minX)) {
            minX = planeX - 0.01;
            maxX = planeX + 0.01;
            minY = planeY - 0.01;
            maxY = planeY + 0.01;
        }

        geometryByRegionId.set(def.id, {
            planeX,
            planeY,
            polygon: polygons[0],
            polygons,
            polygonParts,
            bbox: [minX, minY, maxX, maxY],
            isCoast: coastalRegionIds.has(def.id) || polygons.length === 0,
            isOutOfFrame,
        });
    });

    return {
        geometryByRegionId,
        sharedBorderArcs,
        coastBorderArcs,
    };
}

function buildGeoBordersAndRails(regionsById, adjacencyById, isCountryScope) {
    const borders = [];
    const seenPairs = new Set();

    Object.entries(adjacencyById).forEach(([leftId, neighbors]) => {
        const leftR = regionsById[leftId];
        if (!leftR) return;
        (neighbors || []).forEach((rightId) => {
            const rightR = regionsById[rightId];
            if (!rightR || leftId === rightId) return;
            const pairKey = leftId < rightId ? `${leftId}|${rightId}` : `${rightId}|${leftId}`;
            if (seenPairs.has(pairKey)) return;
            seenPairs.add(pairKey);

            // 使用两省质心连线的中垂线作为轻量化前线/阻击齿符号锚线
            const mx = (leftR.planeX + rightR.planeX) * 0.5;
            const my = (leftR.planeY + rightR.planeY) * 0.5;
            const dx = rightR.planeX - leftR.planeX;
            const dy = rightR.planeY - leftR.planeY;
            const len = Math.hypot(dx, dy) || 1;
            const halfSeg = Math.min(0.032, Math.max(0.008, len * 0.42));
            const nx = (-dy / len) * halfSeg;
            const ny = (dx / len) * halfSeg;

            borders.push({
                leftId,
                rightId,
                pairKey,
                a: [Number((mx - nx).toFixed(4)), Number((my - ny).toFixed(4))],
                b: [Number((mx + nx).toFixed(4)), Number((my + ny).toFixed(4))],
                sameCountry: Boolean(leftR.countryName && leftR.countryName === rightR.countryName),
                isRiver: false,
                isRail: false,
            });
        });
    });

    // 为重要城市/节点构建轻量级铁路干线骨架（仅连接同一连续陆地连通分量，绝不跨洋飞线）
    const rails = [];
    const componentById = new Map();
    let compIdx = 0;
    Object.keys(regionsById).forEach((seedId) => {
        if (componentById.has(seedId)) return;
        compIdx += 1;
        const queue = [seedId];
        componentById.set(seedId, compIdx);
        while (queue.length > 0) {
            const cur = queue.shift();
            (adjacencyById[cur] || []).forEach((nbId) => {
                if (regionsById[nbId] && !componentById.has(nbId)) {
                    componentById.set(nbId, compIdx);
                    queue.push(nbId);
                }
            });
        }
    });

    const hubIds = Object.values(regionsById)
        .filter((r) => r.hubTier >= 2)
        .sort((a, b) => (b.basePopulation || 0) - (a.basePopulation || 0))
        .slice(0, isCountryScope ? 18 : 34);

    if (hubIds.length >= 2) {
        const visited = new Set([hubIds[0].id]);
        const maxDist = isCountryScope ? 0.48 : 0.14;
        const railPairs = new Set();

        while (visited.size < hubIds.length) {
            let bestPair = null;
            let bestD = Infinity;
            hubIds.forEach((a) => {
                if (!visited.has(a.id)) return;
                const compA = componentById.get(a.id);
                hubIds.forEach((b) => {
                    if (visited.has(b.id) || componentById.get(b.id) !== compA) return;
                    const d = Math.hypot(a.planeX - b.planeX, a.planeY - b.planeY);
                    if (d < maxDist && d < bestD) {
                        bestD = d;
                        bestPair = [a, b];
                    }
                });
            });
            if (!bestPair) {
                const nextUnvisited = hubIds.find((h) => !visited.has(h.id));
                if (!nextUnvisited) break;
                visited.add(nextUnvisited.id);
                continue;
            }
            const [from, to] = bestPair;
            visited.add(to.id);
            const pairKey = from.id < to.id ? `${from.id}|${to.id}` : `${to.id}|${from.id}`;
            if (!railPairs.has(pairKey)) {
                railPairs.add(pairKey);
                from.hasRail = true;
                to.hasRail = true;
                rails.push({ fromId: from.id, toId: to.id, pairKey });
            }
        }
    }

    return { borders, rails };
}

export function buildGeoCampaignMap(catalog, {
    mapScope = 'WORLD',
    territoryIds = null,
    countryName = '',
} = {}) {
    if (!catalog?.definitionsById) return null;

    // 优先命中离线预采样六角格地球图集（<8ms 直接水合，免下载/解析 40MB 原始 GeoJSON）
    const preSampled = resolvePreSampledEarthHexMap(catalog, {
        mapScope,
        territoryIds,
        countryName,
    });
    if (preSampled) {
        return preSampled;
    }

    const isCountryScope = mapScope === 'COUNTRY';
    const rawIds = Array.isArray(territoryIds) && territoryIds.length > 0
        ? territoryIds.filter((id) => catalog.definitionsById[id])
        : (isCountryScope && countryName
            ? (catalog.allTerritoryIds || []).filter((id) => catalog.definitionsById[id]?.countryName === countryName)
            : (catalog.allTerritoryIds || Object.keys(catalog.definitionsById)));

    if (rawIds.length === 0) return null;

    const defs = rawIds.map((id) => catalog.definitionsById[id]).filter(Boolean);
    const clusterDefs = selectPrimaryClusterDefs(defs, isCountryScope);
    const projection = buildProjectionTransform(clusterDefs, isCountryScope, catalog.featuresById || null);
    const includedSet = new Set(rawIds);

    const regionsById = {};
    const adjacencyById = {};
    const fallbackRadius = 0.24 / Math.sqrt(Math.max(4, rawIds.length));

    // 全球视图下每个国家仅推举 1-2 个最高人口枢纽为 Tier 3 首府圆圈，防止西欧密集小省叠加圆环
    const worldMajorIds = new Set();
    if (!isCountryScope) {
        const byCountry = new Map();
        defs.forEach((d) => {
            const cname = d.countryName || d.id;
            if (!byCountry.has(cname)) byCountry.set(cname, []);
            byCountry.get(cname).push(d);
        });
        byCountry.forEach((list) => {
            list.sort((a, b) => (b.serverNodeLevel || 0) - (a.serverNodeLevel || 0) || (b.basePopulation || 0) - (a.basePopulation || 0));
            list.slice(0, list.length >= 20 ? 2 : 1).forEach((d) => worldMajorIds.add(d.id));
        });
    }

    // 拓扑保真共享弧段批量构建全部战区多边形、孔洞及矢量边界弧段
    const {
        geometryByRegionId,
        sharedBorderArcs,
        coastBorderArcs,
    } = buildWatertightGeoPolygons(defs, catalog.featuresById || {}, projection, fallbackRadius);

    defs.forEach((def) => {
        const geomInfo = geometryByRegionId.get(def.id);
        const planeX = geomInfo.planeX;
        const planeY = geomInfo.planeY;
        const { polygon, polygons, polygonParts, bbox, isCoast, isOutOfFrame } = geomInfo;

        const neighbors = (catalog.adjacencyById?.[def.id] || []).filter((nb) => includedSet.has(nb));
        adjacencyById[def.id] = neighbors;

        const hubTier = isCountryScope
            ? ((def.serverNodeLevel || 0) >= 2 || (def.economicTier || 0) >= 2
                ? 3
                : ((def.economicTier || 0) >= 1 || (def.basePopulation || 0) >= 4500000 ? 2 : 1))
            : (worldMajorIds.has(def.id) ? 3 : ((def.economicTier || 0) >= 2 ? 2 : 1));
        const shortName = def.regionName || def.name || def.id;

        regionsById[def.id] = {
            id: def.id,
            name: shortName,
            enName: shortName,
            fullName: def.name || def.id,
            countryName: def.countryName || countryName || 'World',
            terrain: def.terrain || 'PLAINS',
            latitude: def.latitude ?? 0,
            longitude: def.longitude ?? 0,
            area: def.area ?? 0.01,
            planeX,
            planeY,
            polygon,
            polygons,
            polygonParts,
            bbox,
            isCoast,
            isOutOfFrame: Boolean(isOutOfFrame),
            hubTier,
            hasRail: false,
            serverNodeLevel: def.serverNodeLevel ?? 0,
            economicTier: def.economicTier ?? 1,
            basePopulation: def.basePopulation ?? 500000,
            moneyYield: def.moneyYield ?? 50,
            climateBand: def.climateBand || 'TEMPERATE',
        };
    });

    const { borders, rails: rawRails } = buildGeoBordersAndRails(regionsById, adjacencyById, isCountryScope);
    const rawRailPairKeys = rawRails.map((r) => r.pairKey);
    const hexSampling = sampleGeoRegionsToHexTiles({
        regionsById,
        regionIds: rawIds,
        railPairKeys: rawRailPairKeys,
        isCountryScope,
    });

    const hexRailData = hexSampling
        ? buildHexRailCorridors({
            regionsById,
            tilesById: hexSampling.tilesById,
            tileAdjacencyById: hexSampling.tileAdjacencyById,
            rails: rawRails,
            maxRailHops: isCountryScope ? 28 : 24,
        })
        : { rails: rawRails, railPairKeys: rawRailPairKeys, railTileEdgeKeys: [], railTileIds: [] };
    if (hexSampling && hexRailData.railTileEdgeKeys.length > 0) {
        const edgeSet = new Set(hexRailData.railTileEdgeKeys);
        hexSampling.tileBorders.forEach((tb) => {
            tb.isRail = edgeSet.has(tb.pairKey);
        });
    }

    return {
        version: 2,
        sourceType: isCountryScope ? 'geo_country' : 'geo_world',
        tileShape: hexSampling ? 'hex' : null,
        hexGrid: hexSampling?.hexGrid ?? null,
        tileCount: hexSampling?.tileCount ?? 0,
        tileIds: hexSampling?.tileIds ?? [],
        tilesById: hexSampling?.tilesById ?? null,
        tileAdjacencyById: hexSampling?.tileAdjacencyById ?? null,
        tileBorders: hexSampling?.tileBorders ?? [],
        usePolygonOutlines: true,
        watertightTopology: true,
        seed: isCountryScope
            ? `GEO_COUNTRY_${(countryName || defs[0]?.countryName || 'THEATER').toUpperCase().replace(/\s+/g, '_')}`
            : 'GEO_WORLD_EARTH',
        archetype: isCountryScope ? (countryName || defs[0]?.countryName || 'country') : 'world_earth',
        regionCount: rawIds.length,
        bounds: { width: 1, height: 1 },
        regionIds: rawIds,
        regionsById,
        adjacencyById,
        borders,
        sharedBorderArcs,
        coastBorderArcs,
        rivers: [],
        riverBorders: [],
        riverEdgeKeys: [],
        rails: hexRailData.rails,
        railPairKeys: hexRailData.railPairKeys,
        railTileEdgeKeys: hexRailData.railTileEdgeKeys,
        railTileIds: hexRailData.railTileIds,
        seaLanes: [],
    };
}
