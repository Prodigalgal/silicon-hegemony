import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { metresToWorld } from '../../physicalScale.js';
import { civicFacilityAvailability } from '../../civicFacilityAvailability.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { getRoadConvoyClearance } from '../battlefieldVehicleBounds.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { medicalRoute, medicalRouteRevision } from '../simulation/medicalRoutes.js';
import { getMedicalWound, medicalRecoveryMode } from '../simulation/medicalWounds.js';
import { isVisitHidden } from '../society/residentialVisits.js';
import { offsetInPlane, planeDistanceMetres } from '../navigation/planarCourse.js';
import { routeHeading } from '../navigation/routeGeometry.js';
import { resolveRoadDeparture, stepRoadConvoyRoute, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { beginRoadPassengerTransfer, getRoadPassengerRamp, releasePassengerTransfer, stepPassengerTransfer } from './passengerRampTransfer.js';
import { getSettlementCargoEndpoint, spendSettlementCargo } from './settlementCargo.js';
import { roadSpeedScale } from './roadTroopProfiles.js';

import { cityService, classify, getCivicRoadShuttles, installCivicRoadShuttleService } from './civicShuttleState.js';
export { getCivicRoadShuttles, civicShuttleReceipts } from './civicShuttleState.js';

const PURPOSE='civic_resident_shuttle';
const ACTIVE_LIMIT=14, HISTORY_LIMIT=64;
const POS=(sim,i)=>[sim.x[i],sim.y[i]];
const valid=(sim,c,i,uid)=>sim.alive[i]&&sim.unitUid[i]===uid&&sim.factionIdx[i]===c.factionIdx;
const stop=c=>{c.vx=c.vy=c.moveSpeedRatio=0;};
const openYard=(state,id,fid)=>{
    const site=state.worldSites?.byId?.[id];
    return site?.kind==='motor_pool' && site.ownerFactionId===fid && state.territories?.[site.regionId]?.owner===fid
        && civicFacilityAvailability(site,{requireHp:true})==='operational' ? site : null;
};

function roadPath(state,a,b,eraIndex) {
    const path=medicalRoute(state,a,b,getRoadConvoyClearance({mode:'road',eraIndex}),getSiteNavigation(state,true));
    return path&&path.metres>1 && validateRoadWaypointsOnDryLand(state.campaignMap,path.waypoints) ? path : null;
}

function clearRamp(state,c) {
    const ramp=getRoadPassengerRamp(state,c);
    if(!ramp)return null;
    const index=getSiteNavigation(state), padding=metresToWorld(.4);
    return !firstSiteAlongRoute(index,...ramp.shore,...ramp.shore,padding)
        && !firstSiteAlongRoute(index,...ramp.deck,...ramp.shore,padding)?ramp:null;
}

export function getCivicShuttleRoute(state,from,to,eraIndex) {
    const roughHeading=routeHeading(from.planeX,from.planeY,to.planeX,to.planeY);
    const candidates=(site,goal,yaw)=>{
        const origin=[site.planeX,site.planeY];
        const centre=resolveRoadDeparture(state,site,goal,eraIndex,false);
        return [centre,...[13,20,29].flatMap(distance=>[0,.88,-.88,1.8,-1.8,Math.PI]
            .map(turn=>offsetInPlane(origin,yaw+turn,distance)))];
    };
    const home=candidates(from,[to.planeX,to.planeY],roughHeading)
        .filter(([x,y])=>clearRamp(state,{x,y,yaw:roughHeading,mode:'road',eraIndex}));
    const end=candidates(to,[from.planeX,from.planeY],roughHeading+Math.PI)
        .filter(([x,y])=>clearRamp(state,{x,y,yaw:roughHeading,mode:'road',eraIndex}));
    for(const start of home.slice(0,4))for(const destination of end.slice(0,6)){
        const path=roadPath(state,start,destination,eraIndex);
        if(!path||path.metres>420)continue;
        const yaw=routeHeading(...start,...path.waypoints[1]);
        const endYaw=routeHeading(...path.waypoints.at(-2),...destination);
        if(!clearRamp(state,{x:destination[0],y:destination[1],yaw:endYaw,mode:'road',eraIndex}))continue;
        const ramp=clearRamp(state,{x:start[0],y:start[1],yaw,mode:'road',eraIndex});
        if(ramp)return {home:start,destination,yaw,ramp};
    }
    return null;
}

function chooseParking(state,c,nearby) {
    const start=[c.x,c.y];
    for (const distance of [7,12,17]) for(const turn of [0,.64,-.64,1.15,-1.15]) {
        const destination=offsetInPlane(start,c.yaw+turn,distance);
        const key=destination.map(n=>n.toFixed(6)).join(':');
        if(nearby.tried.includes(key))continue;
        const path=roadPath(state,start,destination,c.eraIndex);
        if(!path || path.metres>28)continue;
        const yaw=routeHeading(...path.waypoints.at(-2),...destination);
        if(clearRamp(state,{...c,x:destination[0],y:destination[1],yaw}))return {path,key};
    }
    return null;
}

function followSeats(sim,c) {
    for(const item of c.people) {
        if(!valid(sim,c,item.index,item.uid)||sim.embarkedFerryId[item.index]!==c.id)continue;
        sim.prevX[item.index]=sim.x[item.index];sim.prevY[item.index]=sim.y[item.index];
        sim.x[item.index]=c.x;sim.y[item.index]=c.y;
    }
}
function setPath(c,path) {c.waypoints=path.waypoints;c.waypointIdx=1;[c.targetX,c.targetY]=path.waypoints.at(-1);}
function phase(sim,c,newPhase) {
    if(c.shuttlePhase===newPhase)return;
    c.shuttlePhase=newPhase;c.shuttleSince=sim.simTimeSec;sim.summaryRevision++;
}
function finish(sim,c) {
    releasePassengerTransfer(sim,c);
    for(const item of c.people)if(valid(sim,c,item.index,item.uid)&&sim.embarkedFerryId[item.index]===c.id)sim.embarkedFerryId[item.index]=-1;
    const service=cityService(sim);
    service.active=service.active.filter(row=>row!==c);
    service.history.push({id:c.id,requestId:c.requestId,factionId:c.factionId,originId:c.originId,destinationId:c.destinationId,
        phase:c.dispatched?'completed':'service_cancelled',count:c.finalRoster?.length??0,kind:classify(c),paid:c.fuelPaid?1:0,
        at:sim.simTimeSec,withAssistant:Boolean(c.withAssistant),arrivedAsPlanned:Boolean(c.arrivedAsPlanned)});
    if(service.history.length>HISTORY_LIMIT)service.history.splice(0,service.history.length-HISTORY_LIMIT);
    sim.summaryRevision++;
}

function parkAndUnload(sim,state,c,arrived=false) {
    stop(c);
    if(!c.carriedUnitIndices.length){finish(sim,c);return;}
    const ramp=clearRamp(state,c);
    if(ramp){
        releasePassengerTransfer(sim,c);
        c.arrivedAsPlanned=arrived;
        c.finalRoster=[...c.carriedUnitIndices];
        beginRoadPassengerTransfer(sim,state,c,ramp,c.carriedUnitIndices,false);
        phase(sim,c,'unloading');
        return;
    }
    const revision=medicalRouteRevision(state);
    if(c.offloadSearch?.revision!==revision)c.offloadSearch={revision,tried:[],retryAt:0};
    const search=c.offloadSearch;
    phase(sim,c,'hold_exit');
    if(!c.dispatched||search.tried.length>=3||sim.simTimeSec<search.retryAt)return;
    const next=chooseParking(state,c,search);
    if(!next){search.retryAt=Number.MAX_SAFE_INTEGER;return;}
    search.tried.push(next.key);search.retryAt=sim.simTimeSec+5;
    setPath(c,next.path);c.status='enroute';
    phase(sim,c,'seeking_exit');
}

function residentOptions(sim,c) {
    const people=[];
    for(let i=0;i<(sim.capacity??0);i++){
        if(!sim.alive[i]||sim.factionIdx[i]!==c.factionIdx||sim.role[i]!==ROLE.CIVILIAN
            ||sim.embarkedFerryId[i]>=0||sim.passengerTransfersByUnit.has(i)||sim.taskState[i]!==0
            ||isVisitHidden(sim.residentialVisits?.get(i)))continue;
        const w=getMedicalWound(sim,i),mode=medicalRecoveryMode(w);
        if(w?.inHospital||w?.responder!=null||w?.requested||w?.carriedBy!=null||(w?.bleedPerSec??0)>0
            ||mode==='assisted'||(w&&!w.rehabilitated))continue;
        const metres=planeDistanceMetres(POS(sim,i),[c.x,c.y]);
        if(metres<=38)people.push({index:i,uid:sim.unitUid[i],metres,assisted:mode==='mobility_aid'});
    }
    return people.sort((a,b)=>a.metres-b.metres||a.uid-b.uid);
}

export function requestCivicRoadShuttle(sim,state,factionId,{originId,destinationId,requestId,withAssistant=false}={}) {
    const reject=error=>({ok:false,error});
    if(!state.pixelSandboxEnabled||!state.factions?.[factionId]?.isHuman)return reject('只能为己方安排民用接驳。');
    if(!requestId||typeof requestId!=='string'||requestId.length>96)return reject('接驳请求缺少有效编号。');
    let service=cityService(sim);
    if(!service){sim.societyStats??={};service=sim.societyStats._civicShuttleService={active:[],history:[]};}
    const prior=[...service.active,...service.history].find(c=>c.factionId===factionId&&c.requestId===requestId);
    if(prior)return prior.originId===originId&&prior.destinationId===destinationId&&Boolean(prior.withAssistant)===Boolean(withAssistant)
        ?{ok:true,id:prior.id,deduplicated:true}:reject('同一接驳编号已用于另一条路线。');
    if(originId===destinationId || service.active.length>=ACTIVE_LIMIT || service.active.some(c=>c.originId===originId))
        return reject('出发车站已有接驳，或目的地无效。');
    const from=openYard(state,originId,factionId),to=openYard(state,destinationId,factionId);
    if(!from||!to||from.regionId===to.regionId)return reject('请选不同己方城镇的在役停车场。');
    const eraIndex=getFactionEraIndex(state.factions[factionId],3);
    const factionIdx=sim.factionIdxById.get(factionId);
    if(factionIdx==null)return reject('该势力没有本地居民。');
    const route=getCivicShuttleRoute(state,from,to,eraIndex);
    if(!route)return reject('两站之间找不到两端均有安全上下车点的接驳路线。');
    const {home,destination,yaw,ramp}=route;
    const c={id:sim.nextConvoyId,factionId,factionIdx,requestId,originId,destinationId,mode:'road',
        purpose:PURPOSE,eraIndex,x:home[0],y:home[1],prevX:home[0],prevY:home[1],originX:home[0],originY:home[1],
        yaw,vx:0,vy:0,speed:(eraIndex<2?3:6.2)/roadSpeedScale(eraIndex),
        status:'boarding',shuttlePhase:'boarding',shuttleSince:sim.simTimeSec,routeRevision:medicalRouteRevision(state),
        passengerCapacity:2,carriedUnitIndices:[],carriedUnitCount:0,people:[],desiredStop:destination};
    const options=residentOptions(sim,c);
    const assisted=options.find(row=>row.assisted), helper=options.find(row=>!row.assisted);
    c.people=withAssistant?(assisted&&helper?[assisted,helper]:[]):options.filter(row=>!row.assisted).slice(0,2);
    if(!c.people.length)return reject(withAssistant?'附近未找到一对可安全同行的居民。':'附近没有空闲居民。');
    beginRoadPassengerTransfer(sim,state,c,ramp,c.people.map(row=>row.index),true);
    if(c.passengerTransfer.passengers.length!==c.people.length) {
        releasePassengerTransfer(sim,c);
        return reject('居民不能安全抵达上车口。');
    }
    c.withAssistant=Boolean(withAssistant);
    sim.nextConvoyId++;
    service.active.push(c);
    sim.summaryRevision++;
    return {ok:true,id:c.id};
}

function restitchTransfer(sim,c) {
    for(const p of c.passengerTransfer?.passengers??[]){
        if(p.phase==='complete'||!valid(sim,c,p.index,p.uid))continue;
        if(!sim.passengerTransfersByUnit.has(p.index))sim.passengerTransfersByUnit.set(p.index,p);
    }
}

export function flushCivicRoadShuttleFuel(sim,state) {
    for(const c of [...getCivicRoadShuttles(sim)]){
        if(c.shuttlePhase!=='ready_departure')continue;
        const from=openYard(state,c.originId,c.factionId),to=openYard(state,c.destinationId,c.factionId);
        const path=from&&to&&roadPath(state,[c.x,c.y],c.desiredStop,c.eraIndex);
        if(!path){parkAndUnload(sim,state,c);continue;}
        if(c.eraIndex>=2&&!c.fuelPaid){
            const endpoint=getSettlementCargoEndpoint(state,from.regionId);
            if(!endpoint||!spendSettlementCargo(state,endpoint,{[R.FUEL]:1})){parkAndUnload(sim,state,c);continue;}
            c.fuelPaid=true;
        }
        c.dispatched=true;c.status='enroute';c.routeRevision=medicalRouteRevision(state);setPath(c,path);
        phase(sim,c,'driving');
    }
}

export function stepCivicRoadShuttles(sim,state,dt,deferStateWrites=false) {
    if(!state?.pixelSandboxEnabled||!(dt>0))return;
    for(const c of [...getCivicRoadShuttles(sim)]){
        const stage=c.shuttlePhase;
        restitchTransfer(sim,c);
        if(stage==='boarding'||stage==='unloading'){
            const done=stepPassengerTransfer(sim,c,dt,stage==='boarding'&&sim.simTimeSec-c.shuttleSince>45);
            if(!done)continue;
            releasePassengerTransfer(sim,c);
            if(stage==='unloading'){finish(sim,c);continue;}
            if(c.carriedUnitCount!==c.people.length){parkAndUnload(sim,state,c);continue;}
            phase(sim,c,'ready_departure');
        }else if(stage==='hold_exit')parkAndUnload(sim,state,c);
        else if(stage==='driving'||stage==='seeking_exit'){
            if(stage==='driving'&&!openYard(state,c.destinationId,c.factionId)){parkAndUnload(sim,state,c);continue;}
            const now=medicalRouteRevision(state);
            const revision=stage==='driving'?c.routeRevision:c.offloadSearch?.revision;
            if(now!==revision) {
                const path=stage==='driving'&&roadPath(state,[c.x,c.y],c.desiredStop,c.eraIndex);
                if(!path){parkAndUnload(sim,state,c);continue;}
                c.routeRevision=now;setPath(c,path);
            }
            if(stage==='seeking_exit'&&sim.simTimeSec-c.shuttleSince>18){parkAndUnload(sim,state,c);continue;}
            const motion=stepRoadConvoyRoute(state,c,dt,{stopWorldDist:metresToWorld(.55)});
            followSeats(sim,c);
            if(motion!=='moving')parkAndUnload(sim,state,c,stage==='driving'&&motion==='arrived');
        }
    }
    if(!deferStateWrites)flushCivicRoadShuttleFuel(sim,state);
}


installCivicRoadShuttleService({requestCivicRoadShuttle,stepCivicRoadShuttles,flushCivicRoadShuttleFuel});
