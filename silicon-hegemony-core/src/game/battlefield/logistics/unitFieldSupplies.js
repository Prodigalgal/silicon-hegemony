import { normalizeResourceStockpile, RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { civilianFreightTravelFuelMultiplier } from '../../civilianTechnologyEffects.js';
import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo, storeSettlementCargo } from './settlementCargo.js';
import { getGroundRepairJob, groundVehicleDamageRatio } from '../simulation/repairDamage.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { unitAmmunitionResource } from './fieldAmmunition.js';

export function getVehicleFuelCapacity(role, era) {
    if (era < 2) return 0;
    if (role === ROLE.TANK) return 14;
    if ((role === ROLE.ARTILLERY && era >= 3) || role === ROLE.AA_VEHICLE || role === ROLE.SAM_VEHICLE || role === ROLE.CHARIOT) return 10;
    return 0;
}

export function burnMovementFuel(sim) {
    if (!sim.unitFuel) return;
    for (let a = 0; a < sim.aliveListLen; a += 1) {
        const index = sim.aliveIndices[a];
        if (!sim.alive[index] || sim.unitFuel[index] <= 0 || sim.embarkedFerryId[index] >= 0 || getGroundRepairJob(sim, index)?.phase === 'tow') continue;
        const role = sim.role[index];
        if (!getVehicleFuelCapacity(role, sim.unitEra[index])) continue;
        const travel = Math.hypot((sim.x[index] - sim.prevX[index]) * W, (sim.y[index] - sim.prevY[index]) * H) * METRES_PER_WORLD_UNIT;
        if (travel > 12) continue;
        sim.unitFuel[index] = Math.max(0, sim.unitFuel[index] - travel * (role === ROLE.TANK ? 0.018 : 0.010));
    }
}

/**
 * 货运/运兵车队行驶消耗燃油：满载油量按里程折算（road/rail/air/sea 各有续航），
 * 缺油后蠕行并在装卸停靠点从所在城区仓库加油，仓库空虚则只能继续低速挣扎。
 */
const CONVOY_FUEL_RANGE_METRES = Object.freeze({
    road: 46000,
    rail: 150000,
    air: 62000,
    sea: 90000,
});
const CONVOY_IDLE_BURN_PER_SEC = 0.00002;
const CONVOY_FUEL_REFUEL_UNIT = 1;

export function stepConvoyFuel(sim, state, convoy, dt) {
    if (!sim || !convoy || !state) return;
    if (!Number.isFinite(convoy.fuel)) convoy.fuel = 1;
    const mode = convoy.mode || 'road';
    const range = CONVOY_FUEL_RANGE_METRES[mode] ?? CONVOY_FUEL_RANGE_METRES.road;
    if (dt > 0) {
        const travelled = Math.hypot(
            (convoy.x - (convoy.prevX ?? convoy.x)) * W,
            (convoy.y - (convoy.prevY ?? convoy.y)) * H,
        ) * METRES_PER_WORLD_UNIT;
        const parked = convoy.status === 'loading' || convoy.status === 'unloading';
        convoy.fuel = Math.max(0, convoy.fuel - travelled / range * civilianFreightTravelFuelMultiplier(state,convoy)
            - (parked ? 0 : CONVOY_IDLE_BURN_PER_SEC * dt));
    }
    convoy.fuelStarved = convoy.fuel <= 0.015;
    convoy.refuelRetrySec = (convoy.refuelRetrySec ?? 0) - dt;
    if (!(convoy.status === 'loading' || convoy.status === 'unloading') || convoy.fuel >= 0.55
        || convoy.refuelRetrySec > 0) return;
    convoy.refuelRetrySec = 2.0;
    const control = querySovereigntyAtPlane(state, convoy.x, convoy.y);
    const endpoint = getSettlementCargoEndpoint(state, control?.regionId);
    if (!endpoint || endpoint.territory.owner !== convoy.factionId) return;
    const cargo = { [R.FUEL]: CONVOY_FUEL_REFUEL_UNIT };
    if (!canSpendSettlementCargo(endpoint, cargo) || !spendSettlementCargo(state, endpoint, cargo)) return;
    convoy.fuel = 1;
    convoy.fuelStarved = false;
}

export function unitAmmoCost(role) {
    return role === ROLE.TANK || role === ROLE.ARTILLERY || role === ROLE.SAM_VEHICLE
        || role === ROLE.ANTI_TANK_GUN || role === ROLE.HOWITZER ? 1.25 : 0.22;
}

export function atSupplyBay(sim, i, footprint) {
    if (!footprint) return false;
    const radius = getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius;
    return siteFootprintDistance(footprint, sim.x[i], sim.y[i]) <= radius + 2.5 / METRES_PER_WORLD_UNIT;
}

export function supplyUnitsAtHub(sim, state, { siteId, units }) {
    const site = state.worldSites?.byId?.[siteId];
    if (site?.status !== 'operational' || site.decommission || site.hp <= 0) return;
    const endpoint = getSettlementCargoEndpoint(state, site.regionId);
    if (endpoint?.territory.owner !== site.ownerFactionId) return;
    const stock = normalizeResourceStockpile(endpoint.settlement.storage);
    let used = false;
    for (const { index, uid } of units) {
        const role = sim.role[index];
        if (!sim.alive[index] || sim.unitUid[index] !== uid || sim.embarkedFerryId[index] >= 0
            || sim.factionIds[sim.factionIdx[index]] !== site.ownerFactionId) continue;
        const ammoCost = unitAmmoCost(role);
        const resource = unitAmmunitionResource(role, sim.unitEra[index]);
        const ammunition = resource && sim.ammo[index] < sim.maxAmmo[index] && sim.supplyTrips.get(index)?.convoyId == null
            && atSupplyBay(sim, index, sim._siteIndex.footprintsById.get(siteId))
            ? Math.min(4, sim.maxAmmo[index] - sim.ammo[index], Math.floor(((stock[resource] ?? 0) + 1e-8) / ammoCost)) : 0;
        const capacity = getVehicleFuelCapacity(role, sim.unitEra[index]);
        const fuel = Math.min(1.5, Math.max(0, capacity - sim.unitFuel[index]), stock[R.FUEL]);
        const isVehicle = capacity > 0 || role === ROLE.ANTI_TANK_GUN || role === ROLE.HOWITZER;
        const repairType = isVehicle ? R.METAL : R.MEDICINE;
        const damageRatio = Math.max(0, (sim.maxHp[index] - sim.hp[index]) / Math.max(1, sim.maxHp[index]));
        const needsWorkshop = isVehicle && (groundVehicleDamageRatio(sim, index) >= 0.55 || getGroundRepairJob(sim, index));
        const serviceUnits = needsWorkshop ? 0 : Math.min(isVehicle ? 0.055 : 0.15, damageRatio, stock[repairType] / 2);
        if (ammunition > 0 || fuel > 0 || serviceUnits > 0) {
            if (ammunition > 0) stock[resource] = Math.max(0, stock[resource] - ammunition * ammoCost);
            stock[R.FUEL] = Math.max(0, stock[R.FUEL] - fuel);
            stock[repairType] = Math.max(0, stock[repairType] - serviceUnits * 2);
            sim.ammo[index] += ammunition;
            const trip = sim.supplyTrips.get(index);
            if (trip && ammunition > 0) trip.drySince = null;
            if (sim.ammo[index] >= sim.maxAmmo[index]) sim.supplyTrips.delete(index);
            sim.unitFuel[index] += fuel;
            sim.hp[index] = Math.min(sim.maxHp[index], sim.hp[index] + serviceUnits * sim.maxHp[index]);
            used = true;
        }
    }
    if (used) storeSettlementCargo(state, endpoint.settlement, stock);
}
