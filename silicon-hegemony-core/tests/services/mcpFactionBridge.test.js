import test from 'node:test';
import assert from 'node:assert/strict';

import {
    AI_EXECUTION_MODES,
    isMcpTokenMode,
    normalizeAiConfig,
} from '../../src/services/aiProviders.js';
import { getAiSetupIssue } from '../../src/services/aiModelDiscovery.js';
import { AIServiceController } from '../../src/services/AIServiceController.js';
import { clearOnlineActionBridge, setOnlineActionBridge } from '../../src/services/client/onlineActionBridge.js';
import { handleHostRelayedAiEvent, submitAiDecision as relayDecision } from '../../src/services/client/online/onlineGameSync.js';
import {
    buildMcpClientConfigJson,
    buildMcpFactionSnapshot,
    executeMcpBridgeCommand,
} from '../../src/services/mcpFactionBridge.js';
import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildMcpCommandReceipt } from '../../src/services/mcpCommandReceipt.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { submitAiDecision } from '../../src/store/gameSlice.js';

test('MCP 预检计划以引擎现状执行，同编号重试复用回执且失效候选不改研究', async (t) => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], { pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48, mapSeed: 'MCP-PLANS' }));
    const sessionId = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(sessionId));
    const getState = () => ({ game: { game: state } });
    const dispatch = (thunk) => thunk((action) => {
        if (action?.type !== 'game/_applySubmitAiDecision') return;
        const { decision, factionId, aiMeta } = action.payload;
        state = engine.submitAiDecision(state, factionId, decision, aiMeta);
    }, getState);
    const factionId = 'faction_2';
    const snapshot = buildMcpFactionSnapshot(state, factionId);
    const option = snapshot.actionOptions.find((row) => row.type === 'RESEARCH');
    assert.ok(option);
    assert.equal(option.entityId, option.technologyId);
    assert.ok(Number.isFinite(option.estimatedDurationMs) && option.estimatedDurationMs > 0);
    assert.ok(option.requirements.length > 0);
    const ownSites = snapshot.assetCatalog.filter((row) => row.type === 'site');
    assert.ok(ownSites.length > 0);
    assert.ok(ownSites.every((row) => state.worldSites.byId[row.id].ownerFactionId === factionId));
    const command = {
        commandId: 'research_from_preview', toolName: 'submit_command_batch',
        payload: { planId: 'plan-verified-by-host', planSelection: option.selection },
    };
    const submit = (envelope = command, fid = factionId) => executeMcpBridgeCommand({ dispatch, getState, factionId: fid, command: envelope });
    assert.equal((await submit(command, 'faction_1')).code, 'unauthorized_plan');
    const receipt = await submit();
    assert.equal(receipt.status, 'accepted', receipt.error);
    assert.equal(state.factions[factionId].technology.researching.technologyId, option.technologyId);
    assert.deepEqual(await submit(), receipt);
    const stale = await submit({ ...command, commandId: 'mcp_duplicate_plan_with_new_command' });
    assert.equal(stale.code, 'stale_plan');
    const relayedId = 'plan_stale_on_authoritative_host';
    state = engine.submitAiDecision(state, factionId, {}, {
        source: 'mcp', mcpCommandId: relayedId, mcpPlan: option.selection,
    });
    const hostReceipt = buildMcpCommandReceipt(state, factionId, relayedId);
    assert.equal(hostReceipt.status, 'rejected');
    assert.equal(hostReceipt.error, 'stale_plan');
    assert.equal(state.factions[factionId].technology.researching.technologyId, option.technologyId);
});

test('MCP 临时令牌模式无需填写端点或 API Key，且 AIServiceController 跳过自动 LLM/本地覆写', async () => {
    const raw = {
        name: 'Silicon Pact',
        isHuman: false,
        aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
        baseUrl: '',
        apiKey: '',
        mcpToken: 'shm_test_token_123',
        mcpBridgeId: 'mcpb_abc',
        mcpBridgeSecret: 'mcps_xyz',
    };
    const normalized = normalizeAiConfig(raw);
    assert.equal(isMcpTokenMode(normalized), true);
    assert.equal(normalized.aiExecutionMode, AI_EXECUTION_MODES.MCP_TOKEN);
    assert.equal(normalized.llmEnabled, false);
    assert.equal(normalized.mcpToken, 'shm_test_token_123');
    assert.equal(getAiSetupIssue(raw, false), null, 'MCP 模式不得要求填写 baseUrl 或 apiKey');

    const configJson = buildMcpClientConfigJson({
        endpointUrl: 'https://silicon-hegemony.omnnu.xyz/silicon-hegemony/api/mcp',
        token: 'shm_test_token_123',
        factionId: 'faction_2',
        factionName: 'Silicon Pact',
    });
    const parsed = JSON.parse(configJson);
    assert.ok(parsed.mcpServers['silicon-hegemony-faction_2']);
    assert.equal(
        parsed.mcpServers['silicon-hegemony-faction_2'].headers.Authorization,
        'Bearer shm_test_token_123',
    );
    assert.ok(parsed.mcpServers['silicon-hegemony-faction_2'].url.includes('token=shm_test_token_123'));

    // AIServiceController 对 MCP 托管势力必须跳过 LLM/本地规则决策，防止抢权覆写
    AIServiceController.init({ dispatch: () => {}, getState: () => ({ game: { game: null } }) });
    AIServiceController.setAiConfigurations({ faction_2: normalized });
    const skipRes = await AIServiceController.generateRealtimeDecision('faction_2', {});
    assert.equal(skipRes.skipped, true);
    assert.equal(skipRes.reason, 'mcp_controlled');
});

test('像素态势快照遵守战争迷雾并报告实体状态，MCP 指令执行后返回回执', async () => {
    const engine = new RealtimeSimulationEngine();
    let currentGame = engine.initializeState(createInitialGameState([
        { name: 'Human League', isHuman: true },
        { name: 'MCP Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'MCP-SNAPSHOT-1',
        regionCount: 48,
        archetype: 'continental',
    }));

    const snap = buildMcpFactionSnapshot(currentGame, 'faction_2');
    assert.ok(snap, '应成功生成 MCP 态势快照');
    assert.equal(snap.factionId, 'faction_2');
    assert.ok(Object.keys(snap.visibleTerritoriesById).length > 0);
    assert.ok(
        Object.keys(snap.visibleTerritoriesById).length < Object.keys(currentGame.territories).length,
        'MCP 快照必须严格受战争迷雾裁剪，不得暴露全图',
    );
    const ownTid = Object.values(currentGame.territories).find((t) => t.owner === 'faction_2')?.id;
    assert.ok(ownTid && snap.visibleTerritoriesById[ownTid], '己方领土必须可见');
    assert.deepEqual(snap.visibleTerritoriesById[ownTid].formations, []);
    const units = Object.values(snap.visibleTerritoriesById).flatMap((entry) => entry.physicalUnits ?? []);
    assert.ok(units.some((unit) => unit.factionId === 'faction_2' && Number.isFinite(unit.hpPct)));
    assert.ok(units.every((unit) => !('ap' in unit) && !('strength' in unit)));

    // 模拟 dispatch 执行 submitAiDecision
    const fakeDispatch = async (thunkOrAction) => {
        if (typeof thunkOrAction === 'function') {
            return thunkOrAction(
                (action) => {
                    if (action?.type === 'game/_applySubmitAiDecision') {
                        const { factionId, decision, aiMeta } = action.payload;
                        currentGame = engine.submitAiDecision(currentGame, factionId, decision, aiMeta);
                    }
                },
                () => ({ game: { game: currentGame }, room: { isOnline: false } }),
            );
        }
        return thunkOrAction;
    };

    // 1. 执行 diplomacy_action (SEND_CABLE)
    const cableReceipt = await executeMcpBridgeCommand({
        dispatch: fakeDispatch,
        getState: () => ({ game: { game: currentGame } }),
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_cable_1',
            toolName: 'diplomacy_action',
            clientName: 'Claude Code',
            payload: {
                action: 'SEND_CABLE',
                target_faction_id: 'faction_1',
                message: '愿与贵国建立边界非军事区。',
                tone: 'cooperative',
            },
        },
    });
    assert.equal(cableReceipt.ok, true);
    assert.equal(cableReceipt.commandId, 'cmd_cable_1');
    assert.equal(cableReceipt.status, 'accepted');
    assert.equal(cableReceipt.accepted[0].type, 'SEND_CABLE');
    assert.equal(currentGame.aiDecisionRecords[cableReceipt.decisionRecordId].mcpCommandId, 'cmd_cable_1');
    assert.ok(
        (currentGame.diplomaticCables || []).some((c) => c.fromFactionId === 'faction_2' && c.message.includes('边界非军事区')),
        'MCP 发送的秘密外交电报应真实写入对局 diplomaticCables',
    );

    // MCP 控制者不能为自己增发参谋权限。
    const staffReceipt = await executeMcpBridgeCommand({
        dispatch: fakeDispatch,
        getState: () => ({ game: { game: currentGame } }),
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_staff_1',
            toolName: 'configure_theater_staff',
            clientName: 'Codex CLI',
            payload: {
                enabled: true,
                posture: 'BALANCED',
            },
        },
    });
    assert.equal(staffReceipt.ok, false);
    assert.equal(staffReceipt.commandId, 'cmd_staff_1');

    const city = Object.values(currentGame.worldSites.byId).find((site) => site.kind === 'city' && site.ownerFactionId === 'faction_2');
    const guardReceipt = await executeMcpBridgeCommand({
        dispatch: fakeDispatch,
        getState: () => ({ game: { game: currentGame } }),
        factionId: 'faction_2',
        command: {
            commandId: 'cmd_guard_pixel',
            toolName: 'submit_command_batch',
            payload: { actions: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId: city.regionId }] },
        },
    });
    assert.equal(guardReceipt.status, 'accepted', guardReceipt.error);
    assert.equal(guardReceipt.accepted[0].type, 'AUTONOMY_GOAL');
    assert.ok(currentGame.battlefieldSummary.autonomyGoals.some(goal => goal.id === guardReceipt.accepted[0].goalId));
    for (let i = 0; i < 8; i++) currentGame = engine.advanceSimulation(currentGame, 250);
    assert.ok(currentGame.battlefieldSummary.corps.some((corps) => corps.factionId === 'faction_2' && corps.orderType === 'garrison'));

    const researchCommand = {
        commandId: 'cmd_unknown_research',
        toolName: 'submit_command_batch',
        payload: { research_selection: 'unknown_research_id' },
    };
    const executeResearch = (dispatch) => executeMcpBridgeCommand({
        dispatch,
        getState: () => ({ game: { game: currentGame } }),
        factionId: 'faction_2',
        command: researchCommand,
    });

    const dispatchError = await executeResearch(() => submitAiDecision.rejected(new Error('提交未送达'), 'request-1'));
    assert.equal(dispatchError.ok, false);
    assert.equal(dispatchError.status, 'dispatch_failed');
    assert.equal(dispatchError.error, '提交未送达');
    assert.equal(dispatchError.decisionRecordId, undefined);

    const missingReceipt = await executeResearch(() => submitAiDecision.fulfilled(currentGame, 'request-2'));
    assert.equal(missingReceipt.ok, false);
    assert.equal(missingReceipt.status, 'unconfirmed');
    assert.equal(missingReceipt.decisionRecordId, undefined);

    const denied = await executeResearch(fakeDispatch);
    assert.equal(denied.ok, false);
    assert.equal(denied.status, 'rejected');
    assert.equal(denied.rejected[0].reason, 'unknown_technology');
    assert.equal(currentGame.aiDecisionRecords[denied.decisionRecordId].mcpCommandId, researchCommand.commandId);
    const redelivered = await executeResearch(() => assert.fail('同一引擎命令不应重复执行'));
    assert.deepEqual(redelivered, denied);
});

test('客机 MCP 回执来自房主引擎，只有转发成功时返回未确认', async () => {
    const engine = new RealtimeSimulationEngine();
    const guestGame = engine.initializeState(createInitialGameState([
        { name: 'Human League', isHuman: true },
        { name: 'MCP Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        mapSeed: 'MCP-RELAY-1',
        regionCount: 48,
        archetype: 'continental',
    }));
    let hostGame = guestGame;
    let ack;
    const hostClient = {
        getState: () => ({ game: { game: hostGame }, room: { isOnline: true, isHost: true } }),
        dispatch(action) {
            assert.equal(action.type, 'game/_applySubmitAiDecision');
            const { factionId, decision, aiMeta } = action.payload;
            hostGame = engine.submitAiDecision(hostGame, factionId, decision, aiMeta);
        },
        _sendRaw(message) { ack = message; },
        publishDeltaFromState() {},
    };
    const guestState = () => ({ game: { game: guestGame }, room: { isOnline: true, isHost: false } });
    const execute = (commandId) => executeMcpBridgeCommand({
        dispatch: (thunk) => thunk(() => {}, guestState),
        getState: guestState,
        factionId: 'faction_2',
        command: { commandId, toolName: 'submit_command_batch', payload: { research_selection: 'unknown_research' } },
    });
    const bridge = {
        isOnline: true,
        submitAiDecision: (message) => {
            return relayDecision({ getState: guestState, _sendRequest: wire => {
                handleHostRelayedAiEvent(hostClient, 'relay_ai_decision', { ...wire, relayId: 'rly_mcp' });
                return ack;
            } }, message);
        },
    };
    setOnlineActionBridge(bridge);
    try {
        const receipt = await execute('cmd_authority');
        assert.equal(ack.type, 'relay_action_ack');
        assert.equal(ack.relayId, 'rly_mcp');
        assert.equal(ack.ok, true);
        assert.equal(receipt.ok, false);
        assert.equal(receipt.status, 'rejected');
        assert.equal(guestGame.aiDecisionRecords[receipt.decisionRecordId], undefined);
        assert.equal(hostGame.aiDecisionRecords[receipt.decisionRecordId].mcpCommandId, 'cmd_authority');

        bridge.submitAiDecision = () => ({ type: 'action_ack', ok: true });
        const pending = await execute('cmd_delivery_only');
        assert.equal(pending.ok, false);
        assert.equal(pending.status, 'unconfirmed');
    } finally {
        clearOnlineActionBridge(bridge);
    }
});

test('F3 缺失设施的科研在 MCP 直接提交与预检失效时返回结构化原因且不改研究状态', async (t) => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], { pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48, mapSeed: 'MCP-FACILITY-GATE' }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const factionId = 'faction_2';
    const getState = () => ({ game: { game: state } });
    const dispatch = (thunk) => thunk((action) => {
        if (action?.type !== 'game/_applySubmitAiDecision') return;
        const { decision, factionId: fid, aiMeta } = action.payload;
        state = engine.submitAiDecision(state, fid, decision, aiMeta);
    }, getState);

    const initialSnap = buildMcpFactionSnapshot(state, factionId);
    assert.equal(
        initialSnap.actionOptions.some((row) => row.type === 'RESEARCH' && row.technologyId === 'civic_materials_standards'),
        false,
        '缺设施科技不得出现在可执行 actionOptions 中',
    );
    const blockedEntry = initialSnap.board.research.facilityBlocked.find((row) => row.id === 'civic_materials_standards');
    assert.ok(blockedEntry && blockedEntry.missingFacilities.length === 2);

    const directCommand = {
        commandId: 'cmd_missing_facilities_direct',
        toolName: 'submit_command_batch',
        payload: { research_selection: 'civic_materials_standards' },
    };
    const directReceipt = await executeMcpBridgeCommand({ dispatch, getState, factionId, command: directCommand });
    assert.equal(directReceipt.ok, false);
    assert.equal(directReceipt.status, 'rejected');
    assert.equal(directReceipt.code, 'missing_facilities');
    assert.equal(directReceipt.missingFacilities.length, 2);
    assert.ok(directReceipt.formattedError.includes('砖石窑') && directReceipt.formattedError.includes('采石场'));
    assert.equal(state.factions[factionId].technology.researching, null);
    assert.deepEqual(
        await executeMcpBridgeCommand({ dispatch: () => assert.fail('重复命令不应重放'), getState, factionId, command: directCommand }),
        directReceipt,
    );

    // 建好同区采石场与砖石窑后预检通过，再停用采石场使预检失效：提交必须被拒且给出缺设施详情，不修改研究队列
    const city = Object.values(state.worldSites.byId).find((s) => s.kind === 'city' && s.ownerFactionId === factionId);
    state.worldSites.byId['f2-quarry'] = { ...city, id: 'f2-quarry', kind: 'quarry', status: 'operational', hp: 100, maxHp: 100, buildProgress: 1 };
    state.worldSites.byId['f2-kiln'] = { ...city, id: 'f2-kiln', kind: 'masonry_kiln', status: 'operational', hp: 100, maxHp: 100, buildProgress: 1 };
    state.worldSites.structureRevision += 1;
    const readySnap = buildMcpFactionSnapshot(state, factionId);
    const matOption = readySnap.actionOptions.find((row) => row.type === 'RESEARCH' && row.technologyId === 'civic_materials_standards');
    assert.ok(matOption, '两厂在役后应提供 civic_materials_standards 预检候选');

    state.worldSites.byId['f2-quarry'].disabled = true;
    state.worldSites.structureRevision += 1;
    const stalePlanReceipt = await executeMcpBridgeCommand({
        dispatch: () => assert.fail('设施失效后的过期预检不应进入引擎派发'),
        getState,
        factionId,
        command: {
            commandId: 'cmd_stale_facility_plan',
            toolName: 'submit_command_batch',
            payload: { planId: 'plan-before-quarry-disabled', planSelection: matOption.selection },
        },
    });
    assert.equal(stalePlanReceipt.ok, false);
    assert.equal(stalePlanReceipt.status, 'rejected');
    assert.equal(stalePlanReceipt.code, 'stale_plan');
    assert.equal(stalePlanReceipt.availabilityReason, 'missing_facilities');
    assert.ok(stalePlanReceipt.missingFacilities.some((item) => item.id === 'quarry' && item.status === 'disabled'));
    assert.equal(state.factions[factionId].technology.researching, null);
});
