import { metresToWorld } from '../../physicalScale.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { offsetInPlane, planeDistanceMetres, planeHeading } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { getFieldServiceTarget, moveFieldServiceUnit } from './fieldServiceMovement.js';
import { getMedicalWound, hasMedicalMovementOverride } from './medicalWounds.js';
import { recordHumanCare } from './humanCostLedger.js';
import { interactionSpeed } from '../unitLocomotion.js';

// Patient position is the centre of the carried body. Art uses the same grip positions.
export const CARRY_GEOMETRY = Object.freeze({
    stretcher: Object.freeze({ offset: 1.105, clearance: 1.53, speed: 1.34, liftSec: 1.05, lowerSec: 0.8 }),
    back: Object.freeze({ offset: 0.305, clearance: 0.69, speed: 0.97, liftSec: 1.30, lowerSec: 0.87 }),
});

const position = (sim, i) => [sim.x[i], sim.y[i]];
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const delta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const face = (sim, i, yaw, dt) => { sim.yaw[i] += clamp(delta(sim.yaw[i], yaw), -3.5 * dt, 3.5 * dt); };

export function availableMedic(sim, id, responder) {
    if (!responder || !sim.alive[id] || sim.role[id] !== ROLE.MEDIC || responder.uid !== sim.unitUid[id]
        || sim.embarkedFerryId[id] >= 0 || sim.equipmentCrewByUnit?.has(id) || sim.passengerTransfersByUnit?.has(id)
        || hasMedicalMovementOverride(sim, id)) return false;
    const wound = getMedicalWound(sim, id);
    return !wound || !(wound.missingLimbs || wound.bleedPerSec > 0 || wound.responder != null || wound.requested || wound.aidRequest);
}

export function validCarryPartner(sim, medic, job) {
    const partner = sim.medicalResponders.get(job.partner);
    return partner?.assist === medic && partner.uid === job.partnerUid && !partner.job
        && sim.factionIdx[job.partner] === sim.factionIdx[medic] && availableMedic(sim, job.partner, partner);
}

export function releasePartner(sim, medic, job) {
    const partner = sim.medicalResponders.get(job.partner);
    if (partner?.assist === medic && partner.uid === job.partnerUid) {
        partner.assist = null;
        if (sim.unitUid[job.partner] === job.partnerUid) sim.vx[job.partner] = sim.vy[job.partner] = 0;
    }
    job.partner = job.partnerUid = null;
}

function selectPartner(sim, medic, job) {
    let nearest = 4.8;
    for (const [id, candidate] of sim.medicalResponders) {
        if (id === medic || id === job.patient || candidate.job || candidate.assist != null || candidate.resupplyAt
            || sim.factionIdx[id] !== sim.factionIdx[medic] || !availableMedic(sim, id, candidate)) continue;
        const distance = planeDistanceMetres(position(sim, id), position(sim, job.patient));
        if (distance >= nearest) continue;
        nearest = distance;
        job.partner = id;
        job.partnerUid = candidate.uid;
    }
    if (job.partner != null) sim.medicalResponders.get(job.partner).assist = medic;
}

export function claimMedicalCarryPartner(sim, medic, job) {
    if (!validCarryPartner(sim, medic, job)) {
        releasePartner(sim, medic, job);
        selectPartner(sim, medic, job);
    }
    return job.partner != null;
}

function fits(state, center, yaw, method) {
    const { offset } = CARRY_GEOMETRY[method];
    const lead = offsetInPlane(center, yaw, offset);
    const rear = method === 'stretcher' ? offsetInPlane(center, yaw, -offset) : center;
    return isPassablePlanePoint(state.campaignMap, ...lead) && isPassablePlanePoint(state.campaignMap, ...rear)
        && hasClearLandLine(state.campaignMap, ...rear, ...lead, 0)
        && !firstSiteAlongRoute(getSiteNavigation(state), ...rear, ...lead, metresToWorld(0.35));
}

function prepare(sim, state, medic, wound, job) {
    const center = position(sim, job.patient);
    const preferred = planeHeading(center, job.entry);
    const method = job.partner == null ? 'back' : 'stretcher';
    for (const angle of [0, 0.52, -0.52, 1.05, -1.05, 1.57, -1.57, 2.09, -2.09, Math.PI]) {
        const yaw = angle + preferred;
        if (!fits(state, center, yaw, method)) continue;
        Object.assign(job, { phase: 'assemble', method, axis: yaw, front: {}, rear: {}, graspAt: null,
            graspSec: method === 'back' ? 0.96 : 0.64, untilSec: sim.simTimeSec + 8 });
        wound.carriedBy = wound.transport = null;
        wound.awaitingLift = true;
        wound.fieldAidUntil = job.untilSec;
        return true;
    }
    if (method === 'back') return false;
    releasePartner(sim, medic, job);
    return prepare(sim, state, medic, wound, job);
}

export function planCarry(sim, state, medic, wound, job) {
    claimMedicalCarryPartner(sim, medic, job);
    return prepare(sim, state, medic, wound, job);
}

function walkToGrip(sim, state, id, center, yaw, reach, dt, nav) {
    const target = offsetInPlane(center, yaw, reach);
    const here = position(sim, id);
    if (planeDistanceMetres(here, target) > 0.035) {
        // Approach the far end by walking around the patient.
        const relative = delta(yaw, planeHeading(center, here));
        const distance = planeDistanceMetres(center, here);
        const side = Math.sign(Math.sin(relative)) || 1;
        const across = distance * Math.cos(relative) * Math.sign(reach) < -0.10;
        if (across && Math.abs(distance * Math.sin(relative)) < 0.67) {
            const via = offsetInPlane(center, yaw + side * Math.PI / 2, 0.82);
            if (isPassablePlanePoint(state.campaignMap, ...via)) {
                moveFieldServiceUnit(sim, state, id, via, 1.72, dt, nav, 0, 0.04);
                return false;
            }
        }
        moveFieldServiceUnit(sim, state, id, target, 1.59, dt, nav, 0, 0.03);
        return false;
    }
    sim.vx[id] = sim.vy[id] = 0;
    face(sim, id, yaw, dt);
    return Math.abs(delta(sim.yaw[id], yaw)) < 0.06;
}

function place(sim, index, point, yaw, dt) {
    sim.vx[index] = (point[0] - sim.x[index]) / dt;
    sim.vy[index] = (point[1] - sim.y[index]) / dt;
    [sim.x[index], sim.y[index]] = point;
    sim.yaw[index] = yaw;
}

export function positionMedicalCarryTeam(sim, medic, job, center, yaw, dt) {
    const { offset } = CARRY_GEOMETRY[job.method];
    place(sim, job.patient, center, yaw, dt);
    place(sim, medic, offsetInPlane(center, yaw, offset), yaw, dt);
    if (job.partner != null) place(sim, job.partner, offsetInPlane(center, yaw, -offset), yaw, dt);
    job.axis = yaw;
}

function carryStep(sim, state, medic, job, dt) {
    const center = position(sim, job.patient);
    const { offset, clearance, speed } = CARRY_GEOMETRY[job.method];
    const goal = getFieldServiceTarget(sim, state, job.patient, job.entry, job.route, clearance);
    if (!goal) return false;
    const angle = delta(job.axis, planeHeading(center, goal));
    const turn = clamp(angle, -dt * 1.15, dt * 1.15);
    const yaw = job.axis + turn;
    // Share the carrier's step budget between translation and turning at the handle.
    const remaining = planeDistanceMetres(center, job.entry);
    const lead = interactionSpeed(sim, medic, speed, remaining);
    const pace = job.partner == null ? lead : Math.min(lead, interactionSpeed(sim, job.partner, speed, remaining));
    const stride = Math.min(planeDistanceMetres(center, goal), pace * dt, 1.65 * dt - Math.abs(turn) * offset);
    const distance = Math.max(0, Math.cos(angle)) * stride;
    const next = offsetInPlane(center, yaw, distance);
    if (!fits(state, next, yaw, job.method) || !hasClearLandLine(state.campaignMap, ...center, ...next, 0)) return false;
    positionMedicalCarryTeam(sim, medic, job, next, yaw, dt);
    return true;
}

export function alignMedicalStretcher(sim, state, medic, job, yaw, dt) {
    const center = position(sim, job.patient);
    const difference = delta(job.axis, yaw);
    const next = job.axis + clamp(difference, -dt * 1.15, dt * 1.15);
    if (!fits(state, center, next, 'stretcher')) return 'blocked';
    positionMedicalCarryTeam(sim, medic, job, center, next, dt);
    return Math.abs(difference) <= dt * 1.15 ? 'aligned' : 'moving';
}

export function graspProgress(job, now) {
    if (job.graspAt == null) return 0;
    const t = clamp((now - job.graspAt) / job.graspSec, 0, 1);
    return t * t * (3 - 2 * t);
}

export function carryProgress(job, now) {
    if (!job) return 1;
    const spec = CARRY_GEOMETRY[job.method];
    const amount = job.phase === 'lift' ? 1 - (job.untilSec - now) / (job.liftSec ?? spec?.liftSec ?? 0.9)
        : job.phase === 'lower' ? (job.untilSec - now) / spec.lowerSec : 1;
    const x = clamp(amount, 0, 1);
    const from = job.phase === 'lower' ? job.lowerFrom ?? 1 : 1;
    return from * x * x * (3 - 2 * x);
}

export function lowerPatientBeforeRelease(sim, medic, job, wound, reason) {
    if (job.phase === 'lower') return true;
    const spec = CARRY_GEOMETRY[job.method];
    if (!spec || wound.carriedBy !== medic) return false;
    const height = carryProgress(job, sim.simTimeSec);
    Object.assign(job, { phase: 'lower', lowerFrom: height, untilSec: sim.simTimeSec + spec.lowerSec,
        abandon: true, blockedReason: reason });
    sim.vx[medic] = sim.vy[medic] = sim.vx[job.patient] = sim.vy[job.patient] = 0;
    sim.summaryRevision += 1;
    return true;
}

export function stepCarry(sim, state, medic, job, wound, dt) {
    if (!(dt > 0) || job.phase === 'admission') return 'waiting';
    const center = position(sim, job.patient);
    const now = sim.simTimeSec;
    const spec = CARRY_GEOMETRY[job.method];
    if (!Number.isFinite(job.axis) || !spec) {
        // A pre-assembly save may have an arbitrary distance between helpers.
        if (!validCarryPartner(sim, medic, job)) releasePartner(sim, medic, job);
        return prepare(sim, state, medic, wound, job) ? 'waiting' : 'blocked';
    }
    if (job.phase === 'lower') {
        if (now < job.untilSec) return 'waiting';
        return job.abandon || !prepare(sim, state, medic, wound, job) ? 'blocked' : 'waiting';
    }
    if (job.method === 'stretcher' && !validCarryPartner(sim, medic, job)) {
        releasePartner(sim, medic, job);
        if (job.phase === 'assemble') return prepare(sim, state, medic, wound, job) ? 'waiting' : 'blocked';
        const height = carryProgress(job, now);
        job.phase = 'lower';
        job.lowerFrom = height;
        job.untilSec = now + spec.lowerSec;
        sim.vx[medic] = sim.vy[medic] = sim.vx[job.patient] = sim.vy[job.patient] = 0;
        return 'waiting';
    }
    if (job.phase === 'assemble') {
        if (job.untilSec < now) {
            if (job.partner == null) return 'blocked';
            releasePartner(sim, medic, job);
            return prepare(sim, state, medic, wound, job) ? 'waiting' : 'blocked';
        }
        const front = walkToGrip(sim, state, medic, center, job.axis, spec.offset, dt, job.front);
        const rear = job.partner == null || walkToGrip(sim, state, job.partner, center, job.axis, -spec.offset, dt, job.rear);
        face(sim, job.patient, job.axis, dt);
        if (!front || !rear || Math.abs(delta(sim.yaw[job.patient], job.axis)) > 0.06) {
            job.graspAt = null;
            return 'waiting';
        }
        job.graspAt ??= now;
        if (graspProgress(job, now) < 1) return 'waiting';
        positionMedicalCarryTeam(sim, medic, job, center, job.axis, dt);
        Object.assign(job, { phase: 'lift', liftSec: spec.liftSec, untilSec: now + spec.liftSec, route: {}, stalled: 0 });
        wound.carriedBy = medic;
        wound.transport = job.method;
        wound.awaitingLift = false;
        wound.fieldAidUntil = null;
        sim.summaryRevision += 1;
        return 'waiting';
    }
    if (job.phase === 'lift') {
        if (now < job.untilSec) return 'waiting';
        recordHumanCare(sim, job.patient, 'evacuated', { state, wound });
        job.phase = 'carry';
    }
    if (planeDistanceMetres(center, job.entry) < 0.32) {
        positionMedicalCarryTeam(sim, medic, job, center, job.axis, dt);
        return 'arrived';
    }
    if (carryStep(sim, state, medic, job, dt)) job.stalled = 0;
    else {
        job.stalled = (job.stalled ?? 0) + dt;
        positionMedicalCarryTeam(sim, medic, job, center, job.axis, dt);
        if (job.stalled > 2) {
            job.abandon = job.method === 'back';
            job.lowerFrom = 1;
            job.phase = 'lower';
            job.untilSec = now + spec.lowerSec;
            releasePartner(sim, medic, job);
        }
    }
    return 'waiting';
}
