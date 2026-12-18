import { availableCivicPlanningCash } from './civilianPriorityCoordination.js';
import { civicFacilityAvailability } from '../../../game/civicFacilityAvailability.js';
import { getCivicConstructionStatus } from '../../../game/civicPrerequisites.js';
import { getFactionEraIndex } from '../../../game/eras/eraIndex.js';
import { collectRoadCargoWarehouses } from '../../../game/battlefield/logistics/roadCargoWarehouses.js';
import { RESOURCE_TYPES } from '../../../game/economyResourceCatalog.js';
import { findContinuousLandPath } from '../../../game/battlefield/continuousPathfinding.js';
import { BUILDABLE_SITE_COST_MAP, WORLD_SITE_KINDS as SITE } from '../../../game/sovereignty/worldSiteCatalog.js';
import { AUTONOMY_GOAL_KINDS as GOAL } from '../../../game/battlefield/autonomy/autonomyGoalPolicy.js';

// Use existing delivered spare stock first. One physical workshop is allowed
// only when a working civilian mill is actually short of parts, a licensed
// producing district has inputs, and a prior build order is not already open.
export function recommendCivicSparePartsWorkshop(state,factionId,active=[]) {
    const faction=state.factions?.[factionId],w=state.totalWarSandbox;
    const era=getFactionEraIndex(faction);
    if(!state.pixelSandboxEnabled||!faction||!w?.settlements||era<2
        ||availableCivicPlanningCash(state,factionId,active)<BUILDABLE_SITE_COST_MAP[SITE.MACHINE_WORKS]
        ||active.some(g=>g.kind===GOAL.BUILD_STRUCTURES&&g.siteKind===SITE.MACHINE_WORKS))return null;
    const owned=(w.settlements.byFactionId?.[factionId]??[]).map(id=>w.settlements.byId[id])
        .filter(town=>town&&town.factionId===factionId&&state.territories?.[town.territoryId]?.owner===factionId);
    const sites=Object.values(state.worldSites?.byId??{}).filter(s=>s.ownerFactionId===factionId);
    // A district can still ship or receive parts through a material warehouse
    // or general supply depot after its city counter closes. Check all legal
    // counter pairs: the nearest or first warehouse may be on a separate island.
    let roadCounters;
    const paths=new Map();
    const reaches=(from,to)=>{
        if(from===to)return true;
        if(!state.campaignMap)return false;
        const key=[from,to].sort().join(':');
        if(paths.has(key))return paths.get(key);
        if(!roadCounters){
            roadCounters=new Map();
            for(const {site,territory} of collectRoadCargoWarehouses(state,factionId,{resource:RESOURCE_TYPES.MACHINE_PARTS})){
                if(civicFacilityAvailability(site)!=='operational')continue;
                if(!roadCounters.has(territory.id))roadCounters.set(territory.id,[]);
                roadCounters.get(territory.id).push(site);
            }
        }
        const origins=roadCounters.get(from)??[], destinations=roadCounters.get(to)??[];
        const value=origins.some(a=>destinations.some(b=>findContinuousLandPath(
            state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:2500}).ok));
        paths.set(key,value);
        return value;
    };
    const uncovered=owned.filter(town=>{
        const row=w.economy?.bySettlementId?.[town.id];
        const receipt=row?.productionLines?.lines?.find(line=>line.type==='food_processing')?.civicGranary;
        if(row?.factionId!==factionId||(receipt?.missingParts??0)<=.10||(town.storage?.food??0)>=12)return false;
        // Parts on a disconnected part of the map are not spare inventory at
        // this mill. An ordinary road leg still receives real admission later.
        if(owned.some(donor=>(donor.storage?.machine_parts??0)>=5
            &&(donor===town||((donor.storage?.fuel??0)>=1&&reaches(donor.territoryId,town.territoryId)))))return false;
        return !sites.some(s=>s.kind===SITE.MACHINE_WORKS&&(s.status==='constructing'
            ||civicFacilityAvailability(s,{requireHp:true})==='operational')
            &&reaches(s.regionId,town.territoryId));
    });
    if(!uncovered.length)return null;
    const hubs=owned.filter(town=>{
        const {metal=0,power=0,fuel=0}=town.storage??{};
        if(metal<6||power<3||fuel<2||!uncovered.some(need=>reaches(town.territoryId,need.territoryId)))return false;
        const support=sites.some(s=>s.regionId===town.territoryId&&s.kind===SITE.SMELTER
            &&civicFacilityAvailability(s,{requireHp:true,dispatchControlsOperation:true})==='operational');
        return support&&getCivicConstructionStatus(state,factionId,SITE.MACHINE_WORKS,era,town.territoryId).ready;
    }).sort((a,b)=>b.storage.metal-a.storage.metal||a.territoryId.localeCompare(b.territoryId));
    if(!hubs.length)return null;
    return {kind:GOAL.BUILD_STRUCTURES,territoryId:hubs[0].territoryId,siteKind:SITE.MACHINE_WORKS,count:1,
        priority:3,reason:'磨粮设施已实际缺少备件，在已有原料、供电和许可的地区建设一座民用备件厂'};
}