import { assessFactionStrategicSituation } from './sandboxStrategicAi.js';
import { hashSeedToUint32 } from '../../game/campaignMap/campaignMapPrng.js';
import { selectNextTechnologyForFaction } from './localCommandPlanner.js';
import { isLlmStrategyEnabled } from '../policy/aiControlSwitches.js';
import { getTechnologyProfile } from '../../game/technologyCatalog.js';
import { calculateResearchOutput, getAvailableTechnologyIds, getTechnologyAvailability } from '../../game/technologySystem.js';
import { REALTIME_RESOURCE_TUNING } from '../../game/constants.js';
import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal } from '../../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { defaultObjectiveBudget } from '../../game/battlefield/autonomy/regionalObjectives.js';
import { isStrategicGoalInput } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';

const PLAN_VALIDITY_MS = 90_000;

export const PLAYER_ENDPOINT_PLAN_SCOPES = Object.freeze(['research', 'construction', 'logistics', 'defense']);

const PLAN_SCOPE_BY_TYPE = Object.freeze({
    RESEARCH: 'research',
    [GOAL.BUILD_STRUCTURES]: 'construction',
    [GOAL.DEMOLISH_STRUCTURES]: 'construction',
    [GOAL.FOUND_SETTLEMENT]: 'construction',
    [GOAL.PRODUCTION_TARGET]: 'construction',
    [GOAL.FORTIFY_REGION]: 'defense',
    [GOAL.HOLD_REGION]: 'defense',
    [GOAL.PATROL_REGION]: 'defense',
    [GOAL.RESTORE_SETTLEMENT]: 'logistics',
});

const GOAL_REQUIREMENTS = Object.freeze({
    [GOAL.BUILD_STRUCTURES]: ['区域仍由本势力控制', '建筑时代和科研前置可用', '预算、材料和用地满足开工条件'],
    [GOAL.FOUND_SETTLEMENT]: ['区域允许拓城', '预算和本地可用人员满足条件'],
    [GOAL.HOLD_REGION]: ['己方区域', '可达岗位和可用预备力量'],
    [GOAL.RESTORE_SETTLEMENT]: ['己方定居点、可用载具和物资'],
});

function estimateResearchMs(state, faction, factionId, technologyId) {
    const cost = getTechnologyProfile(technologyId)?.cost;
    if (!Number.isFinite(cost)) return null;
    const remaining = Math.max(0, cost - (faction.technology?.progressByTechnologyId?.[technologyId] ?? 0));
    const interval = REALTIME_RESOURCE_TUNING.researchTickMs;
    const gain = calculateResearchOutput(state, factionId) * interval / 10_000;
    return gain > 0 ? Math.max(1, Math.ceil(remaining / gain)) * interval : null;
}

function selectAvailablePlanTechnology(faction, state) {
    if (faction.technology?.researching) return null;
    const preferred = selectNextTechnologyForFaction(faction, state);
    if (preferred && getTechnologyAvailability(faction, preferred, state).available) return preferred;
    return getAvailableTechnologyIds(faction, state)
        .map((id) => getTechnologyProfile(id))
        .filter(Boolean)
        .sort((left, right) => (left.cost ?? 0) - (right.cost ?? 0) || String(left.id).localeCompare(String(right.id)))[0]?.id ?? null;
}

export function buildFactionPlanOptions(state, factionId) {
    const faction = state.factions?.[factionId];
    if (!state.pixelSandboxEnabled || !faction || faction.isDefeated || faction.eliminated) return [];

    const summary = state.battlefieldSummary;
    const situation = summary && assessFactionStrategicSituation(state, factionId, summary, null, {
        includeOffensiveDirectives: false,
    });
    const options = [{ id: 'continue', type: 'CONTINUE', scope: null, moneyCost: 0 }];
    const cash = Math.max(0, (faction.money ?? 0) - (faction.reservedMoney ?? 0));
    const activeGoals = (summary?.autonomyGoals ?? []).filter(goal => goal.factionId === factionId && isActiveAutonomyGoal(goal));
    for (const { reason, ...order } of situation?.recommendedDirectives ?? []) {
        if (!isStrategicGoalInput(order)) continue;
        const moneyCost = defaultObjectiveBudget(state, factionId, order, order);
        if (cash < moneyCost) continue;
        options.push({
            id: `order-${hashSeedToUint32(JSON.stringify(order)).toString(36)}`,
            type: order.type,
            scope: PLAN_SCOPE_BY_TYPE[order.kind] ?? null,
            moneyCost,
            regionId: order.territoryId ?? null, entityId: null,
            estimatedDurationMs: null,
            durationBasis: 'depends_on_units_and_route',
            requirements: GOAL_REQUIREMENTS[order.kind] ?? [],
            order,
            reason,
        });
    }
    const settlements = state.totalWarSandbox?.settlements;
    const recoveryCandidates = (settlements?.byFactionId?.[factionId] ?? []).map(id => settlements.byId[id])
        .filter(site => site && state.territories?.[site.territoryId]?.owner === factionId && (site.storage?.food ?? 0) < 12
            && !activeGoals.some(goal => goal.territoryId === site.territoryId)
            && !options.some(option => option.order?.kind === GOAL.RESTORE_SETTLEMENT && option.regionId === site.territoryId));
    for (const town of recoveryCandidates.slice(0, 2)) {
        options.push({
            id: `goal-recovery-${town.territoryId}`, type: 'AUTONOMY_GOAL', scope: 'logistics', moneyCost: 0,
            regionId: town.territoryId, reason: '城市缺粮，授权本地调度持续组织补给',
            estimatedDurationMs: null, requirements: ['己方定居点、可用载具和物资'],
            order: { type: 'AUTONOMY_GOAL', kind: GOAL.RESTORE_SETTLEMENT, territoryId: town.territoryId },
        });
    }
    const technologyId = selectAvailablePlanTechnology(faction, state);
    if (technologyId) {
        options.push({
            id: `research-${technologyId}`, type: 'RESEARCH', scope: PLAN_SCOPE_BY_TYPE.RESEARCH, moneyCost: 0, technologyId,
            entityId: technologyId,
            regionId: null,
            estimatedDurationMs: estimateResearchMs(state, faction, factionId, technologyId),
            durationBasis: 'current_research_output',
            requirements: ['科研队列空闲', '当前科技的前置条件已满足'],
        });
    }
    return options;
}

export function issueFactionPlanSelection(state, factionId, options, reply) {
    const option = options.find(({ id }) => id === reply?.optionId);
    if (!option) return null;
    const issuedAtMs = state.simulationTimeMs ?? 0;
    return {
        factionId,
        sessionId: state.battlefieldSessionId,
        issuedAtMs,
        expiresAtMs: issuedAtMs + PLAN_VALIDITY_MS,
        endpointGrantRevision: state.theaterStaffByFactionId?.[factionId]?.endpointGrantRevision ?? 0,
        optionId: option.id,
        order: option.order ?? null,
        reasoningSummary: typeof reply.reasoningSummary === 'string' ? reply.reasoningSummary.trim().slice(0, 500) : '',
    };
}

export function resolveEndpointFactionPlan(state, factionId, selection) {
    const faction = state.factions?.[factionId];
    if (state.gameStatus !== 'realtime_running' || !isLlmStrategyEnabled(state)
        || !faction || faction.isHuman) {
        return { ok: false, code: 'unauthorized_plan' };
    }
    return resolveFactionPlan(state, factionId, selection);
}

export function resolveFactionPlan(state, factionId, selection) {
    const faction = state.factions?.[factionId];
    if (state.gameStatus !== 'realtime_running' || !faction || faction.isDefeated || faction.eliminated
        || selection?.factionId !== factionId) {
        return { ok: false, code: 'unauthorized_plan' };
    }
    const now = state.simulationTimeMs ?? 0;
    if (selection.sessionId !== state.battlefieldSessionId || !Number.isFinite(selection.issuedAtMs)
        || now < selection.issuedAtMs || now > selection.expiresAtMs
        || selection.expiresAtMs !== selection.issuedAtMs + PLAN_VALIDITY_MS) {
        return { ok: false, code: 'expired_plan' };
    }
    const option = buildFactionPlanOptions(state, factionId).find(({ id }) => id === selection.optionId);
    if (!option || (option.order && !isStrategicGoalInput(option.order))
        || JSON.stringify(option.order ?? null) !== JSON.stringify(selection.order)) {
        return { ok: false, code: 'stale_plan' };
    }
    return {
        ok: true,
        option,
        decision: {
            reasoningSummary: selection.reasoningSummary || option.reason || (option.technologyId ?? '维持当前部署'),
            ...(option.order ? { commandIntents: [option.order] } : {}),
            ...(option.technologyId ? { researchSelection: option.technologyId } : {}),
        },
    };
}
