import {
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    SOCIETY_TASK_STATES,
} from '../battlefieldCatalog.js';
import { FARM_WORK_REACH_WORLD, findNearestSite } from './societySiteJobs.js';
import { computeWorldDistBetweenPlane, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { stepSocialBreak } from './socialBreaks.js';
import { queueOrApplyMutation } from './societyMutations.js';
import { canTrainWorkforceAt } from './workforceTraining.js';
import { civicDecision, recentlyUnreachableWorksite } from './civicDecisions.js';
import { planSocietySiteApproach } from './societySiteApproach.js';
import { deferUnloadedCivicTarget, observeCivicTravel } from './civicTaskProgress.js';
import { MILITIA_ENLIST_COST_MONEY, MILITIA_ENLIST_MIN_TREASURY, canEquipMilitiaAt } from './militiaEquipment.js';
import { findNonOverlappingSiteSpot } from '../../sovereignty/worldSites.js';
import { canAssistFieldCoverNow, stepUnitAssistFieldCoverBuild } from '../fieldCoverConstruction.js';
import { stepHarvestDelivery } from './harvestDelivery.js';
import { currentHarvest, restoreHarvest, resumeHarvest } from './harvestLoads.js';
import { claimCropRow, reclamationHub, reserveReclamation, reselectReclamationPlot, stepCropWork } from './cropWork.js';
import { hasRoomForFieldRow } from './harvestCapacity.js';
import { WORK_STOP } from './workerSiteContact.js';
import { stepResidentialVisit } from './residentialVisits.js';

export function stepSocietyCivilian(frame, unit) {
    const {
        sim,
        sitesById,
        cellHead,
        nextUnit,
        hashW,
        hashH,
        dt,
        isCellPassable,
        terrainCost,
        RW,
        RH,
        state,
        trainedWorkerThisTick,
        canCheckConversion,
        computePerimeterWorkPoint,
        distanceToSiteEdge,
        deferStateWrites,
        enlistedCountThisTick,
    } = frame;
    const { i, fMeta, counts, spec, fid, operationalSites, ux, uy, ownJobs, factionMoney, fIdx } = unit;

    if (stepResidentialVisit(frame, unit)) return;

    let tState = sim.taskState[i];
    if (tState === SOCIETY_TASK_STATES.CIV_HAUL_HARVEST || tState === SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST) {
        restoreHarvest(sim, unit);
    } else if (currentHarvest(sim, i) && tState !== SOCIETY_TASK_STATES.CIV_FLEE_REFUGE) {
        resumeHarvest(sim, i);
        tState = sim.taskState[i];
    }
    const ownFarmlandCount = fMeta ? fMeta.farmlandCount : 0;
    const hasArmory = fMeta ? fMeta.hasArmory : false;
    const atWarNow = fMeta ? fMeta.atWar : false;
    const desiredMilitia = atWarNow ? 18 : (hasArmory ? 12 : 9);
    const desiredFarmlands = Math.min(10, Math.max(2, Math.ceil(counts.civilian / 2.6)));
    const civWorldRad = spec.worldRadius || 0.075;

    // 家园记忆：自动绑定最近居民楼/主城为 homeSiteId，战后归乡复耕！
    if (sim.homeSiteId) {
        const curHome = sim.homeSiteId[i] ? sitesById[sim.homeSiteId[i]] : null;
        if (!curHome || curHome.ownerFactionId !== fid || curHome.status === 'ruined') {
            const homePick = findNearestSite(operationalSites, ux, uy, [
                WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
                WORLD_SITE_KINDS.CITY,
            ]);
            if (homePick) {
                sim.homeSiteId[i] = homePick.id;
                sim.homeX[i] = homePick.planeX;
                sim.homeY[i] = homePick.planeY;
            }
        }
    }

    if (tState === SOCIETY_TASK_STATES.CIV_HAUL_HARVEST || tState === SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST) {
        const delivery = stepHarvestDelivery(frame, unit, civWorldRad);
        if (delivery) queueOrApplyMutation(sim, state, delivery, deferStateWrites);
        return;
    }
    if (tState === SOCIETY_TASK_STATES.CIV_LIFT_HARVEST) {
        stepCropWork(frame, unit, civWorldRad);
        return;
    }

    // 1a. 平民 -> 工人转化：当工地/工厂/仓库人手不足时，平民主动前往建材仓库/民用工厂/主城入职转为建筑工人！
    const desiredWorkers = Math.min(20, Math.max(6, 6 + ownJobs.length * 2 + Math.floor(operationalSites.length * 0.35)));
    const curTrainedWrk = trainedWorkerThisTick.get(fid) || 0;
    const maxWorkerTrainBatch = ownJobs.length >= 2 ? 2 : 1;
    // 已有排队者占用招工名额。按在场人数保留农业劳动力，防止一批人都在路上时重复招工。
    const farmReserve = Math.max(3, Math.ceil(counts.civilian * 0.35));
    const free = counts.civilian - counts.trainingWorkers - counts.enlisting;
    const hasHarvestTask = tState === SOCIETY_TASK_STATES.CIV_RECLAIM_FARM
        || tState === SOCIETY_TASK_STATES.CIV_FARMING;
    if (
        canCheckConversion
        && !hasHarvestTask
        && curTrainedWrk < maxWorkerTrainBatch
        && tState !== SOCIETY_TASK_STATES.CIV_TRAIN_WORKER
        && tState !== SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA
        && counts.civilian >= 5
        && free > farmReserve && counts.worker + counts.trainingWorkers < desiredWorkers
    ) {
        const stockedSites = operationalSites.filter((site) => !recentlyUnreachableWorksite(sim, state, i, site.id)
            && canTrainWorkforceAt(state, fid, site, SOCIETY_TASK_STATES.CIV_TRAIN_WORKER));
        const workshop = findNearestSite(stockedSites, ux, uy, [
            WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
            WORLD_SITE_KINDS.CIVILIAN_FACTORY,
            WORLD_SITE_KINDS.SUPPLY_DEPOT,
            WORLD_SITE_KINDS.CITY,
        ]);
        if (workshop) {
            trainedWorkerThisTick.set(fid, curTrainedWrk + 1);
            counts.trainingWorkers++;
            sim.carryKind[i] = CARRY_KINDS.NONE;
            sim.taskTargetSiteId[i] = workshop.id;
            const [wxSlot, wySlot] = computePerimeterWorkPoint(workshop, i, civWorldRad, 0.08);
            sim.goalX[i] = wxSlot;
            sim.goalY[i] = wySlot;
            sim.taskState[i] = SOCIETY_TASK_STATES.CIV_TRAIN_WORKER;
            tState = SOCIETY_TASK_STATES.CIV_TRAIN_WORKER;
        }
    }

    if (tState === SOCIETY_TASK_STATES.CIV_TRAIN_WORKER) {
        const workshop = sitesById[sim.taskTargetSiteId[i]];
        if (!workshop || workshop.status !== 'operational' || workshop.ownerFactionId !== fid) {
            sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            sim.taskTargetSiteId[i] = null;
            return;
        }
        if (observeCivicTravel(sim, i, 'training:' + workshop.id) === 'defer'
            && deferUnloadedCivicTarget(frame, i, workshop.id, { training: true })) return;
        planSocietySiteApproach(frame, i, workshop.id, civWorldRad);
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 1.12, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap, WORK_STOP);
        if (distanceToSiteEdge(workshop, sim.x[i], sim.y[i]) <= civWorldRad + 0.36) {
            queueOrApplyMutation(sim, state, {
                type: 'train_workforce', factionId: fid, siteId: workshop.id,
                unitIndex: i, unitUid: sim.unitUid[i], task: tState,
            }, deferStateWrites);
            if (sim.role[i] === BATTLEFIELD_ROLES.WORKER) {
                counts.civilian = Math.max(0, counts.civilian - 1);
                counts.worker += 1;
            }
        }
        return;
    }

    // 1b. 平民 -> 民兵转化：物资充足且民兵缺编时，群众主动前往征兵营/弹药库/主城报名转化为民兵（战时加速动员）！
    const maxEnlistBatch = atWarNow ? 2 : 1;
    const curEnlisted = enlistedCountThisTick.get(fid) || 0;
    if (
        canCheckConversion
        && !hasHarvestTask
        && curEnlisted < maxEnlistBatch
        && tState !== SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA
        && tState !== SOCIETY_TASK_STATES.CIV_TRAIN_WORKER
        && factionMoney - (unit.faction?.reservedMoney ?? 0) >= MILITIA_ENLIST_MIN_TREASURY + (atWarNow ? 0 : MILITIA_ENLIST_COST_MONEY)
        && counts.civilian >= 7
        && free > farmReserve && counts.militia + counts.enlisting < desiredMilitia
    ) {
        const enlistSite = findNearestSite(operationalSites.filter((site) => canEquipMilitiaAt(state, fid, site, atWarNow)), ux, uy, [
            WORLD_SITE_KINDS.BARRACKS,
            WORLD_SITE_KINDS.AMMO_DEPOT,
            WORLD_SITE_KINDS.CITY,
        ]);
        if (enlistSite) {
            enlistedCountThisTick.set(fid, curEnlisted + 1);
            counts.enlisting++;
            sim.carryKind[i] = CARRY_KINDS.NONE;
            sim.taskTargetSiteId[i] = enlistSite.id;
            const [exSlot, eySlot] = computePerimeterWorkPoint(enlistSite, i, civWorldRad, 0.08);
            sim.goalX[i] = exSlot;
            sim.goalY[i] = eySlot;
            sim.taskState[i] = SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA;
            sim.taskTimer[i] = 2.4;
            tState = SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA;
        }
    }

    if (tState === SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA) {
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 1.15, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
        const enlistSite = sim.taskTargetSiteId[i] ? sitesById[sim.taskTargetSiteId[i]] : null;
        const reachW = civWorldRad + (enlistSite ? 0.36 : 0.50);
        const distW = enlistSite
            ? distanceToSiteEdge(enlistSite, sim.x[i], sim.y[i])
            : computeWorldDistBetweenPlane(sim.x[i], sim.y[i], sim.goalX[i], sim.goalY[i]);
        if (distW <= reachW) {
            sim.taskTimer[i] -= dt;
            if (sim.taskTimer[i] <= 0) {
                sim.taskTimer[i] = 2.4;
                queueOrApplyMutation(sim, state, {
                    type: 'equip_militia', factionId: fid, siteId: enlistSite?.id, unitIndex: i, unitUid: sim.unitUid[i],
                }, deferStateWrites);
            }
        }
        return;
    }

    // 1c. 群众非逃难/非入职/非运粮时，同样可协助就近修建己方野战掩体（城墙/沙包/木栅/碉堡）！
    if (
        !hasHarvestTask
        && canAssistFieldCoverNow(sim, state, fid, i)
        && stepUnitAssistFieldCoverBuild({
            sim,
            state,
            i,
            fid,
            fIdx,
            spec,
            ux,
            uy,
            dt,
            deferStateWrites,
            steerArgs: { isCellPassable, terrainCost, RW, RH },
        })
    ) {
        return;
    }

    if (tState === SOCIETY_TASK_STATES.IDLE) {
        // 若当前自垦耕地尚不足，部分群众主动走向居民楼/主城周边的开阔空地开垦新耕地（每步预算 + 冷却防环扫卡顿！）
        const reclaimCd = sim._civReclaimCooldown ? sim._civReclaimCooldown[i] : 0;
        if (reclaimCd > 0 && sim._civReclaimCooldown) {
            sim._civReclaimCooldown[i] = Math.max(0, reclaimCd - dt);
        }
        const canSearchReclaim = reclaimCd <= 0 && (sim._stepReclaimBudget === undefined || sim._stepReclaimBudget > 0);
        const shouldReclaim = canSearchReclaim && ownFarmlandCount + counts.reclaiming < desiredFarmlands
            && counts.reclaiming < Math.max(1, Math.floor(free / 4)) && hasRoomForFieldRow(frame, unit)
            && sim._nextRand() < 0.45;
        if (shouldReclaim) {
            if (sim._stepReclaimBudget !== undefined) sim._stepReclaimBudget -= 1;
            const homeHub = reclamationHub(state, unit);
            const anchorX = homeHub ? homeHub.planeX : sim.homeX[i];
            const anchorY = homeHub ? homeHub.planeY : sim.homeY[i];
            const spot = findNonOverlappingSiteSpot(state, {
                factionId: fid,
                kind: WORLD_SITE_KINDS.FARMLAND,
                desiredX: anchorX,
                desiredY: anchorY,
                existingSites: sitesById,
                requireOwnership: true,
                allowExactDesired: false,
                allowOccupyFarmland: false,
                startRingWorld: 1.8,
                maxRingWorld: 9.0,
                ringStepWorld: 0.75,
                angleSeed: i * 1.7 + sim.stepCount * 0.13,
            });
            if (spot) {
                reserveReclamation(counts, homeHub);
                sim.taskTargetSiteId[i] = homeHub?.id ?? null;
                sim.goalX[i] = spot[0];
                sim.goalY[i] = spot[1];
                sim.taskTimer[i] = 2.0 + sim._nextRand() * 1.2;
                sim.taskState[i] = SOCIETY_TASK_STATES.CIV_RECLAIM_FARM;
                tState = SOCIETY_TASK_STATES.CIV_RECLAIM_FARM;
            } else if (sim._civReclaimCooldown) {
                sim._civReclaimCooldown[i] = 1.8;
            }
        }
        if (tState === SOCIETY_TASK_STATES.IDLE) {
            sim.vx[i] *= Math.exp(-12 * dt);
            sim.vy[i] *= Math.exp(-12 * dt);
            if ((sim.stepCount + i) % 12 === 0 && !claimCropRow(frame, unit)) {
                if (!hasRoomForFieldRow(frame, unit)) {
                    sim.goalX[i] = ux;
                    sim.goalY[i] = uy;
                    sim.taskTimer[i] = 2 + (i % 5) * 0.65;
                    sim.taskState[i] = SOCIETY_TASK_STATES.SOCIAL_GATHER;
                }
            }
            return;
        }
    }

    if (tState === SOCIETY_TASK_STATES.CIV_RECLAIM_FARM) {
        const hubId = sim.taskTargetSiteId[i];
        const inReach = computeWorldDistBetweenPlane(ux, uy, sim.goalX[i], sim.goalY[i]) <= FARM_WORK_REACH_WORLD;
        const watch = observeCivicTravel(sim, i, 'reclaim:' + (hubId ?? 'home'), { waiting: inReach });
        if (watch === 'replan' && reselectReclamationPlot(frame, unit, sitesById[hubId])) {
            civicDecision(sim, i, { reason: 'reclamation_plot_reselected', next: 'walk_to_reclamation_plot', targetId: hubId });
        } else if (watch === 'defer' && deferUnloadedCivicTarget(frame, i, hubId, { training: true })) {
            if (sim._civReclaimCooldown) sim._civReclaimCooldown[i] = 12 + sim.unitUid[i] % 5;
            return;
        }
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 0.95, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap, WORK_STOP);
        const distW = computeWorldDistBetweenPlane(sim.x[i], sim.y[i], sim.goalX[i], sim.goalY[i]);
        if (distW <= FARM_WORK_REACH_WORLD) {
            const brake = Math.exp(-11.0 * dt);
            sim.vx[i] *= brake;
            sim.vy[i] *= brake;
            sim.stridePhase[i] += dt * 6.8;
            sim.taskTimer[i] -= dt;
            if (sim.taskTimer[i] <= 0) {
                queueOrApplyMutation(sim, state, {
                    type: 'reclaim_farmland',
                    unitIndex: i, unitUid: sim.unitUid[i],
                    factionId: fid,
                    planeX: sim.goalX[i],
                    planeY: sim.goalY[i],
                }, deferStateWrites);
                sim.taskTargetSiteId[i] = null;
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            }
        }
    } else if (tState === SOCIETY_TASK_STATES.CIV_FARMING) {
        stepCropWork(frame, unit, civWorldRad);

    } else if (tState === SOCIETY_TASK_STATES.CIV_REST_HOME || tState === SOCIETY_TASK_STATES.SOCIAL_GATHER) {
        stepSocialBreak(frame, unit);
    }
}
