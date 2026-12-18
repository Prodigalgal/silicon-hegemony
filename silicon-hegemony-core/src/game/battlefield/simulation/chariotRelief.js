import { getEraRoleSpec } from '../../eraCatalog.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';
import { isPassablePlanePoint, hasClearLandLine } from '../continuousPathfinding.js';
import { chariotDeck, deckClimb, DECK_EXIT, exitTurn } from '../logistics/chariotDeck.js';
import { firstSiteAlongRoute, steerAroundUnitSites } from '../navigation/siteNavigation.js';
import { FOOT_SPEED } from '../unitLocomotion.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { findCrewMember, fitForDeck, moveTo, offsetPoint, releaseCrewMember, stationPoint } from './crewAccess.js';
import { getGroundRepairJob } from './repairDamage.js';
import { getGroundDriveProfile, groundLongitudinalSpeed, groundSpeedToPlane, integrateGroundDrive } from './groundVehicleMotion.js';

const present = (sim, crew, member) => member && sim.alive[member.index] && sim.unitUid[member.index] === member.uid
    && sim.factionIdx[member.index] === crew.factionIdx && sim.equipmentCrewByUnit.get(member.index) === member;
const distance = (x, y, point) => Math.hypot((point[0] - x) * W, (point[1] - y) * H);
const atRest = (sim, key) => !sim.vx[key] && !sim.vy[key];

function clearRequest(sim, state, crew) {
    if (crew.relief) releaseCrewMember(sim, state, crew, crew.relief);
    delete crew.relief;
    delete crew.deckOrder;
    crew.nextReliefAt = sim.simTimeSec + 12;
    crew.nextMusterAt = sim.simTimeSec;
    sim.summaryRevision++;
}

export function orderChariotCrew(sim, state, factionId, unitUid, mode, memberUid) {
    const key = Number.isSafeInteger(unitUid) && unitUid > 0 ? sim.findUnitIdxByUid(unitUid) : -1;
    const crew = sim.equipmentCrews.get(key);
    if (!chariotDeck(crew) || crew.uid !== unitUid || sim.unitUid[key] !== unitUid || sim.role[key] !== crew.role
        || sim.unitEra[key] !== crew.era || sim.factionIdx[key] !== crew.factionIdx || sim.factionIds[crew.factionIdx] !== factionId) {
        return { ok: false, error: '请选择己方的原始或古典战车。' };
    }
    if (mode === 'resume') {
        if (crew.deckOrder?.stage === 'leaving' || (!crew.parked && !crew.deckOrder)) {
            return { ok: false, error: '当前无法重新召集乘员。' };
        }
        crew.parked = false;
        clearRequest(sim, state, crew);
        return { ok: true };
    }
    if (crew.parked || crew.deckOrder || sim.embarkedFerryId[key] >= 0 || getGroundRepairJob(sim, key)) {
        return { ok: false, error: '战车已停放或正在执行其他作业。' };
    }
    const seat = crew.members.findIndex(m => m?.uid === memberUid && m?.phase === 'seated' && present(sim, crew, m));
    if (mode !== 'park' && (mode !== 'relieve' || seat < 0)) return { ok: false, error: '该岗位已发生变化。' };
    crew.deckOrder = { mode, seat, memberUid, stage: 'braking' };
    sim.summaryRevision++;
    return { ok: true };
}

function stopTeam(sim, state, key, crew, dt) {
    const { x, y, yaw } = crew.anchor;
    const drive = getGroundDriveProfile(crew.role, crew.era, getEraRoleSpec(crew.role, crew.era));
    const speed = groundLongitudinalSpeed(sim.vx[key], sim.vy[key], yaw);
    const next = integrateGroundDrive({ x, y, yaw, dt, drive, speed, vx: 0, vy: 0, reverseAllowed: false });
    if (hasClearLandLine(state.campaignMap, x, y, next.x, next.y, 0)
        && !firstSiteAlongRoute(sim._siteNavigation, x, y, next.x, next.y, metresToWorld(crew.clearanceRadius))) {
        sim.x[key] = crew.anchor.x = next.x;
        sim.y[key] = crew.anchor.y = next.y;
        [sim.vx[key], sim.vy[key]] = groundSpeedToPlane(next.speed, yaw);
    } else sim.vx[key] = sim.vy[key] = 0;
}

function walkable(sim, state, from, to) {
    return isPassablePlanePoint(state.campaignMap, ...to) && hasClearLandLine(state.campaignMap, ...from, ...to, 0)
        && !firstSiteAlongRoute(sim._siteNavigation, ...from, ...to, metresToWorld(0.24));
}

function exitLane(sim, state, crew, seat) {
    const deck = chariotDeck(crew);
    const back = stationPoint(crew, seat, true);
    const side = offsetPoint(crew.anchor, (seat ? 1 : -1) * (deck.stance + DECK_EXIT.side), deck.approach - DECK_EXIT.back);
    if (!walkable(sim, state, stationPoint(crew, seat), back) || !walkable(sim, state, back, side)) return null;
    for (let a = 0; a < sim.aliveListLen; a++) {
        const i = sim.aliveIndices[a];
        if (!sim.alive[i] || sim.embarkedFerryId[i] >= 0 || crew.members.some(m => m?.index === i || m?.equipment === i)) continue;
        const gap = metresToWorld(0.26) + getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius;
        if (distance(sim.x[i], sim.y[i], back) < gap || distance(sim.x[i], sim.y[i], side) < gap) return null;
    }
    return side;
}

function reserveRelief(sim, state, key, crew, seat, automatic) {
    const deck = chariotDeck(crew);
    const wait = offsetPoint(crew.anchor, (seat ? 1 : -1) * deck.stance, deck.approach - 1.4);
    if (!walkable(sim, state, stationPoint(crew, seat, true), wait)) return false;
    const sub = findCrewMember(sim, state, key, crew, seat, wait, automatic ? 0.48 : 0.8);
    if (!sub || (automatic && distance(sim.x[sub.index], sim.y[sub.index], wait) > metresToWorld(24))) return false;
    crew.relief = sub;
    sub.lastAdvance = sim.simTimeSec;
    sim.equipmentCrewByUnit.set(sub.index, sub);
    sim.summaryRevision++;
    return true;
}

function tryRest(sim, state, key, crew) {
    if (sim.simTimeSec < (crew.nextReliefAt ?? 0) || !atRest(sim, key) || sim.suppression[key] > 0.2
        || sim.lastThreatAge[key] < 6 || crew.members.some(m => !present(sim, crew, m) || m.phase !== 'seated')) return;
    crew.nextReliefAt = sim.simTimeSec + 6;
    const seat = sim.fatigue[crew.members[0].index] >= sim.fatigue[crew.members[1].index] ? 0 : 1;
    const member = crew.members[seat];
    if (sim.fatigue[member.index] < 0.86 || !reserveRelief(sim, state, key, crew, seat, true)) return;
    crew.deckOrder = { mode: 'relieve', seat, memberUid: member.uid, automatic: true, stage: 'waiting' };
}

function awaitRelief(sim, state, crew, dt) {
    const sub = crew.relief;
    const i = sub.index;
    const goal = sub.path[sub.waypoint];
    const remaining = distance(sim.x[i], sim.y[i], goal);
    if (sub.nearest == null || sub.nearest - remaining > metresToWorld(0.25)) {
        sub.nearest = remaining;
        sub.lastAdvance = sim.simTimeSec;
    }
    const detour = steerAroundUnitSites(sim, i, sim.x[i], sim.y[i], ...goal);
    const speed = Math.min(FOOT_SPEED.JOG, Math.sqrt(0.46 ** 2 + 2.8 * remaining / metresToWorld(1)));
    if (!moveTo(sim, i, detour ?? goal, speed, dt, 2.35) || distance(sim.x[i], sim.y[i], goal) > metresToWorld(0.04)) return false;
    if (sub.waypoint < sub.path.length - 1) {
        sub.waypoint++;
        delete sub.nearest;
        return false;
    }
    sub.lastAdvance = sim.simTimeSec;
    sim.vx[i] = sim.vy[i] = 0;
    sim.yaw[i] = crew.anchor.yaw;
    return true;
}

// A relief is reserved separately. Keep the outgoing operator on duty until
// their replacement is physically at the waiting point behind the step.
export function stepDeckOrders(sim, state, key, crew, dt) {
    if (crew.parked || sim.embarkedFerryId[key] >= 0) return;
    if (getGroundRepairJob(sim, key) && crew.deckOrder?.stage !== 'leaving') {
        if (crew.deckOrder) clearRequest(sim, state, crew);
        return;
    }
    if (!crew.deckOrder) tryRest(sim, state, key, crew);
    const order = crew.deckOrder;
    if (!order) return;
    const { seat, mode } = order;
    if (order.stage === 'leaving') {
        if (crew.members.some(m => m?.phase === 'dismounting' || m?.phase === 'clearing')) return;
        if (mode === 'park') crew.parked = true;
        if (present(sim, crew, crew.relief) && fitForDeck(sim, crew.relief.index) && !crew.members[seat]) {
            const sub = crew.relief;
            sub.path = [[sim.x[sub.index], sim.y[sub.index]], stationPoint(crew, seat, true)];
            sub.waypoint = 1;
            crew.members[seat] = sub;
            delete crew.relief;
        }
        clearRequest(sim, state, crew);
        return;
    }
    if (!atRest(sim, key)) {
        stopTeam(sim, state, key, crew, dt);
        return;
    }
    if (mode === 'relieve') {
        const current = crew.members[seat];
        if (!present(sim, crew, current) || current.uid !== order.memberUid
            || (order.automatic && (sim.lastThreatAge[key] < 3 || sim.suppression[key] > 0.2))) {
            return clearRequest(sim, state, crew);
        }
        if (!crew.relief) {
            if (sim.simTimeSec < (order.retryAt ?? 0)) return;
            order.retryAt = sim.simTimeSec + 1.5;
            order.stage = 'waiting';
            if (!reserveRelief(sim, state, key, crew, seat, false)) return;
        }
        if (!present(sim, crew, crew.relief) || !fitForDeck(sim, crew.relief.index)
            || sim.simTimeSec - crew.relief.lastAdvance > 8) return clearRequest(sim, state, crew);
        order.stage = 'incoming';
        if (!awaitRelief(sim, state, crew, dt)) return;
    }
    const leaving = crew.members.filter(m => present(sim, crew, m) && (mode === 'park' || m.seat === seat));
    const lanes = leaving.map(m => m.phase === 'approach' ? true : exitLane(sim, state, crew, m.seat));
    if (lanes.some(lane => !lane)) {
        order.stage = 'blocked';
        if (order.automatic) clearRequest(sim, state, crew);
        return;
    }
    order.stage = 'leaving';
    for (const [n, m] of leaving.entries()) {
        if (m.phase === 'approach') {
            releaseCrewMember(sim, state, crew, m);
            crew.members[m.seat] = null;
            continue;
        }
        m.exitTarget = lanes[n];
        m.startYaw = crew.anchor.yaw;
        m.progress = m.prevProgress = m.phase === 'seated' ? 1 : m.progress;
        m.stowProgress = m.prevStowProgress = m.stowProgress ?? 1;
        m.phase = 'dismounting';
    }
    sim.summaryRevision++;
}

export function stepDeckDeparture(sim, state, crew, m, dt) {
    const deck = chariotDeck(crew);
    const i = m.index;
    if (m.phase === 'clearing') {
        const remaining = distance(sim.x[i], sim.y[i], m.exitTarget) / metresToWorld(1);
        const pace = Math.min(FOOT_SPEED.WALK, Math.sqrt(0.28 ** 2 + 2.4 * remaining));
        m.clearTime = (m.clearTime ?? 0) + dt;
        if (m.clearTime < 3 && remaining < 1.65 && walkable(sim, state, [sim.x[i], sim.y[i]], m.exitTarget)
            && !moveTo(sim, i, m.exitTarget, pace, dt, 2.35)) return;
        releaseCrewMember(sim, state, crew, m);
        crew.members[m.seat] = null;
        sim.summaryRevision++;
        return;
    }
    m.prevProgress = m.progress;
    m.prevStowProgress = m.stowProgress;
    const climb = Math.min(dt, m.progress * deck.descentSeconds);
    m.progress = Math.max(0, m.progress - climb / deck.descentSeconds);
    const pose = deckClimb(deck, m.seat, m.progress);
    const [x, y] = offsetPoint(crew.anchor, pose.x, pose.z);
    sim.vx[i] = (x - sim.x[i]) / dt;
    sim.vy[i] = (y - sim.y[i]) / dt;
    sim.x[i] = x;
    sim.y[i] = y;
    sim.yaw[i] = crew.anchor.yaw;
    if (m.progress > 0) return;
    sim.embarkedFerryId[i] = -1;
    m.stowProgress = Math.max(0, m.stowProgress - (dt - climb) / deck.recoverGearSeconds);
    sim.yaw[i] += exitTurn(m.seat, 1 - m.stowProgress / DECK_EXIT.pivot);
    if (!m.stowProgress) {
        m.phase = 'clearing';
        sim.summaryRevision++;
    }
}
