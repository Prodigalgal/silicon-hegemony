/**
 * @file tacticalTileSubdivider.js
 * @description 路线 A 双层领土地图构建器（纯正规则六边形微地块 + 行政大省聚簇）：
 *              1. 先在沙盘等距空间生成 280~680 块严格共边、零拉伸变形的标准尖顶六边形微地块 (Hex Tactical Tiles)；
 *              2. 通过紧凑度优先的多源区域生长，将每 5~8 块连续六边形聚簇为 1 个宏观行政大省 (Macro State)；
 *              3. 自动抽取每个行政大省的精确外轮廓多边形、城市核心格 (hubTileId)、省界共享矢量边、
 *                 微地块级轴向坐标 (q, r)、地形/海拔/江河与跨省铁路干线。
 */

import { computePolygonCentroidAndArea } from './campaignMapVoronoi.js';
import { buildRegularHexLattice, hexDistance } from './hexGridMath.js';
import {
    carveCampaignLandmass,
    classifyTerrainAndElevation,
    generateRiverChains,
} from './campaignMapFeatures.js';

export const DEFAULT_TILES_PER_STATE = 6;
const VERTEX_SNAP_SCALE = 10000;

function round5(v) {
    return Number((Number(v) || 0).toFixed(5));
}

function ptKey(pt) {
    return `${Math.round(pt[0] * VERTEX_SNAP_SCALE)}:${Math.round(pt[1] * VERTEX_SNAP_SCALE)}`;
}

function signedPolyArea(poly) {
    let area2 = 0;
    for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        area2 += a[0] * b[1] - b[0] * a[1];
    }
    return area2 * 0.5;
}

function ensureCcwRing(poly) {
    if (!Array.isArray(poly) || poly.length < 3) return [];
    return signedPolyArea(poly) < 0 ? [...poly].reverse() : poly;
}

/**
 * 选取空间分散度最高的 K 个种子格，作为宏观行政大省的生长核心。
 */
function pickFarthestStateSeeds(landCells, targetStateCount, rng) {
    const count = Math.max(1, Math.min(landCells.length, targetStateCount));
    const seeds = [];
    const firstIdx = Math.floor(rng() * landCells.length) % landCells.length;
    seeds.push(landCells[firstIdx]);

    const minDistSq = new Float64Array(landCells.length);
    for (let i = 0; i < landCells.length; i += 1) {
        const dx = landCells[i].centroid[0] - seeds[0].centroid[0];
        const dy = landCells[i].centroid[1] - seeds[0].centroid[1];
        minDistSq[i] = dx * dx + dy * dy;
    }

    while (seeds.length < count) {
        let bestIdx = -1;
        let bestScore = -1;
        for (let i = 0; i < landCells.length; i += 1) {
            const d2 = minDistSq[i];
            if (d2 <= 0) continue;
            // 引入极轻度确定性扰动打破对称，避免棋盘感
            const score = d2 * (0.94 + rng() * 0.12);
            if (score > bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        if (bestIdx < 0) break;
        const chosen = landCells[bestIdx];
        seeds.push(chosen);
        minDistSq[bestIdx] = 0;
        for (let i = 0; i < landCells.length; i += 1) {
            if (minDistSq[i] <= 0) continue;
            const dx = landCells[i].centroid[0] - chosen.centroid[0];
            const dy = landCells[i].centroid[1] - chosen.centroid[1];
            const d2 = dx * dx + dy * dy;
            if (d2 < minDistSq[i]) minDistSq[i] = d2;
        }
    }
    return seeds;
}

/**
 * 将细粒度陆地微地块聚簇为 targetStateCount 个连通、紧凑且规模均衡的行政大省。
 */
function clusterLandTilesIntoStates(landCells, tileAdjIndices, targetStateCount, rng) {
    const cellByIndex = new Map(landCells.map((c) => [c.index, c]));
    const seeds = pickFarthestStateSeeds(landCells, targetStateCount, rng);
    const stateIdxByTile = new Map();
    const stateMembers = seeds.map((seedCell, sIdx) => {
        stateIdxByTile.set(seedCell.index, sIdx);
        return [seedCell.index];
    });
    const stateFrontiers = seeds.map((seedCell) => new Set(
        (tileAdjIndices.get(seedCell.index) || []).filter((nb) => !stateIdxByTile.has(nb)),
    ));

    const totalLand = landCells.length;
    const avgPerState = totalLand / Math.max(1, seeds.length);
    let assignedCount = seeds.length;

    while (assignedCount < totalLand) {
        let chosenState = -1;
        let fewestMembers = Infinity;
        for (let s = 0; s < stateMembers.length; s += 1) {
            const frontier = stateFrontiers[s];
            // 清理已被他省认领的候选格
            for (const cand of frontier) {
                if (stateIdxByTile.has(cand)) frontier.delete(cand);
            }
            if (frontier.size === 0) continue;
            if (stateMembers[s].length < fewestMembers) {
                fewestMembers = stateMembers[s].length;
                chosenState = s;
            }
        }
        if (chosenState < 0) break;

        const seedCell = seeds[chosenState];
        const seedPt = seedCell.centroid;
        const frontier = stateFrontiers[chosenState];
        let bestTileIdx = -1;
        let bestScore = Infinity;
        for (const candIdx of frontier) {
            const cell = cellByIndex.get(candIdx);
            if (!cell) continue;
            const dist = Number.isInteger(cell.q) && Number.isInteger(seedCell.q)
                ? hexDistance(cell, seedCell) * 0.04
                : Math.hypot(cell.centroid[0] - seedPt[0], cell.centroid[1] - seedPt[1]);
            // 优先吸纳与本省共享多条六角边的微地块，形成圆润紧凑、不细长曲折的行政大省
            let sharedCount = 0;
            const nbs = tileAdjIndices.get(candIdx) || [];
            for (let k = 0; k < nbs.length; k += 1) {
                if (stateIdxByTile.get(nbs[k]) === chosenState) sharedCount += 1;
            }
            const compactScore = dist - sharedCount * 0.022;
            if (compactScore < bestScore) {
                bestScore = compactScore;
                bestTileIdx = candIdx;
            }
        }
        if (bestTileIdx < 0) {
            frontier.clear();
            continue;
        }

        frontier.delete(bestTileIdx);
        stateIdxByTile.set(bestTileIdx, chosenState);
        stateMembers[chosenState].push(bestTileIdx);
        assignedCount += 1;

        const nextNbs = tileAdjIndices.get(bestTileIdx) || [];
        for (let k = 0; k < nextNbs.length; k += 1) {
            const nb = nextNbs[k];
            if (!stateIdxByTile.has(nb)) {
                frontier.add(nb);
            }
        }
    }

    // 兜底：若群岛地貌存在未与种子同岛的残余陆地微地块，新建或并入最近陆省
    landCells.forEach((cell) => {
        if (stateIdxByTile.has(cell.index)) return;
        const adjOwner = (tileAdjIndices.get(cell.index) || [])
            .map((nb) => stateIdxByTile.get(nb))
            .find((sid) => Number.isInteger(sid));
        if (Number.isInteger(adjOwner)) {
            stateIdxByTile.set(cell.index, adjOwner);
            stateMembers[adjOwner].push(cell.index);
            return;
        }
        let nearest = 0;
        let bestD = Infinity;
        for (let s = 0; s < seeds.length; s += 1) {
            const d = Math.hypot(cell.centroid[0] - seeds[s].centroid[0], cell.centroid[1] - seeds[s].centroid[1]);
            if (d < bestD && stateMembers[s].length < avgPerState * 2) {
                bestD = d;
                nearest = s;
            }
        }
        stateIdxByTile.set(cell.index, nearest);
        stateMembers[nearest].push(cell.index);
    });

    // 确保每个省内连通：若某省因地形被割裂成多块，将小碎块归并给邻接大省
    for (let s = 0; s < stateMembers.length; s += 1) {
        const members = stateMembers[s];
        if (members.length <= 1) continue;
        const memberSet = new Set(members);
        const visited = new Set();
        const comps = [];
        for (const tIdx of members) {
            if (visited.has(tIdx)) continue;
            const comp = [];
            const q = [tIdx];
            visited.add(tIdx);
            while (q.length > 0) {
                const cur = q.shift();
                comp.push(cur);
                for (const nb of tileAdjIndices.get(cur) || []) {
                    if (memberSet.has(nb) && !visited.has(nb)) {
                        visited.add(nb);
                        q.push(nb);
                    }
                }
            }
            comps.push(comp);
        }
        if (comps.length <= 1) continue;
        comps.sort((a, b) => b.length - a.length);
        for (let c = 1; c < comps.length; c += 1) {
            const orphan = comps[c];
            let targetState = -1;
            for (const tIdx of orphan) {
                for (const nb of tileAdjIndices.get(tIdx) || []) {
                    const nbState = stateIdxByTile.get(nb);
                    if (Number.isInteger(nbState) && nbState !== s) {
                        targetState = nbState;
                        break;
                    }
                }
                if (targetState >= 0) break;
            }
            if (targetState >= 0) {
                orphan.forEach((tIdx) => {
                    stateIdxByTile.set(tIdx, targetState);
                    stateMembers[targetState].push(tIdx);
                });
                stateMembers[s] = stateMembers[s].filter((tIdx) => !orphan.includes(tIdx));
            }
        }
    }

    // 过滤空省并重排连续索引
    const compactStates = [];
    const remappedByTile = new Map();
    stateMembers.forEach((members) => {
        if (members.length === 0) return;
        const nextIdx = compactStates.length;
        compactStates.push(members);
        members.forEach((tIdx) => remappedByTile.set(tIdx, nextIdx));
    });

    return {
        stateMembers: compactStates,
        stateIdxByTile: remappedByTile,
    };
}

/**
 * 取消所有省内共享反向边，严格抽出行政大省的外轮廓闭合多边形。
 */
function extractStateOuterPolygon(memberCells) {
    const directed = new Map();
    const coordByKey = new Map();

    memberCells.forEach((cell) => {
        const ring = ensureCcwRing(cell.polygon);
        for (let i = 0; i < ring.length; i += 1) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            const ka = ptKey(a);
            const kb = ptKey(b);
            if (ka === kb) continue;
            coordByKey.set(ka, a);
            coordByKey.set(kb, b);
            const revKey = `${kb}->${ka}`;
            if (directed.has(revKey)) {
                directed.delete(revKey);
            } else {
                directed.set(`${ka}->${kb}`, { ka, kb });
            }
        }
    });

    const outAdj = new Map();
    directed.forEach(({ ka, kb }) => {
        if (!outAdj.has(ka)) outAdj.set(ka, []);
        outAdj.get(ka).push(kb);
    });

    const used = new Set();
    const rings = [];
    directed.forEach(({ ka, kb }, edgeId) => {
        if (used.has(edgeId)) return;
        const ringKeys = [ka];
        used.add(edgeId);
        let cur = kb;
        let guard = 0;
        while (cur !== ka && guard < 4096) {
            guard += 1;
            ringKeys.push(cur);
            const nextList = outAdj.get(cur) || [];
            let picked = null;
            for (let i = 0; i < nextList.length; i += 1) {
                const cand = nextList[i];
                const nextId = `${cur}->${cand}`;
                if (!used.has(nextId)) {
                    used.add(nextId);
                    picked = cand;
                    break;
                }
            }
            if (!picked) break;
            cur = picked;
        }
        if (ringKeys.length >= 3) {
            const pts = ringKeys.map((k) => {
                const pt = coordByKey.get(k);
                return [round5(pt[0]), round5(pt[1])];
            });
            rings.push({
                pts,
                absArea: Math.abs(signedPolyArea(pts)),
            });
        }
    });

    rings.sort((a, b) => b.absArea - a.absArea);
    if (rings.length === 0) {
        const fallback = memberCells[0]?.polygon || [[0.45, 0.45], [0.55, 0.45], [0.5, 0.55]];
        return fallback.map(([x, y]) => [round5(x), round5(y)]);
    }
    return rings[0].pts;
}

/**
 * 构建路线 A 双层地图核心拓扑：细粒度战术微地块 + 宏观行政大省。
 */
export function buildTwoTierTacticalMap({
    safeRegionCount,
    safeArchetype,
    seedInt,
    rng,
    tilesPerState = DEFAULT_TILES_PER_STATE,
}) {
    const targetTileCount = Math.max(
        safeRegionCount * 3,
        Math.min(680, Math.round(safeRegionCount * tilesPerState)),
    );
    const {
        cells: rawCells,
        neighborsByIndex,
        sharedEdges,
        hexLayout,
    } = buildRegularHexLattice({
        targetLandCount: targetTileCount,
        fillRatio: safeArchetype === 'archipelago' ? 0.36 : 0.64,
    });
    const { landSet } = carveCampaignLandmass(
        rawCells,
        neighborsByIndex,
        targetTileCount,
        seedInt,
        safeArchetype,
    );

    const landCells = rawCells.filter((c) => landSet.has(c.index));
    const cellByIndex = new Map(landCells.map((c) => [c.index, c]));

    const tileAdjIndices = new Map(landCells.map((c) => [c.index, []]));
    sharedEdges.forEach((edge) => {
        if (landSet.has(edge.leftIndex) && landSet.has(edge.rightIndex)) {
            tileAdjIndices.get(edge.leftIndex).push(edge.rightIndex);
            tileAdjIndices.get(edge.rightIndex).push(edge.leftIndex);
        }
    });

    const { terrainByIndex, elevationByIndex, isCoastByIndex } = classifyTerrainAndElevation(
        landCells,
        landSet,
        neighborsByIndex,
        seedInt,
    );
    const { rivers, riverEdgePairs } = generateRiverChains(landSet, sharedEdges, cellByIndex, elevationByIndex, rng);

    const { stateMembers, stateIdxByTile } = clusterLandTilesIntoStates(
        landCells,
        tileAdjIndices,
        safeRegionCount,
        rng,
    );

    // 汇总每个行政大省的几何、面积、地形、海岸与中心城市枢纽格
    const stateEntries = stateMembers.map((memberTileIndices, sIdx) => {
        const memberCells = memberTileIndices.map((idx) => cellByIndex.get(idx)).filter(Boolean);
        const outerPoly = extractStateOuterPolygon(memberCells);
        const { cx, cy } = computePolygonCentroidAndArea(outerPoly);
        const totalArea = memberCells.reduce((s, c) => s + (c.area || 0), 0);

        const terrainCounts = {};
        let isCoast = false;
        let elevSum = 0;
        memberCells.forEach((c) => {
            const t = terrainByIndex.get(c.index) || 'PLAINS';
            terrainCounts[t] = (terrainCounts[t] || 0) + 1;
            if (isCoastByIndex.get(c.index)) isCoast = true;
            elevSum += elevationByIndex.get(c.index) ?? 0.5;
        });
        const dominantTerrain = Object.entries(terrainCounts)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || 'PLAINS';

        // 选取最靠近省心且严格非山脉障碍（优先平原/沿海）的微地块作为省会/核心城市格 (hubTile)
        let hubCell = memberCells.find((c) => {
            const t = String(terrainByIndex.get(c.index) || 'PLAINS').toUpperCase();
            return t !== 'MOUNTAINS' && t !== 'MOUNTAIN';
        }) || memberCells[0];
        let bestHubScore = -Infinity;
        memberCells.forEach((c) => {
            const t = String(terrainByIndex.get(c.index) || 'PLAINS').toUpperCase();
            const isMtn = t === 'MOUNTAINS' || t === 'MOUNTAIN';
            const d = Math.hypot(c.centroid[0] - cx, c.centroid[1] - cy);
            const score = -d * 2.5 + (t === 'PLAINS' ? 0.12 : 0) - (isMtn ? 1000 : 0) + (isCoastByIndex.get(c.index) ? 0.04 : 0);
            if (score > bestHubScore) {
                bestHubScore = score;
                hubCell = c;
            }
        });
        // 极端保底：若极小残余省恰好全由山脉构成，将其核心格降级为可通行山地谷地平原，保证绝无山脉省会
        const hubTerr = String(terrainByIndex.get(hubCell.index) || 'PLAINS').toUpperCase();
        if (hubTerr === 'MOUNTAINS' || hubTerr === 'MOUNTAIN') {
            terrainByIndex.set(hubCell.index, 'PLAINS');
            elevationByIndex.set(hubCell.index, 0.54);
        }

        return {
            index: sIdx,
            memberTileIndices,
            hubTileCellIndex: hubCell.index,
            centroid: [round5(cx), round5(cy)],
            area: totalArea,
            polygon: outerPoly,
            terrain: dominantTerrain,
            elevation: elevSum / Math.max(1, memberCells.length),
            isCoast,
        };
    });

    // 按地理阅读顺序（由北到南分带、由西到东）整理行政大省编号，确保 sector_001..N 排布直观自然
    const oldToNewStateIdx = new Map();
    const sortedEntries = [...stateEntries].sort((a, b) => {
        const bandA = Math.floor(a.centroid[1] * 10);
        const bandB = Math.floor(b.centroid[1] * 10);
        if (bandA !== bandB) return bandA - bandB;
        return a.centroid[0] - b.centroid[0];
    });
    const reorderedStateEntries = sortedEntries.map((entry, nextIdx) => {
        oldToNewStateIdx.set(entry.index, nextIdx);
        return { ...entry, index: nextIdx };
    });
    const reorderedStateIdxByTile = new Map();
    stateIdxByTile.forEach((oldIdx, tileCellIdx) => {
        reorderedStateIdxByTile.set(tileCellIdx, oldToNewStateIdx.get(oldIdx));
    });

    // 省际邻接（两省存在任意共享微地块边即陆路相邻）
    const stateAdjSet = reorderedStateEntries.map(() => new Set());
    const stateRiverPairs = new Set();
    sharedEdges.forEach((edge) => {
        if (!landSet.has(edge.leftIndex) || !landSet.has(edge.rightIndex)) return;
        const sL = reorderedStateIdxByTile.get(edge.leftIndex);
        const sR = reorderedStateIdxByTile.get(edge.rightIndex);
        if (!Number.isInteger(sL) || !Number.isInteger(sR) || sL === sR) return;
        stateAdjSet[sL].add(sR);
        stateAdjSet[sR].add(sL);
        const edgePair = edge.leftIndex < edge.rightIndex
            ? `${edge.leftIndex}|${edge.rightIndex}`
            : `${edge.rightIndex}|${edge.leftIndex}`;
        if (riverEdgePairs.has(edgePair)) {
            stateRiverPairs.add(sL < sR ? `${sL}|${sR}` : `${sR}|${sL}`);
        }
    });

    return {
        hexLayout,
        landCells,
        landSet,
        sharedEdges,
        tileAdjIndices,
        terrainByIndex,
        elevationByIndex,
        isCoastByIndex,
        rivers,
        riverEdgePairs,
        stateEntries: reorderedStateEntries,
        stateIdxByTile: reorderedStateIdxByTile,
        stateAdjIndices: new Map(stateAdjSet.map((set, idx) => [idx, [...set]])),
        stateRiverPairs,
    };
}
