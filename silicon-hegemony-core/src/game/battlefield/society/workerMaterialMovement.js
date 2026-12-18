import { CARRY_KINDS, SOCIETY_TASK_STATES } from '../battlefieldCatalog.js';
import { getOperationalSettlementWarehouse, canStoreShipmentCargo } from '../logistics/settlementCargo.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { queueOrApplyMutation } from './societyMutations.js';
import { endWorkerTransfer, stepWorkerTransfer } from './workerStockTransfer.js';
import { siteNeedsWorkForFaction } from './societySiteJobs.js';
import { civicProjectPaused, civicWorkDirective, compareCivicGoals, isCivicWorksite } from '../autonomy/civicWorkPolicy.js';
import { civicDecision, currentCivicDecision } from './civicDecisions.js';
import { deferUnloadedCivicTarget, observeCivicTravel } from './civicTaskProgress.js';
import { actionInterrupted, hesitationLeft } from '../unitComposure.js';
import { getSiteWorkCargo } from '../logistics/constructionCommitments.js';
import { resolveWorkTerritory, workDistanceMetres, workRouteMetres } from '../logistics/workSupplyArea.js';
import { findWorkWarehouse, MATERIALS, releaseWorkerMaterialOrder, startWorkerMaterialOrder,
    unassignedConstructionBatches, WAREHOUSE_RETRY_SEC, workProjectStamp } from './workMaterialLedger.js';

export function stepWorkerMaterialPickup(frame, unit, target, radius) {
    const { sim, state, deferStateWrites, computeWorkPointForTarget } = frame;
    const { i, fid, ux, uy } = unit;
    let order = sim.workMaterialOrdersByUnit.get(i);
    if (!order || (order.stage === 'waiting' && sim.simTimeSec >= order.retryAtSec)) {
        // Reservations made earlier in this tick count even before deferred stock writes.
        if (unassignedConstructionBatches(sim, target, fid) === 0) {
            if (order) sim.workMaterialOrdersByUnit.delete(i);
            sim.taskTargetSiteId[i] = null;
            sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            sim._societyPathByUnit.delete(i);
            return;
        }
        const warehouse = findWorkWarehouse(state, fid, unit.operationalSites, { i, x: ux, y: uy }, target, { frame, radius });
        const regionId = target.regionId ?? querySovereigntyAtPlane(state, target.planeX, target.planeY).regionId;
        if (order && !warehouse) {
            order.retryAtSec = sim.simTimeSec + WAREHOUSE_RETRY_SEC;
        } else {
            order = startWorkerMaterialOrder(sim, i, fid, { ...target, regionId }, warehouse);
        }
        if (warehouse) {
            queueOrApplyMutation(sim, state, {
                type: 'worker_material_reserve', unitIndex: i, orderId: order.id,
            }, deferStateWrites);
        }
    }
    if (order.stage !== 'reserved') {
        if (order.stage === 'waiting') civicDecision(sim, i, { reason: 'waiting_construction_materials',
            next: 'check_local_stores', targetId: target.id, goalId: civicWorkDirective(sim, target)?.id });
        sim.vx[i] *= 0.6;
        sim.vy[i] *= 0.6;
        return;
    }
    const warehouse = getOperationalSettlementWarehouse(state, order.warehouseId, fid, {
        territoryId: order.territoryId, settlementId: order.settlementId,
    });
    const path = sim._societyPathByUnit.get(i);
    const unreachable = path?.unreachable && (path.terrainRevision ?? 0) === (state.campaignMap?.sandboxTerrainRevision ?? 0);
    const status = warehouse && !unreachable
        ? stepWorkerTransfer(frame, unit, warehouse.site, order, radius) : 'reroute';
    if (status === 'reroute') {
        endWorkerTransfer(sim, order);
        sim._societyPathByUnit.delete(i);
        queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(order), deferStateWrites);
        return;
    }
    if (status !== 'completed') {
        if (isCivicWorksite(target) && sim.carryKind[i] === CARRY_KINDS.NONE) {
            const transfer = order.transfer;
            const bay = sim.receivingBays?.get(transfer?.bayKey);
            const progress = Math.max(transfer?.elapsed ?? 0, bay?.elapsed ?? 0);
            const waiting = status === 'waiting' || transfer?.approach?.waiting === true || actionInterrupted(sim, i);
            if (observeCivicTravel(sim, i, 'pickup:' + order.id, { waiting, phaseProgress: progress }) === 'defer'
                && deferUnloadedCivicTarget(frame, i, target.id)) {
                endWorkerTransfer(sim, order);
                queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(order), deferStateWrites);
            }
        }
        return;
    }
    endWorkerTransfer(sim, order, true);
    if (order.reservationKey) {
        const { reservationKey, settlementId, territoryId, factionId } = order;
        queueOrApplyMutation(sim, state, { type: 'worker_material_picked_up', reservationKey, settlementId, territoryId, factionId },
            deferStateWrites);
    }
    order.stage = 'loaded';
    civicDecision(sim, i, { reason: 'materials_picked_up', next: 'deliver_work_batch',
        targetId: target.id, previousTargetId: order.warehouseId, goalId: civicWorkDirective(sim, target)?.id });
    sim.carryKind[i] = CARRY_KINDS.MATERIALS;
    const [workX, workY] = computeWorkPointForTarget(target, i, radius);
    sim.goalX[i] = workX;
    sim.goalY[i] = workY;
    sim._societyPathByUnit.delete(i);
    sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE;
    sim.summaryRevision += 1;
}

const ALTERNATE_LIMIT_METRES = 62;
const MAX_BOX_REDIRECTS = 2;

function matchWorkLoad(site, cargo) {
    const recipe = Object.entries(getSiteWorkCargo(site));
    return recipe.length === Object.keys(cargo).length && recipe.every(([kind, n]) => cargo[kind] === n);
}

export function redirectLoadedWorkBatch(frame, unit, order, radius, reason) {
    if (order.stage !== 'loaded' || (order.reroutes ?? 0) >= MAX_BOX_REDIRECTS
        || simLoadNotPresent(frame.sim, unit.i, order)) return false;
    const { sim, state } = frame;
    const { i, fid, ux, uy, ownJobs = [] } = unit;
    const cargo = order.cargo ?? { [MATERIALS]: order.amount };
    let best = null;
    const area = order.territoryId ?? order.targetTerritoryId;
    for (const { site, mode } of ownJobs) {
        if (mode !== 'build' || !isCivicWorksite(site) || site.id === order.targetSiteId || site.ownerFactionId !== fid
            || civicProjectPaused(sim, site) || site.status !== 'constructing' || !matchWorkLoad(site, cargo)
            || workDistanceMetres(site, ux, uy) > ALTERNATE_LIMIT_METRES
            || unassignedConstructionBatches(sim, site, fid) <= 0
            || (area && resolveWorkTerritory(state, site, fid) !== area)) continue;
        const metres = workRouteMetres(state.campaignMap, site, ux, uy);
        if (!Number.isFinite(metres) || metres > ALTERNATE_LIMIT_METRES * 1.45) continue;
        const goal = civicWorkDirective(sim, site);
        const rank = compareCivicGoals(goal, best?.goal);
        if (!best || rank < 0 || (rank === 0 && (metres < best.metres || (metres === best.metres && site.id < best.site.id)))) {
            best = { site, goal, metres };
        }
    }
    if (!best) return false;
    const oldId = order.targetSiteId;
    endWorkerTransfer(sim, order);
    delete order.siteDrop;
    order.redirectedFromSiteId = oldId;
    order.reroutes = (order.reroutes ?? 0) + 1;
    order.targetSiteId = best.site.id;
    order.targetTerritoryId = best.site.regionId;
    order.projectStamp = workProjectStamp(best.site);
    sim.taskTargetSiteId[i] = best.site.id;
    sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE;
    [sim.goalX[i], sim.goalY[i]] = frame.computeWorkPointForTarget(best.site, i, radius);
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
    if (frame.jobAssignCount) {
        const counts = frame.jobAssignCount;
        counts.set(oldId, Math.max(0, (counts.get(oldId) ?? 0) - 1));
        counts.set(best.site.id, (counts.get(best.site.id) ?? 0) + 1);
    }
    civicDecision(sim, i, { reason, next: 'deliver_existing_batch', previousTargetId: oldId, targetId: best.site.id,
        goalId: best.goal?.id, travelMetres: best.metres });
    return true;
}

function simLoadNotPresent(sim, index, order) {
    return sim.unitUid[index] !== order.unitUid || sim.carryKind[index] !== CARRY_KINDS.MATERIALS;
}

export function stepInterruptedWorkerMaterials(frame, unit, target, radius) {
    const { sim, state, deferStateWrites } = frame;
    const { i, fid, ux, uy } = unit;
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (!order) return false;
    if (order.stage === 'releasing' || order.stage === 'committing') return true;
    const actual = target ?? state.worldSites?.byId?.[order.targetSiteId];
    const validTarget = target?.id === order.targetSiteId && siteNeedsWorkForFaction(target, fid, sim)
        && (order.projectStamp == null || order.projectStamp === workProjectStamp(target));
    const path = sim._societyPathByUnit.get(i);
    const blocked = path?.unreachable && (path.terrainRevision ?? 0) === (state.campaignMap?.sandboxTerrainRevision ?? 0);
    const decision = currentCivicDecision(sim, i);
    const faceClosed = order.stage === 'loaded' && decision?.reason === 'waiting_work_face'
        && decision.targetId === order.targetSiteId && sim.simTimeSec - decision.atSec >= 6;
    // Navigation can keep returning a nominal path while the loaded worker
    // oscillates against an obstruction. Clear the worker's own stand and retry
    // first. Never cancel a real handoff, clear the crate or refund it here.
    let stuckLoaded = false;
    if (validTarget && isCivicWorksite(actual) && order.stage === 'loaded'
        && !simLoadNotPresent(sim, i, order) && sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE) {
        const travel = observeCivicTravel(sim, i, 'loaded:' + order.id + ':' + order.targetSiteId, {
            waiting: !!order.siteDrop || hesitationLeft(sim,i) > 0 || decision?.reason === 'waiting_work_face' && decision.targetId === order.targetSiteId,
        });
        if (travel === 'replan') sim.civicWorkStands?.delete(i);
        stuckLoaded = travel === 'defer';
    }
    const reason = civicProjectPaused(sim, actual) ? 'civic_order_withdrawn' : stuckLoaded ? 'loaded_work_approach_stalled' : blocked ? 'work_route_cut'
        : faceClosed ? 'work_face_unavailable' : 'worksite_changed';
    if (validTarget && order.stage !== 'returning' && !(order.stage === 'loaded' && (blocked || faceClosed || stuckLoaded))) return false;

    if (order.stage === 'reserved') {
        endWorkerTransfer(sim, order);
        queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(order), deferStateWrites);
        return true;
    }
    if (order.stage === 'reserving' || order.stage === 'waiting') {
        sim.workMaterialOrdersByUnit.delete(i);
        return false;
    }
    if (order.stage === 'loaded') {
        if (redirectLoadedWorkBatch(frame, unit, order, radius, reason)) return true;
        order.stage = 'returning';
        order.interruptionReason = reason;
        order.redirectedFromSiteId ??= order.targetSiteId;
        order.retryAtSec = sim.simTimeSec;
        sim._societyPathByUnit.delete(i);
        civicDecision(sim, i, { reason, next: 'find_return_store', previousTargetId: order.targetSiteId });
        sim.summaryRevision += 1;
    }
    if (order.siteDrop) delete order.siteDrop;
    let warehouse = getOperationalSettlementWarehouse(state, order.returnSiteId, fid);
    const cargo = order.cargo ?? { [MATERIALS]: order.amount };
    sim.carryKind[i] = CARRY_KINDS.MATERIALS;
    sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE;
    if (!warehouse || blocked || !canStoreShipmentCargo(warehouse, cargo)) {
        endWorkerTransfer(sim, order);
        if (sim.simTimeSec < order.retryAtSec) return true;
        warehouse = findWorkWarehouse(state, fid, unit.operationalSites, { i, x: ux, y: uy },
            { planeX: ux, planeY: uy }, { returnCargo: true, avoidId: blocked ? order.returnSiteId : null, cargo, frame, radius });
        order.returnSiteId = warehouse?.site.id ?? null;
        if (warehouse) civicDecision(sim, i, { reason: order.interruptionReason ?? 'returning_same_batch', next: 'walk_to_return_store',
            targetId: warehouse.site.id, previousTargetId: order.redirectedFromSiteId ?? order.targetSiteId });
        else civicDecision(sim, i, { reason: 'waiting_reachable_storage', next: 'hold_cargo_and_retry',
            previousTargetId: order.redirectedFromSiteId ?? order.targetSiteId });
        order.retryAtSec = sim.simTimeSec + WAREHOUSE_RETRY_SEC;
        sim._societyPathByUnit.delete(i);
    }
    const status = warehouse && stepWorkerTransfer(frame, unit, warehouse.site, order, radius);
    if (status === 'completed') {
        queueOrApplyMutation(sim, state, releaseWorkerMaterialOrder(order, warehouse.site.id), deferStateWrites);
    } else if (status === 'reroute') {
        endWorkerTransfer(sim, order);
        order.returnSiteId = null;
    }
    return true;
}
