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
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}

function pointInRing(px, py, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const xi = ring[i][0];
        const yi = ring[i][1];
        const xj = ring[j][0];
        const yj = ring[j][1];
        if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

export function rasterizeBaseLandmask(frontlineEngine) {
    const tilesById = frontlineEngine.campaignMap?.tilesById || {};
    const W = frontlineEngine.width;
    const H = frontlineEngine.height;

    for (let gy = 0; gy < H; gy += 1) {
        const py = (gy + 0.5) / H;
        const row = gy * W;
        for (let gx = 0; gx < W; gx += 1) {
            const px = (gx + 0.5) / W;
            const n1 = smoothNoise2D(px * 26.0 + 3.1, py * 16.5 + 7.4);
            const n2 = smoothNoise2D(px * 58.0 + 11.7, py * 37.0 + 2.3);
            frontlineEngine.noiseGrid[row + gx] = (n1 * 0.65 + n2 * 0.35) * 2 - 1;
        }
    }

    for (let tIdx = 0; tIdx < frontlineEngine.regionIds.length; tIdx += 1) {
        const tile = tilesById[frontlineEngine.regionIds[tIdx]];
        const poly = tile?.polygon;
        if (!Array.isArray(poly) || poly.length < 3) continue;
        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (let i = 0; i < poly.length; i += 1) {
            const [x, y] = poly[i];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        const x0 = Math.max(0, Math.floor(minX * W) - 1);
        const x1 = Math.min(W - 1, Math.ceil(maxX * W) + 1);
        const y0 = Math.max(0, Math.floor(minY * H) - 1);
        const y1 = Math.min(H - 1, Math.ceil(maxY * H) + 1);
        for (let gy = y0; gy <= y1; gy += 1) {
            const py = (gy + 0.5) / H;
            const row = gy * W;
            for (let gx = x0; gx <= x1; gx += 1) {
                if (frontlineEngine.regionGrid[row + gx] >= 0) continue;
                const px = (gx + 0.5) / W;
                if (pointInRing(px, py, poly)) {
                    frontlineEngine.regionGrid[row + gx] = tIdx;
                }
            }
        }
    }
}

/**
 * 聚合所有真实交火源：
 * 1. 微地块交火 (`tacticalTiles.combatByTileId`)
 * 2. 宏观省域进攻 (`sandbox.occupation.byTerritoryId`，彻底修复 AI `ASSAULT_TERRITORY` 无动态战线的问题！)
 */
export function collectUnifiedTileCombats(frontlineEngine, tacticalTiles, sandbox) {
    const result = new Map();
    const tilesById = frontlineEngine.campaignMap?.tilesById || {};
    const regionsById = frontlineEngine.campaignMap?.regionsById || {};
    const tileAdj = frontlineEngine.campaignMap?.tileAdjacencyById || {};
    const ownerByTileId = tacticalTiles?.ownerByTileId || {};
    const rawCombat = tacticalTiles?.combatByTileId || {};

    for (const tid in rawCombat) {
        if (!Object.hasOwn(rawCombat, tid)) continue;
        const c = rawCombat[tid];
        if (!c?.attackerFactionId) continue;
        const axes = [];
        const srcList = Array.isArray(c.sourceTileIds) ? c.sourceTileIds : [];
        const dst = tilesById[tid];
        if (!dst) continue;
        for (let i = 0; i < srcList.length; i += 1) {
            const src = tilesById[srcList[i]];
            if (!src) continue;
            const dx = dst.planeX - src.planeX;
            const dy = dst.planeY - src.planeY;
            const len = Math.hypot(dx, dy) || 1;
            axes.push({ dx: dx / len, dy: dy / len });
        }
        if (axes.length === 0) axes.push({ dx: 1, dy: 0 });
        result.set(tid, {
            attackerFactionId: c.attackerFactionId,
            progress: Math.max(0.05, Math.min(0.96, Number(c.progress) || 0.12)),
            momentum: Number.isFinite(Number(c.momentum)) ? Number(c.momentum) : 0.35,
            axes,
        });
    }

    // 将宏观省域交火 (ASSAULT_TERRITORY) 映射到该省与攻方接壤的前沿微地块及按推进深度递进的内陆格
    const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
    for (const sid in occByTerritory) {
        if (!Object.hasOwn(occByTerritory, sid)) continue;
        const occ = occByTerritory[sid];
        if (!occ?.contested || !occ.progressByFactionId) continue;
        const reg = regionsById[sid];
        if (!reg?.tileIds?.length) continue;

        const contenders = Object.entries(occ.progressByFactionId)
            .filter(([fid, p]) => fid && Number(p) > 0.015 && fid !== occ.controllerFactionId)
            .sort((a, b) => Number(b[1]) - Number(a[1]));
        if (contenders.length === 0) continue;

        const [atkId, rawMacroProg] = contenders[0];
        const macroProg = Math.max(0.06, Math.min(0.96, Number(rawMacroProg) || 0.1));

        // 找到所有紧贴该省的攻方微地块作为进攻源头
        const atkBorderSources = [];
        const borderTiles = [];
        for (let i = 0; i < reg.tileIds.length; i += 1) {
            const tid = reg.tileIds[i];
            if (ownerByTileId[tid] === atkId) continue;
            const nbs = tileAdj[tid] || [];
            const adjAtk = nbs.filter((nb) => ownerByTileId[nb] === atkId);
            if (adjAtk.length > 0) {
                borderTiles.push({ tid, adjAtk });
                adjAtk.forEach((s) => atkBorderSources.push(s));
            }
        }

        const srcCenter = (() => {
            if (atkBorderSources.length > 0) {
                let sx = 0;
                let sy = 0;
                let cnt = 0;
                atkBorderSources.forEach((s) => {
                    const t = tilesById[s];
                    if (t) { sx += t.planeX; sy += t.planeY; cnt += 1; }
                });
                if (cnt > 0) return [sx / cnt, sy / cnt];
            }
            // 回退：找最近的攻方微地块质心
            let best = null;
            let bestD = Infinity;
            for (const tid in ownerByTileId) {
                if (ownerByTileId[tid] !== atkId) continue;
                const t = tilesById[tid];
                if (!t) continue;
                const d = Math.hypot(t.planeX - reg.planeX, t.planeY - reg.planeY);
                if (d < bestD) { bestD = d; best = t; }
            }
            return best ? [best.planeX, best.planeY] : [reg.planeX - 0.05, reg.planeY];
        })();

        // 计算该省每个非攻方微地块沿进攻方向的归一化深度 [0..1]，根据 macroProg 连续推进吞噬多个微地块！
        const dirX = reg.planeX - srcCenter[0];
        const dirY = reg.planeY - srcCenter[1];
        const dirLen = Math.hypot(dirX, dirY) || 1;
        const ux = dirX / dirLen;
        const uy = dirY / dirLen;

        const scoredTiles = [];
        let minProj = Infinity;
        let maxProj = -Infinity;
        for (let i = 0; i < reg.tileIds.length; i += 1) {
            const tid = reg.tileIds[i];
            if (result.has(tid) || ownerByTileId[tid] === atkId) continue;
            const tile = tilesById[tid];
            if (!tile) continue;
            const proj = (tile.planeX - srcCenter[0]) * ux + (tile.planeY - srcCenter[1]) * uy;
            if (proj < minProj) minProj = proj;
            if (proj > maxProj) maxProj = proj;
            scoredTiles.push({ tid, proj });
        }
        const span = Math.max(0.01, maxProj - minProj);
        scoredTiles.forEach(({ tid, proj }) => {
            const normPos = (proj - minProj) / span; // 0 = 最靠前线，1 = 最深纵深
            // 将省域推进百分比映射到该微地块的局部推进占比 [0..1]
            const localStart = normPos * 0.72;
            const localEnd = Math.min(1.0, localStart + 0.34);
            const localProg = (macroProg - localStart) / Math.max(0.08, localEnd - localStart);
            if (localProg > 0.04) {
                result.set(tid, {
                    attackerFactionId: atkId,
                    progress: Math.max(0.10, Math.min(0.98, localProg)),
                    momentum: occ.frontTrend === 'pushed_back' ? -0.35 : 0.45,
                    axes: [{ dx: ux, dy: uy }],
                });
            }
        });

        // 确保即使推进初期 (macroProg 仅 5%~12%)，紧贴敌方的第一排边界格也有清晰可见的推进战线
        if (borderTiles.length > 0 && macroProg < 0.25) {
            borderTiles.forEach(({ tid, adjAtk }) => {
                if (result.has(tid)) return;
                const dst = tilesById[tid];
                const src = tilesById[adjAtk[0]];
                if (!dst || !src) return;
                const dx = dst.planeX - src.planeX;
                const dy = dst.planeY - src.planeY;
                const l = Math.hypot(dx, dy) || 1;
                result.set(tid, {
                    attackerFactionId: atkId,
                    progress: Math.max(0.18, Math.min(0.55, macroProg * 2.4)),
                    momentum: 0.4,
                    axes: [{ dx: dx / l, dy: dy / l }],
                });
            });
        }
    }

    return result;
}
