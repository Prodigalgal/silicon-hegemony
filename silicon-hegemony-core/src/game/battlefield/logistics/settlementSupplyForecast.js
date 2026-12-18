import { REALTIME_RESOURCE_TUNING } from '../../constants.js';
import { getConvoyDriveProfile } from '../simulation/groundVehicleMotion.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { CONVOY_SPEED, resolveEraSeaSpeed } from './logisticsFacilities.js';

const HANDLING_SEC = { road: 12, rail: 8, sea: 12, air: 14 };

function transitSec(mode, era, dx, dy, speed = null) {
    if (mode === 'road') {
        const limit = getConvoyDriveProfile({ eraIndex: era }).speedLimit;
        return limit ? movementDistanceMetres(dx, dy) / (limit * 0.75) : Math.hypot(dx, dy) / (CONVOY_SPEED.road * 0.75);
    }
    return Math.hypot(dx, dy) / (speed ?? (mode === 'sea' ? resolveEraSeaSpeed(era) : CONVOY_SPEED[mode] ?? CONVOY_SPEED.road));
}

export function roughSupplyEtaSec(mode, era, origin, target) {
    const dx = target.planeX - origin.planeX;
    const dy = target.planeY - origin.planeY;
    return transitSec(mode, era, dx, dy) * (mode === 'air' ? 1 : 1.25) + HANDLING_SEC[mode];
}

export function freightLegEtaSec(leg, history) {
    let total = leg.etaSec * 2;
    let weight = 2;
    let samples = 0;
    for (const row of history) {
        // Later circuit stops retain the original warehouse ID, not the timed segment's origin.
        if (row.circuitLeg > 0) continue;
        if (row.status !== 'delivered' || row.mode !== leg.transportMode || row.originSiteId !== leg.originSiteId
            || row.targetTerritory !== leg.targetTerritory || !(row.travelSec > 0) || !Number.isFinite(row.travelSec)) continue;
        total += Math.max(leg.etaSec * 0.75, Math.min(leg.etaSec * 6, row.travelSec));
        weight++;
        if (++samples === 4) break;
    }
    return total / weight;
}

export function shipmentEtaSec(convoy) {
    if (convoy.fuelStarved || convoy.shipmentCapacityWait || convoy.status === 'awaiting_payload' || convoy.status === 'waiting') return Infinity;
    let time = HANDLING_SEC[convoy.mode] ?? 12;
    let x = convoy.x, y = convoy.y;
    const append = (points, first) => {
        for (let i = first; i < points.length; i++) {
            const [tx, ty] = points[i];
            time += transitSec(convoy.mode, convoy.eraIndex, tx - x, ty - y, convoy.speed);
            x = tx;
            y = ty;
        }
    };
    append(convoy.waypoints ?? [], convoy.waypointIdx ?? 0);
    if (convoy.status === 'pickup' || convoy.status === 'loading') {
        append(convoy.deliveryWaypoints ?? [], 0);
        time += 5;
    }
    if (Number.isFinite(convoy.targetX) && Number.isFinite(convoy.targetY)) {
        time += transitSec(convoy.mode, convoy.eraIndex, convoy.targetX - x, convoy.targetY - y, convoy.speed);
    }
    return Number.isFinite(time) ? time : Infinity;
}

export function forecastSettlementFood(settlement, economy, inbound = []) {
    const stock = Math.max(0, settlement.storage?.food ?? 0);
    const demand = Math.max(0, economy?.demand?.food ?? 0);
    const netDemand = Math.max(0, demand - (economy?.production?.food ?? 0));
    const periodSec = REALTIME_RESOURCE_TUNING.economyTickMs / 1000;
    const depletionSec = netDemand > 0 ? stock / netDemand * periodSec : (stock === 0 ? 0 : Infinity);
    const coverWindowSec = Math.max(periodSec, depletionSec);
    const timely = inbound.reduce((total, shipment) => total + (shipment.etaSec <= coverWindowSec ? shipment.amount : 0), 0);
    const target = Math.max(12, demand * 2);
    const shortage = Math.max(0, target - stock - timely);
    return { depletionSec, shortage, timely, nextEtaSec: Math.min(Infinity, ...inbound.map(shipment => shipment.etaSec)) };
}
