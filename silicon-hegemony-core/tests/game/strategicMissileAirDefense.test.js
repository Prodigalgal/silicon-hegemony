import test from 'node:test';
import assert from 'node:assert/strict';
import {
    advanceTotalWarSandboxMissions,
    createMissionFromCommandIntent,
    evaluateAreaAirDefenseCoverage,
} from '../../src/game/totalWarSandboxMissionSystem.js';
import { buildStrategicStrikeDiagnosticCandidates } from '../../src/services/gameDiagnostics.js';
import {
    DIPLOMACY_STATES,
    declareWar,
    proposeCeasefire,
} from '../../src/game/diplomacySystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import {
    STRATEGIC_WEAPON_TYPES,
    getStrategicWeaponProfile,
} from '../../src/game/strategicWeaponCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    COMMAND_INTENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    VEHICLE_ENTITY_TYPES,
    createSettlement,
    createWorldEntity,
    indexSettlements,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createAreaDefenseScenario() {
    installMockTerritoryCatalog({
        allTerritoryIds: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'],
        connectedTerritoryIds: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'],
        definitionsById: {
            Alpha: {
                id: 'Alpha',
                name: 'Alpha',
                regionName: 'Alpha',
                countryName: 'West',
                latitude: 20,
                longitude: 10,
                terrain: 'PLAINS',
                serverNodeLevel: 1,
                basePopulation: 1000000,
                moneyYield: 100,
            },
            Bravo: {
                id: 'Bravo',
                name: 'Bravo',
                regionName: 'Bravo',
                countryName: 'East',
                latitude: 20,
                longitude: 30,
                terrain: 'PLAINS',
                serverNodeLevel: 1,
                basePopulation: 1000000,
                moneyYield: 100,
            },
            Charlie: {
                id: 'Charlie',
                name: 'Charlie',
                regionName: 'Charlie',
                countryName: 'East',
                latitude: 22,
                longitude: 36,
                terrain: 'HILLS',
                serverNodeLevel: 1,
                basePopulation: 900000,
                moneyYield: 95,
            },
            Delta: {
                id: 'Delta',
                name: 'Delta',
                regionName: 'Delta',
                countryName: 'East',
                latitude: 18,
                longitude: 24,
                terrain: 'PLAINS',
                serverNodeLevel: 1,
                basePopulation: 950000,
                moneyYield: 95,
            },
            Echo: {
                id: 'Echo',
                name: 'Echo',
                regionName: 'Echo',
                countryName: 'FarEast',
                latitude: -45,
                longitude: 150,
                terrain: 'HILLS',
                serverNodeLevel: 1,
                basePopulation: 800000,
                moneyYield: 80,
            },
        },
        adjacencyById: {
            Alpha: ['Delta'],
            Bravo: ['Charlie', 'Delta'],
            Charlie: ['Bravo'],
            Delta: ['Alpha', 'Bravo'],
            Echo: [],
        },
    });
    const state = createInitialGameState([
        { name: 'Blue Alliance', isHuman: true },
        { name: 'Red Coalition', isHuman: false },
    ]);
    state.simulationTimeMs = 0;
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_2';
    state.territories.Delta.owner = 'faction_2';
    state.territories.Echo.owner = 'faction_2';
    state.totalWarSandbox.settlements = indexSettlements(
        Object.values(state.territories).map((territory) => createSettlement({
            id: `settlement:${territory.id}`,
            territoryId: territory.id,
            factionId: territory.owner,
            name: territory.name,
        })),
    );
    return state;
}

test('area-coverage air defense applies overlapping multi-territory bonus and excludes out-of-range sites', () => {
    const state = createAreaDefenseScenario();
    const cruise = getStrategicWeaponProfile(STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE);

    // 1. Single local site on Bravo: no overlapping bonus.
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'aa_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'aa_echo_far',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Echo',
        }),
    ]);
    const singleEval = evaluateAreaAirDefenseCoverage(state, 'Bravo', 'faction_1', cruise, { nowMs: 0 });
    assert.deepEqual(singleEval.interceptorEntityIds, ['aa_bravo']);
    assert.equal(singleEval.overlappingBonus, 0);
    assert.equal(singleEval.areaAirDefense.overlappingCoverage, false);
    assert.equal(singleEval.areaAirDefense.multiTerritoryUmbrella, false);
    assert.equal(singleEval.estimatedInterceptionChance, 0.28);

    // 2. Add overlapping cross-territory site on Charlie + radar on Delta -> multi-territory umbrella bonus!
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'aa_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'aa_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
        }),
        createWorldEntity({
            id: 'radar_delta',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Delta',
        }),
        createWorldEntity({
            id: 'aa_echo_far',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Echo',
        }),
    ]);
    const overlapEval = evaluateAreaAirDefenseCoverage(state, 'Bravo', 'faction_1', cruise, { nowMs: 0 });
    assert.deepEqual(overlapEval.interceptorEntityIds, ['aa_bravo', 'aa_charlie']);
    assert.equal(overlapEval.areaAirDefense.overlappingCoverage, true);
    assert.equal(overlapEval.areaAirDefense.multiTerritoryUmbrella, true);
    assert.equal(overlapEval.areaAirDefense.localSiteCount, 1);
    assert.equal(overlapEval.areaAirDefense.crossTerritorySiteCount, 1);
    assert.equal(overlapEval.overlappingBonus, 0.09);
    assert.ok(overlapEval.estimatedInterceptionChance > overlapEval.baseInterceptionChance);
    assert.equal(overlapEval.estimatedInterceptionChance, 0.69);
});

test('settlement power, compute, and radar shortages cleanly degrade area-coverage air defense in mission execution', () => {
    const state = createAreaDefenseScenario();
    const bravoSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Bravo;
    const charlieSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Charlie;
    const deltaSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Delta;

    state.totalWarSandbox.settlements.byId[bravoSettlementId].resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 0.6, amount: 6 },
    };
    state.totalWarSandbox.settlements.byId[charlieSettlementId].resourceShortages = {
        [RESOURCE_TYPES.COMPUTE]: { severity: 0.8, amount: 8 },
    };
    state.totalWarSandbox.settlements.byId[deltaSettlementId].resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 0.5, amount: 5 },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 2 },
        }),
        createWorldEntity({
            id: 'command_bravo',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 1200,
        }),
        createWorldEntity({
            id: 'aa_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'aa_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
        }),
        createWorldEntity({
            id: 'radar_delta',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Delta',
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        interceptionPolicy: 'force_intercept',
        durationMs: 2000,
    }, { nowMs: 0 });
    assert.equal(result.ok, true);

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completed = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((ev) => ev.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);
    const report = completed.metadata.battleReport;

    assert.equal(completed.status, MISSION_STATUSES.COMPLETED);
    assert.equal(report.intercepted, true);
    assert.equal(report.powerReadiness.applies, true);
    assert.equal(report.powerReadiness.modifier, 0.67);
    assert.equal(report.computeReadiness.applies, true);
    assert.equal(report.computeReadiness.modifier, 0.64);
    assert.deepEqual(report.computeReadiness.sourceTerritoryIds, ['Charlie']);
    assert.equal(report.radarPowerQuality.applies, true);
    assert.equal(report.radarPowerQuality.modifier, 0.775);
    assert.equal(report.areaAirDefense.degraded, true);
    assert.equal(report.areaAirDefense.overlappingCoverage, true);
    assert.equal(report.areaAirDefense.overlappingBonus, 0.09);
    assert.ok(interceptEvent.interceptChance < 0.69, 'power+compute+radar shortages must degrade intercept probability');
    assert.equal(interceptEvent.computeReadiness.modifier, 0.64);
});

test('buildStrategicStrikeDiagnosticCandidates exposes launcher availability, stockpile readiness, intercept probability, and escalation risk', () => {
    const state = createAreaDefenseScenario();
    state.territories.Bravo.is_capital = true;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_ready',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 3 },
        }),
        createWorldEntity({
            id: 'launcher_empty',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 0 },
        }),
        createWorldEntity({
            id: 'launcher_busy',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            state: ENTITY_STATES.ASSIGNED,
            missionId: 'mission_busy',
            metadata: { missileStockpile: 2 },
        }),
        createWorldEntity({
            id: 'aa_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'aa_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
        }),
        createWorldEntity({
            id: 'enemy_silo_delta',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Delta',
            metadata: { missileStockpile: 2 },
        }),
    ]);

    // 1. Peace against enemy capital with retaliatory silos -> high/extreme escalation risk & illegal.
    const peaceCandidates = buildStrategicStrikeDiagnosticCandidates(state);
    const bravoPeace = peaceCandidates.find((c) => c.toTerritoryId === 'Bravo');
    assert.ok(bravoPeace);
    assert.equal(bravoPeace.launcherAvailability.totalLaunchers, 3);
    assert.equal(bravoPeace.launcherAvailability.idleLaunchers, 2);
    assert.equal(bravoPeace.launcherAvailability.readyLaunchers, 1);
    assert.equal(bravoPeace.launcherAvailability.depletedLaunchers, 1);
    assert.equal(bravoPeace.launcherAvailability.busyLaunchers, 1);
    assert.equal(bravoPeace.launcherAvailability.available, true);
    assert.equal(bravoPeace.launcherAvailability.status, 'ready');
    assert.equal(bravoPeace.weaponStockpileReadiness.totalMissiles, 3);
    assert.equal(bravoPeace.weaponStockpileReadiness.readyLauncherCount, 1);
    assert.equal(bravoPeace.weaponStockpileReadiness.ready, true);
    assert.equal(bravoPeace.estimatedInterceptProbability, bravoPeace.estimatedInterceptionChance);
    assert.equal(bravoPeace.estimatedInterceptProbability, 0.69);
    assert.equal(bravoPeace.estimatedPenetrationProbability, 0.31);
    assert.equal(bravoPeace.areaAirDefense.overlappingCoverage, true);
    assert.equal(bravoPeace.escalationRisk.legal, false);
    assert.equal(bravoPeace.escalationRisk.triggersWar, true);
    assert.equal(bravoPeace.escalationRisk.retaliationRisk, 'high');
    assert.ok(['high', 'extreme'].includes(bravoPeace.escalationRisk.level));

    // 2. Formal war -> legal active_war authorization & triggersWar=false.
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 1000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    const warCandidates = buildStrategicStrikeDiagnosticCandidates(state);
    const deltaWar = warCandidates.find((c) => c.toTerritoryId === 'Delta');
    assert.equal(deltaWar.escalationRisk.legal, true);
    assert.equal(deltaWar.escalationRisk.authorization, 'active_war');
    assert.equal(deltaWar.escalationRisk.triggersWar, false);

    // 3. Ceasefire -> violatesCeasefire=true & extreme escalation risk.
    const ceasefire = proposeCeasefire(state, 'faction_1', 'faction_2', { nowMs: 2000 });
    state.totalWarSandbox.diplomacy.relations[ceasefire.relationKey] = ceasefire.relation;
    const ceasefireCandidates = buildStrategicStrikeDiagnosticCandidates(state);
    const bravoCeasefire = ceasefireCandidates.find((c) => c.toTerritoryId === 'Bravo');
    assert.equal(bravoCeasefire.escalationRisk.legal, false);
    assert.equal(bravoCeasefire.escalationRisk.violatesCeasefire, true);
    assert.equal(bravoCeasefire.escalationRisk.diplomaticState, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(bravoCeasefire.escalationRisk.level, 'extreme');
});
