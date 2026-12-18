/**
 * @file fieldCoverConstruction.js
 * @description 野战掩体全单位协作修建系统：
 * - 允许所有己方地面单位（步兵、弓兵、重骑、坦克乘员、火炮、防空、队长、工兵、民兵、群众、工人）
 *   主动修建或抢修附近己方野战掩体（城墙、木栅、沙包墙、沙袋掩体、混凝土掩体）；
 * - 严格与「仅工人可修建的地雷」区分：地雷不在此模块处理；
 * - 无施工/受损掩体时 O(1) 零分配短路返回，对 60 FPS 热路径零负担。
 */

import {
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    SOCIETY_TASK_STATES,
    UNIT_INTENT_KINDS,
} from './battlefieldCatalog.js';
import { FIELD_COVER_PROFILES } from './fieldCoverProfiles.js';
import { IMPACT_KINDS } from './projectilePool.js';
import { computeWorldDistBetweenPlane, getSiteSolidWorldRadius } from '../sovereignty/worldSiteCatalog.js';
import { siteFootprintDistance } from '../sovereignty/worldSiteGeometry.js';
import { getPerimeterWorkPoint } from './society/societySiteJobs.js';
import { queueOrApplyMutation } from './society/societyMutations.js';
import { normalizeAngle, steerUnitToward } from './society/societyLocalMovement.js';
import { METRES_PER_WORLD_UNIT } from '../physicalScale.js';

const MAX_ASSIST_BUILDERS_PER_COVER = 6;
const COVER_ASSIST_SEARCH_RANGE_PLANE = 0.14;
const COVER_ASSIST_INTERVAL_SEC = 0.95;

export function isFieldCoverSiteKind(kind) {
    return Boolean(kind && FIELD_COVER_PROFILES[kind]);
}

/**
 * 零分配 O(1) 热路径预检：判断当前阵营是否有可协作施工掩体或该单位需清理旧掩体目标。
 */
export function canAssistFieldCoverNow(sim, state, fid, i) {
    const byFac = sim._siteIndex?.coverWorkByFaction;
    if (byFac && byFac.size > 0) {
        const list = byFac.get(fid);
        if (list && list.length > 0) return true;
    }
    const tid = sim.taskTargetSiteId?.[i];
    return Boolean(tid && FIELD_COVER_PROFILES[state?.worldSites?.byId?.[tid]?.kind]);
}

export function siteNeedsFieldCoverWork(site, factionId) {
    if (!site || !factionId || !FIELD_COVER_PROFILES[site.kind]) return false;
    if (site.ownerFactionId !== factionId || site.status === 'ruined') return false;
    if (site.status === 'constructing') return true;
    const maxHp = Number(site.maxHp) || 200;
    const curHp = Number.isFinite(site.hp) ? site.hp : maxHp;
    return curHp < maxHp - 2;
}

function getCoverWorkPowerForRole(role) {
    if (role === BATTLEFIELD_ROLES.WORKER || role === BATTLEFIELD_ROLES.PIONEER) return 1.25;
    if (role === BATTLEFIELD_ROLES.MILITIA || role === BATTLEFIELD_ROLES.CIVILIAN) return 0.85;
    return 0.95;
}

/**
 * 为任意己方单位选择附近可协作修建/抢修的野战掩体（若当前已指派且仍需施工则优先续建）。
 */
export function pickFriendlyFieldCoverWorkSite(sim, state, fid, i, ux, uy, maxRangePlane = COVER_ASSIST_SEARCH_RANGE_PLANE) {
    const coverList = sim._siteIndex?.coverWorkByFaction?.get(fid);
    if (!coverList || coverList.length === 0) {
        if (sim.taskTargetSiteId?.[i] && isFieldCoverSiteKind(state?.worldSites?.byId?.[sim.taskTargetSiteId[i]]?.kind)) {
            sim.taskTargetSiteId[i] = null;
            if (sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR || sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE) {
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            }
        }
        return null;
    }

    const counts = sim._coverBuilderCounts;
    const canBuildLineWork = sim.role[i] === BATTLEFIELD_ROLES.PIONEER || sim.role[i] === BATTLEFIELD_ROLES.WORKER;
    const curTargetId = sim.taskTargetSiteId?.[i] || null;
    if (curTargetId) {
        const curSite = state?.worldSites?.byId?.[curTargetId];
        if (siteNeedsFieldCoverWork(curSite, fid) && (curSite.defensiveLineId == null || canBuildLineWork)) {
            const dx = curSite.planeX - ux;
            const dy = curSite.planeY - uy;
            if (dx * dx + dy * dy <= (maxRangePlane * 1.35) ** 2) {
                if (counts) counts.set(curSite.id, (counts.get(curSite.id) || 0) + 1);
                return curSite;
            }
        } else if (curSite && isFieldCoverSiteKind(curSite.kind)) {
            sim.taskTargetSiteId[i] = null;
            if (sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR || sim.taskState[i] === SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE) {
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
            }
        }
    }

    let bestSite = null;
    let bestScore = Infinity;
    const maxD2 = maxRangePlane * maxRangePlane;
    for (let k = 0; k < coverList.length; k += 1) {
        const s = coverList[k];
        if (!siteNeedsFieldCoverWork(s, fid)) continue;
        if (s.defensiveLineId != null && !canBuildLineWork) continue;
        const assigned = counts ? (counts.get(s.id) || 0) : 0;
        if (assigned >= MAX_ASSIST_BUILDERS_PER_COVER) continue;
        const dx = s.planeX - ux;
        const dy = s.planeY - uy;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxD2) continue;
        const d = Math.sqrt(d2);
        // 优先修建尚未落成的掩体蓝图，其次抢修受损掩体
        const score = d + (s.status === 'constructing' ? 0 : 0.035) + assigned * 0.008;
        if (score < bestScore) {
            bestScore = score;
            bestSite = s;
        }
    }
    if (bestSite) {
        sim.taskTargetSiteId[i] = bestSite.id;
        if (counts) counts.set(bestSite.id, (counts.get(bestSite.id) || 0) + 1);
    }
    return bestSite;
}

/**
 * 推进任意单位对野战掩体的建造/抢修：
 * - 正规军（outVel !== null）写入目标速度 `outVel.vx / outVel.vy`；
 * - 民兵/平民（steerArgs !== null）直接调用 `steerUnitToward` 移动；
 * - 到达掩体边沿后停步面向掩体施工，周期触发火花特效并推进建造进度，完工后自动释放状态。
 */
export function stepUnitAssistFieldCoverBuild({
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
    raster = null,
    outVel = null,
    steerArgs = null,
    maxRangePlane = COVER_ASSIST_SEARCH_RANGE_PLANE,
}) {
    const coverSite = pickFriendlyFieldCoverWorkSite(sim, state, fid, i, ux, uy, maxRangePlane);
    if (!coverSite) return false;

    const unitWorldRad = spec?.worldRadius || 0.085;
    const footprint = sim._siteIndex?.footprintsById?.get(coverSite.id) || null;
    const distToEdge = footprint
        ? siteFootprintDistance(footprint, ux, uy)
        : Math.max(0, computeWorldDistBetweenPlane(ux, uy, coverSite.planeX, coverSite.planeY) - getSiteSolidWorldRadius(coverSite.kind, coverSite));
    const reachW = unitWorldRad + 0.34;

    if (distToEdge > reachW) {
        const [wx, wy] = getPerimeterWorkPoint(coverSite, footprint, ux, uy, i, unitWorldRad, 0.08, raster);
        // 协建从工地附近库存扣料，只有实际携带材料的单位才在搬运。
        sim.taskState[i] = sim.carryKind[i] === CARRY_KINDS.MATERIALS
            ? SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE : SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
        if (outVel) {
            outVel.metres = (distToEdge - reachW) * METRES_PER_WORLD_UNIT;
            outVel.urgentWork = coverSite.defensiveLineId != null && sim.role[i] === BATTLEFIELD_ROLES.PIONEER;
            const nav = sim._steerViaUnitPath(state.campaignMap, i, ux, uy, wx, wy, false, raster);
            const dx = nav[0] - ux;
            const dy = nav[1] - uy;
            const d = Math.hypot(dx, dy);
            if (d > 1e-6) {
                const spd = (spec?.speed || 0.011) * 0.96;
                outVel.vx = (dx / d) * spd;
                outVel.vy = (dy / d) * spd;
            } else {
                outVel.vx = 0;
                outVel.vy = 0;
            }
            outVel.holdToFire = false;
        } else if (steerArgs) {
            steerUnitToward(
                sim,
                i,
                wx,
                wy,
                (spec?.speed || 0.011) * 0.96,
                dt,
                steerArgs.isCellPassable,
                steerArgs.terrainCost,
                steerArgs.RW,
                steerArgs.RH,
                state.campaignMap,
                0.0008,
            );
        }
        return true;
    }

    // 已抵达掩体周边：驻足面向掩体就地筑墙/堆沙包，持续推进完工！
    sim.taskState[i] = SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
    if (outVel) {
        outVel.vx = 0;
        outVel.vy = 0;
        outVel.holdToFire = true;
    } else {
        sim.vx[i] *= 0.62;
        sim.vy[i] *= 0.62;
    }
    const faceYaw = Math.atan2(coverSite.planeX - ux, coverSite.planeY - uy);
    sim.yaw[i] = normalizeAngle(sim.yaw[i] + normalizeAngle(faceYaw - sim.yaw[i]) * Math.min(1, dt * 11));
    sim.stridePhase[i] += dt * 13.5;
    sim.taskTimer[i] += dt;
    if (sim.taskTimer[i] >= COVER_ASSIST_INTERVAL_SEC) {
        sim.taskTimer[i] = 0;
        const mode = coverSite.status === 'constructing' ? 'build' : 'repair';
        const power = getCoverWorkPowerForRole(sim.role[i]);
        sim.emitIntent?.(i, UNIT_INTENT_KINDS.WORK_BUILD, 1.5);
        sim.projectiles?.spawnImpact({
            kind: IMPACT_KINDS.SPARK,
            factionIdx: fIdx,
            x: ux + (coverSite.planeX - ux) * 0.55,
            y: uy + (coverSite.planeY - uy) * 0.55,
            z: 0.004,
            duration: 0.30,
            radius: 0.004,
        });
        queueOrApplyMutation(sim, state, {
            type: 'worker_site_progress',
            factionId: fid,
            siteId: coverSite.id,
            unitIndex: i,
            unitUid: sim.unitUid[i],
            mode,
            power,
            laborSeconds: mode === 'build' ? COVER_ASSIST_INTERVAL_SEC : null,
            nowSec: sim.simTimeSec,
        }, deferStateWrites);
        if (!siteNeedsFieldCoverWork(coverSite, fid)) {
            sim.taskTargetSiteId[i] = null;
            sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        }
    }
    return true;
}
