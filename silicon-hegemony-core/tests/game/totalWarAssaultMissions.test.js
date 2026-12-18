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
import assert from 'node:assert/strict';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

test('ASSAULT Mission 会在接战前按 mission progress 更新 assigned entity position', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
                localX: 0.35,
                localY: 0.65,
            },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 5000;
    advanceTotalWarSandboxMissions(state, 4000, { nowMs: 5000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const attacker = state.totalWarSandbox.entities.byId.infantry_alpha;

    assert.equal(result.ok, true);
    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.progress, 0.4);
    assert.equal(attacker.state, ENTITY_STATES.MOVING);
    assert.equal(attacker.missionId, result.mission.id);
    assert.equal(attacker.territoryId, 'Alpha');
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Alpha.includes('infantry_alpha'), true);
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Bravo.includes('infantry_alpha'), false);
    assert.equal(
        attacker.position.longitude,
        state.territories.Alpha.longitude + ((state.territories.Bravo.longitude - state.territories.Alpha.longitude) * 0.4),
    );
    assert.equal(
        attacker.position.latitude,
        state.territories.Alpha.latitude + ((state.territories.Bravo.latitude - state.territories.Alpha.latitude) * 0.4),
    );
    assert.equal(attacker.position.localX, 0.35);
    assert.equal(attacker.position.localY, 0.65);
});

test('ASSAULT Mission 会由实体交战并在守军清空时占领目标地块', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'defender_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 60,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 2000,
    }, { nowMs: 0 });

    assert.equal(result.ok, true);
    assert.equal(result.mission.type, MISSION_TYPES.ASSAULT_TERRITORY);
    assert.deepEqual(result.mission.assignedEntityIds, ['tank_alpha']);

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].status, MISSION_STATUSES.COMPLETED);
    assert.equal(state.totalWarSandbox.entities.byId.tank_alpha.territoryId, 'Bravo');
    assert.equal(state.totalWarSandbox.entities.byId.tank_alpha.state, ENTITY_STATES.IDLE);
    assert.equal(state.totalWarSandbox.entities.byId.defender_bravo.state, ENTITY_STATES.DEAD);
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Bravo.includes('defender_bravo'), false);
    assert.equal(state.territories.Bravo.owner, 'faction_1');
    assert.equal(state.totalWarSandbox.occupation.byTerritoryId.Bravo.controllerFactionId, 'faction_1');
    assert.equal(state.totalWarSandbox.occupation.byTerritoryId.Bravo.progressByFactionId.faction_1, 1);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.ENTITY_DESTROYED));
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.OCCUPATION_CHANGED));
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].metadata.battleReport.captured, true);
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].metadata.battleReport.destroyedEntityIds.includes('defender_bravo'), true);
});

test('ASSAULT Mission 会在运行期持续交火并记录 battle report', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 40);
    assert.equal(state.totalWarSandbox.entities.byId.infantry_alpha.hp, 76);
    assert.equal(runningMission.metadata.battleReport.shotsFired, 2);
    assert.equal(runningMission.metadata.battleReport.hits, 2);
    assert.equal(runningMission.metadata.battleReport.misses, 0);
    assert.equal(runningMission.metadata.battleReport.outOfRangeShots, 0);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 40);
    assert.equal(runningMission.metadata.battleReport.damageTaken, 24);
    assert.equal(runningMission.metadata.battleReport.maxRange, 0.34);
    assert.equal(runningMission.metadata.battleReport.minDistance, 0);
    assert.ok(runningMission.metadata.battleReport.combatEventIds.length >= 2);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.SHOT_FIRED));
});

test('ASSAULT Mission 会因源地弹药短缺降低攻击方伤害', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    sourceSettlement.resourceShortages = {
        [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const hitEvent = state.totalWarSandbox.combatEvents.recent.find((event) => (
        event.type === COMBAT_EVENT_TYPES.HIT
        && event.factionId === 'faction_1'
    ));

    assert.equal(result.ok, true);
    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 17);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 63);
    assert.equal(runningMission.metadata.battleReport.ammunitionReadiness.applies, true);
    assert.equal(runningMission.metadata.battleReport.ammunitionReadiness.damageModifier, 0.45);
    assert.equal(runningMission.metadata.battleReport.ammunitionReadiness.severity, 1);
    assert.deepEqual(runningMission.metadata.battleReport.ammunitionReadiness.sourceSettlementIds, [sourceSettlement.id]);
    assert.deepEqual(runningMission.metadata.battleReport.ammunitionReadiness.sourceTerritoryIds, ['Alpha']);
    assert.equal(hitEvent.damage, 17);
    assert.equal(hitEvent.ammunitionReadiness.damageModifier, 0.45);
});

test('ASSAULT Mission 不会用目标地弹药短缺降低攻击方伤害', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const targetSettlement = syncSettlementFaction(state, 'Bravo');
    targetSettlement.resourceShortages = {
        [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[targetSettlement.id] = {
        settlementId: targetSettlement.id,
        territoryId: 'Bravo',
        shortages: {
            [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 40);
    assert.equal(runningMission.metadata.battleReport.ammunitionReadiness.applies, false);
    assert.equal(runningMission.metadata.battleReport.ammunitionReadiness.damageModifier, 1);
    assert.deepEqual(runningMission.metadata.battleReport.ammunitionReadiness.sourceTerritoryIds, []);
});

test('ASSAULT Mission 会因源地燃料短缺降低装甲载具出勤火力', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    sourceSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 180,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const hitEvent = state.totalWarSandbox.combatEvents.recent.find((event) => (
        event.type === COMBAT_EVENT_TYPES.HIT
        && event.factionId === 'faction_1'
    ));

    assert.equal(result.ok, true);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 64);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 16);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.applies, true);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.damageModifier, 0.5);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.sortieModifier, 0.5);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.effect, 'attacker_vehicle_combat_effectiveness');
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.severity, 1);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.vehicleEntityIds, ['tank_alpha']);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.armoredEntityIds, ['tank_alpha']);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.sourceSettlementIds, [sourceSettlement.id]);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.sourceTerritoryIds, ['Alpha']);
    assert.equal(hitEvent.damage, 64);
    assert.equal(hitEvent.fuelReadiness.damageModifier, 0.5);
});

test('ASSAULT Mission 源地燃料短缺不会降低纯步兵火力', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    sourceSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 40);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 40);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.applies, false);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.damageModifier, 1);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.sortieModifier, 1);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.vehicleEntityIds, []);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.sourceTerritoryIds, ['Alpha']);
});

test('ASSAULT Mission 不会用目标地燃料短缺降低攻击方装甲火力', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const targetSettlement = syncSettlementFaction(state, 'Bravo');
    targetSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[targetSettlement.id] = {
        settlementId: targetSettlement.id,
        territoryId: 'Bravo',
        shortages: {
            [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 180,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 130);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.state, ENTITY_STATES.DEAD);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.applies, false);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.damageModifier, 1);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.vehicleEntityIds, ['tank_alpha']);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.sourceTerritoryIds, []);
});

test('ASSAULT Mission 源地低燃料短缺不会触发装甲出勤惩罚', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    sourceSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 0.1, amount: 2 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            [RESOURCE_TYPES.FUEL]: { severity: 0.1, amount: 2 },
        },
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 180,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 130);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.applies, false);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.severity, 0.1);
    assert.equal(runningMission.metadata.battleReport.fuelReadiness.damageModifier, 1);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.vehicleEntityIds, ['tank_alpha']);
    assert.deepEqual(runningMission.metadata.battleReport.fuelReadiness.sourceTerritoryIds, ['Alpha']);
});

test('ASSAULT Mission 会按 fireRate 冷却节流连续交火', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });
    state.simulationTimeMs = 8000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 8000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.metadata.battleReport.shotsFired, 2);
    assert.equal(runningMission.metadata.battleReport.cooldownSkips, 1);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 40);
});

test('ASSAULT Mission 会记录射程外射击且不造成伤害', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
                localX: 0,
                localY: 0,
            },
        }),
        createWorldEntity({
            id: 'far_militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: {
                longitude: state.territories.Bravo.longitude,
                latitude: state.territories.Bravo.latitude,
                localX: 1,
                localY: 1,
            },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.metadata.battleReport.shotsFired, 2);
    assert.equal(runningMission.metadata.battleReport.hits, 0);
    assert.equal(runningMission.metadata.battleReport.outOfRangeShots, 2);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 0);
    assert.equal(runningMission.metadata.battleReport.damageTaken, 0);
    assert.equal(state.totalWarSandbox.entities.byId.far_militia_bravo.hp, 80);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.OUT_OF_RANGE));
});

test('ASSAULT Mission 会按 accuracy 记录未命中', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 80,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.metadata.battleReport.shotsFired, 2);
    assert.equal(runningMission.metadata.battleReport.hits, 0);
    assert.equal(runningMission.metadata.battleReport.misses, 2);
    assert.equal(runningMission.metadata.battleReport.damageDealt, 0);
    assert.equal(state.totalWarSandbox.entities.byId.militia_bravo.hp, 80);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISS));
});

test('ASSAULT Mission 会在攻击方战损过高时撤退并保持目标归属', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'militia_alpha',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'fort_bravo',
            type: BUILDING_ENTITY_TYPES.FORTIFICATION,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 1400,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 10000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 7000;
    advanceTotalWarSandboxMissions(state, 6000, { nowMs: 7000 });

    const failedMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const retreatedEntity = state.totalWarSandbox.entities.byId.militia_alpha;

    assert.equal(result.ok, true);
    assert.equal(failedMission.status, MISSION_STATUSES.FAILED);
    assert.match(failedMission.failureReason, /health fell/);
    assert.equal(failedMission.metadata.battleReport.retreated, true);
    assert.equal(failedMission.metadata.battleReport.captured, false);
    assert.equal(failedMission.metadata.battleReport.retreatedEntityIds.includes('militia_alpha'), true);
    assert.equal(retreatedEntity.territoryId, 'Alpha');
    assert.equal(retreatedEntity.state, ENTITY_STATES.IDLE);
    assert.equal(retreatedEntity.missionId, null);
    assert.equal(state.territories.Bravo.owner, 'faction_2');
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Alpha.includes('militia_alpha'), true);
    assert.equal(state.totalWarSandbox.entities.byTerritoryId.Bravo.includes('militia_alpha'), false);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.RETREAT));
    assert.ok(state.totalWarSandbox.missionEvents.recent.some((event) => event.type === 'mission_failed'));
});

test('ASSAULT Mission 遇到存活守军时只推进争夺占领状态', () => {
    const state = createMissionState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'fort_bravo',
            type: BUILDING_ENTITY_TYPES.FORTIFICATION,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 1400,
            position: { longitude: state.territories.Bravo.longitude, latitude: state.territories.Bravo.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    assert.equal(result.ok, true);
    assert.equal(state.territories.Bravo.owner, 'faction_2');
    assert.equal(state.totalWarSandbox.entities.byId.fort_bravo.state, ENTITY_STATES.IDLE);
    assert.equal(state.totalWarSandbox.entities.byId.fort_bravo.hp, 1400 - 1);
    assert.equal(state.totalWarSandbox.occupation.byTerritoryId.Bravo.contested, true);
    assert.equal(state.totalWarSandbox.occupation.byTerritoryId.Bravo.progressByFactionId.faction_1, 0.45);
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.HIT));
    assert.ok(state.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.BUILDING_DAMAGED));
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].metadata.battleReport.damagedBuildingIds.includes('fort_bravo'), true);
});

test('createMissionFromCommandIntent 会拒绝非相邻 ASSAULT 指令', () => {
    const state = createMissionState();
    state.territories.Charlie.owner = 'faction_2';

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
    }, { nowMs: 0 });

    assert.equal(result.ok, false);
    assert.ok(result.errors.includes('assault target must be adjacent to at least one source territory'));
    assert.equal(Object.keys(state.totalWarSandbox.missions.byId).length, 0);
});
