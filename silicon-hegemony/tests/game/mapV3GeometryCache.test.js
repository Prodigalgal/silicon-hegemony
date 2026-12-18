import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    getMapV3GeometryManifestUrl,
    loadMapV3GeometryCache,
    MAP_V3_GEOMETRY_CACHE_VERSION,
    selectMapV3BoundaryLod,
} from '@silicon-hegemony/core/game/mapV3GeometryCache.js';

const jsonPayload = (value) => ({ ok: true, json: async () => value });
const bufferPayload = (array) => ({ ok: true, arrayBuffer: async () => array.buffer });

describe('mapV3GeometryCache', () => {
    it('builds basePath-aware manifest url', () => {
        assert.equal(
            getMapV3GeometryManifestUrl('/silicon-hegemony/'),
            '/silicon-hegemony/data/geometry-v3/manifest.json',
        );
        assert.equal(
            getMapV3GeometryManifestUrl('/'),
            '/data/geometry-v3/manifest.json',
        );
    });

    it('loads planar fill geometry plus every boundary LOD tier', async () => {
        // 2 个三角形（6 顶点 => 12 float）；三档边界各 1 段（4 float）
        const fillPositions = new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
        const fillTerritoryIndexes = new Uint32Array([0, 1]);

        const cache = await loadMapV3GeometryCache({
            basePath: '/test',
            fetchImpl: createFetch({
                '/test/data/geometry-v3/manifest.json': jsonPayload({
                    version: MAP_V3_GEOMETRY_CACHE_VERSION,
                    projection: 'equirectangular-plane',
                    planeWidth: 4,
                    planeHeight: 2,
                    boundaryLods: [
                        { key: 'outline', minZoomPercent: 0, segmentCount: 1, tiers: ['coast', 'nation'], toleranceDegrees: 0.25 },
                        { key: 'admin', minZoomPercent: 18, segmentCount: 1, tiers: ['coast', 'nation', 'province'], toleranceDegrees: 0.06 },
                        { key: 'detail', minZoomPercent: 40, segmentCount: 1, tiers: ['coast', 'nation', 'province'], toleranceDegrees: 0.02 },
                    ],
                    assets: {
                        fillPositions: { file: 'fill-positions.f32.bin' },
                        fillTerritoryIndexes: { file: 'fill-territory-indexes.u32.bin' },
                        territoryIds: { file: 'territory-ids.json' },
                        'boundary:outline': {
                            boundaryPositions: { file: 'boundary-positions-outline.f32.bin' },
                            boundaryTerritoryIndexes: { file: 'boundary-territory-indexes-outline.u32.bin' },
                        },
                        'boundary:admin': {
                            boundaryPositions: { file: 'boundary-positions-admin.f32.bin' },
                            boundaryTerritoryIndexes: { file: 'boundary-territory-indexes-admin.u32.bin' },
                        },
                        'boundary:detail': {
                            boundaryPositions: { file: 'boundary-positions-detail.f32.bin' },
                            boundaryTerritoryIndexes: { file: 'boundary-territory-indexes-detail.u32.bin' },
                        },
                    },
                }),
                '/test/data/geometry-v3/fill-positions.f32.bin': bufferPayload(fillPositions),
                '/test/data/geometry-v3/fill-territory-indexes.u32.bin': bufferPayload(fillTerritoryIndexes),
                '/test/data/geometry-v3/territory-ids.json': jsonPayload(['Alpha', 'Beta']),
                '/test/data/geometry-v3/boundary-positions-outline.f32.bin': bufferPayload(new Float32Array(4)),
                '/test/data/geometry-v3/boundary-territory-indexes-outline.u32.bin': bufferPayload(new Uint32Array([0])),
                '/test/data/geometry-v3/boundary-positions-admin.f32.bin': bufferPayload(new Float32Array(4)),
                '/test/data/geometry-v3/boundary-territory-indexes-admin.u32.bin': bufferPayload(new Uint32Array([1])),
                '/test/data/geometry-v3/boundary-positions-detail.f32.bin': bufferPayload(new Float32Array(4)),
                '/test/data/geometry-v3/boundary-territory-indexes-detail.u32.bin': bufferPayload(new Uint32Array([0])),
            }),
        });

        assert.equal(cache.version, MAP_V3_GEOMETRY_CACHE_VERSION);
        assert.equal(cache.projection, 'equirectangular-plane');
        assert.equal(cache.triangleCount, 2);
        assert.deepEqual(cache.territoryIds, ['Alpha', 'Beta']);
        assert.equal(cache.boundaryLods.length, 3);
        assert.deepEqual(cache.boundaryLods.map((lod) => lod.key), ['outline', 'admin', 'detail']);
        // 语义层级必须透传，否则运行时无从诊断"低缩放画的是什么"
        assert.deepEqual(cache.boundaryLods[0].tiers, ['coast', 'nation']);
        assert.deepEqual(cache.boundaryLods[2].tiers, ['coast', 'nation', 'province']);
        assert.equal(cache.boundaryLods[0].toleranceDegrees, 0.25);
    });

    it('低缩放档位不含省界，避免缩小后满屏省界线', async () => {
        // 回归护栏：曾只降几何精度、不减语义层级，结果最低缩放仍画全部省界，
        // 用户反馈"地图缩得很小时还绘制这么多边界线"。
        const cache = await loadMapV3GeometryCache({
            basePath: '/test',
            fetchImpl: createFetch(buildManifestPayloads({})),
        });

        const outline = cache.boundaryLods.find((lod) => lod.minZoomPercent === 0);
        assert.ok(outline, '应存在 0% 起用的档位');
        assert.ok(
            !outline.tiers.includes('province'),
            `最低缩放档不应包含省界：${JSON.stringify(outline.tiers)}`,
        );
        assert.ok(outline.tiers.includes('coast'), '最低缩放档应保留海岸线');
        assert.ok(outline.tiers.includes('nation'), '最低缩放档应保留国界');

        // 放大后必须把省界加回来
        const detailed = cache.boundaryLods[cache.boundaryLods.length - 1];
        assert.ok(
            detailed.tiers.includes('province'),
            `最精细档应包含省界：${JSON.stringify(detailed.tiers)}`,
        );
    });

    it('sorts boundary LODs by zoom so selection can walk from outline to detail', async () => {
        const cache = await loadMapV3GeometryCache({
            basePath: '/test',
            fetchImpl: createFetch(buildManifestPayloads({ fineFirst: true })),
        });

        assert.deepEqual(cache.boundaryLods.map((lod) => lod.minZoomPercent), [0, 18, 40]);
    });

    it('rejects a cache without boundary LODs', async () => {
        await assert.rejects(
            loadMapV3GeometryCache({
                basePath: '/test',
                fetchImpl: createFetch({
                    '/test/data/geometry-v3/manifest.json': jsonPayload({
                        version: MAP_V3_GEOMETRY_CACHE_VERSION,
                        projection: 'equirectangular-plane',
                        boundaryLods: [],
                    }),
                }),
            }),
            /does not define boundary LODs/,
        );
    });

    it('rejects a cache whose projection is not the planar V3 projection', async () => {
        await assert.rejects(
            loadMapV3GeometryCache({
                basePath: '/test',
                fetchImpl: createFetch({
                    '/test/data/geometry-v3/manifest.json': jsonPayload({
                        version: MAP_V3_GEOMETRY_CACHE_VERSION,
                        projection: 'unit-sphere-globe',
                    }),
                }),
            }),
            /projection mismatch/,
        );
    });

    it('rejects mismatched fill position and triangle counts', async () => {
        const payloads = buildManifestPayloads({});
        // 3 个三角形需要 18 个 float，这里只给 12 个
        payloads['/test/data/geometry-v3/fill-territory-indexes.u32.bin'] = bufferPayload(new Uint32Array([0, 1, 2]));
        await assert.rejects(
            loadMapV3GeometryCache({ basePath: '/test', fetchImpl: createFetch(payloads) }),
            /fill geometry mismatch/,
        );
    });

    it('rejects a boundary LOD whose segment count does not match its positions', async () => {
        const payloads = buildManifestPayloads({});
        // outline 声明 1 段（4 float），却给了 2 段的位置数据
        payloads['/test/data/geometry-v3/boundary-positions-outline.f32.bin'] = bufferPayload(new Float32Array(8));
        await assert.rejects(
            loadMapV3GeometryCache({ basePath: '/test', fetchImpl: createFetch(payloads) }),
            /boundary:outline geometry mismatch/,
        );
    });
});

describe('selectMapV3BoundaryLod', () => {
    const lods = [
        { key: 'outline', minZoomPercent: 0 },
        { key: 'admin', minZoomPercent: 18 },
        { key: 'detail', minZoomPercent: 40 },
    ];

    it('picks progressively finer tiers as zoom grows', () => {
        assert.equal(selectMapV3BoundaryLod(lods, 0).key, 'outline');
        assert.equal(selectMapV3BoundaryLod(lods, 17).key, 'outline');
        assert.equal(selectMapV3BoundaryLod(lods, 18).key, 'admin');
        assert.equal(selectMapV3BoundaryLod(lods, 39).key, 'admin');
        assert.equal(selectMapV3BoundaryLod(lods, 40).key, 'detail');
        assert.equal(selectMapV3BoundaryLod(lods, 100).key, 'detail');
    });

    it('returns null when no tiers are available', () => {
        assert.equal(selectMapV3BoundaryLod([], 50), null);
        assert.equal(selectMapV3BoundaryLod(null, 50), null);
    });
});

const LOD_SPECS = [
    { key: 'outline', minZoomPercent: 0, segmentCount: 1, tiers: ['coast', 'nation'], toleranceDegrees: 0.25 },
    { key: 'admin', minZoomPercent: 18, segmentCount: 1, tiers: ['coast', 'nation', 'province'], toleranceDegrees: 0.06 },
    { key: 'detail', minZoomPercent: 40, segmentCount: 1, tiers: ['coast', 'nation', 'province'], toleranceDegrees: 0.02 },
];

function buildManifestPayloads({ fineFirst = false } = {}) {
    const fillPositions = new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
    const lods = fineFirst ? [...LOD_SPECS].reverse() : [...LOD_SPECS];

    const assets = {
        fillPositions: { file: 'fill-positions.f32.bin' },
        fillTerritoryIndexes: { file: 'fill-territory-indexes.u32.bin' },
        territoryIds: { file: 'territory-ids.json' },
    };
    const payloads = {
        '/test/data/geometry-v3/manifest.json': jsonPayload({
            version: MAP_V3_GEOMETRY_CACHE_VERSION,
            projection: 'equirectangular-plane',
            planeWidth: 4,
            planeHeight: 2,
            boundaryLods: lods,
            assets,
        }),
        '/test/data/geometry-v3/fill-positions.f32.bin': bufferPayload(fillPositions),
        '/test/data/geometry-v3/fill-territory-indexes.u32.bin': bufferPayload(new Uint32Array([0, 1])),
        '/test/data/geometry-v3/territory-ids.json': jsonPayload(['Alpha', 'Beta']),
    };

    for (const lod of LOD_SPECS) {
        assets[`boundary:${lod.key}`] = {
            boundaryPositions: { file: `boundary-positions-${lod.key}.f32.bin` },
            boundaryTerritoryIndexes: { file: `boundary-territory-indexes-${lod.key}.u32.bin` },
        };
        payloads[`/test/data/geometry-v3/boundary-positions-${lod.key}.f32.bin`] = bufferPayload(new Float32Array(lod.segmentCount * 4));
        payloads[`/test/data/geometry-v3/boundary-territory-indexes-${lod.key}.u32.bin`] = bufferPayload(
            new Uint32Array(Array.from({ length: lod.segmentCount }, (_, index) => index % 2)),
        );
    }

    return payloads;
}

function createFetch(payloadsByUrl) {
    return async (url) => {
        const payload = payloadsByUrl[url];
        assert.ok(payload, `unexpected url: ${url}`);
        return payload;
    };
}
