import {
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    SOCIETY_TASK_STATES,
    UNIT_INTENT_KINDS,
    UNIT_TRAITS,
} from '../battlefieldCatalog.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { faceWorkPoint } from './walkingTurn.js';
import { movingAlongWorkFace, stepConstructionDrop, SITE_DROP_SEC } from './constructionDelivery.js';
import { stepSocialBreak } from './socialBreaks.js';
import { getWorkCycleSec, workTimerRate } from './activityTiming.js';
import { actionInterrupted } from '../unitComposure.js';
import { approachWorkFace, WORK_STOP, workerAtFace } from './workerSiteContact.js';
import {
    constructionCrewNeeds,
    findBestWarehouseForJob,
    findNearestSite,
    KINDS_PIONEER_TRAIN,
    pickBestWorkJobForWorker,
    siteNeedsWorkForFaction,
} from './societySiteJobs.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { queueOrApplyMutation } from './societyMutations.js';
import { canTrainWorkforceAt } from './workforceTraining.js';
import { planSocietySiteApproach } from './societySiteApproach.js';
import { stepInterruptedWorkerMaterials, stepWorkerMaterialPickup } from './workerMaterialMovement.js';
import { beginWorkerSiteLabor, completeWorkerConstructionPulse, takingConstructionTool } from './workerSiteConstruction.js';
import { requiresWorkMaterials } from './workMaterialLedger.js';
import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { suspendedWorkerSite, tryResumeWorkerJob, tryWorkerMaterialReassignment } from './workerJobContinuity.js';
import { civicDecision, currentCivicDecision, recentlyUnreachableWorksite } from './civicDecisions.js';
import { isCivicWorksite } from '../autonomy/civicWorkPolicy.js';
import { deferUnloadedCivicTarget, observeCivicTravel } from './civicTaskProgress.js';

import { IMPACT_KINDS } from '../projectilePool.js';

const PIONEER_TRAIN_MIN_TREASURY = 180;
const WORK_APPROACH_STOP_PLANE = metresToWorld(1) / W;

export function stepSocietyWorker(frame, unit) {
    const {
        sim,
        resolveWorkerTarget,
        dt,
        isCellPassable,
        terrainCost,
        RW,
        RH,
        state,
        canCheckConversion,
        trainedPioneerThisTick,
        computePerimeterWorkPoint,
        sitesById,
        distanceToSiteEdge,
        deferStateWrites,
        jobAssignCount,
        computeWorkPointForTarget,
    } = frame;
    const { i, spec, fMeta, ux, uy, operationalSites, factionMoney, fid, ownJobs, counts, fIdx } = unit;

    let tState = sim.taskState[i];
    let targetSite = resolveWorkerTarget(sim.taskTargetSiteId[i]);
    const workerWorldRad = spec.worldRadius || 0.08;

    if (stepInterruptedWorkerMaterials(frame, unit, targetSite, workerWorldRad)) return;

    // 工人 -> 工兵转化：仅在 2.2s 窗口且条件满足时计算，彻底消除每步每人的 .filter() 分配！
    if (
        canCheckConversion
        && tState === SOCIETY_TASK_STATES.IDLE
        && !frame.civicOffers?.has(i)
        && sim.carryKind[i] === CARRY_KINDS.NONE
        && factionMoney >= PIONEER_TRAIN_MIN_TREASURY
    ) {
        const curTrainedPio = trainedPioneerThisTick.get(fid) || 0;
        const ownCityCount = fMeta ? fMeta.cityCount : 0;
        const desiredPioneers = Math.min(6, Math.max(2, ownCityCount + 1));
        const minWorkerReserve = Math.max(5, ownJobs.length + 3);
        if (
            curTrainedPio < 1
            && counts.worker > minWorkerReserve
            && counts.pioneer < desiredPioneers
        ) {
            const stockedSites = operationalSites.filter((site) => !recentlyUnreachableWorksite(sim, state, i, site.id)
                && canTrainWorkforceAt(state, fid, site, SOCIETY_TASK_STATES.WORKER_TRAIN_PIONEER));
            const trainHub = findNearestSite(stockedSites, ux, uy, KINDS_PIONEER_TRAIN);
            if (trainHub) {
                trainedPioneerThisTick.set(fid, curTrainedPio + 1);
                sim.taskTargetSiteId[i] = trainHub.id;
                const [txSlot, tySlot] = computePerimeterWorkPoint(trainHub, i, workerWorldRad, 0.08);
                sim.goalX[i] = txSlot;
                sim.goalY[i] = tySlot;
                sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_TRAIN_PIONEER;
                tState = SOCIETY_TASK_STATES.WORKER_TRAIN_PIONEER;
            }
        }
    }

    if (tState === SOCIETY_TASK_STATES.WORKER_TRAIN_PIONEER) {
        const trainHub = sitesById[sim.taskTargetSiteId[i]];
        if (!trainHub || trainHub.status !== 'operational' || trainHub.ownerFactionId !== fid) {
            sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            sim.taskTargetSiteId[i] = null;
            return;
        }
        const civicHub = isCivicWorksite(trainHub);
        if (civicHub) {
            if (observeCivicTravel(sim, i, 'training:' + trainHub.id) === 'defer'
                && deferUnloadedCivicTarget(frame, i, trainHub.id, { training: true })) return;
            planSocietySiteApproach(frame, i, trainHub.id, workerWorldRad);
        }
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 1.08, dt, isCellPassable, terrainCost, RW, RH,
            state.campaignMap, civicHub ? WORK_APPROACH_STOP_PLANE * 0.28 : undefined);
        if (distanceToSiteEdge(trainHub, sim.x[i], sim.y[i]) <= workerWorldRad + 0.28) {
            queueOrApplyMutation(sim, state, {
                type: 'train_workforce', factionId: fid, siteId: trainHub.id,
                unitIndex: i, unitUid: sim.unitUid[i], task: tState,
            }, deferStateWrites);
            if (sim.role[i] === BATTLEFIELD_ROLES.PIONEER) {
                counts.worker = Math.max(0, counts.worker - 1);
                counts.pioneer += 1;
            }
        }
        return;
    }

    // 若当前目标建筑/铁路已不属于本国或已完成且满血，清空施工态
    if (tState === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR && (!targetSite || !siteNeedsWorkForFaction(targetSite, fid, sim))) {
        targetSite = null;
        sim.taskTargetSiteId[i] = null;
        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        sim.carryKind[i] = CARRY_KINDS.NONE;
        tState = SOCIETY_TASK_STATES.IDLE;
    }

    // Only interrupt a break for an actual opening. A fully dispatched site
    // does not need every idle worker to claim and immediately abandon a box.
    let duty;
    const reassigned = tryResumeWorkerJob(frame, unit, targetSite)
        ?? (tState === SOCIETY_TASK_STATES.WORKER_FETCH_MAT ? tryWorkerMaterialReassignment(frame, unit, targetSite) : null);
    const available = tState === SOCIETY_TASK_STATES.IDLE || tState === SOCIETY_TASK_STATES.SOCIAL_GATHER
        || !siteNeedsWorkForFaction(targetSite, fid, sim);
    if (reassigned || (ownJobs.length > 0 && available)) {
        const suspended = suspendedWorkerSite(sim, state, i, fid);
        const job = reassigned ?? (frame.civicOffers ? frame.civicOffers.get(i)
            : pickBestWorkJobForWorker(ownJobs, jobAssignCount, ux, uy, sim, counts.freeWorkers, frame, unit,
                suspended ? { preferId: suspended.id } : null));
        if (job && siteNeedsWorkForFaction(job.site, fid, sim)) {
            civicDecision(sim, i, { reason: suspended?.id === job.site.id ? 'resume_worksite'
                : reassigned ? 'temporary_worksite' : job.objective ? 'assigned_objective'
                    : job.duty === 'haul' ? 'missing_work_batch' : job.duty === 'standby' ? 'wait_for_inbound_materials' : 'available_work_slot',
                next: job.duty === 'haul' ? 'reserve_work_batch' : 'walk_to_worksite',
                targetId: job.site.id, goalId: job.objective?.id, travelMetres: job.travelMetres });

            if (job.site.id === suspended?.id) sim.suspendedWorkerJobs.delete(i);
            duty = job.duty;
            targetSite = job.site;
            sim.taskTargetSiteId[i] = targetSite.id;
            jobAssignCount.set(targetSite.id, (jobAssignCount.get(targetSite.id) || 0) + 1);
            if (sim.carryKind[i] === CARRY_KINDS.MATERIALS && !requiresWorkMaterials(targetSite)) {
                [sim.goalX[i], sim.goalY[i]] = computeWorkPointForTarget(targetSite, i, workerWorldRad);
                tState = SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE;
            } else {
                sim.carryKind[i] = CARRY_KINDS.NONE;
                tState = SOCIETY_TASK_STATES.WORKER_FETCH_MAT;
            }
            sim.taskState[i] = tState;
            sim.emitIntent?.(i, UNIT_INTENT_KINDS.WORK_BUILD, 1.8);
        }
    }

    if (tState === SOCIETY_TASK_STATES.SOCIAL_GATHER) {
        stepSocialBreak(frame, unit);
        return;
    }
    if (tState === SOCIETY_TASK_STATES.IDLE) {
        sim.wanderTimer[i] -= dt;
        if (sim.wanderTimer[i] <= 0) {
            const wantSocialBreak = ((sim.fatigue && sim.fatigue[i] > 0.25) || sim._nextRand() < 0.26);
            const plaza = wantSocialBreak
                ? findNearestSite(operationalSites, ux, uy, [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.RESIDENTIAL_BLOCK])
                : null;
            if (plaza) {
                const [rxSlot, rySlot] = computePerimeterWorkPoint(plaza, i, workerWorldRad, 0.16);
                sim.goalX[i] = rxSlot;
                sim.goalY[i] = rySlot;
                sim.taskTimer[i] = 2.4 + sim._nextRand() * 1.8;
                sim.taskState[i] = SOCIETY_TASK_STATES.SOCIAL_GATHER;
                return;
            }
            const ang = sim._nextRand() * Math.PI * 2;
            const rad = 0.012 + 0.014 * sim._nextRand();
            const cx = sim.homeX[i] + Math.cos(ang) * rad;
            const cy = sim.homeY[i] + Math.sin(ang) * rad;
            sim.goalX[i] = isCellPassable(cx, cy) ? cx : sim.homeX[i];
            sim.goalY[i] = isCellPassable(cx, cy) ? cy : sim.homeY[i];
            sim.wanderTimer[i] = 2.6 + sim._nextRand() * 2.8;
        }
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 0.55, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
        return;
    }

    if (tState === SOCIETY_TASK_STATES.WORKER_FETCH_MAT) {
        if (duty !== 'haul' && siteNeedsWorkForFaction(targetSite, fid, sim)
            && beginWorkerSiteLabor(frame, unit, targetSite, workerWorldRad, duty === 'standby')) return;
        if (siteNeedsWorkForFaction(targetSite, fid, sim) && requiresWorkMaterials(targetSite)) {
            stepWorkerMaterialPickup(frame, unit, targetSite, workerWorldRad);
            return;
        }
        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        sim.taskTargetSiteId[i] = null;
        sim.carryKind[i] = CARRY_KINDS.NONE;
    } else if (tState === SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE) {
        const diligentMult = (sim.traitFlags?.[i] & UNIT_TRAITS.DILIGENT) ? 1.16 : 1.0;
        const dst = resolveWorkerTarget(sim.taskTargetSiteId[i]);
        // 铺轨工人实时跟踪不断前移的轨头坐标（工友铺完前一段，后继工人自动顺轨前进到最新轨头！）
        if (dst?.isRailCorridor && dst.corridor) {
            const [nxSlot, nySlot] = computeWorkPointForTarget(dst, i, workerWorldRad);
            sim.goalX[i] = nxSlot;
            sim.goalY[i] = nySlot;
        }
        const footprint = frame._footprints?.get(dst?.id);
        const arrived = footprint && !movingAlongWorkFace(sim, i)
            && approachWorkFace(frame, i, dst, workerWorldRad, footprint) !== null;
        if (!arrived) {
            if (dst) planSocietySiteApproach(frame, i, dst.id, workerWorldRad);
            steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * diligentMult, dt, isCellPassable, terrainCost,
                RW, RH, state.campaignMap, footprint ? WORK_STOP : WORK_APPROACH_STOP_PLANE);
        }
        if (arrived || (!footprint && dst && distanceToSiteEdge(dst, sim.x[i], sim.y[i]) <= workerWorldRad + 0.24)) {
            if (dst && siteNeedsWorkForFaction(dst, fid, sim)) {
                const delivering = footprint && dst.status === 'constructing' && !dst.isRailCorridor
                    && sim.workMaterialOrdersByUnit.get(i)?.stage === 'loaded';
                sim.carryKind[i] = delivering ? CARRY_KINDS.MATERIALS : CARRY_KINDS.NONE;
                sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
                sim.goalX[i] = sim.x[i];
                sim.goalY[i] = sim.y[i];
                sim.taskTimer[i] = delivering ? SITE_DROP_SEC : getWorkCycleSec(dst, true);
            } else {
                sim.carryKind[i] = CARRY_KINDS.NONE;
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                sim.taskTargetSiteId[i] = null;
                sim.wanderTimer[i] = 1.8 + sim._nextRand() * 2.0;
            }
        }
    } else if (tState === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR) {
        const dst = resolveWorkerTarget(sim.taskTargetSiteId[i]);
        const workReach = workerWorldRad + 0.24;
        const footprint = frame._footprints?.get(dst?.id);
        const heading = footprint ? approachWorkFace(frame, i, dst, workerWorldRad, footprint) : null;
        if (dst && (footprint ? heading === null : distanceToSiteEdge(dst, ux, uy) > workReach)) {
            const interrupted = sim.workMaterialOrdersByUnit.get(i);
            if (interrupted?.siteDrop) delete interrupted.siteDrop;
            if (!footprint && (!isCellPassable(sim.goalX[i], sim.goalY[i]) || distanceToSiteEdge(dst, sim.goalX[i], sim.goalY[i]) > workReach)) {
                const [workX, workY] = computeWorkPointForTarget(dst, i, workerWorldRad);
                sim.goalX[i] = workX;
                sim.goalY[i] = workY;
            }
            if (!interrupted && (dst.isRailCorridor || isCivicWorksite(dst))) {
                const decision = currentCivicDecision(sim, i);
                const waiting = decision?.reason === 'waiting_work_face' && decision.targetId === dst.id
                    && !sim.civicWorkStands?.has(i);
                if (observeCivicTravel(sim, i, 'work:' + dst.id, { waiting }) === 'defer'
                    && deferUnloadedCivicTarget(frame, i, dst.id)) return;
            }
            planSocietySiteApproach(frame, i, dst.id, workerWorldRad);
            steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed, dt, isCellPassable, terrainCost, RW, RH,
                state.campaignMap, footprint ? WORK_STOP : WORK_APPROACH_STOP_PLANE);
            return;
        }
        const brake = Math.exp(-9.5 * dt);
        sim.vx[i] *= brake;
        sim.vy[i] *= brake;
        const materialOrder = sim.workMaterialOrdersByUnit.get(i);
        if (footprint && dst.status === 'constructing' && !dst.isRailCorridor && materialOrder?.stage === 'loaded') {
            sim.carryKind[i] = CARRY_KINDS.MATERIALS;
            if (stepConstructionDrop(frame, i, dst, footprint, heading, materialOrder)) {
                completeWorkerConstructionPulse(frame, unit, dst);
            }
            return;
        }
        // 工人施工时始终转体面向正在修建的建筑外墙或铁轨轨头！
        if (dst) {
            const faceYaw = heading ?? Math.atan2((dst.planeX - ux) * W, (dst.planeY - uy) * H);
            faceWorkPoint(sim, i, faceYaw, dt);
            if (footprint && !workerAtFace(footprint, ux, uy, sim.yaw[i])) return;
        }
        const delivering = materialOrder?.stage === 'loaded';
        if (!delivering && dst?.status === 'constructing' && !dst.isRailCorridor) {
            if (requiresWorkMaterials(dst) && !canWorkOnConstruction(dst)) {
                // Stand by for an inbound truck without spending effort or
                // reserving another box. Release surplus hands for other work.
                const needs = constructionCrewNeeds(sim, dst, fid);
                if (!needs.inbound || (jobAssignCount?.get(dst.id) ?? 1) - needs.haulers > 1) {
                    sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                    sim.taskTargetSiteId[i] = null;
                    sim._societyPathByUnit.delete(i);
                    if (jobAssignCount?.has(dst.id)) jobAssignCount.set(dst.id, jobAssignCount.get(dst.id) - 1);
                }
                return;
            }
            if (takingConstructionTool(sim, i, dt)) return;
        }
        if (sim.taskTimer[i] >= getWorkCycleSec(dst, delivering) - 1e-6 && actionInterrupted(sim, i)) return;
        const effort = dt * workTimerRate(dst, delivering, sim.fatigue?.[i]);
        sim.stridePhase[i] += effort * 16;
        sim.taskTimer[i] -= effort;
        if (sim.taskTimer[i] <= 1e-6) {
            if (dst?.decommission && siteNeedsWorkForFaction(dst, fid, sim)) {
                queueOrApplyMutation(sim, state, {
                    type: 'demolition_labor', factionId: fid, siteId: dst.id, unitIndex: i, unitUid: sim.unitUid[i],
                }, deferStateWrites);
                sim.taskTimer[i] = 2.5;
                return;
            }
            if (dst?.status === 'constructing' && !dst.isRailCorridor && siteNeedsWorkForFaction(dst, fid, sim)) {
                completeWorkerConstructionPulse(frame, unit, dst);
                return;
            }
            if (dst && siteNeedsWorkForFaction(dst, fid, sim)) {
                const diligentPower = (sim.traitFlags?.[i] & UNIT_TRAITS.DILIGENT) ? 1.32 : 1.0;
                const order = sim.workMaterialOrdersByUnit.get(i);
                const materialFields = order?.stage === 'loaded' ? { unitIndex: i, orderId: order.id } : {};
                if (order?.stage === 'loaded') order.stage = 'committing';
                if (dst.isRailCorridor && dst.corridor) {
                    // 锤击打道钉火花精准迸发在轨头！
                    sim.projectiles?.spawnImpact({
                        kind: IMPACT_KINDS.SPARK,
                        factionIdx: fIdx,
                        x: dst.corridor.headX,
                        y: dst.corridor.headY,
                        z: 0.004,
                        duration: 0.34,
                        radius: 0.005,
                    });
                    queueOrApplyMutation(sim, state, {
                        type: 'worker_site_progress', factionId: fid, siteId: dst.id,
                        mode: 'build_rail', power: diligentPower, ...materialFields,
                    }, deferStateWrites);
                    if (dst.corridor.status === 'constructing') {
                        const warehouse = findBestWarehouseForJob(operationalSites, ux, uy, dst.corridor.headX, dst.corridor.headY);
                        if (warehouse) {
                            const [pxSlot, pySlot] = computePerimeterWorkPoint(warehouse, i, workerWorldRad, 0.09);
                            sim.goalX[i] = pxSlot;
                            sim.goalY[i] = pySlot;
                        } else {
                            sim.goalX[i] = sim.homeX[i];
                            sim.goalY[i] = sim.homeY[i];
                        }
                        sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_FETCH_MAT;
                    } else {
                        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                        sim.taskTargetSiteId[i] = null;
                    }
                } else {
                    const mode = dst.status === 'ruined'
                        ? 'capture_repair'
                        : (dst.status === 'constructing' ? 'build' : 'repair');
                    // 锤击火花精准迸发在工人与墙面接触点！
                    const sparkX = ux + (dst.planeX - ux) * 0.55;
                    const sparkY = uy + (dst.planeY - uy) * 0.55;
                    sim.projectiles?.spawnImpact({
                        kind: IMPACT_KINDS.SPARK,
                        factionIdx: fIdx,
                        x: sparkX,
                        y: sparkY,
                        z: 0.004,
                        duration: 0.30,
                        radius: 0.004,
                    });
                    queueOrApplyMutation(sim, state, {
                        type: 'worker_site_progress',
                        factionId: fid,
                        siteId: dst.id,
                        mode,
                        power: diligentPower,
                        ...materialFields,
                    }, deferStateWrites);

                    const stillNeeds = mode === 'build' || mode === 'capture_repair'
                        ? ((Number(dst.materialsDelivered) || 0) + 1 < Math.max(1, Number(dst.materialsRequired) || 3))
                        : ((Number(dst.hp) || 0) + 55 < (Number(dst.maxHp) || 260));
                    if (stillNeeds) {
                        const warehouse = findBestWarehouseForJob(operationalSites, ux, uy, dst.planeX, dst.planeY);
                        if (warehouse) {
                            const [pxSlot, pySlot] = computePerimeterWorkPoint(warehouse, i, workerWorldRad, 0.09);
                            sim.goalX[i] = pxSlot;
                            sim.goalY[i] = pySlot;
                        } else {
                            sim.goalX[i] = sim.homeX[i];
                            sim.goalY[i] = sim.homeY[i];
                        }
                        sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_FETCH_MAT;
                    } else {
                        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                        sim.taskTargetSiteId[i] = null;
                    }
                }
            } else {
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                sim.taskTargetSiteId[i] = null;
            }
        }
    }
}
