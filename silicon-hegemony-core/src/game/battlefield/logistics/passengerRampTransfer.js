import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { getAirConvoyBodyScale, getAircraftGroundedBodyOffset, getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { FOOT_SPEED, interactionSpeed } from '../unitLocomotion.js';
import { HUMAN_ACTION_TIMING } from '../humanActionTiming.js';
import { ROAD_TROOP_CART_DECK, ROAD_TROOP_TRUCK_DECK } from './roadTroopProfiles.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    hasClearLandLine,
    isPassablePlanePoint,
    isSeaPlanePoint,
} from '../continuousPathfinding.js';

const RAMP_DEPLOY_SEC = 0.65;
const WALK_SPEED = FOOT_SPEED.WALK;
const AIRFIELD_JOG_SPEED = FOOT_SPEED.JOG;
const RAMP_SPEED = FOOT_SPEED.LOAD;

function distance(ax, ay, bx, by) {
    return Math.hypot((bx - ax) * SANDTABLE_WORLD_W, (by - ay) * SANDTABLE_WORLD_H);
}

export function resolvePassengerBerth(campaignMap, water, shore, eraIndex) {
    const dry = clampToPassablePlanePoint(campaignMap, ...(shore ?? water), 18, { minSeaDist: 1 });
    const dx = (water[0] - dry[0]) * SANDTABLE_WORLD_W;
    const dz = (water[1] - dry[1]) * SANDTABLE_WORLD_H;
    const length = Math.hypot(dx, dz);
    const east = dx / Math.max(0.00001, length);
    const south = dz / Math.max(0.00001, length);
    const scale = getSurfaceConvoyBodyScale({ mode: 'sea', eraIndex });
    const wooden = eraIndex <= 1;
    const setback = (wooden ? 0.72 : 0.833) * scale + metresToWorld(2);
    let land = 0;
    let sea = 1;
    for (let i = 0; i < 10; i += 1) {
        const middle = (land + sea) * 0.5;
        const point = [dry[0] + middle * (water[0] - dry[0]), dry[1] + middle * (water[1] - dry[1])];
        if (isPassablePlanePoint(campaignMap, ...point)) land = middle;
        else sea = middle;
    }
    const shoreDistance = Math.max(0, land * length - metresToWorld(0.7));
    const berthDistance = sea * length + setback;
    const rampFoot = [dry[0] + east * shoreDistance / SANDTABLE_WORLD_W, dry[1] + south * shoreDistance / SANDTABLE_WORLD_H];
    const candidate = [dry[0] + east * berthDistance / SANDTABLE_WORLD_W, dry[1] + south * berthDistance / SANDTABLE_WORLD_H];
    return { shore: rampFoot, water: isSeaPlanePoint(campaignMap, ...candidate) ? candidate : water };
}

function berthRamp(ferry, shore) {
    const dx = (shore[0] - ferry.x) * SANDTABLE_WORLD_W;
    const dz = (shore[1] - ferry.y) * SANDTABLE_WORLD_H;
    const length = Math.hypot(dx, dz);
    const wooden = ferry.eraIndex <= 1;
    const scale = getSurfaceConvoyBodyScale(ferry);
    const fraction = Math.min(0.78, (wooden ? 0.36 : 0.76) * scale / Math.max(0.00001, length));
    return {
        shore,
        deck: [ferry.x + (shore[0] - ferry.x) * fraction, ferry.y + (shore[1] - ferry.y) * fraction],
        deckHeight: (wooden ? 0.18 : 0.24) * scale,
        width: metresToWorld(wooden ? 2.25 : 4.2),
        yaw: Math.atan2(dx, dz),
        deployment: 0,
    };
}

function approach(sim, index, point, limit, dt, plantedTurn = false) {
    const dx = (point[0] - sim.x[index]) * SANDTABLE_WORLD_W;
    const dz = (point[1] - sim.y[index]) * SANDTABLE_WORLD_H;
    const remaining = Math.hypot(dx, dz);
    if (!(dt > 0)) return false;
    const heading = Math.atan2(dx, dz);
    if (plantedTurn && remaining > metresToWorld(0.03)) {
        const difference = Math.atan2(Math.sin(heading - sim.yaw[index]), Math.cos(heading - sim.yaw[index]));
        const maxTurn = HUMAN_ACTION_TIMING.roadRampTurnRadiansPerSecond * dt;
        sim.yaw[index] += Math.max(-maxTurn, Math.min(maxTurn, difference));
        if (Math.abs(difference) > HUMAN_ACTION_TIMING.roadRampTurnBeforeWalking) {
            sim.vx[index] = sim.vy[index] = 0;
            return false;
        }
    }
    const speed = metresToWorld(interactionSpeed(sim, index, limit, remaining * METRES_PER_WORLD_UNIT));
    const step = Math.min(remaining, speed * dt) / Math.max(0.00001, remaining);
    sim.vx[index] = dx * step / SANDTABLE_WORLD_W / dt;
    sim.vy[index] = dz * step / SANDTABLE_WORLD_H / dt;
    sim.x[index] += sim.vx[index] * dt;
    sim.y[index] += sim.vy[index] * dt;
    if (!plantedTurn && remaining > 0.00001) sim.yaw[index] = heading;
    return remaining <= speed * dt + 0.00001;
}

function isPassengerPresent(sim, ferry, passenger) {
    const { index, uid } = passenger;
    return sim.alive[index] && sim.unitUid[index] === uid && sim.factionIdx[index] === ferry.factionIdx;
}

function queueAtShore(campaignMap, ramp, order) {
    const back = metresToWorld(0.9 + Math.floor(order / 4) * 0.85);
    const side = metresToWorld(((order % 4) - 1.5) * 0.9);
    const sin = Math.sin(ramp.yaw);
    const cos = Math.cos(ramp.yaw);
    const point = [ramp.shore[0] + (back * sin + side * cos) / SANDTABLE_WORLD_W,
        ramp.shore[1] + (back * cos - side * sin) / SANDTABLE_WORLD_H];
    return hasClearLandLine(campaignMap, ...ramp.shore, ...point, 0) ? point : ramp.shore;
}

export function beginFerryPassengerTransfer(sim, state, ferry, shore, indices, boarding) {
    const ramp = berthRamp(ferry, shore);
    const siteId = boarding ? ferry.originDockSiteId : ferry.destDockSiteId;
    beginPassengerTransfer(sim, state, ferry, ramp, indices, boarding, siteId);
}

export function getRoadPassengerRamp(state, convoy) {
    const scale = getSurfaceConvoyBodyScale(convoy);
    const bed = convoy.eraIndex <= 1 ? ROAD_TROOP_CART_DECK : ROAD_TROOP_TRUCK_DECK;
    const yaw = convoy.yaw + Math.PI;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const tail = -bed.z * scale;
    const deck = [convoy.x + tail * sin / SANDTABLE_WORLD_W, convoy.y + tail * cos / SANDTABLE_WORLD_H];
    const run = metresToWorld(convoy.eraIndex <= 1 ? 1.7 : 2.5);
    const shore = [deck[0] + run * sin / SANDTABLE_WORLD_W, deck[1] + run * cos / SANDTABLE_WORLD_H];
    if (!hasClearLandLine(state.campaignMap, convoy.x, convoy.y, ...shore, 0)) return null;
    return {
        shore, deck, yaw, width: metresToWorld(convoy.eraIndex <= 1 ? 1.2 : 1.65), deployment: 0,
        deckGround: deck, deckHeight: bed.y * scale + bed.groundOffset,
        vehicle: [convoy.x, convoy.y], accessYaw: convoy.yaw, scale,
        support: convoy.eraIndex <= 1 ? 'cart' : 'tailgate',
    };
}

export function beginRoadPassengerTransfer(sim, state, convoy, ramp, indices, boarding) {
    beginPassengerTransfer(sim, state, convoy, ramp, indices, boarding, convoy.homeParkingSiteId, convoy.passengerCapacity);
}

export function beginAircraftPassengerTransfer(sim, state, aircraft) {
    const scale = getAirConvoyBodyScale();
    const yaw = aircraft.yaw + Math.PI;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const tail = 0.70 * scale;
    const deck = [aircraft.x + tail * sin / SANDTABLE_WORLD_W, aircraft.y + tail * cos / SANDTABLE_WORLD_H];
    const run = metresToWorld(3.1);
    const foot = [deck[0] + run * sin / SANDTABLE_WORLD_W, deck[1] + run * cos / SANDTABLE_WORLD_H];
    const shore = clampToPassablePlanePoint(state.campaignMap, ...foot, 10);
    const ramp = {
        shore, deck, yaw, width: metresToWorld(2.25), deployment: 0,
        deckGround: [aircraft.x, aircraft.y],
        deckHeight: getAircraftGroundedBodyOffset() - 0.066 * scale,
    };
    const eligible = (aircraft.boardingUnitIndices ?? []).filter((index) => sim.alive[index]
        && sim.factionIdx[index] === aircraft.factionIdx && sim.embarkedFerryId[index] < 0
        && !sim.passengerTransfersByUnit.has(index));
    beginPassengerTransfer(sim, state, aircraft, ramp, eligible, true, aircraft.originAirbaseSiteId);
    if (aircraft.takeoffRunwayPlan?.rotationProgress > 0.34) {
        const { passengers } = aircraft.passengerTransfer;
        const travelSeconds = (index, length, speed) => length * METRES_PER_WORLD_UNIT
            / interactionSpeed(sim, index, speed, 0);
        const approachSeconds = passengers.map(({ path, index }) => travelSeconds(index, path.reduce((length, point, i) => (
            i ? length + distance(...path[i - 1], ...point) : 0
        ), 0), AIRFIELD_JOG_SPEED));
        const crossingSeconds = Math.max(0, ...passengers.map(({ index }) =>
            travelSeconds(index, distance(...ramp.shore, ...ramp.deck), RAMP_SPEED)));
        aircraft.maxBoardingSec = Math.max(aircraft.maxBoardingSec ?? 12,
            Math.max(0, ...approachSeconds) + RAMP_DEPLOY_SEC + crossingSeconds + 1.8 * passengers.length);
    }
}

function beginPassengerTransfer(sim, state, ferry, ramp, indices, boarding, siteId, capacity = Infinity) {
    const queue = [...indices];
    if (boarding) {
        queue.sort((a, b) => distance(sim.x[a], sim.y[a], ...ramp.shore) - distance(sim.x[b], sim.y[b], ...ramp.shore));
    }
    const passengers = [];
    for (const index of queue) {
        if (passengers.length >= capacity) break;
        const waitingPoint = queueAtShore(state.campaignMap, ramp, passengers.length);
        let path = [];
        if (boarding) {
            const from = [sim.x[index], sim.y[index]];
            path = hasClearLandLine(state.campaignMap, ...from, ...waitingPoint, 0) ? [from, waitingPoint]
                : findContinuousLandPath(state.campaignMap, ...from, ...waitingPoint, { maxExpansions: 4000 }).waypoints;
            if (path.length < 2) continue;
        }
        const { radius } = getGroundUnitDimensions(sim.role[index], sim.unitEra[index]);
        const passenger = { index, uid: sim.unitUid[index], radius, phase: boarding ? 'approach' : 'aboard', waitingPoint, path, waypoint: 1, siteId };
        passengers.push(passenger);
        sim.passengerTransfersByUnit.set(index, passenger);
    }
    ferry.status = boarding ? 'boarding' : 'disembarking';
    ferry.passengerTransfer = { boarding, ramp, passengers, phase: ferry.mode === 'sea' ? 'aligning' : 'opening' };
    sim.summaryRevision += 1;
}

function updateRoster(sim, ferry, passenger) {
    if (sim.passengerTransfersByUnit.get(passenger.index) === passenger) sim.passengerTransfersByUnit.delete(passenger.index);
    if (!isPassengerPresent(sim, ferry, passenger)) return;
    const index = passenger.index;
    sim.vx[index] = 0;
    sim.vy[index] = 0;
    if (ferry.passengerTransfer.boarding) {
        sim.embarkedFerryId[index] = ferry.id;
        ferry.carriedUnitIndices.push(index);
        ferry.carriedUnitCount = ferry.carriedUnitIndices.length;
    }
}

export function stepPassengerTransfer(sim, ferry, dt, stopQueue = false) {
    const transfer = ferry.passengerTransfer;
    const { ramp, passengers, boarding } = transfer;
    ramp.prevDeployment = ramp.deployment;
    if (transfer.phase === 'aligning') {
        const delta = ramp.yaw - ferry.yaw;
        const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
        ferry.yaw += Math.sign(turn) * Math.min(Math.abs(turn), dt * 1.6);
        if (Math.abs(turn) <= dt * 1.6) transfer.phase = 'opening';
    } else if (transfer.phase === 'opening') {
        ramp.deployment = Math.min(1, ramp.deployment + dt / RAMP_DEPLOY_SEC);
        if (ramp.deployment === 1) transfer.phase = 'crossing';
    } else if (transfer.phase === 'closing') {
        ramp.deployment = Math.max(0, ramp.deployment - dt / RAMP_DEPLOY_SEC);
        return ramp.deployment === 0;
    }

    let hasPassenger = false;
    const rampStart = boarding ? ramp.shore : ramp.deck;
    let clearance = Infinity;
    for (const p of passengers) {
        if (!isPassengerPresent(sim, ferry, p)) continue;
        if (p.phase === 'enterRamp') clearance = 0;
        else if (p.phase === 'cross') {
            clearance = Math.min(clearance, distance(sim.x[p.index], sim.y[p.index], ...rampStart) - p.radius);
        }
    }
    for (const p of passengers) {
        const index = p.index;
        if (p.phase === 'complete') continue;
        if (!isPassengerPresent(sim, ferry, p)) {
            if (sim.passengerTransfersByUnit.get(index) === p) sim.passengerTransfersByUnit.delete(index);
            p.phase = 'complete';
            continue;
        }
        if (stopQueue && p.phase === 'approach') {
            sim.passengerTransfersByUnit.delete(index);
            sim.vx[index] = sim.vy[index] = 0;
            p.phase = 'complete';
            continue;
        }
        hasPassenger = true;
        if (p.phase === 'approach') {
            const speed = ferry.mode === 'sea' ? WALK_SPEED : AIRFIELD_JOG_SPEED;
            if (approach(sim, index, p.path[p.waypoint], speed, dt, ferry.purpose === 'medical_evacuation')) p.waypoint += 1;
            if (p.waypoint >= p.path.length) p.phase = 'ready';
        } else if (p.phase === 'leaveRamp') {
            if (approach(sim, index, p.waitingPoint, WALK_SPEED, dt, ferry.purpose === 'medical_evacuation')) {
                p.phase = 'complete';
                updateRoster(sim, ferry, p);
            }
        } else if (p.phase === 'cross') {
            if (approach(sim, index, boarding ? ramp.deck : ramp.shore, RAMP_SPEED, dt, ferry.purpose === 'medical_evacuation')) {
                p.ramp = null;
                p.phase = boarding ? 'complete' : 'leaveRamp';
                if (boarding) updateRoster(sim, ferry, p);
            }
        } else if (p.phase === 'enterRamp') {
            if (approach(sim, index, ramp.shore, WALK_SPEED, dt, ferry.purpose === 'medical_evacuation')) {
                p.phase = 'cross';
                p.ramp = ramp;
            }
        } else if (transfer.phase === 'crossing' && clearance > p.radius + metresToWorld(0.35)) {
            clearance = 0;
            if (boarding) {
                p.phase = 'enterRamp';
            } else {
                p.phase = 'cross';
                p.ramp = ramp;
                sim.embarkedFerryId[index] = -1;
                sim.x[index] = sim.prevX[index] = ramp.deck[0];
                sim.y[index] = sim.prevY[index] = ramp.deck[1];
            }
        } else {
            sim.vx[index] = 0;
            sim.vy[index] = 0;
        }
    }
    if (!hasPassenger) transfer.phase = 'closing';
    return false;
}

export function releasePassengerTransfer(sim, ferry) {
    for (const passenger of ferry.passengerTransfer?.passengers ?? []) {
        if (sim.passengerTransfersByUnit.get(passenger.index) === passenger) sim.passengerTransfersByUnit.delete(passenger.index);
    }
    ferry.passengerTransfer = null;
}

export function rebuildPassengerTransferIndex(sim) {
    sim.passengerTransfersByUnit.clear();
    for (const ferry of sim.convoys) {
        for (const passenger of ferry.passengerTransfer?.passengers ?? []) {
            if (passenger.phase === 'complete' || !isPassengerPresent(sim, ferry, passenger)) continue;
            if (passenger.phase === 'cross') passenger.ramp = ferry.passengerTransfer.ramp;
            sim.passengerTransfersByUnit.set(passenger.index, passenger);
        }
    }
}
