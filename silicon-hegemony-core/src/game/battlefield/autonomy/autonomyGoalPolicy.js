export const AUTONOMY_GOAL_KINDS = Object.freeze({
    HOLD_LINE: 'hold_line',
    RESTORE_SETTLEMENT: 'restore_settlement',
    STOCKPILE_TARGET: 'stockpile_target',
    BUILD_STRUCTURES: 'build_structures',
    FORTIFY_REGION: 'fortify_region',
    DEMOLISH_STRUCTURES: 'demolish_structures',
    PRODUCTION_TARGET: 'production_target',
    HOLD_REGION: 'hold_region',
    PATROL_REGION: 'patrol_region',
    ASSAULT_REGION: 'assault_region',
    WITHDRAW_REGION: 'withdraw_region',
    FOUND_SETTLEMENT: 'found_settlement',
    EQUIPMENT_TARGET: 'equipment_target',
    CONNECT_RAIL: 'connect_rail',
    AIR_PATROL_REGION: 'air_patrol_region',
    NAVAL_PATROL_REGION: 'naval_patrol_region',
    RECON_REGION: 'recon_region',
});

export function readAutonomyGoalCommand(command) {
    const { operation, goalId, kind, from, to, forceRatio, territoryId, siteId,
        priority, deadlineSeconds, holdSeconds, foodTarget, cargoBudget, moneyBudget,
        regionIds, siteKind, count, resourceType, targetOutput, outputDelta, allowNewCapacity,
        equipmentKind, stockTarget, requestId, expectedRevision } = command;
    return { operation, goalId, kind, from, to, forceRatio, territoryId, siteId,
        priority, deadlineSeconds, holdSeconds, foodTarget, cargoBudget, moneyBudget,
        regionIds, siteKind, count, resourceType, targetOutput, outputDelta, allowNewCapacity,
        equipmentKind, stockTarget, requestId, expectedRevision };
}

export function isActiveAutonomyGoal(goal) {
    return goal?.status === 'active' || goal?.status === 'blocked';
}

export function describeAutonomyGoal(goal) {
    const { freightPlan, freightRetry: _freightRetry, productionSamples: _samples, ...fields } = goal;
    const leg = freightPlan?.legs[Math.max(0, freightPlan.legIndex)];
    return {
        ...fields,
        ...(goal.line ? { line: goal.line.map(point => [...point]) } : {}),
        ...(goal.regionIds ? { regionIds: [...goal.regionIds] } : {}),
        ...(goal.siteIds ? { siteIds: [...goal.siteIds] } : {}),
        ...(goal.prerequisiteSiteIds ? { prerequisiteSiteIds: [...goal.prerequisiteSiteIds] } : {}),
        ...(goal.missingPrerequisites ? { missingPrerequisites: goal.missingPrerequisites.map(row => ({ ...row,
            ...(row.ids ? { ids: [...row.ids] } : {}) })) } : {}),
        ...(goal.corpsIds ? { corpsIds: [...goal.corpsIds] } : {}),
        ...(leg ? { freight: {
            resource: freightPlan.resource, amount: freightPlan.amount,
            stage: freightPlan.hold ? 'at_relay' : freightPlan.stage ?? 'in_transit',
            completedLegs: freightPlan.visited.length + Math.max(0, freightPlan.legIndex + Number(Boolean(freightPlan.hold))),
            totalLegs: freightPlan.visited.length + freightPlan.legs.length,
            from: leg.originTerritory, to: leg.targetTerritory, mode: leg.transportMode,
            destination: freightPlan.destinationId,
        } } : {}),
        attempts: goal.attempts.map(attempt => ({ ...attempt })),
    };
}

export function setAutonomyGoalStatus(sim, goal, status, reason) {
    if (goal.status === status && goal.reason === reason) return;
    goal.status = status;
    goal.reason = reason;
    goal.updatedAtSec = sim.simTimeSec;
    sim.summaryRevision++;
}

export function recordAutonomyAttempt(sim, goal, action, result, targetId = null) {
    const previous = goal.attempts[0];
    if (previous?.action === action && previous.result === result && previous.targetId === targetId) return;
    goal.attempts.unshift({ action, result, targetId, atSec: sim.simTimeSec });
    goal.attempts.length = Math.min(goal.attempts.length, 6);
    sim.summaryRevision++;
}

export function recordEquipmentObjectiveResult(sim, goalId, success) {
    const goal = goalId ? sim.autonomyGoals?.get(goalId) : null;
    if (!goal || goal.kind !== AUTONOMY_GOAL_KINDS.EQUIPMENT_TARGET) return;
    goal.pendingCount = Math.max(0, goal.pendingCount - 1);
    if (success) goal.completedCount++;
    sim.summaryRevision++;
}

export function settlementAutonomyGoal(sim, factionId, regionId) {
    for (const goal of sim.autonomyGoals?.values() ?? []) {
        if ([AUTONOMY_GOAL_KINDS.RESTORE_SETTLEMENT, AUTONOMY_GOAL_KINDS.STOCKPILE_TARGET].includes(goal.kind)
            && goal.factionId === factionId
            && goal.territoryId === regionId && isActiveAutonomyGoal(goal)) return goal;
    }
    return null;
}
