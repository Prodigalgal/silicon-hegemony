import { applyWreckOccupantDamage, beginGroundCrewEvacuation } from '../simulation/vehicleOccupantSurvival.js';
import { VEHICLE_FAILURE, VEHICLE_FIRE_WINDOW_SEC } from '../simulation/vehicleDamageSeverity.js';
import { getSiteNavigation, firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { metresToWorld } from '../../physicalScale.js';
import { beginRoadPassengerTransfer, getRoadPassengerRamp, releasePassengerTransfer, stepPassengerTransfer } from './passengerRampTransfer.js';
import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectiles/projectileCatalog.js';

function rosterAtImpact(sim, convoy) {
    const passengers = new Map();
    for (const unit of convoy.carriedUnitIndices ?? []) {
        if (!sim.alive[unit] || sim.embarkedFerryId[unit] !== convoy.id) continue;
        passengers.set(unit, { index: unit, uid: sim.unitUid[unit], exposure: 1 });
    }
    for (const passenger of convoy.passengerTransfer?.passengers ?? []) {
        if ((passenger.phase === 'cross' || passenger.phase === 'enterRamp') && !passengers.has(passenger.index)) {
            passengers.set(passenger.index, { index: passenger.index, uid: passenger.uid, exposure: 0.43 });
        }
    }
    return [...passengers.values()];
}

export function beginRoadTroopWreck(sim, state, convoy, wreck) {
    const passengers = rosterAtImpact(sim, convoy);
    releasePassengerTransfer(sim, convoy);
    convoy.vx = convoy.vy = convoy.moveSpeedRatio = 0;
    if (wreck.failure === VEHICLE_FAILURE.CATASTROPHIC) {
        beginGroundCrewEvacuation(sim, state, convoy.crewKey, wreck);
        for (const member of passengers) applyWreckOccupantDamage(sim, member, wreck, 1.32, { eject: true });
        return false;
    }
    const ramp = getRoadPassengerRamp(state, convoy);
    if (!ramp || firstSiteAlongRoute(getSiteNavigation(state), ...ramp.deck, ...ramp.shore, metresToWorld(0.3))) {
        beginGroundCrewEvacuation(sim, state, convoy.crewKey, wreck, [...passengers, ...wreck.crew]);
        return false;
    }
    // The cab has its own exit and the passengers share the rear ramp.
    beginGroundCrewEvacuation(sim, state, convoy.crewKey, { ...wreck, failure: VEHICLE_FAILURE.DISABLED });
    convoy.carriedUnitIndices = passengers.map(({ index }) => index);
    convoy.carriedUnitCount = passengers.length;
    beginRoadPassengerTransfer(sim, state, convoy, ramp, convoy.carriedUnitIndices, false);
    convoy.wreckEvacuation = {
        ...wreck, occupants: passengers,
        deadline: sim.simTimeSec + (wreck.failure === VEHICLE_FAILURE.BURNING ? VEHICLE_FIRE_WINDOW_SEC + 1.65 : 36),
    };
    return true;
}

export function stepRoadTroopWreck(sim, convoy, index, dt) {
    const wreck = convoy.wreckEvacuation;
    if (!wreck) return false;
    const detonating = wreck.failure !== VEHICLE_FAILURE.DISABLED && sim.simTimeSec >= wreck.deadline;
    const complete = !detonating && stepPassengerTransfer(sim, convoy, dt);
    if (!detonating && wreck.failure === VEHICLE_FAILURE.BURNING) return true;
    if (!detonating && !complete && sim.simTimeSec < wreck.deadline) return true;
    const transfer = convoy.passengerTransfer;
    for (const member of wreck.occupants) {
        const passenger = transfer.passengers.find(({ uid }) => uid === member.uid);
        const inside = sim.embarkedFerryId[member.index] === convoy.id;
        const inReach = passenger?.phase === 'cross' || passenger?.phase === 'leaveRamp';
        const injury = detonating ? (inside ? 1.28 : inReach ? 0.53 : 0.11) : 0.07;
        applyWreckOccupantDamage(sim, member, wreck, injury, { eject: detonating && (inside || inReach),
            point: inside && !detonating ? transfer.ramp.shore : null });
    }
    releasePassengerTransfer(sim, convoy);
    if (detonating) {
        sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.ARTILLERY_BLAST, surface: IMPACT_SURFACES.VEHICLE,
            factionIdx: convoy.factionIdx, x: convoy.x, y: convoy.y, z: 0.005, duration: 0.95, radius: 0.013 });
    }
    sim.convoys.splice(index, 1);
    sim.summaryRevision += 1;
    return true;
}
