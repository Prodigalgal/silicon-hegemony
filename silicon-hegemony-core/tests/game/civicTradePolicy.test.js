import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { describeCivicTradePolicy,isCivicTradeIncomePaused,CIVIC_TRADE_PAUSE_MS } from '../../src/game/civicTradePolicy.js';
import { getDiplomaticRelation,summarizeDiplomacy } from '../../src/game/diplomacySystem.js';
import { calculateFactionEconomyBreakdown } from '../../src/engine/realtime/economy/territoryEconomy.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

const from='faction_1',peer='faction_2';
function init(t,hasTie=true) {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(createInitialGameState([{name:'Amber',isHuman:true},{name:'Bayside',isHuman:true}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    if(hasTie) state.diplomaticTies={...state.diplomaticTies,[from]:{[peer]:{type:'TRADE_AGREEMENT'}},[peer]:{[from]:{type:'TRADE_AGREEMENT'}}};
    return {engine,state};
}

function change(engine,state,factionId,target,mode,revision,extras={}) {
    return engine.submitPlayerOperations(state,factionId,[{type:A.SANDBOX_SET_CIVIC_TRADE,
        target_faction_id:target,mode,expectedRevision:revision,...extras}]);
}

test('a civic trade pause takes effect in the economy, preserves physical stock, and expires through a save', t=>{
    const {engine,state}=init(t);
    const income=fid=>calculateFactionEconomyBreakdown(state,fid).tradeBonus;
    const baseline=[income(from),income(peer)];
    assert.ok(baseline.every(n=>n>0));
    const relation=getDiplomaticRelation(state,from,peer);
    const storage=structuredClone(state.totalWarSandbox.settlements.byId);
    const halted=change(engine,state,from,peer,'pause',0);
    assert.equal(halted.playerOperationFeedback.accepted,1,JSON.stringify(halted.playerOperationFeedback));
    assert.deepEqual([from,peer].map(fid=>calculateFactionEconomyBreakdown(halted,fid).tradeBonus),[0,0]);
    assert.deepEqual(halted.totalWarSandbox.settlements.byId,storage);
    assert.deepEqual(getDiplomaticRelation(halted,from,peer),relation);
    assert.equal(summarizeDiplomacy(halted,from,{verbose:true}).relations.find(r=>r.factionId===peer).civicTrade.reason,'self_paused');
    const checkpoint=JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game:halted}}}))).game;
    assert.equal(describeCivicTradePolicy(checkpoint,peer,from).reason,'peer_paused');
    checkpoint.simulationTimeMs=CIVIC_TRADE_PAUSE_MS-1;
    assert.equal(calculateFactionEconomyBreakdown(checkpoint,from).tradeBonus,0);
    checkpoint.simulationTimeMs++;
    assert.equal(describeCivicTradePolicy(checkpoint,from,peer).reason,'expired');
    assert.deepEqual([from,peer].map(fid=>calculateFactionEconomyBreakdown(checkpoint,fid).tradeBonus),baseline);
    t.diagnostic('actual trade bonus '+baseline.join('/')+' → 0/0 → '+baseline.join('/')+'; signed tie and physical stock unchanged');
});

test('each party can withdraw only its own pause; revisions, extra payload and missing agreements are guarded', t=>{
    const {engine,state}=init(t);
    const bad=change(engine,state,from,peer,'pause',0,{territory_id:'unrelated'});
    assert.equal(bad.playerOperationFeedback.accepted,0);
    const a=change(engine,state,from,peer,'pause',0);
    const stale=change(engine,a,from,peer,'resume',0);
    assert.equal(stale.playerOperationFeedback.accepted,0);
    assert.equal(describeCivicTradePolicy(stale,from,peer).paused,true);
    const b=change(engine,a,peer,from,'pause',0);
    assert.equal(b.playerOperationFeedback.accepted,1);
    assert.equal(describeCivicTradePolicy(b,from,peer).reason,'both_paused');
    const onlyB=change(engine,b,from,peer,'resume',1);
    assert.equal(describeCivicTradePolicy(onlyB,from,peer).reason,'peer_paused');
    const reopen=change(engine,onlyB,peer,from,'resume',1);
    assert.equal(describeCivicTradePolicy(reopen,from,peer).reason,'lifted');
    assert.ok(calculateFactionEconomyBreakdown(reopen,from).tradeBonus>0);

    const untied={...state,diplomaticTies:{}};
    assert.equal(change(engine,untied,from,peer,'pause',0).playerOperationFeedback.accepted,0);
    const localOnly={...state,factions:{...state.factions,[peer]:{...state.factions[peer],isHuman:false}}};
    assert.equal(change(engine,localOnly,peer,from,'pause',0).playerOperationFeedback?.accepted??0,0);
});
const audit = (state, faction = from, target = peer) => describeCivicTradePolicy(state, faction, target, { includeAudit: true });
const internal = (state, faction = from, target = peer) => state.totalWarSandbox.diplomacy.civicTradePauses[faction][target];

test('civic lifecycle is single-shot, bilateral, bounded and filtered from ordinary diplomacy readers', t => {
    const { engine, state } = init(t);
    let current = change(engine, state, from, peer, 'pause', 0);
    const first = audit(current).selfPolicy;
    assert.deepEqual({ ...first, id: undefined }, {
        id: undefined, issuerFactionId: from, targetFactionId: peer, source: 'player', status: 'active',
        startedAtMs: 0, intendedEndAtMs: CIVIC_TRADE_PAUSE_MS, endedAtMs: null, reason: 'player_paused',
    });
    assert.equal(audit(current, peer, from).peerPolicy.id, first.id);
    assert.deepEqual(audit(current).history, []);
    assert.equal(describeCivicTradePolicy(current, from, peer).history, undefined);
    assert.equal(summarizeDiplomacy(current, from, { verbose: true }).relations[0].civicTrade.history, undefined);
    assert.equal(summarizeDiplomacy(current, from, { includeCivicAudit: true }).relations[0].civicTrade.selfPolicy.id, first.id);
    current = change(engine, current, peer, from, 'pause', 0);
    const independentlyPaused = audit(current).peerPolicy;
    const rejected = change(engine, current, from, peer, 'resume', 0);
    assert.equal(rejected.playerOperationFeedback.accepted, 0);
    assert.deepEqual(audit(rejected), audit(current));
    for (let i = 0; i < 7; i++) {
        current = change(engine, current, from, peer, 'resume', 1 + i * 2);
        assert.equal(current.playerOperationFeedback.accepted, 1);
        const stopped = audit(current).selfPolicy;
        assert.equal(stopped.status, 'withdrawn');
        assert.equal(stopped.reason, 'player_withdrew');
        assert.equal(stopped.endedAtMs, current.simulationTimeMs);
        assert.equal(stopped.intendedEndAtMs, CIVIC_TRADE_PAUSE_MS);
        assert.deepEqual(audit(current).peerPolicy, independentlyPaused);
        if (i === 0) assert.equal(stopped.id, first.id);
        current = change(engine, current, from, peer, 'pause', 2 + i * 2);
        assert.equal(current.playerOperationFeedback.accepted, 1);
    }
    assert.equal(audit(current).history.length, 4);
    assert.equal(new Set(audit(current).history.map(row => row.id)).size, 4);
    assert.deepEqual(audit(current).history.map(row => Number(row.id.split(':').at(-1))), [13, 11, 9, 7]);
    assert.ok(audit(current).history.every(row => row.status === 'withdrawn' && row.issuerFactionId === from));
    assert.equal(internal(current).previousPolicies.length, 4);
    assert.ok(internal(current).previousPolicies.every(row => !row.previousPolicies));
    assert.equal(audit(current, 'unrelated', peer), null);
    const third = 'faction_3';
    const unrelated = {
        ...current,
        factions: { ...current.factions, [third]: { id: third, isHuman: true } },
        diplomaticTies: { ...current.diplomaticTies,
            [third]: { [peer]: { type: 'TRADE_AGREEMENT' } } },
    };
    assert.deepEqual(audit(unrelated, third, peer).history, []);
    assert.equal(audit(unrelated, third, peer).peerPolicy, null);

});

test('expiry commits exact simulation time despite pause and mismatched speed, and survives a cold restore', t => {
    const { engine, state } = init(t);
    let current = change(engine, state, from, peer, 'pause', 0);
    current = engine.advanceSimulation({ ...current, simulationSpeed: 4 }, 20_000);
    assert.equal(current.simulationTimeMs, 80_000);
    assert.equal(internal(current).status, 'active');
    const frozen = engine.advanceSimulation({ ...current, isPaused: true }, 60_000);
    assert.equal(frozen.simulationTimeMs, 80_000);
    assert.equal(audit(frozen).history.length, 0);
    current = engine.advanceSimulation({ ...frozen, isPaused: false, simulationSpeed: 1 }, 9_950);
    assert.equal(current.simulationTimeMs, 89_950);
    assert.equal(audit(current).selfPolicy.status, 'active');

    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    current = gameReducer(gameReducer(undefined, gameLoadedFromSave(save)), setPaused(false)).game;
    assert.equal(current.simulationTimeMs, 89_950);
    const id = audit(current).selfPolicy.id;
    const sameDay = engine.advanceSimulation({ ...current, simulationSpeed: 2 }, 25);
    const overshot = engine.advanceSimulation({ ...current, simulationSpeed: 4 }, 25);
    assert.equal(sameDay.simulationTimeMs, 90_000);
    assert.equal(overshot.simulationTimeMs, 90_050);
    assert.equal(internal(sameDay).status, 'expired');
    assert.equal(internal(overshot).endedAtMs, CIVIC_TRADE_PAUSE_MS);
    assert.deepEqual(audit(sameDay), audit(overshot));
    assert.equal(audit(overshot).selfPolicy.id, id);
    assert.equal(audit(overshot).selfPolicy.reason, 'duration_elapsed');
    assert.deepEqual(audit(overshot).history, [audit(overshot).selfPolicy]);
    const later = engine.advanceSimulation(overshot, 25);
    assert.deepEqual(audit(later).history, audit(overshot).history);
    const stored = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: later } } })));
    disposeBattlefieldSimulation(later.battlefieldSessionId);
    const loaded = gameReducer(undefined, gameLoadedFromSave(stored)).game;
    assert.deepEqual(audit(loaded), audit(later));
    disposeBattlefieldSimulation(loaded.battlefieldSessionId);
});

test('an unavailable treaty cannot carry an old civic pause into a later treaty', t => {
    const { engine, state } = init(t);
    const paused = change(engine, state, from, peer, 'pause', 0);
    const unsigned = { ...paused, diplomaticTies: {} };
    assert.equal(isCivicTradeIncomePaused(unsigned, from, peer), false);
    const defeated = { ...paused, factions: { ...paused.factions, [peer]: { ...paused.factions[peer], isDefeated: true } } };
    assert.equal(isCivicTradeIncomePaused(defeated, from, peer), false);
    const elapsed = engine.advanceSimulation(unsigned, 250);
    assert.equal(describeCivicTradePolicy(elapsed, from, peer), null);
    assert.equal(audit(elapsed).agreementActive, false);
    assert.equal(audit(elapsed).history[0].reason, 'agreement_unavailable');
    assert.equal(internal(elapsed).status, 'withdrawn');
    assert.equal(internal(elapsed).endedReason, 'agreement_unavailable');
    const rebound = { ...elapsed, diplomaticTies: state.diplomaticTies };
    assert.equal(audit(rebound).paused, false);
    assert.equal(audit(rebound).history[0].reason, 'agreement_unavailable');
    assert.equal(internal(rebound).revision, 2);
    assert.equal(change(engine, rebound, from, peer, 'pause', 1).playerOperationFeedback.accepted, 0);
    assert.equal(change(engine, rebound, from, peer, 'pause', 2).playerOperationFeedback.accepted, 1);
    assert.ok(calculateFactionEconomyBreakdown(rebound, from).tradeBonus > 0);
});

test('legacy rows receive synthesized deterministic origin metadata without copying unrecognized fields', t => {
    const { state } = init(t);
    state.simulationTimeMs = 20_000;
    state.totalWarSandbox.diplomacy.civicTradePauses = { [from]: { [peer]: {
        revision: 2, startedAtMs: 123, untilMs: 90_123, liftedAtMs: 7_530, privateLog: 'never export',
    } } };
    const row = audit(state).history[0];
    assert.ok(row.id.endsWith(':1'));
    assert.equal(row.source, 'legacy');
    assert.equal(row.endedAtMs, 7_530);
    assert.equal(row.reason, 'player_withdrew');
    assert.equal(row.privateLog, undefined);
});
