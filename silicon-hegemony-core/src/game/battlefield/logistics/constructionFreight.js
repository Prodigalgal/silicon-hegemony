import { detachEquipmentCrew, equipmentLacksCrew } from '../simulation/equipmentCrew.js';
import { constructionDestination } from './constructionReceipt.js';
import { beginRoadShipmentRecovery, closeSettlementShipment, getOperationalSettlementWarehouse, spendSettlementCargo } from './settlementCargo.js';
import { sendRoadConvoyToParkingLot } from './convoyRoadMotion.js';

const WAIT_FOR_ASSIGNMENT_SEC = 18;
const WALK_TO_CAB_SEC = 210;
const HANDLING_TIMEOUT_SEC = 120;

function coolDown(sim, factionId) {
    (sim._retryWorkFreightAt ??= {})[factionId] = sim.simTimeSec + 45;
}

function cancelAtGarage(sim, state, index) {
    const c = sim.convoys[index];
    if (c.crewKey) detachEquipmentCrew(sim, state, c.crewKey);
    coolDown(sim, c.factionId);
    sim.convoys.splice(index, 1);
    sim.summaryRevision++;
}

export function reserveConstructionFreight(state, convoy, sim) {
    const { shipment, factionId } = convoy;
    if (shipment.reserved) return true;
    // A deferred debit can run after a crew change or the driver's death.
    const crew = sim.equipmentCrews.get(convoy.crewKey);
    const driver = crew?.members[0];
    if (driver?.phase !== 'seated' || sim.embarkedFerryId[driver.index] !== crew.cabinId
        || equipmentLacksCrew(sim, convoy.crewKey)) return false;
    const { originSiteId, originTerritory: territoryId, originSettlementId: settlementId, cargo, tripCost } = shipment;
    const source = getOperationalSettlementWarehouse(state, originSiteId, factionId, { territoryId, settlementId });
    if (!source || !constructionDestination(state, factionId, shipment, sim)) return false;
    const bill = { ...cargo, [tripCost.resource]: (cargo[tripCost.resource] ?? 0) + tripCost.amount };
    if (source.settlement.storage[tripCost.resource] < bill[tripCost.resource] + tripCost.reserve) return false;
    const reservationKey = 'freight:' + convoy.id;
    if (!spendSettlementCargo(state, source, bill, reservationKey, cargo)) return false;
    shipment.reservation = { territoryId, settlementId, factionId, reservationKey };
    shipment.reserved = true;
    return true;
}

// No money or material is spent while looking for a driver. Once the driver
// is seated, fuel and the exact manifest are debited in one stock transaction.
export function holdConstructionFreight(sim, state, convoy, index, waiting, deferStateWrites) {
    const { shipment } = convoy;
    if (!shipment?.constructionSiteId || convoy.payloadDelivered || convoy.status === 'crashing') return false;
    if (convoy.status === 'awaiting_payload') return true;
    if (!shipment.reserved) {
        const crew = sim.equipmentCrews.get(convoy.crewKey);
        const limit = crew?.members.some(Boolean) ? WALK_TO_CAB_SEC : WAIT_FOR_ASSIGNMENT_SEC;
        if (!crew || !constructionDestination(state, convoy.factionId, shipment, sim)
            || (waiting && sim.simTimeSec - convoy.createdAtSec >= limit)) {
            cancelAtGarage(sim, state, index);
            return true;
        }
        if (waiting) return true;
        if (deferStateWrites || Object.isFrozen(state) || Object.isFrozen(state.totalWarSandbox)) {
            convoy.resumeWithPayload = convoy.status;
            convoy.status = 'awaiting_payload';
            sim.pendingSocietyMutations.push({ type: 'reserve_field_convoy', convoyId: convoy.id });
            return true;
        }
        if (!reserveConstructionFreight(state, convoy, sim)) {
            cancelAtGarage(sim, state, index);
            return true;
        }
    }
    if (waiting) return false;
    const recovery = convoy.shipmentRecovery;
    const pickup = convoy.status === 'pickup' || convoy.status === 'loading';
    if (convoy.status === 'loading' || convoy.status === 'unloading') {
        const progress = convoy.status + ':' + convoy.targetSiteId + ':' + (convoy.cargoHandling?.moved ?? 0);
        if (progress !== shipment.handled) {
            shipment.handled = progress;
            shipment.handlingSince = sim.simTimeSec;
        }
    }
    const expired = (convoy.status === 'loading' || convoy.status === 'unloading')
        && sim.simTimeSec - shipment.handlingSince > HANDLING_TIMEOUT_SEC;
    if (!expired && (recovery || constructionDestination(state, convoy.factionId, shipment, sim))) return false;
    const reason = expired ? 'handler_unavailable' : 'construction_changed';
    coolDown(sim, convoy.factionId);
    if (!pickup && !recovery) return beginRoadShipmentRecovery(sim, convoy, reason);
    closeSettlementShipment(sim, state, convoy, deferStateWrites, {
        action: recovery ? 'lost' : 'release', reason: recovery ? 'return_handler_unavailable' : reason,
    });
    if (!sendRoadConvoyToParkingLot(sim, state, convoy)) {
        sim.convoys.splice(index, 1);
        sim.summaryRevision++;
    }
    return true;
}

export function discardUnpaidFreight(sim, state, index) {
    if (sim.convoys[index]?.shipment?.constructionSiteId) cancelAtGarage(sim, state, index);
    else sim.convoys.splice(index, 1);
}
