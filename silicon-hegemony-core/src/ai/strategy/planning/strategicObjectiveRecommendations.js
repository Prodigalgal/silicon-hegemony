import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal } from '../../../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { getBattlefieldSimulation } from '../../../game/battlefield/battlefieldRegistry.js';
import { forecastSettlementFood } from '../../../game/battlefield/logistics/settlementSupplyForecast.js';
import { districtRecoveryNeeds, regionalMedicalPriority } from '../../../game/battlefield/simulation/humanCostLedger.js';
import { isCoordinatedCivicGoal, projectedCivicFreight, rankCivicGoals } from './civilianPriorityCoordination.js';
import { recommendTownMilling } from './civilianMillingPlanning.js';
import { recommendCivicSparePartsWorkshop } from './civilianPartsPlanning.js';
import { planCivilianPowerFallback } from './civilianPowerPlanning.js';
import { querySovereigntyAtPlane } from '../../../game/sovereignty/sovereigntyField.js';

export function recommendStrategicObjectives(state, factionId, summary, {
    homelandThreats, suggestedCitySpot, suggestedBuild, expansion, ownTotals, primaryAnchor, offensiveTarget, collectCivicRanking,
}) {
    const recommendations = [];
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const hasLocalGoals = sim?.autonomyGoals && (!sim.isRemoteReplica || sim.isLocalWorkerReplica);
    const current = [...(hasLocalGoals ? sim.autonomyGoals.values() : summary?.autonomyGoals ?? [])]
        .filter(goal => goal.factionId === factionId && isActiveAutonomyGoal(goal));
    const regionAt = point => point?.every(Number.isFinite) ? querySovereigntyAtPlane(state, ...point).regionId : null;
    const offer = (kind, territoryId, fields, reason, priority = 2) => {
        if (!territoryId || current.some(goal => goal.kind === kind && (goal.regionIds ?? [goal.territoryId]).includes(territoryId)
            && goal.siteKind === fields.siteKind && goal.resourceType === fields.resourceType)) return;
        recommendations.push({ type: 'AUTONOMY_GOAL', kind, territoryId, priority, ...fields, reason });
    };
    const inbound = projectedCivicFreight(sim,state,factionId);
    const support = regionalMedicalPriority(sim, state, factionId);
    if (support) offer(GOAL.STOCKPILE_TARGET, support.territoryId,
        { resourceType: support.resourceType, stockTarget: support.stockTarget }, '为有待收治人员的医院补充粮药', 3);
    for (const recovery of districtRecoveryNeeds(sim,state,factionId)) {
        const before = recommendations.length;
        offer(recovery.kind,recovery.territoryId,{siteKind:recovery.siteKind,count:recovery.count},
            recovery.reason,recovery.priority);
        if (!collectCivicRanking && recommendations.length>before) break;
    }
    const milling = recommendTownMilling(state, factionId, current);
    if (milling) {
        const {kind, territoryId, reason, priority, ...fields} = milling;
        offer(kind, territoryId, fields, reason, priority);
    }
    const parts = recommendCivicSparePartsWorkshop(state,factionId,current);
    if (parts) {
        const {kind, territoryId, priority, reason, ...fields}=parts;
        offer(kind,territoryId,fields,reason,priority);
    }
    const power = planCivilianPowerFallback(state,factionId,current);
    if (power) {
        const {kind,territoryId,reason,priority,...fields} = power;
        offer(kind,territoryId,fields,reason,priority);
    }
    const threatened = homelandThreats[0];
    const anchor = threatened?.threatenedSitePos ?? primaryAnchor;
    const guardRegion = regionAt(anchor);
    if (state.territories?.[guardRegion]?.owner === factionId && (threatened || (ownTotals.loose ?? 0) >= 14)) {
        offer(GOAL.HOLD_REGION, guardRegion, {}, threatened ? `保卫${threatened.threatenedSiteName}` : '为核心聚落维持区域守备', threatened ? 3 : 1);
    }
    if (!threatened && offensiveTarget) {
        offer(GOAL.ASSAULT_REGION, regionAt(offensiveTarget.pos), {}, offensiveTarget.reason);
    }
    const towns = state.totalWarSandbox?.settlements;
    const needs = [];
    for (const id of towns?.byFactionId?.[factionId] ?? []) {
        const town = towns.byId[id];
        if (!town || state.territories?.[town.territoryId]?.owner !== factionId) continue;
        const economy = state.totalWarSandbox.economy?.bySettlementId?.[id];
        const forecast = forecastSettlementFood(town, economy, inbound.get(id+':food'));
        const current = town.storage?.food ?? 0;
        if (forecast.shortage > 0 && Number.isFinite(forecast.depletionSec)) {
            needs.push({ territoryId: town.territoryId, current, ...forecast });
        }
    }
    needs.sort((a,b) => a.depletionSec - b.depletionSec || b.shortage - a.shortage || a.territoryId.localeCompare(b.territoryId));
    for (const need of needs) {
        const before = recommendations.length;
        offer(GOAL.RESTORE_SETTLEMENT, need.territoryId,
            { foodTarget: Math.min(1000, Math.ceil(need.current + need.timely + need.shortage)) }, '按消耗与预计到货优先补充将断粮的城镇', 3);
        if (!collectCivicRanking && recommendations.length > before) break;
    }
    if (expansion && suggestedCitySpot) {
        const proposalRegion = regionAt(suggestedCitySpot);
        const occupied = Object.values(state.worldSites?.byId ?? {}).some(site => site.kind === 'city'
            && site.regionId === proposalRegion && site.status !== 'unbuilt' && site.status !== 'ruined');
        const owner = state.territories?.[proposalRegion]?.owner;
        if (!occupied && (!owner || owner === factionId)) offer(GOAL.FOUND_SETTLEMENT, proposalRegion, {}, '在边疆地区建立新聚落');
    }
    if (suggestedBuild) {
        const { need, spot } = suggestedBuild;
        const regionId = regionAt(spot);
        if (state.territories?.[regionId]?.owner === factionId) {
            offer(GOAL.BUILD_STRUCTURES, regionId, { siteKind: need.kind, count: 1 }, need.reason);
        }
    }
    if (collectCivicRanking) {
        collectCivicRanking(rankCivicGoals(state,factionId,recommendations,current,inbound));
        return recommendations.filter(goal=>!isCoordinatedCivicGoal(goal)).slice(0,3);
    }
    return recommendations.slice(0, 3);
}
