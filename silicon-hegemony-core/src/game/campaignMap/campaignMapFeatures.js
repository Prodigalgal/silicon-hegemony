/**
 * @file campaignMapFeatures.js
 * @description 为 Voronoi 战区网格雕刻海陆轮廓、地貌地形、江河防线与铁路补给干线。
 */

import { fbm2D } from './campaignMapPrng.js';

export const CAMPAIGN_MAP_ARCHETYPES = Object.freeze({
    CONTINENTAL: 'continental',
    CORRIDOR: 'corridor',
    PENINSULA: 'peninsula',
    ARCHIPELAGO: 'archipelago',
});

function evaluateLandScore(cx, cy, seedInt, archetype) {
    const nx = (cx - 0.5) * 2;
    const ny = (cy - 0.5) * 2;
    const noise = fbm2D(cx * 3.8 + 1.7, cy * 3.8 + 4.3, seedInt, 3);

    if (archetype === CAMPAIGN_MAP_ARCHETYPES.PENINSULA) {
        const spine = Math.exp(-Math.pow(nx * 1.15 - ny * 0.38, 2) * 1.9);
        const edgeFade = 1 - Math.max(Math.abs(nx), Math.abs(ny)) * 0.65;
        return spine * 0.55 + edgeFade * 0.25 + noise * 0.48;
    }

    if (archetype === CAMPAIGN_MAP_ARCHETYPES.ARCHIPELAGO) {
        const islandNoise = fbm2D(cx * 5.2 + 9.1, cy * 5.2 + 2.4, seedInt + 31, 3);
        const boxFade = 1 - (nx * nx * 0.42 + ny * ny * 0.42);
        return islandNoise * 0.72 + boxFade * 0.28 + noise * 0.18;
    }

    if (archetype === CAMPAIGN_MAP_ARCHETYPES.CORRIDOR) {
        const eastSeaCoast = cx > 0.76 ? (cx - 0.76) * 2.1 : 0;
        const cornerMask = Math.hypot(nx * 0.78, ny * 0.85);
        return 0.74 - cornerMask * 0.46 - eastSeaCoast + noise * 0.46;
    }

    const radial = Math.hypot(nx * 0.92, ny * 0.95);
    return (1 - radial * 0.68) * 0.62 + noise * 0.56;
}

export function carveCampaignLandmass(cells, neighborsByIndex, targetLandCount, seedInt, archetype) {
    const scored = cells.map((cell) => ({
        cell,
        score: evaluateLandScore(cell.centroid[0], cell.centroid[1], seedInt, archetype),
    }));
    scored.sort((a, b) => b.score - a.score);

    const safeCount = Math.max(18, Math.min(cells.length - 4, targetLandCount));
    const initialSet = new Set(scored.slice(0, safeCount).map((entry) => entry.cell.index));
    const scoreByIndex = new Map(scored.map((entry) => [entry.cell.index, entry.score]));

    const findComponents = (landSet) => {
        const visited = new Set();
        const components = [];
        for (const idx of landSet) {
            if (visited.has(idx)) continue;
            const comp = [];
            const queue = [idx];
            visited.add(idx);
            while (queue.length > 0) {
                const cur = queue.shift();
                comp.push(cur);
                for (const nb of neighborsByIndex.get(cur) || []) {
                    if (landSet.has(nb) && !visited.has(nb)) {
                        visited.add(nb);
                        queue.push(nb);
                    }
                }
            }
            components.push(comp);
        }
        components.sort((a, b) => b.length - a.length);
        return components;
    };

    const components = findComponents(initialSet);

    if (archetype === CAMPAIGN_MAP_ARCHETYPES.ARCHIPELAGO) {
        // 群岛地貌允许彼此隔海相望的岛群存在，但绝不伪造跨海连接桥梁；陆军不能直接跨海进攻。
        const viable = components.filter((comp) => comp.length >= 3);
        const landSet = new Set();
        if (viable.length > 0) {
            viable.forEach((comp) => comp.forEach((idx) => landSet.add(idx)));
        } else if (components[0]) {
            components[0].forEach((idx) => landSet.add(idx));
        }
        return {
            landSet,
            seaLanePairs: [],
        };
    }

    // 连续大陆 / 走廊 / 半岛地貌：以最大陆块为核心向外自然吸纳相邻海岸格补齐配额，保证 100% 陆路连通、无隔海飞地或跨洋桥。
    const landSet = new Set(components[0] || []);
    while (landSet.size < safeCount) {
        let bestCandidate = null;
        let bestScore = -Infinity;
        for (const idx of landSet) {
            for (const nb of neighborsByIndex.get(idx) || []) {
                if (landSet.has(nb)) continue;
                const s = scoreByIndex.get(nb) ?? -Infinity;
                if (s > bestScore || (s === bestScore && (bestCandidate === null || nb < bestCandidate))) {
                    bestScore = s;
                    bestCandidate = nb;
                }
            }
        }
        if (bestCandidate === null) {
            break;
        }
        landSet.add(bestCandidate);
    }

    return {
        landSet,
        seaLanePairs: [],
    };
}

/**
 * 物理拟真板块造山脉生成算法：
 * 1. 基于脊状分形场 (Ridged Multifractal) 与内陆纵深距离寻找 2~3 条地质挤压脊线，避免大面积团块状山脉挤占地图；
 * 2. 严格限制山脉占比在陆地总格数的 6%~9.5% 以内，单条山脉保持窄脊弧形延伸（防肥厚团块，每格至多邻接 2 块山脉）；
 * 3. 引入连通性割点守卫 (Connectivity Guard)：任何会导致陆地或港口被彻底孤立死锁的候选格自动降级为山口/隘口；
 * 4. 物理雨影效应 (Orographic Rain Shadow)：山脉迎风西坡湿度抬升成森林，背风东坡降湿成干草原/沙漠，山麓海拔自然过渡。
 */
function generateTectonicMountainRanges(landCells, landSet, neighborsByIndex, isCoastByIndex, seedInt) {
    const mountainSet = new Set();
    if (!Array.isArray(landCells) || landCells.length < 18) return mountainSet;

    const cellByIndex = new Map(landCells.map((c) => [c.index, c]));
    const landAdj = new Map();
    landCells.forEach((c) => {
        const nbs = [...(neighborsByIndex.get(c.index) || [])].filter((nb) => landSet.has(nb));
        landAdj.set(c.index, nbs);
    });

    // 1. 计算内陆纵深（距海岸步数）与板块挤压脊线势能场
    const coastDist = new Map();
    const bfsQ = [];
    landCells.forEach((c) => {
        if (isCoastByIndex.get(c.index)) {
            coastDist.set(c.index, 0);
            bfsQ.push(c.index);
        }
    });
    for (let head = 0; head < bfsQ.length; head += 1) {
        const cur = bfsQ[head];
        const d = coastDist.get(cur) || 0;
        for (const nb of landAdj.get(cur) || []) {
            if (!coastDist.has(nb)) {
                coastDist.set(nb, d + 1);
                bfsQ.push(nb);
            }
        }
    }

    const ridgeScore = new Map();
    landCells.forEach((c) => {
        const [cx, cy] = c.centroid;
        const n1 = fbm2D(cx * 3.8 + 4.2, cy * 3.8 + 9.1, seedInt + 109, 3);
        const n2 = fbm2D(cx * 7.2 + 1.5, cy * 7.2 + 5.3, seedInt + 313, 2);
        const ridged = 1 - Math.abs(2 * n1 - 1); // 0..1，峰值呈真实狭长山脊线
        const depth = coastDist.get(c.index) ?? 1;
        const inlandFactor = depth >= 2 ? 1.0 : (depth === 1 ? 0.82 : 0.0);
        ridgeScore.set(c.index, (ridged * 0.78 + n2 * 0.22) * inlandFactor);
    });

    // 2. 控制山脉严格占比（约 7.5% ~ 9.2% 陆地格，绝不过度挤占可建/可通行地块）
    const totalLand = landCells.length;
    const maxMountains = Math.max(3, Math.min(Math.floor(totalLand * 0.092), Math.round(totalLand * 0.078 + 2)));
    const targetRanges = totalLand < 70 ? 1 : (totalLand < 190 ? 2 : 3);

    // 连通性校验：确认把 candIdx 变为障碍山脉后，不会把其相邻可通行陆地割裂成互不连通的孤岛/死胡同
    const keepsPassableConnected = (candIdx) => {
        const passableNbs = (landAdj.get(candIdx) || []).filter((nb) => !mountainSet.has(nb));
        if (passableNbs.length <= 1) return true;
        // 局部环路快检：若所有可通行邻居在不含 candIdx 的情况下能彼此连通（<= 10 步），即安全无割裂
        const start = passableNbs[0];
        const targets = new Set(passableNbs);
        const visited = new Set([start, candIdx]);
        const q = [[start, 0]];
        let found = 1;
        for (let head = 0; head < q.length; head += 1) {
            const [cur, d] = q[head];
            if (d >= 10) continue;
            for (const nb of landAdj.get(cur) || []) {
                if (visited.has(nb) || mountainSet.has(nb)) continue;
                visited.add(nb);
                if (targets.has(nb)) {
                    found += 1;
                    if (found >= targets.size) return true;
                }
                q.push([nb, d + 1]);
            }
        }
        return found >= targets.size;
    };

    // 候选山脊起点（严格非海岸且拥有 >= 4 个陆地邻居，避免堵死半岛/海峡咽喉）
    const seedCandidates = landCells
        .filter((c) => !isCoastByIndex.get(c.index) && (landAdj.get(c.index)?.length || 0) >= 5 && (coastDist.get(c.index) ?? 0) >= 1)
        .sort((a, b) => (ridgeScore.get(b.index) || 0) - (ridgeScore.get(a.index) || 0));

    const chosenRangeSeeds = [];
    for (let i = 0; i < seedCandidates.length && chosenRangeSeeds.length < targetRanges; i += 1) {
        const cand = seedCandidates[i];
        const farEnough = chosenRangeSeeds.every((s) => (
            Math.hypot(cand.centroid[0] - s.centroid[0], cand.centroid[1] - s.centroid[1]) >= 0.25
        ));
        if (farEnough) chosenRangeSeeds.push(cand);
    }

    // 3. 沿板块走向双端生长狭长弯曲山脉脊线，保留自然山口（每条 4~7 格，不结厚块）
    const perRangeMax = Math.max(3, Math.ceil(maxMountains / Math.max(1, chosenRangeSeeds.length)));
    chosenRangeSeeds.forEach((seedCell, rIdx) => {
        if (mountainSet.size >= maxMountains) return;
        if (!keepsPassableConnected(seedCell.index)) return;

        const rangeNodes = [seedCell.index];
        mountainSet.add(seedCell.index);
        const baseAngle = ((seedInt * 0.618 + rIdx * 2.094) % (Math.PI * 2));

        const growArm = (dirSign, maxArmLen) => {
            let curIdx = seedCell.index;
            let curAngle = baseAngle + (dirSign < 0 ? Math.PI : 0);
            for (let step = 0; step < maxArmLen; step += 1) {
                if (mountainSet.size >= maxMountains || rangeNodes.length >= perRangeMax) break;
                const curCell = cellByIndex.get(curIdx);
                const dirX = Math.cos(curAngle);
                const dirY = Math.sin(curAngle);
                const nbs = (landAdj.get(curIdx) || []).filter((nb) => {
                    if (mountainSet.has(nb) || isCoastByIndex.get(nb)) return false;
                    if ((landAdj.get(nb)?.length || 0) < 4) return false;
                    // 关键防团块规则：每块新山脉至多与 1 块既有山脉直接邻接，保证造出真实纤细山脉带而不是大肉团！
                    const adjMtns = (landAdj.get(nb) || []).filter((n2) => mountainSet.has(n2)).length;
                    if (adjMtns > 1) return false;
                    return true;
                });
                let bestNb = null;
                let bestScore = -Infinity;
                for (let k = 0; k < nbs.length; k += 1) {
                    const nb = nbs[k];
                    const nc = cellByIndex.get(nb);
                    const vx = nc.centroid[0] - curCell.centroid[0];
                    const vy = nc.centroid[1] - curCell.centroid[1];
                    const vLen = Math.hypot(vx, vy) || 1;
                    const align = (vx / vLen) * dirX + (vy / vLen) * dirY;
                    if (align < 0.28) continue; // 保持山脉走向连贯，不急折回绕
                    const score = align * 0.65 + (ridgeScore.get(nb) || 0) * 0.55;
                    if (score > bestScore && keepsPassableConnected(nb)) {
                        bestScore = score;
                        bestNb = nb;
                    }
                }
                if (bestNb === null) break;
                const nextCell = cellByIndex.get(bestNb);
                const stepAngle = Math.atan2(nextCell.centroid[1] - curCell.centroid[1], nextCell.centroid[0] - curCell.centroid[0]);
                curAngle = curAngle * 0.55 + stepAngle * 0.45;
                mountainSet.add(bestNb);
                rangeNodes.push(bestNb);
                curIdx = bestNb;
            }
        };

        const armBudget = Math.max(1, Math.floor((perRangeMax - 1) * 0.55));
        growArm(1, armBudget);
        growArm(-1, Math.max(1, perRangeMax - rangeNodes.length));
    });

    return mountainSet;
}

export function classifyTerrainAndElevation(landCells, landSet, neighborsByIndex, seedInt) {
    const terrainByIndex = new Map();
    const elevationByIndex = new Map();
    const isCoastByIndex = new Map();

    // 先识别海岸线
    landCells.forEach((cell) => {
        const neighbors = [...(neighborsByIndex.get(cell.index) || [])];
        const touchesSea = neighbors.some((nb) => !landSet.has(nb))
            || cell.polygon.some(([x, y]) => x <= 0.045 || x >= 0.955 || y <= 0.045 || y >= 0.955);
        isCoastByIndex.set(cell.index, touchesSea);
    });

    // 专有板块造山脉算法（狭长山脊 + 严格面积上限 + 连通山口守卫）
    const mountainSet = generateTectonicMountainRanges(landCells, landSet, neighborsByIndex, isCoastByIndex, seedInt);
    const cellByIndex = new Map(landCells.map((c) => [c.index, c]));

    landCells.forEach((cell) => {
        const [cx, cy] = cell.centroid;
        const baseElev = fbm2D(cx * 4.5 + 3.1, cy * 4.5 + 8.7, seedInt + 109, 3);
        let moisture = fbm2D(cx * 3.9 + 11.4, cy * 3.9 + 1.2, seedInt + 223, 3);
        const touchesSea = Boolean(isCoastByIndex.get(cell.index));
        const isMountain = mountainSet.has(cell.index);

        // 山麓抬升与物理雨影效应（迎风西侧湿润成林，背风东侧干燥成原/漠）
        const nbs = [...(neighborsByIndex.get(cell.index) || [])];
        let touchesMountain = false;
        let windwardBoost = 0;
        for (let i = 0; i < nbs.length; i += 1) {
            if (!mountainSet.has(nbs[i])) continue;
            touchesMountain = true;
            const mc = cellByIndex.get(nbs[i]);
            if (mc) {
                windwardBoost += (cx < mc.centroid[0] ? 0.11 : -0.10);
            }
        }
        moisture = Math.max(0.05, Math.min(0.95, moisture + windwardBoost));

        const finalElev = isMountain
            ? Math.max(0.84, Math.min(0.98, 0.80 + baseElev * 0.20))
            : (touchesMountain
                ? Math.min(0.68, baseElev * 0.55 + 0.28)
                : baseElev + (touchesSea ? -0.14 : 0.06));
        elevationByIndex.set(cell.index, finalElev);

        let terrain = 'PLAINS';
        if (isMountain) {
            terrain = 'MOUNTAINS';
        } else if (moisture > 0.55) {
            terrain = 'FOREST';
        } else if (moisture < 0.29 && baseElev > 0.42 && !touchesSea) {
            terrain = 'DESERT';
        }
        terrainByIndex.set(cell.index, terrain);
    });

    return { terrainByIndex, elevationByIndex, isCoastByIndex };
}

export function generateRiverChains(landSet, sharedEdges, cellByIndex, elevationByIndex, rng) {
    const vertexAdjacency = new Map();
    const qKey = (pt) => `${Math.round(pt[0] * 1200)}:${Math.round(pt[1] * 1200)}`;
    const edgeLookup = new Map();

    sharedEdges.forEach((edge) => {
        if (!landSet.has(edge.leftIndex) || !landSet.has(edge.rightIndex)) {
            return;
        }
        const ka = qKey(edge.a);
        const kb = qKey(edge.b);
        if (ka === kb) return;
        const edgeElev = (
            (elevationByIndex.get(edge.leftIndex) ?? 0.5)
            + (elevationByIndex.get(edge.rightIndex) ?? 0.5)
        ) * 0.5;

        const addEntry = (fromKey, toKey, ptFrom, ptTo) => {
            if (!vertexAdjacency.has(fromKey)) vertexAdjacency.set(fromKey, []);
            vertexAdjacency.get(fromKey).push({
                toKey,
                ptFrom,
                ptTo,
                leftIndex: edge.leftIndex,
                rightIndex: edge.rightIndex,
                elev: edgeElev,
            });
        };
        addEntry(ka, kb, edge.a, edge.b);
        addEntry(kb, ka, edge.b, edge.a);
        edgeLookup.set(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`, edge);
    });

    const sourceKeys = [...vertexAdjacency.entries()]
        .filter(([, edges]) => edges.length >= 2)
        .map(([vKey, edges]) => ({
            vKey,
            pt: edges[0].ptFrom,
            elev: edges.reduce((s, e) => s + e.elev, 0) / edges.length,
        }))
        .filter((node) => node.pt[0] > 0.14 && node.pt[0] < 0.86 && node.pt[1] > 0.14 && node.pt[1] < 0.86)
        .sort((a, b) => b.elev - a.elev);

    const targetRiverCount = Math.min(3, Math.max(2, Math.floor(landSet.size / 30)));
    const usedVertices = new Set();
    const riverEdgePairs = new Set();
    const rivers = [];

    for (let i = 0; i < sourceKeys.length && rivers.length < targetRiverCount; i += 1) {
        const start = sourceKeys[i];
        if (usedVertices.has(start.vKey)) continue;
        const tooClose = rivers.some((r) => Math.hypot(r.points[0][0] - start.pt[0], r.points[0][1] - start.pt[1]) < 0.24);
        if (tooClose) continue;

        const points = [start.pt];
        const edgeList = [];
        let curKey = start.vKey;
        const localVisited = new Set([curKey]);

        for (let step = 0; step < 11; step += 1) {
            const options = (vertexAdjacency.get(curKey) || [])
                .filter((opt) => !localVisited.has(opt.toKey) && !usedVertices.has(opt.toKey));
            if (options.length === 0) break;

            options.sort((a, b) => a.elev - b.elev + (rng() - 0.5) * 0.08);
            const next = options[0];
            points.push(next.ptTo);
            edgeList.push([next.leftIndex, next.rightIndex]);
            localVisited.add(next.toKey);
            curKey = next.toKey;
        }

        if (points.length >= 4) {
            localVisited.forEach((k) => usedVertices.add(k));
            edgeList.forEach(([l, r]) => {
                riverEdgePairs.add(l < r ? `${l}|${r}` : `${r}|${l}`);
            });
            rivers.push({
                id: `river_${rivers.length + 1}`,
                points,
                edgeCount: edgeList.length,
            });
        }
    }

    return { rivers, riverEdgePairs };
}

export function buildHubTiersAndRailLinks(landCells, adjacencyIndices, terrainByIndex, isCoastByIndex, rng) {
    const hubTierByIndex = new Map();
    const candidates = [...landCells].sort((a, b) => {
        const scoreA = (isCoastByIndex.get(a.index) ? 0.18 : 0)
            + (terrainByIndex.get(a.index) === 'PLAINS' ? 0.22 : 0)
            + (adjacencyIndices.get(a.index)?.length || 0) * 0.06
            + a.area * 8;
        const scoreB = (isCoastByIndex.get(b.index) ? 0.18 : 0)
            + (terrainByIndex.get(b.index) === 'PLAINS' ? 0.22 : 0)
            + (adjacencyIndices.get(b.index)?.length || 0) * 0.06
            + b.area * 8;
        return scoreB - scoreA;
    });

    const majorHubs = [];
    const targetMajor = Math.max(6, Math.min(16, Math.round(landCells.length / 7)));
    for (const cell of candidates) {
        const farEnough = majorHubs.every(
            (hub) => Math.hypot(hub.centroid[0] - cell.centroid[0], hub.centroid[1] - cell.centroid[1]) > 0.17,
        );
        if (farEnough && terrainByIndex.get(cell.index) !== 'MOUNTAINS') {
            majorHubs.push(cell);
            hubTierByIndex.set(cell.index, majorHubs.length <= 5 ? 3 : 2);
            if (majorHubs.length >= targetMajor) break;
        }
    }

    landCells.forEach((cell) => {
        if (!hubTierByIndex.has(cell.index)) {
            hubTierByIndex.set(cell.index, rng() > 0.72 && terrainByIndex.get(cell.index) !== 'MOUNTAINS' ? 2 : 1);
        }
    });

    const railLinks = [];
    const connected = new Set(majorHubs.length > 0 ? [majorHubs[0].index] : []);
    const cellByIndex = new Map(landCells.map((c) => [c.index, c]));

    // 按陆地连通分量逐岛串联枢纽节点成战略铁路网（群岛次岛不再 0 铁路）
    while (connected.size < majorHubs.length) {
        let bestPath = null;
        let bestDist = Infinity;
        for (const hub of majorHubs) {
            if (connected.has(hub.index)) continue;
            for (const cIdx of connected) {
                const cCell = cellByIndex.get(cIdx);
                const d = Math.hypot(hub.centroid[0] - cCell.centroid[0], hub.centroid[1] - cCell.centroid[1]);
                if (d < bestDist) {
                    const path = findShortestLandPath(cIdx, hub.index, adjacencyIndices);
                    if (path && path.length >= 2) {
                        bestDist = d;
                        bestPath = path;
                    }
                }
            }
        }
        if (!bestPath) {
            const nextIslandHub = majorHubs.find((hub) => !connected.has(hub.index));
            if (!nextIslandHub) break;
            connected.add(nextIslandHub.index);
            continue;
        }
        for (let i = 0; i < bestPath.length - 1; i += 1) {
            railLinks.push([bestPath[i], bestPath[i + 1]]);
            connected.add(bestPath[i + 1]);
        }
    }

    const railPairSet = new Set();
    const dedupedLinks = [];
    railLinks.forEach(([a, b]) => {
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (!railPairSet.has(key)) {
            railPairSet.add(key);
            dedupedLinks.push([a, b]);
        }
    });

    return { hubTierByIndex, railLinks: dedupedLinks, railPairSet };
}

function findShortestLandPath(startIdx, endIdx, adjacencyIndices) {
    const queue = [startIdx];
    const parent = new Map([[startIdx, null]]);
    while (queue.length > 0) {
        const cur = queue.shift();
        if (cur === endIdx) {
            const path = [];
            let node = cur;
            while (node !== null) {
                path.unshift(node);
                node = parent.get(node);
            }
            return path;
        }
        for (const nb of adjacencyIndices.get(cur) || []) {
            if (!parent.has(nb)) {
                parent.set(nb, cur);
                queue.push(nb);
            }
        }
    }
    return null;
}
