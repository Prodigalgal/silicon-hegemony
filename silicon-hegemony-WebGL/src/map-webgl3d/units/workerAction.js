import { CARRY_KINDS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getSiteConstructionStage, CONSTRUCTION_PULSE_SEC, CONSTRUCTION_STAGE_START } from '@silicon-hegemony/core/game/sovereignty/siteConstructionWork.js';
import { siteFootprintDistance } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { getWorkCycleSec, workTimerRate, MATERIAL_HANDOFF_SEC, TOOL_PICKUP_SEC, toolPickupRate, constructionStrokeSeconds }
    from '@silicon-hegemony/core/game/battlefield/society/activityTiming.js';
import { workerAtFace } from '@silicon-hegemony/core/game/battlefield/society/workerSiteContact.js';
import { constructionDropPose } from '@silicon-hegemony/core/game/battlefield/society/constructionDelivery.js';
import { FARM_WORK_REACH_WORLD } from '@silicon-hegemony/core/game/battlefield/society/societySiteJobs.js';
import { computeWorldDistBetweenPlane } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getReceivingPose } from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';

export function atCropRow(sim, i, x, y, yaw, reclaiming) {
    const id = sim.taskTargetSiteId?.[i];
    if (!reclaiming && !id) return true;
    if (computeWorldDistBetweenPlane(x, y, sim.goalX[i], sim.goalY[i]) > FARM_WORK_REACH_WORLD) return false;
    if (reclaiming) return true;
    const plot = sim.cropRows?.get(id);
    if (!plot) return false;
    const row = plot.rows.find(r => r.worker === i && r.uid === sim.unitUid[i]);
    return row && row.readyAt <= sim.simTimeSec && Math.cos(yaw - row.yaw) > 0.998;
}

function dropPose(sim, i, x, y, yaw, kind, progress, ready) {
    const drop = { point: [x, y], yaw, support: 'ground', seconds: MATERIAL_HANDOFF_SEC };
    return { phase: ready ? 'place' : 'carryCargo', age: progress * MATERIAL_HANDOFF_SEC, unitUid: sim.unitUid[i],
        points: {}, transfer: { pickup: drop, drop, kind } };
}

export function haulPose(sim, i, x, y, yaw, kind) {
    return dropPose(sim, i, x, y, yaw, kind, 0, false);
}

function transferAtBay(sim, i, x, y, load, kind, alpha) {
    const record = sim.receivingBays?.get(load.bayKey);
    if (record?.worker !== i || record.uid !== sim.unitUid[i] || load.uid !== record.uid
        || record.direction !== load.direction || record.phase === 'closing'
        || record.loadId !== load.id || record.bay?.key !== load.bayKey) return null;
    const { bay, elapsed, prevElapsed = elapsed } = record;
    const { open, extension, place, intake } = getReceivingPose(bay, record, prevElapsed + (elapsed - prevElapsed) * alpha);
    const pickup = record.direction === 'pickup';
    const pose = dropPose(sim, i, x, y, bay.yaw + Math.PI, kind, pickup ? 1 - place : place, place > 0);
    if (pickup && place > 0) pose.phase = 'lift';
    // Take up the last few centimetres with a weight shift, keeping both feet planted.
    const standoffError = (x - bay.stand[0]) * W * Math.sin(bay.yaw) + (y - bay.stand[1]) * H * Math.cos(bay.yaw);
    pose.receiving = { bay, open, extension, intake, pickup, shift: standoffError * open * (1 - intake) };
    return pose;
}

export function materialTransferPose(sim, i, x, y, yaw, alpha) {
    const order = sim.workMaterialOrdersByUnit?.get(i);
    const transfer = order?.transfer;
    if (!transfer || order.id !== transfer.id || transfer.uid !== sim.unitUid[i]) return null;
    if (transfer.bayKey) return transferAtBay(sim, i, x, y, transfer, CARRY_KINDS.MATERIALS, alpha);
    if (!transfer.elapsed) return null;
    const { elapsed, prevElapsed = elapsed } = transfer;
    const progress = (prevElapsed + (elapsed - prevElapsed) * alpha) / MATERIAL_HANDOFF_SEC;
    const pose = dropPose(sim, i, x, y, yaw, CARRY_KINDS.MATERIALS, progress, true);
    if (transfer.direction === 'pickup') pose.phase = 'lift';
    return pose;
}

export function grainTransferPose(sim, i, x, y, yaw, lifting, alpha = 1) {
    const load = !lifting && sim.harvestLoads?.get(i);
    if (load?.bayKey != null) return transferAtBay(sim, i, x, y, load, CARRY_KINDS.GRAIN, alpha)
        ?? haulPose(sim, i, x, y, yaw, CARRY_KINDS.GRAIN);
    const remaining = sim.taskTimer[i] - (sim.accumulatorSec ?? 0);
    const pose = dropPose(sim, i, x, y, yaw, CARRY_KINDS.GRAIN, 1 - remaining / MATERIAL_HANDOFF_SEC, true);
    if (lifting) pose.phase = 'lift';
    return pose;
}

// Reuse the two-hand freight pose while the material order still owns the box.
// Neither a blocked approach nor turning into position should trigger a swing.
export function sampleWorkerAction(sim, i, x, y, yaw, move, alpha = 1) {
    // A founding crew has no placed world-site yet. Animate its real
    // construction clock rather than waiting for a site that only exists
    // after completion.
    const mission = !sim.taskTargetSiteId?.[i] && sim.pioneerMissions?.find(m => m.unitIdx === i && m.status === 'building');
    if (mission && move < 0.18) {
        const elapsed = mission.buildElapsedSec + (sim.accumulatorSec ?? 0);
        const buildProgress = elapsed / mission.buildDurationSec;
        const stage = getSiteConstructionStage(buildProgress);
        const duration = constructionStrokeSeconds({ buildProgress });
        const sinceStage = Math.max(0, elapsed - CONSTRUCTION_STAGE_START[stage] * mission.buildDurationSec);
        return { stage, progress: (sinceStage % duration) / duration, duration };
    }
    const id = sim.taskTargetSiteId?.[i];
    const site = sim._lastStateRef?.worldSites?.byId?.[id];
    const footprint = sim._siteIndex?.footprintsById?.get(id);
    const ready = move < 0.18 && (!footprint || workerAtFace(footprint, x, y, yaw));
    const order = sim.workMaterialOrdersByUnit?.get(i);
    const stage = site?.status === 'constructing' ? getSiteConstructionStage(site.buildProgress) : null;
    let setup;
    if (stage && footprint && move < 0.18 && (order?.siteDrop || (!order && sim.taskTimer[i] > CONSTRUCTION_PULSE_SEC + 1e-5))) {
        const normal = {};
        siteFootprintDistance(footprint, x, y, normal);
        const face = order?.siteDrop?.face ?? Math.atan2(-normal.x, -normal.y);
        if (workerAtFace(footprint, x, y, face)) {
            const left = sim.taskTimer[i] - CONSTRUCTION_PULSE_SEC - (sim.accumulatorSec || 0) * toolPickupRate(sim.fatigue?.[i]);
            setup = { face, progress: order || !ready ? 0 : Math.max(0, Math.min(1, 1 - left / TOOL_PICKUP_SEC)) };
        }
    }
    if (order?.targetSiteId === id && order.unitUid === sim.unitUid[i]
        && (order.stage === 'loaded' || order.stage === 'committing') && site?.status === 'constructing') {
        const drop = order.siteDrop;
        if (!drop?.elapsed || move >= 0.18 || !footprint || !workerAtFace(footprint, x, y, drop.face)) {
            return { stage, setup, handling: haulPose(sim, i, x, y, yaw, CARRY_KINDS.MATERIALS) };
        }
        const action = constructionDropPose(drop, alpha);
        const handling = dropPose(sim, i, drop.px, drop.py, drop.yaw, CARRY_KINDS.MATERIALS, 1 - action.t, true);
        handling.unpack = { ...action, cargo: order.cargo };
        return { stage, setup, handling };
    }
    if (setup) return { stage, setup, progress: 0 };
    const placing = site && order?.stage === 'loaded' && order.targetSiteId === id;
    if (!ready && !placing) return null;
    const seconds = getWorkCycleSec(site, placing);
    const rate = workTimerRate(site, placing, sim.fatigue?.[i]);
    const remaining = (sim.taskTimer?.[i] ?? 0) - (sim.accumulatorSec ?? 0) * rate;
    const progress = Math.max(0, Math.min(1, 1 - remaining / seconds));
    if (placing) {
        return { handling: dropPose(sim, i, x, y, yaw, CARRY_KINDS.MATERIALS, progress, ready) };
    }
    return { stage, progress, duration: seconds / rate };
}
