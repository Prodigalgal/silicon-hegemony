import { isActiveAutonomyGoal } from '../autonomy/autonomyGoalPolicy.js';
import { detachEquipmentCrew } from '../simulation/equipmentCrew.js';
import { sendRoadConvoyToParkingLot } from './convoyRoadMotion.js';
import { closeSettlementShipment } from './settlementCargo.js';

const CREW_ASSIGNMENT_SEC = 35;
const CREW_APPROACH_SEC = 180;
const LOADING_SEC = 135;

export function releaseUnloadedRelay(sim, state, convoy, index, deferStateWrites, reason, parked = false) {
    closeSettlementShipment(sim, state, convoy, deferStateWrites, { action: 'release', reason });
    if (parked || !sendRoadConvoyToParkingLot(sim, state, convoy)) {
        if (convoy.crewKey) detachEquipmentCrew(sim, state, convoy.crewKey);
        sim.convoys.splice(index, 1);
        sim.summaryRevision++;
    }
    return true;
}

export function checkRelayDeparture(sim, state, convoy, index, crewWaiting, deferStateWrites) {
    const { shipment, status } = convoy;
    if (!shipment || convoy.payloadDelivered || (!shipment.relayIntermediate && !shipment.relayFinal)
        || shipment.relayPickedUp || (status !== 'pickup' && status !== 'loading')) return false;
    const goal = sim.autonomyGoals.get(shipment.goalId);
    if (!isActiveAutonomyGoal(goal)) {
        return releaseUnloadedRelay(sim, state, convoy, index, deferStateWrites,
            goal?.status === 'cancelled' ? 'objective_cancelled' : 'objective_ended', crewWaiting);
    }
    if (crewWaiting) {
        const members = sim.equipmentCrews.get(convoy.crewKey)?.members ?? [];
        const timeLimit = members.some(Boolean) ? CREW_APPROACH_SEC : CREW_ASSIGNMENT_SEC;
        if (sim.simTimeSec - convoy.createdAtSec >= timeLimit) {
            return releaseUnloadedRelay(sim, state, convoy, index, deferStateWrites, 'crew_unavailable', true);
        }
    } else if (status === 'loading') {
        convoy.relayLoadingStartedAt ??= sim.simTimeSec;
        if (sim.simTimeSec - convoy.relayLoadingStartedAt >= LOADING_SEC) {
            return releaseUnloadedRelay(sim, state, convoy, index, deferStateWrites, 'handler_unavailable');
        }
    }
    return false;
}
