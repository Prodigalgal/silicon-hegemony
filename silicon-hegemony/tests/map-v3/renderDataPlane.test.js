import test from 'node:test';
import assert from 'node:assert/strict';
import {
    advanceRenderRevisions,
    createInitialRenderRoot,
} from '@silicon-hegemony/core/engine/renderDeltaTracker.js';
import { createMapV3DynamicBufferGeometry } from '../../src/map-v3/mapV3DynamicBuffer.js';
import { MapV3RenderDataPlane } from '../../src/map-v3/renderDataPlane.js';

function createSampleWorld() {
    const renderRoot = createInitialRenderRoot();
    const data = {
        simulationTimeMs: 1000,
        factions: {
            f1: { color: '#2563eb' },
            f2: { color: '#e11d48' },
        },
        territories: {
            t1: { id: 't1', longitude: 10, latitude: 20, owner: 'f1' },
            t2: { id: 't2', longitude: 30, latitude: 40, owner: 'f2' },
        },
        totalWarSandbox: {
            render: renderRoot,
            missions: { byId: {} },
            entities: {
                byId: {
                    inf_1: {
                        id: 'inf_1',
                        category: 'unit',
                        type: 'infantry',
                        factionId: 'f1',
                        territoryId: 't1',
                        state: 'idle',
                        hp: 100,
                        maxHp: 100,
                        position: { longitude: 10, latitude: 20 },
                    },
                    sam_1: {
                        id: 'sam_1',
                        category: 'building',
                        type: 'air_defense_site',
                        factionId: 'f1',
                        territoryId: 't1',
                        state: 'idle',
                        hp: 400,
                        maxHp: 400,
                        position: { longitude: 10.5, latitude: 20.5 },
                    },
                    tank_1: {
                        id: 'tank_1',
                        category: 'vehicle',
                        type: 'tank',
                        factionId: 'f2',
                        territoryId: 't2',
                        state: 'moving',
                        hp: 200,
                        maxHp: 300,
                        position: { longitude: 30, latitude: 40 },
                    },
                },
            },
        },
    };
    return data;
}

test('MapV3RenderDataPlane 首次 sync 全量构建 SoA 并精准统计衍生索引与摘要', () => {
    const plane = new MapV3RenderDataPlane(16);
    const gpuBuffer = createMapV3DynamicBufferGeometry(0, [
        'actionCode', 'animPhase', 'facingOctant', 'glyphIndex',
        'hpRatio', 'squadOffset', 'stateCode', 'walkIntensity',
    ]);
    const data = createSampleWorld();

    const res = plane.sync({ data, mapMode: 'POLITICAL', entityPointBuffer: gpuBuffer });
    assert.equal(res.changed, true);
    assert.equal(res.mode, 'full');
    assert.equal(res.totalPointCount, 3);
    assert.equal(gpuBuffer.vertexCount, 3);

    assert.equal(plane.coverageEntityIds.has('sam_1'), true);
    assert.equal(plane.coverageEntityIds.size, 1);
    assert.equal(plane.localDetailBuildingIds.has('sam_1'), true);
    assert.equal(plane.localDetailBuildingIds.size, 1);
    assert.equal(plane.activeSampleIds.has('tank_1'), true);

    const summaries = plane.readSummaries();
    assert.equal(summaries.glyphSummary.total, 3);
    assert.equal(summaries.glyphSummary.units, 1);
    assert.equal(summaries.glyphSummary.vehicles, 1);
    assert.equal(summaries.glyphSummary.buildings, 1);
    assert.equal(summaries.glyphSummary.moving, 1);
    assert.equal(summaries.glyphSummary.damaged, 1);
    assert.equal(summaries.animationSummary.active, 2);
    assert.equal(summaries.squadMotionSummary.maxWalkIntensity, 1);

    const unchanged = plane.sync({ data, mapMode: 'POLITICAL', entityPointBuffer: gpuBuffer });
    assert.equal(unchanged.changed, false);
    assert.equal(unchanged.mode, 'unchanged');
});

test('MapV3RenderDataPlane 对单位位移、死亡 swap-remove、地图模式切换执行增量 O(k) 更新且不破坏其他实体位置', () => {
    const plane = new MapV3RenderDataPlane(64);
    const gpuBuffer = createMapV3DynamicBufferGeometry(64, [
        'actionCode', 'animPhase', 'facingOctant', 'glyphIndex',
        'hpRatio', 'squadOffset', 'stateCode', 'walkIntensity',
    ]);
    const data = createSampleWorld();
    plane.sync({ data, mapMode: 'POLITICAL', entityPointBuffer: gpuBuffer });

    // 记录 tank_1 在 swap-remove 前的世界平面 XY 和 animPhase
    const tankSlotBefore = plane.idToSlot.get('tank_1');
    const tankXBefore = plane.positions[tankSlotBefore * 3];
    const tankYBefore = plane.positions[tankSlotBefore * 3 + 1];
    const tankPhaseBefore = plane.animPhases[tankSlotBefore];

    // 增量更新 inf_1 状态为 moving 并新增一个 drone_1
    data.totalWarSandbox.entities.byId.inf_1.state = 'moving';
    data.totalWarSandbox.entities.byId.drone_1 = {
        id: 'drone_1',
        category: 'vehicle',
        type: 'drone',
        factionId: 'f1',
        territoryId: 't1',
        state: 'attacking',
        hp: 80,
        maxHp: 80,
        position: { longitude: 12, latitude: 21 },
    };
    data.totalWarSandbox.render = advanceRenderRevisions(data.totalWarSandbox.render, {
        entityIds: ['inf_1', 'drone_1'],
    });

    const deltaRes = plane.sync({ data, mapMode: 'POLITICAL', entityPointBuffer: gpuBuffer });
    assert.equal(deltaRes.changed, true);
    assert.equal(deltaRes.mode, 'delta');
    assert.equal(deltaRes.deltaCount, 2);
    assert.equal(deltaRes.reallocated, false);
    assert.equal(plane.liveCount, 4);
    assert.equal(plane.coverageEntityIds.has('drone_1'), true);

    // 处死槽位 0（inf_1）触发 swap-remove，检查移动过来的槽位实体坐标/相位不变
    data.totalWarSandbox.entities.byId.inf_1.state = 'dead';
    data.totalWarSandbox.render = advanceRenderRevisions(data.totalWarSandbox.render, {
        entityIds: ['inf_1'],
    });

    const removeRes = plane.sync({ data, mapMode: 'POLITICAL', entityPointBuffer: gpuBuffer });
    assert.equal(removeRes.changed, true);
    assert.equal(removeRes.mode, 'delta');
    assert.equal(plane.liveCount, 3);
    assert.equal(plane.idToSlot.has('inf_1'), false);

    const tankSlotAfter = plane.idToSlot.get('tank_1');
    assert.equal(plane.positions[tankSlotAfter * 3], tankXBefore);
    assert.equal(plane.positions[tankSlotAfter * 3 + 1], tankYBefore);
    assert.equal(plane.animPhases[tankSlotAfter], tankPhaseBefore);

    const postSummaries = plane.readSummaries();
    assert.equal(postSummaries.glyphSummary.total, 3);
    assert.equal(postSummaries.glyphSummary.units, 0);
    assert.equal(postSummaries.glyphSummary.vehicles, 2);
    assert.equal(postSummaries.glyphSummary.attacking, 1);

    // 切换 mapMode 触发颜色全量重绘
    const modeRes = plane.sync({ data, mapMode: 'MILITARY', entityPointBuffer: gpuBuffer });
    assert.equal(modeRes.changed, true);
    assert.equal(modeRes.mode, 'full');
});

test('MapV3RenderDataPlane 在 delta 环形队列溢出后回退 full 重建且合流 visual tail', () => {
    const plane = new MapV3RenderDataPlane(64);
    const data = createSampleWorld();
    plane.sync({ data, mapMode: 'POLITICAL' });

    for (let i = 0; i < 70; i += 1) {
        data.totalWarSandbox.entities.byId.inf_1.hp = Math.max(1, 100 - i);
        data.totalWarSandbox.render = advanceRenderRevisions(data.totalWarSandbox.render, {
            entityIds: ['inf_1'],
        });
    }

    const descriptors = {
        visualEntityDescriptors: [
            {
                id: 'vis_grave_1',
                source: 'tombstone_event',
                actionKind: 'death',
                position: [0, 0, 1],
                territoryId: 't1',
            },
        ],
    };
    const res = plane.sync({ data, mapMode: 'POLITICAL', descriptors });
    assert.equal(res.changed, true);
    assert.equal(res.mode, 'full');
    assert.equal(plane.liveCount, 3);
    assert.equal(plane.visualCount, 1);
    assert.equal(res.totalPointCount, 4);
    assert.equal(plane.readSummaries().visualEntitySummary.deathPulses, 1);
});
