import { getSiteNavigation } from '../navigation/siteNavigation.js';
import { planeDistanceMetres } from '../navigation/planarCourse.js';
import { interactionSpeed } from '../unitLocomotion.js';
import { isUnitRecoveringFromImpact } from './ragdollEvents.js';
import { medicalPatientRoute, medicalRouteRevision } from './medicalRoutes.js';

const RANGE_METRES = 145;
const MAX_ROUTE_ATTEMPTS = 14;
const MAX_FAILED_PAIRS = 18;
const RETRY_SECONDS = 3.2;
const CONTACT_SECONDS = 2.4;
export const MEDICAL_WALK_SPEED = 2.72;
export const TRIAGE_REVIEW_SECONDS = 0.85;
export const TRIAGE_SWITCH_MARGIN = 5;

export function eligibleMedicalPatient(sim, medic, index, wound, ownClaim = false) {
    return index !== medic && sim.alive[index] && wound.uid === sim.unitUid[index]
        && sim.factionIdx[index] === sim.factionIdx[medic]
        && (wound.requested || wound.aidRequest || ownClaim)
        && (wound.responder == null || (ownClaim && wound.responder === medic))
        && !wound.inHospital && !wound.treatmentUntil && !wound.rehabilitated && sim.embarkedFerryId[index] < 0
        && !sim.passengerTransfersByUnit.has(index) && !sim.equipmentCrewByUnit.has(index)
        && !isUnitRecoveringFromImpact(sim, index) && (ownClaim || (wound.retryAt ?? 0) <= sim.simTimeSec);
}

function routeStillBlocked(failure, revision, sim, start, patient) {
    return failure.rev === revision && failure.until > sim.simTimeSec
        && planeDistanceMetres(failure.start, start) < 3
        && planeDistanceMetres(failure.end, [sim.x[patient], sim.y[patient]]) < 1.2;
}

export function noteMedicalRouteFailure(sim, state, medic, responder, patient, wound) {
    const rev = medicalRouteRevision(state);
    const until = sim.simTimeSec + RETRY_SECONDS;
    const failures = (responder.unreachableAid ?? []).filter(item => item.rev === rev && item.uid !== wound.uid && item.until > sim.simTimeSec);
    failures.push({ uid: wound.uid, rev, until, start: [sim.x[medic], sim.y[medic]], end: [sim.x[patient], sim.y[patient]] });
    responder.unreachableAid = failures.slice(-MAX_FAILED_PAIRS);
    if (wound.approachBlock?.rev !== rev || (wound.approachBlock?.until ?? 0) <= sim.simTimeSec) sim.summaryRevision += 1;
    wound.approachBlock = { rev, until };
}

export function visibleAidRouteBlock(sim, state, wound) {
    return Boolean(wound?.approachBlock && wound.approachBlock.until > sim.simTimeSec
        && wound.approachBlock.rev === medicalRouteRevision(state));
}

export function clearMedicalRouteFailure(sim, wound) {
    if (!wound.approachBlock) return;
    delete wound.approachBlock;
    sim.summaryRevision += 1;
}

export function medicalTriageEstimate(sim, medic, patient, wound, metres, responder) {
    const speed = Math.max(0.35, interactionSpeed(sim, medic, MEDICAL_WALK_SPEED, metres));
    const eta = metres / speed;
    const bleed = wound.bleedPerSec > 0 ? Math.max(0, sim.hp[patient]) / wound.bleedPerSec : Infinity;
    const timeAtContact = bleed - eta - CONTACT_SECONDS;
    const need = (1 - Math.max(0, sim.hp[patient]) / Math.max(1, sim.maxHp[patient])) * 11 + (wound.missingLimbs ? 6 : 0);
    const age = sim.simTimeSec - (wound.aidRequest?.sinceSec ?? wound.requestedAtSec ?? sim.simTimeSec);
    const waiting = Math.min(13, Math.max(0, age) / 4);
    // These are simulation-only HP, fatigue and pressure values, not medical
    // measurements. Both estimating harm and selecting a patient are local.
    const pressure = Math.min(1, Math.max(sim.suppression[patient] || 0, (sim.suppression[medic] || 0) * 0.65)
        + (sim.lastThreatAge[patient] < 2 ? 0.18 : 0));
    const urgent = Number.isFinite(bleed) ? 34 / (1 + Math.max(0, timeAtContact) / 12) : 0;
    const late = timeAtContact < -1 ? 30 + Math.min(24, -timeAtContact) : 0;
    const noKit = wound.bleedPerSec > 0 && !responder.kits ? 8 : 0;
    const score = eta * 0.8 + pressure * 12 + late + noKit - need - urgent - waiting;
    const priority = Number.isFinite(bleed) && timeAtContact < 20 ? 'urgent' : (wound.bleedPerSec > 0 || wound.missingLimbs) ? 'priority' : 'routine';
    return { score, eta, priority, pressure };
}

export function chooseMedicalAssignment(sim, state, medic, responder) {
    const start = [sim.x[medic], sim.y[medic]], rev = medicalRouteRevision(state);
    const index = getSiteNavigation(state);
    const currentPatient = responder.job?.phase === 'approach' ? responder.job.patient : null;
    const candidates = [];
    let current = null, best = null, probes = 0;
    const cached = responder.unreachableAid ?? [];
    for (const [patient, wound] of sim.medicalWoundsByUnit) {
        const ownClaim = currentPatient === patient && responder.job.patientUid === wound.uid;
        if (!eligibleMedicalPatient(sim, medic, patient, wound, ownClaim)) continue;
        const point = [sim.x[patient], sim.y[patient]];
        const direct = planeDistanceMetres(start, point);
        if (direct > RANGE_METRES) continue;
        const blocked = !ownClaim && cached.some(item => item.uid === wound.uid && routeStillBlocked(item, rev, sim, start, patient));
        if (blocked) continue;
        const preliminary = medicalTriageEstimate(sim, medic, patient, wound, direct, responder);
        const row = { patient, wound, point, ownClaim, approximate: preliminary.score };
        if (ownClaim) candidates.unshift(row); else candidates.push(row);
    }
    candidates.sort((a, b) => Number(b.ownClaim) - Number(a.ownClaim)
        || a.approximate - b.approximate || a.wound.uid - b.wound.uid);
    for (const { patient, wound, point, ownClaim } of candidates) {
        if (probes++ >= MAX_ROUTE_ATTEMPTS) break;
        const path = medicalPatientRoute(state, start, point, index);
        if (!path || path.metres > RANGE_METRES * 2) {
            noteMedicalRouteFailure(sim, state, medic, responder, patient, wound);
            continue;
        }
        const triage = medicalTriageEstimate(sim, medic, patient, wound, path.metres, responder);
        const choice = { patient, uid: wound.uid, point, rev, path, ...triage };
        if (ownClaim) current = choice;
        if (!best || choice.score < best.score || (choice.score === best.score && choice.uid < best.uid)) best = choice;
    }
    return { current, best, rev };
}
