import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildGlobePickingIndex,
    hydrateGlobePickingIndexFromBucketCache,
    pickTerritoryIdByLonLat,
    pointInRing,
    serializeGlobePickingBucketCache,
} from '../../src/three/globePickingIndex.js';
import {
    createPickingCatalog,
    multiPolygonFeature,
    polygonFeature,
} from '../helpers/gpuMapGeometryFixtures.js';

const buildIndex = (featuresById) => buildGlobePickingIndex(createPickingCatalog(featuresById), {
    bucketSizeDegrees: 10,
});

test('pointInRing 会把边界点视为命中', () => {
    const ring = [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
    ];

    assert.equal(pointInRing([0, 5], ring), 'boundary');
    assert.equal(pointInRing([5, 5], ring), 'inside');
    assert.equal(pointInRing([12, 5], ring), 'outside');
});

test('pickTerritoryIdByLonLat 可以命中简单 polygon', () => {
    const index = buildIndex({
        Simple: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
    });

    assert.equal(pickTerritoryIdByLonLat(0, 0, index), 'Simple');
    assert.equal(pickTerritoryIdByLonLat(20, 0, index), null);
});

test('pickTerritoryIdByLonLat 在空 bucket 上不会退化为全量 polygon 扫描', () => {
    const index = buildIndex({
        Simple: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
    });

    index.polygons = index.polygons.map(() => new Proxy({}, {
        get() {
            throw new Error('不应访问空 bucket 外的 polygon');
        },
    }));

    assert.equal(pickTerritoryIdByLonLat(150, 80, index), null);
});

test('pickTerritoryIdByLonLat 会排除 hole 内部', () => {
    const index = buildIndex({
        Donut: polygonFeature([
            [
                [-10, -10],
                [10, -10],
                [10, 10],
                [-10, 10],
                [-10, -10],
            ],
            [
                [-2, -2],
                [-2, 2],
                [2, 2],
                [2, -2],
                [-2, -2],
            ],
        ]),
    });

    assert.equal(pickTerritoryIdByLonLat(8, 0, index), 'Donut');
    assert.equal(pickTerritoryIdByLonLat(0, 0, index), null);
});

test('pickTerritoryIdByLonLat 支持 MultiPolygon 岛屿', () => {
    const index = buildIndex({
        Islands: multiPolygonFeature([
            [[
                [-30, -5],
                [-20, -5],
                [-20, 5],
                [-30, 5],
                [-30, -5],
            ]],
            [[
                [20, -5],
                [30, -5],
                [30, 5],
                [20, 5],
                [20, -5],
            ]],
        ]),
    });

    assert.equal(pickTerritoryIdByLonLat(-25, 0, index), 'Islands');
    assert.equal(pickTerritoryIdByLonLat(25, 0, index), 'Islands');
    assert.equal(pickTerritoryIdByLonLat(0, 0, index), null);
});

test('pickTerritoryIdByLonLat 不会把凹多边形缺口误判为命中', () => {
    const index = buildIndex({
        Concave: polygonFeature([[
            [0, 0],
            [6, 0],
            [6, 2],
            [2, 2],
            [2, 6],
            [0, 6],
            [0, 0],
        ]]),
    });

    assert.equal(pickTerritoryIdByLonLat(1, 1, index), 'Concave');
    assert.equal(pickTerritoryIdByLonLat(4, 4, index), null);
});

test('pickTerritoryIdByLonLat 支持狭长区域', () => {
    const index = buildIndex({
        Corridor: polygonFeature([[
            [40, -1],
            [60, -1],
            [60, 1],
            [40, 1],
            [40, -1],
        ]]),
    });

    assert.equal(pickTerritoryIdByLonLat(50, 0, index), 'Corridor');
    assert.equal(pickTerritoryIdByLonLat(50, 3, index), null);
});

test('pickTerritoryIdByLonLat 支持跨经线 polygon', () => {
    const index = buildIndex({
        Dateline: polygonFeature([[
            [170, -10],
            [-170, -10],
            [-170, 10],
            [170, 10],
            [170, -10],
        ]]),
    });

    assert.equal(pickTerritoryIdByLonLat(175, 0, index), 'Dateline');
    assert.equal(pickTerritoryIdByLonLat(-175, 0, index), 'Dateline');
    assert.equal(pickTerritoryIdByLonLat(0, 0, index), null);
});

test('重叠区域会优先返回更小的 polygon', () => {
    const index = buildIndex({
        Large: polygonFeature([[
            [-20, -20],
            [20, -20],
            [20, 20],
            [-20, 20],
            [-20, -20],
        ]]),
        Small: polygonFeature([[
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
            [-5, -5],
        ]]),
    });

    assert.equal(pickTerritoryIdByLonLat(0, 0, index), 'Small');
});

test('bucket cache hydrate 复用运行时 polygon 并保持命中结果一致', () => {
    const catalog = createPickingCatalog({
        Alpha: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
        Beta: polygonFeature([[
            [30, -10],
            [40, -10],
            [40, 10],
            [30, 10],
            [30, -10],
        ]]),
    });
    const runtimeIndex = buildGlobePickingIndex(catalog, { bucketSizeDegrees: 10 });
    const cachedIndex = hydrateGlobePickingIndexFromBucketCache(
        catalog,
        serializeGlobePickingBucketCache(runtimeIndex),
    );

    assert.equal(cachedIndex.buckets.size, runtimeIndex.buckets.size);
    assert.equal(cachedIndex.polygons.length, runtimeIndex.polygons.length);
    assert.equal(pickTerritoryIdByLonLat(0, 0, cachedIndex), 'Alpha');
    assert.equal(pickTerritoryIdByLonLat(35, 0, cachedIndex), 'Beta');
});

test('bucket cache hydrate 会拒绝损坏的 bucket index', () => {
    const catalog = createPickingCatalog({
        Alpha: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
    });
    const serialized = serializeGlobePickingBucketCache(buildGlobePickingIndex(catalog));
    serialized.buckets = [['0:0', [999]]];

    assert.throws(
        () => hydrateGlobePickingIndexFromBucketCache(catalog, serialized),
        /invalid polygon index/,
    );
});

test('bucket cache hydrate 会拒绝 polygon 顺序不一致的 cache', () => {
    const catalog = createPickingCatalog({
        Alpha: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
    });
    const serialized = serializeGlobePickingBucketCache(buildGlobePickingIndex(catalog));
    serialized.polygonKeys = [['Beta', 0]];

    assert.throws(
        () => hydrateGlobePickingIndexFromBucketCache(catalog, serialized),
        /polygon order mismatch/,
    );
});
