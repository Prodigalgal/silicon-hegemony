import { CONSTRUCTION_PULSE_SEC, canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { CARRY_KINDS, SOCIETY_TASK_STATES, UNIT_TRAITS } from '../battlefieldCatalog.js';
import { queueOrApplyMutation } from './societyMutations.js';
import { requiresWorkMaterials } from './workMaterialLedger.js';
import { constructionStrokeSeconds, TOOL_PICKUP_SEC, toolPickupRate } from './activityTiming.js';

// Keep the first stroke intact. Reaching for a tool cannot earn labor credit.
export function takingConstructionTool(sim, i, dt) {
    if (sim.taskTimer[i] <= CONSTRUCTION_PULSE_SEC + 1e-5) return false;
    sim.taskTimer[i] = Math.max(CONSTRUCTION_PULSE_SEC, sim.taskTimer[i] - dt * toolPickupRate(sim.fatigue?.[i]));
    return true;
}

export function beginWorkerSiteLabor(frame, unit, site, radius, standby = false) {
    const prepaid = site.status === 'constructing' && !requiresWorkMaterials(site)
        && (site.materialsDelivered ?? 0) < (site.materialsRequired ?? 1);
    if (!standby && !prepaid && !site.decommission && !canWorkOnConstruction(site)) return false;
    const { sim, computeWorkPointForTarget } = frame;
    const { i } = unit;
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (order && order.stage !== 'waiting') return false;
    if (order) sim.workMaterialOrdersByUnit.delete(i);
    const [x, y] = computeWorkPointForTarget(site, i, radius);
    sim.goalX[i] = x;
    sim.goalY[i] = y;
    sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
    sim.taskTimer[i] = site.decommission ? 2.5 : CONSTRUCTION_PULSE_SEC + (prepaid ? 0 : TOOL_PICKUP_SEC);
    sim._societyPathByUnit.delete(i);
    return true;
}

export function completeWorkerConstructionPulse(frame, unit, site) {
    const { sim, state, deferStateWrites } = frame;
    const { i, fid, spec } = unit;
    const order = sim.workMaterialOrdersByUnit.get(i);
    const prepaidDelivery = !requiresWorkMaterials(site) && (site.materialsDelivered ?? 0) < (site.materialsRequired ?? 1);
    if (order?.stage === 'loaded' || prepaidDelivery) {
        if (order) order.stage = 'committing';
        queueOrApplyMutation(sim, state, {
            type: 'worker_site_progress', factionId: fid, siteId: site.id, mode: 'build', power: 1,
            unitIndex: i, unitUid: sim.unitUid[i], ...(order ? { orderId: order.id } : {}),
        }, deferStateWrites);
    } else if (canWorkOnConstruction(site)) {
        const diligent = (sim.traitFlags[i] & UNIT_TRAITS.DILIGENT) !== 0;
        queueOrApplyMutation(sim, state, {
            type: 'worker_site_labor', factionId: fid, siteId: site.id,
            unitIndex: i, unitUid: sim.unitUid[i], nowSec: sim.simTimeSec,
            seconds: constructionStrokeSeconds(site) * (spec?.workSpeedMult ?? 1) * (diligent ? 1.16 : 1),
        }, deferStateWrites);
    } else {
        sim.carryKind[i] = CARRY_KINDS.NONE;
        // Reopen the haul to the whole crew. Somebody near the store may
        // deliver sooner than a builder walking all the way back from here.
        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        sim.taskTargetSiteId[i] = null;
        sim._societyPathByUnit.delete(i);
    }
    if (!order?.siteDrop) sim.taskTimer[i] = CONSTRUCTION_PULSE_SEC;
}
