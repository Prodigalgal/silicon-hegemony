import { getBaseMapRaster } from './sovereignty/sovereigntyRaster.js';
import { BATTLEFIELD_ROLES, ROLE_KEY_BY_CODE, isVehicleTargetRole } from './battlefield/battlefieldCatalog.js';

// Ten seconds per economy tick. Crews are already people in the physical roster.
const FOOD_PER_PERSON = 0.075;
const PERSON_ROLES = ROLE_KEY_BY_CODE.filter((_, role) =>
    role !== BATTLEFIELD_ROLES.ZOMBIE && !isVehicleTargetRole(role));

const CIVIC_ROLE = new Set([BATTLEFIELD_ROLES.CIVILIAN,BATTLEFIELD_ROLES.WORKER,BATTLEFIELD_ROLES.REPAIR_TECHNICIAN,
    BATTLEFIELD_ROLES.MEDIC,BATTLEFIELD_ROLES.PIONEER]);

function civicTown(state,sim,unit,faction) {
    const sites=state.worldSites?.byId??{};
    const uid=sim.unitUid[unit];
    const wound=sim.medicalWoundsByUnit?.get(unit);
    const refuge=sim.civilianRefuges?.get(unit);
    const care=wound?.uid===uid && wound.inHospital?sites[wound.inHospital]:null;
    const sanctuary=refuge?.uid===uid&&refuge.factionId===faction?sites[refuge.siteId]:null;
    for(const site of [care,sanctuary,sites[sim.homeSiteId?.[unit]]]) {
        if(site?.ownerFactionId===faction&&site.status==='operational'&&state.territories?.[site.regionId]?.owner===faction)return site.regionId;
    }
    const raster=getBaseMapRaster(state.campaignMap);
    if(!raster)return null;
    const x=Math.min(raster.width-1,Math.max(0,Math.floor(sim.x[unit]*raster.width)));
    const y=Math.min(raster.height-1,Math.max(0,Math.floor(sim.y[unit]*raster.height)));
    return raster.regionIds[raster.regionGrid[y*raster.width+x]]??null;
}

export function indexLivingRations(state,sim=null) {
    const demand = new Map();
    const rosters = state.pixelSandboxEnabled && state.battlefieldSummary?.factionTotals;
    if (!rosters) return demand;
    const towns = new Map();
    for (const settlement of Object.values(state.totalWarSandbox?.settlements?.byId ?? {})) {
        if (!settlement?.id) continue;
        const territory = state.territories?.[settlement.territoryId];
        const id = territory?.id ? territory.owner : settlement.factionId;
        if (!rosters[id]) continue;
        const group = towns.get(id) ?? { residents: 0, settlements: [] };
        const population = Math.max(0, Number(settlement.population ?? territory?.population) || 0);
        group.residents += population;
        group.settlements.push({ id: settlement.id, population });
        towns.set(id, group);
    }
    const localRations=new Map();
    const accounted=new Map();
    if(sim&&!sim.isRemoteReplica) for(let n=0;n<sim.aliveListLen;n++){
        const i=sim.aliveIndices[n];
        if(!sim.alive[i]||!CIVIC_ROLE.has(sim.role[i]))continue;
        const fid=sim.factionIds[sim.factionIdx[i]];
        const region=civicTown(state,sim,i,fid);
        const id=state.totalWarSandbox?.settlements?.byTerritoryId?.[region];
        if(!id||state.territories?.[region]?.owner!==fid||!towns.has(fid))continue;
        localRations.set(id,(localRations.get(id)??0)+FOOD_PER_PERSON);
        accounted.set(fid,(accounted.get(fid)??0)+1);
    }
    for (const [id, group] of towns) {
        const people = PERSON_ROLES.reduce((n, role) => n + Math.max(0, Number(rosters[id][role]) || 0), 0);
        for (const town of group.settlements) {
            const share = group.residents ? town.population / group.residents : 1 / group.settlements.length;
            demand.set(town.id, Math.max(0,people-(accounted.get(id)??0)) * FOOD_PER_PERSON * share+(localRations.get(town.id)??0));
        }
    }
    return demand;
}
