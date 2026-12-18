import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { configureStore } from '@reduxjs/toolkit';

import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import {
    advanceTechnologyResearch,
    getTechnologyProgressView,
    resolveFactionResearchGating,
    selectResearchTechnology,
} from '../../src/game/technologySystem.js';
import { buildFactionPlanOptions } from '../../src/ai/strategy/factionPlanOptions.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';
import {
    AIServiceController,
    sanitizeAiErrorMessage,
} from '../../src/ai/runtime/AIServiceController.js';
import { resetLlmEndpointHints } from '../../src/ai/endpoint/llmService.js';
import {
    McpHostBridgeController,
    buildMcpFactionSnapshot,
    createMcpTokenSession,
    executeMcpBridgeCommand,
    revokeMcpSession,
    rotateMcpFactionToken,
} from '../../src/services/mcpFactionBridge.js';
import gameReducer, { gameStarted } from '../../src/store/gameSlice.js';

function createSandboxStore(seed = 'ENDPOINT-MCP-PARITY') {
    const engine = new RealtimeSimulationEngine();
    const initial = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Player Republic', isHuman: true },
        { name: 'External AI Pact', isHuman: false },
        { name: 'Rival MCP Union', isHuman: false },
    ], {
        pixelSandbox: true,
        startingEra: 'modern',
        frontierFounding: false,
        regionCount: 48,
        archetype: 'coastal_rim',
        mapSeed: seed,
    }));
    const store = configureStore({
        reducer: { game: gameReducer },
        middleware: (getDefault) => getDefault({ immutableCheck: false, serializableCheck: false }),
    });
    store.dispatch(gameStarted(initial));
    return { engine, store, getGame: () => store.getState().game.game };
}

async function readJsonBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
}

function writeSseContent(res, content) {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
    });
    const chunk1 = JSON.stringify({
        id: 'chatcmpl-mock-1',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
    });
    const chunk2 = JSON.stringify({
        id: 'chatcmpl-mock-1',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    });
    res.write(`data: ${chunk1}\n\n`);
    res.write(`data: ${chunk2}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
}

function writeJsonChatContent(res, content) {
    const payload = JSON.stringify({
        id: 'chatcmpl-mock-json',
        object: 'chat.completion',
        choices: [{
            index: 0,
            message: { role: 'assistant', content },
            finish_reason: 'stop',
        }],
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(payload);
}

async function startMockEndpointAndMcpServer(t, { validApiKey }) {
    let mode = 'ok';
    let delayMs = 0;
    let onChatRequest = null;
    const chatRequests = [];
    const sessions = new Map();
    let seq = 1;

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const path = url.pathname;

        // OpenAI-compatible AI endpoint
        if (req.method === 'POST' && path === '/v1/chat/completions') {
            const auth = req.headers.authorization || '';
            const body = await readJsonBody(req);
            chatRequests.push({ auth, body, receivedAtMs: Date.now() });

            if (auth !== `Bearer ${validApiKey}`) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: { message: `Unauthorized token: ${auth}` } }));
                return;
            }

            if (typeof onChatRequest === 'function') {
                await onChatRequest(body);
            }

            if (mode === 'unavailable_503') {
                res.writeHead(503, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    error: {
                        message: `Upstream 503 unavailable while forwarding Authorization: Bearer ${validApiKey} (key=${validApiKey})`,
                    },
                }));
                return;
            }

            if (delayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
                if (res.writableEnded || req.destroyed) return;
            }

            const userMessage = [...(body.messages || [])].reverse().find((m) => m.role === 'user')?.content || '{}';
            let parsedPrompt = {};
            try {
                parsedPrompt = JSON.parse(userMessage);
            } catch {
                parsedPrompt = {};
            }
            const options = Array.isArray(parsedPrompt.PlanOptions) ? parsedPrompt.PlanOptions : [];
            const chosen = options.find((opt) => opt.type === 'RESEARCH') || options[0] || { id: 'continue' };
            const replyJson = JSON.stringify({
                optionId: chosen.id,
                reasoningSummary: `Mock HTTP endpoint selected ${chosen.id}`,
            });

            if (body.stream) writeSseContent(res, replyJson);
            else writeJsonChatContent(res, replyJson);
            return;
        }

        // Mock MCP bridge session provisioning
        if (req.method === 'POST' && path === '/api/mcp/sessions') {
            const body = await readJsonBody(req);
            const bridgeId = body.bridgeId || `mcpb_local_${seq++}`;
            const bridgeSecret = body.bridgeSecret || `mcps_secret_${seq++}`;
            const tokensByFactionId = {};
            for (const f of body.factions || []) {
                tokensByFactionId[f.factionId] = {
                    factionId: f.factionId,
                    token: `shm_${f.factionId}_${seq++}`,
                };
            }
            sessions.set(bridgeId, { bridgeId, bridgeSecret, revoked: false, tokensByFactionId, syncs: [] });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, bridgeId, bridgeSecret, expiresAtMs: Date.now() + 600_000, tokensByFactionId }));
            return;
        }

        // Mock MCP token rotation
        const rotateMatch = path.match(/^\/api\/mcp\/sessions\/([^/]+)\/rotate$/);
        if (req.method === 'POST' && rotateMatch) {
            const bridgeId = decodeURIComponent(rotateMatch[1]);
            const body = await readJsonBody(req);
            const session = sessions.get(bridgeId);
            if (!session || session.revoked || session.bridgeSecret !== body.bridgeSecret) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'invalid_bridge_secret' }));
                return;
            }
            const nextToken = `shm_${body.factionId}_rot_${seq++}`;
            session.tokensByFactionId[body.factionId] = { factionId: body.factionId, token: nextToken };
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, bridgeId, tokensByFactionId: session.tokensByFactionId }));
            return;
        }

        // Mock MCP session revocation
        const revokeMatch = path.match(/^\/api\/mcp\/sessions\/([^/]+)$/);
        if (req.method === 'DELETE' && revokeMatch) {
            const bridgeId = decodeURIComponent(revokeMatch[1]);
            const secret = req.headers['x-bridge-secret'] || url.searchParams.get('bridgeSecret');
            const session = sessions.get(bridgeId);
            if (!session || session.bridgeSecret !== secret) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'invalid_bridge_secret' }));
                return;
            }
            session.revoked = true;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, revoked: true }));
            return;
        }

        // Mock MCP host sync
        const syncMatch = path.match(/^\/api\/mcp\/bridge\/([^/]+)\/sync$/);
        if (req.method === 'POST' && syncMatch) {
            const bridgeId = decodeURIComponent(syncMatch[1]);
            const body = await readJsonBody(req);
            const session = sessions.get(bridgeId);
            if (!session || session.revoked || session.bridgeSecret !== body.bridgeSecret) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'revoked_or_invalid_session' }));
                return;
            }
            session.syncs.push(body);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, pendingCommands: [], factionTelemetry: {} }));
            return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not_found' }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    t.after(() => new Promise((resolve) => server.close(resolve)));

    return {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        mcpApiBase: `http://127.0.0.1:${port}/api/mcp`,
        chatRequests,
        sessions,
        setMode(nextMode, nextDelayMs = 0) {
            mode = nextMode;
            delayMs = nextDelayMs;
        },
        setOnChatRequest(fn) {
            onChatRequest = fn;
        },
    };
}

test('本地模拟 HTTP 端点：正常决策回执、超时/503/迟到回执/过期计划优雅回退本地且绝不泄露凭据', async (t) => {
    const warnings = [];
    t.mock.method(console, 'log', () => {});
    t.mock.method(console, 'warn', (...args) => {
        warnings.push(args.map((a) => String(a)).join(' '));
    });

    const apiKey = 'sk-live-secret-9999';
    const mockServer = await startMockEndpointAndMcpServer(t, { validApiKey: apiKey });
    const { store, getGame } = createSandboxStore('HTTP-FALLBACK-01');
    const sessionId = getGame().battlefieldSessionId;
    const prevWatchdog = AIServiceController.hardDecisionWatchdogMs;

    resetLlmEndpointHints();
    AIServiceController.resetSession();
    AIServiceController.setDecisionRunner();
    AIServiceController.init({ dispatch: store.dispatch, getState: store.getState });
    AIServiceController.setAiConfigurations({
        faction_2: {
            providerId: 'custom',
            baseUrl: mockServer.baseUrl,
            apiKey,
            model: 'mock-strategist-v1',
            reasoningEffort: 'off',
            timeoutSec: 5,
            llmEnabled: true,
        },
    });
    t.after(() => {
        AIServiceController.hardDecisionWatchdogMs = prevWatchdog;
        AIServiceController.setDecisionRunner();
        AIServiceController.resetSession();
        resetLlmEndpointHints();
        disposeBattlefieldSimulation(sessionId);
    });

    // 1. 授权端点正常决策回执
    const playerSnapshotBefore = structuredClone(getGame().factions.faction_1);
    const okResult = await AIServiceController.generateRealtimeDecision('faction_2', getGame(), { ignoreCooldown: true });
    assert.deepEqual(okResult, { ok: true, source: 'llm' });
    assert.equal(mockServer.chatRequests.length, 1);
    assert.equal(mockServer.chatRequests[0].auth, `Bearer ${apiKey}`);
    assert.ok(
        getGame().factions.faction_2.technology.researching?.technologyId,
        '授权外部端点应成功启动一项合法可研究科技',
    );
    assert.notEqual(
        getGame().factions.faction_2.technology.researching?.technologyId,
        'civic_materials_standards',
        '缺失设施的科技绝不能被外部端点启动',
    );
    assert.deepEqual(getGame().factions.faction_1, playerSnapshotBefore, '外部 AI 决策不得修改玩家势力状态');

    // 2. 超时并优雅回退本地 + 迟到 HTTP 响应被彻底丢弃
    AIServiceController.hardDecisionWatchdogMs = 120;
    mockServer.setMode('ok', 420);
    const timeoutRes = await AIServiceController.generateRealtimeDecision('faction_2', getGame(), { ignoreCooldown: true });
    assert.equal(timeoutRes.ok, false);
    assert.equal(getGame().aiStates.faction_2.lastDecisionSource, 'fallback');
    const recordsAfterTimeout = Object.keys(getGame().aiDecisionRecords);
    await new Promise((resolve) => setTimeout(resolve, 480));
    assert.deepEqual(
        Object.keys(getGame().aiDecisionRecords),
        recordsAfterTimeout,
        '超时后的迟到端点应答不得追加或覆盖本地决策记录',
    );

    // 3. HTTP 503 不可用回退本地规则，且 401 回显凭据时控制器错误与日志必须脱敏（绝不泄露 API Key）
    AIServiceController.hardDecisionWatchdogMs = 220;
    mockServer.setMode('unavailable_503', 0);
    const unavailableRes = await AIServiceController.generateRealtimeDecision('faction_2', getGame(), { ignoreCooldown: true });
    assert.equal(unavailableRes.ok, false);
    assert.equal(getGame().aiStates.faction_2.lastDecisionSource, 'fallback');

    AIServiceController.hardDecisionWatchdogMs = 4000;
    AIServiceController.updateFactionConfiguration('faction_2', { apiKey: 'sk-wrong-secret-7777' });
    mockServer.setMode('ok', 0);
    const leakedSecretAttempt = await AIServiceController.generateRealtimeDecision('faction_2', getGame(), { ignoreCooldown: true });
    assert.equal(leakedSecretAttempt.ok, false);
    assert.equal(getGame().aiStates.faction_2.lastDecisionSource, 'fallback');
    const serializedRecords = JSON.stringify(getGame().aiDecisionRecords);
    const serializedAiState = JSON.stringify(getGame().aiStates.faction_2);
    const controllerWarnings = warnings.filter((line) => line.includes('[AIServiceController]')).join('\n');
    assert.equal(serializedRecords.includes(apiKey), false, 'aiDecisionRecords 不得泄露 API Key');
    assert.equal(serializedRecords.includes('sk-wrong-secret-7777'), false, 'aiDecisionRecords 不得泄露失败请求的凭据');
    assert.equal(serializedAiState.includes('sk-wrong-secret-7777'), false, 'aiStates.lastError 不得泄露凭据');
    assert.equal(controllerWarnings.includes('sk-wrong-secret-7777'), false, '控制器日志不得泄露凭据');
    assert.ok(controllerWarnings.includes('[REDACTED]'), '控制器日志应对回显凭据执行脱敏');
    assert.equal(
        sanitizeAiErrorMessage(`Bearer ${apiKey} failed with ?token=shm_abc12345`, { apiKey }).includes(apiKey),
        false,
    );
    AIServiceController.updateFactionConfiguration('faction_2', { apiKey });

    // 4. 过期计划被拒绝并回退本地
    AIServiceController.hardDecisionWatchdogMs = 4000;
    mockServer.setMode('ok', 0);
    mockServer.setOnChatRequest(() => {
        const cur = getGame();
        store.dispatch(gameStarted({ ...cur, simulationTimeMs: (cur.simulationTimeMs || 0) + 95_000 }));
    });
    const expiredRes = await AIServiceController.generateRealtimeDecision('faction_2', getGame(), { ignoreCooldown: true });
    mockServer.setOnChatRequest(null);
    assert.equal(expiredRes.ok, false);
    assert.equal(getGame().aiStates.faction_2.lastDecisionSource, 'fallback');
    assert.equal(getGame().aiStates.faction_2.lastError, 'expired_plan');
});

test('MCP 幂等去重、目标撤回、令牌轮换与撤回隔离，以及跨势力私有数据零泄露', async (t) => {
    const warnings = [];
    t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));

    const mockServer = await startMockEndpointAndMcpServer(t, { validApiKey: 'sk-unused' });
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Player Republic', isHuman: true },
        { name: 'External AI Pact', isHuman: false },
        { name: 'Rival MCP Union', isHuman: false },
    ], {
        pixelSandbox: true,
        startingEra: 'modern',
        frontierFounding: false,
        regionCount: 48,
        archetype: 'coastal_rim',
        mapSeed: 'MCP-AUTH-ISOLATION-01',
    }));
    const sessionId = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(sessionId));

    const getState = () => ({ game: { game: state }, room: { isOnline: false } });
    const dispatch = (thunk) => thunk((action) => {
        if (action?.type !== 'game/_applySubmitAiDecision') return;
        const { factionId, decision, aiMeta } = action.payload;
        state = engine.submitAiDecision(state, factionId, decision, aiMeta);
    }, getState);

    // 1. 幂等重复请求 ID、冲突拒绝与战略目标撤回
    const f2City = Object.values(state.worldSites.byId).find((s) => s.kind === 'city' && s.ownerFactionId === 'faction_2');
    assert.ok(f2City);
    const createCmd = {
        commandId: 'cmd_goal_idempotent_1',
        toolName: 'submit_command_batch',
        payload: {
            actions: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId: f2City.regionId }],
        },
    };
    const firstReceipt = await executeMcpBridgeCommand({ dispatch, getState, factionId: 'faction_2', command: createCmd });
    assert.equal(firstReceipt.ok, true, firstReceipt.error);
    assert.equal(firstReceipt.status, 'accepted');
    const goalId = firstReceipt.accepted[0].goalId;
    const goalRevision = firstReceipt.accepted[0].revision;
    assert.ok(goalId);

    const retryReceipt = await executeMcpBridgeCommand({
        dispatch: () => assert.fail('重复 commandId 必须复用回执而非再次派发'),
        getState,
        factionId: 'faction_2',
        command: createCmd,
    });
    assert.deepEqual(retryReceipt, firstReceipt);

    const conflictReceipt = await executeMcpBridgeCommand({
        dispatch: () => assert.fail('同 commandId 不同负载必须拒绝'),
        getState,
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_goal_idempotent_1',
            toolName: 'submit_command_batch',
            payload: { research_selection: 'smart_grid' },
        },
    });
    assert.equal(conflictReceipt.ok, false);
    assert.equal(conflictReceipt.code, 'request_conflict');

    // 撤回刚下达的战略目标
    const cancelReceipt = await executeMcpBridgeCommand({
        dispatch,
        getState,
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_goal_cancel_1',
            toolName: 'submit_command_batch',
            payload: {
                actions: [{
                    type: 'AUTONOMY_GOAL',
                    operation: 'cancel',
                    goalId,
                    expectedRevision: goalRevision,
                }],
            },
        },
    });
    assert.equal(cancelReceipt.ok, true, cancelReceipt.error);
    const cancelledGoal = state.battlefieldSummary.autonomyGoals.find((g) => g.id === goalId);
    assert.equal(cancelledGoal?.status, 'cancelled');

    // 2. 跨势力私有数据隔离与越权计划拒绝
    const f1City = Object.values(state.worldSites.byId).find((s) => s.kind === 'city' && s.ownerFactionId === 'faction_1');
    state.worldSites.byId['f1-secret-kiln'] = {
        ...f1City,
        id: 'f1-secret-kiln',
        kind: 'masonry_kiln',
        status: 'operational',
        hp: 100,
        maxHp: 100,
        disabled: true,
    };
    state.worldSites.structureRevision += 1;
    const f1Snap = buildMcpFactionSnapshot(state, 'faction_1');
    const f2Snap = buildMcpFactionSnapshot(state, 'faction_2');
    const f2SnapJson = JSON.stringify(f2Snap);
    assert.equal(f2SnapJson.includes('f1-secret-kiln'), false, 'faction_2 快照不得泄露 faction_1 私有停用设施');
    assert.ok(f1Snap.board.research.facilityBlocked.some((r) => r.missingFacilities.some((m) => m.siteId === 'f1-secret-kiln')));
    assert.ok(f2Snap.assetCatalog.every((row) => row.type !== 'site' || state.worldSites.byId[row.id].ownerFactionId === 'faction_2'));
    const f1Option = f1Snap.actionOptions.find((row) => row.type === 'RESEARCH');
    assert.ok(f1Option);
    const crossFactionExec = await executeMcpBridgeCommand({
        dispatch: () => assert.fail('跨势力计划不得进入引擎'),
        getState,
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_cross_faction_plan',
            toolName: 'submit_command_batch',
            payload: { planId: 'plan-f1', planSelection: f1Option.selection },
        },
    });
    assert.equal(crossFactionExec.ok, false);
    assert.equal(crossFactionExec.code, 'unauthorized_plan');

    // 3. 本地 HTTP MCP 会话签发、令牌轮换、撤回后 401 隔离且凭据不入日志
    const session = await createMcpTokenSession({
        factions: [{ factionId: 'faction_2', factionName: 'External AI Pact' }],
        apiBase: mockServer.mcpApiBase,
    });
    assert.equal(session.ok, true);
    const oldToken = session.tokensByFactionId.faction_2.token;
    const rotated = await rotateMcpFactionToken({
        bridgeId: session.bridgeId,
        bridgeSecret: session.bridgeSecret,
        factionId: 'faction_2',
        apiBase: mockServer.mcpApiBase,
    });
    assert.notEqual(rotated.tokensByFactionId.faction_2.token, oldToken);
    const revoked = await revokeMcpSession({
        bridgeId: session.bridgeId,
        bridgeSecret: session.bridgeSecret,
        apiBase: mockServer.mcpApiBase,
    });
    assert.equal(revoked, true);

    // 撤回后尝试使用已撤回密钥同步，返回 401 且不泄露任何密钥/令牌
    const syncResp = await fetch(`${mockServer.mcpApiBase}/bridge/${encodeURIComponent(session.bridgeId)}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bridgeSecret: session.bridgeSecret, snapshotsByFactionId: {}, receipts: [] }),
    });
    assert.equal(syncResp.status, 401);
    const statusJson = JSON.stringify(McpHostBridgeController.getStatusSnapshot());
    assert.equal(statusJson.includes(session.bridgeSecret), false);
    assert.equal(statusJson.includes(oldToken), false);
    assert.equal(warnings.join('\n').includes(session.bridgeSecret), false);
});

test('同一权威状态对照：WebGL / 本地 AI / 外部 AI / MCP 对缺设施科研门控保持完全一致', async (t) => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Player Republic', isHuman: true },
        { name: 'External AI Pact', isHuman: false },
        { name: 'Rival MCP Union', isHuman: false },
    ], {
        pixelSandbox: true,
        startingEra: 'modern',
        frontierFounding: false,
        regionCount: 48,
        archetype: 'coastal_rim',
        mapSeed: 'PARITY-4-SURFACES-01',
    }));
    const sessionId = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(sessionId));

    const playerId = 'faction_1';
    const aiId = 'faction_2';
    const gatedTech = 'civic_materials_standards';

    // 确保双方均无采石场/砖石窑，构建同一权威基线
    for (const site of Object.values(state.worldSites.byId)) {
        if (['quarry', 'masonry_kiln'].includes(site.kind)) site.disabled = true;
    }
    state.worldSites.structureRevision += 1;

    // 1. WebGL 科研面板视图 & 统一权威门控
    const webglRow = getTechnologyProgressView(state.factions[aiId], state).find((row) => row.id === gatedTech);
    const authGate = resolveFactionResearchGating(state, aiId, gatedTech);
    assert.equal(webglRow.available, false);
    assert.equal(webglRow.availabilityReason, 'missing_facilities');
    assert.equal(authGate.ok, false);
    assert.equal(authGate.code, 'missing_facilities');
    const missingKinds = authGate.missingFacilities.map((m) => m.id).sort();
    assert.deepEqual(missingKinds, ['masonry_kiln', 'quarry']);

    // 2. 玩家入口（WebGL 提交）被同一设施前置拒绝，且不改研究状态
    const afterPlayerSubmit = engine.submitPlayerOperations(state, playerId, [{
        type: ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH,
        technology_id: gatedTech,
    }]);
    assert.equal(afterPlayerSubmit.playerOperationFeedback.accepted, 0);
    assert.equal(afterPlayerSubmit.factions[playerId].technology.researching, null);

    // 3. 本地 AI 与外部 AI 预检候选均不提供不可执行的缺设施科技
    const externalOptions = buildFactionPlanOptions(state, aiId);
    const externalResearch = externalOptions.find((opt) => opt.type === 'RESEARCH');
    assert.ok(externalResearch);
    assert.notEqual(externalResearch.technologyId, gatedTech);
    const localDecision = createLocalRuleCommandDecision(aiId, state);
    if (localDecision.researchSelection === gatedTech) {
        const localAttempt = selectResearchTechnology(state.factions[aiId], localDecision.researchSelection, { state });
        assert.equal(localAttempt.ok, false);
        assert.equal(localAttempt.reason, 'missing_facilities');
    }

    // 4. MCP 预检快照与直接执行回执给出相同缺设施原因
    const mcpSnap = buildMcpFactionSnapshot(state, aiId);
    assert.equal(mcpSnap.actionOptions.some((opt) => opt.type === 'RESEARCH' && opt.technologyId === gatedTech), false);
    const mcpBlocked = mcpSnap.board.research.facilityBlocked.find((row) => row.id === gatedTech);
    assert.deepEqual(mcpBlocked.missingFacilities.map((m) => m.id).sort(), missingKinds);

    const getState = () => ({ game: { game: state }, room: { isOnline: false } });
    const dispatch = (thunk) => thunk((action) => {
        if (action?.type !== 'game/_applySubmitAiDecision') return;
        const { factionId, decision, aiMeta } = action.payload;
        state = engine.submitAiDecision(state, factionId, decision, aiMeta);
    }, getState);
    const mcpReceipt = await executeMcpBridgeCommand({
        dispatch,
        getState,
        factionId: aiId,
        command: {
            commandId: 'cmd_parity_missing_facilities',
            toolName: 'submit_command_batch',
            payload: { research_selection: gatedTech },
        },
    });
    assert.equal(mcpReceipt.ok, false);
    assert.equal(mcpReceipt.status, 'rejected');
    assert.equal(mcpReceipt.code, 'missing_facilities');
    assert.deepEqual(mcpReceipt.missingFacilities.map((m) => m.id).sort(), missingKinds);
    assert.equal(state.factions[aiId].technology.researching, null);

    // 5. 同区配齐两厂后，各入口一致解锁；研究途中停用采石场暂停推进并保留进度
    const aiCity = Object.values(state.worldSites.byId).find((s) => s.kind === 'city' && s.ownerFactionId === aiId);
    state.worldSites.byId['parity-quarry'] = {
        ...aiCity, id: 'parity-quarry', kind: 'quarry', status: 'operational', hp: 100, maxHp: 100, buildProgress: 1, disabled: false,
    };
    state.worldSites.byId['parity-kiln'] = {
        ...aiCity, id: 'parity-kiln', kind: 'masonry_kiln', status: 'operational', hp: 100, maxHp: 100, buildProgress: 1, disabled: false,
    };
    state.worldSites.structureRevision += 1;

    assert.equal(resolveFactionResearchGating(state, aiId, gatedTech).ok, true);
    assert.equal(getTechnologyProgressView(state.factions[aiId], state).find((row) => row.id === gatedTech).available, true);
    const unlockedSnap = buildMcpFactionSnapshot(state, aiId);
    const unlockedOption = unlockedSnap.actionOptions.find((opt) => opt.type === 'RESEARCH' && opt.technologyId === gatedTech);
    assert.ok(unlockedOption, '配套设施就绪后 MCP 候选应一致解锁');
    const acceptReceipt = await executeMcpBridgeCommand({
        dispatch,
        getState,
        factionId: aiId,
        command: {
            commandId: 'cmd_parity_unlocked_start',
            toolName: 'submit_command_batch',
            payload: { planId: 'plan-unlocked-mat', planSelection: unlockedOption.selection },
        },
    });
    assert.equal(acceptReceipt.ok, true, acceptReceipt.error);
    assert.equal(state.factions[aiId].technology.researching.technologyId, gatedTech);

    advanceTechnologyResearch(state, { nowMs: 10_000, tickMs: 10_000 });
    const progressBeforePause = state.factions[aiId].technology.researching.progress;
    assert.ok(progressBeforePause > 0);
    state.worldSites.byId['parity-quarry'].disabled = true;
    advanceTechnologyResearch(state, { nowMs: 20_000, tickMs: 10_000 });
    assert.equal(state.factions[aiId].technology.researching.phase, 'waiting_prerequisites');
    assert.equal(state.factions[aiId].technology.researching.progress, progressBeforePause);
    assert.equal(getTechnologyProgressView(state.factions[aiId], state).find((row) => row.id === gatedTech).waitingPrerequisites, true);
});
