// 生成 V3 平面多边形几何缓存（替代「中心方块马赛克」）。
//
// 与既有 build-map-geometry-cache.mjs 的区别：
// - 既有脚本产出**单位球面 xyz**（给 V2 球面地图用）
// - 本脚本产出**等距圆柱平面 xy**（给 V3 平面地图用），z 由渲染层按图层决定
//
// 关键：地块 id 必须与运行时完全一致，因此复用项目的 buildTerritoryCatalog，
// 而不是自己拼 name（运行时 id 是 `${regionName}, ${countryName}`）。
//
// 输出（public/data/geometry-v3/）：
//   fill-positions.f32.bin             每顶点 2 个 float（x,y），三角形列表
//   fill-territory-indexes.u32.bin     每三角形 1 个 uint32（territoryIndex）
//   boundary-positions-<lod>.f32.bin   每段 4 个 float（x1,y1,x2,y2）
//   boundary-territory-indexes-<lod>.u32.bin 每段 1 个 uint32
//   territory-ids.json                 索引 -> territoryId
//   manifest.json                      统计与各 LOD 契约
//
// ---- 边界的两个正交维度 ----
//
// 1) **语义层级**（画哪些边）。实测原始边界分类：
//      海岸/外缘 48.8%   国界 8.0%   省界 43.2%
//    省界是"缩小时密密麻麻"的主要成分，而全局视图下它几乎没有信息价值
//    （地块归属已由填充色表达）。所以最低缩放只画 海岸+国界。
//
// 2) **几何精度**（容差）。默认缩放下 1 像素 ≈ 0.42° 经度，
//    而精细容差 0.02° 比一个像素细 20 倍 —— 低缩放时绝大多数边是亚像素噪点。
//
// 实现要点：**边界是以 LineSegments 绘制的，不需要环拓扑**，
// 所以这里直接逐条边处理：分类 -> 按档过滤 -> 亚像素剔除。既简单又可验证。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import earcut from 'earcut';
import { buildTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import {
    clampLatitude,
    ensureClosedRing,
    isCoordinate,
    normalizeLongitude,
    unwrapLongitude,
} from '../src/three/globeMath.js';

// V3 平面投影（与 src/game/strategicCoverage.js 的 strategicMapPositionFromLonLat 一致）
const PLANE_WIDTH = 4;
const PLANE_HEIGHT = 2;
const lonLatToPlane = (longitude, latitude) => [
    (normalizeLongitude(longitude) / 180) * (PLANE_WIDTH / 2),
    (clampLatitude(latitude) / 90) * (PLANE_HEIGHT / 2),
];

const SOURCE_FILE = path.join(process.cwd(), 'public', 'data', 'ne_10m_admin_1_states_provinces.geojson');
const OUTPUT_DIR = path.join(process.cwd(), 'public', 'data', 'geometry-v3');

const SIMPLIFY_TOLERANCE_DEGREES = Number(process.env.V3_GEOMETRY_TOLERANCE || 0.02);

/** 边界语义层级 */
const BOUNDARY_TIER = Object.freeze({
    COAST: 'coast',
    NATION: 'nation',
    PROVINCE: 'province',
});

const ALL_TIERS = [BOUNDARY_TIER.COAST, BOUNDARY_TIER.NATION, BOUNDARY_TIER.PROVINCE];

/**
 * 边界 LOD 档位：**语义层级**（画哪些边）× **几何精度**（容差）两个维度。
 *
 * 为什么需要语义维度：只降精度并不减少**信息量**——最低缩放时仍画全部省界，
 * 缩小后照样满屏线条。实测唯一边分类：海岸 411k / 国界 68k / 省界 364k，
 * **省界占 43%**，而它在全局视图下几乎没有信息价值（归属已由填充色表达）。
 *
 * 为什么需要精度维度：默认缩放下 1 像素 ≈ 0.42° 经度，
 * 而精细容差 0.02° 比一个像素细 20 倍——低缩放时画它纯属浪费。
 */
const BOUNDARY_LODS = [
    {
        key: 'outline',
        minZoomPercent: 0,
        // 只画 海岸 + 国界：国家轮廓，全局视图下最有用的信息
        tiers: [BOUNDARY_TIER.COAST, BOUNDARY_TIER.NATION],
        toleranceDegrees: 0.25,
    },
    {
        key: 'admin',
        minZoomPercent: 18,
        // 加回省界，精度提高
        tiers: ALL_TIERS,
        toleranceDegrees: 0.06,
    },
    {
        key: 'detail',
        minZoomPercent: 40,
        tiers: ALL_TIERS,
        toleranceDegrees: SIMPLIFY_TOLERANCE_DEGREES,
    },
].map((lod) => ({ ...lod, tierSet: new Set(lod.tiers) }));

// 兜底方块半径（平面坐标）。平面宽 4 / 高 2 代表 360° / 180°，
// 所以 0.006 平面单位 ≈ 0.54° 经度 —— 足以让微型地块在任意缩放下可见。
const PLANE_MIN_VISIBLE_HALF = 0.006;

async function main() {
    const sourceText = await readFile(SOURCE_FILE, 'utf8');
    const featureCollection = JSON.parse(sourceText);
    const catalog = buildTerritoryCatalog(featureCollection);

    const territoryIds = catalog.allTerritoryIds;
    const indexById = new Map(territoryIds.map((id, index) => [id, index]));
    const featuresById = catalog.featuresById;

    // ---- 第一步：在**原始坐标**上给每条边分类 ----
    // 依据（已实测交叉验证）：相邻地块的共享边坐标逐位一致
    // （原始边 1,274,755 条 -> 唯一 843,001 条，重复 431,754 条，
    //   与 V2 清单里 duplicateBoundarySegmentCount: 431747 吻合）。
    // 注意：必须在原始坐标上分类 —— 简化会破坏共享边的顶点对应，
    // 用简化坐标分类会把 97% 的边误判成海岸线（我实测过这个错误）。
    const tierByEdgeKey = classifyBoundaryEdges(catalog);
    const tierEdgeCounts = { coast: 0, nation: 0, province: 0 };
    for (const tier of tierByEdgeKey.values()) {
        tierEdgeCounts[tier] += 1;
    }

    // 每档一套边界缓冲
    const boundaryByLod = new Map(
        BOUNDARY_LODS.map((lod) => [lod.key, { positions: [], indexes: [] }]),
    );
    // 诊断：每档里各层级的段数
    const lodTierCounts = new Map(
        BOUNDARY_LODS.map((lod) => [lod.key, { coast: 0, nation: 0, province: 0 }]),
    );

    const fillPositions = [];
    const fillTerritoryIndexes = [];

    let polygonCount = 0;
    let skippedPolygonCount = 0;
    let ringVertexCountBefore = 0;
    let ringVertexCountAfter = 0;
    let collapsedRingCount = 0;
    let fallbackTerritoryCount = 0;
    let unclassifiedEdgeCount = 0;

    for (const territoryId of territoryIds) {
        const feature = featuresById[territoryId];
        if (!feature?.geometry) continue;
        const territoryIndex = indexById.get(territoryId);
        const geometry = feature.geometry;
        const polygons = geometry.type === 'Polygon'
            ? [geometry.coordinates]
            : geometry.type === 'MultiPolygon'
                ? geometry.coordinates
                : [];

        let emittedForTerritory = false;

        for (const polygon of polygons) {
            const outerRing = polygon?.[0];
            if (!Array.isArray(outerRing) || outerRing.length < 4) {
                skippedPolygonCount += 1;
                continue;
            }

            ringVertexCountBefore += outerRing.length;
            // 简化可能让小环（微型国家、环礁）塌缩成 <3 点。
            // 直接丢弃会让这些地块在地图上彻底消失（实测 153 个，如 Nauru / San Marino），
            // 所以逐级放宽容差重试，最坏用原始环。
            const simplified = prepareRingWithFallback(outerRing, SIMPLIFY_TOLERANCE_DEGREES);
            if (simplified.collapsed) collapsedRingCount += 1;
            const prepared = simplified.ring;
            if (prepared.length < 3) {
                skippedPolygonCount += 1;
                continue;
            }
            ringVertexCountAfter += prepared.length;
            polygonCount += 1;
            emittedForTerritory = true;

            // ---- 填充：三角化后转平面 ----
            const flat = [];
            for (const [longitude, latitude] of prepared) flat.push(longitude, latitude);
            const triangleIndexes = earcut(flat, null, 2);
            for (let index = 0; index < triangleIndexes.length; index += 3) {
                for (let corner = 0; corner < 3; corner += 1) {
                    const vertexIndex = triangleIndexes[index + corner] * 2;
                    const [x, y] = lonLatToPlane(flat[vertexIndex], flat[vertexIndex + 1]);
                    fillPositions.push(x, y);
                }
                fillTerritoryIndexes.push(territoryIndex);
            }

            // ---- 边界：按档输出 ----
            // 每档用**自己的容差**做闭环简化，保证线上不出现断口
            // （直接丢弃"太短的原始边"会留下缺口，看起来是断线）。
            // 简化只删点不移动点，所以相邻地块的共享边仍然逐位对齐。
            for (const lod of BOUNDARY_LODS) {
                const allowedTiers = lod.tierSet;
                const sink = boundaryByLod.get(lod.key);
                const counts = lodTierCounts.get(lod.key);
                const ringEdges = buildRingBoundaryEdges(outerRing, tierByEdgeKey, lod.toleranceDegrees);

                for (const edge of ringEdges) {
                    if (!edge.tier || !allowedTiers.has(edge.tier)) {
                        continue;
                    }
                    const [startX, startY] = lonLatToPlane(edge.start[0], edge.start[1]);
                    const [endX, endY] = lonLatToPlane(edge.end[0], edge.end[1]);
                    if (startX === endX && startY === endY) continue;
                    sink.positions.push(startX, startY, endX, endY);
                    sink.indexes.push(territoryIndex);
                    counts[edge.tier] += 1;
                }
            }
        }

        // 兜底：多边形全部塌缩的地块，用中心点画一个最小可见方块，
        // 保证每个地块都能在地图上被看到和选中。
        if (!emittedForTerritory) {
            const definition = catalog.definitionsById[territoryId];
            if (Number.isFinite(definition?.longitude) && Number.isFinite(definition?.latitude)) {
                const [centerX, centerY] = lonLatToPlane(definition.longitude, definition.latitude);
                const half = PLANE_MIN_VISIBLE_HALF;
                const corners = [
                    [centerX - half, centerY - half],
                    [centerX + half, centerY - half],
                    [centerX + half, centerY + half],
                    [centerX - half, centerY + half],
                ];
                for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
                    for (const cornerIndex of triangle) {
                        const [x, y] = corners[cornerIndex];
                        fillPositions.push(x, y);
                    }
                    fillTerritoryIndexes.push(territoryIndex);
                }
                // 兜底方块在所有档都要有，否则缩小时微型地块会消失
                for (const lod of BOUNDARY_LODS) {
                    const sink = boundaryByLod.get(lod.key);
                    for (let index = 0; index < 4; index += 1) {
                        const start = corners[index];
                        const end = corners[(index + 1) % 4];
                        sink.positions.push(start[0], start[1], end[0], end[1]);
                        sink.indexes.push(territoryIndex);
                    }
                }
                fallbackTerritoryCount += 1;
            }
        }
    }

    await mkdir(OUTPUT_DIR, { recursive: true });

    const fillPositionsArray = new Float32Array(fillPositions);
    const fillIndexArray = new Uint32Array(fillTerritoryIndexes);
    await writeArray('fill-positions.f32.bin', fillPositionsArray);
    await writeArray('fill-territory-indexes.u32.bin', fillIndexArray);
    await writeFile(path.join(OUTPUT_DIR, 'territory-ids.json'), `${JSON.stringify(territoryIds)}\n`, 'utf8');

    // 写出各档边界
    const boundaryLodAssets = [];
    let boundaryBytesTotal = 0;
    for (const lod of BOUNDARY_LODS) {
        const sink = boundaryByLod.get(lod.key);
        const positions = new Float32Array(sink.positions);
        const indexes = new Uint32Array(sink.indexes);
        const positionsFile = `boundary-positions-${lod.key}.f32.bin`;
        const indexesFile = `boundary-territory-indexes-${lod.key}.u32.bin`;
        await writeArray(positionsFile, positions);
        await writeArray(indexesFile, indexes);
        boundaryBytesTotal += positions.byteLength + indexes.byteLength;
        boundaryLodAssets.push({
            key: lod.key,
            minZoomPercent: lod.minZoomPercent,
            tiers: lod.tiers,
            toleranceDegrees: lod.toleranceDegrees,
            segmentCount: indexes.length,
            tierCounts: lodTierCounts.get(lod.key),
            assets: {
                boundaryPositions: { file: positionsFile, itemSize: 4, byteLength: positions.byteLength, count: positions.length / 4 },
                boundaryTerritoryIndexes: { file: indexesFile, itemSize: 1, byteLength: indexes.byteLength, count: indexes.length },
            },
        });
    }

    const manifest = {
        version: 1,
        generatedAt: new Date().toISOString(),
        projection: 'equirectangular-plane',
        planeWidth: PLANE_WIDTH,
        planeHeight: PLANE_HEIGHT,
        simplifyToleranceDegrees: SIMPLIFY_TOLERANCE_DEGREES,
        boundaryTierEdgeCounts: tierEdgeCounts,
        boundaryTierEdgeTotal: Object.values(tierEdgeCounts).reduce((sum, value) => sum + value, 0),
        boundaryLods: boundaryLodAssets.map((lod) => ({
            key: lod.key,
            minZoomPercent: lod.minZoomPercent,
            tiers: lod.tiers,
            toleranceDegrees: lod.toleranceDegrees,
            segmentCount: lod.segmentCount,
            tierCounts: lod.tierCounts,
        })),
        territoryCount: territoryIds.length,
        polygonCount,
        skippedPolygonCount,
        collapsedRingCount,
        fallbackTerritoryCount,
        ringVertexCountBefore,
        ringVertexCountAfter,
        triangleCount: fillIndexArray.length,
        fillVertexCount: fillPositionsArray.length / 2,
        unclassifiedEdgeCount,
        assets: {
            fillPositions: { file: 'fill-positions.f32.bin', itemSize: 2, byteLength: fillPositionsArray.byteLength, count: fillPositionsArray.length / 2 },
            fillTerritoryIndexes: { file: 'fill-territory-indexes.u32.bin', itemSize: 1, byteLength: fillIndexArray.byteLength, count: fillIndexArray.length },
            territoryIds: { file: 'territory-ids.json', type: 'json', count: territoryIds.length },
            ...Object.fromEntries(boundaryLodAssets.map((lod) => [
                `boundary:${lod.key}`,
                { ...lod.assets, segmentCount: lod.segmentCount },
            ])),
        },
    };

    await writeFile(path.join(OUTPUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const totalMB = (fillPositionsArray.byteLength + fillIndexArray.byteLength + boundaryBytesTotal) / 1048576;
    console.log(`Built V3 planar geometry in ${OUTPUT_DIR}`);
    console.log(`  地块 / 多边形   ${territoryIds.length} / ${polygonCount}（跳过 ${skippedPolygonCount}）`);
    console.log(`  填充三角形      ${fillIndexArray.length}`);
    console.log(`  唯一边分类      coast ${tierEdgeCounts.coast} / nation ${tierEdgeCounts.nation} / province ${tierEdgeCounts.province}`);
    if (unclassifiedEdgeCount > 0) {
        console.log(`  未分类边        ${unclassifiedEdgeCount}（应为 0）`);
    }
    console.log(`  边界 LOD（语义层级 × 几何容差）:`);
    for (const lod of boundaryLodAssets) {
        const c = lod.tierCounts;
        console.log(
            `    ${lod.key.padEnd(8)} >=${String(lod.minZoomPercent).padStart(3)}%`
            + `  层级[${lod.tiers.join('+')}]`
            + `  容差 ${String(lod.toleranceDegrees).padEnd(6)}`
            + `  ${String(lod.segmentCount).padStart(7)} 段`
            + `  (coast ${c.coast} / nation ${c.nation} / province ${c.province})`,
        );
    }
    console.log(`  兜底方块地块    ${fallbackTerritoryCount}`);
    console.log(`  合计            ${totalMB.toFixed(1)} MB`);
}

/**
 * 把一个环压成"简化后的边界段 + 每段的语义层级"。
 *
 * 为什么不能直接逐条原始边过滤：
 *   原始边 P50 只有 0.013°，剔除短边会在边界线上留下**断口**（看起来是断线），
 *   而不是"更简的边界"。正确做法是先整体简化折线（RDP 只删除点、不移动点），
 *   再给每条简化后的边取"它所跨越的原始边里最重要的层级"。
 *
 * 层级重要性：海岸 > 国界 > 省界。
 * 意义：一条简化边若跨越了海岸线段，就按海岸处理 —— 保证 `outline` 档
 * （只画海岸+国界）不会把海岸线切碎。
 *
 * @returns {Array<{start: number[], end: number[], tier: string|null, degrees: number}>}
 */
function buildRingBoundaryEdges(rawRing, tierByEdgeKey, toleranceDegrees) {
    const open = toOpenRing(rawRing);
    const count = open.length;
    if (count < 3) {
        return [];
    }

    // 原始第 i 条边（i -> i+1，环形）的层级
    const rawTierByIndex = new Array(count).fill(null);
    for (let index = 0; index < count; index += 1) {
        const key = createRawEdgeKey(open[index], open[(index + 1) % count]);
        rawTierByIndex[index] = key ? tierByEdgeKey.get(key) || null : null;
    }

    // 闭环简化：从中点切两半分别做 RDP，避免首尾被连成一条直线
    const splitIndex = Math.floor(count / 2);
    const surviving = new Set(rdpSurvivingIndices(open.slice(0, splitIndex + 1), toleranceDegrees));
    const secondIndices = rdpSurvivingIndices([...open.slice(splitIndex), open[0]], toleranceDegrees);
    for (const index of secondIndices) {
        surviving.add((splitIndex + index) % count);
    }
    const keptIndices = [...surviving].sort((left, right) => left - right);
    if (keptIndices.length < 3) {
        return [];
    }

    const edges = [];
    for (let position = 0; position < keptIndices.length; position += 1) {
        const fromIndex = keptIndices[position];
        const toIndex = keptIndices[(position + 1) % keptIndices.length];
        const start = open[fromIndex];
        const end = open[toIndex];

        // 取这段跨越的原始边里最重要的层级
        let tier = null;
        let bestImportance = 0;
        let cursor = fromIndex;
        let guard = 0;
        while (cursor !== toIndex && guard < count) {
            const candidate = rawTierByIndex[cursor];
            const importance = candidate ? TIER_IMPORTANCE[candidate] || 0 : 0;
            if (importance > bestImportance) {
                bestImportance = importance;
                tier = candidate;
            }
            cursor = (cursor + 1) % count;
            guard += 1;
        }

        edges.push({ start, end, tier, degrees: approximateEdgeDegrees(start, end) });
    }

    return edges;
}

/** 层级重要性（数字越大越重要），用于给"跨越多种层级"的简化边取标签 */
const TIER_IMPORTANCE = {
    [BOUNDARY_TIER.PROVINCE]: 1,
    [BOUNDARY_TIER.NATION]: 2,
    [BOUNDARY_TIER.COAST]: 3,
};

/**
 * RDP 简化，返回**保留下来的顶点索引**（升序，含首尾）。
 *
 * 与 `ramerDouglasPeucker` 的区别：这里追踪索引而不是坐标，
 * 因为语义分层需要知道每条"简化后的边"对应原始环的哪一段。
 * RDP 的性质是只删除点、不移动点，所以保留下来的顶点坐标与原始完全一致 ——
 * 这一点保证了简化不会破坏环的形状基准（也不会让相邻地块共享边错位）。
 */
function rdpSurvivingIndices(points, toleranceDegrees) {
    const count = points.length;
    if (count <= 2) {
        return Array.from({ length: count }, (_, index) => index);
    }

    const keep = new Uint8Array(count);
    keep[0] = 1;
    keep[count - 1] = 1;
    const stack = [[0, count - 1]];

    while (stack.length > 0) {
        const [startIndex, endIndex] = stack.pop();
        if (endIndex - startIndex < 2) continue;

        const [startX, startY] = points[startIndex];
        const [endX, endY] = points[endIndex];
        const dx = endX - startX;
        const dy = endY - startY;
        const lengthSquared = dx * dx + dy * dy;

        let maxDistance = -1;
        let maxIndex = -1;
        for (let index = startIndex + 1; index < endIndex; index += 1) {
            const [pointX, pointY] = points[index];
            let distance;
            if (lengthSquared <= 1e-18) {
                distance = Math.hypot(pointX - startX, pointY - startY);
            } else {
                const projection = Math.max(0, Math.min(1, (
                    ((pointX - startX) * dx) + ((pointY - startY) * dy)
                ) / lengthSquared));
                distance = Math.hypot(
                    pointX - (startX + dx * projection),
                    pointY - (startY + dy * projection),
                );
            }
            if (distance > maxDistance) {
                maxDistance = distance;
                maxIndex = index;
            }
        }

        if (maxDistance > toleranceDegrees && maxIndex > startIndex) {
            keep[maxIndex] = 1;
            stack.push([startIndex, maxIndex], [maxIndex, endIndex]);
        }
    }

    const surviving = [];
    for (let index = 0; index < count; index += 1) {
        if (keep[index]) surviving.push(index);
    }
    return surviving;
}

/** 逐条原始边分类：只被 1 个地块拥有 = 海岸；被多地块共享则按国家是否相同分国界/省界 */
function classifyBoundaryEdges(catalog) {
    const ownersByKey = new Map();

    for (const territoryId of catalog.allTerritoryIds) {
        const feature = catalog.featuresById[territoryId];
        if (!feature?.geometry) continue;
        for (const ring of extractOuterRings(feature)) {
            const openRing = toOpenRing(ring);
            for (let index = 0; index < openRing.length; index += 1) {
                const start = openRing[index];
                const end = openRing[(index + 1) % openRing.length];
                const key = createRawEdgeKey(start, end);
                if (!key) continue;
                let owners = ownersByKey.get(key);
                if (!owners) {
                    owners = new Set();
                    ownersByKey.set(key, owners);
                }
                owners.add(territoryId);
            }
        }
    }

    const countryOf = (territoryId) => catalog.definitionsById[territoryId]?.countryName || 'Unknown';
    const tierByKey = new Map();
    for (const [key, owners] of ownersByKey) {
        if (owners.size < 2) {
            tierByKey.set(key, BOUNDARY_TIER.COAST);
            continue;
        }
        let firstCountry = null;
        let crossesCountry = false;
        for (const owner of owners) {
            const country = countryOf(owner);
            if (firstCountry === null) firstCountry = country;
            else if (country !== firstCountry) crossesCountry = true;
        }
        tierByKey.set(key, crossesCountry ? BOUNDARY_TIER.NATION : BOUNDARY_TIER.PROVINCE);
    }
    return tierByKey;
}

function extractOuterRings(feature) {
    const geometry = feature?.geometry;
    if (!geometry) return [];
    if (geometry.type === 'Polygon') {
        return geometry.coordinates?.[0] ? [geometry.coordinates[0]] : [];
    }
    if (geometry.type === 'MultiPolygon') {
        return (geometry.coordinates || [])
            .map((polygon) => polygon?.[0])
            .filter((ring) => Array.isArray(ring) && ring.length > 0);
    }
    return [];
}

/** 原始坐标的边 key（端点排序，保证两侧地块算出同一 key） */
function createRawEdgeKey(start, end) {
    if (!Array.isArray(start) || !Array.isArray(end) || start.length < 2 || end.length < 2) {
        return null;
    }
    if (start[0] === end[0] && start[1] === end[1]) {
        return null;
    }
    const a = `${start[0]},${start[1]}`;
    const b = `${end[0]},${end[1]}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 去掉连续重复点与收尾重复点，得到开放环 */
function toOpenRing(rawRing) {
    const deduped = [];
    for (const point of rawRing) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const previous = deduped[deduped.length - 1];
        if (previous && previous[0] === point[0] && previous[1] === point[1]) continue;
        deduped.push([point[0], point[1]]);
    }
    if (deduped.length > 1) {
        const first = deduped[0];
        const last = deduped[deduped.length - 1];
        if (first[0] === last[0] && first[1] === last[1]) deduped.pop();
    }
    return deduped;
}

/** 经度带纬度修正的近似边长（度） */
function approximateEdgeDegrees(start, end) {
    const startLongitude = normalizeLongitude(start[0]);
    const endLongitude = unwrapLongitude(startLongitude, normalizeLongitude(end[0]));
    const latitudeScale = Math.cos((((start[1] + end[1]) / 2) * Math.PI) / 180);
    const deltaLongitude = (endLongitude - startLongitude) * Math.max(0.1, Math.abs(latitudeScale));
    return Math.hypot(deltaLongitude, end[1] - start[1]);
}

/**
 * 逐级放宽容差简化，保证小环不塌缩。
 *
 * RDP 容差会把微型国家/环礁的小环压成 <3 点（实测 153 个地块），
 * 直接丢弃会让它们在地图上消失。这里逐级放宽（0.25x → 0.1x → 0），最坏保留原始环。
 */
function prepareRingWithFallback(rawRing, toleranceDegrees) {
    const attempts = [toleranceDegrees, toleranceDegrees * 0.25, toleranceDegrees * 0.1, 0];
    let last = [];
    for (let index = 0; index < attempts.length; index += 1) {
        const ring = prepareRing(rawRing, attempts[index]);
        if (ring.length >= 3) {
            return { collapsed: index > 0, ring };
        }
        last = ring;
    }
    return { collapsed: true, ring: last };
}

// 与 globeGeometry.normalizeBoundaryLineString 同语义：
// 归一化经纬度 -> 去连续重复 -> 经度解缠（避免跨 ±180 时被简化成横穿地图的长线）
function prepareRing(rawRing, toleranceDegrees) {
    const closed = ensureClosedRing(rawRing);
    const normalized = [];
    let previous = null;
    for (const point of closed) {
        if (!isCoordinate(point)) continue;
        const next = [normalizeLongitude(point[0]), clampLatitude(point[1])];
        if (previous && previous[0] === next[0] && previous[1] === next[1]) continue;
        normalized.push(next);
        previous = next;
    }

    const unwrapped = [];
    let previousLongitude = normalized.length > 0 ? normalized[0][0] : 0;
    normalized.forEach((point, index) => {
        const longitude = index === 0 ? point[0] : unwrapLongitude(previousLongitude, point[0]);
        previousLongitude = longitude;
        unwrapped.push([longitude, point[1]]);
    });

    const open = unwrapped.length > 1
        && unwrapped[0][0] === unwrapped[unwrapped.length - 1][0]
        && unwrapped[0][1] === unwrapped[unwrapped.length - 1][1]
        ? unwrapped.slice(0, -1)
        : unwrapped;

    if (open.length < 3 || toleranceDegrees <= 0) {
        return open;
    }

    // 闭合环：从中点切成两半分别做 RDP，避免把首尾连成一条直线
    const splitIndex = Math.floor(open.length / 2);
    const firstHalf = ramerDouglasPeucker(open.slice(0, splitIndex + 1), toleranceDegrees);
    const secondHalf = ramerDouglasPeucker([...open.slice(splitIndex), open[0]], toleranceDegrees);
    return [...firstHalf.slice(0, -1), ...secondHalf.slice(0, -1)];
}

function ramerDouglasPeucker(points, toleranceDegrees) {
    if (points.length <= 2) return points;
    const start = points[0];
    const end = points[points.length - 1];
    let maxDistance = -Infinity;
    let maxIndex = -1;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    for (let index = 1; index < points.length - 1; index += 1) {
        const point = points[index];
        let distance;
        if (lengthSquared <= 1e-18) {
            distance = Math.hypot(point[0] - start[0], point[1] - start[1]);
        } else {
            const projection = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
            distance = Math.hypot(point[0] - (start[0] + dx * projection), point[1] - (start[1] + dy * projection));
        }
        if (distance > maxDistance) {
            maxDistance = distance;
            maxIndex = index;
        }
    }
    if (maxDistance <= toleranceDegrees || maxIndex < 0) {
        return [start, end];
    }
    const firstHalf = ramerDouglasPeucker(points.slice(0, maxIndex + 1), toleranceDegrees);
    const secondHalf = ramerDouglasPeucker(points.slice(maxIndex), toleranceDegrees);
    return [...firstHalf.slice(0, -1), ...secondHalf];
}

async function writeArray(fileName, array) {
    await writeFile(path.join(OUTPUT_DIR, fileName), Buffer.from(array.buffer, array.byteOffset, array.byteLength));
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
