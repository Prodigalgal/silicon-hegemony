import test from 'node:test';
import { Matrix4, Raycaster, Vector3 } from 'three';
import { ArtAssetRegistry, CONVOY_ASSET_IDS as ASSET, TACTICAL_UNIT_ASSET_IDS as FORMATION } from '../../src/assets/index.js';
import { evaluateVoxelLimbTransform, LIMB_IDS as L } from '../../src/assets/rigAssetCatalog.js';
import { DRAFT_HORSE, evaluateDraftHarness } from '../../src/assets/rig/draftHorse.js';
import { cartDriver, harnessDetails } from '../../src/assets/vehicles/draftHarness.js';
import { driverGrips, driverPose } from '../../src/assets/animation/cartBoarding.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { stepEquipmentCrews } from '@silicon-hegemony/core/game/battlefield/simulation/equipmentCrew.js';
import { waitForTransportCrew } from '@silicon-hegemony/core/game/battlefield/logistics/transportCrew.js';
import { captureBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { applyBattlefieldPresentation, sampleBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldPresentationReplica.js';

import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { BATTLEFIELD_ROLES, BATTLEFIELD_STEP_DT as STEP } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';
import { queueTransportVehicleBuild } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '@silicon-hegemony/core/game/battlefield/logistics/settlementSupplyOrders.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { createSettlement, indexSettlements } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { getBaseMapRaster, SOVEREIGNTY_SEA_SLOT } from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { disposeBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W,SANDTABLE_WORLD_H as D } from '@silicon-hegemony/core/game/physicalScale.js';

const OWNER='faction_1', WEST='wood_west', EAST='wood_east';
const routes=[
    {label:'low straight lane',start:[.484,.499],end:[.526,.501],rows:[]},
    {label:'long lane past a northern dwelling',start:[.473,.501],end:[.545,.499],rows:[[.509,.5009]]},
    {label:'slanted road past two dwellings',start:[.480,.519],end:[.546,.480],rows:[[.507,.503],[.520,.496]]},
];
function openRoute(era, route, crewed = false) {
    const raw=createInitialGameState([{name:'Sapling',isHuman:true},{name:'Observer',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'CART-FREIGHT-01',archetype:'coastal_rim',
        regionCount:24,frontierFounding:true,pixelSandbox:true,startingEra:era,
    });
    const left=route.start[0]<route.end[0], joint=(route.start[0]+route.end[0])/2;
    const land=[[WEST,route.start,left?.27:joint,left?joint:.76,EAST],[EAST,route.end,left?joint:.27,left?.76:joint,WEST]].map(
        ([id,[planeX,planeY],l,r,neighbor])=>({id,name:id,planeX,planeY,terrain:'PLAINS',neighbors:[neighbor],seaNeighbors:[],
            polygon:[[l,.27],[r,.27],[r,.73],[l,.73]]}));
    raw.campaignMap={...raw.campaignMap,tilesById:null,tileIds:[],territoriesById:undefined,
        regionIds:land.map(r=>r.id),regionsById:Object.fromEntries(land.map(r=>[r.id,r]))};
    raw.territories=Object.fromEntries(land.map(r=>[r.id,{id:r.id,name:r.name,terrain:r.terrain,neighbors:r.neighbors,
        seaNeighbors:[],owner:OWNER,economy:100,population:48000,resources:{food:100,minerals:100,fuel:100,rareEarths:0}}]));
    const state=new RealtimeSimulationEngine().initializeState(raw), dispose=()=>disposeBattlefieldSimulation(state.battlefieldSessionId);
    try {
        state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        state.factions[OWNER].money=1400;
        state.factions[OWNER].industryResearchIds=[era===ERA_IDS.PRIMITIVE?'prim_bow_chariot':'clas_post_roads'];
        state.totalWarSandbox.settlements=indexSettlements(land.map(({id})=>createSettlement({
            id:'settlement:'+id,territoryId:id,factionId:OWNER,storage:{medicine:id===WEST?25:0,food:460,wood:160,stone:55,metal:20},
        })));
        const raster=getBaseMapRaster(state.campaignMap);
        raster.mountainMask?.fill(0);raster.mountainDist?.fill(255);
        const field=state.sovereigntyField,grid=decodeOwnerGrid(field),slot=getSlotForFaction(field,OWNER);
        for(let i=0;i<grid.length;i++)grid[i]=(raster.regionGrid[i]===0||raster.regionGrid[i]===1)?slot:SOVEREIGNTY_SEA_SLOT;
        commitOwnerGridEdits(state,grid,new Set(Array.from({length:150},(_,i)=>i)));
        state.worldSites.byId=Object.fromEntries(land.map(({id,planeX,planeY})=>{
            const key='cart:city:'+id;
            return [key,{id:key,kind:SITE.CITY,isMainCity:true,planeX,planeY,name:id,ownerFactionId:OWNER,
                regionId:id,level:1,population:48000,status:'operational',hp:600,maxHp:600}];
        }));
        for(const [i,[planeX,planeY]] of route.rows.entries()){
            const id='cart:dwelling:'+i,regionId=(planeX<joint)===left?WEST:EAST;
            state.worldSites.byId[id]={id,kind:SITE.RESIDENTIAL_BLOCK,planeX,planeY,name:id,ownerFactionId:OWNER,
                regionId,level:1,status:'operational',hp:200,maxHp:200};
        }
        const pool='cart:yard';
        state.worldSites.byId[pool]={id:pool,kind:SITE.MOTOR_POOL,planeX:route.start[0]-.004,planeY:route.start[1]+.007,
            name:pool,ownerFactionId:OWNER,regionId:WEST,level:1,status:'operational',hp:300,maxHp:300};
        state.worldSites.revision++;
        const sim=new BattlefieldSimulation({capacity:32,seed:376});
        sim._lastAutoLogisticsSec=100_000;sim._lastSocietyConvertSec=100_000;
        sim._civilianBirthAccumByFaction=Object.fromEntries(Object.keys(state.factions).map(x=>[x,-100_000]));
        for(const [x,y] of [[route.start[0]-.0046,route.start[1]+.0084],[route.start[0]-.002,route.start[1]+.002],
            [route.end[0]+.003,route.end[1]-.004],[route.end[0]+.003,route.end[1]+.003]]) {
            assert.ok(sim.spawnUnit({role:BATTLEFIELD_ROLES.CIVILIAN,factionId:OWNER,eraIndex:era===ERA_IDS.PRIMITIVE?0:1,
                x,y,exactPosition:true,campaignMap:state.campaignMap})>=0);
        }
        sim._rebuildSpatialHash();sim._syncSiteSpatialCache(state);
        const build=queueTransportVehicleBuild(sim,state,OWNER,'road',{immediate:true,chargeCost:crewed});
        assert.ok(build.ok,build.error);
        const res=dispatchSettlementSupplyOrder(sim,state,OWNER,{
            originTerritory:WEST,targetTerritory:EAST,transportMode:'road',resource:'medicine',amount:5,keepReserve:false,
        });
        assert.ok(res.ok,res.error);
        return {state,sim,c:res.convoy,dispose,step() {
            state.simulationTimeMs=Math.round((sim.simTimeSec+STEP)*1000);sim._fixedStep(STEP,state);
        }, stock:id=>state.totalWarSandbox.settlements.byId['settlement:'+id].storage.medicine};
    }catch(e){dispose();throw e;}
}

function roadSurface(route,flat=false) {
    if(flat)return ()=>.46;
    const ux=(route.end[0]-route.start[0])*W,uz=(route.end[1]-route.start[1])*D,span=Math.hypot(ux,uz);
    return (x,y)=>{
        const u=(x-route.start[0])*W,v=(y-route.start[1])*D;
        const along=(u*ux+v*uz)/span, across=(u*uz-v*ux)/span;
        const ridge=Math.exp(-(((along-span*.38)/.63)**2)), trough=Math.exp(-(((along-span*.62)/.79)**2));
        const tilt=Math.exp(-(((along-span*.77)/.72)**2));
        return .46+.12*ridge-.087*trough+.098*Math.max(-1,Math.min(1,across))*tilt;
    };
}

function preferences(t) {
    const old=Object.getOwnPropertyDescriptor(globalThis,'document'), prefs={civicFxQuality:'high'};
    Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{dataset:prefs}}});
    t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
    return prefs;
}
const vec = (attr, index=0) => Array.from(attr.array.subarray(index*attr.itemSize,(index+1)*attr.itemSize));
const mat = mesh => new Matrix4().fromArray(mesh.instanceMatrix.array);
const capturedParts=['cartMesh','cartTrimMesh','cartAccentMesh','cartHorseLegsAMesh','cartHorseLegsBMesh','cartBoxesMesh'];
function localVertex(g,i) {
    return ['position','aLimbPivot','aLimbMeta','aLimbJoint'].map(name=>vec(g.getAttribute(name),i));
}
function geometryPoints(g) {
    const result={head:[],tail:[],wheel:[],gate:[]};
    for(let i=0;i<g.getAttribute('position').count;i++){
        const part=g.getAttribute('aLimbMeta').getX(i), z=g.getAttribute('position').getZ(i);
        if(part===L.HORSE_HEAD&&z>1.20&&result.head.length<12)result.head.push(localVertex(g,i));
        if(part===L.HORSE_TAIL&&result.tail.length<12)result.tail.push(localVertex(g,i));
        if(part===L.ROAD_WHEEL&&result.wheel.length<3)result.wheel.push(localVertex(g,i));
        if(part===L.ACCESS_X&&result.gate.length<3)result.gate.push(localVertex(g,i));
    }
    for(const [slot,list] of Object.entries(result))assert.ok(list.length,slot+' is an actual bound sub-mesh');
    return result;
}
function attribute(mesh, name) {return vec(mesh.geometry.getAttribute(name));}
function point([p,pivot,meta,joint], layer) {
    const g=layer.cartTrimMesh, draftAccent=attribute(g,'aDraftAccent');
    return new Vector3(...evaluateVoxelLimbTransform(p,pivot,meta,attribute(g,'aAnimState'),layer._limbTimeUniform.value,
        {joint,rig:attribute(g,'aRigState'),draftAccent,instanceScales:new Vector3().setFromMatrixScale(mat(g)).toArray()}));
}
function draw(prefs, high, low, input) {
    prefs.civicFxQuality='high';assert.equal(high.sync(input),1);
    prefs.civicFxQuality='low';assert.equal(low.sync(input),1);
}
function sameOldPose(h,l) {
    for(const name of capturedParts) {
        assert.equal(h[name].count,l[name].count);
        assert.deepEqual(mat(h[name]).elements,mat(l[name]).elements,name+' keeps its real root transform');
    }
    for(const [name,attr] of [['cartTrimMesh','aAnimState'],['cartTrimMesh','aRigState'],
        ['cartHorseLegsAMesh','aRigState'],['cartHorseLegsAMesh','aRigControls'],['cartHorseLegsAMesh','aDraftContact'],
        ['cartHorseLegsAMesh','aDraftSole'],['cartHorseLegsBMesh','aRigState'],['cartHorseLegsBMesh','aRigControls'],
        ['cartHorseLegsBMesh','aDraftContact'],['cartHorseLegsBMesh','aDraftSole']]) {
        assert.deepEqual(attribute(h[name],attr),attribute(l[name],attr),name+' retains '+attr);
    }
}
function signature(clip) {
    // Discard duration, absolute amplitude and axis mirror before comparing the entire trace.
    return [1,2,3,4].map(j=>{
        const samples=Array.from({length:31},(_,k)=>{
            const p=(k+1)/32,i=clip.knots.findIndex(k=>k[0]>=p),from=clip.knots[i-1],to=clip.knots[i];
            const u=(p-from[0])/(to[0]-from[0]),w=u*u*(3-2*u);
            return from[j]+(to[j]-from[j])*w;
        });
        const peak=Math.max(...samples.map(Math.abs)),sign=Math.sign(samples.find(x=>Math.abs(x)>.0001)??1);
        return peak?samples.map(x=>Math.round(x*100/peak*sign)).join(','):'0';
    }).join('/');
}
function protectedCart(c) {
    const measured=((c.x-c.prevX)*W*Math.sin(c.yaw)+(c.y-c.prevY)*D*Math.cos(c.yaw))/(m*STEP);
    return c.status!=='enroute'||c.payloadDelivered||c.gateProgress>0||c.prevGateProgress>0||
        c.cargoHandling?.phase!=='complete'||!Number.isFinite(measured)||measured<.12;
}

test('three real civilian medicine routes per era preserve handoff and recorded stock; at least twenty non-alias poses move visible head and tail',t=>{
    const prefs=preferences(t);
    for(const [epoch,era] of [ERA_IDS.PRIMITIVE,ERA_IDS.CLASSICAL].entries()){
        const reached=new Map(), traces=[];
        for(const [routeIndex,route] of routes.entries()){
            const f=openRoute(era,route), h=new WebglSandboxConvoysLayer(), l=new WebglSandboxConvoysLayer();
            const {c,sim}=f, samples=geometryPoints(h.cartTrimMesh.geometry), used=new Set();
            const surface=roadSurface(route,routeIndex===0), phaseFrames={}, contactPhases=new Set();
            let receipt,lastProtectedFrame=0,picked=false;
            try{
                assert.equal(c.eraIndex,epoch);
                assert.equal(c.mode,'road');
                assert.equal(c.purpose,'transfer');
                assert.equal(c.shipment.targetFactionId,c.factionId);
                assert.equal(f.stock(WEST),20);assert.equal(f.stock(EAST),0);
                const frame={convoys:[c],accumulatorSec:STEP/2,equipmentCrews:sim.equipmentCrews};
                const input={battlefieldSim:frame,sampleSurfaceElev:surface,enabled:true,renderDt:STEP};
                for(let k=0;k<5500&&!receipt;k++){
                    f.step();
                    receipt=sim.settlementShipmentHistory[OWNER]?.find(e=>e.convoyId===c.id);
                    if(!receipt)assert.equal(f.stock(EAST),0);
                    if(k%2!==routeIndex%2||!sim.convoys.includes(c))continue;
                    frame.simTimeSec=sim.simTimeSec;frame.stepCount=sim.stepCount;
                    input.elapsedSec=sim.simTimeSec;
                    draw(prefs,h,l,input);
                    phaseFrames[c.status]=(phaseFrames[c.status]??0)+1;
                    sameOldPose(h,l);
                    const raw=attribute(h.cartTrimMesh,'aDraftAccent');
                    assert.deepEqual(attribute(l.cartTrimMesh,'aDraftAccent'),[0,0,0,0]);
                    if(protectedCart(c)){
                        lastProtectedFrame++;
                        if(c.cargoHandling?.phase)contactPhases.add(c.cargoHandling.phase);
                        assert.deepEqual(raw,[0,0,0,0],'handoff, parked, gate and shell contact keep the old perspective');
                        continue;
                    }
                    if(Math.max(...raw.map(Math.abs))<.01)continue;
                    const hShift=Math.max(...samples.head.map(v=>point(v,h).distanceTo(point(v,l)))),
                        tShift=Math.max(...samples.tail.map(v=>point(v,h).distanceTo(point(v,l))));
                    for(const slot of ['wheel','gate'])
                        for(const vertex of samples[slot])assert.ok(point(vertex,h).distanceTo(point(vertex,l))<1e-8,slot+' of actual trim never shifts');
                    if(Math.max(hShift,tShift)<.012)continue;
                    const track=h._woodenCartTracks[0];
                    assert.ok(track?.clip&&track.cue);
                    used.add(track.clip.id);
                    const row=reached.get(track.clip.id)??{head:0,tail:0,proof:signature(track.clip),cue:track.cue};
                    row.head=Math.max(row.head,hShift);row.tail=Math.max(row.tail,tShift);
                    reached.set(track.clip.id,row);
                    if(!picked){
                        const position=new Vector3(0,0,-.2).applyMatrix4(mat(h.cartTrimMesh));
                        const ray=new Raycaster(position.add(new Vector3(0,3,0)),new Vector3(0,-1,0));
                        const a=ray.intersectObject(h.cartTrimMesh), b=ray.intersectObject(l.cartTrimMesh);
                        assert.ok(a.length&&b.length,'cart bed remains selectable via its actual instance');
                        assert.equal(a[0].instanceId,b[0].instanceId);
                        picked=true;
                    }
                }
                assert.equal(receipt?.status,'delivered');
                assert.equal(receipt.deliveredCargo.medicine,5);
                assert.equal(f.stock(EAST),5);
                assert.ok(picked&&lastProtectedFrame>100&&phaseFrames.enroute>350&&phaseFrames.loading>60&&phaseFrames.unloading>60);
                assert.ok(['lift','carryCargo','place'].every(p=>contactPhases.has(p)));
                assert.ok(used.size>=14,[...used].join(','));
                traces.push({label:route.label,protected:lastProtectedFrame,visible:used.size,phaseFrames});
            }finally{
                h.dispose();l.dispose();f.dispose();
            }
        }
        t.diagnostic(JSON.stringify({era,distinct:reached.size,ambient:[...reached.values()].filter(p=>p.cue.startsWith('ambient:')).length,
            traces,visible:[...reached.keys()]}));
        assert.ok(reached.size>=20,[...reached.keys()].join(','));
        for(const [id,p] of reached){
            assert.ok(p.head>.012,id+' changes an actual head vertex');
            assert.ok(p.tail>.008,id+' changes a separately articulated tail vertex');
        }
        assert.equal(new Set([...reached.values()].map(p=>p.proof)).size,reached.size,'no amplitude, speed, mirror or renamed copies');
    }
});

test('both exact rein endpoints follow the cheek and real driver hands without moving the driver grips',()=>{
    const handParts=cartDriver(),tack=harnessDetails(), accent=[.11,.17,-.07,.20];
    for(const side of [-1,1]){
        const hand=handParts.find(p=>p.z===DRAFT_HORSE.reinStart&&Math.sign(p.x)===side);
        const cheek=tack.find(p=>p.z===DRAFT_HORSE.reinEnd&&Math.sign(p.x)===side);
        const straps=handParts.filter(p=>p.limb===hand.limb&&p.joint?.[3]===-2);
        for(const time of [0,.39,1.42])for(const speed of [.18,.73,1])for(const driver of [0,3]){
            const anim=[time*5,speed,driver];
            const head=[cheek.x,cheek.y,cheek.z],handPoint=[hand.x,hand.y,hand.z];
            const pos=(p,part,variation)=>new Vector3(...evaluateDraftHarness(p,part.pivot,part.joint,part.limb,anim,time,variation));
            assert.ok(pos(head,cheek,accent).distanceTo(pos(head,straps.at(-1),accent))<1e-7);
            assert.ok(pos(head,cheek,accent).distanceTo(pos(head,cheek))>.025);
            assert.ok(pos(handPoint,straps[0],accent).distanceTo(pos(handPoint,straps[0]))<1e-7);
            if(driver===0){
                assert.ok(pos(handPoint,hand,accent).distanceTo(pos(handPoint,straps[0],accent))<1e-7);
            }else{
                const seat=driverPose(.9,1,1,0,0,anim[0],speed);
                const grip=new Vector3();
                driverGrips(grip,null,null,seat,side>0?1:0);
                assert.ok(grip.distanceTo(pos(handPoint,straps[0],accent).multiplyScalar(.9))<1e-7);
            }
        }
    }
});


test('cart hot bindings accept just gaze and gesture without widening old model or convoy fields',async t=>{
    const assets=new ArtAssetRegistry();
    t.after(()=>assets.dispose());
    const update=(asset,fields)=>assets.applyManifestPatch({unitPresentation:{[asset]:fields}},{loadExternalModels:false});
    await update(ASSET.WOODEN_CART,{animation:{gesture:0}});
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gesture,0);
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,1);
    await update(ASSET.WOODEN_CART,{animation:{gaze:0,gesture:.66}});
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,0);
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gesture,.66);
    const revision=assets.revision;
    for(const fields of [
        {animation:{gaze:1,gesture:0},model:{}},{animation:{gaze:1,gesture:0},rig:{}},
        {animation:{gaze:1},slots:{}},{clips:{}},{mounts:{}},{finish:{}},
        {animation:{gaze:1,headTurn:2}},{animation:{gaze:1,clips:{}}},{animation:{gesture:-1}},
        {animation:{gesture:'0'}},{animation:0},{animation:[]},[0],
    ])await assert.rejects(update(ASSET.WOODEN_CART,fields));
    await assert.rejects(update(ASSET.SUPPORT_TRUCK,{animation:{gaze:0}}),/Unknown unit asset/);
    assert.equal(assets.revision,revision,'mixed patches fail as a whole without touching existing settings');
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,0);
    await update(FORMATION.AIRCRAFT,{animation:{aileron:0}});
    assert.equal(assets.manifest.unitPresentation[FORMATION.AIRCRAFT].animation.aileron,0);
    await update(ASSET.WOODEN_CART,{animation:null});
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,1);
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gesture,1);
});

test('stale movement, non-civic cargo, open gate, boarding and preferences do not leak the previous cart accent',async t=>{
    const prefs=preferences(t), assets=new ArtAssetRegistry(), h=new WebglSandboxConvoysLayer({assetRegistry:assets}),
        l=new WebglSandboxConvoysLayer({assetRegistry:assets}), f=openRoute(ERA_IDS.PRIMITIVE,routes[0]);
    const {c,sim}=f, frame={convoys:[c],equipmentCrews:sim.equipmentCrews,accumulatorSec:STEP/2};
    t.after(()=>{h.dispose();l.dispose();assets.dispose();f.dispose();});
    const input={battlefieldSim:frame,enabled:true,sampleSurfaceElev:roadSurface(routes[0],true)};
    const values=()=>attribute(h.cartTrimMesh,'aDraftAccent');
    for(let i=0;i<1800;i++){
        f.step();frame.simTimeSec=sim.simTimeSec;frame.stepCount=sim.stepCount;input.elapsedSec=sim.simTimeSec;
        draw(prefs,h,l,input);
        const [p,y,r,tail]=values();
        if(Math.hypot(p,y,r)>.045&&Math.abs(tail)>.055)break;
    }
    const mark=values();
    assert.ok(Math.hypot(...mark.slice(0,3))>.045&&Math.abs(mark[3])>.055,'a genuine observed moving pose');
    input.isPaused=true;
    draw(prefs,h,l,input);const frozen=values();
    input.elapsedSec+=39;input.renderDt=.002;
    draw(prefs,h,l,input);assert.deepEqual(values(),frozen);
    prefs.reducedMotion='true'; draw(prefs,h,l,input);assert.deepEqual(values(),[0,0,0,0]);sameOldPose(h,l);
    prefs.reducedMotion='false';draw(prefs,h,l,input);assert.deepEqual(values(),frozen);
    const bind=animation=>assets.applyManifestPatch({unitPresentation:{[ASSET.WOODEN_CART]:{animation}}},{loadExternalModels:false});
    await bind({gaze:0});
    draw(prefs,h,l,input);
    assert.deepEqual(values().slice(0,3),[0,0,0]);assert.equal(values()[3],frozen[3]);
    await bind({gaze:0,gesture:0});draw(prefs,h,l,input);assert.deepEqual(values(),[0,0,0,0]);sameOldPose(h,l);
    await bind({gaze:1,gesture:0});draw(prefs,h,l,input);
    assert.deepEqual(values().slice(0,3),frozen.slice(0,3));assert.equal(values()[3],0);sameOldPose(h,l);
    await bind({gaze:1,gesture:1});draw(prefs,h,l,input);assert.deepEqual(values(),frozen);
    const geometry=h.cartTrimMesh.geometry;
    const shader={uniforms:{},vertexShader:'#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>'};
    h.cartTrimMesh.material.onBeforeCompile(shader,{});
    assert.ok(h.cartTrimMesh.material.defines.VOXEL_DRAFT_ACCENTS);
    assert.equal(h.cartHorseLegsAMesh.material.defines.VOXEL_DRAFT_ACCENTS,undefined);
    assert.match(shader.vertexShader,/attribute vec4 aDraftAccent;[\s\S]*rotateDraftCheek/);
    assert.match(shader.vertexShader,/rx \+= aDraftAccent.w/);
    assert.equal(h.cartTrimMesh.geometry,geometry);
    const attr=geometry.getAttribute('aDraftAccent'), replacement=assets.acquireGeometryBundle(ASSET.WOODEN_CART);
    try {
        const replaceModel=()=>assert.ok(assets.registerRuntimeBundleOverride(ASSET.WOODEN_CART,replacement,{schema:'horse_cart'}));
        replaceModel();draw(prefs,h,l,input);
        assert.notEqual(h.cartTrimMesh.geometry,geometry,'the old geometry really was replaced');
        assert.ok(h.cartTrimMesh.geometry.userData.draftTransportDetailRig);
        assert.equal(h.cartTrimMesh.geometry.getAttribute('aDraftAccent'),attr);
        assert.deepEqual(values(),frozen);
        delete replacement.secondary.userData.draftTransportDetailRig;
        replaceModel();draw(prefs,h,l,input);
        assert.deepEqual(values(),[0,0,0,0],'an unqualified replacement rig retains its old visuals');
        replacement.secondary.userData.draftTransportDetailRig=true;
        replaceModel();draw(prefs,h,l,input);
        assert.deepEqual(values(),frozen);
    }finally{for(const part of Object.values(replacement))part?.dispose?.();}
    input.isPaused=false;
    const ramp={vehicle:[c.x,c.y],support:'cart',scale:getSurfaceConvoyBodyScale(c),accessYaw:c.yaw,
        shore:[c.x-Math.sin(c.yaw)*3*m/W,c.y-Math.cos(c.yaw)*3*m/D],deployment:.2,width:1.1*m};
    const negatives=[
        {...c,prevX:c.x,prevY:c.y,moveSpeedRatio:1},
        {...c,shipment:{...c.shipment,cargo:{ammunition:5}}},
        {...c,shipment:{...c.shipment,targetFactionId:'different'}},
        {...c,prevGateProgress:.3}, {...c, cargoHandling:{phase:'place'}}, {...c,passengerTransfer:{ramp}},
        {...c,crewKey:'fixture:waiting'}, {...c,id:c.id+93},
    ];
    frame.equipmentCrews=new Map([['fixture:waiting',{members:[{phase:'mounting',progress:.7,prevProgress:.65}]}]]);
    for(const vehicle of negatives){
        frame.convoys=[vehicle];draw(prefs,h,l,input);assert.deepEqual(values(),[0,0,0,0]);sameOldPose(h,l);
        if(vehicle.passengerTransfer){
            assert.equal(h.passengerRampMesh.count,1);
            assert.deepEqual(mat(h.passengerRampMesh).elements,mat(l.passengerRampMesh).elements);
        }
    }
});

test('a real staffed shipment keeps its articulated operator hands on both reins while the cart accents',t=>{
    preferences(t);
    for(const [eraIndex,era] of [ERA_IDS.PRIMITIVE,ERA_IDS.CLASSICAL].entries()){
        const f=openRoute(era,routes[0],true),{c,sim,state}=f, traffic=new WebglSandboxConvoysLayer(), units=new WebglVoxelUnitsLayer();
        const crew=sim.equipmentCrews.get(c.crewKey);
        assert.ok(crew?.cartScale);
        const anchors=cartDriver().filter(p=>p.joint?.[3]===-2);
        const hands=[new Vector3(),new Vector3()];
        const input={battlefieldSim:sim,enabled:true,sampleSurfaceElev:roadSurface(routes[0],true),detailScale:3,renderDt:STEP};
        let mounting=0,boarded=false,drawn=0,active=0,grip=0,receipt;
        try{
            // Stage an actual previously-boarded operator using the stock crew solver, as in cartDriver.test.
            // The default test yard has a legacy collider at its entry; do not rewrite that navigation.
            for(let i=0;i<400&&!boarded;i++){
                sim.simTimeSec+=STEP; ++sim.stepCount;
                stepEquipmentCrews(sim,state,STEP);
                const member=crew.members[0];
                if(member?.phase==='mounting'){
                    mounting++;
                    traffic.sync(input);
                    assert.deepEqual(attribute(traffic.cartTrimMesh,'aDraftAccent'),[0,0,0,0]);
                }
                boarded=!waitForTransportCrew(sim,state,c);
            }
            assert.ok(boarded&&mounting>=50);
            const operator=crew.members[0];
            assert.equal(operator.phase,'seated');
            assert.equal(sim.embarkedFerryId[operator.index],crew.cabinId);
            const replica=new BattlefieldSimulation({capacity:sim.capacity,seed:sim.seed});
            replica.isLocalWorkerReplica=true;
            input.battlefieldSim=replica;
            const bucket=units.ensureUnitEraBucket(sim.role[operator.index],eraIndex);
            for(let k=0;k<5500&&!receipt;k++){
                f.step();
                receipt=sim.settlementShipmentHistory[OWNER]?.find(e=>e.convoyId===c.id);
                if(k%5!==0||c.status!=='enroute')continue;
                const {frame}=captureBattlefieldPresentation(sim,{includeFootpath:false});
                const clock=sim.simTimeSec*1000;
                applyBattlefieldPresentation(replica,frame,{sentAt:clock,receivedAt:clock,game:state});
                sampleBattlefieldPresentation(replica,clock+50,false);
                const observed=replica.convoys.find(row=>row.id===c.id);
                assert.ok(observed&&observed!==c);
                assert.equal(observed.prevX,c.prevX,'authoritative convoy step is not replaced by wall-clock interpolation');
                assert.equal(observed.draftFatigue,c.draftFatigue);
                input.elapsedSec=replica.simTimeSec;
                traffic.sync(input);
                const draft=attribute(traffic.cartTrimMesh,'aDraftAccent');
                const anim=attribute(traffic.cartTrimMesh,'aAnimState');
                if(Math.max(...draft.map(Math.abs))<.025)continue;
                active++;
                assert.equal(anim[2],3,'new driver stays seated; the built-in driver remains hidden');
                if(drawn>=50)continue;
                drawn++;
                units.sync(input);
                const slot=bucket.unitUids.findIndex(uid=>uid===operator.uid);
                assert.ok(slot>=0&&sampleHandPositions(bucket,slot,sim.simTimeSec,...hands));
                const chassis=mat(traffic.cartMesh);
                for(const [i,side] of [-1,1].entries()){
                    const strap=anchors.find(part=>Math.sign(part.x)===side);
                    const local=evaluateDraftHarness([side*.114,.591,DRAFT_HORSE.reinStart],
                        strap.pivot,strap.joint,strap.limb,anim,sim.simTimeSec,draft);
                    grip=Math.max(grip,hands[i].distanceTo(new Vector3(...local).applyMatrix4(chassis))/m);
                }
            }
            assert.equal(receipt?.status,'delivered');
            assert.equal(receipt.deliveredCargo.medicine,5);
            assert.equal(f.stock(EAST),5);
            assert.ok(active>65&&drawn>=25&&grip<.03,'old driver hand error envelope remains 3 cm: '+grip);
            t.diagnostic(JSON.stringify({era,mounting,active,drawn,maxGripErrorMetres:grip}));
        }finally{
            traffic.dispose();units.dispose();f.dispose();
        }
    }
});
