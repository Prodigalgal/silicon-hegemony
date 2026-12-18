import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BUILDING_ENTITY_TYPES,
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_TYPES,
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createCivilianJob,
    createEmptyTotalWarSandboxState,
    createMission,
    createWorldEntity,
    indexCivilianJobs,
    indexMissions,
    indexWorldEntities,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import {
    TOTAL_WAR_DESCRIPTOR_VERSION,
    buildTotalWarSandboxDescriptors,
} from '../../src/three/totalWarSandboxDescriptors.js';

test('buildTotalWarSandboxDescriptors 从权威 sandbox state 派生实体和任务表现契约', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            missionId: 'mission_1',
        }),
        createWorldEntity({
            id: 'tank_1',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: 10,
                latitude: 12,
            },
            hp: 210,
            maxHp: 420,
            state: ENTITY_STATES.MOVING,
        }),
        createWorldEntity({
            id: 'barracks_1',
            type: BUILDING_ENTITY_TYPES.BARRACKS,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'dead_1',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            state: ENTITY_STATES.DEAD,
            hp: 0,
        }),
    ]);
    sandbox.missions = indexMissions([
        createMission({
            id: 'mission_1',
            type: MISSION_TYPES.ASSAULT_TERRITORY,
            factionId: 'faction_1',
            sourceTerritoryIds: ['Alpha'],
            targetTerritoryId: 'Bravo',
            assignedEntityIds: ['infantry_1', 'tank_1'],
            status: MISSION_STATUSES.RUNNING,
            progress: 0.4,
        }),
        createMission({
            id: 'mission_done',
            type: MISSION_TYPES.CONSTRUCT_BUILDING,
            factionId: 'faction_2',
            sourceTerritoryIds: ['Bravo'],
            targetTerritoryId: 'Bravo',
            status: MISSION_STATUSES.COMPLETED,
        }),
        createMission({
            id: 'mission_build',
            type: MISSION_TYPES.CONSTRUCT_BUILDING,
            factionId: 'faction_2',
            sourceTerritoryIds: ['Bravo'],
            targetTerritoryId: 'Bravo',
            assignedEntityIds: ['barracks_1'],
            status: MISSION_STATUSES.RUNNING,
            progress: 0.35,
            metadata: {
                buildingType: BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY,
            },
        }),
    ]);

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
            Bravo: { id: 'Bravo', longitude: 20, latitude: 20 },
        },
        {
            faction_1: { color: '#123456' },
            faction_2: { color: '#abcdef' },
        },
        { definitionsById: {} },
    );

    assert.equal(descriptors.descriptorVersion, TOTAL_WAR_DESCRIPTOR_VERSION);
    assert.deepEqual(descriptors.combatEffectDescriptors, []);
    assert.deepEqual(descriptors.entityDescriptors.map((descriptor) => descriptor.id), [
        'barracks_1',
        'infantry_1',
        'tank_1',
    ]);
    const barracksDescriptor = descriptors.entityDescriptors.find((descriptor) => descriptor.id === 'barracks_1');
    const infantryDescriptor = descriptors.entityDescriptors.find((descriptor) => descriptor.id === 'infantry_1');
    const tankDescriptor = descriptors.entityDescriptors.find((descriptor) => descriptor.id === 'tank_1');
    assert.equal(infantryDescriptor.categoryCode, 0);
    assert.equal(barracksDescriptor.categoryCode, 2);
    assert.equal(tankDescriptor.categoryCode, 1);
    assert.equal(tankDescriptor.stateCode, 2);
    assert.equal(tankDescriptor.hpRatio, 0.5);
    assert.equal(infantryDescriptor.movement.missionId, 'mission_1');
    assert.equal(infantryDescriptor.movement.missionType, MISSION_TYPES.ASSAULT_TERRITORY);
    assert.equal(infantryDescriptor.movement.progress, 0.4);
    assert.equal(infantryDescriptor.movement.targetTerritoryId, 'Bravo');
    assert.ok(infantryDescriptor.movement.fromPosition.every(Number.isFinite));
    assert.ok(infantryDescriptor.movement.targetPosition.every(Number.isFinite));
    assert.ok(descriptors.entityDescriptors.every((descriptor) => descriptor.position.every(Number.isFinite)));
    assert.deepEqual(descriptors.marchTrailDescriptors.map((descriptor) => descriptor.entityId), ['infantry_1']);
    const marchTrailDescriptor = descriptors.marchTrailDescriptors[0];
    assert.equal(marchTrailDescriptor.missionId, 'mission_1');
    assert.equal(marchTrailDescriptor.missionType, MISSION_TYPES.ASSAULT_TERRITORY);
    assert.equal(marchTrailDescriptor.progress, 0.4);
    assert.equal(marchTrailDescriptor.targetTerritoryId, 'Bravo');
    assert.equal(marchTrailDescriptor.pathPositions.length, 9);
    assert.ok(marchTrailDescriptor.fromPosition.every(Number.isFinite));
    assert.ok(marchTrailDescriptor.currentPosition.every(Number.isFinite));
    assert.ok(marchTrailDescriptor.targetPosition.every(Number.isFinite));
    assert.deepEqual(descriptors.constructionSiteDescriptors.map((descriptor) => descriptor.missionId), ['mission_build']);
    const constructionDescriptor = descriptors.constructionSiteDescriptors[0];
    assert.equal(constructionDescriptor.buildingType, BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY);
    assert.equal(constructionDescriptor.buildingTypeCode, 4);
    assert.equal(constructionDescriptor.progress, 0.35);
    assert.equal(constructionDescriptor.targetTerritoryId, 'Bravo');
    assert.ok(constructionDescriptor.position.every(Number.isFinite));
    assert.deepEqual(descriptors.missionDescriptors.map((descriptor) => descriptor.id), ['mission_1', 'mission_build']);
    const assaultMissionDescriptor = descriptors.missionDescriptors.find((descriptor) => descriptor.id === 'mission_1');
    assert.equal(assaultMissionDescriptor.assignedEntityCount, 2);
    assert.equal(assaultMissionDescriptor.progress, 0.4);
    assert.ok(assaultMissionDescriptor.targetPosition.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 会从 combat events 派生 projectile 和 impact 表现契约', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: 0,
                latitude: 0,
                localX: 0.25,
                localY: 0.5,
            },
        }),
        createWorldEntity({
            id: 'militia_bravo',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            position: {
                longitude: 20,
                latitude: 20,
                localX: 0.75,
                localY: 0.5,
            },
        }),
    ]);
    sandbox.combatEvents.recent = [
        {
            id: 'hit_1',
            type: COMBAT_EVENT_TYPES.HIT,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            sourceEntityIds: ['infantry_alpha'],
            targetEntityId: 'militia_bravo',
            damage: 40,
            occurredAtMs: 2000,
        },
        {
            id: 'shot_1',
            type: COMBAT_EVENT_TYPES.SHOT_FIRED,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            sourceEntityIds: ['infantry_alpha'],
            targetEntityId: 'militia_bravo',
            occurredAtMs: 1000,
        },
    ];

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
            Bravo: { id: 'Bravo', longitude: 20, latitude: 20 },
        },
        {
            faction_1: { color: '#123456' },
            faction_2: { color: '#abcdef' },
        },
        { definitionsById: {} },
    );

    assert.deepEqual(descriptors.combatEffectDescriptors.map((descriptor) => descriptor.id), ['shot_1', 'hit_1']);
    const projectile = descriptors.combatEffectDescriptors[0];
    const impact = descriptors.combatEffectDescriptors[1];

    assert.equal(projectile.combatEventType, COMBAT_EVENT_TYPES.SHOT_FIRED);
    assert.equal(projectile.effectKind, 'projectile');
    assert.equal(projectile.pathStyle, 'solid');
    assert.equal(projectile.pathPositions.length, 6);
    assert.ok(projectile.fromPosition.every(Number.isFinite));
    assert.ok(projectile.targetPosition.every(Number.isFinite));
    assert.equal(impact.effectKind, 'impact');
    assert.equal(impact.damage, 40);
    assert.deepEqual(descriptors.entityActionDescriptors.map((descriptor) => descriptor.actorEntityId), [
        'infantry_alpha',
        'infantry_alpha',
    ]);
    assert.deepEqual(descriptors.entityActionDescriptors.map((descriptor) => descriptor.actionKind), [
        'attack',
        'attack',
    ]);
    assert.equal(descriptors.entityActionDescriptors[0].actionCode, 2);
    assert.equal(descriptors.entityActionDescriptors[0].actionUntilMs, 2400);
    assert.ok(descriptors.entityActionDescriptors[0].targetPosition.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 为导弹发射、防空拦截和建设派生实体动作契约', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_1',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'defense_1',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'engineer_1',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            missionId: 'build_1',
            state: ENTITY_STATES.BUILDING,
        }),
    ]);
    sandbox.missions = indexMissions([
        createMission({
            assignedEntityIds: ['engineer_1'],
            factionId: 'faction_1',
            id: 'build_1',
            progress: 0.45,
            sourceTerritoryIds: ['Alpha'],
            status: MISSION_STATUSES.RUNNING,
            targetTerritoryId: 'Alpha',
            type: MISSION_TYPES.CONSTRUCT_BUILDING,
        }),
    ]);
    sandbox.combatEvents.recent = [
        {
            id: 'intercept_1',
            type: COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            sourceEntityIds: ['launcher_1', 'defense_1'],
            interceptorEntityIds: ['defense_1'],
            occurredAtMs: 2200,
        },
        {
            id: 'launch_1',
            type: COMBAT_EVENT_TYPES.MISSILE_LAUNCHED,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            sourceEntityIds: ['launcher_1'],
            occurredAtMs: 2100,
        },
    ];

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
            Bravo: { id: 'Bravo', longitude: 30, latitude: 10 },
        },
        {
            faction_1: { color: '#123456' },
            faction_2: { color: '#abcdef' },
        },
        { definitionsById: {} },
    );

    const actionsById = Object.fromEntries(descriptors.entityActionDescriptors.map((descriptor) => [descriptor.id, descriptor]));
    assert.equal(actionsById['launch_1:launcher_1:attack:0'].actorEntityId, 'launcher_1');
    assert.equal(actionsById['launch_1:launcher_1:attack:0'].actionCode, 2);
    assert.equal(actionsById['launch_1:launcher_1:attack:0'].actionUntilMs, 3500);
    assert.equal(actionsById['intercept_1:defense_1:attack:0'].actorEntityId, 'defense_1');
    assert.equal(actionsById['intercept_1:defense_1:attack:0'].actionKind, 'attack');
    assert.equal(actionsById['build_1:engineer_1:work'].actionCode, 3);
    assert.equal(actionsById['build_1:engineer_1:work'].source, 'mission');
    assert.ok(actionsById['intercept_1:defense_1:attack:0'].targetPosition.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 派生 visual-only 平民微动作和死亡残骸 pulse', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'militia_dead',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            state: ENTITY_STATES.DEAD,
            hp: 0,
            position: { longitude: 25, latitude: 12 },
        }),
    ]);
    sandbox.civilianJobs = indexCivilianJobs([
        createCivilianJob({
            assignedAgentIds: ['agent_1'],
            createdAtMs: 900,
            factionId: 'faction_1',
            id: 'job_build_housing',
            settlementId: 'settlement_alpha',
            startedAtMs: 1000,
            status: CIVILIAN_JOB_STATUSES.RUNNING,
            territoryId: 'Alpha',
            type: CIVILIAN_JOB_TYPES.BUILD_HOUSING,
        }),
        createCivilianJob({
            assignedAgentIds: ['agent_2'],
            factionId: 'faction_1',
            id: 'job_patrol',
            settlementId: 'settlement_alpha',
            startedAtMs: 1100,
            status: CIVILIAN_JOB_STATUSES.RUNNING,
            territoryId: 'Alpha',
            type: CIVILIAN_JOB_TYPES.PATROL,
        }),
        createCivilianJob({
            assignedAgentIds: ['agent_3'],
            factionId: 'faction_1',
            id: 'job_done',
            settlementId: 'settlement_alpha',
            status: CIVILIAN_JOB_STATUSES.COMPLETED,
            territoryId: 'Alpha',
            type: CIVILIAN_JOB_TYPES.REST,
        }),
    ]);
    sandbox.combatEvents.recent = [
        {
            id: 'destroy_1',
            type: COMBAT_EVENT_TYPES.ENTITY_DESTROYED,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            targetEntityId: 'militia_dead',
            destroyedEntityIds: ['militia_dead'],
            occurredAtMs: 2000,
        },
    ];

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
            Bravo: { id: 'Bravo', longitude: 25, latitude: 12 },
        },
        { faction_1: { color: '#123456' }, faction_2: { color: '#abcdef' } },
        { definitionsById: {} },
    );
    const visualsBySource = Object.groupBy(descriptors.visualEntityDescriptors, (descriptor) => descriptor.source);
    const civilianActions = descriptors.visualEntityDescriptors
        .filter((descriptor) => descriptor.source === 'civilian_job')
        .sort((left, right) => left.jobId.localeCompare(right.jobId));
    const tombstone = visualsBySource.tombstone_event[0];

    assert.equal(descriptors.descriptorVersion, 3);
    assert.deepEqual(civilianActions.map((descriptor) => descriptor.jobId), ['job_build_housing', 'job_patrol']);
    assert.deepEqual(civilianActions.map((descriptor) => descriptor.actionKind), ['work', 'walk']);
    assert.deepEqual(civilianActions.map((descriptor) => descriptor.actionCode), [3, 1]);
    assert.equal(tombstone.actionKind, 'death');
    assert.equal(tombstone.actionCode, 5);
    assert.equal(tombstone.actionUntilMs, 3800);
    assert.equal(tombstone.targetEntityId, 'militia_dead');
    assert.ok(tombstone.position.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 派生补给车装卸 visual-only work pulse', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            state: ENTITY_STATES.IDLE,
            position: { longitude: 0, latitude: 0 },
        }),
    ]);
    sandbox.supplyLogistics = {
        lastTickAtMs: 2400,
        recent: [
            {
                id: 'supply:supply_truck_loaded:supply_truck_alpha:settlement_alpha:2400',
                type: 'supply_truck_loaded',
                ammunitionAmount: 8,
                factionId: 'faction_1',
                resuppliedEntityIds: [],
                settlementId: 'settlement_alpha',
                territoryId: 'Alpha',
                truckId: 'supply_truck_alpha',
                occurredAtMs: 2400,
            },
        ],
    };

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
        },
        { faction_1: { color: '#123456' } },
        { definitionsById: {} },
    );
    const supplyPulse = descriptors.visualEntityDescriptors.find((descriptor) => descriptor.source === 'supply_logistics_event');

    assert.equal(supplyPulse.actionKind, 'work');
    assert.equal(supplyPulse.actionCode, 3);
    assert.equal(supplyPulse.actionUntilMs, 4200);
    assert.equal(supplyPulse.logisticsEventType, 'supply_truck_loaded');
    assert.equal(supplyPulse.truckId, 'supply_truck_alpha');
    assert.equal(supplyPulse.settlementId, 'settlement_alpha');
    assert.equal(supplyPulse.type, 'supply_truck');
    assert.equal(supplyPulse.targetEntityId, 'supply_truck_alpha');
    assert.ok(supplyPulse.position.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 会为撤退和占领事件生成目标脉冲并支持范围过滤', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.combatEvents.recent = [
        {
            id: 'retreat_1',
            type: COMBAT_EVENT_TYPES.RETREAT,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            sourceEntityIds: ['missing'],
            retreatedEntityIds: ['infantry_alpha'],
            occurredAtMs: 3000,
        },
        {
            id: 'occupation_1',
            type: COMBAT_EVENT_TYPES.OCCUPATION_CHANGED,
            factionId: 'faction_1',
            territoryId: 'Outside',
            occurredAtMs: 4000,
        },
    ];

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Bravo: { id: 'Bravo', longitude: 20, latitude: 20 },
            Outside: { id: 'Outside', longitude: 40, latitude: 40 },
        },
        { faction_1: { color: '#123456' } },
        { definitionsById: {} },
        { allowedTerritoryIds: ['Bravo'] },
    );

    assert.deepEqual(descriptors.combatEffectDescriptors.map((descriptor) => descriptor.id), ['retreat_1']);
    assert.equal(descriptors.combatEffectDescriptors[0].effectKind, 'retreat');
    assert.equal(descriptors.combatEffectDescriptors[0].pathStyle, 'none');
    assert.ok(descriptors.combatEffectDescriptors[0].targetPosition.every(Number.isFinite));
});

test('buildTotalWarSandboxDescriptors 支持按国家聚焦范围过滤实体和任务', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'visible_unit',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'outside_unit',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Outside',
        }),
    ]);
    sandbox.missions = indexMissions([
        createMission({
            id: 'visible_mission',
            type: MISSION_TYPES.MOVE_TO_TERRITORY,
            factionId: 'faction_1',
            sourceTerritoryIds: ['Outside'],
            targetTerritoryId: 'Alpha',
        }),
        createMission({
            id: 'outside_mission',
            type: MISSION_TYPES.MOVE_TO_TERRITORY,
            factionId: 'faction_1',
            sourceTerritoryIds: ['Outside'],
            targetTerritoryId: 'Outside',
        }),
    ]);

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        {
            Alpha: { id: 'Alpha', longitude: 0, latitude: 0 },
            Outside: { id: 'Outside', longitude: 40, latitude: 40 },
        },
        {},
        { definitionsById: {} },
        { allowedTerritoryIds: ['Alpha'] },
    );

    assert.deepEqual(descriptors.entityDescriptors.map((descriptor) => descriptor.id), ['visible_unit']);
    assert.deepEqual(descriptors.missionDescriptors.map((descriptor) => descriptor.id), ['visible_mission']);
});

test('buildTotalWarSandboxDescriptors 使用实体 localX/localY 错开同地块代表点位', () => {
    const sandbox = createEmptyTotalWarSandboxState();
    sandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'left_unit',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: 0,
                latitude: 0,
                localX: 0.25,
                localY: 0.5,
            },
        }),
        createWorldEntity({
            id: 'right_unit',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: 0,
                latitude: 0,
                localX: 0.75,
                localY: 0.5,
            },
        }),
    ]);

    const descriptors = buildTotalWarSandboxDescriptors(
        sandbox,
        { Alpha: { id: 'Alpha', longitude: 0, latitude: 0 } },
        {},
        { definitionsById: {} },
    );

    const [left, right] = descriptors.entityDescriptors;

    assert.notDeepEqual(left.position, right.position);
    assert.ok(left.position.every(Number.isFinite));
    assert.ok(right.position.every(Number.isFinite));
});
