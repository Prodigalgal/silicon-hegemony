import { findContinuousLandPath, hasClearLandLine, isPassablePlanePoint, isSeaPlanePoint } from '../continuousPathfinding.js';
import {
    stepRoadConvoyRoute,
    computeSmoothBrakeFactor,
    emitCurbsideUnloadCrates,
    resolveConvoyCurbsideStopSpec,
    sendRoadConvoyToParkingLot,
    validateRoadWaypointsOnDryLand,
} from './convoyRoadMotion.js';
import { BATTLEFIELD_ROLES, MAX_UNITS_PER_FACTION, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { releaseParatrooperFromPlane } from './airborneDrops.js';
import { collectFactionCentralAirHubs, findNearestOperationalAirbase } from './logisticsFacilities.js';
import { recordTransportVehicleDestroyed } from '../transportFleet.js';
import { currentFieldPayload, setFieldPayload } from './fieldAmmunition.js';
import { spawnAirdropSupplyCrates } from './fieldSupplyCrates.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { startFerryDisembarkation } from './troopFerry.js';
import { getBaseMapRaster, planeToGrid } from '../../sovereignty/sovereigntyRaster.js';
import { ensureFactionStats } from '../societyLifecycleSim.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { dispatchLastMileDistributionTrucks } from './supplyConvoyDispatch.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';
import { computeAirbaseRunwayPlan } from '../aviation/airbaseRunwayGeometry.js';
import { beginRoadShipmentRecovery, closeSettlementShipment, holdShipmentForWarehouseSpace } from './settlementCargo.js';
import { stepConvoyCargoHandling } from './convoyCargoHandling.js';
import { advanceAirLeg, updateAirConvoyKinematics } from './airConvoyMotion.js';
import { stepSurfaceConvoyRoute } from './surfaceConvoyMotion.js';
import { beginSupplyReturn, isSurfaceSupply, stepSurfaceSupplyStop } from './surfaceSupplyStop.js';

export { updateAirConvoyKinematics } from './airConvoyMotion.js';

function syncFerryPassengers(convoy, sim) {
    for (const unit of convoy.carriedUnitIndices ?? []) {
        if (unit < 0 || unit >= sim.capacity || !sim.alive[unit] || sim.embarkedFerryId?.[unit] !== convoy.id) continue;
        sim.x[unit] = convoy.x;
        sim.y[unit] = convoy.y;
        sim.prevX[unit] = convoy.prevX;
        sim.prevY[unit] = convoy.prevY;
        sim.yaw[unit] = convoy.yaw;
        sim.vx[unit] = sim.vy[unit] = 0;
    }
}

function prepareHarborBackhaul(convoy) {
    const reloadAt = convoy.destHasDock ? convoy.destDockSiteId : null;
    convoy.carryingReturnCargo = Boolean(reloadAt);
    convoy.status = reloadAt ? 'loading' : 'returning';
    convoy.terminalLoadSiteId = reloadAt;
    convoy.resumeAfterLoading = reloadAt ? 'returning' : null;
    convoy.flightLeg = 'returning';
    convoy.waypoints = [...convoy.outboundSeaWaypoints].reverse();
    convoy.waypointIdx = 1;
}

/**
 * 实时计算并同步空中运输机的三维飞行高度（z）、俯仰角（pitch）与横滚角（roll）：
 * - 起飞段（机场跑道）：抬头爬升（pitch < 0），高度 0.002 -> 0.036；
 * - 空投任务去程：全程保持高空巡航掠过空投区投箱，绝不在野地降落；
 * - 返航/机场间货运进近段：仅在飞向已建成机场跑道末段低头下滑（pitch > 0），高度 0.036 -> 0.002！
 */
export function stepOutboundConvoy(c, sim, state, dt, i, deferStateWrites) {
    if (c.status === 'awaiting_payload') return;
    if (c.status === 'enroute') {
        // 若目标绑定的是移动中的军团，实时略微追踪军团长终点：
        // 关键防下水守卫：公路车辆绝不追踪已登船渡海或跨海登岛的军团长！必须校验干地连通性！
        if (
            c.corpsId !== null
            && (c.mode === 'road' || c.airMissionType === 'airdrop')
            && sim.corpsById.has(c.corpsId)
        ) {
            const corps = sim.corpsById.get(c.corpsId);
            const capIdx = corps ? corps.captainIdx : -1;
            if (capIdx >= 0 && sim.alive[capIdx]) {
                const capX = sim.x[capIdx];
                const capY = sim.y[capIdx];
                if (c.airMissionType === 'airdrop') {
                    const lastWp = c.waypoints[c.waypoints.length - 1];
                    lastWp[0] = capX;
                    lastWp[1] = capY;
                    c.targetX = capX;
                    c.targetY = capY;
                    c.dropX = capX;
                    c.dropY = capY;
                } else if (c.mode === 'road') {
                    const capEmbarked = (sim.embarkedFerryId?.[capIdx] ?? -1) >= 0;
                    const capOnDryLand = !capEmbarked
                        && isPassablePlanePoint(state.campaignMap, capX, capY)
                        && !isSeaPlanePoint(state.campaignMap, capX, capY);
                    if (capOnDryLand) {
                        const lastIdx = c.waypoints.length - 1;
                        const prevWp = c.waypoints[Math.max(0, lastIdx - 1)];
                        const lastWp = c.waypoints[lastIdx];
                        if (hasClearLandLine(state.campaignMap, prevWp[0], prevWp[1], capX, capY, 0.28)) {
                            lastWp[0] = capX;
                            lastWp[1] = capY;
                            c.targetX = capX;
                            c.targetY = capY;
                        } else if (
                            Math.hypot(capX - lastWp[0], capY - lastWp[1]) >= 0.022
                            && (sim.simTimeSec - (c._lastCorpsRepathSec || 0)) >= 1.6
                        ) {
                            c._lastCorpsRepathSec = sim.simTimeSec;
                            const repath = findContinuousLandPath(state.campaignMap, c.x, c.y, capX, capY, { maxExpansions: 6000 });
                            if (repath.ok && repath.waypoints.length >= 2 && validateRoadWaypointsOnDryLand(state.campaignMap, repath.waypoints)) {
                                c.waypoints = repath.waypoints;
                                c.waypointIdx = 1;
                                c.targetX = repath.waypoints[repath.waypoints.length - 1][0];
                                c.targetY = repath.waypoints[repath.waypoints.length - 1][1];
                            } else {
                                // 军团已跨海离开本岛：解除追踪，货车停在本岛原定干地终点卸货或返场，绝不下海！
                                c.corpsId = null;
                            }
                        }
                    } else if (capEmbarked) {
                        c.corpsId = null;
                    }
                }
            }
        }
        // 若空运/空投机已处于高空巡航高度（z >= 0.014）但航点仍指向跑道起飞离地点，自动推进到主巡航航段，避免高空折返跑道！
        if (
            c.mode === 'air'
            && c.takeoffRunwayPlan
            && (c.takeoffRunwayPlan.rotationProgress ?? 0.34) === 0.34
            && c.waypointIdx === 1
            && c.waypoints.length >= 3
            && (c.z || 0) >= 0.014
        ) {
            c.waypointIdx = 2;
        }
        const wp = c.waypoints[Math.min(c.waypointIdx, c.waypoints.length - 1)];
        const dx = wp[0] - c.x;
        const dy = wp[1] - c.y;
        const d = Math.hypot(dx, dy);

        // 地面补给车队遇敌主动规避：探测前方 0.028 内是否有活跃敌军武装，若有则减速侧绕或暂避交火区
        c.evading = false;
        let evadeShiftX = 0;
        let evadeShiftY = 0;
        if (c.mode === 'road' && sim.warMask && sim.cellHead && sim.nextUnit) {
            const cWarMask = sim.warMask[c.factionIdx] || 0;
            if (cWarMask !== 0) {
                const chx = Math.max(0, Math.min(sim.hashW - 1, Math.floor(c.x * sim.hashW)));
                const chy = Math.max(0, Math.min(sim.hashH - 1, Math.floor(c.y * sim.hashH)));
                let threatX = NaN;
                let threatY = NaN;
                let threatD2 = 0.028 * 0.028;
                for (let dyCell = -2; dyCell <= 2; dyCell += 1) {
                    const ny = chy + dyCell;
                    if (ny < 0 || ny >= sim.hashH) continue;
                    const rowOff = ny * sim.hashW;
                    for (let dxCell = -2; dxCell <= 2; dxCell += 1) {
                        const nx = chx + dxCell;
                        if (nx < 0 || nx >= sim.hashW) continue;
                        let u = sim.cellHead[rowOff + nx];
                        while (u >= 0) {
                            if (sim.alive[u] && (cWarMask & (1 << sim.factionIdx[u])) !== 0) {
                                const ur = sim.role[u];
                                if (ur !== BATTLEFIELD_ROLES.WORKER && ur !== BATTLEFIELD_ROLES.CIVILIAN) {
                                    const tdx = sim.x[u] - c.x;
                                    const tdy = sim.y[u] - c.y;
                                    const td2 = tdx * tdx + tdy * tdy;
                                    if (td2 < threatD2) {
                                        threatD2 = td2;
                                        threatX = sim.x[u];
                                        threatY = sim.y[u];
                                    }
                                }
                            }
                            u = sim.nextUnit[u];
                        }
                    }
                }
                if (Number.isFinite(threatX)) {
                    c.evading = true;
                    const awayX = c.x - threatX;
                    const awayY = c.y - threatY;
                    const awayD = Math.max(1e-4, Math.hypot(awayX, awayY));
                    evadeShiftX = (awayX / awayD) * c.speed * 0.48 * dt;
                    evadeShiftY = (awayY / awayD) * c.speed * 0.48 * dt;
                }
            }
        }

        const isFinalWp = c.waypointIdx + 1 >= c.waypoints.length;
        // 缺油只能低速蠕行，直到在城区仓库补满油箱才恢复常规巡航。
        const fuelPenalty = c.fuelStarved ? 0.45 : 1.0;
        const baseSpeed = c.speed * (c.evading ? 0.35 : 1.0) * fuelPenalty;
        // Fixed-wing transports build airspeed during the takeoff roll.
        const airborneCruise = (Number(c.z) || 0) >= 0.014;
        const previousAccel = Number.isFinite(c._accelFrac) ? c._accelFrac : 0.24;
        const airAcceleration = airborneCruise ? 1 : 1 - (1 - previousAccel) * Math.exp(-2.2 * dt);
        if (c.mode === 'air') c._accelFrac = airAcceleration;
        const baseStepDist = baseSpeed * airAcceleration * dt;
        const worldDist = Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
        const worldPerPlane = d > 1e-6 ? (worldDist / d) : SANDTABLE_WORLD_W;

        let stopWorldDist = 0;
        let brakeZoneWorld = 0;
        if (isFinalWp || c.mode !== 'air') {
            const lastPoint = c.waypoints.at(-1);
            if (c.mode === 'air' && c.landingRunwayPlan) {
                stopWorldDist = 0.16;
                brakeZoneWorld = 0.65;
            } else {
                const stopSpec = resolveConvoyCurbsideStopSpec(c, state, lastPoint);
                stopWorldDist = stopSpec.stopWorldDist;
                brakeZoneWorld = stopSpec.brakeZoneWorld;
            }
        }
        const remainWorld = Math.max(0, worldDist - stopWorldDist);
        const brakeFactor = isFinalWp ? computeSmoothBrakeFactor(remainWorld, brakeZoneWorld) : 1.0;
        const motionFrac = Math.min(airAcceleration, brakeFactor);
        const effSpeed = baseSpeed * motionFrac;
        const stepDist = effSpeed * dt;
        const stepWorld = stepDist * worldPerPlane;

        const isSurface = c.mode === 'road' || c.mode === 'rail' || c.mode === 'sea';
        if (isSurface) {
            const result = c.mode === 'road'
                ? stepRoadConvoyRoute(state, c, dt, { stopWorldDist, speedFactor: Math.min(c.evading ? 0.35 : 1, fuelPenalty),
                    evadeX: evadeShiftX, evadeY: evadeShiftY })
                : stepSurfaceConvoyRoute(state, c, dt, stopWorldDist);
            if (result === 'moving') {
                if (c.mode === 'sea') syncFerryPassengers(c, sim);
                return;
            }
            if (result === 'blocked' || result === 'unreachable') {
                if (isSurfaceSupply(c)) return beginSupplyReturn(sim, state, c);
                if (c.mode === 'road' && (beginRoadShipmentRecovery(sim, c, 'route_blocked')
                    || sendRoadConvoyToParkingLot(sim, state, c))) return;
                closeSettlementShipment(sim, state, c, deferStateWrites, { action: 'release', reason: 'route_blocked' });
                if (c.mode === 'sea' && c.carriedUnitIndices?.length) {
                    startFerryDisembarkation(sim, state, c);
                    return;
                }
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
                return;
            }
        }
        if (!isSurface && !isFinalWp && d <= Math.max(baseStepDist * 1.12, 0.0012)) {
            c.waypointIdx += 1;
            const nextWp = c.waypoints[c.waypointIdx];
            advanceAirLeg(c, nextWp, baseSpeed * c._accelFrac, dt, false);
        } else if (isSurface || (isFinalWp && remainWorld <= stepWorld + 0.02)) {
            if (!isSurface && remainWorld > 0.02 && d > 1e-6) {
                const adv = Math.min(stepDist, remainWorld / worldPerPlane);
                const candX = c.x + (dx / d) * adv;
                const candY = c.y + (dy / d) * adv;
                if (c.mode === 'air' || c.mode === 'sea' || isPassablePlanePoint(state.campaignMap, candX, candY)) {
                    c.x = candX;
                    c.y = candY;
                }
            }

            c.vx = 0;
            c.vy = 0;
            c._accelFrac = 0.18;
            c.moveSpeedRatio = 0;

            if (c.mode === 'air' && c.airMissionType === 'paratroop_drop') {
                // 空降机飞抵目标点：若舱内仍有未投完士兵，立刻切入转圈巡航投放（orbit_drop），直到全员跳伞完毕再返航！
                if (Array.isArray(c.carriedUnitIndices) && c.carriedUnitIndices.length > 0) {
                    releaseParatrooperFromPlane(sim, state, c);
                    c.dropCooldownSec = c.dropIntervalSec || 0.42;
                }
                if (Array.isArray(c.carriedUnitIndices) && c.carriedUnitIndices.length > 0) {
                    c.status = 'orbit_drop';
                    c.orbitAngle = Math.atan2(c.y - (c.dropY ?? c.targetY), c.x - (c.dropX ?? c.targetX));
                } else {
                    c.droppedCrates = true;
                    const nearestAb = findNearestOperationalAirbase(state, c.factionId, c.x, c.y);
                    if (nearestAb) {
                        const landPlan = computeAirbaseRunwayPlan(nearestAb, state.campaignMap, c.x, c.y, { forTakeoff: false });
                        c.status = 'returning';
                        c.flightLeg = 'returning';
                        c.landingAirbaseSiteId = nearestAb.id;
                        c.landingRunwayPlan = landPlan;
                        c.returnOriginX = c.x;
                        c.returnOriginY = c.y;
                        c.targetX = landPlan ? landPlan.rolloutStopPt[0] : nearestAb.planeX;
                        c.targetY = landPlan ? landPlan.rolloutStopPt[1] : nearestAb.planeY;
                        c.waypoints = landPlan
                            ? [[c.x, c.y], landPlan.approachFix, landPlan.touchdownPt, landPlan.rolloutStopPt]
                            : [[c.x, c.y], [nearestAb.planeX, nearestAb.planeY]];
                        c.waypointIdx = 1;
                    } else {
                        recordTransportVehicleDestroyed(sim, c);
                        c.status = 'crashing';
                        c.crashAgeSec = 0;
                        c.vx = Math.sin(c.yaw || 0) * c.speed * 0.7;
                        c.vy = Math.cos(c.yaw || 0) * c.speed * 0.7;
                        c.vz = -0.012;
                    }
                }
                sim.summaryRevision += 1;
            } else if (c.mode === 'air' && c.airMissionType === 'airdrop') {
                // 空投运输机抵达目标空域：高空打开尾舱释放实体降落伞物资箱，绝不降落野地，随即调头返航最近己方机场！
                c.droppedCrates = true;
                spawnAirdropSupplyCrates(sim, state, {
                    factionId: c.factionId,
                    factionIdx: c.factionIdx,
                    dropX: c.x,
                    dropY: c.y,
                    releaseZ: Math.max(0.024, Number.isFinite(c.z) ? c.z : 0.034),
                    cargoScale: c.cargoScale,
                    cargoKind: c.cargoKind,
                    ammoPayloadByResource: currentFieldPayload(c),
                    purpose: c.purpose,
                });
                setFieldPayload(c, {});
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.RESUPPLY,
                    factionIdx: c.factionIdx,
                    x: c.x,
                    y: c.y,
                    z: Math.max(0.020, Number.isFinite(c.z) ? c.z : 0.034),
                    duration: 1.0,
                    radius: 0.013,
                });
                const nearestAb = findNearestOperationalAirbase(state, c.factionId, c.x, c.y);
                if (nearestAb) {
                    const landPlan = computeAirbaseRunwayPlan(nearestAb, state.campaignMap, c.x, c.y, { forTakeoff: false });
                    c.status = 'returning';
                    c.flightLeg = 'returning';
                    c.landingAirbaseSiteId = nearestAb.id;
                    c.landingRunwayPlan = landPlan;
                    c.returnOriginX = c.x;
                    c.returnOriginY = c.y;
                    c.targetX = landPlan ? landPlan.rolloutStopPt[0] : nearestAb.planeX;
                    c.targetY = landPlan ? landPlan.rolloutStopPt[1] : nearestAb.planeY;
                    c.waypoints = landPlan
                        ? [[c.x, c.y], landPlan.approachFix, landPlan.touchdownPt, landPlan.rolloutStopPt]
                        : [[c.x, c.y], [nearestAb.planeX, nearestAb.planeY]];
                    c.waypointIdx = 1;
                } else {
                    recordTransportVehicleDestroyed(sim, c);
                    c.status = 'crashing';
                    c.crashAgeSec = 0;
                    c.vx = Math.sin(c.yaw || 0) * c.speed * 0.7;
                    c.vy = Math.cos(c.yaw || 0) * c.speed * 0.7;
                    c.vz = -0.012;
                }
                sim.summaryRevision += 1;
            } else if (c.mode === 'sea' && (c.purpose === 'ferry_troops' || c.purpose === 'ferry_pioneer')) {
                startFerryDisembarkation(sim, state, c);
            } else {
                c.status = 'unloading';
                c.payloadDelivered = false;
                c.unloadTimerSec = c.mode === 'air'
                    ? 1.25
                    : (c.mode === 'sea' ? 1.55 : (c.purpose === 'supply' ? 2.8 : 1.65));
                if (isSurfaceSupply(c)) return stepSurfaceSupplyStop(sim, state, c);
                if (c.mode === 'air') {
                    c.z = 0.0005;
                    c.pitch = 0;
                    c.roll = 0;
                    c.vx = 0;
                    c.vy = 0;
                    if (c.landingRunwayPlan) {
                        c.yaw = c.landingRunwayPlan.runwayHeadingWorldYaw;
                    }
                }
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.RESUPPLY,
                    factionIdx: c.factionIdx,
                    x: c.x,
                    y: c.y,
                    z: 0.005,
                    duration: 1.4,
                    radius: 0.015 * Math.sqrt(c.cargoScale),
                });
            }
        } else {
            const yawStep = advanceAirLeg(c, wp, effSpeed, dt, Boolean(c.takeoffRunwayPlan && c.waypointIdx === 1)
                || Boolean(c.landingRunwayPlan && c.waypointIdx >= c.waypoints.length - 2));
            c.moveSpeedRatio = motionFrac;
            if (c.mode === 'air') {
                const wLen = c.waypoints.length;
                const segPrev = c.waypoints[Math.max(0, c.waypointIdx - 1)] || [c.originX, c.originY];
                let runwayPhase = null;
                if (c.takeoffRunwayPlan && c.waypointIdx === 1) {
                    runwayPhase = 'takeoff';
                } else if (c.landingRunwayPlan && wLen >= 4) {
                    if (c.waypointIdx === wLen - 1) runwayPhase = 'rollout';
                    else if (c.waypointIdx === wLen - 2) runwayPhase = 'final_approach';
                }
                updateAirConvoyKinematics(
                    c,
                    runwayPhase ? segPrev[0] : c.originX,
                    runwayPhase ? segPrev[1] : c.originY,
                    runwayPhase ? wp[0] : c.targetX,
                    runwayPhase ? wp[1] : c.targetY,
                    yawStep,
                    dt,
                    {
                        doTakeoffClimb: !c.takeoffRunwayPlan,
                        doLandingDescent: !c.landingRunwayPlan && c.airMissionType === 'hub_transfer',
                        runwayPhase,
                    },
                );
                // 空降机飞近空投区（距离 <= 0.048）时提前开舱释放降落伞士兵，并同步机舱内剩余士兵坐标！
                if (c.airMissionType === 'paratroop_drop' && Array.isArray(c.carriedUnitIndices) && c.carriedUnitIndices.length > 0) {
                    for (let ku = 0; ku < c.carriedUnitIndices.length; ku += 1) {
                        const u = c.carriedUnitIndices[ku];
                        if (u >= 0 && u < sim.capacity && sim.alive[u]) {
                            sim.x[u] = c.x;
                            sim.y[u] = c.y;
                            sim.prevX[u] = c.prevX;
                            sim.prevY[u] = c.prevY;
                        }
                    }
                    const dDrop = Math.hypot((c.dropX ?? c.targetX) - c.x, (c.dropY ?? c.targetY) - c.y);
                    const dropped = c.totalDroppedCount ?? 0;
                    // Keep part of a large stick for the centre of the drop zone.
                    // A prolonged inbound turn can otherwise empty the cabin at its edge.
                    const leadLimit = Math.ceil((c.carriedUnitIndices.length + dropped) * 0.65);
                    if (dDrop <= 0.048 && dropped < leadLimit && c.z >= 0.024 && (!c.takeoffRunwayPlan || c.waypointIdx > 1)) {
                        c.dropCooldownSec = Math.max(0, (c.dropCooldownSec || 0) - dt);
                        if (c.dropCooldownSec <= 0) {
                            releaseParatrooperFromPlane(sim, state, c);
                            c.dropCooldownSec = c.dropIntervalSec || 0.42;
                        }
                    }
                }
            }
            // 公路车队碾压地面留下自然土路车辙磨损（金色贸易商队更明显，走出大陆丝绸之路！）
            if (c.mode === 'road' && sim.footpathWear && (sim.stepCount & 3) === 0) {
                const raster = getBaseMapRaster(state.campaignMap);
                if (raster) {
                    const [rgx, rgy] = planeToGrid(c.x, c.y, raster.width, raster.height);
                    const rIdx = rgy * raster.width + rgx;
                    if (raster.regionGrid[rIdx] >= 0 && !raster.mountainMask?.[rIdx]) {
                        const prevW = sim.footpathWear[rIdx];
                        if (prevW < 255) {
                            const wearStep = c.purpose === 'trade' ? 7 : 4;
                            sim.footpathWear[rIdx] = Math.min(255, prevW + wearStep);
                            sim.footpathRevision += 1;
                        }
                    }
                }
            }
            // （空中敌机拦截统一交由 airSortieSim.js 发射实体防空导弹 AA_MISSILE、高炮弹幕 AA_FLAK 与定向能防空激光 AA_LASER 处理！）
        }
    } else {
        c.vx = 0;
        c.vy = 0;
        c.moveSpeedRatio = 0;
        if (isSurfaceSupply(c)) {
            if (c.status === 'unloading') stepSurfaceSupplyStop(sim, state, c);
            return;
        }
        const harbor = c.mode === 'sea' && c.destDockSiteId ? state.worldSites?.byId?.[c.destDockSiteId] : null;
        if (harbor?.status === 'operational' && !c.payloadDelivered
            && (c.purpose === 'trade' || c.purpose === 'transfer' || c.purpose === 'construction')
            && !stepConvoyCargoHandling(sim, state, c, harbor.id, dt)) return;
        if (!c.shipment && c.mode === 'road' && !c.payloadDelivered
            && (c.purpose === 'trade' || c.purpose === 'transfer' || c.purpose === 'distribute')) {
            const targetId = c._curbStopCache?.spec.targetSite?.id ?? c.targetSiteId;
            const receiver = state.worldSites?.byId?.[targetId];
            if (receiver?.status === 'operational'
                && (receiver.ownerFactionId === c.factionId || receiver.ownerFactionId === c.targetFactionId)
                && !stepConvoyCargoHandling(sim, state, c, receiver.id, dt)) return;
        }
        if (c.mode === 'air' && c.droppedCrates) {
            // 空投返航并已安全降落至最近机场跑道：仅执行平滑滑停收起（物资已由前线降落伞物资箱落地待领，不重复发放！）
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0) {
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
            return;
        }
        // 按车队用途分流：平稳停靠于建筑门前（不撞入建筑！）-> 首帧送达补给/进度并向建筑抛投 3D 货箱 -> 停留卸货完成后平滑收尾/返航！
        if (c.purpose === 'trade') {
            if (!c.payloadDelivered) {
                c.payloadDelivered = true;
                const partnerId = c.targetFactionId;
                const tariffMoney = 78;
                const creditTrade = (fid, moneyGain, gdpBonus) => {
                    if (!fid) return;
                    if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                        sim.pendingSocietyMutations.push({ type: 'gdp_credit', factionId: fid, money: moneyGain, food: 18, isHarvest: false });
                    } else {
                        const fac = state?.factions?.[fid];
                        if (fac && !Object.isFrozen(fac)) {
                            fac.money = Math.round((Number(fac.money) || 0) + moneyGain);
                        }
                        const st = ensureFactionStats(sim, fid);
                        st.gdpGenerated = (Number(st.gdpGenerated) || 0) + moneyGain + gdpBonus;
                    }
                };
                const srcEra = getFactionEraIndex(state?.factions?.[c.factionId], 3);
                const dstEra = partnerId ? getFactionEraIndex(state?.factions?.[partnerId], 3) : srcEra;
                const eraGap = Math.abs(srcEra - dstEra);
                const diffBonus = eraGap > 0 ? 55 * eraGap : 0;
                creditTrade(c.factionId, tariffMoney, srcEra < dstEra ? diffBonus : 0);
                if (partnerId) {
                    creditTrade(partnerId, tariffMoney, dstEra < srcEra ? diffBonus : 0);
                    // 高时代→低时代和平技术扩散：温和缩短落后方的时代沉淀时间
                    if (!deferStateWrites && eraGap > 0) {
                        const lagFid = srcEra < dstEra ? c.factionId : partnerId;
                        const lagFac = state?.factions?.[lagFid];
                        if (lagFac?.era && !Object.isFrozen(lagFac) && !Object.isFrozen(lagFac.era) && Number.isFinite(lagFac.era.enteredAtMs)) {
                            lagFac.era.enteredAtMs = Math.max(0, lagFac.era.enteredAtMs - 3000 * eraGap);
                        }
                    }
                }
                emitCurbsideUnloadCrates(sim, c, 4, 'grain');
            }
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0) {
                if (c.mode === 'sea' && Array.isArray(c.outboundSeaWaypoints) && c.outboundSeaWaypoints.length >= 2) {
                    // 仅目的地拥有已完工码头时允许在彼岸装货回程（双港回程带货）；无码头端只能空船返航！
                    prepareHarborBackhaul(c);
                    sim.summaryRevision += 1;
                    return;
                }
                if (sendRoadConvoyToParkingLot(sim, state, c)) return;
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
            return;
        }

        if (c.purpose === 'construction' && !c.shipment?.constructionSiteId) {
            if (!c.payloadDelivered) {
                c.payloadDelivered = true;
                // 新城/工地/铁路轨头建材车队停靠门前卸货：大幅推进在建工程或铺轨进度并向建筑抛投 3D 建材木箱/钢材！
                const isRailTarget = typeof c.targetSiteId === 'string' && c.targetSiteId.startsWith('rail:');
                const targetRail = isRailTarget ? (sim.railCorridors || []).find((rc) => rc.id === c.targetSiteId) : null;
                const targetSite = (!isRailTarget && c.targetSiteId) ? state?.worldSites?.byId?.[c.targetSiteId] : null;
                const hubDest = c.hubDestinationSiteId ? state?.worldSites?.byId?.[c.hubDestinationSiteId] : null;
                const boostPower = Math.max(1.5, Math.min(3.5, (c.cargoScale || 1.0) * 1.9));

                if (c.fieldCargo?.reserved) {
                    queueOrApplyMutation(sim, state, { type: 'deliver_construction_cargo', factionId: c.factionId,
                        targetSiteId: targetRail?.id ?? targetSite?.id, terminalSiteId: hubDest?.id ?? null,
                        amount: c.fieldCargo.amount, cargo: c.fieldCargo.cargo }, deferStateWrites);
                } else if (targetRail && targetRail.status === 'constructing') {
                    queueOrApplyMutation(sim, state, {
                        type: 'worker_site_progress', factionId: c.factionId, siteId: targetRail.id,
                        mode: 'build_rail', power: boostPower * 0.85,
                    }, deferStateWrites);
                } else if ((c.mode === 'rail' || c.mode === 'air' || c.mode === 'sea') && hubDest && c.hubFinalTargetSiteId && c.hubFinalTargetSiteId !== hubDest.id) {
                    // 火车/飞机/轮渡干线将建材运抵枢纽 B 后，由 B 自动派出本地马车/货车运往下辖工地！
                    dispatchLastMileDistributionTrucks(sim, state, c.factionId, hubDest, {
                        cargoKind: 'materials',
                        maxTrucks: 2,
                        preferredTargetSiteId: c.hubFinalTargetSiteId,
                        preferredTargetX: c.hubFinalTargetX,
                        preferredTargetY: c.hubFinalTargetY,
                    });
                } else if (targetSite && targetSite.status === 'constructing') {
                    queueOrApplyMutation(sim, state, {
                        type: 'worker_site_progress', factionId: c.factionId, siteId: targetSite.id,
                        mode: 'build', power: boostPower,
                    }, deferStateWrites);
                } else {
                    const devBonus = Math.round(38 * (c.cargoScale || 1));
                    if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                        sim.pendingSocietyMutations.push({ type: 'gdp_credit', factionId: c.factionId, money: devBonus, food: 12, isHarvest: false });
                    } else {
                        const fac = state?.factions?.[c.factionId];
                        if (fac && !Object.isFrozen(fac)) fac.money = Math.round((Number(fac.money) || 0) + devBonus);
                        const st = ensureFactionStats(sim, c.factionId);
                        st.gdpGenerated = (Number(st.gdpGenerated) || 0) + devBonus;
                    }
                    if ((c.mode === 'rail' || c.mode === 'air' || c.mode === 'sea') && hubDest) {
                        dispatchLastMileDistributionTrucks(sim, state, c.factionId, hubDest, { cargoKind: 'materials', maxTrucks: 2 });
                    }
                }
                emitCurbsideUnloadCrates(sim, c, 5, (k) => (k % 2 === 0 ? 'grain' : 'ammo'));
            }
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0) {
                if (c.mode === 'sea' && Array.isArray(c.outboundSeaWaypoints) && c.outboundSeaWaypoints.length >= 2) {
                    // 建材船单向卸下建材，空船返航母港码头
                    c.carryingReturnCargo = false;
                    c.status = 'returning';
                    c.flightLeg = 'returning';
                    c.waypoints = [...c.outboundSeaWaypoints].reverse();
                    c.waypointIdx = 1;
                    sim.summaryRevision += 1;
                    return;
                }
                if (sendRoadConvoyToParkingLot(sim, state, c)) return;
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
            return;
        }

        if (c.shipment) {
            // A road shipment can change its receiving stop while it is
            // driving. Settle at the actual stop, not the original hub hint.
            const arrivalSiteId = c.mode === 'road'
                ? c.shipmentRecovery?.siteId ?? c.targetSiteId
                : c.hubDestinationSiteId ?? c.targetSiteId;
            if (!c.payloadDelivered && c.shipment.goalId && holdShipmentForWarehouseSpace(sim, state, c, arrivalSiteId)) return;
            const receivingSite = state.worldSites?.byId?.[arrivalSiteId];
            if ((receivingSite?.status === 'operational' || (c.shipment.constructionSiteId && !c.shipmentRecovery)) && !c.payloadDelivered
                && !stepConvoyCargoHandling(sim, state, c, arrivalSiteId, dt)) return;
            closeSettlementShipment(sim, state, c, deferStateWrites, {
                action: c.shipmentRecovery ? 'recover' : 'deliver',
                arrivalSiteId,
                reason: c.shipmentRecovery?.reason,
            });
            if (c.shipmentSettlementPending || !c.payloadDelivered) return;
            if (!c.shipmentUnloadShown) {
                c.shipmentUnloadShown = true;
                if (!c.cartBoxes) emitCurbsideUnloadCrates(sim, c, 4, c.cargoKind);
            }
            if (c.cartBoxes && c.gateProgress > 0) return;
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0 && !sendRoadConvoyToParkingLot(sim, state, c)) {
                if (c.mode === 'sea' && c.outboundSeaWaypoints?.length >= 2) {
                    c.status = 'returning';
                    c.flightLeg = 'returning';
                    c.waypoints = [...c.outboundSeaWaypoints].reverse();
                    c.waypointIdx = 1;
                } else {
                    sim.convoys.splice(i, 1);
                }
                sim.summaryRevision += 1;
            }
            return;
        }

        if (c.purpose === 'transfer' || c.purpose === 'distribute') {
            if (!c.payloadDelivered) {
                c.payloadDelivered = true;
                // 干线到站（火车/飞机/轮渡 A→B）停靠在建筑门前卸货创收，并触发中心 B 派出公路马车/货车分发到下辖领地！
                const isDistribute = c.purpose === 'distribute';
                const modeMult = isDistribute ? 0.65 : (c.mode === 'rail' ? 1.45 : (c.mode === 'air' ? 1.35 : (c.mode === 'sea' ? 1.25 : 1.0)));
                const gdpGain = Math.round(44 * (c.cargoScale || 1.0) * modeMult);
                const foodGain = c.cargoKind === 'grain' ? 24 : 10;
                if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                    sim.pendingSocietyMutations.push({ type: 'gdp_credit', factionId: c.factionId, money: gdpGain, food: foodGain, isHarvest: c.cargoKind === 'grain' });
                } else {
                    const fac = state?.factions?.[c.factionId];
                    if (fac && !Object.isFrozen(fac)) fac.money = Math.round((Number(fac.money) || 0) + gdpGain);
                    const st = ensureFactionStats(sim, c.factionId);
                    st.gdpGenerated = (Number(st.gdpGenerated) || 0) + gdpGain;
                }
                emitCurbsideUnloadCrates(sim, c, 4, c.cargoKind === 'grain' ? 'grain' : 'ammo');
                // 核心分层闭环：铁路专列、空中货机或跨岛轮渡抵达枢纽 B 后，触发 B 中心派出 1~2 辆本地马车/货车分发到 B 下辖领地！
                if (!isDistribute && (c.mode === 'rail' || c.mode === 'air' || c.mode === 'sea')) {
                    const byIdSites = state?.worldSites?.byId || {};
                    let hubB = c.hubDestinationSiteId ? byIdSites[c.hubDestinationSiteId] : null;
                    if (!hubB && c.destDockSiteId) {
                        hubB = byIdSites[c.destDockSiteId] || null;
                    }
                    if (!hubB) {
                        const ownHubs = collectFactionCentralAirHubs(state, c.factionId);
                        let bd = 0.06;
                        for (let hi = 0; hi < ownHubs.length; hi += 1) {
                            const d = Math.hypot(ownHubs[hi].planeX - c.x, ownHubs[hi].planeY - c.y);
                            if (d < bd) {
                                bd = d;
                                hubB = ownHubs[hi];
                            }
                        }
                    }
                    if (hubB) {
                        dispatchLastMileDistributionTrucks(sim, state, c.factionId, hubB, {
                            cargoKind: c.cargoKind || 'goods',
                            maxTrucks: 2,
                            preferredTargetSiteId: c.hubFinalTargetSiteId,
                            preferredTargetX: c.hubFinalTargetX,
                            preferredTargetY: c.hubFinalTargetY,
                        });
                    }
                }
            }
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0) {
                if (c.mode === 'sea' && Array.isArray(c.outboundSeaWaypoints) && c.outboundSeaWaypoints.length >= 2) {
                    // 双端皆有码头时可在彼岸装运回程货物；目的地无码头时只能单向滩头卸货、空船返航！
                    prepareHarborBackhaul(c);
                    sim.summaryRevision += 1;
                    return;
                }
                if (sendRoadConvoyToParkingLot(sim, state, c)) return;
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
            return;
        }

        if (c.purpose === 'refugee') {
            if (!c.payloadDelivered) {
                c.payloadDelivered = true;
                const hostFid = c.targetFactionId || c.factionId;
                const hostCount = sim.countFactionUnits(hostFid);
                const addCivs = hostCount < MAX_UNITS_PER_FACTION - 2 ? 2 : 0;
                const hostEra = getFactionEraIndex(state?.factions?.[hostFid], 3);
                for (let rc = 0; rc < addCivs; rc += 1) {
                    const ang = (rc * 2.1) + sim.stepCount * 0.2;
                    sim.spawnUnit({
                        factionId: hostFid,
                        role: BATTLEFIELD_ROLES.CIVILIAN,
                        x: c.x + Math.cos(ang) * 0.010,
                        y: c.y + Math.sin(ang) * 0.010,
                        homeX: c.x,
                        homeY: c.y,
                        orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
                        campaignMap: state.campaignMap,
                        eraIndex: hostEra,
                    });
                }
            }
            c.unloadTimerSec -= dt;
            if (c.unloadTimerSec <= 0) {
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
            return;
        }

        c.unloadTimerSec -= dt;
        if (c.unloadTimerSec <= 0) {
            if ((c.mode === 'rail' || c.mode === 'air' || c.mode === 'sea') && c.hubDestinationSiteId) {
                const hubB = state?.worldSites?.byId?.[c.hubDestinationSiteId];
                if (hubB) {
                    dispatchLastMileDistributionTrucks(sim, state, c.factionId, hubB, {
                        cargoKind: 'ammo',
                        maxTrucks: 2,
                        preferredTargetSiteId: c.hubFinalTargetSiteId,
                        preferredTargetX: c.hubFinalTargetX,
                        preferredTargetY: c.hubFinalTargetY,
                    });
                }
            }
            if (c.mode === 'sea' && Array.isArray(c.outboundSeaWaypoints) && c.outboundSeaWaypoints.length >= 2) {
                c.carryingReturnCargo = false;
                c.status = 'returning';
                c.flightLeg = 'returning';
                c.waypoints = [...c.outboundSeaWaypoints].reverse();
                c.waypointIdx = 1;
                sim.summaryRevision += 1;
                return;
            }
            if (sendRoadConvoyToParkingLot(sim, state, c)) return;
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
        }
    }
}
