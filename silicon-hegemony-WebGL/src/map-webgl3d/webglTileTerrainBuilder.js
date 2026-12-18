/**
 * @file webglTileTerrainBuilder.js
 * @description 路线 A 双层地图 3D 地形网格构造器：
 *              直接将 280~680 块细粒度 Voronoi 战术微地块合并为 1 个 Batch BufferGeometry（1 Draw Call），
 *              实现全图焊缝高程统一、微地块内部细缝 / 行政大省省界 / 海岸线三层分明描边，
 *              并支持 O(1) GPU 纹理索引与三维射线点击精确命中到单个战术微地块。
 */

import * as THREE from 'three';
import earcut from 'earcut';
import {
    LAND_SEAM_BASE_Y,
    SEA_LEVEL_Y,
    getTerrainElevation,
    planeToWorld,
} from './webglSandtableLayout.js';
import { makePlaneVertexKey } from './webglTerrainBuilder.js';

const TERRAIN_KIND_CODE = Object.freeze({
    PLAINS: 0,
    FOREST: 1,
    MOUNTAINS: 2,
    MOUNTAIN: 2,
    DESERT: 3,
    SWAMP: 4,
    URBAN: 5,
});

function makeUndirectedEdgeKey(ka, kb) {
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function resolveTileRadius(poly, cx, cy) {
    if (!Array.isArray(poly) || poly.length < 3) return 0.015;
    let sum = 0;
    for (let i = 0; i < poly.length; i += 1) {
        sum += Math.hypot(poly[i][0] - cx, poly[i][1] - cy);
    }
    return Math.max(0.01, sum / poly.length);
}

/**
 * 构建基于细粒度战术微地块的 3D 沙盘地形几何体（兼容 WebglSandtableScene 全套管线）。
 */
export function buildTacticalTileWorldGeometry(campaignMap) {
    const tileIds = Array.isArray(campaignMap?.tileIds) && campaignMap.tileIds.length > 0
        ? campaignMap.tileIds
        : Object.keys(campaignMap?.tilesById || {});
    const tilesById = campaignMap?.tilesById || {};
    const regionsById = campaignMap?.regionsById || {};
    const tileBorders = Array.isArray(campaignMap?.tileBorders) ? campaignMap.tileBorders : [];
    const isDenseWorld = true;

    const tileElevById = {};
    const regionElevById = {};
    const vertexTileIds = new Map();
    const edgeCountMap = new Map();

    const registerVertexTile = (x, y, tid) => {
        const k = makePlaneVertexKey(x, y);
        let set = vertexTileIds.get(k);
        if (!set) {
            set = new Set();
            vertexTileIds.set(k, set);
        }
        set.add(tid);
        return k;
    };

    for (let i = 0; i < tileIds.length; i += 1) {
        const tid = tileIds[i];
        const tile = tilesById[tid];
        if (!tile) continue;
        const parentReg = regionsById[tile.stateId];
        tileElevById[tid] = getTerrainElevation({
            id: tid,
            terrain: tile.terrain,
            hubTier: tile.isHub ? (parentReg?.hubTier || 2) : 1,
        }, { isDenseWorld: tileIds.length > 360 });

        const ring = tile.polygon;
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const seen = new Set();
        for (let k = 0; k < ring.length; k += 1) {
            const a = ring[k];
            const b = ring[(k + 1) % ring.length];
            const ka = registerVertexTile(a[0], a[1], tid);
            const kb = registerVertexTile(b[0], b[1], tid);
            if (ka === kb) continue;
            const ek = makeUndirectedEdgeKey(ka, kb);
            if (!seen.has(ek)) {
                seen.add(ek);
                edgeCountMap.set(ek, (edgeCountMap.get(ek) || 0) + 1);
            }
        }
    }

    // 同步宏观行政大省海拔表（取省会枢纽微地块海拔，供城市标记/铁路/箭头精确贴地）
    Object.values(regionsById).forEach((reg) => {
        if (!reg?.id) return;
        const hubElev = reg.hubTileId ? tileElevById[reg.hubTileId] : null;
        regionElevById[reg.id] = Number.isFinite(hubElev)
            ? hubElev
            : getTerrainElevation(reg, { isDenseWorld: tileIds.length > 360 });
    });

    // 全图统一顶点焊缝高程与平滑地貌权重表：
    // 1) 相邻微地块共享完全一致的高程平均值，相邻山地自然连成起伏绵延的雪山山脉（告别单格六角石台）；
    // 2) 相邻微地块在共享顶点平滑平均地貌权重 [Forest, Mountain, Desert, Swamp]，彻底消除 60° 六角格色块折缝！
    const vertexElevMap = new Map();
    const vertexBiomeMap = new Map();
    const getTileBiomeVec = (tid) => {
        const k = TERRAIN_KIND_CODE[String(tilesById[tid]?.terrain || 'PLAINS').toUpperCase()] ?? 0;
        return [
            k === 1 ? 1 : 0,
            k === 2 ? 1 : 0,
            k === 3 ? 1 : 0,
            k === 4 ? 1 : 0,
        ];
    };
    vertexTileIds.forEach((tSet, vKey) => {
        if (tSet.size <= 1) {
            const [onlyId] = tSet;
            vertexElevMap.set(vKey, tileElevById[onlyId] ?? LAND_SEAM_BASE_Y);
            vertexBiomeMap.set(vKey, getTileBiomeVec(onlyId));
            return;
        }
        let sum = 0;
        let cnt = 0;
        let bF = 0;
        let bM = 0;
        let bD = 0;
        let bS = 0;
        tSet.forEach((tid) => {
            if (Number.isFinite(tileElevById[tid])) {
                sum += tileElevById[tid];
                cnt += 1;
            }
            const bv = getTileBiomeVec(tid);
            bF += bv[0];
            bM += bv[1];
            bD += bv[2];
            bS += bv[3];
        });
        const avg = cnt > 0 ? sum / cnt : LAND_SEAM_BASE_Y;
        const nTiles = Math.max(1, tSet.size);
        vertexElevMap.set(vKey, avg);
        vertexBiomeMap.set(vKey, [bF / nTiles, bM / nTiles, bD / nTiles, bS / nTiles]);
    });

    // 严格保持标准尖顶正六边形顶点坐标（包括地图边缘海岸线），杜绝平滑拉扯造成边缘六边形变形、缺角或与势力着色错位！
    const resolveVertexPos = (pt) => pt;

    const positions = [];
    const normals = [];
    const regionIndices = [];
    const planePositions = [];
    const centerPlanes = [];
    const regionRadii = [];
    const terrainKinds = [];
    const biomeWeights = [];
    const edgeDists = [];
    const topVertKeys = [];
    const normalAccum = new Map();

    const tileSeamPos = [];
    const stateBorderPos = [];
    const coastBorderPos = [];
    const emittedKeys = new Set();

    const pushVertex = (wx, wy, wz, nx, ny, nz, tIdx, px, py, cx, cy, rRad, tKind, eDist, normKey = null, bVec = null) => {
        positions.push(wx, wy, wz);
        normals.push(nx, ny, nz);
        regionIndices.push(tIdx);
        planePositions.push(px, py);
        centerPlanes.push(cx, cy);
        regionRadii.push(rRad);
        terrainKinds.push(tKind);
        if (bVec) {
            biomeWeights.push(bVec[0], bVec[1], bVec[2], bVec[3]);
        } else {
            biomeWeights.push(tKind === 1 ? 1 : 0, tKind === 2 ? 1 : 0, tKind === 3 ? 1 : 0, tKind === 4 ? 1 : 0);
        }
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

    const pushTopTriangle = (a, b, c, tIdx, cx, cy, rRad, tKind) => {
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

        pushVertex(ax, ay, az, 0, 1, 0, tIdx, a.px, a.py, cx, cy, rRad, tKind, a.eDist, a.normKey, a.bVec);
        pushVertex(p1[0], p1[1], p1[2], 0, 1, 0, tIdx, v1.px, v1.py, cx, cy, rRad, tKind, v1.eDist, v1.normKey, v1.bVec);
        pushVertex(p2[0], p2[1], p2[2], 0, 1, 0, tIdx, v2.px, v2.py, cx, cy, rRad, tKind, v2.eDist, v2.normKey, v2.bVec);
    };

    const BEVEL_INSET = 0.22;
    const skirtBottom = SEA_LEVEL_Y - 0.04;

    for (let tIdx = 0; tIdx < tileIds.length; tIdx += 1) {
        const tid = tileIds[tIdx];
        const tile = tilesById[tid];
        const ring = tile?.polygon;
        if (!Array.isArray(ring) || ring.length < 3) continue;

        const elev = tileElevById[tid];
        const cx = tile.planeX;
        const cy = tile.planeY;
        const rRad = resolveTileRadius(ring, cx, cy);
        const tKind = TERRAIN_KIND_CODE[String(tile.terrain || 'PLAINS').toUpperCase()] ?? 0;
        const selfBiome = getTileBiomeVec(tid);

        // 构造严格正六边形外环 + 平滑地貌过渡内环（所有共边顶点 100% 焊缝共享，边缘也是标准正六边形）
        const outerNodes = ring.map((pt) => {
            const vk = makePlaneVertexKey(pt[0], pt[1]);
            const resolved = resolveVertexPos(pt);
            return {
                px: resolved[0],
                py: resolved[1],
                wy: vertexElevMap.get(vk) ?? elev,
                normKey: vk,
                eDist: 0.08,
                bVec: vertexBiomeMap.get(vk) || selfBiome,
            };
        });
        const innerNodes = outerNodes.map((o, idx) => ({
            px: o.px + (cx - o.px) * BEVEL_INSET,
            py: o.py + (cy - o.py) * BEVEL_INSET,
            wy: elev * 0.85 + o.wy * 0.15,
            normKey: `in:${tIdx}:${idx}`,
            eDist: 0.62,
            bVec: [
                selfBiome[0] * 0.72 + o.bVec[0] * 0.28,
                selfBiome[1] * 0.72 + o.bVec[1] * 0.28,
                selfBiome[2] * 0.72 + o.bVec[2] * 0.28,
                selfBiome[3] * 0.72 + o.bVec[3] * 0.28,
            ],
        }));

        for (let i = 0; i < outerNodes.length; i += 1) {
            const next = (i + 1) % outerNodes.length;
            pushTopTriangle(outerNodes[i], outerNodes[next], innerNodes[next], tIdx, cx, cy, rRad, tKind);
            pushTopTriangle(outerNodes[i], innerNodes[next], innerNodes[i], tIdx, cx, cy, rRad, tKind);
        }

        if (innerNodes.length === 6) {
            // 纯正六边形对称中心扇形三角化：零 earcut 开销、零对角折痕、完全对称台面光照
            const centerNode = {
                px: cx,
                py: cy,
                wy: elev,
                normKey: `ctr:${tIdx}`,
                eDist: 1.0,
                bVec: selfBiome,
            };
            for (let i = 0; i < 6; i += 1) {
                pushTopTriangle(centerNode, innerNodes[i], innerNodes[(i + 1) % 6], tIdx, cx, cy, rRad, tKind);
            }
        } else {
            const innerFlat = [];
            for (let i = 0; i < innerNodes.length; i += 1) {
                innerFlat.push(innerNodes[i].px, innerNodes[i].py);
            }
            const tris = earcut(innerFlat, null, 2);
            if (tris && tris.length >= 3) {
                for (let t = 0; t + 2 < tris.length; t += 3) {
                    pushTopTriangle(
                        innerNodes[tris[t]],
                        innerNodes[tris[t + 1]],
                        innerNodes[tris[t + 2]],
                        tIdx,
                        cx,
                        cy,
                        rRad,
                        tKind,
                    );
                }
            }
        }

        // 外缘海岸悬崖侧裙与海岸轮廓线
        for (let i = 0; i < ring.length; i += 1) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            const ka = makePlaneVertexKey(a[0], a[1]);
            const kb = makePlaneVertexKey(b[0], b[1]);
            if (ka === kb) continue;
            const ek = makeUndirectedEdgeKey(ka, kb);
            const eCount = edgeCountMap.get(ek) || 1;
            if (eCount > 1) continue;

            const eA = vertexElevMap.get(ka) ?? elev;
            const eB = vertexElevMap.get(kb) ?? elev;
            const pA = resolveVertexPos(a);
            const pB = resolveVertexPos(b);
            const [ax, , az] = planeToWorld(pA[0], pA[1], eA);
            const [bx, , bz] = planeToWorld(pB[0], pB[1], eB);

            const edgeDx = bx - ax;
            const edgeDz = bz - az;
            const edgeLen = Math.hypot(edgeDx, edgeDz);
            if (edgeLen > 1e-4) {
                let nx = edgeDz / edgeLen;
                let nz = -edgeDx / edgeLen;
                const [ccx, , ccz] = planeToWorld(cx, cy, elev);
                if ((ax - ccx) * nx + (az - ccz) * nz < 0) {
                    nx = -nx;
                    nz = -nz;
                }
                pushVertex(ax, eA, az, nx, 0, nz, tIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                pushVertex(ax, skirtBottom, az, nx, 0, nz, tIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                pushVertex(bx, eB, bz, nx, 0, nz, tIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);

                pushVertex(bx, eB, bz, nx, 0, nz, tIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);
                pushVertex(ax, skirtBottom, az, nx, 0, nz, tIdx, a[0], a[1], cx, cy, rRad, tKind, 0, null);
                pushVertex(bx, skirtBottom, bz, nx, 0, nz, tIdx, b[0], b[1], cx, cy, rRad, tKind, 0, null);
            }
            if (!emittedKeys.has(ek)) {
                emittedKeys.add(ek);
                coastBorderPos.push(ax, eA + 0.032, az, bx, eB + 0.032, bz);
            }
        }
    }

    // 归一化顶面平滑法线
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

    // 分别发射：省内微地块细缝 (tileSeamPos) 与 宏观行政大省省界 (stateBorderPos) + 空间高程采样格网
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

    for (let i = 0; i < tileBorders.length; i += 1) {
        const b = tileBorders[i];
        if (!b?.a || !b?.b) continue;
        const k0 = makePlaneVertexKey(b.a[0], b.a[1]);
        const k1 = makePlaneVertexKey(b.b[0], b.b[1]);
        if (k0 === k1) continue;
        const eL = tileElevById[b.leftId] ?? LAND_SEAM_BASE_Y;
        const eR = tileElevById[b.rightId] ?? LAND_SEAM_BASE_Y;
        const fallbackY = (eL + eR) * 0.5;
        const y0 = vertexElevMap.get(k0) ?? fallbackY;
        const y1 = vertexElevMap.get(k1) ?? fallbackY;
        addSegmentToBucket(b.a[0], b.a[1], y0, b.b[0], b.b[1], y1);

        const ek = makeUndirectedEdgeKey(k0, k1);
        if (emittedKeys.has(ek)) continue;
        emittedKeys.add(ek);
        const p0 = resolveVertexPos(b.a);
        const p1 = resolveVertexPos(b.b);
        const [ax, , az] = planeToWorld(p0[0], p0[1], y0);
        const [bx, , bz] = planeToWorld(p1[0], p1[1], y1);
        if (b.sameState) {
            tileSeamPos.push(ax, y0 + 0.022, az, bx, y1 + 0.022, bz);
        } else {
            stateBorderPos.push(ax, y0 + 0.032, az, bx, y1 + 0.032, bz);
        }
    }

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
    terrainGeom.setAttribute('aBiomeWeights', new THREE.Float32BufferAttribute(biomeWeights, 4));
    terrainGeom.setAttribute('aEdgeDist', new THREE.Float32BufferAttribute(edgeDists, 1));
    terrainGeom.computeBoundingSphere();

    const tileSeamGeom = new THREE.BufferGeometry();
    tileSeamGeom.setAttribute('position', new THREE.Float32BufferAttribute(tileSeamPos, 3));

    const borderGeom = new THREE.BufferGeometry();
    borderGeom.setAttribute('position', new THREE.Float32BufferAttribute(stateBorderPos, 3));

    const coastGeom = new THREE.BufferGeometry();
    coastGeom.setAttribute('position', new THREE.Float32BufferAttribute(coastBorderPos, 3));

    return {
        isTacticalTileMesh: true,
        tileIds,
        tileElevById,
        regionIds: Object.keys(regionsById),
        regionElevById,
        isDenseWorld,
        terrainGeom,
        tileSeamGeom,
        borderGeom,
        coastGeom,
        sharedBorderArcs: [],
        coastBorderArcs: [],
        sampleBorderElev,
    };
}
