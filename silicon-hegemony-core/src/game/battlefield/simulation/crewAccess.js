import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK, UNIT_ORDER_MODES as ORDER } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint, findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { civilianGaitSpeed, interactionSpeed, strideRadiansPerSecond } from '../unitLocomotion.js';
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

export function moveTo(sim, index, point, speed, dt, acceleration = Infinity, hurry = false) {
    const dx = point[0] - sim.x[index];
    const dy = point[1] - sim.y[index];
    const distance = Math.hypot(dx * W, dy * H);
    const metres = distance * METRES_PER_WORLD_UNIT;
    let pace = hurry
        ? Math.min(speed, civilianGaitSpeed(sim, index, true, metres))
        : interactionSpeed(sim, index, speed, metres);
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

export const VEHICLE_EXIT_KINDS = Object.freeze({
    HATCH: 'hatch',
    DOOR: 'door',
    RAMP: 'ramp',
    DECK: 'deck',
    OPEN: 'open',
});

export const VEHICLE_EXIT_THRESHOLD = 0.45;

function buildExitAnchor(anchor, id, kind, {
    side = 0,
    fore = 0,
    dropSide = side,
    dropFore = fore,
    clearSide = dropSide,
    clearFore = dropFore,
    capacity = 1,
    openSec = 0.25,
    climbSec = 0.85,
} = {}) {
    return {
        id,
        kind,
        capacity,
        openSec,
        climbSec,
        hatchPoint: offsetPoint(anchor, side, fore),
        dropPoint: offsetPoint(anchor, dropSide, dropFore),
        clearPoint: offsetPoint(anchor, clearSide, clearFore),
    };
}

/**
 * Resolves prioritized physical exit anchors (hatches, doors, rear ramp, open deck)
 * for a ground vehicle or transport wreck, ordered by seat preference with fallbacks.
 */
export function resolveVehicleExitAnchors(vehicle, seat = 0) {
    const anchor = vehicle?.anchor ?? { x: vehicle?.x ?? 0, y: vehicle?.y ?? 0, yaw: vehicle?.yaw ?? 0 };
    const halfWidth = vehicle?.halfWidth ?? 1.6;
    const halfLength = vehicle?.halfLength ?? 2.8;
    const clearance = Math.max(vehicle?.clearanceRadius ?? (Math.max(halfWidth, halfLength) + 0.6), halfWidth + 0.85);
    const clearDist = Math.max(clearance + 6.8, 11.4, vehicle?.clearDistanceMetres ?? 0);
    const seatSpread = ((seat % 3) - 1) * 0.85;

    const deck = chariotDeck(vehicle);
    if (deck) {
        const rearExit = deckClimb(deck, seat, 0);
        const sideSign = seat % 2 ? 1 : -1;
        return [
            buildExitAnchor(anchor, 'deck_rear', VEHICLE_EXIT_KINDS.DECK, {
                side: rearExit.x,
                fore: deck.rear - 0.12,
                dropSide: rearExit.x,
                dropFore: rearExit.z,
                clearSide: rearExit.x + sideSign * 2.2,
                clearFore: -clearDist,
                capacity: 2,
                openSec: 0,
                climbSec: 0.62,
            }),
            buildExitAnchor(anchor, 'deck_left', VEHICLE_EXIT_KINDS.DECK, {
                side: -halfWidth - 0.15,
                fore: -halfLength * 0.2,
                dropSide: -(clearance + 0.55),
                dropFore: -halfLength * 0.2,
                clearSide: -clearDist,
                clearFore: -2.0 + seatSpread,
                capacity: 1,
                openSec: 0,
                climbSec: 0.72,
            }),
            buildExitAnchor(anchor, 'deck_right', VEHICLE_EXIT_KINDS.DECK, {
                side: halfWidth + 0.15,
                fore: -halfLength * 0.2,
                dropSide: clearance + 0.55,
                dropFore: -halfLength * 0.2,
                clearSide: clearDist,
                clearFore: -2.0 + seatSpread,
                capacity: 1,
                openSec: 0,
                climbSec: 0.72,
            }),
        ];
    }

    if (vehicle?.cartScale) {
        const primarySide = vehicle.entrySide ?? -1;
        const primaryPose = cartBoarding(0, primarySide);
        const altPose = cartBoarding(0, -primarySide);
        const scale = vehicle.cartScale * METRES_PER_WORLD_UNIT;
        return [
            buildExitAnchor(anchor, primarySide < 0 ? 'deck_left' : 'deck_right', VEHICLE_EXIT_KINDS.DECK, {
                side: primarySide * halfWidth,
                fore: primaryPose.z * scale,
                dropSide: primaryPose.x * scale,
                dropFore: primaryPose.z * scale,
                clearSide: primarySide * clearDist,
                clearFore: primaryPose.z * scale + seatSpread,
                capacity: 1,
                openSec: 0,
                climbSec: 0.65,
            }),
            buildExitAnchor(anchor, primarySide < 0 ? 'deck_right' : 'deck_left', VEHICLE_EXIT_KINDS.DECK, {
                side: -primarySide * halfWidth,
                fore: altPose.z * scale,
                dropSide: altPose.x * scale,
                dropFore: altPose.z * scale,
                clearSide: -primarySide * clearDist,
                clearFore: altPose.z * scale + seatSpread,
                capacity: 1,
                openSec: 0,
                climbSec: 0.72,
            }),
        ];
    }

    if (vehicle?.cabScale || vehicle?.convoyId != null) {
        const doorPose = vehicle?.cabScale ? cabDoorPose(1) : null;
        const scale = (vehicle?.cabScale ?? 0) * METRES_PER_WORLD_UNIT;
        const leftDropSide = doorPose ? Math.min(-(halfWidth + 0.55), doorPose.x * scale) : -(clearance + 0.55);
        const doorFore = doorPose ? doorPose.z * scale : halfLength * 0.36;
        return [
            buildExitAnchor(anchor, 'door_left', VEHICLE_EXIT_KINDS.DOOR, {
                side: -halfWidth - 0.15,
                fore: doorFore,
                dropSide: leftDropSide,
                dropFore: doorFore,
                clearSide: -clearDist,
                clearFore: doorFore + seatSpread,
                capacity: 1,
                openSec: 0.24,
                climbSec: 0.76,
            }),
            buildExitAnchor(anchor, 'door_right', VEHICLE_EXIT_KINDS.DOOR, {
                side: halfWidth + 0.15,
                fore: doorFore,
                dropSide: -leftDropSide,
                dropFore: doorFore,
                clearSide: clearDist,
                clearFore: doorFore + seatSpread,
                capacity: 1,
                openSec: 0.24,
                climbSec: 0.80,
            }),
            buildExitAnchor(anchor, 'ramp_rear', VEHICLE_EXIT_KINDS.RAMP, {
                side: seatSpread * 0.45,
                fore: -halfLength - 0.15,
                dropSide: seatSpread * 0.55,
                dropFore: -(clearance + 0.65),
                clearSide: seatSpread * 1.4,
                clearFore: -clearDist,
                capacity: 2,
                openSec: 0.30,
                climbSec: 0.78,
            }),
        ];
    }

    if (vehicle?.role === ROLE.TANK) {
        // Sequential tank hatch egress: primary turret/hull hatch (capacity 1) with opposite-side and rear-deck fallbacks.
        const dropSide = Math.max(halfWidth + 0.95, clearance + 0.48);
        return [
            buildExitAnchor(anchor, 'hatch_turret_left', VEHICLE_EXIT_KINDS.HATCH, {
                side: -(halfWidth + 0.22),
                fore: -halfLength * 0.12,
                dropSide: -dropSide,
                dropFore: -halfLength * 0.12 + seatSpread * 0.45,
                clearSide: -clearDist,
                clearFore: -1.4 + seatSpread * 1.5,
                capacity: 1,
                openSec: 0.25,
                climbSec: 0.88,
            }),
            buildExitAnchor(anchor, 'hatch_turret_right', VEHICLE_EXIT_KINDS.HATCH, {
                side: halfWidth + 0.22,
                fore: -halfLength * 0.12,
                dropSide,
                dropFore: -halfLength * 0.12 + seatSpread * 0.45,
                clearSide: clearDist,
                clearFore: -1.4 + seatSpread * 1.5,
                capacity: 1,
                openSec: 0.25,
                climbSec: 0.90,
            }),
            buildExitAnchor(anchor, 'hatch_rear_deck', VEHICLE_EXIT_KINDS.HATCH, {
                side: seatSpread * 0.35,
                fore: -halfLength - 0.18,
                dropSide: seatSpread * 0.55,
                dropFore: -(clearance + 0.62),
                clearSide: seatSpread * 1.6,
                clearFore: -clearDist,
                capacity: 1,
                openSec: 0.28,
                climbSec: 0.95,
            }),
            buildExitAnchor(anchor, 'hatch_front_left', VEHICLE_EXIT_KINDS.HATCH, {
                side: -(halfWidth + 0.22),
                fore: halfLength * 0.38,
                dropSide: -dropSide,
                dropFore: halfLength * 0.42,
                clearSide: -clearDist,
                clearFore: halfLength + 2.4,
                capacity: 1,
                openSec: 0.26,
                climbSec: 0.92,
            }),
        ];
    }

    if (vehicle?.rearEntry || (vehicle?.role === ROLE.CHARIOT && (vehicle?.era ?? 3) >= 2)) {
        const dropSide = Math.max(halfWidth + 0.85, clearance + 0.48);
        return [
            buildExitAnchor(anchor, 'ramp_rear', VEHICLE_EXIT_KINDS.RAMP, {
                side: seatSpread * 0.45,
                fore: -halfLength - 0.15,
                dropSide: seatSpread * 0.55,
                dropFore: -(clearance + 0.65),
                clearSide: seatSpread * 1.5,
                clearFore: -clearDist,
                capacity: 1,
                openSec: 0.28,
                climbSec: 0.72,
            }),
            buildExitAnchor(anchor, 'hatch_left', VEHICLE_EXIT_KINDS.HATCH, {
                side: -(halfWidth + 0.20),
                fore: halfLength * 0.18,
                dropSide: -dropSide,
                dropFore: halfLength * 0.18,
                clearSide: -clearDist,
                clearFore: seatSpread * 1.4,
                capacity: 1,
                openSec: 0.25,
                climbSec: 0.86,
            }),
            buildExitAnchor(anchor, 'hatch_right', VEHICLE_EXIT_KINDS.HATCH, {
                side: halfWidth + 0.20,
                fore: halfLength * 0.18,
                dropSide,
                dropFore: halfLength * 0.18,
                clearSide: clearDist,
                clearFore: seatSpread * 1.4,
                capacity: 1,
                openSec: 0.25,
                climbSec: 0.86,
            }),
        ];
    }

    if (vehicle?.enclosed === false) {
        const sideSign = seat % 2 ? 1 : -1;
        const dropSide = Math.max(halfWidth + 0.85, clearance + 0.45);
        return [
            buildExitAnchor(anchor, sideSign < 0 ? 'open_left' : 'open_right', VEHICLE_EXIT_KINDS.OPEN, {
                side: sideSign * (halfWidth + 0.25),
                fore: -halfLength * 0.35,
                dropSide: sideSign * dropSide,
                dropFore: -halfLength * 0.35,
                clearSide: sideSign * clearDist,
                clearFore: -2.0 + seatSpread,
                capacity: 2,
                openSec: 0,
                climbSec: 0.45,
            }),
            buildExitAnchor(anchor, sideSign < 0 ? 'open_right' : 'open_left', VEHICLE_EXIT_KINDS.OPEN, {
                side: -sideSign * (halfWidth + 0.25),
                fore: -halfLength * 0.35,
                dropSide: -sideSign * dropSide,
                dropFore: -halfLength * 0.35,
                clearSide: -sideSign * clearDist,
                clearFore: -2.0 + seatSpread,
                capacity: 2,
                openSec: 0,
                climbSec: 0.48,
            }),
            buildExitAnchor(anchor, 'open_rear', VEHICLE_EXIT_KINDS.OPEN, {
                side: seatSpread * 0.45,
                fore: -halfLength - 0.20,
                dropSide: seatSpread * 0.55,
                dropFore: -(clearance + 0.55),
                clearSide: seatSpread * 1.4,
                clearFore: -clearDist,
                capacity: 2,
                openSec: 0,
                climbSec: 0.50,
            }),
        ];
    }

    const dropSide = Math.max(halfWidth + 0.85, clearance + 0.48);
    return [
        buildExitAnchor(anchor, 'door_left', VEHICLE_EXIT_KINDS.DOOR, {
            side: -(halfWidth + 0.20),
            fore: halfLength * 0.22,
            dropSide: -dropSide,
            dropFore: halfLength * 0.22,
            clearSide: -clearDist,
            clearFore: seatSpread * 1.4,
            capacity: 1,
            openSec: 0.24,
            climbSec: 0.80,
        }),
        buildExitAnchor(anchor, 'door_right', VEHICLE_EXIT_KINDS.DOOR, {
            side: halfWidth + 0.20,
            fore: halfLength * 0.22,
            dropSide,
            dropFore: halfLength * 0.22,
            clearSide: clearDist,
            clearFore: seatSpread * 1.4,
            capacity: 1,
            openSec: 0.24,
            climbSec: 0.82,
        }),
        buildExitAnchor(anchor, 'hatch_rear', VEHICLE_EXIT_KINDS.HATCH, {
            side: seatSpread * 0.4,
            fore: -halfLength - 0.18,
            dropSide: seatSpread * 0.55,
            dropFore: -(clearance + 0.60),
            clearSide: seatSpread * 1.4,
            clearFore: -clearDist,
            capacity: 1,
            openSec: 0.26,
            climbSec: 0.88,
        }),
    ];
}

export function selectVehicleExitAnchor(state, vehicle, seat = 0, { excludedAnchorIds = null } = {}) {
    const candidates = resolveVehicleExitAnchors(vehicle, seat);
    const map = state?.campaignMap;
    const originX = vehicle?.anchor?.x ?? vehicle?.x ?? 0;
    const originY = vehicle?.anchor?.y ?? vehicle?.y ?? 0;
    const blockedAnchorIds = [];

    for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        if (excludedAnchorIds?.has?.(candidate.id)) {
            blockedAnchorIds.push(candidate.id);
            continue;
        }
        const passable = !map || (
            isPassablePlanePoint(map, ...candidate.dropPoint)
            && hasClearLandLine(map, originX, originY, ...candidate.dropPoint, 0)
        );
        if (!passable) {
            blockedAnchorIds.push(candidate.id);
            continue;
        }
        let clearPoint = candidate.clearPoint;
        if (map && (!isPassablePlanePoint(map, ...clearPoint)
            || !hasClearLandLine(map, ...candidate.dropPoint, ...clearPoint, 0))) {
            const clamped = clampToPassablePlanePoint(map, ...clearPoint, 4);
            clearPoint = isPassablePlanePoint(map, ...clamped)
                && hasClearLandLine(map, ...candidate.dropPoint, ...clamped, 0)
                ? clamped
                : candidate.dropPoint;
        }
        return {
            anchor: { ...candidate, clearPoint },
            blockedPrimary: i > 0 && blockedAnchorIds.length > 0,
            fallbackUsed: i > 0,
            blockedAnchorIds,
        };
    }
    return null;
}

export function releaseCrewMember(sim, state, crew, member) {
    const index = member.index;
    if (sim.equipmentCrewByUnit.get(index) === member) sim.equipmentCrewByUnit.delete(index);
    if (!sim.alive[index] || sim.unitUid[index] !== member.uid) return;
    if (crew.evacuating) {
        sim.vx[index] = sim.vy[index] = 0;
        return;
    }
    if (sim.embarkedFerryId[index] === crew.cabinId) {
        const position = stationPoint(crew, member.seat, true);
        const [x, y] = clampToPassablePlanePoint(state.campaignMap, ...position);
        sim.x[index] = sim.prevX[index] = x;
        sim.y[index] = sim.prevY[index] = y;
        sim.embarkedFerryId[index] = -1;
    }
    sim.vx[index] = sim.vy[index] = 0;
}
