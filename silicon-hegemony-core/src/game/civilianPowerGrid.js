import { RESOURCE_TYPES as R,resolveUnreservedStorageCap } from './economyResourceCatalog.js';
import { TECHNOLOGY_IDS as T } from './technologyCatalog.js';
import { getFactionEraIndex } from './eraCatalog.js';
import { hasClearLandLine } from './battlefield/continuousPathfinding.js';

const round3 = value=>Math.round(value*1000)/1000;
const DELIVERY_FACTOR=.9;
const MAX_LINE_OUTPUT=12;

// Pure preview and authoritative transfer use the same topology, demand and reserves.
function buildCivilianGridPlan(state, factionId = null) {
    const result=new Map();
    if(!state?.pixelSandboxEnabled || !state.campaignMap?.adjacencyById || !state.totalWarSandbox?.economy) return result;
    const sandbox=state.totalWarSandbox;
    const ownHubs=new Map();
    for(const site of Object.values(state.worldSites?.byId??{})) {
        if(site.kind!=='city'||(factionId && site.ownerFactionId!==factionId)||site.status!=='operational'||site.decommission||!(site.hp>0)
            ||state.territories?.[site.regionId]?.owner!==site.ownerFactionId)continue;
        const old=ownHubs.get(site.regionId);
        if(!old||(site.level??1)>(old.level??1)||((site.level??1)===(old.level??1)&&site.id.localeCompare(old.id)<0))ownHubs.set(site.regionId,site);
    }
    const stations=new Map();
    for(const [id,hub] of ownHubs) {
        const faction=state.factions?.[hub.ownerFactionId];
        if(getFactionEraIndex(faction)<3 || !faction?.technology?.completed?.includes(T.SMART_GRID))continue;
        const settlement=sandbox?.settlements?.byId?.[sandbox.settlements.byTerritoryId?.[id]];
        const previous=sandbox?.economy?.bySettlementId?.[settlement?.id];
        if(!settlement||settlement.factionId!==hub.ownerFactionId||!previous||Object.isFrozen(settlement))continue;
        const demand=Math.max(0,previous.demand?.[R.POWER]??0);
        const forecast=Math.max(0,previous.production?.[R.POWER]??0);
        const stock=Math.max(0,settlement.storage?.[R.POWER]??0);
        const headroom=resolveUnreservedStorageCap(R.POWER,settlement,state.territories[id])-stock;
        const need=Math.min(Math.max(0,headroom),Math.max(0,demand-forecast+1-stock));
        const spare=Math.max(0,stock-Math.max(5,demand+2));
        stations.set(id,{id,hub,settlement,need,spare,net:0,row:{imported:0,exported:0,loss:0,links:[]}});
    }
    const receivers=[...stations.values()].filter(s=>s.need>.05).sort((a,b)=>b.need-a.need||a.id.localeCompare(b.id));
    for(const receiver of receivers) {
        const sources=(state.campaignMap.adjacencyById[receiver.id]??[]).map(id=>stations.get(id))
            .filter(s=>s?.spare>.05&&s.hub.ownerFactionId===receiver.hub.ownerFactionId)
            .sort((a,b)=>b.spare-a.spare||a.id.localeCompare(b.id));
        for(const source of sources) {
            if(receiver.need<=.05)break;
            if(!hasClearLandLine(state.campaignMap,source.hub.planeX,source.hub.planeY,receiver.hub.planeX,receiver.hub.planeY,0))continue;
            const capacity=Math.min(MAX_LINE_OUTPUT,4+2*Math.min(source.hub.level??1,receiver.hub.level??1));
            const take=Math.floor(1000*Math.min(capacity,source.spare,receiver.need/DELIVERY_FACTOR))/1000;
            if(take<=.05)continue;
            const received=round3(take*DELIVERY_FACTOR),loss=round3(take-received);
            source.spare=round3(source.spare-take); source.net-=take;
            receiver.need=round3(receiver.need-received); receiver.net+=received;
            source.row.exported+=take; source.row.loss+=loss;
            receiver.row.imported+=received;
            source.row.links.push({regionId:receiver.id,sent:take,loss});
            receiver.row.links.push({regionId:source.id,received});
        }
    }
    for(const station of stations.values()) {
        if(!station.row.links.length)continue;
        for(const key of ['imported','exported','loss'])station.row[key]=round3(station.row[key]);
        result.set(station.settlement.id,station);
    }
    return result;
}

export function forecastCivilianGridImports(state, factionId) {
    return new Map([...buildCivilianGridPlan(state,factionId)].map(([id,station])=>[id,station.row.imported]));
}

// Electricity transfers only over working links; this is the sole mutation.
export function dispatchCivilianGridPower(state,nowMs) {
    const economy=state?.totalWarSandbox?.economy;
    const result=new Map();
    if (!state?.pixelSandboxEnabled || !state.campaignMap?.adjacencyById || !economy
        || economy.lastTickAtMs===nowMs || economy.civilianGridDispatchAtMs===nowMs) return result;
    economy.civilianGridDispatchAtMs=nowMs;
    for (const [id,{settlement,net,row}] of buildCivilianGridPlan(state)) {
        settlement.storage={...settlement.storage,[R.POWER]:round3((settlement.storage?.[R.POWER]??0)+net)};
        result.set(id,row);
    }
    return result;
}
