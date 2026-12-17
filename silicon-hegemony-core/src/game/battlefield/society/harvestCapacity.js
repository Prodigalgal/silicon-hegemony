import { RESOURCE_TYPES as R, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { getOperationalSettlementWarehouse } from '../logistics/settlementCargo.js';
import { canWalkToWorkSite, workDistanceMetres } from '../logistics/workSupplyArea.js';
import { HARVEST_STORAGE_KINDS } from './societySiteApproach.js';
import { SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { FIELD_ROW_YIELD } from './cropCycle.js';
import { harvestAmount } from './harvestLoads.js';
import { civicFoodDirective } from '../autonomy/civicWorkPolicy.js';

// Rebuilt on demand for the current society step. Doors of the same settlement
// share space. No stock changes hands when a row is assigned.
export function grainIntake(frame, unit) {
    const { state, sim } = frame;
    const { fMeta, fid, operationalSites } = unit;
    if (!state.pixelSandboxEnabled || !state.totalWarSandbox?.settlements || !fMeta) return null;
    if (fMeta.intakeStep === sim.stepCount && fMeta.intake) return fMeta.intake;
    const intake = new Map();
    fMeta.intake = intake;
    fMeta.intakeStep = sim.stepCount;
    for (const site of operationalSites) {
        if (!HARVEST_STORAGE_KINDS.includes(site.kind)) continue;
        const depot = getOperationalSettlementWarehouse(state, site.id, fid);
        if (!depot) continue;
        const { settlement, territory } = depot;
        let town = intake.get(territory.id);
        if (!town) {
            const cap = resolveUnreservedStorageCap(R.GRAIN, settlement, territory);
            const foodCap = resolveUnreservedStorageCap(R.FOOD, settlement, territory);
            // Leave a buffer for unexpected arrivals once rations are abundant.
            const full = (settlement.storage.food ?? 0) >= foodCap * 0.8;
            town = { regionId: territory.id, stores: [], space: cap * (full ? 0.85 : 1) - (settlement.storage.grain ?? 0) };
            const goal = civicFoodDirective(sim, fid, territory.id);
            if (goal) {
                town.priority = goal.priority;
                const stockedGrain = settlement.storage.grain ?? 0;
                town.grainShortage = goal.resourceType === R.GRAIN
                    ? Math.max(0, goal.stockTarget - stockedGrain)
                    : Math.max(0, (goal.stockTarget ?? goal.foodTarget) - (settlement.storage.food ?? 0) - stockedGrain * 0.8);
            }
            intake.set(town.regionId, town);
        }
        town.stores.push(site);
    }
    for (const [id, amount] of incomingGrain(sim, frame.sitesById, fid)) {
        const town = intake.get(id);
        if (town) reserveGrainIntake(town, amount);
    }
    return intake;
}

// Planners and harvesters use the same destination ledger. Only a physical
// handoff turns an expected delivery into spendable stock.
export function incomingGrain(sim, sitesById, fid, exceptUnit = null) {
    const incoming = new Map();
    const expect = (id, amount) => {
        if (id && amount > 0) incoming.set(id, (incoming.get(id) ?? 0) + amount);
    };
    for (const [i, load] of sim?.harvestLoads ?? []) {
        if (i === exceptUnit || load.factionId !== fid || load.resource !== R.GRAIN || sim.unitUid[i] !== load.uid || !sim.alive[i]) continue;
        const target = sitesById?.[sim.taskTargetSiteId[i]];
        const enRoute = target?.ownerFactionId === fid && target.status === 'operational' && !target.decommission
            && HARVEST_STORAGE_KINDS.includes(target.kind);
        if (enRoute) expect(target.regionId, load.amount);
        else if (!load.waitingIntake) expect(load.intakeRegion ?? load.regionId, load.amount);
    }
    for (const [id, plot] of sim?.cropRows ?? []) {
        if (plot.fid !== fid) continue;
        for (const row of plot.rows) {
            const i = row.worker;
            if (i < 0 || i === exceptUnit || sim.harvestLoads?.get(i)?.uid === row.uid || !sim.alive[i] || sim.unitUid[i] !== row.uid || sim.taskTargetSiteId[i] !== id
                || (sim.taskState[i] !== TASK.CIV_FARMING && sim.taskState[i] !== TASK.CIV_LIFT_HARVEST)) continue;
            expect(row.intakeRegion ?? sitesById?.[id]?.regionId, row.expectedYield ?? row.yield);
        }
    }
    for (const trip of sim?.convoys ?? []) {
        if (!trip.shipment || trip.shipment.constructionSiteId || trip.shipmentRecovery || trip.payloadDelivered || trip.status === 'crashing') continue;
        if ((trip.shipment.targetFactionId ?? trip.factionId) !== fid) continue;
        expect(trip.shipment.targetTerritory, trip.shipment.cargo?.grain);
    }
    return incoming;
}

export function hasRoomForFieldRow(frame, unit) {
    const intake = grainIntake(frame, unit);
    if (!intake) return true;
    const minimum = harvestAmount({ yield: FIELD_ROW_YIELD }, unit.spec);
    for (const town of intake.values()) if (town.space >= minimum) return true;
    return false;
}

export function reserveGrainIntake(town, amount) {
    town.space -= amount;
    if (town.grainShortage > 0) town.grainShortage = Math.max(0, town.grainShortage - amount * 0.8);
}

export function chooseGrainIntake(state, intake, farm, amount) {
    let nearest, bestCost = Infinity;
    for (const town of intake.values()) {
        if (town.space < amount) continue;
        // Nearby relief can justify a detour. A shortage never makes an unreachable store eligible.
        const priority = Math.min(70, (town.grainShortage ?? 0) * (town.priority ?? 0));
        for (const site of town.stores) {
            const cost = workDistanceMetres(farm, site.planeX, site.planeY) - priority;
            if (cost >= bestCost || !canWalkToWorkSite(state.campaignMap, farm, site.planeX, site.planeY)) continue;
            nearest = town;
            bestCost = cost;
        }
    }
    return nearest;
}
