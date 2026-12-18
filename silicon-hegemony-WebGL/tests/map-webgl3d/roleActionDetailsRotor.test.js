import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { writeFileSync } from 'node:fs';
import { Matrix4, Vector3, Raycaster } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { TACTICAL_UNIT_ASSET_IDS } from '../../src/assets/artAssetContracts.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';

import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { createWorldEntity, indexWorldEntities, VEHICLE_ENTITY_TYPES as V, MISSION_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { planPhysicalAirMission } from '@silicon-hegemony/core/game/missions/airNaval/airMissionMotion.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';

const routes=[
 {id:'straight-east', target:[.58,.52], yaw:.32},
 {id:'ridge-side-bank', target:[.68,.69], yaw:-1.26},
 {id:'southwest-long', target:[.21,.75], yaw:2.1},
 {id:'northwest-short', target:[.205,.36], yaw:-2.44},
];
function fixture({id,target:[x,y],yaw}) {
 const region=(id,planeX,planeY,polygon)=>({id,planeX,planeY,polygon,terrain:'PLAINS'});
 const campaignMap={regionsById:{
     home:region('home',.31,.52,[[.18,.36],[.42,.36],[.42,.66],[.18,.66]]),
     target:region('target',x,y,[[x-.06,y-.05],[x+.07,y-.05],[x+.07,y+.05],[x-.06,y+.05]]),
 }};
 const rotor=toPixelModeledUnit(createWorldEntity({id,type:V.HELICOPTER,territoryId:'home',factionId:'friendly'}));
 rotor.spatial={planeX:.32,planeY:.52,yaw};
 const sandbox={entities:indexWorldEntities([rotor]),missions:{byId:{}}};
 const pad={ id:'pad',kind:WORLD_SITE_KINDS.AIRBASE,status:'operational',ownerFactionId:'friendly',regionId:'home',
     planeX:.30,planeY:.51,runway:{x:.30,y:.51,yaw,length:metresToWorld(230),width:metresToWorld(20)} };
 const worldSites={byId:{pad},revision:1};
 const state={campaignMap,totalWarSandbox:sandbox,worldSites,pixelSandboxEnabled:true};
 const result=planPhysicalAirMission(state,[rotor.id],'target');
 if (!result?.flights) throw Error(result?.error??'no physical plan');
 const plan=result.flights[rotor.id];
 const mission={id:'planned-rotation:'+id,type:MISSION_TYPES.AIR_SORTIE,status:'running',targetTerritoryId:'target',
     progress:0,assignedEntityIds:[rotor.id],metadata:{durationMs:plan.totalSec*1000,airFlightPlansById:result.flights}};
 rotor.missionId=mission.id;sandbox.missions.byId[mission.id]=mission;
 return {campaignMap,rotor,worldSites,sandbox,plan,mission};
}

const type=V.HELICOPTER;
function prefsFor(t) {
 const before=Object.getOwnPropertyDescriptor(globalThis,'document'), prefs={civicFxQuality:'high'};
 Object.defineProperty(globalThis,'document',{value:{documentElement:{dataset:prefs}},configurable:true});
 t.after(()=>{if(before)Object.defineProperty(globalThis,'document',before);else delete globalThis.document;});
 return prefs;
}
const matrix=m=>new Matrix4().fromArray(m.instanceMatrix.array);
const different=(a,b)=>Math.max(...a.elements.map((x,i)=>Math.abs(x-b.elements[i])));
const locally=(root,m)=>root.clone().invert().multiply(matrix(m));
const pivotFor=m=>new Vector3(...(m.userData.vehiclePart??m.geometry.userData.vehiclePart).pivot);
function pair(route,prefs) {
 const f=fixture(route), assets=new ArtAssetRegistry(), high=new WebglUnitsLayer({assetRegistry:assets}), low=new WebglUnitsLayer({assetRegistry:assets});
 const sim=new BattlefieldSimulation({capacity:4,seed:211});
 const input={campaignMap:f.campaignMap,sandbox:f.sandbox,worldSites:f.worldSites,battlefieldSim:sim,onlySpecialized:true,
    humanFactionId:'friendly',sampleSurfaceElev:x=>x<.43?.82:1.70,isPaused:false,dt:.08};
 return {f,assets,high,low,sim,input,dispose(){high.dispose();low.dispose();assets.dispose();},draw(t,pause=false){
    input.isPaused=pause;
    if(!pause || sim.simTimeSec!==t)sim.stepCount++;
    sim.simTimeSec=t;
    f.mission.progress=Math.min(1,t/f.plan.totalSec);
    prefs.civicFxQuality='high';assert.equal(high.sync(input),1);
    prefs.civicFxQuality='low';assert.equal(low.sync(input),1);
    const h=high.buckets[type],l=low.buckets[type],p=high._poseByUnitId.get(f.rotor.id),q=low._poseByUnitId.get(f.rotor.id);
    const a=matrix(h.primary),b=matrix(l.primary);
    return {h,l,p,q,a,b,main:locally(a,h.articulated),quietMain:locally(b,l.articulated)};
 }};
}
function trackSignature(clip) {
 // Drop amplitude, time scaling, and per-axis mirror before comparing the authored shapes.
 return [1,2,3,4,5].map(j=>{
    const values=Array.from({length:25},(_,k)=>{
        const p=(k+1)/26,i=clip.keys.findIndex(point=>point[0]>=p),a=clip.keys[i-1],b=clip.keys[i];
        const u=(p-a[0])/(b[0]-a[0]),w=u*u*(3-2*u);
        return a[j]+(b[j]-a[j])*w;
    });
    const peak=Math.max(...values.map(Math.abs)),sign=Math.sign(values.find(x=>Math.abs(x)>.0001)??1);
    return peak>0?values.map(x=>Math.round(100*sign*x/peak)).join(','):'zero';
 }).join('/');
}
test('actual four-route rotor itinerary yields distinct airframe and disk accents but preserves live contact, spin and picking', t=>{
 const prefs=prefsFor(t), all=new Map(), results=[];
 for(const [i,r] of routes.entries()){
    const m=pair(r,prefs), observed=new Set(), contactPhases=new Set(), samplePhases=new Set(), picked=new Set();
    const before=JSON.stringify(m.f.rotor.spatial), plan=JSON.stringify(m.f.plan);
    let ground=0,clear=0,visible=0,pivotError=0,oldSpin=false;
    try {
        for(let t=i%2*.05;t<=m.f.plan.totalSec+.16;t+=.10){
            const {h,l,p,q,a,b,main,quietMain}=m.draw(t);
            assert.equal(p.rotorRate,q.rotorRate,'old rotor speed stays authoritative');
            assert.equal(p.rotorAngle,q.rotorAngle,'old spin phase stays authoritative');
            assert.equal(q.shownDetailId,null);
            if (p.detailFlightContact || p.detailOnPad) {
                ground++;contactPhases.add(p.detailFlightPhase);
                oldSpin||=p.detailFlightPhase==='spool'&&p.rotorRate>1;
                assert.equal(p.shownDetailId,null,'no turned disk, pitch, heel or bob on the skids or at contact');
                for (const part of ['primary','secondary','accent','articulated','control','access'])
                    assert.deepEqual(matrix(h[part]).elements,matrix(l[part]).elements,part+' retains the original pad/contact pose');
                continue;
            }
            assert.equal(p.wx,q.wx);assert.equal(p.wz,q.wz);
            assert.equal(p.wy,q.wy);
            clear++;
            if (!p.shownDetailId || different(a,b)<2e-6)continue;
            visible++;
            const localPivot=pivotFor(h.articulated);
            pivotError=Math.max(pivotError,localPivot.clone().applyMatrix4(main).distanceTo(localPivot));
            assert.ok(different(locally(a,h.control),locally(b,l.control))<4e-5,'tail rotor keeps original local spin');
            assert.ok(different(locally(a,h.access),locally(b,l.access))<4e-5,'old access door stays on its original mount');
            if(p.detailFlightPhase==='hover')assert.ok(p.detailFlightSpeed<.4 && p.heightAbovePad>metresToWorld(3));
            if (!picked.has(p.detailFlightPhase)) {
                const pos=m.high.getSmoothedUnitWorldPos(m.f.rotor.id);
                const ray=new Raycaster(new Vector3(pos.wx,pos.wy+10,pos.wz),new Vector3(0,-1,0));
                assert.equal(m.high.pickFormation(ray)?.id,m.f.rotor.id,'the rendered model is still pickable after a visible secondary pose');
                picked.add(p.detailFlightPhase);
            }
            samplePhases.add(p.detailFlightPhase);
            observed.add(p.shownDetailId);
            const proof=all.get(p.shownDetailId)??{cues:new Set(),phases:new Set(),disk:false,track:trackSignature(p.rotorAccent.clip)};
            proof.cues.add(p.shownDetailCue);proof.phases.add(p.detailFlightPhase);
            proof.disk||=different(main,quietMain)>.0008;
            all.set(p.shownDetailId,proof);
        }
        assert.equal(JSON.stringify(m.f.rotor.spatial),before);
        assert.equal(JSON.stringify(m.f.plan),plan,'the renderer never mutates the flight itinerary');
    } finally {m.dispose();}
    assert.ok(ground>60&&clear>120&&visible>90&&oldSpin);
    assert.ok(contactPhases.has('spool')&&contactPhases.has('shutdown'));
    assert.deepEqual([...samplePhases],['vertical_takeoff','outbound','hover','inbound','vertical_landing']);
    assert.ok(pivotError<4e-5,'the mast centre is fixed even while the real disk tilts');
    results.push({route:r.id,ground,clear,visible,pivotError,ids:[...observed]});
 }
 const ambient=[...all.values()].filter(x=>[...x.cues].some(cue=>cue.startsWith('ambient: '))).length;
 t.diagnostic(JSON.stringify({visible:all.size,ambient,routes:results.map(({ids,...r})=>({...r,distinct:ids.length}))}));
 assert.ok(all.size>=20,[...all.keys()].join(', '));
 for(const [id,e]of all)assert.ok(e.disk,id+' actually moves the main disk relative to the hull, beyond old spin');
 assert.equal(new Set([...all.values()].map(x=>x.track)).size,all.size,'no mirrored, retimed or renamed motion scores');
 if(process.env.ACTION_ROTOR_EVIDENCE)writeFileSync(process.env.ACTION_ROTOR_EVIDENCE,JSON.stringify({
     results, ambient, actions:Object.fromEntries([...all].map(([id,p])=>[id,{cues:[...p.cues],phases:[...p.phases],realDisk:p.disk}])),
 },null,2));
});

test('paused samples, live gain=0, intact spin and a live disk pivot all retain their old contracts',async t=>{
 const prefs=prefsFor(t), m=pair(routes[0],prefs), id=TACTICAL_UNIT_ASSET_IDS.HELICOPTER;
 t.after(()=>m.dispose());
 let frame,timed=0;
 for(let s=0;s<32;s+=.10){
    const v=m.draw(s);
    if(v.p.shownDetailId && different(v.main,v.quietMain)>.010){frame=v;timed=s;break;}
 }
 assert.ok(frame,'a visible waveform was reached on the actual plan');
 const angle=frame.p.rotorAngle,snapshot=m.draw(timed,true);
 const pausedDisk=matrix(snapshot.h.articulated).elements;
 assert.equal(snapshot.p.rotorAngle,angle);
 m.input.elapsedSec=350;
 const held=m.draw(timed,true);
 assert.deepEqual(held.a.elements,snapshot.a.elements);
 assert.deepEqual(matrix(held.h.articulated).elements,pausedDisk);
 m.input.elapsedSec=650;
 assert.deepEqual(m.draw(timed,true).a.elements,snapshot.a.elements);
 const newPivot=pivotFor(frame.h.articulated).add(new Vector3(.013,.032,-.022));
 const geometry=frame.h.articulated.geometry;
 const tune=(animation,amount=1)=>m.assets.applyManifestPatch({unitPresentation:{[id]:{
     animation,mounts:{articulated:{pivot:newPivot.toArray(),amount}}}}},{loadExternalModels:false});
 await tune({aileron:0,elevator:0});
 const noDisk=m.draw(timed,true);
 assert.equal(noDisk.h.articulated.geometry,geometry);
 assert.deepEqual(pivotFor(noDisk.h.articulated).toArray(),newPivot.toArray());
 assert.ok(different(noDisk.a,noDisk.b)>2e-6,'real airframe can still move independently of both zero disk gains');
 assert.ok(different(noDisk.main,noDisk.quietMain)<1e-5,'both exact zero values mute only the added disk axes');
 assert.equal(noDisk.p.rotorAngle,angle,'hot patch cannot restart the existing rotor');
 await tune({aileron:.80,elevator:.68,bank:0,climb:0,turnBank:0});
 const muted=m.draw(timed,true);
 assert.deepEqual(muted.a.elements,muted.b.elements);
 assert.deepEqual(matrix(muted.h.articulated).elements,matrix(muted.l.articulated).elements);
 assert.equal(muted.p.shownDetailId,null);
 await tune({aileron:.80,elevator:.68,bank:.26,climb:-.065,turnBank:.10});
 const restored=m.draw(timed,true);
 // The clock has not advanced; runtime tuning changes the gains, not the identity, phase, or age.
 assert.ok(different(restored.main,restored.quietMain)>.006);
 assert.ok(newPivot.clone().applyMatrix4(restored.main).distanceTo(newPivot)<4e-5,'additive disk uses the live edited pivot, not the prefab');
 assert.equal(restored.p.rotorAngle,angle);
 await tune({aileron:.80,elevator:.68,bank:.26,climb:-.065,turnBank:.10},0);
 const mountOff=m.draw(timed,true);
 assert.equal(mountOff.h.articulated.userData.vehiclePart.amount,0);
 assert.ok(different(mountOff.a,mountOff.b)>2e-6);
 assert.ok(different(mountOff.main,mountOff.quietMain)<1e-5,'a muted rotor mount stays muted');
 prefs.reducedMotion='true';
 const reduced=m.draw(timed,true);
 assert.deepEqual(reduced.a.elements,reduced.b.elements,'explicit reduced motion at high requested quality still suppresses the extra effect');
 assert.equal(reduced.p.shownDetailId,null);
});
