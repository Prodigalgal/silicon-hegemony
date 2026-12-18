/** 推进无人机起降、打击航线，以及同一物理步的导弹井与防空作战。 */

import {
    dispatchAirbaseDroneSortie,
    findNearestFriendlyAirbaseSite,
    getSortieRearmCost,
    MAX_ACTIVE_SORTIES,
    MAX_SORTIES_PER_AIRBASE,
    normalizeAngle,
    pickAirStrikeTarget,
} from './aviation/airSortieDispatch.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { getFactionEraIndex } from '../eraCatalog.js';
import { IMPACT_KINDS } from './projectilePool.js';
import { computeAirbaseRunwayPlan, computeWorldHeadingYaw } from './aviation/airbaseRunwayGeometry.js';
import { stepMissileSiloOperations } from './aviation/strategicMissileSilos.js';
import { stepAntiAirOperations } from './aviation/antiAirOperations.js';
import { advanceAirLeg, updateAirConvoyKinematics } from './logistics/airConvoyMotion.js';
import { RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { getAirfieldStoresResource } from '../airfieldInventory.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from './logistics/settlementCargo.js';

/** 基地是否具备整备补给来源（本势力城区仓库）；无仓库的临时跑道不滞留飞机。 */
function hasSortieRearmSource(state, sortie) {
    const base = state.worldSites?.byId?.[sortie.airbaseSiteId];
    if (!base || base.ownerFactionId !== sortie.factionId || base.status === 'constructing' || base.status === 'ruined') {
        return false;
    }
    const endpoint = getSettlementCargoEndpoint(state, base.regionId);
    return Boolean(endpoint && endpoint.territory.owner === sortie.factionId);
}

/** 返场停机坪整备：从基地所在城区仓库领取油弹并补满；仓库空虚则继续等待补给车。 */
function tryRearmSortie(state, sortie) {
    const base = state.worldSites?.byId?.[sortie.airbaseSiteId];
    if (!base || base.ownerFactionId !== sortie.factionId || base.status === 'constructing' || base.status === 'ruined') {
        return false;
    }
    const endpoint = getSettlementCargoEndpoint(state, base.regionId);
    if (!endpoint || endpoint.territory.owner !== sortie.factionId) return false;
    const cost = sortie.rearmCost || getSortieRearmCost(sortie.eraIndex);
    const resource = getAirfieldStoresResource(sortie.eraIndex);
    if (!resource) return false;
    const cargo = {
        [resource]: cost.ammunition,
        [RESOURCE_TYPES.FUEL]: cost.fuel,
    };
    if (!canSpendSettlementCargo(endpoint, cargo)) return false;
    if (!spendSettlementCargo(state, endpoint, cargo)) return false;
    sortie.fuelLeft = 1;
    sortie.ammoLeft = sortie.eraIndex >= 4 ? 4 : 3;
    return true;
}

export { recordSiteTurretAim } from './aviation/siteTurretAim.js';
export { SILO_MISSILE_COOLDOWN_SEC, launchMissileFromSilo } from './aviation/strategicMissileSilos.js';
export { AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC, getAirbaseRunwayCooldownRemaining, checkAirbaseRunwayReady, markAirbaseRunwayUsed, dispatchAirbaseDroneSortie } from './aviation/airSortieDispatch.js';
export { applyAntiAirDamage } from './aviation/antiAirDamage.js';

/**
 * 20 Hz 推进机场无人机自动起飞打击、无人机全阶段飞行与俯冲投弹、以及防空阵地/防空车导弹+高炮弹幕+定向能拦截！
 */
export function stepAirSortiesAndAntiAir(sim, state, dt) {
    if (!sim || !state?.campaignMap || !state?.worldSites?.byId) return;
    if (!Array.isArray(sim.airSorties)) sim.airSorties = [];
    if (!sim._airbaseCooldownBySiteId) sim._airbaseCooldownBySiteId = new Map();

    const byId = state.worldSites.byId;
    const wsRev = Number(state.worldSites.revision) || 0;
    const siteIdxValid = Boolean(
        sim._siteIndex
        && sim._siteIndex.ref === byId
        && sim._siteIndex.rev === wsRev,
    );

    // ==================== 1. 战时自动从各势力空军基地起飞武装攻击无人机 ====================
    if (sim.simTimeSec - (sim._lastAirSortieSpawnSec || 0) >= 2.2 && sim.airSorties.length < MAX_ACTIVE_SORTIES) {
        sim._lastAirSortieSpawnSec = sim.simTimeSec;
        const launchFromAirbase = (site) => {
            if (!site || site.kind !== WORLD_SITE_KINDS.AIRBASE || !site.ownerFactionId) return;
            if (site.status === 'constructing' || site.status === 'ruined') return;
            const sid = site.id;
            const fid = site.ownerFactionId;
            const fIdx = sim.factionIdxById.get(fid);
            if (fIdx === undefined || !sim.warMask || sim.warMask[fIdx] === 0) return;

            const nextAllowed = sim._airbaseCooldownBySiteId.get(sid) || 0;
            if (sim.simTimeSec < nextAllowed) return;

            let activeFromBase = 0;
            for (let si = 0; si < sim.airSorties.length; si += 1) {
                const so = sim.airSorties[si];
                if (so && so.airbaseSiteId === sid && so.state !== 'crashing') activeFromBase += 1;
            }
            if (activeFromBase >= MAX_SORTIES_PER_AIRBASE) return;

            const fEra = getFactionEraIndex(state.factions?.[fid], 3);
            if (fEra < 3) return; // Era 3 现代空军基地 / Era 4 硅基无人蜂群航空港起飞无人机

            const target = pickAirStrikeTarget(sim, state, fid, site.planeX, site.planeY);
            if (!target) return;

            const sortieNum = fEra >= 4 ? 2 : 1;
            const res = dispatchAirbaseDroneSortie(sim, state, fid, {
                airbaseSite: site,
                targetX: target.x,
                targetY: target.y,
                targetUnitIdx: target.unitIdx,
                targetSiteId: target.siteId,
                count: sortieNum,
            });
            if (res.ok) {
                sim._airbaseCooldownBySiteId.set(sid, sim.simTimeSec + (fEra >= 4 ? 8.5 : 11.5));
            } else {
                // 油弹储备不足被拒：短冷却后重试，避免每个 20Hz 逻辑轮询都做一次完整目标搜索。
                sim._airbaseCooldownBySiteId.set(sid, sim.simTimeSec + 4.0);
            }
        };
        if (siteIdxValid) {
            const abs = sim._siteIndex.airbases;
            for (let a = 0; a < abs.length; a += 1) {
                launchFromAirbase(abs[a]);
            }
        } else {
            for (const sid in byId) {
                if (!Object.hasOwn(byId, sid)) continue;
                launchFromAirbase(byId[sid]);
            }
        }
    }

    stepMissileSiloOperations(sim, state, siteIdxValid);

    // ==================== 2. 推进所有在空无人机状态机与俯冲发射空地导弹 ====================
    for (let i = sim.airSorties.length - 1; i >= 0; i -= 1) {
        const s = sim.airSorties[i];
        s.prevX = s.x;
        s.prevY = s.y;
        s.prevZ = s.z;
        s.prevYaw = s.yaw;
        s.stateAgeSec += dt;
        s.fireCooldownSec = Math.max(0, (s.fireCooldownSec || 0) - dt);

        if (s.state === 'crashing') {
            const drag = Math.exp(-0.55 * dt);
            s.vx *= drag;
            s.vy *= drag;
            s.vz -= 0.030 * dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.z += s.vz * dt;
            s.yaw = normalizeAngle(s.yaw + dt * 3.8);
            const horizSpd = Math.hypot(s.vx * SANDTABLE_WORLD_W, s.vy * SANDTABLE_WORLD_H);
            const divePitch = Math.max(0.24, Math.min(1.12, Math.atan2(-s.vz * 136, Math.max(0.5, horizSpd))));
            s.pitch = Number.isFinite(s.pitch) ? s.pitch + (divePitch - s.pitch) * Math.min(1, dt * 4.5) : divePitch;
            s.roll += dt * 5.8;
            if ((sim.stepCount & 3) === 0) {
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.SPARK,
                    factionIdx: s.factionIdx,
                    x: s.x,
                    y: s.y,
                    z: Math.max(0.005, s.z),
                    duration: 0.25,
                    radius: 0.004,
                });
            }
            if (s.z <= 0.003 || s.stateAgeSec > 3.0) {
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.ARTILLERY_BLAST,
                    factionIdx: s.factionIdx,
                    x: s.x,
                    y: s.y,
                    z: 0.004,
                    duration: 0.85,
                    radius: 0.014,
                });
                sim.airSorties.splice(i, 1);
                sim.summaryRevision += 1;
            }
            continue;
        }

        // 若目标单位仍存活，动态跟踪其最新位置；否则就近重锁或转攻击敌方坐标
        if (s.targetUnitIdx >= 0 && s.targetUnitIdx < sim.capacity && sim.alive[s.targetUnitIdx]) {
            s.targetX = sim.x[s.targetUnitIdx];
            s.targetY = sim.y[s.targetUnitIdx];
        } else if (s.state === 'ingress' || s.state === 'attack_run') {
            s.targetUnitIdx = -1;
        }

        if (s.state === 'rearming') {
            // 已滑回停机坪：关闭发动机等待地勤从基地仓库领油领弹，补齐后本架次闭环结束。
            s.vx = 0;
            s.vy = 0;
            s.vz = 0;
            s.z = 0.0005;
            s.pitch = 0;
            s.roll = 0;
            s.rearmWaitSec = (s.rearmWaitSec || 0) + dt;
            s.rearmRetrySec = (s.rearmRetrySec || 0) - dt;
            if (s.rearmRetrySec <= 0) {
                s.rearmRetrySec = 1.6;
                if (tryRearmSortie(state, s)) {
                    sim.airSorties.splice(i, 1);
                    sim.summaryRevision += 1;
                }
            }
            if (s.rearmWaitSec > 90) {
                // 基地长期无油无弹：飞机滞留停机坪封存下线，避免无限占位堵死跑道，等待重建补给线。
                sim.airSorties.splice(i, 1);
                sim.summaryRevision += 1;
            } else if (s.rearmWaitSec >= 0.6 && !hasSortieRearmSource(state, s)) {
                // 孤立临时跑道没有城区仓库可补给：短暂停稳后直接入库，不占停机位。
                sim.airSorties.splice(i, 1);
                sim.summaryRevision += 1;
            }
            continue;
        }

        // 燃料消耗：巡航与突防都烧油，燃料告急立即返航，彻底耗尽则空中停车迫降。
        s.fuelLeft = (Number.isFinite(s.fuelLeft) ? s.fuelLeft : 1) - (s.fuelBurnPerSec || 0.012) * dt;
        if (s.fuelLeft <= 0 && (s.state === 'ingress' || s.state === 'attack_run')) {
            s.state = 'egress';
            s.stateAgeSec = 0;
        }
        if (s.fuelLeft <= -0.25 && s.z > 0.008) {
            s.state = 'crashing';
            s.stateAgeSec = 0;
            s.vz = -0.012;
            continue;
        }

        if (s.state === 'takeoff') {
            if (s.takeoffRunwayPlan) {
                const { startPt, liftoffPt } = s.takeoffRunwayPlan;
                const turn = advanceAirLeg(s, liftoffPt, s.speed, dt, true);
                updateAirConvoyKinematics(s, ...startPt, ...liftoffPt, turn, dt, { runwayPhase: 'takeoff' });
                if (s.flightProgress >= 0.999) {
                    s.state = 'ingress';
                    s.stateAgeSec = 0;
                }
                continue;
            }
            // 严格沿机场跑道中线滑跑加速 -> 跑道末段抬头离地（pitch < 0）-> 爬升至巡航高度（与 ingress 巡航空速连续无缝衔接！）
            const t = Math.min(1, s.stateAgeSec / 2.2);
            const smoothAccel = 0.20 + 0.80 * (t * (1.35 - 0.35 * t));
            const endX = Number.isFinite(s.takeoffEndX) ? s.takeoffEndX : (s.x + Math.sin(s.yaw) * 0.02);
            const endY = Number.isFinite(s.takeoffEndY) ? s.takeoffEndY : (s.y + Math.cos(s.yaw) * 0.02);
            const tdx = endX - s.x;
            const tdy = endY - s.y;
            const td = Math.hypot(tdx, tdy);
            const worldSpeed = s.speed * smoothAccel * 136;
            if (td > 1e-5) {
                s.yaw = computeWorldHeadingYaw(s.x, s.y, endX, endY, s.yaw);
            }
            s.vx = (Math.sin(s.yaw) * worldSpeed) / SANDTABLE_WORLD_W;
            s.vy = (Math.cos(s.yaw) * worldSpeed) / SANDTABLE_WORLD_H;
            s.x = Math.max(0.01, Math.min(0.99, s.x + s.vx * dt));
            s.y = Math.max(0.01, Math.min(0.99, s.y + s.vy * dt));
            if (t < 0.36) {
                // 前 36% 紧贴跑道沥青滑跑加速
                s.z = 0.0005;
                s.pitch = -0.05 * (t / 0.36);
            } else {
                const climbT = (t - 0.36) / 0.64;
                const smooth = climbT * climbT * (3 - 2 * climbT);
                s.z = 0.0005 + (0.036 - 0.0005) * smooth;
                s.pitch = -0.34 * Math.sin(climbT * Math.PI * 0.85);
            }
            s.roll = 0;
            if (t >= 1) {
                s.state = 'ingress';
                s.stateAgeSec = 0;
            }
            continue;
        }

        const isReturning = s.state === 'egress' || s.state === 'landing' || s.state === 'rollout';
        let landingBase = null;
        if (isReturning) {
            // 飞机严禁降落于无机场空地：若原起飞机场被毁/失守，自动改航至最近的存活己方机场；若全无机场则失控坠毁！
            const curBase = s.airbaseSiteId ? byId[s.airbaseSiteId] : null;
            const curBaseValid = Boolean(
                curBase
                && curBase.ownerFactionId === s.factionId
                && curBase.kind === WORLD_SITE_KINDS.AIRBASE
                && curBase.status !== 'constructing'
                && curBase.status !== 'ruined',
            );
            if (!curBaseValid) {
                const nearestAb = findNearestFriendlyAirbaseSite(state, s.factionId, s.x, s.y);
                if (nearestAb) {
                    s.airbaseSiteId = nearestAb.id;
                    s.homeX = nearestAb.planeX;
                    s.homeY = nearestAb.planeY;
                    s.landingPlan = null;
                    landingBase = nearestAb;
                    if ((s.state === 'landing' || s.state === 'rollout') && Math.hypot(nearestAb.planeX - s.x, nearestAb.planeY - s.y) > 0.04) {
                        s.state = 'egress';
                        s.stateAgeSec = 0;
                    }
                } else {
                    s.state = 'crashing';
                    s.stateAgeSec = 0;
                    s.vz = -0.012;
                    continue;
                }
            } else {
                landingBase = curBase;
            }
            if (landingBase && (!s.landingPlan || s.landingPlan.airbaseSiteId !== landingBase.id)) {
                s.landingPlan = computeAirbaseRunwayPlan(landingBase, state.campaignMap, s.x, s.y, { forTakeoff: false });
            }
        }

        if (s.state === 'rollout') {
            // 跑道沥青滑停减速阶段：紧贴跑道中线滑行至停机坪端头，绝不半空消失！
            const plan = s.landingPlan;
            const stopPt = plan?.rolloutStopPt || [s.homeX, s.homeY];
            const rdx = stopPt[0] - s.x;
            const rdy = stopPt[1] - s.y;
            const rDist = Math.hypot(rdx, rdy);
            const rWorld = Math.hypot(rdx * SANDTABLE_WORLD_W, rdy * SANDTABLE_WORLD_H);
            s.z = 0.0005;
            s.vz = 0;
            // 接地后前轮柔和落平（不再 1 帧硬跳为 0）
            s.pitch = Number.isFinite(s.pitch) ? s.pitch * Math.exp(-9.0 * dt) : 0;
            s.roll = Number.isFinite(s.roll) ? s.roll * Math.exp(-10.0 * dt) : 0;
            if (plan) {
                s.yaw = normalizeAngle(s.yaw + normalizeAngle(plan.runwayHeadingWorldYaw - s.yaw) * Math.min(1, dt * 12));
            }
            if (rWorld > 0.08 && s.rolloutHoldSec <= 0) {
                const brakeFrac = Math.max(0.18, Math.min(0.62, rWorld / 0.85));
                const rollSpd = s.speed * brakeFrac;
                const stepD = Math.min(rDist, rollSpd * dt);
                s.vx = (rdx / Math.max(1e-6, rDist)) * rollSpd;
                s.vy = (rdy / Math.max(1e-6, rDist)) * rollSpd;
                s.x = Math.max(0.01, Math.min(0.99, s.x + (rdx / Math.max(1e-6, rDist)) * stepD));
                s.y = Math.max(0.01, Math.min(0.99, s.y + (rdy / Math.max(1e-6, rDist)) * stepD));
            } else {
                s.vx = 0;
                s.vy = 0;
                s.rolloutHoldSec = (s.rolloutHoldSec || 0) + dt;
                if (s.rolloutHoldSec >= 0.45) {
                    // 滑停后进入停机坪整备（补油补弹），不再凭空消失。
                    s.state = 'rearming';
                    s.stateAgeSec = 0;
                    s.rearmWaitSec = 0;
                    s.rearmRetrySec = 0;
                }
            }
            continue;
        }

        if (s.state === 'landing') {
            // 最终五边进近：严格沿跑道中线对准入口接地点，线性下滑道降高 + 接地前柔和拉平（flare）！
            const plan = s.landingPlan;
            const tdPt = plan?.touchdownPt || [s.homeX, s.homeY];
            const ldx = tdPt[0] - s.x;
            const ldy = tdPt[1] - s.y;
            const lDist = Math.hypot(ldx, ldy);
            const lWorld = Math.hypot(ldx * SANDTABLE_WORLD_W, ldy * SANDTABLE_WORLD_H);
            const appDistWorld = Math.max(1.2, Number(s.landingStartWorldDist) || 4.8);
            const remFrac = Math.max(0, Math.min(1, lWorld / appDistWorld));
            const approachSpd = s.speed * (0.56 + 0.34 * remFrac);
            const aimWorldYaw = lDist > 1e-5
                ? computeWorldHeadingYaw(s.x, s.y, tdPt[0], tdPt[1], plan?.runwayHeadingWorldYaw ?? s.yaw)
                : (plan?.runwayHeadingWorldYaw ?? s.yaw);
            const targetYaw = plan && remFrac < 0.35
                ? normalizeAngle(aimWorldYaw + normalizeAngle(plan.runwayHeadingWorldYaw - aimWorldYaw) * (1 - remFrac / 0.35))
                : aimWorldYaw;
            s.yaw = normalizeAngle(s.yaw + normalizeAngle(targetYaw - s.yaw) * Math.min(1, dt * 8.5));
            const stepD = Math.min(lDist, approachSpd * dt);
            if (lDist > 1e-6) {
                s.vx = (ldx / lDist) * approachSpd;
                s.vy = (ldy / lDist) * approachSpd;
                s.x = Math.max(0.01, Math.min(0.99, s.x + (ldx / lDist) * stepD));
                s.y = Math.max(0.01, Math.min(0.99, s.y + (ldy / lDist) * stepD));
            }
            const targetZ = 0.0005 + (0.0355 * Math.pow(remFrac, 1.15));
            const prevZ = s.z;
            s.z = prevZ + (targetZ - prevZ) * Math.min(1, dt * 6.5);
            s.vz = dt > 1e-4 ? (s.z - prevZ) / dt : 0;
            // 远端机头微低沿下滑道进近，临近接地最后 18% 柔和抬头拉平（flare）！
            const desiredPitch = remFrac < 0.18
                ? (-0.07 * (1 - remFrac / 0.18))
                : (0.18 * Math.min(1, remFrac / 0.45));
            s.pitch += (desiredPitch - (s.pitch || 0)) * Math.min(1, dt * 7.0);
            s.roll *= Math.max(0, 1 - dt * 7.5);
            if (lWorld <= 0.14 || s.stateAgeSec > 18.0) {
                s.x = tdPt[0];
                s.y = tdPt[1];
                s.z = 0.0005;
                s.vz = 0;
                // 保留柔和拉平仰角进入 rollout 阶段缓慢放下前起落架
                s.pitch = Math.max(-0.08, Math.min(0.05, Number.isFinite(s.pitch) ? s.pitch : 0));
                s.roll *= 0.4;
                if (plan) s.yaw = normalizeAngle(s.yaw + normalizeAngle(plan.runwayHeadingWorldYaw - s.yaw) * 0.65);
                s.state = 'rollout';
                s.stateAgeSec = 0;
                s.rolloutHoldSec = 0;
            }
            continue;
        }

        const goalX = s.state === 'egress'
            ? (s.landingPlan?.approachFix?.[0] ?? s.homeX)
            : s.targetX;
        const goalY = s.state === 'egress'
            ? (s.landingPlan?.approachFix?.[1] ?? s.homeY)
            : s.targetY;
        const dx = goalX - s.x;
        const dy = goalY - s.y;
        const dist = Math.hypot(dx, dy);

        // 流畅转向 + 真实压坡横滚角（使用 3D 世界航向角，杜绝 168:105 宽高比导致的蟹行歪头！）
        const desiredYaw = dist > 0.0015 ? computeWorldHeadingYaw(s.x, s.y, goalX, goalY, s.yaw) : s.yaw;
        // 进近突防时轻微波浪机动规避防空炮火
        const jink = s.state === 'ingress' ? Math.sin(sim.simTimeSec * 2.6 + s.evadePhase) * 0.14 : 0;
        const yawDiff = normalizeAngle(desiredYaw + jink - s.yaw);
        const turnRate = s.state === 'attack_run' ? 4.2 : 3.4;
        const dYaw = Math.max(-turnRate * dt, Math.min(turnRate * dt, yawDiff));
        s.yaw = normalizeAngle(s.yaw + dYaw);
        const targetRoll = Math.max(-0.58, Math.min(0.58, -yawDiff * 0.85));
        s.roll += (targetRoll - s.roll) * Math.min(1, dt * 6.5);

        const speedMult = s.state === 'attack_run' ? 1.08 : 1.0;
        const worldSpd = s.speed * speedMult * 136;
        s.vx = (Math.sin(s.yaw) * worldSpd) / SANDTABLE_WORLD_W;
        s.vy = (Math.cos(s.yaw) * worldSpd) / SANDTABLE_WORLD_H;
        s.x = Math.max(0.01, Math.min(0.99, s.x + s.vx * dt));
        s.y = Math.max(0.01, Math.min(0.99, s.y + s.vy * dt));

        const targetZ = s.state === 'attack_run' ? 0.024 : 0.036;
        const dz = targetZ - s.z;
        s.z += dz * Math.min(1, dt * 3.2);
        const desiredPitch = Math.max(-0.30, Math.min(0.32, -dz * 14.0));
        s.pitch = Number.isFinite(s.pitch) ? s.pitch + (desiredPitch - s.pitch) * (1 - Math.exp(-6.2 * dt)) : desiredPitch;

        if (s.state === 'ingress') {
            if (dist <= 0.078) {
                s.state = 'attack_run';
                s.stateAgeSec = 0;
            } else if (s.stateAgeSec > 60.0) {
                s.state = 'egress';
                s.stateAgeSec = 0;
            }
        } else if (s.state === 'attack_run') {
            // 在俯冲窗口内发射空对地精确制导导弹（飞行速度略高于无人机且可被敌方防空拦截！）
            if (s.ammoLeft > 0 && s.fireCooldownSec <= 0 && dist <= 0.075 && Math.abs(yawDiff) < 0.78) {
                s.ammoLeft -= 1;
                s.fireCooldownSec = s.eraIndex >= 4 ? 0.95 : 1.25;
                sim.projectiles?.fireDroneOrdnance({
                    sortieId: s.id,
                    factionIdx: s.factionIdx,
                    startX: s.x,
                    startY: s.y,
                    startZ: s.z,
                    targetX: s.targetX,
                    targetY: s.targetY,
                    damage: s.eraIndex >= 4 ? 62 : 48,
                    isSilicon: s.eraIndex >= 4,
                });
            }
            if (s.ammoLeft <= 0 || s.stateAgeSec >= 16.0) {
                s.state = 'egress';
                s.stateAgeSec = 0;
            }
        } else if (s.state === 'egress') {
            const distToFixWorld = Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
            if (distToFixWorld <= 0.90 || s.stateAgeSec > 68.0) {
                const tdPt = s.landingPlan?.touchdownPt || [s.homeX, s.homeY];
                s.landingStartWorldDist = Math.max(1.2, Math.hypot((tdPt[0] - s.x) * SANDTABLE_WORLD_W, (tdPt[1] - s.y) * SANDTABLE_WORLD_H));
                s.state = 'landing';
                s.stateAgeSec = 0;
            }
        }
    }

    stepAntiAirOperations(sim, state, dt, siteIdxValid);
}
