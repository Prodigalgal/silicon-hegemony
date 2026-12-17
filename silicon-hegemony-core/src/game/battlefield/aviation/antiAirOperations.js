import { _airTargetsScratch, normalizeAngle } from './airSortieDispatch.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getEraRoleSpec, getFactionEraIndex } from '../../eraCatalog.js';
import { PROJECTILE_KINDS } from '../projectilePool.js';
import { getAirConvoyAltitude } from '../battlefieldVehicleBounds.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { actionInterrupted, recordRangedChance } from '../unitComposure.js';
import { findHostileGroundTargetForSite, getAntiAirMaxRange, getAntiAirSiteGroundRange } from './antiAirTargeting.js';
import { recordSiteTurretAim } from './siteTurretAim.js';
import { equipmentCannotOperate } from '../simulation/equipmentCrew.js';
import { aimAtAirTarget } from '../simulation/unitAimPose.js';

const _aaGroundTargetScratch = { x: 0, y: 0, vx: 0, vy: 0, dist: 0 };

export function stepAntiAirOperations(sim, state, dt, siteIdxValid) {
    const byId = state.worldSites.byId;
    if (!sim._aaSiteCooldownBySiteId) sim._aaSiteCooldownBySiteId = new Map();

    // ==================== 3. 收集所有可拦截的空中目标（攻击无人机 + 空运运输机 + 来袭敌方导弹！） ====================
    const airTargets = _airTargetsScratch;
    let airTargetCount = 0;
    const pushAirTarget = (airType, id, factionIdx, x, y, z, vx, vy, vz, priorityWeight) => {
        let slot = airTargets[airTargetCount];
        if (!slot) {
            slot = { airType, id, factionIdx, x, y, z, vx, vy, vz, priorityWeight };
            airTargets[airTargetCount] = slot;
        } else {
            slot.airType = airType;
            slot.id = id;
            slot.factionIdx = factionIdx;
            slot.x = x;
            slot.y = y;
            slot.z = z;
            slot.vx = vx;
            slot.vy = vy;
            slot.vz = vz;
            slot.priorityWeight = priorityWeight;
        }
        airTargetCount += 1;
    };

    for (let i = 0; i < sim.airSorties.length; i += 1) {
        const s = sim.airSorties[i];
        if (!s || s.state === 'crashing' || s.z < 0.008) continue;
        pushAirTarget(1, s.id, s.factionIdx, s.x, s.y, s.z, s.vx, s.vy, s.vz || 0, 1.0);
    }
    if (Array.isArray(sim.convoys)) {
        for (let i = 0; i < sim.convoys.length; i += 1) {
            const c = sim.convoys[i];
            if (!c || c.mode !== 'air' || c.status === 'boarding' || c.status === 'unloading' || c.status === 'crashing') continue;
            const cz = getAirConvoyAltitude(c);
            if (cz < 0.006) continue;
            pushAirTarget(
                2,
                c.id,
                c.factionIdx,
                c.x,
                c.y,
                cz,
                Number.isFinite(c.vx) ? c.vx : Math.sin(c.yaw || 0) * (c.speed || 0.0175),
                Number.isFinite(c.vy) ? c.vy : Math.cos(c.yaw || 0) * (c.speed || 0.0175),
                Number.isFinite(c.vz) ? c.vz : 0,
                c.purpose === 'paratroop_drop' ? 0.88 : 1.05,
            );
        }
    }
    // 收集所有在途的敌方攻击性导弹（直接迭代紧凑 activeMissileSlots，替代 520 槽全扫！）
    const pool = sim.projectiles;
    if (pool && pool.activeCount > 0) {
        if (pool.activeMissileSlots && pool.activeMissileCount !== undefined) {
            const mCnt = pool.activeMissileCount;
            const mSlots = pool.activeMissileSlots;
            for (let m = 0; m < mCnt; m += 1) {
                const p = mSlots[m];
                if (!pool.alive[p] || pool.targetAirType[p] !== 0) continue;
                if (pool.projHp[p] <= 0 || pool.z[p] < 0.0035) continue;
                pushAirTarget(3, pool.projId[p], pool.factionIdx[p], pool.x[p], pool.y[p], pool.z[p], pool.vx[p], pool.vy[p], pool.vz[p], 0.62);
            }
        } else {
            for (let p = 0; p < pool.maxProjectiles; p += 1) {
                if (!pool.alive[p] || !pool.isMissile[p] || pool.targetAirType[p] !== 0) continue;
                if (pool.projHp[p] <= 0 || pool.z[p] < 0.0035) continue;
                pushAirTarget(3, pool.projId[p], pool.factionIdx[p], pool.x[p], pool.y[p], pool.z[p], pool.vx[p], pool.vy[p], pool.vz[p], 0.62);
            }
        }
    }
    // ==================== 4a. 固定防空阵地（对空最高优先；对空射程内无敌机/来袭导弹时自动转入对地防御！） ====================
    const processAaSite = (site) => {
        if (!site || !site.ownerFactionId || site.status === 'constructing' || site.status === 'ruined') return;
        const isSamSite = site.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE;
        const isAaMgTurret = site.kind === WORLD_SITE_KINDS.AA_MG_TURRET;
        if (!isSamSite && !isAaMgTurret) return;

        const defFIdx = sim.factionIdxById.get(site.ownerFactionId);
        if (defFIdx === undefined) return;
        const defWarBits = sim.warMask ? sim.warMask[defFIdx] : 0;
        if (defWarBits === 0) return;

        const sid = site.id;
        const defEra = getFactionEraIndex(state.factions?.[site.ownerFactionId], 3);
        let cdEntry = sim._aaSiteCooldownBySiteId.get(sid);
        if (cdEntry) {
            if (isSamSite) {
                if (sim.simTimeSec < (cdEntry.samAt || 0) && !(defEra >= 4 && sim.simTimeSec >= (cdEntry.laserAt || 0))) return;
            } else if (sim.simTimeSec < (cdEntry.mgAt || 0) && (airTargetCount === 0 || sim.simTimeSec < (cdEntry.flakAt || 0))) {
                return;
            }
        }

        const maxRad = getAntiAirMaxRange(site.kind, defEra);
        const maxRadSq = maxRad * maxRad;
        const spx = site.planeX;
        const spy = site.planeY;
        let target = null;
        let bestScore = Infinity;
        let bestDist = maxRad;
        for (let t = 0; t < airTargetCount; t += 1) {
            const at = airTargets[t];
            if ((defWarBits & (1 << at.factionIdx)) === 0) continue;
            const dx = at.x - spx;
            const dy = at.y - spy;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRadSq) continue;
            const d = Math.sqrt(d2);
            const score = d * (at.priorityWeight || 1.0);
            if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                target = at;
            }
        }
        if (!target) {
            // 仅当对空射程内没有任何敌方空中目标时，降级锁定射程内的敌方地面单位/车队进行兼职对地打击
            const samGroundReady = isSamSite && sim.simTimeSec >= (cdEntry?.samAt || 0);
            const laserGroundReady = isSamSite && defEra >= 4 && sim.simTimeSec >= (cdEntry?.laserAt || 0);
            const mgGroundReady = isAaMgTurret && sim.simTimeSec >= (cdEntry?.mgAt || 0);
            if (!samGroundReady && !laserGroundReady && !mgGroundReady) return;

            const groundRange = getAntiAirSiteGroundRange(site.kind, defEra);
            const gTarget = findHostileGroundTargetForSite(sim, spx, spy, defWarBits, groundRange, _aaGroundTargetScratch);
            if (!gTarget) return;

            const siteLv = Math.max(1, Number(site.level) || 1);
            const siteHitRate = Math.min(1.0, 0.50 + Math.min(3, siteLv - 1) * (0.50 / 3));
            if (!cdEntry) {
                cdEntry = { samAt: 0, laserAt: 0, flakAt: 0, mgAt: 0 };
                sim._aaSiteCooldownBySiteId.set(sid, cdEntry);
            }

            if (isSamSite) {
                if (samGroundReady) {
                    const aimX = gTarget.x + gTarget.vx * 0.25;
                    const aimY = gTarget.y + gTarget.vy * 0.25;
                    recordSiteTurretAim(sim, sid, spx, spy, 0.0095, aimX, aimY, 0.002, { targetKind: 'ground' });
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_MISSILE,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0095,
                        targetX: aimX,
                        targetY: aimY,
                        targetZ: 0.002,
                        targetAirType: 0,
                        targetAirId: -1,
                        damage: defEra >= 4 ? 46 : 36,
                        jitterSeed: sim.stepCount + 13,
                        isSilicon: defEra >= 4,
                        hitRate: siteHitRate,
                    });
                    cdEntry.samAt = sim.simTimeSec + (defEra >= 4 ? 2.4 : 3.0);
                }
                if (laserGroundReady && gTarget.dist <= 0.052) {
                    const aimX = gTarget.x + gTarget.vx * 0.06;
                    const aimY = gTarget.y + gTarget.vy * 0.06;
                    recordSiteTurretAim(sim, sid, spx, spy, 0.0115, aimX, aimY, 0.0025, { targetKind: 'ground' });
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_LASER,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0115,
                        targetX: aimX,
                        targetY: aimY,
                        targetZ: 0.0025,
                        targetAirType: 0,
                        targetAirId: -1,
                        damage: 24,
                        jitterSeed: sim.stepCount + 5,
                        isSilicon: true,
                        hitRate: siteHitRate,
                    });
                    cdEntry.laserAt = sim.simTimeSec + 0.68;
                }
            } else if (isAaMgTurret && mgGroundReady) {
                recordSiteTurretAim(sim, sid, spx, spy, 0.0085, gTarget.x + gTarget.vx * 0.14, gTarget.y + gTarget.vy * 0.14, 0.0025, { targetKind: 'ground' });
                for (let b = 0; b < 2; b += 1) {
                    const lead = 0.12 + b * 0.04;
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_MG,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0085,
                        targetX: gTarget.x + gTarget.vx * lead,
                        targetY: gTarget.y + gTarget.vy * lead,
                        targetZ: 0.0025,
                        targetAirType: 0,
                        targetAirId: -1,
                        damage: defEra >= 4 ? 14 : 11,
                        jitterSeed: sim.stepCount * 11 + b * 23,
                        hitRate: siteHitRate,
                    });
                }
                cdEntry.mgAt = sim.simTimeSec + 0.62;
            }
            return;
        }

        const siteLv = Math.max(1, Number(site.level) || 1);
        const siteHitRate = Math.min(1.0, 0.50 + Math.min(3, siteLv - 1) * (0.50 / 3));
        if (!cdEntry) {
            cdEntry = { samAt: 0, laserAt: 0, flakAt: 0, mgAt: 0 };
            sim._aaSiteCooldownBySiteId.set(sid, cdEntry);
        }

        if (isSamSite) {
            const samReady = sim.simTimeSec >= (cdEntry.samAt || 0);
            const laserReady = defEra >= 4 && sim.simTimeSec >= (cdEntry.laserAt || 0);
            if (!samReady && !laserReady) return;

            if (samReady) {
                recordSiteTurretAim(
                    sim,
                    sid,
                    spx,
                    spy,
                    0.0095,
                    target.x + target.vx * 0.35,
                    target.y + target.vy * 0.35,
                    Math.max(0.008, target.z + (target.vz || 0) * 0.25),
                    { targetKind: 'air' },
                );
                for (let m = 0; m < 2; m += 1) {
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_MISSILE,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0095,
                        targetX: target.x + target.vx * 0.35,
                        targetY: target.y + target.vy * 0.35,
                        targetZ: Math.max(0.008, target.z + (target.vz || 0) * 0.25),
                        targetAirType: target.airType,
                        targetAirId: target.id,
                        damage: defEra >= 4 ? 50 : 40,
                        jitterSeed: sim.stepCount + m * 17,
                        isSilicon: defEra >= 4,
                        hitRate: siteHitRate,
                    });
                }
                cdEntry.samAt = sim.simTimeSec + (defEra >= 4 ? 2.2 : 2.8);
            }
            if (laserReady && bestDist <= 0.118) {
                recordSiteTurretAim(sim, sid, spx, spy, 0.0115, target.x, target.y, target.z, { targetKind: 'air' });
                sim.projectiles?.fireAntiAir({
                    kind: PROJECTILE_KINDS.AA_LASER,
                    factionIdx: defFIdx,
                    startX: spx,
                    startY: spy, siteId: sid,
                    startZ: 0.0115,
                    targetX: target.x,
                    targetY: target.y,
                    targetZ: target.z,
                    targetVx: target.vx,
                    targetVy: target.vy,
                    targetVz: target.vz,
                    targetAirType: target.airType,
                    targetAirId: target.id,
                    damage: 28,
                    jitterSeed: sim.stepCount + 5,
                    isSilicon: true,
                    hitRate: siteHitRate,
                });
                cdEntry.laserAt = sim.simTimeSec + 0.60;
            }
        } else if (isAaMgTurret) {
            const mgReady = sim.simTimeSec >= (cdEntry.mgAt || 0);
            const flakReady = sim.simTimeSec >= (cdEntry.flakAt || 0);
            if (!mgReady && !flakReady) return;

            if (mgReady) {
                const missileLead = target.airType === 3 ? Math.min(0.85, bestDist / 0.082) : 0;
                recordSiteTurretAim(
                    sim,
                    sid,
                    spx,
                    spy,
                    0.0085,
                    target.x + target.vx * missileLead,
                    target.y + target.vy * missileLead,
                    Math.max(0.005, target.z + target.vz * missileLead * 0.7),
                    { targetKind: 'air' },
                );
                for (let b = 0; b < 2; b += 1) {
                    const lead = missileLead > 0 ? missileLead + b * 0.06 : 0;
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_MG,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0085,
                        targetX: target.x + target.vx * lead,
                        targetY: target.y + target.vy * lead,
                        targetZ: Math.max(0.005, target.z + target.vz * missileLead * 0.7),
                        targetVx: target.vx,
                        targetVy: target.vy,
                        targetVz: target.vz,
                        targetAirType: target.airType,
                        targetAirId: target.id,
                        damage: target.airType === 3 ? 13 : 9,
                        jitterSeed: sim.stepCount * 11 + b * 23,
                        hitRate: siteHitRate,
                    });
                }
                cdEntry.mgAt = sim.simTimeSec + 0.62;
            }
            if (flakReady && bestDist <= 0.105) {
                recordSiteTurretAim(
                    sim,
                    sid,
                    spx,
                    spy,
                    0.0085,
                    target.x + target.vx * 0.30,
                    target.y + target.vy * 0.30,
                    Math.max(0.008, target.z),
                    { targetKind: 'air' },
                );
                for (let f = 0; f < 2; f += 1) {
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_FLAK,
                        factionIdx: defFIdx,
                        startX: spx,
                        startY: spy, siteId: sid,
                        startZ: 0.0085,
                        targetX: target.x + target.vx * 0.30,
                        targetY: target.y + target.vy * 0.30,
                        targetZ: Math.max(0.008, target.z),
                        targetAirType: target.airType,
                        targetAirId: target.id,
                        damage: 15,
                        jitterSeed: sim.stepCount * 7 + f * 31,
                        hitRate: siteHitRate,
                    });
                }
                cdEntry.flakAt = sim.simTimeSec + 0.96;
            }
        }
    };

    if (siteIdxValid) {
        const aaSites = sim._siteIndex.aaSites;
        for (let a = 0; a < aaSites.length; a += 1) {
            processAaSite(aaSites[a]);
        }
    } else {
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            processAaSite(byId[sid]);
        }
    }

    // ==================== 5. 机动野战防空载具严格分科（无空情时已由常规作战步接管对地，本段仅处理对空拦截） ====================
    if (airTargetCount === 0) return;
    if (!sim._aaVehicleMgAt) sim._aaVehicleMgAt = new Map();
    const useAaList = Boolean(
        sim._aaVehicleIndices
        && sim.aliveListLen > 0
        && sim.aliveListLen === sim.activeCount,
    );
    const loopLen = useAaList ? sim._aaVehicleCount : (sim.aliveListLen > 0 ? sim.aliveListLen : sim.capacity);
    const useCompact = !useAaList && sim.aliveListLen > 0;
    for (let ai = 0; ai < loopLen; ai += 1) {
        const u = useAaList ? sim._aaVehicleIndices[ai] : (useCompact ? sim.aliveIndices[ai] : ai);
        if (!sim.alive[u] || sim.embarkedFerryId[u] >= 0 || equipmentCannotOperate(sim, u, 'fire') || sim.ammo[u] === 0) continue;
        const uRole = sim.role[u];
        const isAaGunVeh = uRole === BATTLEFIELD_ROLES.AA_VEHICLE;
        const isSamVeh = uRole === BATTLEFIELD_ROLES.SAM_VEHICLE;
        if (!isAaGunVeh && !isSamVeh) continue;

        const mainReady = sim.attackCooldown[u] <= 0;
        const mgNextAt = sim._aaVehicleMgAt.get(u) || 0;
        const mgReady = isAaGunVeh && sim.simTimeSec >= mgNextAt;
        if (!mainReady && !mgReady) continue;

        const uFIdx = sim.factionIdx[u];
        const uWarBits = sim.warMask ? sim.warMask[uFIdx] : 0;
        if (uWarBits === 0) continue;

        const uEra = sim.unitEra ? sim.unitEra[u] : 3;
        const maxRange = getAntiAirMaxRange(uRole, uEra);
        const maxRangeSq = maxRange * maxRange;
        const ux = sim.x[u];
        const uy = sim.y[u];

        let target = null;
        let bestScore = Infinity;
        let bestDist = maxRange;
        for (let t = 0; t < airTargetCount; t += 1) {
            const at = airTargets[t];
            if ((uWarBits & (1 << at.factionIdx)) === 0) continue;
            const dx = at.x - ux;
            const dy = at.y - uy;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            const score = d * (at.priorityWeight || 1.0);
            if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                target = at;
            }
        }
        if (!target) continue;

        // 独立旋转炮塔/导弹发射架高速电动随动对准高空敌机/来袭导弹，不干扰车身行进方向！
        if (actionInterrupted(sim, u)) continue;
        const unitHitRate = recordRangedChance(sim, u, getEraRoleSpec(uRole, uEra), bestDist / maxRange);
        aimAtAirTarget(sim, u, target, dt);
        const targetTurretYaw = Math.atan2(target.x - sim.x[u], target.y - sim.y[u]);
        sim.turretYaw[u] = normalizeAngle(sim.turretYaw[u] + normalizeAngle(targetTurretYaw - sim.turretYaw[u]) * (1 - Math.exp(-15.0 * dt)));
        sim.fireRecoil[u] = Math.max(sim.fireRecoil[u] || 0, 0.75);

        if (isAaGunVeh) {
            // 严格绑定：防空机枪车（AA_VEHICLE）仅发射防空机枪 AA_MG（射速降低 100% -> 0.56s/2发）与高炮弹幕 AA_FLAK，绝不发导弹！
            if (mgReady) {
                const missileLead = target.airType === 3 ? Math.min(0.75, bestDist / 0.082) : 0;
                for (let b = 0; b < 2; b += 1) {
                    const lead = missileLead > 0 ? missileLead + b * 0.06 : 0;
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_MG,
                        factionIdx: uFIdx,
                        startX: sim.x[u],
                        startY: sim.y[u],
                        startZ: 0.0075,
                        targetX: target.x + target.vx * lead,
                        targetY: target.y + target.vy * lead,
                        targetZ: Math.max(0.005, target.z + target.vz * missileLead * 0.7),
                        targetVx: target.vx,
                        targetVy: target.vy,
                        targetVz: target.vz,
                        targetAirType: target.airType,
                        targetAirId: target.id,
                        damage: target.airType === 3 ? 12 : 8,
                        attackerIdx: u, attackerUid: sim.unitUid[u],
                        jitterSeed: sim.stepCount * 9 + u * 17 + b * 31,
                        hitRate: unitHitRate,
                    });
                }
                sim._aaVehicleMgAt.set(u, sim.simTimeSec + 0.56);
                sim.ammo[u] -= 1;
            }
            if (mainReady && sim.ammo[u] > 0) {
                for (let b = 0; b < 2; b += 1) {
                    sim.projectiles?.fireAntiAir({
                        kind: PROJECTILE_KINDS.AA_FLAK,
                        factionIdx: uFIdx,
                        startX: sim.x[u],
                        startY: sim.y[u],
                        startZ: 0.0075,
                        targetX: target.x + target.vx * 0.28,
                        targetY: target.y + target.vy * 0.28,
                        targetZ: Math.max(0.006, target.z),
                        targetAirType: target.airType,
                        targetAirId: target.id,
                        damage: uEra >= 4 ? 18 : 14,
                        attackerIdx: u, attackerUid: sim.unitUid[u],
                        jitterSeed: sim.stepCount * 5 + u * 11 + b * 29,
                        hitRate: unitHitRate,
                    });
                }
                sim.attackCooldown[u] = uEra >= 4 ? 0.84 : 0.96;
                sim.ammo[u] -= 1;
            }
        } else if (isSamVeh && mainReady) {
            // 严格绑定：防空导弹车（SAM_VEHICLE）仅发射追踪防空导弹 AA_MISSILE（Era 4 交替发射激光 AA_LASER），绝不发机枪子弹！
            const fireLaser = uEra >= 4 && ((sim.stepCount + u) % 3) === 0;
            const lead = fireLaser && target.airType !== 3 ? 0 : 0.28;
            sim.projectiles?.fireAntiAir({
                kind: fireLaser ? PROJECTILE_KINDS.AA_LASER : PROJECTILE_KINDS.AA_MISSILE,
                factionIdx: uFIdx,
                startX: sim.x[u],
                startY: sim.y[u],
                startZ: 0.0085,
                targetX: target.x + target.vx * lead,
                targetY: target.y + target.vy * lead,
                targetZ: Math.max(0.006, target.z),
                targetVx: target.vx,
                targetVy: target.vy,
                targetVz: target.vz,
                targetAirType: target.airType,
                targetAirId: target.id,
                damage: fireLaser ? 26 : (uEra >= 4 ? 46 : 38),
                attackerIdx: u, attackerUid: sim.unitUid[u],
                jitterSeed: sim.stepCount + u * 19,
                isSilicon: uEra >= 4,
                hitRate: unitHitRate,
            });
            sim.attackCooldown[u] = fireLaser ? 0.62 : (uEra >= 4 ? 1.85 : 2.15);
            sim.ammo[u] -= 1;
        }
    }
}
