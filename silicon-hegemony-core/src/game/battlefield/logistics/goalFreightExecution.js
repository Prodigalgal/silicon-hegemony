import { getAllowedConvoyModesForEra, getFactionEraIndex } from '../../eraCatalog.js';
import { recordAutonomyAttempt } from '../autonomy/autonomyGoalPolicy.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { getHeldSettlementCargo, settleMaterialReservation } from './settlementCargo.js';
import { dispatchSettlementSupplyOrder } from './settlementFreightDispatch.js';
import { MAX_FREIGHT_LEGS, planSettlementFreight } from './settlementFreightPlanner.js';

const RETRY_SEC = 6;

function retrySignature(sim, state, factionId) {
    const era = getFactionEraIndex(state.factions?.[factionId], 3);
    const vehicles = getAllowedConvoyModesForEra(era).map(mode => getFactionVehicleAvailability(sim, factionId, mode).available > 0);
    return [
        state.campaignMap?.sandboxTerrainRevision ?? 0, state.worldSites?.structureRevision ?? 0,
        sim.railCorridorVersion ?? 0, sim.settlementShipmentHistory[factionId]?.[0]?.convoyId ?? '',
        ...vehicles,
    ].join(':');
}

function maySearch(sim, state, goal, retryKey) {
    const signature = retrySignature(sim, state, goal.factionId);
    const last = goal.freightRetry?.[retryKey];
    if (last?.signature === signature && sim.simTimeSec < last.atSec + RETRY_SEC) return false;
    goal.freightRetry ??= {};
    goal.freightRetry[retryKey] = { signature, atSec: sim.simTimeSec };
    return true;
}

export function availableGoalCargoBudget(goal) {
    const plan = goal.freightPlan;
    const committed = plan ? plan.amount * (plan.legs.length - plan.legIndex - 1) : 0;
    return Math.max(0, goal.cargoBudget - goal.cargoUsed - committed);
}

export function releaseGoalFreightPlan(sim, state, goal, deferStateWrites = false) {
    const plan = goal.freightPlan;
    if (!plan) return;
    if (plan.hold) {
        if (deferStateWrites) sim.pendingSocietyMutations.push({ type: 'settlement_relay_released', hold: plan.hold });
        else settleMaterialReservation(state, plan.hold, true);
    }
    delete goal.freightPlan;
    sim.summaryRevision++;
}

function dispatchLeg(sim, state, goal, plan, legIndex, amount, reservation = null) {
    const leg = plan.legs[legIndex];
    const intermediate = legIndex < plan.legs.length - 1;
    const result = dispatchSettlementSupplyOrder(sim, state, goal.factionId, {
        ...leg, amount, resource: plan.resource, keepReserve: true, goalId: goal.id,
        relayIntermediate: intermediate, relayFinal: !intermediate, relayReservation: reservation,
    });
    if (!result.ok) return result;
    const quantity = result.convoy.shipment.cargo[plan.resource];
    goal.cargoUsed += quantity;
    goal.freightPlan = { ...plan, legIndex, amount: quantity, convoyId: result.convoy.id, hold: null, stage: 'awaiting_pickup' };
    recordAutonomyAttempt(sim, goal, 'relay_cargo', intermediate ? 'sent_to_relay' : 'sent_to_destination', result.convoy.id);
    return result;
}

export function tryStartGoalFreight(sim, state, goal, destinationId, resource, amount, planning) {
    if (goal.freightPlan || planning.goalId !== goal.id || planning.searches <= 0 || availableGoalCargoBudget(goal) < 2
        || !maySearch(sim, state, goal, resource)) return false;
    planning.searches--;
    const route = planSettlementFreight(sim, state, goal.factionId, {
        destinationId, resource, amount, budget: availableGoalCargoBudget(goal),
    });
    if (!route) return false;
    const result = dispatchLeg(sim, state, goal, { legs: route.legs, resource, destinationId, visited: [], etaSec: route.etaSec },
        0, route.amount);
    if (result.reason === 'waiting_civic_transport_fuel') goal.dispatchIssue = result.reason;
    return result.ok;
}

export function advanceGoalFreight(sim, state, goal, territoryId, shortage, hasVehicle, planning) {
    const plan = goal.freightPlan;
    if (!plan) return false;
    const history = sim.settlementShipmentHistory[goal.factionId] ?? [];
    const receipt = history.find(row => row.convoyId === plan.convoyId);
    if (!plan.hold) {
        const inTransit = !receipt && sim.convoys.find(convoy => convoy.id === plan.convoyId
            && (!convoy.payloadDelivered || convoy.shipmentSettlementPending));
        if (inTransit) {
            const stage = inTransit.shipmentRecovery ? 'recovering' : inTransit.shipmentCapacityWait ? 'waiting_capacity'
                : inTransit.shipment.relayPickedUp ? 'in_transit' : 'awaiting_pickup';
            if (stage === 'waiting_capacity') goal.dispatchIssue = 'waiting_warehouse_capacity';
            if (plan.stage !== stage) {
                plan.stage = stage;
                sim.summaryRevision++;
            }
            return false;
        }
        if (receipt?.deliveredCargo?.[plan.resource] > 0) {
            recordAutonomyAttempt(sim, goal, 'relay_cargo', 'arrived_at_destination', receipt.convoyId);
        } else {
            recordAutonomyAttempt(sim, goal, 'relay_cargo', receipt?.status ?? 'shipment_ended', plan.convoyId);
        }
        releaseGoalFreightPlan(sim, state, goal);
        return false;
    }
    const available = getHeldSettlementCargo(state, plan.hold)?.[plan.resource] ?? 0;
    if (plan.destinationId !== territoryId || shortage < 1 || available < 1) {
        releaseGoalFreightPlan(sim, state, goal);
        recordAutonomyAttempt(sim, goal, 'relay_cargo', 'relay_reservation_closed', plan.hold.territoryId);
        return false;
    }
    const onward = plan.legs.length - plan.legIndex - 1;
    const budget = goal.cargoBudget - goal.cargoUsed;
    const load = Math.min(shortage, available, Math.floor(budget / onward));
    if (load < 1) {
        releaseGoalFreightPlan(sim, state, goal);
        goal.dispatchIssue = 'cargo_budget_exhausted';
        return false;
    }
    if (!hasVehicle) {
        goal.dispatchIssue = 'waiting_vehicle';
        return false;
    }
    const retryKey = `onward:${plan.resource}`;
    if (!maySearch(sim, state, goal, retryKey)) return false;
    const result = dispatchLeg(sim, state, goal, plan, plan.legIndex + 1, load, plan.hold);
    if (result.ok) return true;
    if (result.reason === 'all_vehicles_busy') {
        goal.dispatchIssue = 'waiting_vehicle';
        return false;
    }
    if (planning.goalId !== goal.id || planning.searches <= 0) {
        // Recheck the onward leg once this objective's planning turn comes back.
        delete goal.freightRetry[retryKey];
        return false;
    }
    planning.searches--;
    const visited = [...plan.visited, ...plan.legs.slice(0, plan.legIndex + 1).map(leg => leg.originTerritory)];
    const alternative = planSettlementFreight(sim, state, goal.factionId, {
        destinationId: territoryId, resource: plan.resource, amount: Math.min(shortage, available), budget,
        heldStock: { territoryId: plan.hold.territoryId, amount: available }, excluded: visited,
        minimumLegs: 1, maximumLegs: MAX_FREIGHT_LEGS - visited.length,
    });
    if (alternative) {
        const updated = dispatchLeg(sim, state, goal, { ...plan, legs: alternative.legs, visited, etaSec: alternative.etaSec },
            0, alternative.amount, plan.hold);
        if (updated.ok) return true;
    }
    goal.dispatchIssue = result.reason === 'waiting_civic_transport_fuel' ? result.reason : 'relay_route_unavailable';
    recordAutonomyAttempt(sim, goal, 'relay_cargo', goal.dispatchIssue, plan.hold.territoryId);
    return false;
}
