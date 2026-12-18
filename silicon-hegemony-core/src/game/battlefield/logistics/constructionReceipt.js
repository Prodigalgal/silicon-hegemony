import { applyWorkerProgressToSite } from '../../sovereignty/worldSites.js';
import { getSiteWorkCargo } from './constructionCommitments.js';
import { civicConstructionPaused } from '../../civicPrerequisites.js';
import { civicProjectPaused } from '../autonomy/civicWorkPolicy.js';

// Recheck the actual project after a terrain edit, takeover, rebuild or order
// cancellation. A receipt belongs to one worksite, never to the town's stock.
export function constructionDestination(state, factionId, shipment, sim) {
    const site = state.worldSites?.byId?.[shipment.constructionSiteId];
    if (shipment.civicIntakeMaterialRelief && (site?.regionId !== shipment.targetTerritory
        || state.territories?.[shipment.targetTerritory]?.owner !== factionId)) return null;
    if (!site || civicProjectPaused(sim, site) || civicConstructionPaused(state, site) || site.status !== 'constructing' || site.ownerFactionId !== factionId || (site.hp ?? 1) <= 0
        || site.kind !== shipment.siteKind || site.builtAtMs !== shipment.projectStart
        || site.planeX !== shipment.siteX || site.planeY !== shipment.siteY
        || !(site.materialsRequired - (site.materialsDelivered ?? 0) >= shipment.batches)) return null;
    return site;
}

export function acceptConstructionShipment(state, convoy, shipment, arrivalSiteId, sim) {
    if (!convoy || convoy.status !== 'unloading' || convoy.mode !== 'road' || convoy.shipmentRecovery
        || !shipment.reserved || !shipment.pickedUp || arrivalSiteId !== shipment.constructionSiteId
        || convoy.targetSiteId !== arrivalSiteId || convoy.cargoHandling?.siteId !== arrivalSiteId
        || convoy.cargoHandling.operation !== 'unloading' || convoy.cargoHandling.phase !== 'complete') return false;
    const site = constructionDestination(state, convoy.factionId, shipment, sim);
    if (!site || !Number.isInteger(shipment.batches) || shipment.batches < 1) return false;
    const recipe = Object.entries(getSiteWorkCargo(site));
    const cargo = shipment.cargo;
    if (!recipe.length || recipe.length !== Object.keys(cargo).length
        || recipe.some(([kind, units]) => Math.abs(units * shipment.batches - (cargo[kind] ?? 0)) > 1e-6)) return false;
    // Delivery unlocks labour. Only a worker's timed build action can advance it.
    const result = applyWorkerProgressToSite(state, site.id, {
        mode: 'build', power: shipment.batches, workerFactionId: convoy.factionId,
    });
    if (!result.ok) return false;
    result.site.materialsStockUsed = (result.site.materialsStockUsed ?? 0)
        + Object.values(cargo).reduce((n, amount) => n + amount, 0);
    return true;
}
