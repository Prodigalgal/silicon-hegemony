import { metresToWorld } from '../../physicalScale.js';
import { hasClearLandLine } from '../continuousPathfinding.js';
import { offsetInPlane, planeDistanceMetres, planeHeading } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { alignMedicalStretcher, CARRY_GEOMETRY, planCarry, positionMedicalCarryTeam,
    stepCarry, validCarryPartner } from '../simulation/medicalCarry.js';

const OPEN_SEC = 0.65;
const SLIDE_SPEED = 0.86;
const PARKED_STRETCHER_STOP = 0.28;
const position = (sim, index) => [sim.x[index], sim.y[index]];
const valid = (sim, index, uid, c) => sim.alive[index] && sim.unitUid[index] === uid && sim.factionIdx[index] === c.factionIdx;

export function roadStretcherMembers(sim, c) {
    const { medic, medicUid, patient, patientUid, partner, partnerUid } = c.medicalCrew;
    return [[patient, patientUid], [medic, medicUid], [partner, partnerUid]]
        .filter(([i, uid]) => valid(sim, i, uid, c)).map(([i]) => i);
}

function placeTeam(sim, c, localJob, center, yaw, dt) {
    const { patient, medic, partner } = c.medicalCrew;
    const members = roadStretcherMembers(sim, c);
    if (members.length === 3) {
        positionMedicalCarryTeam(sim, medic, localJob, center, yaw, dt);
    } else {
        const offset = CARRY_GEOMETRY.stretcher.offset;
        for (const i of members) {
            const at = i === patient ? center : offsetInPlane(center, yaw, i === partner ? -offset : offset);
            sim.vx[i] = (at[0] - sim.x[i]) / dt;
            sim.vy[i] = (at[1] - sim.y[i]) / dt;
            [sim.x[i], sim.y[i]] = at;
            sim.yaw[i] = yaw;
        }
    }
}

export function medicalStretcherRampClear(state, ramp, extraRoom = false) {
    const dock = offsetInPlane(ramp.shore, ramp.yaw, CARRY_GEOMETRY.stretcher.offset + 0.34);
    const farGrip = offsetInPlane(dock, ramp.yaw, CARRY_GEOMETRY.stretcher.offset);
    const index = getSiteNavigation(state), margin = metresToWorld(extraRoom ? .78 : .4);
    const start = extraRoom ? ramp.deck : ramp.shore;
    return hasClearLandLine(state.campaignMap, ...farGrip, ...start, 0)
        && (!extraRoom || !firstSiteAlongRoute(index, ...farGrip, ...farGrip, margin))
        && !firstSiteAlongRoute(index, ...farGrip, ...start, margin);
}

export function beginMedicalStretcherTransfer(sim, state, c, ramp, job, wound, loading) {
    const { patient, medic, partner, partnerUid } = c.medicalCrew;
    const offset = CARRY_GEOMETRY.stretcher.offset;
    const dock = offsetInPlane(ramp.shore, ramp.yaw, offset + 0.34);
    const yaw = planeHeading(ramp.shore, ramp.deck);
    const bed = offsetInPlane([c.x, c.y], yaw, PARKED_STRETCHER_STOP);
    if (!medicalStretcherRampClear(state, ramp)) return false;
    const carry = { patient, partner, partnerUid, entry: dock, method: 'stretcher', axis: yaw };
    if (loading && (!job || !validCarryPartner(sim, medic, job)
        || !planCarry(sim, state, medic, wound, carry) || carry.method !== 'stretcher')) return false;
    c.medicalStretcherTransfer = {
        phase: loading ? 'approach' : 'opening', loading, ramp, yaw, dock, bed, carry, travel: 0,
    };
    if (job) job.roadCarry = carry;
    wound.roadHandoff = loading ? 'vehicle_stretcher_loading' : 'vehicle_stretcher_unloading';
    if (!loading) {
        wound.carriedBy = medic;
        wound.transport = 'stretcher';
        carry.phase = 'carry';
    }
    c.status = loading ? 'boarding' : 'disembarking';
    sim.summaryRevision += 1;
    return true;
}

export function stepMedicalStretcherTransfer(sim, state, c, dt, job, wound) {
    const transfer = c.medicalStretcherTransfer;
    if (!transfer || !(dt > 0)) return 'waiting';
    const { ramp, loading, carry, dock, bed, yaw } = transfer;
    const { medic, patient } = c.medicalCrew;
    if (job) job.roadCarry = carry; // deserialized driver and job objects are separate
    ramp.prevDeployment = ramp.deployment;
    if (transfer.phase === 'closing') {
        ramp.deployment = Math.max(0, ramp.deployment - dt / OPEN_SEC);
        return ramp.deployment <= 0 ? 'arrived' : 'waiting';
    }
    ramp.deployment = Math.min(1, ramp.deployment + dt / OPEN_SEC);
    if (transfer.phase === 'approach') {
        const result = stepCarry(sim, state, medic, carry, wound, dt);
        if (result === 'blocked') return 'blocked';
        if (result === 'arrived') transfer.phase = 'aligning';
        return 'waiting';
    }
    if (transfer.phase === 'aligning') {
        const result = alignMedicalStretcher(sim, state, medic, carry, yaw, dt);
        if (result === 'blocked') return 'blocked';
        if (result !== 'aligned' || ramp.deployment < 1) return 'waiting';
        transfer.start = position(sim, patient);
    } else if (transfer.phase === 'opening') {
        if (ramp.deployment < 1) return 'waiting';
        transfer.start = bed;
        for (const i of roadStretcherMembers(sim, c)) {
            if (sim.embarkedFerryId[i] === c.id) sim.embarkedFerryId[i] = -1;
        }
        placeTeam(sim, c, carry, bed, yaw, dt);
        for (const i of roadStretcherMembers(sim, c)) {
            sim.prevX[i] = sim.x[i]; sim.prevY[i] = sim.y[i]; sim.vx[i] = sim.vy[i] = 0;
        }
    }
    transfer.phase = 'sliding';
    if (job) job.roadCarry.ramp = ramp;
    if (wound) wound.roadStretcherRamp = ramp;
    const target = loading ? bed : dock;
    const metres = planeDistanceMetres(transfer.start, target);
    transfer.travel = Math.min(metres, transfer.travel + dt * SLIDE_SPEED);
    const t = metres > 0 ? transfer.travel / metres : 1;
    const center = transfer.start.map((v, i) => v + (target[i] - v) * t);
    placeTeam(sim, c, carry, center, yaw, dt);
    if (t < 1) return 'waiting';
    if (loading) {
        c.carriedUnitIndices = roadStretcherMembers(sim, c);
        c.carriedUnitCount = c.carriedUnitIndices.length;
        for (const i of c.carriedUnitIndices) sim.embarkedFerryId[i] = c.id;
    }
    for (const i of roadStretcherMembers(sim, c)) sim.vx[i] = sim.vy[i] = 0;
    if (job) delete job.roadCarry.ramp;
    if (wound) delete wound.roadStretcherRamp;
    transfer.phase = 'closing';
    sim.summaryRevision += 1;
    return 'waiting';
}
