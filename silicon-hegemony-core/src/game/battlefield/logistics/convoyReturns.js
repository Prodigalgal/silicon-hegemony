import { releaseParatrooperFromPlane } from './airborneDrops.js';
import { stepAircraftPassengerBoarding } from './aircraftPassengerBoarding.js';
import { findNearestOperationalAirbase } from './logisticsFacilities.js';
import { recordTransportVehicleDestroyed } from '../transportFleet.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import {
    stepRoadConvoyRoute,
    resolveConvoyCurbsideStopSpec,
    computeSmoothBrakeFactor,
    emitCurbsideUnloadCrates,
    getSiteVehicleClearance,
    sendRoadConvoyToParkingLot,
    validateRoadWaypointsOnDryLand,
} from './convoyRoadMotion.js';
import { normalizeAngleDiff } from './pioneerCities.js';
import { findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { ensureFactionStats } from '../societyLifecycleSim.js';
import { computeAirbaseRunwayPlan, computeWorldHeadingYaw } from '../aviation/airbaseRunwayGeometry.js';
import { closeSettlementShipment } from './settlementCargo.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';
import { stepConvoyCargoHandling } from './convoyCargoHandling.js';
import { releaseUnloadedRelay } from './relayDeparture.js';
import { stepSurfaceConvoyRoute } from './surfaceConvoyMotion.js';
import { advanceAirLeg, updateAirConvoyKinematics } from './airConvoyMotion.js';
import { areFactionsAllied } from '../../diplomacySystem.js';
import { beginSupplyReturn, finishSupplyReturn, isRoadSupply, isSurfaceSupply, stepTerminalSupplyReturn,
    waitingForSupplyReturn } from './surfaceSupplyStop.js';

function waitingForRelayPickup(sim, state, convoy, index, deferStateWrites) {
    if (!convoy.shipment?.relayReservation || convoy.shipment.relayPickedUp) return false;
    if (convoy.relayPickupFailed) {
        return releaseUnloadedRelay(sim, state, convoy, index, deferStateWrites, 'relay_stock_unavailable');
    }
    const type = 'settlement_relay_picked_up';
    if (!deferStateWrites || !sim.pendingSocietyMutations.some(row => row.type === type && row.convoyId === convoy.id)) {
        queueOrApplyMutation(sim, state, { type, convoyId: convoy.id }, deferStateWrites);
    }
    return !convoy.shipment.relayPickedUp;
}

export function stepWaitingAndReturningConvoys(c, dt, sim, i, state, deferStateWrites) {
    if (c.status === 'returning' && c.mode !== 'road' && isSurfaceSupply(c)) {
        stepTerminalSupplyReturn(sim, state, c, i, dt, deferStateWrites);
        return true;
    }
    if (c.status === 'loading' && ((c.shipment && (c.mode === 'air' || c.mode === 'rail'))
        || (c.mode === 'sea' && c.originDockSiteId))) {
        const terminalId = c.terminalLoadSiteId ?? c.originAirbaseSiteId ?? c.shipment?.originSiteId ?? c.originDockSiteId;
        const terminal = state.worldSites?.byId?.[terminalId];
        const mayLoad = terminal?.status === 'operational' && (terminal.ownerFactionId === c.factionId
            || (c.resumeAfterLoading === 'returning' && areFactionsAllied(state, c.factionId, terminal.ownerFactionId)));
        if (!mayLoad && c.resumeAfterLoading === 'returning') {
            c.carryingReturnCargo = false;
            c.status = 'returning';
            c.resumeAfterLoading = null;
        } else if (!mayLoad) {
            closeSettlementShipment(sim, state, c, deferStateWrites, { action: 'release', reason: 'origin_unavailable' });
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
        } else {
            if (c.mode === 'rail' && !c.cargoHandling && c.waypoints?.[1]) {
                const [toX, toY] = c.waypoints[1];
                const dx = (toX - c.x) * SANDTABLE_WORLD_W;
                const dz = (toY - c.y) * SANDTABLE_WORLD_H;
                const distance = Math.hypot(dx, dz);
                const fraction = Math.min(0.5, getSiteVehicleClearance(c, state, terminal) / Math.max(0.001, distance));
                const x = c.x + fraction * dx / SANDTABLE_WORLD_W;
                const y = c.y + fraction * dz / SANDTABLE_WORLD_H;
                if (isPassablePlanePoint(state.campaignMap, x, y)) {
                    c.x = c.prevX = x;
                    c.y = c.prevY = y;
                }
            }
            if (!stepConvoyCargoHandling(sim, state, c, terminalId, dt)) return true;
            if (waitingForRelayPickup(sim, state, c, i, deferStateWrites)) return true;
            c.status = c.resumeAfterLoading ?? 'enroute';
            c.resumeAfterLoading = null;
            c.terminalLoadSiteId = null;
            sim.summaryRevision += 1;
        }
        return true;
    }
    if (c.status === 'boarding' && c.mode === 'air') {
        stepAircraftPassengerBoarding(sim, state, c, i, dt);
        return true;
    }

    // 1a-1. 空降运输机抵近目标但尚未投完士兵：进入转圈巡航投放（orbit_drop），绕目标点压坡盘旋持续空投直至全部投完再返航！
    if (c.status === 'orbit_drop' && c.mode === 'air') {
        const orbitR = Math.max(0.016, Number(c.orbitRadius) || 0.022);
        const omega = c.speed / orbitR;
        c.orbitAngle = (Number.isFinite(c.orbitAngle) ? c.orbitAngle : 0) + omega * dt;
        const cx = Number.isFinite(c.dropX) ? c.dropX : c.targetX;
        const cy = Number.isFinite(c.dropY) ? c.dropY : c.targetY;
        const nx = Math.max(0.02, Math.min(0.98, cx + Math.cos(c.orbitAngle) * orbitR));
        const ny = Math.max(0.02, Math.min(0.98, cy + Math.sin(c.orbitAngle) * orbitR));
        const moveDx = nx - c.x;
        const moveDy = ny - c.y;
        c.x = nx;
        c.y = ny;
        c.z = 0.034;
        c.vx = dt > 1e-4 ? moveDx / dt : 0;
        c.vy = dt > 1e-4 ? moveDy / dt : 0;
        c.vz = 0;
        c.yaw = computeWorldHeadingYaw(c.x - moveDx, c.y - moveDy, c.x, c.y, c.yaw);
        c.pitch = Number.isFinite(c.pitch) ? c.pitch * Math.exp(-5.5 * dt) : 0;
        c.roll = Number.isFinite(c.roll) ? c.roll + (0.44 - c.roll) * (1 - Math.exp(-5.5 * dt)) : 0.44;
        c.moveSpeedRatio = 1.0;

        // 同步机舱内剩余士兵坐标随飞机盘旋
        if (Array.isArray(c.carriedUnitIndices)) {
            for (let ku = 0; ku < c.carriedUnitIndices.length; ku += 1) {
                const u = c.carriedUnitIndices[ku];
                if (u >= 0 && u < sim.capacity && sim.alive[u]) {
                    sim.x[u] = c.x;
                    sim.y[u] = c.y;
                    sim.prevX[u] = c.prevX;
                    sim.prevY[u] = c.prevY;
                }
            }
        }

        c.dropCooldownSec = Math.max(0, (c.dropCooldownSec || 0) - dt);
        if (c.dropCooldownSec <= 0 && c.carriedUnitIndices.length > 0) {
            releaseParatrooperFromPlane(sim, state, c);
            c.dropCooldownSec = c.dropIntervalSec || 0.42;
        }
        if (c.carriedUnitIndices.length === 0) {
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
                c.vz = -0.012;
            }
            sim.summaryRevision += 1;
        }
        return true;
    }

    // 1a-2. 公路货车空车阶段：从停车场驶往装货点（pickup）与装货短停（loading）
    if (c.status === 'pickup' && c.mode === 'road') {
        const sourceId = c.shipment?.originSiteId ?? c.roadLoadingSiteId;
        const source = state.worldSites?.byId?.[sourceId];
        const stopWorldDist = source ? getSiteVehicleClearance(c, state, source) : 0.55;
        const motion = stepRoadConvoyRoute(state, c, dt, { stopWorldDist });
        if (motion === 'arrived') {
            c.status = 'loading';
            c.loadTimerSec = 0.65;
        } else if (motion === 'unreachable') {
            if (isRoadSupply(c)) {
                beginSupplyReturn(sim, state, c);
                return true;
            }
            closeSettlementShipment(sim, state, c, deferStateWrites, { action: 'release', reason: 'pickup_route_blocked' });
            if (!sendRoadConvoyToParkingLot(sim, state, c)) {
                sim.convoys.splice(i, 1);
                sim.summaryRevision += 1;
            }
        }
        return true;
    }
    if (c.status === 'loading' && c.mode === 'road') {
        c.vx = 0;
        c.vy = 0;
        c.moveSpeedRatio = 0;
        const sourceId = c.shipment?.originSiteId ?? c.roadLoadingSiteId;
        if (sourceId) {
            const site = state.worldSites?.byId?.[sourceId];
            if (site?.status !== 'operational' || site.ownerFactionId !== c.factionId) {
                if (isRoadSupply(c)) {
                    beginSupplyReturn(sim, state, c);
                    return true;
                }
                closeSettlementShipment(sim, state, c, deferStateWrites, { action: 'release', reason: 'origin_unavailable' });
                if (!sendRoadConvoyToParkingLot(sim, state, c)) {
                    sim.convoys.splice(i, 1);
                    sim.summaryRevision += 1;
                }
                return true;
            }
            if (!stepConvoyCargoHandling(sim, state, c, sourceId, dt)) return true;
        }
        if (c.cartBoxes && c.gateProgress > 0) return true;
        c.loadTimerSec = Math.max(0, (c.loadTimerSec || 0) - dt);
        if (c.loadTimerSec <= 0) {
            let deliv = Array.isArray(c.deliveryWaypoints) && c.deliveryWaypoints.length >= 2
                ? c.deliveryWaypoints.map((p) => [p[0], p[1]])
                : null;
            if (deliv && !hasClearLandLine(state.campaignMap, c.x, c.y, deliv[1][0], deliv[1][1], 0.0)) {
                const recomputed = findContinuousLandPath(state.campaignMap, c.x, c.y, c.targetX, c.targetY, { maxExpansions: 8000 });
                deliv = (recomputed.ok && recomputed.waypoints.length >= 2) ? recomputed.waypoints : null;
            } else if (!deliv) {
                const recomputed = findContinuousLandPath(state.campaignMap, c.x, c.y, c.targetX, c.targetY, { maxExpansions: 8000 });
                deliv = (recomputed.ok && recomputed.waypoints.length >= 2) ? recomputed.waypoints : null;
            } else {
                deliv[0] = [c.x, c.y];
            }
            if (!deliv || !validateRoadWaypointsOnDryLand(state.campaignMap, deliv)) {
                if (isRoadSupply(c)) {
                    beginSupplyReturn(sim, state, c);
                    return true;
                }
                // 目标跨海无法陆路抵达：绝不下水，直接返回停车场！
                closeSettlementShipment(sim, state, c, deferStateWrites, { action: 'release', reason: 'route_blocked' });
                if (!sendRoadConvoyToParkingLot(sim, state, c)) {
                    sim.convoys.splice(i, 1);
                    sim.summaryRevision += 1;
                }
                return true;
            }
            if (waitingForRelayPickup(sim, state, c, i, deferStateWrites)) return true;
            if (c.shipment?.constructionSiteId && !c.shipment.pickedUp) {
                queueOrApplyMutation(sim, state, { type: 'worker_material_picked_up', ...c.shipment.reservation }, deferStateWrites);
                c.shipment.pickedUp = true;
            }
            c.waypoints = deliv;
            c.waypointIdx = 1;
            c.targetX = deliv[deliv.length - 1][0];
            c.targetY = deliv[deliv.length - 1][1];
            c.status = 'enroute';
        }
        return true;
    }

    // 1a-3. 卸完货的公路货车驶入最近停车场（或返回原出发停车场）平滑入库归还运力！
    if (c.status === 'returning' && c.mode === 'road') {
        const supply = isRoadSupply(c);
        if (supply && waitingForSupplyReturn(sim, state, c)) return true;
        const { stopWorldDist } = resolveConvoyCurbsideStopSpec(c, state, c.waypoints?.at(-1));
        const motion = stepRoadConvoyRoute(state, c, dt, { stopWorldDist });
        if (supply) {
            if (motion === 'arrived') finishSupplyReturn(sim, state, c, i, deferStateWrites);
            else if (motion !== 'moving') beginSupplyReturn(sim, state, c);
            return true;
        }
        if (motion !== 'moving') {
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
        }
        return true;
    }

    // 1a. 被敌方防空火力击落的飞机：真实带火螺旋坠毁 -> 撞地触发 3A 体积爆炸！
    if (c.status === 'crashing') {
        c.crashAgeSec = (c.crashAgeSec || 0) + dt;
        const airDrag = Math.exp(-0.55 * dt);
        c.vz = (Number.isFinite(c.vz) ? c.vz : -0.012) - 0.036 * dt;
        const vx = (Number.isFinite(c.vx) ? c.vx : Math.sin(c.yaw || 0) * (c.speed || 0.07) * 0.72) * airDrag;
        const vy = (Number.isFinite(c.vy) ? c.vy : Math.cos(c.yaw || 0) * (c.speed || 0.07) * 0.72) * airDrag;
        c.vx = vx;
        c.vy = vy;
        c.x = Math.max(0.01, Math.min(0.99, c.x + vx * dt));
        c.y = Math.max(0.01, Math.min(0.99, c.y + vy * dt));
        c.z = Math.max(0, (Number.isFinite(c.z) ? c.z : 0.025) + c.vz * dt);
        c.yaw = normalizeAngleDiff((c.yaw || 0) + dt * 3.1);
        const horizSpd = Math.hypot(vx * SANDTABLE_WORLD_W, vy * SANDTABLE_WORLD_H);
        const divePitch = Math.max(0.24, Math.min(1.08, Math.atan2(-c.vz * 136, Math.max(0.5, horizSpd))));
        c.pitch = Number.isFinite(c.pitch) ? c.pitch + (divePitch - c.pitch) * Math.min(1, dt * 4.5) : divePitch;
        c.roll = (Number.isFinite(c.roll) ? c.roll : 0) + dt * 5.6;
        if ((sim.stepCount & 3) === 0) {
            sim.projectiles?.spawnImpact({
                kind: IMPACT_KINDS.SPARK,
                factionIdx: c.factionIdx,
                x: c.x,
                y: c.y,
                z: Math.max(0.004, c.z),
                duration: 0.28,
                radius: 0.005,
            });
        }
        if (c.z <= 0.003 || c.crashAgeSec >= 2.6) {
            recordTransportVehicleDestroyed(sim, c);
            sim.projectiles?.spawnImpact({
                kind: IMPACT_KINDS.ARTILLERY_BLAST,
                factionIdx: c.factionIdx,
                x: c.x,
                y: c.y,
                z: 0.004,
                duration: 0.95,
                radius: 0.016,
            });
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
        }
        return true;
    }

    // 1b. 空投完毕的运输机返航最近己方机场并严格沿跑道中线进近、接地与沥青滑停！
    if (c.status === 'returning' && c.mode === 'air') {
        const byId = state?.worldSites?.byId || {};
        let landSite = c.landingAirbaseSiteId ? byId[c.landingAirbaseSiteId] : null;
        const landValid = Boolean(
            landSite
            && landSite.ownerFactionId === c.factionId
            && landSite.kind === WORLD_SITE_KINDS.AIRBASE
            && landSite.status !== 'constructing'
            && landSite.status !== 'ruined',
        );
        if (!landValid) {
            const nearestAb = findNearestOperationalAirbase(state, c.factionId, c.x, c.y);
            if (nearestAb) {
                const landPlan = computeAirbaseRunwayPlan(nearestAb, state.campaignMap, c.x, c.y, { forTakeoff: false });
                landSite = nearestAb;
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
                // 全势力已无可用机场可供降落：燃油耗尽失控坠毁（严禁降落野地！）
                recordTransportVehicleDestroyed(sim, c);
                c.status = 'crashing';
                c.crashAgeSec = 0;
                c.vx = Math.sin(c.yaw || 0) * c.speed * 0.68;
                c.vy = Math.cos(c.yaw || 0) * c.speed * 0.68;
                c.vz = -0.012;
                return true;
            }
        } else if (!c.landingRunwayPlan || c.landingRunwayPlan.airbaseSiteId !== landSite.id || !Array.isArray(c.waypoints) || c.waypoints.length < 4) {
            const landPlan = computeAirbaseRunwayPlan(landSite, state.campaignMap, c.x, c.y, { forTakeoff: false });
            if (landPlan) {
                c.landingRunwayPlan = landPlan;
                c.targetX = landPlan.rolloutStopPt[0];
                c.targetY = landPlan.rolloutStopPt[1];
                c.waypoints = [[c.x, c.y], landPlan.approachFix, landPlan.touchdownPt, landPlan.rolloutStopPt];
                c.waypointIdx = 1;
            }
        }
        const wps = Array.isArray(c.waypoints) && c.waypoints.length >= 2 ? c.waypoints : [[c.x, c.y], [c.targetX, c.targetY]];
        const wpIdx = Math.min(Math.max(1, c.waypointIdx || 1), wps.length - 1);
        const wp = wps[wpIdx];
        const prevWp = wps[Math.max(0, wpIdx - 1)];
        const isLastWp = wpIdx >= wps.length - 1;
        const isFinalApproach = wps.length >= 4 && wpIdx === wps.length - 2;
        const isRollout = wps.length >= 4 && isLastWp;
        const dx = wp[0] - c.x;
        const dy = wp[1] - c.y;
        const d = Math.hypot(dx, dy);
        const worldDist = Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
        const worldPerPlane = d > 1e-6 ? (worldDist / d) : SANDTABLE_WORLD_W;
        const remainWorld = Math.max(0, isLastWp ? (worldDist - 0.08) : worldDist);
        const brakeFactor = isRollout
            ? Math.max(0.18, Math.min(0.70, computeSmoothBrakeFactor(remainWorld, 0.82)))
            : (isFinalApproach ? Math.max(0.56, Math.min(0.90, 0.56 + 0.34 * Math.min(1, worldDist / 4.8))) : 1.0);
        const effSpeed = c.speed * brakeFactor;
        const stepDist = effSpeed * dt;
        const stepWorld = stepDist * worldPerPlane;
        if (!isLastWp && remainWorld <= Math.max(stepWorld * 1.15, isFinalApproach ? 0.14 : 0.45)) {
            if (isFinalApproach) {
                c.x = wp[0];
                c.y = wp[1];
                c.z = 0.0005;
                c.pitch = 0;
                c.roll = 0;
                if (c.landingRunwayPlan) c.yaw = c.landingRunwayPlan.runwayHeadingWorldYaw;
            }
            c.waypointIdx = wpIdx + 1;
        } else if (isLastWp && remainWorld <= stepWorld + 0.03) {
            if (remainWorld > 0.01 && d > 1e-6) {
                const adv = Math.min(stepDist, remainWorld / worldPerPlane);
                c.x += (dx / d) * adv;
                c.y += (dy / d) * adv;
            }
            c.z = 0.0005;
            c.vz = 0;
            c.pitch = 0;
            c.roll = 0;
            if (c.landingRunwayPlan) c.yaw = c.landingRunwayPlan.runwayHeadingWorldYaw;
            c.vx = 0;
            c.vy = 0;
            c.moveSpeedRatio = 0;
            c.status = 'unloading';
            c.unloadTimerSec = 0.95;
        } else {
            const yawStep = advanceAirLeg(c, wp, effSpeed, dt, isRollout || isFinalApproach);
            c.moveSpeedRatio = brakeFactor;
            updateAirConvoyKinematics(
                c,
                prevWp[0],
                prevWp[1],
                wp[0],
                wp[1],
                yawStep,
                dt,
                {
                    doTakeoffClimb: false,
                    doLandingDescent: !isRollout && !isFinalApproach && wps.length < 4,
                    runwayPhase: isRollout ? 'rollout' : (isFinalApproach ? 'final_approach' : null),
                },
            );
        }
        return true;
    }

    // 1c. 卸完士兵或物资的轮渡船沿着来时海路空船返航原出发码头（靠港柔和减速，绝不瞬移撞岸！）
    if (c.status === 'returning' && c.mode === 'sea') {
        const motion = stepSurfaceConvoyRoute(state, c, dt, 0.34);
        if (motion === 'blocked') {
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
            return true;
        }
        if (motion === 'arrived') {
            // 若目的地拥有已完工码头并在彼岸装载了回程货（双港回程带货），返抵母港码头时交付回程贸易/物资创收！
            if (c.carryingReturnCargo) {
                const dock = state.worldSites?.byId?.[c.originDockSiteId];
                c.vx = 0;
                c.vy = 0;
                c.moveSpeedRatio = 0;
                if (dock?.status === 'operational' && dock.ownerFactionId === c.factionId
                    && !stepConvoyCargoHandling(sim, state, c, dock.id, dt)) return true;
                const backhaulMoney = c.purpose === 'trade' ? 52 : 34;
                const backhaulFood = 12;
                if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                    sim.pendingSocietyMutations.push({ type: 'gdp_credit', factionId: c.factionId, money: backhaulMoney, food: backhaulFood, isHarvest: false });
                } else {
                    const fac = state?.factions?.[c.factionId];
                    if (fac && !Object.isFrozen(fac)) {
                        fac.money = Math.round((Number(fac.money) || 0) + backhaulMoney);
                    }
                    const st = ensureFactionStats(sim, c.factionId);
                    st.gdpGenerated = (Number(st.gdpGenerated) || 0) + backhaulMoney;
                }
                const originDock = c.originDockSiteId ? state?.worldSites?.byId?.[c.originDockSiteId] : null;
                if (originDock) {
                    c.targetX = originDock.planeX;
                    c.targetY = originDock.planeY;
                }
                emitCurbsideUnloadCrates(sim, c, 3, 'grain');
            }
            c.vx = 0;
            c.vy = 0;
            c.moveSpeedRatio = 0;
            sim.convoys.splice(i, 1);
            sim.summaryRevision += 1;
        }
        return true;
    }
}
