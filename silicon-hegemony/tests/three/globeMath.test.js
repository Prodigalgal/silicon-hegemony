import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import {
    lonLatToVector3,
    normalizeLongitude,
    unwrapRingCoordinates,
    vector3ToLonLat,
} from '../../src/three/globeMath.js';

const assertAlmostEqual = (actual, expected, epsilon = 0.000001) => {
    assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be close to ${expected}`);
};

test('lonLatToVector3 和 vector3ToLonLat 可以稳定往返转换', () => {
    const vector = lonLatToVector3(121.5, 31.2, 1);
    const lonLat = vector3ToLonLat(vector);

    assertAlmostEqual(lonLat.longitude, 121.5);
    assertAlmostEqual(lonLat.latitude, 31.2);
});

test('vector3ToLonLat 会拒绝无效零向量', () => {
    assert.equal(vector3ToLonLat(new Vector3(0, 0, 0)), null);
});

test('normalizeLongitude 会把经度归一到稳定范围', () => {
    assert.equal(normalizeLongitude(181), -179);
    assert.equal(normalizeLongitude(-181), 179);
    assert.equal(normalizeLongitude(540), 180);
});

test('unwrapRingCoordinates 会展开跨经线边界', () => {
    const ring = unwrapRingCoordinates([
        [170, -10],
        [-170, -10],
        [-170, 10],
        [170, 10],
    ]);

    assert.deepEqual(ring.map(([longitude]) => longitude), [170, 190, 190, 170, 170]);
});
