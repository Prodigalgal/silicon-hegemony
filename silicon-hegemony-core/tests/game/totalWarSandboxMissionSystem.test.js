import test from 'node:test';
import { createMissionState, syncSettlementFaction } from './missionTestFixtures.js';
import { advanceTotalWarSandboxMissions, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import assert from 'node:assert/strict';
import {
    COMMAND_INTENT_TYPES,
    createWorldEntity,
    ENTITY_STATES,
    indexWorldEntities,
    MISSION_STATUSES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

test('advanceTotalWarSandboxMissions 无可推进 Mission 时不会重建沙盘索引', () => {
    const state = createMissionState();
    const sandboxRef = state.totalWarSandbox;
    const entitiesRef = state.totalWarSandbox.entities;
    const missionsRef = state.totalWarSandbox.missions;

    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });

    assert.equal(state.totalWarSandbox, sandboxRef);
    assert.equal(state.totalWarSandbox.entities, entitiesRef);
    assert.equal(state.totalWarSandbox.missions, missionsRef);
    assert.equal(Object.keys(state.totalWarSandbox.missions.byId).length, 0);
});

test('createMissionFromCommandIntent 会创建建造 Mission 并占用工程实体', () => {
    const state = createMissionState();
    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        buildingType: 'civilian_factory',
        reason: '补强民用工业。',
        durationMs: 2000,
    }, { nowMs: 0 });

    assert.equal(result.ok, true);
    assert.equal(result.mission.type, MISSION_TYPES.CONSTRUCT_BUILDING);
    assert.equal(result.mission.status, MISSION_STATUSES.PREPARING);
    assert.deepEqual(result.mission.assignedEntityIds, ['engineer_alpha']);
    assert.equal(state.totalWarSandbox.entities.byId.engineer_alpha.state, ENTITY_STATES.ASSIGNED);
    assert.equal(state.totalWarSandbox.entities.byId.engineer_alpha.missionId, result.mission.id);
    assert.equal(state.totalWarSandbox.missionEvents.recent[0].type, 'mission_created');
    assert.equal(state.totalWarSandbox.commandIntents.recent[0].accepted, true);
});

test('advanceTotalWarSandboxMissions 会推进建造 Mission、生成建筑实体并释放工程实体', () => {
    const state = createMissionState();
    const beforeFactoryCount = state.territories.Alpha.civilian_factories ?? 0;
    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        buildingType: 'civilian_factory',
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].status, MISSION_STATUSES.RUNNING);
    assert.equal(state.totalWarSandbox.entities.byId.engineer_alpha.state, ENTITY_STATES.BUILDING);

    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });
    const mission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(mission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(state.territories.Alpha.civilian_factories, beforeFactoryCount + 1);
    assert.equal(state.totalWarSandbox.entities.byId.engineer_alpha.state, ENTITY_STATES.IDLE);
    assert.equal(state.totalWarSandbox.entities.byId.engineer_alpha.missionId, null);
    assert.ok(Object.values(state.totalWarSandbox.entities.byId).some((entity) => entity.metadata?.missionId === result.mission.id));
    assert.equal(state.totalWarSandbox.missionEvents.recent[0].type, 'mission_completed');
});

test('move Mission 会把实体移动到目标地块并更新实体索引', () => {
    const state = createMissionState();
    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const movingEntity = state.totalWarSandbox.entities.byId[result.mission.assignedEntityIds[0]];
    const origin = runningMission.metadata.entityOriginsById[movingEntity.id];
    assert.equal(runningMission.status, MISSION_STATUSES.RUNNING);
    assert.equal(runningMission.progress, 0);
    assert.equal(origin.territoryId, 'Alpha');
    assert.equal(movingEntity.state, ENTITY_STATES.MOVING);
    assert.equal(movingEntity.position.longitude, state.territories.Alpha.longitude);
    assert.equal(movingEntity.position.latitude, state.territories.Alpha.latitude);

    const runningEntityIndexRef = state.totalWarSandbox.entities;
    state.simulationTimeMs = 2000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 2000 });
    const halfwayEntity = state.totalWarSandbox.entities.byId[result.mission.assignedEntityIds[0]];
    assert.equal(state.totalWarSandbox.entities, runningEntityIndexRef);
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].progress, 0.5);
    assert.equal(halfwayEntity.territoryId, 'Alpha');
    assert.equal(halfwayEntity.missionId, result.mission.id);
    assert.equal(halfwayEntity.state, ENTITY_STATES.MOVING);
    assert.equal(halfwayEntity.position.localX, 0.5);
    assert.equal(halfwayEntity.position.localY, 0.5);
    assert.equal(
        halfwayEntity.position.longitude,
        (state.territories.Alpha.longitude + state.territories.Bravo.longitude) / 2,
    );
    assert.equal(
        halfwayEntity.position.latitude,
        (state.territories.Alpha.latitude + state.territories.Bravo.latitude) / 2,
    );

    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 3000 });

    const movedEntity = state.totalWarSandbox.entities.byId[result.mission.assignedEntityIds[0]];
    assert.notEqual(state.totalWarSandbox.entities, runningEntityIndexRef);
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].status, MISSION_STATUSES.COMPLETED);
    assert.equal(movedEntity.territoryId, 'Bravo');
    assert.equal(movedEntity.state, ENTITY_STATES.IDLE);
    assert.equal(movedEntity.position.longitude, state.territories.Bravo.longitude);
    assert.equal(movedEntity.position.latitude, state.territories.Bravo.latitude);
    assert.ok(state.totalWarSandbox.entities.byTerritoryId.Bravo.includes(movedEntity.id));
});

test('SUPPLY_CONVOY Mission 完成后会把弹药从源 settlement 转运到目标 settlement', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    const targetSettlement = syncSettlementFaction(state, 'Bravo');
    sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 12;
    targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION] = 1;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.SUPPLY,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        amount: 8,
        resourceType: RESOURCE_TYPES.SHELL_AMMUNITION,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const mission = state.totalWarSandbox.missions.byId[result.mission.id];
    const truck = state.totalWarSandbox.entities.byId.supply_truck_alpha;

    assert.equal(result.ok, true);
    assert.equal(mission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.SHELL_AMMUNITION);
    assert.equal(mission.metadata.cargoManifest.requestedAmount, 8);
    assert.equal(mission.metadata.cargoReport.ok, true);
    assert.equal(mission.metadata.cargoReport.transferredAmount, 8);
    assert.equal(mission.metadata.cargoReport.sourceSettlementId, sourceSettlement.id);
    assert.equal(mission.metadata.cargoReport.targetSettlementId, targetSettlement.id);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 4);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.SHELL_AMMUNITION], 9);
    assert.equal(truck.territoryId, 'Bravo');
    assert.equal(truck.state, ENTITY_STATES.IDLE);
    assert.equal(truck.metadata.lastCargoReport.transferredAmount, 8);
    assert.ok(state.totalWarSandbox.missionEvents.recent.some((event) => (
        event.type === 'supply_cargo_transferred'
        && event.missionId === result.mission.id
        && event.cargoReport.transferredAmount === 8
    )));
});

test('SUPPLY_CONVOY Mission 可按 cargoManifest 转运燃料', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    const targetSettlement = syncSettlementFaction(state, 'Bravo');
    sourceSettlement.storage[RESOURCE_TYPES.FUEL] = 18;
    targetSettlement.storage[RESOURCE_TYPES.FUEL] = 2;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.SUPPLY,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        amount: 8,
        resourceType: RESOURCE_TYPES.FUEL,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const mission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(mission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(mission.metadata.cargoReport.ok, true);
    assert.equal(mission.metadata.cargoReport.resourceType, RESOURCE_TYPES.FUEL);
    assert.equal(mission.metadata.cargoReport.transferredAmount, 8);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.FUEL], 10);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.FUEL], 10);
});

test('SUPPLY_CONVOY Mission 可按 cargoManifest 转运电力', () => {
    const state = createMissionState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    const targetSettlement = syncSettlementFaction(state, 'Bravo');
    sourceSettlement.storage[RESOURCE_TYPES.POWER] = 30;
    targetSettlement.storage[RESOURCE_TYPES.POWER] = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.SUPPLY,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        amount: 8,
        resourceType: RESOURCE_TYPES.POWER,
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    const mission = state.totalWarSandbox.missions.byId[result.mission.id];

    assert.equal(result.ok, true);
    assert.equal(mission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(mission.metadata.cargoManifest.resourceType, RESOURCE_TYPES.POWER);
    assert.equal(mission.metadata.cargoReport.ok, true);
    assert.equal(mission.metadata.cargoReport.resourceType, RESOURCE_TYPES.POWER);
    assert.equal(mission.metadata.cargoReport.transferredAmount, 8);
    assert.equal(sourceSettlement.storage[RESOURCE_TYPES.POWER], 22);
    assert.equal(targetSettlement.storage[RESOURCE_TYPES.POWER], 8);
});

test('燃料短缺会延长载具移动 Mission 的默认时长', () => {
    const state = createMissionState();
    const sourceSettlement = syncSettlementFaction(state, 'Alpha');
    sourceSettlement.resourceShortages = {
        [RESOURCE_TYPES.FUEL]: { severity: 0.5, amount: 4 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            [RESOURCE_TYPES.FUEL]: { severity: 0.5, amount: 4 },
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
    ]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
    }, { nowMs: 0 });

    assert.equal(result.ok, true);
    assert.equal(result.mission.metadata.durationMs, 18000);
    assert.equal(result.mission.metadata.logisticsModifiers.fuel.durationMultiplier, 1.5);
    assert.deepEqual(result.mission.metadata.logisticsModifiers.fuel.vehicleEntityIds, ['tank_alpha']);
    assert.deepEqual(result.mission.metadata.logisticsModifiers.fuel.sourceTerritoryIds, ['Alpha']);
});

test('running movement Mission 缺少 entityOriginsById 时使用 source territory 作为插值起点', () => {
    const state = createMissionState();
    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1 },
        durationMs: 2000,
    }, { nowMs: 0 });

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });

    const runningMission = state.totalWarSandbox.missions.byId[result.mission.id];
    const movingEntityId = result.mission.assignedEntityIds[0];
    delete runningMission.metadata.entityOriginsById;
    state.totalWarSandbox.entities.byId[movingEntityId] = {
        ...state.totalWarSandbox.entities.byId[movingEntityId],
        position: {
            longitude: (state.territories.Alpha.longitude + state.territories.Bravo.longitude) / 2,
            latitude: (state.territories.Alpha.latitude + state.territories.Bravo.latitude) / 2,
            localX: 0.2,
            localY: 0.8,
        },
    };

    state.simulationTimeMs = 2000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 2000 });

    const halfwayEntity = state.totalWarSandbox.entities.byId[movingEntityId];
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].progress, 0.5);
    assert.equal(
        halfwayEntity.position.longitude,
        (state.territories.Alpha.longitude + state.territories.Bravo.longitude) / 2,
    );
    assert.equal(
        halfwayEntity.position.latitude,
        (state.territories.Alpha.latitude + state.territories.Bravo.latitude) / 2,
    );
    assert.equal(halfwayEntity.position.localX, 0.2);
    assert.equal(halfwayEntity.position.localY, 0.8);
});

test('createMissionFromCommandIntent 会拒绝没有可分配实体的非法命令并记录原因', () => {
    const state = createMissionState();
    state.totalWarSandbox.entities = indexWorldEntities([]);

    const result = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
    }, { nowMs: 0 });

    assert.equal(result.ok, false);
    assert.match(result.errors.join(';'), /not enough assignable entities/);
    assert.equal(Object.keys(state.totalWarSandbox.missions.byId).length, 0);
    assert.equal(state.totalWarSandbox.commandIntents.recent[0].accepted, false);
});

test('MOVE 会拒绝目标为中立或敌方的非占领移动，且 RECON 保留源战区而不将部队停驻中立领土', () => {
    const state = createMissionState();
    state.territories.Charlie.owner = null; // 中立领土
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'recon_alpha',
            type: UNIT_ENTITY_TYPES.RECON,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
    ]);

    const badMove = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Charlie',
        entityPolicy: { count: 1 },
    }, { nowMs: 0 });
    assert.equal(badMove.ok, false);
    assert.match(badMove.errors.join(';'), /move target is not controlled by faction/);

    const recon = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.RECON,
        factionId: 'faction_1',
        targetTerritory: 'Charlie',
        entityPolicy: { count: 1 },
        durationMs: 2000,
    }, { nowMs: 0 });
    assert.equal(recon.ok, true);
    assert.deepEqual(recon.mission.sourceTerritoryIds, ['Alpha']);

    state.simulationTimeMs = 1000;
    advanceTotalWarSandboxMissions(state, 1000, { nowMs: 1000 });
    state.simulationTimeMs = 3000;
    advanceTotalWarSandboxMissions(state, 2000, { nowMs: 3000 });

    assert.equal(state.territories.Charlie.owner, null);
    assert.equal(state.totalWarSandbox.entities.byId.recon_alpha.territoryId, 'Alpha');
    assert.equal(state.factions.faction_1.scouted_territories.includes('Charlie'), true);
});

test('SUPPLY_CONVOY rejects unspecified and retired resource IDs before reserving any carrier', () => {
    for (const resourceType of [undefined, 'ammunition', 'early_ammunition', 'unknown_box']) {
        const state = createMissionState();
        state.territories.Alpha.owner = 'faction_1';
        state.territories.Bravo.owner = 'faction_1';
        syncSettlementFaction(state, 'Alpha');
        syncSettlementFaction(state, 'Bravo');
        const before = Object.keys(state.totalWarSandbox.missions.byId);
        const result = createMissionFromCommandIntent(state, {
            type: COMMAND_INTENT_TYPES.SUPPLY, factionId: 'faction_1', sourceTerritories: ['Alpha'],
            targetTerritory: 'Bravo', amount: 5, resourceType,
        }, { nowMs: 0 });
        assert.equal(result.ok, false);
        assert.ok(result.errors.some((x) => x.includes('catalog resource')));
        assert.deepEqual(Object.keys(state.totalWarSandbox.missions.byId), before);
        assert.ok(Object.values(state.totalWarSandbox.entities.byId).every((e) => !e.missionId));
    }
});
