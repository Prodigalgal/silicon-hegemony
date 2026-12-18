import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { writeFileSync } from 'node:fs';
import { Matrix4, Raycaster, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { TACTICAL_UNIT_ASSET_IDS as ASSET, ArtAssetRegistry } from '../../src/assets/index.js';
import { largeWingDetailAllowed } from '../../src/assets/animation/actionDetails/largeWingFormation.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';

import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { COMMAND_INTENT_TYPES as COMMAND, createEmptyTotalWarSandboxState, createWorldEntity, indexWorldEntities,
    MISSION_TYPES, VEHICLE_ENTITY_TYPES as V } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { planPhysicalAirMission } from '@silicon-hegemony/core/game/missions/airNaval/airMissionMotion.js';
import { FLIGHT_PHASES as P } from '@silicon-hegemony/core/game/missions/airNaval/flightTimeline.js';
import { AIR_MISSION_MODES as MODE, supportsAirMission } from '@silicon-hegemony/core/game/missions/airNaval/theaterControl.js';
import { advanceTotalWarSandboxMissions, createMissionFromCommandIntent, cancelMission } from '@silicon-hegemony/core/game/totalWarSandboxMissionSystem.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
const routes=[
    { id:'eastern apron',x:.59,y:.55,yaw:0 },
    { id:'long north crossing',x:.64,y:.37,yaw:-.68 },
    { id:'shallow northern course',x:.64,y:.46,yaw:.30 },
    { id:'southern approach',x:.64,y:.62,yaw:-.36 },
];
function fixture({id,x,y,yaw},owner='blue',runwayMetres=420) {
    const home={id:'home',planeX:.27,planeY:.52,polygon:[[.12,.31],[.43,.31],[.43,.72],[.12,.72]]};
    const target={id:'target',planeX:x,planeY:y,polygon:[[.44,.31],[.75,.31],[.75,.72],[.44,.72]]};
    const campaignMap={regionsById:{home,target},adjacencyById:{}};
    const aircraft=toPixelModeledUnit(createWorldEntity({id:'large-wing:'+id,type:V.BOMBER_AIRCRAFT,territoryId:home.id,factionId:'blue'}));
    const totalWarSandbox=createEmptyTotalWarSandboxState();
    totalWarSandbox.entities=indexWorldEntities([aircraft]);
    const airfield={id:'airfield',kind:WORLD_SITE_KINDS.AIRBASE,status:'operational',ownerFactionId:'blue',regionId:'home',
        planeX:.29,planeY:.45,runway:{x:.27,y:.52,yaw,length:metresToWorld(runwayMetres),width:metresToWorld(28)}};
    const worldSites={byId:{airfield},revision:1};
    const state={pixelSandboxEnabled:true,campaignMap,totalWarSandbox,worldSites,
        territories:{home:{...home,owner:'blue',airbases:1},target:{...target,owner}},
        factions:{blue:{id:'blue',name:'Blue',isHuman:true,money:5000,actionPoints:10}}};
    const intent={type:COMMAND.AIR_SORTIE,factionId:'blue',sourceTerritories:['home'],targetTerritory:'target',
        airMission:MODE.AIR_SUPERIORITY,durationMs:1500,entityPolicy:{entityIds:[aircraft.id]}};
    return {state,aircraft,issue:(override={})=>createMissionFromCommandIntent(state,{...intent,...override},{nowMs:1000})};
}

const TYPE=V.BOMBER_AIRCRAFT;
const matrix=mesh=>new Matrix4().fromArray(mesh.instanceMatrix.array);
const delta=(a,b)=>Math.max(...a.elements.map((v,i)=>Math.abs(v-b.elements[i])));
const local=(root,mesh)=>root.clone().invert().multiply(matrix(mesh));
function preferences(t) {
    const old=Object.getOwnPropertyDescriptor(globalThis,'document'), prefs={civicFxQuality:'high'};
    Object.defineProperty(globalThis,'document',{value:{documentElement:{dataset:prefs}},configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
    return prefs;
}
function harness(route,prefs) {
    const {state,aircraft,issue}=fixture(route), res=issue();
    assert.ok(res.ok,res.errors?.join(' / '));
    const id=res.mission.id, plan=res.mission.metadata.airFlightPlansById[aircraft.id];
    assert.equal(res.mission.metadata.airMission,MODE.AIR_SUPERIORITY);
    assert.equal(res.mission.type,MISSION_TYPES.AIR_SORTIE);
    assert.equal(state.territories.target.owner,aircraft.factionId,'a friendly flight with no adversary in the map');
    assert.ok(plan && !plan.stand.carrierId && !plan.endStand?.carrierId);
    const sim=new BattlefieldSimulation({capacity:5,seed:187}), assets=new ArtAssetRegistry();
    const high=new WebglUnitsLayer({assetRegistry:assets}), low=new WebglUnitsLayer({assetRegistry:assets});
    const input={campaignMap:state.campaignMap,territories:state.territories,worldSites:state.worldSites,factions:state.factions,
        battlefieldSim:sim,onlySpecialized:true,humanFactionId:'blue',dt:.08,
        sampleSurfaceElev:(x,y)=>.75+.1*x+.12*y};
    return {state,assets,aircraft,plan,id,high,low,sim,input,
        current:()=>state.totalWarSandbox.missions.byId[id],
        step() {
            sim.stepCount++;sim.simTimeSec=sim.stepCount*.10;
            advanceTotalWarSandboxMissions(state,100,{nowMs:1000+sim.stepCount*100});
        },
        render({paused=false,territories=state.territories}={}) {
            input.sandbox=state.totalWarSandbox;input.isPaused=paused;input.territories=territories;
            prefs.civicFxQuality='high';assert.equal(high.sync(input),1);
            prefs.civicFxQuality='low';assert.equal(low.sync(input),1);
            const h=high.buckets[TYPE],l=low.buckets[TYPE],p=high._poseByUnitId.get(aircraft.id),q=low._poseByUnitId.get(aircraft.id);
            return {h,l,p,q,a:matrix(h.primary),b:matrix(l.primary)};
        },
        dispose(){high.dispose();low.dispose();assets.dispose();},
    };
}
const controlSlots=['control','leftControl','rightControl'];
function compareHeld(h,l) {
    for(const slot of ['primary','secondary','accent','landingGear','access','leftBayDoor','rightBayDoor',...controlSlots])
        assert.deepEqual(matrix(h[slot]).elements,matrix(l[slot]).elements,slot+' retains the actual old protected transform');
}
function shape(clip) {
    // The renderer has already proved visible geometry. Here reject amplitude, speed or mirror aliases.
    return [1,2,3,4,5].map(j=>{
        const values=Array.from({length:27},(_,k)=>{
            const p=(k+1)/28,i=clip.knots.findIndex(row=>row[0]>=p),a=clip.knots[i-1],b=clip.knots[i];
            const u=(p-a[0])/(b[0]-a[0]),w=u*u*(3-2*u);
            return a[j]+(b[j]-a[j])*w;
        });
        const peak=Math.max(...values.map(Math.abs)),sign=Math.sign(values.find(v=>Math.abs(v)>.0001)??1);
        return peak?values.map(v=>Math.round(v*100/peak*sign)).join(','):'zero';
    }).join('/');
}

test('same-faction legal wing patrols show twenty distinct measured cabin and hinge poses, and no protected geometry changes',t=>{
    const prefs=preferences(t), reached=new Map(), allRoutes=[];
    for(const route of routes) {
        const h=harness(route,prefs), seen=new Set(), contactPhases=new Set(), picked=new Set();
        const planDump=JSON.stringify(h.plan);
        let protectedFrames=0,airborneFrames=0,completed=false;
        try {
            for(let j=0;j<3400;j++) {
                h.step();
                const mission=h.current(), {h:heavy,l:quiet,p,q,a,b}=h.render();
                assert.equal(q.shownDetailId,null);
                if(p.detailFlightContact||p.detailOnPad||mission.status!=='running') {
                    protectedFrames++;
                    if(p.detailFlightPhase)contactPhases.add(p.detailFlightPhase);
                    compareHeld(heavy,quiet);
                    assert.equal(p.shownDetailId,null);
                }
                if(mission.status==='completed'){completed=true;break;}
                if(p.detailFlightContact||p.detailOnPad||mission.status!=='running')continue;
                airborneFrames++;
                assert.equal(p.wx,q.wx);assert.equal(p.wy,q.wy);assert.equal(p.wz,q.wz);
                if(!p.shownDetailId || delta(a,b)<2e-6)continue;
                const cursor=p.largeWingAccent;
                assert.ok(cursor?.clip && cursor.clip.id===p.shownDetailId);
                assert.equal(h.state.territories.target.owner,h.aircraft.factionId);
                assert.equal(h.state.totalWarSandbox.entities.byId[h.aircraft.id].factionId,'blue');
                for(const k of ['landingGear','access','leftBayDoor','rightBayDoor'])
                    assert.ok(delta(local(a,heavy[k]),local(b,quiet[k]))<4e-5,k+' keeps the old local pose');
                if(!picked.has(p.detailFlightPhase)){
                    const at=h.high.getSmoothedUnitWorldPos(h.aircraft.id),ray=new Raycaster(new Vector3(at.wx,at.wy+10,at.wz),new Vector3(0,-1,0));
                    assert.equal(h.high.pickFormation(ray)?.id,h.aircraft.id);
                    picked.add(p.detailFlightPhase);
                }
                seen.add(p.shownDetailId);
                const proof=reached.get(p.shownDetailId)??{cue:p.shownDetailCue,phases:new Set(),parts:new Set(),shape:shape(cursor.clip)};
                proof.phases.add(p.detailFlightPhase);
                for(const k of controlSlots)if(delta(local(a,heavy[k]),local(b,quiet[k]))>.0008)proof.parts.add(k);
                reached.set(p.shownDetailId,proof);
            }
        }finally{h.dispose();}
        assert.ok(completed&&protectedFrames>450&&airborneFrames>300);
        assert.ok(contactPhases.has('takeoff_roll')&&contactPhases.has('rollout'));
        assert.ok(seen.size>=12);
        assert.equal(JSON.stringify(h.plan),planDump,'actual fly-and-return itinerary remains original');
        allRoutes.push({route:route.id,ids:[...seen],protectedFrames,airborneFrames});
    }
    const ambient=[...reached.values()].filter(p=>p.cue.startsWith('ambient: ')).length;
    t.diagnostic(JSON.stringify({distinct:reached.size,ambient,routes:allRoutes.map(({ids,...r})=>({...r,visible:ids.length}))}));
    assert.ok(reached.size>=20,[...reached.keys()].join(','));
    for(const [id,p]of reached)assert.equal(p.parts.size,3,id+' moves both actual ailerons and the real elevator relative to the body');
    assert.equal(new Set([...reached.values()].map(p=>p.shape)).size,reached.size,'no renamed, mirrored or retimed copies');
    if(process.env.ACTION_LARGE_WING_EVIDENCE)writeFileSync(process.env.ACTION_LARGE_WING_EVIDENCE,JSON.stringify({
        allRoutes,ambient,actions:Object.fromEntries([...reached].map(([id,p])=>[id,{cue:p.cue,phases:[...p.phases],parts:[...p.parts]}])),
    },null,2));
});

test('large-wing transfer remains unsupported',()=>{
    const f=fixture(routes[0]);
    assert.equal(supportsAirMission(f.aircraft,MODE.TRANSFER),false);
    const transfer=planPhysicalAirMission(f.state,[f.aircraft.id],'target',{airMission:MODE.TRANSFER,airStationId:'airfield'});
    assert.match(transfer.error,/无法使用航母甲板/);
    assert.equal(transfer.flights,undefined);
});

test('large-wing whitelist rejects non-owners, unknown phases and unsupported modes',()=>{
    const {state,aircraft,issue}=fixture(routes[0]), issued=issue();
    assert.ok(issued.ok);
    const current=()=>state.totalWarSandbox.missions.byId[issued.mission.id];
    for(let step=1;step<=80&&current().status!=='running';step++)
        advanceTotalWarSandboxMissions(state,100,{nowMs:1000+step*100});
    const mission=current(), own={owner:aircraft.factionId};
    assert.equal(mission.status,'running');
    const recalled={...mission,metadata:{...mission.metadata,airRecall:true}};
    assert.ok(largeWingDetailAllowed(mission,aircraft,own,P.OUTBOUND),'the existing friendly patrol still qualifies');
    for(const owner of [undefined,null,'','  ']){
        const unowned={...aircraft,factionId:owner};
        const ownerless={...mission,factionId:owner};
        assert.equal(largeWingDetailAllowed(ownerless,unowned,{owner},P.OUTBOUND),false,'no known owner');
        assert.equal(largeWingDetailAllowed({...recalled,factionId:owner},unowned,undefined,P.INBOUND),false,'recall needs a known owner');
    }
    for(const target of [undefined,{}, {owner:null}, {owner:'different'}]){
        for(const phase of [undefined,P.TAKEOFF_ROLL,P.CLIMB,P.OUTBOUND,P.ROLLOUT]) {
            assert.equal(largeWingDetailAllowed(recalled,aircraft,target,phase),false,'recall is still outside the actual return / final leg');
        }
        assert.equal(largeWingDetailAllowed(mission,aircraft,target,P.INBOUND),false,'only an official recall is exempt');
        assert.ok(largeWingDetailAllowed(recalled,aircraft,target,P.INBOUND));
        assert.ok(largeWingDetailAllowed(recalled,aircraft,target,P.FINAL));
    }
    const wrongMode={...recalled,metadata:{...recalled.metadata,airMission:MODE.TRANSFER}};
    assert.equal(largeWingDetailAllowed(wrongMode,aircraft,own,P.INBOUND),false,'recall does not whitelist another mission mode');
    assert.equal(largeWingDetailAllowed(wrongMode,aircraft,undefined,P.FINAL),false);
    assert.equal(largeWingDetailAllowed(recalled,{...aircraft,factionId:'different'},own,P.INBOUND),false,'mission and aircraft must match');
    assert.equal(largeWingDetailAllowed({...recalled,status:'cancelled'},aircraft,own,P.FINAL),false);
    assert.equal(largeWingDetailAllowed({...recalled,metadata:{...recalled.metadata,airFlightPlansById:{}}},aircraft,own,P.FINAL),false);
});

test('official recall with no friendly target stays neutral outbound and accents only the sampled return and final legs',t=>{
    const prefs=preferences(t), scenarios=[
        ['missing target',home=>({home})],
        ['neutral target',(home,target)=>({home,target:{...target,owner:null}})],
        ['other faction',(home,target)=>({home,target:{...target,owner:'different'}})],
    ];
    for(const [label,view] of scenarios){
        const h=harness(routes[0],prefs), territories=view(h.state.territories.home,h.state.territories.target);
        const startOutbound=h.plan.itinerary.find(s=>s.phase===P.OUTBOUND).startSec;
        const parts={inbound:new Set(),final:new Set()};
        const outbound={before:0,after:0}, animated={inbound:0,final:0}, eligible={inbound:0,final:0};
        let recalled=false,done=false;
        try{
            for(let k=0;k<2300;k++){
                h.step();
                let m=h.current();
                if(!recalled&&m.status==='running'&&m.progress*h.plan.totalSec>startOutbound+3){
                    const before=h.render({territories});
                    assert.equal(before.p.detailFlightPhase,P.OUTBOUND);
                    assert.equal(before.p.shownDetailId,null);
                    compareHeld(before.h,before.l);
                    assert.equal(cancelMission(h.state,h.id,'return-to-own-apron').ok,true);
                    m=h.current();
                    assert.equal(m.metadata.airRecall,true);
                    assert.equal(m.status,'running');
                    recalled=true;
                }
                const {p,q,a,b,h:actual,l:quiet}=h.render({territories});
                if(m.status==='completed'||m.status==='cancelled'){done=true;break;}
                assert.equal(q.shownDetailId,null);
                const phase=p.detailFlightPhase;
                if(phase===P.OUTBOUND)outbound[recalled?'after':'before']++;
                if(!recalled||(phase!==P.INBOUND&&phase!==P.FINAL)||p.detailFlightContact){
                    assert.equal(p.shownDetailId,null,label+' must preserve old pose in '+phase+' afterRecall='+recalled);
                    compareHeld(actual,quiet);
                    continue;
                }
                eligible[phase]++;
                if(p.shownDetailId&&delta(a,b)>2e-6){
                    animated[phase]++;
                    for(const slot of controlSlots)
                        if(delta(local(a,actual[slot]),local(b,quiet[slot]))>.0008)parts[phase].add(slot);
                }
            }
        }finally{h.dispose();}
        assert.ok(recalled&&done&&outbound.before>15&&outbound.after>100,label+' flew real outbound frames after recall');
        assert.ok(animated.inbound>5&&animated.final>5,label+' can still accent the genuine return and final legs');
        for(const phase of [P.INBOUND,P.FINAL])
            assert.equal(parts[phase].size,3,label+' still animates all three actual local control pieces in '+phase);
        t.diagnostic(JSON.stringify({label,outbound,eligible,animated,parts:{inbound:[...parts.inbound],final:[...parts.final]}}));
    }
});

test('live zero gains leave the three old control joints unaccented; pause freezes both model layers',async t=>{
    const prefs=preferences(t), h=harness(routes[0],prefs);
    t.after(()=>h.dispose());
    let stable=null;
    for(let j=0;j<520;j++){
        h.step();
        const f=h.render();
        if(f.p.shownDetailId && delta(local(f.a,f.h.control),local(f.b,f.l.control))>.012 &&
            delta(local(f.a,f.h.leftControl),local(f.b,f.l.leftControl))>.012){stable=f;break;}
    }
    assert.ok(stable);
    const first=h.render({paused:true});
    const memory=matrix(first.h.control).elements;
    h.input.elapsedSec=909;
    const next=h.render({paused:true});
    assert.deepEqual(next.a.elements,first.a.elements);
    assert.deepEqual(matrix(next.h.control).elements,memory);
    const geom=next.h.control.geometry;
    const tune=animation=>h.assets.applyManifestPatch({unitPresentation:{[ASSET.BOMBER]:{animation}}},{loadExternalModels:false});
    await tune({ aileron:0,elevator:0 });
    const zero=h.render({paused:true});
    assert.ok(delta(zero.a,zero.b)>2e-6,'separate cabin animation survives');
    for(const slot of controlSlots)assert.ok(delta(local(zero.a,zero.h[slot]),local(zero.b,zero.l[slot]))<1e-5);
    assert.equal(zero.h.control.geometry,geom);
    await tune({ aileron:0,elevator:0,bank:0,climb:0,turnBank:0 });
    const muted=h.render({paused:true});compareHeld(muted.h,muted.l);assert.equal(muted.p.shownDetailId,null);
    await tune({ aileron:.80,elevator:.68,bank:.24,climb:.12,turnBank:.12 });
    const restored=h.render({paused:true});
    assert.ok(delta(local(restored.a,restored.h.control),local(restored.b,restored.l.control))>.005);
    prefs.reducedMotion='true';
    const reduced=h.render({paused:true});compareHeld(reduced.h,reduced.l);assert.equal(reduced.p.shownDetailId,null);
});
