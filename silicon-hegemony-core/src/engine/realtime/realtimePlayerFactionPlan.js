import { isLlmStrategyEnabled } from '../../ai/policy/aiControlSwitches.js';
import { ensureBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { executeAutonomyGoal } from '../../game/battlefield/autonomy/autonomyGoals.js';
import { ACTION_TYPES } from '../../game/constants.js';
import { resolveFactionPlan } from '../../ai/strategy/factionPlanOptions.js';
import { ensureTheaterStaffRoot } from '../../game/theaterStaffSystem.js';
import { applyAiResearchSelection } from './realtimeDecisionRecords.js';

const REJECTION_TEXT = Object.freeze({
    unauthorized_plan: '该方案不属于当前阵营或战局已结束。',
    expired_plan: '候选方案已过期，请重新获取。',
    stale_plan: '候选方案的执行条件已变化，请重新获取。',
});

function reject(reason) {
    return { ok: false, errors: [reason] };
}

export function applyPlayerFactionPlan(state, factionId, { selection, endpoint }) {
    const resolved = resolveFactionPlan(state, factionId, selection);
    if (!resolved.ok) return reject(REJECTION_TEXT[resolved.code]);

    const { option, decision } = resolved;
    const staff = state.theaterStaffByFactionId?.[factionId];
    const scopes = staff?.endpointPlanScopes;
    if (endpoint && !isLlmStrategyEnabled(state)) return reject('此战局的端点策略已关闭。');
    if (endpoint && (!option.scope || !Array.isArray(scopes) || !scopes.includes(option.scope)
        || selection.endpointGrantRevision !== (staff?.endpointGrantRevision ?? 0))) {
        return reject('该方案超出端点授权范围，或授权已变更。');
    }
    const planKey = JSON.stringify([selection.sessionId, selection.issuedAtMs, selection.optionId]);
    if (staff?.appliedFactionPlans?.[planKey] != null) return reject('该候选方案已执行。');

    const directOp = { type: ACTION_TYPES.APPLY_FACTION_PLAN, optionId: option.id, scope: option.scope, endpoint };
    if (option.technologyId) {
        const research = applyAiResearchSelection(state, factionId, decision);
        if (!research?.ok) return reject('当前无法启动候选科技。');
        directOp.technologyId = option.technologyId;
    } else if (option.order) {
        const sim = ensureBattlefieldSimulation(state);
        if (!sim) return reject('当前战局未启用动态像素沙盒战场。');
        const result = executeAutonomyGoal(sim, state, factionId, {
            ...option.order, requestId: `plan:${selection.issuedAtMs}:${selection.optionId}`,
        }, { actor: endpoint ? 'endpoint' : 'player', grantRevision: selection.endpointGrantRevision });
        if (!result.ok) return reject(result.error || '候选行动执行失败。');
        state.battlefieldSummary = sim.buildSummarySnapshot();
        Object.assign(directOp, { goalId: result.goalId, revision: result.goal.revision,
            requestId: result.goal.requestId, status: result.goal.status });
    } else {
        return reject('该方案不包含可执行行动。');
    }

    const now = state.simulationTimeMs ?? 0;
    const appliedFactionPlans = Object.fromEntries(Object.entries(staff?.appliedFactionPlans ?? {})
        .filter(([, expiresAtMs]) => expiresAtMs >= now));
    appliedFactionPlans[planKey] = selection.expiresAtMs;
    ensureTheaterStaffRoot(state)[factionId] = { ...staff, appliedFactionPlans };
    return { ok: true, directOp };
}
