import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { describeCivicTradePolicy } from '../../src/game/civicTradePolicy.js';
import { areFactionsAllied, getDiplomaticRelation } from '../../src/game/diplomacySystem.js';
import { calculateFactionEconomyBreakdown } from '../../src/engine/realtime/economy/territoryEconomy.js';

test('a physical cross-town medicine delivery retains its existing permissions, freight and receipt while both players independently suspend trade income', (t) => {
    const engine = new RealtimeSimulationEngine();
    const from = 'faction_1', to = 'faction_2';
    const campaign = buildProceduralCampaignGameState([{ name: 'Orchard', isHuman: true }, { name: 'Haven', isHuman: true }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    let state = engine.initializeState(campaign);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const session = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(session));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    // This fixture grants the already-existing freight permission independently from the income agreement.
    state.factions[from].allianceId = state.factions[to].allianceId = 'fixture-joint-logistics';
    state.diplomaticTies = { [from]: { [to]: { type: 'TRADE_AGREEMENT' } }, [to]: { [from]: { type: 'TRADE_AGREEMENT' } } };
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = sim._lastSettlementSupplyAtSec = 600;
    // Freeze unrelated automatic jobs and remove initial incidental street traffic as in
    // the other isolated freight fixture, before dispatch creates its actual worker/crew.
    for (let i=0;i<sim.capacity;i++) {
        if (sim.alive[i] && [BATTLEFIELD_ROLES.CIVILIAN,BATTLEFIELD_ROLES.WORKER,BATTLEFIELD_ROLES.PIONEER].includes(sim.role[i])) {
            sim.killUnit(i,-1);
        }
    }
    const town = id => state.totalWarSandbox.settlements.byId['settlement:' + id];
    const bonus = () => [from, to].map(factionId => calculateFactionEconomyBreakdown(state, factionId).tradeBonus);
    const before = bonus();
    assert.ok(before.every(v => v > 0), JSON.stringify(before));
    const relation = getDiplomaticRelation(state,from,to);
    const sites = Object.values(state.worldSites.byId).filter(s => s.kind === 'city' && s.status === 'operational');
    const pairs = sites.filter(s => s.ownerFactionId === from).flatMap(a =>
        sites.filter(s => s.ownerFactionId === to).map(b => [a,b,Math.hypot(a.planeX-b.planeX,a.planeY-b.planeY)]))
        .sort((a,b) => a[2] - b[2]);
    for (const [a,b] of pairs) {
        Object.assign(town(a.regionId).storage, { medicine: 25, fuel: 12 });
        town(b.regionId).storage.medicine = 0;
    }
    assert.ok(queueTransportVehicleBuild(sim,state,from,'road',{ immediate:true, chargeCost:false, count:1 }).ok);
    const pause=(actor,target)=>{
        const beforeAction=getDiplomaticRelation(state,actor,target);
        state=engine.submitPlayerOperations(state,actor,[{type:A.SANDBOX_SET_CIVIC_TRADE,
            target_faction_id:target,mode:'pause',expectedRevision:describeCivicTradePolicy(state,actor,target).revision}]);
        assert.equal(state.playerOperationFeedback.accepted,1,JSON.stringify(state.playerOperationFeedback));
        assert.deepEqual(getDiplomaticRelation(state,actor,target),beforeAction,'the policy command leaves diplomacy alone');
    };
    pause(from,to);
    assert.deepEqual(bonus(),[0,0]);
    const request = (a,b) => ({ originTerritory:a.regionId,targetTerritory:b.regionId,
        resource:'medicine', amount:5, transportMode:'road',keepReserve:false });
    const quotes=pairs.slice(0,16).map(([a,b])=>[a,b,dispatchSettlementSupplyOrder(sim,state,from,{...request(a,b),routeQuote:true})])
        .filter(([, ,quote])=>quote.ok).sort((a,b)=>a[2].etaSec-b[2].etaSec);
    assert.ok(quotes.length,'the existing shared permission allows at least one physical route');
    const [origin,recipient,quote]=quotes[0];
    t.diagnostic('route '+origin.regionId+' → '+recipient.regionId+' quote '+quote.etaSec+'s');
    // The old general player order must remain retired; only seed an already-authorized
    // background freight service to exercise its real simulation while the live policy applies.
    state=engine.submitPlayerOperations(state,from,[{type:A.DISPATCH_RAIL_SUPPLY,...request(origin,recipient)}]);
    assert.equal(state.playerOperationFeedback.accepted,0,JSON.stringify(state.playerOperationFeedback));
    assert.equal(town(origin.regionId).storage.medicine,25);
    const dispatched=dispatchSettlementSupplyOrder(sim,state,from,request(origin,recipient));
    assert.ok(dispatched.ok,dispatched.error);
    const convoy=dispatched.convoy;
    assert.ok(convoy);
    assert.equal(convoy.shipment.targetFactionId,to);
    assert.equal(town(origin.regionId).storage.medicine,20);
    assert.equal(town(recipient.regionId).storage.medicine,0,'do not credit in-flight cargo');
    let receipt=null, time;
    const checked=()=>describeCivicTradePolicy(state,from,to);
    for (let j=0;j<1840&&!receipt;j++) {
        state=engine.advanceSimulation(state,250);
        time=state.simulationTimeMs;
        if(time%120000===60000) pause(to,from);
        if(time%120000===0) pause(from,to);
        receipt=(sim.settlementShipmentHistory[from]??[]).find(x=>x.convoyId===convoy.id);
    }
    assert.equal(receipt?.status,'delivered',JSON.stringify({time,receipt,convoy:convoy.status,relation:checked(),
        position:[convoy.x,convoy.y], arrival:[recipient.planeX,recipient.planeY], cargo:convoy.cargoHandling,
        path:[convoy.waypointIdx,convoy.waypoints.length], velocity:[convoy.vx,convoy.vy], fuel:convoy.fuel}));
    assert.equal(receipt.targetTerritory,recipient.regionId);
    assert.equal(receipt.deliveredCargo.medicine,5);
    assert.equal(town(recipient.regionId).storage.medicine,5);
    assert.deepEqual(bonus(),[0,0],'the physical receipt occurred before the two independent timer windows cleared');
    assert.equal(getDiplomaticRelation(state,from,to).state,relation.state,'the existing access relationship was not rewritten');
    assert.equal(areFactionsAllied(state,from,to),true);
    assert.equal(state.diplomaticTies[from][to].type,'TRADE_AGREEMENT');
    const end=checked().expiresAtMs;
    while(state.simulationTimeMs<end) state=engine.advanceSimulation(state,250);
    assert.deepEqual(bonus(),before);
    assert.equal((sim.settlementShipmentHistory[from]??[]).filter(x=>x.convoyId===convoy.id).length,1);
    t.diagnostic('medicine 5 actually received at simulation '+time+' ms; commercial dividend '+before.join('/')+' → 0/0 → '+before.join('/'));
});
