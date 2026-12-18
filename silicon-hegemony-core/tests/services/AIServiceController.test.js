import test from 'node:test';
import assert from 'node:assert/strict';
import { configureStore } from '@reduxjs/toolkit';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { buildFactionPlanOptions } from '../../src/game/factionPlanOptions.js';
import {
    COMMAND_INTENT_TYPES,
    UNIT_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import {
    buildFallbackUnavailableReason,
    createFallbackDecision,
} from '../../src/services/aiFallbackDecision.js';
import {
    AIServiceController,
    DEFAULT_LLM_FALLBACK_FAILURE_THRESHOLD,
    isFatalLlmUnavailableError,
    isLlmDecisionEnabled,
} from '../../src/services/AIServiceController.js';
import { createTimeoutError } from '../../src/services/llmErrors.js';
import { buildEndpointReviewKey, shouldReviewEndpoint } from '../../src/ai/endpoint/aiEndpointRequest.js';
import gameReducer, { gameStarted, markAiThinking } from '../../src/store/gameSlice.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('己方任务阶段和运单受阻会触发复核，敌方任务和路点抖动保持原节拍', () => {
    const own = { id: 2, factionId: 'own', state: 'advancing', waypointIndex: 1 };
    const enemy = { id: 4, factionId: 'enemy', state: 'advancing' };
    const convoy = { id: 5, factionId: 'own', shipment: {} };
    const state = { battlefieldSummary: { corps: [own, enemy], convoys: [convoy] } };
    const key = () => buildEndpointReviewKey(state, 'own', [{ id: 'option' }]);
    const config = { aiExecutionMode: 'api', model: 'mock' };
    const previous = { requestedAtMs: 10_000, config, reviewKey: key() };
    enemy.state = 'retreating';
    own.waypointIndex = 2;
    assert.equal(key(), previous.reviewKey);
    assert.equal(shouldReviewEndpoint(previous, config, key(), 12_500), false);
    own.state = 'engaging';
    own.phaseDecision = { reason: 'enemy_contact' };
    assert.equal(shouldReviewEndpoint(previous, config, key(), 11_000), false);
    assert.equal(shouldReviewEndpoint(previous, config, key(), 12_500), true);
    const engaged = key();
    convoy.shipment.routeReplans = 1;
    assert.notEqual(key(), engaged);
    const replanned = key();
    convoy.shipment.reason = 'route_interrupted';
    assert.notEqual(key(), replanned);
});

test('本地 fallback command intent 会跟随 EN 界面输出英文自然语言', () => {
    installMockTerritoryCatalog();
    const decision = createFallbackDecision(
        'faction_1',
        {
            factions: {
                faction_1: { id: 'faction_1', money: 1000 },
            },
            territories: {
                Alpha: {
                    id: 'Alpha',
                    name: 'Alpha',
                    owner: 'faction_1',
                    civilian_factories: 1,
                },
            },
            totalWarSandbox: {
                entities: indexWorldEntities([
                    createWorldEntity({
                        id: 'engineer_alpha',
                        type: UNIT_ENTITY_TYPES.ENGINEER,
                        factionId: 'faction_1',
                        territoryId: 'Alpha',
                    }),
                ]),
                missions: { byId: {} },
            },
        },
        buildFallbackUnavailableReason('apiKey', 'Faction One', 'en'),
        'en',
    );

    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(decision.commandIntents[0].buildingType, 'civilian_factory');
    assert.match(decision.commandIntents[0].reason, /Local rules prioritized/);
    assert.match(decision.memoryPatch.shortTermObjective, /local economy/);
    assert.match(decision.reasoningSummary, /local rule command intents/i);
});

test('本地 fallback command intent 默认保持中文自然语言', () => {
    installMockTerritoryCatalog();
    const decision = createFallbackDecision(
        'faction_1',
        {
            factions: {
                faction_1: { id: 'faction_1', money: 1000 },
            },
            territories: {
                Alpha: {
                    id: 'Alpha',
                    name: 'Alpha',
                    owner: 'faction_1',
                    civilian_factories: 1,
                },
            },
            totalWarSandbox: {
                entities: indexWorldEntities([
                    createWorldEntity({
                        id: 'engineer_alpha',
                        type: UNIT_ENTITY_TYPES.ENGINEER,
                        factionId: 'faction_1',
                        territoryId: 'Alpha',
                    }),
                ]),
                missions: { byId: {} },
            },
        },
        buildFallbackUnavailableReason('config', 'Faction One', 'zh'),
    );

    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(decision.commandIntents[0].buildingType, 'civilian_factory');
    assert.match(decision.commandIntents[0].reason, /本地规则优先/);
    assert.match(decision.memoryPatch.shortTermObjective, /本地经济/);
    assert.match(decision.reasoningSummary, /本地规则 command intent/);
});

test('fallback reason 覆盖关闭 LLM 与请求失败模式', () => {
    assert.match(
        buildFallbackUnavailableReason('disabled', 'Faction One', 'en'),
        /LLM strategy is disabled/,
    );
    assert.match(
        buildFallbackUnavailableReason('requestFailed', '势力一', 'zh'),
        /LLM 请求失败/,
    );
});

test('isLlmDecisionEnabled 会识别关闭 LLM 的 AI 配置', () => {
    assert.equal(isLlmDecisionEnabled({}), true);
    assert.equal(isLlmDecisionEnabled({ llmEnabled: false }), false);
    assert.equal(isLlmDecisionEnabled({ aiExecutionMode: 'local_rules' }), false);
});

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

async function waitUntil(predicate, label = 'condition') {
    for (let i = 0; i < 60; i += 1) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`Timed out waiting for ${label}`);
}

function createControllerTestStore({ pixelSandbox = false, aiControls = null } = {}) {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const factions = [
        { name: 'Player', isHuman: true },
        { name: 'AI Two', isHuman: false },
        { name: 'AI Three', isHuman: false },
    ];
    const initial = engine.initializeState(pixelSandbox ? buildProceduralCampaignGameState(factions, {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'ENDPOINT-PLAN-REGRESSION',
    }) : createInitialGameState(factions, undefined, {}));

    if (aiControls) initial.aiControls = { ...initial.aiControls, ...aiControls };
    const testStore = configureStore({
        reducer: { game: gameReducer },
        middleware: (getDefault) => getDefault({ immutableCheck: false, serializableCheck: false }),
    });
    testStore.dispatch(gameStarted(initial));
    AIServiceController.resetSession();
    AIServiceController.init({ dispatch: testStore.dispatch, getState: testStore.getState });
    return testStore;
}

test('explicitly disabled model records a real local civic decision even without a provider', async (t) => {
    t.mock.method(console, 'log', () => {});
    const store = createControllerTestStore({ pixelSandbox:true, aiControls:{
        llmStrategyEnabled:false, localFactionPlannerEnabled:true, worldAutonomyEnabled:false,
    } });
    const state = () => store.getState().game.game;
    const sessionId = state().battlefieldSessionId;
    AIServiceController.setAiConfigurations({});
    AIServiceController.setDecisionRunner(async () => assert.fail('a disabled model must not be requested'));
    t.after(() => {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
        disposeBattlefieldSimulation(sessionId);
    });
    assert.deepEqual(await AIServiceController.generateRealtimeDecision('faction_2', state(), { ignoreCooldown:true }),
        { ok:true, source:'local_rule' });
    const record = Object.values(state().aiDecisionRecords).filter(r=>r.factionId==='faction_2').at(-1);
    assert.equal(record.source,'local_rule');
    assert.ok(record.civicReview);
});

function makeStubAiResult(summary = 'stub decision') {
    return {
        decision: {
            proposals: [],
            commandIntents: [],
            reasoningSummary: summary,
        },
        meta: {
            source: 'llm',
            model: 'mock-model',
            providerLabel: 'Mock',
            reasoningEffort: 'low',
            thinkingTrace: '',
            latencyMs: 5,
        },
    };
}

function createPixelEndpointFixture(t) {
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    const store = createControllerTestStore({ pixelSandbox: true });
    const state = () => store.getState().game.game;
    const sessionId = state().battlefieldSessionId;
    const previousWatchdog = AIServiceController.hardDecisionWatchdogMs;
    AIServiceController.setAiConfigurations({
        faction_1: { model: 'adviser', apiKey: 'test-key' },
        faction_2: { model: 'initial-model', apiKey: 'test-key' },
    });
    t.after(() => {
        AIServiceController.hardDecisionWatchdogMs = previousWatchdog;
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
        disposeBattlefieldSimulation(sessionId);
    });
    return { store, state, decide: () => AIServiceController.generateRealtimeDecision('faction_2', state(), { ignoreCooldown: true }) };
}

test('像素端点只能选择己方候选，报告建议不改玩家状态', async (t) => {
    const { state, decide } = createPixelEndpointFixture(t);
    assert.ok(buildFactionPlanOptions(state(), 'faction_1').length > 1);
    const player = state().factions.faction_1;
    const denied = await AIServiceController.generateRealtimeDecision(player.id, state());
    assert.deepEqual(denied, { skipped: true, reason: 'inactive_faction' });
    let research;
    AIServiceController.setDecisionRunner(async (_config, prompt) => {
        const request = JSON.parse(prompt);
        assert.equal(request.Board.faction.id, 'faction_2');
        research = request.PlanOptions.find((option) => option.type === 'RESEARCH');
        assert.ok(research);
        return {
            meta: { source: 'llm', model: 'initial-model' },
            decision: {
                optionId: research.id, reasoningSummary: '先研究',
                memoryPatch: { notes: ['unauthorized patch'] },
                proposals: [{ operationType: 'CHOOSE_DOCTRINE', params: { doctrine: 'TECHNOCRACY' } }],
            },
        };
    });
    assert.deepEqual(await decide(), { ok: true, source: 'llm' });
    assert.equal(state().factions.faction_2.technology.researching.technologyId, research.technologyId);
    assert.equal(state().factions.faction_2.doctrine, null);
    assert.ok(!state().aiMemories.faction_2?.notes?.includes('unauthorized patch'));
    assert.deepEqual(state().factions.faction_1, player);
});

test('像素端点拒绝过期计划，超时当轮启用本地并丢弃迟到应答', async (t) => {
    const { store, state, decide } = createPixelEndpointFixture(t);
    const delayed = createDeferred();
    let received;
    AIServiceController.setDecisionRunner(async (_config, prompt) => {
        received = JSON.parse(prompt);
        return delayed.promise;
    });
    const pending = decide();
    await waitUntil(() => received, 'sandbox plan request');
    store.dispatch(gameStarted({ ...state(), simulationTimeMs: state().simulationTimeMs + 91_000 }));
    delayed.resolve({ decision: { optionId: 'continue', reasoningSummary: 'expired reply' }, meta: { source: 'llm' } });
    const expired = await pending;
    assert.equal(expired.ok, false);
    assert.equal(state().aiStates.faction_2.lastDecisionSource, 'fallback');
    assert.equal(state().aiStates.faction_2.lastError, 'expired_plan');

    AIServiceController.hardDecisionWatchdogMs = 20;
    const timedOut = createDeferred();
    let signal;
    AIServiceController.setDecisionRunner((_config, _prompt, opts) => {
        signal = opts.signal;
        return timedOut.promise;
    });
    const timeout = await decide();
    assert.equal(timeout.ok, false);
    assert.equal(signal.aborted, true);
    assert.equal(state().aiStates.faction_2.lastDecisionSource, 'fallback');
    const decisionIds = Object.keys(state().aiDecisionRecords);
    timedOut.resolve({ decision: { optionId: 'continue' }, meta: { source: 'llm' } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(Object.keys(state().aiDecisionRecords), decisionIds);
});

test('切换端点时旧应答不能提交，新端点沿用当前对局', async (t) => {
    const { state, decide } = createPixelEndpointFixture(t);
    const delayed = createDeferred();
    let requested = false;
    AIServiceController.setDecisionRunner(() => {
        requested = true;
        return delayed.promise;
    });
    const pending = decide();
    await waitUntil(() => requested, 'old endpoint request');
    const sessionId = state().battlefieldSessionId;
    AIServiceController.updateFactionConfiguration('faction_2', { model: 'next-model' });
    delayed.resolve({ decision: { optionId: 'continue', reasoningSummary: 'old endpoint' }, meta: { source: 'llm' } });
    assert.equal((await pending).ok, false);
    assert.equal(state().aiStates.faction_2.lastError, 'endpoint_changed');
    AIServiceController.setDecisionRunner(async (config) => ({
        decision: { optionId: 'continue', reasoningSummary: 'new endpoint' },
        meta: { source: 'llm', model: config.model },
    }));
    assert.deepEqual(await decide(), { ok: true, source: 'llm' });
    assert.equal(state().battlefieldSessionId, sessionId);
    assert.equal(state().aiStates.faction_2.lastModel, 'next-model');
    assert.equal(state().aiStates.faction_2.lastDecisionSummary, 'new endpoint');
});

test('AIServiceController 支持跨势力并发执行并同步体现多势力 thinking 状态', async (t) => {
    t.mock.method(console, 'log', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
        faction_3: { commanderName: 'Economic Industrialist', llmEnabled: true, apiKey: 'test-key-3' },
    });

    const deferredByFaction = new Map();
    AIServiceController.setDecisionRunner(async (aiConfig) => {
        const key = aiConfig.apiKey === 'test-key-2' ? 'faction_2' : 'faction_3';
        const deferred = createDeferred();
        deferredByFaction.set(key, deferred);
        return deferred.promise;
    });

    try {
        const p2 = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        const p3 = AIServiceController.generateRealtimeDecision('faction_3', testStore.getState().game.game);

        await waitUntil(
            () => deferredByFaction.has('faction_2') && deferredByFaction.has('faction_3'),
            'both factions enter LLM call concurrently',
        );

        const midSnapshot = AIServiceController.getQueueSnapshot();
        assert.deepEqual([...midSnapshot.inFlightFactionIds].sort(), ['faction_2', 'faction_3']);
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'thinking');
        assert.equal(testStore.getState().game.game.aiStates.faction_3.status, 'thinking');

        // 慢请求 faction_2 仍在等待时，快请求 faction_3 可先完成并进入 cooldown。
        deferredByFaction.get('faction_3').resolve(makeStubAiResult('faction_3 fast'));
        const res3 = await p3;
        assert.deepEqual(res3, { ok: true, source: 'llm' });
        assert.equal(testStore.getState().game.game.aiStates.faction_3.status, 'cooldown');
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'thinking');
        assert.deepEqual(AIServiceController.getQueueSnapshot().inFlightFactionIds, ['faction_2']);

        deferredByFaction.get('faction_2').resolve(makeStubAiResult('faction_2 slow'));
        const res2 = await p2;
        assert.deepEqual(res2, { ok: true, source: 'llm' });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'cooldown');
        assert.deepEqual(AIServiceController.getQueueSnapshot(), {
            activeFactionId: null,
            activeFactionIds: [],
            queuedFactionIds: [],
            inFlightFactionIds: [],
            queueLengthsByFactionId: {},
        });
    } finally {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});

test('AIServiceController 在单势力内部保持严格串行排队与去重，且不阻塞其他势力并发', async (t) => {
    t.mock.method(console, 'log', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
        faction_3: { commanderName: 'Economic Industrialist', llmEnabled: true, apiKey: 'test-key-3' },
    });

    const activeCountByFaction = { faction_2: 0, faction_3: 0 };
    const maxOverlapByFaction = { faction_2: 0, faction_3: 0 };
    const callsByFaction = { faction_2: [], faction_3: [] };

    AIServiceController.setDecisionRunner(async (aiConfig) => {
        const key = aiConfig.apiKey === 'test-key-2' ? 'faction_2' : 'faction_3';
        activeCountByFaction[key] += 1;
        maxOverlapByFaction[key] = Math.max(maxOverlapByFaction[key], activeCountByFaction[key]);
        const deferred = createDeferred();
        callsByFaction[key].push(deferred);
        try {
            return await deferred.promise;
        } finally {
            activeCountByFaction[key] -= 1;
        }
    });

    try {
        const p2First = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        await waitUntil(() => callsByFaction.faction_2.length === 1, 'faction_2 first request started');

        // 默认重复触发直接去重跳过
        const dupDefault = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        assert.deepEqual(dupDefault, { skipped: true, reason: 'already_queued_or_inflight' });

        // 显式要求排队时，进入 faction_2 内部串行队列且只保留 1 条待执行请求
        const p2Queued = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, {
            queueIfBusy: true,
            ignoreCooldown: true,
        });
        const dupWhileQueued = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, {
            queueIfBusy: true,
            ignoreCooldown: true,
        });
        assert.deepEqual(dupWhileQueued, { skipped: true, reason: 'already_queued_or_inflight' });
        assert.equal(callsByFaction.faction_2.length, 1);
        assert.deepEqual(AIServiceController.getQueueSnapshot().queuedFactionIds, ['faction_2']);
        assert.deepEqual(AIServiceController.getQueueSnapshot().queueLengthsByFactionId, { faction_2: 1 });

        // faction_2 卡住且已有排队时，faction_3 依然并发启动与完成
        const p3 = AIServiceController.generateRealtimeDecision('faction_3', testStore.getState().game.game);
        await waitUntil(() => callsByFaction.faction_3.length === 1, 'faction_3 started concurrently');
        const p3CooldownWait = AIServiceController.generateRealtimeDecision('faction_3', testStore.getState().game.game, {
            queueIfBusy: true,
        });
        callsByFaction.faction_3[0].resolve(makeStubAiResult('faction_3 done'));
        const [res3, res3CooldownWait] = await Promise.all([p3, p3CooldownWait]);
        assert.deepEqual(res3, { ok: true, source: 'llm' });
        assert.deepEqual(res3CooldownWait, { skipped: true, reason: 'cooldown' });
        assert.equal(callsByFaction.faction_2.length, 1);

        // faction_2 第一条请求结束后，第二条才开始执行
        callsByFaction.faction_2[0].resolve(makeStubAiResult('faction_2 first'));
        await waitUntil(() => callsByFaction.faction_2.length === 2, 'faction_2 second queued request started strictly after first');
        const res2First = await p2First;
        assert.deepEqual(res2First, { ok: true, source: 'llm' });

        callsByFaction.faction_2[1].resolve(makeStubAiResult('faction_2 second'));
        const res2Queued = await p2Queued;
        assert.deepEqual(res2Queued, { ok: true, source: 'llm' });

        assert.equal(maxOverlapByFaction.faction_2, 1);
        assert.equal(maxOverlapByFaction.faction_3, 1);
        assert.deepEqual(AIServiceController.getQueueSnapshot().inFlightFactionIds, []);
        assert.deepEqual(AIServiceController.getQueueSnapshot().queuedFactionIds, []);
    } finally {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});

test('AIServiceController resetSession 会清理排队请求并隔离旧会话晚到响应', async (t) => {
    t.mock.method(console, 'log', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
    });

    const deferredCalls = [];
    AIServiceController.setDecisionRunner(async () => {
        const deferred = createDeferred();
        deferredCalls.push(deferred);
        return deferred.promise;
    });

    try {
        const pOld = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        await waitUntil(() => deferredCalls.length === 1, 'old session call in flight');
        const pOldQueued = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, {
            queueIfBusy: true,
            ignoreCooldown: true,
        });

        AIServiceController.resetSession();
        const oldQueuedResult = await pOldQueued;
        assert.deepEqual(oldQueuedResult, { skipped: true, reason: 'session_reset' });

        // 开启新会话的同势力请求
        const freshEngine = new RealtimeSimulationEngine();
        testStore.dispatch(gameStarted(freshEngine.initializeState(createInitialGameState([
            { name: 'Player', isHuman: true },
            { name: 'AI Two', isHuman: false },
            { name: 'AI Three', isHuman: false },
        ], undefined, {}))));
        const pNew = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        await waitUntil(() => deferredCalls.length === 2, 'new session call started');

        // 旧会话延迟返回：不得清除新会话的 inFlightFactionIds 或覆盖状态
        deferredCalls[0].resolve(makeStubAiResult('stale old session result'));
        const oldResult = await pOld;
        assert.deepEqual(oldResult, { skipped: true, reason: 'session_reset' });
        assert.deepEqual(AIServiceController.getQueueSnapshot().inFlightFactionIds, ['faction_2']);
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'thinking');

        deferredCalls[1].resolve(makeStubAiResult('fresh new session result'));
        const newResult = await pNew;
        assert.deepEqual(newResult, { ok: true, source: 'llm' });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'cooldown');
        assert.deepEqual(AIServiceController.getQueueSnapshot().inFlightFactionIds, []);
    } finally {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});

test('AIServiceController 流式进度合批更新 aiLiveProgress，保持 state.game.game 引用不变', async (t) => {
    t.mock.method(console, 'log', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
        faction_3: { commanderName: 'Economic Industrialist', llmEnabled: true, apiKey: 'test-key-3' },
    });

    const progressHandlers = {};
    const deferredByFaction = {};
    AIServiceController.setDecisionRunner(async (aiConfig, _prompt, options = {}) => {
        const key = aiConfig.apiKey === 'test-key-2' ? 'faction_2' : 'faction_3';
        progressHandlers[key] = options?.onProgress;
        deferredByFaction[key] = createDeferred();
        return deferredByFaction[key].promise;
    });

    const originalInterval = AIServiceController.liveProgressFlushIntervalMs;
    AIServiceController.liveProgressFlushIntervalMs = 15;
    try {
        const p2 = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        const p3 = AIServiceController.generateRealtimeDecision('faction_3', testStore.getState().game.game);

        await waitUntil(
            () => Boolean(progressHandlers.faction_2 && progressHandlers.faction_3),
            'both factions expose onProgress handler',
        );

        const gameRefDuringThink = testStore.getState().game.game;
        progressHandlers.faction_2({ stage: 'reasoning', reasoningChars: 500, contentChars: 0, livePreview: 'p2 tail' });
        progressHandlers.faction_3({ stage: 'reasoning', reasoningChars: 750, contentChars: 0, livePreview: 'p3 tail' });
        AIServiceController.flushPendingLiveProgress();

        assert.equal(testStore.getState().game.game, gameRefDuringThink);
        assert.equal(testStore.getState().game.aiLiveProgress.faction_2.reasoningChars, 500);
        assert.equal(testStore.getState().game.aiLiveProgress.faction_3.reasoningChars, 750);

        deferredByFaction.faction_2.resolve(makeStubAiResult('p2 ok'));
        deferredByFaction.faction_3.resolve(makeStubAiResult('p3 ok'));
        await Promise.all([p2, p3]);

        assert.equal(testStore.getState().game.aiLiveProgress.faction_2, undefined);
        assert.equal(testStore.getState().game.aiLiveProgress.faction_3, undefined);
    } finally {
        AIServiceController.liveProgressFlushIntervalMs = originalInterval;
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});

test('AIServiceController 瞬时超时/断流前两次不提前切本地规则，达到连续失败阈值或彻底鉴权错误才降级 command intent', async (t) => {
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
        faction_3: { commanderName: 'Economic Industrialist', llmEnabled: true, apiKey: 'test-key-3' },
    });

    assert.equal(DEFAULT_LLM_FALLBACK_FAILURE_THRESHOLD, 3);
    assert.equal(isFatalLlmUnavailableError(createTimeoutError()), false);
    assert.equal(isFatalLlmUnavailableError(Object.assign(new Error('Invalid API Key'), { status: 401 })), true);

    let mode2 = 'transient_fail';
    AIServiceController.setDecisionRunner(async (aiConfig) => {
        if (aiConfig.apiKey === 'test-key-3') {
            throw Object.assign(new Error('HTTP 401 Unauthorized: invalid_api_key'), { status: 401 });
        }
        if (mode2 === 'succeed') {
            return makeStubAiResult('llm recovered');
        }
        throw createTimeoutError();
    });

    try {
        // 第 1 次、第 2 次瞬时失败：记录 failure 并保持等待下一轮继续重试 LLM，绝不切本地规则 command intent
        const fail1 = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        assert.deepEqual(fail1, { ok: false, source: 'error', retryPending: true, consecutiveFailures: 1 });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.lastDecisionSource, 'error');

        const fail2 = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, { ignoreCooldown: true });
        assert.deepEqual(fail2, { ok: false, source: 'error', retryPending: true, consecutiveFailures: 2 });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.lastDecisionSource, 'error');

        // 第 2 次后如果 LLM 恢复成功，连续失败计数清零
        mode2 = 'succeed';
        const recovered = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, { ignoreCooldown: true });
        assert.deepEqual(recovered, { ok: true, source: 'llm' });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.lastDecisionSource, 'llm');

        // 恢复后再失败 1 次，重新从 1 计数，仍不降级
        mode2 = 'transient_fail';
        const afterRecover1 = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, { ignoreCooldown: true });
        assert.deepEqual(afterRecover1, { ok: false, source: 'error', retryPending: true, consecutiveFailures: 1 });
        const afterRecover2 = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, { ignoreCooldown: true });
        assert.deepEqual(afterRecover2, { ok: false, source: 'error', retryPending: true, consecutiveFailures: 2 });

        // 连续达到第 3 次（threshold=3）才触发本地规则 command intent 保底
        const fail3 = await AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game, { ignoreCooldown: true });
        assert.deepEqual(fail3, { ok: false, source: 'error', consecutiveFailures: 3 });
        assert.equal(testStore.getState().game.game.aiStates.faction_2.lastDecisionSource, 'fallback');
        assert.equal(testStore.getState().game.game.aiStates.faction_2.lastFallbackKind, 'requestFailed');

        // 彻底不可用（HTTP 401）立即降级，无需等 3 次
        const fatalRes = await AIServiceController.generateRealtimeDecision('faction_3', testStore.getState().game.game);
        assert.deepEqual(fatalRes, { ok: false, source: 'error', consecutiveFailures: 1 });
        assert.equal(testStore.getState().game.game.aiStates.faction_3.lastDecisionSource, 'fallback');
        assert.equal(testStore.getState().game.game.aiStates.faction_3.lastFallbackKind, 'requestFailed');
    } finally {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});

test('AIServiceController reconcileStuckThinkingFactions 自动解冻孤儿或超长挂起 (2329s) 的 thinking 势力并执行保底决策', async (t) => {
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2' },
        faction_3: { commanderName: 'Economic Industrialist', llmEnabled: true, apiKey: 'test-key-3' },
    });

    // 模拟热重载或挂起导致的孤儿 thinking 状态（已持续 2329s）
    await testStore.dispatch(markAiThinking({
        factionId: 'faction_2',
        meta: {
            source: 'llm',
            model: 'deepseek-v3',
            startedAtWallMs: Date.now() - 2329_000,
            stage: 'reasoning',
        },
    }));
    const game = testStore.getState().game.game;
    assert.equal(game.aiStates.faction_2.status, 'thinking');

    const recovered = AIServiceController.reconcileStuckThinkingFactions(game, {
        nowWallMs: Date.now(),
    });
    assert.deepEqual(recovered, ['faction_2']);

    await waitUntil(
        () => testStore.getState().game.game.aiStates.faction_2.status === 'cooldown',
        'stuck thinking faction_2 recovered to cooldown via fallback decision',
    );
    assert.equal(testStore.getState().game.game.aiStates.faction_2.lastDecisionSource, 'fallback');
    assert.equal(testStore.getState().game.game.aiStates.faction_2.activeRequest, null);
    AIServiceController.resetSession();
});

test('AIServiceController 看门狗遵循用户配置的 timeoutSec（解除 155s/160s 硬截断），且不被高倍速 simElapsed 误杀', async (t) => {
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', () => {});
    const testStore = createControllerTestStore();
    AIServiceController.setAiConfigurations({
        faction_2: { commanderName: 'Technological Vanguard', llmEnabled: true, apiKey: 'test-key-2', timeoutSec: 360 },
    });

    const deferred = createDeferred();
    AIServiceController.setDecisionRunner(async () => deferred.promise);

    try {
        const decisionPromise = AIServiceController.generateRealtimeDecision('faction_2', testStore.getState().game.game);
        await waitUntil(() => AIServiceController.isFactionBusy('faction_2'), 'faction_2 enters busy thinking');

        const baseStartedWall = AIServiceController.activeStartedWallMsByFactionId.get('faction_2');
        const simulatedGame = {
            ...testStore.getState().game.game,
            // 模拟 5x 倍速下游戏内时钟已推进 600s，而真实物理时间刚过去 200s（小于 timeoutSec=360s）
            simulationTimeMs: (testStore.getState().game.game.simulationTimeMs || 0) + 600_000,
        };
        const notKilledAt200s = AIServiceController.reconcileStuckThinkingFactions(simulatedGame, {
            nowWallMs: baseStartedWall + 200_000,
        });
        assert.deepEqual(notKilledAt200s, []);
        assert.equal(testStore.getState().game.game.aiStates.faction_2.status, 'thinking');

        // 超过 timeoutSec(360s) + 30s = 390s 真实墙钟时间后才触发看门狗解冻
        const killedAt400s = AIServiceController.reconcileStuckThinkingFactions(simulatedGame, {
            nowWallMs: baseStartedWall + 400_000,
        });
        assert.deepEqual(killedAt400s, ['faction_2']);

        deferred.resolve(makeStubAiResult('too late'));
        await decisionPromise;
    } finally {
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
    }
});
