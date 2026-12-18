import { BUILDABLE_SITE_COST_MAP as COST, WORLD_SITE_KINDS as SITE } from '../../../game/sovereignty/worldSiteCatalog.js';
import { getCivicConstructionStatus } from '../../../game/civicPrerequisites.js';
import { getFactionEraIndex } from '../../../game/eraCatalog.js';
import { availableCivicPlanningCash } from './civilianPriorityCoordination.js';
import { AUTONOMY_GOAL_KINDS as GOAL } from '../../../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { isWorkingCivicIntakeSite, needsRationIntakeRecovery } from '../../../game/civilianRationIntakePolicy.js';

// A completed granary adds actual processing slots. Do not treat its funding,
// construction, grain stock, or an in-flight truck as newly available rations.
export function recommendTownMilling(state, factionId, active) {
    const faction = state.factions?.[factionId], towns = state.totalWarSandbox?.settlements;
    if (!state.pixelSandboxEnabled || !faction || !towns
        || availableCivicPlanningCash(state, factionId, active) < COST[SITE.GRANARY]) return null;
    const rows = state.totalWarSandbox.economy?.bySettlementId ?? {};
    const sites = Object.values(state.worldSites?.byId ?? {});
    const candidates = [];
    for (const id of towns.byFactionId?.[factionId] ?? []) {
        const town = towns.byId[id], row = rows[id], region = town?.territoryId;
        if (!region || state.territories?.[region]?.owner !== factionId || town.factionId !== factionId
            || row?.factionId !== factionId) continue;
        const provision = row.civilianProvision?.food;
        const demand = provision?.requested;
        if (!(demand > 0)) continue;
        const local = sites.filter(s => s.regionId === region && s.ownerFactionId === factionId && !s.decommission);
        if (local.some(s => s.kind === SITE.GRANARY && (s.status === 'constructing' || s.status === 'operational'))
            || active.some(g => g.kind === GOAL.BUILD_STRUCTURES && g.siteKind === SITE.GRANARY
                && (g.regionIds ?? [g.territoryId]).includes(region))) continue;

        const city = local.find(s => s.kind === SITE.CITY && isWorkingCivicIntakeSite(s));
        // A closed civic terminal can cut both farm intake and incoming
        // freight before a mill records any full cycles. Do not demand
        // evidence that cannot exist until actual storage is restored.
        const emergency = !city && needsRationIntakeRecovery(state,factionId,region,town,row,local);
        if (!emergency) {
            if (!city || !(provision.fullMillCycles >= 2) || !(town.storage.grain >= demand)
                || town.storage.food >= 2 * demand) continue;
            // One small arriving load can occupy the old mill for two cycles and
            // then leave it idle. Require actual stock or a longer proved gap.
            if (town.storage.grain < 4 * demand && provision.fullMillCycles < 6) continue;
        }
        if (!getCivicConstructionStatus(state, factionId, SITE.GRANARY, getFactionEraIndex(faction), region).ready) continue;
        candidates.push({region, emergency, deficit:emergency ? provision.unmet : demand - (row.production?.food ?? 0)});
    }
    const next = candidates.sort((a,b) => Number(b.emergency)-Number(a.emergency)
        || b.deficit-a.deficit || a.region.localeCompare(b.region))[0];
    return next && {kind: GOAL.BUILD_STRUCTURES, territoryId: next.region, siteKind: SITE.GRANARY, count: 1,
        priority: 3, reason:next.emergency ? '仍有居民的缺粮城镇已失去接粮点，先恢复真实收储与加工'
            : '本镇连续满负荷加工后仍缺口粮，建设粮仓增加实际加工工位'};
}
