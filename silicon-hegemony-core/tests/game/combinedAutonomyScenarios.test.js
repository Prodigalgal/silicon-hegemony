import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation, restoreBattlefieldForState } from '../../src/game/battlefield/battlefieldRegistry.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { constructWorldSiteAtPoint, damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { AIServiceController } from '../../src/services/AIServiceController.js';
import { applyGameStateDelta, computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { executeMcpBridgeCommand } from '../../src/services/mcpFactionBridge.js';
import { cutLandRoute } from '../helpers/sandboxRoadCut.js';

const BLUE = 'faction_1';
const RED = 'faction_2';
const RECEIVING_CITY = 'sector_010';
const OPERATOR_COMMAND = {
    commandId: 'red-goal-during-disconnect', toolName: 'submit_command_batch',
    payload: { actions: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region' }] },
};
const copy = (value) => JSON.parse(JSON.stringify(value));

function prepareGarrison(sim, state, engine = null) {
    const city = state.worldSites.byId['site:city:sector_001'];
    const wall = constructWorldSiteAtPoint(state, {
        factionId: BLUE, kind: 'sandbag_wall', planeX: city.planeX + 0.017, planeY: city.planeY,
        chargeCost: false, immediateOperational: true,
    });
    assert.ok(wall.ok, wall.error);
    const { planeX: x, planeY: y } = wall.site;
    for (let i = 0; i < 7; i += 1) {
        assert.ok(sim.spawnUnit({ factionId: BLUE, role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: x - 0.003 + i * 0.001, y: y + 0.002, eraIndex: 3 }) >= 0);
    }
    const from = [x - 0.004, y + 0.002], to = [x + 0.004, y + 0.002];
    if (engine) {
        const result = engine.submitPlayerOperations(state, BLUE, [{
            type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'hold_region', territoryId: city.regionId, holdSeconds: 300,
        }]);
        assert.equal(result.playerOperationFeedback.accepted, 1, result.playerOperationFeedback.rejectedReasons.join(', '));
        return result;
    }
    const line = sim.issueGarrisonLineOrder(state, BLUE, ...from, ...to, { forceRatio: 0.45 });
    assert.ok(line.ok, line.error);
    return line.corpsId;
}

for (const mode of ['local', 'endpoint', 'timeout', 'mcp_disconnect']) {
    test(`守线与断供联合回归，控制方式 ${mode}`, async (t) => {
        t.mock.method(console, 'log', () => {});
        t.mock.method(console, 'warn', () => {});
        const engine = new RealtimeSimulationEngine();
        const raw = buildProceduralCampaignGameState([
            { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
        ], { pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
            regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT' });
        raw.battlefieldSessionId = 'bf_combined_autonomy_modes';
        let state = engine.initializeState(raw);
        state.realtime.lastEconomyTickMs = 600_000;
        const initialSession = state.battlefieldSessionId;
        let sim = getBattlefieldSimulation(initialSession);
        sim._lastCivilianBirthSec = 600;
        for (let unit = 0; unit < sim.capacity; unit += 1) {
            if (sim.alive[unit] && sim.role[unit] === BATTLEFIELD_ROLES.CIVILIAN) sim.killUnit(unit);
        }
        const previousWatchdog = AIServiceController.hardDecisionWatchdogMs;
        t.after(() => {
            AIServiceController.resetSession();
            AIServiceController.setDecisionRunner();
            AIServiceController.hardDecisionWatchdogMs = previousWatchdog;
            disposeBattlefieldSimulation(initialSession);
            disposeBattlefieldSimulation(state.battlefieldSessionId);
        });
        const getState = () => ({ game: { game: state } });
        const dispatch = (thunk) => {
            if (typeof thunk !== 'function') return thunk;
            return thunk((action) => {
                const { decision, factionId, aiMeta, meta, errorMessage } = action.payload ?? {};
                if (action.type === 'game/_applySubmitAiDecision') state = engine.submitAiDecision(state, factionId, decision, aiMeta);
                if (action.type === 'game/_applyMarkAiThinking') state = engine.markAiThinking(state, factionId, meta);
                if (action.type === 'game/_applyMarkAiFailure') state = engine.markAiFailure(state, factionId, errorMessage);
            }, getState);
        };
        const advance = () => { state = engine.advanceSimulation(state, 250); };
        const stock = () => state.totalWarSandbox.settlements.byId[`settlement:${RECEIVING_CITY}`].storage.food;
        const outgoing = () => sim.settlementShipmentHistory[BLUE] ?? [];
        let goalId = null;
        let corpsId;
        if (mode !== 'local') {
            state = prepareGarrison(sim, state, engine);
            goalId = [...sim.autonomyGoals.keys()][0];
            for (let i = 0; i < 8 && !corpsId; i++) {
                advance();
                corpsId = sim.autonomyGoals.get(goalId).corpsId;
            }
            assert.ok(corpsId);
        } else corpsId = prepareGarrison(sim, state);
        const guardStartedAtMs = state.simulationTimeMs;
        const startingGuards = sim.corpsById.get(corpsId).defense.posts.map(({ unitUid }) => unitUid);
        const receiverId = `site:city:${RECEIVING_CITY}`;
        state.totalWarSandbox.settlements.byId[`settlement:${RECEIVING_CITY}`].storage.food = 0;
        assert.ok(queueTransportVehicleBuild(sim, state, BLUE, 'road', { count: 3, immediate: true, chargeCost: false }).ok);
        let truck;
        for (let i = 0; i < 160 && truck?.status !== 'enroute'; i += 1) {
            advance();
            truck ??= sim.convoys.find((row) => row.shipment?.targetTerritory === RECEIVING_CITY);
        }
        assert.equal(truck?.status, 'enroute');
        assert.equal(truck.targetSiteId, receiverId);
        const beforeIncident = copy(buildOnlineGameState(state));
        const post = sim.corpsById.get(corpsId).defense.posts[0];
        const casualty = post.unitUid;
        assert.ok(sim.spawnUnit({ factionId: BLUE, role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: post.x, y: post.y + 0.002, eraIndex: 3 }) >= 0);
        sim.killUnit(post.unitIndex);
        state = cutLandRoute(state, 0.497);
        assert.ok(damageWorldSite(state, receiverId, 100_000).destroyed);

        AIServiceController.resetSession();
        AIServiceController.init({ getState, dispatch });
        const config = mode === 'mcp_disconnect' ? { aiExecutionMode: 'mcp_token' }
            : { model: 'scenario-model', apiKey: 'test', llmEnabled: mode !== 'local' };
        AIServiceController.setAiConfigurations({ [RED]: config });
        AIServiceController.hardDecisionWatchdogMs = 25;
        let requests = 0;
        let deadlineSignal;
        AIServiceController.setDecisionRunner(async (_endpoint, _prompt, { signal }) => {
            requests += 1;
            deadlineSignal = signal;
            if (mode === 'timeout') return new Promise(() => {});
            return { decision: { optionId: 'continue' }, meta: { source: 'llm', model: 'scenario-model' } };
        });
        const pendingDecision = AIServiceController.generateRealtimeDecision(RED, state, { ignoreCooldown: true });
        for (let i = 0; i < 4; i += 1) advance();
        const decision = await pendingDecision;
        assert.equal(requests, ['endpoint', 'timeout'].includes(mode) ? 1 : 0);
        if (mode === 'timeout') {
            assert.ok(deadlineSignal.aborted);
            assert.equal(state.aiStates[RED].lastDecisionSource, 'fallback');
        }
        if (mode === 'endpoint') assert.equal(decision.source, 'llm');
        if (mode === 'local') assert.equal(decision.source, 'local_rule');
        const territoryId = Object.values(state.territories).find(area => area.owner === RED).id;
        const command = copy(OPERATOR_COMMAND);
        command.payload.actions[0].territoryId = territoryId;
        const submitOperator = () => executeMcpBridgeCommand({ dispatch, getState, factionId: RED, command });
        let firstReceipt;
        if (mode === 'mcp_disconnect') {
            assert.equal(decision.reason, 'mcp_controlled');
            firstReceipt = await submitOperator();
            assert.ok(firstReceipt.ok, firstReceipt.error);
        }

        const host = copy(buildOnlineGameState(state));
        const delta = copy(computeGameStateDelta(beforeIncident, host));
        const resumed = applyGameStateDelta(beforeIncident, delta);
        disposeBattlefieldSimulation(initialSession);
        restoreBattlefieldForState(resumed, resumed.battlefieldSnapshot, { newSession: true });
        state = resumed;
        sim = getBattlefieldSimulation(state.battlefieldSessionId);
        if (goalId) assert.equal(sim.autonomyGoals.get(goalId).corpsId, corpsId);
        if (mode === 'mcp_disconnect') assert.deepEqual(await submitOperator(), firstReceipt);

        let delivered;
        let returned;
        for (let i = 0; i < 520 && !(delivered && returned); i += 1) {
            advance();
            delivered ??= outgoing().find((row) => row.targetTerritory === RECEIVING_CITY && row.deliveredCargo.food);
            returned ??= outgoing().find((row) => row.convoyId === truck.id);
        }
        assert.equal(returned?.status, 'returned');
        assert.deepEqual(delivered?.deliveredCargo, { food: 16 });
        assert.notEqual(delivered.arrivalSiteId, receiverId);
        assert.ok(stock() >= 16);
        assert.equal(outgoing().filter((row) => row.convoyId === delivered.convoyId).length, 1);
        const restoredLine = sim.corpsById.get(corpsId).defense;
        assert.notEqual(restoredLine.posts[0].unitUid, casualty);
        assert.ok(restoredLine.reinforcements > 0);
        const living = new Set();
        for (let i = 0; i < sim.capacity; i += 1) {
            if (sim.alive[i]) living.add(sim.unitUid[i]);
        }
        const losses = startingGuards.filter((id) => !living.has(id)).length;
        assert.ok(losses >= 1);
        const guardDurationMs = state.simulationTimeMs - guardStartedAtMs;
        t.diagnostic(`守线保持 ${guardDurationMs} ms，岗位初始人员损失 ${losses} 人，缺粮 ${delivered.settledAtMs} ms，端点请求 ${requests} 次`);
    });
}
