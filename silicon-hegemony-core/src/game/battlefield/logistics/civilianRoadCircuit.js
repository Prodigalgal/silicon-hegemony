import { findContinuousLandPath } from '../continuousPathfinding.js';
import { validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';

export function circuitRoadPath(state,x,y,site) {
    if (!site || !state.campaignMap) return null;
    const path=findContinuousLandPath(state.campaignMap,x,y,site.planeX,site.planeY,{maxExpansions:5000});
    return path.ok && path.waypoints.length>=2
        && validateRoadWaypointsOnDryLand(state.campaignMap,path.waypoints) ? path.waypoints : null;
}

export function cargoOnCircuit(shipment) {
    const cargo={...shipment?.cargo};
    for(const [kind,n] of Object.entries(shipment?.circuitNext?.cargo??{})) cargo[kind]=(cargo[kind]??0)+n;
    return cargo;
}

export function collapseUnfinishedCircuit(convoy) {
    if (!convoy.shipment?.circuitNext) return;
    const shipment=convoy.shipment;
    convoy.shipment={...shipment,cargo:cargoOnCircuit(shipment),circuitNext:null};
}

export function continueCivilRoadCircuit(sim,state,convoy,shipment,receiver,alternates = null) {
    if (!shipment.circuitNext || convoy.mode!=='road') return false;
    const next=shipment.circuitNext;
    let waypoints=circuitRoadPath(state,convoy.x,convoy.y,receiver);
    if (!waypoints && alternates) {
        for (const candidate of alternates()) {
            const route=circuitRoadPath(state,convoy.x,convoy.y,candidate);
            if (!route) continue;
            receiver=candidate;
            waypoints=route;
            break;
        }
    }
    const receivingSiteId=waypoints ? receiver.id : next.receivingSiteId;
    const remaining=Object.values(next.cargo).reduce((n,v)=>n+v,0);
    const prior=Object.values(shipment.cargo).reduce((n,v)=>n+v,0);
    convoy.shipment={...shipment,...next,receivingSiteId,circuitNext:null,circuitLeg:(shipment.circuitLeg??0)+1,
        dispatchReason:'civic_road_circuit'};
    convoy.cargoScale*=remaining/Math.max(1,prior+remaining);
    convoy.payloadDelivered=false;
    convoy.shipmentSettlementPending=false;
    convoy.status='enroute';
    convoy.targetSiteId=receivingSiteId;
    convoy.hubDestinationSiteId=receivingSiteId;
    convoy.createdAtSec=sim.simTimeSec;
    delete convoy.cargoHandling;
    delete convoy.shipmentUnloadShown;
    delete convoy.shipmentCapacityWait;
    delete convoy.roadCargoUnload;
    if (waypoints) {
        convoy.waypoints=waypoints;
        convoy.waypointIdx=1;
        [convoy.targetX,convoy.targetY]=waypoints.at(-1);
        convoy._landBlockedSec=0;
    }
    return Boolean(waypoints);
}
