import test from 'node:test';
import assert from 'node:assert/strict';

import { splitRegionPolygonsByRatio } from '../../src/map-strategic/strategicMapFrontSplit.js';

test('splitRegionPolygonsByRatio 能精准按进攻占比切分战区多边形并生成前线切线段', () => {
    const squareRegion = {
        id: 'sec_1',
        planeX: 0.5,
        planeY: 0.5,
        polygons: [[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]],
    };

    const split35 = splitRegionPolygonsByRatio(squareRegion, 0.35, [1, 0]);
    assert.ok(split35);
    assert.equal(split35.invaderPolys.length, 1);
    assert.ok(split35.cutSegments.length >= 1);

    const xs = split35.invaderPolys[0].map((p) => p[0]);
    const widthRatio = (Math.max(...xs) - Math.min(...xs)) / 0.6;
    assert.ok(Math.abs(widthRatio - 0.35) < 0.03, `expected ~0.35 width share, got ${widthRatio}`);
});
