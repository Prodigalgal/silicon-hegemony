import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal } from './autonomyGoalPolicy.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { RESOURCE_TYPES as RESOURCE } from '../../economyResourceCatalog.js';

const CIVIL_SITES = new Set([
    SITE.CITY, SITE.FARMSTEAD, SITE.FARMLAND, SITE.GRANARY, SITE.MATERIAL_WAREHOUSE,
    SITE.SUPPLY_DEPOT, SITE.FUEL_DEPOT, SITE.RESIDENTIAL_BLOCK, SITE.HOSPITAL, SITE.REPAIR_WORKSHOP,
    SITE.CIVILIAN_FACTORY, SITE.SERVER_NODE, SITE.FORESTRY_CAMP, SITE.ORE_MINE, SITE.QUARRY, SITE.COAL_MINE,
    SITE.OIL_WELL, SITE.POWER_PLANT, SITE.SAWMILL, SITE.SMELTER, SITE.REFINERY, SITE.MASONRY_KILN, SITE.MACHINE_WORKS,
    SITE.RAIL_WORKS,
]);
const CIVIL_BUILD_GOALS = new Set([GOAL.BUILD_STRUCTURES, GOAL.PRODUCTION_TARGET]);
const byRuntime = new WeakMap();
export const isCivicWorksite = site => CIVIL_SITES.has(site?.kind);
export const isCivicConstructionGoal = goal => CIVIL_BUILD_GOALS.has(goal?.kind);
export const goalDeadlineAt = goal => goal.deadlineSeconds == null ? Infinity
    : goal.createdAtSec + goal.deadlineSeconds + (goal.pausedDurationSec ?? 0);
const cmpId = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Authority precedes priorities. IDs only break true ties, so slot reuse and
// the order in which a map was restored cannot choose different work.
export function compareCivicGoals(a, b) {
    return Number(b?.source === 'player') - Number(a?.source === 'player')
        || (b?.priority ?? 0) - (a?.priority ?? 0)
        || (a?.createdAtSec ?? 0) - (b?.createdAtSec ?? 0)
        || cmpId(a?.id ?? '', b?.id ?? '');
}

function goalIndex(sim) {
    const prior = byRuntime.get(sim);
    if (prior?.step === sim.stepCount && prior.size === sim.autonomyGoals.size) return prior;
    const bySite = new Map(), byRegion = new Map();
    for (const goal of sim.autonomyGoals?.values() ?? []) {
        if (CIVIL_BUILD_GOALS.has(goal.kind)) {
            for (const id of [...(goal.siteIds ?? []), ...(goal.prerequisiteSiteIds ?? [])]) {
                const old = bySite.get(id);
                if (!old || compareCivicGoals(goal, old) < 0) bySite.set(id, goal);
            }
        }
        if (!isActiveAutonomyGoal(goal)) continue;
        if (goal.kind === GOAL.RESTORE_SETTLEMENT && goal.siteId) {
            const old = bySite.get(goal.siteId);
            if (!old || (isActiveAutonomyGoal(old) && compareCivicGoals(goal, old) < 0)) bySite.set(goal.siteId, goal);
        }
        if (goal.kind === GOAL.RESTORE_SETTLEMENT
            || (goal.kind === GOAL.STOCKPILE_TARGET && [RESOURCE.FOOD, RESOURCE.GRAIN].includes(goal.resourceType))) {
            const key = goal.factionId + '|' + goal.territoryId;
            const old = byRegion.get(key);
            if (!old || compareCivicGoals(goal, old) < 0) byRegion.set(key, goal);
        }
    }
    const result = { step: sim.stepCount, size: sim.autonomyGoals.size, bySite, byRegion };
    byRuntime.set(sim, result);
    return result;
}

// The site stamp survives removal of a historical goal from the bounded
// journal. Older saves without the stamp still recover ownership from siteIds.
function currentSiteStamp(site) {
    const stamp = site.civilPlan;
    return !!stamp && stamp.factionId === site.ownerFactionId && (stamp.expansion ?? 0) === (site.modelExpansion ?? 0)
        && (stamp.builtAtMs == null || stamp.builtAtMs === site.builtAtMs);
}

export function civicWorkAuthor(sim, site) {
    if (!sim?.autonomyGoals?.size || !isCivicWorksite(site)) return null;
    const tagged = currentSiteStamp(site) && sim.autonomyGoals.get(site.civilPlan.goalId);
    if (tagged) return tagged;
    const legacy = goalIndex(sim).bySite.get(site.id);
    return legacy?.factionId === site.ownerFactionId ? legacy : null;
}

export function civicProjectPaused(sim, site) {
    if (!sim?.autonomyGoals || sim.isRemoteReplica || !isCivicWorksite(site) || site.status !== 'constructing') return false;
    const goal = civicWorkAuthor(sim, site);
    if (currentSiteStamp(site)) return !isActiveAutonomyGoal(goal) && goal?.status !== 'completed';
    return Boolean(goal && CIVIL_BUILD_GOALS.has(goal.kind) && !isActiveAutonomyGoal(goal)
        && goal.status !== 'completed');
}

export function civicWorkDirective(sim, site) {
    const goal = civicWorkAuthor(sim, site);
    return isActiveAutonomyGoal(goal) && !civicProjectPaused(sim, site) ? goal : null;
}

export function civicFoodDirective(sim, factionId, regionId) {
    const goal = sim?.autonomyGoals?.size ? goalIndex(sim).byRegion.get(factionId + '|' + regionId) : null;
    return isActiveAutonomyGoal(goal) ? goal : null;
}

export function resumableCivicSites(goal, siteMap) {
    if (goal?.status !== 'cancelled' || goal.source !== 'player' || !isCivicConstructionGoal(goal)) return [];
    return [...(goal.siteIds ?? []), ...(goal.prerequisiteSiteIds ?? [])].filter(id => {
        const site = siteMap?.[id];
        return isCivicWorksite(site) && site.status === 'constructing' && site.ownerFactionId === goal.factionId
            && (!currentSiteStamp(site) || site.civilPlan.goalId === goal.id);
    });
}
