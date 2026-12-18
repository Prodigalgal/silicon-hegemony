import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK, UNIT_INTENT_KINDS as INTENT } from '../battlefieldCatalog.js';
import { PLANE_HEIGHT_METRES as H, PLANE_WIDTH_METRES as W } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { metresToWorld } from '../../physicalScale.js';
import { normalizeAngle, steerUnitToward } from './societyLocalMovement.js';

const CHAT_METRES = 2.15;
const PAIR_METRES = 4.8;
const GREETING_METRES = 4.5;
const distance = (sim, i, j) => Math.hypot((sim.x[j] - sim.x[i]) * W, (sim.y[j] - sim.y[i]) * H);
const remaining = (sim, i) => Math.hypot((sim.goalX[i] - sim.x[i]) * W, (sim.goalY[i] - sim.y[i]) * H);

function available(sim, i, j, greeting) {
    if (j < 0 || j === i || !sim.alive[j] || sim.factionIdx[j] !== sim.factionIdx[i]
        || sim.embarkedFerryId?.[j] >= 0 || sim.residentialVisits?.has(j) || sim.equipmentCrewByUnit?.has(j)
        || sim.medicalWoundsByUnit?.get(j)?.transport || sim.suppression?.[j] > 0.35) return false;
    const role = sim.role[j];
    return greeting ? (role === ROLE.CAPTAIN || role === ROLE.RIFLEMAN || role === ROLE.MILITIA)
        : (role === ROLE.WORKER || role === ROLE.CIVILIAN) && sim.taskState[j] === TASK.SOCIAL_GATHER && sim.taskTimer[j] > 0;
}

function assignedPeer(sim, i, greeting = false) {
    const j = (sim.socialPeerSlot?.[i] ?? 0) - 1;
    if (j < 0 || sim.unitUid[j] !== sim.socialPeerUid[i] || !available(sim, i, j, greeting)) return -1;
    if (!greeting && (sim.socialPeerSlot[j] !== i + 1 || sim.socialPeerUid[j] !== sim.unitUid[i])) return -1;
    return distance(sim, i, j) <= (greeting ? GREETING_METRES : PAIR_METRES) ? j : -1;
}

export function getSocialFocus(sim, i) {
    const greeting = sim.taskState?.[i] === TASK.MILITIA_SALUTE;
    if (!greeting && sim.taskState?.[i] !== TASK.SOCIAL_GATHER) return -1;
    const j = assignedPeer(sim, i, greeting);
    return j >= 0 && (greeting || distance(sim, i, j) <= CHAT_METRES) ? j : -1;
}

function remember(sim, i, j) {
    sim.socialPeerSlot[i] = j + 1;
    sim.socialPeerUid[i] = j < 0 ? 0 : sim.unitUid[j];
}

function findPeer(frame, i, greeting) {
    const { sim, cellHead, nextUnit, hashW, hashH, isCellPassable } = frame;
    const x = sim.x[i], y = sim.y[i];
    const range = greeting ? GREETING_METRES : PAIR_METRES;
    const x0 = Math.max(0, Math.floor((x - range / W) * hashW));
    const x1 = Math.min(hashW - 1, Math.floor((x + range / W) * hashW));
    const y0 = Math.max(0, Math.floor((y - range / H) * hashH));
    const y1 = Math.min(hashH - 1, Math.floor((y + range / H) * hashH));
    let best = -1, nearest = range;
    for (let row = y0; row <= y1; row += 1) {
        for (let col = x0; col <= x1; col += 1) {
            for (let j = cellHead[row * hashW + col]; j >= 0; j = nextUnit[j]) {
                if (!available(sim, i, j, greeting)) continue;
                const d = distance(sim, i, j);
                if (d < 0.45 || d >= nearest) continue;
                if (!greeting && (remaining(sim, j) > 1.2 || assignedPeer(sim, j) >= 0)) continue;
                if (!isCellPassable((x + sim.x[j]) * 0.5, (y + sim.y[j]) * 0.5)
                    || firstSiteAlongRoute(sim._siteNavigation, x, y, sim.x[j], sim.y[j], metresToWorld(0.12))) continue;
                best = j;
                nearest = d;
            }
        }
    }
    return best;
}

function turnTo(sim, i, j, dt) {
    const facing = Math.atan2((sim.x[j] - sim.x[i]) * W, (sim.y[j] - sim.y[i]) * H);
    const error = normalizeAngle(facing - sim.yaw[i]);
    sim.yaw[i] = normalizeAngle(sim.yaw[i] + Math.sign(error) * Math.min(Math.abs(error) * (1 - Math.exp(-6 * dt)), 3.8 * dt));
}

export function trackGreeting(frame, i, start = false) {
    const { sim, dt } = frame;
    const j = start ? findPeer(frame, i, true) : assignedPeer(sim, i, true);
    remember(sim, i, j);
    if (j < 0) return false;
    turnTo(sim, i, j, dt);
    return true;
}

export function stepSocialBreak(frame, unit) {
    const { sim, dt, isCellPassable, terrainCost, RW, RH, state } = frame;
    const { i, spec } = unit;
    const worker = sim.role[i] === ROLE.WORKER;
    const walk = (x, y) => steerUnitToward(sim, i, x, y, spec.speed * (worker ? 0.68 : 0.72), dt,
        isCellPassable, terrainCost, RW, RH, state.campaignMap, 0.00008);
    let j = assignedPeer(sim, i);
    if (j < 0 && remaining(sim, i) > 1.2) {
        walk(sim.goalX[i], sim.goalY[i]);
        return;
    }
    if (j < 0 && sim.taskState[i] === TASK.SOCIAL_GATHER) {
        j = findPeer(frame, i, false);
        remember(sim, i, j);
        if (j >= 0) remember(sim, j, i);
    }
    const gap = j < 0 ? 0 : distance(sim, i, j);
    if (gap > CHAT_METRES) {
        const fraction = (gap - 1.45) / (2 * gap);
        walk(sim.x[i] + (sim.x[j] - sim.x[i]) * fraction, sim.y[i] + (sim.y[j] - sim.y[i]) * fraction);
    } else {
        const brake = Math.exp(-8.8 * dt);
        sim.vx[i] *= brake;
        sim.vy[i] *= brake;
        if (j >= 0) {
            turnTo(sim, i, j, dt);
            sim.emitIntent?.(i, INTENT.SOCIAL_CHAT, Math.min(sim.taskTimer[i], 0.8));
        }
        if (sim.fatigue) sim.fatigue[i] = Math.max(0, sim.fatigue[i] - dt * (worker ? 0.16 : 0.18));
    }
    sim.taskTimer[i] -= dt;
    if (sim.taskTimer[i] <= 0) {
        remember(sim, i, -1);
        sim.taskState[i] = TASK.IDLE;
    }
}
