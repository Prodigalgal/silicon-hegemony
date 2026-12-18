import { WORLD_SITE_KINDS as SITE } from './sovereignty/worldSiteCatalog.js';
import { getOperationalSettlementWarehouse } from './battlefield/logistics/settlementCargo.js';

export const isWorkingCivicIntakeSite = site => site.status === 'operational' && site.hp > 0
    && !site.disabled && !site.decommission;

export function needsRationIntakeRecovery(state, factionId, territoryId, town, row, sites) {
    const ration = row?.civilianProvision?.food;
    const demand = ration?.requested;
    if (!(demand > 0) || state.territories?.[territoryId]?.owner !== factionId
        || town?.factionId !== factionId || row.factionId !== factionId
        || (ration.unmet ?? 0) < Math.min(.35,demand*.15) || (town.storage.food ?? 0) >= demand) return false;
    const local = sites.filter(s => s.regionId === territoryId && s.ownerFactionId === factionId && isWorkingCivicIntakeSite(s));
    if (!local.some(s => s.kind === SITE.RESIDENTIAL_BLOCK)) return false;
    return !local.some(s => (s.kind === SITE.CITY || s.kind === SITE.GRANARY || s.kind === SITE.SUPPLY_DEPOT)
        && getOperationalSettlementWarehouse(state, s.id, factionId, { territoryId }));
}