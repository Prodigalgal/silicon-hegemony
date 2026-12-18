import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getResidentialEntrance } from '../../sovereignty/residentialEntrances.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { planeDistanceMetres, offsetInPlane, planeHeading } from '../navigation/planarCourse.js';
import { medicalRoute as footRoute, medicalRouteRevision as routeRevision } from '../simulation/medicalRoutes.js';
import { moveFieldServiceUnit } from '../simulation/fieldServiceMovement.js';
import { civicDecision } from './civicDecisions.js';
import { findNearbyHostileArmedUnit } from './societyLocalMovement.js';
import { clearResidentialVisit, isUnitIndoors, startResidentialVisit, stepResidentialVisit } from './residentialVisits.js';
import { endWorkerTransfer } from './workerStockTransfer.js';
import { currentHarvest, resumeHarvest } from './harvestLoads.js';
import { leaveReceivingLine } from './warehouseBays.js';

const SAFE_BEFORE_RETURN = 6;
const MAX_HANDOFF_WALK = 120;
const CANDIDATE_LIMIT = 7;
const ASSEMBLY_SLOTS = 4;
const ROOM_PHASES = new Set(['open', 'enter', 'stepAside', 'inside', 'faceExit', 'walkToInnerLatch', 'settleInside', 'openToExit', 'walkToExitLine', 'exit', 'faceLatch', 'close', 'releaseLatch', 'faceAway', 'walkAway']);
const point = (sim, unit) => [sim.x[unit], sim.y[unit]];
const canShelter = (site, fid) => site?.ownerFactionId === fid && site.status === 'operational' && (site.hp ?? 1) > 0
    && !site.decommission && (site.kind === SITE.RESIDENTIAL_BLOCK || site.kind === SITE.CITY);

function localHazard(frame, unit, xy, radius = 0.031) {
    return findNearbyHostileArmedUnit(frame.sim, ...xy, unit.fMeta?.warBits ?? 0, radius,
        frame.cellHead, frame.nextUnit, frame.hashW, frame.hashH);
}

function eligibleSlot(sim, site, room, ownUnit) {
    const taken = new Set();
    if (room) {
        for (const [i, visit] of sim.residentialVisits) {
            if (i !== ownUnit && visit.siteId === site.id && sim.alive[i] && visit.unitUid === sim.unitUid[i]) return null;
        }
    }
    for (const [i, claim] of sim.civilianRefuges) {
        if (i !== ownUnit && claim.siteId === site.id && sim.alive[i] && claim.uid === sim.unitUid[i]) taken.add(claim.slot);
    }
    const limit = room ? 1 : ASSEMBLY_SLOTS;
    for (let n = 0; n < limit; n++) if (!taken.has(n)) return n;
    return null;
}

function pickRefuge(frame, unit, threat, claim) {
    const { sim, state } = frame, { i, fid, operationalSites } = unit;
    const start = point(sim, i);
    const era = getFactionEraIndex(state.factions?.[fid], 3);
    const choices = [];
    for (const site of operationalSites) {
        if (!canShelter(site, fid)) continue;
        const distance = planeDistanceMetres(start, [site.planeX, site.planeY]);
        if (distance > MAX_HANDOFF_WALK || localHazard(frame, unit, [site.planeX, site.planeY], 0.019)) continue;
        choices.push({ site, distance });
    }
    choices.sort((a, b) => a.distance - b.distance || String(a.site.id).localeCompare(String(b.site.id)));
    let best = null;
    for (const { site } of choices.slice(0, CANDIDATE_LIMIT)) {
        const room = site.kind === SITE.RESIDENTIAL_BLOCK;
        const slot = eligibleSlot(sim, site, room, i);
        if (slot == null) continue;
        const entrance = room ? getResidentialEntrance(site, state.campaignMap, era) : null;
        const shape = !room && (frame._footprints?.get(site.id) ?? getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: era }));
        const target = entrance?.exterior ?? (shape && getSiteFootprintWorkPoint(shape, slot * Math.PI / 2, metresToWorld(2.8)));
        if (!target) continue;
        const route = footRoute(state, start, target, metresToWorld(0.28));
        if (!route || route.metres > MAX_HANDOFF_WALK * 1.5) continue;
        const risk = threat ? Math.max(0, planeDistanceMetres(start, threat) - Math.min(...route.waypoints.map(p => planeDistanceMetres(p, threat)))) : 0;
        const score = route.metres + risk * 3 - (room ? 16 : 0);
        if (!best || score < best.score) best = { siteId: site.id, target, slot, room, score, metres: route.metres, phase: 'approach' };
    }
    if (!best && threat) {
        const away = planeHeading(threat, start);
        for (const offset of [0, -0.53, 0.53, -1.04, 1.04]) {
            const target = offsetInPlane(start, away + offset, 16);
            const route = footRoute(state, start, target, metresToWorld(0.28));
            if (route && route.metres < 24) {
                best = { siteId: null, target, slot: null, room: false, phase: 'relocate' };
                break;
            }
        }
    }
    const oldTarget = claim.siteId;
    Object.assign(claim, best ?? { siteId: null, target: null, slot: null, room: false, phase: 'waiting' },
        { route: {}, revision: routeRevision(state), rescanAt: sim.simTimeSec + 1.5 });
    if (sim.role[i] !== ROLE.WORKER) sim.taskTargetSiteId[i] = claim.siteId;
    civicDecision(sim, i, { reason: best?.room ? 'refuge_accessible' : best?.siteId ? 'safe_assembly_point' : 'no_safe_building',
        next: best?.room ? 'walk_to_shelter' : best?.siteId ? 'wait_in_assembly' : 'seek_safe_ground',
        targetId: claim.siteId, previousTargetId: oldTarget, travelMetres: best?.metres });
}

function release(sim, unit, claim, state) {
    const i = unit.i;
    sim.civilianRefuges.delete(i);
    sim._societyPathByUnit?.delete(i);
    const previous = claim.suspended;
    const workSite = previous?.siteId && state.worldSites?.byId?.[previous.siteId];
    const stillOwn = !previous?.siteId || (workSite?.ownerFactionId === unit.fid && workSite.status !== 'ruined')
        || (previous.siteId.startsWith('rail:') && sim.role[i] === ROLE.WORKER);
    if (currentHarvest(sim, i)) resumeHarvest(sim, i);
    else if (previous && stillOwn) {
        sim.taskState[i] = previous.task;
        sim.taskTargetSiteId[i] = previous.siteId;
        sim.goalX[i] = previous.goalX;
        sim.goalY[i] = previous.goalY;
    } else {
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
    }
    civicDecision(sim, i, { reason: 'area_safe_again', next: previous && stillOwn && previous.siteId ? 'resume_worksite' : 'seek_available_work',
        targetId: sim.taskTargetSiteId[i], previousTargetId: claim.siteId });
}

export function activeCivilianRefuge(sim, i) {
    const claim = sim.civilianRefuges?.get(i);
    return claim && claim.uid === sim.unitUid[i] && claim.factionId === sim.factionIds[sim.factionIdx[i]] ? claim : null;
}

export function stepCivilianShelter(frame, unit) {
    const { sim, state, dt } = frame, { i, fid, spec } = unit;
    const map = sim.civilianRefuges;
    if (!map) return false;
    let claim = activeCivilianRefuge(sim, i);
    if (!claim && !unit.fMeta?.warBits && sim.taskState[i] !== TASK.CIV_FLEE_REFUGE) return false;
    const position = point(sim, i);
    const ordinaryVisit = sim.residentialVisits.get(i);
    const interruptedSiteId = claim ? claim.suspended?.siteId : sim.taskTargetSiteId[i];
    const originalSite = interruptedSiteId && state.worldSites?.byId?.[interruptedSiteId];
    const now = sim.simTimeSec;
    // Read nearby game awareness and the interrupted work site, not hidden world activity.
    const detected = !claim || now >= claim.sampleAt ? (localHazard(frame, unit, position)
        || (originalSite && localHazard(frame, unit, [originalSite.planeX, originalSite.planeY], 0.022))) : null;
    const threat = detected ? [detected[0], detected[1]] : null;
    if (!claim && !threat) {
        if (map.has(i)) map.delete(i);
        if (sim.taskState[i] === TASK.CIV_FLEE_REFUGE) {
            if (currentHarvest(sim, i)) resumeHarvest(sim, i);
            else { sim.taskState[i] = TASK.IDLE; sim.taskTargetSiteId[i] = null; }
        }
        return false;
    }
    if (!claim) {
        const suspended = { task: sim.taskState[i] === TASK.CIV_FLEE_REFUGE ? TASK.IDLE : sim.taskState[i], siteId: sim.taskTargetSiteId[i], goalX: sim.goalX[i], goalY: sim.goalY[i] };
        if (ordinaryVisit) {
            suspended.task = TASK.IDLE;
            suspended.siteId = null;
            if (!isUnitIndoors(ordinaryVisit) && !ROOM_PHASES.has(ordinaryVisit.phase)) clearResidentialVisit(sim, i);
        }
        const order = sim.workMaterialOrdersByUnit.get(i);
        endWorkerTransfer(sim, order);
        if (order?.siteDrop) delete order.siteDrop;
        const harvest = currentHarvest(sim, i);
        if (harvest) leaveReceivingLine(sim, i, harvest);
        claim = { uid: sim.unitUid[i], factionId: fid, suspended, dangerAt: now, sampleAt: now };
        map.set(i, claim);
        if (sim.role[i] !== ROLE.WORKER) sim.taskState[i] = TASK.CIV_FLEE_REFUGE;
        if (sim.residentialVisits.has(i)) {
            Object.assign(claim, { siteId: ordinaryVisit.siteId, room: true, phase: 'indoors' });
            ordinaryVisit.refuge = true;
        } else pickRefuge(frame, unit, threat ?? claim.lastHazard, claim);
    }
    if (now >= claim.sampleAt) {
        if (threat) claim.lastHazard = threat;
        claim.sampleAt = now + 0.55;
        if (threat || (sim.suppression[i] ?? 0) > 0.25) claim.dangerAt = now;
    }
    const clear = now - claim.dangerAt >= SAFE_BEFORE_RETURN;
    const site = claim.siteId && state.worldSites?.byId?.[claim.siteId];
    const visit = sim.residentialVisits.get(i);
    if (visit?.refuge) {
        visit.refugeHold = !clear && canShelter(site, fid);
        claim.phase = isUnitIndoors(visit) ? (clear ? 'leaving' : 'indoors') : clear ? 'leaving' : 'entering';
        if (stepResidentialVisit(frame, unit)) return true;
        if (clear) { release(sim, unit, claim, state); return false; }
        pickRefuge(frame, unit, threat, claim);
        return true;
    }
    if (clear) { release(sim, unit, claim, state); return false; }
    if ((claim.siteId && !canShelter(site, fid)) || (claim.revision !== routeRevision(state) && claim.target)
        || (now >= claim.rescanAt && (!claim.target || claim.phase === 'relocate' || (site && localHazard(frame, unit, [site.planeX, site.planeY], 0.019))))) {
        pickRefuge(frame, unit, threat, claim);
        return true;
    }
    if (!claim.target) {
        sim.vx[i] = sim.vy[i] = 0;
        claim.phase = 'waiting';
        return true;
    }
    const dist = planeDistanceMetres(position, claim.target);
    if (dist > 0.30) {
        moveFieldServiceUnit(sim, state, i, claim.target, Math.min(2.7, 2.1 + spec.speed * 50), dt, claim.route, metresToWorld(0.27), 0.20);
        const speed = planeDistanceMetres(position, point(sim, i));
        claim.still = speed < 0.003 ? (claim.still ?? 0) + dt : 0;
        if (claim.still > 2) { claim.still = 0; pickRefuge(frame, unit, threat, claim); }
        return true;
    }
    sim.vx[i] = sim.vy[i] = 0;
    if (claim.room && canShelter(site, fid)) {
        if (startResidentialVisit(sim, state, i, site, 0, { preserveTask: sim.role[i] === ROLE.WORKER })) {
            const visit = sim.residentialVisits.get(i);
            visit.refuge = visit.refugeHold = true;
            claim.phase = 'entering';
        } else pickRefuge(frame, unit, threat, claim);
    } else {
        claim.phase = claim.siteId ? 'assembly' : 'waiting';
    }
    return true;
}
