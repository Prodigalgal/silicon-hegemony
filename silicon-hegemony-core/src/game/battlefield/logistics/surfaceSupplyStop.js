import { ammunitionTotal, currentFieldPayload } from './fieldAmmunition.js';
import { sendRoadConvoyToParkingLot } from './convoyRoadMotion.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';
import { hasClearLandLine } from '../continuousPathfinding.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { offsetInPlane } from '../navigation/planarCourse.js';
import { stepSurfaceConvoyRoute } from './surfaceConvoyMotion.js';

const IDLE_LIMIT_SEC = 90;
const RETRY_SEC = 5;

export function isRoadSupply(c) {
    return c.mode === 'road' && isSurfaceSupply(c);
}

export function isSurfaceSupply(c) {
    return (c.mode === 'road' || c.mode === 'rail' || c.mode === 'sea') && c.purpose === 'supply' && !c.shipment;
}

function findTerminalPickup(sim, state, c) {
    const base = c.mode === 'sea' ? c.landingShorePt : [c.x, c.y];
    if (!base) return null;
    for (const distance of [0, 3, 6, 12, 20, 28]) {
        for (let k = 0; k < (distance ? 8 : 1); k++) {
            const [x, y] = offsetInPlane(base, k * Math.PI / 4, distance);
            if (hasClearLandLine(state.campaignMap, x, y, x, y, 0)
                && !firstSiteAlongRoute(sim._siteNavigation, x, y, x, y, 0.05)) return [x, y];
        }
    }
    return null;
}

// Stock is issued by the receiving units. The driver stays at the stop
// throughout the handoff, even if the original destination moves away.
export function stepSurfaceSupplyStop(sim, state, c) {
    c.vx = c.vy = c.moveSpeedRatio = 0;
    c.evading = false;
    if (!c.pickupOpen) {
        if (c.mode !== 'road') {
            const point = findTerminalPickup(sim, state, c);
            if (!point) return beginSupplyReturn(sim, state, c);
            [c.pickupX, c.pickupY] = point;
        }
        c.pickupOpen = true;
        c.pickupOpenedAtSec = sim.simTimeSec;
        sim.summaryRevision += 1;
    }
    const lastVisit = Math.max(c.pickupOpenedAtSec, c.lastPickupAtSec ?? 0, c.lastApproachAtSec ?? 0);
    c.unloadTimerSec = Math.max(0, lastVisit + IDLE_LIMIT_SEC - sim.simTimeSec);
    if (ammunitionTotal(currentFieldPayload(c)) > 0 && c.unloadTimerSec > 0) return;
    beginSupplyReturn(sim, state, c);
}

export function beginSupplyReturn(sim, state, c) {
    c.pickupOpen = false;
    c.unloadTimerSec = 0;
    c.vx = c.vy = c.moveSpeedRatio = 0;
    c.status = 'returning';
    if (c.mode !== 'road') {
        c.flightLeg = 'returning';
        const outbound = c.waypoints;
        const onRoute = Math.min(c.waypointIdx, outbound.length - 1);
        const traversed = outbound.slice(0, onRoute).reverse();
        c.waypoints = [[c.x, c.y], ...traversed];
        c.waypointIdx = 1;
        c.supplyReturnSiteId = c.mode === 'sea' ? c.originDockSiteId : c.originSupplySiteId;
        sim.summaryRevision++;
        return;
    }
    c.returnParkingSiteId = null;
    c.parkingRetrySec = sendRoadConvoyToParkingLot(sim, state, c) ? 0 : sim.simTimeSec + RETRY_SEC;
}

export function stepTerminalSupplyReturn(sim, state, c, i, dt, deferStateWrites) {
    if (c.gateProgress > 0 || c.returnCargoPending || sim.simTimeSec < (c.parkingRetrySec ?? 0)) return;
    const motion = c.waypoints.length < 2 ? 'arrived' : stepSurfaceConvoyRoute(state, c, dt, 0);
    if (motion === 'blocked') {
        c.parkingRetrySec = sim.simTimeSec + RETRY_SEC;
        return;
    }
    if (motion === 'arrived') finishSupplyReturn(sim, state, c, i, deferStateWrites);
}

export function waitingForSupplyReturn(sim, state, c) {
    if (c.gateProgress > 0 || c.returnCargoPending || sim.simTimeSec < c.parkingRetrySec) return true;
    const pool = state.worldSites?.byId?.[c.returnParkingSiteId];
    if (pool?.status === 'operational' && !pool.decommission && (pool.hp ?? 1) > 0 && pool.ownerFactionId === c.factionId) return false;
    beginSupplyReturn(sim, state, c);
    return true;
}

export function finishSupplyReturn(sim, state, c, i, deferStateWrites) {
    if (ammunitionTotal(currentFieldPayload(c)) > 0 && c.fieldCargo?.reserved) {
        // Keep the cargo on the vehicle until the destination accepts it.
        c.returnCargoPending = true;
        queueOrApplyMutation(sim, state, { type: 'return_field_cargo', convoyId: c.id }, deferStateWrites);
        return;
    }
    sim.convoys.splice(i, 1);
    sim.summaryRevision += 1;
}
