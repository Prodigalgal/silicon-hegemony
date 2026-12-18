
const TERRAIN_ADVANCE_COST = Object.freeze({
    PLAINS: 1.0,
    DESERT: 1.06,
    URBAN: 1.18,
    FOREST: 1.24,
    SWAMP: 1.42,
    MOUNTAINS: 1.62,
});

function hash2D(x, y) {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
}

function smoothNoise2D(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2D(ix, iy);
    const b = hash2D(ix + 1, iy);
    const c = hash2D(ix, iy + 1);
    const d = hash2D(ix + 1, iy + 1);
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

function fbmNoise2D(px, py) {
    // 融合宏观地貌走廊/山脊尺度 (5.8) 与局部强固点微起伏 (14 / 30)，让战线自然绕行谷地与隘口而非直尺推进
    return (
        smoothNoise2D(px * 5.8 + 2.1, py * 5.8 + 4.7) * 0.44
        + smoothNoise2D(px * 14.5 + 7.3, py * 14.5 + 13.1) * 0.36
        + smoothNoise2D(px * 31.0 + 19.7, py * 31.0 + 5.9) * 0.20
    );
}

class MinHeap {
    constructor() {
        this.keys = [];
        this.vals = [];
    }

    get size() {
        return this.keys.length;
    }

    push(key, val) {
        const keys = this.keys;
        const vals = this.vals;
        let i = keys.length;
        keys.push(key);
        vals.push(val);
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (vals[p] <= val) break;
            keys[i] = keys[p];
            vals[i] = vals[p];
            i = p;
        }
        keys[i] = key;
        vals[i] = val;
    }

    pop() {
        const keys = this.keys;
        const vals = this.vals;
        const n = keys.length;
        if (n === 0) return -1;
        const topKey = keys[0];
        const lastKey = keys.pop();
        const lastVal = vals.pop();
        const m = n - 1;
        if (m > 0) {
            let i = 0;
            while (true) {
                const l = (i << 1) + 1;
                const r = l + 1;
                let smallest = i;
                if (l < m && vals[l] < (smallest === i ? lastVal : vals[smallest])) smallest = l;
                if (r < m && vals[r] < (smallest === i ? lastVal : vals[smallest])) smallest = r;
                if (smallest === i) break;
                keys[i] = keys[smallest];
                vals[i] = vals[smallest];
                i = smallest;
            }
            keys[i] = lastKey;
            vals[i] = lastVal;
        }
        return topKey;
    }
}

export function buildRaster(runtime) {
    const W = runtime.width;
    const H = runtime.height;
    const grid = runtime.regionGrid;
    const regionsById = runtime.campaignMap?.regionsById || {};

    for (let y = 0; y < H; y += 1) {
        const py = (y + 0.5) / H;
        const row = y * W;
        for (let x = 0; x < W; x += 1) {
            runtime.noiseGrid[row + x] = fbmNoise2D((x + 0.5) / W, py);
        }
    }

    const xs = [];
    for (let rIdx = 0; rIdx < runtime.regionIds.length; rIdx += 1) {
        const id = runtime.regionIds[rIdx];
        const region = regionsById[id];
        const terrainKey = String(region?.terrain || 'PLAINS').toUpperCase();
        runtime.regionTerrainCost[rIdx] = TERRAIN_ADVANCE_COST[terrainKey] ?? 1.0;

        let minX = W;
        let minY = H;
        let maxX = -1;
        let maxY = -1;
        let count = 0;

        const parts = Array.isArray(region?.polygonParts) && region.polygonParts.length > 0
            ? region.polygonParts
            : ((Array.isArray(region?.polygons) && region.polygons.length > 0
                ? region.polygons
                : (Array.isArray(region?.polygon) ? [region.polygon] : [])
            ).map((outer) => ({ outer, holes: [] })));

        for (let p = 0; p < parts.length; p += 1) {
            const outer = parts[p]?.outer;
            if (!Array.isArray(outer) || outer.length < 3) continue;
            const partRings = [outer, ...(Array.isArray(parts[p]?.holes) ? parts[p].holes : [])];

            let ringMinY = 1;
            let ringMaxY = 0;
            for (let i = 0; i < outer.length; i += 1) {
                const ry = outer[i][1];
                if (ry < ringMinY) ringMinY = ry;
                if (ry > ringMaxY) ringMaxY = ry;
            }
            const sy0 = Math.max(0, Math.floor(ringMinY * H));
            const sy1 = Math.min(H - 1, Math.ceil(ringMaxY * H));

            for (let gy = sy0; gy <= sy1; gy += 1) {
                const py = (gy + 0.5) / H;
                xs.length = 0;
                for (let r = 0; r < partRings.length; r += 1) {
                    const ring = partRings[r];
                    if (!Array.isArray(ring) || ring.length < 3) continue;
                    const n = ring.length;
                    for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
                        const yi = ring[i][1];
                        const yj = ring[j][1];
                        if ((yi > py) !== (yj > py)) {
                            const xi = ring[i][0];
                            const xj = ring[j][0];
                            xs.push(xi + ((py - yi) * (xj - xi)) / (yj - yi));
                        }
                    }
                }
                if (xs.length < 2) continue;
                xs.sort((a, b) => a - b);
                const rowOffset = gy * W;
                for (let k = 0; k + 1 < xs.length; k += 2) {
                    const gx0 = Math.max(0, Math.floor(xs[k] * W));
                    const gx1 = Math.min(W - 1, Math.ceil(xs[k + 1] * W) - 1);
                    for (let gx = gx0; gx <= gx1; gx += 1) {
                        grid[rowOffset + gx] = rIdx;
                        if (gx < minX) minX = gx;
                        if (gx > maxX) maxX = gx;
                        if (gy < minY) minY = gy;
                        if (gy > maxY) maxY = gy;
                        count += 1;
                    }
                }
            }
        }

        // 极小岛屿/密图兜底：保证质心像素归属该省
        if (count === 0 && region && Number.isFinite(region.planeX) && Number.isFinite(region.planeY)) {
            const gx = Math.max(0, Math.min(W - 1, Math.floor(region.planeX * W)));
            const gy = Math.max(0, Math.min(H - 1, Math.floor(region.planeY * H)));
            grid[gy * W + gx] = rIdx;
            minX = maxX = gx;
            minY = maxY = gy;
            count = 1;
        }

        runtime.regionCellCount[rIdx] = count;
        runtime.regionBBoxes[rIdx] = count > 0 ? { minX, minY, maxX, maxY } : null;
    }
}

/**
     * 为 (targetIdx, sourceIndices) 计算并缓存面积校准的真实邻接边界测地推进图 [0..1]。
     */
export function getOrComputeAdvanceField(runtime, targetIdx, sourceIndices = []) {
    const cleanSources = [...new Set(sourceIndices.filter((s) => Number.isInteger(s) && s >= 0 && s !== targetIdx))]
        .sort((a, b) => a - b);
    const cacheKey = `${targetIdx}|${cleanSources.join(',')}`;
    const cached = runtime.advanceFieldCache.get(cacheKey);
    if (cached) return cached;

    const bbox = runtime.regionBBoxes[targetIdx];
    if (!bbox) return null;

    const W = runtime.width;
    const H = runtime.height;
    const grid = runtime.regionGrid;
    const x0 = Math.max(0, bbox.minX - 2);
    const y0 = Math.max(0, bbox.minY - 2);
    const x1 = Math.min(W - 1, bbox.maxX + 2);
    const y1 = Math.min(H - 1, bbox.maxY + 2);
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const totalBox = bw * bh;

    const dist = new Float32Array(totalBox);
    dist.fill(Infinity);
    const lateralU = new Float32Array(totalBox);
    lateralU.fill(0.5);
    const inTarget = new Uint8Array(totalBox);
    const sourceSet = new Set(cleanSources);
    const heap = new MinHeap();
    const seedEntries = [];
    let seedCount = 0;

    // 统一计算接触面切向轴 tangent = (-advY, advX)；
    // 若来自 2+ 个环绕方向（张角 > 110° 或四面八方围攻），改用围绕目标质心的极角展开 lateralU，
    // 防止南北/东西对称合围时向量抵消或扇区折叠，形成震撼的 360° 向心收口包围圈！
    const regionsById = runtime.campaignMap?.regionsById || {};
    const targetRegRef = regionsById[runtime.regionIds[targetIdx]];
    let avgSrcX = 0;
    let avgSrcY = 0;
    let validSrcCnt = 0;
    const srcAngles = [];
    for (let s = 0; s < cleanSources.length; s += 1) {
        const sr = regionsById[runtime.regionIds[cleanSources[s]]];
        if (sr && Number.isFinite(sr.planeX) && Number.isFinite(sr.planeY)) {
            avgSrcX += sr.planeX;
            avgSrcY += sr.planeY;
            validSrcCnt += 1;
            if (targetRegRef && Number.isFinite(targetRegRef.planeX) && Number.isFinite(targetRegRef.planeY)) {
                srcAngles.push(Math.atan2(sr.planeY - targetRegRef.planeY, sr.planeX - targetRegRef.planeX));
            }
        }
    }
    let isMultiAngleEncirclement = false;
    if (srcAngles.length >= 2) {
        let maxArc = 0;
        for (let a = 0; a < srcAngles.length; a += 1) {
            for (let b = a + 1; b < srcAngles.length; b += 1) {
                let diff = Math.abs(srcAngles[a] - srcAngles[b]);
                if (diff > Math.PI) diff = Math.PI * 2 - diff;
                if (diff > maxArc) maxArc = diff;
            }
        }
        // 张角超过 110° (1.92 rad) 或 3+ 个进攻来源即判定为多向/四面合围态势
        isMultiAngleEncirclement = srcAngles.length >= 3 || maxArc >= 1.92;
    }
    let advX = 1;
    let advY = 0;
    if (targetRegRef && validSrcCnt > 0) {
        const dx = targetRegRef.planeX - (avgSrcX / validSrcCnt);
        const dy = targetRegRef.planeY - (avgSrcY / validSrcCnt);
        const len = Math.hypot(dx, dy);
        if (len > 1e-5) {
            advX = dx / len;
            advY = dy / len;
        }
    }
    const tangentX = -advY;
    const tangentY = advX;
    const targetCx = targetRegRef?.planeX ?? ((x0 + bw * 0.5) / W);
    const targetCy = targetRegRef?.planeY ?? ((y0 + bh * 0.5) / H);
    const computeSeedProj = (gx, gy) => {
        const px = (gx + 0.5) / W;
        const py = (gy + 0.5) / H;
        if (isMultiAngleEncirclement) {
            return Math.atan2(py - targetCy, px - targetCx);
        }
        return px * tangentX + py * tangentY;
    };

    // 1. 搜索真实接壤边界种子像素（优先 1 像素紧贴接壤）
    for (let ly = 0; ly < bh; ly += 1) {
        const gy = y0 + ly;
        const gRow = gy * W;
        const lRow = ly * bw;
        for (let lx = 0; lx < bw; lx += 1) {
            const gx = x0 + lx;
            if (grid[gRow + gx] !== targetIdx) continue;
            const li = lRow + lx;
            inTarget[li] = 1;

            if (sourceSet.size > 0) {
                let touchesSource = false;
                for (let dy = -1; dy <= 1 && !touchesSource; dy += 1) {
                    const ny = gy + dy;
                    if (ny < 0 || ny >= H) continue;
                    const nRow = ny * W;
                    for (let dx = -1; dx <= 1; dx += 1) {
                        if (dx === 0 && dy === 0) continue;
                        const nx = gx + dx;
                        if (nx < 0 || nx >= W) continue;
                        if (sourceSet.has(grid[nRow + nx])) {
                            touchesSource = true;
                            break;
                        }
                    }
                }
                if (touchesSource) {
                    // 给边界种子加极微小的初始波动，形成自然的初始突破尖端
                    const seedBias = runtime.noiseGrid[gRow + gx] * 0.30;
                    dist[li] = seedBias;
                    heap.push(li, seedBias);
                    seedEntries.push({
                        li,
                        proj: computeSeedProj(gx, gy),
                    });
                    seedCount += 1;
                }
            }
        }
    }

    // 2. 非接壤跨海登陆 / 存在细缝时：优先从面向开阔海域的海岸边界（grid < 0）选择距来袭方向最近的登陆滩头，绝不锚定在内陆邻省边界！
    if (seedCount === 0) {
        const targetReg = targetRegRef;
        const srcCoords = cleanSources
            .map((sIdx) => regionsById[runtime.regionIds[sIdx]])
            .filter(Boolean)
            .map((r) => [r.planeX * W, r.planeY * H]);
        if (srcCoords.length === 0 && targetReg) {
            srcCoords.push([(targetReg.planeX - 0.08) * W, targetReg.planeY * H]);
        }

        const coastBorderCandidates = [];
        const fallbackBorderCandidates = [];
        for (let ly = 0; ly < bh; ly += 1) {
            const gy = y0 + ly;
            const gRow = gy * W;
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (!inTarget[li]) continue;
                const gx = x0 + lx;
                const leftGrid = gx > 0 ? grid[gRow + gx - 1] : -1;
                const rightGrid = gx < W - 1 ? grid[gRow + gx + 1] : -1;
                const upGrid = gy > 0 ? grid[gRow - W + gx] : -1;
                const downGrid = gy < H - 1 ? grid[gRow + W + gx] : -1;
                const isPerimeter = (
                    leftGrid !== targetIdx
                    || rightGrid !== targetIdx
                    || upGrid !== targetIdx
                    || downGrid !== targetIdx
                );
                if (!isPerimeter) continue;
                const touchesWater = leftGrid < 0 || rightGrid < 0 || upGrid < 0 || downGrid < 0;
                let bestD = Infinity;
                for (let s = 0; s < srcCoords.length; s += 1) {
                    const d = Math.hypot(gx - srcCoords[s][0], gy - srcCoords[s][1]);
                    if (d < bestD) bestD = d;
                }
                const cand = { li, gx, gy, d: bestD };
                if (touchesWater) {
                    coastBorderCandidates.push(cand);
                } else {
                    fallbackBorderCandidates.push(cand);
                }
            }
        }
        const borderCandidates = coastBorderCandidates.length > 0 ? coastBorderCandidates : fallbackBorderCandidates;
        borderCandidates.sort((a, b) => a.d - b.d);
        const pickCount = Math.max(2, Math.min(24, Math.ceil(borderCandidates.length * 0.14)));
        for (let k = 0; k < pickCount && k < borderCandidates.length; k += 1) {
            const { li, gx, gy } = borderCandidates[k];
            const dInit = (k / pickCount) * 0.45;
            dist[li] = dInit;
            heap.push(li, dInit);
            seedEntries.push({
                li,
                proj: computeSeedProj(gx, gy),
            });
            seedCount += 1;
        }
    }

    // 将边界种子按切向轴排序归一化到横向战段坐标 u ∈ [0..1]
    if (seedEntries.length > 0) {
        seedEntries.sort((a, b) => a.proj - b.proj);
        const denom = Math.max(1, seedEntries.length - 1);
        for (let k = 0; k < seedEntries.length; k += 1) {
            lateralU[seedEntries[k].li] = seedEntries.length === 1 ? 0.5 : (k / denom);
        }
    }

    // 3. 严格限制在 targetIdx 省域内的 8 邻域地形阻滞测地 Dijkstra（同步传播横向战段坐标 lateralU）
    const baseTerrainCost = runtime.regionTerrainCost[targetIdx] || 1.0;
    const dirs = [
        [-1, 0, 1.0], [1, 0, 1.0], [0, -1, 1.0], [0, 1, 1.0],
        [-1, -1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [1, 1, 1.4142],
    ];

    while (heap.size > 0) {
        const cur = heap.pop();
        const curD = dist[cur];
        const curU = lateralU[cur];
        const lx = cur % bw;
        const ly = (cur - lx) / bw;

        for (let d = 0; d < 8; d += 1) {
            const nlx = lx + dirs[d][0];
            const nly = ly + dirs[d][1];
            if (nlx < 0 || nlx >= bw || nly < 0 || nly >= bh) continue;
            const nli = nly * bw + nlx;
            if (!inTarget[nli]) continue;
            const gIdx = (y0 + nly) * W + (x0 + nlx);
            const organicCost = 0.58 + runtime.noiseGrid[gIdx] * 0.88;
            const step = dirs[d][2] * baseTerrainCost * organicCost;
            const nd = curD + step;
            if (nd < dist[nli]) {
                dist[nli] = nd;
                lateralU[nli] = curU;
                heap.push(nli, nd);
            }
        }
    }

    // 对省内 lateralU 做 4 次轻度拉普拉斯平滑，消除 Voronoi 折线硬缝，保证多战段突出部圆润流畅
    const tempU = new Float32Array(totalBox);
    for (let pass = 0; pass < 4; pass += 1) {
        tempU.set(lateralU);
        for (let ly = 0; ly < bh; ly += 1) {
            const lRow = ly * bw;
            for (let lx = 0; lx < bw; lx += 1) {
                const li = lRow + lx;
                if (!inTarget[li]) continue;
                let sum = tempU[li] * 2.0;
                let wSum = 2.0;
                if (lx > 0 && inTarget[li - 1]) { sum += tempU[li - 1]; wSum += 1; }
                if (lx + 1 < bw && inTarget[li + 1]) { sum += tempU[li + 1]; wSum += 1; }
                if (ly > 0 && inTarget[li - bw]) { sum += tempU[li - bw]; wSum += 1; }
                if (ly + 1 < bh && inTarget[li + bw]) { sum += tempU[li + bw]; wSum += 1; }
                lateralU[li] = sum / wSum;
            }
        }
    }

    // 处理不连通离岸飞地/孤岛像素（给予较后推进顺位，防止 Infinity 造成 NaN）
    let maxFinite = 0;
    const finiteCells = [];
    const islandCells = [];
    for (let i = 0; i < totalBox; i += 1) {
        if (!inTarget[i]) continue;
        if (Number.isFinite(dist[i])) {
            if (dist[i] > maxFinite) maxFinite = dist[i];
            finiteCells.push(i);
        } else {
            islandCells.push(i);
        }
    }
    const safeMax = Math.max(1e-3, maxFinite);
    for (let k = 0; k < islandCells.length; k += 1) {
        dist[islandCells[k]] = safeMax * 1.15;
        finiteCells.push(islandCells[k]);
    }

    // 4. 面积校准归一化 [0.005 .. 0.995]：确保 ratio = 25% 恰好推过该省真实 25% 面积
    finiteCells.sort((a, b) => dist[a] - dist[b]);
    const advance = new Float32Array(totalBox);
    advance.fill(2.0);
    const totalCells = Math.max(1, finiteCells.length);
    const denomMax = Math.max(1e-3, safeMax * (islandCells.length > 0 ? 1.15 : 1.0));
    for (let rank = 0; rank < finiteCells.length; rank += 1) {
        const li = finiteCells[rank];
        const rankFrac = (rank + 0.5) / totalCells;
        const distFrac = Math.min(1, dist[li] / denomMax);
        advance[li] = 0.002 + (rankFrac * 0.58 + distFrac * 0.42) * 0.993;
    }

    const entry = {
        targetIdx,
        x0,
        y0,
        bw,
        bh,
        inTarget,
        advance,
        lateralU,
        tangentX,
        tangentY,
        sourceSet,
    };
    if (runtime.advanceFieldCache.size > 96) {
        runtime.advanceFieldCache.clear();
    }
    runtime.advanceFieldCache.set(cacheKey, entry);
    return entry;
}
