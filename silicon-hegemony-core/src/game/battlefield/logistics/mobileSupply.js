import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { getRoadConvoyClearance } from '../battlefieldVehicleBounds.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { hasClearLandLine } from '../continuousPathfinding.js';
import { offsetInPlane, planeHeading } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { workRouteMetres } from './workSupplyArea.js';
import { ammunitionIn, currentFieldPayload, takeFieldUnits, unitAmmunitionResource } from './fieldAmmunition.js';
import { isSurfaceSupply } from './surfaceSupplyStop.js';

// Discover a nearby stop, then walk to the edge of the vehicle. These distances
// are measured in metres on the rectangular map, including older draft carts.
const SEARCH_METRES = 150;
const BATCH_SECONDS = 0.8;
const BATCH_SIZE = 4;

function open(c) {
    return c?.pickupOpen && c.status === 'unloading' && isSurfaceSupply(c)
        && c.hp > 0 && c.ammoPayload >= 1;
}

export function indexSupplyStops(sim) {
    sim._supplyStops.clear();
    for (const c of sim.convoys) if (open(c)) sim._supplyStops.set(c.id, c);
}

function eligibleLoad(sim, i, convoy) {
    const kind = unitAmmunitionResource(sim.role[i], sim.unitEra[i]);
    return ammunitionIn(currentFieldPayload(convoy), kind) >= 1;
}

function radius(sim, i, c) {
    return ((c.mode === 'road' ? getRoadConvoyClearance(c) : 0) + getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius)
        * METRES_PER_WORLD_UNIT;
}

function distanceToStop(sim, i, c) {
    return movementDistanceMetres((c.pickupX ?? c.x) - sim.x[i], (c.pickupY ?? c.y) - sim.y[i]);
}

function withinReach(sim, state, i, c, distance) {
    if (distance > radius(sim, i, c) + 2.5) return false;
    const x = c.pickupX ?? c.x;
    const y = c.pickupY ?? c.y;
    return hasClearLandLine(state.campaignMap, sim.x[i], sim.y[i], x, y, 0)
        && !firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i], x, y, 0);
}

function findStop(sim, state, i, engaged, prior) {
    const owner = sim.factionIds[sim.factionIdx[i]];
    const from = { planeX: sim.x[i], planeY: sim.y[i] };
    let best = null;
    let limit = SEARCH_METRES;
    if (prior?.siteId && prior.drySince == null) {
        limit = Math.min(limit, movementDistanceMetres(prior.x - sim.x[i], prior.y - sim.y[i]));
    }
    for (const c of sim._supplyStops.values()) {
        if (c.factionId !== owner || !eligibleLoad(sim, i, c)) continue;
        const distance = distanceToStop(sim, i, c);
        const near = withinReach(sim, state, i, c, distance);
        if (!near && (distance > limit || (sim.ammo[i] > 0 && (engaged || sim.ammo[i] > sim.maxAmmo[i] * 0.5)))) continue;
        const point = [c.pickupX ?? c.x, c.pickupY ?? c.y];
        const [x, y] = c.mode === 'road'
            ? offsetInPlane(point, planeHeading(point, [sim.x[i], sim.y[i]]), radius(sim, i, c) + 0.8) : point;
        const metres = near ? 0 : workRouteMetres(state.campaignMap, from, x, y);
        if (!(metres <= limit)) continue;
        limit = metres;
        best = { uid: sim.unitUid[i], convoyId: c.id, x, y, bestDistance: distance, progressAt: sim.simTimeSec };
    }
    return best;
}

export function mobileSupplyGoal(sim, state, i, engaged, prior) {
    const now = sim.simTimeSec;
    let trip = prior?.convoyId != null ? prior : null;
    if (!trip) {
        // Stagger searches. Keep a unit already collecting at a building there.
        if (!sim._supplyStops.size || (sim.stepCount + i) % 10 || prior?.phase === 'loading') return null;
        trip = findStop(sim, state, i, engaged, prior);
        if (!trip) return null;
        sim.supplyTrips.set(i, trip);
    }
    const c = sim._supplyStops.get(trip.convoyId);
    if (!c || c.factionId !== sim.factionIds[sim.factionIdx[i]] || !eligibleLoad(sim, i, c)) {
        sim.supplyTrips.delete(i);
        return null;
    }
    const distance = distanceToStop(sim, i, c);
    trip.seenStep = sim.stepCount;
    if (withinReach(sim, state, i, c, distance)) {
        trip.phase = 'loading';
        trip.pickupAt ??= now + BATCH_SECONDS;
        trip.progressAt = c.lastApproachAtSec = now;
    } else {
        trip.phase = 'returning';
        trip.pickupAt = null;
        if (distance < trip.bestDistance - 0.5) {
            trip.bestDistance = distance;
            trip.progressAt = c.lastApproachAtSec = now;
        } else if (now - trip.progressAt > 10) {
            sim.supplyTrips.delete(i);
            return null;
        }
    }
    return trip;
}

// Run after movement, convoy updates and collisions. Both inventories are in
// the simulation, so this transfer needs no second settlement mutation.
export function collectMobileSupplies(sim, state) {
    if (!sim._supplyStops.size) return;
    const now = sim.simTimeSec;
    const queues = new Map();
    for (const [i, trip] of sim.supplyTrips) {
        if (trip.convoyId == null || trip.phase !== 'loading' || trip.seenStep !== sim.stepCount
            || now < trip.pickupAt || !sim.alive[i] || sim.unitUid[i] !== trip.uid
            || sim.embarkedFerryId[i] >= 0 || sim.ammo[i] >= sim.maxAmmo[i]) continue;
        const c = sim._supplyStops.get(trip.convoyId);
        if (!open(c) || (c.gateProgress ?? 0) < 0.99 || c.factionId !== sim.factionIds[sim.factionIdx[i]]
            || !sim.convoys.includes(c) || !withinReach(sim, state, i, c, distanceToStop(sim, i, c))) continue;
        if (!queues.has(c)) queues.set(c, []);
        queues.get(c).push(i);
    }
    for (const [c, units] of queues) {
        units.sort((a, b) => sim.ammo[a] / sim.maxAmmo[a] - sim.ammo[b] / sim.maxAmmo[b]);
        for (const i of units) {
            const kind = unitAmmunitionResource(sim.role[i], sim.unitEra[i]);
            const amount = takeFieldUnits(c, kind, Math.min(BATCH_SIZE, sim.maxAmmo[i] - sim.ammo[i]));
            if (!amount) continue;
            c.lastPickupAtSec = now;
            sim.summaryRevision++;
            sim.ammo[i] += amount;
            if (sim.ammo[i] >= sim.maxAmmo[i]) sim.supplyTrips.delete(i);
            else sim.supplyTrips.get(i).pickupAt = now + BATCH_SECONDS;
        }
    }
}
