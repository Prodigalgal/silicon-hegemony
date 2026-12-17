import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import {
    HEX_ASPECT,
    axialToPlane,
    buildRegularHexLattice,
    getHexPolygonPlane,
    hexDistance,
    planeToAxial,
} from '../../src/game/campaignMap/hexGridMath.js';
import { generateCampaignMap } from '../../src/game/campaignMap/campaignMapGenerator.js';
import { buildGeoCampaignMap } from '../../src/game/campaignMap/campaignMapGeoAdapter.js';
import {
    clearPreSampledEarthHexAtlas,
    hydratePreSampledEarthHexMap,
    packEarthCatalog,
    packPreSampledEarthHexMap,
    registerPreSampledEarthHexAtlas,
    unpackEarthCatalog,
} from '../../src/game/campaignMap/earthHexAtlas.js';
import { createInitialGameState, START_LOCATION_MODE, START_LOCATION_SCOPE, START_LOCATION_SELECTION_MODE, START_MAP_SCOPE } from '../../src/game/utils.js';
import { pickTileAtPlane } from '../../src/game/tactical/tacticalTileState.js';
import { createTacticalTileMission, constructTacticalTileDefense } from '../../src/game/tactical/tacticalTileOrders.js';
import { computeFactionSupplyNetworkSnapshot } from '../../src/game/supplyLineRules.js';
import { MISSION_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { setTerritoryCatalog } from '../../src/game/territoryCatalog.js';

test('hexGridMath 生成 3D 沙盘等边正六边形（168x105 零拉伸）并支持 O(1) 精确轴向坐标往返', () => {
    const lattice = buildRegularHexLattice({ targetLandCount: 420, fillRatio: 0.65 });
    assert.ok(lattice.cells.length >= 520, `expected >= 520 hex cells, got ${lattice.cells.length}`);
    const layout = lattice.hexLayout;
    assert.equal(layout.orientation, 'pointy');
    assert.ok(Math.abs(layout.aspect - HEX_ASPECT) < 1e-5);

    // 校验每条边在 3D 沙盘世界空间 (168 × 105) 长度完全相等（严格正六边形）
    const sample = lattice.cells[Math.floor(lattice.cells.length / 2)];
    const poly = getHexPolygonPlane(sample.q, sample.r, layout);
    assert.equal(poly.length, 6);
    const worldEdgeLens = [];
    for (let i = 0; i < 6; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % 6];
        const dx = (b[0] - a[0]) * 168;
        const dy = (b[1] - a[1]) * 105;
        worldEdgeLens.push(Math.hypot(dx, dy));
    }
    const minLen = Math.min(...worldEdgeLens);
    const maxLen = Math.max(...worldEdgeLens);
    assert.ok((maxLen - minLen) / maxLen < 0.005, `expected equilateral 3D hex edges, got ${worldEdgeLens.join(',')}`);

    // 校验所有格心 planeToAxial 往返 100% 精准
    for (let i = 0; i < lattice.cells.length; i += 1) {
        const c = lattice.cells[i];
        const [px, py] = axialToPlane(c.q, c.r, layout);
        const back = planeToAxial(px, py, layout);
        assert.equal(back.q, c.q);
        assert.equal(back.r, c.r);
    }

    assert.equal(hexDistance({ q: 0, r: 0 }, { q: 2, r: -1 }), 2);
    assert.equal(hexDistance({ q: -1, r: 2 }, { q: 2, r: -1 }), 3);
});

test('程序战役图全量采用标准六边形微地块 + 行政大省聚簇，支持 (q, r) O(1) 拾取与直接六角坐标下令', () => {
    const map = generateCampaignMap({ seed: 'HEX-PURE-TEST-1', regionCount: 48, archetype: 'continental' });
    assert.equal(map.tileShape, 'hex');
    assert.ok(map.hexGrid && map.hexGrid.orientation === 'pointy');
    assert.ok(map.tileCount >= 220);

    // 所有微地块均为 6 边形且带完整整数轴向坐标 (q, r)
    map.tileIds.forEach((tid) => {
        const t = map.tilesById[tid];
        assert.equal(t.polygon.length, 6);
        assert.ok(Number.isInteger(t.q) && Number.isInteger(t.r));
        assert.ok((map.tileAdjacencyById[tid] || []).length <= 6);
        const picked = pickTileAtPlane(map, t.planeX, t.planeY);
        assert.equal(picked?.id, tid);
    });

    // 验证通过轴向坐标 (q, r) 直接修筑工事与发起单格突击
    const state = createInitialGameState([
        { name: 'Hex Blue', isHuman: true },
        { name: 'Hex Red', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'HEX-ORDER-TEST',
        pixelSandbox: false,
        regionCount: 36,
    });
    state.factions.faction_1.money = 3000;
    const f1Tile = state.campaignMap.tileIds
        .map((id) => state.campaignMap.tilesById[id])
        .find((t) => state.tacticalTiles.ownerByTileId[t.id] === 'faction_1');
    assert.ok(f1Tile);

    const defRes = constructTacticalTileDefense(state, {
        factionId: 'faction_1',
        q: f1Tile.q,
        r: f1Tile.r,
        kind: 'fortification',
    });
    assert.equal(defRes.ok, true);
    assert.equal(defRes.tileId, f1Tile.id);

    const neutralAdjId = state.campaignMap.tileIds.find((id) => (
        state.tacticalTiles.ownerByTileId[id] === null
        && (state.campaignMap.tileAdjacencyById[id] || []).some((nb) => state.tacticalTiles.ownerByTileId[nb] === 'faction_1')
    ));
    if (neutralAdjId) {
        const neutralTile = state.campaignMap.tilesById[neutralAdjId];
        const atkRes = createTacticalTileMission(state, {
            factionId: 'faction_1',
            targetQ: neutralTile.q,
            targetR: neutralTile.r,
            missionType: MISSION_TYPES.ASSAULT_TILE,
        });
        assert.equal(atkRes.ok, true, `expected hex (q,r) assault order to succeed: ${atkRes.errors?.join(',')}`);
    }
});

test('地球 GeoJSON 地图（单国与全球视图）自动执行规则六边形采样并无缝接入战术微地块系统', () => {
    const makeRect = (lon0, lat0, lon1, lat1) => [[
        [lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0],
    ]];
    const catalog = {
        allTerritoryIds: ['NorthCN', 'SouthCN', 'WestCN', 'TinyCity', 'Korea'],
        connectedTerritoryIds: ['NorthCN', 'SouthCN', 'WestCN', 'TinyCity', 'Korea'],
        definitionsById: {
            NorthCN: { id: 'NorthCN', name: 'NorthCN', regionName: '华北', countryName: 'China', latitude: 38, longitude: 115, terrain: 'PLAINS', basePopulation: 8000000, economicTier: 2 },
            SouthCN: { id: 'SouthCN', name: 'SouthCN', regionName: '华南', countryName: 'China', latitude: 26, longitude: 115, terrain: 'FOREST', basePopulation: 9000000, economicTier: 2 },
            WestCN: { id: 'WestCN', name: 'WestCN', regionName: '西部', countryName: 'China', latitude: 33, longitude: 102, terrain: 'MOUNTAINS', basePopulation: 4000000, economicTier: 1 },
            TinyCity: { id: 'TinyCity', name: 'TinyCity', regionName: '京津', countryName: 'China', latitude: 39.9, longitude: 116.4, terrain: 'URBAN', basePopulation: 6000000, economicTier: 3 },
            Korea: { id: 'Korea', name: 'Korea', regionName: '半岛', countryName: 'Korea', latitude: 36, longitude: 127.5, terrain: 'PLAINS', basePopulation: 5000000, economicTier: 2 },
        },
        adjacencyById: {
            NorthCN: ['SouthCN', 'WestCN', 'TinyCity'],
            SouthCN: ['NorthCN', 'WestCN'],
            WestCN: ['NorthCN', 'SouthCN'],
            TinyCity: ['NorthCN'],
            Korea: [],
        },
        featuresById: {
            NorthCN: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: makeRect(108, 32, 122, 43) } },
            SouthCN: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: makeRect(108, 21, 122, 32) } },
            WestCN: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: makeRect(94, 24, 108, 41) } },
            TinyCity: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: makeRect(116.1, 39.6, 116.7, 40.2) } },
            Korea: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: makeRect(126, 34, 129.5, 38.5) } },
        },
    };

    // 1. 单国地图采样
    const countryMap = buildGeoCampaignMap(catalog, { mapScope: 'COUNTRY', countryName: 'China' });
    assert.equal(countryMap.tileShape, 'hex');
    assert.ok(countryMap.tileCount >= 60, `expected >= 60 sampled country hexes, got ${countryMap.tileCount}`);
    assert.ok(countryMap.regionsById.TinyCity.tileIds.length >= 1, 'tiny city province must be guaranteed at least 1 hex');
    assert.ok(countryMap.regionsById.NorthCN.hubTileId, 'province must assign a hubTileId');
    countryMap.tileIds.forEach((tid) => {
        const t = countryMap.tilesById[tid];
        assert.equal(t.polygon.length, 6);
        assert.ok(Number.isInteger(t.q) && Number.isInteger(t.r));
    });

    // 2. 全球视图 + WORLD_EARTH 初始化自动挂载 tacticalTiles
    setTerritoryCatalog(catalog);
    const earthState = createInitialGameState([
        { name: 'Earth Blue', isHuman: true },
        { name: 'Earth Red', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.WORLD_EARTH,
        useStrategicBoard: true,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        territoryId: 'NorthCN',
        mapScope: START_MAP_SCOPE.WORLD,
    });
    assert.equal(earthState.campaignMap.tileShape, 'hex');
    assert.ok(earthState.tacticalTiles?.ownerByTileId, 'WORLD_EARTH should initialize tacticalTiles');
    const ownedHexCount = Object.values(earthState.tacticalTiles.ownerByTileId).filter((o) => o === 'faction_1').length;
    assert.ok(ownedHexCount >= 1, 'player faction should own sampled Earth hexes');

    // 3. 验证离线打包 -> 水合与静态预采样地球图集快速加载路径
    const packedCat = packEarthCatalog(catalog);
    const unpackedCat = unpackEarthCatalog(packedCat);
    assert.equal(unpackedCat.allTerritoryIds.length, catalog.allTerritoryIds.length);
    const packedCn = packPreSampledEarthHexMap(countryMap, { scope: 'COUNTRY', countryName: 'China' });
    const hydratedCn = hydratePreSampledEarthHexMap(packedCn, unpackedCat);
    assert.equal(hydratedCn.tileShape, 'hex');
    assert.equal(hydratedCn.preSampled, true);
    assert.equal(hydratedCn.tileCount, countryMap.tileCount);

    const atlasDir = resolve(process.cwd(), '../silicon-hegemony-WebGL/public/data/earth-hex');
    if (existsSync(resolve(atlasDir, 'world-catalog.json'))) {
        try {
            const worldCat = unpackEarthCatalog(JSON.parse(readFileSync(resolve(atlasDir, 'world-catalog.json'), 'utf8')));
            const worldPacked = JSON.parse(readFileSync(resolve(atlasDir, 'world-hex-map.json'), 'utf8'));
            const countriesPacked = JSON.parse(readFileSync(resolve(atlasDir, 'countries-hex-atlas.json'), 'utf8'));
            registerPreSampledEarthHexAtlas({
                worldMap: worldPacked,
                countriesByName: countriesPacked.countriesByName,
            });
            const t0 = performance.now();
            const preWorld = buildGeoCampaignMap(worldCat, { mapScope: 'WORLD' });
            const worldMs = performance.now() - t0;
            assert.equal(preWorld.preSampled, true);
            assert.equal(preWorld.tileShape, 'hex');
            assert.ok(preWorld.tileCount >= 2000, `expected >= 2000 world hexes, got ${preWorld.tileCount}`);
            assert.ok(worldMs < 1500, `pre-sampled WORLD hydration should be instant, took ${worldMs.toFixed(1)} ms`);

            const t1 = performance.now();
            const preChina = buildGeoCampaignMap(worldCat, { mapScope: 'COUNTRY', countryName: 'China' });
            const chinaMs = performance.now() - t1;
            assert.equal(preChina.preSampled, true);
            assert.equal(preChina.tileShape, 'hex');
            assert.ok(preChina.tileCount >= 200, `expected >= 200 China hexes, got ${preChina.tileCount}`);
            assert.ok(chinaMs < 350, `pre-sampled China hydration should be instant, took ${chinaMs.toFixed(1)} ms`);
        } finally {
            clearPreSampledEarthHexAtlas();
        }
    }
});

test('所有铁路走廊严格沿陆地相邻六角格步进（绝不跨海），且六角格补给网按六边形邻接判定连通/切断', () => {
    for (const archetype of ['continental', 'archipelago', 'corridor']) {
        const map = generateCampaignMap({ seed: `HEX-RAIL-${archetype}`, regionCount: 56, archetype });
        assert.ok(Array.isArray(map.rails));
        for (const rail of map.rails) {
            assert.ok(Array.isArray(rail.tilePath) && rail.tilePath.length >= 2, `rail ${rail.pairKey} missing hex tilePath`);
            for (let i = 0; i < rail.tilePath.length - 1; i += 1) {
                const a = rail.tilePath[i];
                const b = rail.tilePath[i + 1];
                assert.ok(
                    (map.tileAdjacencyById[a] || []).includes(b),
                    `rail step ${a} -> ${b} in ${archetype} must be strictly adjacent land hexes (no ocean jump!)`,
                );
            }
        }
    }

    // 验证六角格补给网按 tileAdjacencyById 判定切断：把非首都领土所有六角格改为中立/敌占后立即断补
    const state = createInitialGameState([
        { name: 'Hex Supply Blue', isHuman: true },
        { name: 'Hex Supply Red', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'HEX-SUPPLY-CUT-TEST',
        regionCount: 36,
    });
    const f1Regions = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const capitalT = f1Regions.find((t) => t.is_capital);
    const nonCapT = f1Regions.find((t) => !t.is_capital);
    assert.ok(capitalT && nonCapT);

    const beforeSnap = computeFactionSupplyNetworkSnapshot(state, 'faction_1');
    assert.ok(beforeSnap.landConnectedIds.has(capitalT.id));

    // 将首都与 nonCapT 之间除两省外所有己方六角格及 nonCapT 的邻接过渡格切断（交由 faction_2 占据）
    const nonCapTileSet = new Set(state.campaignMap.regionsById[nonCapT.id].tileIds || []);
    const capTileSet = new Set(state.campaignMap.regionsById[capitalT.id].tileIds || []);
    Object.keys(state.tacticalTiles.ownerByTileId).forEach((tid) => {
        if (state.tacticalTiles.ownerByTileId[tid] === 'faction_1' && !capTileSet.has(tid) && !nonCapTileSet.has(tid)) {
            state.tacticalTiles.ownerByTileId[tid] = 'faction_2';
        }
    });
    // 同时隔离直接与首都共享边的 nonCapT 边界格，保留至少 1 个孤立格给 faction_1
    let kept = null;
    for (const tid of nonCapTileSet) {
        const touchesCap = (state.campaignMap.tileAdjacencyById[tid] || []).some((nb) => capTileSet.has(nb));
        if (!touchesCap && !kept) {
            kept = tid;
        } else {
            state.tacticalTiles.ownerByTileId[tid] = 'faction_2';
        }
    }
    if (kept) {
        const afterSnap = computeFactionSupplyNetworkSnapshot(state, 'faction_1');
        assert.equal(afterSnap.landConnectedIds.has(nonCapT.id), false, 'hex-isolated province must lose land supply connection');
    }
});
