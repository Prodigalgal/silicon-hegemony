import { civicDecision } from './civicDecisions.js';
import { civicWorkDirective } from '../autonomy/civicWorkPolicy.js';
import { DEFAULT_WORK_CARGO, getSiteWorkCargo, MATERIALS, requiresWorkMaterials, unassignedConstructionBatches } from '../logistics/constructionCommitments.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import {
    canStoreShipmentCargo,
    creditSettlementCargo,
    getOperationalSettlementWarehouse,
    getSettlementCargoEndpoint,
    settleMaterialReservation as settleWorkerReservation,
    spendSettlementCargo,
} from '../logistics/settlementCargo.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { endWorkerTransfer, readyToReturnMaterials } from './workerStockTransfer.js';
import { siteNeedsWorkForFaction } from './societySiteJobs.js';
import { constructionDropPose } from './constructionDelivery.js';

export { getSiteWorkCargo, MATERIALS, requiresWorkMaterials, unassignedConstructionBatches, WORK_MATERIAL_UNITS } from '../logistics/constructionCommitments.js';
export const WAREHOUSE_RETRY_SEC = 1.8;
const ON_SITE_MATERIAL_NEED_TIMEOUT_SEC = 6;
export { WORK_WAREHOUSE_KINDS, WORK_HAUL_RADIUS_METRES } from '../logistics/workSupplyArea.js';
export { findWorkWarehouse } from './workerMaterialRoutes.js';

export function findLocalWorkStock(state, site, factionId) {
    const regionId = site.regionId ?? querySovereigntyAtPlane(state, site.planeX, site.planeY).regionId;
    const endpoint = getSettlementCargoEndpoint(state, regionId);
    return endpoint?.territory.owner === factionId ? endpoint : null;
}

export function workProjectStamp(site) {
    return site?.builtAtMs == null ? null : [site.builtAtMs, site.kind, site.modelExpansion ?? 0, site.ownerFactionId].join('|');
}

export function startWorkerMaterialOrder(sim, unitIndex, factionId, target, warehouse = null) {
    const cargo = getSiteWorkCargo(target);
    const order = {
        id: sim.nextWorkMaterialOrderId++,
        unitIndex,
        unitUid: sim.unitUid[unitIndex],
        factionId,
        targetSiteId: target.id,
        projectStamp: workProjectStamp(target),
        targetTerritoryId: target.regionId ?? null,
        warehouseId: warehouse?.site.id ?? null,
        settlementId: warehouse?.settlement.id ?? null,
        territoryId: warehouse?.territory.id ?? null,
        amount: Object.values(cargo).reduce((sum, amount) => sum + amount, 0),
        ...(cargo !== DEFAULT_WORK_CARGO ? { cargo } : {}),
        createdAtSec: sim.simTimeSec,
        stage: warehouse ? 'reserving' : 'waiting',
        retryAtSec: sim.simTimeSec + WAREHOUSE_RETRY_SEC,
    };
    sim.workMaterialOrdersByUnit.set(unitIndex, order);
    sim.summaryRevision += 1;
    return order;
}

function findOrderByMutation(sim, { unitIndex, orderId }) {
    const order = sim.workMaterialOrdersByUnit.get(unitIndex);
    return order?.id === orderId ? order : null;
}

export function reserveWorkerMaterialOrder(sim, state, mutation) {
    const order = findOrderByMutation(sim, mutation);
    if (!order || order.stage !== 'reserving') return;
    const { unitIndex, unitUid, factionId, warehouseId, settlementId, territoryId } = order;
    const target = state.worldSites?.byId?.[order.targetSiteId];
    if ((target && !siteNeedsWorkForFaction(target, factionId, sim))
        || (order.projectStamp != null && order.projectStamp !== workProjectStamp(target))) {
        sim.workMaterialOrdersByUnit.delete(unitIndex);
        sim.summaryRevision++;
        return;
    }
    if (!sim.alive[unitIndex] || sim.unitUid[unitIndex] !== unitUid || sim.taskTargetSiteId[unitIndex] !== order.targetSiteId
        || sim.factionIds[sim.factionIdx[unitIndex]] !== factionId) {
        sim.workMaterialOrdersByUnit.delete(unitIndex);
        return;
    }
    const warehouse = getOperationalSettlementWarehouse(state, warehouseId, factionId, { territoryId, settlementId });
    const key = order.id + ':' + unitUid;
    const reserved = spendSettlementCargo(state, warehouse, order.cargo ?? { [MATERIALS]: order.amount }, key);
    order.stage = reserved ? 'reserved' : 'waiting';
    if (reserved) {
        order.reservationKey = key;
        civicDecision(sim, unitIndex, { reason: 'work_batch_reserved', next: 'pick_up_at_warehouse',
            targetId: warehouseId, goalId: civicWorkDirective(sim, target)?.id });
    }
    sim.summaryRevision += 1;
}

export { settleWorkerReservation };

export function closeWorkerMaterialOrder(sim, state, mutation) {
    const order = findOrderByMutation(sim, mutation);
    if (!order || order.stage !== 'releasing') return;
    if (mutation.returnSiteId) {
        const endpoint = getOperationalSettlementWarehouse(state, mutation.returnSiteId, order.factionId);
        const cargo = order.cargo ?? { [MATERIALS]: order.amount };
        const i = order.unitIndex;
        const ready = readyToReturnMaterials(sim, state, order, endpoint?.site) && canStoreShipmentCargo(endpoint, cargo);
        endWorkerTransfer(sim, order, ready);
        if (!ready) {
            order.stage = 'returning';
            order.returnSiteId = null;
            order.retryAtSec = sim.simTimeSec;
            sim.summaryRevision++;
            return;
        }
        creditSettlementCargo(state, endpoint, cargo);
        sim.carryKind[i] = CARRY_KINDS.NONE;
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
    } else settleWorkerReservation(state, order, true);
    sim.workMaterialOrdersByUnit.delete(order.unitIndex);
    sim.summaryRevision += 1;
}

export function releaseWorkerMaterialOrder(order, returnSiteId = null) {
    if (order.stage !== 'reserved' && order.stage !== 'returning' && order.stage !== 'loaded') return null;
    order.stage = 'releasing';
    return { type: 'worker_material_return', unitIndex: order.unitIndex, orderId: order.id, returnSiteId };
}

export function sweepAbandonedWorkMaterials(sim, state, applyMutation) {
    for (const [index, order] of sim.workMaterialOrdersByUnit) {
        const liveWorker = sim.alive[index] && sim.unitUid[index] === order.unitUid
            && sim.role[index] === BATTLEFIELD_ROLES.WORKER && sim.factionIds[sim.factionIdx[index]] === order.factionId;
        if (liveWorker || order.stage === 'releasing' || order.stage === 'committing') continue;
        endWorkerTransfer(sim, order);
        if (order.stage === 'reserved') {
            applyMutation(releaseWorkerMaterialOrder(order));
        } else {
            sim.workMaterialOrdersByUnit.delete(index);
        }
    }
    for (const [siteId, need] of sim.onSiteMaterialNeeds) {
        const workSite = state.worldSites?.byId?.[siteId];
        if (sim.simTimeSec - need.updatedAtSec >= ON_SITE_MATERIAL_NEED_TIMEOUT_SEC
            || !isOnSiteWorker(sim, need) || !siteNeedsWorkForFaction(workSite, need.factionId, sim)) {
            sim.onSiteMaterialNeeds.delete(siteId);
        }
    }
}

function isOnSiteWorker(sim, { unitIndex, unitUid, factionId, siteId }) {
    return sim.alive[unitIndex] && sim.unitUid[unitIndex] === unitUid
        && sim.factionIds[sim.factionIdx[unitIndex]] === factionId && sim.taskTargetSiteId[unitIndex] === siteId;
}

export function getWorkerMaterialsForProgress(sim, state, mutation, workSite) {
    if (!siteNeedsWorkForFaction(workSite, mutation.factionId, sim)) return null;
    if (!requiresWorkMaterials(workSite)) return { prepaid: true };
    if (mutation.orderId != null) {
        const order = findOrderByMutation(sim, mutation);
        if (order?.stage === 'committing' && order.targetSiteId === workSite.id && order.factionId === mutation.factionId
            && (order.projectStamp == null || order.projectStamp === workProjectStamp(workSite))) {
            const cargo = order.cargo ?? { [MATERIALS]: order.amount };
            const required = getSiteWorkCargo(workSite);
            if (Object.keys(cargo).length === Object.keys(required).length
                && Object.entries(required).every(([kind, amount]) => cargo[kind] === amount)) return { order };
        }
        return null;
    }
    if (unassignedConstructionBatches(sim, workSite, mutation.factionId) === 0) {
        sim.onSiteMaterialNeeds.delete(workSite.id);
        return null;
    }
    const endpoint = findLocalWorkStock(state, workSite, mutation.factionId);
    const cargo = getSiteWorkCargo(workSite);
    if (spendSettlementCargo(state, endpoint, cargo)) {
        sim.onSiteMaterialNeeds.delete(workSite.id);
        return { endpoint, cargo };
    }
    if (endpoint && isOnSiteWorker(sim, mutation)) {
        const previous = sim.onSiteMaterialNeeds.get(workSite.id);
        sim.onSiteMaterialNeeds.set(workSite.id, {
            siteId: workSite.id,
            factionId: mutation.factionId,
            unitIndex: mutation.unitIndex,
            unitUid: mutation.unitUid,
            territoryId: endpoint.territory.id,
            amount: Object.values(cargo).reduce((sum, amount) => sum + amount, 0),
            ...(cargo !== DEFAULT_WORK_CARGO ? { cargo } : {}),
            createdAtSec: previous?.factionId === mutation.factionId ? previous.createdAtSec : sim.simTimeSec,
            updatedAtSec: sim.simTimeSec,
        });
    }
    return null;
}

export function finishWorkerMaterialProgress(sim, materials, completed) {
    const { order } = materials;
    if (!order) return;
    if (completed) sim.workMaterialOrdersByUnit.delete(order.unitIndex);
    else order.stage = 'returning';
}

export function describeWorkMaterialOrder(order, sim) {
    const transfer = order.transfer;
    const drop = order.siteDrop;
    const unpack = drop && constructionDropPose(drop);
    const bay = transfer?.bayKey ? sim?.receivingBays?.get(transfer.bayKey) : null;
    const approach = transfer?.approach;
    return {
        id: order.id,
        unitUid: order.unitUid,
        siteId: order.targetSiteId,
        ...(order.redirectedFromSiteId && { previousSiteId: order.redirectedFromSiteId, reroutes: order.reroutes }),
        territoryId: order.targetTerritoryId,
        warehouseId: order.returnSiteId ?? order.warehouseId,
        amount: order.amount,
        ...(order.cargo ? { cargo: order.cargo } : {}),
        status: order.stage,
        ...(drop && { direction: 'site', phase: !drop.elapsed ? 'turning' : !unpack.unpack ? 'placing'
            : unpack.open < 1 ? 'unpacking' : 'releasing', dropX: drop.x, dropY: drop.y }),
        ...(transfer && { direction: transfer.direction, bayNumber: approach ? approach.index + 1 : null,
            ahead: approach?.ahead ?? 0, phase: bay?.phase ?? (transfer.elapsed > 0
                ? (transfer.direction === 'pickup' ? 'lifting' : 'placing')
                : (approach?.waiting ? 'waiting' : 'approaching')) }),
    };
}

export function summarizeWorkMaterialOrders(sim) {
    const byFactionId = {};
    for (const order of sim.workMaterialOrdersByUnit.values()) {
        const summary = byFactionId[order.factionId] ??= { countsByStatus: {}, orders: [], onSiteNeeds: [] };
        summary.countsByStatus[order.stage] = (summary.countsByStatus[order.stage] ?? 0) + 1;
        if (summary.orders.length < 24) summary.orders.push(describeWorkMaterialOrder(order, sim));
    }
    for (const need of sim.onSiteMaterialNeeds.values()) {
        const summary = byFactionId[need.factionId] ??= { countsByStatus: {}, orders: [], onSiteNeeds: [] };
        if (summary.onSiteNeeds.length < 24) {
            const { siteId, unitUid, territoryId, amount, cargo } = need;
            summary.onSiteNeeds.push({ siteId, unitUid, territoryId, amount, ...(cargo ? { cargo } : {}) });
        }
    }
    return byFactionId;
}
