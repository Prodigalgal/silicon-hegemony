import { isVisitHidden } from '@silicon-hegemony/core/game/battlefield/society/residentialVisits.js';
import { HUMAN_ACTION_TIMING } from '@silicon-hegemony/core/game/battlefield/humanActionTiming.js';

const CUE_LIFETIME_SEC = 0.75;
const ORDER = Object.freeze({ careReply: 0, careCall: 1, careRamp: 2, carePain: 3 });

// Only scoped, visible characters contribute local cues. The original speaker,
// not the event's subject, owns the position and visibility of the cue.
export function takeMedicalAudioCues(sim, factionId, bounds, seen, max = 3) {
    if (!factionId || !bounds || max <= 0) return [];
    const now = sim.simTimeSec;
    const candidates = [];
    for (const [key, end] of seen) if (end < now || end > now + 1) seen.delete(key);
    const add = (i, uid, at, kind, low = false) => {
        if (!Number.isFinite(at) || now < at || now - at > CUE_LIFETIME_SEC
            || !sim.alive[i] || sim.unitUid[i] !== uid || sim.factionIds[sim.factionIdx[i]] !== factionId) return;
        const visit = sim.residentialVisits?.get(i);
        if ((visit?.unitUid === uid && isVisitHidden(visit)) || (kind !== 'careRamp' && (sim.embarkedFerryId?.[i] ?? -1) >= 0)) return;
        const x = sim.x[i], y = sim.y[i];
        if (x < bounds.minPx || x > bounds.maxPx || y < bounds.minPy || y > bounds.maxPy) return;
        const key = `${uid}:${kind}:${at}`;
        if (!seen.has(key)) candidates.push({ kind, uid, x, y, low, key, at });
    };
    for (const [i, wound] of sim.medicalWoundsByUnit ?? []) {
        if (wound.inHospital || wound.carriedBy != null || (sim.embarkedFerryId?.[i] ?? -1) >= 0) continue;
        if (!wound.stabilized) add(i, wound.uid, wound.aidRequest?.sinceSec, 'careCall', wound.awaitingLift);
        if (wound.bleedPerSec > 0) add(i, wound.uid, wound.lastTraumaAt, 'carePain', wound.awaitingLift || !!wound.fieldAidUntil);
    }
    for (const [actor, responder] of sim.medicalResponders ?? []) {
        const job = responder.job;
        if (job?.phase === 'treat' && sim.alive[job.patient] && sim.unitUid[job.patient] === job.patientUid
            && sim.factionIdx[job.patient] === sim.factionIdx[actor]) {
            add(actor, responder.uid, job.untilSec - HUMAN_ACTION_TIMING.fieldAid, 'careReply');
        }
    }
    for (const convoy of sim.convoys ?? []) {
        if (convoy.purpose !== 'medical_evacuation' || !convoy.medicalCrew) continue;
        if (convoy.medicalOffload && convoy.medicalStage === 'unloading') {
            const ramp = convoy.medicalStretcherTransfer?.ramp ?? convoy.passengerTransfer?.ramp;
            // A blocked exit or an approaching vehicle is silent; emit once
            // only after the actual ramp starts opening on a clear landing.
            if (ramp?.deployment > 0) add(convoy.medicalCrew.medic, convoy.medicalCrew.medicUid, convoy.stageAt, 'careRamp', true);
        } else if (convoy.medicalStretcher && (convoy.medicalStage === 'boarding' || convoy.medicalStage === 'unloading')) {
            add(convoy.medicalCrew.patient, convoy.medicalCrew.patientUid, convoy.stageAt, 'careRamp', true);
        }
    }
    candidates.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.at - a.at || a.uid - b.uid);
    const out = [];
    const heardActors = new Set();
    for (const { key, kind, uid, x, y, low } of candidates) {
        // A shout followed immediately by a breath must not sound like two people.
        if (heardActors.has(uid)) {
            seen.set(key, now + CUE_LIFETIME_SEC);
            continue;
        }
        if (out.length >= max) break;
        heardActors.add(uid);
        seen.set(key, now + CUE_LIFETIME_SEC);
        out.push({kind,uid,x,y,low});
    }
    return out;
}
