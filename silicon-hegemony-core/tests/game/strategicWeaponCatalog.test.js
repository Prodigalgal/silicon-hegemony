import assert from 'node:assert/strict';
import test from 'node:test';
import {
    BUILDING_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import {
    STRATEGIC_WEAPON_TYPES,
    calculateStrategicInterceptionChance,
    getStrategicWeaponProfile,
    isStrategicInterceptorEntity,
    isStrategicLauncherEntity,
    selectStrategicWeaponProfileForEntity,
} from '../../src/game/strategicWeaponCatalog.js';
import {
    STRATEGIC_COVERAGE_RADII,
    STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE,
    consumeStrategicLauncherMissile,
    getStrategicLauncherStockpile,
    isStrategicLauncherReady,
    buildStrategicInterceptionPowerReadiness,
    buildStrategicRadarPowerQuality,
    resolveStrategicEntityCoverage,
    selectStrategicInterceptorCoverageEntries,
    selectStrategicInterceptorsForMission,
    selectStrategicRadarCoverageEntries,
    strategicMapPositionFromLonLat,
} from '../../src/game/strategicCoverage.js';

test('strategicWeaponCatalog 暴露导弹武器 profile 与兼容发射平台', () => {
    const cruiseMissile = getStrategicWeaponProfile(STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE);

    assert.equal(cruiseMissile.id, STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE);
    assert.equal(cruiseMissile.interceptable, true);
    assert.ok(cruiseMissile.damage > 0);
    assert.ok(cruiseMissile.requiresLauncherTypes.includes(VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER));
    assert.equal(isStrategicLauncherEntity({ type: BUILDING_ENTITY_TYPES.MISSILE_SILO }), true);
    assert.equal(isStrategicInterceptorEntity({ type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE }), true);
});

test('selectStrategicWeaponProfileForEntity 会拒绝不兼容的指定武器', () => {
    const mobileLauncher = { type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER };
    const silo = { type: BUILDING_ENTITY_TYPES.MISSILE_SILO };

    assert.equal(
        selectStrategicWeaponProfileForEntity(mobileLauncher, STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE).id,
        STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
    );
    assert.equal(
        selectStrategicWeaponProfileForEntity(mobileLauncher, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM),
        null,
    );
    assert.equal(
        selectStrategicWeaponProfileForEntity(silo, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM).id,
        STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM,
    );
});

test('calculateStrategicInterceptionChance 随防空层数提升并受武器规避影响', () => {
    const cruiseMissile = getStrategicWeaponProfile(STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE);
    const ballisticMissile = getStrategicWeaponProfile(STRATEGIC_WEAPON_TYPES.THEATER_BALLISTIC_MISSILE);

    assert.equal(calculateStrategicInterceptionChance(cruiseMissile, []), 0);
    assert.ok(calculateStrategicInterceptionChance(ballisticMissile, [{ id: 'sam_1' }]) > 0);
    assert.ok(
        calculateStrategicInterceptionChance(ballisticMissile, [{ id: 'sam_1' }, { id: 'sam_2' }])
        > calculateStrategicInterceptionChance(ballisticMissile, [{ id: 'sam_1' }]),
    );
});

test('strategicCoverage 暴露防空覆盖半径并可按目标中心选择跨地块 interceptor', () => {
    assert.equal(STRATEGIC_COVERAGE_RADII.airDefense, 0.31);
    assert.deepEqual(strategicMapPositionFromLonLat(180, 90), { x: 2, y: 1, z: 0 });
    assert.deepEqual(resolveStrategicEntityCoverage({
        id: 'sam_1',
        state: 'idle',
        type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    }), [{ kind: 'airDefense', radius: 0.31 }]);

    const interceptors = selectStrategicInterceptorsForMission({
        entities: {
            byId: {
                sam_1: {
                    id: 'sam_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
                radar_1: {
                    id: 'radar_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
                sam_far: {
                    id: 'sam_far',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Delta',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
            },
        },
    }, {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    }, {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
        Charlie: { id: 'Charlie', latitude: 10, longitude: 20 },
        Delta: { id: 'Delta', latitude: -70, longitude: -120 },
    });

    assert.deepEqual(interceptors.map((entity) => entity.id), ['sam_1']);
});

test('strategicCoverage 跨地块 interceptor 需要同阵营 radar 探测授权', () => {
    const territories = {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
        Charlie: { id: 'Charlie', latitude: 10, longitude: 20 },
    };
    const mission = {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    };
    const sandboxWithoutRadar = {
        entities: {
            byId: {
                sam_1: {
                    id: 'sam_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
            },
        },
    };
    const sandboxWithRadar = {
        entities: {
            byId: {
                ...sandboxWithoutRadar.entities.byId,
                radar_1: {
                    id: 'radar_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
                enemy_radar: {
                    id: 'enemy_radar',
                    factionId: 'faction_3',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
            },
        },
    };

    assert.deepEqual(
        selectStrategicInterceptorsForMission(sandboxWithoutRadar, mission, territories).map((entity) => entity.id),
        [],
    );

    const entries = selectStrategicInterceptorCoverageEntries(sandboxWithRadar, mission, territories);
    assert.deepEqual(entries.map((entry) => entry.entity.id), ['sam_1']);
    assert.equal(entries[0].detectionCoverage.detectionKind, 'radar_network');
    assert.deepEqual(entries[0].detectionCoverage.radarEntityIds, ['radar_1']);
});

test('strategicCoverage local fire-control 允许目标地块内防空自卫', () => {
    const entries = selectStrategicInterceptorCoverageEntries({
        entities: {
            byId: {
                sam_local: {
                    id: 'sam_local',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Bravo',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
            },
        },
    }, {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    }, {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
    });

    assert.deepEqual(entries.map((entry) => entry.entity.id), ['sam_local']);
    assert.equal(entries[0].detectionCoverage.detectionKind, 'local_fire_control');
    assert.deepEqual(entries[0].detectionCoverage.radarEntityIds, []);
});

test('strategicCoverage 会选择覆盖目标的敌方 radar tracks', () => {
    const radarEntries = selectStrategicRadarCoverageEntries({
        entities: {
            byId: {
                radar_1: {
                    id: 'radar_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
                radar_far: {
                    id: 'radar_far',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Delta',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
            },
        },
    }, {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    }, {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
        Charlie: { id: 'Charlie', latitude: 10, longitude: 20 },
        Delta: { id: 'Delta', latitude: -70, longitude: -120 },
    });

    assert.deepEqual(radarEntries.map((entry) => entry.entity.id), ['radar_1']);
});

test('strategicCoverage 雷达电力短缺会降低 radar quality 但不取消 radar_network 授权', () => {
    const territories = {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
        Charlie: { id: 'Charlie', latitude: 10, longitude: 20 },
    };
    const mission = {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    };
    const sandbox = {
        entities: {
            byId: {
                sam_1: {
                    id: 'sam_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
                radar_1: {
                    id: 'radar_1',
                    factionId: 'faction_2',
                    state: 'idle',
                    territoryId: 'Charlie',
                    type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
                },
            },
        },
        settlements: {
            byTerritoryId: { Charlie: 'settlement_charlie' },
            byId: {
                settlement_charlie: {
                    id: 'settlement_charlie',
                    territoryId: 'Charlie',
                    resourceShortages: {
                        power: { severity: 0.8, amount: 6 },
                    },
                },
            },
        },
        economy: {
            bySettlementId: {},
        },
    };

    const entries = selectStrategicInterceptorCoverageEntries(sandbox, mission, territories);
    const radarPowerQuality = buildStrategicRadarPowerQuality({ totalWarSandbox: sandbox }, entries);

    assert.deepEqual(entries.map((entry) => entry.entity.id), ['sam_1']);
    assert.equal(entries[0].detectionCoverage.detectionKind, 'radar_network');
    assert.deepEqual(entries[0].detectionCoverage.radarEntityIds, ['radar_1']);
    assert.equal(radarPowerQuality.applies, true);
    assert.equal(radarPowerQuality.modifier, 0.64);
    assert.equal(radarPowerQuality.severity, 0.8);
    assert.equal(radarPowerQuality.radarTrackCount, 1);
    assert.deepEqual(radarPowerQuality.sourceSettlementIds, ['settlement_charlie']);
    assert.deepEqual(radarPowerQuality.sourceTerritoryIds, ['Charlie']);
});

test('strategicCoverage 会过滤弹药耗尽或冷却中的 interceptor', () => {
    const interceptors = selectStrategicInterceptorsForMission({
        entities: {
            byId: {
                sam_ready: {
                    id: 'sam_ready',
                    factionId: 'faction_2',
                    metadata: { interceptorAmmo: 1, interceptorCooldownUntilMs: 900 },
                    state: 'idle',
                    territoryId: 'Bravo',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
                sam_empty: {
                    id: 'sam_empty',
                    factionId: 'faction_2',
                    metadata: { interceptorAmmo: 0 },
                    state: 'idle',
                    territoryId: 'Bravo',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
                sam_cooling: {
                    id: 'sam_cooling',
                    factionId: 'faction_2',
                    metadata: { interceptorAmmo: 4, interceptorCooldownUntilMs: 2000 },
                    state: 'idle',
                    territoryId: 'Bravo',
                    type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
                },
            },
        },
    }, {
        factionId: 'faction_1',
        targetTerritoryId: 'Bravo',
    }, {
        Bravo: { id: 'Bravo', latitude: 10, longitude: 32 },
    }, { nowMs: 1000 });

    assert.deepEqual(interceptors.map((entity) => entity.id), ['sam_ready']);
});

test('buildStrategicInterceptionPowerReadiness 会按防守方地块电力短缺降低拦截效率', () => {
    const entries = [{
        entity: {
            id: 'sam_ready',
            territoryId: 'Bravo',
        },
        sourceTerritoryId: 'Bravo',
    }];
    const state = {
        totalWarSandbox: {
            settlements: {
                byTerritoryId: { Bravo: 'settlement_bravo' },
                byId: {
                    settlement_bravo: {
                        id: 'settlement_bravo',
                        territoryId: 'Bravo',
                        resourceShortages: {
                            power: { severity: 0.8, amount: 6 },
                        },
                    },
                },
            },
            economy: {
                bySettlementId: {
                    settlement_bravo: {
                        shortages: {
                            power: { severity: 0.3, amount: 2 },
                        },
                    },
                },
            },
        },
    };

    const readiness = buildStrategicInterceptionPowerReadiness(state, entries);

    assert.equal(readiness.applies, true);
    assert.equal(readiness.modifier, 0.56);
    assert.equal(readiness.severity, 0.8);
    assert.equal(readiness.resourceType, 'power');
    assert.deepEqual(readiness.sourceSettlementIds, ['settlement_bravo']);
    assert.deepEqual(readiness.sourceTerritoryIds, ['Bravo']);
});

test('发射平台导弹库存：默认库存、扣减与耗尽', () => {
    const launcher = { id: 'silo_alpha', type: BUILDING_ENTITY_TYPES.MISSILE_SILO, metadata: {} };

    // 未初始化时应按默认库存处理，保证旧存档行为不变。
    assert.equal(getStrategicLauncherStockpile(launcher), STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE);
    assert.equal(isStrategicLauncherReady(launcher), true);

    // 逐枚消耗直到耗尽，之后的发射必须失败。
    for (let index = 0; index < STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE; index += 1) {
        assert.equal(consumeStrategicLauncherMissile(launcher), true);
    }

    assert.equal(getStrategicLauncherStockpile(launcher), 0);
    assert.equal(isStrategicLauncherReady(launcher), false);
    assert.equal(consumeStrategicLauncherMissile(launcher), false);
    assert.equal(getStrategicLauncherStockpile(launcher), 0);
});

test('发射平台导弹库存：显式库存值优先于默认值', () => {
    const launcher = { id: 'silo_bravo', type: BUILDING_ENTITY_TYPES.MISSILE_SILO, metadata: { missileStockpile: 7 } };

    assert.equal(getStrategicLauncherStockpile(launcher), 7);
    assert.equal(consumeStrategicLauncherMissile(launcher), true);
    assert.equal(getStrategicLauncherStockpile(launcher), 6);
});
