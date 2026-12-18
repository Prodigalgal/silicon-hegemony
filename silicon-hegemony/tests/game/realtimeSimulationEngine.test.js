import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES, REALTIME_RESOURCE_TUNING } from '../../src/game/constants.js';
import {
    START_LOCATION_SCOPE,
    START_MAP_SCOPE,
    START_LOCATION_SELECTION_MODE,
    createInitialGameState,
} from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createRealtimeState() {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

test('RealtimeSimulationEngine 初始化后不会进入旧的等待输入状态', () => {
    const { state } = createRealtimeState();

    assert.equal(state.gameStatus, 'realtime_running');
    assert.equal(state.turn.phase, 'realtime');
    assert.equal(state.turn.factionId, null);
    assert.notEqual(state.gameStatus, 'awaiting_ai_input');
    assert.notEqual(state.gameStatus, 'awaiting_human_input');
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

test('RealtimeSimulationEngine 暂停时不会推进 simulationTime', () => {
    const { engine, state } = createRealtimeState();
    state.isPaused = true;

    const advanced = engine.advanceSimulation(state, 10000);

    assert.equal(advanced.simulationTimeMs, 0);
    assert.equal(advanced.gameStatus, 'realtime_running');
});

test('国家聚焦地图不会在首个实时 tick 触发开局胜利', () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const scenarios = [
        {
            startScope: START_LOCATION_SCOPE.COUNTRY,
            selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
            countryName: 'Country One',
            mapScope: START_MAP_SCOPE.COUNTRY,
        },
        {
            startScope: START_LOCATION_SCOPE.TERRITORY,
            selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
            territoryId: 'Charlie',
            mapScope: START_MAP_SCOPE.COUNTRY,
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
        assert.ok(advanced.mapDisplayTerritoryIds.length < Object.keys(advanced.territories).length);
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

test('submitPlayerOperations 会创建玩家 decision record 并写入实时 operation 队列', () => {
    const { engine, state } = createRealtimeState();
    const target = Object.values(state.territories).find((territory) => territory.owner === 'faction_1');

    const submitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
        territory_id: target.id,
    }], {
        reasoningSummary: '玩家提交 1 个实时指令。',
        reason: '玩家手动提交。',
        objective: '补强经济。',
    });

    const runningOperation = Object.values(submitted.operations).find((operation) => operation.status === 'running');
    assert.equal(runningOperation.type, ACTION_TYPES.BUILD_CIVILIAN_FACTORY);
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

test('RealtimeSimulationEngine AI eligibility 会跳过玩家控制势力', () => {
    const { engine, state } = createRealtimeState();
    state.factions.faction_1.actionPoints = 10;
    state.aiStates.faction_2.status = 'cooldown';
    state.aiStates.faction_2.cooldownUntilMs = 999999;

    const advanced = engine.advanceSimulation(state, 10000);

    assert.notEqual(advanced.aiStates.faction_1.status, 'ready');
    assert.equal(advanced.aiStates.faction_2.status, 'cooldown');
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
