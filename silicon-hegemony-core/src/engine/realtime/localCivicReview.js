import { CIVILIAN_TECH_IDS } from '../../game/technologyCatalog.js';
import { isCoordinatedCivicGoal } from '../../ai/strategy/planning/civilianPriorityCoordination.js';

const RESEARCH_REASONS = new Set(['civil_services_shortage', 'civil_crisis_stability', 'power_shortage',
    'freight_shortage', 'digital_industry_shortage', 'digital_research_prerequisite', 'freight_research_prerequisite']);
const RESEARCH_BLOCKS = new Set(['research_in_progress', 'missing_prerequisites', 'completed']);
const GOAL_REASONS = {
    restore_settlement: 'food_supply', stockpile_target: 'stock_shortage', production_target: 'production_shortage',
};
const SITE_REASONS = { hospital: 'restoring_clinic', residential_block: 'housing_pressure', power_plant: 'grid_gap' };

export function localCivicReview({ missionResult, researchSelection, researchResult, researchCandidate }) {
    // Build from the admitted intent, never retain planner prose or external payloads.
    for (const [items, status] of [[missionResult.accepted, 'accepted'], [missionResult.rejected, 'rejected']]) {
        const result = items.find(item=>isCoordinatedCivicGoal(item.intent));
        if (!result) continue;
        const { kind, resourceType, siteKind } = result.intent;
        const goalId = result.directResult?.goalId;
        return {
            kind, status,
            ...(resourceType ? { resourceType } : {}),
            ...(siteKind ? { siteKind } : {}),
            ...(typeof goalId === 'string' && /^goal_[0-9]+$/.test(goalId) ? { goalId } : {}),
            reasonCode: kind === 'build_structures' ? SITE_REASONS[siteKind] ?? 'civic_capacity' : GOAL_REASONS[kind],
            ...(status === 'rejected' ? { blockedReasonCode: 'not_admitted' } : {}),
        };
    }
    if (CIVILIAN_TECH_IDS.includes(researchSelection)) {
        const reasonCode = researchCandidate?.technologyId === researchSelection && RESEARCH_REASONS.has(researchCandidate.reason)
            ? researchCandidate.reason : 'research_progression';
        return {
            kind: 'research', technologyId: researchSelection, reasonCode,
            status: researchResult?.ok ? 'accepted' : 'rejected',
            ...(!researchResult?.ok ? {
                blockedReasonCode: RESEARCH_BLOCKS.has(researchResult?.reason) ? researchResult.reason : 'not_admitted',
            } : {}),
        };
    }
    return { kind: 'none', status: 'not_selected', reasonCode: 'no_new_goal' };
}
