import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { RESOURCE_TYPES, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { hasReceivingBays } from '../../sovereignty/receivingBays.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';
import { firstSiteAlongRoute, routeAroundSites } from '../navigation/siteNavigation.js';
import { hasClearLineOnRaster } from '../navigation/terrainPassability.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES as TASK, UNIT_INTENT_KINDS } from '../battlefieldCatalog.js';
import { getSettlementCargoEndpoint, getOperationalSettlementWarehouse, creditSettlementCargo, canStoreShipmentCargo } from '../logistics/settlementCargo.js';
import { movementDistanceMetres, movementSpeedMetres } from '../unitLocomotion.js';
import { actionInterrupted } from '../unitComposure.js';
import { MATERIAL_HANDOFF_SEC } from './activityTiming.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { faceWorkPoint } from './walkingTurn.js';
import { HARVEST_STORAGE_KINDS, planSocietySiteApproach } from './societySiteApproach.js';
import { ensureFactionStats, findNearestSite, getPerimeterWorkPoint } from './societySiteJobs.js';
import { approachWorkFace, workerAtFace, WORK_STANDOFF, WORK_STOP } from './workerSiteContact.js';
import { startResidentialVisit } from './residentialVisits.js';
import { currentHarvest, restoreHarvest } from './harvestLoads.js';
import { receivingApproachCost, leaveReceivingLine, readyAtReceivingBay, stepReceivingBay } from './warehouseBays.js';
import { incomingGrain } from './harvestCapacity.js';
import { civicFoodDirective } from '../autonomy/civicWorkPolicy.js';
import { civicDecision, civicWorkRouteKey } from './civicDecisions.js';
import { observeCivicTravel } from './civicTaskProgress.js';
import { workRouteMetres } from '../logistics/workSupplyArea.js';

function footprintOf(state, site) {
    return getSiteFootprint(site, { campaignMap: state.campaignMap,
        eraIndex: getFactionEraIndex(state.factions?.[site.ownerFactionId], 3) });
}

function receivingSite(state, id, fid, load) {
    const warehouse = getOperationalSettlementWarehouse(state, id, fid);
    return warehouse && HARVEST_STORAGE_KINDS.includes(warehouse.site.kind)
        && canStoreShipmentCargo(warehouse, { [load.resource]: load.amount }) ? warehouse : null;
}

function hasProjectedRoom(endpoint, load, projected) {
    if (!endpoint) return false;
    const { settlement, territory } = endpoint;
    const stock = settlement.storage[load.resource] ?? 0;
    return stock + (projected?.get(territory.id) ?? 0) + load.amount
        <= resolveUnreservedStorageCap(load.resource, settlement, territory);
}

function projectedHarvest(frame, unit, load) {
    return load.resource === RESOURCE_TYPES.GRAIN
        ? incomingGrain(frame.sim, frame.sitesById ?? frame.state.worldSites?.byId, unit.fid, unit.i) : null;
}

function plannedFoodShortage(goal, storage, inbound) {
    return goal?.resourceType === RESOURCE_TYPES.GRAIN
        ? Math.max(0, (goal.stockTarget ?? 0) - (storage.grain ?? 0) - inbound)
        : Math.max(0, (goal?.stockTarget ?? goal?.foodTarget ?? 0) - (storage.food ?? 0)
            - ((storage.grain ?? 0) + inbound) * 0.8);
}

const intakeOffsets = [0, 0.36, -0.36, 0.72, -0.72, 1.16, -1.16, Math.PI / 2, -Math.PI / 2,
    Math.PI * 0.75, -Math.PI * 0.75, Math.PI];

// The city uses its real wall, not the building centre or a warehouse hatch.
// Sample alternative stances only after a real stall or when validating a fallback.
function findCityIntakeStand(frame, unit, shape, avoid) {
    if (!shape) return null;
    const { sim, isCellPassable, raster } = frame;
    const { i } = unit;
    const x = sim.x[i], y = sim.y[i], index = sim._siteNavigation;
    const radius = getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius;
    const angle = Math.atan2((y - shape.y) * H, (x - shape.x) * W);
    const candidates = [];
    for (const offset of intakeOffsets) {
        const [gx, gy] = getSiteFootprintWorkPoint(shape, angle + offset, WORK_STANDOFF);
        if ((avoid && movementDistanceMetres(gx - avoid[0], gy - avoid[1]) < 0.17) || !isCellPassable(gx, gy)
            || firstSiteAlongRoute(index, gx, gy, gx, gy, radius)) continue;
        candidates.push({ x: gx, y: gy, distance: movementDistanceMetres(gx - x, gy - y) });
    }
    candidates.sort((a,b) => a.distance - b.distance);
    const land = raster ?? index?.raster;
    const clearLand = (ax, ay, bx, by) => !land || hasClearLineOnRaster(land, ax, ay, bx, by, 0);
    for (const point of candidates) {
        if (clearLand(x, y, point.x, point.y) && !firstSiteAlongRoute(index, x, y, point.x, point.y, radius))
            return point;
    }
    for (const point of candidates.slice(0, 3)) {
        const obstacle = firstSiteAlongRoute(index, x, y, point.x, point.y, radius);
        if (!obstacle) continue;
        const path = routeAroundSites(index, x, y, point.x, point.y, radius, obstacle);
        const end = path?.at(-1);
        if (end?.[0] === point.x && end[1] === point.y && path.every(([px, py], n) =>
            n === 0 || clearLand(...path[n - 1], px, py))) return point;
    }
    return null;
}

function pinCityIntakeStand(frame, unit, load, site, point) {
    const { sim, state } = frame;
    const { i } = unit;
    load.intakeStand = { ...point, siteId: site.id, revision: civicWorkRouteKey(state) };
    sim.goalX[i] = point.x;
    sim.goalY[i] = point.y;
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
}

function unavailableHarvestStore(frame, unit, load, site) {
    const { sim, state } = frame;
    const revision = civicWorkRouteKey(state);
    const active = (load.intakeDeferrals ?? []).filter(entry => entry.siteId !== site.id
        && entry.revision === revision && entry.until > sim.simTimeSec);
    active.push({ siteId: site.id, revision, until: sim.simTimeSec + 22 + sim.unitUid[unit.i] % 5 });
    load.intakeDeferrals = active.slice(-4);
}

function nearestStore(frame, unit, load, excludeId, best = Infinity, radius, intakeRegion, verifiedStands) {
    const { state, sim } = frame;
    const { i, fid, operationalSites } = unit;
    let site = null;
    const projected = projectedHarvest(frame, unit, load);
    const revision = load.intakeDeferrals?.length ? civicWorkRouteKey(state) : null;
    for (const candidate of operationalSites) {
        if (candidate.id === excludeId || (intakeRegion && candidate.regionId !== intakeRegion)
            || !HARVEST_STORAGE_KINDS.includes(candidate.kind)
            || load.intakeDeferrals?.some(entry => entry.siteId === candidate.id && entry.revision === revision
                && sim.simTimeSec < entry.until)
            || (candidate.id === load.failedStoreId && sim.simTimeSec < (load.storeRetryAt ?? 0)
                && (state.campaignMap?.sandboxTerrainRevision ?? 0) === load.storeRetryRevision)) continue;
        const endpoint = receivingSite(state, candidate.id, fid, load);
        if (!hasProjectedRoom(endpoint, load, projected)) continue;
        const { settlement, territory } = endpoint;
        const inbound = projected?.get(territory.id) ?? 0;
        const distance = hasReceivingBays(candidate) && radius != null
            ? receivingApproachCost(frame, i, candidate, radius)
            : frame.state.campaignMap
                ? metresToWorld(workRouteMetres(frame.state.campaignMap, candidate, sim.x[i], sim.y[i]))
                : Math.hypot((candidate.planeX - sim.x[i]) * W, (candidate.planeY - sim.y[i]) * H);
        const goal = civicFoodDirective(sim, fid, territory.id);
        const shortage = plannedFoodShortage(goal, settlement.storage, inbound);
        const need = metresToWorld(Math.min(48, shortage * (goal?.priority ?? 0)));
        const cost = distance + (candidate.kind === SITE.GRANARY ? 0 : metresToWorld(5)) - need;
        if (!Number.isFinite(cost) || cost > best || (cost === best && (!site || candidate.id >= site.id))) continue;
        if (verifiedStands && !hasReceivingBays(candidate)) {
            const point = findCityIntakeStand(frame, unit, frame._footprints?.get(candidate.id) ?? footprintOf(state, candidate));
            if (!point) continue;
            verifiedStands.set(candidate.id, point);
        }
        site = candidate;
        best = cost;
    }
    return site;
}

function recoveredLocalIntake(frame, unit, radius, load, excludeId, stands) {
    // Apply only when picking or retrying a destination. A truck or farmer
    // with a working door and active unloading is not interrupted.
    if (load.resource !== RESOURCE_TYPES.GRAIN || !load.regionId || load.regionId === load.intakeRegion) return null;
    const endpoint = getSettlementCargoEndpoint(frame.state, load.regionId);
    if (endpoint?.territory.owner !== unit.fid) return null;
    const row = frame.state.totalWarSandbox?.economy?.bySettlementId?.[endpoint.settlement.id];
    const ration = row?.factionId === unit.fid ? row.civilianProvision?.food : null;
    if (!(ration?.unmet > .05)) return null;
    const incoming = projectedHarvest(frame, unit, load)?.get(load.regionId) ?? 0;
    const stock = endpoint.settlement.storage;
    if ((stock.food ?? 0) + ((stock.grain ?? 0) + incoming) * .8 >= ration.requested * 2) return null;
    return nearestStore(frame, unit, load, excludeId, Infinity, radius, load.regionId, stands);
}

function chooseDestination(frame, unit, radius, load, alternate = null, excludeId = null, verifyIntake = false) {
    const { state, sim } = frame;
    const { i, fid } = unit;
    const previous = sim.taskTargetSiteId[i] ?? excludeId ?? null;
    if (excludeId) {
        load.failedStoreId = excludeId;
        load.storeRetryAt = sim.simTimeSec + 3;
        load.storeRetryRevision = state.campaignMap?.sandboxTerrainRevision ?? 0;
    }
    const verifiedStands = verifyIntake ? new Map() : null;
    const planned = !alternate && load.intakeRegion && !excludeId
        ? nearestStore(frame, unit, load, excludeId, Infinity, radius, load.intakeRegion, verifiedStands) : null;
    const alternative = alternate && hasProjectedRoom(receivingSite(state, alternate.id, fid, load),
        load, projectedHarvest(frame, unit, load)) ? alternate : null;
    // If a shortcut can no longer accept a box, keep going to the valid
    // current destination instead of leaving and rejoining its queue.
    if (alternate && !alternative && previous && receivingSite(state, previous, fid, load)) {
        return state.worldSites.byId[previous];
    }
    const reopened = alternate ? null : recoveredLocalIntake(frame, unit, radius, load, excludeId, verifiedStands);
    const site = alternative ?? reopened ?? planned ?? nearestStore(frame, unit, load, excludeId, Infinity, radius, null, verifiedStands);
    delete load.intakeStand;
    load.waitingIntake = !site;
    if (site && load.resource === RESOURCE_TYPES.GRAIN) load.intakeRegion = site.regionId;
    leaveReceivingLine(sim, i, load);
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.taskTargetSiteId[i] = site?.id ?? null;
    const directive = site && civicFoodDirective(sim, fid, site.regionId);
    const target = directive && getOperationalSettlementWarehouse(state, site.id, fid);
    const shortage = target && plannedFoodShortage(directive, target.settlement.storage,
        projectedHarvest(frame, unit, load)?.get(target.territory.id) ?? 0);
    civicDecision(sim, i, { reason: !site ? 'waiting_reachable_storage' : previous && previous !== site.id
        ? 'harvest_diverted' : shortage > 0 ? 'relieve_food_shortage' : 'grain_intake_available',
        next: site ? 'deliver_harvest' : 'hold_cargo_and_retry', targetId: site?.id,
        previousTargetId: previous !== site?.id ? previous : null, goalId: directive?.id });
    sim.taskTimer[i] = 0;
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
    if (site && !hasReceivingBays(site)) {
        const shape = frame._footprints?.get(site.id) ?? footprintOf(state, site);
        const point = verifiedStands?.get(site.id);
        if (point) pinCityIntakeStand(frame, unit, load, site, point);
        else [sim.goalX[i], sim.goalY[i]] = getPerimeterWorkPoint(site, shape, sim.x[i], sim.y[i], i, radius,
            WORK_STANDOFF - radius, frame.raster);
    }
    return site;
}

// An operational store directly across the approach can receive the harvest,
// but the carrier must still walk to its own wall and perform the full handoff.
function blockingStore(frame, unit, site, radius, load) {
    const { sim, state } = frame;
    const { i, fid } = unit;
    const blocked = firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i], site.planeX, site.planeY, radius);
    if (!blocked || blocked.id === site.id || siteFootprintDistance(blocked.footprint, sim.x[i], sim.y[i]) > metresToWorld(2)) return null;
    return receivingSite(state, blocked.id, fid, load)?.site;
}

export function beginHarvestDelivery(frame, unit, radius, load) {
    chooseDestination(frame, unit, radius, load);
}

export function stepHarvestDelivery(frame, unit, radius) {
    const { sim, state, dt, isCellPassable, terrainCost, RW, RH } = frame;
    const { i, fid, spec } = unit;
    const load = restoreHarvest(sim, unit);
    if (!load || load.factionId !== fid || sim.carryKind[i] !== CARRY_KINDS.GRAIN) {
        leaveReceivingLine(sim, i, load);
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
        sim.taskTimer[i] = 0;
        return;
    }
    const id = sim.taskTargetSiteId[i];
    // Dedicated stores also validate the live door, including after loading an older save.
    if (sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST && sim.taskTimer[i] <= 0
        && !hasReceivingBays(state.worldSites?.byId?.[id])) return;
    let site = receivingSite(state, id, fid, load)?.site;
    if (!site && (id || (sim.stepCount + i) % 30 === 0)) {
        site = chooseDestination(frame, unit, radius, load, null, id, Boolean(load.intakeDeferrals?.length));
    }
    if (!site) {
        sim.vx[i] = sim.vy[i] = 0;
        return;
    }
    const shape = frame._footprints?.get(site.id) ?? footprintOf(state, site);
    const travelKey = 'harvest:' + load.id + ':' + site.id;
    if (hasReceivingBays(site)) {
        const status = stepReceivingBay(frame, unit, site, load, radius, shape);
        if (status === 'completed') return deliveryMutation(frame, unit, site, load, radius);
        if (status?.congested) {
            const alternate = nearestStore(frame, unit, load, site.id, status.distance, radius);
            if (alternate) chooseDestination(frame, unit, radius, load, alternate);
        } else if (status === 'reroute') chooseDestination(frame, unit, radius, load, null, site.id);
        else if (status === 'walking' && (sim.stepCount + i) % 8 === 0) {
            const store = blockingStore(frame, unit, site, radius, load);
            if (store) chooseDestination(frame, unit, radius, load, store);
        }
        const ownsBay = load.bayKey && sim.receivingBays.get(load.bayKey)?.loadId === load.id;
        const activeFront = load.approach && sim.receivingBays.get(load.approach.key);
        if (sim.taskTargetSiteId[i] === site.id && status !== 'reroute' && observeCivicTravel(sim, i, travelKey, {
            waiting: Boolean(ownsBay || (status === 'waiting' && activeFront) || actionInterrupted(sim, i)),
        }) === 'defer') {
            unavailableHarvestStore(frame, unit, load, site);
            chooseDestination(frame, unit, radius, load, null, site.id, true);
        }
        return;
    }
    if (load.approach) leaveReceivingLine(sim, i, load);
    if (load.intakeStand && (load.intakeStand.siteId !== site.id
        || load.intakeStand.revision !== civicWorkRouteKey(state))) delete load.intakeStand;
    const engaged = sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST && sim.taskTimer[i] > 0;
    const watch = observeCivicTravel(sim, i, travelKey, { waiting: engaged || actionInterrupted(sim, i) });
    if (watch === 'replan' || watch === 'defer') {
        const point = !load.intakeStand && findCityIntakeStand(frame, unit, shape, [sim.goalX[i], sim.goalY[i]]);
        if (point) {
            pinCityIntakeStand(frame, unit, load, site, point);
            civicDecision(sim, i, { reason: 'harvest_intake_reselected', next: 'deliver_harvest', targetId: site.id });
        } else if (watch === 'defer') {
            unavailableHarvestStore(frame, unit, load, site);
            chooseDestination(frame, unit, radius, load, null, site.id, true);
            return;
        }
    }
    const stand = load.intakeStand;
    const walkToStand = stand && movementDistanceMetres(sim.x[i] - stand.x, sim.y[i] - stand.y) > .13;
    const heading = !walkToStand && shape ? approachWorkFace(frame, i, site, radius, shape) : null;
    if (heading == null) {
        sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
        sim.taskTimer[i] = 0;
        const alternate = (!stand && (sim.stepCount + i) % 8 === 0 && blockingStore(frame, unit, site, radius, load))
            || planSocietySiteApproach(frame, i, site.id, radius, stand ? null : fid);
        if (alternate && receivingSite(state, alternate.id, fid, load)) chooseDestination(frame, unit, radius, load, alternate);
        else if (!stand && shape && sim._unitStallSec[i] > 0.45 && sim._sitePathByUnit?.get(i)?.siteRoute?.route === null) {
            // A randomly distributed bay may lie behind an adjacent building.
            // Replan toward the visible face. Waiting never counts as delivery.
            const angle = Math.atan2((sim.y[i] - shape.y) * H, (sim.x[i] - shape.x) * W);
            const [x, y] = getSiteFootprintWorkPoint(shape, angle, WORK_STANDOFF);
            if (isCellPassable(x, y)) {
                sim.goalX[i] = x;
                sim.goalY[i] = y;
                sim._sitePathByUnit.delete(i);
                sim._societyPathByUnit.delete(i);
            }
        }
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 0.96, dt, isCellPassable, terrainCost,
            RW, RH, state.campaignMap, WORK_STOP);
        if (sim.taskState[i] === TASK.IDLE) chooseDestination(frame, unit, radius, load, null, site.id);
        return;
    }
    sim._societyPathByUnit.delete(i);
    const brake = Math.exp(-14 * dt);
    sim.vx[i] *= brake;
    sim.vy[i] *= brake;
    faceWorkPoint(sim, i, heading, dt);
    if (movementSpeedMetres(sim.vx[i], sim.vy[i]) > 0.1 || !workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i])) {
        sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
        sim.taskTimer[i] = 0;
        return;
    }
    if (sim.taskState[i] !== TASK.CIV_UNLOAD_HARVEST) {
        if (actionInterrupted(sim, i)) return;
        sim.taskTimer[i] = MATERIAL_HANDOFF_SEC;
        sim.taskState[i] = TASK.CIV_UNLOAD_HARVEST;
        sim.vx[i] = sim.vy[i] = 0;
    }
    sim.taskTimer[i] -= dt;
    if (sim.taskTimer[i] > 1e-6) return;
    sim.taskTimer[i] = 0;
    return deliveryMutation(frame, unit, site, load, radius);
}

function deliveryMutation(frame, unit, site, load, radius) {
    const { sim } = frame;
    const { i, fid, operationalSites } = unit;
    const wantRest = sim.fatigue?.[i] > 0.28 || sim._nextRand() < 0.38;
    const home = wantRest && frame.computePerimeterWorkPoint
        ? findNearestSite(operationalSites, sim.x[i], sim.y[i], [SITE.RESIDENTIAL_BLOCK, SITE.CITY]) : null;
    const rest = home ? { id: home.id, seconds: 2.4 + sim._nextRand() * 1.9,
        point: frame.computePerimeterWorkPoint(home, i, radius, 0.14) } : null;
    return { type: 'harvest_delivery', factionId: fid, siteId: site.id, unitIndex: i, unitUid: sim.unitUid[i],
        harvestId: load.id, bayKey: load.bayKey, rest };
}

export function commitHarvestDelivery(sim, state, delivery) {
    const { unitIndex: i, unitUid, factionId: fid, siteId, rest } = delivery;
    if (!sim.alive[i] || sim.unitUid[i] !== unitUid || sim.role[i] !== BATTLEFIELD_ROLES.CIVILIAN
        || sim.factionIds[sim.factionIdx[i]] !== fid || sim.carryKind[i] !== CARRY_KINDS.GRAIN
        || sim.taskState[i] !== TASK.CIV_UNLOAD_HARVEST || sim.taskTimer[i] !== 0 || sim.taskTargetSiteId[i] !== siteId) return false;
    // Re-read the actual footprint. A capture, expansion or displacement can occur between the tick and the flush.
    const load = currentHarvest(sim, i) ?? (delivery.harvestId == null && delivery.food > 0
        ? { resource: RESOURCE_TYPES.FOOD, amount: delivery.food, money: delivery.money, factionId: fid } : null);
    if (!load || load.factionId !== fid || load.id !== delivery.harvestId) return false;
    const warehouse = receivingSite(state, siteId, fid, load);
    const shape = warehouse && footprintOf(state, warehouse.site);
    const dedicated = hasReceivingBays(warehouse?.site);
    if (!shape || (dedicated ? !readyAtReceivingBay(sim, state, warehouse.site, shape, i, load, delivery.bayKey)
        : delivery.bayKey || movementSpeedMetres(sim.vx[i], sim.vy[i]) > 0.1 || !workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i]))) {
        leaveReceivingLine(sim, i, load);
        sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
        return false;
    }
    const existing = warehouse.settlement.harvestReceipts;
    const receipts = existing?.factionId === fid ? { ...existing } : { factionId: fid };
    receipts[load.resource] = (receipts[load.resource] ?? 0) + load.amount;
    creditSettlementCargo(state, { ...warehouse, settlement: { ...warehouse.settlement, harvestReceipts: receipts } },
        { [load.resource]: load.amount });
    leaveReceivingLine(sim, i, load, true);
    sim.harvestLoads.delete(i);
    civicDecision(sim, i, { reason: 'harvest_credited', next: rest ? 'recover_fatigue' : 'seek_available_work',
        targetId: siteId, goalId: civicFoodDirective(sim, fid, warehouse.territory.id)?.id });
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.taskTargetSiteId[i] = null;
    sim.taskState[i] = TASK.IDLE;
    const home = rest && state.worldSites.byId[rest.id];
    if (home?.ownerFactionId === fid && home.status === 'operational' && !startResidentialVisit(sim, state, i, home, rest.seconds)) {
        [sim.goalX[i], sim.goalY[i]] = rest.point;
        sim.taskTimer[i] = rest.seconds;
        sim.taskState[i] = TASK.SOCIAL_GATHER;
    }
    sim.emitIntent?.(i, UNIT_INTENT_KINDS.HARVEST_FARM, 1.7);
    const stats = ensureFactionStats(sim, fid);
    stats.harvestsDelivered += 1;
    if (load.resource === RESOURCE_TYPES.GRAIN) stats.grainStored = (stats.grainStored || 0) + load.amount;
    sim.summaryRevision += 1;
    return load;
}
