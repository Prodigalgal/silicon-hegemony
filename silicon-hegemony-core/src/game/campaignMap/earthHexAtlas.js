/**
 * @file earthHexAtlas.js
 * @description 真实地球 / 单国预采样六角格地图图集（Pre-Sampled Earth Hex Atlas）：
 *              1. 将离线构建生成的轻量级紧凑行政目录 (world-catalog.json) 与预采样六角格坐标
 *                 (world-hex-map.json / countries-hex-atlas.json) 瞬时还原为完整 `campaignMap`；
 *              2. 玩家进入世界地图或单国战区时不再下载 40MB 原始 GeoJSON，也无需在主线程执行拓扑简化与采样，
 *                 首屏加载耗时由数秒降至 ~10ms 级；
 *              3. 保留完整向后兼容：若自定义子集或单测未预加载图集，自动回退实时采样。
 */

import {
    HEX_DIRECTIONS,
    axialToPlane,
    computeHexPlaneArea,
    getHexPolygonPlane,
    makeHexKey,
} from './hexGridMath.js';
import { buildHexRailCorridors } from './hexPathing.js';
import { formatEarthRegionShortName } from './earthLocaleNames.js';

export const EARTH_HEX_ATLAS_VERSION = 1;

const TERRAIN_LIST = ['PLAINS', 'FOREST', 'MOUNTAINS', 'MOUNTAIN', 'DESERT', 'SWAMP', 'URBAN'];
const CLIMATE_LIST = ['TEMPERATE', 'ARCTIC', 'TROPICAL', 'ARID', 'SUBTROPICAL'];

const TERRAIN_INDEX = new Map(TERRAIN_LIST.map((t, i) => [t, i]));
const CLIMATE_INDEX = new Map(CLIMATE_LIST.map((c, i) => [c, i]));

const PRE_SAMPLED_REGISTRY = {
    worldMap: null,
    countriesByName: new Map(),
};

function roundNum(value, decimals = 4) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const f = 10 ** decimals;
    return Math.round(n * f) / f;
}

/**
 * 将运行态行政目录压缩为紧凑可序列化 JSON（不含 40MB GeoJSON featuresById）。
 */
export function packEarthCatalog(catalog) {
    const allTerritoryIds = Array.isArray(catalog?.allTerritoryIds)
        ? [...catalog.allTerritoryIds]
        : Object.keys(catalog?.definitionsById || {}).sort((a, b) => a.localeCompare(b));
    const idxById = new Map(allTerritoryIds.map((id, i) => [id, i]));
    const defsById = catalog?.definitionsById || {};
    const adjById = catalog?.adjacencyById || {};

    const connectedIndices = (catalog?.connectedTerritoryIds || [])
        .map((id) => idxById.get(id))
        .filter((idx) => Number.isInteger(idx));

    const defs = allTerritoryIds.map((id) => {
        const d = defsById[id] || {};
        const terrainKey = String(d.terrain || 'PLAINS').toUpperCase();
        const climateKey = String(d.climateBand || 'TEMPERATE').toUpperCase();
        return [
            d.regionName || id,
            d.countryName || 'Unknown',
            d.code || '',
            roundNum(d.latitude, 4),
            roundNum(d.longitude, 4),
            roundNum(d.area, 6),
            TERRAIN_INDEX.get(terrainKey) ?? 0,
            Math.round(Number(d.basePopulation) || 500000),
            Math.round(Number(d.moneyYield) || 50),
            Number(d.economicTier) || 0,
            Number(d.serverNodeLevel) || 0,
            CLIMATE_INDEX.get(climateKey) ?? 0,
            Number(d.profileVersion) || 2,
        ];
    });

    const adj = allTerritoryIds.map((id) => (
        (adjById[id] || [])
            .map((nb) => idxById.get(nb))
            .filter((idx) => Number.isInteger(idx))
    ));

    return {
        version: EARTH_HEX_ATLAS_VERSION,
        generatedAt: new Date().toISOString(),
        allTerritoryIds,
        connectedIndices,
        defs,
        adj,
    };
}

/**
 * 将紧凑行政目录还原为标准 `territoryCatalog` 结构。
 */
export function unpackEarthCatalog(packed) {
    if (!packed || packed.version !== EARTH_HEX_ATLAS_VERSION || !Array.isArray(packed.allTerritoryIds)) {
        return null;
    }
    const allTerritoryIds = packed.allTerritoryIds;
    const rawDefs = Array.isArray(packed.defs) ? packed.defs : [];
    const rawAdj = Array.isArray(packed.adj) ? packed.adj : [];
    const definitionsById = {};
    const adjacencyById = {};

    for (let i = 0; i < allTerritoryIds.length; i += 1) {
        const id = allTerritoryIds[i];
        const row = rawDefs[i] || [];
        const regionName = row[0] || id;
        const countryName = row[1] || 'Unknown';
        definitionsById[id] = {
            id,
            name: formatEarthRegionShortName(regionName, countryName, id, 'zh'),
            enName: formatEarthRegionShortName(regionName, countryName, id, 'en'),
            regionName,
            countryName,
            code: row[2] || id,
            latitude: Number(row[3]) || 0,
            longitude: Number(row[4]) || 0,
            area: Number(row[5]) || 0.01,
            terrain: TERRAIN_LIST[row[6]] || 'PLAINS',
            basePopulation: Number(row[7]) || 500000,
            moneyYield: Number(row[8]) || 50,
            economicTier: Number(row[9]) || 0,
            serverNodeLevel: Number(row[10]) || 0,
            climateBand: CLIMATE_LIST[row[11]] || 'TEMPERATE',
            profileVersion: Number(row[12]) || 2,
        };
        const nbs = rawAdj[i] || [];
        const resolved = [];
        for (let k = 0; k < nbs.length; k += 1) {
            const nbId = allTerritoryIds[nbs[k]];
            if (nbId) resolved.push(nbId);
        }
        adjacencyById[id] = resolved;
    }

    const connectedTerritoryIds = Array.isArray(packed.connectedIndices)
        ? packed.connectedIndices.map((idx) => allTerritoryIds[idx]).filter(Boolean)
        : allTerritoryIds.filter((id) => (adjacencyById[id]?.length || 0) > 0);

    return {
        allTerritoryIds,
        connectedTerritoryIds,
        definitionsById,
        adjacencyById,
        featuresById: {},
        isPreSampledEarthCatalog: true,
    };
}

/**
 * 将 `buildGeoCampaignMap` 生成的地球/单国六角格地图打包为极简静态 JSON。
 */
export function packPreSampledEarthHexMap(campaignMap, {
    scope = 'WORLD',
    countryName = '',
    catalogRegionIds = null,
} = {}) {
    if (!campaignMap || campaignMap.tileShape !== 'hex' || !campaignMap.hexGrid) {
        return null;
    }
    const regionIds = Array.isArray(campaignMap.regionIds)
        ? campaignMap.regionIds
        : Object.keys(campaignMap.regionsById || {});
    const idxByRegionId = new Map(regionIds.map((id, i) => [id, i]));
    const useCatalogRegionOrder = Boolean(
        scope === 'WORLD'
        && Array.isArray(catalogRegionIds)
        && catalogRegionIds.length === regionIds.length
        && regionIds.every((id, i) => catalogRegionIds[i] === id),
    );

    const regionMeta = regionIds.map((id) => {
        const r = campaignMap.regionsById?.[id] || {};
        const bbox = Array.isArray(r.bbox) && r.bbox.length === 4
            ? r.bbox
            : [r.planeX ?? 0.5, r.planeY ?? 0.5, r.planeX ?? 0.5, r.planeY ?? 0.5];
        return [
            roundNum(r.planeX, 4),
            roundNum(r.planeY, 4),
            r.isCoast ? 1 : 0,
            Number(r.hubTier) || 1,
            roundNum(bbox[0], 4),
            roundNum(bbox[1], 4),
            roundNum(bbox[2], 4),
            roundNum(bbox[3], 4),
        ];
    });

    const tileIds = Array.isArray(campaignMap.tileIds) ? campaignMap.tileIds : [];
    const tiles = [];
    for (let i = 0; i < tileIds.length; i += 1) {
        const t = campaignMap.tilesById?.[tileIds[i]];
        if (!t) continue;
        const rIdx = idxByRegionId.get(t.stateId);
        if (!Number.isInteger(rIdx)) continue;
        tiles.push([t.q, t.r, rIdx, t.isHub ? 1 : 0]);
    }

    const rails = [];
    (campaignMap.rails || []).forEach((rail) => {
        const a = idxByRegionId.get(rail.fromId);
        const b = idxByRegionId.get(rail.toId);
        if (Number.isInteger(a) && Number.isInteger(b)) {
            rails.push([a, b]);
        }
    });

    const layout = campaignMap.hexGrid;
    return {
        version: EARTH_HEX_ATLAS_VERSION,
        scope,
        countryName: countryName || '',
        seed: campaignMap.seed || (scope === 'COUNTRY' ? `GEO_COUNTRY_${countryName}` : 'GEO_WORLD_EARTH'),
        archetype: campaignMap.archetype || (scope === 'COUNTRY' ? countryName : 'world_earth'),
        hexLayout: {
            orientation: layout.orientation || 'pointy',
            radius: layout.radius,
            originX: layout.originX ?? 0.5,
            originY: layout.originY ?? 0.5,
            aspect: layout.aspect,
        },
        ...(useCatalogRegionOrder ? { useCatalogRegionOrder: true } : { regionIds }),
        regionMeta,
        tiles,
        rails,
    };
}

/**
 * 将预采样六角格地图瞬时水合为完整运行态 `campaignMap`（典型耗时 < 8ms）。
 */
export function hydratePreSampledEarthHexMap(packed, catalog) {
    if (!packed || packed.version !== EARTH_HEX_ATLAS_VERSION || !packed.hexLayout || !catalog?.definitionsById) {
        return null;
    }

    const isCountryScope = packed.scope === 'COUNTRY';
    const regionIds = packed.useCatalogRegionOrder
        ? (catalog.allTerritoryIds || [])
        : (Array.isArray(packed.regionIds) ? packed.regionIds : []);
    if (regionIds.length === 0) return null;

    const includedSet = new Set(regionIds);
    const regionsById = {};
    const adjacencyById = {};
    const regionMeta = Array.isArray(packed.regionMeta) ? packed.regionMeta : [];

    for (let i = 0; i < regionIds.length; i += 1) {
        const id = regionIds[i];
        const def = catalog.definitionsById[id];
        if (!def) continue;
        const meta = regionMeta[i] || [0.5, 0.5, 0, 1, 0.49, 0.49, 0.51, 0.51];
        const planeX = Number(meta[0]) || 0.5;
        const planeY = Number(meta[1]) || 0.5;
        const shortNameZh = formatEarthRegionShortName(def.regionName, def.countryName, id, 'zh');
        const shortNameEn = formatEarthRegionShortName(def.regionName, def.countryName, id, 'en');
        const neighbors = (catalog.adjacencyById?.[id] || []).filter((nb) => includedSet.has(nb));
        adjacencyById[id] = neighbors;

        regionsById[id] = {
            id,
            name: shortNameZh,
            enName: shortNameEn,
            nameEn: shortNameEn,
            fullName: def.name || shortNameZh,
            countryName: def.countryName || packed.countryName || 'World',
            terrain: def.terrain || 'PLAINS',
            latitude: def.latitude ?? 0,
            longitude: def.longitude ?? 0,
            area: def.area ?? 0.01,
            planeX,
            planeY,
            polygon: null,
            polygons: [],
            polygonParts: [],
            bbox: [Number(meta[4]) || planeX - 0.01, Number(meta[5]) || planeY - 0.01, Number(meta[6]) || planeX + 0.01, Number(meta[7]) || planeY + 0.01],
            isCoast: Boolean(meta[2]),
            hubTier: Number(meta[3]) || 1,
            hasRail: false,
            serverNodeLevel: def.serverNodeLevel ?? 0,
            economicTier: def.economicTier ?? 1,
            basePopulation: def.basePopulation ?? 500000,
            moneyYield: def.moneyYield ?? 50,
            climateBand: def.climateBand || 'TEMPERATE',
            tileIds: [],
            hubTileId: null,
        };
    }

    const rails = [];
    const railPairKeys = [];
    const railSet = new Set();
    (packed.rails || []).forEach(([aIdx, bIdx]) => {
        const fromId = regionIds[aIdx];
        const toId = regionIds[bIdx];
        const rFrom = regionsById[fromId];
        const rTo = regionsById[toId];
        if (!rFrom || !rTo || fromId === toId) return;
        const pairKey = fromId < toId ? `${fromId}|${toId}` : `${toId}|${fromId}`;
        if (railSet.has(pairKey)) return;
        railSet.add(pairKey);
        rFrom.hasRail = true;
        rTo.hasRail = true;
        rails.push({ fromId, toId, pairKey });
        railPairKeys.push(pairKey);
    });

    // 宏观行政边界摘要（供雷达/铁路/旧查询接口兼容）
    const borders = [];
    const seenStatePairs = new Set();
    for (let i = 0; i < regionIds.length; i += 1) {
        const leftId = regionIds[i];
        const leftR = regionsById[leftId];
        if (!leftR) continue;
        const nbs = adjacencyById[leftId] || [];
        for (let k = 0; k < nbs.length; k += 1) {
            const rightId = nbs[k];
            const rightR = regionsById[rightId];
            if (!rightR || leftId === rightId) continue;
            const pairKey = leftId < rightId ? `${leftId}|${rightId}` : `${rightId}|${leftId}`;
            if (seenStatePairs.has(pairKey)) continue;
            seenStatePairs.add(pairKey);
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
                a: [roundNum(mx - nx, 4), roundNum(my - ny, 4)],
                b: [roundNum(mx + nx, 4), roundNum(my + ny, 4)],
                sameCountry: Boolean(leftR.countryName && leftR.countryName === rightR.countryName),
                isRiver: false,
                isRail: railSet.has(pairKey),
            });
        }
    }

    const layout = {
        orientation: packed.hexLayout.orientation || 'pointy',
        radius: Number(packed.hexLayout.radius) || 0.015,
        originX: Number(packed.hexLayout.originX) || 0.5,
        originY: Number(packed.hexLayout.originY) || 0.5,
        aspect: Number(packed.hexLayout.aspect) || (168 / 105),
    };
    const hexArea = Number((computeHexPlaneArea(layout) * 1000).toFixed(4));

    const tileIds = [];
    const tilesById = {};
    const tileIdByHexKey = {};
    const tileAdjacencyById = {};
    const tileCountByState = {};
    const rawTiles = Array.isArray(packed.tiles) ? packed.tiles : [];

    for (let idx = 0; idx < rawTiles.length; idx += 1) {
        const row = rawTiles[idx];
        const q = Number(row[0]) || 0;
        const r = Number(row[1]) || 0;
        const stateId = regionIds[row[2]];
        const isHub = Boolean(row[3]);
        const reg = regionsById[stateId];
        if (!reg) continue;

        const tileId = `tile_${String(idx + 1).padStart(4, '0')}`;
        const hKey = makeHexKey(q, r);
        const localOrd = (tileCountByState[stateId] || 0) + 1;
        tileCountByState[stateId] = localOrd;
        const [px, py] = axialToPlane(q, r, layout);
        const poly = getHexPolygonPlane(q, r, layout);

        tileIds.push(tileId);
        tileIdByHexKey[hKey] = tileId;
        tileAdjacencyById[tileId] = [];
        reg.tileIds.push(tileId);
        if (isHub || !reg.hubTileId) {
            reg.hubTileId = tileId;
            if (!reg.polygon) {
                reg.polygon = poly;
                reg.polygons = [poly];
                reg.polygonParts = [{ outer: poly, holes: [] }];
            }
        }

        const isMountain = reg.terrain === 'MOUNTAINS' || reg.terrain === 'MOUNTAIN';
        tilesById[tileId] = {
            id: tileId,
            index: idx,
            q,
            r,
            hexKey: hKey,
            stateId,
            name: isHub ? `${reg.name}·城心` : `${reg.name}·${localOrd}区`,
            enName: isHub ? `${reg.enName || reg.name} Core` : `${reg.enName || reg.name} #${localOrd}`,
            terrain: reg.terrain || 'PLAINS',
            isCoast: false,
            isHub,
            elevation: isMountain ? 0.78 : (reg.isCoast ? 0.34 : 0.48),
            planeX: px,
            planeY: py,
            radius: layout.radius,
            area: hexArea,
            polygon: poly,
        };
    }

    // 精确 6 向邻接、共享矢量边与海岸标记
    const tileBorders = [];
    for (let i = 0; i < tileIds.length; i += 1) {
        const tid = tileIds[i];
        const tile = tilesById[tid];
        let neighborCount = 0;
        for (let dirIdx = 0; dirIdx < 6; dirIdx += 1) {
            const dir = HEX_DIRECTIONS[dirIdx];
            const nbKey = makeHexKey(tile.q + dir.dq, tile.r + dir.dr);
            const nbTid = tileIdByHexKey[nbKey];
            if (!nbTid) continue;
            neighborCount += 1;
            tileAdjacencyById[tid].push(nbTid);
            if (tid < nbTid) {
                const nbTile = tilesById[nbTid];
                const sameState = tile.stateId === nbTile.stateId;
                const statePairKey = tile.stateId < nbTile.stateId
                    ? `${tile.stateId}|${nbTile.stateId}`
                    : `${nbTile.stateId}|${tile.stateId}`;
                tileBorders.push({
                    leftId: tid,
                    rightId: nbTid,
                    leftStateId: tile.stateId,
                    rightStateId: nbTile.stateId,
                    sameState,
                    pairKey: `${tid}|${nbTid}`,
                    a: tile.polygon[dirIdx],
                    b: tile.polygon[(dirIdx + 1) % 6],
                    isRiver: false,
                    isRail: !sameState && railSet.has(statePairKey),
                });
            }
        }
        tile.isCoast = neighborCount < 6;
    }

    const hexRailData = buildHexRailCorridors({
        regionsById,
        tilesById,
        tileAdjacencyById,
        rails,
        maxRailHops: isCountryScope ? 28 : 24,
    });
    const railEdgeSet = new Set(hexRailData.railTileEdgeKeys);
    const validRailPairSet = new Set(hexRailData.railPairKeys);
    tileBorders.forEach((tb) => {
        tb.isRail = railEdgeSet.has(tb.pairKey);
    });
    borders.forEach((b) => {
        b.isRail = validRailPairSet.has(b.pairKey);
    });

    return {
        version: 2,
        preSampled: true,
        sourceType: isCountryScope ? 'geo_country' : 'geo_world',
        tileShape: 'hex',
        hexGrid: {
            ...layout,
            tileIdByHexKey,
        },
        tileCount: tileIds.length,
        tileIds,
        tilesById,
        tileAdjacencyById,
        tileBorders,
        usePolygonOutlines: true,
        watertightTopology: true,
        seed: packed.seed,
        archetype: packed.archetype,
        regionCount: Object.keys(regionsById).length,
        bounds: { width: 1, height: 1 },
        regionIds: Object.keys(regionsById),
        regionsById,
        adjacencyById,
        borders,
        sharedBorderArcs: [],
        coastBorderArcs: [],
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

export function registerPreSampledEarthHexAtlas({ worldMap = null, countriesByName = null } = {}) {
    if (worldMap) {
        PRE_SAMPLED_REGISTRY.worldMap = worldMap;
    }
    if (countriesByName && typeof countriesByName === 'object') {
        Object.entries(countriesByName).forEach(([countryName, packed]) => {
            if (countryName && packed) {
                PRE_SAMPLED_REGISTRY.countriesByName.set(countryName, packed);
            }
        });
    }
}

export function clearPreSampledEarthHexAtlas() {
    PRE_SAMPLED_REGISTRY.worldMap = null;
    PRE_SAMPLED_REGISTRY.countriesByName.clear();
}

export function hasPreSampledEarthHexAtlas() {
    return Boolean(PRE_SAMPLED_REGISTRY.worldMap);
}

/**
 * 若预采样图集命中当前世界/单国请求，则直接毫秒级水合返回，跳过 40MB 原始 GeoJSON 拓扑与采样。
 */
export function resolvePreSampledEarthHexMap(catalog, {
    mapScope = 'WORLD',
    territoryIds = null,
    countryName = '',
} = {}) {
    if (!catalog?.definitionsById) return null;
    const isCountryScope = mapScope === 'COUNTRY';
    if (!isCountryScope) {
        if (!PRE_SAMPLED_REGISTRY.worldMap) return null;
        if (Array.isArray(territoryIds) && territoryIds.length > 0 && territoryIds.length < (catalog.allTerritoryIds?.length || 0)) {
            return null;
        }
        return hydratePreSampledEarthHexMap(PRE_SAMPLED_REGISTRY.worldMap, catalog);
    }

    let resolvedCountry = countryName;
    if (!resolvedCountry && Array.isArray(territoryIds) && territoryIds.length > 0) {
        resolvedCountry = catalog.definitionsById[territoryIds[0]]?.countryName || '';
    }
    if (!resolvedCountry) return null;

    const packedCountry = PRE_SAMPLED_REGISTRY.countriesByName.get(resolvedCountry);
    if (!packedCountry) return null;
    if (Array.isArray(territoryIds) && territoryIds.length > 0 && packedCountry.regionIds?.length && territoryIds.length !== packedCountry.regionIds.length) {
        return null;
    }
    return hydratePreSampledEarthHexMap(packedCountry, catalog);
}
