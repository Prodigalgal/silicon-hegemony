import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { constructWorldSiteAtPoint, applyWorkerProgressToSite } from '@silicon-hegemony/core/game/sovereignty/worldSites.js';
import { upgradeWorldSiteEra } from '@silicon-hegemony/core/game/sovereignty/siteUpgrade.js';
import { getSettlementCargoEndpoint, receiveSettlementShipment } from '@silicon-hegemony/core/game/battlefield/logistics/settlementCargo.js';
import { civicFxProfile, makeCivicFeedbackObserver } from '../../src/map-webgl3d/civicFeedbackPolicy.js';
import { disposeCivicFeedback, readableCivicShortageRadius, syncCivicFeedback } from '../../src/map-webgl3d/civicFeedback.js';
import { planeXToWorldX, planeYToWorldZ } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { tacticalAudio } from '../../src/services/tacticalAudio.js';

import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { applyCivicTradePolicy } from '@silicon-hegemony/core/game/civicTradePolicy.js';
import { selectResearchTechnology } from '@silicon-hegemony/core/game/technologySystem.js';
import { queueWorldEvent } from '@silicon-hegemony/core/engine/realtime/realtimeWorldEvents.js';
import { processEconomyTicks, processResearchTicks } from '@silicon-hegemony/core/engine/realtime/realtimeEconomy.js';
import { ECONOMY_TICK_MS } from '@silicon-hegemony/core/engine/realtime/realtimeConstants.js';
import { CIVIC_SOUND_PROFILES } from '../../src/services/civicSoundProfiles.js';

const BOX={minPx:0,minPy:0,maxPx:1,maxPy:1};

test('a real local construction, upgrade and freight receipt each get one matched map and sound cue', t=>{
    const factionId='faction_1', territoryId='sector_002';
    const state=buildProceduralCampaignGameState([{ name:'Haven',isHuman:true }, { name:'Orchard',isHuman:false }],{
        pixelSandbox:true, startingEra:'modern', frontierFounding:false,
        regionCount:48, archetype:'coastal_rim', mapSeed:'LEGACY-ROTATION-AUDIT',
    });
    const city=state.worldSites.byId['site:city:'+territoryId];
    const build=constructWorldSiteAtPoint(state, { factionId,kind:'residential_block',
        planeX:city.planeX+.022,planeY:city.planeY,chargeCost:false });
    assert.ok(build.ok,build.error);
    assert.equal(build.site.regionId,territoryId);
    Object.assign(build.site,{ eraTier:1,constructionLaborSeconds:.7,materialsDelivered:build.site.materialsRequired });
    const sim={isLocalWorkerReplica:true,isRemoteReplica:true,simTimeSec:1,convoys:[],settlementShipmentHistory:{},summaryRevision:0};
    const runtime={scene:new Scene(),cameraCtrl:{camera:{position:new Vector3(planeXToWorldX(city.planeX),.8,planeYToWorldZ(city.planeY))}}};
    t.after(()=>disposeCivicFeedback(runtime));
    const clips=[];
    t.mock.method(tacticalAudio,'playCivicCue',(kind,strength)=>{clips.push({kind,strength});return true;});
    const tones=()=>clips.map(clip=>clip.kind);
    const visible=()=>runtime._civicFeedback?.pool.filter(ring=>ring.visible).map(ring=>ring.material.color.getHex())??[];
    const sync=(elapsedSec,bounds=BOX)=>syncCivicFeedback(runtime,{sim,state,factionId,bounds,elapsedSec});
    sync(0);
    assert.deepEqual(visible(),[]);
    state.simulationTimeMs=1000;
    const finish=applyWorkerProgressToSite(state,build.site.id,{mode:'build_labor',power:1,workerFactionId:factionId,nowSec:1});
    assert.equal(finish.completed,true);
    sync(1);
    assert.deepEqual([tones(),visible()],[['construction'],[0x63d9a3]]);
    assert.equal(runtime._civicFeedback.pool[0].material.depthTest,true);
    sync(1.01);
    assert.equal(clips.length,1);

    const endpoint=getSettlementCargoEndpoint(state,territoryId);
    endpoint.settlement.storage.stone=100;
    endpoint.settlement.storage.industrial_materials=100;
    state.factions[factionId].money=10000;
    state.simulationTimeMs=2100;
    const upgrade=upgradeWorldSiteEra(state,{siteId:build.site.id,factionId,nowMs:2100});
    assert.ok(upgrade.ok,upgrade.error);
    sync(2.1);
    assert.deepEqual([tones(),visible()],[['construction','upgrade'],[0xf2cf7a]]);

    state.simulationTimeMs=3200;
    sim.simTimeSec=3.2;
    const beforeFood=getSettlementCargoEndpoint(state,territoryId).settlement.storage.food;
    receiveSettlementShipment(sim,state,{convoyId:5,mode:'road',factionId,arrivalSiteId:city.id,
        shipment:{ targetFactionId:factionId,targetTerritory:territoryId,targetSettlementId:endpoint.settlement.id,
            originTerritory:'sector_001',cargo:{food:6} } });
    assert.equal(getSettlementCargoEndpoint(state,territoryId).settlement.storage.food,beforeFood+6);
    state.battlefieldSummary={settlementShipmentHistory:sim.settlementShipmentHistory};
    sync(3.2);
    assert.deepEqual([tones(),visible()],[['construction','upgrade','delivery'],[0x75c4f1]]);
    sync(3.21,{minPx:0,minPy:0,maxPx:.1,maxPy:.1});
    assert.deepEqual(visible(),[]);
    sync(3.22);
    assert.equal(clips.length,3);
    assert.ok(clips.every(clip=>clip.strength>0 && clip.strength<=1));
    assert.equal(runtime.scene.children[0].name,'civic-feedback');
    disposeCivicFeedback(runtime);
    assert.equal(runtime.scene.children.length,0);
});

test('fog, ownership, pause, expired duplicate receipts, rewinds and save history never emit civic cues',()=>{
    const site={id:'clinic',kind:'hospital',ownerFactionId:'blue',regionId:'home',status:'operational',hp:100,planeX:.5,planeY:.5};
    const receipt=(convoyId,extra={})=>({ convoyId,status:'delivered',arrivalSiteId:site.id,settledAtMs:900,deliveredCargo:{medicine:4},...extra });
    const state={pixelSandboxEnabled:true,simulationTimeMs:1000,worldSites:{byId:{clinic:site}},territories:{home:{owner:'blue'}},
        battlefieldSummary:{settlementShipmentHistory:{blue:[receipt(1)],gray:[receipt(2)]}}};
    const observer=makeCivicFeedbackObserver(), runtimeKey={};
    const read=extra=>observer.read({state,factionId:'blue',bounds:BOX,elapsedSec:1,runtimeKey,...extra});
    assert.deepEqual(read().cues,[]);
    state.simulationTimeMs=1100;
    state.battlefieldSummary.settlementShipmentHistory.blue.push(receipt(3),receipt(4,{deliveredCargo:{ammunition:4}}),receipt(5,{relayIntermediate:true}));
    assert.deepEqual(read({visibility:new Set()}).cues,[]);
    assert.deepEqual(read({visibility:new Set(['home'])}).cues,[]);
    state.battlefieldSummary.settlementShipmentHistory.blue.push(receipt(6));
    state.territories.home.owner='gray';
    assert.deepEqual(read().cues,[]);
    state.territories.home.owner='blue';
    state.battlefieldSummary.settlementShipmentHistory.blue.push(receipt(7));
    assert.deepEqual(read({paused:true}).cues,[]);
    assert.deepEqual(read().cues,[]);
    state.battlefieldSummary.settlementShipmentHistory.blue.push(receipt(8),receipt(9));
    const two=read();
    assert.equal(two.cues.length,2);
    assert.equal(two.tone.key,two.cues[0].key);
    state.battlefieldSummary.settlementShipmentHistory.blue.push(receipt(10));
    assert.equal(read({elapsedSec:1.05}).tone,null);
    state.simulationTimeMs=1000;
    assert.ok(read().reset);
    assert.deepEqual(read().cues,[]);
    assert.deepEqual(read({runtimeKey:{}}).cues,[]);
});

test('player quality has a hard ceiling; reduced motion and constrained devices use static markers',()=>{
    assert.deepEqual(['off','low','medium','high'].map(q=>civicFxProfile(q).slots),[0,2,4,8]);
    assert.equal(civicFxProfile('high',{constrained:true}).slots,2);
    assert.equal(civicFxProfile('high',{reducedMotion:true}).motion,false);
    assert.equal(civicFxProfile('off',{reducedMotion:true,constrained:true}).slots,0);
    assert.equal(civicFxProfile('bad').slots,4);
});

test('authoritative civic research and trade produce one static HUD notice each without inventing map locations',t=>{
    const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
        {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const mine='faction_1', partner='faction_2';
    state.diplomaticTies={...(state.diplomaticTies??{}),[mine]:{[partner]:{type:'TRADE_AGREEMENT'}}};
    const fakeReplica={isRemoteReplica:true,isLocalWorkerReplica:true};
    const notices=[];
    const runtime={scene:new Scene(),onCivicEventStatus:notice=>notices.push(notice)};
    t.after(()=>disposeCivicFeedback(runtime));
    const heard=[];
    t.mock.method(tacticalAudio,'playCivicCue',kind=>{heard.push(kind);return true;});
    const sync=(elapsedSec,paused=false)=>syncCivicFeedback(runtime,{sim:fakeReplica,state,factionId:mine,bounds:BOX,elapsedSec,paused});
    sync(0);
    state.simulationTimeMs=1000;
    assert.equal(applyCivicTradePolicy(state,mine,{targetFactionId:partner,mode:'pause',expectedRevision:0}).ok,true);
    assert.ok(state.worldEvents[0].dedupeKey.startsWith('civic_trade:'));
    sync(1);
    assert.deepEqual(heard,['civicTrade']);
    assert.equal(notices[0].kind,'civicTrade');
    assert.equal(notices[0].key,'event:'+state.worldEvents[0].id);
    assert.equal(runtime.scene.children.length,0);
    const faction=state.factions[mine];
    const research=selectResearchTechnology(faction,'modular_city_services',{nowMs:1000});
    assert.ok(research.ok,research.reason);
    faction.technology.progressByTechnologyId.modular_city_services=research.profile.cost-.001;
    state.simulationTimeMs=12000;
    processResearchTicks(state);
    assert.ok(faction.technology.completed.includes('modular_city_services'));
    assert.equal(state.worldEvents[0].details.technologyId,'modular_city_services');
    sync(4);
    sync(4.5);
    assert.deepEqual(heard,['civicTrade','civicResearch']);
    assert.deepEqual(notices.map(notice=>notice?.kind),['civicTrade','civicResearch']);
    assert.equal(notices[1].technologyId,'modular_city_services');
    assert.equal(notices[1].key,'event:'+state.worldEvents[0].id);
    assert.ok(notices.every(notice=>notice.siteId===undefined));
    sync(6.9);
    assert.equal(notices[2],null);
    assert.equal(runtime.scene.children.length,0);
    const pitches=['civicTrade','civicResearch','civicShortage'].map(k=>CIVIC_SOUND_PROFILES[k]);
    assert.equal(new Set(pitches.map(p=>p.freq)).size,3);
    assert.ok(pitches.every(p=>p.durationSec<.24));
});

test('shortage cues use own visible territory and authoritative IDs, stay bounded and never replay',()=>{
    const site={id:'town',kind:'city',ownerFactionId:'blue',regionId:'home',status:'operational',hp:500,planeX:.5,planeY:.5};
    const state={pixelSandboxEnabled:true,simulationTimeMs:0,realtime:{nextEventId:1},worldEvents:[],
        worldSites:{byId:{town:site}},territories:{home:{owner:'blue'}}};
    const observer=makeCivicFeedbackObserver(),rt={};
    const read=(elapsedSec,extra={})=>observer.read({state,factionId:'blue',bounds:BOX,elapsedSec,runtimeKey:rt,...extra});
    function issue(ms,resource,{faction='blue',settlement='town',severity='warning'}={}) {
        state.simulationTimeMs=ms;
        return queueWorldEvent(state,{category:'economy',title:'Fixture supply gap',severity,
            factionIds:[faction],territoryIds:['home'],dedupeKey:['resource_shortage',settlement,resource].join(':'),
            details:{settlementId:settlement,resourceType:resource}});
    }
    issue(0,'food');
    assert.equal(read(0).tone,null);
    issue(100,'medicine');
    assert.equal(read(.1,{visibility:new Set()}).tone,null);
    assert.equal(read(.11).tone,null);
    issue(200,'power',{faction:'gray',settlement:'other'});
    assert.equal(read(.2).tone,null);
    issue(300,'wood');
    assert.equal(read(.3).tone,null);
    const event=issue(400,'power');
    const result=read(.4,{visibility:new Set(['home'])});
    assert.deepEqual(result.tone,{kind:'civicShortage',siteId:'town',key:'event:'+event.id});
    assert.deepEqual(result.cues,[result.tone]);
    assert.equal(result.notices[0].resourceType,'power');
    assert.equal(result.notices[0].siteId,site.id);
    assert.equal(issue(450,'power').id,event.id);
    assert.equal(read(.8).tone,null);
    issue(500,'food',{settlement:'alternate-1'});
    assert.equal(read(.45).tone,null);
    assert.equal(read(.95).tone,null);
    issue(600,'medicine',{settlement:'alternate-2'});
    assert.equal(read(1,{paused:true}).tone,null);
    assert.equal(read(1.1).tone,null);
    issue(700,'food',{settlement:'alternate-3',severity:'notice'});
    assert.equal(read(1.2).tone,null);
    issue(650,'food',{settlement:'rewound-only'});
    assert.equal(read(1.3).tone,null);
    assert.equal(read(1.4,{runtimeKey:{}}).tone,null);
});


test('actual Three shortage geometry is visible only inside fog/bounds, static on reduced motion, and absent when off',t=>{
    const doc={documentElement:{dataset:{civicFxQuality:'high',reducedMotion:'true'}}};
    Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
    t.after(()=>delete globalThis.document);
    const town={id:'town',kind:'city',ownerFactionId:'blue',regionId:'home',status:'operational',hp:500,planeX:.5,planeY:.5};
    const state={pixelSandboxEnabled:true,simulationTimeMs:0,realtime:{nextEventId:1},worldEvents:[],
        worldSites:{byId:{town}},territories:{home:{owner:'blue',name:'Haven'}}};
    const notices=[];
    const runtime={scene:new Scene(),onCivicEventStatus:n=>notices.push(n)};
    t.after(()=>disposeCivicFeedback(runtime));
    const sim={isRemoteReplica:true,isLocalWorkerReplica:true};
    const sync=(elapsedSec,visibility=new Set(['home']))=>syncCivicFeedback(runtime,
        {sim,state,factionId:'blue',bounds:BOX,visibility,elapsedSec});
    function issue(ms,resource) {
        state.simulationTimeMs=ms;
        return queueWorldEvent(state,{category:'economy',title:'Fixture supply gap',severity:'warning',
            factionIds:['blue'],territoryIds:['home'],dedupeKey:'resource_shortage:town:'+resource,
            details:{settlementId:'town',resourceType:resource}});
    }
    sync(0);
    issue(50,'food');
    sync(.1);
    const ring=runtime._civicFeedback.pool[0];
    assert.equal(notices[0].cityName,'Haven');
    assert.equal(ring.visible,true);
    assert.equal(ring.userData.civicKind,'civicShortage');
    assert.equal(ring.geometry.parameters.thetaSegments,8);
    assert.equal(ring.material.color.getHex(),0xffad53);
    assert.equal(ring.material.depthTest,false);
    assert.equal(ring.position.x,planeXToWorldX(town.planeX));
    assert.equal(ring.position.z,planeYToWorldZ(town.planeY));
    const scale=ring.scale.x, opacity=ring.material.opacity;
    sync(.3);
    assert.equal(ring.scale.x,scale);
    assert.equal(ring.material.opacity,opacity);
    sync(.4,new Set());
    assert.equal(notices[1],null);
    assert.equal(ring.visible,false);
    sync(.45);
    assert.equal(notices.length,2);
    doc.documentElement.dataset.civicFxQuality='off';
    issue(550,'medicine');
    sync(.55);
    assert.equal(notices.length,2);
    assert.equal(ring.visible,false);
    doc.documentElement.dataset.civicFxQuality='high';
    sync(.65);
    assert.equal(notices.length,2);
    assert.equal(ring.visible,false);
    assert.equal(runtime._civicFeedback.pool.length,0,'Off releases the old marker pool; switching back does not replay');
    assert.equal(runtime._civicFeedback.group,null);
    issue(700,'power');
    sync(.7);
    assert.equal(runtime._civicFeedback.pool.length,1,'a newly committed warning can allocate a fresh marker');
    assert.notEqual(runtime._civicFeedback.pool[0],ring);
    assert.equal(runtime._civicFeedback.pool[0].visible,true);
    assert.equal(notices.at(-1).resourceType,'power');
});


test('an actual civilian economy tick with a depleted town creates its own exact shortage signal',()=>{
    const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
        {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const factionId='faction_1', territoryId='sector_002';
    const city=state.worldSites.byId['site:city:'+territoryId];
    const endpoint=getSettlementCargoEndpoint(state,territoryId);
    assert.equal(city.ownerFactionId,factionId);
    endpoint.settlement.storage.food=0;
    const observer=makeCivicFeedbackObserver(), runtimeKey={};
    const read=elapsedSec=>observer.read({state,factionId,runtimeKey,bounds:BOX,visibility:new Set([territoryId]),elapsedSec});
    read(0);
    state.simulationTimeMs=state.realtime.lastEconomyTickMs+ECONOMY_TICK_MS;
    processEconomyTicks(state);
    const actual=state.worldEvents.find(event=>event.details?.resourceType==='food' && event.territoryIds[0]===territoryId);
    assert.ok(actual,'civilian shortage was not produced by the actual economy tick');
    assert.equal(actual.severity,'warning');
    assert.ok(actual.details.shortageSeverity>=.5);
    const result=read(1);
    assert.ok(result.notices.some(notice=>notice.key==='event:'+actual.id && notice.resourceType==='food'
        && notice.siteId===city.id));
    assert.ok(result.cues.some(cue=>cue.key==='event:'+actual.id && cue.kind==='civicShortage' && cue.siteId===city.id));
    assert.deepEqual(read(1.1).notices,[]);
});

test('a shortage annotation keeps a bounded readable radius at ordinary strategic zoom',()=>{
    const site=new Vector3(0,0,0), base=.17;
    const camera=new PerspectiveCamera(42,1,0.2,650);
    camera.position.set(0,80,60);
    const height=800, distance=100;
    const unitsPerCssPixel=2*distance*Math.tan(42*Math.PI/360)/height;
    const radius=readableCivicShortageRadius(base,camera,site,height);
    assert.ok(Math.abs(radius/unitsPerCssPixel-10)<1e-10);
    camera.position.set(0,320,240);
    assert.equal(readableCivicShortageRadius(base,camera,site,height),3);
    camera.position.set(0,2,1);
    assert.equal(readableCivicShortageRadius(base,camera,site,height),base);
    assert.equal(readableCivicShortageRadius(base,null,site,height),base);
});
