import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { isWorldAutonomyEnabled } from '../../../ai/policy/aiControlSwitches.js';
import { metresToWorld } from '../../physicalScale.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { planeDistanceMetres, planeHeading } from '../navigation/planarCourse.js';
import { moveFieldServiceUnit } from '../simulation/fieldServiceMovement.js';
import { medicalRoute, medicalRouteRevision } from '../simulation/medicalRoutes.js';
import { getMedicalWound, medicalRecoveryMode } from '../simulation/medicalWounds.js';
import { civicDecision } from './civicDecisions.js';

const MAX_CIVIC_WALK = 85;
const SHIFT_SECONDS = 8;
const accepted = (site, fid) => site?.ownerFactionId === fid && site.status === 'operational'
    && (site.hp ?? 1) > 0 && !site.decommission && !site.disabled && (site.kind === SITE.CITY || site.kind === SITE.HOSPITAL);

function findDuty(frame, unit, excludedSite = null) {
    const { sim, state } = frame;
    const { i, fid } = unit, start = [sim.x[i], sim.y[i]];
    const sites = (unit.operationalSites ?? []).filter(site => site.id !== excludedSite && accepted(site, fid))
        .map(site => ({ site, distance: planeDistanceMetres(start, [site.planeX, site.planeY]) }))
        .filter(row => row.distance < MAX_CIVIC_WALK)
        .sort((a, b) => a.distance - b.distance || a.site.id.localeCompare(b.site.id)).slice(0, 4);
    if (!sites.length) return null;
    const claims = new Map();
    for (const [peer, wound] of sim.medicalWoundsByUnit) {
        const duty = wound.lightDuty;
        if (peer === i || !duty?.siteId || duty.phase === 'rest' || !sim.alive[peer] || sim.unitUid[peer] !== wound.uid
            || sim.taskState[peer] !== TASK.CIV_LIGHT_DUTY) continue;
        const slots = claims.get(duty.siteId) ?? new Set();
        slots.add(duty.slot);
        claims.set(duty.siteId, slots);
    }
    const eraIndex = getFactionEraIndex(state.factions?.[fid], 3);
    for (const { site } of sites) {
        const shape = frame._footprints?.get(site.id) ?? getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex });
        if (!shape) continue;
        for (let slot = 0; slot < 4; slot++) {
            if (claims.get(site.id)?.has(slot)) continue;
            const target = getSiteFootprintWorkPoint(shape, Math.PI * (slot * 0.5 + 0.25), metresToWorld(2.7));
            const route = medicalRoute(state, start, target);
            if (route && route.metres <= MAX_CIVIC_WALK) return {
                siteId: site.id, slot, target, phase: 'approach', revision: medicalRouteRevision(state),
                seenAt: sim.simTimeSec, at: start,
            };
        }
    }
    return null;
}

export function stepCivilianRecoveryWork(frame, unit) {
    const { sim, state, dt } = frame, { i, fid } = unit;
    const wound = getMedicalWound(sim, i), mode = medicalRecoveryMode(wound);
    const task = sim.taskState[i];
    if (!mode || mode === 'independent') {
        if (task === TASK.CIV_LIGHT_DUTY) {
            if (wound) delete wound.lightDuty;
            sim.taskState[i] = TASK.IDLE;
            sim.taskTargetSiteId[i] = null;
        }
        return false;
    }
    // Never erase a loaded transport, harvest or already committed work order.
    if (task !== TASK.IDLE && task !== TASK.SOCIAL_GATHER && task !== TASK.CIV_LIGHT_DUTY) return false;
    if (mode === 'assisted') {
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
        sim.vx[i] = sim.vy[i] = 0;
        civicDecision(sim, i, { reason: 'medical_work_restricted', next: 'await_mobility_assistance' });
        return true;
    }
    const now = sim.simTimeSec;
    if (Number.isFinite(wound.recoveredAt) && now - wound.recoveredAt < 1.35) {
        sim.vx[i] = sim.vy[i] = 0;
        return true;
    }
    let job = wound.lightDuty;
    if ((!job || job.phase === 'rest') && !isWorldAutonomyEnabled(state)) {
        sim.vx[i] = sim.vy[i] = 0;
        return true;
    }
    if (job?.phase === 'rest' && now < job.retryAt) {
        sim.vx[i] = sim.vy[i] = 0;
        return true;
    }
    if (!job || job.phase === 'rest' || !accepted(state.worldSites?.byId?.[job.siteId], fid)
        || job.revision !== medicalRouteRevision(state)) {
        job = findDuty(frame, unit);
        if (!job) {
            wound.lightDuty = { phase: 'rest', retryAt: now + 3 };
            sim.taskState[i] = TASK.IDLE;
            sim.taskTargetSiteId[i] = null;
            sim.vx[i] = sim.vy[i] = 0;
            civicDecision(sim, i, { reason: 'medical_work_restricted', next: 'await_suitable_work' });
            return true;
        }
        wound.lightDuty = job;
    }
    sim.taskState[i] = TASK.CIV_LIGHT_DUTY;
    sim.taskTargetSiteId[i] = job.siteId;
    const [x, y] = job.target;
    const at = [sim.x[i], sim.y[i]];
    if (planeDistanceMetres(at, job.target) > 0.23) {
        if (job.phase !== 'approach') {
            job.phase = 'approach';
            job.seenAt = now;
            job.at = at;
            delete job.until;
        }
        if (planeDistanceMetres(job.at, at) > 0.33) {
            job.at = at;
            job.seenAt = now;
        } else if (now - job.seenAt > 6) {
            wound.lightDuty = findDuty(frame, unit, job.siteId) ?? { phase: 'rest', retryAt: now + 4 };
            sim.taskState[i] = TASK.IDLE;
            sim.taskTargetSiteId[i] = null;
            sim.vx[i] = sim.vy[i] = 0;
            civicDecision(sim, i, { reason: 'light_duty_route_blocked', next: 'await_suitable_work' });
            return true;
        }
        moveFieldServiceUnit(sim, state, i, [x, y], 1.35, dt, job, metresToWorld(0.19));
        civicDecision(sim, i, { reason: 'light_duty_assigned', next: 'walk_to_light_duty', targetId: job.siteId });
        return true;
    }
    sim.vx[i] = sim.vy[i] = 0;
    const site = state.worldSites.byId[job.siteId];
    sim.yaw[i] = planeHeading(at, [site.planeX, site.planeY]);
    if (job.phase !== 'working') {
        job.phase = 'working';
        job.until = now + SHIFT_SECONDS;
    }
    civicDecision(sim, i, { reason: 'light_duty_assigned', next: 'assist_town_registry', targetId: job.siteId });
    if (now >= job.until) {
        wound.lightDuty = { phase: 'rest', retryAt: now + 8 };
        wound.lightDutyCount = (wound.lightDutyCount ?? 0) + 1;
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
        sim.summaryRevision++;
    }
    return true;
}

