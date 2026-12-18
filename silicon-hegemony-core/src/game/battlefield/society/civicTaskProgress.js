import { CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { civicDecision, civicWorkRouteKey } from './civicDecisions.js';

const observedBySim = new WeakMap();
const retrySec = 16;
const releaseSec = 34;
const SAMPLE_SEC = 0.8;

// Navigation evidence only. Active labor, handoffs and honest queues are kept
// by their own authoritative phases; this watchdog never steps their timers.
export function observeCivicTravel(sim, i, key, { waiting = false, phaseProgress = 0 } = {}) {
    let records = observedBySim.get(sim);
    if (!records) observedBySim.set(sim, records = new Map());
    if (waiting) {
        records.delete(i);
        return 'held';
    }
    const now = sim.simTimeSec, uid = sim.unitUid[i];
    let record = records.get(i);
    const x = sim.x[i], y = sim.y[i], gx = sim.goalX[i], gy = sim.goalY[i];
    const distance = movementDistanceMetres(gx - x, gy - y);
    if (!Number.isFinite(distance) || !Number.isFinite(now)) return 'held';
    if (!record || record.uid !== uid || record.key !== key || now < record.seen || now - record.seen > 2) {
        record = { uid, key, seen: now, sample: now, at: now, x, y, gx, gy, distance, phaseProgress, retried: false };
        records.set(i, record);
        return 'moving';
    }
    record.seen = now;
    if (now - record.sample >= SAMPLE_SEC) {
        record.sample = now;
        const moved = movementDistanceMetres(x - record.x, y - record.y);
        const reaimed = movementDistanceMetres(gx - record.gx, gy - record.gy) > 1;
        if ((!reaimed && distance < record.distance - 0.25) || moved > 1 || phaseProgress > record.phaseProgress + 0.12) {
            Object.assign(record, { at: now, x, y, gx, gy, distance, phaseProgress, retried: false });
        } else if (reaimed) {
            Object.assign(record, { gx, gy, distance });
        }
    }
    if (now - record.at >= releaseSec) {
        records.delete(i);
        return 'defer';
    }
    if (!record.retried && now - record.at >= retrySec) {
        record.retried = true;
        sim._societyPathByUnit?.delete(i);
        sim._sitePathByUnit?.delete(i);
        return 'replan';
    }
    return 'moving';
}

export function deferUnloadedCivicTarget(frame, i, siteId, { training = false } = {}) {
    const { sim } = frame;
    // Never use this to discard a worker's carried box or a citizen's cargo.
    if (sim.carryKind[i] !== CARRY_KINDS.NONE) return false;
    sim.taskState[i] = TASK.IDLE;
    sim.taskTargetSiteId[i] = null;
    sim.taskTimer[i] = 0;
    sim.goalX[i] = sim.x[i];
    sim.goalY[i] = sim.y[i];
    sim.wanderTimer[i] = 0;
    sim._societyPathByUnit?.delete(i);
    sim._sitePathByUnit?.delete(i);
    sim.civicWorkStands?.delete(i);
    if (!training && frame.jobAssignCount?.has(siteId)) {
        frame.jobAssignCount.set(siteId, Math.max(0, frame.jobAssignCount.get(siteId) - 1));
    }
    civicDecision(sim, i, { reason: 'work_approach_stalled', next: 'seek_available_work', targetId: siteId,
        routeRevision: civicWorkRouteKey(frame.state) });
    return true;
}
