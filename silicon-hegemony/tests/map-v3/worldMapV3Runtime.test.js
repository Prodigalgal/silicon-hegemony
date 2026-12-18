import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildMapV3CombatEffectBuffers,
    buildMapV3CombatEffectBuffersFromDescriptors,
    buildMapV3CoverageRingBuffers,
    buildMapV3EntityPointBuffers,
    buildMapV3LocalDetailCandidateIndex,
    buildMapV3LocalDetailPointBuffers,
    buildMapV3MissionRouteBuffers,
    buildMapV3MissionRouteBuffersFromDescriptors,
    buildMapV3TerritoryPointBuffers,
    createMapV3DynamicBufferGeometry,
    mapPositionFromLonLat,
    updateMapV3DynamicBufferGeometry,
} from '../../src/map-v3/WorldMapV3Runtime.js';
import { roundArray, roundNumber } from './mapV3GlyphTestHelpers.js';

test('mapPositionFromLonLat 将经纬度映射到 2:1 像素战略平面', () => {
    assert.deepEqual(mapPositionFromLonLat(0, 0), { x: 0, y: 0, z: 0 });
    assert.deepEqual(mapPositionFromLonLat(180, 90), { x: 2, y: 1, z: 0 });
    assert.deepEqual(mapPositionFromLonLat(-180, -90), { x: 2, y: -1, z: 0 });
    assert.equal(mapPositionFromLonLat(Number.NaN, 0), null);
});

test('buildMapV3TerritoryPointBuffers 输出稳定地块点 buffer', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            bravo: { id: 'bravo', latitude: 45, longitude: 90, owner: null },
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
        },
    };

    const buffers = buildMapV3TerritoryPointBuffers(data, 'POLITICAL', 'bravo');

    assert.equal(buffers.pointCount, 2);
    assert.deepEqual(Array.from(buffers.positions).map((value) => Number(value.toFixed(3))), [
        0, 0, 0.012,
        1, 0.5, 0.012,
    ]);
    assert.equal(buffers.colors.length, 6);
});

test('buildMapV3EntityPointBuffers 将现代战争实体压成单个点 buffer', () => {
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
                        position: { latitude: 0, longitude: 0 },
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                    dead_1: {
                        category: 'unit',
                        factionId: 'faction_1',
                        id: 'dead_1',
                        state: 'dead',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3EntityPointBuffers(data, 'POLITICAL');

    assert.equal(buffers.pointCount, 1);
    assert.equal(buffers.positions.length, 3);
    assert.equal(buffers.colors.length, 3);
    assert.deepEqual(Array.from(buffers.actionCodes), [0]);
    assert.equal(buffers.facingOctants.length, 1);
    assert.equal(buffers.animPhases.length, 1);
    assert.equal(buffers.squadOffsets.length, 1);
    assert.ok(buffers.squadOffsets[0] >= 0 && buffers.squadOffsets[0] < 1);
    assert.deepEqual(Array.from(buffers.glyphIndexes), [0]);
    assert.deepEqual(Array.from(buffers.hpRatios), [1]);
    assert.deepEqual(Array.from(buffers.stateCodes), [0]);
    assert.deepEqual(roundArray(buffers.walkIntensities), [0.22]);
    assert.deepEqual(buffers.animationSummary, {
        active: 1,
        attacking: 0,
        breathing: 0,
        moving: 0,
        shaderDriven: true,
        walking: 1,
    });
    assert.deepEqual(buffers.squadMotionSummary, {
        active: 1,
        averageWalkIntensity: 0.22,
        lastSquadOffset: roundNumber(buffers.squadOffsets[0], 6),
        maxWalkIntensity: 0.22,
        movingFormations: 0,
        shaderDriven: true,
        style: 'worldbox-squad-micro-formation-shader-v1',
    });
    assert.deepEqual(buffers.positionSourceCounts, {
        explicitPosition: 1,
        invalid: 0,
        territoryFallback: 0,
    });
    assert.equal(buffers.actionFrameSummary.total, 1);
    assert.equal(buffers.actionFrameSummary.actionCounts.idle, 1);
    assert.equal(buffers.actionFrameSummary.framesComputedInShader, true);
});

test('buildMapV3LocalDetailPointBuffers 为高缩放局部设施输出静态点层', () => {
    const data = {
        factions: {
            faction_1: { color: '#00e5ff' },
        },
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            far: { id: 'far', latitude: 80, longitude: 170, owner: 'faction_1' },
        },
        totalWarSandbox: {
            settlements: {
                byId: {
                    settlement_alpha: {
                        factionId: 'faction_1',
                        id: 'settlement_alpha',
                        industry: { data: 1, logistics: 1, military: 2 },
                        population: 1200000,
                        territoryId: 'alpha',
                    },
                },
            },
            entities: {
                byId: {
                    command_alpha: {
                        category: 'building',
                        factionId: 'faction_1',
                        hp: 1000,
                        id: 'command_alpha',
                        maxHp: 1200,
                        position: { latitude: 0, longitude: 0, localX: 0.35, localY: 0.4 },
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'command_center',
                    },
                    server_alpha: {
                        category: 'building',
                        factionId: 'faction_1',
                        id: 'server_alpha',
                        position: { localX: 0.65, localY: 0.48 },
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'server_node',
                    },
                    infantry_alpha: {
                        category: 'unit',
                        factionId: 'faction_1',
                        id: 'infantry_alpha',
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                    dead_factory: {
                        category: 'building',
                        factionId: 'faction_1',
                        id: 'dead_factory',
                        state: 'dead',
                        territoryId: 'alpha',
                        type: 'military_factory',
                    },
                    far_silo: {
                        category: 'building',
                        factionId: 'faction_1',
                        id: 'far_silo',
                        state: 'idle',
                        territoryId: 'far',
                        type: 'missile_silo',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3LocalDetailPointBuffers(data, 'CYBER', {
        cameraPosition: { x: 0, y: 0 },
        visibleSize: { height: 0.8, width: 1.2 },
    });

    assert.equal(buffers.pointCount, 3);
    assert.equal(buffers.positions.length, 9);
    assert.equal(buffers.colors.length, 9);
    assert.equal(buffers.kindCodes.length, 3);
    assert.equal(buffers.pickTargets.length, 3);
    assert.equal(buffers.boundarySegmentCount > 0, true);
    assert.equal(buffers.boundaryPositions.length, buffers.boundarySegmentCount * 2 * 3);
    assert.equal(buffers.boundaryColors.length, buffers.boundarySegmentCount * 2 * 3);
    assert.equal(buffers.boundarySegmentCount % 4, 0);
    assert.equal(buffers.boundaryCounts.rendered, buffers.boundarySegmentCount);
    assert.equal(buffers.boundaryCounts.renderLimit, 260);
    assert.equal(buffers.boundaryCounts.rendered <= buffers.boundaryCounts.renderLimit, true);
    assert.equal(buffers.corridorSegmentCount, 2);
    assert.equal(buffers.corridorPositions.length, buffers.corridorSegmentCount * 2 * 3);
    assert.equal(buffers.corridorColors.length, buffers.corridorSegmentCount * 2 * 3);
    assert.equal(buffers.corridorCounts.rendered, buffers.corridorSegmentCount);
    assert.equal(buffers.corridorCounts.renderLimit, 360);
    assert.equal(buffers.corridorCounts.byKind.settlement, undefined);
    assert.equal(buffers.corridorCounts.byKind.command_center, 1);
    assert.equal(buffers.corridorCounts.byKind.server_node, 1);
    assert.equal(buffers.districtTriangleCount, 6);
    assert.equal(buffers.districtPositions.length, buffers.districtTriangleCount * 3 * 3);
    assert.equal(buffers.districtColors.length, buffers.districtTriangleCount * 3 * 3);
    assert.equal(buffers.districtCounts.rendered, 3);
    assert.equal(buffers.districtCounts.triangles, buffers.districtTriangleCount);
    assert.equal(buffers.districtCounts.renderLimit, 180);
    assert.equal(buffers.districtCounts.rendered <= buffers.districtCounts.renderLimit, true);
    assert.equal(buffers.districtCounts.byKind.settlement, 1);
    assert.equal(buffers.districtCounts.byKind.command_center, 1);
    assert.equal(buffers.districtCounts.byKind.server_node, 1);
    assert.equal(buffers.detailCounts.rendered, 3);
    assert.equal(buffers.detailCounts.byKind.settlement, 1);
    assert.equal(buffers.detailCounts.byKind.command_center, 1);
    assert.equal(buffers.detailCounts.byKind.server_node, 1);
    assert.equal(buffers.detailCounts.byKind.military_factory, undefined);
    assert.equal(buffers.detailCounts.bySource.settlement, 1);
    assert.equal(buffers.detailCounts.bySource['building:explicitPosition'], 1);
    assert.equal(buffers.detailCounts.bySource['building:territoryFallback'], 1);
    assert.equal(buffers.detailCounts.chunkCount > 0, true);
    assert.equal(buffers.indexStats.mode, 'chunked-candidate-index-v1');
    assert.equal(buffers.indexStats.candidateCount, 4);
    assert.equal(buffers.indexStats.poolCount, 3);
    assert.equal(buffers.indexStats.rendered, 3);
    assert.equal(buffers.indexStats.territoryCount, 2);
    assert.equal(buffers.indexStats.byKind.missile_silo, 1);
    assert.equal(buffers.indexStats.byKind.military_factory, undefined);
    assert.deepEqual(buffers.samples.map((sample) => sample.id), ['server_alpha', 'settlement_alpha', 'command_alpha']);
    assert.deepEqual(buffers.pickTargets.map((target) => target.id), ['server_alpha', 'settlement_alpha', 'command_alpha']);
    assert.deepEqual(buffers.pickTargets.map((target) => target.detailId), ['server_alpha', 'settlement_alpha', 'command_alpha']);
    assert.deepEqual(buffers.pickTargets.map((target) => target.pickKind), ['localDetail', 'localDetail', 'localDetail']);
    assert.deepEqual(buffers.pickTargets.map((target) => target.territoryId), ['alpha', 'alpha', 'alpha']);
    assert.equal(buffers.pickTargets.every((target) => Number.isFinite(target.x) && Number.isFinite(target.y)), true);

    const candidateIndex = buildMapV3LocalDetailCandidateIndex(data);
    const indexedBuffers = buildMapV3LocalDetailPointBuffers(data, 'CYBER', {
        cameraPosition: { x: 0, y: 0 },
        candidateIndex,
        visibleSize: { height: 0.8, width: 1.2 },
    });

    assert.equal(candidateIndex.stats.mode, 'chunked-candidate-index-v1');
    assert.equal(candidateIndex.stats.candidateCount, 4);
    assert.equal(candidateIndex.stats.chunkCount > 0, true);
    assert.equal(candidateIndex.stats.territoryCount, 2);
    assert.notEqual(candidateIndex.stats.sourceSignatureHash, '');
    assert.deepEqual(
        indexedBuffers.pickTargets.map((target) => target.id),
        buffers.pickTargets.map((target) => target.id),
    );
});

test('buildMapV3LocalDetailPointBuffers 会保留选中地块邻域设施', () => {
    const data = {
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0, owner: 'faction_1' },
            far: { id: 'far', latitude: 80, longitude: 170, owner: 'faction_1' },
        },
        totalWarSandbox: {
            settlements: {
                byId: {
                    far_city: {
                        factionId: 'faction_1',
                        id: 'far_city',
                        territoryId: 'far',
                    },
                },
            },
            entities: {
                byId: {
                    far_silo: {
                        category: 'building',
                        factionId: 'faction_1',
                        id: 'far_silo',
                        state: 'idle',
                        territoryId: 'far',
                        type: 'missile_silo',
                    },
                    near_server: {
                        category: 'building',
                        factionId: 'faction_1',
                        id: 'near_server',
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'server_node',
                    },
                },
            },
        },
    };

    const unselectedBuffers = buildMapV3LocalDetailPointBuffers(data, 'MILITARY', {
        cameraPosition: { x: 0, y: 0 },
        visibleSize: { height: 0.4, width: 0.6 },
    });

    assert.equal(unselectedBuffers.pickTargets.some((target) => target.territoryId === 'far'), false);

    const selectedBuffers = buildMapV3LocalDetailPointBuffers(data, 'MILITARY', {
        cameraPosition: { x: 0, y: 0 },
        selectedTerritoryId: 'far',
        visibleSize: { height: 0.4, width: 0.6 },
    });

    const selectedTargets = selectedBuffers.pickTargets.filter((target) => target.territoryId === 'far');
    assert.equal(selectedTargets.length, 2);
    assert.equal(selectedBuffers.indexStats.mode, 'chunked-candidate-index-v1');
    assert.equal(selectedBuffers.indexStats.selectedNeighborhoodPoolCount, 2);
    assert.equal(selectedBuffers.detailCounts.selectedNeighborhood, 2);
    assert.equal(selectedBuffers.detailCounts.selectedNeighborhoodChunkIds.length > 0, true);
    assert.equal(selectedBuffers.detailCounts.selectedTerritoryId, 'far');
    assert.equal(selectedBuffers.boundarySegmentCount, selectedBuffers.boundaryCounts.rendered);
    assert.equal(selectedBuffers.boundaryPositions.length, selectedBuffers.boundarySegmentCount * 2 * 3);
    assert.equal(selectedBuffers.boundaryColors.length, selectedBuffers.boundarySegmentCount * 2 * 3);
    assert.equal(selectedBuffers.boundaryCounts.rendered <= selectedBuffers.boundaryCounts.renderLimit, true);
    assert.equal(selectedBuffers.boundaryCounts.selectedNeighborhood, selectedTargets.length * 4);
    assert.equal(selectedBuffers.boundaryCounts.selectedNeighborhoodChunkIds.length > 0, true);
    assert.equal(selectedBuffers.corridorSegmentCount, selectedBuffers.corridorCounts.rendered);
    assert.equal(selectedBuffers.corridorPositions.length, selectedBuffers.corridorSegmentCount * 2 * 3);
    assert.equal(selectedBuffers.corridorColors.length, selectedBuffers.corridorSegmentCount * 2 * 3);
    assert.equal(selectedBuffers.corridorCounts.rendered <= selectedBuffers.corridorCounts.renderLimit, true);
    assert.equal(selectedBuffers.corridorCounts.selectedNeighborhood, 1);
    assert.equal(selectedBuffers.corridorCounts.selectedNeighborhoodChunkIds.length > 0, true);
    assert.equal(selectedBuffers.districtTriangleCount, selectedBuffers.districtCounts.triangles);
    assert.equal(selectedBuffers.districtPositions.length, selectedBuffers.districtTriangleCount * 3 * 3);
    assert.equal(selectedBuffers.districtColors.length, selectedBuffers.districtTriangleCount * 3 * 3);
    assert.equal(selectedBuffers.districtCounts.rendered <= selectedBuffers.districtCounts.renderLimit, true);
    assert.equal(selectedBuffers.districtCounts.selectedNeighborhood, selectedTargets.length);
    assert.equal(selectedBuffers.districtCounts.selectedNeighborhoodChunkIds.length > 0, true);
    assert.deepEqual(selectedTargets.map((target) => target.inSelectedNeighborhood), [true, true]);
    assert.deepEqual(selectedBuffers.samples.slice(0, 2).map((sample) => sample.territoryId), ['far', 'far']);
});

test('buildMapV3CoverageRingBuffers 为雷达、防空和战略打击输出独立覆盖圈', () => {
    const data = {
        territories: {
            alpha: { id: 'alpha', latitude: 0, longitude: 0 },
            bravo: { id: 'bravo', latitude: 45, longitude: 90 },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    defense_1: {
                        category: 'building',
                        id: 'defense_1',
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'air_defense_site',
                    },
                    server_1: {
                        category: 'building',
                        id: 'server_1',
                        state: 'idle',
                        territoryId: 'bravo',
                        type: 'server_node',
                    },
                    launcher_1: {
                        category: 'vehicle',
                        id: 'launcher_1',
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'mobile_missile_launcher',
                    },
                    silo_1: {
                        category: 'building',
                        id: 'silo_1',
                        state: 'idle',
                        territoryId: 'bravo',
                        type: 'missile_silo',
                    },
                    drone_1: {
                        category: 'vehicle',
                        id: 'drone_1',
                        state: 'moving',
                        territoryId: 'alpha',
                        type: 'drone',
                    },
                    recon_1: {
                        category: 'unit',
                        id: 'recon_1',
                        state: 'idle',
                        territoryId: 'bravo',
                        type: 'recon',
                    },
                    disabled_server: {
                        category: 'building',
                        id: 'disabled_server',
                        state: 'disabled',
                        territoryId: 'alpha',
                        type: 'server_node',
                    },
                    dead_silo: {
                        category: 'building',
                        id: 'dead_silo',
                        state: 'dead',
                        territoryId: 'alpha',
                        type: 'missile_silo',
                    },
                    infantry_1: {
                        category: 'unit',
                        id: 'infantry_1',
                        state: 'idle',
                        territoryId: 'alpha',
                        type: 'infantry',
                    },
                },
            },
        },
    };

    const buffers = buildMapV3CoverageRingBuffers(data, 'MILITARY');

    assert.equal(buffers.ringCount, 7);
    assert.equal(buffers.renderedRingCount, 7);
    assert.equal(buffers.segmentCount, 280);
    assert.equal(buffers.positions.length, 1680);
    assert.equal(buffers.colors.length, 1680);
    assert.deepEqual(buffers.coverageCounts, {
        airDefense: 1,
        airDefenseSources: {
            air_defense_site: 1,
        },
        radar: 4,
        radarSources: {
            drone: 1,
            missile_silo: 1,
            mobile_missile_launcher: 1,
            recon: 1,
        },
        strike: 2,
        strikeSources: {
            missile_silo: 1,
            mobile_missile_launcher: 1,
        },
        total: 7,
    });
    assert.deepEqual(buffers.renderedCoverageCounts, buffers.coverageCounts);
    assert.deepEqual(roundArray(buffers.positions.slice(0, 6)), [0.31, 0, 0.04, 0.306, 0.048, 0.04]);
});

test('buildMapV3CoverageRingBuffers 会限制渲染 coverage ring 但保留全量计数', () => {
    const territories = {};
    const byId = {};

    for (let index = 0; index < 48; index += 1) {
        const territoryId = `sam_${index}`;
        const entityId = `air_defense_${index}`;
        territories[territoryId] = {
            latitude: 5 + (index % 6),
            longitude: 10 + index,
        };
        byId[entityId] = {
            category: 'building',
            id: entityId,
            state: 'idle',
            territoryId,
            type: 'air_defense_site',
        };
    }

    const buffers = buildMapV3CoverageRingBuffers({
        territories,
        totalWarSandbox: {
            entities: { byId },
        },
    }, 'MILITARY');

    assert.equal(buffers.ringCount, 48);
    assert.equal(buffers.coverageCounts.total, 48);
    assert.equal(buffers.coverageCounts.airDefense, 48);
    assert.equal(buffers.renderedRingCount, 40);
    assert.equal(buffers.renderedCoverageCounts.total, 40);
    assert.equal(buffers.segmentCount, 1600);
    assert.equal(buffers.positions.length, 9600);
});

test('buildMapV3MissionRouteBuffers 为普通 Mission 输出已完成段和待完成段', () => {
    const buffers = buildMapV3MissionRouteBuffers({
        territories: {
            alpha: { latitude: 0, longitude: 0 },
            bravo: { latitude: 45, longitude: 90 },
        },
        totalWarSandbox: {
            missions: {
                byId: {
                    mission_1: {
                        assignedEntityIds: ['infantry_1'],
                        id: 'mission_1',
                        progress: 0.5,
                        sourceTerritoryIds: ['alpha'],
                        status: 'running',
                        targetTerritoryId: 'bravo',
                        type: 'MOVE_TO_TERRITORY',
                    },
                },
            },
        },
    });

    assert.equal(buffers.routeCount, 1);
    assert.equal(buffers.missileArcCount, 0);
    assert.equal(buffers.segmentCount, 2);
    assert.deepEqual(roundArray(buffers.positions), [
        0, 0, 0.052,
        0.5, 0.25, 0.052,
        0.5, 0.25, 0.052,
        1, 0.5, 0.052,
    ]);
});

test('buildMapV3MissionRouteBuffers 为战略打击输出导弹拱线', () => {
    const buffers = buildMapV3MissionRouteBuffers({
        territories: {
            alpha: { latitude: 0, longitude: 0 },
            charlie: { latitude: 0, longitude: 120 },
        },
        totalWarSandbox: {
            missions: {
                byId: {
                    strike_1: {
                        assignedEntityIds: ['launcher_1'],
                        id: 'strike_1',
                        progress: 0.2,
                        sourceTerritoryIds: ['alpha'],
                        status: 'running',
                        targetTerritoryId: 'charlie',
                        type: 'STRATEGIC_STRIKE',
                    },
                },
            },
        },
    });

    assert.equal(buffers.routeCount, 1);
    assert.equal(buffers.missileArcCount, 1);
    assert.equal(buffers.segmentCount, 4);
    assert.equal(buffers.positions.length, 24);
    assert.ok(Math.max(...Array.from(buffers.positions.filter((_, index) => index % 3 === 1))) > 0.1);
});

test('buildMapV3MissionRouteBuffersFromDescriptors 消费 Total War descriptor 路线契约', () => {
    const buffers = buildMapV3MissionRouteBuffersFromDescriptors({
        marchTrailDescriptors: [
            {
                color: '#7df8ff',
                id: 'mission_1:entity_1:march',
                missionId: 'mission_1',
                missionType: 'MOVE_TO_TERRITORY',
                pathPositions: new Float32Array([
                    0, 0, 1,
                    1, 0, 0,
                    0, 1, 0,
                ]),
                progress: 0.5,
                status: 'running',
            },
        ],
    });

    assert.equal(buffers.routeCount, 1);
    assert.equal(buffers.segmentCount, 2);
    assert.deepEqual(roundArray(buffers.positions), [
        0, 0, 0.052,
        1, 0, 0.052,
        1, 0, 0.052,
        0, 1, 0.052,
    ]);
});

test('buildMapV3MissionRouteBuffersFromDescriptors 从战略 Mission descriptor 生成导弹弧线', () => {
    const buffers = buildMapV3MissionRouteBuffersFromDescriptors({
        marchTrailDescriptors: [],
        missionDescriptors: [
            {
                color: '#ffcf66',
                id: 'strike_1',
                sourcePositions: [[0, 0, 1]],
                targetPosition: [1, 0, 0],
                type: 'STRATEGIC_STRIKE',
            },
        ],
    });

    assert.equal(buffers.routeCount, 1);
    assert.equal(buffers.missileArcCount, 1);
    assert.equal(buffers.segmentCount, 4);
    assert.equal(buffers.positions.length, 24);
});

test('buildMapV3CombatEffectBuffers 将导弹和射击事件输出为线与点', () => {
    const buffers = buildMapV3CombatEffectBuffers({
        territories: {
            alpha: { latitude: 0, longitude: 0 },
            bravo: { latitude: 45, longitude: 90 },
        },
        totalWarSandbox: {
            combatEvents: {
                recent: [
                    {
                        id: 'shot_1',
                        sourceTerritoryId: 'alpha',
                        territoryId: 'bravo',
                        type: 'shot_fired',
                    },
                    {
                        id: 'impact_1',
                        sourceTerritoryId: 'alpha',
                        territoryId: 'bravo',
                        type: 'strategic_impact',
                    },
                ],
            },
        },
    });

    assert.equal(buffers.lineCount, 2);
    assert.equal(buffers.pointCount, 2);
    assert.deepEqual(roundArray(buffers.pointPositions), [
        1, 0.5, 0.082,
        1, 0.5, 0.082,
    ]);
});

test('buildMapV3CombatEffectBuffersFromDescriptors 消费 Total War combat effect descriptor', () => {
    const buffers = buildMapV3CombatEffectBuffersFromDescriptors([
        {
            color: '#ffd166',
            combatEventType: 'shot_fired',
            effectKind: 'projectile',
            id: 'shot_1',
            pathPositions: new Float32Array([
                0, 0, 1,
                1, 0, 0,
            ]),
            pathStyle: 'solid',
            targetPosition: [1, 0, 0],
            territoryId: 'bravo',
        },
    ]);

    assert.equal(buffers.lineCount, 1);
    assert.equal(buffers.pointCount, 1);
    assert.deepEqual(buffers.effectTypeCounts, { projectile: 1 });
    assert.deepEqual(roundArray(buffers.linePositions), [
        0, 0, 0.072,
        1, 0, 0.072,
    ]);
    assert.deepEqual(roundArray(buffers.pointPositions), [
        1, 0, 0.082,
    ]);
});

test('updateMapV3DynamicBufferGeometry 复用 geometry 并通过 drawRange 控制可见顶点', () => {
    const buffer = createMapV3DynamicBufferGeometry(2);
    const geometry = buffer.geometry;
    const firstPositionAttribute = geometry.getAttribute('position');

    const firstUpdate = updateMapV3DynamicBufferGeometry(buffer, {
        colors: new Float32Array([
            1, 0, 0,
            0, 1, 0,
        ]),
        positions: new Float32Array([
            0, 0, 0,
            1, 1, 0,
        ]),
        vertexCount: 2,
    });

    assert.equal(firstUpdate.reallocated, false);
    assert.equal(buffer.geometry, geometry);
    assert.equal(buffer.geometry.drawRange.count, 2);
    assert.equal(buffer.geometry.getAttribute('position'), firstPositionAttribute);
    assert.deepEqual(roundArray(buffer.positionArray.slice(0, 6)), [0, 0, 0, 1, 1, 0]);

    const secondUpdate = updateMapV3DynamicBufferGeometry(buffer, {
        colors: new Float32Array([0, 0, 1]),
        positions: new Float32Array([2, 2, 0]),
        vertexCount: 1,
    });

    assert.equal(secondUpdate.reallocated, false);
    assert.equal(buffer.geometry, geometry);
    assert.equal(buffer.geometry.drawRange.count, 1);
    assert.deepEqual(roundArray(buffer.positionArray.slice(0, 3)), [2, 2, 0]);
});

test('updateMapV3DynamicBufferGeometry 仅在超出容量时扩容但保留 geometry 引用', () => {
    const buffer = createMapV3DynamicBufferGeometry(32);
    const geometry = buffer.geometry;
    const initialCapacity = buffer.vertexCapacity;
    const positions = new Float32Array((initialCapacity + 1) * 3);
    const colors = new Float32Array((initialCapacity + 1) * 3);
    positions.fill(0.5);
    colors.fill(1);

    const update = updateMapV3DynamicBufferGeometry(buffer, {
        colors,
        positions,
        vertexCount: initialCapacity + 1,
    });

    assert.equal(update.reallocated, true);
    assert.equal(buffer.geometry, geometry);
    assert.ok(buffer.vertexCapacity > initialCapacity);
    assert.equal(buffer.geometry.drawRange.count, initialCapacity + 1);
    assert.equal(buffer.geometry.getAttribute('position').count, buffer.vertexCapacity);
});

test('updateMapV3DynamicBufferGeometry 支持 glyph/animation 标量属性并在扩容后保留 attribute', () => {
    const buffer = createMapV3DynamicBufferGeometry(2, [
        'actionCode',
        'animPhase',
        'facingOctant',
        'glyphIndex',
        'hpRatio',
        'squadOffset',
        'stateCode',
        'walkIntensity',
    ]);
    const geometry = buffer.geometry;

    const firstUpdate = updateMapV3DynamicBufferGeometry(buffer, {
        colors: new Float32Array([
            1, 1, 1,
            0.5, 0.5, 0.5,
        ]),
        positions: new Float32Array([
            0, 0, 0,
            1, 1, 0,
        ]),
        scalars: {
            actionCode: new Float32Array([1, 2]),
            animPhase: new Float32Array([0.25, 0.75]),
            facingOctant: new Float32Array([0, 4]),
            glyphIndex: new Float32Array([5, 7]),
            hpRatio: new Float32Array([1, 0.35]),
            squadOffset: new Float32Array([0.33, 0.66]),
            stateCode: new Float32Array([0, 3]),
            walkIntensity: new Float32Array([0.12, 0.88]),
        },
        vertexCount: 2,
    });

    assert.equal(firstUpdate.reallocated, false);
    assert.equal(buffer.geometry, geometry);
    assert.deepEqual(Array.from(buffer.scalarArrays.actionCode.slice(0, 2)), [1, 2]);
    assert.deepEqual(roundArray(buffer.scalarArrays.animPhase.slice(0, 2)), [0.25, 0.75]);
    assert.deepEqual(Array.from(buffer.scalarArrays.facingOctant.slice(0, 2)), [0, 4]);
    assert.deepEqual(Array.from(buffer.scalarArrays.glyphIndex.slice(0, 2)), [5, 7]);
    assert.deepEqual(roundArray(buffer.scalarArrays.hpRatio.slice(0, 2)), [1, 0.35]);
    assert.deepEqual(roundArray(buffer.scalarArrays.squadOffset.slice(0, 2)), [0.33, 0.66]);
    assert.deepEqual(Array.from(buffer.scalarArrays.stateCode.slice(0, 2)), [0, 3]);
    assert.deepEqual(roundArray(buffer.scalarArrays.walkIntensity.slice(0, 2)), [0.12, 0.88]);

    const initialCapacity = buffer.vertexCapacity;
    const update = updateMapV3DynamicBufferGeometry(buffer, {
        colors: new Float32Array((initialCapacity + 1) * 3),
        positions: new Float32Array((initialCapacity + 1) * 3),
        scalars: {
            actionCode: new Float32Array(initialCapacity + 1).fill(2),
            animPhase: new Float32Array(initialCapacity + 1).fill(0.5),
            facingOctant: new Float32Array(initialCapacity + 1).fill(7),
            glyphIndex: new Float32Array(initialCapacity + 1).fill(2),
            hpRatio: new Float32Array(initialCapacity + 1).fill(0.75),
            squadOffset: new Float32Array(initialCapacity + 1).fill(0.42),
            stateCode: new Float32Array(initialCapacity + 1).fill(1),
            walkIntensity: new Float32Array(initialCapacity + 1).fill(1),
        },
        vertexCount: initialCapacity + 1,
    });

    assert.equal(update.reallocated, true);
    assert.equal(buffer.geometry, geometry);
    assert.equal(buffer.geometry.getAttribute('actionCode').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('animPhase').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('facingOctant').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('glyphIndex').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('hpRatio').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('squadOffset').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('stateCode').count, buffer.vertexCapacity);
    assert.equal(buffer.geometry.getAttribute('walkIntensity').count, buffer.vertexCapacity);
    assert.equal(buffer.scalarArrays.actionCode[0], 2);
    assert.equal(buffer.scalarArrays.facingOctant[initialCapacity], 7);
    assert.equal(buffer.scalarArrays.glyphIndex[0], 2);
    assert.equal(roundNumber(buffer.scalarArrays.squadOffset[initialCapacity]), 0.42);
    assert.equal(buffer.scalarArrays.stateCode[initialCapacity], 1);
    assert.equal(buffer.scalarArrays.walkIntensity[initialCapacity], 1);
});
