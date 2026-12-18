// All distances are metres and speeds are metres per simulation second.
// The minimum applies to the requested gait, before braking, injury, terrain
// or collision avoidance. It never creates movement in the absence of a goal.
export function travelPace(minimum, maximum, metres, fatigue, near = 0.74, fullAt = 24) {
    if (!(maximum > 0)) return 0;
    const fraction = Math.max(0, Math.min(1, (metres ?? fullAt) / fullAt)) || 0;
    const distance = fraction * fraction * (3 - 2 * fraction);
    const tired = Math.min(1, Math.max(0, fatigue || 0));
    const pace = maximum * (near + (1 - near) * distance) * (1 - 0.34 * tired);
    return Math.min(maximum, Math.max(minimum, pace));
}

export function crewFatigue(sim, crew) {
    if (!crew) return 0;
    let peak = 0;
    for (const seat of crew.members) {
        if (seat && (seat.phase === 'seated' || seat.phase === 'stationed') && sim.unitUid[seat.index] === seat.uid) {
            peak = Math.max(peak, sim.fatigue[seat.index] || 0);
        }
    }
    return peak;
}
