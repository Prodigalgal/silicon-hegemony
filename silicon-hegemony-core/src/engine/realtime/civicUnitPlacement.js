// Pure civic recruitment quote shared between the map and the fixed-step authority.
import { MAX_BATTLEFIELD_UNITS, MAX_UNITS_PER_FACTION } from '../../game/battlefield/battlefieldCatalog.js';
import { getGroundUnitDimensions, MAX_GROUND_UNIT_RADIUS } from '../../game/battlefield/groundUnitDimensions.js';
import { isPassablePlanePoint } from '../../game/battlefield/continuousPathfinding.js';
import { planeDistanceMetres } from '../../game/battlefield/navigation/planarCourse.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../game/physicalScale.js';
import { getFactionEraIndex } from '../../game/eraCatalog.js';
import { querySovereigntyAtPlane } from '../../game/sovereignty/sovereigntyField.js';
import { WORLD_SITE_KINDS as SITE, hasPhysicalWorldSiteBuilding } from '../../game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, siteFootprintDistance } from '../../game/sovereignty/worldSiteGeometry.js';
import { CIVIC_UNIT_PRICE, civicScatterCandidates, civicSpread } from './civilSandboxPlacement.js';

const minPlane=.01, maxPlane=.99;
const usablePlane=point=>point?.length===2 && point.every(n=>Number.isFinite(n) && n>=minPlane && n<=maxPlane);

function countRoom(total, cap) {
    return Number.isFinite(total) ? Math.max(0,Math.trunc(cap-total)) : cap;
}

// No actor IDs or statuses enter the quote. Filter once to the few bodies which
// could overlap any position in the scatter radius. The worker recomputes from
// its active arrays at commit, even if the browser replica was one step behind.
export function nearbyCivicUnitOccupancy(sim, point, radius) {
    if(!sim?.alive || !usablePlane(point))return [];
    const range=civicSpread(radius)+MAX_GROUND_UNIT_RADIUS*METRES_PER_WORLD_UNIT+1;
    const ownBodyClearance=.03;
    const bodies=[];
    for(let i=0;i<sim.capacity;i++){
        if(!sim.alive[i] || sim.embarkedFerryId?.[i]>=0)continue;
        const x=sim.x[i], y=sim.y[i];
        if(!Number.isFinite(x)||!Number.isFinite(y)||planeDistanceMetres(point,[x,y])>range)continue;
        const radius=getGroundUnitDimensions(sim.role[i],sim.unitEra?.[i]).radius*METRES_PER_WORLD_UNIT;
        bodies.push({point:[x,y],radius:radius+ownBodyClearance});
    }
    return bodies;
}

export function quoteCivicUnitPlacement(state, factionId, point, tool, live = null) {
    const reject=(reason,error)=>({ok:false,reason,error,point:point??null,spots:[],count:0,cost:0});
    const faction=state?.factions?.[factionId];
    if(!state?.pixelSandboxEnabled || !state.campaignMap || !usablePlane(point))return reject('bounds','落点超出可投放的地图边界。');
    if(!isPassablePlanePoint(state.campaignMap,...point))return reject('terrain','请点击可通行的陆地。');
    if(!faction?.isHuman || faction.eliminated || faction.isDefeated ||
        querySovereigntyAtPlane(state,...point).ownerFactionId!==factionId) {
        return reject('own_land','计费投放只可在玩家自己的陆地。');
    }
    if((state.simulationTimeMs??0)<(faction.sandboxCivilPlacementReadyAtMs??0)) {
        return reject('cooldown','此次投放仍在冷却中，请稍后再试。');
    }
    const role=tool?.unitRole, requested=Number(tool?.count??1);
    if(!Number.isInteger(role)||!Object.hasOwn(CIVIC_UNIT_PRICE,role))return reject('role','计费投放只支持平民、工人、技师和医护。');
    if(!Number.isInteger(requested)||requested<1||requested>10)return reject('count','计费投放数量必须是 1 到 10。');
    const price=CIVIC_UNIT_PRICE[role], spread=civicSpread(tool?.spreadMetres);
    if((faction.money??0)<price*requested)return reject('money','国库不足，未投放单位。');
    const summary=state.battlefieldSummary;
    const room=Math.min(
        countRoom(live?.factionCount??summary?.factionTotals?.[factionId]?.total,MAX_UNITS_PER_FACTION),
        countRoom(live?.total??summary?.totalAlive,live?.capacity??MAX_BATTLEFIELD_UNITS),
    );
    if(room<=0)return reject('capacity','本方或地图的人员数量已达容量。');

    const camp=state.campaignMap, era=getFactionEraIndex(faction);
    const bodyRadius=getGroundUnitDimensions(role,era).radius;
    const bodyMetres=bodyRadius*METRES_PER_WORLD_UNIT;
    const modelGap=bodyRadius+metresToWorld(.04), pairGap=2*bodyMetres+.03;
    const nearby=live?.bodies??[];
    const footprintBySite=Object.values(state.worldSites?.byId??{}).flatMap(site=>{
        if(!site || site.kind===SITE.FARMLAND || !hasPhysicalWorldSiteBuilding(site))return [];
        const footprint=getSiteFootprint(site,{campaignMap:camp,eraIndex:getFactionEraIndex(state.factions?.[site.ownerFactionId])});
        if(!footprint)return [];
        return [footprint];
    });
    const spots=[];
    // Same clicked coordinate always proposes the same spots until actual occupancy,
    // terrain, ownership or unit capacity changes. Frame count is not an input.
    for(const p of civicScatterCandidates(point,requested,spread)){
        if(!usablePlane(p) || !isPassablePlanePoint(camp,...p) ||
            querySovereigntyAtPlane(state,...p).ownerFactionId!==factionId ||
            footprintBySite.some(f=>siteFootprintDistance(f,...p)<modelGap) ||
            nearby.some(body=>planeDistanceMetres(body.point,p)<body.radius+bodyMetres) ||
            spots.some(q=>planeDistanceMetres(p,q)<pairGap))continue;
        spots.push(p);
        if(spots.length>=Math.min(requested,room))break;
    }
    if(!spots.length)return reject('clearance','范围内没有既属于己方又能避开建筑和在场人员的安全空地。');
    const quoteKey=JSON.stringify([factionId,role,requested,spread,spots.map(p=>p.map(n=>n.toFixed(12)))]);
    return {ok:true,point:spots[0],spots,count:spots.length,requested,cost:spots.length*price,quoteKey};
}
