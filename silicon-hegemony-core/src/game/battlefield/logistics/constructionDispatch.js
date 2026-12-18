import { isWorldAutonomyEnabled, shouldPlanFactionLocally } from '../../../ai/policy/aiControlSwitches.js';
import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { civicConstructionPaused } from '../../civicPrerequisites.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { requiresWorkMaterials, unassignedConstructionBatches, getSiteWorkCargo } from './constructionCommitments.js';
import { planFieldConvoyCargo } from './fieldConvoyCargo.js';
import { findNearestOperationalMotorPool } from './logisticsFacilities.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint } from './settlementCargo.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { needsRationIntakeRecovery } from '../../civilianRationIntakePolicy.js';
import { dispatchSandboxSupplyConvoy } from './supplyConvoyDispatch.js';
import { WORK_WAREHOUSE_KINDS, resolveWorkTerritory, workRouteMetres } from './workSupplyArea.js';
import { civicProjectPaused, civicWorkDirective, compareCivicGoals } from '../autonomy/civicWorkPolicy.js';

const MIN_ROAD_HAUL_METRES = 90;

// Budget one round trip in game resources, including the empty legs.
// Animal feed, boiler coal and motor fuel have separate stock constraints.
function tripBudget(era, metres) {
    const [resource, perKm, reserve] = era <= 1 ? [R.FOOD, 0.6, 20]
        : era === 2 ? [R.COAL, 2.4, 4] : [R.FUEL, 1.6, 12];
    return { resource, amount: Math.ceil(metres * perKm / 10) / 100, reserve };
}

function nearestWarehouse(state, site, sources) {
    const owner = site.ownerFactionId;
    const region = resolveWorkTerritory(state, site, owner, sources);
    if (!region) return null;
    let nearest = null;
    for (const source of sources) {
        if (source.ownerFactionId !== owner) continue;
        const depot = getOperationalSettlementWarehouse(state, source.id, owner, { territoryId: region });
        if (!depot) continue;
        const metres = workRouteMetres(state.campaignMap, source, site.planeX, site.planeY);
        if (metres < MIN_ROAD_HAUL_METRES) return null;
        if (Number.isFinite(metres) && (!nearest || metres < nearest.metres)) nearest = { ...depot, metres };
    }
    return nearest;
}

function intakeRecoveryMaterialSources(sim, state, site, sources, sites) {
    const { ownerFactionId: owner, regionId: region } = site;
    if (site.kind !== SITE.GRANARY || !civicWorkDirective(sim, site)) return [];
    const local = getSettlementCargoEndpoint(state, region);
    const row = local && state.totalWarSandbox?.economy?.bySettlementId?.[local.settlement.id];
    if (!local || !needsRationIntakeRecovery(state,owner,region,local.settlement,row,sites)) return [];
    // Do not bypass an operating local work depot. Where no legal depot
    // remains, make the first actual delivery to the construction site.
    if (sources.some(s => s.regionId === region && !s.disabled
        && getOperationalSettlementWarehouse(state,s.id,owner,{territoryId:region}))) return [];
    const choices=[];
    for (const source of sources) {
        if (source.regionId === region || source.ownerFactionId !== owner || source.disabled) continue;
        const depot=getOperationalSettlementWarehouse(state,source.id,owner);
        if (!depot) continue;
        const metres=workRouteMetres(state.campaignMap,source,site.planeX,site.planeY);
        if (metres>0 && metres<=6000) choices.push({...depot,metres,bootstrap:true});
    }
    return choices.sort((a,b)=>a.metres-b.metres||a.site.id.localeCompare(b.site.id)).slice(0,6);
}

function planJob(sim, state, site, sources, sites) {
    const factionId = site.ownerFactionId;
    if (civicProjectPaused(sim, site) || civicConstructionPaused(state, site) || !requiresWorkMaterials(site) || !(site.materialsRequired > 0)
        || unassignedConstructionBatches(sim, site, factionId) < 2
        || sim.convoys.some(c => c.targetSiteId === site.id && c.purpose === 'construction'
            && !c.payloadDelivered && !c.shipmentRecovery)) return null;
    const local = nearestWarehouse(state, site, sources);
    if (local) return jobFromWarehouse(sim,state,site,local);
    for (const source of intakeRecoveryMaterialSources(sim,state,site,sources,sites)) {
        const job=jobFromWarehouse(sim,state,site,source);
        if (job) return job;
    }
    return null;
}

function jobFromWarehouse(sim,state,site,source) {
    const factionId=site.ownerFactionId;
    const era = getFactionEraIndex(state.factions[factionId], 0);
    const scale = era <= 1 ? 1.4 : era === 2 ? 1.8 : 2;
    const load = planFieldConvoyCargo(state, factionId, source.territory.id, 'construction', scale, site, sim);
    if (!load?.cargo) return null;
    const unitsPerBatch = Object.values(getSiteWorkCargo(site)).reduce((total, n) => total + n, 0);
    const batches = Math.round(load.amount / unitsPerBatch);
    if (batches < 2) return null;
    const { planeX: originX, planeY: originY } = source.site;
    const pool = findNearestOperationalMotorPool(state, factionId, originX, originY,
        { campaignMap: state.campaignMap, requireLandPath: true })?.site;
    if (!pool) return null;
    const approach = workRouteMetres(state.campaignMap, pool, originX, originY);
    const home = workRouteMetres(state.campaignMap, pool, site.planeX, site.planeY);
    if (!Number.isFinite(approach + home) || approach > source.metres * 2) return null;
    const tripCost = tripBudget(era, approach + source.metres + home);
    if (!(source.settlement.storage[tripCost.resource] >= tripCost.amount + tripCost.reserve)) return null;
    const shipment = {
        originSiteId: source.site.id, originTerritory: source.territory.id, originSettlementId: source.settlement.id,
        targetFactionId: factionId, targetTerritory: site.regionId, constructionSiteId: site.id, siteKind: site.kind,
        siteX: site.planeX, siteY: site.planeY, projectStart: site.builtAtMs,
        cargo: load.cargo, batches, tripCost, reserved: false, pickedUp: false,
        ...(source.bootstrap ? { civicIntakeMaterialRelief:true } : {}),
    };
    return { mode: 'road', purpose: 'construction', cargoKind: 'materials', cargoScale: scale,
        targetSiteId: site.id, targetX: site.planeX, targetY: site.planeY, originX, originY, shipment };
}

// Offer the longest outstanding jobs a vehicle before assigning this frame's
// walkers. The latter still pick up all batches beyond the vehicle's capacity.
export function stepConstructionDispatch(sim, state) {
    if (!state.pixelSandboxEnabled || !state.worldSites?.byId || !state.campaignMap || sim.convoys.length >= 44) return;
    const rev = state.worldSites.structureRevision ?? 0;
    if (sim._constructionDispatchRevision === rev && sim.simTimeSec < sim._nextConstructionDispatch) return;
    sim._constructionDispatchRevision = rev;
    sim._nextConstructionDispatch = sim.simTimeSec + 1.6;
    const autonomy = isWorldAutonomyEnabled(state);
    const sites = Object.values(state.worldSites.byId);
    const directed = new Set();
    for (const site of sites) if (site.status === 'constructing' && civicWorkDirective(sim, site)) directed.add(site.ownerFactionId);
    const candidates = Object.keys(state.factions).filter(id => !state.factions[id].isDefeated
        && (directed.has(id) || (autonomy && shouldPlanFactionLocally(state, id))) && getFactionVehicleAvailability(sim, id, 'road').available > 0
        && !(sim._retryWorkFreightAt?.[id] > sim.simTimeSec));
    if (!candidates.length) return;
    const sources = sites.filter(s => s.status === 'operational' && WORK_WAREHOUSE_KINDS.has(s.kind));
    for (const id of candidates) {
        const autonomous = autonomy && shouldPlanFactionLocally(state, id);
        const jobs = [];
        for (const site of sites) {
            if (site.status !== 'constructing' || site.ownerFactionId !== id) continue;
            const directive = civicWorkDirective(sim, site);
            if (!directive && !autonomous) continue;
            const job = planJob(sim, state, site, sources, sites);
            if (job) jobs.push({ job, directive });
        }
        jobs.sort((a, b) => compareCivicGoals(a.directive, b.directive) || b.job.shipment.batches - a.job.shipment.batches
            || a.job.shipment.tripCost.amount - b.job.shipment.tripCost.amount
            || (a.job.targetSiteId < b.job.targetSiteId ? -1 : 1));
        for (const { job } of jobs) {
            if (dispatchSandboxSupplyConvoy(sim, state, id, job).ok) break;
        }
    }
}
