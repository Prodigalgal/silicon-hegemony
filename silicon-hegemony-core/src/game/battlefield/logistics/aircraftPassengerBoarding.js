import { AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC, checkAirbaseRunwayReady, markAirbaseRunwayUsed } from '../airSortieSim.js';
import { UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { GROUNDED_AIRCRAFT_ALTITUDE } from '../battlefieldVehicleBounds.js';
import { beginAircraftPassengerTransfer, releasePassengerTransfer, stepPassengerTransfer } from './passengerRampTransfer.js';

function releaseGroundPassengers(sim, aircraft) {
    for (const index of aircraft.boardingUnitIndices ?? []) {
        if (sim.alive[index] && sim.corpsId[index] === aircraft.corpsId && sim.embarkedFerryId[index] !== aircraft.id) {
            sim.corpsId[index] = -1;
            sim.orderMode[index] = UNIT_ORDER_MODES.LOOSE_PATROL;
        }
    }
    aircraft.boardingUnitIndices = [];
}

export function stepAircraftPassengerBoarding(sim, state, aircraft, index, dt) {
    if (!aircraft.passengerTransfer) beginAircraftPassengerTransfer(sim, state, aircraft);
    aircraft.boardingElapsedSec = (aircraft.boardingElapsedSec ?? 0) + dt;
    aircraft.z = GROUNDED_AIRCRAFT_ALTITUDE;
    aircraft.vx = aircraft.vy = aircraft.moveSpeedRatio = 0;
    const loaded = aircraft.carriedUnitIndices.length;
    const stopQueue = loaded > 0 && (aircraft.boardingElapsedSec >= (aircraft.maxBoardingSec ?? 12)
        || (loaded >= (aircraft.minBatchCount ?? 4) && aircraft.boardingElapsedSec >= 7.5));
    if (!stepPassengerTransfer(sim, aircraft, dt, stopQueue)) return;

    if (loaded === 0) {
        releaseGroundPassengers(sim, aircraft);
        releasePassengerTransfer(sim, aircraft);
        sim.convoys.splice(index, 1);
        sim.summaryRevision += 1;
        return;
    }
    if (!aircraft.ignoreRunwayCooldown && !checkAirbaseRunwayReady(sim, aircraft.originAirbaseSiteId, state).ok) return;
    if (!aircraft.ignoreRunwayCooldown && aircraft.originAirbaseSiteId) {
        markAirbaseRunwayUsed(sim, aircraft.originAirbaseSiteId, AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC);
    }
    releaseGroundPassengers(sim, aircraft);
    releasePassengerTransfer(sim, aircraft);
    aircraft.status = 'enroute';
    aircraft.flightLeg = 'outbound';
    aircraft.waypoints = aircraft.takeoffRunwayPlan
        ? [aircraft.takeoffRunwayPlan.startPt, aircraft.takeoffRunwayPlan.liftoffPt, [aircraft.dropX, aircraft.dropY]]
        : [[aircraft.x, aircraft.y], [aircraft.dropX, aircraft.dropY]];
    aircraft.waypointIdx = 1;
    aircraft.dropCooldownSec = 0;
    sim.summaryRevision += 1;
}
