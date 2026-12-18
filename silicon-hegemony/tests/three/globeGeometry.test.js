import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGpuGlobeGeometry } from '../../src/three/globeGeometry.js';

const adjacentTerritoryCatalog = {
    definitionsById: {
        Alpha: { longitude: 0.5, latitude: 0.5 },
        Bravo: { longitude: 1.5, latitude: 0.5 },
    },
    featuresById: {
        Alpha: {
            geometry: {
                type: 'Polygon',
                coordinates: [[
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 1],
                    [0, 0],
                ]],
            },
        },
        Bravo: {
            geometry: {
                type: 'Polygon',
                coordinates: [[
                    [1, 0],
                    [2, 0],
                    [2, 1],
                    [1, 1],
                    [1, 0],
                ]],
            },
        },
    },
};

test('buildGpuGlobeGeometry 会复用邻接区块的共享边界线段', () => {
    const geometry = buildGpuGlobeGeometry(adjacentTerritoryCatalog, {
        maxBoundarySegmentDegrees: 100,
        targetMaxBoundaryVertices: 1000,
    });

    assert.equal(geometry.boundaryPositions.length / 3, 14);
    assert.equal(geometry.meta.duplicateBoundarySegmentCount, 1);
    assert.equal(geometry.meta.dedupeSharedBoundarySegments, true);
});

test('buildGpuGlobeGeometry 支持关闭共享边界线段去重', () => {
    const geometry = buildGpuGlobeGeometry(adjacentTerritoryCatalog, {
        dedupeSharedBoundarySegments: false,
        maxBoundarySegmentDegrees: 100,
        targetMaxBoundaryVertices: 1000,
    });

    assert.equal(geometry.boundaryPositions.length / 3, 16);
    assert.equal(geometry.meta.duplicateBoundarySegmentCount, 0);
    assert.equal(geometry.meta.dedupeSharedBoundarySegments, false);
});

test('buildGpuGlobeGeometry 不再用固定步长抽掉高精度边界细节', () => {
    const catalog = {
        definitionsById: {
            Detail: { longitude: 0.5, latitude: 0.5 },
        },
        featuresById: {
            Detail: {
                geometry: {
                    type: 'Polygon',
                    coordinates: [[
                        [0, 0],
                        [0.25, 0.18],
                        [0.5, 0],
                        [0.75, 0.18],
                        [1, 0],
                        [1, 1],
                        [0, 1],
                        [0, 0],
                    ]],
                },
            },
        },
    };

    const geometry = buildGpuGlobeGeometry(catalog, {
        boundarySimplifyToleranceDegrees: 0,
        maxBoundarySegmentDegrees: 100,
        targetMaxBoundaryVertices: 4,
    });

    assert.equal(geometry.boundaryPositions.length / 3, 14);
    assert.equal(geometry.meta.outputSegmentCount, 7);
    assert.equal(geometry.meta.boundaryStrategy, 'unique-topology-linework');
});

test('buildGpuGlobeGeometry 会对过长边界段补点，避免低 LOD 长线乱勾', () => {
    const catalog = {
        definitionsById: {
            LongEdge: { longitude: 2, latitude: 2 },
        },
        featuresById: {
            LongEdge: {
                geometry: {
                    type: 'Polygon',
                    coordinates: [[
                        [0, 0],
                        [4, 0],
                        [4, 4],
                        [0, 4],
                        [0, 0],
                    ]],
                },
            },
        },
    };

    const geometry = buildGpuGlobeGeometry(catalog, {
        boundarySimplifyToleranceDegrees: 0,
        maxBoundarySegmentDegrees: 1,
        targetMaxBoundaryVertices: 1000,
    });

    assert.equal(geometry.meta.rawBoundarySegmentCount, 4);
    assert.ok(geometry.meta.outputSegmentCount > geometry.meta.rawBoundarySegmentCount);
    assert.ok(geometry.meta.subdividedBoundarySegmentCount > 0);
    assert.ok(geometry.meta.maxOutputSegmentDegrees <= 1.000001);
});
