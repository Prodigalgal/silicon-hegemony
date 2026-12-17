import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK, UNIT_ORDER_MODES as ORDER } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint, findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { interactionSpeed, strideRadiansPerSecond } from '../unitLocomotion.js';
import { cabClimbPose, cabDoorPose } from '../logistics/truckCab.js';
import { chariotDeck, deckClimb } from '../logistics/chariotDeck.js';
import { cartBoarding } from '../logistics/cartBench.js';
import { cargoWalkRoute } from '../logistics/cargoWalkRoute.js';
import { getMedicalWound, hasMedicalMovementOverride } from './medicalWounds.js';

const MILITARY_CREW = new Set([ROLE.RIFLEMAN, ROLE.MG_TROOPER, ROLE.ROCKET_TROOPER, ROLE.VANGUARD, ROLE.ARCHER]);

export function offsetPoint({ x, y, yaw }, side, fore) {
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    return [x + metresToWorld(cos * side + sin * fore) / W, y + metresToWorld(-sin * side + cos * fore) / H];
}

export function cabPoint(crew, pose) {
    const scale = (crew.cartScale ?? crew.cabScale) * METRES_PER_WORLD_UNIT;
    return offsetPoint(crew.anchor, pose.x * scale, pose.z * scale);
}

export function stationPoint(crew, seat, approaching = false) {
    const { anchor, halfWidth = 1.5, halfLength = 2, clearanceRadius = halfLength / 0.85, enclosed } = crew;
    const deck = chariotDeck(crew);
    if (deck) {
        const pose = deckClimb(deck, seat, approaching ? 0 : 1);
        return offsetPoint(anchor, pose.x, pose.z);
    }
    if (crew.cabScale) return cabPoint(crew, approaching ? cabDoorPose(0) : cabClimbPose(1));
    if (crew.cartScale) return cabPoint(crew, cartBoarding(approaching ? 0 : 1, crew.entrySide));
    if (crew.entry && approaching) {
        return [crew.entry[0] + metresToWorld((seat % 3 - 1) * 0.6) / W,
            crew.entry[1] + metresToWorld(Math.floor(seat / 3) * 0.75) / H];
    }
    if (crew.rearEntry && approaching) {
        return offsetPoint(anchor, (seat % 3 - 1) * 0.58, -clearanceRadius - 0.57);
    }
    if (crew.enclosed && !crew.openPlatform && approaching) {
        const fore = crew.role === ROLE.TANK ? -halfLength * 0.25 : halfLength * 0.43;
        const clearance = Math.max(halfWidth + 0.65, clearanceRadius + 0.48);
        const side = crew.role === ROLE.TANK && seat % 2 ? 1 : -1;
        return offsetPoint(anchor, side * (clearance + Math.floor(seat / 3) * 0.62), fore + (seat % 3 - 1) * 0.58);
    }
    const side = seat % 2 ? 1 : -1;
    const fore = seat < 2 ? 0.3 : -halfLength * (0.56 + (seat - 2) * 0.32);
    const width = approaching ? Math.max(halfWidth + 0.9, clearanceRadius + 0.48)
        : (enclosed ? halfWidth * 0.45 : halfWidth + 0.52);
    return offsetPoint(anchor, side * width, fore);
}

export function moveTo(sim, index, point, speed, dt, acceleration = Infinity) {
    const dx = point[0] - sim.x[index];
    const dy = point[1] - sim.y[index];
    const distance = Math.hypot(dx * W, dy * H);
    let pace = interactionSpeed(sim, index, speed, distance * METRES_PER_WORLD_UNIT);
    if (Number.isFinite(acceleration)) {
        const previous = Math.hypot(sim.vx[index] * W, sim.vy[index] * H) * METRES_PER_WORLD_UNIT;
        pace = Math.min(pace, previous + acceleration * dt);
    }
    const fraction = Math.min(1, metresToWorld(pace) * dt / Math.max(1e-8, distance));
    sim.vx[index] = dx * fraction / dt;
    sim.vy[index] = dy * fraction / dt;
    sim.x[index] += dx * fraction;
    sim.y[index] += dy * fraction;
    if (distance > 1e-6) {
        sim.yaw[index] = Math.atan2(dx * W, dy * H);
        sim.stridePhase[index] += strideRadiansPerSecond(distance * METRES_PER_WORLD_UNIT * fraction / dt) * dt;
    }
    return fraction === 1;
}

export function fitForDeck(sim, index) {
    const wound = getMedicalWound(sim, index);
    return !(wound?.missingLimbs || wound?.bleedPerSec || hasMedicalMovementOverride(sim, index));
}

function canServeAsCrew(sim, crew, index) {
    const role = sim.role[index];
    const task = sim.taskState[index];
    const civilian = crew.civilianOperators && (role === ROLE.CIVILIAN || role === ROLE.WORKER)
        && (task === TASK.IDLE || (crew.acceptsFarmingOperators && task === TASK.CIV_FARMING)) && !sim.carryKind[index];
    return sim.alive[index] && sim.factionIdx[index] === crew.factionIdx && (MILITARY_CREW.has(role) || civilian)
        && sim.embarkedFerryId[index] < 0 && sim.corpsId[index] < 0 && sim.orderMode[index] === ORDER.LOOSE_PATROL
        && !sim.passengerTransfersByUnit.has(index) && !sim.equipmentCrewByUnit.has(index) && !sim.cargoHandlingByUnit.has(index)
        && !sim.workMaterialOrdersByUnit.has(index) && !sim.harvestLoads.has(index)
        && !sim.supplyTrips.has(index) && !hasMedicalMovementOverride(sim, index)
        && !sim.residentialVisits.has(index) && sim.suppression[index] < 0.5;
}

export function findCrewMember(sim, state, key, crew, seat, entry = stationPoint(crew, seat, true), maxFatigue = 1) {
    const openSeat = crew.cartScale || chariotDeck(crew);
    if (openSeat && !isPassablePlanePoint(state.campaignMap, ...entry)) return;
    const step = isPassablePlanePoint(state.campaignMap, ...entry) ? entry : clampToPassablePlanePoint(state.campaignMap, ...entry, 6);
    if (!isPassablePlanePoint(state.campaignMap, ...step)) return;
    const blocked = crew.boardingRetry?.[seat];
    const candidates = [];
    for (let a = 0; a < sim.aliveListLen; a += 1) {
        const index = sim.aliveIndices[a];
        if (!canServeAsCrew(sim, crew, index) || sim.fatigue[index] > maxFatigue) continue;
        if (blocked?.uid === sim.unitUid[index] && sim.simTimeSec < blocked.untilSec) continue;
        if (openSeat && !fitForDeck(sim, index)) continue;
        const distance = Math.hypot((sim.x[index] - step[0]) * W, (sim.y[index] - step[1]) * H);
        const pace = 1 - 0.35 * (sim.fatigue[index] ?? 0);
        if (distance <= metresToWorld(crew.musterRadius ?? 160)) candidates.push({ index, distance: distance / pace });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    let best = null;
    let shortest = Infinity;
    for (const { index, distance } of candidates.slice(0, 8)) {
        if (distance >= shortest) break;
        const start = [sim.x[index], sim.y[index]];
        let path = hasClearLandLine(state.campaignMap, ...start, ...step, 0) ? [start, step]
            : findContinuousLandPath(state.campaignMap, ...start, ...step, { maxExpansions: 4000 }).waypoints;
        if (!path || path.length < 2) continue;
        if (crew.cartScale) {
            const { x, y, yaw } = crew.anchor;
            const route = { points: { vehicle: [x, y], scale: crew.cartScale, accessYaw: yaw, support: 'cart' },
                parkingYardSiteId: crew.parkingYardSiteId };
            const walk = [start];
            for (const end of path.slice(1)) {
                const leg = cargoWalkRoute(state, route, walk.at(-1), end);
                if (!leg) { walk.length = 0; break; }
                walk.push(...leg);
            }
            if (!walk.length || walk.some((p, j) => j > 0 &&
                !hasClearLandLine(state.campaignMap, ...walk[j - 1], ...p, 0))) continue;
            path = walk;
        }
        const route = path.reduce((sum, point, i) => i ? sum + Math.hypot(
            (point[0] - path[i - 1][0]) * W, (point[1] - path[i - 1][1]) * H) : 0, 0);
        const eta = route / (1 - 0.35 * (sim.fatigue[index] ?? 0));
        if (eta < shortest) {
            shortest = eta;
            best = { index, uid: sim.unitUid[index], phase: 'approach', equipment: key, seat, path, waypoint: 1, progress: 0 };
        }
    }
    return best;
}

export function findCartDriver(sim, state, key, crew) {
    let selected, shortest = Infinity;
    for (const side of [-1, 1]) {
        const entry = cabPoint(crew, cartBoarding(0, side));
        const member = findCrewMember(sim, state, key, crew, 0, entry);
        if (!member) continue;
        const distance = member.path.reduce((sum, p, j, a) => j ? sum +
            Math.hypot((p[0] - a[j - 1][0]) * W, (p[1] - a[j - 1][1]) * H) : 0, 0);
        if (distance < shortest) {
            selected = member;
            crew.entrySide = side;
            shortest = distance;
        }
    }
    return selected;
}

export function releaseCrewMember(sim, state, crew, member) {
    const index = member.index;
    if (sim.equipmentCrewByUnit.get(index) === member) sim.equipmentCrewByUnit.delete(index);
    if (!sim.alive[index] || sim.unitUid[index] !== member.uid) return;
    if (sim.embarkedFerryId[index] === crew.cabinId) {
        const position = stationPoint(crew, member.seat, true);
        const [x, y] = clampToPassablePlanePoint(state.campaignMap, ...position);
        sim.x[index] = sim.prevX[index] = x;
        sim.y[index] = sim.prevY[index] = y;
        sim.embarkedFerryId[index] = -1;
    }
    sim.vx[index] = sim.vy[index] = 0;
}
