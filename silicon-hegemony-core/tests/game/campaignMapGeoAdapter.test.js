import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGeoCampaignMap } from '../../src/game/campaignMap/campaignMapGeoAdapter.js';
import {
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    START_MAP_SCOPE,
    createInitialGameState,
} from '../../src/game/utils.js';
import { isFormationEntity } from '../../src/game/formations/formationCatalog.js';
import { FACILITY_KEYS } from '../../src/game/formations/territoryFacilities.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createGeoFeatureCollectionCatalog() {
    const defs = {
        'Beijing, China': {
            id: 'Beijing, China',
            name: 'Beijing, China',
            regionName: 'Beijing',
            countryName: 'China',
            latitude: 39.9,
            longitude: 116.4,
            area: 0.002,
            terrain: 'URBAN',
            serverNodeLevel: 3,
            economicTier: 3,
            basePopulation: 21000000,
            moneyYield: 140,
        },
        'Hebei, China': {
            id: 'Hebei, China',
            name: 'Hebei, China',
            regionName: 'Hebei',
            countryName: 'China',
            latitude: 38.0,
            longitude: 114.5,
            area: 0.008,
            terrain: 'PLAINS',
            serverNodeLevel: 1,
            economicTier: 2,
            basePopulation: 74000000,
            moneyYield: 110,
        },
        'Shanxi, China': {
            id: 'Shanxi, China',
            name: 'Shanxi, China',
            regionName: 'Shanxi',
            countryName: 'China',
            latitude: 37.8,
            longitude: 112.5,
            area: 0.007,
            terrain: 'MOUNTAIN',
            serverNodeLevel: 1,
            economicTier: 1,
            basePopulation: 34000000,
            moneyYield: 85,
        },
        'Shandong, China': {
            id: 'Shandong, China',
            name: 'Shandong, China',
            regionName: 'Shandong',
            countryName: 'China',
            latitude: 36.6,
            longitude: 117.0,
            area: 0.007,
            terrain: 'PLAINS',
            serverNodeLevel: 2,
            economicTier: 2,
            basePopulation: 98000000,
            moneyYield: 130,
        },
        'Seoul, South Korea': {
            id: 'Seoul, South Korea',
            name: 'Seoul, South Korea',
            regionName: 'Seoul',
            countryName: 'South Korea',
            latitude: 37.5,
            longitude: 127.0,
            area: 0.001,
            terrain: 'URBAN',
            serverNodeLevel: 3,
            economicTier: 3,
            basePopulation: 25000000,
            moneyYield: 135,
        },
    };
    const makeSquare = (lon, lat, d = 1.1) => ({
        type: 'Feature',
        properties: { name: 'Poly' },
        geometry: {
            type: 'Polygon',
            coordinates: [[
                [lon - d, lat - d],
                [lon + d, lat - d],
                [lon + d, lat + d],
                [lon - d, lat + d],
                [lon - d, lat - d],
            ]],
        },
    });

    return {
        allTerritoryIds: Object.keys(defs),
        connectedTerritoryIds: ['Beijing, China', 'Hebei, China', 'Shanxi, China', 'Shandong, China'],
        definitionsById: defs,
        adjacencyById: {
            'Beijing, China': ['Hebei, China'],
            'Hebei, China': ['Beijing, China', 'Shanxi, China', 'Shandong, China'],
            'Shanxi, China': ['Hebei, China'],
            'Shandong, China': ['Hebei, China'],
            'Seoul, South Korea': [],
        },
        featuresById: {
            'Beijing, China': makeSquare(116.4, 39.9, 0.9),
            'Hebei, China': makeSquare(114.5, 38.0, 1.4),
            'Shanxi, China': makeSquare(112.5, 37.8, 1.2),
            'Shandong, China': makeSquare(117.0, 36.6, 1.3),
            'Seoul, South Korea': makeSquare(127.0, 37.5, 0.8),
        },
    };
}

test('buildGeoCampaignMap 可将单国诸省与世界地图适配为素板战略地图', () => {
    const catalog = createGeoFeatureCollectionCatalog();

    const countryMap = buildGeoCampaignMap(catalog, {
        mapScope: 'COUNTRY',
        countryName: 'China',
    });
    assert.equal(countryMap.sourceType, 'geo_country');
    assert.equal(countryMap.usePolygonOutlines, true);
    assert.equal(countryMap.regionCount, 4);
    assert.ok(countryMap.regionsById['Beijing, China']);
    assert.equal(countryMap.regionsById['Seoul, South Korea'], undefined);
    assert.ok(countryMap.regionsById['Beijing, China'].polygons.length >= 1);
    assert.ok(countryMap.rails.length >= 1);

    const worldMap = buildGeoCampaignMap(catalog, { mapScope: 'WORLD' });
    assert.equal(worldMap.sourceType, 'geo_world');
    assert.equal(worldMap.regionCount, 5);
    assert.ok(worldMap.regionsById['Seoul, South Korea']);
});

test('WORLD_EARTH + useStrategicBoard 可初始化单国与世界素板战局并使用师级旗帜编制', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Red Corps', isHuman: true },
        { name: 'Blue Corps', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.WORLD_EARTH,
        useStrategicBoard: true,
        pixelSandbox: false,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        territoryId: 'Alpha',
        mapScope: START_MAP_SCOPE.WORLD,
    });

    assert.ok(state.campaignMap);
    assert.equal(state.campaignMap.sourceType, 'geo_world');
    assert.ok(state.campaignMap.regionCount >= 4);

    const entities = Object.values(state.totalWarSandbox?.entities?.byId || {});
    assert.ok(entities.some((e) => isFormationEntity(e)));
    assert.equal(entities.some((e) => e.type === 'house'), false);
    assert.deepEqual(state.totalWarSandbox?.agents?.byId, {});

    const alphaFacilities = state.territories.Alpha?.facilities;
    assert.ok(alphaFacilities && FACILITY_KEYS.COMMAND_CENTER in alphaFacilities);
});

test('buildGeoCampaignMap 拓扑保真共享弧段简化确保相邻省界严丝合缝且导出 sharedBorderArcs 与孔洞', () => {
    // 构造两块共享复杂弯曲公共边界的相邻省 + 一个内部飞地孔洞
    const sharedCurve = [];
    for (let i = 0; i <= 40; i += 1) {
        const t = i / 40;
        sharedCurve.push([114.0 + t * 4.0, 34.0 + Math.sin(t * Math.PI * 3) * 0.45]);
    }
    const northRing = [
        ...sharedCurve,
        [118.0, 36.5],
        [114.0, 36.5],
        sharedCurve[0],
    ];
    const southRing = [
        [114.0, 31.5],
        [118.0, 31.5],
        ...[...sharedCurve].reverse(),
        [114.0, 31.5],
    ];
    const enclaveHole = [
        [115.6, 35.0],
        [116.2, 35.0],
        [116.2, 35.5],
        [115.6, 35.5],
        [115.6, 35.0],
    ];
    const catalog = {
        allTerritoryIds: ['NorthProv', 'SouthProv'],
        connectedTerritoryIds: ['NorthProv', 'SouthProv'],
        definitionsById: {
            NorthProv: { id: 'NorthProv', name: 'NorthProv', regionName: 'NorthProv', countryName: 'China', latitude: 35.2, longitude: 116.0, terrain: 'PLAINS' },
            SouthProv: { id: 'SouthProv', name: 'SouthProv', regionName: 'SouthProv', countryName: 'China', latitude: 32.8, longitude: 116.0, terrain: 'PLAINS' },
        },
        adjacencyById: { NorthProv: ['SouthProv'], SouthProv: ['NorthProv'] },
        featuresById: {
            NorthProv: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [northRing, enclaveHole] } },
            SouthProv: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [southRing] } },
        },
    };

    const map = buildGeoCampaignMap(catalog, { mapScope: 'COUNTRY', countryName: 'China' });
    assert.equal(map.watertightTopology, true);
    assert.ok(Array.isArray(map.sharedBorderArcs) && map.sharedBorderArcs.length >= 1, 'should extract shared border arc');

    const sharedArc = map.sharedBorderArcs.find((a) => (
        (a.leftId === 'NorthProv' && a.rightId === 'SouthProv')
        || (a.leftId === 'SouthProv' && a.rightId === 'NorthProv')
    ));
    assert.ok(sharedArc && sharedArc.points.length >= 4, 'shared curved border should preserve curvature without breaking topology');

    const northVerts = new Set(map.regionsById.NorthProv.polygon.map((p) => `${p[0]},${p[1]}`));
    const southVerts = new Set(map.regionsById.SouthProv.polygon.map((p) => `${p[0]},${p[1]}`));
    sharedArc.points.forEach((pt) => {
        const k = `${pt[0]},${pt[1]}`;
        assert.ok(northVerts.has(k) && southVerts.has(k), `shared border vertex ${k} must exist identically on BOTH provinces`);
    });
    assert.equal(map.regionsById.NorthProv.polygonParts[0].holes.length, 1, 'enclave hole should be preserved for watertight cutout');
});
