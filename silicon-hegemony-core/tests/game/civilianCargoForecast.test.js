import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { planSettlementFreight } from '../../src/game/battlefield/logistics/settlementFreightPlanner.js';
import { liveFreightArrivals } from '../../src/game/battlefield/logistics/civicFreightForecast.js';

test('freight forecast counts physical same-owner circuit legs without booking an inaccessible second shipment', t=>{
    const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
        { name:'Orchard',isHuman:true },{ name:'Haven',isHuman:false },
    ],{pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const fid='faction_1', sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
    const reachable=(a,b)=>a!==b&&findContinuousLandPath(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok;
    let trip;
    for (const a of own) for (const b of own) for (const c of own){
        if (!trip && a!==c && reachable(a,b) && reachable(b,c)) trip=[a,b,c];
    }
    assert.ok(trip);
    const [origin,first,second]=trip;
    const town=site=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[site.regionId]];
    Object.assign(town(origin).storage,{food:150,fuel:25});
    town(first).storage.food=4;
    town(second).storage.food=0;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:1}).ok);
    const dispatched=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:origin.regionId,targetTerritory:first.regionId,
        resource:'food',amount:9,transportMode:'road',keepReserve:true,civicFollowUp:{territoryId:second.regionId,amount:6}});
    assert.ok(dispatched.ok);
    const convoy=dispatched.convoy;
    const summarize=()=>liveFreightArrivals(state,convoy).map(({leg,etaSec})=>[leg.targetTerritory,leg.cargo.food,etaSec]);
    const normal=summarize();
    assert.deepEqual(normal.map(row=>row.slice(0,2)),[[first.regionId,9],[second.regionId,6]]);
    assert.ok(normal[1][2]>normal[0][2]);
    const receiving=state.worldSites.byId[convoy.shipment.circuitNext.receivingSiteId];
    receiving.status='ruined';
    assert.deepEqual(summarize().map(row=>row.slice(0,2)),[[first.regionId,9]]);
    assert.equal(town(second).storage.food,0);
    receiving.status='operational';
    const originalOwner=state.territories[second.regionId].owner;
    state.territories[second.regionId].owner='faction_2';
    assert.equal(summarize().length,1);
    state.territories[second.regionId].owner=originalOwner;
    assert.equal(summarize().length,2);
    convoy.factionId='faction_2';
    assert.deepEqual(summarize(),[],'a non-allied carrier is not a usable incoming commitment');
    convoy.factionId=fid;
    convoy.shipmentRecovery={ reason:'warehouse_unavailable' };
    assert.deepEqual(summarize(),[]);
    assert.equal(town(origin).storage.food,135,'a forecast never moves or recredits physical cargo');
    assert.equal(town(second).storage.food,0);
});

test('relay planning cannot promise an unfueled motorized dispatch, but can plan once the depot is stocked', t=>{
    const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
        {name:'North',isHuman:true},{name:'South',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const fid='faction_1',sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const { settlements }=state.totalWarSandbox;
    const ids=settlements.byFactionId[fid];
    for(const id of ids) Object.assign(settlements.byId[id].storage,{medicine:0,fuel:0});
    const origin='sector_001',destination='sector_002';
    const source=settlements.byId[settlements.byTerritoryId[origin]];
    source.storage.medicine=25;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:1}).ok);
    const plan=()=>planSettlementFreight(sim,state,fid,{destinationId:destination,resource:'medicine',
        amount:5,budget:12,minimumLegs:1,maximumLegs:1});
    assert.equal(plan(),null);
    assert.equal(sim.convoys.length,0);
    source.storage.fuel=1;
    const next=plan();
    assert.deepEqual(next?.legs.map(leg=>[leg.originTerritory,leg.targetTerritory,leg.transportMode]),[[origin,destination,'road']]);
    assert.equal(next.amount,5);
    assert.equal(source.storage.fuel,1,'planning may check, but only dispatch debits fuel');
});

test('a normal production cycle creates the timber actually loaded and received by a civilian road order', t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([
        {name:'North',isHuman:true},{name:'South',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const fid='faction_1',origin='sector_001',destination='sector_002',sid='settlement:'+origin;
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const get=s=>state.totalWarSandbox.settlements.byId['settlement:'+s];
    const old=state.totalWarSandbox;
    const source=get(origin);
    Object.assign(source.storage,{wood:0,logs:110,food:60,medicine:20,power:85,fuel:80});
    const actualCity=state.worldSites.byId['site:city:'+origin];
    state.worldSites.byId['fixture-sawmill']={...actualCity,id:'fixture-sawmill',kind:'sawmill',eraTier:3,
        planeX:actualCity.planeX+.022,planeY:actualCity.planeY+.016,level:3,hp:250,maxHp:250};
    state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
    get(destination).storage.wood=0;
    assert.equal(get(origin).storage.wood,0);
    let observed=false;
    for(let i=0;i<240;i++){
        state=engine.advanceSimulation(state,250);
        if(state.totalWarSandbox.economy.bySettlementId[sid]?.production.wood>0) observed=true;
    }
    assert.notEqual(state.totalWarSandbox,old);
    assert.ok(observed && get(origin).storage.wood>=2,JSON.stringify({observed,wood:get(origin).storage.wood}));
    const before=get(origin).storage.wood, otherBefore=get(destination).storage.wood;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{count:1,immediate:true,chargeCost:false}).ok);
    const dispatch=dispatchSettlementSupplyOrder(sim,state,fid,{
        originTerritory:origin,targetTerritory:destination,resource:'wood',amount:2,transportMode:'road',keepReserve:false,
    });
    assert.ok(dispatch.ok,JSON.stringify(dispatch));
    const shipment=dispatch.convoy;
    assert.equal(shipment.shipment.cargo.wood,2);
    assert.ok(Math.abs(before-get(origin).storage.wood-2)<0.011);
    assert.equal(get(destination).storage.wood,otherBefore);
    let receipt=null;
    for(let i=0;i<820&&!receipt;i++){
        state=engine.advanceSimulation(state,250);
        receipt=(sim.settlementShipmentHistory[fid]??[]).find(r=>r.convoyId===shipment.id);
    }
    assert.equal(receipt?.status,'delivered',JSON.stringify(receipt));
    assert.equal(receipt.deliveredCargo.wood,2);
    assert.equal(receipt.targetTerritory,destination);
    assert.equal((sim.settlementShipmentHistory[fid]??[]).filter(r=>r.convoyId===shipment.id).length,1);
});

test('an ineligible second road stop returns the balance to the actual warehouse, never the old hub', t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([
        {name:'Orchard',isHuman:true},{name:'Haven',isHuman:false},
    ], {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const fid='faction_1', sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const origins=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
    const reachable=(a,b)=>a!==b&&findContinuousLandPath(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok;
    let trip;
    for(const a of origins)for(const b of origins)for(const c of origins){
        if(!trip&&a!==c&&reachable(a,b)&&reachable(b,c)) trip=[a,b,c];
    }
    assert.ok(trip);
    const [origin,first,second]=trip;
    const get=site=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[site.regionId]];
    Object.assign(get(origin).storage,{food:150,fuel:30});
    get(first).storage.food=5;
    get(second).storage.food=0;
    assert.ok(queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:1}).ok);
    const result=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:origin.regionId,targetTerritory:first.regionId,
        resource:'food',amount:9,transportMode:'road',keepReserve:true,civicFollowUp:{territoryId:second.regionId,amount:6}});
    assert.ok(result.ok);
    const convoy=result.convoy,circuit=convoy.shipment.circuitNext;
    const closed=state.worldSites.byId[circuit.receivingSiteId];
    closed.decommission={draining:true};
    const receipts=()=>(sim.settlementShipmentHistory[fid]??[]).filter(r=>r.convoyId===convoy.id);
    for(let j=0;j<1680&&receipts().length<2;j++)state=engine.advanceSimulation(state,250);
    const [a,b]=receipts().sort((x,y)=>x.circuitLeg-y.circuitLeg);
    assert.equal(a?.status,'delivered',JSON.stringify(a));
    assert.equal(a.deliveredCargo.food,9);
    assert.equal(b?.status,'returned',JSON.stringify({b,state:convoy.status,recovery:convoy.shipmentRecovery}));
    assert.equal(b.returnedCargo.food,6);
    assert.notEqual(b.returnTerritory,second.regionId);
    assert.equal(b.reason,'civic_circuit_stop_unavailable');
    assert.deepEqual(b.lostCargo,{});
    assert.deepEqual(b.deliveredCargo,{});
});
