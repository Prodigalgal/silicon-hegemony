import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { offsetInPlane, planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getFactionVehicleAvailability, stepTransportFleetProduction } from '../../src/game/battlefield/transportFleet.js';
import { serializeGameLoopDiagnostics } from '../../src/services/gameLoopDiagnostics.js';
import { quoteCivicUnitPlacement } from '../../src/engine/realtime/civicUnitPlacement.js';
import { CIVIC_ROAD_TOOL, CIVIC_PLACEMENT_WAIT_MS, CIVIC_UNIT_PRICE, civicScatterCandidates, previewCivicSite, quoteCivicRoadPlacement } from '../../src/engine/realtime/civilSandboxPlacement.js';

test('civil paid placement is authoritative: successful hires cost money, rejection never does, no creative override', t => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createInitialGameState([{ name:'A', isHuman:true },{ name:'B', isHuman:false }], {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental', regionCount:44,
        startingEra:ERA_IDS.MODERN, frontierFounding:true, pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const fid='faction_1';
    const cities=Object.values(state.worldSites.byId).filter(site=>site.kind===WORLD_SITE_KINDS.CITY);
    const home=cities.find(site=>site.ownerFactionId===fid);
    assert.equal(querySovereigntyAtPlane(state,home.planeX,home.planeY).ownerFactionId,fid);
    const command={ kind:'world_edit', action:'place_unit', placementMode:'challenge', unitRole:ROLE.WORKER,
        planeX:home.planeX, planeY:home.planeY, targetFactionId:fid, count:2, spreadMetres:3 };
    const initial=state.factions[fid].money=500;
    const sim=ensureBattlefieldSimulation(state);
    const blocked=engine.applySandboxInjection(state,{...command,spreadMetres:2});
    assert.equal(blocked.lastSandboxFeedback.reason,'clearance','do not hire people inside the town model');
    assert.equal(blocked.factions[fid].money,initial);
    const candidates=[20,30,45].flatMap(radius=>Array.from({length:16},(_,i)=>
        offsetInPlane([home.planeX,home.planeY],i*Math.PI/8,radius)));
    const legal=candidates.find(point=>quoteCivicUnitPlacement(state,fid,point,command).count===2);
    assert.ok(legal,'fixture must click a real open square instead of the town model');
    [command.planeX,command.planeY]=legal;
    const after=engine.applySandboxInjection(state,command);
    assert.equal(after.lastSandboxFeedback.ok,true,JSON.stringify(after.lastSandboxFeedback));
    assert.equal(after.lastSandboxFeedback.cost,CIVIC_UNIT_PRICE[ROLE.WORKER]*2);
    assert.equal(after.factions[fid].money,initial-CIVIC_UNIT_PRICE[ROLE.WORKER]*2);
    assert.equal(state.factions[fid].money,initial);
    assert.equal(after.lastSandboxFeedback.unitUids.length,2);
    for (const uid of after.lastSandboxFeedback.unitUids) assert.ok(sim.findUnitIdxByUid(uid)>=0);
    state=after;
    let rejected=engine.applySandboxInjection(state,command);
    assert.equal(rejected.lastSandboxFeedback.ok,false);
    assert.match(rejected.lastSandboxFeedback.error,/冷却/);
    assert.equal(rejected.factions[fid].money,state.factions[fid].money);
    state.simulationTimeMs+=CIVIC_PLACEMENT_WAIT_MS;
    rejected=engine.applySandboxInjection(state,command);
    assert.match(rejected.lastSandboxFeedback.error,/国库不足/);
    const other=cities.find(site=>site.ownerFactionId!==fid);
    rejected=engine.applySandboxInjection(state,{...command,planeX:other.planeX,planeY:other.planeY});
    assert.match(rejected.lastSandboxFeedback.error,/自己的陆地/);
    rejected=engine.applySandboxInjection(state,{...command,action:'paint_terrain',terrainKind:'plains'});
    assert.equal(rejected.lastSandboxFeedback.ok,false);
    state=engine.applySandboxInjection(state,{...command,placementMode:'creative',count:1});
    assert.equal(state.lastSandboxFeedback.ok,true);
    assert.equal(state.lastSandboxFeedback.cost,0);
    assert.equal(state.factions[fid].money,initial-CIVIC_UNIT_PRICE[ROLE.WORKER]*2);
    state.factions[fid].money=10000;
    let built;
    for (const radius of [18,26,36]) {
        for (let a=0;a<12;a++) {
            const [planeX,planeY]=offsetInPlane([home.planeX,home.planeY],a*Math.PI/6,radius);
            const attempt=engine.applySandboxInjection(state,{...command,action:'place_site',buildingType:WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,planeX,planeY,count:1});
            if (attempt.lastSandboxFeedback.ok) { built=attempt; break; }
            assert.equal(attempt.factions[fid].money,10000);
        }
        if (built) break;
    }
    assert.ok(built);
    assert.ok(built.factions[fid].money<10000);
    assert.equal(built.worldSites.byId[built.lastSandboxFeedback.siteId].status,'constructing');

});


test('civic scatter stays inside the requested metre radius and reproduces seeded positions',()=>{
    const center=[.5,.5], a=civicScatterCandidates(center,8,8,3);
    assert.deepEqual(a,civicScatterCandidates(center,8,8,3));
    assert.notDeepEqual(a,civicScatterCandidates(center,8,8,4));
    assert.ok(a.length>=8);
    assert.ok(a.every(p=>planeDistanceMetres(p,center)<=8.001));
    for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++) assert.ok(planeDistanceMetres(a[i],a[j])>=.65);
});

test('P4 civilian road orders require a legitimate owned factory, budget, ingredients and production time in both placement modes', t => {
    const engine=new RealtimeSimulationEngine(), fid='faction_1';
    let state=engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim=ensureBattlefieldSimulation(state);
    const sites=Object.values(state.worldSites.byId).filter(site=>site.kind===WORLD_SITE_KINDS.CITY);
    const town=sites.find(site=>site.ownerFactionId===fid), other=sites.find(site=>site.ownerFactionId!==fid);
    const factory={...town,id:'civic-test-factory',kind:WORLD_SITE_KINDS.VEHICLE_FACTORY,status:'operational',hp:200};
    state.worldSites.byId[factory.id]=factory;
    state.worldSites.byId['foreign-factory']={...other,id:'foreign-factory',kind:WORLD_SITE_KINDS.VEHICLE_FACTORY,status:'operational',hp:200};
    const bank=()=>state.factions[fid].money;
    const supplies=()=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[town.regionId]].storage;
    const send=(siteId,mode='challenge',count=1)=>engine.applySandboxInjection(state,{kind:'world_edit',action:CIVIC_ROAD_TOOL,
        targetFactionId:fid,siteId,planeX:town.planeX,planeY:town.planeY,placementMode:mode,count});
    Object.assign(supplies(),{metal:80,industrial_materials:50,machine_parts:20,fuel:20,wood:100});
    state.factions[fid].money=1000;
    assert.equal(send(factory.id).lastSandboxFeedback.ok,false);
    state.factions[fid].industryResearchIds=['clas_post_roads'];
    assert.equal(send('foreign-factory').lastSandboxFeedback.ok,false);
    assert.equal(send(town.id).lastSandboxFeedback.reason,'road_factory');
    assert.equal(send(factory.id,'creative',6).lastSandboxFeedback.reason,'count');
    const metal=supplies().metal; supplies().metal=0;
    assert.equal(send(factory.id,'creative').lastSandboxFeedback.reason,'materials');
    supplies().metal=metal;
    assert.equal(bank(),1000);
    assert.equal(quoteCivicRoadPlacement(state,fid,factory.id,1).ok,true);
    const builtBefore=getFactionVehicleAvailability(sim,fid,'road').total;
    state=send(factory.id);
    assert.equal(state.lastSandboxFeedback.ok,true,JSON.stringify(state.lastSandboxFeedback));
    const {cost}=state.lastSandboxFeedback;
    assert.equal(cost,120);
    assert.equal(bank(),880);
    assert.ok(supplies().metal<metal);
    assert.equal(getFactionVehicleAvailability(sim,fid,'road').total,builtBefore);
    assert.equal(getFactionVehicleAvailability(sim,fid,'road').building,1);
    assert.equal(send(factory.id).lastSandboxFeedback.ok,false);
    stepTransportFleetProduction(sim,state,2);
    assert.equal(getFactionVehicleAvailability(sim,fid,'road').total,builtBefore);
    stepTransportFleetProduction(sim,state,6);
    assert.equal(getFactionVehicleAvailability(sim,fid,'road').total,builtBefore+1);
    const oldMaterials=supplies().metal;
    state=send(factory.id,'creative');
    assert.equal(state.lastSandboxFeedback.ok,true);
    assert.equal(state.lastSandboxFeedback.cost,0);
    assert.equal(bank(),880);
    assert.ok(supplies().metal<oldMaterials);
    assert.equal(getFactionVehicleAvailability(sim,fid,'road').building,1);
    const visible=JSON.parse(serializeGameLoopDiagnostics(state,{game:{game:state}})).latestCivicSandboxToolOutcome;
    assert.deepEqual([visible.action,visible.mode,visible.constructionStatus,visible.cost],[CIVIC_ROAD_TOOL,'creative','queued',0]);
    const hidden=JSON.parse(serializeGameLoopDiagnostics(state,{game:{game:state},room:{isOnline:true,myFactionId:'other'}}));
    assert.equal(hidden.latestCivicSandboxToolOutcome,null);
    assert.ok(state.worldEvents.some(event=>event.title==='民用货车生产已排队'));
});

test('P4 civilian structure proposal previews the same anchor authority uses for a paid new worksite', t => {
    const engine=new RealtimeSimulationEngine(), fid='faction_1';
    const state=engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.factions[fid].money=1200;
    const home=Object.values(state.worldSites.byId).find(site=>site.kind===WORLD_SITE_KINDS.CITY&&site.ownerFactionId===fid);
    const tool={kind:'building',buildingType:WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,placementMode:'challenge',targetFactionId:fid};
    let picked;
    for (const radius of [18,26,36]) {
        for (let angle=0;angle<12;angle++) {
            const point=offsetInPlane([home.planeX,home.planeY],angle*Math.PI/6,radius);
            if(querySovereigntyAtPlane(state,...point).ownerFactionId!==fid) continue;
            const preview=previewCivicSite(state,tool,fid,point);
            if(!preview.ok || preview.existing) continue;
            picked={point,preview};break;
        }
        if(picked)break;
    }
    assert.ok(picked);
    const [planeX,planeY]=picked.point;
    const next=engine.applySandboxInjection(state,{...tool,planeX,planeY});
    const feedback=next.lastSandboxFeedback;
    assert.equal(feedback.ok,true,JSON.stringify(feedback));
    const site=next.worldSites.byId[feedback.siteId];
    assert.deepEqual([site.planeX,site.planeY],picked.preview.point);
    assert.equal(site.status,'constructing');
    assert.equal(feedback.cost,picked.preview.cost);
    assert.ok(site.materialsRequired>0);
});
