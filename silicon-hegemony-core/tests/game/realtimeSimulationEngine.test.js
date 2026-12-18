import test from 'node:test';
import { createRealtimeState } from './realtimeEngineTestFixtures.js';
import assert from 'node:assert/strict';
import { ACTION_TYPES, REALTIME_RESOURCE_TUNING } from '../../src/game/constants.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    createWorldEntity,
    indexWorldEntities,
    MISSION_STATUSES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import { TECHNOLOGY_IDS } from '../../src/game/technologyCatalog.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';
import { REALTIME_RETENTION_LIMITS, RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState, START_LOCATION_SCOPE, START_LOCATION_SELECTION_MODE, START_MAP_SCOPE } from '../../src/game/utils.js';
import { buildGameMapViewSignature } from '../../src/store/renderSnapshotSelectors.js';

test('RealtimeSimulationEngine 初始化后不会进入旧的等待输入状态', () => {
    const { state } = createRealtimeState();

    assert.equal(state.gameStatus, 'realtime_running');
    assert.equal(state.turn.phase, 'realtime');
    assert.equal(state.turn.factionId, null);
    assert.notEqual(state.gameStatus, 'awaiting_ai_input');
    assert.notEqual(state.gameStatus, 'awaiting_human_input');
});

test('RealtimeSimulationEngine 重复 ensure 已就绪沙盘时不会触发全量重建', () => {
    const { engine, state } = createRealtimeState();
    const sandboxRef = state.totalWarSandbox;
    const entitiesRef = state.totalWarSandbox.entities;

    engine._ensureRealtimeState(state);

    assert.equal(state.totalWarSandbox, sandboxRef);
    assert.equal(state.totalWarSandbox.entities, entitiesRef);
});

test('RealtimeSimulationEngine 会按模拟时间推进 AP 和 AI eligibility', () => {
    const { engine, state } = createRealtimeState();
    state.factions.faction_1.actionPoints = 0;

    const beforeTick = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.actionPointTickMs - 1);
    assert.equal(beforeTick.factions.faction_1.actionPoints, 0);

    const advanced = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.actionPointTickMs);

    assert.equal(advanced.simulationTimeMs, REALTIME_RESOURCE_TUNING.actionPointTickMs);
    assert.equal(advanced.factions.faction_1.actionPoints, 1);
    assert.equal(advanced.gameStatus, 'realtime_running');
    assert.ok(Object.values(advanced.aiStates).some((aiState) => aiState.status === 'ready'));
});

test('advanceSimulation 无 Mission tick 会复用只读军事实体索引并隔离实时写入', () => {
    const { engine, state } = createRealtimeState();
    state.factions.faction_1.actionPoints = 0;
    const entitiesRef = state.totalWarSandbox.entities;
    const civilianJobsRef = state.totalWarSandbox.civilianJobs;
    const territoriesRef = state.territories;

    const advanced = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.actionPointTickMs);

    assert.equal(advanced.totalWarSandbox.entities, entitiesRef);
    assert.equal(advanced.territories, territoriesRef);
    assert.notEqual(advanced.totalWarSandbox.civilianJobs, civilianJobsRef);
    assert.equal(state.factions.faction_1.actionPoints, 0);
    assert.equal(advanced.factions.faction_1.actionPoints, 1);
});

test('RealtimeSimulationEngine 初始化使用新的资源与队列节奏', () => {
    const { state } = createRealtimeState();

    Object.values(state.factions).forEach((faction) => {
        assert.equal(faction.actionPoints, REALTIME_RESOURCE_TUNING.initialActionPoints);
        assert.equal(faction.actionPointCap, REALTIME_RESOURCE_TUNING.actionPointCap);
        assert.equal(faction.operationSlots, REALTIME_RESOURCE_TUNING.initialOperationSlots);
        assert.equal(faction.commandQueueCap, REALTIME_RESOURCE_TUNING.commandQueueCap);
        assert.equal(faction.money, REALTIME_RESOURCE_TUNING.initialMoney);
    });
});

test('RealtimeSimulationEngine 会推进现代经济 tick 并把资源短缺转成 world event', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.POWER] = 0;
    settlement.industry.power = 0;
    settlement.industry.civilian = 0;
    settlement.industry.military = 12;
    state.territories.Alpha.server_node_level = 5;
    state.territories.Alpha.civilian_factories = 0;
    state.territories.Alpha.factories = 8;

    const advanced = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.economyTickMs);
    const economy = advanced.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.ok(economy.shortages[RESOURCE_TYPES.POWER]);
    assert.ok(advanced.worldEvents.some((event) => (
        event.category === 'economy'
        && event.details?.resourceType === RESOURCE_TYPES.POWER
        && event.details?.settlementId === settlementId
    )));
});

test('RealtimeSimulationEngine economy tick 会补给冷却结束的防空拦截弹', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'air_defense_alpha',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: settlement.factionId,
            territoryId: 'Alpha',
            metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 0 },
        }),
    ]);

    const advanced = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.economyTickMs);
    const entity = advanced.totalWarSandbox.entities.byId.air_defense_alpha;
    const summary = advanced.totalWarSandbox.economy.bySettlementId[settlementId];

    assert.equal(entity.metadata.interceptorAmmo, 4);
    assert.equal(summary.interceptorResupply.ammunitionSpent, 4);
    assert.deepEqual(summary.interceptorResupply.resuppliedEntityIds, ['air_defense_alpha']);
    assert.ok(advanced.totalWarSandbox.economy.recent.some((event) => (
        event.type === 'interceptor_resupply'
        && event.resuppliedEntityIds.includes('air_defense_alpha')
        && event.ammunitionSpent === 4
    )));
});

test('RealtimeSimulationEngine economy tick 会克隆冻结的防空实体再补弹', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    settlement.industry.military = 0;
    const frozenAirDefense = createWorldEntity({
        id: 'air_defense_frozen',
        type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
        factionId: settlement.factionId,
        territoryId: 'Alpha',
        metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 0 },
    });
    Object.freeze(frozenAirDefense.metadata);
    Object.freeze(frozenAirDefense);
    state.totalWarSandbox.entities = indexWorldEntities([frozenAirDefense]);

    const advanced = engine.advanceSimulation(state, REALTIME_RESOURCE_TUNING.economyTickMs);
    const entity = advanced.totalWarSandbox.entities.byId.air_defense_frozen;

    assert.equal(entity.metadata.interceptorAmmo, 4);
    assert.notEqual(entity, frozenAirDefense);
});

test('RealtimeSimulationEngine supply tick 会驱动补给车装弹并生成物流事件', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 16;
    settlement.industry.military = 0;
    const frozenTruck = createWorldEntity({
        id: 'supply_truck_alpha',
        type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
        factionId: settlement.factionId,
        territoryId: 'Alpha',
        position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
    });
    Object.freeze(frozenTruck.metadata);
    Object.freeze(frozenTruck);
    state.totalWarSandbox.entities = indexWorldEntities([frozenTruck]);
    const supplyLogisticsRef = state.totalWarSandbox.supplyLogistics;

    const advanced = engine.advanceSimulation(state, 30000);
    const truck = advanced.totalWarSandbox.entities.byId.supply_truck_alpha;
    const event = advanced.totalWarSandbox.supplyLogistics.recent[0];

    assert.notEqual(advanced.totalWarSandbox.supplyLogistics, supplyLogisticsRef);
    assert.notEqual(truck, frozenTruck);
    assert.equal(truck.metadata.supplyCargo.amount, 8);
    assert.equal(truck.metadata.lastSupplyAction, 'loaded');
    assert.equal(event.type, 'supply_truck_loaded');
    assert.equal(event.truckId, 'supply_truck_alpha');
    assert.equal(event.settlementId, settlementId);
    assert.equal(event.ammunitionAmount, 8);
    assert.equal(advanced.worldEvents.some((worldEvent) => (
        worldEvent.category === 'logistics'
        && worldEvent.details?.logisticsEventId === event.id
        && worldEvent.details?.truckId === 'supply_truck_alpha'
    )), true);
});

test('RealtimeSimulationEngine 会串起补给车队库存转运和下一 economy tick 防空补弹', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    const sourceSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const targetSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Bravo;
    const sourceSettlement = state.totalWarSandbox.settlements.byId[sourceSettlementId];
    const targetSettlement = state.totalWarSandbox.settlements.byId[targetSettlementId];
    sourceSettlement.factionId = 'faction_1';
    targetSettlement.factionId = 'faction_1';
    sourceSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 12;
    sourceSettlement.industry.military = 0;
    targetSettlement.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] = 0;
    targetSettlement.storage[RESOURCE_TYPES.POWER] = 0;
    targetSettlement.storage[RESOURCE_TYPES.FUEL] = 0;
    targetSettlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = 0;
    targetSettlement.industry.military = 0;
    state.territories.Bravo.factories = 0;
    state.factions.faction_1.actionPoints = 10;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'supply_truck_alpha',
            type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            position: { longitude: state.territories.Alpha.longitude, latitude: state.territories.Alpha.latitude },
        }),
        createWorldEntity({
            id: 'air_defense_bravo',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_1',
            territoryId: 'Bravo',
            metadata: { interceptorAmmo: 0, interceptorCooldownUntilMs: 0 },
        }),
    ]);

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.MOVE_SUPPLY,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
        amount: 8,
        resource_type: RESOURCE_TYPES.MISSILE_AMMUNITION,
    }]);

    const mission = Object.values(submitted.totalWarSandbox.missions.byId)
        .find((item) => item.type === MISSION_TYPES.SUPPLY_CONVOY);
    assert.ok(mission);
    submitted.realtime.lastEconomyTickMs = 10000;
    let advanced = engine.advanceSimulation(submitted, 1000);
    advanced = engine.advanceSimulation(advanced, 12000);
    const completedMission = advanced.totalWarSandbox.missions.byId[mission.id];

    assert.equal(completedMission.status, MISSION_STATUSES.COMPLETED);
    assert.equal(completedMission.metadata.cargoReport.ok, true);
    assert.equal(completedMission.metadata.cargoReport.transferredAmount, 8);
    assert.equal(advanced.totalWarSandbox.settlements.byId[targetSettlementId].storage[RESOURCE_TYPES.MISSILE_AMMUNITION], 8);
    assert.equal(advanced.totalWarSandbox.entities.byId.air_defense_bravo.metadata.interceptorAmmo, 0);
    assert.ok(advanced.worldEvents.some((event) => (
        event.category === 'logistics'
        && event.details?.cargoReport?.targetSettlementId === targetSettlementId
    )));

    advanced = engine.advanceSimulation(advanced, REALTIME_RESOURCE_TUNING.economyTickMs);
    const resuppliedEntity = advanced.totalWarSandbox.entities.byId.air_defense_bravo;
    const targetSummary = advanced.totalWarSandbox.economy.bySettlementId[targetSettlementId];

    assert.equal(resuppliedEntity.metadata.interceptorAmmo, 4);
    assert.equal(resuppliedEntity.metadata.interceptorAmmoSourceSettlementId, targetSettlementId);
    assert.equal(targetSummary.interceptorResupply.ammunitionSpent, 4);
    assert.deepEqual(targetSummary.interceptorResupply.resuppliedEntityIds, ['air_defense_bravo']);
});

test('RealtimeSimulationEngine 会通过玩家研究动作推进科技树并生成 world event', () => {
    const { engine, state } = createRealtimeState();
    state.factions.faction_1.computing_power = 10000;

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.RESEARCH_TECHNOLOGY,
        technology_id: TECHNOLOGY_IDS.AI_COMMAND_ASSIST,
    }], {
        reasoningSummary: '玩家选择 AI 指挥辅助科技。',
    });
    const selected = engine.advanceSimulation(submitted, 1500);
    selected.factions.faction_1.technology.progressByTechnologyId[TECHNOLOGY_IDS.AI_COMMAND_ASSIST] = 108;
    const completed = engine.advanceSimulation(selected, REALTIME_RESOURCE_TUNING.researchTickMs);

    assert.ok(selected.factions.faction_1.technology.researching);
    assert.ok(completed.factions.faction_1.technology.completed.includes(TECHNOLOGY_IDS.AI_COMMAND_ASSIST));
    assert.ok(completed.worldEvents.some((event) => (
        event.category === 'technology'
        && event.details?.technologyId === TECHNOLOGY_IDS.AI_COMMAND_ASSIST
    )));
});

test('RealtimeSimulationEngine 暂停时不会推进 simulationTime', () => {
    const { engine, state } = createRealtimeState();
    state.isPaused = true;

    const advanced = engine.advanceSimulation(state, 10000);

    assert.equal(advanced.simulationTimeMs, 0);
    assert.equal(advanced.gameStatus, 'realtime_running');
});

test('开局地图范围规则不会在首个实时 tick 触发胜利', () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const scenarios = [
        {
            startScope: START_LOCATION_SCOPE.COUNTRY,
            selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
            countryName: 'Country One',
            mapScope: START_MAP_SCOPE.COUNTRY,
            expectedMapScope: START_MAP_SCOPE.WORLD,
        },
        {
            startScope: START_LOCATION_SCOPE.TERRITORY,
            selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
            territoryId: 'Charlie',
            mapScope: START_MAP_SCOPE.COUNTRY,
            expectedMapScope: START_MAP_SCOPE.COUNTRY,
        },
    ];

    scenarios.forEach((startLocationConfig) => {
        const state = engine.initializeState(createInitialGameState([
            { name: 'Faction One', isHuman: true },
            { name: 'Faction Two', isHuman: false },
        ], startLocationConfig));
        const advanced = engine.advanceSimulation(state, 10000);

        assert.equal(advanced.gameStatus, 'realtime_running');
        assert.equal(advanced.winner, null);
        assert.ok(Object.values(advanced.territories).some((territory) => territory.owner === 'faction_1'));
        assert.ok(Object.values(advanced.territories).some((territory) => territory.owner === 'faction_2'));
        if (startLocationConfig.expectedMapScope === START_MAP_SCOPE.COUNTRY) {
            assert.ok(advanced.mapDisplayTerritoryIds.length < Object.keys(advanced.territories).length);
        } else {
            assert.equal(advanced.mapDisplayTerritoryIds.length, Object.keys(advanced.territories).length);
        }
    });
});

test('submitAiDecision 会通过准入控制创建 operation 并在 job 到期后结算', () => {
    const { engine, state } = createRealtimeState();
    const target = Object.values(state.territories).find((territory) => territory.owner === 'faction_1');
    const submitted = engine.submitAiDecision(state, 'faction_1', {
        proposals: [{
            proposalId: 'build-civ-1',
            operationType: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
            priority: 90,
            params: { territory_id: target.id },
            reason: '补强经济。',
        }],
        reasoningSummary: '优先补强经济底盘。',
    });

    const runningOperation = Object.values(submitted.operations).find((operation) => operation.status === 'running');
    assert.equal(runningOperation.type, ACTION_TYPES.BUILD_CIVILIAN_FACTORY);
    assert.ok(runningOperation.decisionRecordId);
    assert.equal(submitted.factions.faction_1.actionPoints, state.factions.faction_1.actionPoints - 1);
    const decisionRecord = submitted.aiDecisionRecords[runningOperation.decisionRecordId];
    assert.equal(decisionRecord.accepted.length, 1);
    assert.equal(decisionRecord.operationIds[0], runningOperation.id);

    const completed = engine.advanceSimulation(submitted, 20000);
    const completedOperation = completed.operations[runningOperation.id];
    const completedRecord = completed.aiDecisionRecords[runningOperation.decisionRecordId];

    assert.equal(completedOperation.status, 'completed');
    assert.equal(completedRecord.status, 'resolved');
    assert.ok(completedRecord.outcomes.some((outcome) => outcome.status === 'completed'));
    assert.equal(completed.territories[target.id].civilian_factories, target.civilian_factories + 1);
    assert.ok(completed.worldEvents.some((event) => event.title.includes('完成 BUILD_CIVILIAN_FACTORY')));
});

test('攻击 operation 完成后会生成带 battle report details 的结构化事件', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Alpha.army = { regulars: 50000, militia: 0 };
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Bravo.army = { regulars: 5000, militia: 3000 };
    state.factions.faction_1.actionPoints = REALTIME_RESOURCE_TUNING.initialActionPoints;

    const submitted = engine.submitAiDecision(state, 'faction_1', {
        proposals: [{
            proposalId: 'attack-bravo',
            operationType: ACTION_TYPES.ATTACK,
            priority: 90,
            params: {
                from_territory_id: 'Alpha',
                to_territory_id: 'Bravo',
                army_to_send: { regulars: 12000, militia: 0 },
            },
            reason: '夺取相邻敌区。',
        }],
        reasoningSummary: '测试战斗事件。',
    });
    const operation = Object.values(submitted.operations).find((item) => item.proposalId === 'attack-bravo');
    const completed = engine.advanceSimulation(submitted, 60000);
    const battleEvent = completed.worldEvents.find((event) => event.operationId === operation.id && event.category === 'battle');

    assert.ok(battleEvent);
    assert.equal(battleEvent.details.operation.type, ACTION_TYPES.ATTACK);
    assert.equal(battleEvent.details.battleReport.type, 'BATTLE_REPORT');
    assert.ok(battleEvent.details.battleReport.outcome.summary.length > 0);
});

test('submitAiDecision 会把 AI commandIntents 转成 Mission 并记录反馈', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_bravo',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            position: {
                longitude: state.territories.Bravo.longitude,
                latitude: state.territories.Bravo.latitude,
            },
        }),
    ]);

    const submitted = engine.submitAiDecision(state, 'faction_2', {
        commandIntents: [{
            intentId: 'ai_build_1',
            type: COMMAND_INTENT_TYPES.BUILD,
            territoryId: 'Bravo',
            buildingType: 'civilian_factory',
            priority: 90,
            reason: 'AI 补强经济实体。',
        }],
        proposals: [],
        reasoningSummary: 'AI 使用 Mission 建造经济设施。',
    });
    const mission = Object.values(submitted.totalWarSandbox.missions.byId)[0];
    const decisionRecord = submitted.aiDecisionRecords[submitted.aiStates.faction_2.lastDecisionRecordId];

    assert.equal(mission.type, 'CONSTRUCT_BUILDING');
    assert.deepEqual(mission.assignedEntityIds, ['engineer_bravo']);
    assert.equal(submitted.factions.faction_2.actionPoints, state.factions.faction_2.actionPoints - 1);
    assert.deepEqual(decisionRecord.missionIds, [mission.id]);
    assert.equal(decisionRecord.commandIntents[0].status, 'accepted');
    assert.ok(decisionRecord.accepted.some((item) => item.missionId === mission.id));
    assert.ok(submitted.worldEvents.some((event) => event.title.includes('创建 1 个 Mission')));
});

test('submitAiDecision 会把非法 AI command intent 记录为 rejected', () => {
    const { engine, state } = createRealtimeState();

    const submitted = engine.submitAiDecision(state, 'faction_2', {
        commandIntents: [{
            intentId: 'bad_move',
            type: COMMAND_INTENT_TYPES.MOVE,
            sourceTerritories: ['missing'],
            targetTerritory: 'Alpha',
            priority: 80,
        }],
        proposals: [],
        reasoningSummary: 'AI 输出了非法 Mission。',
    });
    const decisionRecord = submitted.aiDecisionRecords[submitted.aiStates.faction_2.lastDecisionRecordId];

    assert.equal(Object.keys(submitted.totalWarSandbox.missions.byId).length, 0);
    assert.equal(decisionRecord.status, 'rejected');
    assert.equal(decisionRecord.commandIntents[0].status, 'rejected');
    assert.ok(decisionRecord.rejected[0].reason.includes('source territory does not exist'));
    assert.ok(submitted.worldEvents.some((event) => event.title.includes('AI Mission 指令被拒绝')));
});

test('RealtimeSimulationEngine AI eligibility 会跳过玩家控制势力', () => {
    const { engine, state } = createRealtimeState();
    state.factions.faction_1.actionPoints = 10;
    state.aiStates.faction_2.status = 'cooldown';
    state.aiStates.faction_2.cooldownUntilMs = 999999;

    const advanced = engine.advanceSimulation(state, 10000);

    assert.notEqual(advanced.aiStates.faction_1.status, 'ready');
    assert.equal(advanced.aiStates.faction_2.status, 'cooldown');
});

test('RealtimeSimulationEngine 默认采用跨势力并发与单势力内串行 AI 调度', () => {
    const { engine, state } = createRealtimeState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
        { name: 'Faction Three', isHuman: false },
        { name: 'Faction Four', isHuman: false },
    ]);

    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_3';
    state.territories.Delta = {
        ...state.territories.Charlie,
        id: 'Delta',
        name: 'Delta',
        owner: 'faction_4',
    };
    Object.values(state.aiStates).forEach((aiState) => {
        aiState.status = 'idle';
        aiState.cooldownUntilMs = 0;
    });
    Object.values(state.factions).forEach((faction) => {
        faction.actionPoints = 4;
    });

    assert.equal(state.realtime.maxConcurrentAiThinking, null);

    const parallel = engine.advanceSimulation(state, 1000);
    const parallelReady = Object.values(parallel.aiStates)
        .filter((aiState) => aiState.status === 'ready')
        .map((aiState) => aiState.factionId)
        .sort();
    assert.deepEqual(parallelReady, ['faction_2', 'faction_3', 'faction_4']);
    assert.equal(parallel.aiStates.faction_2.queuePosition, 0);
    assert.equal(parallel.aiStates.faction_3.queuePosition, 0);
    assert.equal(parallel.aiStates.faction_4.queuePosition, 0);

    // 单势力内部保持单飞串行：已在 thinking 中的势力在后续 tick 不被重置，其余势力可继续保持并发就绪。
    const thinking = engine.markAiThinking(parallel, 'faction_2', { source: 'llm' });
    const afterTick = engine.advanceSimulation(thinking, 500);
    assert.equal(afterTick.aiStates.faction_2.status, 'thinking');
    assert.equal(afterTick.aiStates.faction_3.status, 'ready');
    assert.equal(afterTick.aiStates.faction_4.status, 'ready');

    // 显式指定并发上限为 1 时仍兼容全局单槽串行排队及 queuePosition 计算。
    const serialState = {
        ...state,
        realtime: {
            ...state.realtime,
            maxConcurrentAiThinking: 1,
        },
    };
    const serialAdvanced = engine.advanceSimulation(serialState, 1000);
    const serialReadyIds = Object.values(serialAdvanced.aiStates)
        .filter((aiState) => aiState.status === 'ready')
        .map((aiState) => aiState.factionId);

    assert.deepEqual(serialReadyIds, ['faction_2']);
    assert.equal(serialAdvanced.aiStates.faction_2.queuePosition, 0);
    assert.equal(serialAdvanced.aiStates.faction_3.status, 'idle');
    assert.equal(serialAdvanced.aiStates.faction_3.queuePosition, 1);
    assert.equal(serialAdvanced.aiStates.faction_4.status, 'idle');
    assert.equal(serialAdvanced.aiStates.faction_4.queuePosition, 2);
});

test('RealtimeSimulationEngine AI eligibility 会被数据中心电力瓶颈延后', () => {
    const { engine, state } = createRealtimeState();
    state.territories.Bravo.owner = 'faction_2';
    state.factions.faction_2.actionPoints = 4;
    state.aiStates.faction_2.status = 'idle';
    state.aiStates.faction_2.cooldownUntilMs = 1000;
    state.totalWarSandbox.economy.byFactionId.faction_2 = {
        factionId: 'faction_2',
        shortages: {
            [RESOURCE_TYPES.POWER]: { count: 1, maxSeverity: 1 },
        },
    };

    const delayed = engine.advanceSimulation(state, 1000);
    assert.equal(delayed.simulationTimeMs, 1000);
    assert.equal(delayed.aiStates.faction_2.status, 'idle');
    assert.equal(delayed.aiStates.faction_2.aiComputeReadiness.applies, true);
    assert.equal(delayed.aiStates.faction_2.aiComputeReadiness.extraDelayMs, 12000);
    assert.equal(delayed.aiStates.faction_2.aiComputeReadiness.effectiveEligibleAtMs, 13000);

    const ready = engine.advanceSimulation(delayed, 12000);
    assert.equal(ready.simulationTimeMs, 13000);
    assert.equal(ready.aiStates.faction_2.status, 'ready');
});

test('RealtimeSimulationEngine AI eligibility 会尊重显式并发上限', () => {
    const { engine, state } = createRealtimeState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
        { name: 'Faction Three', isHuman: false },
        { name: 'Faction Four', isHuman: false },
    ]);

    state.realtime.maxConcurrentAiThinking = 2;
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_3';
    state.territories.Delta = {
        ...state.territories.Charlie,
        id: 'Delta',
        name: 'Delta',
        owner: 'faction_4',
    };
    Object.values(state.aiStates).forEach((aiState) => {
        aiState.status = 'idle';
        aiState.cooldownUntilMs = 0;
    });
    Object.values(state.factions).forEach((faction) => {
        faction.actionPoints = 4;
    });

    const advanced = engine.advanceSimulation(state, 1000);
    const readyAiFactionIds = Object.values(advanced.aiStates)
        .filter((aiState) => aiState.status === 'ready')
        .map((aiState) => aiState.factionId);

    assert.equal(readyAiFactionIds.length, 2);
    assert.deepEqual(readyAiFactionIds, ['faction_2', 'faction_3']);
});

test('submitAiDecision 会记录 deferred 和 rejected proposal，并生成热点', () => {
    const { engine, state } = createRealtimeState();
    const ownTerritory = Object.values(state.territories).find((territory) => territory.owner === 'faction_1');
    state.factions.faction_1.actionPoints = 0;

    const submitted = engine.submitAiDecision(state, 'faction_1', {
        proposals: [
            {
                proposalId: 'defer-build',
                operationType: ACTION_TYPES.BUILD_FACTORY,
                priority: 80,
                params: { territory_id: ownTerritory.id },
                reason: '行动点不足时应推迟。',
            },
            {
                proposalId: 'reject-build',
                operationType: ACTION_TYPES.BUILD_FACTORY,
                priority: 70,
                params: { territory_id: 'missing-territory' },
                reason: '非法目标应拒绝。',
            },
        ],
        reasoningSummary: '测试准入反馈。',
    });

    const record = Object.values(submitted.aiDecisionRecords).find((item) => item.reasoningSummary === '测试准入反馈。');
    assert.equal(record.accepted.length, 0);
    assert.equal(record.deferred.length, 1);
    assert.equal(record.rejected.length, 1);
    assert.ok(submitted.worldEvents.some((event) => event.decisionRecordId === record.id));
    assert.ok(submitted.hotspots.length > 0);
});

test('国家聚焦地图会拒绝 AI 提交的战区外 operation', () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country One',
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Alpha',
    }));

    const submitted = engine.submitAiDecision(state, 'faction_1', {
        proposals: [
            {
                proposalId: 'scout-inside',
                operationType: ACTION_TYPES.SCOUT,
                priority: 90,
                params: { territory_id: 'Bravo' },
                reason: '侦察战区内敌情。',
            },
            {
                proposalId: 'scout-outside',
                operationType: ACTION_TYPES.SCOUT,
                priority: 80,
                params: { territory_id: 'Charlie' },
                reason: '错误地侦察战区外目标。',
            },
        ],
        reasoningSummary: '测试国家聚焦战区准入。',
    });

    const record = Object.values(submitted.aiDecisionRecords)
        .find((item) => item.reasoningSummary === '测试国家聚焦战区准入。');

    assert.equal(record.accepted.length, 1);
    assert.equal(record.accepted[0].proposalId, 'scout-inside');
    assert.equal(record.rejected.length, 1);
    assert.equal(record.rejected[0].proposalId, 'scout-outside');
    assert.match(record.rejected[0].reason, /国家聚焦战区外/);
    assert.ok(Object.values(submitted.operations).every((operation) => operation.action.territory_id !== 'Charlie'));
});

test('job 完成校验失败会回写 decision record outcome', () => {
    const { engine, state } = createRealtimeState();
    const target = Object.values(state.territories).find((territory) => territory.owner === 'faction_1');
    const submitted = engine.submitAiDecision(state, 'faction_1', {
        proposals: [{
            proposalId: 'build-fail',
            operationType: ACTION_TYPES.BUILD_FACTORY,
            priority: 90,
            params: { territory_id: target.id },
            reason: '测试执行期失败。',
        }],
        reasoningSummary: '准备触发执行期失败。',
    });
    const operation = Object.values(submitted.operations).find((item) => item.proposalId === 'build-fail');
    submitted.territories[target.id].owner = 'faction_2';

    const advanced = engine.advanceSimulation(submitted, 20000);
    const record = advanced.aiDecisionRecords[operation.decisionRecordId];

    assert.equal(advanced.operations[operation.id].status, 'failed');
    assert.equal(record.status, 'has_failure');
    assert.ok(record.outcomes.some((outcome) => outcome.status === 'failed'));
});

test('world event dedupe 会合并短时间重复 AI failure', () => {
    const { engine, state } = createRealtimeState();
    const first = engine.markAiFailure(state, 'faction_1', '测试失败。');
    const second = engine.markAiFailure(first, 'faction_1', '测试失败。');
    const failureEvents = second.worldEvents.filter((event) => event.dedupeKey === 'ai_failure:faction_1');

    assert.equal(failureEvents.length, 1);
    assert.equal(failureEvents[0].repeatCount, 2);
});

test('RealtimeSimulationEngine 会归档过量终态 operations 和 jobs，避免长局状态无限增长', () => {
    const { engine, state } = createRealtimeState();
    const totalTerminalRecords = REALTIME_RETENTION_LIMITS.terminalOperations + 25;

    for (let index = 0; index < totalTerminalRecords; index += 1) {
        const operationId = `old_op_${index}`;
        const jobId = `old_job_${index}`;
        state.operations[operationId] = {
            id: operationId,
            type: ACTION_TYPES.SCOUT,
            status: 'completed',
            factionId: 'faction_1',
            action: { type: ACTION_TYPES.SCOUT, territory_id: 'Alpha' },
            createdAtMs: index,
            completedAtMs: index,
        };
        state.jobs[jobId] = {
            id: jobId,
            operationId,
            factionId: 'faction_1',
            status: 'completed',
            action: { type: ACTION_TYPES.SCOUT, territory_id: 'Alpha' },
            createdAtMs: index,
            endsAtMs: index,
        };
    }

    const advanced = engine.advanceSimulation(state, 1000);

    assert.equal(Object.keys(advanced.operations).length, REALTIME_RETENTION_LIMITS.terminalOperations);
    assert.equal(Object.keys(advanced.jobs).length, REALTIME_RETENTION_LIMITS.terminalJobs);
    assert.equal(advanced.realtime.operationArchives.length, 25);
    assert.equal(advanced.realtime.jobArchives.length, 25);
    assert.equal(advanced.realtime.operationArchives[0].id, 'old_op_24');
    assert.equal(advanced.realtime.jobArchives[0].id, 'old_job_24');
});

test('决策路径递增渲染修订号，避免地图实体层因签名短路而渲染陈旧', () => {
    // 回归护栏：cloneStateForDecision 曾在注释里假定"决策路径不改实体/任务"，
    // 因此沿用既有 entityRevision。实际玩家部署 / AI 建 Mission 都会写 entities.byId，
    // 而地图 updateEntityPoints 的签名就是 `rev:<entityRevision>`，修订号不变即跳过重建，
    // 导致最长约 1 秒（下一个 tick 前）的渲染陈旧。
    const { engine, state } = createRealtimeState();

    const before = engine.advanceSimulation(state, 1000);
    const revisionBefore = before.totalWarSandbox.render.entityRevision;
    const missionRevisionBefore = before.totalWarSandbox.render.missionRevision;
    const entityCountBefore = Object.keys(before.totalWarSandbox.entities.byId).length;

    const deployed = engine.submitPlayerOperations(before, 'faction_1', [
        { type: ACTION_TYPES.DEPLOY_ENTITY, territory_id: 'Alpha', entity_type: 'infantry', count: 3 },
    ], { manual: true });

    const entityCountAfter = Object.keys(deployed.totalWarSandbox.entities.byId).length;
    assert.ok(entityCountAfter > entityCountBefore, '部署应新增实体');
    assert.ok(
        deployed.totalWarSandbox.render.entityRevision > revisionBefore,
        '实体变化必须递增 entityRevision，否则地图会跳过重建',
    );
    assert.ok(
        deployed.totalWarSandbox.render.missionRevision > missionRevisionBefore,
        '决策路径也可能建 Mission，故 missionRevision 同步递增',
    );

    // 地图 selector 的签名必须随之变化，React 侧才会把新数据推给地图。
    assert.notEqual(
        buildGameMapViewSignature(deployed, 'POLITICAL', null),
        buildGameMapViewSignature(before, 'POLITICAL', null),
    );
});

test('决策入口不修改输入状态的渲染修订号（保持不可变契约）', () => {
    const { engine, state } = createRealtimeState();
    const input = engine.advanceSimulation(state, 1000);
    const snapshot = JSON.stringify(input.totalWarSandbox.render);

    engine.submitPlayerOperations(input, 'faction_1', [
        { type: ACTION_TYPES.DEPLOY_ENTITY, territory_id: 'Alpha', entity_type: 'infantry', count: 1 },
    ], { manual: true });

    assert.equal(JSON.stringify(input.totalWarSandbox.render), snapshot);
});
