import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { nearbyCivicUnitOccupancy, quoteCivicUnitPlacement } from '../../src/engine/realtime/civicUnitPlacement.js';
import { CIVIC_PLACEMENT_WAIT_MS, CIVIC_UNIT_PRICE } from '../../src/engine/realtime/civilSandboxPlacement.js';
import { BATTLEFIELD_ROLES as ROLE, MAX_UNITS_PER_FACTION } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { offsetInPlane, planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { WORLD_SITE_KINDS as SITE } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { createInitialGameState } from '../../src/game/utils.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';

const fid='faction_1';
const testRole=ROLE.REPAIR_TECHNICIAN;
const tool={kind:'world_edit',action:'place_unit',placementMode:'challenge',targetFactionId:fid,unitRole:testRole,count:3,spreadMetres:16};

const liveQuote=(state,p,tool,sim)=>quoteCivicUnitPlacement(state,fid,p,tool,{
    factionCount:sim.countFactionUnits(fid),total:sim.activeCount,capacity:sim.capacity,
    bodies:nearbyCivicUnitOccupancy(sim,p,tool.spreadMetres),
});

function fixture(t) {
    const engine=new RealtimeSimulationEngine();
    const raw=createInitialGameState([{name:'Aurora',isHuman:true},{name:'Bay',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:'modern',frontierFounding:true,pixelSandbox:true,
    });
    raw.battlefieldSessionId='civic-recruitment:'+t.name;
    const state=engine.initializeState(raw);
    const sim=ensureBattlefieldSimulation(state);
    const session=state.battlefieldSessionId;
    t.after(()=>disposeBattlefieldSimulation(session));
    state.aiControls={localFactionPlannerEnabled:false,llmStrategyEnabled:false,worldAutonomyEnabled:false};
    state.factions[fid].money=3000;
    const city=Object.values(state.worldSites.byId).find(s=>s.kind===SITE.CITY&&s.ownerFactionId===fid);
    let p;
    for(const radius of [24,36,52,72]){
        for(let i=0;i<16;i++){
            const point=offsetInPlane([city.planeX,city.planeY],i*Math.PI/8,radius);
            const q=liveQuote(state,point,tool,sim);
            if(q.ok&&q.count===3&&planeDistanceMetres(q.spots[0],point)===0){p=point;break;}
        }
        if(p)break;
    }
    assert.ok(p);
    return {engine, state, session, city, p, sim};
}
const send=(engine,state,p,quote,params={})=>engine.applySandboxInjection(state,{...tool,...params,
    planeX:p[0],planeY:p[1],...(quote?{civicQuoteKey:quote.quoteKey}:{})});

test('a civic recruitment quote uses full person clearance and rejects a stale plan with zero money or personnel change',t=>{
    const {engine,state,p,city,sim}=fixture(t);
    const old=liveQuote(state,p,tool,sim);
    assert.equal(old.ok,true);
    assert.equal(old.cost,720);
    const shelter={...city,id:'temporary-fixture-clinic',kind:SITE.HOSPITAL,planeX:p[0],planeY:p[1],eraTier:3,
        status:'operational',isCapital:false,level:1};
    state.worldSites.byId[shelter.id]=shelter;
    state.worldSites.revision=(state.worldSites.revision??0)+1;
    const fresh=liveQuote(state,p,tool,sim);
    assert.equal(fresh.ok,true,JSON.stringify(fresh));
    assert.notEqual(fresh.quoteKey,old.quoteKey);
    assert.ok(planeDistanceMetres(fresh.point,p)>0);
    const occupancy=getSiteFootprint(shelter,{campaignMap:state.campaignMap});
    assert.ok(fresh.spots.every(q=>siteFootprintDistance(occupancy,...q)>0.025));
    assert.ok(fresh.spots.every(q=>planeDistanceMetres(q,p)<=16.001));
    const before=sim.activeCount;
    const refused=send(engine,state,p,old);
    assert.equal(refused.lastSandboxFeedback.reason,'stale_quote');
    assert.equal(refused.factions[fid].money,3000);
    assert.equal(sim.activeCount,before);
    const accepted=send(engine,refused,p,fresh);
    const result=accepted.lastSandboxFeedback;
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(result.cost,fresh.cost);
    assert.equal(result.unitUids.length,fresh.count);
    result.unitUids.forEach((uid, i)=>{
        const idx=sim.findUnitIdxByUid(uid);
        assert.ok(idx>=0);
        assert.equal(sim.role[idx],testRole);
        assert.ok(planeDistanceMetres([sim.x[idx],sim.y[idx]],fresh.spots[i])<.005);
    });
});

test('using the actual remaining civic personnel capacity only charges accepted placements and cooldown survives a normal cold load',t=>{
    const {engine,state,p,session,city,sim}=fixture(t);
    // Model an already-full settlement without changing the authority cap or using a fake allocator.
    while(sim.countFactionUnits(fid)<MAX_UNITS_PER_FACTION-2){
        const idx=sim.spawnUnit({factionId:fid,role:ROLE.CIVILIAN,x:city.planeX,y:city.planeY,exactPosition:true});
        assert.ok(idx>=0);
    }
    state.battlefieldSummary=sim.buildSummarySnapshot();
    const quote=liveQuote(state,p,tool,sim);
    assert.equal(quote.count,2);
    assert.equal(quote.cost,2*CIVIC_UNIT_PRICE[testRole]);
    const booked=send(engine,state,p,quote);
    assert.equal(booked.lastSandboxFeedback.ok,true,JSON.stringify(booked.lastSandboxFeedback));
    assert.equal(booked.lastSandboxFeedback.requestedCount,3);
    assert.equal(booked.lastSandboxFeedback.unitUids.length,2);
    assert.equal(booked.factions[fid].money,2520);
    assert.equal(booked.factions[fid].sandboxCivilPlacementReadyAtMs,CIVIC_PLACEMENT_WAIT_MS);
    const saved=JSON.parse(JSON.stringify(buildSavePayload({state:{game:{game:booked}}})));
    disposeBattlefieldSimulation(session);
    const loaded=gameReducer(gameReducer(undefined,gameLoadedFromSave(saved)),setPaused(false)).game;
    const active=getBattlefieldSimulation(loaded.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(loaded.battlefieldSessionId));
    assert.equal(active.countFactionUnits(fid),MAX_UNITS_PER_FACTION);
    assert.equal(loaded.factions[fid].money,2520);
    const early=send(engine,loaded,p,null,{unitRole:ROLE.MEDIC,count:1});
    assert.equal(early.lastSandboxFeedback.reason,'cooldown');
    // At the saved simulated deadline the cooldown no longer masks the actual cap.
    const atDeadline={...early,simulationTimeMs:CIVIC_PLACEMENT_WAIT_MS};
    const atCap=send(engine,atDeadline,p,null,{unitRole:ROLE.MEDIC,count:1});
    assert.equal(atCap.lastSandboxFeedback.reason,'capacity');
    assert.equal(atCap.factions[fid].money,2520);
});

test('each existing civilian job obeys its own quote and keeps the country treasury exact',t=>{
    const {engine,state,p,sim}=fixture(t);
    let current=state,cost=0;
    for(const role of [ROLE.CIVILIAN,ROLE.WORKER,ROLE.REPAIR_TECHNICIAN,ROLE.MEDIC]){
        const request={unitRole:role,count:1};
        const q=liveQuote(current,p,{...tool,...request},sim);
        assert.equal(q.cost,CIVIC_UNIT_PRICE[role]);
        current=send(engine,current,p,q,request);
        assert.equal(current.lastSandboxFeedback.ok,true,JSON.stringify(current.lastSandboxFeedback));
        const idx=sim.findUnitIdxByUid(current.lastSandboxFeedback.unitUids[0]);
        assert.ok(idx>=0);
        assert.equal(sim.role[idx],role);
        cost+=q.cost;
        assert.equal(current.factions[fid].money,3000-cost);
        current={...current,simulationTimeMs:current.simulationTimeMs+CIVIC_PLACEMENT_WAIT_MS};
    }
    assert.equal(cost,770);
});

test('a previous person still standing there blocks the old quote after the cooldown; fresh recruitment keeps the two bodies apart',t=>{
    const {engine,state,p,sim}=fixture(t);
    const request={...tool,unitRole:ROLE.CIVILIAN,count:1};
    const initial=liveQuote(state,p,request,sim);
    const first=send(engine,state,p,initial,request);
    assert.equal(first.lastSandboxFeedback.ok,true);
    const one=sim.findUnitIdxByUid(first.lastSandboxFeedback.unitUids[0]);
    const ready={...first,simulationTimeMs:CIVIC_PLACEMENT_WAIT_MS};
    const current=liveQuote(ready,p,request,sim);
    assert.ok(current.ok);
    assert.notEqual(current.quoteKey,initial.quoteKey);
    const stale=send(engine,ready,p,initial,request);
    assert.equal(stale.lastSandboxFeedback.reason,'stale_quote');
    assert.equal(stale.factions[fid].money,2910);
    const second=send(engine,stale,p,current,request);
    assert.equal(second.lastSandboxFeedback.ok,true);
    const two=sim.findUnitIdxByUid(second.lastSandboxFeedback.unitUids[0]);
    assert.ok(planeDistanceMetres([sim.x[one],sim.y[one]],[sim.x[two],sim.y[two]])>.67);
    assert.equal(second.factions[fid].money,2820);
});
