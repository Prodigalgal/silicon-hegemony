import { AMMUNITION_RESOURCE_TYPES, FREIGHT_RESOURCE_TYPES, RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getOperationalSettlementWarehouse } from './settlementCargo.js';

const { CITY, SUPPLY_DEPOT, GRANARY, MATERIAL_WAREHOUSE, FUEL_DEPOT, AMMO_DEPOT } = WORLD_SITE_KINDS;
const specializedWarehouses = {
    ...Object.fromEntries(FREIGHT_RESOURCE_TYPES.map((resource) => [resource, MATERIAL_WAREHOUSE])),
    [RESOURCE_TYPES.FOOD]: GRANARY,
    [RESOURCE_TYPES.GRAIN]: GRANARY,
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: MATERIAL_WAREHOUSE,
    [RESOURCE_TYPES.FUEL]: FUEL_DEPOT,
    ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(resource => [resource, AMMO_DEPOT])),
};

export function collectRoadCargoWarehouses(state, factionId, { territoryId, settlementId, resource = null, requireEnabled = false } = {}) {
    const warehouses = [];
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!site || site.ownerFactionId !== factionId || site.status !== 'operational') continue;
        if (territoryId && site.regionId && site.regionId !== territoryId) continue;
        if (site.kind !== CITY && site.kind !== SUPPLY_DEPOT
            && (!resource || site.kind !== specializedWarehouses[resource])) continue;
        const endpoint = getOperationalSettlementWarehouse(state, site.id, factionId, { territoryId, settlementId, requireEnabled });
        if (endpoint) warehouses.push(endpoint);
    }
    return warehouses;
}
