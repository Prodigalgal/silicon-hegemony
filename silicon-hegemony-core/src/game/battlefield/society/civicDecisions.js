// Last semantic decision, not one entry per movement tick. This is a
// read-only explanation of what the authoritative job state already did.
export function civicDecision(sim, unit, details) {
    const decisions = sim.civicDecisions;
    if (!decisions) return;
    const prior = decisions.get(unit);
    const uid = sim.unitUid[unit];
    const values = { reason: details.reason, next: details.next,
        targetId: details.targetId ?? null, previousTargetId: details.previousTargetId ?? null,
        goalId: details.goalId ?? null, targetKind: details.targetKind ?? 'site',
        travelMetres: Number.isFinite(details.travelMetres) ? Math.round(details.travelMetres) : null,
        ...(details.routeRevision ? { routeRevision: details.routeRevision } : {}) };
    if (prior?.uid === uid && Object.keys(values).length + 2 === Object.keys(prior).length
        && Object.keys(values).every(key => values[key] === prior[key])) return;
    decisions.set(unit, { uid, ...values, atSec: Math.round(sim.simTimeSec * 10) / 10 });
    sim.summaryRevision++;
}

export function currentCivicDecision(sim, unit) {
    const entry = sim.civicDecisions?.get(unit);
    return entry?.uid === sim.unitUid[unit] ? entry : null;
}

export function civicWorkRouteKey(state) {
    return (state?.campaignMap?.sandboxTerrainRevision ?? 0) + ':' + (state?.worldSites?.structureRevision ?? 0);
}

export function recentlyUnreachableWorksite(sim, state, unit, siteId) {
    const decision = currentCivicDecision(sim, unit);
    const deferred = decision?.reason === 'work_approach_stalled';
    return (decision?.reason === 'work_route_cut' || deferred) && decision.next === 'seek_available_work' && decision.targetId === siteId
        && decision.routeRevision === civicWorkRouteKey(state)
        && sim.simTimeSec - decision.atSec < (deferred ? 22 + sim.unitUid[unit] % 5 : 12);
}
