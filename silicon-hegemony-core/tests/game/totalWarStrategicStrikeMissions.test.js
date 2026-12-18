import test from 'node:test';
import { createMissionState, syncSettlementFaction } from './missionTestFixtures.js';
import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    COMMAND_INTENT_TYPES,
    createWorldEntity,
    ENTITY_STATES,
    indexWorldEntities,
    MISSION_STATUSES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import { advanceTotalWarSandboxMissions, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { STRATEGIC_WEAPON_TYPES } from '../../src/game/strategicWeaponCatalog.js';
import assert from 'node:assert/strict';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';

test('STRATEGIC_STRIKE Mission 会用导弹实体跨非相邻地块打击目标', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    assert.equal(result.ok, true);
    assert.equal(result.mission.type, MISSION_TYPES.STRATEGIC_STRIKE);
    assert.deepEqual(result.mission.assignedEntityIds, ['launcher_alpha']);

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(state.totalWarSandbox.entities.byId.launcher_alpha.state, ENTITY_STATES.IDLE);
    assert.equal(state.totalWarSandbox.entities.byId.command_charlie.hp, 964);
    assert.equal(completedMission.metadata.battleReport.strategicStrike, true);
    assert.equal(completedMission.metadata.battleReport.weaponType, STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE);
    assert.equal(completedMission.metadata.battleReport.damageDealt, 236);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_LAUNCHED));
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT));
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.BUILDING_DAMAGED));
});

test('STRATEGIC_STRIKE Mission 会优先打击玩家指定目标实体', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 850,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'militia_charlie',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 80,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        targetEntityId: 'militia_charlie',
        interceptionPolicy: 'force_impact',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    assert.equal(result.ok, true);
    assert.equal(result.mission.metadata.targetEntityId, 'militia_charlie');

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const destroyedEvent = state.totalWarSandbox.combatEvents.recent.find((event) => (
        event.type === COMBAT_EVENT_TYPES.ENTITY_DESTROYED
    ));

    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.battleReport.intercepted, false);
    assert.deepEqual(completedMission.metadata.battleReport.destroyedEntityIds, ['militia_charlie']);
    assert.equal(state.totalWarSandbox.entities.byId.militia_charlie.state, ENTITY_STATES.DEAD);
    assert.equal(state.totalWarSandbox.entities.byId.air_defense_charlie.state, ENTITY_STATES.IDLE);
    assert.equal(destroyedEvent.targetEntityId, 'militia_charlie');
});

test('STRATEGIC_STRIKE Mission 可被目标防空阵地拦截并记录 interceptor entity', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);

    assert.equal(result.ok, true);
    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.battleReport.strategicStrike, true);
    assert.equal(completedMission.metadata.battleReport.intercepted, true);
    assert.deepEqual(completedMission.metadata.battleReport.interceptorEntityIds, ['air_defense_charlie']);
    assert.ok(interceptEvent);
    assert.deepEqual(interceptEvent.interceptorEntityIds, ['air_defense_charlie']);
    assert.equal(interceptEvent.roll, 0);
    assert.ok(interceptEvent.interceptChance > 0);
    assert.equal(state.totalWarSandbox.entities.byId.command_charlie.hp, 1200);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT), false);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.BUILDING_DAMAGED), false);
});

test('STRATEGIC_STRIKE Mission 可被目标外防空覆盖圈拦截', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Delta.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_bravo',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
        createWorldEntity({
            id: 'command_alpha',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Alpha',
            hp: 1200,
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_delta',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Delta',
            hp: 600,
            position: { longitude: state.territories.Delta.longitude, latitude: state.territories.Delta.latitude },
        }),
        createWorldEntity({
            id: 'radar_delta',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Delta',
            hp: 900,
            position: { longitude: state.territories.Delta.longitude, latitude: state.territories.Delta.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);

    assert.equal(result.ok, true);
    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.battleReport.intercepted, true);
    assert.deepEqual(completedMission.metadata.battleReport.interceptorEntityIds, ['air_defense_delta']);
    assert.deepEqual(completedMission.metadata.battleReport.radarDetection.radarEntityIds, ['radar_delta']);
    assert.equal(completedMission.metadata.battleReport.radarDetection.detectionKinds.includes('radar_network'), true);
    assert.deepEqual(interceptEvent.interceptorEntityIds, ['air_defense_delta']);
    assert.deepEqual(interceptEvent.radarDetection.radarEntityIds, ['radar_delta']);
    assert.equal(interceptEvent.territoryId, 'Alpha');
    assert.equal(state.totalWarSandbox.entities.byId.command_alpha.hp, 1200);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT), false);
});

test('STRATEGIC_STRIKE Mission 跨地块防空缺少 radar 授权时不会拦截', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Delta.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_bravo',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
        createWorldEntity({
            id: 'command_alpha',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Alpha',
            hp: 1200,
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_delta',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Delta',
            hp: 600,
            position: { longitude: state.territories.Delta.longitude, latitude: state.territories.Delta.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.battleReport.intercepted, false);
    assert.deepEqual(completedMission.metadata.battleReport.interceptorEntityIds, []);
    assert.equal(completedMission.metadata.battleReport.radarDetection.detected, false);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED), false);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT), true);
});

test('STRATEGIC_STRIKE Mission 拦截会消耗防空弹药并写入冷却与饱和报告', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
            metadata: { interceptorAmmo: 2 },
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        interceptionPolicy: 'force_intercept',
        salvoSize: 3,
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptor = state.totalWarSandbox.entities.byId.air_defense_charlie;
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);

    assert.equal(result.ok, true);
    assert.equal(completedMission.metadata.battleReport.intercepted, true);
    assert.equal(completedMission.metadata.battleReport.interceptorAmmoSpent, 1);
    assert.equal(completedMission.metadata.battleReport.radarDetection.detectionKinds.includes('local_fire_control'), true);
    assert.deepEqual(completedMission.metadata.battleReport.interceptSaturation, {
        incomingMissiles: 3,
        modifier: 0.6333333333333333,
        readyInterceptors: 1,
        saturated: true,
    });
    assert.equal(interceptor.metadata.interceptorAmmo, 1);
    assert.equal(interceptor.metadata.interceptorCooldownUntilMs, 7000);
    assert.equal(interceptor.metadata.lastInterceptMissionId, result.mission.id);
    assert.equal(interceptEvent.interceptorAmmoSpent, 1);
    assert.deepEqual(interceptEvent.interceptSaturation, completedMission.metadata.battleReport.interceptSaturation);
});

test('STRATEGIC_STRIKE Mission 会因防守方电力短缺降低拦截概率', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    const defenderSettlement = syncSettlementFaction(state, 'Charlie');
    defenderSettlement.resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[defenderSettlement.id] = {
        settlementId: defenderSettlement.id,
        territoryId: 'Charlie',
        shortages: {
            [RESOURCE_TYPES.POWER]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
            metadata: { interceptorAmmo: 2 },
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);

    assert.equal(result.ok, true);
    assert.equal(completedMission.metadata.battleReport.intercepted, true);
    assert.equal(completedMission.metadata.battleReport.powerReadiness.applies, true);
    assert.equal(completedMission.metadata.battleReport.powerReadiness.modifier, 0.45);
    assert.equal(completedMission.metadata.battleReport.powerReadiness.severity, 1);
    assert.deepEqual(completedMission.metadata.battleReport.powerReadiness.sourceSettlementIds, [defenderSettlement.id]);
    assert.deepEqual(completedMission.metadata.battleReport.powerReadiness.sourceTerritoryIds, ['Charlie']);
    assert.equal(interceptEvent.powerReadiness.modifier, 0.45);
    assert.equal(interceptEvent.interceptChance, 0.126);
});

test('STRATEGIC_STRIKE Mission 会因雷达地块电力短缺降低跨地块预警质量', () => {
    installMockTerritoryCatalog({
        allTerritoryIds: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'],
        connectedTerritoryIds: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'],
        definitionsById: {
            ...installMockTerritoryCatalog().definitionsById,
            Echo: {
                id: 'Echo',
                name: 'Echo',
                regionName: 'Echo',
                countryName: 'Country Four',
                latitude: 55,
                longitude: -5,
                terrain: 'HILLS',
                serverNodeLevel: 1,
                basePopulation: 900000,
                moneyYield: 95,
            },
        },
        adjacencyById: {
            Alpha: ['Bravo'],
            Bravo: ['Alpha', 'Charlie'],
            Charlie: ['Bravo'],
            Delta: [],
            Echo: [],
        },
    });
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);
    state.simulationTimeMs = 0;
    state.territories.Alpha.owner = 'faction_2';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Delta.owner = 'faction_2';
    state.territories.Echo.owner = 'faction_2';
    const radarSettlement = {
        id: 'settlement_echo',
        factionId: 'faction_2',
        territoryId: 'Echo',
        storage: { [RESOURCE_TYPES.POWER]: 0 },
    };
    state.totalWarSandbox.settlements.byId[radarSettlement.id] = radarSettlement;
    state.totalWarSandbox.settlements.byTerritoryId.Echo = radarSettlement.id;
    state.totalWarSandbox.settlements.byFactionId.faction_2 = [
        ...(state.totalWarSandbox.settlements.byFactionId.faction_2 || []),
        radarSettlement.id,
    ];
    radarSettlement.resourceShortages = {
        [RESOURCE_TYPES.POWER]: { severity: 0.8, amount: 6 },
    };
    state.totalWarSandbox.economy.bySettlementId[radarSettlement.id] = {
        settlementId: radarSettlement.id,
        territoryId: 'Echo',
        shortages: {
            [RESOURCE_TYPES.POWER]: { severity: 0.8, amount: 6 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_bravo',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
        createWorldEntity({
            id: 'command_alpha',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Alpha',
            hp: 1200,
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_delta',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Delta',
            hp: 600,
            position: { longitude: state.territories.Delta.longitude, latitude: state.territories.Delta.latitude },
        }),
        createWorldEntity({
            id: 'radar_delta',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Echo',
            hp: 900,
            position: { longitude: state.territories.Echo.longitude, latitude: state.territories.Echo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptEvent = state.totalWarSandbox.combatEvents.recent.find((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED);

    assert.equal(result.ok, true);
    assert.equal(completedMission.metadata.battleReport.intercepted, true);
    assert.deepEqual(completedMission.metadata.battleReport.radarDetection.radarEntityIds, ['radar_delta']);
    assert.equal(completedMission.metadata.battleReport.radarDetection.detectionKinds.includes('radar_network'), true);
    assert.equal(completedMission.metadata.battleReport.radarPowerQuality.applies, true);
    assert.equal(completedMission.metadata.battleReport.radarPowerQuality.modifier, 0.64);
    assert.equal(completedMission.metadata.battleReport.radarPowerQuality.severity, 0.8);
    assert.deepEqual(completedMission.metadata.battleReport.radarPowerQuality.sourceSettlementIds, [radarSettlement.id]);
    assert.deepEqual(completedMission.metadata.battleReport.radarPowerQuality.sourceTerritoryIds, ['Echo']);
    assert.equal(interceptEvent.radarPowerQuality.modifier, 0.64);
    assert.equal(interceptEvent.interceptChance, 0.179);
});

test('STRATEGIC_STRIKE Mission 防空尝试失败时也会消耗弹药并进入冷却', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_charlie',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
            metadata: { interceptorAmmo: 1 },
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        interceptionPolicy: 'force_impact',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const interceptor = state.totalWarSandbox.entities.byId.air_defense_charlie;

    assert.equal(result.ok, true);
    assert.equal(completedMission.metadata.battleReport.intercepted, false);
    assert.deepEqual(completedMission.metadata.battleReport.interceptorEntityIds, ['air_defense_charlie']);
    assert.equal(completedMission.metadata.battleReport.interceptorAmmoSpent, 1);
    assert.equal(interceptor.metadata.interceptorAmmo, 0);
    assert.equal(interceptor.metadata.interceptorCooldownUntilMs, 7000);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED), false);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT), true);
});

test('STRATEGIC_STRIKE Mission 超出防空覆盖半径时 force_intercept 不会凭空拦截', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.territories.Delta.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_alpha',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1200,
            position: { longitude: state.territories.Charlie.longitude, latitude: state.territories.Charlie.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_delta',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Delta',
            hp: 600,
            position: { longitude: state.territories.Delta.longitude, latitude: state.territories.Delta.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        interceptionPolicy: 'force_intercept',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const completedMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.battleReport.intercepted, false);
    assert.deepEqual(completedMission.metadata.battleReport.interceptorEntityIds, []);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED), false);
    assert.equal(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT), true);
    assert.ok(state.totalWarSandbox.entities.byId.command_charlie.hp < 1200);
});
