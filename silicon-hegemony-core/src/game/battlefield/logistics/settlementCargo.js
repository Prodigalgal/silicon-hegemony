import { collapseUnfinishedCircuit,continueCivilRoadCircuit } from './civilianRoadCircuit.js';
import { areFactionsAllied } from '../../diplomacySystem.js';
import { normalizeResourceStockpile, RESOURCE_PROFILES, RESOURCE_TYPES, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { acceptConstructionShipment } from './constructionReceipt.js';
import { isActiveAutonomyGoal, recordAutonomyAttempt } from '../autonomy/autonomyGoalPolicy.js';

const SHIPMENT_HISTORY_LIMIT = 48;
const GOAL_WAREHOUSE_WAIT_SEC = 24;
const RATION_ROAD_RECEIVERS = new Set([SITE.CITY, SITE.SUPPLY_DEPOT, SITE.GRANARY]);

export function getSettlementCargoEndpoint(state, territoryId) {
    if (!territoryId) return null;
    const territory = state.territories?.[territoryId];
    const settlements = state.totalWarSandbox?.settlements;
    const settlement = settlements?.byId?.[settlements.byTerritoryId?.[territoryId]];
    if (!territory?.owner || !settlement?.storage || settlement.factionId !== territory.owner) return null;
    return { territory, settlement };
}

// Only pure road ration cargo opts into the civilian intake-enabled rule.
export function isRationCargo(cargo) {
    const contents = Object.entries(cargo ?? {}).filter(([, amount]) => amount > 0);
    return contents.length > 0 && contents.every(([resource]) => resource === RESOURCE_TYPES.FOOD || resource === RESOURCE_TYPES.GRAIN);
}

export function getOperationalSettlementWarehouse(state, siteId, factionId, { territoryId, settlementId, requireEnabled = false } = {}) {
    const site = siteId ? state.worldSites?.byId?.[siteId] : null;
    if (!site || site.ownerFactionId !== factionId || site.status !== 'operational' || site.decommission
        || (requireEnabled && site.disabled) || (site.hp ?? 1) <= 0) return null;
    const control = querySovereigntyAtPlane(state, site.planeX, site.planeY);
    if (!control.isPassable || control.ownerFactionId !== factionId) return null;
    const regionId = site.regionId ?? control.regionId;
    if (territoryId && regionId !== territoryId) return null;
    const endpoint = getSettlementCargoEndpoint(state, regionId);
    if (!endpoint || endpoint.territory.owner !== factionId
        || (settlementId && endpoint.settlement.id !== settlementId)) return null;
    return { ...endpoint, site };
}

export function storeSettlementCargo(state, settlement, storage) {
    const sandbox = state.totalWarSandbox;
    sandbox.settlements = {
        ...sandbox.settlements,
        byId: {
            ...sandbox.settlements.byId,
            [settlement.id]: { ...settlement, storage, updatedAtMs: state.simulationTimeMs ?? 0 },
        },
    };
    if (sandbox.render && !sandbox.render._tickSettlementChanged) {
        sandbox.render = { ...sandbox.render, _tickSettlementChanged: true };
    }
}

export function canStoreShipmentCargo({ settlement, territory }, cargo) {
    return Object.entries(cargo).every(([resource, amount]) => (
        resolveUnreservedStorageCap(resource, settlement, territory) - (settlement.storage[resource] ?? 0) >= amount
    ));
}

function alternateRationCircuitReceivers(state, convoy, factionId, next, options) {
    if (next.targetFactionId !== factionId) return [];
    const candidates = [];
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!site || site.id === next.receivingSiteId || !RATION_ROAD_RECEIVERS.has(site.kind)
            || site.ownerFactionId !== factionId || (site.regionId && site.regionId !== options.territoryId)) continue;
        const warehouse = getOperationalSettlementWarehouse(state, site.id, factionId, options);
        if (warehouse && canStoreShipmentCargo(warehouse, next.cargo)) candidates.push(warehouse.site);
    }
    const distance = site => Math.hypot(site.planeX - convoy.x, site.planeY - convoy.y);
    return candidates.sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id));
}

export function holdShipmentForWarehouseSpace(sim, state, convoy, arrivalSiteId, warehouse = null) {
    const { shipment } = convoy;
    const goal = sim.autonomyGoals?.get(shipment.goalId);
    if (shipment.constructionSiteId || convoy.shipmentRecovery || !isActiveAutonomyGoal(goal)) return false;
    const destination = warehouse ?? getOperationalSettlementWarehouse(state, arrivalSiteId, shipment.targetFactionId, {
        territoryId: shipment.targetTerritory, settlementId: shipment.targetSettlementId,
        requireEnabled: convoy.mode === 'road' && isRationCargo(shipment.cargo),
    });
    if (!destination || canStoreShipmentCargo(destination, shipment.cargo)) {
        if (convoy.shipmentCapacityWait) {
            delete convoy.shipmentCapacityWait;
            sim.summaryRevision++;
        }
        return false;
    }
    if (!convoy.shipmentCapacityWait) {
        convoy.shipmentCapacityWait = { untilSec: Math.min(sim.simTimeSec + GOAL_WAREHOUSE_WAIT_SEC,
            goal.createdAtSec + goal.deadlineSeconds), siteId: arrivalSiteId };
        sim.summaryRevision++;
    }
    return sim.simTimeSec < convoy.shipmentCapacityWait.untilSec;
}

export function canSpendSettlementCargo(endpoint, cargo) {
    return Boolean(endpoint) && Object.entries(cargo).every(([resource, amount]) =>
        Object.hasOwn(RESOURCE_PROFILES, resource) && Number.isFinite(amount) && amount >= 0 && (endpoint.settlement.storage[resource] ?? 0) >= amount);
}

export function spendSettlementCargo(state, endpoint, cargo, workOrderKey = null, heldCargo = cargo) {
    const current = getSettlementCargoEndpoint(state, endpoint?.territory.id);
    if (current?.settlement.id !== endpoint?.settlement.id || !canSpendSettlementCargo(current, cargo)) return false;
    const storage = normalizeResourceStockpile(current.settlement.storage);
    for (const [resource, amount] of Object.entries(cargo)) storage[resource] -= amount;
    let settlement = current.settlement;
    if (workOrderKey) {
        const { factionId, workReservations } = settlement;
        const previous = workReservations?.factionId === factionId ? workReservations?.orders : null;
        if (previous?.[workOrderKey]) return false;
        settlement = { ...settlement, workReservations: { factionId, orders: { ...previous, [workOrderKey]: { ...heldCargo } } } };
    }
    storeSettlementCargo(state, settlement, storage);
    return true;
}

// A reserved load still occupies its shelf until pickup. Releasing it before
// pickup restores those same goods even if the storage limit has since fallen.
export function getHeldSettlementCargo(state, { territoryId, settlementId, factionId, reservationKey }) {
    const endpoint = getSettlementCargoEndpoint(state, territoryId);
    if (endpoint?.territory.owner !== factionId || endpoint.settlement.id !== settlementId) return null;
    const held = endpoint.settlement.workReservations;
    return held?.factionId === factionId ? held.orders?.[reservationKey] ?? null : null;
}

export function settleMaterialReservation(state, reference, cancelled = false, usedCargo = null) {
    const { territoryId, settlementId, factionId, reservationKey } = reference;
    const source = getSettlementCargoEndpoint(state, territoryId);
    if (source?.territory.owner !== factionId || source.settlement.id !== settlementId) return false;
    const settlement = { ...source.settlement };
    const held = settlement.workReservations;
    const storage = { ...settlement.storage };
    const reservedCargo = held?.orders?.[reservationKey];
    if (usedCargo && (!reservedCargo || Object.entries(usedCargo).some(([resource, amount]) =>
        !Number.isFinite(amount) || amount < 0 || amount > (reservedCargo[resource] ?? 0)))) return false;
    if (reservationKey) {
        if (held?.factionId !== factionId || !held.orders[reservationKey]) return false;
        const orders = { ...held.orders };
        delete orders[reservationKey];
        if (Object.keys(orders).length) settlement.workReservations = { factionId, orders };
        else delete settlement.workReservations;
    } else if (!cancelled) return false;
    if (cancelled || usedCargo) {
        // Older worker orders were paid without a separate shelf reservation.
        const cargo = reservedCargo ?? reference.cargo ?? { [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: reference.amount };
        for (const [resource, amount] of Object.entries(cargo)) {
            const returned = amount - (usedCargo?.[resource] ?? 0);
            if (returned > 0) storage[resource] = (storage[resource] ?? 0) + returned;
        }
    }
    storeSettlementCargo(state, settlement, storage);
    return true;
}

export function beginRoadShipmentRecovery(sim, convoy, reason) {
    if (!convoy.shipment || convoy.payloadDelivered) return false;
    collapseUnfinishedCircuit(convoy);
    const previous = convoy.shipmentRecovery;
    convoy.shipmentRecovery = {
        reason: previous?.reason ?? reason,
        startedAtSec: previous?.startedAtSec ?? sim.simTimeSec,
        nextPlanAtSec: sim.simTimeSec,
        siteId: null,
    };
    delete convoy.shipmentCapacityWait;
    convoy.status = 'enroute';
    sim.summaryRevision += 1;
    return true;
}

export function creditSettlementCargo(state, endpoint, cargo, reservationKey = null) {
    const { settlement, territory } = endpoint;
    const previous = settlement.workReservations?.factionId === settlement.factionId ? settlement.workReservations.orders : null;
    if (reservationKey && previous?.[reservationKey]) return { creditedCargo: {}, remainder: cargo };
    const storage = normalizeResourceStockpile(settlement.storage);
    const creditedCargo = {};
    const remainder = {};
    for (const [resource, amount] of Object.entries(cargo)) {
        const cap = resolveUnreservedStorageCap(resource, settlement, territory);
        const credited = Math.max(0, Math.min(amount, cap - storage[resource]));
        if (!reservationKey) storage[resource] += credited;
        if (credited > 0) creditedCargo[resource] = credited;
        if (credited < amount) remainder[resource] = amount - credited;
    }
    if (Object.keys(creditedCargo).length) {
        const recipient = reservationKey ? { ...settlement, workReservations: {
            factionId: settlement.factionId, orders: { ...previous, [reservationKey]: creditedCargo },
        } } : settlement;
        storeSettlementCargo(state, recipient, storage);
    }
    return { creditedCargo, remainder };
}

export function commitRelayPickup(sim, state, convoyId) {
    const convoy = sim.convoys.find(row => row.id === convoyId);
    const shipment = convoy?.shipment;
    if (!shipment?.relayReservation || shipment.relayPickedUp || convoy.cargoHandling?.phase !== 'complete' || convoy.payloadDelivered) return;
    const goal = sim.autonomyGoals?.get(shipment.goalId);
    if (goal?.freightPlan?.convoyId === convoyId && isActiveAutonomyGoal(goal)
        && settleMaterialReservation(state, shipment.relayReservation, false, shipment.cargo)) shipment.relayPickedUp = true;
    else convoy.relayPickupFailed = true;
}

function settleUnloadedRelayCargo(sim, state, shipment, convoyId, action, reason) {
    const reference = shipment.relayReservation;
    const cargo = getHeldSettlementCargo(state, reference);
    if (!cargo) return false;
    const goal = sim.autonomyGoals?.get(shipment.goalId);
    const plan = goal?.freightPlan;
    if (plan?.convoyId === convoyId && isActiveAutonomyGoal(goal) && action === 'release') {
        const attemptedLeg = plan.legIndex;
        plan.visited.push(...plan.legs.slice(0, attemptedLeg).map(leg => leg.originTerritory));
        plan.legs = plan.legs.slice(attemptedLeg);
        plan.legIndex = -1;
        plan.convoyId = null;
        plan.hold = reference;
        goal.cargoUsed -= shipment.cargo[plan.resource] ?? 0;
        recordAutonomyAttempt(sim, goal, 'relay_cargo', reason ?? 'pickup_released', convoyId);
        return true;
    }
    return settleMaterialReservation(state, reference, true);
}

export function receiveSettlementShipment(sim, state, {
    convoyId, mode, shipment, factionId, arrivalSiteId,
    action = arrivalSiteId ? 'deliver' : 'release',
    reason = null,
}) {
    const history = sim.settlementShipmentHistory?.[factionId] ?? [];
    if (convoyId != null && history.some((entry) => entry.convoyId === convoyId && (entry.circuitLeg??0)===(shipment.circuitLeg??0))) return;

    const convoy = sim.convoys.find((entry) => entry.id === convoyId && entry.factionId === factionId);
    if (convoy && (convoy.shipment?.circuitLeg??0)!==(shipment.circuitLeg??0)) return;
    if (convoy) convoy.shipmentSettlementPending = false;
    if (action === 'deliver' && shipment.relayReservation && !shipment.relayPickedUp) {
        action = 'release';
        reason = 'relay_stock_unavailable';
    }
    const toSite = Boolean(shipment.constructionSiteId);
    if (toSite && !shipment.reserved) return;
    const deliveringWork = toSite && action === 'deliver';
    if (deliveringWork && !acceptConstructionShipment(state, convoy, shipment, arrivalSiteId, sim)) {
        if (convoy) {
            convoy.payloadDelivered = false;
            beginRoadShipmentRecovery(sim, convoy, 'construction_changed');
        }
        return;
    }
    const allied = factionId === shipment.targetFactionId || areFactionsAllied(state, factionId, shipment.targetFactionId);
    const requireEnabled = mode === 'road' && isRationCargo(shipment.cargo);
    const destination = !toSite && action === 'deliver' && allied
        ? getOperationalSettlementWarehouse(state, arrivalSiteId, shipment.targetFactionId, {
            territoryId: shipment.targetTerritory,
            settlementId: shipment.targetSettlementId,
            requireEnabled,
        }) : null;
    const recoveredAt = action === 'recover' ? getOperationalSettlementWarehouse(state, arrivalSiteId, factionId, { requireEnabled }) : null;
    if (convoy && destination && holdShipmentForWarehouseSpace(sim, state, convoy, arrivalSiteId, destination)) {
        convoy.payloadDelivered = false;
        return;
    }
    if (!deliveringWork && convoy?.mode === 'road' && (action === 'deliver' || action === 'recover')) {
        const warehouse = destination ?? recoveredAt;
        if (!warehouse || !canStoreShipmentCargo(warehouse, shipment.cargo)) {
            convoy.payloadDelivered = false;
            // Let the road planner try another warehouse in the settlement if the receiver failed during unloading.
            if (action === 'deliver' && allied && !destination) return;
            beginRoadShipmentRecovery(sim, convoy, warehouse ? 'destination_full' : 'destination_unavailable');
            return;
        }
    }
    const goal = sim.autonomyGoals?.get(shipment.goalId);
    const plan = goal?.freightPlan;
    const holdingForRelay = destination && shipment.relayIntermediate && plan?.convoyId === convoyId
        && goal.factionId === factionId && isActiveAutonomyGoal(goal);
    const reservationKey = holdingForRelay ? `relay:${goal.id}:${convoyId}` : null;
    const delivery = deliveringWork ? { creditedCargo: shipment.cargo, remainder: {} }
        : destination ? creditSettlementCargo(state, destination, shipment.cargo, reservationKey)
            : { creditedCargo: {}, remainder: shipment.cargo };
    if (holdingForRelay && Object.keys(delivery.creditedCargo).length) {
        plan.hold = { territoryId: destination.territory.id, settlementId: destination.settlement.id, factionId, reservationKey };
    }
    const hasRemainder = Object.keys(delivery.remainder).length > 0;

    let recoveryWarehouse = null;
    const unloadedRelay = shipment.relayReservation && !shipment.relayPickedUp;
    const beforePickup = toSite && !shipment.pickedUp;
    let unlocked = false;
    if (unloadedRelay) {
        unlocked = settleUnloadedRelayCargo(sim, state, shipment, convoyId, action, reason);
        if (unlocked) recoveryWarehouse = getSettlementCargoEndpoint(state, shipment.originTerritory);
    } else if (beforePickup) {
        unlocked = settleMaterialReservation(state, shipment.reservation, action === 'release') && action === 'release';
        if (unlocked) recoveryWarehouse = getSettlementCargoEndpoint(state, shipment.originTerritory);
    } else if (hasRemainder && action === 'recover') {
        recoveryWarehouse = recoveredAt;
    } else if (hasRemainder && (action === 'release' || (destination && mode !== 'road') || convoyId == null)) {
        // 未装载预留和超出目的仓容量的余量，按原仓库存规则结回。
        const source = getSettlementCargoEndpoint(state, shipment.originTerritory);
        if (source?.settlement.id === shipment.originSettlementId && source.territory.owner === factionId) {
            recoveryWarehouse = source;
        }
    }
    const recovery = unlocked ? { creditedCargo: shipment.cargo, remainder: {} } : recoveryWarehouse
        ? creditSettlementCargo(state, recoveryWarehouse, delivery.remainder)
        : { creditedCargo: {}, remainder: delivery.remainder };

    if (convoyId == null) return;
    const delivered = Object.keys(delivery.creditedCargo).length > 0;
    const returned = Object.keys(recovery.creditedCargo).length > 0;
    const status = delivered ? (hasRemainder ? 'partially_delivered' : 'delivered') : (returned ? 'returned' : 'failed');
    const outcome = {
        convoyId,
        mode,
        ...(shipment.circuitLeg!=null?{circuitLeg:shipment.circuitLeg}:{}),
        ...(shipment.dispatchReason ? { dispatchReason: shipment.dispatchReason } : {}),
        ...(shipment.goalId ? { goalId: shipment.goalId } : {}),
        ...(shipment.relayIntermediate || shipment.relayFinal ? {
            relayIntermediate: Boolean(shipment.relayIntermediate), relayFinal: Boolean(shipment.relayFinal),
        } : {}),
        originSiteId: shipment.originSiteId,
        originTerritory: shipment.originTerritory,
        targetTerritory: shipment.targetTerritory,
        ...(toSite ? { constructionSiteId: shipment.constructionSiteId, tripCost: shipment.tripCost } : {}),
        arrivalSiteId: delivered || (returned && action === 'recover') ? arrivalSiteId : null,
        status,
        reason: reason ?? (hasRemainder ? (destination ? 'destination_full' : 'destination_unavailable') : null),
        deliveredCargo: delivery.creditedCargo,
        returnedCargo: recovery.creditedCargo,
        lostCargo: recovery.remainder,
        returnTerritory: returned ? recoveryWarehouse.territory.id : null,
        ...(delivered && Number.isFinite(convoy?.createdAtSec)
            ? { travelSec: Math.round((sim.simTimeSec - convoy.createdAtSec) * 10) / 10 } : {}),
        settledAtMs: state.simulationTimeMs ?? 0,
        settledAtSec: sim.simTimeSec,
    };
    sim.settlementShipmentHistory = {
        ...sim.settlementShipmentHistory,
        [factionId]: [outcome, ...history].slice(0, SHIPMENT_HISTORY_LIMIT),
    };
    if (convoy && delivered && !hasRemainder && shipment.circuitNext && action==='deliver') {
        const next=shipment.circuitNext;
        const options={territoryId:next.targetTerritory,settlementId:next.targetSettlementId,requireEnabled:isRationCargo(next.cargo)};
        const warehouse=getOperationalSettlementWarehouse(state,next.receivingSiteId,factionId,options);
        // The first load is already settled. Look for a reachable warehouse
        // of the same remaining settlement before returning only leg two.
        const alternates=options.requireEnabled ? () => alternateRationCircuitReceivers(state,convoy,factionId,next,options) : null;
        if (!continueCivilRoadCircuit(sim,state,convoy,shipment,warehouse?.site,alternates)) {
            beginRoadShipmentRecovery(sim,convoy,'civic_circuit_stop_unavailable');
        }
    }
    sim.summaryRevision += 1;
}

export function closeSettlementShipment(sim, state, convoy, deferStateWrites, { action, arrivalSiteId, reason }) {
    if (!convoy.shipment || convoy.payloadDelivered) return false;
    if(action!=='deliver') collapseUnfinishedCircuit(convoy);
    convoy.payloadDelivered = true;
    const mutation = {
        type: 'settlement_shipment_closed',
        convoyId: convoy.id,
        mode: convoy.mode,
        shipment: convoy.shipment,
        factionId: convoy.factionId,
        action,
        arrivalSiteId,
        reason,
    };
    if (deferStateWrites) {
        convoy.shipmentSettlementPending = action === 'deliver' || action === 'recover';
        sim.pendingSocietyMutations.push(mutation);
    } else {
        receiveSettlementShipment(sim, state, mutation);
    }
    return true;
}
