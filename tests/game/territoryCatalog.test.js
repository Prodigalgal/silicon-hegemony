import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { geoCentroid, geoContains } from 'd3-geo';
import { buildTerritoryCatalog, buildTerritoryCatalogFromCache } from '../../src/game/territoryCatalog.js';

describe('territoryCatalog representative point', () => {
    it('centroid 落在 multi-polygon 空白区域时会选择行政区内部锚点', () => {
        const feature = {
            type: 'Feature',
            properties: {
                admin: 'Testland',
                name: 'Twin Islands',
            },
            geometry: {
                type: 'MultiPolygon',
                coordinates: [
                    [[
                        [0, 0],
                        [0, 2],
                        [2, 2],
                        [2, 0],
                        [0, 0],
                    ]],
                    [[
                        [20, 0],
                        [20, 2],
                        [22, 2],
                        [22, 0],
                        [20, 0],
                    ]],
                ],
            },
        };
        const centroid = geoCentroid(feature);
        const catalog = buildTerritoryCatalog({
            type: 'FeatureCollection',
            features: [feature],
        });
        const definition = catalog.definitionsById['Twin Islands, Testland'];

        assert.equal(geoContains(feature, centroid), false);
        assert.equal(geoContains(feature, [definition.longitude, definition.latitude]), true);
        assert.ok(
            definition.longitude < 5 || definition.longitude > 18,
            `representative longitude should land on one island, got ${definition.longitude}`,
        );
    });

    it('centroid 已经在行政区内部时保持原始 centroid 作为稳定锚点', () => {
        const feature = {
            type: 'Feature',
            properties: {
                admin: 'Testland',
                name: 'Central',
            },
            geometry: {
                type: 'Polygon',
                coordinates: [[
                    [0, 0],
                    [0, 4],
                    [4, 4],
                    [4, 0],
                    [0, 0],
                ]],
            },
        };
        const centroid = geoCentroid(feature);
        const catalog = buildTerritoryCatalog({
            type: 'FeatureCollection',
            features: [feature],
        });
        const definition = catalog.definitionsById['Central, Testland'];

        assert.equal(geoContains(feature, centroid), true);
        assert.ok(Math.abs(definition.longitude - centroid[0]) < 0.000001);
        assert.ok(Math.abs(definition.latitude - centroid[1]) < 0.000001);
    });

    it('可以从预构建 catalog 恢复 definitions 并挂接 GeoJSON features', () => {
        const feature = {
            type: 'Feature',
            properties: {
                admin: 'Testland',
                name: 'Cached',
            },
            geometry: {
                type: 'Polygon',
                coordinates: [[
                    [0, 0],
                    [0, 2],
                    [2, 2],
                    [2, 0],
                    [0, 0],
                ]],
            },
        };
        const cachedCatalog = {
            allTerritoryIds: ['Cached, Testland'],
            connectedTerritoryIds: ['Cached, Testland'],
            adjacencyById: { 'Cached, Testland': [] },
            definitionsById: {
                'Cached, Testland': {
                    id: 'Cached, Testland',
                    name: 'Cached, Testland',
                    countryName: 'Testland',
                    regionName: 'Cached',
                    longitude: 1,
                    latitude: 1,
                },
            },
        };
        const catalog = buildTerritoryCatalogFromCache({
            type: 'FeatureCollection',
            features: [feature],
        }, cachedCatalog);

        assert.deepEqual(catalog.allTerritoryIds, ['Cached, Testland']);
        assert.equal(catalog.definitionsById['Cached, Testland'].longitude, 1);
        assert.equal(catalog.featuresById['Cached, Testland'], feature);
    });
});
