import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import {
    CIVILIAN_AGENT_STATES,
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_TYPES,
    createEmptyTotalWarSandboxState,
} from '../../src/game/totalWarSandboxSchema.js';
import { advanceCivilianSimulation } from '../../src/game/totalWarSandboxCivilianSystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createRealtimeState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]));
    return { engine, state };
}

test('advanceCivilianSimulation 会为城市自动排队并启动本地规则工作', () => {
    const { state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage.food = 0;

    const result = advanceCivilianSimulation(state, 1000, { nowMs: 1000 });
    const jobs = Object.values(state.totalWarSandbox.civilianJobs.byId)
        .filter((job) => job.settlementId === settlementId);
    const agents = state.totalWarSandbox.agents.bySettlementId[settlementId]
        .map((agentId) => state.totalWarSandbox.agents.byId[agentId]);

    assert.ok(result.events.some((event) => (
        event.type === 'civilian_job_queued'
        && event.settlementId === settlementId
        && event.jobType === CIVILIAN_JOB_TYPES.GATHER_FOOD
    )));
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].type, CIVILIAN_JOB_TYPES.GATHER_FOOD);
    assert.equal(jobs[0].status, CIVILIAN_JOB_STATUSES.RUNNING);
    assert.equal(jobs[0].assignedAgentIds.length, 1);
    assert.ok(agents.some((agent) => agent.state === CIVILIAN_AGENT_STATES.WORKING && agent.jobId === jobs[0].id));
});

test('RealtimeSimulationEngine 会推进城市工作完成并转成 world event', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.storage.food = 0;
    const beforeFood = settlement.storage.food;

    const started = engine.advanceSimulation(state, 1000);
    const runningJob = Object.values(started.totalWarSandbox.civilianJobs.byId)
        .find((job) => job.settlementId === settlementId);
    assert.equal(runningJob.status, CIVILIAN_JOB_STATUSES.RUNNING);

    const completed = engine.advanceSimulation(started, 15000);
    const completedJob = completed.totalWarSandbox.civilianJobs.byId[runningJob.id];
    const completedSettlement = completed.totalWarSandbox.settlements.byId[settlementId];
    const assignedAgent = completed.totalWarSandbox.agents.byId[runningJob.assignedAgentIds[0]];

    assert.equal(completedJob.status, CIVILIAN_JOB_STATUSES.COMPLETED);
    assert.ok(completed.totalWarSandbox.civilianEvents.recent.some((event) => (
        event.type === 'civilian_job_completed'
        && event.jobId === runningJob.id
    )));
    assert.ok(completedSettlement.storage.food > beforeFood);
    assert.notEqual(assignedAgent.jobId, runningJob.id);
    assert.ok([
        CIVILIAN_AGENT_STATES.IDLE,
        CIVILIAN_AGENT_STATES.WORKING,
        CIVILIAN_AGENT_STATES.RESTING,
    ].includes(assignedAgent.state));
    assert.ok(completed.worldEvents.some((event) => (
        event.category === 'settlement'
        && event.details?.jobId === runningJob.id
        && event.summary.includes('completed')
    )));
});

test('advanceCivilianSimulation 直接调用时会补齐缺失的 realtime 和 civilian 根', () => {
    const state = {
        simulationTimeMs: 0,
        territories: {},
        totalWarSandbox: createEmptyTotalWarSandboxState(),
    };

    const result = advanceCivilianSimulation(state, 1000);

    assert.deepEqual(result.events, []);
    assert.equal(state.realtime.nextCivilianJobId, 1);
    assert.deepEqual(state.totalWarSandbox.civilianEvents.recent, []);
    assert.deepEqual(state.totalWarSandbox.civilianJobs.byId, {});
});

test('关闭世界自演化后引擎不再自动生成 civilian job', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    state.totalWarSandbox.settlements.byId[settlementId].storage.food = 0;
    state.aiControls = { ...state.aiControls, worldAutonomyEnabled: false };

    const advanced = engine.advanceSimulation(state, 1000);
    const jobs = Object.values(advanced.totalWarSandbox.civilianJobs.byId ?? {});

    assert.equal(jobs.length, 0, '关闭世界自演化后不应自动排队任何 civilian job');
});

test('开启世界自演化时引擎仍会自动生成 civilian job（回归保护）', () => {
    const { engine, state } = createRealtimeState();
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    state.totalWarSandbox.settlements.byId[settlementId].storage.food = 0;
    state.aiControls = { ...state.aiControls, worldAutonomyEnabled: true };

    const advanced = engine.advanceSimulation(state, 1000);
    const jobs = Object.values(advanced.totalWarSandbox.civilianJobs.byId ?? {});

    assert.ok(jobs.length > 0, '开启世界自演化后应恢复自动 job 生成');
});
