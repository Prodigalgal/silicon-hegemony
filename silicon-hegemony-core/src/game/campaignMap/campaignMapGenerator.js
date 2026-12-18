/**
 * @file campaignMapGenerator.js
 * @description 主程序化战略素板地图生成器：输出可序列化 campaignMap、Catalog 适配器及势力开局分配。
 */

import {
    createSeededRng,
    hashSeedToUint32,
    normalizeCampaignSeed,
    seededShuffle,
} from './campaignMapPrng.js';
import {
    CAMPAIGN_MAP_ARCHETYPES,
    buildHubTiersAndRailLinks,
} from './campaignMapFeatures.js';
import { createCampaignNameAssigner } from './campaignMapNamer.js';
import { buildTwoTierTacticalMap } from './tacticalTileSubdivider.js';
import { buildHexRailCorridors } from './hexPathing.js';

export const CAMPAIGN_MAP_BOUNDS = Object.freeze({
    lonMin: -115,
    lonMax: 115,
    latMin: -54,
    latMax: 54,
});

export const CAMPAIGN_REGION_COUNTS = Object.freeze({
    COMPACT: 48,
    STANDARD: 76,
    LARGE: 108,
});

export const DEFAULT_CAMPAIGN_REGION_COUNT = CAMPAIGN_REGION_COUNTS.LARGE;

export function planeToLonLat(x, y) {
    const longitude = CAMPAIGN_MAP_BOUNDS.lonMin + x * (CAMPAIGN_MAP_BOUNDS.lonMax - CAMPAIGN_MAP_BOUNDS.lonMin);
    const latitude = CAMPAIGN_MAP_BOUNDS.latMax - y * (CAMPAIGN_MAP_BOUNDS.latMax - CAMPAIGN_MAP_BOUNDS.latMin);
    return {
        longitude: Number(longitude.toFixed(4)),
        latitude: Number(latitude.toFixed(4)),
    };
}

export function generateCampaignMap({
    seed = 'SH-1948-ALPHA',
    regionCount = DEFAULT_CAMPAIGN_REGION_COUNT,
    archetype = CAMPAIGN_MAP_ARCHETYPES.CONTINENTAL,
} = {}) {
    const normalizedSeed = normalizeCampaignSeed(seed);
    const seedInt = hashSeedToUint32(normalizedSeed);
    const rng = createSeededRng(normalizedSeed);
    const safeRegionCount = Math.max(24, Math.min(130, Number(regionCount) || DEFAULT_CAMPAIGN_REGION_COUNT));
    const safeArchetype = Object.values(CAMPAIGN_MAP_ARCHETYPES).includes(archetype)
        ? archetype
        : CAMPAIGN_MAP_ARCHETYPES.CONTINENTAL;

    const twoTier = buildTwoTierTacticalMap({
        safeRegionCount,
        safeArchetype,
        seedInt,
        rng,
    });
    const {
        hexLayout,
        landCells,
        landSet,
        sharedEdges,
        tileAdjIndices,
        terrainByIndex: tileTerrainByIndex,
        elevationByIndex: tileElevByIndex,
        isCoastByIndex: tileCoastByIndex,
        rivers,
        riverEdgePairs,
        stateEntries,
        stateIdxByTile,
        stateAdjIndices,
        stateRiverPairs,
    } = twoTier;

    const stateTerrainByIndex = new Map(stateEntries.map((s) => [s.index, s.terrain]));
    const stateCoastByIndex = new Map(stateEntries.map((s) => [s.index, s.isCoast]));
    const { hubTierByIndex, railLinks, railPairSet } = buildHubTiersAndRailLinks(
        stateEntries,
        stateAdjIndices,
        stateTerrainByIndex,
        stateCoastByIndex,
        rng,
    );

    const assignNames = createCampaignNameAssigner(rng);
    const idByStateIndex = new Map();
    const regionsById = {};
    const orderedIds = [];

    stateEntries.forEach((entry, order) => {
        const terrain = entry.terrain || 'PLAINS';
        const isCoast = Boolean(entry.isCoast);
        const hubTier = hubTierByIndex.get(entry.index) || 1;
        const names = assignNames(order, { isCoast, terrain, hubTier });
        const regionId = `sector_${String(order + 1).padStart(3, '0')}`;
        const { longitude, latitude } = planeToLonLat(entry.centroid[0], entry.centroid[1]);
        const basePopulation = hubTier >= 3
            ? 2400000
            : hubTier === 2
                ? 1100000
                : terrain === 'MOUNTAINS' ? 320000 : 620000;
        const moneyYield = hubTier >= 3 ? 115 : hubTier === 2 ? 75 : terrain === 'MOUNTAINS' ? 35 : 52;
        const serverNodeLevel = hubTier >= 3 ? 2 : hubTier === 2 && rng() > 0.45 ? 1 : 0;

        idByStateIndex.set(entry.index, regionId);
        orderedIds.push(regionId);
        regionsById[regionId] = {
            id: regionId,
            cellIndex: entry.index,
            name: names.name,
            enName: names.enName,
            sectorCode: names.sectorCode,
            countryName: 'Theater',
            regionName: names.name,
            terrain,
            isCoast,
            hubTier,
            planeX: Number(entry.centroid[0].toFixed(5)),
            planeY: Number(entry.centroid[1].toFixed(5)),
            longitude,
            latitude,
            area: Number((entry.area * 1000).toFixed(3)),
            polygon: entry.polygon,
            tileIds: [],
            hubTileId: null,
            basePopulation,
            moneyYield,
            serverNodeLevel,
            hasRail: false,
        };
    });

    // 构建全部细粒度标准六边形战术微地块 (Hex Tactical Tiles)
    const tileIdByCellIndex = new Map();
    const tileIdByHexKey = {};
    const tilesById = {};
    const tileIds = [];
    const tileCountByState = {};

    landCells.forEach((cell, order) => {
        const stateIdx = stateIdxByTile.get(cell.index);
        const stateId = idByStateIndex.get(stateIdx);
        const stateReg = regionsById[stateId];
        const stateEntry = stateEntries[stateIdx];
        if (!stateReg || !stateEntry) return;

        const tileId = `tile_${String(order + 1).padStart(4, '0')}`;
        const localOrd = (tileCountByState[stateId] || 0) + 1;
        tileCountByState[stateId] = localOrd;
        const isHub = cell.index === stateEntry.hubTileCellIndex;
        const terrain = tileTerrainByIndex.get(cell.index) || stateReg.terrain || 'PLAINS';
        const isCoast = Boolean(tileCoastByIndex.get(cell.index));
        const elev = Number((tileElevByIndex.get(cell.index) ?? 0.5).toFixed(4));

        tileIdByCellIndex.set(cell.index, tileId);
        if (cell.hexKey) tileIdByHexKey[cell.hexKey] = tileId;
        tileIds.push(tileId);
        stateReg.tileIds.push(tileId);
        if (isHub) {
            stateReg.hubTileId = tileId;
            // 让行政大省的标注/城市锚点精确落在省会枢纽微地块中心
            stateReg.planeX = Number(cell.centroid[0].toFixed(5));
            stateReg.planeY = Number(cell.centroid[1].toFixed(5));
            const hubLonLat = planeToLonLat(cell.centroid[0], cell.centroid[1]);
            stateReg.longitude = hubLonLat.longitude;
            stateReg.latitude = hubLonLat.latitude;
        }

        tilesById[tileId] = {
            id: tileId,
            index: order,
            q: Number.isInteger(cell.q) ? cell.q : null,
            r: Number.isInteger(cell.r) ? cell.r : null,
            hexKey: cell.hexKey || null,
            stateId,
            name: isHub ? `${stateReg.name}·城心` : `${stateReg.name}·${localOrd}区`,
            enName: isHub ? `${stateReg.enName} Core` : `${stateReg.enName} #${localOrd}`,
            terrain,
            isCoast,
            isHub,
            elevation: elev,
            planeX: Number(cell.centroid[0].toFixed(5)),
            planeY: Number(cell.centroid[1].toFixed(5)),
            radius: hexLayout?.radius ?? null,
            area: Number((cell.area * 1000).toFixed(4)),
            polygon: cell.polygon.map(([px, py]) => [Number(px.toFixed(5)), Number(py.toFixed(5))]),
        };
    });

    orderedIds.forEach((sid) => {
        const reg = regionsById[sid];
        if (reg && !reg.hubTileId && reg.tileIds.length > 0) {
            reg.hubTileId = reg.tileIds[0];
            if (tilesById[reg.hubTileId]) tilesById[reg.hubTileId].isHub = true;
        }
    });

    const tileAdjacencyById = {};
    tileIds.forEach((tid) => { tileAdjacencyById[tid] = []; });
    landCells.forEach((cell) => {
        const tid = tileIdByCellIndex.get(cell.index);
        if (!tid) return;
        tileAdjacencyById[tid] = (tileAdjIndices.get(cell.index) || [])
            .map((nbIdx) => tileIdByCellIndex.get(nbIdx))
            .filter(Boolean);
    });

    const adjacencyById = {};
    orderedIds.forEach((id) => { adjacencyById[id] = []; });
    stateEntries.forEach((entry) => {
        const id = idByStateIndex.get(entry.index);
        adjacencyById[id] = (stateAdjIndices.get(entry.index) || [])
            .map((nbIdx) => idByStateIndex.get(nbIdx))
            .filter(Boolean);
    });

    const tileBorders = [];
    const borders = [];
    const riverBorders = [];
    sharedEdges.forEach((edge) => {
        if (!landSet.has(edge.leftIndex) || !landSet.has(edge.rightIndex)) return;
        const leftTileId = tileIdByCellIndex.get(edge.leftIndex);
        const rightTileId = tileIdByCellIndex.get(edge.rightIndex);
        if (!leftTileId || !rightTileId) return;
        const leftStateIdx = stateIdxByTile.get(edge.leftIndex);
        const rightStateIdx = stateIdxByTile.get(edge.rightIndex);
        const leftStateId = idByStateIndex.get(leftStateIdx);
        const rightStateId = idByStateIndex.get(rightStateIdx);
        const tilePairKey = edge.leftIndex < edge.rightIndex
            ? `${edge.leftIndex}|${edge.rightIndex}`
            : `${edge.rightIndex}|${edge.leftIndex}`;
        const statePairIdxKey = leftStateIdx < rightStateIdx
            ? `${leftStateIdx}|${rightStateIdx}`
            : `${rightStateIdx}|${leftStateIdx}`;
        const sameState = leftStateId === rightStateId;
        const isRiver = riverEdgePairs.has(tilePairKey);
        const isRail = !sameState && railPairSet.has(statePairIdxKey);
        const aPt = [Number(edge.a[0].toFixed(5)), Number(edge.a[1].toFixed(5))];
        const bPt = [Number(edge.b[0].toFixed(5)), Number(edge.b[1].toFixed(5))];

        tileBorders.push({
            leftId: leftTileId,
            rightId: rightTileId,
            leftStateId,
            rightStateId,
            sameState,
            pairKey: leftTileId < rightTileId ? `${leftTileId}|${rightTileId}` : `${rightTileId}|${leftTileId}`,
            a: aPt,
            b: bPt,
            isRiver,
            isRail,
        });

        if (!sameState && leftStateId && rightStateId) {
            const stateEntry = {
                leftId: leftStateId,
                rightId: rightStateId,
                pairKey: leftStateId < rightStateId ? `${leftStateId}|${rightStateId}` : `${rightStateId}|${leftStateId}`,
                a: aPt,
                b: bPt,
                isRiver: isRiver || stateRiverPairs.has(statePairIdxKey),
                isRail,
            };
            borders.push(stateEntry);
            if (stateEntry.isRiver) riverBorders.push(stateEntry);
        }
    });

    const rawRails = railLinks.map(([idxA, idxB]) => {
        const idA = idByStateIndex.get(idxA);
        const idB = idByStateIndex.get(idxB);
        return {
            fromId: idA,
            toId: idB,
            pairKey: idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`,
        };
    });
    const hexRailData = buildHexRailCorridors({
        regionsById,
        tilesById,
        tileAdjacencyById,
        rails: rawRails,
        maxRailHops: 24,
    });
    const rails = hexRailData.rails;
    const validRailPairSet = new Set(hexRailData.railPairKeys);
    const railEdgeKeySet = new Set(hexRailData.railTileEdgeKeys);
    tileBorders.forEach((tb) => {
        tb.isRail = railEdgeKeySet.has(tb.pairKey);
    });
    borders.forEach((b) => {
        b.isRail = validRailPairSet.has(b.pairKey);
    });

    const seaLanes = [];
    const riverEdgeKeys = [...new Set(borders.filter((b) => b.isRiver).map((b) => b.pairKey))];
    const railPairKeys = hexRailData.railPairKeys;

    return {
        version: 2,
        tileShape: 'hex',
        hexGrid: hexLayout ? { ...hexLayout, tileIdByHexKey } : null,
        seed: normalizedSeed,
        archetype: safeArchetype,
        regionCount: orderedIds.length,
        tileCount: tileIds.length,
        bounds: CAMPAIGN_MAP_BOUNDS,
        regionIds: orderedIds,
        regionsById,
        adjacencyById,
        borders,
        tileIds,
        tilesById,
        tileAdjacencyById,
        tileBorders,
        rivers: rivers.map((r) => ({
            ...r,
            points: r.points.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]),
        })),
        riverBorders,
        riverEdgeKeys,
        rails,
        railPairKeys,
        railTileEdgeKeys: hexRailData.railTileEdgeKeys,
        railTileIds: hexRailData.railTileIds,
        seaLanes,
    };
}

export function buildCampaignCatalogAdapter(campaignMap) {
    const regions = Object.values(campaignMap?.regionsById || {});
    const definitionsById = {};
    const adjacencyById = {};
    const allTerritoryIds = [];

    regions.forEach((region) => {
        allTerritoryIds.push(region.id);
        definitionsById[region.id] = {
            id: region.id,
            name: region.name,
            enName: region.enName,
            countryName: region.countryName || 'Theater',
            regionName: region.name,
            terrain: region.terrain,
            latitude: region.latitude,
            longitude: region.longitude,
            area: region.area,
            basePopulation: region.basePopulation,
            moneyYield: region.moneyYield,
            serverNodeLevel: region.serverNodeLevel,
            economicTier: region.economicTier ?? 1,
            climateBand: region.climateBand || 'TEMPERATE',
            hubTier: region.hubTier,
            isCoast: region.isCoast,
            hasRail: region.hasRail,
        };
        adjacencyById[region.id] = [...(campaignMap.adjacencyById?.[region.id] || [])];
    });

    const connectedTerritoryIds = allTerritoryIds.filter((id) => (adjacencyById[id]?.length || 0) > 0);
    return {
        isCampaignCatalog: true,
        seed: campaignMap?.seed || '',
        allTerritoryIds,
        connectedTerritoryIds,
        definitionsById,
        adjacencyById,
    };
}

export function allocateCampaignFactionStarts(campaignMap, factionIds = [], { regionsPerFaction = 4 } = {}) {
    const allRegions = Object.values(campaignMap?.regionsById || {});
    const adjacency = campaignMap?.adjacencyById || {};
    const rng = createSeededRng(`${campaignMap?.seed || 'SH'}:starts`);
    const result = {};

    // 优先选取面积/地块数最大的连续陆地板块作为开局大陆，保证陆军无需跨海即可交锋推进。
    const visitedIds = new Set();
    const landComponents = [];
    allRegions.forEach((reg) => {
        if (!reg?.id || visitedIds.has(reg.id)) return;
        const comp = [];
        const queue = [reg.id];
        visitedIds.add(reg.id);
        while (queue.length > 0) {
            const cur = queue.shift();
            comp.push(cur);
            (adjacency[cur] || []).forEach((nbId) => {
                if (!visitedIds.has(nbId) && campaignMap?.regionsById?.[nbId]) {
                    visitedIds.add(nbId);
                    queue.push(nbId);
                }
            });
        }
        landComponents.push(comp);
    });
    landComponents.sort((a, b) => b.length - a.length);
    const mainLandSet = landComponents[0] && landComponents[0].length >= Math.max(factionIds.length * 2, factionIds.length)
        ? new Set(landComponents[0])
        : null;
    const regions = mainLandSet
        ? allRegions.filter((r) => mainLandSet.has(r.id))
        : allRegions;

    const hubCandidates = seededShuffle(
        regions.filter((r) => r.hubTier >= 2 && r.terrain !== 'MOUNTAINS'),
        rng,
    );
    const fallbackCandidates = seededShuffle(regions.filter((r) => r.terrain !== 'MOUNTAINS'), rng);
    const orderedPool = [...hubCandidates, ...fallbackCandidates];

    const chosenCapitals = [];
    const occupied = new Set();

    factionIds.forEach((factionId) => {
        let bestCapital = null;
        let bestScore = -Infinity;

        for (const candidate of orderedPool) {
            if (occupied.has(candidate.id)) continue;
            const minDist = chosenCapitals.length === 0
                ? 0.5
                : Math.min(...chosenCapitals.map((c) => Math.hypot(c.planeX - candidate.planeX, c.planeY - candidate.planeY)));
            const score = minDist + (candidate.hubTier >= 3 ? 0.14 : candidate.hubTier === 2 ? 0.06 : 0);
            if (score > bestScore) {
                bestScore = score;
                bestCapital = candidate;
            }
        }

        if (!bestCapital) return;
        chosenCapitals.push(bestCapital);
        occupied.add(bestCapital.id);
        const owned = [bestCapital.id];
        const frontier = [...(adjacency[bestCapital.id] || [])];

        while (owned.length < regionsPerFaction && frontier.length > 0) {
            frontier.sort((idA, idB) => {
                const a = campaignMap.regionsById[idA];
                const b = campaignMap.regionsById[idB];
                const distA = a ? Math.hypot(a.planeX - bestCapital.planeX, a.planeY - bestCapital.planeY) : 9;
                const distB = b ? Math.hypot(b.planeX - bestCapital.planeX, b.planeY - bestCapital.planeY) : 9;
                return distA - distB;
            });
            const nextId = frontier.shift();
            if (!nextId || occupied.has(nextId)) continue;
            // 保有相邻留白缓冲，避免开局零距离紧贴导致第一秒混战
            const touchesOtherCapital = chosenCapitals.some(
                (other) => other.id !== bestCapital.id && (adjacency[nextId] || []).includes(other.id),
            );
            if (touchesOtherCapital && frontier.length > 1) continue;
            occupied.add(nextId);
            owned.push(nextId);
            (adjacency[nextId] || []).forEach((nbId) => {
                if (!occupied.has(nbId) && !frontier.includes(nbId)) {
                    frontier.push(nbId);
                }
            });
        }

        result[factionId] = {
            capitalId: bestCapital.id,
            territoryIds: owned,
        };
    });

    return result;
}
