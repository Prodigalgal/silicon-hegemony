import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/BattlefieldSim.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { buildMcpFactionSnapshot, executeMcpBridgeCommand } from '../../src/services/mcpFactionBridge.js';
import { buildFactionPlanOptions } from '../../src/ai/strategy/factionPlanOptions.js';
import { getSiteWorkCargo, startWorkerMaterialOrder } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { tryWorkerMaterialReassignment } from '../../src/game/battlefield/society/workerJobContinuity.js';

const OWN = 'faction_1';
const AI = 'faction_2';

function fixture(t) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    }));
    const id = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(id));
    return { engine, state, sim: getBattlefieldSimulation(id) };
}

test('目标验权、撤回和旧档升级共用同一战场契约', (t) => {
    const { engine, state, sim } = fixture(t);
    const playerGoal = { type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'restore_settlement', territoryId: 'sector_001', cargoBudget: 17 };
    const updated = engine.submitPlayerOperations(state, OWN, [playerGoal]);
    assert.equal(updated.playerOperationFeedback.accepted, 1, updated.playerOperationFeedback.rejectedReasons.join(', '));
    const [goal] = updated.battlefieldSummary.autonomyGoals;
    assert.equal(goal.source, 'player');
    assert.equal(executeAutonomyGoal(sim, updated, AI, { operation: 'cancel', goalId: goal.id }).ok, false);
    assert.equal(executeAutonomyGoal(sim, updated, OWN, { operation: 'cancel', goalId: goal.id }).ok, false);
    assert.equal(engine.submitPlayerOperations(updated, OWN, [playerGoal]).playerOperationFeedback.accepted, 0);
    const adjust = { type: playerGoal.type, goalId: goal.id, expectedRevision: 1, cargoBudget: 23, priority: 3 };
    assert.equal(engine.submitPlayerOperations(updated, OWN, [adjust]).playerOperationFeedback.accepted, 1);
    assert.equal(sim.autonomyGoals.get(goal.id).cargoBudget, 23);
    const snap = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, snap);
    assert.deepEqual(restored.autonomyGoals.get(goal.id), sim.autonomyGoals.get(goal.id));
    const cancel = { operation: 'cancel', goalId: goal.id, expectedRevision: 2 };
    assert.equal(executeAutonomyGoal(restored, updated, OWN, { ...cancel, createdBy: 'player' }).ok, false);
    assert.equal(executeAutonomyGoal(restored, updated, OWN, cancel, { actor: 'player' }).ok, true);
    assert.equal(restored.autonomyGoals.get(goal.id).reason, 'order_cancelled');
    delete snap.state.maps.autonomyGoals;
    delete snap.state.maps.autonomyGoalReceipts;
    delete snap.state.maps.suspendedWorkerJobs;
    delete snap.state.maps.deferredWorkSites;
    delete snap.state.maps.unitSightMemory;
    delete snap.state.nextAutonomyGoalId;
    const legacy = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(legacy, snap);
    assert.equal(legacy.autonomyGoals.size, 0);
    assert.equal(executeAutonomyGoal(legacy, updated, OWN, playerGoal, { actor: 'player' }).goalId, 'goal_1');
});

test('MCP 和端点候选能提交持久化目标，查询按势力隔离', async (t) => {
    const fixtureState = fixture(t);
    const { engine, sim } = fixtureState;
    let { state } = fixtureState;
    const territoryId = state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byFactionId[AI][0]].territoryId;
    const storage = state.totalWarSandbox.settlements.byId[`settlement:${territoryId}`].storage;
    storage.food = 0;
    const options = buildFactionPlanOptions(state, AI);
    const option = options.find(entry => entry.type === 'AUTONOMY_GOAL' && entry.regionId === territoryId);
    assert.ok(option);
    const getState = () => ({ game: { game: state } });
    const dispatch = thunk => typeof thunk !== 'function' ? thunk : thunk(action => {
        if (action.type === 'game/_applySubmitAiDecision') {
            state = engine.submitAiDecision(state, AI, action.payload.decision, action.payload.aiMeta);
        }
        return action;
    }, getState);
    const command = { commandId: 'goal-contract-mcp-1', toolName: 'submit_command_batch', payload: { actions: [option.order] } };
    const submit = () => executeMcpBridgeCommand({ dispatch, getState, factionId: AI, command });
    const receipt = await submit();
    assert.ok(receipt.ok, JSON.stringify(receipt));
    const goalId = receipt.accepted[0].goalId;
    assert.ok(goalId);
    assert.deepEqual(await submit(), receipt);
    const conflicting = { ...command, payload: { actions: [{ ...option.order, priority: option.order.priority === 1 ? 2 : 1 }] } };
    const conflict = await executeMcpBridgeCommand({ dispatch, getState, factionId: AI, command: conflicting });
    assert.equal(conflict.code, 'request_conflict');
    assert.equal(sim.autonomyGoals.size, 1);
    assert.equal(sim.autonomyGoals.size, 1);
    state = engine.advanceSimulation(state, 1000);
    const ownSnapshot = buildMcpFactionSnapshot(state, AI);
    const otherSnapshot = buildMcpFactionSnapshot(state, OWN);
    assert.equal(ownSnapshot.board.pixelSandbox.goals[0].id, goalId);
    assert.equal(otherSnapshot.board.pixelSandbox.goals.length, 0);
    assert.ok(ownSnapshot.operationalUnits.length > 0);
    const ownUids = new Set(otherSnapshot.operationalUnits.map(unit => unit.uid));
    assert.ok(ownSnapshot.operationalUnits.every(unit => !ownUids.has(unit.uid)));
});

test('无货时工人可先做别的工作，缺料需求在转岗与读档后保留', (t) => {
    const { state, sim } = fixture(t);
    const city = state.worldSites.byId['site:city:sector_001'];
    const idx = sim.spawnUnit({ factionId: OWN, role: BATTLEFIELD_ROLES.WORKER, x: city.planeX + 0.004, y: city.planeY });
    assert.ok(idx >= 0);
    const target = { ...city, id: 'waiting-work', status: 'constructing', materialsRequired: 4, materialsDelivered: 0, buildProgress: 0.08 };
    const secondary = { ...city, id: 'ready-work', status: 'constructing', materialsRequired: 4, materialsDelivered: 2, buildProgress: 0.1 };
    state.worldSites.byId[target.id] = target;
    state.worldSites.byId[secondary.id] = secondary;
    const stock = state.totalWarSandbox.settlements.byId[`settlement:${city.regionId}`].storage;
    for (const key of Object.keys(getSiteWorkCargo(target))) stock[key] = 0;
    const order = startWorkerMaterialOrder(sim, idx, OWN, target);
    sim.simTimeSec = 7;
    const frame = { sim, state, jobAssignCount: new Map([[target.id, 1]]) };
    const unit = { i: idx, fid: OWN, ux: sim.x[idx], uy: sim.y[idx], counts: { freeWorkers: [] }, ownJobs: [
        { site: target, mode: 'build', priority: 2 }, { site: secondary, mode: 'build', priority: 1 },
    ] };
    assert.equal(tryWorkerMaterialReassignment(frame, unit, target)?.site.id, secondary.id);
    assert.equal(sim.workMaterialOrdersByUnit.has(idx), false);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    assert.equal(restored.suspendedWorkerJobs.get(idx).siteId, target.id);
    assert.equal(restored.deferredWorkSites.get(target.id).createdAtSec, order.createdAtSec);
    assert.equal(restored.deferredWorkSites.size, 1);
});
