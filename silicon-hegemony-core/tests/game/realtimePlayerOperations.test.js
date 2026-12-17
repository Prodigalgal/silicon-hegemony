import test from 'node:test';
import { createRealtimeState } from './realtimeEngineTestFixtures.js';
import { ACTION_TYPES, REALTIME_RESOURCE_TUNING } from '../../src/game/constants.js';
import assert from 'node:assert/strict';
import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    COMMAND_INTENT_TYPES,
    createWorldEntity,
    ENTITY_STATES,
    indexWorldEntities,
    MISSION_STATUSES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import { PRODUCTION_FOCUS_PRESETS } from '../../src/game/productionFocusSystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { STRATEGIC_WEAPON_TYPES } from '../../src/game/strategicWeaponCatalog.js';

test('submitPlayerOperations 会创建玩家 decision record 并写入实时 operation 队列', () => {
    const { engine, state } = createRealtimeState();

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.RESEARCH_ATTACK,
    }], {
        reasoningSummary: '玩家提交 1 个实时指令。',
        reason: '玩家手动提交。',
        objective: '研发攻击技术。',
    });

    const runningOperation = Object.values(submitted.operations).find((operation) => operation.status === 'running');
    assert.equal(runningOperation.type, ACTION_TYPES.RESEARCH_ATTACK);
    assert.equal(submitted.playerOperationFeedback.accepted, 1);
    assert.equal(submitted.playerOperationFeedback.deferred, 0);
    assert.equal(submitted.playerOperationFeedback.rejected, 0);
    assert.equal(submitted.aiStates.faction_1.status, 'idle');

    const record = submitted.aiDecisionRecords[runningOperation.decisionRecordId];
    assert.equal(record.sourceSystem, 'player');
    assert.equal(record.accepted.length, 1);
    assert.equal(record.operationIds[0], runningOperation.id);
    assert.ok(submitted.worldEvents.some((event) => event.category === 'player'));
});

test('submitPlayerOperations 会把可迁移的玩家建造指令转成 Mission 执行', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.factions.faction_1.actionPoints = 3;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
        createWorldEntity({
            id: 'bystander_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
        territory_id: 'Alpha',
    }], {
        reasoningSummary: '玩家提交 Mission 建造。',
        reason: '玩家补强经济。',
    });
    const missions = Object.values(submitted.totalWarSandbox.missions.byId);

    assert.equal(missions.length, 1);
    assert.equal(Object.keys(submitted.operations).length, Object.keys(state.operations).length);
    assert.equal(missions[0].status, MISSION_STATUSES.PREPARING);
    assert.deepEqual(missions[0].assignedEntityIds, ['engineer_alpha']);
    assert.equal(submitted.factions.faction_1.actionPoints, 2);
    assert.equal(submitted.playerOperationFeedback.accepted, 1);
    assert.deepEqual(submitted.playerOperationFeedback.acceptedMissionIds, [missions[0].id]);
    assert.ok(submitted.worldEvents.some((event) => event.title.includes('创建 1 个 Mission')));

    const completed = engine.advanceSimulation(engine.advanceSimulation(submitted, 1000), 20000);
    const completedMission = completed.totalWarSandbox.missions.byId[missions[0].id];
    const building = Object.values(completed.totalWarSandbox.entities.byId)
        .find((entity) => entity.type === BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY && entity.metadata?.missionId === missions[0].id);

    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.ok(building);
    assert.equal(completed.totalWarSandbox.entities.byId.engineer_alpha.state, 'idle');
    assert.equal(completed.totalWarSandbox.entities.byId.engineer_alpha.missionId, null);
});

test('submitPlayerOperations 会执行玩家沙盒投放并生成实体', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    const beforeEntityCount = Object.keys(state.totalWarSandbox.entities.byId).length;

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.DEPLOY_ENTITY,
        territory_id: 'Alpha',
        entity_type: VEHICLE_ENTITY_TYPES.TANK,
    }], {
        reasoningSummary: '玩家投放坦克单位。',
    });
    const deployed = Object.values(submitted.totalWarSandbox.entities.byId)
        .find((entity) => entity.metadata?.source === 'player_deploy' && entity.type === VEHICLE_ENTITY_TYPES.TANK);

    assert.equal(Object.keys(submitted.totalWarSandbox.entities.byId).length, beforeEntityCount + 1);
    assert.ok(deployed);
    assert.equal(deployed.factionId, 'faction_1');
    assert.equal(deployed.territoryId, 'Alpha');
    assert.equal(submitted.playerOperationFeedback.accepted, 1);
    assert.deepEqual(submitted.playerOperationFeedback.acceptedEntityIds, [deployed.id]);
    assert.ok(submitted.worldEvents.some((event) => event.title.includes('投放 1 个实体')));
});

test('submitPlayerOperations 会直接调整玩家城市生产线取向并在 economy tick 桥接事件', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    state.totalWarSandbox.settlements.byId[settlementId].factionId = 'faction_1';

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ADJUST_PRODUCTION_FOCUS,
        territory_id: 'Alpha',
        focus_preset: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
    }], {
        reasoningSummary: '玩家切换战时供给产线。',
    });
    const settlement = submitted.totalWarSandbox.settlements.byId[settlementId];

    assert.equal(settlement.productionLineFocus.preset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.equal(submitted.playerOperationFeedback.accepted, 1);
    assert.equal(submitted.playerOperationFeedback.acceptedProductionFocuses[0].settlementId, settlementId);
    assert.equal(Object.keys(submitted.totalWarSandbox.missions.byId).length, 0);
    assert.equal(submitted.worldEvents.some((event) => event.category === 'economy' && event.details?.focusPreset), false);

    const advanced = engine.advanceSimulation(submitted, REALTIME_RESOURCE_TUNING.economyTickMs);
    const economySummary = advanced.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.equal(economySummary.productionLines.focus.preset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.ok(advanced.totalWarSandbox.economy.recent.some((event) => (
        event.type === 'production_focus_applied'
        && event.focusPreset === PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY
        && event.settlementId === settlementId
    )));
    assert.ok(advanced.worldEvents.some((event) => (
        event.category === 'economy'
        && event.details?.focusPreset === PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY
        && event.details?.settlementId === settlementId
    )));
});

test('submitPlayerOperations 会拒绝缺少可用实体的玩家 Mission 指令并保留原因', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.totalWarSandbox.entities = indexWorldEntities([]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
        territory_id: 'Alpha',
    }], {
        reasoningSummary: '玩家提交无实体 Mission。',
    });

    assert.equal(Object.keys(submitted.totalWarSandbox.missions.byId).length, 0);
    assert.equal(submitted.playerOperationFeedback.accepted, 0);
    assert.equal(submitted.playerOperationFeedback.rejected, 1);
    assert.ok(submitted.playerOperationFeedback.rejectedReasons[0].includes('not enough assignable entities'));
});

test('submitPlayerOperations 会用自动实体分配执行玩家 MOVE Mission', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.MOVE,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }], {
        reasoningSummary: '玩家移动实体。',
    });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(mission.status, MISSION_STATUSES.PREPARING);
    assert.deepEqual(mission.assignedEntityIds, ['infantry_alpha']);

    let completed = submitted;
    for (let step = 0; step < 5; step += 1) {
        completed = engine.advanceSimulation(completed, 5000);
        if (completed.totalWarSandbox.missions.byId[mission.id].status === MISSION_STATUSES.COMPLETED) {
            break;
        }
    }
    assert.equal(completed.totalWarSandbox.missions.byId[mission.id].status, MISSION_STATUSES.COMPLETED);
    assert.equal(completed.totalWarSandbox.entities.byId.infantry_alpha.territoryId, 'Bravo');
    assert.equal(completed.totalWarSandbox.entities.byId.infantry_alpha.state, 'idle');
});

test('submitPlayerOperations 会用 ASSAULT Mission 执行玩家进攻并生成 combat world event', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_2';
    const sourceSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const sourceSettlement = state.totalWarSandbox.settlements.byId[sourceSettlementId];
    sourceSettlement.resourceShortages = {
        ...(sourceSettlement.resourceShortages || {}),
        [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
    };
    state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] = {
        ...(state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id] || {}),
        settlementId: sourceSettlement.id,
        territoryId: 'Alpha',
        shortages: {
            ...(state.totalWarSandbox.economy.bySettlementId[sourceSettlement.id]?.shortages || {}),
            [RESOURCE_TYPES.FUEL]: { severity: 1, amount: 12 },
        },
    };
    state.realtime = {
        ...(state.realtime || {}),
        lastEconomyTickMs: 60000,
    };
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
        createWorldEntity({
            id: 'fort_bravo',
            type: BUILDING_ENTITY_TYPES.FORTIFICATION,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 1400,
            position: {
                longitude: state.territories.Bravo.longitude,
                latitude: state.territories.Bravo.latitude,
            },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }], {
        reasoningSummary: '玩家发起实体进攻。',
    });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(mission.type, 'ASSAULT_TERRITORY');
    assert.deepEqual(mission.assignedEntityIds, ['tank_alpha']);

    let completed = submitted;
    for (let step = 0; step < 5; step += 1) {
        completed = engine.advanceSimulation(completed, 5000);
        const combatEvent = completed.worldEvents.find((event) => (
            event.category === 'combat'
            && event.details?.battleReport?.missionId === mission.id
            && event.details.battleReport.fuelReadiness?.applies === true
        ));
        if (combatEvent || completed.totalWarSandbox.missions.byId[mission.id].status === MISSION_STATUSES.COMPLETED) {
            break;
        }
    }

    const combatEvent = completed.worldEvents.find((event) => (
        event.category === 'combat'
        && event.details?.battleReport?.missionId === mission.id
        && event.details.battleReport.fuelReadiness?.applies === true
    ));
    assert.ok(combatEvent);
    assert.equal(combatEvent.details.battleReport.fuelReadiness.applies, true);
    assert.equal(combatEvent.details.battleReport.fuelReadiness.sortieModifier, 0.5);
    assert.deepEqual(combatEvent.details.battleReport.fuelReadiness.vehicleEntityIds, ['tank_alpha']);
    assert.deepEqual(combatEvent.details.battleReport.fuelReadiness.sourceTerritoryIds, ['Alpha']);
    assert.ok(completed.totalWarSandbox.combatEvents.recent.some((event) => (
        event.fuelReadiness?.applies === true
    )));
});

test('submitPlayerOperations 会用 STRATEGIC_STRIKE Mission 执行玩家导弹打击', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.factions.faction_1.actionPoints = 4;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_alpha',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
        createWorldEntity({
            id: 'factory_charlie',
            type: BUILDING_ENTITY_TYPES.MILITARY_FACTORY,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 900,
            position: {
                longitude: state.territories.Charlie.longitude,
                latitude: state.territories.Charlie.latitude,
            },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.STRATEGIC_STRIKE,
        from_territory_id: 'Alpha',
        to_territory_id: 'Charlie',
        weapon_type: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
    }], {
        reasoningSummary: '玩家发起导弹打击。',
    });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(mission.type, 'STRATEGIC_STRIKE');
    assert.deepEqual(mission.assignedEntityIds, ['silo_alpha']);
    assert.equal(submitted.factions.faction_1.actionPoints, 2);

    let completed = submitted;
    for (let step = 0; step < 5; step += 1) {
        completed = engine.advanceSimulation(completed, 5000);
        if (completed.totalWarSandbox.missions.byId[mission.id].status === MISSION_STATUSES.COMPLETED) {
            break;
        }
    }

    assert.equal(completed.totalWarSandbox.missions.byId[mission.id].status, MISSION_STATUSES.COMPLETED);
    assert.ok(completed.totalWarSandbox.entities.byId.factory_charlie.hp < 900);
    assert.ok(completed.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.MISSILE_LAUNCHED));
    assert.ok(completed.totalWarSandbox.combatEvents.recent.some((event) => event.type === COMBAT_EVENT_TYPES.STRATEGIC_IMPACT));
    assert.ok(completed.worldEvents.some((event) => event.category === 'combat' && event.details?.battleReport?.strategicStrike));
});

test('advanceSimulation 会把 ASSAULT 撤退转成 mission failed 与 combat world event', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'militia_alpha',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
        createWorldEntity({
            id: 'fort_bravo',
            type: BUILDING_ENTITY_TYPES.FORTIFICATION,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            hp: 1400,
            position: {
                longitude: state.territories.Bravo.longitude,
                latitude: state.territories.Bravo.latitude,
            },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }], {
        reasoningSummary: '玩家发起高风险实体进攻。',
    });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    let failed = submitted;
    for (let step = 0; step < 3; step += 1) {
        failed = engine.advanceSimulation(failed, 5000);
        if (failed.totalWarSandbox.missions.byId[mission.id].status === MISSION_STATUSES.FAILED) {
            break;
        }
    }

    assert.equal(failed.totalWarSandbox.missions.byId[mission.id].status, MISSION_STATUSES.FAILED);
    assert.equal(failed.totalWarSandbox.entities.byId.militia_alpha.territoryId, 'Alpha');
    assert.equal(failed.territories.Bravo.owner, 'faction_2');
    const retreatEvent = failed.worldEvents.find((event) => event.category === 'combat' && event.title.includes('撤退'));
    const failedEvent = failed.worldEvents.find((event) => event.category === 'mission' && event.title.includes('失败'));
    assert.ok(retreatEvent);
    assert.ok(failedEvent);
    assert.equal(retreatEvent.details.battleReport.retreated, true);
    assert.equal(retreatEvent.details.retreatedEntityIds.includes('militia_alpha'), true);
});

test('submitPlayerOperations 会拒绝 AI faction，避免玩家接管 AI 阵营', () => {
    const { engine, state } = createRealtimeState();
    const beforeOperationCount = Object.keys(state.operations).length;

    const submitted = engine.submitPlayerOperations(state, 'faction_2', [{
        type: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
        territory_id: 'Bravo',
    }], {
        reasoningSummary: '尝试控制 AI 阵营。',
    });

    assert.equal(Object.keys(submitted.operations).length, beforeOperationCount);
    assert.equal(submitted.playerOperationFeedback.accepted, 0);
    assert.equal(submitted.playerOperationFeedback.rejected, 1);
    assert.ok(submitted.playerOperationFeedback.rejectedReasons[0].includes('人类控制势力'));
    assert.ok(submitted.worldEvents.some((event) => event.summary.includes('人类控制势力')));
});

test('RealtimeSimulationEngine submitCommandIntent 会创建 Mission 并随实时 tick 推进完成', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: {
                longitude: state.territories.Alpha.longitude,
                latitude: state.territories.Alpha.latitude,
            },
        }),
    ]);
    const beforeFactoryCount = state.territories.Alpha.civilian_factories ?? 0;

    const submitted = engine.submitCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        buildingType: 'civilian_factory',
        reason: '测试 Mission 建造链路。',
        durationMs: 2000,
    }, { createdBy: 'test' });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];

    assert.equal(mission.status, MISSION_STATUSES.PREPARING);
    assert.ok(submitted.worldEvents.some((event) => event.category === 'mission' && event.title.includes('创建 Mission')));

    const started = engine.advanceSimulation(submitted, 1000);
    assert.notEqual(started.totalWarSandbox.entities, submitted.totalWarSandbox.entities);
    assert.notEqual(started.totalWarSandbox.entities.byId.engineer_alpha, submitted.totalWarSandbox.entities.byId.engineer_alpha);
    assert.equal(started.totalWarSandbox.entities.byId.bystander_alpha, submitted.totalWarSandbox.entities.byId.bystander_alpha);
    assert.equal(submitted.totalWarSandbox.entities.byId.engineer_alpha.state, ENTITY_STATES.ASSIGNED);
    assert.equal(started.totalWarSandbox.entities.byId.engineer_alpha.state, ENTITY_STATES.BUILDING);
    assert.equal(started.totalWarSandbox.missions.byId[mission.id].status, MISSION_STATUSES.RUNNING);

    const completed = engine.advanceSimulation(started, 2500);
    assert.equal(completed.totalWarSandbox.missions.byId[mission.id].status, MISSION_STATUSES.COMPLETED);
    assert.equal(completed.territories.Alpha.civilian_factories, beforeFactoryCount + 1);
    assert.ok(completed.worldEvents.some((event) => event.category === 'mission' && event.summary.includes('已完成')));
});

test('RealtimeSimulationEngine submitCommandIntent 会拒绝非法 Mission 指令并保留结构化原因', () => {
    const { engine, state } = createRealtimeState();

    const submitted = engine.submitCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.MOVE,
        factionId: 'faction_1',
        sourceTerritories: ['missing'],
        targetTerritory: 'Bravo',
    }, { createdBy: 'test' });

    assert.equal(Object.keys(submitted.totalWarSandbox.missions.byId).length, 0);
    assert.equal(submitted.totalWarSandbox.commandIntents.recent[0].accepted, false);
    assert.ok(submitted.totalWarSandbox.commandIntents.recent[0].errors.length > 0);
    assert.ok(submitted.worldEvents.some((event) => event.category === 'mission' && event.title.includes('被拒绝')));
});
