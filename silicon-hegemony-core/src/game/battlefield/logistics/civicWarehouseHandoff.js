import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { metresToWorld, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { cargoWalkRoute } from './cargoWalkRoute.js';
import { GATE_STANDOFF, ROAD_LOADING } from './roadLoadingLayout.js';

const CIVIC_GOODS=new Set(['food','grain','medicine','wood','logs','stone','masonry',
    'metal','ore','coal','crude_oil','fuel','industrial_materials','machine_parts','chips']);

export function isCivicWarehouseRoadJob(state,convoy) {
    const shipment=convoy.shipment;
    if(!state?.pixelSandboxEnabled||convoy.mode!=='road'||convoy.purpose!=='transfer'
        ||!shipment||shipment.constructionSiteId||shipment.relayReservation||shipment.relayIntermediate||shipment.relayFinal
        ||shipment.targetFactionId!==convoy.factionId)return false;
    const cargo=Object.entries(shipment.cargo??{}).filter(([,n])=>n>0);
    return cargo.length>0&&cargo.every(([resource])=>CIVIC_GOODS.has(resource));
}
function dryWalk(state,handling,from,to) {
    if(!isPassablePlanePoint(state.campaignMap,...from)||!isPassablePlanePoint(state.campaignMap,...to))return null;
    const path=cargoWalkRoute(state,handling,from,to);
    return path?.every((next,i)=>hasClearLandLine(state.campaignMap,...(path[i-1]??from),...next,0))?path:null;
}

export function chooseCivicWarehouseHandoff(state,convoy,site,handling,base,staffPosition=null) {
    const era=getFactionEraIndex(state.factions?.[site.ownerFactionId],3);
    const footprint=getSiteFootprint(site,{campaignMap:state.campaignMap,eraIndex:era});
    const support=convoy.eraIndex<=1?'cart':'tailgate',layout=ROAD_LOADING[support];
    const scale=getSurfaceConvoyBodyScale(convoy),yaw=convoy.yaw??0;
    const sin=Math.sin(yaw),cos=Math.cos(yaw);
    const back=layout.rear*scale+metresToWorld(GATE_STANDOFF);
    const side=metresToWorld(layout.lateral);
    const near=footprint?Math.atan2((convoy.y-site.planeY)*H,(convoy.x-site.planeX)*W):0;
    const make=(dock,lateral)=>({dock,deck:[
        convoy.x+(cos*lateral-sin*back)/W,convoy.y+(-sin*lateral-cos*back)/H,
    ],accessYaw:yaw,support,vehicle:[convoy.x,convoy.y],scale});
    const tryPoints=(points)=>{
        if(!points?.dock||!points.deck)return null;
        // A dry curb alone is insufficient: the worker must reach both the
        // pad and the open gate without walking through a building or truck.
        const local={mode:'road',points,parkingYardSiteId:handling.parkingYardSiteId};
        const loading=handling.operation==='loading';
        const first=loading?points.dock:points.deck, second=loading?points.deck:points.dock;
        if(!dryWalk(state,local,first,second))return null;
        const walk=staffPosition?dryWalk(state,local,staffPosition,first):null;
        return !staffPosition||walk?{points,walk}:null;
    };
    if(base?.vehicle){
        const prior=tryPoints(base);
        if(prior)return prior;
    }
    if(!footprint)return null;
    for(const clearance of [1.30,2.35])for(const turn of [0,.48,-.48,1.03,-1.03,1.63,-1.63,Math.PI]){
        const dock=getSiteFootprintWorkPoint(footprint,near+turn,metresToWorld(clearance));
        for(const sideOfGate of [side,-side]){
            const selected=tryPoints(make(dock,sideOfGate));
            if(selected)return selected;
        }
    }
    return null;
}

export function shouldReplanCivicWarehouseHandoff(handling,currentSiteRevision,terrainRevision) {
    if(handling.phase!=='waiting'&&handling.phase!=='walkToCargo')return false;
    const key=currentSiteRevision+':'+terrainRevision;
    if(handling.civicApronRevision===key)return false;
    handling.civicApronRevision=key;
    return true;
}