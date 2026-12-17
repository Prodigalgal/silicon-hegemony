import {
    IMPACT_KINDS,
    IMPACT_MATERIALS,
    IMPACT_SURFACES,
    PROJECTILE_KINDS,
    WEAPON_PROJECTILE_BINDINGS,
} from './projectileCatalog.js';
import { getGroundUnitDimensions, MAX_GROUND_UNIT_RADIUS } from '../groundUnitDimensions.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getAirConvoyAltitude, intersectAircraftBody, intersectSurfaceConvoy } from '../battlefieldVehicleBounds.js';
import { applyAntiAirDamage } from '../airSortieSim.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { segmentSiteFootprintHit, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { damageWorldSite } from '../../sovereignty/worldSites.js';
import { applyConvoyCombatDamage } from '../sandboxLogistics.js';
import { BATTLEFIELD_ROLES, isVehicleTargetRole } from '../battlefieldCatalog.js';
import { advanceProjectileBodies, createProjectileSweep, disposeProjectileFlight, readProjectileBody } from './projectilePhysics.js';
import { emitGroundProjectileImpact, emitSiteCollapse, getSiteImpactMaterial } from './projectileContact.js';
import { ALTITUDE_WORLD_SCALE } from './shaftMotion.js';

function groundContactFraction(fromZ, toZ, level) {
    const drop = fromZ - toZ;
    return drop > 1e-6 ? Math.max(0, Math.min(1, (fromZ - level) / drop)) : 1;
}

function placeGroundContact(pool, i, x, y, z, level) {
    const t = groundContactFraction(pool.prevZ[i], z, level);
    pool.x[i] = pool.prevX[i] + (x - pool.prevX[i]) * t;
    pool.y[i] = pool.prevY[i] + (y - pool.prevY[i]) * t;
    pool.z[i] = level;
}

/**
 * 推进 20 Hz 物理弹道飞行、构造山脉拦截、直瞄碰撞与火炮抛物线范围溅射（紧凑活跃槽位 + O(1) 导弹/载具索引）。
 */
export function findGroundUnitHit(projectiles, sim, warMask, fromX, fromY, toX, toY, opts = null) {
    const { hashW, hashH, cellHead, nextUnit, alive, factionIdx, role, x, y } = sim;
    const checkAltitude = Boolean(opts?.checkAltitude);
    const fromZ = checkAltitude ? (opts.fromZ ?? 0) : 0;
    const toZ = checkAltitude ? (opts.toZ ?? 0) : 0;
    const extraWorldRadius = opts?.extraWorldRadius > 0 ? opts.extraWorldRadius : 0;
    const padX = (MAX_GROUND_UNIT_RADIUS + extraWorldRadius) / SANDTABLE_WORLD_W;
    const padY = (MAX_GROUND_UNIT_RADIUS + extraWorldRadius) / SANDTABLE_WORLD_H;
    const minX = Math.max(0, Math.floor((Math.min(fromX, toX) - padX) * hashW));
    const maxX = Math.min(hashW - 1, Math.floor((Math.max(fromX, toX) + padX) * hashW));
    const minY = Math.max(0, Math.floor((Math.min(fromY, toY) - padY) * hashH));
    const maxY = Math.min(hashH - 1, Math.floor((Math.max(fromY, toY) + padY) * hashH));
    const sweep = createProjectileSweep(fromX, fromY, toX, toY, fromZ, toZ, checkAltitude);
    let closest = Infinity;
    let target = -1;

    // 在碰撞使用的同一世界坐标中求弹段进入单位圆柱体（抛物弹道开启真实 3D 高度包络，高飞掠过前排不误爆！）的第一个交点。
    for (let cy = minY; cy <= maxY; cy += 1) {
        for (let cx = minX; cx <= maxX; cx += 1) {
            for (let u = cellHead[cy * hashW + cx]; u >= 0; u = nextUnit[u]) {
                if (!alive[u] || (warMask & (1 << factionIdx[u])) === 0) continue;
                const dimensions = getGroundUnitDimensions(role[u], sim.unitEra?.[u]);
                const entry = sweep(x[u], y[u], dimensions, extraWorldRadius);
                if (entry > 1 || entry >= closest) continue;
                closest = entry;
                target = u;
            }
        }
    }
    projectiles._groundUnitHitFraction = closest;
    return target;
}

export function step(projectiles, dt, sim, state, { deferStateWrites = false } = {}) {
    const raster = getBaseMapRaster(state?.campaignMap);
    const RW = raster?.width || 240;
    const RH = raster?.height || 150;
    const mountainMask = raster?.mountainMask || null;

    // 1. 推进爆炸/枪口火光/补给光环生命周期（无活跃爆炸时 O(1) 跳过）
    if (projectiles.impactActiveCount > 0) {
        for (let m = 0; m < projectiles.maxImpacts; m += 1) {
            if (!projectiles.impAlive[m]) continue;
            projectiles.impAge[m] += dt;
            if (projectiles.impAge[m] >= projectiles.impDuration[m]) {
                projectiles.impAlive[m] = 0;
                projectiles.impactActiveCount = Math.max(0, projectiles.impactActiveCount - 1);
            }
        }
    }

    const stepLen = projectiles.activeSlotCount;
    if (stepLen <= 0) {
        disposeProjectileFlight(projectiles);
        return;
    }

    // 一次预处理本拍活跃地面车队与空中目标索引，消除每发弹药内的 .find() 与 O(P*C) 扫描
    const groundConvoys = projectiles._groundConvoysScratch;
    groundConvoys.length = 0;
    let groundConvoyMask = 0;
    const airConvoyById = projectiles._airConvoyByIdScratch;
    airConvoyById.clear();
    const convoys = sim.convoys;
    if (Array.isArray(convoys) && convoys.length > 0) {
        for (let ci = convoys.length - 1; ci >= 0; ci -= 1) {
            const cv = convoys[ci];
            if (!cv || cv.status === 'crashing') continue;
            if (cv.mode === 'air') {
                if (cv.status !== 'unloading') airConvoyById.set(cv.id, cv);
            } else {
                groundConvoys.push(cv);
                if (cv.factionIdx >= 0 && cv.factionIdx < 31) {
                    groundConvoyMask |= (1 << cv.factionIdx);
                }
            }
        }
    }
    const airSortieById = projectiles._airSortieByIdScratch;
    airSortieById.clear();
    const airSorties = sim.airSorties;
    if (Array.isArray(airSorties) && airSorties.length > 0) {
        for (let si = 0; si < airSorties.length; si += 1) {
            const as = airSorties[si];
            if (as && as.state !== 'crashing') airSortieById.set(as.id, as);
        }
    }

    // 快照本拍活跃弹道索引列表（防中途 _killProjectile swap-with-last 跳过）
    const stepSlots = projectiles._stepSlotsScratch;
    for (let k = 0; k < stepLen; k += 1) {
        stepSlots[k] = projectiles.activeSlots[k];
    }
    const activeMissileSlots = projectiles.activeMissileSlots;
    const flightBodies = advanceProjectileBodies(projectiles, stepSlots, stepLen, dt);

    // 2. 仅推进活跃在途实体弹药（避免 520 槽位空扫）
    for (let sk = 0; sk < stepLen; sk += 1) {
        const i = stepSlots[sk];
        if (!projectiles.alive[i]) continue;
        projectiles.prevX[i] = projectiles.x[i];
        projectiles.prevY[i] = projectiles.y[i];
        projectiles.prevZ[i] = projectiles.z[i];
        projectiles.ageSec[i] += dt;
        readProjectileBody(projectiles, i, flightBodies.get(i));
        const nx = projectiles.x[i];
        const ny = projectiles.y[i];
        const nz = projectiles.z[i];

        if (nx < 0.002 || nx > 0.998 || ny < 0.002 || ny > 0.998 || projectiles.ageSec[i] >= projectiles.maxLifeSec[i]) {
            const expKind = projectiles.kind[i];
            if (
                expKind === PROJECTILE_KINDS.ARTILLERY_SHELL
                || expKind === PROJECTILE_KINDS.BOULDER
                || expKind === PROJECTILE_KINDS.DRONE_MISSILE
                || (expKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0)
            ) {
                projectiles._detonateSplash(i, sim, state, -1, deferStateWrites);
            } else if (expKind === PROJECTILE_KINDS.AT_ROCKET && projectiles.isMissShot[i] === 0) {
                projectiles._detonateSplash(i, sim, state, -1, deferStateWrites);
            } else if (expKind === PROJECTILE_KINDS.AA_FLAK) {
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.AIR, { kind: IMPACT_KINDS.FLAK_BURST, z: Math.max(0.015, nz), duration: 0.78, radius: 0.011 });
            } else if (expKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] > 0) {
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.AIR, { kind: IMPACT_KINDS.SAM_AIRBURST, z: Math.max(0.015, nz), duration: 0.55, radius: 0.010 });
            } else if (nx >= 0.002 && nx <= 0.998 && ny >= 0.002 && ny <= 0.998 && projectiles.targetAirType[i] === 0 && nz < 0.012) {
                emitGroundProjectileImpact(projectiles, i, raster, { duration: 0.25, radius: 0.0020 });
            }
            projectiles._killProjectile(i);
            continue;
        }

        const pKind = projectiles.kind[i];
        const fIdx = projectiles.factionIdx[i];

        // 2a. 3D 防空拦截弹药专属导引与高空近炸判定
        if (
            pKind === PROJECTILE_KINDS.AA_MISSILE
            || pKind === PROJECTILE_KINDS.AA_MG
            || pKind === PROJECTILE_KINDS.AA_FLAK
            || pKind === PROJECTILE_KINDS.AA_LASER
        ) {
            const airType = projectiles.targetAirType[i];
            const airId = projectiles.targetAirId[i];
            let hasTgt = false;
            let tgtX = 0;
            let tgtY = 0;
            let tgtZ = projectiles.burstAlt[i];
            let targetAircraft = null;
            if (airType === 1) {
                const as = airSortieById.get(airId);
                if (as) {
                    targetAircraft = as;
                    hasTgt = true;
                    tgtX = as.x;
                    tgtY = as.y;
                    tgtZ = Number.isFinite(as.z) ? as.z : 0.032;
                }
            } else if (airType === 2) {
                const cv = airConvoyById.get(airId);
                if (cv) {
                    targetAircraft = cv;
                    hasTgt = true;
                    tgtX = cv.x;
                    tgtY = cv.y;
                    tgtZ = getAirConvoyAltitude(cv);
                }
            } else if (airType === 3) {
                for (let mi = 0; mi < projectiles.activeMissileCount; mi += 1) {
                    const mp = activeMissileSlots[mi];
                    if (projectiles.alive[mp] && projectiles.projId[mp] === airId) {
                        hasTgt = true;
                        tgtX = projectiles.x[mp];
                        tgtY = projectiles.y[mp];
                        tgtZ = projectiles.z[mp];
                        break;
                    }
                }
            }

            if (pKind === PROJECTILE_KINDS.AA_MISSILE && hasTgt) {
                const boostT = Math.min(1.0, projectiles.ageSec[i] / 0.42);
                const samBase = projectiles.cruiseSpeed[i] > 0 ? projectiles.cruiseSpeed[i] : WEAPON_PROJECTILE_BINDINGS.aa_missile.speed;
                const desiredSpd = 0.016 + (samBase - 0.016) * boostT;
                const tdx = tgtX - nx;
                const tdy = tgtY - ny;
                const tdz = tgtZ - nz;
                const td3 = Math.max(1e-4, Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz));
                const invTd3 = desiredSpd / td3;
                const turnRate = projectiles.ageSec[i] < 0.16 ? 3.8 : 7.8;
                const turnK = Math.min(1, dt * turnRate);
                projectiles.vx[i] += (tdx * invTd3 - projectiles.vx[i]) * turnK;
                projectiles.vy[i] += (tdy * invTd3 - projectiles.vy[i]) * turnK;
                projectiles.vz[i] += (tdz * invTd3 - projectiles.vz[i]) * turnK;
            }

            let detonated = false;
            if (hasTgt && projectiles.isMissShot[i] === 0) {
                const hdx = tgtX - nx;
                const hdy = tgtY - ny;
                const hdz = (tgtZ - nz) * 0.72;
                const proxR = pKind === PROJECTILE_KINDS.AA_FLAK
                    ? 0.015
                    : (pKind === PROJECTILE_KINDS.AA_MG ? 0.0135 : 0.0145);
                const directHit = targetAircraft && (pKind === PROJECTILE_KINDS.AA_MG || pKind === PROJECTILE_KINDS.AA_LASER);
                const impactT = directHit
                    ? intersectAircraftBody(targetAircraft, tgtZ, projectiles.prevX[i], projectiles.prevY[i], projectiles.prevZ[i], nx, ny, nz)
                    : (hdx * hdx + hdy * hdy + hdz * hdz <= proxR * proxR ? 1 : Infinity);
                if (Number.isFinite(impactT)) {
                    const impK = pKind === PROJECTILE_KINDS.AA_LASER
                        ? IMPACT_KINDS.AA_LASER_HIT
                        : (pKind === PROJECTILE_KINDS.AA_FLAK
                            ? IMPACT_KINDS.FLAK_BURST
                            : (pKind === PROJECTILE_KINDS.AA_MG ? IMPACT_KINDS.SPARK : IMPACT_KINDS.SAM_AIRBURST));
                    applyAntiAirDamage(sim, airType, airId, projectiles.damage[i], {
                        impactKind: impK,
                        projectileKind: pKind,
                        isEnergy: projectiles.isEnergyFlag[i] === 1,
                        yaw: Math.atan2(projectiles.vx[i], projectiles.vy[i]),
                        attackerFactionIdx: fIdx,
                        attackerIdx: projectiles.attackerIdx[i],
                        bodyContact: Boolean(directHit),
                        x: projectiles.prevX[i] + (nx - projectiles.prevX[i]) * impactT,
                        y: projectiles.prevY[i] + (ny - projectiles.prevY[i]) * impactT,
                        z: projectiles.prevZ[i] + (nz - projectiles.prevZ[i]) * impactT,
                    });
                    detonated = true;
                }
            }
            // 防空速射机枪（AA_MG）机会截击：仅遍历紧凑活跃导弹槽位（0~15 vs 520！）
            if (!detonated && projectiles.isMissShot[i] === 0 && pKind === PROJECTILE_KINDS.AA_MG && airType > 0 && projectiles.activeMissileCount > 0) {
                const warBits = sim.warMask ? sim.warMask[fIdx] : 0;
                if (warBits !== 0) {
                    for (let mi = 0; mi < projectiles.activeMissileCount; mi += 1) {
                        const mp = activeMissileSlots[mi];
                        if (!projectiles.alive[mp] || projectiles.targetAirType[mp] !== 0) continue;
                        if ((warBits & (1 << projectiles.factionIdx[mp])) === 0) continue;
                        const mdx = projectiles.x[mp] - nx;
                        const mdy = projectiles.y[mp] - ny;
                        const mdz = (projectiles.z[mp] - nz) * 0.75;
                        if (mdx * mdx + mdy * mdy + mdz * mdz <= 0.013 * 0.013) {
                            applyAntiAirDamage(sim, 3, projectiles.projId[mp], projectiles.damage[i], {
                                impactKind: IMPACT_KINDS.SPARK,
                                projectileKind: pKind,
                                yaw: Math.atan2(projectiles.vx[i], projectiles.vy[i]),
                                attackerFactionIdx: fIdx,
                                attackerIdx: projectiles.attackerIdx[i],
                                x: projectiles.x[mp],
                                y: projectiles.y[mp],
                                z: projectiles.z[mp],
                            });
                            detonated = true;
                            break;
                        }
                    }
                }
            }
            if (!detonated && pKind === PROJECTILE_KINDS.AA_FLAK && projectiles.burstAlt[i] > 0 && nz >= projectiles.burstAlt[i]) {
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.AIR, {
                    kind: IMPACT_KINDS.FLAK_BURST,
                    duration: 0.85,
                    radius: 0.011,
                });
                const warBits = sim.warMask ? sim.warMask[fIdx] : 0;
                if (Array.isArray(airSorties)) {
                    for (let si = 0; si < airSorties.length; si += 1) {
                        const as = airSorties[si];
                        if (!as || as.state === 'crashing' || (warBits & (1 << as.factionIdx)) === 0) continue;
                        const adx = as.x - nx;
                        const ady = as.y - ny;
                        if (adx * adx + ady * ady <= 0.017 * 0.017) {
                            applyAntiAirDamage(sim, 1, as.id, projectiles.damage[i] * 0.75, {
                                impactKind: IMPACT_KINDS.FLAK_BURST,
                                projectileKind: pKind,
                                attackerFactionIdx: fIdx,
                                attackerIdx: projectiles.attackerIdx[i],
                                x: as.x,
                                y: as.y,
                                z: as.z,
                            });
                        }
                    }
                }
                if (airConvoyById.size > 0) {
                    airConvoyById.forEach((cv) => {
                        if (cv.status === 'boarding' || (warBits & (1 << cv.factionIdx)) === 0) return;
                        const cdx = cv.x - nx;
                        const cdy = cv.y - ny;
                        if (cdx * cdx + cdy * cdy <= 0.019 * 0.019) {
                            applyAntiAirDamage(sim, 2, cv.id, projectiles.damage[i] * 0.85, {
                                impactKind: IMPACT_KINDS.FLAK_BURST,
                                projectileKind: pKind,
                                attackerFactionIdx: fIdx,
                                attackerIdx: projectiles.attackerIdx[i],
                                x: cv.x,
                                y: cv.y,
                                z: Number.isFinite(cv.z) ? cv.z : nz,
                            });
                        }
                    });
                }
                if (warBits !== 0 && projectiles.activeMissileCount > 0) {
                    for (let mi = 0; mi < projectiles.activeMissileCount; mi += 1) {
                        const mp = activeMissileSlots[mi];
                        if (!projectiles.alive[mp] || projectiles.targetAirType[mp] !== 0) continue;
                        if ((warBits & (1 << projectiles.factionIdx[mp])) === 0) continue;
                        const mdx = projectiles.x[mp] - nx;
                        const mdy = projectiles.y[mp] - ny;
                        if (mdx * mdx + mdy * mdy <= 0.018 * 0.018) {
                            applyAntiAirDamage(sim, 3, projectiles.projId[mp], projectiles.damage[i] * 0.95, {
                                impactKind: IMPACT_KINDS.FLAK_BURST,
                                projectileKind: pKind,
                                attackerFactionIdx: fIdx,
                                attackerIdx: projectiles.attackerIdx[i],
                                x: projectiles.x[mp],
                                y: projectiles.y[mp],
                                z: projectiles.z[mp],
                            });
                        }
                    }
                }
                detonated = true;
            }
            if (detonated || airType > 0) {
                if (detonated) projectiles._killProjectile(i);
                continue;
            }
        }

        // 肩扛反坦火箭弹（AT_ROCKET）
        if (pKind === PROJECTILE_KINDS.AT_ROCKET && projectiles.ageSec[i] <= 0.30) {
            const vx0 = projectiles.vx[i];
            const vy0 = projectiles.vy[i];
            const hSpd = Math.sqrt(vx0 * vx0 + vy0 * vy0);
            const cruise = projectiles.cruiseSpeed[i] > 0 ? projectiles.cruiseSpeed[i] : WEAPON_PROJECTILE_BINDINGS.at_rocket.speed;
            if (hSpd > 1e-4 && hSpd < cruise) {
                const nextSpd = Math.min(cruise, hSpd + (cruise * 2.1) * dt);
                const scale = nextSpd / hSpd;
                projectiles.vx[i] = vx0 * scale;
                projectiles.vy[i] = vy0 * scale;
            }
        }

        // 无人机空地导弹 & 战略导弹发射井高抛物线弹道导弹（burstAlt > 0.01 时走弹道高弧爬升 -> 末段俯冲制导）
        if (pKind === PROJECTILE_KINDS.DRONE_MISSILE) {
            const boostT = Math.min(1.0, projectiles.ageSec[i] / 0.55);
            const cruise = projectiles.cruiseSpeed[i] > 0 ? projectiles.cruiseSpeed[i] : WEAPON_PROJECTILE_BINDINGS.drone_missile.speed;
            const curSpd = cruise * (0.54 + 0.46 * boostT);
            const tdx = projectiles.targetX[i] - nx;
            const tdy = projectiles.targetY[i] - ny;
            let desiredZ = projectiles.targetZ[i] || 0.002;
            const peakAlt = projectiles.burstAlt[i];
            if (peakAlt > 0.01) {
                const totalH = Math.max(0.015, Math.hypot(projectiles.targetX[i] - projectiles.originX[i], projectiles.targetY[i] - projectiles.originY[i]));
                const remH = Math.hypot(tdx, tdy);
                const prog = Math.max(0, Math.min(1, 1 - remH / totalH));
                // 发射后前 85% 沿正弦弹道拱形飞越防空高空，末段 15% 急剧俯冲命中目标！
                desiredZ = prog < 0.88
                    ? (0.002 + peakAlt * Math.sin(Math.min(1, prog / 0.94) * Math.PI))
                    : (projectiles.targetZ[i] || 0.0018);
            }
            const tdz = desiredZ - nz;
            const td3 = Math.max(1e-4, Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz));
            const invTd3 = curSpd / td3;
            const guideK = Math.min(1, dt * (peakAlt > 0.01 ? 3.8 : 4.5));
            projectiles.vx[i] += (tdx * invTd3 - projectiles.vx[i]) * guideK;
            projectiles.vy[i] += (tdy * invTd3 - projectiles.vy[i]) * guideK;
            projectiles.vz[i] += (tdz * invTd3 - projectiles.vz[i]) * guideK;
        }

        // 防空导弹兼顾对地打击（targetAirType === 0）：冷点火小仰角跃升 -> 迅速俯冲压低弹道精确制导命中地面目标
        if (pKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0) {
            const age = projectiles.ageSec[i];
            const boostT = Math.min(1.0, age / 0.38);
            const cruise = projectiles.cruiseSpeed[i] > 0 ? projectiles.cruiseSpeed[i] : WEAPON_PROJECTILE_BINDINGS.aa_missile.speed;
            const curSpd = 0.015 + (cruise - 0.015) * boostT;
            const tdx = projectiles.targetX[i] - nx;
            const tdy = projectiles.targetY[i] - ny;
            const hRem = Math.hypot(tdx, tdy);
            const desiredZ = (age < 0.16 && hRem > 0.012) ? 0.016 : (projectiles.targetZ[i] || 0.002);
            const tdz = desiredZ - nz;
            const td3 = Math.max(1e-4, Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz));
            const invTd3 = curSpd / td3;
            const guideK = Math.min(1, dt * (age < 0.16 ? 4.5 : 8.5));
            projectiles.vx[i] += (tdx * invTd3 - projectiles.vx[i]) * guideK;
            projectiles.vy[i] += (tdy * invTd3 - projectiles.vy[i]) * guideK;
            projectiles.vz[i] += (tdz * invTd3 - projectiles.vz[i]) * guideK;
        }

        if (pKind === PROJECTILE_KINDS.ARTILLERY_SHELL || pKind === PROJECTILE_KINDS.BOULDER || pKind === PROJECTILE_KINDS.DRONE_MISSILE) {
            if (nz <= 0.0025) {
                projectiles._detonateSplash(i, sim, state, -1, deferStateWrites);
                projectiles._killProjectile(i);
            }
            continue;
        }
        const isParabolicShaft = pKind === PROJECTILE_KINDS.ARROW || pKind === PROJECTILE_KINDS.JAVELIN;
        const groundZ = isParabolicShaft ? 0 : 0.0005;
        const reachedGround = nz <= groundZ;

        if (mountainMask && nz < 0.012) {
            let gx = (nx * RW) | 0;
            let gy = (ny * RH) | 0;
            if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
            if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
            if (mountainMask[gy * RW + gx]) {
                if (pKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0) {
                    projectiles._detonateSplash(i, sim, state, -1, deferStateWrites, IMPACT_SURFACES.TERRAIN);
                } else {
                    projectiles._emitProjectileImpact(i, IMPACT_SURFACES.TERRAIN, { z: 0, duration: 0.25, radius: 0.0028, material: IMPACT_MATERIALS.STONE });
                }
                projectiles._killProjectile(i);
                continue;
            }
        }

        const shooterFid = sim.factionIds[fIdx];
        const myWarMask = sim.warMask ? sim.warMask[fIdx] : 0;
        if (myWarMask === 0 && !isParabolicShaft) {
            if (reachedGround) {
                placeGroundContact(projectiles, i, nx, ny, nz, groundZ);
                emitGroundProjectileImpact(projectiles, i, raster);
                projectiles._killProjectile(i);
            }
            continue;
        }

        const fromX = projectiles.prevX[i];
        const fromY = projectiles.prevY[i];
        const fromZ = projectiles.prevZ[i];
        const canHitMobileTarget = myWarMask !== 0 && projectiles.isMissShot[i] === 0;
        const hitUnit = canHitMobileTarget
            ? projectiles._findGroundUnitHit(sim, myWarMask, fromX, fromY, nx, ny, isParabolicShaft ? {
                checkAltitude: true,
                fromZ,
                toZ: nz,
                extraWorldRadius: pKind === PROJECTILE_KINDS.JAVELIN ? 0.045 : 0.025,
            } : null)
            : -1;
        let hitTime = hitUnit >= 0 ? projectiles._groundUnitHitFraction : Infinity;
        let hitConvoy = null;
        let hitConvoyEra = 3;
        let hitSiteId = null;
        let hitFootprint = null;

        // 单位、车队和建筑使用同一个弹段参数，较早接触的实体先受击（抛物标枪/箭矢同步判定 3D 高度包络）。
        if (hitTime > 0 && canHitMobileTarget && (myWarMask & groundConvoyMask) !== 0) {
            for (let ci = 0; ci < groundConvoys.length; ci += 1) {
                const cv = groundConvoys[ci];
                if (cv.hp <= 0 || cv.status === 'crashing' || (myWarMask & (1 << cv.factionIdx)) === 0) continue;
                const eraIndex = Number.isFinite(cv.eraIndex) ? cv.eraIndex : getFactionEraIndex(state?.factions?.[cv.factionId], 3);
                const hitAt = intersectSurfaceConvoy(cv, eraIndex, fromX, fromY, nx, ny);
                if (hitAt < hitTime) {
                    if (isParabolicShaft) {
                        const zAt = fromZ + (nz - fromZ) * hitAt;
                        if (Math.min(zAt, nz) > 0.0056) continue;
                    }
                    hitConvoy = cv;
                    hitConvoyEra = eraIndex;
                    hitTime = hitAt;
                }
            }
        }

        if (hitTime > 0 && myWarMask !== 0 && shooterFid && sim._siteCount > 0) {
            const siteCellHead = sim._siteCellHead;
            const siteNext = sim._siteNext;
            const siteFootprints = sim._siteFootprints;
            const siteOwnerFIdx = sim._siteOwnerFIdx;
            const siteTargetable = sim._siteTargetable;
            const siteIds = sim._siteIds;
            const left = Math.max(0, Math.floor(Math.min(nx, fromX) * sim.hashW) - 1);
            const right = Math.min(sim.hashW - 1, Math.floor(Math.max(nx, fromX) * sim.hashW) + 1);
            const top = Math.max(0, Math.floor(Math.min(ny, fromY) * sim.hashH) - 1);
            const bottom = Math.min(sim.hashH - 1, Math.floor(Math.max(ny, fromY) * sim.hashH) + 1);
            for (let cy = top; cy <= bottom; cy += 1) {
                const row = cy * sim.hashW;
                for (let cx = left; cx <= right; cx += 1) {
                    let sIdx = siteCellHead[row + cx];
                    while (sIdx >= 0) {
                        const footprint = siteFootprints[sIdx];
                        const owner = siteOwnerFIdx[sIdx];
                        if (siteTargetable[sIdx] && footprint && owner >= 0 && (myWarMask & (1 << owner)) !== 0) {
                            const t = segmentSiteFootprintHit(footprint, fromX, fromY, nx, ny);
                            if (t < hitTime && state.worldSites?.byId?.[siteIds[sIdx]]?.status !== 'ruined') {
                                if (isParabolicShaft) {
                                    const zAt = fromZ + (nz - fromZ) * t;
                                    if (Math.min(zAt, nz) > 0.0092) {
                                        sIdx = siteNext[sIdx];
                                        continue;
                                    }
                                }
                                hitTime = t;
                                hitSiteId = siteIds[sIdx];
                                hitFootprint = footprint;
                            }
                        }
                        sIdx = siteNext[sIdx];
                    }
                }
            }
        }

        const isSurfaceSam = pKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0;
        const surfaceSamTouchdown = isSurfaceSam && projectiles.ageSec[i] >= 0.14 && nz <= 0.0032;
        if (!Number.isFinite(hitTime)) {
            if (surfaceSamTouchdown) {
                projectiles._detonateSplash(i, sim, state, -1, deferStateWrites);
                projectiles._killProjectile(i);
            } else if (reachedGround) {
                placeGroundContact(projectiles, i, nx, ny, nz, groundZ);
                emitGroundProjectileImpact(projectiles, i, raster);
                projectiles._killProjectile(i);
            }
            continue;
        }
        const hitX = fromX + (nx - fromX) * hitTime;
        const hitY = fromY + (ny - fromY) * hitTime;
        projectiles.x[i] = hitX;
        projectiles.y[i] = hitY;
        projectiles.z[i] = projectiles.prevZ[i] + (nz - projectiles.prevZ[i]) * hitTime;
        const isHeavyImpact = pKind === PROJECTILE_KINDS.TANK_AP
            || pKind === PROJECTILE_KINDS.AT_ROCKET
            || pKind === PROJECTILE_KINDS.AA_MISSILE;

        if (hitSiteId !== null) {
            const material = getSiteImpactMaterial(state.worldSites?.byId?.[hitSiteId], state);
            const normal = { x: 0, y: 0 };
            siteFootprintDistance(hitFootprint, hitX, hitY, normal);
            // 强化步兵小队、重火力和反坦武器对敌对建筑的破坏力。
            const siteMult = isHeavyImpact
                ? 1.50
                : ((pKind === PROJECTILE_KINDS.RIFLE_TRACER || pKind === PROJECTILE_KINDS.MG_BURST || pKind === PROJECTILE_KINDS.ENERGY_BEAM)
                    ? 1.48
                    : 1.15);
            const dmg = Math.max(12, Math.round(projectiles.damage[i] * siteMult));
            if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                sim.pendingSocietyMutations.push({
                    type: 'damage_site',
                    siteId: hitSiteId,
                    damage: dmg,
                    attackerFactionId: shooterFid,
                });
            } else {
                const dRes = damageWorldSite(state, hitSiteId, dmg, { attackerFactionId: shooterFid });
                if (dRes?.destroyed && dRes.site) {
                    emitSiteCollapse(projectiles, dRes.site, material, fIdx);
                    sim.summaryRevision += 1;
                }
            }
            projectiles._emitProjectileImpact(i, IMPACT_SURFACES.STRUCTURE, {
                material,
                normalYaw: Math.atan2(normal.x, normal.y),
                z: Math.max(0, Math.min(projectiles.z[i], (hitFootprint.height ?? Infinity) / ALTITUDE_WORLD_SCALE)),
                kind: isSurfaceSam ? IMPACT_KINDS.MISSILE_HIT : (isHeavyImpact ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK),
                duration: isSurfaceSam ? 0.80 : (isHeavyImpact ? 0.36 : 0.22),
                radius: isSurfaceSam ? 0.0095 : (isHeavyImpact ? 0.0052 : 0.0030),
            });
        } else if (hitConvoy) {
            const antiVehBoost = Math.max(1, projectiles.antiVehicleMult[i]);
            const material = hitConvoyEra < 2 && hitConvoy.mode !== 'rail' ? IMPACT_MATERIALS.WOOD : IMPACT_MATERIALS.METAL;
            applyConvoyCombatDamage(sim, hitConvoy, projectiles.damage[i] * 1.15 * antiVehBoost, {
                impactKind: isHeavyImpact ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK,
                explosive: projectiles.splashRadius[i] > 0,
                attackerIdx: projectiles.attackerIdx[i],
                emitImpact: false,
            });
            if (projectiles.splashRadius[i] > 0) {
                projectiles._detonateSplash(i, sim, state, -1, deferStateWrites, IMPACT_SURFACES.VEHICLE, hitConvoy, material);
            } else {
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.VEHICLE, {
                    material,
                    normalYaw: Math.atan2((hitX - hitConvoy.x) * SANDTABLE_WORLD_W, (hitY - hitConvoy.y) * SANDTABLE_WORLD_H),
                    kind: isHeavyImpact ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK,
                    duration: 0.34,
                    radius: isHeavyImpact ? 0.0052 : 0.0028,
                });
            }
        } else {
            const role = sim.role[hitUnit];
            const era = sim.unitEra?.[hitUnit] ?? 3;
            const vehicle = isVehicleTargetRole(role) && !(role === BATTLEFIELD_ROLES.TANK && era < 2);
            const surface = vehicle ? IMPACT_SURFACES.VEHICLE : IMPACT_SURFACES.UNIT;
            const height = getGroundUnitDimensions(role, era).height;
            const hitZ = Math.max(0, Math.min(projectiles.z[i], height * 0.83 / ALTITUDE_WORLD_SCALE));
            const blast = projectiles.splashRadius[i] > 0;
            const material = vehicle ? (era < 2 ? IMPACT_MATERIALS.WOOD : IMPACT_MATERIALS.METAL) : IMPACT_MATERIALS.FLESH;
            const outwardYaw = Math.atan2((hitX - sim.x[hitUnit]) * SANDTABLE_WORLD_W, (hitY - sim.y[hitUnit]) * SANDTABLE_WORLD_H);
            const shieldBlocked = projectiles._applyHitDamage(i, hitUnit, sim, 1.0, !blast);
            if (blast) {
                projectiles.z[i] = hitZ;
                projectiles._detonateSplash(i, sim, state, hitUnit, deferStateWrites, surface, null, material);
            } else {
                projectiles._emitProjectileImpact(i, surface, {
                    kind: shieldBlocked ? IMPACT_KINDS.SHIELD_BLOCK : (isHeavyImpact ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK),
                    material: shieldBlocked ? (era === 0 ? IMPACT_MATERIALS.WOOD : IMPACT_MATERIALS.METAL) : material,
                    normalYaw: outwardYaw,
                    z: hitZ,
                    duration: isHeavyImpact ? 0.30 : 0.22,
                    radius: isHeavyImpact ? 0.0052 : 0.0028,
                });
            }
        }
        projectiles._killProjectile(i);
    }
}
