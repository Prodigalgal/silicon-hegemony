import test from 'node:test';
import assert from 'node:assert/strict';
import { Color } from 'three';
import {
    buildMapV2CombatEffectBuffers,
    buildMapV2MarchTrailBuffers,
    summarizeMapV2TotalWarEntityGlyphs,
} from '../../src/map-v2/WorldMapRuntime.js';

test('buildMapV2MarchTrailBuffers 将三点 mission path 转成两段 line segments', () => {
    const { colors, positions, trailCount } = buildMapV2MarchTrailBuffers([
        {
            color: '#123456',
            id: 'mission_1:entity_1:march',
            pathPositions: new Float32Array([
                1, 0, 0,
                0, 1, 0,
                0, 0, 1,
            ]),
        },
    ]);

    assert.equal(trailCount, 1);
    assert.deepEqual(Array.from(positions), [
        1, 0, 0,
        0, 1, 0,
        0, 1, 0,
        0, 0, 1,
    ]);

    const expectedColor = new Color('#123456').toArray();
    assertColorAlmostEqual(colors.slice(0, 3), expectedColor);
    assertColorAlmostEqual(colors.slice(3, 6), expectedColor);
    assertColorAlmostEqual(colors.slice(6, 9), expectedColor);
    assertColorAlmostEqual(colors.slice(9, 12), expectedColor);
});

test('buildMapV2MarchTrailBuffers 过滤无效 path 并支持 cyber trail 色', () => {
    const { colors, positions, trailCount } = buildMapV2MarchTrailBuffers([
        {
            color: '#ff0000',
            id: 'broken',
            pathPositions: new Float32Array([1, 2, 3]),
        },
        {
            color: '#ff0000',
            id: 'cyber',
            pathPositions: new Float32Array([
                0, 0, 1,
                0, 1, 0,
                1, 0, 0,
            ]),
        },
    ], 'CYBER');

    assert.equal(trailCount, 1);
    assert.equal(positions.length, 12);
    const expectedColor = new Color('#9ffbff').toArray();
    assertColorAlmostEqual(colors.slice(0, 3), expectedColor);
});

test('summarizeMapV2TotalWarEntityGlyphs 输出兼容 legacy smoke 的实体摘要', () => {
    const summary = summarizeMapV2TotalWarEntityGlyphs([
        {
            category: 'unit',
            hpRatio: 0.3,
            id: 'infantry_1',
            missionId: 'mission_1',
            state: 'moving',
        },
        {
            category: 'vehicle',
            hpRatio: 1,
            id: 'tank_1',
            state: 'attacking',
        },
        {
            category: 'building',
            hpRatio: 0.8,
            id: 'factory_1',
            state: 'building',
        },
    ]);

    assert.deepEqual(summary, {
        attacking: 1,
        buildings: 1,
        constructing: 1,
        damaged: 2,
        disabled: 0,
        lowHp: 1,
        moving: 1,
        total: 3,
        units: 1,
        unknown: 0,
        vehicles: 1,
        withMission: 1,
    });
});

test('buildMapV2CombatEffectBuffers 将 projectile/impact/missile 事件转成 line 和 point buffer', () => {
    const { effectCount, lineColors, lineCount, linePositions, pointColors, pointCount, pointPositions } = buildMapV2CombatEffectBuffers([
        {
            color: '#ffd166',
            effectKind: 'projectile',
            id: 'shot_1',
            pathPositions: new Float32Array([
                1, 0, 0,
                0, 1, 0,
            ]),
            targetPosition: [0, 1, 0],
        },
        {
            color: '#ff4d6d',
            effectKind: 'impact',
            id: 'hit_1',
            pathStyle: 'none',
            targetPosition: [0, 0, 1],
        },
        {
            color: '#ffcf66',
            effectKind: 'missile_launch',
            id: 'missile_1',
            pathPositions: new Float32Array([
                0, 0, 1,
                1, 0, 0,
            ]),
            targetPosition: [1, 0, 0],
        },
    ]);

    assert.equal(effectCount, 3);
    assert.equal(lineCount, 2);
    assert.equal(pointCount, 3);
    assert.deepEqual(Array.from(linePositions), [
        1, 0, 0,
        0, 1, 0,
        0, 0, 1,
        1, 0, 0,
    ]);
    assert.deepEqual(Array.from(pointPositions), [
        0, 1, 0,
        0, 0, 1,
        1, 0, 0,
    ]);

    assertColorAlmostEqual(lineColors.slice(0, 3), new Color('#ffd166').toArray());
    assertColorAlmostEqual(lineColors.slice(6, 9), new Color('#ffcf66').toArray());
    assertColorAlmostEqual(pointColors.slice(3, 6), new Color('#ff4d6d').toArray());
    assertColorAlmostEqual(pointColors.slice(6, 9), new Color('#ffcf66').toArray());
});

test('buildMapV2CombatEffectBuffers 过滤未知类型和坏坐标，并保留可用 point', () => {
    const { effectCount, lineColors, lineCount, pointColors, pointCount, pointPositions } = buildMapV2CombatEffectBuffers([
        {
            color: '#ffffff',
            effectKind: 'unknown',
            id: 'unknown_1',
            targetPosition: [1, 0, 0],
        },
        {
            color: '#123456',
            effectKind: 'projectile',
            id: 'partial_1',
            pathPositions: new Float32Array([
                1, 0, Number.NaN,
                0, 1, 0,
            ]),
            targetPosition: [0, 0, 1],
        },
        {
            color: '#ff4d6d',
            effectKind: 'impact',
            id: 'broken_impact',
            targetPosition: [0, Number.NaN, 1],
        },
        {
            color: '#8bd3ff',
            effectKind: 'missile_intercept',
            id: 'intercept_1',
            pathPositions: new Float32Array([
                0, 0, 1,
                1, 0, 0,
            ]),
            targetPosition: [1, 0, 0],
        },
    ], 'CYBER');

    assert.equal(effectCount, 2);
    assert.equal(lineCount, 1);
    assert.equal(pointCount, 2);
    assert.deepEqual(Array.from(pointPositions), [
        0, 0, 1,
        1, 0, 0,
    ]);
    assertColorAlmostEqual(pointColors.slice(0, 3), new Color('#123456').toArray());
    assertColorAlmostEqual(lineColors.slice(0, 3), new Color('#9ffbff').toArray());
    assertColorAlmostEqual(pointColors.slice(3, 6), new Color('#9ffbff').toArray());
});

function assertColorAlmostEqual(actual, expected) {
    Array.from(actual).forEach((value, index) => {
        assert.ok(Math.abs(value - expected[index]) < 0.000001, `color[${index}] expected ${expected[index]}, got ${value}`);
    });
}
