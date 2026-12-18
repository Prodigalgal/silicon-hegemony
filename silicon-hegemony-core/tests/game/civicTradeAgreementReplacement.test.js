import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { calculateFactionEconomyBreakdown } from '../../src/engine/realtime/economy/territoryEconomy.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { CIVIC_TRADE_PAUSE_MS, describeCivicTradePolicy } from '../../src/game/civicTradePolicy.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave } from '../../src/store/gameSlice.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

const A = 'faction_1', B = 'faction_2', C = 'faction_3';
const TRADE = 'TRADE_AGREEMENT', PACT = 'NON_AGGRESSION_PACT';
const audit = (state, from=A, to=B) => describeCivicTradePolicy(state, from, to, { includeAudit: true });
const income = (state, id) => calculateFactionEconomyBreakdown(state, id).tradeBonus;

function fixture(t, third=false) {
    const engine = new RealtimeSimulationEngine();
    const names = third ? ['Amber','Bayside','Cliff'] : ['Amber','Bayside'];
    const state = engine.initializeState(createInitialGameState(names.map(name => ({name, isHuman:true})), {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental', regionCount:44,
        startingEra:ERA_IDS.MODERN, frontierFounding:true, pixelSandbox:true,
    }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const tie = () => ({ type:TRADE });
    state.diplomaticTies = { [A]:{[B]:tie()}, [B]:{[A]:tie()} };
    if (third) { state.diplomaticTies[A][C]=tie(); state.diplomaticTies[C]={[A]:tie()}; }
    state.diplomaticProposals = [{from:A, to:B, type:PACT}, {from:A, to:B, type:TRADE}];
    return { engine, state };
}

function op(engine, state, actor, action, accepted=1) {
    const next = engine.submitPlayerOperations(state, actor, [action]);
    assert.equal(next.playerOperationFeedback?.accepted ?? 0, accepted, JSON.stringify(next.playerOperationFeedback));
    return next;
}
const policy = (to, mode, expectedRevision) => ({type:ACTION_TYPES.SANDBOX_SET_CIVIC_TRADE, target_faction_id:to, mode, expectedRevision});
const response = (proposal_type, reply='ACCEPT') => ({type:ACTION_TYPES.RESPOND_DIPLOMACY, from_faction_id:A, proposal_type, response:reply});

test('accepting a non-trade replacement finalizes both directed pauses before a same-timestamp trade renewal', t => {
    const {engine,state} = fixture(t);
    const before = [income(state,A),income(state,B)];
    assert.ok(before.every(v=>v>0));
    let current = op(engine,state,A,policy(B,'pause',0));
    current = op(engine,current,B,policy(A,'pause',0));
    const first = audit(current);
    assert.deepEqual([income(current,A),income(current,B)],[0,0]);
    current = engine.advanceSimulation(current,500);
    assert.equal(current.simulationTimeMs,500);
    current = op(engine,current,B,response(PACT));
    assert.equal(audit(current).agreementActive,false);
    const closed = audit(current);
    assert.equal(closed.history.length,2,'both paused policies must already have terminal receipts before the next tick');
    for (const [ended, original] of [[closed.selfPolicy,first.selfPolicy],[closed.peerPolicy,first.peerPolicy]]) {
        assert.equal(ended.id,original.id);
        assert.equal(ended.status,'withdrawn');
        assert.equal(ended.reason,'agreement_unavailable');
        assert.equal(ended.endedAtMs,500);
        assert.equal(ended.intendedEndAtMs,original.intendedEndAtMs);
    }
    assert.equal(closed.revision,2);
    assert.equal(audit(current,B,A).revision,2);
    current = op(engine,current,B,response(TRADE));
    assert.equal(current.simulationTimeMs,500);
    assert.equal(audit(current).paused,false);
    assert.deepEqual(audit(current).history, closed.history);
    assert.deepEqual([income(current,A),income(current,B)],before);
    const ticked = engine.advanceSimulation(current,250);
    assert.deepEqual(audit(ticked).history,closed.history);
    const save = JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game:ticked}}})));
    const restored = gameReducer(undefined,gameLoadedFromSave(save)).game;
    t.after(() => disposeBattlefieldSimulation(restored.battlefieldSessionId));
    assert.deepEqual(audit(restored),audit(ticked));
    const stale = op(engine,restored,A,policy(B,'pause',1),0);
    assert.deepEqual(audit(stale),audit(ticked));
    const fresh = op(engine,stale,A,policy(B,'pause',2));
    assert.notEqual(audit(fresh).selfPolicy.id,first.selfPolicy.id);
    assert.deepEqual(audit(fresh).history,closed.history);
});

test('rejection, unmatched or same-type responses preserve the original pause; replacement only settles its pair', t => {
    const {engine,state} = fixture(t,true);
    let current = op(engine,state,A,policy(B,'pause',0));
    current = op(engine,current,A,policy(C,'pause',0));
    const first = audit(current);
    const table = s => s.totalWarSandbox.diplomacy.civicTradePauses;
    // Another unavailable relationship awaits its own tick. Accepting an A/B
    // proposal is a command for A/B only, not a simulation-wide advance.
    current = {...current, diplomaticTies:{ ...current.diplomaticTies,
        [A]:{...current.diplomaticTies[A], [C]:{type:'NON_AGGRESSION'}},
        [C]:{[A]:{type:'NON_AGGRESSION'}} }};
    const unrelated = structuredClone(table(current)[A][C]);
    const unmatched = op(engine,current,C,response(PACT),0);
    assert.deepEqual(audit(unmatched),first);
    const rejected = op(engine,current,B,response(PACT,'REJECT'));
    assert.deepEqual(audit(rejected),first);
    const renewed = op(engine,current,B,response(TRADE));
    assert.deepEqual(audit(renewed),first);
    const changed = op(engine,current,B,response(PACT));
    assert.deepEqual(table(changed)[A][C],unrelated);
    assert.equal(audit(changed).history.length,1);
    assert.equal(audit(changed).history[0].id,first.selfPolicy.id);
    const duplicate = op(engine,changed,B,response(PACT),0);
    assert.deepEqual(audit(duplicate),audit(changed));
});

test('replacement at an already-reached deadline records natural expiry, not early withdrawal', t => {
    const {engine,state} = fixture(t);
    const paused = op(engine,state,A,policy(B,'pause',0));
    const expired = op(engine,{...paused, simulationTimeMs:CIVIC_TRADE_PAUSE_MS+25},B,response(PACT));
    const ended = audit(expired).selfPolicy;
    assert.equal(ended.id,audit(paused).selfPolicy.id);
    assert.equal(ended.reason,'duration_elapsed');
    assert.equal(ended.endedAtMs,CIVIC_TRADE_PAUSE_MS);
    assert.equal(expired.totalWarSandbox.diplomacy.civicTradePauses[A][B].status,'expired');
    assert.equal(audit(expired).revision,1);
});
