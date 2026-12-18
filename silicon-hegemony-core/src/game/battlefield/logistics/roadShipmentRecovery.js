import { areFactionsAllied } from '../../diplomacySystem.js';
import { findContinuousLandPath, isPassablePlanePoint } from '../continuousPathfinding.js';
import { recordTransportVehicleDestroyed } from '../transportFleet.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { isActiveAutonomyGoal } from '../autonomy/autonomyGoalPolicy.js';
import { sendRoadConvoyToParkingLot, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { collectRoadCargoWarehouses } from './roadCargoWarehouses.js';
import { constructionDestination } from './constructionReceipt.js';
import { isCivicWarehouseRoadJob } from './civicWarehouseHandoff.js';
import { beginRoadShipmentRecovery, canStoreShipmentCargo, closeSettlementShipment, getOperationalSettlementWarehouse,
    isRationCargo } from './settlementCargo.js';

const RECOVERY_REPLAN_SEC = 1.5;
const RECOVERY_WAIT_SEC = 9;
const RELAY_PICKUP_STALL_SEC = 18;

function setRoadShipmentRoute(convoy, path) {
    convoy.waypoints = path.waypoints;
    convoy.waypointIdx = 1;
    [convoy.targetX, convoy.targetY] = convoy.waypoints[convoy.waypoints.length - 1];
    convoy._landBlockedSec = 0;
    convoy.status = 'enroute';
}

function planCargoRoadPath(state, convoy, destination) {
    const { campaignMap } = state;
    const path = findContinuousLandPath(campaignMap, convoy.x, convoy.y, destination.planeX, destination.planeY, { maxExpansions: 10000 });
    return path.ok && validateRoadWaypointsOnDryLand(campaignMap, path.waypoints) ? path : null;
}

function remainingRouteIsPassable(state, convoy) {
    return validateRoadWaypointsOnDryLand(
        state.campaignMap,
        [[convoy.x, convoy.y], ...convoy.waypoints.slice(convoy.waypointIdx)],
    );
}

function parkOrReleaseVehicle(sim, state, convoy, index) {
    if (sendRoadConvoyToParkingLot(sim, state, convoy)) return;
    sim.convoys.splice(index, 1);
    sim.summaryRevision += 1;
}

function isPickupPending(convoy) {
    return convoy.status === 'pickup' || convoy.status === 'loading';
}

function stalledRelayPickup(sim, convoy) {
    if (!convoy.shipment?.relayReservation || convoy.status !== 'pickup') return false;
    const next = convoy.waypoints[convoy.waypointIdx] ?? convoy.waypoints.at(-1);
    if (!next) return true;
    const distance = movementDistanceMetres(next[0] - convoy.x, next[1] - convoy.y);
    const progress = convoy.relayPickupProgress;
    if (!progress || progress.waypoint !== convoy.waypointIdx || progress.distance - distance > 0.6) {
        convoy.relayPickupProgress = { waypoint: convoy.waypointIdx, distance, atSec: sim.simTimeSec };
        return false;
    }
    return sim.simTimeSec - progress.atSec >= RELAY_PICKUP_STALL_SEC;
}

// This timeout is for warehouse admission before the first load is touched.
// It neither completes the handoff nor changes the physical worker's motion.
function stalledCivicWarehousePickup(sim, state, convoy) {
    const handling = convoy.cargoHandling;
    if (convoy.status !== 'loading' || !isCivicWarehouseRoadJob(state,convoy)
        || !handling || handling.moved > 0 || !['waiting','walkToCargo'].includes(handling.phase)) {
        delete convoy.civicPickupAdmission;
        return false;
    }
    const hand = sim.cargoHandlersBySite.get(handling.siteId);
    const bound = hand?.convoyId === convoy.id && sim.alive[hand.index] && sim.unitUid[hand.index] === hand.uid;
    const point = handling.transfer?.pickup?.point;
    const distance = bound && point ? movementDistanceMetres(point[0] - sim.x[hand.index],point[1] - sim.y[hand.index]) : null;
    const key = [handling.siteId, handling.phase, bound ? hand.uid : null].join(':');
    const previous = convoy.civicPickupAdmission;
    if (!previous || previous.key !== key || (distance != null && previous.best != null && previous.best - distance >= 0.5)) {
        convoy.civicPickupAdmission = { key, best: distance, sinceSec: sim.simTimeSec };
        return false;
    }
    return sim.simTimeSec - previous.sinceSec >= (handling.phase==='waiting' ? (handling.civicApronBlocked==='terminal_busy' ? 95
        : handling.civicApronBlocked==='no_walkable_terminal_pose' ? 36 : 72) : 48);
}

function findRoadReceivingWarehouse(state, convoy, factionId, options = {}) {
    const cargo = convoy.shipment.cargo;
    const resources = Object.keys(cargo);
    const candidates = collectRoadCargoWarehouses(state, factionId, {
        territoryId: options.territoryId,
        settlementId: options.settlementId,
        resource: resources.length === 1 ? resources[0] : null,
        requireEnabled: isRationCargo(cargo),
    }).filter((endpoint) => endpoint.site.id !== options.excludeSiteId && canStoreShipmentCargo(endpoint, cargo));
    const distance = ({ site }) => Math.hypot(site.planeX - convoy.x, site.planeY - convoy.y);
    candidates.sort((a, b) => Number(b.site.id === options.preferredSiteId) - Number(a.site.id === options.preferredSiteId)
        || distance(a) - distance(b));
    for (const { site } of candidates) {
        const path = planCargoRoadPath(state, convoy, site);
        if (path) return { site, path };
    }
    return null;
}

function waitForRecoveryRoute(sim, state, convoy, index, deferStateWrites, terrainChanged) {
    const recovery = convoy.shipmentRecovery;
    convoy.vx = 0;
    convoy.vy = 0;
    convoy.moveSpeedRatio = 0;
    if (!terrainChanged && sim.simTimeSec < recovery.nextPlanAtSec) return true;
    const { shipment } = convoy;
    const goal = sim.autonomyGoals?.get(shipment.goalId);
    const activeGoal = isActiveAutonomyGoal(goal);
    if (activeGoal && !shipment.constructionSiteId
        && (shipment.targetFactionId === convoy.factionId || areFactionsAllied(state, convoy.factionId, shipment.targetFactionId))) {
        const receiver = findRoadReceivingWarehouse(state, convoy, shipment.targetFactionId, {
            territoryId: shipment.targetTerritory, settlementId: shipment.targetSettlementId,
        });
        if (receiver) {
            convoy.targetSiteId = receiver.site.id;
            delete convoy.shipmentRecovery;
            setRoadShipmentRoute(convoy, receiver.path);
            convoy.shipmentReplans = (convoy.shipmentReplans ?? 0) + 1;
            sim.summaryRevision++;
            return true;
        }
    }

    const route = findRoadReceivingWarehouse(state, convoy, convoy.factionId, { preferredSiteId: convoy.shipment.originSiteId });
    if (route) {
        recovery.siteId = route.site.id;
        convoy.targetSiteId = route.site.id;
        setRoadShipmentRoute(convoy, route.path);
        sim.summaryRevision += 1;
        return true;
    }
    if (activeGoal || sim.simTimeSec - recovery.startedAtSec < RECOVERY_WAIT_SEC) {
        recovery.nextPlanAtSec = sim.simTimeSec + RECOVERY_REPLAN_SEC;
        return true;
    }
    closeSettlementShipment(sim, state, convoy, deferStateWrites, { action: 'lost', reason: 'return_route_unavailable' });
    parkOrReleaseVehicle(sim, state, convoy, index);
    return true;
}

function redirectToSettlementWarehouse(sim, state, convoy) {
    const { shipment } = convoy;
    const route = findRoadReceivingWarehouse(state, convoy, shipment.targetFactionId, {
        territoryId: shipment.targetTerritory,
        settlementId: shipment.targetSettlementId,
        excludeSiteId: convoy.targetSiteId,
    });
    if (!route) return false;
    convoy.targetSiteId = route.site.id;
    if (shipment.circuitLeg > 0 && isRationCargo(shipment.cargo)) {
        // A later stop has an explicit receiver used by the in-transit
        // forecast. Update it with the approved route, not while returning.
        shipment.receivingSiteId = route.site.id;
        convoy.hubDestinationSiteId = route.site.id;
    }
    setRoadShipmentRoute(convoy, route.path);
    convoy.shipmentReplans = (convoy.shipmentReplans ?? 0) + 1;
    sim.summaryRevision += 1;
    return true;
}

export function stepRoadSettlementShipment(sim, state, convoy, index, deferStateWrites) {
    if (!convoy.shipment || convoy.mode !== 'road' || convoy.payloadDelivered) return false;

    const { shipment } = convoy;
    const pickup = isPickupPending(convoy);
    if (!isPassablePlanePoint(state.campaignMap, convoy.x, convoy.y)) {
        closeSettlementShipment(sim, state, convoy, deferStateWrites, {
            action: pickup ? 'release' : 'lost',
            reason: 'roadbed_removed',
        });
        recordTransportVehicleDestroyed(sim, convoy);
        sim.convoys.splice(index, 1);
        sim.summaryRevision += 1;
        return true;
    }
    const terrainRevision = state.campaignMap.sandboxTerrainRevision ?? 0;
    if (pickup) {
        const objective = shipment.goalId && sim.autonomyGoals.get(shipment.goalId);
        if (objective?.status === 'cancelled') {
            closeSettlementShipment(sim, state, convoy, deferStateWrites, { action: 'release', reason: 'objective_cancelled' });
            parkOrReleaseVehicle(sim, state, convoy, index);
            return true;
        }
        const terrainChanged = (convoy._shipmentPickupTerrainRevision ?? convoy._shipmentTerrainRevision) !== terrainRevision;
        convoy._shipmentPickupTerrainRevision = terrainRevision;
        const origin = getOperationalSettlementWarehouse(state, shipment.originSiteId, convoy.factionId, {
            territoryId: shipment.originTerritory,
            settlementId: shipment.originSettlementId,
        });
        const stalled = stalledRelayPickup(sim, convoy);
        const terminalStalled = stalledCivicWarehousePickup(sim, state, convoy);
        if (origin && !stalled && !terminalStalled) {
            if (!terrainChanged || convoy.status === 'loading' || remainingRouteIsPassable(state, convoy)) return false;
            const route = planCargoRoadPath(state, convoy, origin.site);
            if (route) {
                delete convoy.relayPickupProgress;
                convoy.waypoints = route.waypoints;
                convoy.waypointIdx = 1;
                convoy._landBlockedSec = 0;
                return true;
            }
        }
        closeSettlementShipment(sim, state, convoy, deferStateWrites, {
            action: 'release',
            reason: terminalStalled ? 'pickup_handler_stalled' : stalled ? 'pickup_route_stalled'
                : origin ? 'pickup_route_blocked' : 'origin_unavailable',
        });
        parkOrReleaseVehicle(sim, state, convoy, index);
        return true;
    }
    if (convoy.status !== 'enroute' && convoy.status !== 'unloading') return false;

    const terrainChanged = convoy._shipmentTerrainRevision !== terrainRevision;
    convoy._shipmentTerrainRevision = terrainRevision;
    const recovery = convoy.shipmentRecovery;
    if (recovery && !recovery.siteId) return waitForRecoveryRoute(sim, state, convoy, index, deferStateWrites, terrainChanged);
    const authorized = recovery || (shipment.targetFactionId === convoy.factionId
        || areFactionsAllied(state, convoy.factionId, shipment.targetFactionId));
    const work = !recovery && shipment.constructionSiteId;
    const site = work && constructionDestination(state, convoy.factionId, shipment);
    if (work && !site) return beginRoadShipmentRecovery(sim, convoy, 'construction_changed');
    const requireEnabled = isRationCargo(shipment.cargo);
    const warehouse = site ? { site } : authorized && (recovery
        ? getOperationalSettlementWarehouse(state, recovery.siteId, convoy.factionId, { requireEnabled })
        : getOperationalSettlementWarehouse(state, convoy.targetSiteId, shipment.targetFactionId, {
            territoryId: shipment.targetTerritory,
            settlementId: shipment.targetSettlementId,
            requireEnabled,
        }));
    if (!warehouse) {
        if (authorized && !recovery && redirectToSettlementWarehouse(sim, state, convoy)) return true;
        return beginRoadShipmentRecovery(sim, convoy, 'destination_unavailable');
    }
    if (!terrainChanged || convoy.status === 'unloading' || remainingRouteIsPassable(state, convoy)) {
        return false;
    }
    const route = planCargoRoadPath(state, convoy, warehouse.site);
    if (!route) {
        if (!work && !recovery && redirectToSettlementWarehouse(sim, state, convoy)) return true;
        return beginRoadShipmentRecovery(sim, convoy, 'route_blocked');
    }
    setRoadShipmentRoute(convoy, route);
    convoy.shipmentReplans = (convoy.shipmentReplans ?? 0) + 1;
    sim.summaryRevision += 1;
    return true;
}
