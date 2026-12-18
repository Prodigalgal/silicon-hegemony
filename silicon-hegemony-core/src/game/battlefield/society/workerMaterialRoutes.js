import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { CLOSED_SEC, hasReceivingBays } from '../../sovereignty/receivingBays.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { getSiteWorkCargo } from '../logistics/constructionCommitments.js';
import { canSpendSettlementCargo, canStoreShipmentCargo, getOperationalSettlementWarehouse,
    getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { WORK_WAREHOUSE_KINDS, WORK_HAUL_RADIUS_METRES, workRouteMetres, workDistanceMetres } from '../logistics/workSupplyArea.js';
import { getUnitPerformance } from '../unitPerformance.js';
import { receivingApproachCost } from './warehouseBays.js';

const workerPace = getUnitPerformance(BATTLEFIELD_ROLES.WORKER);
const loadedCost = workerPace.walk / workerPace.loaded;

// Compare both legs in equivalent walking metres. A hatch can be on the
// other side of the store, blocked by terrain or busy with the grain harvest.
function planHaul(state, factionId, sites, worker, target, {
    returnCargo = false, avoidId = null, cargo = getSiteWorkCargo(target), frame, radius,
} = {}) {
    const local = returnCargo ? null : getSettlementCargoEndpoint(state, target.regionId);
    let best = null;
    for (const site of sites) {
        if (!WORK_WAREHOUSE_KINDS.has(site.kind) || site.id === avoidId) continue;
        const targetDistance = returnCargo ? 0 : workDistanceMetres(site, target.planeX, target.planeY);
        if (targetDistance > WORK_HAUL_RADIUS_METRES) continue;
        const direct = workDistanceMetres(site, worker.x, worker.y);
        const hatch = hasReceivingBays(site);
        // Keep the dedicated store for close ties, at most one dispatch
        // cycle. A shorter trip to a city or field depot still wins.
        const approach = frame && hatch ? receivingApproachCost(frame, worker.i, site, radius) * METRES_PER_WORLD_UNIT
            : direct + (hatch ? 0 : CLOSED_SEC * workerPace.walk);
        if (!Number.isFinite(approach) || (best && approach + targetDistance * loadedCost >= best.metres)) continue;
        const endpoint = getOperationalSettlementWarehouse(state, site.id, factionId);
        if (!endpoint || (returnCargo ? !canStoreShipmentCargo(endpoint, cargo) : !canSpendSettlementCargo(endpoint, cargo))) continue;
        // Frontier work without its own town can receive hand-carried loads.
        // A depleted town must first be replenished by a physical shipment.
        if (local?.territory.owner === factionId && endpoint.settlement.id !== local.settlement.id) continue;
        const pickup = workRouteMetres(state.campaignMap, site, worker.x, worker.y);
        if (!Number.isFinite(pickup)) continue;
        const delivery = returnCargo ? 0 : workRouteMetres(state.campaignMap, site, target.planeX, target.planeY);
        const metres = approach + Math.max(0, pickup - direct) + delivery * loadedCost;
        if (Number.isFinite(metres) && (!best || metres < best.metres)) best = { endpoint, metres };
    }
    return best;
}

export function findWorkWarehouse(state, factionId, sites, worker, target, options) {
    return planHaul(state, factionId, sites, worker, target, options)?.endpoint ?? null;
}

const routesByJob = new WeakMap();

// Many idle workers can compare themselves to the same crew in one step.
// Cache only these estimates. Stock and batch availability are rechecked at reservation.
export function workerHaulEstimate(frame, unit, job, i) {
    const { sim, state } = frame;
    let cache = routesByJob.get(job);
    if (!cache || cache.sim !== sim || cache.step !== sim.stepCount) {
        cache = { sim, step: sim.stepCount, estimates: new Map() };
        routesByJob.set(job, cache);
    }
    if (!cache.estimates.has(i)) {
        const worker = { i, x: sim.x[i], y: sim.y[i] };
        const route = planHaul(state, unit.fid, unit.operationalSites, worker, job.site,
            { frame, radius: unit.spec.worldRadius });
        cache.estimates.set(i, route);
    }
    return cache.estimates.get(i);
}
