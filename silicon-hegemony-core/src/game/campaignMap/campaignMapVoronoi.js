/**
 * @file campaignMapVoronoi.js
 * @description 基于半平面裁剪与 Lloyd 松弛的纯前端 Voronoi 战区多边形生成器。
 */

const EPSILON = 1e-6;

function createUnitBoxPolygon(padding = 0.03) {
    const min = padding;
    const max = 1 - padding;
    return [
        [min, min],
        [max, min],
        [max, max],
        [min, max],
    ];
}

function clipPolygonByHalfPlane(polygon, px, py, qx, qy) {
    if (!polygon || polygon.length < 3) {
        return [];
    }
    const mx = (px + qx) * 0.5;
    const my = (py + qy) * 0.5;
    const nx = qx - px;
    const ny = qy - py;
    const result = [];

    const evalSide = (pt) => (pt[0] - mx) * nx + (pt[1] - my) * ny;

    for (let i = 0; i < polygon.length; i += 1) {
        const a = polygon[i];
        const b = polygon[(i + 1) % polygon.length];
        const da = evalSide(a);
        const db = evalSide(b);
        const aInside = da <= EPSILON;
        const bInside = db <= EPSILON;

        if (aInside && bInside) {
            result.push(b);
        } else if (aInside && !bInside) {
            const denom = da - db;
            const t = Math.abs(denom) > EPSILON ? da / denom : 0.5;
            result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
        } else if (!aInside && bInside) {
            const denom = da - db;
            const t = Math.abs(denom) > EPSILON ? da / denom : 0.5;
            result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
            result.push(b);
        }
    }

    return compactPolygonVertices(result);
}

function compactPolygonVertices(points) {
    if (points.length < 3) {
        return [];
    }
    const cleaned = [];
    for (let i = 0; i < points.length; i += 1) {
        const prev = cleaned[cleaned.length - 1];
        const curr = points[i];
        if (!prev || Math.hypot(curr[0] - prev[0], curr[1] - prev[1]) > 1e-4) {
            cleaned.push(curr);
        }
    }
    if (cleaned.length >= 2) {
        const first = cleaned[0];
        const last = cleaned[cleaned.length - 1];
        if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
            cleaned.pop();
        }
    }
    return cleaned.length >= 3 ? cleaned : [];
}

export function computePolygonCentroidAndArea(polygon) {
    if (!polygon || polygon.length < 3) {
        return { cx: 0.5, cy: 0.5, area: 0 };
    }
    let twiceArea = 0;
    let cxAcc = 0;
    let cyAcc = 0;
    for (let i = 0; i < polygon.length; i += 1) {
        const [x0, y0] = polygon[i];
        const [x1, y1] = polygon[(i + 1) % polygon.length];
        const cross = x0 * y1 - x1 * y0;
        twiceArea += cross;
        cxAcc += (x0 + x1) * cross;
        cyAcc += (y0 + y1) * cross;
    }
    if (Math.abs(twiceArea) < 1e-8) {
        const sumX = polygon.reduce((s, p) => s + p[0], 0);
        const sumY = polygon.reduce((s, p) => s + p[1], 0);
        return { cx: sumX / polygon.length, cy: sumY / polygon.length, area: 0 };
    }
    return {
        cx: cxAcc / (3 * twiceArea),
        cy: cyAcc / (3 * twiceArea),
        area: Math.abs(twiceArea) * 0.5,
    };
}

function weldVoronoiVertices(cells, snapEps = 0.00075) {
    const gridScale = 1 / snapEps;
    const buckets = new Map();
    const canonical = [];

    const findOrCreateCanonical = (x, y) => {
        const gx = Math.round(x * gridScale);
        const gy = Math.round(y * gridScale);
        const eps2 = snapEps * snapEps;
        for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
                const list = buckets.get(`${gx + dx}:${gy + dy}`);
                if (!list) continue;
                for (let i = 0; i < list.length; i += 1) {
                    const pt = canonical[list[i]];
                    const ddx = pt[0] - x;
                    const ddy = pt[1] - y;
                    if (ddx * ddx + ddy * ddy <= eps2) {
                        return pt;
                    }
                }
            }
        }
        const idx = canonical.length;
        const pt = [x, y];
        canonical.push(pt);
        const key = `${gx}:${gy}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(idx);
        return pt;
    };

    return cells.map((cell) => {
        const welded = [];
        for (let i = 0; i < cell.polygon.length; i += 1) {
            const snapped = findOrCreateCanonical(cell.polygon[i][0], cell.polygon[i][1]);
            const prev = welded[welded.length - 1];
            if (!prev || prev !== snapped) {
                welded.push(snapped);
            }
        }
        if (welded.length >= 2 && welded[0] === welded[welded.length - 1]) {
            welded.pop();
        }
        if (welded.length < 3) return cell;
        const { cx, cy, area } = computePolygonCentroidAndArea(welded);
        return {
            ...cell,
            centroid: [cx, cy],
            area,
            polygon: welded,
        };
    });
}

export function buildVoronoiCells(seedCount, rng, relaxationPasses = 1, padding = 0.03) {
    const cols = Math.max(4, Math.ceil(Math.sqrt(seedCount * 1.45)));
    const rows = Math.max(4, Math.ceil(seedCount / cols));
    let sites = [];

    for (let r = 0; r < rows && sites.length < seedCount; r += 1) {
        for (let c = 0; c < cols && sites.length < seedCount; c += 1) {
            const jitterX = (rng() - 0.5) * 0.92;
            const jitterY = (rng() - 0.5) * 0.92;
            const u = padding + ((c + 0.5 + jitterX) / cols) * (1 - padding * 2);
            const v = padding + ((r + 0.5 + jitterY) / rows) * (1 - padding * 2);
            sites.push([
                Math.max(padding + 0.005, Math.min(1 - padding - 0.005, u)),
                Math.max(padding + 0.005, Math.min(1 - padding - 0.005, v)),
            ]);
        }
    }

    const computeMaxRadiusSq = (poly, px, py) => {
        let maxR2 = 0;
        for (let k = 0; k < poly.length; k += 1) {
            const dx = poly[k][0] - px;
            const dy = poly[k][1] - py;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxR2) maxR2 = d2;
        }
        return maxR2;
    };

    const computeCells = (currentSites) => {
        const box = createUnitBoxPolygon(padding);
        const siteCount = currentSites.length;

        // 超过 160 个种子点时启用均匀空间格网环扫剪枝（数学严格等价，O(N) 生成 400~1000 细粒度战术微地块）
        if (siteCount > 160) {
            const gridDim = Math.max(6, Math.ceil(Math.sqrt(siteCount / 3.2)));
            const cellSize = 1 / gridDim;
            const buckets = Array.from({ length: gridDim * gridDim }, () => []);
            const siteGridCoord = new Array(siteCount);
            for (let idx = 0; idx < siteCount; idx += 1) {
                const [sx, sy] = currentSites[idx];
                const gx = Math.max(0, Math.min(gridDim - 1, Math.floor(sx * gridDim)));
                const gy = Math.max(0, Math.min(gridDim - 1, Math.floor(sy * gridDim)));
                siteGridCoord[idx] = [gx, gy];
                buckets[gy * gridDim + gx].push(idx);
            }

            return currentSites.map(([px, py], i) => {
                const [gx0, gy0] = siteGridCoord[i];
                let poly = box;
                let maxR2 = computeMaxRadiusSq(poly, px, py);

                for (let ring = 0; ring < gridDim; ring += 1) {
                    if (ring >= 2) {
                        const minRingDist = (ring - 1) * cellSize;
                        if (minRingDist * minRingDist > 4 * maxR2 + 1e-6) {
                            break;
                        }
                    }
                    const minX = Math.max(0, gx0 - ring);
                    const maxX = Math.min(gridDim - 1, gx0 + ring);
                    const minY = Math.max(0, gy0 - ring);
                    const maxY = Math.min(gridDim - 1, gy0 + ring);

                    for (let gy = minY; gy <= maxY; gy += 1) {
                        for (let gx = minX; gx <= maxX; gx += 1) {
                            if (ring > 0 && gx > minX && gx < maxX && gy > minY && gy < maxY) {
                                continue;
                            }
                            const bucket = buckets[gy * gridDim + gx];
                            for (let b = 0; b < bucket.length; b += 1) {
                                const j = bucket[b];
                                if (j === i) continue;
                                const [qx, qy] = currentSites[j];
                                const dx = qx - px;
                                const dy = qy - py;
                                if (dx * dx + dy * dy > 4 * maxR2 + 1e-6) continue;
                                poly = clipPolygonByHalfPlane(poly, px, py, qx, qy);
                                if (poly.length < 3) break;
                                maxR2 = computeMaxRadiusSq(poly, px, py);
                            }
                            if (poly.length < 3) break;
                        }
                        if (poly.length < 3) break;
                    }
                    if (poly.length < 3) break;
                }

                const { cx, cy, area } = computePolygonCentroidAndArea(poly);
                return {
                    index: i,
                    site: [px, py],
                    centroid: [cx, cy],
                    area,
                    polygon: poly,
                };
            });
        }

        return currentSites.map(([px, py], i) => {
            let poly = box;
            let maxR2 = computeMaxRadiusSq(poly, px, py);
            for (let j = 0; j < siteCount; j += 1) {
                if (i === j) continue;
                const [qx, qy] = currentSites[j];
                const dx = qx - px;
                const dy = qy - py;
                if (dx * dx + dy * dy > 4 * maxR2 + 1e-6) continue;
                poly = clipPolygonByHalfPlane(poly, px, py, qx, qy);
                if (poly.length < 3) break;
                maxR2 = computeMaxRadiusSq(poly, px, py);
            }
            const { cx, cy, area } = computePolygonCentroidAndArea(poly);
            return {
                index: i,
                site: [px, py],
                centroid: [cx, cy],
                area,
                polygon: poly,
            };
        });
    };

    let cells = computeCells(sites);
    for (let pass = 0; pass < relaxationPasses; pass += 1) {
        sites = cells.map((cell) => [
            Math.max(padding + 0.005, Math.min(1 - padding - 0.005, cell.centroid[0])),
            Math.max(padding + 0.005, Math.min(1 - padding - 0.005, cell.centroid[1])),
        ]);
        cells = computeCells(sites);
    }

    const filtered = cells.filter((cell) => cell.polygon.length >= 3 && cell.area > 1e-5);
    return weldVoronoiVertices(filtered, seedCount > 160 ? 0.00055 : 0.0008);
}

export function extractVoronoiAdjacency(cells, { minEdgeLength = 0.003, snapScale = 2500 } = {}) {
    const edgeMap = new Map();
    const neighborsByIndex = new Map(cells.map((cell) => [cell.index, new Set()]));
    const sharedEdges = [];

    const ptKey = (pt) => `${Math.round(pt[0] * snapScale)}:${Math.round(pt[1] * snapScale)}`;
    const makeEdgeKey = (a, b) => {
        const ka = ptKey(a);
        const kb = ptKey(b);
        return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    };

    cells.forEach((cell) => {
        const poly = cell.polygon;
        for (let i = 0; i < poly.length; i += 1) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (length < minEdgeLength) continue;
            const key = makeEdgeKey(a, b);
            const existing = edgeMap.get(key);
            if (!existing) {
                edgeMap.set(key, { cellIndex: cell.index, a, b, length });
            } else if (existing.cellIndex !== cell.index) {
                neighborsByIndex.get(existing.cellIndex)?.add(cell.index);
                neighborsByIndex.get(cell.index)?.add(existing.cellIndex);
                sharedEdges.push({
                    leftIndex: Math.min(existing.cellIndex, cell.index),
                    rightIndex: Math.max(existing.cellIndex, cell.index),
                    a: existing.a,
                    b: existing.b,
                    length: existing.length,
                    key,
                });
            }
        }
    });

    return {
        neighborsByIndex,
        sharedEdges,
    };
}
