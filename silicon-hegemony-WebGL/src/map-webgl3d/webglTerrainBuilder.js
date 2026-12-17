/**
 * @file webglTerrainBuilder.js
 * @description 使用 earcut 将全部战区多边形批量合并构造成 3D 浮雕桌面网格、挤出垂直地形侧裙、
 *              界线描边、桌面海底盘与水系/铁路三维走廊。
 */

import * as THREE from 'three';
import earcut from 'earcut';
import { smoothRiverPointsChaikin } from './webglContinuousTerrainBuilder.js';
import {
    LAND_SEAM_BASE_Y,
    SANDTABLE_DEPTH,
    SANDTABLE_WIDTH,
    SEA_LEVEL_Y,
    getTerrainElevation,
    parseHexRgb255,
    planeToWorld,
} from './webglSandtableLayout.js';

const TERRAIN_KIND_CODE = Object.freeze({
    PLAINS: 0,
    FOREST: 1,
    MOUNTAINS: 2,
    DESERT: 3,
    SWAMP: 4,
    URBAN: 5,
});

const VERTEX_SNAP_SCALE = 1e5;

export function makePlaneVertexKey(x, y) {
    return `${Math.round(x * VERTEX_SNAP_SCALE)},${Math.round(y * VERTEX_SNAP_SCALE)}`;
}

function makeUndirectedEdgeKey(ka, kb) {
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function computeSignedRingArea(ring) {
    let area = 0;
    for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        area += a[0] * b[1] - b[0] * a[1];
    }
    return area * 0.5;
}

/**
 * 判断外环是否以 (cx, cy) 为严格星形核：
 * 若成立，向 (cx, cy) 等比收缩得到的内环必然严格位于外环内部且永不自交。
 */
function isStrictlyStarShapedAround(ring, cx, cy, minRad) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    const area = computeSignedRingArea(ring);
    if (Math.abs(area) < 1e-9) return false;
    const sign = area > 0 ? 1 : -1;
    const minCrossEps = Math.max(1e-9, minRad * minRad * 0.002);
    for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const cross = (a[0] - cx) * (b[1] - cy) - (a[1] - cy) * (b[0] - cx);
        if (cross * sign <= minCrossEps) return false;
    }
    return true;
}

export function extractVectorSharedBorders(campaignMap) {
    if (Array.isArray(campaignMap?.sharedBorderArcs) && campaignMap.sharedBorderArcs.length > 0) {
        return {
            sharedBorderArcs: campaignMap.sharedBorderArcs,
            coastBorderArcs: Array.isArray(campaignMap.coastBorderArcs) ? campaignMap.coastBorderArcs : [],
            hasVectorBorders: true,
        };
    }

    const rawBorders = Array.isArray(campaignMap?.borders) ? campaignMap.borders : [];
    if (rawBorders.length === 0) {
        return { sharedBorderArcs: [], coastBorderArcs: [], hasVectorBorders: false };
    }

    const regionsById = campaignMap?.regionsById || {};
    const byPair = new Map();
    rawBorders.forEach((b) => {
        const leftId = b?.leftId;
        const rightId = b?.rightId;
        if (!leftId || !rightId || leftId === rightId) return;
        const pts = Array.isArray(b.points) && b.points.length >= 2
            ? b.points
            : (Array.isArray(b.a) && Array.isArray(b.b) ? [b.a, b.b] : null);
        if (!pts || pts.length < 2) return;

        const lo = leftId < rightId ? leftId : rightId;
        const hi = leftId < rightId ? rightId : leftId;
        const pairKey = `${lo}|${hi}`;
        const rL = regionsById[lo];
        const rR = regionsById[hi];
        let orientedPts = pts;
        if (rL && rR && Number.isFinite(rL.planeX) && Number.isFinite(rR.planeX)) {
            const pFirst = pts[0];
            const pLast = pts[pts.length - 1];
            const dotRight = (rR.planeX - rL.planeX) * (pLast[1] - pFirst[1]) - (rR.planeY - rL.planeY) * (pLast[0] - pFirst[0]);
            if (dotRight < 0) orientedPts = [...pts].reverse();
        } else if (leftId !== lo) {
            orientedPts = [...pts].reverse();
        }
        const sameCountry = !!(rL?.countryId && rR?.countryId && rL.countryId === rR.countryId);

        if (!byPair.has(pairKey)) {
            byPair.set(pairKey, { leftId: lo, rightId: hi, sameCountry, segments: [] });
        }
        byPair.get(pairKey).segments.push(orientedPts);
    });

    const sharedBorderArcs = [];
    byPair.forEach(({ leftId, rightId, sameCountry, segments }) => {
        const chained = chainPolylineSegments(segments);
        chained.forEach((points) => {
            sharedBorderArcs.push({ leftId, rightId, sameCountry, points });
        });
    });

    return {
        sharedBorderArcs,
        coastBorderArcs: [],
        hasVectorBorders: sharedBorderArcs.length > 0,
    };
}

function chainPolylineSegments(segments) {
    if (!Array.isArray(segments) || segments.length === 0) return [];
    const remaining = segments.map((pts) => pts.map((p) => [p[0], p[1]]));
    const chains = [];
    while (remaining.length > 0) {
        const cur = remaining.pop();
        let extended = true;
        while (extended) {
            extended = false;
            const headKey = makePlaneVertexKey(cur[0][0], cur[0][1]);
            const tailKey = makePlaneVertexKey(cur[cur.length - 1][0], cur[cur.length - 1][1]);
            for (let i = remaining.length - 1; i >= 0; i -= 1) {
                const seg = remaining[i];
                const sHeadKey = makePlaneVertexKey(seg[0][0], seg[0][1]);
                const sTailKey = makePlaneVertexKey(seg[seg.length - 1][0], seg[seg.length - 1][1]);
                if (sHeadKey === tailKey) {
                    cur.push(...seg.slice(1));
                    remaining.splice(i, 1);
                    extended = true;
                    break;
                }
                if (sTailKey === headKey) {
                    cur.unshift(...seg.slice(0, -1));
                    remaining.splice(i, 1);
                    extended = true;
                    break;
                }
            }
        }
        chains.push(cur);
    }
    return chains;
}

function resolveRegionRadius(rings, cx, cy) {
    // 使用主多边形的 54 分位径向距离，避免海岸飞地或细长边角拉大归一化半径，
    // 确保交火初期 (ratio = 5%~15%) 战线侵蚀切片即可精准落入邻接边境带。
    const primary = Array.isArray(rings) && rings.length > 0 ? rings[0] : null;
    if (!Array.isArray(primary) || primary.length === 0) return 0.015;
    const dists = [];
    for (let i = 0; i < primary.length; i += 1) {
        dists.push(Math.hypot(primary[i][0] - cx, primary[i][1] - cy));
    }
    dists.sort((a, b) => a - b);
    const sample = dists[Math.floor(dists.length * 0.54)] ?? 0.015;
    return Math.max(0.012, sample);
}

function buildRegionParts(region) {
    if (Array.isArray(region.polygonParts) && region.polygonParts.length > 0) {
        return region.polygonParts;
    }
    const rawPolys = Array.isArray(region.polygons) && region.polygons.length > 0
        ? region.polygons
        : (Array.isArray(region.polygon) ? [region.polygon] : []);
    return rawPolys.map((outer) => ({ outer, holes: [] }));
}

export function buildSandtableWorldGeometry(campaignMap) {
    const regions = Object.values(campaignMap?.regionsById || {});
    const isDenseWorld = regions.length > 260;
    const regionIds = regions.map((r) => r.id);
    const regionElevById = {};
    const partsByRegion = new Array(regions.length);

    const extracted = extractVectorSharedBorders(campaignMap);
    const sharedBorderArcs = extracted.sharedBorderArcs;
    const coastBorderArcs = extracted.coastBorderArcs;
    const hasVectorBorders = extracted.hasVectorBorders;

    // 第一遍：收集全部多边形顶点的邻接战区集合与无向边计数，建立全图统一焊缝高程表
    const vertexRegionIds = new Map();
    const edgeCountMap = new Map();
    const registerVertexRegion = (x, y, rid) => {
        const k = makePlaneVertexKey(x, y);
        let set = vertexRegionIds.get(k);
        if (!set) {
            set = new Set();
            vertexRegionIds.set(k, set);
        }
        set.add(rid);
        return k;
    };

    regions.forEach((region, rIdx) => {
        const parts = buildRegionParts(region);
        partsByRegion[rIdx] = parts;
        regionElevById[region.id] = getTerrainElevation(region, { isDenseWorld });

        const regionEdgeSeen = new Set();
        parts.forEach((part) => {
            const rings = [part.outer, ...(Array.isArray(part.holes) ? part.holes : [])];
            rings.forEach((ring) => {
                if (!Array.isArray(ring) || ring.length < 3) return;
                for (let i = 0; i < ring.length; i += 1) {
                    const a = ring[i];
                    const b = ring[(i + 1) % ring.length];
                    const ka = registerVertexRegion(a[0], a[1], region.id);
                    const kb = registerVertexRegion(b[0], b[1], region.id);
                    if (ka === kb) continue;
                    const ek = makeUndirectedEdgeKey(ka, kb);
                    if (!regionEdgeSeen.has(ek)) {
                        regionEdgeSeen.add(ek);
                        edgeCountMap.set(ek, (edgeCountMap.get(ek) || 0) + 1);
                    }
                }
            });
        });
    });

    sharedBorderArcs.forEach((arc) => {
        const pts = arc?.points;
        if (!Array.isArray(pts)) return;
        for (let i = 0; i < pts.length; i += 1) {
            if (arc.leftId) registerVertexRegion(pts[i][0], pts[i][1], arc.leftId);
            if (arc.rightId) registerVertexRegion(pts[i][0], pts[i][1], arc.rightId);
        }
    });

    const vertexElevMap = new Map();
    vertexRegionIds.forEach((rSet, vKey) => {
        if (rSet.size <= 1) {
            const [onlyId] = rSet;
            vertexElevMap.set(vKey, regionElevById[onlyId] ?? LAND_SEAM_BASE_Y);
            return;
        }
        let sum = 0;
        let count = 0;
        rSet.forEach((rid) => {
            if (Number.isFinite(regionElevById[rid])) {
                sum += regionElevById[rid];
                count += 1;
            }
        });
        const avg = count > 0 ? sum / count : LAND_SEAM_BASE_Y;
        vertexElevMap.set(vKey, avg * 0.58 + LAND_SEAM_BASE_Y * 0.42);
    });

    const positions = [];
    const normals = [];
    const regionIndices = [];
    const planePositions = [];
    const centerPlanes = [];
    const regionRadii = [];
    const terrainKinds = [];
    const edgeDists = [];
    const topVertKeys = [];
    const normalAccum = new Map();

    const borderPos = [];
    const coastBorderPos = [];
    const emittedBorderKeys = new Set();

    const pushVertex = (wx, wy, wz, nx, ny, nz, rIdx, px, py, cx, cy, rRad, tKind, eDist, normKey = null) => {
        positions.push(wx, wy, wz);
        normals.push(nx, ny, nz);
        regionIndices.push(rIdx);
        planePositions.push(px, py);
        centerPlanes.push(cx, cy);
        regionRadii.push(rRad);
        terrainKinds.push(tKind);
        edgeDists.push(eDist);
        topVertKeys.push(normKey);
    };

    const addNormalWeight = (key, nx, ny, nz) => {
        if (!key) return;
        let acc = normalAccum.get(key);
        if (!acc) {
            acc = [0, 0, 0];
            normalAccum.set(key, acc);
        }
        acc[0] += nx;
        acc[1] += ny;
        acc[2] += nz;
    };

    const pushTopTriangle = (a, b, c, rIdx, cx, cy, rRad, tKind) => {
        const [ax, ay, az] = planeToWorld(a.px, a.py, a.wy);
        const [bx, by, bz] = planeToWorld(b.px, b.py, b.wy);
        const [cxW, cyW, czW] = planeToWorld(c.px, c.py, c.wy);

        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cxW - ax;
        const vy = cyW - ay;
        const vz = czW - az;

        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;

        let v1 = b;
        let v2 = c;
        let p1 = [bx, by, bz];
        let p2 = [cxW, cyW, czW];
        if (ny < 0) {
            v1 = c;
            v2 = b;
            p1 = [cxW, cyW, czW];
            p2 = [bx, by, bz];
            nx = -nx;
            ny = -ny;
            nz = -nz;
        }

        addNormalWeight(a.normKey, nx, ny, nz);
        addNormalWeight(v1.normKey, nx, ny, nz);
        addNormalWeight(v2.normKey, nx, ny, nz);

        pushVertex(ax, ay, az, 0, 1, 0, rIdx, a.px, a.py, cx, cy, rRad, tKind, a.eDist, a.normKey);
        pushVertex(p1[0], p1[1], p1[2], 0, 1, 0, rIdx, v1.px, v1.py, cx, cy, rRad, tKind, v1.eDist, v1.normKey);
        pushVertex(p2[0], p2[1], p2[2], 0, 1, 0, rIdx, v2.px, v2.py, cx, cy, rRad, tKind, v2.eDist, v2.normKey);
    };

    const pushCoastalSkirt = (ring, cx, cy, rIdx, rRad, tKind, regionIsCoast, regionElev, emitEdges) => {
        const skirtBottom = SEA_LEVEL_Y - 0.04;
        for (let i = 0; i < ring.length; i += 1) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            const ka = makePlaneVertexKey(a[0], a[1]);
            const kb = makePlaneVertexKey(b[0], b[1]);
            if (ka === kb) continue;
            const ek = makeUndirectedEdgeKey(ka, kb);
            const eCount = edgeCountMap.get(ek) || 1;
            const eA = vertexElevMap.get(ka) ?? regionElev;
            const eB = vertexElevMap.get(kb) ?? regionElev;
            const [ax, , az] = planeToWorld(a[0], a[1], eA);
            const [bx, , bz] = planeToWorld(b[0], b[1], eB);

            // 仅外海/地图外缘 (edgeCount <= 1) 生成垂直悬崖侧裙，彻底消除内陆省界灰墙缝隙
            if (eCount <= 1) {
                const edgeDx = bx - ax;
                const edgeDz = bz - az;
                const edgeLen = Math.hypot(edgeDx, edgeDz);
                if (edgeLen > 1e-4) {
                    let nx = edgeDz / edgeLen;
                    let nz = -edgeDx / edgeLen;
                    const [ccx, , ccz] = planeToWorld(cx, cy, regionElev);
                    if ((ax - ccx) * nx + (az - ccz) * nz < 0) {
                        nx = -nx;
                        nz = -nz;
                    }

                    pushVertex(ax, eA, az, nx, 0, nz, rIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                    pushVertex(ax, skirtBottom, az, nx, 0, nz, rIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                    pushVertex(bx, eB, bz, nx, 0, nz, rIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);

                    pushVertex(bx, eB, bz, nx, 0, nz, rIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);
                    pushVertex(ax, skirtBottom, az, nx, 0, nz, rIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                    pushVertex(bx, skirtBottom, bz, nx, 0, nz, rIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);
                }
            }

            if (emitEdges && !emittedBorderKeys.has(ek)) {
                emittedBorderKeys.add(ek);
                const isOuterCoast = eCount <= 1 && regionIsCoast;
                const target = isOuterCoast ? coastBorderPos : borderPos;
                target.push(ax, eA + 0.032, az, bx, eB + 0.032, bz);
            } else if (eCount <= 1 && regionIsCoast && !emittedBorderKeys.has(ek)) {
                emittedBorderKeys.add(ek);
                coastBorderPos.push(ax, eA + 0.032, az, bx, eB + 0.032, bz);
            }
        }
    };

    const BEVEL_INSET_RATIO = 0.24;

    regions.forEach((region, rIdx) => {
        const parts = partsByRegion[rIdx];
        if (!Array.isArray(parts) || parts.length === 0) return;

        const elev = regionElevById[region.id];
        const cx = region.planeX;
        const cy = region.planeY;
        const rRad = resolveRegionRadius(parts.map((p) => p.outer), cx, cy);
        const tKind = TERRAIN_KIND_CODE[String(region.terrain || 'PLAINS').toUpperCase()] ?? 0;

        parts.forEach((part, pIdx) => {
            const ring = part.outer;
            if (!Array.isArray(ring) || ring.length < 3) return;
            const holes = Array.isArray(part.holes) ? part.holes : [];

            const useBevelBands = holes.length === 0 && isStrictlyStarShapedAround(ring, cx, cy, rRad);
            if (useBevelBands) {
                const outerNodes = ring.map((pt) => {
                    const vk = makePlaneVertexKey(pt[0], pt[1]);
                    return {
                        px: pt[0],
                        py: pt[1],
                        wy: vertexElevMap.get(vk) ?? elev,
                        normKey: vk,
                        eDist: 0.08,
                    };
                });
                const innerNodes = outerNodes.map((o, idx) => {
                    const ix = o.px + (cx - o.px) * BEVEL_INSET_RATIO;
                    const iy = o.py + (cy - o.py) * BEVEL_INSET_RATIO;
                    const dEdge = Math.max(0.05, Math.min(1, Math.hypot(ix - cx, iy - cy) / rRad));
                    return {
                        px: ix,
                        py: iy,
                        wy: elev,
                        normKey: `in:${rIdx}:${pIdx}:${idx}`,
                        eDist: Math.max(0.28, 1 - dEdge * 0.92),
                    };
                });

                // 1a. 外环倒角坡面带（完全缝合共享顶点，过渡至战区台面高程）
                for (let i = 0; i < outerNodes.length; i += 1) {
                    const next = (i + 1) % outerNodes.length;
                    pushTopTriangle(outerNodes[i], outerNodes[next], innerNodes[next], rIdx, cx, cy, rRad, tKind);
                    pushTopTriangle(outerNodes[i], innerNodes[next], innerNodes[i], rIdx, cx, cy, rRad, tKind);
                }

                // 1b. 内台面扇形三角片（或 earcut 细分）
                const innerFlat = [];
                for (let i = 0; i < innerNodes.length; i += 1) {
                    innerFlat.push(innerNodes[i].px, innerNodes[i].py);
                }
                const innerTris = earcut(innerFlat, null, 2);
                if (innerTris && innerTris.length >= 3) {
                    for (let t = 0; t + 2 < innerTris.length; t += 3) {
                        pushTopTriangle(
                            innerNodes[innerTris[t]],
                            innerNodes[innerTris[t + 1]],
                            innerNodes[innerTris[t + 2]],
                            rIdx,
                            cx,
                            cy,
                            rRad,
                            tKind,
                        );
                    }
                }
            } else {
                // 非星形或带孔洞岛屿/飞地：沿边界读取统一焊缝高程 + earcut 精准挖空
                const flat = [];
                const allNodes = [];
                const holeIndices = [];
                const appendRingNodes = (rPts) => {
                    for (let i = 0; i < rPts.length; i += 1) {
                        const px = rPts[i][0];
                        const py = rPts[i][1];
                        const vk = makePlaneVertexKey(px, py);
                        const dEdge = Math.max(0.05, Math.min(1, Math.hypot(px - cx, py - cy) / rRad));
                        flat.push(px, py);
                        allNodes.push({
                            px,
                            py,
                            wy: vertexElevMap.get(vk) ?? elev,
                            normKey: vk,
                            eDist: 1 - dEdge * 0.92,
                        });
                    }
                };
                appendRingNodes(ring);
                holes.forEach((holeRing) => {
                    if (!Array.isArray(holeRing) || holeRing.length < 3) return;
                    holeIndices.push(allNodes.length);
                    appendRingNodes(holeRing);
                });

                const tris = earcut(flat, holeIndices.length > 0 ? holeIndices : null, 2);
                if (!tris || tris.length < 3) return;
                for (let t = 0; t + 2 < tris.length; t += 3) {
                    pushTopTriangle(
                        allNodes[tris[t]],
                        allNodes[tris[t + 1]],
                        allNodes[tris[t + 2]],
                        rIdx,
                        cx,
                        cy,
                        rRad,
                        tKind,
                    );
                }
            }

            // 2. 外缘垂直海岸裙与非矢量路径兜底界线
            pushCoastalSkirt(ring, cx, cy, rIdx, rRad, tKind, !!region.isCoast, elev, !hasVectorBorders);
            holes.forEach((holeRing) => {
                if (Array.isArray(holeRing) && holeRing.length >= 3) {
                    pushCoastalSkirt(holeRing, cx, cy, rIdx, rRad, tKind, !!region.isCoast, elev, !hasVectorBorders);
                }
            });
        });
    });

    // 归一化顶面平滑法线，限制最小朝上分量 ny >= 0.48 避免倒角斜面误判为侧墙材质
    for (let i = 0; i < topVertKeys.length; i += 1) {
        const key = topVertKeys[i];
        if (!key) continue;
        const acc = normalAccum.get(key);
        if (!acc) continue;
        let nx = acc[0];
        let ny = acc[1];
        let nz = acc[2];
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-6) {
            nx /= len;
            ny /= len;
            nz /= len;
        } else {
            nx = 0;
            ny = 1;
            nz = 0;
        }
        if (ny < 0.48) {
            const hLen = Math.hypot(nx, nz);
            const targetH = Math.sqrt(Math.max(0, 1 - 0.48 * 0.48));
            if (hLen > 1e-6) {
                nx = (nx / hLen) * targetH;
                nz = (nz / hLen) * targetH;
                ny = 0.48;
            } else {
                nx = 0;
                ny = 1;
                nz = 0;
            }
        }
        const n3 = i * 3;
        normals[n3] = nx;
        normals[n3 + 1] = ny;
        normals[n3 + 2] = nz;
    }

    // 3. 矢量共享省界/国界与空间边高程采样栅格（供 Voronoi 与 GeoJSON 共同复用）
    const BORDER_GRID_N = 24;
    const borderBuckets = Array.from({ length: BORDER_GRID_N * BORDER_GRID_N }, () => []);
    const addSegmentToBucket = (ax, ay, eA, bx, by, eB) => {
        const seg = [ax, ay, eA, bx, by, eB];
        const minC = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(Math.min(ax, bx) * BORDER_GRID_N)));
        const maxC = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(Math.max(ax, bx) * BORDER_GRID_N)));
        const minR = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(Math.min(ay, by) * BORDER_GRID_N)));
        const maxR = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(Math.max(ay, by) * BORDER_GRID_N)));
        for (let r = minR; r <= maxR; r += 1) {
            for (let c = minC; c <= maxC; c += 1) {
                borderBuckets[r * BORDER_GRID_N + c].push(seg);
            }
        }
    };

    if (hasVectorBorders) {
        sharedBorderArcs.forEach((arc) => {
            const pts = arc?.points;
            if (!Array.isArray(pts) || pts.length < 2) return;
            const eL = regionElevById[arc.leftId] ?? LAND_SEAM_BASE_Y;
            const eR = regionElevById[arc.rightId] ?? LAND_SEAM_BASE_Y;
            const fallbackY = (eL + eR) * 0.5;
            for (let i = 0; i < pts.length - 1; i += 1) {
                const p0 = pts[i];
                const p1 = pts[i + 1];
                const k0 = makePlaneVertexKey(p0[0], p0[1]);
                const k1 = makePlaneVertexKey(p1[0], p1[1]);
                const y0 = vertexElevMap.get(k0) ?? fallbackY;
                const y1 = vertexElevMap.get(k1) ?? fallbackY;
                addSegmentToBucket(p0[0], p0[1], y0, p1[0], p1[1], y1);
                const ek = makeUndirectedEdgeKey(k0, k1);
                if (emittedBorderKeys.has(ek)) continue;
                emittedBorderKeys.add(ek);
                const [ax, , az] = planeToWorld(p0[0], p0[1], y0);
                const [bx, , bz] = planeToWorld(p1[0], p1[1], y1);
                const target = arc.sameCountry !== false || !!campaignMap?.regionsById?.[arc.leftId] ? borderPos : coastBorderPos;
                target.push(ax, y0 + 0.032, az, bx, y1 + 0.032, bz);
            }
        });
        coastBorderArcs.forEach((arc) => {
            const pts = arc?.points;
            if (!Array.isArray(pts) || pts.length < 2) return;
            const fallbackY = regionElevById[arc.regionId] ?? LAND_SEAM_BASE_Y;
            for (let i = 0; i < pts.length - 1; i += 1) {
                const p0 = pts[i];
                const p1 = pts[i + 1];
                const k0 = makePlaneVertexKey(p0[0], p0[1]);
                const k1 = makePlaneVertexKey(p1[0], p1[1]);
                const y0 = vertexElevMap.get(k0) ?? fallbackY;
                const y1 = vertexElevMap.get(k1) ?? fallbackY;
                addSegmentToBucket(p0[0], p0[1], y0, p1[0], p1[1], y1);
                const ek = makeUndirectedEdgeKey(k0, k1);
                if (emittedBorderKeys.has(ek)) continue;
                emittedBorderKeys.add(ek);
                const [ax, , az] = planeToWorld(p0[0], p0[1], y0);
                const [bx, , bz] = planeToWorld(p1[0], p1[1], y1);
                coastBorderPos.push(ax, y0 + 0.032, az, bx, y1 + 0.032, bz);
            }
        });
    }

    // 采样平面坐标对应的连续缝合边缘高程
    const sampleBorderElev = (px, py) => {
        const direct = vertexElevMap.get(makePlaneVertexKey(px, py));
        if (Number.isFinite(direct)) return direct;
        const c = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(px * BORDER_GRID_N)));
        const r = Math.max(0, Math.min(BORDER_GRID_N - 1, Math.floor(py * BORDER_GRID_N)));
        const candidates = borderBuckets[r * BORDER_GRID_N + c];
        if (candidates && candidates.length > 0) {
            let bestDist2 = 0.008 * 0.008;
            let bestElev = null;
            for (let i = 0; i < candidates.length; i += 1) {
                const [ax, ay, eA, bx, by, eB] = candidates[i];
                const dx = bx - ax;
                const dy = by - ay;
                const len2 = dx * dx + dy * dy;
                if (len2 < 1e-10) continue;
                const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
                const qx = ax + dx * t;
                const qy = ay + dy * t;
                const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
                if (d2 < bestDist2) {
                    bestDist2 = d2;
                    bestElev = eA + (eB - eA) * t;
                }
            }
            if (Number.isFinite(bestElev)) return bestElev;
        }
        return null;
    };

    const terrainGeom = new THREE.BufferGeometry();
    terrainGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    terrainGeom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    terrainGeom.setAttribute('aRegionIndex', new THREE.Float32BufferAttribute(regionIndices, 1));
    terrainGeom.setAttribute('aPlanePos', new THREE.Float32BufferAttribute(planePositions, 2));
    terrainGeom.setAttribute('aCenterPlane', new THREE.Float32BufferAttribute(centerPlanes, 2));
    terrainGeom.setAttribute('aRegionRadius', new THREE.Float32BufferAttribute(regionRadii, 1));
    terrainGeom.setAttribute('aTerrainKind', new THREE.Float32BufferAttribute(terrainKinds, 1));
    terrainGeom.setAttribute('aEdgeDist', new THREE.Float32BufferAttribute(edgeDists, 1));
    terrainGeom.computeBoundingSphere();

    const borderGeom = new THREE.BufferGeometry();
    borderGeom.setAttribute('position', new THREE.Float32BufferAttribute(borderPos, 3));

    const coastGeom = new THREE.BufferGeometry();
    coastGeom.setAttribute('position', new THREE.Float32BufferAttribute(coastBorderPos, 3));

    return {
        regionIds,
        regionElevById,
        isDenseWorld,
        terrainGeom,
        borderGeom,
        coastGeom,
        sharedBorderArcs,
        coastBorderArcs,
        sampleBorderElev,
    };
}

const SEA_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SEA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIsDarkTheme;
uniform vec3 uSeaBase;
uniform vec3 uSeaDeep;
varying vec2 vUv;
varying vec3 vWorldPos;

float waveHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float waveNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = waveHash(i);
    float b = waveHash(i + vec2(1.0, 0.0));
    float c = waveHash(i + vec2(0.0, 1.0));
    float d = waveHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float radial = clamp(length(centered * vec2(0.92, 1.04)), 0.0, 1.0);
    vec3 col = mix(uSeaBase, uSeaDeep, smoothstep(0.10, 1.02, radial));

    // 《文明 VI》温润海图海面：低眩光松石深蓝渐变 + 克制波纹 + 细淡航海经纬线
    float w1 = sin(vWorldPos.x * 0.62 + vWorldPos.z * 0.32 + uTime * 0.62);
    float w2 = cos(vWorldPos.x * 0.28 - vWorldPos.z * 0.72 - uTime * 0.44);
    float n = waveNoise(vWorldPos.xz * 0.48 + vec2(uTime * 0.06, -uTime * 0.04));
    float swell = waveNoise(vWorldPos.xz * 0.15 - vec2(uTime * 0.025, uTime * 0.018));
    col = mix(col, uSeaBase * 1.07 + vec3(0.01, 0.03, 0.04), swell * (uIsDarkTheme > 0.5 ? 0.14 : 0.16));

    float crest = smoothstep(0.64, 0.96, (w1 * w2) * 0.34 + n * 0.66);
    float glint = pow(max(0.0, sin(vWorldPos.x * 1.45 - vWorldPos.z * 0.92 + uTime * 1.15) * n), 4.0);
    vec3 crestCol = uIsDarkTheme > 0.5 ? vec3(0.24, 0.54, 0.74) : vec3(0.84, 0.93, 0.96);
    col = mix(col, crestCol, crest * (uIsDarkTheme > 0.5 ? 0.16 : 0.18));
    col += (uIsDarkTheme > 0.5 ? vec3(0.18, 0.46, 0.68) : vec3(0.98, 0.96, 0.88)) * glint * (uIsDarkTheme > 0.5 ? 0.22 : 0.16);

    // 克制海图经纬网格线
    vec2 gridCell = abs(fract(vUv * vec2(16.0, 10.0)) - 0.5);
    float gridLine = 1.0 - smoothstep(0.0, 0.012, min(gridCell.x, gridCell.y));
    col = mix(col, uIsDarkTheme > 0.5 ? vec3(0.24, 0.50, 0.70) : vec3(0.68, 0.84, 0.90), gridLine * (uIsDarkTheme > 0.5 ? 0.08 : 0.08));

    gl_FragColor = vec4(col, 1.0);
}
`;

function hexToVec3(hex) {
    const [r, g, b] = parseHexRgb255(hex);
    return new THREE.Vector3(r / 255, g / 255, b / 255);
}

export function updateSandtableSeaTheme(seaMat, theme) {
    if (!seaMat?.uniforms) return;
    const isDark = theme.key === 'dark_ops';
    seaMat.uniforms.uIsDarkTheme.value = isDark ? 1 : 0;
    seaMat.uniforms.uSeaBase.value.copy(hexToVec3(theme.seaFill));
    seaMat.uniforms.uSeaDeep.value.set(
        isDark ? 0.03 : 0.10,
        isDark ? 0.08 : 0.30,
        isDark ? 0.16 : 0.46,
    );
}

export function buildSandtableBaseProps(theme) {
    const group = new THREE.Group();
    const isDark = theme.key === 'dark_ops';

    // 1. 动态海况深度着色桌面水层
    const seaGeo = new THREE.PlaneGeometry(SANDTABLE_WIDTH + 16, SANDTABLE_DEPTH + 14);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMat = new THREE.ShaderMaterial({
        vertexShader: SEA_VERT,
        fragmentShader: SEA_FRAG,
        uniforms: {
            uTime: { value: 0 },
            uIsDarkTheme: { value: isDark ? 1 : 0 },
            uSeaBase: { value: hexToVec3(theme.seaFill) },
            uSeaDeep: {
                value: new THREE.Vector3(
                    isDark ? 0.03 : 0.10,
                    isDark ? 0.08 : 0.30,
                    isDark ? 0.16 : 0.46,
                ),
            },
        },
    });
    const seaMesh = new THREE.Mesh(seaGeo, seaMat);
    seaMesh.position.y = SEA_LEVEL_Y - 0.05;
    group.add(seaMesh);

    // 2. 沙盘桌缘质感厚底座（胡桃木参谋桌 / 暗黑战术指挥台 + 金属包边边框）
    const plinthGeo = new THREE.BoxGeometry(SANDTABLE_WIDTH + 20, 3.8, SANDTABLE_DEPTH + 18);
    const plinthMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x0b1220 : 0x3f2e21,
        roughness: 0.68,
        metalness: isDark ? 0.42 : 0.12,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = SEA_LEVEL_Y - 1.98;
    group.add(plinth);

    const trimPts = [];
    const tw = (SANDTABLE_WIDTH + 16) * 0.5;
    const td = (SANDTABLE_DEPTH + 14) * 0.5;
    const ty = SEA_LEVEL_Y + 0.02;
    trimPts.push(
        -tw, ty, -td, tw, ty, -td,
        tw, ty, -td, tw, ty, td,
        tw, ty, td, -tw, ty, td,
        -tw, ty, td, -tw, ty, -td,
    );
    const trimGeo = new THREE.BufferGeometry();
    trimGeo.setAttribute('position', new THREE.Float32BufferAttribute(trimPts, 3));
    const gridMat = new THREE.LineBasicMaterial({
        color: isDark ? 0x38bdf8 : 0xb45309,
        transparent: true,
        opacity: isDark ? 0.42 : 0.35,
    });
    group.add(new THREE.LineSegments(trimGeo, gridMat));

    return {
        group,
        seaMat,
        plinthMat,
        gridMat,
    };
}

export function buildRiversAndRailsGroup(campaignMap, regionElevById, theme, options = {}) {
    const group = new THREE.Group();
    const isDark = theme.key === 'dark_ops';
    const sampleSurfaceElev = typeof options?.sampleSurfaceElev === 'function' ? options.sampleSurfaceElev : null;

    // 河流立体宽幅蔚蓝河道丝带网格（致密细分紧贴连续高度场雕刻河谷，绝不穿山或悬浮！）
    const riverPositions = [];
    const riverIndices = [];
    let rvCursor = 0;
    (campaignMap?.rivers || []).forEach((river) => {
        if (!river.points || river.points.length < 2) return;
        const dense = [];
        const rawPts = smoothRiverPointsChaikin(river.points, 2);
        for (let i = 0; i < rawPts.length - 1; i += 1) {
            const a = rawPts[i];
            const b = rawPts[i + 1];
            const [ax, , az] = planeToWorld(a[0], a[1], 0);
            const [bx, , bz] = planeToWorld(b[0], b[1], 0);
            const segW = Math.hypot(bx - ax, bz - az);
            const steps = Math.max(1, Math.min(24, Math.ceil(segW / 0.45)));
            for (let s = 0; s < steps; s += 1) {
                const t = s / steps;
                dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        dense.push(rawPts[rawPts.length - 1]);

        const pts = dense.map((p) => {
            const sampled = sampleSurfaceElev ? sampleSurfaceElev(p[0], p[1]) : null;
            const elevY = Math.max(SEA_LEVEL_Y + 0.04, Number.isFinite(sampled) ? sampled + 0.042 : SEA_LEVEL_Y + 0.74);
            const [wx, , wz] = planeToWorld(p[0], p[1], elevY);
            return { wx, y: elevY, wz };
        });
        const startV = rvCursor;
        for (let i = 0; i < pts.length; i += 1) {
            const prev = pts[Math.max(0, i - 1)];
            const next = pts[Math.min(pts.length - 1, i + 1)];
            let tx = next.wx - prev.wx;
            let tz = next.wz - prev.wz;
            const len = Math.hypot(tx, tz) || 1;
            tx /= len;
            tz /= len;
            const nx = -tz;
            const nz = tx;
            // 上游略细、下游渐宽的自然江河三角洲视觉
            const prog = pts.length > 1 ? i / (pts.length - 1) : 0.5;
            const halfW = 0.16 + prog * 0.14;
            const c = pts[i];
            riverPositions.push(
                c.wx + nx * halfW, c.y, c.wz + nz * halfW,
                c.wx - nx * halfW, c.y, c.wz - nz * halfW,
            );
            if (i < pts.length - 1) {
                const b = startV + i * 2;
                riverIndices.push(b, b + 2, b + 1, b + 2, b + 3, b + 1);
            }
            rvCursor += 2;
        }
    });
    if (riverPositions.length > 0 && riverIndices.length > 0) {
        const rGeo = new THREE.BufferGeometry();
        rGeo.setAttribute('position', new THREE.Float32BufferAttribute(riverPositions, 3));
        rGeo.setIndex(riverIndices);
        rGeo.computeVertexNormals();
        const rMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(theme.riverStroke),
            emissive: isDark ? 0x0c4a6e : 0x1d4e6b,
            emissiveIntensity: isDark ? 0.16 : 0.05,
            roughness: 0.42,
            metalness: 0.16,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
            side: THREE.DoubleSide,
        });
        const rMesh = new THREE.Mesh(rGeo, rMat);
        rMesh.renderOrder = 2;
        group.add(rMesh);
    }

    // 仅在旧版非微地块地图绘制静态虚线铁路；动态六角格铁路网由 WebglRailFlowLayer 严格按建成轨段实时渲染！
    if (campaignMap?.tilesById && Object.keys(campaignMap.tilesById).length > 0) {
        return group;
    }

    // 铁路干线走廊（六角格模式下严格沿真实陆地六角格 tilePath 中心逐步铺设，并对共享六角格边去重，绝不跨海、切角或重叠虚线）
    const railPts = [];
    const seenHexRailEdges = new Set();
    const tileElevById = options?.tileElevById || {};
    const tilesById = campaignMap?.tilesById || null;
    const RAIL_SUBDIVS = 6;
    (campaignMap?.rails || []).forEach((link) => {
        if (tilesById && Array.isArray(link?.tilePath) && link.tilePath.length >= 2) {
            const pathTiles = link.tilePath.map((tid) => tilesById[tid]).filter(Boolean);
            if (pathTiles.length >= 2) {
                for (let k = 0; k < pathTiles.length - 1; k += 1) {
                    const a = pathTiles[k];
                    const b = pathTiles[k + 1];
                    const edgeKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
                    if (seenHexRailEdges.has(edgeKey)) continue;
                    seenHexRailEdges.add(edgeKey);
                    const yA = (tileElevById[a.id] ?? regionElevById[a.stateId] ?? LAND_SEAM_BASE_Y) + 0.054;
                    const yB = (tileElevById[b.id] ?? regionElevById[b.stateId] ?? LAND_SEAM_BASE_Y) + 0.054;
                    const midX = (a.planeX + b.planeX) * 0.5;
                    const midY = (a.planeY + b.planeY) * 0.5;
                    const sMid = sampleSurfaceElev ? sampleSurfaceElev(midX, midY) : null;
                    const yMid = Number.isFinite(sMid) ? sMid + 0.052 : (yA + yB) * 0.5;
                    const [ax, , az] = planeToWorld(a.planeX, a.planeY, yA);
                    const [mx, , mz] = planeToWorld(midX, midY, yMid);
                    const [bx, , bz] = planeToWorld(b.planeX, b.planeY, yB);
                    railPts.push(ax, yA, az, mx, yMid, mz, mx, yMid, mz, bx, yB, bz);
                }
                return;
            }
        }
        const from = campaignMap.regionsById?.[link.fromId];
        const to = campaignMap.regionsById?.[link.toId];
        if (!from || !to) return;
        const eFrom = (regionElevById[from.id] ?? LAND_SEAM_BASE_Y) + 0.054;
        const eTo = (regionElevById[to.id] ?? LAND_SEAM_BASE_Y) + 0.054;
        for (let s = 0; s < RAIL_SUBDIVS; s += 1) {
            const t0 = s / RAIL_SUBDIVS;
            const t1 = (s + 1) / RAIL_SUBDIVS;
            const p0x = from.planeX + (to.planeX - from.planeX) * t0;
            const p0y = from.planeY + (to.planeY - from.planeY) * t0;
            const p1x = from.planeX + (to.planeX - from.planeX) * t1;
            const p1y = from.planeY + (to.planeY - from.planeY) * t1;
            const s0 = sampleSurfaceElev ? sampleSurfaceElev(p0x, p0y) : null;
            const s1 = sampleSurfaceElev ? sampleSurfaceElev(p1x, p1y) : null;
            const y0 = Number.isFinite(s0) ? s0 + 0.052 : eFrom + (eTo - eFrom) * t0;
            const y1 = Number.isFinite(s1) ? s1 + 0.052 : eFrom + (eTo - eFrom) * t1;
            const [x0, , z0] = planeToWorld(p0x, p0y, y0);
            const [x1, , z1] = planeToWorld(p1x, p1y, y1);
            railPts.push(x0, y0, z0, x1, y1, z1);
        }
    });
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPts, 3));
    const railMat = new THREE.LineDashedMaterial({
        color: isDark ? 0x64748b : 0x334155,
        dashSize: 1.6,
        gapSize: 1.1,
        transparent: true,
        opacity: 0.85,
    });
    const railLines = new THREE.LineSegments(railGeo, railMat);
    railLines.computeLineDistances();
    railLines.userData.isStaticRails = true;
    group.add(railLines);

    return group;
}
