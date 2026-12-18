import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    decodeTerritoryIdsFromIndexes,
    getMapGeometryCacheManifestUrl,
    loadMapGeometryCatalogCache,
    loadMapGeometryCache,
    loadMapGeometryRenderCache,
    loadMapGeometryOutlineCacheFromCatalog,
    loadMapGeometryRenderCacheFromCatalog,
    selectMapGeometryBoundaryLod,
} from '@silicon-hegemony/core/game/mapGeometryCache.js';
import {
    buildGlobePickingIndex,
    hydrateGlobePickingIndexFromBucketCache,
    pickTerritoryIdByLonLat,
    serializeGlobePickingBucketCache,
} from '../../src/three/globePickingIndex.js';
import {
    createPickingCatalog,
    polygonFeature,
} from '../helpers/gpuMapGeometryFixtures.js';

describe('mapGeometryCache', () => {
    it('builds basePath-aware manifest url', () => {
        assert.equal(
            getMapGeometryCacheManifestUrl('/silicon-hegemony/'),
            '/silicon-hegemony/data/geometry/map-geometry-manifest.json',
        );
    });

    it('decodes compact territory indexes back to ids', () => {
        const ids = decodeTerritoryIdsFromIndexes(new Uint32Array([2, 0, 1]), ['Alpha', 'Beta', 'Gamma']);

        assert.deepEqual(ids, ['Gamma', 'Alpha', 'Beta']);
    });

    it('rejects invalid compact territory indexes', () => {
        assert.throws(
            () => decodeTerritoryIdsFromIndexes(new Uint32Array([3]), ['Alpha']),
            /invalid territory index/,
        );
    });

    it('selects boundary LOD by camera distance', () => {
        const lods = [
            { key: 'high', maxCameraDistance: 2.2 },
            { key: 'medium', minCameraDistance: 2.2, maxCameraDistance: 3.6 },
            { key: 'low', minCameraDistance: 3.6 },
        ];

        assert.equal(selectMapGeometryBoundaryLod(lods, 1.5).key, 'high');
        assert.equal(selectMapGeometryBoundaryLod(lods, 2.8).key, 'medium');
        assert.equal(selectMapGeometryBoundaryLod(lods, 4.5).key, 'low');
    });

    it('loads lightweight catalog cache without fetching heavy render assets', async () => {
        const payloads = new Map([
            ['/test/data/geometry/map-geometry-manifest.json', jsonPayload({
                version: 1,
                assets: {
                    territoryCatalog: { file: 'territory-catalog.json' },
                    territoryIds: { file: 'territory-ids.json' },
                    fillPositions: { file: 'fill-positions.f32.bin' },
                },
                lods: [
                    {
                        key: 'high',
                        boundaryPositions: { file: 'boundary-positions-high.f32.bin' },
                    },
                ],
            })],
            ['/test/data/geometry/territory-catalog.json', jsonPayload({
                adjacencyById: { Alpha: [] },
                allTerritoryIds: ['Alpha'],
                connectedTerritoryIds: [],
                definitionsById: { Alpha: { id: 'Alpha', name: 'Alpha' } },
            })],
            ['/test/data/geometry/territory-ids.json', jsonPayload(['Alpha'])],
        ]);
        const fetchedUrls = [];

        const cache = await loadMapGeometryCatalogCache({
            basePath: '/test',
            fetchImpl: async (url) => {
                fetchedUrls.push(url);
                const payload = payloads.get(url);
                assert.ok(payload, `unexpected url: ${url}`);
                return payload;
            },
        });

        assert.equal(cache.loadStage, 'catalog');
        assert.deepEqual(cache.territoryIds, ['Alpha']);
        assert.deepEqual(fetchedUrls.sort(), [
            '/test/data/geometry/map-geometry-manifest.json',
            '/test/data/geometry/territory-catalog.json',
            '/test/data/geometry/territory-ids.json',
        ].sort());
    });

    it('loads optional prebuilt picking bucket cache from manifest assets', async () => {
        const catalog = createPickingCatalog({
            Alpha: polygonFeature([[
                [-10, -10],
                [10, -10],
                [10, 10],
                [-10, 10],
                [-10, -10],
            ]]),
        });
        const pickingBucketCache = serializeGlobePickingBucketCache(buildGlobePickingIndex(catalog));
        const payloads = new Map([
            ['/test/data/geometry/map-geometry-manifest.json', jsonPayload({
                version: 1,
                assets: {
                    territoryCatalog: { file: 'territory-catalog.json' },
                    territoryIds: { file: 'territory-ids.json' },
                    centerPositions: { file: 'center-positions.f32.bin' },
                    centerTerritoryIndexes: { file: 'center-territory-indexes.u32.bin' },
                    fillPositions: { file: 'fill-positions.f32.bin' },
                    fillTerritoryIndexesByTriangle: { file: 'fill-territory-indexes.u32.bin' },
                    pickingBuckets: { file: 'picking-buckets.json' },
                },
                lods: [
                    {
                        key: 'high',
                        boundaryPositions: { file: 'boundary-positions-high.f32.bin' },
                    },
                ],
            })],
            ['/test/data/geometry/territory-catalog.json', jsonPayload({
                adjacencyById: { Alpha: [] },
                allTerritoryIds: ['Alpha'],
                connectedTerritoryIds: [],
                definitionsById: { Alpha: { id: 'Alpha', name: 'Alpha' } },
            })],
            ['/test/data/geometry/territory-ids.json', jsonPayload(['Alpha'])],
            ['/test/data/geometry/picking-buckets.json', jsonPayload(pickingBucketCache)],
            ['/test/data/geometry/center-positions.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
            ['/test/data/geometry/center-territory-indexes.u32.bin', binaryPayload(new Uint32Array([0]))],
            ['/test/data/geometry/fill-positions.f32.bin', binaryPayload(new Float32Array([0, 0, 1, 0, 1, 0, 1, 0, 0]))],
            ['/test/data/geometry/fill-territory-indexes.u32.bin', binaryPayload(new Uint32Array([0]))],
            ['/test/data/geometry/boundary-positions-high.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
        ]);

        await assert.rejects(
            () => loadMapGeometryCache({
                basePath: '/test',
                fetchImpl: async (url) => {
                    const payload = payloads.get(url);
                    assert.ok(payload, `unexpected url: ${url}`);
                    return payload;
                },
            }),
            /full render cache is legacy-only/,
        );
        await assert.rejects(
            () => loadMapGeometryRenderCache({
                basePath: '/test',
                fetchImpl: async (url) => {
                    const payload = payloads.get(url);
                    assert.ok(payload, `unexpected url: ${url}`);
                    return payload;
                },
            }),
            /full render cache is legacy-only/,
        );

        const cache = await loadMapGeometryCache({
            basePath: '/test',
            fetchImpl: async (url) => {
                const payload = payloads.get(url);
                assert.ok(payload, `unexpected url: ${url}`);
                return payload;
            },
            legacyHeavyRenderCache: true,
        });

        const hydratedIndex = hydrateGlobePickingIndexFromBucketCache(catalog, cache.pickingBucketCache);
        assert.equal(pickTerritoryIdByLonLat(0, 0, hydratedIndex), 'Alpha');
        assert.equal(cache.pickingBucketCache.buckets.length, hydratedIndex.buckets.size);
        assert.equal(cache.loadStage, 'render');
    });

    it('continues from lightweight catalog cache to full render cache', async () => {
        const catalog = createPickingCatalog({
            Alpha: polygonFeature([[
                [-10, -10],
                [10, -10],
                [10, 10],
                [-10, 10],
                [-10, -10],
            ]]),
        });
        const pickingBucketCache = serializeGlobePickingBucketCache(buildGlobePickingIndex(catalog));
        const catalogCache = {
            assetBaseUrl: '/test/data/geometry/',
            catalog: {
                adjacencyById: { Alpha: [] },
                allTerritoryIds: ['Alpha'],
                connectedTerritoryIds: [],
                definitionsById: { Alpha: { id: 'Alpha', name: 'Alpha' } },
            },
            loadStage: 'catalog',
            manifest: {
                version: 1,
                assets: {
                    centerPositions: { file: 'center-positions.f32.bin' },
                    centerTerritoryIndexes: { file: 'center-territory-indexes.u32.bin' },
                    fillPositions: { file: 'fill-positions.f32.bin' },
                    fillTerritoryIndexesByTriangle: { file: 'fill-territory-indexes.u32.bin' },
                    pickingBuckets: { file: 'picking-buckets.json' },
                },
                lods: [
                    {
                        key: 'high',
                        boundaryPositions: { file: 'boundary-positions-high.f32.bin' },
                    },
                ],
            },
            territoryIds: ['Alpha'],
        };
        const payloads = new Map([
            ['/test/data/geometry/picking-buckets.json', jsonPayload(pickingBucketCache)],
            ['/test/data/geometry/center-positions.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
            ['/test/data/geometry/center-territory-indexes.u32.bin', binaryPayload(new Uint32Array([0]))],
            ['/test/data/geometry/fill-positions.f32.bin', binaryPayload(new Float32Array([0, 0, 1, 0, 1, 0, 1, 0, 0]))],
            ['/test/data/geometry/fill-territory-indexes.u32.bin', binaryPayload(new Uint32Array([0]))],
            ['/test/data/geometry/boundary-positions-high.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
        ]);

        await assert.rejects(
            () => loadMapGeometryRenderCacheFromCatalog(catalogCache, {
                fetchImpl: async (url) => {
                    const payload = payloads.get(url);
                    assert.ok(payload, `unexpected url: ${url}`);
                    return payload;
                },
            }),
            /full render cache is legacy-only/,
        );

        const renderCache = await loadMapGeometryRenderCacheFromCatalog(catalogCache, {
            fetchImpl: async (url) => {
                const payload = payloads.get(url);
                assert.ok(payload, `unexpected url: ${url}`);
                return payload;
            },
            legacyHeavyRenderCache: true,
        });

        assert.equal(renderCache.loadStage, 'render');
        assert.equal(renderCache.catalog, catalogCache.catalog);
        assert.deepEqual(renderCache.centerTerritoryIds, ['Alpha']);
        assert.deepEqual(renderCache.fillTerritoryIdsByTriangle, ['Alpha']);
    });

    it('loads outline render cache without high boundary or fill buffers', async () => {
        const catalog = createPickingCatalog({
            Alpha: polygonFeature([[
                [-10, -10],
                [10, -10],
                [10, 10],
                [-10, 10],
                [-10, -10],
            ]]),
        });
        const pickingBucketCache = serializeGlobePickingBucketCache(buildGlobePickingIndex(catalog));
        const catalogCache = {
            assetBaseUrl: '/test/data/geometry/',
            catalog: {
                adjacencyById: { Alpha: [] },
                allTerritoryIds: ['Alpha'],
                connectedTerritoryIds: [],
                definitionsById: { Alpha: { id: 'Alpha', name: 'Alpha' } },
            },
            loadStage: 'catalog',
            manifest: {
                version: 1,
                assets: {
                    centerPositions: { file: 'center-positions.f32.bin' },
                    centerTerritoryIndexes: { file: 'center-territory-indexes.u32.bin' },
                    fillPositions: { file: 'fill-positions.f32.bin' },
                    fillTerritoryIndexesByTriangle: { file: 'fill-territory-indexes.u32.bin' },
                    pickingBuckets: { file: 'picking-buckets.json' },
                },
                lods: [
                    {
                        key: 'high',
                        maxCameraDistance: 2.2,
                        boundaryPositions: { file: 'boundary-positions-high.f32.bin' },
                    },
                    {
                        key: 'medium',
                        maxCameraDistance: 3.6,
                        minCameraDistance: 2.2,
                        boundaryPositions: { file: 'boundary-positions-medium.f32.bin' },
                    },
                    {
                        key: 'low',
                        minCameraDistance: 3.6,
                        boundaryPositions: { file: 'boundary-positions-low.f32.bin' },
                    },
                ],
            },
            territoryIds: ['Alpha'],
        };
        const payloads = new Map([
            ['/test/data/geometry/picking-buckets.json', jsonPayload(pickingBucketCache)],
            ['/test/data/geometry/center-positions.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
            ['/test/data/geometry/center-territory-indexes.u32.bin', binaryPayload(new Uint32Array([0]))],
            ['/test/data/geometry/boundary-positions-medium.f32.bin', binaryPayload(new Float32Array([0, 0, 1, 0, 1, 0]))],
            ['/test/data/geometry/boundary-positions-low.f32.bin', binaryPayload(new Float32Array([0, 0, 1]))],
        ]);
        const fetchedUrls = [];

        const outlineCache = await loadMapGeometryOutlineCacheFromCatalog(catalogCache, {
            fetchImpl: async (url) => {
                fetchedUrls.push(url);
                const payload = payloads.get(url);
                assert.ok(payload, `unexpected url: ${url}`);
                return payload;
            },
        });

        assert.equal(outlineCache.loadStage, 'outline');
        assert.equal(outlineCache.fillPositions, undefined);
        assert.deepEqual(outlineCache.centerTerritoryIds, ['Alpha']);
        assert.deepEqual(outlineCache.boundaryLods.map((lod) => lod.key).sort(), ['low', 'medium']);
        assert.deepEqual(fetchedUrls.sort(), [
            '/test/data/geometry/boundary-positions-low.f32.bin',
            '/test/data/geometry/boundary-positions-medium.f32.bin',
            '/test/data/geometry/center-positions.f32.bin',
            '/test/data/geometry/center-territory-indexes.u32.bin',
            '/test/data/geometry/picking-buckets.json',
        ].sort());
    });
});

function jsonPayload(data) {
    return {
        ok: true,
        json: async () => data,
    };
}

function binaryPayload(array) {
    return {
        ok: true,
        arrayBuffer: async () => array.buffer.slice(array.byteOffset, array.byteOffset + array.byteLength),
    };
}
