import { getBaseMapRaster } from './sovereignty/sovereigntyRaster.js';
import { BATTLEFIELD_ROLES, ROLE_KEY_BY_CODE, isVehicleTargetRole } from './battlefield/battlefieldCatalog.js';

// Ten seconds per economy tick. Crews are already people in the physical roster.
export const FOOD_PER_PERSON = 0.075;
const PERSON_ROLES = ROLE_KEY_BY_CODE.filter((_, role) =>
    role !== BATTLEFIELD_ROLES.ZOMBIE && !isVehicleTargetRole(role));

export function countLivingPeople(roster) {
    return PERSON_ROLES.reduce((total, role) => total + Math.max(0, Number(roster?.[role]) || 0), 0);
}

export function readSettledPopulation(sandbox, territoryId, factionId) {
    const townId = sandbox?.settlements?.byTerritoryId?.[territoryId];
    const report = sandbox?.economy?.bySettlementId?.[townId];
    return factionId && report?.factionId === factionId ? report.livingPopulation ?? null : null;
}

const personRoleSet = new Set(PERSON_ROLES);

function hasLiveRoster(sim) {
    return sim && !sim.isRemoteReplica && !sim.isLocalWorkerReplica && sim.alive && sim.role && sim.factionIds;
}

function forEachLivingPerson(sim, visit) {
    const indices = sim.aliveIndices;
    const compact = indices && sim.aliveListLen > 0 && (sim.activeCount == null || sim.aliveListLen === sim.activeCount);
    const length = compact ? sim.aliveListLen : sim.alive.length;
    for (let cursor = 0; cursor < length; cursor++) {
        const unit = compact ? indices[cursor] : cursor;
        if (sim.alive[unit] && personRoleSet.has(ROLE_KEY_BY_CODE[sim.role[unit]])) visit(unit);
    }
}

export function readFactionLivingPeople(state, sim, factionId) {
    if (hasLiveRoster(sim)) {
        let population = 0;
        forEachLivingPerson(sim, unit => {
            if (sim.factionIds[sim.factionIdx[unit]] === factionId) population++;
        });
        return population;
    }
    const rosters = state.battlefieldSummary?.factionTotals;
    return rosters ? countLivingPeople(rosters[factionId]) : undefined;
}

function resolveHomeRegion(state, sim, unit, faction, raster) {
    const sites=state.worldSites?.byId??{};
    const uid=sim.unitUid[unit];
    const wound=sim.medicalWoundsByUnit?.get(unit);
    const refuge=sim.civilianRefuges?.get(unit);
    const care=wound?.uid===uid && wound.inHospital?sites[wound.inHospital]:null;
    const sanctuary=refuge?.uid===uid&&refuge.factionId===faction?sites[refuge.siteId]:null;
    for(const site of [care,sanctuary,sites[sim.homeSiteId?.[unit]]]) {
        if(site?.ownerFactionId===faction&&site.status==='operational'&&state.territories?.[site.regionId]?.owner===faction)return site.regionId;
    }
    if(!raster)return null;
    const x=Math.min(raster.width-1,Math.max(0,Math.floor(sim.x[unit]*raster.width)));
    const y=Math.min(raster.height-1,Math.max(0,Math.floor(sim.y[unit]*raster.height)));
    return raster.regionIds[raster.regionGrid[y*raster.width+x]]??null;
}

export function indexLivingPeopleBySettlement(state, sim = null) {
    const census = new Map();
    if (!state.pixelSandboxEnabled) return census;
    const liveSimulation = hasLiveRoster(sim);
    const rosters = state.battlefieldSummary?.factionTotals;
    if (!liveSimulation && !rosters) return census;
    const towns = new Map();
    for (const settlement of Object.values(state.totalWarSandbox?.settlements?.byId ?? {})) {
        if (!settlement?.id) continue;
        const territory = state.territories?.[settlement.territoryId];
        const factionId = territory?.id ? territory.owner : settlement.factionId;
        if (!factionId) continue;
        census.set(settlement.id, 0);
        if (!towns.has(factionId)) towns.set(factionId, []);
        towns.get(factionId).push(settlement.id);
    }

    const unassigned = new Map();
    if (liveSimulation) {
        const raster = getBaseMapRaster(state.campaignMap);
        forEachLivingPerson(sim, unit => {
            const factionId = sim.factionIds[sim.factionIdx[unit]];
            if (!towns.has(factionId)) return;
            const region = resolveHomeRegion(state, sim, unit, factionId, raster);
            const townId = state.totalWarSandbox?.settlements?.byTerritoryId?.[region];
            if (census.has(townId) && state.territories?.[region]?.owner === factionId) {
                census.set(townId, census.get(townId) + 1);
            } else {
                unassigned.set(factionId, (unassigned.get(factionId) ?? 0) + 1);
            }
        });
    } else {
        for (const factionId of towns.keys()) unassigned.set(factionId, countLivingPeople(rosters[factionId]));
    }

    // People with no eligible home are supplied by their faction's existing towns.
    for (const [factionId, townIds] of towns) {
        const people = unassigned.get(factionId) ?? 0;
        const share = Math.floor(people / townIds.length);
        const remainder = people % townIds.length;
        for (const [index, townId] of townIds.entries()) {
            census.set(townId, census.get(townId) + share + Number(index < remainder));
        }
    }
    return census;
}

export function synchronizeLivingPopulation(state, sim) {
    const census = indexLivingPeopleBySettlement(state, sim);
    for (const [id, population] of census) {
        const settlement = state.totalWarSandbox.settlements.byId[id];
        const territory = state.territories?.[settlement.territoryId];
        if (!Object.isFrozen(settlement)) settlement.population = population;
        if (territory && !Object.isFrozen(territory)) territory.population = population;
    }
    return census;
}

export function indexLivingRations(state, sim = null) {
    return new Map([...indexLivingPeopleBySettlement(state, sim)]
        .map(([id, people]) => [id, people * FOOD_PER_PERSON]));
}
