import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';
import { getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { getSettlementCargoEndpoint } from './settlementCargo.js';
import { atSupplyBay, unitAmmoCost } from './unitFieldSupplies.js';
import { workRouteMetres } from './workSupplyArea.js';
import { unitAmmunitionResource } from './fieldAmmunition.js';
import { mobileSupplyGoal } from './mobileSupply.js';

// Allow several economy updates when a group is sharing small deliveries.
const PARTIAL_LOAD_WAIT_SEC = 45;

function readStock(state, siteId, owner, resource) {
    const site = state.worldSites?.byId?.[siteId];
    if (!resource || site?.ownerFactionId !== owner || site.status !== 'operational' || site.decommission || site.hp <= 0) return null;
    const endpoint = getSettlementCargoEndpoint(state, site.regionId);
    return endpoint?.territory.owner === owner ? endpoint.settlement.storage[resource] ?? 0 : null;
}

function findBay(sim, state, i, owner, cost, attempt, resource) {
    const candidates = [];
    const mayWait = sim.ammo[i] === 0 || sim.supplyTrips.get(i)?.siteId;
    const clearance = getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius + 0.7 / METRES_PER_WORLD_UNIT;
    for (let s = 0; s < sim._siteCount; s++) {
        if (!sim._siteIsSupplyHub[s] || sim._siteOwnerFIdx[s] !== sim.factionIdx[i]) continue;
        const siteId = sim._siteIds[s];
        const stock = readStock(state, siteId, owner, resource);
        const fp = sim._siteFootprints[s];
        if (stock == null || !fp || (stock < cost && !mayWait)) continue;
        const angle = Math.atan2((sim.y[i] - fp.y) * H, (sim.x[i] - fp.x) * W);
        const [x, y] = getSiteFootprintWorkPoint(fp, angle + attempt * Math.PI / 2, clearance);
        const distance = movementDistanceMetres(x - sim.x[i], y - sim.y[i]);
        candidates.push({ siteId, x, y, distance, stocked: stock >= cost });
    }
    candidates.sort((a, b) => b.stocked - a.stocked || a.distance - b.distance);
    const from = { planeX: sim.x[i], planeY: sim.y[i] };
    return candidates.find(bay => Number.isFinite(workRouteMetres(state.campaignMap, from, bay.x, bay.y)));
}

function notifyGuardResupply(sim, i, trip) {
    if (!trip || trip.guardNotified) return;
    trip.guardNotified = true;
    const corps = sim.corpsById.get(sim.corpsId[i]);
    const defense = corps?.defense;
    if (defense && corps.autonomyGoalId) {
        defense.nextReinforcementAtSec = Math.min(defense.nextReinforcementAtSec ?? sim.simTimeSec, sim.simTimeSec + 0.05);
    }
}

// Keep orders and the home position intact. Only the periodic settlement
// transaction can transfer stock, including when state writes are deferred.
export function unitSupplyGoal(sim, state, i, spec, engaged) {
    let trip = sim.supplyTrips.get(i);
    if (trip && (trip.uid !== sim.unitUid[i] || sim.ammo[i] >= sim.maxAmmo[i])) {
        sim.supplyTrips.delete(i);
        trip = null;
    }
    if (trip?.paused) {
        trip.paused = false;
        trip.progressAt = sim.simTimeSec;
        trip.checkAt = sim.simTimeSec;
        trip.lastX = NaN;
    }
    if (sim.ammo[i] >= sim.maxAmmo[i]) return null;
    if (sim._supplyStops?.size || trip?.convoyId != null) {
        const mobile = mobileSupplyGoal(sim, state, i, engaged, trip);
        if (mobile) {
            notifyGuardResupply(sim, i, mobile);
            return mobile;
        }
        if (trip?.convoyId != null) trip = null;
    }
    const now = sim.simTimeSec;
    if (!trip?.siteId) {
        if (trip && now < trip.retryAt) return null;
        if (spec.isMelee || !spec.speed || (sim.ammo[i] > 0 && (engaged || sim.ammo[i] > sim.maxAmmo[i] * 0.2))) {
            if (trip) sim.supplyTrips.delete(i);
            return null;
        }
    }
    const owner = sim.factionIds[sim.factionIdx[i]];
    const resource = unitAmmunitionResource(sim.role[i], sim.unitEra[i]);
    if (!resource) return null;
    const cost = unitAmmoCost(sim.role[i]);
    let stock = trip?.siteId ? readStock(state, trip.siteId, owner, resource) : null;
    let fp = sim._siteIndex.footprintsById.get(trip?.siteId);
    if (fp && stock != null) {
        if (stock >= cost) trip.drySince = null;
        else trip.drySince ??= now;
        if (sim.ammo[i] > 0 && trip.drySince != null && now - trip.drySince >= PARTIAL_LOAD_WAIT_SEC) {
            sim.supplyTrips.delete(i);
            return null;
        }
    }
    const stalled = fp && now >= trip.checkAt && !atSupplyBay(sim, i, fp)
        && movementDistanceMetres(sim.x[i] - trip.lastX, sim.y[i] - trip.lastY) < 1;
    if (!fp || stock == null || stalled || (stock < cost && now >= trip.checkAt)) {
        const attempt = stalled ? (trip.attempt + 1) % 4 : 0;
        const bay = findBay(sim, state, i, owner, cost, attempt, resource);
        if (!bay) {
            sim.supplyTrips.set(i, { uid: sim.unitUid[i], phase: 'search', retryAt: now + 3 + (i % 8) / 8 });
            return null;
        }
        trip = { uid: sim.unitUid[i], siteId: bay.siteId, x: bay.x, y: bay.y, attempt, checkAt: now,
            drySince: bay.stocked ? null : trip?.drySince ?? now };
        sim.supplyTrips.set(i, trip);
        fp = sim._siteIndex.footprintsById.get(trip.siteId);
        stock = readStock(state, trip.siteId, owner, resource);
    }
    if (now >= trip.checkAt) {
        trip.checkAt = now + 5;
        trip.lastX = sim.x[i];
        trip.lastY = sim.y[i];
    }
    trip.phase = atSupplyBay(sim, i, fp) ? (stock >= cost ? 'loading' : 'waiting') : 'returning';
    notifyGuardResupply(sim, i, trip);
    return trip;
}

export function stepUnitSupplyTrip(sim, state, i, spec, raster, out, engaged) {
    const trip = unitSupplyGoal(sim, state, i, spec, engaged);
    if (!trip) return false;
    out.assigned = true;
    out.holdToFire = false;
    out.vx = out.vy = out.metres = 0;
    if (trip.phase !== 'returning') return true;
    const [x, y] = sim._steerViaUnitPath(state.campaignMap, i, sim.x[i], sim.y[i], trip.x, trip.y, false, raster);
    const dx = x - sim.x[i], dy = y - sim.y[i];
    const speed = spec.speed / Math.max(1e-6, Math.hypot(dx, dy));
    out.metres = movementDistanceMetres(trip.x - sim.x[i], trip.y - sim.y[i]);
    out.vx = dx * speed;
    out.vy = dy * speed;
    return true;
}
