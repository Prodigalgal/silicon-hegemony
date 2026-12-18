import { FREIGHT_RESOURCE_TYPES, RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { getAllowedConvoyModesForEra, getFactionEraIndex } from '../../eraCatalog.js';
import { getGarrisonMaterialNeed } from '../simulation/garrisonPosts.js';
import { MATERIALS, WORK_MATERIAL_UNITS } from '../society/workMaterialLedger.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { getSiteWorkCargo, unassignedConstructionBatches } from './constructionCommitments.js';
import { getSettlementCargoEndpoint } from './settlementCargo.js';
import { resolveWorkTerritory } from './workSupplyArea.js';
import { liveFreightArrivals } from './civicFreightForecast.js';
import { forecastSettlementFood } from './settlementSupplyForecast.js';
import { assessCivilianFoodRelief, observedCivilianFoodLeadSec } from './civilianFoodRelief.js';
import { indexOperationalProductionSites } from '../../industrialProducers.js';
import { civicConstructionPaused } from '../../civicPrerequisites.js';
import { civicProjectPaused } from '../autonomy/civicWorkPolicy.js';
import { AUTONOMY_GOAL_KINDS, isActiveAutonomyGoal, recordAutonomyAttempt } from '../autonomy/autonomyGoalPolicy.js';
import { dispatchSettlementSupplyOrder } from './settlementFreightDispatch.js';
import { foodDispatchAdvice, freightGoalCoverage } from './civilianFreightSchedule.js';
import { advanceGoalFreight, availableGoalCargoBudget, tryStartGoalFreight } from './goalFreightExecution.js';

export { dispatchSettlementSupplyOrder } from './settlementFreightDispatch.js';

const { FOOD, GRAIN } = RESOURCE_TYPES;

function tryGoalCargoDispatch(sim, state, goal, territoryId, requests, incoming, hasVehicle, planning) {
    const endpoint = getSettlementCargoEndpoint(state, territoryId);
    if (endpoint?.territory.owner !== goal.factionId) return false;
    const { settlement } = endpoint;
    const stock = settlement.storage;
    goal.dispatchIssue = planning.waitingForStorage.has(goal.id) ? 'waiting_warehouse_capacity' : null;
    if (goal.freightPlan) {
        const { resource } = goal.freightPlan;
        const required = requests.find(([type]) => type === resource)?.[1] ?? 0;
        const promised = incoming.get(`${settlement.id}:${resource}`) ?? 0;
        const shortage = Math.ceil(required - (stock[resource] ?? 0) - promised);
        if (advanceGoalFreight(sim, state, goal, territoryId, shortage, hasVehicle, planning)) return true;
    }
    for (const [resource, required] of requests) {
        const underway = incoming.get(`${settlement.id}:${resource}`) ?? 0;
        const deliveries = resource === FOOD ? planning.foodDeliveries?.get(settlement.id) ?? [] : [];
        const advice = resource === FOOD ? foodDispatchAdvice(settlement, planning.economy?.[settlement.id], deliveries, required) : null;
        if (underway > 0 && (!advice?.fast || goal.freightPlan)) continue;
        const unmet = advice ? advice.unmet : Math.ceil(required - (stock[resource] ?? 0));
        if (unmet < 1) continue;
        if (goal.freightPlan?.resource === resource) {
            goal.dispatchIssue ??= 'waiting_relay_cargo';
            continue;
        }
        const amount = Math.min(unmet, availableGoalCargoBudget(goal));
        if (amount < 1 || !hasVehicle) {
            goal.dispatchIssue ??= amount < 1 ? 'cargo_budget_exhausted' : 'waiting_vehicle';
            recordAutonomyAttempt(sim, goal, 'send_cargo', goal.dispatchIssue, resource);
            continue;
        }
        const result = dispatchSettlementSupplyOrder(sim, state, goal.factionId, {
            targetTerritory: territoryId, resource, amount, keepReserve: true, goalId: goal.id,
            ...(advice ? { foodForecast: { nextEtaSec: advice.forecast.nextEtaSec,
                inboundModes: new Set(deliveries.map(delivery => delivery.mode)) } } : {}),
        });
        if (!result.ok) {
            if (!advice?.fast && [AUTONOMY_GOAL_KINDS.RESTORE_SETTLEMENT, AUTONOMY_GOAL_KINDS.STOCKPILE_TARGET].includes(goal.kind)
                && tryStartGoalFreight(sim, state, goal, territoryId, resource, unmet, planning)) return true;
            const reason = result.reason ?? 'route_or_vehicle_unavailable';
            goal.dispatchIssue ??= reason;
            recordAutonomyAttempt(sim, goal, 'send_cargo', reason, resource);
            continue;
        }
        goal.cargoUsed += Object.values(result.convoy.shipment.cargo).reduce((total, value) => total + value, 0);
        goal.freightLastDispatchAtSec = sim.simTimeSec;
        recordAutonomyAttempt(sim, goal, 'send_cargo', 'dispatched', result.convoy.id);
        return true;
    }
    return false;
}

function tryGoalDispatch(sim, state, goal, incoming, hasVehicle, planning) {
    if ([AUTONOMY_GOAL_KINDS.HOLD_LINE, AUTONOMY_GOAL_KINDS.HOLD_REGION, AUTONOMY_GOAL_KINDS.PATROL_REGION].includes(goal.kind)) {
        const corps = sim.corpsById.get(goal.corpsId);
        const need = corps && getGarrisonMaterialNeed(sim, corps, goal.factionId);
        return Boolean(need) && tryGoalCargoDispatch(sim, state, goal, need.territoryId,
            Object.entries(need.cargo ?? { [MATERIALS]: need.amount }), incoming, hasVehicle, planning);
    }
    if (goal.kind === AUTONOMY_GOAL_KINDS.STOCKPILE_TARGET) {
        return tryGoalCargoDispatch(sim, state, goal, goal.territoryId, [[goal.resourceType, goal.stockTarget]], incoming, hasVehicle, planning);
    }
    const requests = [[FOOD, goal.foodTarget]];
    const site = state.worldSites?.byId?.[goal.siteId];
    if (site?.status === 'constructing' && site.ownerFactionId === goal.factionId) {
        const batches = unassignedConstructionBatches(sim, site, goal.factionId);
        if (Number.isFinite(batches)) {
            for (const [resource, units] of Object.entries(getSiteWorkCargo(site))) requests.push([resource, batches * units]);
        }
    }
    return tryGoalCargoDispatch(sim, state, goal, goal.territoryId, requests, incoming, hasVehicle, planning);
}

export function stepAutonomousSettlementSupply(sim, state) {
    if (sim.simTimeSec < 1 || sim.simTimeSec - (sim._lastSettlementSupplyAtSec ?? -2) < 1.5) return;
    sim._lastSettlementSupplyAtSec = sim.simTimeSec;

    const factions = Object.values(state.factions ?? {}).filter((faction) => !faction.isDefeated && !faction.eliminated);
    if (factions.length === 0) return;
    const index = (sim._settlementSupplyCursor ?? 0) % factions.length;
    sim._settlementSupplyCursor = index + 1;
    const factionId = factions[index].id;
    const allowed = getAllowedConvoyModesForEra(getFactionEraIndex(factions[index], 3));
    const hasVehicle = allowed.some((mode) => getFactionVehicleAvailability(sim, factionId, mode).available > 0);
    const goals = [...(sim.autonomyGoals?.values() ?? [])].filter(goal =>
        goal.factionId === factionId && isActiveAutonomyGoal(goal)
        && [AUTONOMY_GOAL_KINDS.RESTORE_SETTLEMENT, AUTONOMY_GOAL_KINDS.STOCKPILE_TARGET, AUTONOMY_GOAL_KINDS.HOLD_LINE,
            AUTONOMY_GOAL_KINDS.HOLD_REGION, AUTONOMY_GOAL_KINDS.PATROL_REGION].includes(goal.kind))
        .sort((a, b) => b.priority - a.priority
            || (a.freightLastDispatchAtSec ?? a.createdAtSec) - (b.freightLastDispatchAtSec ?? b.createdAtSec)
            || a.createdAtSec - b.createdAtSec || String(a.id).localeCompare(String(b.id)));
    if (!hasVehicle && !goals.length) return;

    const settlements = state.totalWarSandbox?.settlements;
    const ownIds = settlements?.byFactionId?.[factionId] ?? [];
    const incoming = new Map();
    const waitingForStorage = new Set();
    const foodDeliveries = new Map();
    const rationArrivals = new Map();
    for (const c of sim.convoys) {
        for (const { leg,site,etaSec } of liveFreightArrivals(state,c)) {
            if (site.ownerFactionId!==factionId) continue;
            if (leg.cargo[FOOD] > 0 || leg.cargo[GRAIN] > 0) {
                const arrivals = rationArrivals.get(leg.targetSettlementId) ?? [];
                arrivals.push({ cargo: leg.cargo, etaSec, mode: c.mode });
                rationArrivals.set(leg.targetSettlementId, arrivals);
            }
            for (const [resource, amount] of Object.entries(leg.cargo)) {
                const key = leg.targetSettlementId + ':' + resource;
                incoming.set(key, (incoming.get(key) ?? 0) + amount);
                if (c.shipmentCapacityWait && c.shipment.goalId) waitingForStorage.add(c.shipment.goalId);
                if (resource === FOOD) {
                    const deliveries = foodDeliveries.get(leg.targetSettlementId) ?? [];
                    deliveries.push({ amount, etaSec, mode: c.mode });
                    foodDeliveries.set(leg.targetSettlementId, deliveries);
                }
            }
        }
    }
    const restoreGoals = goals.filter(goal => [AUTONOMY_GOAL_KINDS.RESTORE_SETTLEMENT, AUTONOMY_GOAL_KINDS.STOCKPILE_TARGET].includes(goal.kind));
    let planningGoalId = null;
    if (restoreGoals.length) {
        sim._freightPlanningCursor ??= {};
        const next = (sim._freightPlanningCursor[factionId] ?? 0) % restoreGoals.length;
        planningGoalId = restoreGoals[next].id;
        sim._freightPlanningCursor[factionId] = (next + 1) % restoreGoals.length;
    }
    const economy = state.totalWarSandbox.economy?.bySettlementId ?? {};
    const productionSites = hasVehicle && state.pixelSandboxEnabled ? indexOperationalProductionSites(state) : null;
    const emergency = productionSites ? ownIds
        .map(id => settlements.byId[id])
        .filter(s => s && state.territories?.[s.territoryId]?.owner === factionId)
        .map(settlement => {
            const arrivals = rationArrivals.get(settlement.id) ?? [];
            return { settlement, arrivals, ...assessCivilianFoodRelief(state, settlement, economy[settlement.id], arrivals,
                productionSites.get(settlement.territoryId) ?? {},
                observedCivilianFoodLeadSec(sim.settlementShipmentHistory?.[factionId], settlement.territoryId)) };
        })
        .filter(row => row.emergency || row.prefund)
        .sort((a,b) => Number(b.emergency) - Number(a.emergency) || a.foodStock - b.foodStock || b.shortfall - a.shortfall
            || a.settlement.id.localeCompare(b.settlement.id)) : [];
    // A city currently without a cycle of rations gets a real freight attempt
    // before discretionary stockpile/construction loads. Process all prepared
    // food options before replacing one with grain a powered mill can use.
    for (const resource of [FOOD, GRAIN]) {
        for (const row of emergency) {
            const amount = resource === FOOD ? row.foodOrder : row.grainOrder;
            if (row.arrivals.length >= 2 || amount < 1 || (resource === GRAIN && !row.emergency)) continue;
            const next = resource === FOOD && row.arrivals.length === 0 ? emergency.find(candidate =>
                candidate !== row && candidate.emergency && candidate.foodOrder >= 2 && candidate.arrivals.length === 0) : null;
            const res = dispatchSettlementSupplyOrder(sim,state,factionId,{
                targetTerritory: row.settlement.territoryId, resource, amount, keepReserve: true,
                foodForecast: { nextEtaSec: Infinity, inboundModes: new Set(),
                    relief: resource === FOOD
                        ? (row.emergency ? 'civic_prepared_food_relief' : 'civic_food_lead_restock')
                        : 'civic_mill_grain_relief' },
                ...(next ? { civicFollowUp: { territoryId: next.settlement.territoryId,
                    amount: next.foodOrder, firstTarget: amount } } : {}),
            });
            if (res.ok) return;
        }
    }
    const planning = { searches: 1, goalId: planningGoalId, waitingForStorage, foodDeliveries, economy };
    for (const goal of goals) if (tryGoalDispatch(sim, state, goal, incoming, hasVehicle, planning)) return;
    if (!hasVehicle) return;
    const goalResources = freightGoalCoverage(restoreGoals, state.worldSites?.byId);
    const shortages = ownIds.map((id) => settlements.byId[id])
        .filter(Boolean)
        .map((s) => {
            const deliveries = foodDeliveries.get(s.id) ?? [];
            const forecast = forecastSettlementFood(s, economy[s.id], deliveries);
            return { settlement: s, ...forecast, deliveries };
        })
        .filter(({ settlement, shortage, deliveries }) =>
            shortage > 0 && deliveries.length < 2 && !goalResources.get(settlement.territoryId)?.has(FOOD)
            && !emergency.some(row => row.settlement.id === settlement.id))
        .sort((a, b) => a.depletionSec - b.depletionSec || b.shortage - a.shortage || a.settlement.id.localeCompare(b.settlement.id));
    for (const { settlement, shortage, nextEtaSec, deliveries } of shortages) {
        const successor=deliveries.length?null:shortages.find(other=>other.settlement.id!==settlement.id
            && other.shortage>=2 && other.deliveries.length===0);
        const res = dispatchSettlementSupplyOrder(sim, state, factionId, {
            targetTerritory: settlement.territoryId,
            foodOnly: true,
            keepReserve: true,
            amount: Math.ceil(shortage),
            ...(successor?{civicFollowUp:{territoryId:successor.settlement.territoryId,amount:successor.shortage,
                firstTarget:Math.ceil(shortage)}}:{}),
            foodForecast: { nextEtaSec, inboundModes: new Set(deliveries.map(delivery => delivery.mode)) },
        });
        if (res.ok) return;
    }

    const workDemand = new Map();
    const addWorkDemand = (territoryId, cargo, batches = 1) => {
        const row = workDemand.get(territoryId) ?? {};
        for (const [resource, amount] of Object.entries(cargo)) row[resource] = (row[resource] ?? 0) + amount * batches;
        workDemand.set(territoryId, row);
    };
    const scheduledSites = new Set();
    const requestSiteMaterials = (siteId, preferredTerritoryId, cargo) => {
        const site = state.worldSites?.byId?.[siteId];
        if (civicConstructionPaused(state, site) || civicProjectPaused(sim, site)) return;
        const territoryId = settlements?.byTerritoryId?.[preferredTerritoryId] ? preferredTerritoryId
            : resolveWorkTerritory(state, site, factionId);
        if (!territoryId) return;
        const batches = unassignedConstructionBatches(sim, site, factionId);
        if (!Number.isFinite(batches)) {
            addWorkDemand(territoryId, cargo);
        } else if (!scheduledSites.has(site.id)) {
            scheduledSites.add(site.id);
            addWorkDemand(territoryId, getSiteWorkCargo(site), batches);
        }
    };
    for (const order of sim.workMaterialOrdersByUnit.values()) {
        if (order.factionId !== factionId || order.stage !== 'waiting' || !order.targetTerritoryId) continue;
        requestSiteMaterials(order.targetSiteId, order.targetTerritoryId, order.cargo ?? { [MATERIALS]: order.amount });
    }
    for (const need of sim.onSiteMaterialNeeds.values()) {
        if (need.factionId !== factionId) continue;
        requestSiteMaterials(need.siteId, need.territoryId, need.cargo ?? { [MATERIALS]: need.amount });
    }
    for (const [siteId, task] of sim.deferredWorkSites ?? []) {
        if (task.factionId !== factionId) continue;
        const site = state.worldSites?.byId?.[siteId];
        if (site?.ownerFactionId !== factionId || site.status !== 'constructing') sim.deferredWorkSites.delete(siteId);
        else requestSiteMaterials(siteId, task.territoryId, getSiteWorkCargo(site));
    }
    for (const corps of sim.corpsById.values()) {
        if (isActiveAutonomyGoal(sim.autonomyGoals?.get(corps.autonomyGoalId))) continue;
        const need = getGarrisonMaterialNeed(sim, corps, factionId);
        if (need) addWorkDemand(need.territoryId, need.cargo ?? { [MATERIALS]: need.amount });
    }
    const needs = [...workDemand].flatMap(([territoryId, row]) => Object.entries(row).map(([resource, amount]) => ({ territoryId, resource, amount })));
    for (const { territoryId, resource, amount } of needs.sort((a, b) => b.amount - a.amount)) {
        if (goalResources.get(territoryId)?.has(resource)) continue;
        const endpoint = getSettlementCargoEndpoint(state, territoryId);
        if (!endpoint || endpoint.territory.owner !== factionId) continue;
        const unmet = amount - (endpoint.settlement.storage[resource] ?? 0) - (incoming.get(`${endpoint.settlement.id}:${resource}`) ?? 0);
        if (unmet < 1) continue;
        const res = dispatchSettlementSupplyOrder(sim, state, factionId, {
            targetTerritory: territoryId,
            resource,
            amount: Math.ceil(unmet),
            keepReserve: true,
        });
        if (res.ok) return;
    }

    const industrialNeeds = ownIds.flatMap((id) => {
        const summary = economy[id];
        if (!summary) return [];
        return FREIGHT_RESOURCE_TYPES.flatMap((resource) => {
            const required = summary.productionLines?.demand?.[resource] ?? 0;
            const short = summary.productionLines?.bottlenecksByResource?.[resource];
            if (required <= 0 || !short || incoming.has(`${id}:${resource}`) || goalResources.get(summary.territoryId)?.has(resource)
                || (resource === GRAIN && emergency.some(row => row.settlement.id === id))) return [];
            return [{ territoryId: summary.territoryId, resource, priority: required * short.maxSeverity, amount: Math.ceil(required * 4) }];
        });
    }).sort((a, b) => b.priority - a.priority);
    for (const need of industrialNeeds.slice(0, 6)) {
        const res = dispatchSettlementSupplyOrder(sim, state, factionId, {
            targetTerritory: need.territoryId, resource: need.resource, amount: need.amount, keepReserve: true,
        });
        if (res.ok) return;
    }
}
