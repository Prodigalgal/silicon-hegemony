import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES } from '../battlefieldCatalog.js';
import { computeTerrainContourTarget, findContinuousLandPath, hasClearLineOnRaster } from '../continuousPathfinding.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { civilianGaitSpeed, footVelocityBlend, movementDistanceMetres, movementSpeedMetres, speedLimitFactor, strideRadiansPerSecond } from '../unitLocomotion.js';
import { steerAroundUnitSites } from '../navigation/siteNavigation.js';
import { PLANE_HEIGHT_METRES, PLANE_WIDTH_METRES } from '../navigation/planarCourse.js';
import { followWalkingExit, planWalkingExit, sideStep } from './walkingDetour.js';
import { civicDecision, civicWorkRouteKey } from './civicDecisions.js';
import { normalizeAngle, prepareLoadedTurn } from './walkingTurn.js';
import { isInfantryBackpedaling } from '../simulation/infantryAttackFacing.js';
export { normalizeAngle } from './walkingTurn.js';

const _hostileHitScratch = [0, 0, -1, 0];
const _societySteerScratch = [0, 0];

export function findNearbyHostileArmedUnit(sim, ux, uy, warBits, maxRangePlane, cellHead, nextUnit, hashW, hashH) {
    if (!warBits) return null;
    let hx = (ux * hashW) | 0;
    let hy = (uy * hashH) | 0;
    if (hx < 0) hx = 0; else if (hx >= hashW) hx = hashW - 1;
    if (hy < 0) hy = 0; else if (hy >= hashH) hy = hashH - 1;
    const span = Math.max(1, Math.min(4, Math.ceil(maxRangePlane * Math.max(hashW, hashH))));
    const xMin = hx - span < 0 ? 0 : hx - span;
    const xMax = hx + span >= hashW ? hashW - 1 : hx + span;
    const yMin = hy - span < 0 ? 0 : hy - span;
    const yMax = hy + span >= hashH ? hashH - 1 : hy + span;
    const rowLo = sim._unitRowMaskLo;
    const rowHi = sim._unitRowMaskHi;
    const rowFMask = sim._rowFactionMask;
    const cellFMask = sim._cellFactionMask;
    let maskLo = 0;
    let maskHi = 0;
    if (rowLo && rowHi) {
        if (xMin < 30) {
            const hiBit = xMax < 29 ? xMax : 29;
            maskLo = ((1 << (hiBit - xMin + 1)) - 1) << xMin;
        }
        if (xMax >= 30) {
            const loBit = xMin > 30 ? xMin - 30 : 0;
            maskHi = ((1 << (xMax - 30 - loBit + 1)) - 1) << loBit;
        }
    }

    let bestIdx = -1;
    let bestX = 0;
    let bestY = 0;
    let bestD2 = maxRangePlane * maxRangePlane;
    for (let ny = yMin; ny <= yMax; ny += 1) {
        if (rowFMask && (rowFMask[ny] & warBits) === 0) continue;
        if (rowLo && rowHi) {
            const occLo = rowLo[ny] & maskLo;
            const occHi = rowHi[ny] & maskHi;
            if ((occLo | occHi) === 0) continue;
            const rowOff = ny * hashW;
            let bits = occLo;
            while (bits !== 0) {
                const lsb = bits & -bits;
                const nx = 31 - Math.clz32(lsb);
                bits ^= lsb;
                const cIdx = rowOff + nx;
                if (cellFMask && (cellFMask[cIdx] & warBits) === 0) continue;
                let eIdx = cellHead[cIdx];
                while (eIdx >= 0) {
                    if (sim.alive[eIdx] && (warBits & (1 << sim.factionIdx[eIdx])) !== 0) {
                        const er = sim.role[eIdx];
                        if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                            const ex = sim.x[eIdx];
                            const ey = sim.y[eIdx];
                            const dx = ex - ux;
                            const dy = ey - uy;
                            const d2 = dx * dx + dy * dy;
                            if (d2 < bestD2) {
                                bestD2 = d2;
                                bestX = ex;
                                bestY = ey;
                                bestIdx = eIdx;
                            }
                        }
                    }
                    eIdx = nextUnit[eIdx];
                }
            }
            bits = occHi;
            while (bits !== 0) {
                const lsb = bits & -bits;
                const nx = 30 + (31 - Math.clz32(lsb));
                bits ^= lsb;
                const cIdx = rowOff + nx;
                if (cellFMask && (cellFMask[cIdx] & warBits) === 0) continue;
                let eIdx = cellHead[cIdx];
                while (eIdx >= 0) {
                    if (sim.alive[eIdx] && (warBits & (1 << sim.factionIdx[eIdx])) !== 0) {
                        const er = sim.role[eIdx];
                        if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                            const ex = sim.x[eIdx];
                            const ey = sim.y[eIdx];
                            const dx = ex - ux;
                            const dy = ey - uy;
                            const d2 = dx * dx + dy * dy;
                            if (d2 < bestD2) {
                                bestD2 = d2;
                                bestX = ex;
                                bestY = ey;
                                bestIdx = eIdx;
                            }
                        }
                    }
                    eIdx = nextUnit[eIdx];
                }
            }
        } else {
            const rowOff = ny * hashW;
            for (let nx = xMin; nx <= xMax; nx += 1) {
                let eIdx = cellHead[rowOff + nx];
                while (eIdx >= 0) {
                    if (sim.alive[eIdx] && (warBits & (1 << sim.factionIdx[eIdx])) !== 0) {
                        const er = sim.role[eIdx];
                        if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                            const ex = sim.x[eIdx];
                            const ey = sim.y[eIdx];
                            const dx = ex - ux;
                            const dy = ey - uy;
                            const d2 = dx * dx + dy * dy;
                            if (d2 < bestD2) {
                                bestD2 = d2;
                                bestX = ex;
                                bestY = ey;
                                bestIdx = eIdx;
                            }
                        }
                    }
                    eIdx = nextUnit[eIdx];
                }
            }
        }
    }
    if (bestIdx < 0) return null;
    _hostileHitScratch[0] = bestX;
    _hostileHitScratch[1] = bestY;
    _hostileHitScratch[2] = bestIdx;
    _hostileHitScratch[3] = bestD2;
    return _hostileHitScratch;
}



export function steerUnitToward(sim, i, tx, ty, speed, dt, isCellPassable, terrainCost, RW, RH, campaignMap = null, arrivalRadius = 0.0014, keepFacing = false, hurrying = false) {
    const ux = sim.x[i];
    const uy = sim.y[i];
    const fdx = tx - ux;
    const fdy = ty - uy;
    const finalDistSq = fdx * fdx + fdy * fdy;
    const finalDist = Math.sqrt(finalDistSq);

    // 若直线被山脉/海湾阻隔，无论远近均启用连续陆路 A* 寻路（复用全局走廊 LRU 缓存）与等高线切向绕行，彻底消除工人/群众/民兵卡山！
    let steerX = tx;
    let steerY = ty;
    let steeringArrivalRadius = arrivalRadius;
    const raster = campaignMap ? getBaseMapRaster(campaignMap) : null;
    let targetUnreachable = false;
    const terrainRevision = campaignMap?.sandboxTerrainRevision ?? 0;
    let currentPath = sim._societyPathByUnit?.get(i);
    if (currentPath && campaignMap && (currentPath.terrainRevision ?? 0) !== terrainRevision) {
        sim._societyPathByUnit.delete(i);
        sim._sitePathByUnit?.delete(i);
        currentPath = null;
    }
    const siteDetour = !hurrying && (currentPath?.siteDetour || currentPath?.harvestDetour);
    const exit = followWalkingExit(sim, i, currentPath, tx, ty, hurrying);
    if (exit) {
        [steerX, steerY] = exit;
        steeringArrivalRadius = 0.000025;
    } else if (campaignMap && raster && (finalDist > arrivalRadius || siteDetour)) {
        if (!sim._societyPathByUnit) {
            sim._societyPathByUnit = new Map();
        }
        let cached = sim._societyPathByUnit.get(i);
        const targetChanged = !cached || (hurrying && (cached.siteDetour || cached.harvestDetour))
            || ((cached.tx - tx) * (cached.tx - tx) + (cached.ty - ty) * (cached.ty - ty)) > (siteDetour ? 1e-10 : 0.000144);
        const needsReplan = targetChanged || (cached.unreachable && sim.simTimeSec >= (cached.retryAtSec || 0));
        if (needsReplan) {
            if (!hasClearLineOnRaster(raster, ux, uy, tx, ty, 0.55)) {
                if (sim._stepAstarBudget === undefined || sim._stepAstarBudget > 0) {
                    if (sim._stepAstarBudget !== undefined) sim._stepAstarBudget -= 1;
                    const pathRes = findContinuousLandPath(campaignMap, ux, uy, tx, ty, { maxExpansions: 9000 });
                    if (pathRes.ok && Array.isArray(pathRes.waypoints) && pathRes.waypoints.length >= 2) {
                        cached = { tx, ty, waypoints: pathRes.waypoints, wpIdx: 1, unreachable: false, terrainRevision };
                        sim._societyPathByUnit.set(i, cached);
                    } else {
                        cached = { tx, ty, waypoints: null, wpIdx: 0, unreachable: true, terrainRevision, retryAtSec: sim.simTimeSec + 2.5 };
                        sim._societyPathByUnit.set(i, cached);
                    }
                } else {
                    // 预算暂时耗尽：不缓存假失败，本拍沿山脚等高线切向平滑滑行，下拍自动接力算路！
                    const contour = computeTerrainContourTarget(raster, ux, uy, tx, ty, i, _societySteerScratch);
                    steerX = contour[0];
                    steerY = contour[1];
                    cached = null;
                }
            } else if (cached) {
                sim._societyPathByUnit.delete(i);
                cached = null;
            }
        }
        if (cached?.waypoints && cached.wpIdx < cached.waypoints.length) {
            let wp = cached.waypoints[cached.wpIdx];
            const waypointReachSq = cached.siteDetour || cached.harvestDetour ? 0.00000025 : 1e-7;
            while (
                cached.wpIdx < cached.waypoints.length - 1
                && ((wp[0] - ux) * (wp[0] - ux) + (wp[1] - uy) * (wp[1] - uy)) < waypointReachSq
                && (siteDetour || hasClearLineOnRaster(raster, ux, uy, ...cached.waypoints[cached.wpIdx + 1], 0))
            ) {
                cached.wpIdx += 1;
                wp = cached.waypoints[cached.wpIdx];
            }
            steerX = wp[0];
            steerY = wp[1];
            if (cached.wpIdx < cached.waypoints.length - 1) {
                steeringArrivalRadius = Math.min(arrivalRadius, 0.00010);
            }
        } else if (cached?.unreachable) {
            targetUnreachable = true;
            const contour = computeTerrainContourTarget(raster, ux, uy, tx, ty, i, _societySteerScratch);
            steerX = contour[0];
            steerY = contour[1];
        }
    }
    if (!siteDetour) {
        const point = steerAroundUnitSites(sim, i, ux, uy, steerX, steerY);
        if (point) {
            [steerX, steerY] = point;
            steeringArrivalRadius = Math.min(steeringArrivalRadius, 0.00008);
        }
    }

    const dx = steerX - ux;
    const dy = steerY - uy;
    const d2 = dx * dx + dy * dy;
    let desVx = 0;
    let desVy = 0;
    const loaded = !keepFacing && !hurrying && !!sim.carryKind?.[i];
    const pivoting = loaded && d2 > steeringArrivalRadius * steeringArrivalRadius
        && prepareLoadedTurn(sim, i, Math.atan2(dx * PLANE_WIDTH_METRES, dy * PLANE_HEIGHT_METRES), dt);
    if (pivoting && !sim.vx[i] && !sim.vy[i]) return finalDist;
    if (!pivoting && d2 > steeringArrivalRadius * steeringArrivalRadius) {
        const d = Math.sqrt(d2);
        const rampDist = steeringArrivalRadius < 0.0008 ? 0.0018 : 0.0055;
        const rampFloor = steeringArrivalRadius < 0.0008 ? 0.30 : 0.22;
        const arriveRamp = d < rampDist ? (rampFloor + (1 - rampFloor) * (d / rampDist)) : 1;
        const scale = (speed * arriveRamp) / d;
        // Use the destination, not a nearby path corner, to choose the gait.
        const remaining = movementDistanceMetres(fdx, fdy);
        const pace = civilianGaitSpeed(sim, i, hurrying, remaining);
        const limit = steerX === tx && steerY === ty ? Math.min(pace, remaining / (dt + 0.18)) : pace;
        const gait = speedLimitFactor(dx * scale, dy * scale, limit);
        desVx = dx * scale * gait;
        desVy = dy * scale * gait;
    }

    // 零数组分配内联 grid 索引（替代 planeToGrid）
    let gx = (ux * RW) | 0;
    let gy = (uy * RH) | 0;
    if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
    if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
    const tCost = terrainCost[gy * RW + gx];
    const tFactor = Number.isFinite(tCost) ? Math.max(0.65, Math.min(1, 1.0 / tCost)) : 0.75;
    const isBraking = pivoting || d2 <= steeringArrivalRadius * steeringArrivalRadius;
    const accelAlpha = footVelocityBlend(sim, i, desVx * tFactor - sim.vx[i],
        desVy * tFactor - sim.vy[i], dt, 1 - Math.exp(-(isBraking ? 10.5 : 8.2) * dt), tFactor);
    const nvx = sim.vx[i] + (desVx * tFactor - sim.vx[i]) * accelAlpha;
    const nvy = sim.vy[i] + (desVy * tFactor - sim.vy[i]) * accelAlpha;
    sim.vx[i] = nvx;
    sim.vy[i] = nvy;

    const nx = ux + nvx * dt;
    const ny = uy + nvy * dt;
    if (isCellPassable(nx, ny)) {
        sim.x[i] = nx;
        sim.y[i] = ny;
    } else if (isCellPassable(nx, uy)) {
        sim.x[i] = nx;
        sim.vy[i] = 0;
    } else if (isCellPassable(ux, ny)) {
        sim.y[i] = ny;
        sim.vx[i] = 0;
    } else {
        sideStep(sim, i, isCellPassable, dt);
        sim._societyPathByUnit?.delete(i);
    }

    // 社会单位防山脚卡死脱困检测：若持续 >1.35s 原地受阻于山脚或跨海目标，主动退向开阔格并重选可达任务！
    if (sim._unitStallSec && sim._unitProgX && sim._unitProgY && finalDist > arrivalRadius * 2.5) {
        const pdx = sim.x[i] - sim._unitProgX[i];
        const pdy = sim.y[i] - sim._unitProgY[i];
        if (movementSpeedMetres(pdx, pdy) >= 0.38) {
            sim._unitStallSec[i] = 0;
            sim._unitProgX[i] = sim.x[i];
            sim._unitProgY[i] = sim.y[i];
        } else {
            sim._unitStallSec[i] += dt;
            if (sim._unitStallSec[i] >= 1.35) {
                sim._unitStallSec[i] = 0;
                sim._unitProgX[i] = sim.x[i];
                sim._unitProgY[i] = sim.y[i];
                sim._societyPathByUnit?.delete(i);
                if (raster?.regionGrid && !targetUnreachable && !hurrying) {
                    planWalkingExit(sim, i, raster, tx, ty, isCellPassable);
                }
                if (targetUnreachable && sim.taskState) {
                    // Don't dispatch the same idle worker down an unchanged blocked route.
                    const targetId = sim.taskTargetSiteId?.[i];
                    const task = sim.taskState[i];
                    if (targetId && sim.role[i] === BATTLEFIELD_ROLES.WORKER && !sim.workMaterialOrdersByUnit?.has(i)
                        && task === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR) {
                        civicDecision(sim, i, { reason: 'work_route_cut', next: 'seek_available_work', targetId,
                            routeRevision: civicWorkRouteKey(sim._lastStateRef) });
                    }
                    sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                    if (sim.taskTargetSiteId) sim.taskTargetSiteId[i] = null;
                }
            }
        }
    }

    const vxNow = sim.vx[i];
    const vyNow = sim.vy[i];
    const speedMetres = movementSpeedMetres(vxNow, vyNow);
    if (speedMetres > 0.13) {
        if (!keepFacing && !pivoting) {
            const moveYaw = Math.atan2(vxNow * PLANE_WIDTH_METRES, vyNow * PLANE_HEIGHT_METRES);
            const turn = normalizeAngle(moveYaw - sim.yaw[i]) * (1 - Math.exp(-8 * dt));
            sim.yaw[i] = normalizeAngle(sim.yaw[i] + (loaded ? Math.max(-3 * dt, Math.min(3 * dt, turn)) : turn));
        }
        const direction = keepFacing && isInfantryBackpedaling(sim.yaw[i], vxNow, vyNow) ? -1 : 1;
        sim.stridePhase[i] += direction * dt * strideRadiansPerSecond(speedMetres);
    }
    return finalDist;
}
