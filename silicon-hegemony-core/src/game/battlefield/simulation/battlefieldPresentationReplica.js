import { BATTLEFIELD_STEP_DT } from '../battlefieldCatalog.js';
import { hydrateBattlefieldSnapshot } from './battlefieldSnapshot.js';
import { restoreFieldCoverAssignments } from '../../../ai/tactics/fieldCoverAi.js';

const POSE_CHANNELS = [
    ['x', 'prevX'], ['y', 'prevY'], ['yaw', 'prevYaw'], ['stridePhase', 'prevStridePhase'],
    ['groundTravel', 'prevGroundTravel'], ['groundTurn', 'prevGroundTurn'],
];

// This object is a presentation copy only. Commands, save data and time are owned by the worker.
export function applyBattlefieldPresentation(sim, frame, { sentAt, receivedAt, game, snap = false }) {
    const previousAt = sim._workerPresentationAt;
    const interval = previousAt == null ? 0 : sentAt - previousAt;
    const canBlend = !snap && interval > 0 && interval <= 300 && sim.stepCount < frame.state.stepCount;
    const count = frame.unitLength;
    const previousCount = sim._workerPresentationSlots ?? count;
    const oldUid = canBlend ? sim.unitUid.slice(0, count) : null;
    const oldMotion = canBlend ? POSE_CHANNELS.map(([current]) => sim[current]?.slice(0, count)) : [];
    const beforeVisits = canBlend ? sim.residentialVisits : null;
    hydrateBattlefieldSnapshot(sim, frame);
    if (count < previousCount) sim.alive.fill(0, count, previousCount);
    if (canBlend) {
        for (let i = 0; i < count; i++) {
            if (!sim.alive[i] || !oldUid[i] || oldUid[i] !== sim.unitUid[i]) continue;
            for (let j = 0; j < POSE_CHANNELS.length; j++) {
                const prev = POSE_CHANNELS[j][1];
                if (oldMotion[j] && sim[prev]) sim[prev][i] = oldMotion[j][i];
            }
        }
        for (const [unit, visit] of sim.residentialVisits) {
            const old = beforeVisits.get(unit);
            if (old?.unitUid === visit.unitUid && old.siteId === visit.siteId) visit.prevDoorOpen = old.doorOpen;
        }
    }
    sim._workerPresentationAt = sentAt;
    sim._workerPresentationSlots = count;
    sim._workerReceivedAt = receivedAt;
    sim._workerBlendMs = canBlend ? Math.min(150, Math.max(25, interval)) : 0;
    sim._lastStateRef = game;
    sim._syncSiteSpatialCache(game);
    sim._rebuildSpatialHash();
    restoreFieldCoverAssignments(sim, frame.coverAssignments);
    sampleBattlefieldPresentation(sim, receivedAt, snap);
}

export function sampleBattlefieldPresentation(sim, nowMs, paused) {
    if (!sim?.isLocalWorkerReplica) return;
    const duration = sim._workerBlendMs ?? 0;
    const alpha = paused || !duration ? 1 : Math.min(1, Math.max(0, (nowMs - sim._workerReceivedAt) / duration));
    // Existing render layers share this interpolation fraction. No authoritative state is changed here.
    sim.accumulatorSec = alpha * BATTLEFIELD_STEP_DT;
}
