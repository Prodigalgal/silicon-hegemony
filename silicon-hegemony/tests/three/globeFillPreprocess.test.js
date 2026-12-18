import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildStableFillColorBuffer,
    buildStableGlobeFillGeometry,
    buildTriangulatedFillPolygons,
} from '../../src/three/globeFillPreprocess.js';
import { pointInRing } from '../../src/three/globePickingIndex.js';
import {
    createPickingCatalog,
    multiPolygonFeature,
    polygonFeature,
} from '../helpers/gpuMapGeometryFixtures.js';

test('buildStableGlobeFillGeometry 可以为简单 polygon 输出球面三角面', () => {
    const fill = buildStableGlobeFillGeometry(createPickingCatalog({
        Simple: polygonFeature([[
            [-10, -10],
            [10, -10],
            [10, 10],
            [-10, 10],
            [-10, -10],
        ]]),
    }), { maxTriangleEdgeDegrees: 180 });

    assert.equal(fill.meta.polygonCount, 1);
    assert.equal(fill.meta.sourceTriangleCount, 2);
    assert.equal(fill.meta.outputTriangleCount, 2);
    assert.equal(fill.positions.length, 18);
    assert.deepEqual(fill.territoryIdsByTriangle, ['Simple', 'Simple']);
    assert.ok([...fill.positions].every(Number.isFinite));
});

test('buildTriangulatedFillPolygons 会保留 hole，不在 hole 内生成三角中心点', () => {
    const feature = polygonFeature([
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
    ]);
    const [polygon] = buildTriangulatedFillPolygons(feature);
    const holeRing = [
        [-2, -2],
        [-2, 2],
        [2, 2],
        [2, -2],
        [-2, -2],
    ];

    assert.ok(polygon.triangleIndexes.length > 0);
    for (let index = 0; index < polygon.triangleIndexes.length; index += 3) {
        const centroid = getTriangleCentroid(polygon.vertices, polygon.triangleIndexes.slice(index, index + 3));
        assert.notEqual(pointInRing(centroid, holeRing), 'inside');
    }
});

test('buildStableGlobeFillGeometry 支持 MultiPolygon', () => {
    const fill = buildStableGlobeFillGeometry(createPickingCatalog({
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
    }), { maxTriangleEdgeDegrees: 180 });

    assert.equal(fill.meta.polygonCount, 2);
    assert.equal(fill.meta.sourceTriangleCount, 4);
    assert.equal(fill.meta.outputTriangleCount, 4);
    assert.ok(fill.territoryIdsByTriangle.every((territoryId) => territoryId === 'Islands'));
});

test('buildTriangulatedFillPolygons 支持凹多边形', () => {
    const [polygon] = buildTriangulatedFillPolygons(polygonFeature([[
        [0, 0],
        [6, 0],
        [6, 2],
        [2, 2],
        [2, 6],
        [0, 6],
        [0, 0],
    ]]));

    assert.ok(polygon.triangleIndexes.length >= 9);
});

test('buildTriangulatedFillPolygons 会展开跨经线 polygon', () => {
    const [polygon] = buildTriangulatedFillPolygons(polygonFeature([[
        [170, -10],
        [-170, -10],
        [-170, 10],
        [170, 10],
        [170, -10],
    ]]));

    assert.ok(polygon.vertices.some((value) => value > 180));
    assert.ok(polygon.triangleIndexes.length > 0);
});

test('buildStableGlobeFillGeometry 会细分大三角以降低切球风险', () => {
    const coarse = buildStableGlobeFillGeometry(createPickingCatalog({
        Large: polygonFeature([[
            [-60, -20],
            [60, -20],
            [0, 60],
            [-60, -20],
        ]]),
    }), {
        maxSubdivisionDepth: 0,
        maxTriangleEdgeDegrees: 180,
    });
    const refined = buildStableGlobeFillGeometry(createPickingCatalog({
        Large: polygonFeature([[
            [-60, -20],
            [60, -20],
            [0, 60],
            [-60, -20],
        ]]),
    }), {
        maxSubdivisionDepth: 4,
        maxTriangleEdgeDegrees: 20,
    });

    assert.equal(coarse.meta.sourceTriangleCount, 1);
    assert.ok(refined.meta.outputTriangleCount > coarse.meta.outputTriangleCount);
    assert.equal(refined.positions.length, refined.meta.outputTriangleCount * 9);
});

test('buildStableFillColorBuffer 为每个三角形写入三个顶点颜色', () => {
    const colors = buildStableFillColorBuffer(
        ['Alpha', 'Alpha'],
        { Alpha: { owner: 'faction_1' } },
        { faction_1: { color: '#123456' } },
        'POLITICAL',
        null,
    );

    assert.equal(colors.length, 18);
    assert.deepEqual([...colors.slice(0, 3)], [...colors.slice(3, 6)]);
    assert.deepEqual([...colors.slice(0, 3)], [...colors.slice(6, 9)]);
});

function getTriangleCentroid(vertices, indexes) {
    const points = indexes.map((index) => {
        const offset = index * 2;
        return [vertices[offset], vertices[offset + 1]];
    });

    return [
        (points[0][0] + points[1][0] + points[2][0]) / 3,
        (points[0][1] + points[1][1] + points[2][1]) / 3,
    ];
}
