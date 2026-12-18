import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Matrix4, Mesh, Raycaster, Vector3 } from 'three';
import { ArtAssetRegistry, CONVOY_ASSET_IDS as ASSET, TACTICAL_UNIT_ASSET_IDS as FORMATION } from '../../src/assets/index.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { civicRailDetailLocal } from '../../src/map-webgl3d/convoys/civicRailDetailRig.js';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, BATTLEFIELD_STEP_DT as STEP } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';
import { queueTransportVehicleBuild } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '@silicon-hegemony/core/game/battlefield/logistics/settlementSupplyOrders.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { getVehicleFuelCapacity } from '@silicon-hegemony/core/game/battlefield/logistics/unitFieldSupplies.js';
import { advanceRailCorridorConstruction } from '@silicon-hegemony/core/game/battlefield/society/societySiteJobs.js';
import { findContinuousLandPath, hasClearLandLine } from '@silicon-hegemony/core/game/battlefield/continuousPathfinding.js';
import { planDirectSandboxRailCorridor } from '@silicon-hegemony/core/game/battlefield/logistics/railCorridors.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { createSettlement, indexSettlements } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { getBaseMapRaster, SOVEREIGNTY_SEA_SLOT } from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as D } from '@silicon-hegemony/core/game/physicalScale.js';
import { captureBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { applyBattlefieldPresentation, sampleBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldPresentationReplica.js';

const OWNER='faction_1', WEST='sector_001', EAST='sector_002', MAIN_ORIGIN='rail_origin', MAIN_DESTINATION='rail_destination';
const ERAS=[ERA_IDS.INDUSTRIAL,ERA_IDS.MODERN,ERA_IDS.SILICON];
const MAIN={label:'long peaceful main line',start:[.119,.488],end:[.849,.490],rows:[]};
const CUES=[
    {label:'graded dry waypoints with long station leads',curve:true},
    {label:'linking dry offset bends',curve:true,
        shape:[[.19,0],[.31,.0027],[.35,.004],[.40,.0038],[.43,.0011],[.45,-.0017],[.48,-.0031],[.54,-.0038],
            [.61,-.0024],[.65,.0014],[.71,.0042],[.77,.002],[.81,0]]},
];
function openRoute(era, route) {
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Civic North',isHuman:true},{name:'Observer',isHuman:false}],{
        pixelSandbox:true,startingEra:era,frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    const sid=state.battlefieldSessionId,sim=getBattlefieldSimulation(sid);
    const dispose=()=>disposeBattlefieldSimulation(sid);
    try {
        state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        state.realtime.lastEconomyTickMs=600_000;
        sim._lastAutoLogisticsSec=600;sim._lastSocietyConvertSec=600;
        sim._civilianBirthAccumByFaction[OWNER]=-60;
        for(let k=0;k<sim.capacity;k++)if(sim.alive[k] && ([BATTLEFIELD_ROLES.WORKER,BATTLEFIELD_ROLES.CIVILIAN,BATTLEFIELD_ROLES.PIONEER].includes(sim.role[k])
           || getVehicleFuelCapacity(sim.role[k],sim.unitEra[k])))sim.killUnit(k,-1);
        const from=state.worldSites.byId['site:city:'+WEST],to=state.worldSites.byId['site:city:'+EAST];
        const stock=id=>state.totalWarSandbox.settlements.byId['settlement:'+id].storage;
        stock(WEST).medicine=25;stock(EAST).medicine=0;
        const points=[[from.planeX,from.planeY],[to.planeX,to.planeY]], corridorId='rail:scoped-civic-audit';
        assert.ok(from.ownerFactionId===OWNER&&to.ownerFactionId===OWNER);
        const path=findContinuousLandPath(state.campaignMap,...points[0],...points[1]);
        assert.ok(path.ok);
        const [a,z]=points,dx=z[0]-a[0],dy=z[1]-a[1],length=Math.hypot(dx,dy);
        let waypoints=points;
        if(route.curve){
            const shape=route.shape??[[.26,0],[.39,.0012],[.46,.0035],[.53,.0044],[.62,.0034],[.68,.0013],[.73,0]];
            for(const sign of [1,-1]){
                const trial=[a,...shape.map(([t,v])=>[a[0]+t*dx-sign*v*dy/length,a[1]+t*dy+sign*v*dx/length]),z];
                if(trial.slice(1).every((w,k)=>hasClearLandLine(state.campaignMap,...trial[k],...w,0))){
                    waypoints=trial;
                    break;
                }
            }
            assert.ok(waypoints.length>2,'legal curve within dry land with untouched station leads');
        }
        const corridor={id:corridorId,factionId:OWNER,fromSiteId:from.id,toSiteId:to.id,
            waypoints,status:'constructing',materialsRequired:4,builtProgress:0};
        sim.railCorridors.push(corridor);++sim.railCorridorVersion;
        const b=queueTransportVehicleBuild(sim,state,OWNER,'rail',{immediate:true,chargeCost:false});
        assert.ok(b.ok,b.error);
        const req={originTerritory:WEST,targetTerritory:EAST,transportMode:'rail',resource:'medicine',amount:5,keepReserve:false};
        assert.equal(dispatchSettlementSupplyOrder(sim,state,OWNER,req).ok,false);
        for(let i=0;i<4;i++)assert.ok(advanceRailCorridorConstruction(sim,corridor,1,OWNER).ok);
        assert.equal(corridor.status,'operational');
        const launched=dispatchSettlementSupplyOrder(sim,state,OWNER,req);
        assert.ok(launched.ok,launched.error);
        return {sim,c:launched.convoy,corridor,dispose,step:()=>{state=engine.advanceSimulation(state,50);},stock:id=>stock(id).medicine};
    }catch(e){dispose();throw e;}
}
function openMainLine(era, route) {
    const raw=createInitialGameState([{name:'Sapling',isHuman:true},{name:'Observer',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'CIVIC-RAIL-DISPLAY-01',archetype:'coastal_rim',
        regionCount:24,frontierFounding:true,pixelSandbox:true,startingEra:era,
    });
    const left=route.start[0]<route.end[0], joint=(route.start[0]+route.end[0])/2;
    const land=[[MAIN_ORIGIN,route.start,left?.075:joint,left?joint:.925,MAIN_DESTINATION],[MAIN_DESTINATION,route.end,left?joint:.075,left?.925:joint,MAIN_ORIGIN]].map(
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
        state.factions[OWNER].industryResearchIds=['ind_high_pressure_rail','mod_distributed_dispatch','sil_microgrid_mesh'];
        state.totalWarSandbox.settlements=indexSettlements(land.map(({id})=>createSettlement({
            id:'settlement:'+id,territoryId:id,factionId:OWNER,storage:{medicine:id===MAIN_ORIGIN?25:0,food:460,wood:160,stone:55,metal:20},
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
            const id='cart:dwelling:'+i,regionId=(planeX<joint)===left?MAIN_ORIGIN:MAIN_DESTINATION;
            state.worldSites.byId[id]={id,kind:SITE.RESIDENTIAL_BLOCK,planeX,planeY,name:id,ownerFactionId:OWNER,
                regionId,level:1,status:'operational',hp:200,maxHp:200};
        }
        state.worldSites.revision++;
        const sim=new BattlefieldSimulation({capacity:32,seed:376});
        sim._lastAutoLogisticsSec=100_000;sim._lastSocietyConvertSec=100_000;
        sim._civilianBirthAccumByFaction=Object.fromEntries(Object.keys(state.factions).map(x=>[x,-100_000]));
        for(const [x,y] of [[route.start[0]-.0046,route.start[1]+.0084],[route.start[0]-.002,route.start[1]+.002],
            [route.end[0]+.003,route.end[1]-.004],[route.end[0]+.003,route.end[1]+.003]]) {
            assert.ok(sim.spawnUnit({role:BATTLEFIELD_ROLES.CIVILIAN,factionId:OWNER,eraIndex:[ERA_IDS.INDUSTRIAL,ERA_IDS.MODERN,ERA_IDS.SILICON].indexOf(era)+2,
                x,y,exactPosition:true,campaignMap:state.campaignMap})>=0);
        }
        sim._rebuildSpatialHash();sim._syncSiteSpatialCache(state);
        const build=queueTransportVehicleBuild(sim,state,OWNER,'rail',{immediate:true,chargeCost:false});
        assert.ok(build.ok,build.error);
        const planned=planDirectSandboxRailCorridor(sim,state,OWNER,...route.end,{targetRegionId:MAIN_DESTINATION,materialBudget:60});
        assert.ok(planned.ok,planned.error);
        const corridor=planned.corridor;
        assert.ok(hasClearLandLine(state.campaignMap,...route.start,...route.end,0));
        corridor.waypoints=[route.start,route.end];
        const order={originTerritory:MAIN_ORIGIN,targetTerritory:MAIN_DESTINATION,transportMode:'rail',resource:'medicine',amount:5,keepReserve:false};
        const before=state.totalWarSandbox.settlements.byId['settlement:'+MAIN_ORIGIN].storage.medicine;
        assert.equal(dispatchSettlementSupplyOrder(sim,state,OWNER,order).ok,false,'uncommissioned line cannot dispatch freight');
        assert.equal(sim.convoys.length,0);
        assert.equal(state.totalWarSandbox.settlements.byId['settlement:'+MAIN_ORIGIN].storage.medicine,before);
        for(let i=0;i<corridor.materialsRequired;i++) assert.ok(advanceRailCorridorConstruction(sim,corridor,1,OWNER).ok);
        assert.equal(corridor.status,'operational');assert.equal(corridor.builtProgress,1);
        const res=dispatchSettlementSupplyOrder(sim,state,OWNER,order);
        assert.ok(res.ok,res.error);
        return {state,sim,c:res.convoy,corridor,dispose,step() {
            state.simulationTimeMs=Math.round((sim.simTimeSec+STEP)*1000);sim._fixedStep(STEP,state);
        }, stock:id=>state.totalWarSandbox.settlements.byId['settlement:'+id].storage.medicine};
    }catch(e){dispose();throw e;}
}

function ridgeSurface(waypoints) {
    const a=waypoints[0],z=waypoints.at(-1),lx=(z[0]-a[0])*W,lz=(z[1]-a[1])*D,len=Math.hypot(lx,lz);
    return (x,y)=>{
        const along=((x-a[0])*W*lx+(y-a[1])*D*lz)/len;
        return .52+.16*Math.exp(-(((along-len*.37)/1.7)**2))-.14*Math.exp(-(((along-len*.67)/1.38)**2))
            +.075*Math.exp(-(((along-len*.80)/1.12)**2));
    };
}
function preferences(t) {
    const old=Object.getOwnPropertyDescriptor(globalThis,'document'), prefs={civicFxQuality:'high'};
    Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{dataset:prefs}}});
    t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
    return prefs;
}
const mat=(mesh,i=0)=>new Matrix4().fromArray(mesh.instanceMatrix.array,i*16);
const delta=(a,b)=>Math.max(...a.elements.map((v,i)=>Math.abs(v-b.elements[i])));
const parts=(layer,id=ASSET.LOCOMOTIVE)=>layer._convoyPartModels[id].meshes;
const originalMeshes=['trainMesh','trainTrimMesh','trainAccentMesh','wagonMesh','wagonTrimMesh','trainSteamMesh'];
function originalsEqual(h,l) {
    for(const name of originalMeshes){
        assert.equal(h[name].count,l[name].count);
        if(h[name].count)assert.deepEqual(mat(h[name]).elements,mat(l[name]).elements,name+' uses the old matrix');
    }
    for(const id of [ASSET.LOCOMOTIVE,ASSET.CARGO_WAGON]){
        for(const kind of ['articulated','access']){
            const a=parts(h,id)[kind], b=parts(l,id)[kind];
            assert.equal(a.count,b.count);
            if(a.count)assert.deepEqual(mat(a).elements,mat(b).elements);
            if(kind==='articulated'&&a.count){
                assert.equal(a.userData.wheels.getX(0),b.userData.wheels.getX(0));
                assert.equal(a.userData.wheels.getY(0),b.userData.wheels.getY(0));
            }
        }
    }
}
function draw(prefs,h,l,input){
    prefs.civicFxQuality='high';assert.equal(h.sync(input),1);
    prefs.civicFxQuality='low';assert.equal(l.sync(input),1);
}
function shape(clip) {
    return [1,2,3,4,5].map(axis=>{
        const samples=Array.from({length:33},(_,k)=>{
            const p=(k+1)/34,j=clip.beats.findIndex(row=>row[0]>=p),a=clip.beats[j-1],b=clip.beats[j];
            const v=(p-a[0])/(b[0]-a[0]),s=v*v*(3-2*v);
            return a[axis]+(b[axis]-a[axis])*s;
        });
        const max=Math.max(...samples.map(Math.abs)),sign=Math.sign(samples.find(v=>Math.abs(v)>.0001)??1);
        return max?samples.map(v=>Math.round(v/max*sign*100)).join(','):'0';
    }).join('/');
}
const zero=[0,0,0,0,0], origins=[
    {name:'link', points:[[.168,.068,.03],[-.168,.071,.06]], views:[[2,0,0],[-2,0,0]]},
    {name:'buffer', points:[[.076,.128,-.346],[-.074,.122,-.348]], views:[[0,1,-2],[0,1,-2]]},
    {name:'visor', points:[[0,.378,.318],[.050,.370,.342]], views:[[0,1,2],[1,1,2]]},
    {name:'shade', points:[[.165,.338,-.19],[-.165,.305,-.20]], views:[[2,1,0],[-2,1,0]]},
];
function visibilityEvidence(layer,wanted){
    const root=mat(layer.trainMesh), oldParts=[layer.trainMesh,layer.trainTrimMesh,layer.trainAccentMesh,
        ...Object.values(parts(layer))];
    for(const {name,points,views} of origins){
        if(wanted.has(name))continue;
        const detail=layer._civicRailRig.meshes[name], probe=new Mesh(detail.geometry,detail.material);
        probe.matrixAutoUpdate=false;probe.matrix.copy(mat(detail));probe.updateMatrixWorld(true);
        for(const [i,p]of points.entries()){
            const at=new Vector3(...p).applyMatrix4(probe.matrix);
            const origin=at.clone().add(new Vector3(...views[i]).transformDirection(root).multiplyScalar(2));
            const ray=new Raycaster(origin,at.sub(origin).normalize());
            const first=ray.intersectObjects([...oldParts,probe])[0];
            if(first?.object===probe){wanted.add(name);break;}
        }
    }
}
function visibleChange(h, actor, row, envelope) {
    const inverse=mat(h.trainMesh).invert();
    const wheel=parts(h).articulated.userData.wheels.getX(0);
    for(const [slot,mesh]of Object.entries(h._civicRailRig.meshes)){
        assert.equal(mesh.count,1);
        const now=inverse.clone().multiply(mat(mesh));
        const smooth=civicRailDetailLocal(new Matrix4(),slot,zero,wheel);
        const p=mesh.geometry.getAttribute('position');
        let best=0;
        for(let i=0;i<p.count;i+=3){
            const rest=new Vector3().fromBufferAttribute(p,i), active=rest.clone().applyMatrix4(now);
            assert.ok(envelope.containsPoint(active),slot+' remains within the old shell envelope, '+active.toArray());
            best=Math.max(best,active.distanceTo(rest.applyMatrix4(smooth)));
        }
        row[slot]=Math.max(row[slot]??0,best);
    }
    if(actor.status!=='enroute')assert.fail('only the moving commercial leg can add articulation');
}

test('rail details are individually visible on nine actual civilian train runs without changing wheels, door, old pick or receipt',t=>{
    const prefs=preferences(t);
    for(const [eraIndex,era]of ERAS.entries()){
        const reached=new Map(), traces=[], visible=new Set();
        const cases=[...CUES, MAIN];
        for(const [i,route]of cases.entries()){
            const main=route===MAIN, f=main?openMainLine(era,MAIN):openRoute(era,route);
            const {c,sim,corridor}=f,h=new WebglSandboxConvoysLayer(),l=new WebglSandboxConvoysLayer();
            const destination=main?MAIN_DESTINATION:EAST, origin=main?MAIN_ORIGIN:WEST;
            const input={battlefieldSim:sim,enabled:true,sampleSurfaceElev:main?()=>.52:ridgeSurface(corridor.waypoints),renderDt:STEP};
            const accepted=new Set(), envelope=new Box3();
            for(const mesh of [h.trainMesh,h.trainTrimMesh,h.trainAccentMesh,...Object.values(parts(h))]){
                mesh.geometry.computeBoundingBox();envelope.union(mesh.geometry.boundingBox);
            }
            envelope.expandByScalar(.00003);
            let received,frames=0,protectedCount=0,gateSamples=0,steerFrames=0,picked=false;
            try{
                assert.equal(c.eraIndex,eraIndex+2);
                assert.equal(c.corridorId,corridor.id);
                assert.equal(f.stock(origin),20);
                assert.equal(f.stock(destination),0);
                for(let k=0;k<3250&&!received;k++){
                    f.step();
                    const history=sim.settlementShipmentHistory[OWNER]?.filter(e=>e.convoyId===c.id)??[];
                    if(history.length){received=history[0];assert.equal(history.length,1);}
                    else assert.equal(f.stock(destination),0);
                    if(k%2!==i%2 || !sim.convoys.includes(c))continue;
                    frames++;sim.accumulatorSec=STEP/2;input.elapsedSec=sim.simTimeSec;
                    draw(prefs,h,l,input);originalsEqual(h,l);
                    assert.equal(l._civicRailRig,undefined,'Low never creates the optional rig');
                    assert.ok(h.renderedRailTrackSegments>0);
                    if(c.status==='unloading'&&c.gateProgress>.35){
                        const wagon=mat(h.wagonMesh),door=parts(h,ASSET.CARGO_WAGON).access;
                        if(delta(wagon,mat(door))>.01)gateSamples++;
                        const hinge=new Vector3(...door.geometry.userData.vehiclePart.pivot);
                        assert.ok(hinge.clone().applyMatrix4(wagon).distanceTo(hinge.clone().applyMatrix4(mat(door)))/m<.0004);
                    }
                    if(c.status!=='enroute'||(c.gateProgress??0)>0||(c.prevGateProgress??0)>0||c.payloadDelivered||c.railTravel===c.prevRailTravel){
                        protectedCount++;
                        assert.ok(!h._civicRailRig||Object.values(h._civicRailRig.meshes).every(mesh=>!mesh.visible));
                        continue;
                    }
                    if(Math.abs(Math.sin(c.yaw-c.prevYaw))>.001)steerFrames++;
                    const track=h._civicRailTracks[0];
                    if(!track?.clip||!h._civicRailRig?.meshes.link.visible||!track.raw.some(n=>Math.abs(n)>.1))continue;
                    const row={}, id=track.clip.id;
                    visibleChange(h,c,row,envelope);
                    if(Object.values(row).filter(v=>v>.0085).length<2)continue;
                    accepted.add(id);
                    const record=reached.get(id)??{cue:track.cue,shape:shape(track.clip),parts:{}};
                    for(const [k,v]of Object.entries(row))record.parts[k]=Math.max(record.parts[k]??0,v);
                    reached.set(id,record);
                    if(visible.size<4)visibilityEvidence(h,visible);
                    if(!picked){
                        const at=new Vector3(0,.13,.10).applyMatrix4(mat(h.trainMesh));
                        const ray=new Raycaster(at.clone().add(new Vector3(0,4,0)),new Vector3(0,-1,0));
                        const extras=Object.values(h._civicRailRig.meshes);
                        assert.equal(ray.intersectObjects(extras).length,0);
                        assert.equal(ray.intersectObject(h.trainMesh)[0]?.instanceId,0);
                        picked=true;
                    }
                }
                assert.equal(received?.status,'delivered');
                assert.equal(received.deliveredCargo.medicine,5);
                assert.equal(f.stock(destination),5);
                assert.ok(picked&&gateSamples>50&&protectedCount>140&&frames>300);
                if(!main)assert.ok(steerFrames>30,'the real legal curve must update heading');
                traces.push({case:route.label,shown:accepted.size,protectedCount,gateSamples,steerFrames,frames});
            }finally{h.dispose();l.dispose();f.dispose();}
        }
        t.diagnostic(JSON.stringify({era,tracks:reached.size,ambient:[...reached.values()].filter(p=>p.cue.startsWith('ambient:')).length,
            visible:[...visible],traces,ids:[...reached.keys()]}));
        assert.equal(visible.size,4,'every authored part has an unobstructed view on actual moving models');
        assert.ok(reached.size>=20,[...reached.keys()].join(','));
        assert.equal(new Set([...reached.values()].map(p=>p.shape)).size,reached.size,'amplitude, time, and mirror aliases are not actions');
    }
});

test('rail motion obeys captured Worker time, independently zeros both artistic channels, and rejects protected or unsupported models',async t=>{
    const prefs=preferences(t), assets=new ArtAssetRegistry(), h=new WebglSandboxConvoysLayer({assetRegistry:assets}),
        l=new WebglSandboxConvoysLayer({assetRegistry:assets}), f=openMainLine(ERA_IDS.INDUSTRIAL,MAIN);
    const {sim,c,state}=f, replica=new BattlefieldSimulation({capacity:sim.capacity,seed:sim.seed});
    replica.isLocalWorkerReplica=true;
    t.after(()=>{h.dispose();l.dispose();assets.dispose();f.dispose();});
    const input={battlefieldSim:replica,enabled:true,sampleSurfaceElev:()=>.52,renderDt:STEP};
    for(let k=0;k<1400;k++){
        f.step();if(k%2===1)continue;
        const {frame}=captureBattlefieldPresentation(sim,{includeFootpath:false}), clock=sim.simTimeSec*1000;
        applyBattlefieldPresentation(replica,frame,{sentAt:clock,receivedAt:clock,game:state});
        sampleBattlefieldPresentation(replica,clock+50,false);
        input.elapsedSec=replica.simTimeSec;
        draw(prefs,h,l,input);
        if(h._civicRailRig?.meshes.link.visible&&h._civicRailTracks[0].raw.every(v=>Math.abs(v)>.13))break;
    }
    const meshes=h._civicRailRig.meshes;
    const partsNow=()=>Object.fromEntries(Object.entries(meshes).map(([kind,mesh])=>[kind,mesh.visible?mat(mesh).elements:null]));
    assert.ok(h._civicRailTracks[0].raw.every(v=>Math.abs(v)>.13));
    assert.equal(replica.convoys[0].prevRailTravel,c.prevRailTravel);
    assert.equal(replica.convoys[0].prevX,c.prevX);
    input.isPaused=true;draw(prefs,h,l,input);
    const frozen=partsNow();
    input.elapsedSec+=99;input.renderDt=.002;draw(prefs,h,l,input);
    assert.deepEqual(partsNow(),frozen);
    prefs.reducedMotion='true';draw(prefs,h,l,input);
    assert.deepEqual(partsNow(),{link:null,buffer:null,visor:null,shade:null});originalsEqual(h,l);
    prefs.reducedMotion='false';draw(prefs,h,l,input);assert.deepEqual(partsNow(),frozen);
    const bind=(id,fields)=>assets.applyManifestPatch({unitPresentation:{[id]:fields}},{loadExternalModels:false});
    await bind(ASSET.LOCOMOTIVE,{animation:{gaze:0}});
    draw(prefs,h,l,input);assert.deepEqual(partsNow(),{...frozen,visor:null,shade:null});originalsEqual(h,l);
    await bind(ASSET.LOCOMOTIVE,{animation:{gaze:1,gesture:0}});
    draw(prefs,h,l,input);assert.deepEqual(partsNow(),{...frozen,link:null,buffer:null});originalsEqual(h,l);
    await bind(ASSET.LOCOMOTIVE,{animation:{gaze:0,gesture:0}});
    draw(prefs,h,l,input);assert.deepEqual(partsNow(),{link:null,buffer:null,visor:null,shade:null});originalsEqual(h,l);
    await bind(ASSET.WOODEN_CART,{animation:{gaze:0}});
    await bind(FORMATION.AIRCRAFT,{animation:{aileron:0}});
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,0);
    assert.equal(assets.manifest.unitPresentation[FORMATION.AIRCRAFT].animation.aileron,0);
    const revision=assets.revision;
    for(const fields of [{animation:{gesture:1,bank:0}},{finish:{},animation:{gaze:1}},{model:{}},{skeleton:{}},{slots:{}},{clips:{}},
        {animation:{gaze:-1}},{animation:{gaze:'0'}},{animation:0},{animation:[]},[]])await assert.rejects(bind(ASSET.LOCOMOTIVE,fields));
    await assert.rejects(bind(ASSET.CARGO_WAGON,{animation:{gaze:0}}),/Unknown unit asset/);
    assert.equal(assets.revision,revision);
    await bind(ASSET.LOCOMOTIVE,{animation:null});
    assert.equal(assets.getUnitAnimation(ASSET.LOCOMOTIVE).gaze,1);
    assert.equal(assets.getUnitAnimation(ASSET.LOCOMOTIVE).gesture,1);
    assert.equal(assets.getUnitAnimation(ASSET.WOODEN_CART).gaze,0);
    draw(prefs,h,l,input);assert.deepEqual(partsNow(),frozen);
    const replacement=assets.acquireGeometryBundle(ASSET.LOCOMOTIVE);
    try{
        const geometry=h.trainMesh.geometry;
        assert.ok(assets.registerRuntimeBundleOverride(ASSET.LOCOMOTIVE,replacement,{schema:'vehicle_tri'}));
        draw(prefs,h,l,input);
        assert.notEqual(h.trainMesh.geometry,geometry);assert.deepEqual(partsNow(),frozen);
        delete replacement.primary.userData.civicRailDetailRig;
        assert.ok(assets.registerRuntimeBundleOverride(ASSET.LOCOMOTIVE,replacement,{schema:'vehicle_tri'}));
        draw(prefs,h,l,input);
        assert.deepEqual(partsNow(),{link:null,buffer:null,visor:null,shade:null});originalsEqual(h,l);
        replacement.primary.userData.civicRailDetailRig=true;
        assert.ok(assets.registerRuntimeBundleOverride(ASSET.LOCOMOTIVE,replacement,{schema:'vehicle_tri'}));
        draw(prefs,h,l,input);assert.deepEqual(partsNow(),frozen);
    }finally{for(const part of Object.values(replacement))part?.dispose?.();}
    input.isPaused=false;
    const observed=replica.convoys[0];
    replica.equipmentCrews.set('legacy-cab',{accessOpen:.45,prevAccessOpen:.30});
    for(const variant of [
        {...observed,prevRailTravel:observed.railTravel},
        {...observed,prevGateProgress:.2},
        {...observed,crewKey:'legacy-cab'},
        {...observed,cargoHandling:{phase:'place'}},
        {...observed,shipment:{...observed.shipment,cargo:{ammunition:5}}},
        {...observed,shipment:{...observed.shipment,targetFactionId:'different'}},
        {...observed,corridorId:'unknown'},
        {...observed,hubDestinationSiteId:'wrong station'},
        {...observed,shipment:{...observed.shipment,originSiteId:'wrong station'}},
        {...observed,eraIndex:1},
    ]){
        replica.convoys=[variant];draw(prefs,h,l,input);
        assert.deepEqual(partsNow(),{link:null,buffer:null,visor:null,shade:null});originalsEqual(h,l);
    }
    replica.convoys=[observed];replica.railCorridors=replica.railCorridors.map(line=>({...line,status:'constructing'}));
    ++replica.railCorridorVersion;draw(prefs,h,l,input);
    assert.deepEqual(partsNow(),{link:null,buffer:null,visor:null,shade:null});originalsEqual(h,l);
});
