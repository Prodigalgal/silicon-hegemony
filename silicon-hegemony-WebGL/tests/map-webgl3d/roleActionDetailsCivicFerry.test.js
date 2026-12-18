import test from 'node:test';
import process from 'node:process';
import { writeFileSync } from 'node:fs';
import { Matrix4 } from 'three';
import { findDockToIslandSeaRoute, launchTroopFerry } from '@silicon-hegemony/core/game/battlefield/sandboxLogistics.js';
import { captureBattlefieldPresentation, hydrateBattlefieldSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { CONVOY_ASSET_IDS as C } from '../../src/assets/artAssetContracts.js';

import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLES, BATTLEFIELD_STEP_DT as STEP } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';
import { queueTransportVehicleBuild } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '@silicon-hegemony/core/game/battlefield/logistics/settlementSupplyOrders.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '@silicon-hegemony/core/game/sovereignty/worldSites.js';
import { createSettlement, indexSettlements } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { getBaseMapRaster, SOVEREIGNTY_SEA_SLOT } from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { disposeBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { SANDTABLE_WORLD_W as W,SANDTABLE_WORLD_H as D } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';

const OWNER = 'faction_1', WEST = 'civic_west', EAST = 'civic_east';
const ROUTES = [
    { label: 'open channel', start: .50, end: .50, rocks: [] },
    { label: 'dogleg past northern bar', start: .50, end: .50, rocks: [[.463,.526,.32,.65]] },
    { label: 'dogleg past southern bar', start: .50, end: .50, rocks: [[.481,.540,.37,.72]] },
    { label: 'between two breakwaters', start: .59, end: .44, rocks: [[.447,.484,.35,.64],[.514,.557,.46,.76]] },
];
function openRoute(era,route) {
    const raw = createInitialGameState([{ name:'Twin Harbors',isHuman:true },{ name:'Observer',isHuman:false }], {
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MEDICINE-FERRY-01',archetype:'archipelago',
        regionCount:36,frontierFounding:true,pixelSandbox:true,startingEra:era,
    });
    const island=(id,x,y,l,r,b,t,neighbor)=>({ id,name:id,planeX:x,planeY:y,terrain:'PLAINS',neighbors:[],seaNeighbors:neighbor?[neighbor]:[],
        polygon:[[l,b],[r,b],[r,t],[l,t]] });
    const land = [island(WEST,.28,.50,.10,.42,.22,.78,EAST), island(EAST,.635,.50,.58,.90,.22,.78,WEST),
        ...route.rocks.map(([l,r,b,t],i)=>island('rock-'+i,(l+r)/2,(b+t)/2,l,r,b,t))];
    raw.campaignMap={...raw.campaignMap,tilesById:null,tileIds:[],territoriesById:undefined,
        regionIds:land.map(r=>r.id),regionsById:Object.fromEntries(land.map(r=>[r.id,r]))};
    raw.territories=Object.fromEntries(land.map(r=>[r.id,{id:r.id,name:r.name,terrain:r.terrain,neighbors:r.neighbors,seaNeighbors:r.seaNeighbors,
        owner:OWNER,economy:100,population:120000,resources:{food:100,minerals:100,fuel:100,rareEarths:0}}]));
    const state=new RealtimeSimulationEngine().initializeState(raw);
    const dispose=()=>disposeBattlefieldSimulation(state.battlefieldSessionId);
    try {
        state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        state.factions[OWNER].industryResearchIds=['prim_star_navigation'];
        state.factions[OWNER].money=3000;
        state.totalWarSandbox.settlements=indexSettlements(land.slice(0,2).map(({id})=>createSettlement({
            id:'settlement:'+id,territoryId:id,factionId:OWNER,storage:{medicine:id===WEST?18:0,food:45,wood:80,stone:40,metal:30, fuel:100},
        })));
        const raster=getBaseMapRaster(state.campaignMap);
        raster.mountainMask?.fill(0);raster.mountainDist?.fill(255);
        const field=state.sovereigntyField,grid=decodeOwnerGrid(field),slot=getSlotForFaction(field,OWNER);
        for(let i=0;i<grid.length;i++)grid[i]=(raster.regionGrid[i]===0 || raster.regionGrid[i]===1)?slot:SOVEREIGNTY_SEA_SLOT;
        commitOwnerGridEdits(state,grid,new Set(Array.from({length:150},(_,i)=>i)));
        state.worldSites.byId=Object.fromEntries(land.slice(0,2).map(({id,planeX,planeY,name})=> {
            const k='site:civic-city:'+id;
            return [k,{id:k,kind:SITE.CITY,isMainCity:true,planeX,planeY,name,ownerFactionId:OWNER,regionId:id,
                level:1,population:120000,status:'operational',hp:600,maxHp:600}];
        }));
        state.worldSites.revision++;
        const port=(planeX,planeY)=>constructWorldSiteAtPoint(state,{factionId:OWNER,kind:SITE.NAVAL_BASE,
            planeX,planeY,chargeCost:false,immediateOperational:true});
        const from=port(.415,route.start),to=port(.585,route.end);
        assert.ok(from.ok,from.error);assert.ok(to.ok,to.error);
        const sim=new BattlefieldSimulation({capacity:32,seed:447});
        sim._lastAutoLogisticsSec=100_000;sim._lastSocietyConvertSec=100_000;
        sim._civilianBirthAccumByFaction=Object.fromEntries(Object.keys(state.factions).map(x=>[x,-100_000]));
        const build=queueTransportVehicleBuild(sim,state,OWNER,'sea',{immediate:true,chargeCost:false});
        assert.ok(build.ok,build.error);
        return { state,sim,from:from.site,to:to.site,dispose,step() {
            state.simulationTimeMs=Math.round((sim.simTimeSec + STEP)*1000);
            sim._fixedStep(STEP,state);
        }, stock:(id)=>state.totalWarSandbox.settlements.byId['settlement:'+id].storage };
    } catch(error) {dispose();throw error;}
}
function launchMedicine({sim,state}) {
    const launch=dispatchSettlementSupplyOrder(sim,state,OWNER,{
        originTerritory:WEST,targetTerritory:EAST,transportMode:'sea',resource:'medicine',amount:5,keepReserve:false,
    });
    assert.ok(launch.ok,launch.error);
    return launch.convoy;
}

function prefsFor(t) {
    const before=Object.getOwnPropertyDescriptor(globalThis,'document'), prefs={civicFxQuality:'high'};
    Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{dataset:prefs}}});
    t.after(()=>{if(before)Object.defineProperty(globalThis,'document',before);else delete globalThis.document;});
    return prefs;
}
const wooden={slot:'wood',asset:C.WOODEN_FERRY,root:'woodenFerryMesh',locals:['control','leftControl','rightControl'],margin:11};
const motor={slot:'modern',asset:C.MODERN_FERRY,root:'modernFerryMesh',locals:['control'],margin:23};
const kinds=[{...wooden,era:ERA_IDS.PRIMITIVE,index:0},{...wooden,era:ERA_IDS.CLASSICAL,index:1},
    {...motor,era:ERA_IDS.INDUSTRIAL,index:2},{...motor,era:ERA_IDS.MODERN,index:3},{...motor,era:ERA_IDS.SILICON,index:4}];
const matrix=mesh=>new Matrix4().fromArray(mesh.instanceMatrix.array);
const delta=(a,b)=>Math.max(...a.elements.map((x,i)=>Math.abs(x-b.elements[i])));
const parts=(layer,kind)=>layer._convoyPartModels[kind.asset].meshes;
const relative=(root,part)=>root.clone().invert().multiply(matrix(part));
function drawPair(prefs,hi,lo,input) {
    prefs.civicFxQuality='high';hi.sync(input);
    prefs.civicFxQuality='low';lo.sync(input);
}
function sameWholeTransform(h,l,kind) {
    assert.deepEqual(matrix(h[kind.root]).elements,matrix(l[kind.root]).elements,'old hull contact transform');
    for(const [slot,mesh] of Object.entries(parts(h,kind)))
        assert.deepEqual(matrix(mesh).elements,matrix(parts(l,kind)[slot]).elements,'old '+slot+' transform');
}
function signature(clip,wooden) {
    // Normalize each *visible* motion channel and ignore absolute duration and axis mirror.
    return Array.from({length:wooden?6:4},(_,j)=>{
        const out=Array.from({length:25},(_,k)=>{
            const p=(k+1)/26,i=clip.keys.findIndex(n=>n[0]>=p),a=clip.keys[i-1],b=clip.keys[i];
            const u=(p-a[0])/(b[0]-a[0]),w=u*u*(3-2*u);
            return a[j+1]+(b[j+1]-a[j+1])*w;
        });
        const max=Math.max(...out.map(Math.abs)),sign=Math.sign(out.find(x=>Math.abs(x)>.0001)??1);
        return max>0?out.map(x=>Math.round(x/max*sign*100)).join(','):'zero';
    }).join('/');
}
test('civilian ferries actually load, sail around land, berth and credit cargo; each model shows twenty new distinct motion tracks',t=>{
    const prefs=prefsFor(t), evidence={};
    for(const kind of kinds) {
        const reached=new Map(), voyages=[];
        for(const [ri,route] of ROUTES.entries()) {
            const f=openRoute(kind.era,route), hi=new WebglSandboxConvoysLayer(), lo=new WebglSandboxConvoysLayer();
            const row={ label:route.label, sail:0, protected:0, boarding:0, unloading:0, oldStrokes:0, ids:new Set(), headings:new Set() };
            try {
                const c=launchMedicine(f);
                assert.equal(c.originDockSiteId,f.from.id);
                assert.equal(c.destDockSiteId,f.to.id);
                assert.equal(c.eraIndex,kind.index);
                const frame={convoys:[c],accumulatorSec:STEP/2,equipmentCrews:f.sim.equipmentCrews};
                const input={battlefieldSim:frame,sampleSurfaceElev:()=>.65,enabled:true,renderDt:STEP};
                let receipt=null, sawCompleteLoading=false;
                for(let k=0;k<5400&&!receipt;k++) {
                    f.step();
                    receipt=f.sim.settlementShipmentHistory[OWNER]?.find(order=>order.convoyId===c.id);
                    if(!receipt)assert.equal(f.stock(EAST).medicine,0,'shipping promise does not count as received stock');
                    if(k%2!==ri%2 || !f.sim.convoys.includes(c))continue;
                    frame.simTimeSec=f.sim.simTimeSec;frame.stepCount=f.sim.stepCount;input.elapsedSec=frame.simTimeSec;
                    drawPair(prefs,hi,lo,input);
                    const h=parts(hi,kind),q=parts(lo,kind),a=matrix(hi[kind.root]),b=matrix(lo[kind.root]);
                    if(kind.slot==='wood') {
                        assert.ok(h.control?.count && h.leftControl?.count && h.rightControl?.count);
                        assert.equal(h.leftControl.geometry.userData.vehiclePart.channel,'leftStroke');
                        assert.equal(h.rightControl.geometry.userData.vehiclePart.channel,'rightStroke');
                        if(c.status==='enroute' && delta(relative(b,q.leftControl),relative(b,q.rightControl))>.04)row.oldStrokes++;
                    } else {
                        assert.ok(h.control?.count && h.access?.count);
                        assert.equal(h.leftControl,undefined);assert.equal(h.rightControl,undefined);
                        assert.equal(h.access.geometry.userData.vehiclePart.channel,'access');
                    }
                    const goal=c.waypoints.at(-1),distance=Math.hypot((goal[0]-c.x)*W,(goal[1]-c.y)*D)*M;
                    const phase=c.cargoHandling?.phase, cargoContact=!!phase&&phase!=='complete';
                    const observedSpeed=movementSpeedMetres(c.vx,c.vy);
                    if(c.status==='loading')row.boarding++;
                    if(c.status==='unloading')row.unloading++;
                    if(c.status!=='enroute'||observedSpeed<=.15||distance<=kind.margin||cargoContact||(c.gateProgress??0)>0||(c.prevGateProgress??0)>0) {
                        sameWholeTransform(hi,lo,kind);row.protected++;continue;
                    }
                    row.sail++;
                    if(phase==='complete')sawCompleteLoading=true;
                    row.headings.add(Math.round(c.yaw*20));
                    if(kind.slot==='modern')assert.ok(delta(relative(a,h.access),relative(b,q.access))<2e-5,'unoccupied bridge door stays shut underway');
                    if(delta(a,b)<1e-5)continue;
                    const track=hi._civicFerryTracks?.[kind.slot]?.[0];
                    assert.ok(track?.clip&&frame.simTimeSec-track.since<track.clip.span,'only a genuinely displayed clip counts');
                    assert.ok(observedSpeed>.15,'no parked hull motion is counted');
                    const id=track.clip.id;
                    row.ids.add(id);
                    const proof=reached.get(id)??{cue:track.reason,visible:new Set(),shape:signature(track.clip,kind.slot==='wood')};
                    for(const key of kind.locals)if(delta(relative(a,h[key]),relative(b,q[key]))>.0008)proof.visible.add(key);
                    reached.set(id,proof);
                }
                assert.ok(sawCompleteLoading,'closed loading receipt must not suppress the true passage');
                assert.ok(row.protected>25&&row.boarding>15&&row.unloading>15);
                if(kind.slot==='wood')assert.ok(row.oldStrokes>25,'unaccented two-oar base cycle still draws');
                assert.ok(row.sail>100);
                if(route.rocks.length)assert.ok(row.headings.size>6,'land is physically navigated around');
                assert.equal(receipt?.status,'delivered');
                assert.deepEqual(receipt.deliveredCargo,{medicine:5});
                assert.equal(f.stock(WEST).medicine,13);assert.equal(f.stock(EAST).medicine,5);
                for(let n=0;n<12;n++)f.step();
                assert.equal(f.sim.settlementShipmentHistory[OWNER].filter(order=>order.convoyId===c.id).length,1);
            } finally {hi.dispose();lo.dispose();f.dispose();}
            voyages.push({label:row.label,seen:[...row.ids],contact:row.protected,oldStrokes:row.oldStrokes,headingSamples:row.headings.size});
        }
        const ambient=[...reached.values()].filter(p=>p.cue.startsWith('ambient:')).length;
        t.diagnostic(JSON.stringify({era:kind.era,visible:reached.size,ambient,routes:voyages.map(v=>[v.label,v.seen.length,v.contact])}));
        assert.ok(reached.size>=20,kind.era+': '+[...reached.keys()].join(','));
        for(const [id,p] of reached)assert.equal(p.visible.size,kind.locals.length,id+' has real relative control geometry');
        assert.equal(new Set([...reached.values()].map(p=>p.shape)).size,reached.size,'no mirrored, retimed or renamed copies');
        evidence[kind.era]={voyages,ambient,actions:Object.fromEntries([...reached].map(([id,p])=>[id,{cue:p.cue,visible:[...p.visible]}]))};
    }
    if(process.env.ACTION_CIVIC_FERRY_EVIDENCE)writeFileSync(process.env.ACTION_CIVIC_FERRY_EVIDENCE,JSON.stringify(evidence,null,2));
});

test('the real passenger route keeps boarding and disembarkation on both ramp geometries; the separate modern access hinge retains its binding',t=>{
    const prefs=prefsFor(t);
    for(const kind of [kinds[0],kinds[3]]) {
        const f=openRoute(kind.era,ROUTES[0]),hi=new WebglSandboxConvoysLayer(),lo=new WebglSandboxConvoysLayer();
        try {
            const route=findDockToIslandSeaRoute(f.state,OWNER,.410,.5,.650,.5);
            assert.ok(route.ok,route.error);
            const unit=f.sim.spawnUnit({role:ROLES.PIONEER,eraIndex:kind.slot==='wood'?0:3,factionId:OWNER,x:.410,y:.50,exactPosition:true});
            const job=launchTroopFerry(f.sim,f.state,{factionId:OWNER,originDock:f.from,destDock:f.to,unitIndices:[unit],
                seaWaypoints:route.seaWaypoints,landingShorePt:route.landingShorePt});
            assert.ok(job.ok,job.error);
            const c=job.ferry;
            const frame={convoys:[c],accumulatorSec:STEP/2,equipmentCrews:f.sim.equipmentCrews};
            const input={battlefieldSim:frame,sampleSurfaceElev:()=>.65,enabled:true,renderDt:STEP};
            let boarded=false,landed=false,rampIn=0,rampOut=0,doorVerified=false;
            for(let n=0;n<5000&&!landed;n++) {
                f.step();
                boarded||=f.sim.embarkedFerryId[unit]===c.id;
                landed=boarded&&f.sim.embarkedFerryId[unit]===-1&&f.sim.x[unit]>.55;
                if(n%2!==0&&!landed)continue;
                frame.simTimeSec=f.sim.simTimeSec;frame.stepCount=f.sim.stepCount;input.elapsedSec=frame.simTimeSec;
                drawPair(prefs,hi,lo,input);
                sameWholeTransform(hi,lo,kind);
                const transfer=c.passengerTransfer, ramp=transfer?.ramp;
                if(ramp?.deployment>.1) {
                    assert.equal(hi.passengerRampMesh.count,1);
                    assert.deepEqual(matrix(hi.passengerRampMesh).elements,matrix(lo.passengerRampMesh).elements);
                    if(transfer.boarding)rampIn++;else rampOut++;
                }
                // Deliberate binding probe on a detached render row: this uncrewed passenger
                // fixture never opens the separate bridge door on its own. Do not count it as an action.
                if(kind.slot==='modern' && !doorVerified && transfer?.boarding && ramp?.deployment>.6) {
                    const none=relative(matrix(lo[kind.root]),parts(lo,kind).access);
                    const docked={...c,crewKey:'verify-old-access-pose'};
                    const crewPose=new Map([[docked.crewKey,{prevAccessOpen:.70,accessOpen:.70}]]);
                    const controls={...input,battlefieldSim:{...frame,convoys:[docked],equipmentCrews:crewPose}};
                    drawPair(prefs,hi,lo,controls);
                    sameWholeTransform(hi,lo,kind);
                    const hinged=relative(matrix(hi[kind.root]),parts(hi,kind).access);
                    assert.ok(delta(none,hinged)>.15,'the actual modern cabin hinge still follows the existing equipment door gain');
                    assert.deepEqual(matrix(hi.passengerRampMesh).elements,matrix(lo.passengerRampMesh).elements);
                    doorVerified=true;
                }
            }
            assert.ok(boarded&&landed&&rampIn>0&&rampOut>0);
            if(kind.slot==='modern')assert.ok(doorVerified);
        } finally {hi.dispose();lo.dispose();f.dispose();}
    }
});

test('a captured civilian ferry Worker frame can animate and remains stable on paused time and reduced motion',t=>{
    const prefs=prefsFor(t),kind=kinds[0],f=openRoute(kind.era,ROUTES[0]),c=launchMedicine(f);
    const hi=new WebglSandboxConvoysLayer(),lo=new WebglSandboxConvoysLayer(),replica=new BattlefieldSimulation({capacity:f.sim.capacity});
    t.after(()=>{hi.dispose();lo.dispose();f.dispose();});
    const input={battlefieldSim:replica,sampleSurfaceElev:()=>.65,enabled:true,renderDt:STEP,isPaused:false};
    let didPause=false;
    for(let k=0;k<350;k++) {
        f.step();
        if(k%2!==0||c.status!=='enroute')continue;
        const {frame}=captureBattlefieldPresentation(f.sim,{includeFootpath:false});
        hydrateBattlefieldSnapshot(replica,frame);
        const actor=replica.convoys.find(r=>r.id===c.id);
        assert.equal(actor.originDockSiteId,c.originDockSiteId);
        assert.equal(actor.destDockSiteId,c.destDockSiteId);
        assert.equal(actor.cargoHandling?.phase,'complete');
        input.elapsedSec=replica.simTimeSec;
        drawPair(prefs,hi,lo,input);
        if(delta(matrix(hi[kind.root]),matrix(lo[kind.root]))<=1e-5)continue;
        input.isPaused=true;
        drawPair(prefs,hi,lo,input);
        const held=matrix(hi[kind.root]);
        prefs.civicFxQuality='high';hi.sync({...input,elapsedSec:input.elapsedSec+180});
        assert.deepEqual(matrix(hi[kind.root]).elements,held.elements);
        prefs.civicFxQuality='low';hi.sync(input);
        sameWholeTransform(hi,lo,kind);
        didPause=true;
        break;
    }
    assert.ok(didPause);
});
