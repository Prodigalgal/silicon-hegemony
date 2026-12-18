import { getEraRoleSpec, getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { isCorpsEligibleRole, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint, findContinuousLandPath, isPassablePlanePoint } from '../continuousPathfinding.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { detachEquipmentCrew } from '../simulation/equipmentCrew.js';
import { checkAndReserveTransportVehicle } from '../transportFleet.js';
import { sendRoadConvoyToParkingLot, stepRoadConvoyRoute, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { collectOperationalMotorPools } from './logisticsFacilities.js';
import { beginRoadPassengerTransfer, getRoadPassengerRamp, releasePassengerTransfer, stepPassengerTransfer } from './passengerRampTransfer.js';
import { getRoadTroopProfile, roadTransportSpeed } from './roadTroopProfiles.js';
import { assignTransportCrew, waitForTransportCrew } from './transportCrew.js';

const MUSTER_RADIUS_METRES = 135;
const MAX_BOARDING_SECONDS = 64;
const MAX_DRIVER_WAIT_SECONDS = 38;

function gatherPassengers(sim, factionIdx, start, seats) {
    const candidates = [];
    for (let unit = 0; unit < sim.capacity; unit += 1) {
        if (!sim.alive[unit] || sim.factionIdx[unit] !== factionIdx || sim.corpsId[unit] >= 0
            || sim.orderMode[unit] !== UNIT_ORDER_MODES.LOOSE_PATROL || sim.suppression[unit] > 0.5
            || sim.embarkedFerryId[unit] >= 0 || sim.passengerTransfersByUnit.has(unit) || sim.equipmentCrewByUnit.has(unit)) continue;
        const role = sim.role[unit];
        if (!isCorpsEligibleRole(role)) continue;
        const spec = getEraRoleSpec(role, sim.unitEra[unit]);
        if (spec.isVehicle || spec.isMounted) continue;
        const d = routeDistance(...start, sim.x[unit], sim.y[unit]);
        if (d <= metresToWorld(MUSTER_RADIUS_METRES)) candidates.push({ unit, d });
    }
    candidates.sort((a, b) => a.d - b.d || a.unit - b.unit);
    return candidates.slice(0, seats + 4).map(({ unit }) => unit);
}

function stopConvoy(convoy) {
    convoy.vx = convoy.vy = convoy.moveSpeedRatio = 0;
}

function choosePickup(state, pool, target, eraIndex) {
    const footprint = getSiteFootprint(pool, { eraIndex, campaignMap: state.campaignMap });
    if (!footprint) return null;
    const departureYaw = routeHeading(pool.planeX, pool.planeY, ...target);
    const sites = getSiteNavigation(state);
    const clearance = metresToWorld(getRoadTroopProfile(eraIndex).length * 0.62 + 3.4);
    for (const turn of [0, -0.48, 0.48, -1.10, 1.10, Math.PI]) {
        const [x, y] = getSiteFootprintWorkPoint(footprint, Math.PI / 2 - departureYaw + turn, clearance);
        if (!isPassablePlanePoint(state.campaignMap, x, y) || firstSiteAlongRoute(sites, x, y, x, y, metresToWorld(1.6))) continue;
        const route = findContinuousLandPath(state.campaignMap, x, y, ...target, { maxExpansions: 10000 });
        if (!route.ok || route.waypoints.length < 2 || !validateRoadWaypointsOnDryLand(state.campaignMap, route.waypoints)) continue;
        const start = route.waypoints[0];
        const yaw = routeHeading(...start, ...route.waypoints[1]);
        const ramp = getRoadPassengerRamp(state, { mode: 'road', purpose: 'road_troops', eraIndex, x: start[0], y: start[1], yaw });
        if (ramp && !firstSiteAlongRoute(sites, ...ramp.deck, ...ramp.shore, metresToWorld(0.35))) {
            return { start, yaw, ramp, route: route.waypoints };
        }
    }
    return null;
}

export function dispatchRoadTroopTransport(sim, state, factionId, {
    targetX, targetY, originSiteId = null, maxTroops = null,
} = {}) {
    if (!sim || !state?.pixelSandboxEnabled || !state.campaignMap || !state.factions?.[factionId]
        || !Number.isFinite(targetX) || !Number.isFinite(targetY)) return { ok: false, error: '请选择陆路调兵目的地。' };
    if (sim.convoys.length >= 56) return { ok: false, error: '当前在途车队已满。' };
    if (targetX < 0 || targetX > 1 || targetY < 0 || targetY > 1 || !isPassablePlanePoint(state.campaignMap, targetX, targetY)) {
        return { ok: false, error: '运兵车需要在可通行的陆地停靠。' };
    }
    const factionIdx = sim.factionIdxById.get(factionId);
    if (factionIdx === undefined) return { ok: false, error: '附近没有可调动的步兵。' };
    const authority = checkAndReserveTransportVehicle(sim, state, factionId, 'road');
    if (!authority.ok) return authority;

    const eraIndex = getFactionEraIndex(state.factions[factionId], 3);
    const profile = getRoadTroopProfile(eraIndex);
    const seats = Math.min(profile.seats, Math.max(2, Math.trunc(Number(maxTroops) || profile.seats)));
    const target = [targetX, targetY];
    const options = collectOperationalMotorPools(state, factionId)
        .filter((pool) => !originSiteId || pool.id === originSiteId)
        .map((pool) => ({ pool, roster: gatherPassengers(sim, factionIdx, [pool.planeX, pool.planeY], seats) }))
        .filter(({ roster }) => roster.length >= 2)
        .sort((a, b) => Math.min(seats, b.roster.length) - Math.min(seats, a.roster.length)
            || routeDistance(a.pool.planeX, a.pool.planeY, ...target) - routeDistance(b.pool.planeX, b.pool.planeY, ...target));
    for (const { pool, roster } of options) {
        const pickup = choosePickup(state, pool, target, eraIndex);
        if (!pickup) continue;
        const { start, yaw, ramp, route } = pickup;
        const convoy = {
            id: sim.nextConvoyId, factionId, factionIdx, eraIndex, mode: 'road', purpose: 'road_troops',
            cargoKind: 'troops', cargoScale: 1,
            x: start[0], y: start[1], prevX: start[0], prevY: start[1], originX: start[0], originY: start[1],
            targetX: route.at(-1)[0], targetY: route.at(-1)[1], yaw, prevYaw: yaw, vx: 0, vy: 0,
            speed: roadTransportSpeed(eraIndex),
            waypoints: route, waypointIdx: 1, homeParkingSiteId: pool.id, homeParkingX: pool.planeX, homeParkingY: pool.planeY,
            status: 'boarding', vehicleReserved: true, hp: profile.hp, maxHp: profile.hp,
            passengerCapacity: seats, carriedUnitIndices: [], carriedUnitCount: 0, createdAtSec: sim.simTimeSec,
        };
        beginRoadPassengerTransfer(sim, state, convoy, ramp, roster, true);
        if (convoy.passengerTransfer.passengers.length < 2) {
            releasePassengerTransfer(sim, convoy);
            continue;
        }
        sim.nextConvoyId += 1;
        assignTransportCrew(sim, convoy, authority.requiresCrew, null);
        sim.convoys.push(convoy);
        sim.summaryRevision += 1;
        return { ok: true, convoy, recruitedCount: convoy.passengerTransfer.passengers.length, mode: 'road', labelZh: profile.zh };
    }
    return { ok: false, error: '需要有闲置步兵可集结的停车场，以及连续可通行的陆路。' };
}

function landed(sim, convoy, unit, fallback = null) {
    if (!sim.alive[unit]) return;
    if (fallback && sim.embarkedFerryId[unit] === convoy.id) {
        sim.x[unit] = sim.prevX[unit] = fallback[0];
        sim.y[unit] = sim.prevY[unit] = fallback[1];
    }
    if (sim.embarkedFerryId[unit] === convoy.id) sim.embarkedFerryId[unit] = -1;
    sim.homeX[unit] = sim.goalX[unit] = sim.x[unit];
    sim.homeY[unit] = sim.goalY[unit] = sim.y[unit];
    sim.vx[unit] = sim.vy[unit] = 0;
    sim._unitPatrolPath.delete(unit);
}

function finishTransport(sim, state, convoy, index, destroyed = false) {
    const exit = clampToPassablePlanePoint(state.campaignMap, convoy.x, convoy.y, 12);
    for (const unit of convoy.carriedUnitIndices) {
        if (sim.embarkedFerryId[unit] === convoy.id) landed(sim, convoy, unit, exit);
    }
    convoy.carriedUnitIndices = [];
    convoy.carriedUnitCount = 0;
    releasePassengerTransfer(sim, convoy);
    if (!destroyed && sendRoadConvoyToParkingLot(sim, state, convoy)) return;
    if (convoy.crewKey) detachEquipmentCrew(sim, state, convoy.crewKey, { lost: destroyed });
    sim.convoys.splice(index, 1);
    sim.summaryRevision += 1;
}

function startDisembarkation(sim, state, convoy, index) {
    const passengers = convoy.carriedUnitIndices.filter((unit) => sim.alive[unit] && sim.embarkedFerryId[unit] === convoy.id);
    const ramp = getRoadPassengerRamp(state, convoy);
    if (!passengers.length || !ramp || firstSiteAlongRoute(getSiteNavigation(state), ...ramp.deck, ...ramp.shore, metresToWorld(0.30))) {
        finishTransport(sim, state, convoy, index);
        return;
    }
    stopConvoy(convoy);
    beginRoadPassengerTransfer(sim, state, convoy, ramp, passengers, false);
    sim.summaryRevision += 1;
}

export function stepRoadTroopTransport(sim, state, convoy, index, dt) {
    if (convoy.purpose !== 'road_troops' || convoy.status === 'returning') return false;
    if (convoy.vehicleLossRecorded || convoy.status === 'crashing') {
        finishTransport(sim, state, convoy, index, true);
        return true;
    }
    if (convoy.status === 'boarding') {
        stopConvoy(convoy);
        const limit = sim.simTimeSec - convoy.createdAtSec > MAX_BOARDING_SECONDS;
        if (!stepPassengerTransfer(sim, convoy, dt, limit)) return true;
        if (convoy.carriedUnitCount === 0) {
            finishTransport(sim, state, convoy, index);
        } else if (!waitForTransportCrew(sim, state, convoy)) {
            releasePassengerTransfer(sim, convoy);
            convoy.status = 'enroute';
            sim.summaryRevision += 1;
        } else {
            convoy.driverWaitStarted ??= sim.simTimeSec;
            if (sim.simTimeSec - convoy.driverWaitStarted >= MAX_DRIVER_WAIT_SECONDS) {
                releasePassengerTransfer(sim, convoy);
                startDisembarkation(sim, state, convoy, index);
            }
        }
    } else if (convoy.status === 'enroute') {
        if (waitForTransportCrew(sim, state, convoy)) {
            startDisembarkation(sim, state, convoy, index);
            return true;
        }
        const movement = stepRoadConvoyRoute(state, convoy, dt, { stopWorldDist: metresToWorld(3) });
        for (const unit of convoy.carriedUnitIndices) {
            if (!sim.alive[unit] || sim.embarkedFerryId[unit] !== convoy.id) continue;
            sim.prevX[unit] = sim.x[unit];
            sim.prevY[unit] = sim.y[unit];
            sim.x[unit] = convoy.x;
            sim.y[unit] = convoy.y;
        }
        if (movement === 'arrived' || movement === 'unreachable') startDisembarkation(sim, state, convoy, index);
    } else if (convoy.status === 'disembarking' && stepPassengerTransfer(sim, convoy, dt)) {
        for (const member of convoy.passengerTransfer.passengers) {
            if (member.uid === sim.unitUid[member.index] && sim.factionIdx[member.index] === convoy.factionIdx) landed(sim, convoy, member.index);
        }
        finishTransport(sim, state, convoy, index);
    }
    return true;
}
