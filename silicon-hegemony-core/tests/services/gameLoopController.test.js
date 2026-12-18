import test from 'node:test';
import assert from 'node:assert/strict';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import { prepareAssaultAmmunitionShortageScenarioForTest } from '../../src/services/gameLoopTestScenarios.js';
import { buildStrategicStrikeDiagnosticCandidates } from '../../src/services/gameDiagnostics.js';
import { selectReadyAiFactionIds } from '../../src/services/aiScheduler.js';
import { isMapInteractionClockSuspended } from '../../src/services/mapInteractionClock.js';

test('GameLoopController 会选择全部 ready AI faction 进入调度', () => {
    const gameData = {
        factions: {
            faction_1: { id: 'faction_1', isHuman: true },
            faction_2: { id: 'faction_2', isHuman: false },
            faction_3: { id: 'faction_3', isHuman: false },
            faction_4: { id: 'faction_4', isHuman: false },
        },
        aiStates: {
            faction_1: { factionId: 'faction_1', status: 'ready' },
            faction_2: { factionId: 'faction_2', status: 'ready' },
            faction_3: { factionId: 'faction_3', status: 'thinking' },
            faction_4: { factionId: 'faction_4', status: 'ready' },
        },
    };

    assert.deepEqual(selectReadyAiFactionIds(gameData), ['faction_2', 'faction_4']);
});

test('GameLoopController 在地图交互旗标开启时暂停 simulation tick', () => {
    const previousWindow = globalThis.window;

    try {
        delete globalThis.window;
        assert.equal(isMapInteractionClockSuspended(), false);

        globalThis.window = {};
        assert.equal(isMapInteractionClockSuspended(), false);

        globalThis.window.__siliconHegemonyMapInteractionActive = true;
        assert.equal(isMapInteractionClockSuspended(), true);

        globalThis.window.__siliconHegemonyMapInteractionActive = false;
        assert.equal(isMapInteractionClockSuspended(), false);
    } finally {
        if (previousWindow === undefined) {
            delete globalThis.window;
        } else {
            globalThis.window = previousWindow;
        }
    }
});

test('GameLoopController 可准备 ASSAULT 源地弹药短缺测试场景', () => {
    installMockTerritoryCatalog();

    const result = prepareAssaultAmmunitionShortageScenarioForTest({
        factions: {
            faction_1: { id: 'faction_1', isHuman: true },
            faction_2: { id: 'faction_2', isHuman: false },
        },
        territories: {
            Alpha: {
                id: 'Alpha',
                latitude: 10,
                longitude: 20,
                name: 'Alpha',
                owner: 'faction_1',
            },
            Bravo: {
                id: 'Bravo',
                latitude: 10,
                longitude: 21,
                name: 'Bravo',
                owner: 'faction_2',
            },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    infantry_alpha: {
                        category: 'unit',
                        factionId: 'faction_1',
                        id: 'infantry_alpha',
                        missionId: null,
                        state: 'idle',
                        territoryId: 'Alpha',
                        type: 'infantry_squad',
                    },
                },
                byTerritoryId: {
                    Alpha: ['infantry_alpha'],
                },
            },
            settlements: {
                byId: {
                    settlement_alpha: {
                        factionId: 'faction_1',
                        id: 'settlement_alpha',
                        storage: { bullet_ammunition: 10 },
                        territoryId: 'Alpha',
                    },
                },
                byTerritoryId: {
                    Alpha: 'settlement_alpha',
                },
            },
        },
    }, {
        fromTerritoryId: 'Alpha',
        toTerritoryId: 'Bravo',
        severity: 0.9,
    });

    assert.equal(result.ok, true);
    assert.equal(result.fromTerritoryId, 'Alpha');
    assert.equal(result.toTerritoryId, 'Bravo');
    assert.equal(result.resourceType, 'bullet_ammunition');
    assert.equal(result.gameState.totalWarSandbox.settlements.byId.settlement_alpha.storage.bullet_ammunition, 0);
    assert.equal(result.gameState.totalWarSandbox.settlements.byId.settlement_alpha.resourceShortages.bullet_ammunition.severity, 0.9);
    assert.equal(result.gameState.totalWarSandbox.economy.bySettlementId.settlement_alpha.shortages.bullet_ammunition.severity, 0.9);
    assert.equal(result.gameState.gameStatus, 'realtime_running');
    assert.equal(result.gameState.realtime.lastEconomyTickMs, 60000);
});

test('GameLoopController 会暴露有防空阵地的战略打击诊断候选', () => {
    const candidates = buildStrategicStrikeDiagnosticCandidates({
        factions: {
            faction_1: { id: 'faction_1', isHuman: true },
            faction_2: { id: 'faction_2', isHuman: false },
        },
        territories: {
            Alpha: {
                id: 'Alpha',
                latitude: 10,
                longitude: 20,
                name: 'Alpha',
                owner: 'faction_1',
            },
            Charlie: {
                id: 'Charlie',
                latitude: 12,
                longitude: 24,
                name: 'Charlie',
                owner: 'faction_2',
            },
            Delta: {
                id: 'Delta',
                latitude: -60,
                longitude: -130,
                name: 'Delta',
                owner: 'faction_2',
            },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    launcher_alpha: {
                        id: 'launcher_alpha',
                        factionId: 'faction_1',
                        missionId: null,
                        state: 'idle',
                        territoryId: 'Alpha',
                        type: 'mobile_missile_launcher',
                    },
                    air_defense_charlie: {
                        id: 'air_defense_charlie',
                        factionId: 'faction_2',
                        hp: 850,
                        maxHp: 850,
                        state: 'idle',
                        territoryId: 'Charlie',
                        type: 'air_defense_site',
                    },
                    militia_charlie: {
                        category: 'unit',
                        factionId: 'faction_2',
                        hp: 80,
                        id: 'militia_charlie',
                        maxHp: 80,
                        state: 'idle',
                        territoryId: 'Charlie',
                        type: 'militia',
                    },
                    factory_delta: {
                        id: 'factory_delta',
                        factionId: 'faction_2',
                        state: 'idle',
                        territoryId: 'Delta',
                        type: 'military_factory',
                    },
                },
                byTerritoryId: {
                    Alpha: ['launcher_alpha'],
                    Charlie: ['air_defense_charlie', 'militia_charlie'],
                    Delta: ['factory_delta'],
                },
            },
            settlements: {
                byTerritoryId: {
                    Charlie: 'settlement_charlie',
                },
                byId: {
                    settlement_charlie: {
                        id: 'settlement_charlie',
                        territoryId: 'Charlie',
                        resourceShortages: {
                            power: { severity: 1, amount: 10 },
                        },
                    },
                },
            },
            economy: {
                bySettlementId: {},
            },
        },
    });

    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].toTerritoryId, 'Charlie');
    assert.deepEqual(candidates[0].launcherEntityIds, ['launcher_alpha']);
    assert.deepEqual(candidates[0].interceptorEntityIds, ['air_defense_charlie']);
    assert.equal(candidates[0].weaponType, 'cruise_missile');
    assert.equal(candidates[0].baseInterceptionChance, 0.28);
    assert.equal(candidates[0].estimatedInterceptionChance, 0.126);
    assert.equal(candidates[0].powerReadiness.modifier, 0.45);
    assert.equal(candidates[0].targetEntityPreview[0].entityId, 'air_defense_charlie');
    assert.equal(candidates[0].targetEntityPreview[0].estimatedDestroyed, false);
    assert.equal(candidates[0].targetEntityPreview[0].estimatedPinnedDestroyed, false);
    assert.equal(candidates[0].targetEntityPreview[1].entityId, 'militia_charlie');
    assert.equal(candidates[0].targetEntityPreview[1].estimatedDestroyed, true);
    assert.equal(candidates[0].targetEntityPreview[1].estimatedPinnedDestroyed, true);
    assert.equal(candidates[0].targetEntityPreview[1].estimatedDamage, 211);
    assert.equal(candidates[0].targetEntityPreview[1].estimatedPinnedDamage, 258);
    assert.ok(candidates[0].estimatedInterceptionChance > candidates[1].estimatedInterceptionChance);
});

test('GameLoopController 战略打击诊断候选会包含覆盖圈内跨地块防空', () => {
    const candidates = buildStrategicStrikeDiagnosticCandidates({
        factions: {
            faction_1: { id: 'faction_1', isHuman: true },
            faction_2: { id: 'faction_2', isHuman: false },
        },
        territories: {
            Alpha: {
                id: 'Alpha',
                latitude: 10,
                longitude: 20,
                name: 'Alpha',
                owner: 'faction_1',
            },
            Bravo: {
                id: 'Bravo',
                latitude: 10,
                longitude: 32,
                name: 'Bravo',
                owner: 'faction_2',
            },
            Charlie: {
                id: 'Charlie',
                latitude: 10,
                longitude: 20,
                name: 'Charlie',
                owner: 'faction_2',
            },
            Echo: {
                id: 'Echo',
                latitude: 10,
                longitude: 20,
                name: 'Echo',
                owner: 'faction_2',
            },
        },
        totalWarSandbox: {
            entities: {
                byId: {
                    launcher_alpha: {
                        id: 'launcher_alpha',
                        factionId: 'faction_1',
                        missionId: null,
                        state: 'idle',
                        territoryId: 'Alpha',
                        type: 'mobile_missile_launcher',
                    },
                    command_bravo: {
                        id: 'command_bravo',
                        factionId: 'faction_2',
                        state: 'idle',
                        territoryId: 'Bravo',
                        type: 'command_center',
                    },
                    air_defense_charlie: {
                        id: 'air_defense_charlie',
                        factionId: 'faction_2',
                        state: 'idle',
                        territoryId: 'Charlie',
                        type: 'air_defense_site',
                    },
                    radar_charlie: {
                        id: 'radar_charlie',
                        factionId: 'faction_2',
                        state: 'idle',
                        territoryId: 'Echo',
                        type: 'missile_silo',
                    },
                },
                byTerritoryId: {
                    Alpha: ['launcher_alpha'],
                    Bravo: ['command_bravo'],
                    Charlie: ['air_defense_charlie'],
                    Echo: ['radar_charlie'],
                },
            },
            settlements: {
                byTerritoryId: {
                    Echo: 'settlement_echo',
                },
                byId: {
                    settlement_echo: {
                        id: 'settlement_echo',
                        territoryId: 'Echo',
                        resourceShortages: {
                            power: { severity: 0.8, amount: 6 },
                        },
                    },
                },
            },
            economy: {
                bySettlementId: {},
            },
        },
    });

    const crossTerritoryCandidate = candidates.find((candidate) => candidate.toTerritoryId === 'Bravo');

    assert.ok(crossTerritoryCandidate);
    assert.deepEqual(crossTerritoryCandidate.interceptorEntityIds, ['air_defense_charlie']);
    assert.equal(crossTerritoryCandidate.interceptorCoverage[0].entityId, 'air_defense_charlie');
    assert.equal(crossTerritoryCandidate.interceptorCoverage[0].sameTerritory, false);
    assert.equal(crossTerritoryCandidate.interceptorCoverage[0].sourceTerritoryId, 'Charlie');
    assert.equal(crossTerritoryCandidate.interceptorCoverage[0].targetTerritoryId, 'Bravo');
    assert.equal(crossTerritoryCandidate.interceptorCoverage[0].detectionKind, 'radar_network');
    assert.deepEqual(crossTerritoryCandidate.interceptorCoverage[0].radarEntityIds, ['radar_charlie']);
    assert.deepEqual(crossTerritoryCandidate.radarDetection.radarEntityIds, ['radar_charlie']);
    assert.equal(crossTerritoryCandidate.powerReadiness.applies, false);
    assert.equal(crossTerritoryCandidate.radarPowerQuality.applies, true);
    assert.equal(crossTerritoryCandidate.radarPowerQuality.modifier, 0.64);
    assert.deepEqual(crossTerritoryCandidate.radarPowerQuality.sourceTerritoryIds, ['Echo']);
    assert.equal(crossTerritoryCandidate.estimatedInterceptionChance, 0.179);
    assert.ok(crossTerritoryCandidate.interceptorCoverage[0].distance <= crossTerritoryCandidate.interceptorCoverage[0].radius);
});
