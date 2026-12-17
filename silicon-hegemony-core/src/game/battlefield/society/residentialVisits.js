import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getResidentialEntrance } from '../../sovereignty/residentialEntrances.js';
import { getSiteExpansionSteps } from '../../sovereignty/siteDimensions.js';
import { computeWorldDistBetweenPlane, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { SOCIETY_TASK_STATES } from '../battlefieldCatalog.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { FOOT_SPEED, footVelocityBlend, interactionSpeed, movementDistanceMetres } from '../unitLocomotion.js';
import { faceWorkPoint, normalizeAngle } from './walkingTurn.js';

export const RESIDENTIAL_DOOR_TIMING = Object.freeze({ open: 0.60, close: 0.72, settle: 0.19, release: 0.17 });
const CLOSING = RESIDENTIAL_DOOR_TIMING.close;
const OPENING = RESIDENTIAL_DOOR_TIMING.open;
const TURN_TOLERANCE = 0.03;
const START_DISTANCE = metresToWorld(0.65);

export function startResidentialVisit(sim, state, index, site, restSeconds, { preserveTask = false } = {}) {
    const eraIndex = getFactionEraIndex(state.factions?.[site?.ownerFactionId], 3);
    const entrance = getResidentialEntrance(site, state.campaignMap, eraIndex);
    if (!entrance) return false;
    for (const visit of sim.residentialVisits.values()) {
        if (visit.siteId === site.id) return false;
    }
    sim.residentialVisits.set(index, {
        unitUid: sim.unitUid[index], siteId: site.id, eraIndex, entrance, expansion: getSiteExpansionSteps(site),
        phase: 'approach', age: 0, restSeconds, doorOpen: 0, prevDoorOpen: 0, preserveTask,
    });
    if (!preserveTask) {
        sim.taskTargetSiteId[index] = site.id;
        sim.taskState[index] = SOCIETY_TASK_STATES.CIV_REST_HOME;
    }
    sim._societyPathByUnit?.delete(index);
    [sim.goalX[index], sim.goalY[index]] = entrance.exterior;
    return true;
}

export function clearResidentialVisit(sim, index) {
    const current = sim.residentialVisits.get(index);
    if (!sim.residentialVisits.delete(index)) return;
    if (!current?.preserveTask) {
        sim.taskTargetSiteId[index] = null;
        sim.taskState[index] = SOCIETY_TASK_STATES.IDLE;
    }
    sim._societyPathByUnit?.delete(index);
}

function faceDoor(sim, index, yaw, dt) {
    faceWorkPoint(sim, index, yaw, dt);
    return Math.abs(normalizeAngle(yaw - sim.yaw[index])) <= TURN_TOLERANCE;
}

function advanceTo(sim, index, point, dt, yaw, stop = true) {
    const dx = point[0] - sim.x[index];
    const dy = point[1] - sim.y[index];
    const distance = movementDistanceMetres(dx, dy);
    if (distance <= 0.002) {
        if (stop) sim.vx[index] = sim.vy[index] = 0;
        return true;
    }
    const pace = interactionSpeed(sim, index, FOOT_SPEED.WALK, distance);
    // Arrive slowly enough to take weight onto the lead foot before touching the door.
    const desired = stop ? Math.min(pace, Math.sqrt(2 * 3.9 * distance)) : pace;
    const ratio = metresToWorld(desired) / Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
    const step = footVelocityBlend(sim, index, dx * ratio - sim.vx[index], dy * ratio - sim.vy[index], dt, 1);
    sim.vx[index] += (dx * ratio - sim.vx[index]) * step;
    sim.vy[index] += (dy * ratio - sim.vy[index]) * step;
    const vx = sim.vx[index] * SANDTABLE_WORLD_W, vy = sim.vy[index] * SANDTABLE_WORLD_H;
    const mx = dx * SANDTABLE_WORLD_W, my = dy * SANDTABLE_WORLD_H;
    const reaches = (vx * mx + vy * my) * dt >= mx * mx + my * my;
    if (reaches) {
        [sim.x[index], sim.y[index]] = point;
        if (stop) sim.vx[index] = sim.vy[index] = 0;
    } else {
        sim.x[index] += sim.vx[index] * dt;
        sim.y[index] += sim.vy[index] * dt;
    }
    faceDoor(sim, index, yaw, dt);
    return reaches;
}

export function stepResidentialVisit(frame, unit) {
    const { sim, state, dt, isCellPassable, terrainCost, RW, RH } = frame;
    const { i, spec, fid } = unit;
    const visit = sim.residentialVisits.get(i);
    if (!visit) return false;
    const site = state.worldSites?.byId?.[visit.siteId];
    const expansion = getSiteExpansionSteps(site);
    if (site?.status === 'operational' && ((visit.expansion ?? 0) !== expansion || !visit.entrance?.innerLanding)) {
        visit.entrance = getResidentialEntrance(site, state.campaignMap, visit.eraIndex);
        visit.expansion = expansion;
    }
    const { entrance } = visit;
    if (visit.unitUid !== sim.unitUid[i] || site?.status !== 'operational' || site.ownerFactionId !== fid
        || getFactionEraIndex(state.factions?.[fid], 3) !== visit.eraIndex
        || !entrance || !isCellPassable(...entrance.exterior)) {
        clearResidentialVisit(sim, i);
        return false;
    }
    const phase = visit.phase;
    const walking = ['approach', 'walkToDoor', 'enter', 'stepAside', 'walkToInnerLatch', 'walkToExitLine', 'exit', 'walkAway'].includes(phase);
    if (!walking) sim.vx[i] = sim.vy[i] = 0;
    const inward = normalizeAngle(entrance.yaw + Math.PI);
    visit.prevDoorOpen = visit.doorOpen;
    visit.age += dt;
    let next = null;
    if (visit.phase === 'approach') {
        if (visit.age > 16 || (!visit.refuge && sim.suppression[i] > 0.55)) {
            clearResidentialVisit(sim, i);
            return false;
        }
        const [x, y] = entrance.exterior;
        if (computeWorldDistBetweenPlane(sim.x[i], sim.y[i], x, y) > START_DISTANCE) {
            steerUnitToward(sim, i, x, y, spec.speed * 0.7, dt, isCellPassable, terrainCost, RW, RH,
                state.campaignMap, START_DISTANCE / SANDTABLE_WORLD_W);
        } else next = 'walkToDoor';
    } else if (phase === 'walkToDoor') {
        if (advanceTo(sim, i, entrance.handle, dt, inward)) next = 'alignToEnter';
    } else if (phase === 'alignToEnter') {
        if (faceDoor(sim, i, inward, dt) && visit.age >= RESIDENTIAL_DOOR_TIMING.settle) next = 'open';
    } else if (phase === 'open' || phase === 'openToExit') {
        visit.doorOpen = Math.min(1, visit.doorOpen + dt / OPENING);
        if (visit.doorOpen >= 1 - 1e-7) {
            visit.doorOpen = 1;
            next = phase === 'open' ? 'enter' : 'walkToExitLine';
        }
    } else if (phase === 'enter') {
        if (advanceTo(sim, i, entrance.innerLanding ?? entrance.interior, dt, inward)) next = 'stepAside';
    } else if (phase === 'stepAside') {
        if (advanceTo(sim, i, entrance.interior, dt, inward + Math.PI * 0.5)) next = 'inside';
    } else if (phase === 'inside') {
        visit.doorOpen = Math.max(0, visit.doorOpen - dt / CLOSING);
        sim.fatigue[i] = Math.max(0, sim.fatigue[i] - dt * 0.20);
        if (!visit.refugeHold && visit.age >= visit.restSeconds && visit.doorOpen <= 1e-7) next = 'faceExit';
    } else if (phase === 'faceExit') {
        if (faceDoor(sim, i, entrance.yaw, dt)) next = 'walkToInnerLatch';
    } else if (phase === 'walkToInnerLatch') {
        if (advanceTo(sim, i, entrance.innerLatch ?? entrance.interior, dt, entrance.yaw)) next = 'settleInside';
    } else if (phase === 'settleInside') {
        if (visit.age >= RESIDENTIAL_DOOR_TIMING.settle) next = 'openToExit';
    } else if (phase === 'walkToExitLine') {
        if (advanceTo(sim, i, entrance.innerLanding ?? entrance.interior, dt, entrance.yaw)) next = 'exit';
    } else if (phase === 'exit') {
        if (advanceTo(sim, i, entrance.handle, dt, entrance.yaw)) next = 'faceLatch';
    } else if (phase === 'faceLatch') {
        // Take a planted turn only after clearing the leaf's path.
        if (faceDoor(sim, i, inward, dt)) next = 'close';
    } else if (phase === 'close') {
        visit.doorOpen = Math.max(0, visit.doorOpen - dt / CLOSING);
        if (visit.doorOpen <= 1e-7) {
            visit.doorOpen = 0;
            next = 'releaseLatch';
        }
    } else if (phase === 'releaseLatch') {
        if (visit.age >= RESIDENTIAL_DOOR_TIMING.release) next = 'faceAway';
    } else if (phase === 'faceAway') {
        if (faceDoor(sim, i, entrance.yaw, dt)) next = 'walkAway';
    } else if (phase === 'walkAway' && advanceTo(sim, i, entrance.exterior, dt, entrance.yaw, false)) {
        clearResidentialVisit(sim, i);
    }
    if (next) {
        visit.phase = next;
        visit.age = 0;
    }
    return true;
}

export function isUnitIndoors(visit) {
    return Boolean(visit && ['stepAside', 'inside', 'faceExit', 'walkToInnerLatch', 'settleInside', 'openToExit', 'walkToExitLine'].includes(visit.phase));
}

export function isVisitHidden(visit) {
    return visit?.phase === 'inside' || visit?.phase === 'faceExit';
}
