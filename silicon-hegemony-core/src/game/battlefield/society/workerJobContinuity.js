import { CARRY_KINDS } from '../battlefieldCatalog.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { getSiteWorkCargo } from '../logistics/constructionCommitments.js';
import { workRouteMetres } from '../logistics/workSupplyArea.js';
import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { workerHaulEstimate } from './workerMaterialRoutes.js';
import { pickBestWorkJobForWorker, siteNeedsWorkForFaction } from './societySiteJobs.js';

const WAIT_BEFORE_REASSIGN_SEC = 6;
const REASSIGN_INTERVAL_SEC = 2.5;
const TEMPORARY_TASK_RADIUS_METRES = 45;

export function suspendedWorkerSite(sim, state, unit, fid) {
    const task = sim.suspendedWorkerJobs.get(unit);
    if (!task) return null;
    const site = state.worldSites?.byId?.[task.siteId];
    if (task.uid === sim.unitUid[unit] && task.factionId === fid && siteNeedsWorkForFaction(site, fid, sim)
        && site?.ownerFactionId === fid) return site;
    sim.suspendedWorkerJobs.delete(unit);
    return null;
}

export function tryWorkerMaterialReassignment(frame, unit, targetSite) {
    const { sim, state, jobAssignCount } = frame;
    const { i, fid, ux, uy, ownJobs, counts } = unit;
    if (!targetSite || ownJobs.length < 2 || sim.carryKind[i] !== CARRY_KINDS.NONE) return null;
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (order?.stage !== 'waiting' || order.targetSiteId !== targetSite.id || order.unitUid !== sim.unitUid[i]
        || sim.simTimeSec - order.createdAtSec < WAIT_BEFORE_REASSIGN_SEC
        || sim.simTimeSec < (order.reassignAtSec ?? 0)) return null;
    const original = sim.suspendedWorkerJobs.get(i);
    if (original?.uid === sim.unitUid[i]) return null;
    order.reassignAtSec = sim.simTimeSec + REASSIGN_INTERVAL_SEC + (sim.unitUid[i] % 8) * 0.08;
    const endpoint = getSettlementCargoEndpoint(state, order.targetTerritoryId);
    if (!endpoint || endpoint.territory.owner !== fid) return null;
    const blockedJob = ownJobs.find(job => job.site.id === targetSite.id);
    if (canWorkOnConstruction(targetSite) && Number.isFinite(workRouteMetres(state.campaignMap, targetSite, ux, uy))) return null;
    if (blockedJob && canSpendSettlementCargo(endpoint, getSiteWorkCargo(targetSite))
        && workerHaulEstimate(frame, unit, blockedJob, i)) return null;
    const job = pickBestWorkJobForWorker(ownJobs, jobAssignCount, ux, uy, sim, counts.freeWorkers, frame, unit, {
        excludeId: targetSite.id, requireReady: true, requireReachable: true, maxTravelMetres: TEMPORARY_TASK_RADIUS_METRES,
    });
    if (!job) return null;
    retainUnfilledDemand(sim, order);
    sim.suspendedWorkerJobs.set(i, { uid: sim.unitUid[i], factionId: fid, siteId: targetSite.id, territoryId: order.targetTerritoryId });
    releaseAssignment(sim, i, jobAssignCount, targetSite.id);
    return job;
}

export function tryResumeWorkerJob(frame, unit, temporarySite) {
    const { sim, state, jobAssignCount } = frame;
    const { i, fid, ux, uy, ownJobs, counts } = unit;
    if (sim.carryKind[i] !== CARRY_KINDS.NONE) return null;
    const task = sim.suspendedWorkerJobs.get(i);
    if (!task || sim.simTimeSec < (task.resumeCheckAtSec ?? 0)) return null;
    const site = suspendedWorkerSite(sim, state, i, fid);
    if (!site || site.id === temporarySite?.id) return null;
    task.resumeCheckAtSec = sim.simTimeSec + 0.6 + (sim.unitUid[i] % 8) * 0.05;
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (order && order.stage !== 'waiting') return null;
    const storage = getSettlementCargoEndpoint(state, task.territoryId ?? site.regionId);
    if (!canWorkOnConstruction(site) && !canSpendSettlementCargo(storage, getSiteWorkCargo(site))) return null;
    const original = ownJobs.find(job => job.site.id === site.id);
    if (!original) return null;
    const job = pickBestWorkJobForWorker([original], jobAssignCount, ux, uy, sim, counts.freeWorkers, frame, unit, {
        requireReady: true, requireReachable: true,
    });
    if (!job) return null;
    if (order) retainUnfilledDemand(sim, order);
    releaseAssignment(sim, i, jobAssignCount, temporarySite?.id);
    return job;
}

function retainUnfilledDemand(sim, order) {
    const { targetSiteId: siteId, factionId, targetTerritoryId: territoryId } = order;
    sim.deferredWorkSites.set(siteId, { siteId, factionId, territoryId,
        createdAtSec: sim.deferredWorkSites.get(siteId)?.createdAtSec ?? order.createdAtSec });
}

function releaseAssignment(sim, i, jobAssignCount, targetSiteId) {
    sim.workMaterialOrdersByUnit.delete(i);
    if (targetSiteId) jobAssignCount.set(targetSiteId, Math.max(0, (jobAssignCount.get(targetSiteId) ?? 1) - 1));
    sim.summaryRevision++;
}
