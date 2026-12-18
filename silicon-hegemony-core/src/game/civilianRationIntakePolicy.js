import { REALTIME_RESOURCE_TUNING } from './constants.js';
import { WORLD_SITE_KINDS as SITE } from './sovereignty/worldSiteCatalog.js';
import { getOperationalSettlementWarehouse } from './battlefield/logistics/settlementCargo.js';

export const isWorkingCivicIntakeSite = site => site.status === 'operational' && site.hp > 0
    && !site.disabled && !site.decommission;

// A ruined home is temporary evidence of displacement, not an eternal census.
// Give the local planner six economy periods to commission a replacement.
const DISPLACEMENT_WINDOW_MS = 6 * REALTIME_RESOURCE_TUNING.economyTickMs;

function hasDisplacedHouseholds(state, factionId, territoryId, districtSites) {
    const now = state.simulationTimeMs;
    if (!Number.isFinite(now)) return false;
    // A real, already commissioned intake can take longer to receive work
    // materials than the decision window. Its original build time stays fixed.
    const projects = districtSites.filter(s => s.kind === SITE.GRANARY && s.status === 'constructing'
        && !s.disabled && !s.decommission && s.hp > 0 && s.civilPlan?.factionId === factionId
        && s.civilPlan.goalId && s.civilPlan.builtAtMs === s.builtAtMs
        && Number.isFinite(s.builtAtMs) && s.builtAtMs <= now);
    // Owner-filtered caller lists deliberately exclude ruins; damageWorldSite
    // clears the owner and retains the former owner and opening/loss stamps.
    return Object.values(state.worldSites?.byId ?? {}).some(s => {
        if (s.kind !== SITE.RESIDENTIAL_BLOCK || s.regionId !== territoryId || s.formerOwnerFactionId !== factionId
            || s.status !== 'ruined' || s.ownerFactionId != null || s.decommission) return false;
        const opened = s.housingOpenedAtMs, lost = s.housingLostAtMs;
        if (!Number.isFinite(opened) || !Number.isFinite(lost) || opened < 0 || opened > lost || lost > now) return false;
        return now - lost <= DISPLACEMENT_WINDOW_MS || projects.some(p =>
            p.builtAtMs >= lost && p.builtAtMs - lost <= DISPLACEMENT_WINDOW_MS);
    });
}

export function needsRationIntakeRecovery(state, factionId, territoryId, town, row, sites) {
    const ration = row?.civilianProvision?.food;
    const demand = ration?.requested;
    if (!(demand > 0) || state.territories?.[territoryId]?.owner !== factionId
        || town?.factionId !== factionId || row.factionId !== factionId
        || (ration.unmet ?? 0) < Math.min(.35,demand*.15) || (town.storage.food ?? 0) >= demand) return false;
    const local = sites.filter(s => s.regionId === territoryId && s.ownerFactionId === factionId);
    const working = local.filter(isWorkingCivicIntakeSite);
    if (working.some(s => (s.kind === SITE.CITY || s.kind === SITE.GRANARY || s.kind === SITE.SUPPLY_DEPOT)
        && getOperationalSettlementWarehouse(state, s.id, factionId, { territoryId }))) return false;
    return working.some(s => s.kind === SITE.RESIDENTIAL_BLOCK) || hasDisplacedHouseholds(state, factionId, territoryId, local);
}
