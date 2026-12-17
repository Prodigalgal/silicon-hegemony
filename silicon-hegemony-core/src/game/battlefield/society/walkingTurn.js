import { movementSpeedMetres } from '../unitLocomotion.js';

export function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

// Store the whole arc, not just this frame's yaw. The rig needs it to alternate
// foot plants consistently at different playback speeds and across ±π.
export function walkingPivot(sim, i) {
    const arc = sim.walkingTurns?.get(i);
    return arc && arc.uid === sim.unitUid[i] && arc.step === sim.stepCount ? arc : null;
}

export function faceWorkPoint(sim, i, heading, dt) {
    const start = sim.yaw[i];
    const angle = normalizeAngle(heading - start);
    const limit = (sim.carryKind?.[i] ? 3 : 3.6) * dt;
    const turns = sim.walkingTurns;
    const previous = turns?.get(i);
    let arc = previous && previous.uid === sim.unitUid[i] && previous.step >= sim.stepCount - 1
        && !previous.done && previous.angle * angle > 0
        && Math.abs(normalizeAngle(previous.start + previous.angle - heading)) < 0.08 ? previous : null;
    if (!arc && Math.abs(angle) > 0.26 && movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 0.13) {
        arc = { start, angle, uid: sim.unitUid[i] };
        turns?.set(i, arc);
    }
    if (arc) {
        arc.step = sim.stepCount;
        arc.done = Math.abs(angle) <= limit;
    } else if (previous) turns.delete(i);
    sim.yaw[i] = normalizeAngle(start + Math.max(-limit, Math.min(limit, angle)));
}

// A carrier brakes along the old course before pivoting. Small corrections
// still happen on the move, so following a curved path doesn't become stop-go.
export function prepareLoadedTurn(sim, i, heading, dt) {
    const arc = sim.walkingTurns?.get(i);
    const continuing = arc && !arc.done && arc.uid === sim.unitUid[i] && arc.step >= sim.stepCount - 1;
    const speed = movementSpeedMetres(sim.vx[i], sim.vy[i]);
    const delta = Math.abs(normalizeAngle(heading - sim.yaw[i]));
    if (speed > 0.13) return delta > 1.25;
    if (!continuing && delta < 0.56) return false;
    sim.vx[i] = sim.vy[i] = 0;
    faceWorkPoint(sim, i, heading, dt);
    return true;
}
