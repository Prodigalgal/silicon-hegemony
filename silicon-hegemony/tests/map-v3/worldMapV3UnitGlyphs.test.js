import test from 'node:test';
import {
    buildMapV3EntityPointBuffers,
    createMapV3EntityGlyphAtlasMetadata,
    normalizeMapV3EntitySpritesheetMetadata,
    resolveEntityPointScreenSize,
} from '../../src/map-v3/WorldMapV3Runtime.js';
import assert from 'node:assert/strict';
import { assertGlyphFeature, decodePng, findAtlasGlyph, readFeatureRectAlphaCoverage, roundArray, roundNumber } from './mapV3GlyphTestHelpers.js';
import { readFileSync } from 'node:fs';

test('buildMapV3EntityPointBuffers 为现代单位输出像素 glyph atlas 标量', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    engineer_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 45,
                        id: 'engineer_1',
                        maxHp: 90,
                        missionId: 'mission_1',
                        position: { latitude: 0.5, longitude: 0.5, localX: 0.25, localY: 0.75 },
                        state: 'moving',
                        territoryId: 'alpha',
                        type: 'engineer',
                    },
                    tank_1: {
                        category: 'vehicle',
                        factionId: 'faction_1',
                        hp: 210,
                        id: 'tank_1',
                        maxHp: 420,
                        position: { latitude: -0.25, longitude: -0.25 },
                        state: 'attacking',
                        territoryId: 'alpha',
                        type: 'tank',
                    },
                    launcher_1: {
                        category: 'vehicle',
                        factionId: 'faction_1',
                        hp: 280,
                        id: 'launcher_1',
                        maxHp: 280,
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'mobile_missile_launcher',
                    },
                    defense_1: {
                        category: 'building',
                        factionId: 'faction_1',
                        hp: 1100,
                        id: 'defense_1',
                        maxHp: 1100,
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'air_defense_site',
                    },
                    factory_1: {
                        category: 'building',
                        factionId: 'faction_1',
                        hp: 450,
                        id: 'factory_1',
                        maxHp: 900,
                        state: 'disabled',
                        territoryId: 'alpha',
                        type: 'military_factory',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3EntityPointBuffers(data, 'MILITARY');

    assert.equal(buffers.pointCount, 5);
    assert.deepEqual(Array.from(buffers.actionCodes), [1, 2, 0, 0, 4]);
    assert.deepEqual(Array.from(buffers.glyphIndexes), [1, 2, 5, 7, 6]);
    assert.deepEqual(roundArray(buffers.hpRatios), [0.5, 0.5, 1, 1, 0.5]);
    assert.deepEqual(Array.from(buffers.stateCodes), [2, 3, 0, 0, 5]);
    assert.deepEqual(roundArray(buffers.walkIntensities), [1, 0.88, 0.12, 0, 0]);
    assert.equal(buffers.animPhases.length, 5);
    assert.equal(buffers.squadOffsets.length, 5);
    assert.ok(new Set(Array.from(buffers.squadOffsets).map((value) => value.toFixed(4))).size > 1);
    assert.equal(buffers.movingEntitySamples.length, 2);
    assert.deepEqual(buffers.movingEntitySamples.map((sample) => sample.id), ['engineer_1', 'tank_1']);
    assert.equal(buffers.movingEntitySamples[0].missionId, 'mission_1');
    assert.equal(buffers.movingEntitySamples[0].positionSource, 'explicitPosition');
    assert.equal(buffers.movingEntitySamples[0].longitude, 0.5);
    assert.equal(buffers.movingEntitySamples[0].latitude, 0.5);
    assert.equal(buffers.movingEntitySamples[0].actionCode, 1);
    assert.equal(Number.isFinite(buffers.movingEntitySamples[0].squadMotion), true);
    assert.equal(Number.isInteger(buffers.movingEntitySamples[0].facingOctant), true);
    assert.equal(Number.isFinite(buffers.movingEntitySamples[0].planeX), true);
    assert.equal(Number.isFinite(buffers.movingEntitySamples[0].planeY), true);
    assert.deepEqual(buffers.animationSummary, {
        active: 3,
        attacking: 1,
        breathing: 1,
        moving: 1,
        shaderDriven: true,
        walking: 2,
    });
    assert.equal(buffers.squadMotionSummary.active, 3);
    assert.equal(buffers.squadMotionSummary.movingFormations, 2);
    assert.equal(buffers.squadMotionSummary.maxWalkIntensity, 1);
    assert.equal(buffers.squadMotionSummary.style, 'worldbox-squad-micro-formation-shader-v1');
    assert.deepEqual(buffers.positionSourceCounts, {
        explicitPosition: 2,
        invalid: 0,
        territoryFallback: 3,
    });
    assert.equal(buffers.actionFrameSummary.total, 5);
    assert.equal(buffers.actionFrameSummary.actionCounts.walk, 1);
    assert.equal(buffers.actionFrameSummary.actionCounts.attack, 1);
    assert.equal(buffers.actionFrameSummary.actionCounts.idle, 2);
    assert.equal(buffers.actionFrameSummary.actionCounts.disabled, 1);
    assert.equal(buffers.actionFrameSummary.framesComputedInShader, true);
});

test('buildMapV3EntityPointBuffers 为像素小人输出稳定动画 phase', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    infantry_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'infantry_1',
                        maxHp: 100,
                        missionId: 'mission_1',
                        state: 'moving',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                    infantry_2: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'infantry_2',
                        maxHp: 100,
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                },
            },
        },
    };

    const first = buildMapV3EntityPointBuffers(data, 'POLITICAL');
    const second = buildMapV3EntityPointBuffers(data, 'POLITICAL');

    assert.deepEqual(Array.from(first.animPhases), Array.from(second.animPhases));
    assert.notEqual(first.animPhases[0], first.animPhases[1]);
    assert.deepEqual(roundArray(first.walkIntensities), [1, 0.22]);
    assert.deepEqual(roundArray(first.squadOffsets), roundArray(second.squadOffsets));
    assert.notEqual(first.squadOffsets[0], first.squadOffsets[1]);
    assert.equal(first.squadMotionSummary.style, 'worldbox-squad-micro-formation-shader-v1');
    assert.equal(first.squadMotionSummary.active, 2);
    assert.equal(first.squadMotionSummary.movingFormations, 1);
    assert.equal(first.animationSummary.active, 2);
    assert.equal(first.animationSummary.moving, 1);
    assert.equal(first.animationSummary.walking, 2);
});

test('buildMapV3EntityPointBuffers 保持同一小兵跨任务的 squad motion 稳定', () => {
    const baseEntity = {
        category: 'unit',
        factionId: 'faction_1',
        hp: 100,
        id: 'infantry_stable',
        maxHp: 100,
        state: 'moving',
        territoryId: 'alpha',
        type: 'infantry',
    };
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            bravo: { id: 'bravo', latitude: 5, longitude: 5, owner: 'faction_1' },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    infantry_stable: {
                        ...baseEntity,
                        missionId: 'mission_a',
                    },
                },
            },
        },
    };

    const first = buildMapV3EntityPointBuffers(data, 'POLITICAL');
    const second = buildMapV3EntityPointBuffers({
        ...data,
        totalWarSandbox: {
            entities: {
                byId: {
                    infantry_stable: {
                        ...baseEntity,
                        missionId: 'mission_b',
                        territoryId: 'bravo',
                    },
                },
            },
        },
    }, 'POLITICAL');

    assert.equal(roundNumber(first.squadOffsets[0], 6), roundNumber(second.squadOffsets[0], 6));
    assert.equal(first.movingEntitySamples[0].squadMotion, second.movingEntitySamples[0].squadMotion);
});

test('buildMapV3EntityPointBuffers 优先消费 entity.position 让行军小兵离开地块中心', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    moving_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'moving_1',
                        maxHp: 100,
                        missionId: 'mission_1',
                        position: { latitude: 45, longitude: 90, localX: 0.5, localY: 0.5 },
                        state: 'moving',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3EntityPointBuffers(data, 'POLITICAL');

    assert.equal(buffers.pointCount, 1);
    assert.equal(buffers.positionSourceCounts.explicitPosition, 1);
    assert.ok(buffers.positions[0] > 0.9);
    assert.ok(buffers.positions[1] > 0.4);
});

test('buildMapV3EntityPointBuffers 为 Mission 小兵输出目标方向和动作码', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            bravo: { id: 'bravo', latitude: 0, longitude: 90, owner: 'faction_2' },
            charlie: { id: 'charlie', latitude: 45, longitude: 0, owner: 'faction_1' },
        },
        totalWarSandbox: {
            missions: {
                byId: {
                    move_east: {
                        id: 'move_east',
                        progress: 0.35,
                        sourceTerritoryIds: ['alpha'],
                        status: 'running',
                        targetTerritoryId: 'bravo',
                        type: 'MOVE_TO_TERRITORY',
                    },
                    assault_north: {
                        id: 'assault_north',
                        progress: 0.65,
                        sourceTerritoryIds: ['alpha'],
                        status: 'running',
                        targetTerritoryId: 'charlie',
                        type: 'ASSAULT_TERRITORY',
                    },
                },
            },
            entities: {
                byId: {
                    attacker_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'attacker_1',
                        maxHp: 100,
                        missionId: 'assault_north',
                        position: { latitude: 0.5, longitude: 0 },
                        state: 'attacking',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                    mover_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'mover_1',
                        maxHp: 100,
                        missionId: 'move_east',
                        position: { latitude: 0, longitude: 12 },
                        state: 'moving',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                    worker_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        hp: 100,
                        id: 'worker_1',
                        maxHp: 100,
                        missionId: 'build_1',
                        position: { latitude: 0, longitude: 0, facingOctant: 6 },
                        state: 'building',
                        territoryId: 'alpha',
                        type: 'engineer',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3EntityPointBuffers(data, 'MILITARY');

    assert.deepEqual(Array.from(buffers.actionCodes), [1, 2, 3]);
    assert.deepEqual(Array.from(buffers.facingOctants), [0, 2, 6]);
    assert.equal(buffers.actionFrameSummary.actionCounts.attack, 1);
    assert.equal(buffers.actionFrameSummary.actionCounts.walk, 1);
    assert.equal(buffers.actionFrameSummary.actionCounts.work, 1);
    assert.equal(buffers.actionFrameSummary.directionCounts.N, 1);
    assert.equal(buffers.actionFrameSummary.directionCounts.E, 1);
    assert.equal(buffers.actionFrameSummary.directionCounts.S, 1);
    assert.equal(buffers.actionFrameSummary.framesComputedInShader, true);
    assert.equal(buffers.movingEntitySamples[0].facingOctant, 0);
    assert.equal(buffers.movingEntitySamples[0].actionCode, 1);
    assert.equal(buffers.movingEntitySamples[1].facingOctant, 2);
    assert.equal(buffers.movingEntitySamples[1].actionCode, 2);
});

test('buildMapV3EntityPointBuffers 消费事件动作 descriptor 驱动现代兵种开火帧', () => {
    const data = {
        simulationTimeMs: 2400,
        factions: {
            faction_1: { color: '#00e5ff' },
            faction_2: { color: '#ff5d75' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            bravo: { id: 'bravo', latitude: 0, longitude: 45, owner: 'faction_2' },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    launcher_1: {
                        category: 'vehicle',
                        factionId: 'faction_1',
                        hp: 280,
                        id: 'launcher_1',
                        maxHp: 280,
                        position: { latitude: 0, longitude: 0 },
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'mobile_missile_launcher',
                    },
                    defense_1: {
                        category: 'building',
                        factionId: 'faction_2',
                        hp: 850,
                        id: 'defense_1',
                        maxHp: 850,
                        position: { latitude: 0, longitude: 45 },
                        state: 'idle',
                        territoryId: 'bravo',
                        type: 'air_defense_site',
                    },
                },
            },
        },
    };
    const descriptors = {
        entityActionDescriptors: [
            {
                actionCode: 2,
                actionKind: 'attack',
                actionUntilMs: 3000,
                actorEntityId: 'launcher_1',
                eventId: 'launch_1',
                id: 'launch_1:launcher_1:attack:0',
                occurredAtMs: 1600,
                source: 'combat_event',
                targetPosition: [0.7071, 0, 0.7071],
            },
            {
                actionCode: 2,
                actionKind: 'attack',
                actionUntilMs: 3000,
                actorEntityId: 'defense_1',
                eventId: 'intercept_1',
                id: 'intercept_1:defense_1:attack:0',
                occurredAtMs: 1700,
                source: 'combat_event',
                targetPosition: [0, 0, 1],
            },
        ],
    };

    const activeBuffers = buildMapV3EntityPointBuffers(data, 'MILITARY', descriptors);
    assert.deepEqual(Array.from(activeBuffers.actionCodes), [2, 2]);
    assert.deepEqual(Array.from(activeBuffers.glyphIndexes), [5, 7]);
    assert.equal(activeBuffers.actionFrameSummary.actionCounts.attack, 2);
    assert.equal(activeBuffers.actionFrameSummary.actionCounts.idle, 0);
    assert.equal(activeBuffers.movingEntitySamples.length, 2);
    assert.deepEqual(activeBuffers.movingEntitySamples.map((sample) => sample.actionKind), ['attack', 'attack']);
    assert.deepEqual(activeBuffers.movingEntitySamples.map((sample) => sample.actionSource), ['combat_event', 'combat_event']);
    assert.equal(activeBuffers.movingEntitySamples[0].actionEventId, 'launch_1');
    assert.equal(activeBuffers.animationSummary.walking, 1);

    const expiredBuffers = buildMapV3EntityPointBuffers({
        ...data,
        simulationTimeMs: 3600,
    }, 'MILITARY', descriptors);
    assert.deepEqual(Array.from(expiredBuffers.actionCodes), [0, 0]);
    assert.equal(expiredBuffers.actionFrameSummary.actionCounts.idle, 2);
    assert.equal(expiredBuffers.actionFrameSummary.actionCounts.attack, 0);
    assert.equal(expiredBuffers.movingEntitySamples.length, 0);
});

test('buildMapV3EntityPointBuffers 合流 visual-only 平民微动作和死亡残骸 pulse', () => {
    const data = {
        simulationTimeMs: 2200,
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            bravo: { id: 'bravo', latitude: 12, longitude: 25, owner: 'faction_2' },
        },
        totalWarSandbox: {
            entities: { byId: {} },
        },
    };
    const descriptors = {
        visualEntityDescriptors: [
            {
                actionCode: 3,
                actionKind: 'work',
                category: 'unit',
                factionId: 'faction_1',
                id: 'job_build:agent_1:civilian_visual',
                jobId: 'job_build',
                jobType: 'BUILD_HOUSING',
                localOffsetSeed: 'job_build:agent_1',
                position: [1, 0, 0],
                source: 'civilian_job',
                state: 'building',
                territoryId: 'alpha',
                type: 'engineer',
            },
            {
                actionCode: 5,
                actionKind: 'death',
                actionUntilMs: 3800,
                category: 'unit',
                combatEventType: 'entity_destroyed',
                eventId: 'destroy_1',
                factionId: 'faction_2',
                id: 'destroy_1:militia_dead:tombstone_visual:0',
                localOffsetSeed: 'destroy_1:militia_dead',
                position: [0.9, 0.2, 0.1],
                source: 'tombstone_event',
                state: 'dead',
                targetEntityId: 'militia_dead',
                territoryId: 'bravo',
                type: 'militia',
            },
            {
                actionCode: 3,
                actionKind: 'work',
                actionUntilMs: 3400,
                category: 'vehicle',
                eventId: 'supply_loaded_1',
                factionId: 'faction_1',
                id: 'supply_loaded_1:supply_truck_alpha:supply_visual',
                localOffsetSeed: 'supply_loaded_1:supply_truck_alpha',
                logisticsEventType: 'supply_truck_loaded',
                position: [1, 0, 0],
                settlementId: 'settlement_alpha',
                source: 'supply_logistics_event',
                state: 'building',
                targetEntityId: 'supply_truck_alpha',
                territoryId: 'alpha',
                truckId: 'supply_truck_alpha',
                type: 'supply_truck',
            },
        ],
    };

    const activeBuffers = buildMapV3EntityPointBuffers(data, 'POLITICAL', descriptors);
    assert.equal(activeBuffers.pointCount, 3);
    assert.equal(activeBuffers.positionSourceCounts.visualDescriptor, 3);
    assert.deepEqual(Array.from(activeBuffers.actionCodes).sort(), [3, 3, 5]);
    assert.deepEqual(Array.from(activeBuffers.stateCodes).sort(), [4, 4, 6]);
    assert.equal(activeBuffers.visualEntitySummary.rendered, 3);
    assert.equal(activeBuffers.visualEntitySummary.civilianJobs, 1);
    assert.equal(activeBuffers.visualEntitySummary.deathPulses, 1);
    assert.equal(activeBuffers.visualEntitySummary.supplyLogisticsPulses, 1);
    assert.equal(activeBuffers.visualEntitySummary.bySource.civilian_job, 1);
    assert.equal(activeBuffers.visualEntitySummary.bySource.supply_logistics_event, 1);
    assert.equal(activeBuffers.visualEntitySummary.bySource.tombstone_event, 1);
    assert.equal(activeBuffers.visualEntitySummary.byActionKind.work, 2);
    assert.equal(activeBuffers.visualEntitySummary.byActionKind.death, 1);
    assert.equal(activeBuffers.movingEntitySamples.some((sample) => (
        sample.isVisualOnly
        && sample.visualSource === 'tombstone_event'
        && sample.actionCode === 5
        && sample.targetEntityId === 'militia_dead'
    )), true);
    assert.equal(activeBuffers.movingEntitySamples.some((sample) => (
        sample.isVisualOnly
        && sample.visualSource === 'civilian_job'
        && sample.actionCode === 3
        && sample.jobType === 'BUILD_HOUSING'
    )), true);
    assert.equal(activeBuffers.movingEntitySamples.some((sample) => (
        sample.isVisualOnly
        && sample.visualSource === 'supply_logistics_event'
        && sample.actionCode === 3
        && sample.logisticsEventType === 'supply_truck_loaded'
        && sample.truckId === 'supply_truck_alpha'
        && sample.settlementId === 'settlement_alpha'
    )), true);

    const expiredBuffers = buildMapV3EntityPointBuffers({
        ...data,
        simulationTimeMs: 3901,
    }, 'POLITICAL', descriptors);
    assert.equal(expiredBuffers.pointCount, 1);
    assert.equal(expiredBuffers.visualEntitySummary.civilianJobs, 1);
    assert.equal(expiredBuffers.visualEntitySummary.supplyLogisticsPulses, 0);
    assert.equal(expiredBuffers.visualEntitySummary.deathPulses, 0);
    assert.equal(expiredBuffers.movingEntitySamples.some((sample) => sample.visualSource === 'tombstone_event'), false);
    assert.equal(expiredBuffers.movingEntitySamples.some((sample) => sample.visualSource === 'supply_logistics_event'), false);
});

test('buildMapV3EntityPointBuffers 会优先保留死亡残骸 visual sample', () => {
    const data = {
        simulationTimeMs: 2200,
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            bravo: { id: 'bravo', latitude: 12, longitude: 25, owner: 'faction_2' },
        },
        totalWarSandbox: {
            entities: { byId: {} },
        },
    };
    const civilianDescriptors = Array.from({ length: 12 }, (_, index) => ({
        actionCode: 1,
        actionKind: 'walk',
        category: 'unit',
        factionId: 'faction_1',
        id: `job_patrol_${index}:agent_${index}:civilian_visual`,
        jobId: `job_patrol_${index}`,
        jobType: 'PATROL',
        localOffsetSeed: `job_patrol_${index}:agent_${index}`,
        position: [1, 0, 0],
        source: 'civilian_job',
        state: 'moving',
        territoryId: 'alpha',
        type: 'recon',
    }));
    const descriptors = {
        visualEntityDescriptors: [
            ...civilianDescriptors,
            {
                actionCode: 5,
                actionKind: 'death',
                actionUntilMs: 3800,
                category: 'vehicle',
                combatEventType: 'entity_destroyed',
                eventId: 'destroy_supply',
                factionId: 'faction_2',
                id: 'destroy_supply:supply_truck_dead:tombstone_visual:0',
                localOffsetSeed: 'destroy_supply:supply_truck_dead',
                position: [0.9, 0.2, 0.1],
                source: 'tombstone_event',
                state: 'dead',
                targetEntityId: 'supply_truck_dead',
                territoryId: 'bravo',
                type: 'supply_truck',
            },
            {
                actionCode: 3,
                actionKind: 'work',
                actionUntilMs: 3800,
                category: 'vehicle',
                eventId: 'supply_loaded_many_1',
                factionId: 'faction_1',
                id: 'supply_loaded_many_1:supply_truck_alpha:supply_visual',
                localOffsetSeed: 'supply_loaded_many_1:supply_truck_alpha',
                logisticsEventType: 'supply_truck_loaded',
                position: [1, 0, 0],
                settlementId: 'settlement_alpha',
                source: 'supply_logistics_event',
                state: 'building',
                targetEntityId: 'supply_truck_alpha',
                territoryId: 'alpha',
                truckId: 'supply_truck_alpha',
                type: 'supply_truck',
            },
        ],
    };

    const buffers = buildMapV3EntityPointBuffers(data, 'POLITICAL', descriptors);

    assert.equal(buffers.visualEntitySamples.length, 8);
    assert.equal(buffers.visualEntitySummary.civilianJobs, 12);
    assert.equal(buffers.visualEntitySummary.deathPulses, 1);
    assert.equal(buffers.visualEntitySummary.supplyLogisticsPulses, 1);
    assert.equal(buffers.visualEntitySamples.some((sample) => (
        sample.visualSource === 'tombstone_event'
        && sample.actionKind === 'death'
        && sample.targetEntityId === 'supply_truck_dead'
    )), true);
    assert.equal(buffers.visualEntitySamples.some((sample) => (
        sample.visualSource === 'supply_logistics_event'
        && sample.actionKind === 'work'
        && sample.logisticsEventType === 'supply_truck_loaded'
        && sample.truckId === 'supply_truck_alpha'
    )), true);
});

test('createMapV3EntityGlyphAtlasMetadata 输出 fallback 像素 atlas 契约', () => {
    const atlas = createMapV3EntityGlyphAtlasMetadata();

    assert.equal(atlas.actionFrameStyle, 'octant-action-frame-shader-v1');
    assert.equal(atlas.directionStyle, 'mission-target-octant-v1');
    assert.equal(atlas.source, 'fallback');
    assert.equal(atlas.textureLoaded, false);
    assert.equal(atlas.framesComputedInShader, true);
    assert.equal(atlas.width, 256);
    assert.equal(atlas.height, 32);
    assert.equal(atlas.tileSize, 32);
    assert.equal(atlas.columns, 8);
    assert.equal(atlas.rows, 1);
    assert.equal(atlas.maxFrames, 1);
    assert.deepEqual(atlas.actions.map((action) => action.key), [
        'idle',
        'walk',
        'attack',
        'work',
        'disabled',
        'death',
    ]);
    assert.deepEqual(atlas.directions.map((direction) => direction.key), [
        'E',
        'NE',
        'N',
        'NW',
        'W',
        'SW',
        'S',
        'SE',
    ]);
    assert.deepEqual(atlas.glyphs.map((glyph) => glyph.key), [
        'unit',
        'specialist',
        'armor',
        'supply',
        'drone',
        'missile',
        'building',
        'defense',
    ]);
});

test('normalizeMapV3EntitySpritesheetMetadata 验证真实 PNG spritesheet 契约', () => {
    const rawMetadata = JSON.parse(readFileSync(
        new URL('../../public/assets/map-v3/entities/map-v3-entity-spritesheet.json', import.meta.url),
        'utf8',
    ));
    const atlas = normalizeMapV3EntitySpritesheetMetadata(rawMetadata);

    assert.equal(atlas.id, 'map-v3-entity-spritesheet');
    assert.equal(atlas.source, 'asset');
    assert.equal(atlas.textureLoaded, true);
    assert.equal(atlas.imagePath, '/assets/map-v3/entities/map-v3-entity-spritesheet.png');
    assert.equal(atlas.maskImagePath, '/assets/map-v3/entities/map-v3-entity-spritesheet-mask.png');
    assert.equal(atlas.metadataPath, '/assets/map-v3/entities/map-v3-entity-spritesheet.json');
    assert.equal(atlas.width, 1024);
    assert.equal(atlas.height, 2048);
    assert.equal(atlas.frameWidth, 32);
    assert.equal(atlas.frameHeight, 32);
    assert.equal(atlas.columns, 32);
    assert.equal(atlas.rows, 64);
    assert.equal(atlas.maxFrames, 4);
    assert.equal(atlas.usedRows, 48);
    assert.equal(atlas.width, atlas.columns * atlas.frameWidth);
    assert.equal(atlas.height, atlas.rows * atlas.frameHeight);
    assert.equal(atlas.glyphs.length, 8);
    assert.equal(atlas.actions.length, 6);
    assert.equal(atlas.directions.length, 8);
    assert.deepEqual(atlas.actions.map((action) => action.frames), [2, 4, 4, 3, 1, 1]);
    assert.deepEqual(atlas.glyphs.map((glyph) => glyph.columnStart), [0, 4, 8, 12, 16, 20, 24, 28]);
    assert.deepEqual(atlas.actions.map((action) => action.rowStart), [0, 8, 16, 24, 32, 40]);
    assert.equal(atlas.glyphFeatureSchema, 'modern-unit-signature-features-v1');
    assertGlyphFeature(atlas, 'unit', 'rifle-muzzle-flash', 'rifleMuzzleFlash');
    assertGlyphFeature(atlas, 'armor', 'cannon-muzzle-flash', 'cannonMuzzleFlash');
    assertGlyphFeature(atlas, 'armor', 'track-tread-cycle', 'trackTreadCycle');
    assertGlyphFeature(atlas, 'drone', 'rotor-spin-cycle', 'rotorSpinCycle');
    assertGlyphFeature(atlas, 'missile', 'rocket-exhaust', 'rocketExhaust');
    assertGlyphFeature(atlas, 'defense', 'radar-sweep', 'radarSweep');
    assert.equal(findAtlasGlyph(atlas, 'unit').frameTags.attack[2], 'rifle-muzzle-flash');
    assert.equal(findAtlasGlyph(atlas, 'armor').frameTags.attack[2], 'cannon-flash');
    assert.equal(findAtlasGlyph(atlas, 'missile').frameTags.attack[2], 'rocket-exhaust');
});

test('map-v3 entity spritesheet 的现代兵种特征矩形确实有像素内容', () => {
    const metadata = normalizeMapV3EntitySpritesheetMetadata(JSON.parse(readFileSync(
        new URL('../../public/assets/map-v3/entities/map-v3-entity-spritesheet.json', import.meta.url),
        'utf8',
    )));
    const png = decodePng(readFileSync(new URL('../../public/assets/map-v3/entities/map-v3-entity-spritesheet.png', import.meta.url)));
    assert.equal(png.width, metadata.width);
    assert.equal(png.height, metadata.height);

    [
        ['unit', 'rifleMuzzleFlash'],
        ['armor', 'cannonMuzzleFlash'],
        ['armor', 'trackTreadCycle'],
        ['drone', 'rotorSpinCycle'],
        ['missile', 'rocketExhaust'],
        ['defense', 'radarSweep'],
    ].forEach(([glyphKey, featureKey]) => {
        const alphaCoverage = readFeatureRectAlphaCoverage(png, metadata, glyphKey, featureKey);
        assert.ok(
            alphaCoverage > 0.15,
            `${glyphKey}.${featureKey} 应在 spritesheet 对应矩形内有可见像素，实际 alphaCoverage=${alphaCoverage}`,
        );
    });
});

test('地图兵人尺寸随相机缩放变化，而不是固定屏幕像素', () => {
    // 回归护栏：gl_PointSize 曾被写死 13px，导致兵人在任何缩放下都占屏幕宽 1.30%，
    // 但换算成世界尺寸在 zoom 1.12 与 8 之间相差 7.1 倍 —— 表现就是
    // "地图缩得很小时，兵人相对地图巨大"。这里锁住：世界尺寸恒定 -> 屏幕像素正比于缩放。
    const planeUnitsPerPixelAt = (zoom) => (4 * 1.08 / zoom) / 1000;

    const lowZoom = 1.12;
    const highZoom = 4.5;
    const lowPx = resolveEntityPointScreenSize(lowZoom, planeUnitsPerPixelAt(lowZoom));
    const highPx = resolveEntityPointScreenSize(highZoom, planeUnitsPerPixelAt(highZoom));

    assert.ok(highPx > lowPx, `放大后兵人应变大：low=${lowPx} high=${highPx}`);

    // 世界尺寸 = 屏幕像素 * 每像素平面单位；未被夹取时应恒定
    const lowWorld = lowPx * planeUnitsPerPixelAt(lowZoom);
    const highWorld = highPx * planeUnitsPerPixelAt(highZoom);
    assert.ok(
        Math.abs(lowWorld - highWorld) < 1e-6,
        `兵人世界尺寸应保持恒定（与地图同步缩放）：low=${lowWorld} high=${highWorld}`,
    );

    // 屏幕像素应正比于缩放
    assert.ok(
        Math.abs((highPx / lowPx) - (highZoom / lowZoom)) < 0.01,
        `兵人屏幕像素应与缩放成正比：ratio=${highPx / lowPx} expected=${highZoom / lowZoom}`,
    );
});

test('地图兵人尺寸受上下限夹取，避免远景不可见或近景糊屏', () => {
    // 极远：不能小到看不见
    const tiny = resolveEntityPointScreenSize(1, 0.01);
    assert.equal(tiny, 4);

    // 极近：不能大到糊满屏
    const huge = resolveEntityPointScreenSize(8, 0.00001);
    assert.equal(huge, 40);

    // 非法输入不应产生 NaN/Infinity
    assert.equal(resolveEntityPointScreenSize(Number.NaN, 0.001), 4);
    assert.ok(Number.isFinite(resolveEntityPointScreenSize(2, 0)));
});
