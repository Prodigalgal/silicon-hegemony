import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { admitOperationProposalBatch, validateRealtimeAction } from '../../src/engine/AdmissionController.js';
import { completeFinishedJobs, retireLegacyJobs, startQueuedJobs } from '../../src/engine/realtime/realtimeOperations.js';
import { handleHostRelayedAiEvent, handleHostRelayedPlayerOperations, submitAiDecision as relayDecision,
    submitPlayerOperations as relayOrders } from '../../src/services/client/online/onlineGameSync.js';
import { STRATEGIC_COMMAND_VERSION, usesStrategicCommand } from '../../src/game/battlefield/autonomy/strategicCommandPolicy.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/BattlefieldSim.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { applyWorkerProgressToSite } from '../../src/game/sovereignty/worldSites.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { buildFactionPlanOptions } from '../../src/ai/strategy/factionPlanOptions.js';
import { buildMcpFactionSnapshot, executeMcpBridgeCommand } from '../../src/services/mcpFactionBridge.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';

const BLUE = 'faction_1';
const RED = 'faction_2';
const region = 'sector_001';

function fixture(t) {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], { pixelSandbox: true, startingEra: 'primitive', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT' }));
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.factions[BLUE].money = 20_000;
    return {
        engine, sim, get state() { return state; },
        advance(ms) { state = engine.advanceSimulation(state, ms); },
        submit(fields) {
            state = engine.submitPlayerOperations(state, BLUE, [{ type: 'SANDBOX_AUTONOMY_GOAL', ...fields }]);
            return state.playerOperationFeedback;
        },
    };
}

function provideConstructionWork(state, site) {
    assert.ok(applyWorkerProgressToSite(state, site.id, {
        mode: 'build', power: site.materialsRequired, workerFactionId: BLUE,
    }).ok);
    for (let second = 0; second <= site.constructionLaborSeconds; second++) {
        applyWorkerProgressToSite(state, site.id, { mode: 'build_labor', power: 1, workerFactionId: BLUE, nowSec: second });
    }
    assert.equal(state.worldSites.byId[site.id].status, 'operational');
}

test('正常像素对局在玩家、端点和 MCP 入口统一拒收旧写操作', async t => {
    const game = fixture(t);
    const { state, engine } = game;
    const player = engine.submitPlayerOperations(state, BLUE, [
        { type: 'BUILD_AT_POINT', kind: 'granary', planeX: 0.5, planeY: 0.5 },
        { type: 'SANDBOX_MEDICAL_AID', unit_uid: 1 },
        { type: 'SANDBOX_AUTONOMY_GOAL', kind: 'hold_line', from: [0.2, 0.4], to: [0.3, 0.4] },
        { type: 'SANDBOX_AUTONOMY_GOAL', kind: 'hold_region', territoryId: region, unitUid: 1 },
    ]);
    assert.equal(player.playerOperationFeedback.rejected, 4);
    assert.equal(player.playerOperationFeedback.accepted, 0);
    const ai = engine.submitAiDecision(state, RED, {
        commandIntents: [{ type: 'PATROL_AREA', target: [0.5, 0.5] }],
        proposals: [{ operationType: 'BUILD_FACTORY', params: { territory_id: 'sector_002' } }],
    }, { source: 'local_rule' });
    const records = Object.values(ai.aiDecisionRecords);
    assert.equal(records.at(-1).rejected.length, 2);
    const mcp = await executeMcpBridgeCommand({
        getState: () => ({ game: { game: state } }), factionId: RED,
        command: { commandId: 'command_old', toolName: 'build_at_point', payload: { plane_x: 0.5, plane_y: 0.5, kind: 'granary' } },
    });
    assert.equal(mcp.ok, false);
    assert.equal(buildMcpFactionSnapshot(state, RED).strategicCommandVersion, 1);
    assert.ok(buildFactionPlanOptions(state, RED).every(entry => !entry.order || entry.order.type === 'AUTONOMY_GOAL'));
});

test('建筑指标使用实体工地、预算与持久化幂等回执', t => {
    const game = fixture(t);
    const { sim } = game;
    const command = { kind: 'build_structures', territoryId: region, siteKind: 'granary', count: 2, requestId: 'build-2' };
    const goalId = game.submit(command).acceptedGoalIds[0];
    assert.equal(game.submit(command).acceptedGoalIds[0], goalId);
    assert.equal(game.submit({ ...command, count: 3 }).rejected, 1);
    game.advance(1000);
    const goal = sim.autonomyGoals.get(goalId);
    const site = game.state.worldSites.byId[goal.siteIds[0]];
    assert.equal(site.status, 'constructing');
    assert.equal(site.regionId, region);
    assert.equal(goal.completedCount, 0);
    assert.equal(goal.moneyUsed, 180);
    assert.equal(goal.cargoUsed, 9);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    assert.deepEqual(restored.autonomyGoals.get(goalId), goal);
    assert.deepEqual([...restored.autonomyGoalReceipts.keys()], [...sim.autonomyGoalReceipts.keys()]);
    provideConstructionWork(game.state, site);
    for (let i = 0; i < 18; i++) game.advance(1000);
    assert.equal(goal.completedCount, 1);
    assert.equal(goal.siteIds.length, 2);
    assert.equal(goal.moneyUsed, 360);
});

test('调产实际限制排程，仓库存量和货运不参与产量口径', t => {
    const game = fixture(t);
    const depot = getSettlementCargoEndpoint(game.state, region);
    const { territory, settlement } = depot;
    const siteLevels = { forestry_camp: 1, sawmill: 2 };
    const controls = { logs: { cap: 0.5, boost: 1 }, wood: { cap: 1.1, boost: 1 } };
    const stock = { logs: 30, wood: 60 };
    const original = calculateSettlementProductionLineSummary(game.state, settlement, territory, stock, siteLevels);
    const adjusted = calculateSettlementProductionLineSummary(game.state, settlement, territory, stock, siteLevels, null, 0, controls);
    assert.ok(original.production.logs > 0.5);
    assert.ok(original.production.wood > 1.1);
    assert.equal(adjusted.production.logs, 0.5);
    assert.ok(adjusted.production.wood <= 1.1);
    assert.ok(adjusted.inputConsumed.logs < original.inputConsumed.logs);
    assert.equal(stock.logs, 30);
    assert.equal(stock.wood, 60);
    assert.equal(game.submit({ kind: 'production_target', territoryId: region, resourceType: 'wood', outputDelta: 5 }).rejected, 1);
    const target = game.submit({ kind: 'production_target', territoryId: region, resourceType: 'wood', targetOutput: 0 });
    assert.equal(target.accepted, 1, target.rejectedReasons.join(', '));
    for (let i = 0; i < 40; i++) game.advance(1000);
    const goal = game.sim.autonomyGoals.get(target.acceptedGoalIds[0]);
    assert.equal(goal.reason, 'production_maintained');
    assert.equal(goal.observedOutput, 0);
    assert.equal(goal.productionSamples.length, 3);
});

test('区域驻守由本地挑选岗位，拆除先进入工人工作队列', t => {
    const game = fixture(t);
    const { sim } = game;
    const city = game.state.worldSites.byId['site:city:sector_001'];
    const build = game.submit({ kind: 'build_structures', territoryId: region, siteKind: 'granary', count: 1 });
    game.advance(1000);
    const buildGoal = sim.autonomyGoals.get(build.acceptedGoalIds[0]);
    const existing = game.state.worldSites.byId[buildGoal.siteIds[0]];
    provideConstructionWork(game.state, existing);
    for (let i = 0; i < 17; i++) game.advance(1000);
    assert.equal(buildGoal.status, 'completed');
    for (let index = 0; index < 8; index++) sim.spawnUnit({
        factionId: BLUE, role: BATTLEFIELD_ROLES.MILITIA, x: city.planeX + 0.002 * index, y: city.planeY,
    });
    const guard = game.submit({ kind: 'hold_region', territoryId: region });
    const teardown = game.submit({ kind: 'demolish_structures', territoryId: region, siteKind: 'granary', count: 1 });
    assert.equal(guard.accepted, 1, guard.rejectedReasons.join(', '));
    assert.equal(teardown.accepted, 1, teardown.rejectedReasons.join(', '));
    for (let i = 0; i < 16; i++) game.advance(1000);
    const held = sim.autonomyGoals.get(guard.acceptedGoalIds[0]);
    assert.ok(held.line, held.reason);
    assert.ok(held.corpsId, held.reason);
    const corps = sim.corpsById.get(held.corpsId);
    assert.ok(corps.defense.posts.every(post => querySovereigntyAtPlane(game.state, post.x, post.y).regionId === region));
    const marked = game.state.worldSites.byId[existing.id];
    assert.equal(marked.decommission.goalId, teardown.acceptedGoalIds[0]);
    assert.ok(marked.decommission.workDone < marked.decommission.workRequired);
    const cancelled = game.submit({ operation: 'cancel', goalId: teardown.acceptedGoalIds[0], expectedRevision: 1 });
    assert.equal(cancelled.accepted, 1);
    game.advance(1000);
    assert.ok(game.state.worldSites.byId[existing.id]);
    assert.equal(game.state.worldSites.byId[existing.id].decommission, undefined);
});

test('沙盘准入以模式为准，缺少协议版本和下层入口均不能绕回旧队列', t => {
    const { state, engine, sim } = fixture(t);
    assert.equal(state.strategicCommandVersion, STRATEGIC_COMMAND_VERSION);
    const legacy = { type: 'BUILD_AT_POINT', kind: 'granary', planeX: 0.5, planeY: 0.5 };
    for (const version of [undefined, 0, 999]) {
        const old = { ...state, strategicCommandVersion: version };
        assert.ok(usesStrategicCommand(old));
        assert.equal(engine.submitPlayerOperations(old, BLUE, [legacy]).playerOperationFeedback.rejected, 1);
        assert.equal(validateRealtimeAction(old, BLUE, legacy).ok, false);
    }
    assert.equal(usesStrategicCommand({ strategicCommandVersion: 1, pixelSandboxEnabled: false }), false);
    delete state.strategicCommandVersion;
    const direct = engine.submitCommandIntent(state, { type: 'MOVE', factionId: BLUE, targetTerritory: region });
    assert.equal(Object.keys(direct.totalWarSandbox.missions.byId).length, 0);
    assert.ok(direct.worldEvents.some(event => event.summary?.includes('战略目标')));
    const before = state.factions[RED].actionPoints;
    const result = admitOperationProposalBatch(state, RED, { proposals: [
        { action: legacy },
        { operationType: 'RESEARCH_ATTACK', params: { unitUid: 12 } },
        { operationType: 'RESEARCH_ATTACK', action: legacy },
        { operationType: 'RESEARCH_ATTACK', params: {}, orders: [legacy] },
        { type: 'RESEARCH_ATTACK', action: { type: 'RESEARCH_ATTACK' }, params: { plane_x: 0.2 } },
        { actions: [legacy] },
    ] });
    assert.equal(result.rejected.length, 6);
    assert.equal(result.accepted.length, 0);
    assert.equal(Object.keys(state.jobs).length, 0);
    assert.equal(state.factions[RED].actionPoints, before);
    assert.equal(sim.autonomyGoals.size, 0);
});

test('旧档只撤销未落地的旧任务，释放预留一次并保留科研和冻结的原快照', t => {
    const { state } = fixture(t);
    const faction = Object.freeze({ ...state.factions[BLUE], reservedMoney: 40, reservedComputingPower: 10,
        actionPoints: 0, actionPointCap: 10 });
    state.factions = Object.freeze({ ...state.factions, [BLUE]: faction });
    const jobs = ['running', 'queued', 'completed', 'running'].map((status, index) => Object.freeze({
        id: 'job' + index, operationId: 'op' + index, factionId: BLUE, status, endsAtMs: 120000,
        action: { type: index === 3 ? 'RESEARCH_ATTACK' : 'MOVE' },
        reservedResources: { money: 15, computingPower: 4, actionPoints: 1 },
    }));
    state.jobs = Object.freeze(Object.fromEntries(jobs.map(job => [job.id, job])));
    state.operations = Object.freeze(Object.fromEntries(jobs.map(job => [job.operationId, Object.freeze({
        ...job, id: job.operationId, jobId: job.id,
    })])));
    startQueuedJobs(state);
    completeFinishedJobs(state);
    retireLegacyJobs(state);
    assert.deepEqual(Object.values(state.jobs).map(job => job.status), ['cancelled', 'cancelled', 'completed', 'running']);
    assert.equal(state.operations.op1.failureReason, 'strategic_command_migrated');
    assert.equal(state.factions[BLUE].reservedMoney, 10);
    assert.equal(state.factions[BLUE].reservedComputingPower, 2);
    assert.equal(state.factions[BLUE].actionPoints, 2);
    assert.equal(faction.reservedMoney, 40);
    assert.equal(jobs[1].status, 'queued');
});

test('以目标版本修改、撤回，拒绝伪造身份、嵌套旧指令与越代建设', t => {
    const game = fixture(t);
    const create = { kind: 'hold_region', territoryId: region, requestId: 'guard-1' };
    for (const field of ['siteId', 'actor', 'createdBy', 'factionId', 'chargeCost', 'route', 'corpsId', 'plane_x', 'params']) {
        const denied = game.submit({ ...create, [field]: field === 'params' ? { unitUid: 42 } : false });
        assert.equal(denied.accepted, 0);
        assert.ok(denied.rejectedReasons[0].includes(field));
    }
    assert.equal(game.submit({ kind: 'build_structures', siteKind: 'airbase', count: 1, territoryId: region }).rejected, 1);
    const [receipt] = game.submit(create).goalReceipts;
    const { goalId } = receipt;
    assert.equal(receipt.revision, 1);
    assert.equal(game.submit({ goalId, priority: 1 }).accepted, 0);
    const edit = { goalId, priority: 1, expectedRevision: 1, requestId: 'guard-update' };
    const updated = game.submit(edit);
    assert.equal(updated.goalReceipts[0].revision, 2);
    assert.deepEqual(game.submit(edit).goalReceipts, updated.goalReceipts);
    assert.equal(game.submit({ ...edit, requestId: 'stale' }).rejected, 1);
    assert.equal(game.submit({ goalId, operation: 'cancel', expectedRevision: 1 }).rejected, 1);
    const cancel = { goalId, operation: 'cancel', requestId: 'guard-cancel', expectedRevision: 2 };
    const cancelled = game.submit(cancel);
    assert.equal(cancelled.goalReceipts[0].revision, 3);
    assert.deepEqual(game.submit(cancel).goalReceipts, cancelled.goalReceipts);
    assert.equal(game.sim.autonomyGoals.get(goalId).status, 'cancelled');
});

test('客机指令绑定战局和版本，房主不受理旧包、无请求号、过期会话和越权 AI', t => {
    const game = fixture(t);
    let current = game.state;
    let ack;
    let dispatches = 0;
    const host = {
        getState: () => ({ room: { isHost: true }, game: { game: current } }),
        _sendRaw(message) { ack = message; },
        publishDeltaFromState() {},
        dispatch({ payload }) {
            dispatches++;
            current = payload.actions
                ? game.engine.submitPlayerOperations(current, payload.factionId, payload.actions, payload.metadata)
                : game.engine.submitAiDecision(current, payload.factionId, payload.decision, payload.aiMeta);
        },
    };
    const guest = { getState: host.getState, _sendRequest: msg => ({ ...msg, relayId: 'relay' }) };
    const order = { type: 'SANDBOX_AUTONOMY_GOAL', kind: 'hold_region', territoryId: region, requestId: 'remote-1' };
    const packet = relayOrders(guest, { factionId: BLUE, actions: [order] });
    const relay = msg => { handleHostRelayedPlayerOperations(host, msg); return ack; };
    assert.equal(relay({ ...packet, metadata: {} }).ok, false);
    assert.equal(relay({ ...packet, metadata: { ...packet.metadata, battlefieldSessionId: 'stale' } }).ok, false);
    assert.equal(relay({ ...packet, actions: [{ ...order, requestId: undefined }] }).ok, false);
    host.awaitingHostSync = true;
    assert.equal(relay(packet).ok, false);
    host.awaitingHostSync = false;
    assert.equal(dispatches, 0);
    assert.equal(relay({ ...packet, actions: [{ type: 'BUILD_AT_POINT' }] }).ok, false);
    const admitted = relay(packet);
    assert.ok(admitted.ok, admitted.error);
    assert.deepEqual(relay(packet).playerOperationFeedback.goalReceipts, admitted.playerOperationFeedback.goalReceipts);
    assert.equal(game.sim.autonomyGoals.size, 1);
    const territoryId = Object.values(current.territories).find(row => row.owner === RED).id;
    const ai = relayDecision(guest, { factionId: RED, decision: {
        commandIntents: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId, requestId: 'remote-ai' }],
    }, aiMeta: { source: 'mcp', mcpCommandId: 'remote-ai' } });
    const relayAi = msg => { handleHostRelayedAiEvent(host, 'relay_ai_decision', msg); return ack; };
    assert.equal(relayAi({ ...ai, aiMeta: { ...ai.aiMeta, strategicCommandVersion: 0 } }).ok, false);
    assert.equal(relayAi({ ...ai, factionId: BLUE }).aiDecisionReceipt.ok, false);
    assert.equal(game.sim.autonomyGoals.size, 1);
    assert.ok(relayAi(ai).aiDecisionReceipt.ok);
    assert.equal(game.sim.autonomyGoals.size, 2);
});


test('the player can retune civilian output without replacing the objective or its existing work',t=>{
    const game=fixture(t);
    const before=game.submit({kind:'production_target',territoryId:region,resourceType:'wood',targetOutput:2});
    assert.equal(before.accepted,1);
    const id=before.acceptedGoalIds[0];
    const goal=game.sim.autonomyGoals.get(id);
    const revision=goal.revision;
    goal.siteIds=['retained-existing-work'];
    goal.productionSamples=[{output:2}];
    const startBudget=goal.moneyBudget;
    const updated=game.submit({goalId:id,expectedRevision:revision,targetOutput:3});
    assert.equal(updated.accepted,1,JSON.stringify(updated));
    assert.equal(goal.targetOutput,3);
    assert.equal(goal.resourceType,'wood');
    assert.equal(goal.moneyBudget,startBudget);
    assert.deepEqual(goal.siteIds,['retained-existing-work']);
    assert.deepEqual(goal.productionSamples,[]);
    assert.equal(goal.revision,revision+1);
    assert.equal(game.submit({goalId:id,expectedRevision:revision,targetOutput:4}).accepted,0);
    assert.equal(game.submit({goalId:id,expectedRevision:goal.revision,targetOutput:-1}).accepted,0);
    assert.equal(goal.targetOutput,3);
});
