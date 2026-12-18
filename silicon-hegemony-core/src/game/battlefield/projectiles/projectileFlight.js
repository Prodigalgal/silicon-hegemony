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
import { getEraRoleSpec, getFactionEraIndex } from '../../eraCatalog.js';
import { segmentSiteFootprintHit, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { damageWorldSite } from '../../sovereignty/worldSites.js';
import { applyConvoyCombatDamage } from '../sandboxLogistics.js';
import { BATTLEFIELD_ROLES, isVehicleTargetRole } from '../battlefieldCatalog.js';
import {
    advanceProjectileBodies,
    advanceSingleProjectileBody,
    createGroundUnitSweep,
    disposeProjectileFlight,
    readProjectileBody,
} from './projectilePhysics.js';
import { emitGroundProjectileImpact, emitSiteCollapse, getSiteImpactMaterial } from './projectileContact.js';
import { ALTITUDE_WORLD_SCALE } from './shaftMotion.js';
import {
    ALTITUDE_METRES,
    ARMOR_BALLISTICS_CONFIG,
    ARMOR_OUTCOMES,
    evaluateArmorContact,
    getUnitArmorHullProfile,
    PLANE_X_METRES,
    PLANE_Y_METRES,
    resolveArmorFaceNormalWorld,
} from './armorBallistics.js';

const SWEEP_HIT_SCRATCH = {
    toi: Infinity,
    normalX: 0,
    normalY: 0,
    normalZ: 1,
    localNormalX: 0,
    localNormalY: 0,
    localNormalZ: 1,
    isArmorBox: false,
};

function groundContactFraction(fromZ, toZ, level) {
    const drop = fromZ - toZ;
    return drop > 1e-6 ? Math.max(0, Math.min(1, (fromZ - level) / drop)) : 1;
}

function placeGroundContact(pool, i, fromX, fromY, fromZ, toX, toY, toZ, level) {
    const t = groundContactFraction(fromZ, toZ, level);
    pool.x[i] = fromX + (toX - fromX) * t;
    pool.y[i] = fromY + (toY - fromY) * t;
    pool.z[i] = level;
}

function sampleMountainSegment(mountainMask, RW, RH, fromX, fromY, fromZ, toX, toY, toZ, multiSample) {
    if (!mountainMask) return Infinity;
    if (!multiSample) {
        if (toZ >= 0.012) return Infinity;
        let gx = (toX * RW) | 0;
        let gy = (toY * RH) | 0;
        if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
        if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
        return mountainMask[gy * RW + gx] ? 1 : Infinity;
    }
    if (Math.min(fromZ, toZ) >= 0.012) return Infinity;
    const samples = 4;
    for (let s = 1; s <= samples; s += 1) {
        const t = s / samples;
        const z = fromZ + (toZ - fromZ) * t;
        if (z >= 0.012) continue;
        const x = fromX + (toX - fromX) * t;
        const y = fromY + (toY - fromY) * t;
        let gx = (x * RW) | 0;
        let gy = (y * RH) | 0;
        if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
        if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
        if (mountainMask[gy * RW + gx]) return t;
    }
    return Infinity;
}

/**
 * 推进 20 Hz 物理弹道飞行、构造山脉拦截、直瞄碰撞、装甲跳弹续飞与火炮抛物线范围溅射。
 */
export function findGroundUnitHit(projectiles, sim, warMask, fromX, fromY, toX, toY, opts = null) {
    const { hashW, hashH, cellHead, nextUnit, alive, factionIdx, role, x, y, yaw, unitEra, unitUid } = sim;
    const checkAltitude = Boolean(opts?.checkAltitude);
    const fromZ = checkAltitude ? (opts.fromZ ?? 0) : 0;
    const toZ = checkAltitude ? (opts.toZ ?? 0) : 0;
    const extraWorldRadius = opts?.extraWorldRadius > 0 ? opts.extraWorldRadius : 0;
    const hitAllFactions = Boolean(opts?.hitAllFactions);
    const ignoreUnitIdx = Number.isInteger(opts?.ignoreUnitIdx) ? opts.ignoreUnitIdx : -1;
    const ignoreUnitUid = opts?.ignoreUnitUid ?? 0;

    const padX = (MAX_GROUND_UNIT_RADIUS + extraWorldRadius) / SANDTABLE_WORLD_W;
    const padY = (MAX_GROUND_UNIT_RADIUS + extraWorldRadius) / SANDTABLE_WORLD_H;
    const minX = Math.max(0, Math.floor((Math.min(fromX, toX) - padX) * hashW));
    const maxX = Math.min(hashW - 1, Math.floor((Math.max(fromX, toX) + padX) * hashW));
    const minY = Math.max(0, Math.floor((Math.min(fromY, toY) - padY) * hashH));
    const maxY = Math.min(hashH - 1, Math.floor((Math.max(fromY, toY) + padY) * hashH));
    const sweep = createGroundUnitSweep(fromX, fromY, toX, toY, fromZ, toZ, checkAltitude);
    let closest = Infinity;
    let target = -1;
    const best = projectiles._groundUnitHitInfo;
    if (best) {
        best.toi = Infinity;
        best.isArmorBox = false;
    }

    // 在碰撞使用的同一世界坐标中求弹段进入单位刚体（装甲车体用朝向简化盒，步兵用圆柱体）的第一个交点。
    for (let cy = minY; cy <= maxY; cy += 1) {
        for (let cx = minX; cx <= maxX; cx += 1) {
            for (let u = cellHead[cy * hashW + cx]; u >= 0; u = nextUnit[u]) {
                if (!alive[u]) continue;
                if (!hitAllFactions && (warMask & (1 << factionIdx[u])) === 0) continue;
                if (u === ignoreUnitIdx && (ignoreUnitUid === 0 || !unitUid || unitUid[u] === ignoreUnitUid)) continue;
                const uRole = role[u];
                const uEra = unitEra?.[u] ?? 3;
                const dimensions = getGroundUnitDimensions(uRole, uEra);
                const entry = sweep(x[u], y[u], yaw?.[u] || 0, uRole, uEra, dimensions, extraWorldRadius, SWEEP_HIT_SCRATCH);
                if (entry > 1 || entry >= closest) continue;
                closest = entry;
                target = u;
                if (best) {
                    best.toi = entry;
                    best.normalX = SWEEP_HIT_SCRATCH.normalX;
                    best.normalY = SWEEP_HIT_SCRATCH.normalY;
                    best.normalZ = SWEEP_HIT_SCRATCH.normalZ;
                    best.localNormalX = SWEEP_HIT_SCRATCH.localNormalX;
                    best.localNormalY = SWEEP_HIT_SCRATCH.localNormalY;
                    best.localNormalZ = SWEEP_HIT_SCRATCH.localNormalZ;
                    best.isArmorBox = SWEEP_HIT_SCRATCH.isArmorBox;
                }
            }
        }
    }
    projectiles._groundUnitHitFraction = closest;
    return target;
}

function recordArmorHitTremor(sim, unitIdx, projectiles, projIdx, severity) {
    if (!sim.lastHitDirX) return;
    let hdx = sim.x[unitIdx] - projectiles.x[projIdx];
    let hdy = sim.y[unitIdx] - projectiles.y[projIdx];
    let hLen = Math.hypot(hdx, hdy);
    if (hLen < 1e-4) {
        hdx = projectiles.vx[projIdx];
        hdy = projectiles.vy[projIdx];
        hLen = Math.max(1e-4, Math.hypot(hdx, hdy));
    }
    sim.lastHitDirX[unitIdx] = hdx / hLen;
    sim.lastHitDirY[unitIdx] = hdy / hLen;
    sim.lastHitSeverity[unitIdx] = Math.max(sim.lastHitSeverity[unitIdx] || 0, severity);
    sim.lastHitIsEnergy[unitIdx] = projectiles.isEnergyFlag[projIdx] === 1 ? 1 : 0;
}

function resolveGroundSegment(
    projectiles,
    i,
    dt,
    sim,
    state,
    raster,
    mountainMask,
    RW,
    RH,
    groundConvoys,
    groundConvoyMask,
    deferStateWrites,
    fromX,
    fromY,
    fromZ,
    nx,
    ny,
    nz,
    ageBeforeStep,
    subPass,
) {
    const pKind = projectiles.kind[i];
    const fIdx = projectiles.factionIdx[i];
    const isRicocheted = projectiles.ricochetCount[i] > 0;
    const isParabolicShaft = pKind === PROJECTILE_KINDS.ARROW || pKind === PROJECTILE_KINDS.JAVELIN;
    const groundZ = 0;
    const reachedGround = nz <= groundZ;
    const groundTime = reachedGround ? groundContactFraction(fromZ, nz, groundZ) : Infinity;

    const mountainTime = sampleMountainSegment(mountainMask, RW, RH, fromX, fromY, fromZ, nx, ny, nz, isRicocheted);
    if (!isRicocheted && Number.isFinite(mountainTime)) {
        if (pKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0) {
            projectiles._detonateSplash(i, sim, state, -1, deferStateWrites, IMPACT_SURFACES.TERRAIN);
        } else {
            projectiles._emitProjectileImpact(i, IMPACT_SURFACES.TERRAIN, { z: 0, duration: 0.25, radius: 0.0028, material: IMPACT_MATERIALS.STONE });
        }
        projectiles._killProjectile(i);
        return;
    }

    const shooterFid = sim.factionIds[fIdx];
    const myWarMask = sim.warMask ? sim.warMask[fIdx] : 0;
    const hitAllFactions = isRicocheted;
    if (!hitAllFactions && myWarMask === 0 && !isParabolicShaft) {
        if (reachedGround) {
            placeGroundContact(projectiles, i, fromX, fromY, fromZ, nx, ny, nz, groundZ);
            emitGroundProjectileImpact(projectiles, i, raster);
            projectiles._killProjectile(i);
        }
        return;
    }

    const checkAltitude = isParabolicShaft || isRicocheted;
    const canHitMobileTarget = (hitAllFactions || myWarMask !== 0) && projectiles.isMissShot[i] === 0;
    const hitUnit = canHitMobileTarget
        ? projectiles._findGroundUnitHit(sim, myWarMask, fromX, fromY, nx, ny, {
            checkAltitude,
            fromZ,
            toZ: nz,
            extraWorldRadius: isParabolicShaft ? (pKind === PROJECTILE_KINDS.JAVELIN ? 0.045 : 0.025) : 0,
            hitAllFactions,
            ignoreUnitIdx: isRicocheted ? projectiles.ricochetIgnoreSlot[i] : -1,
            ignoreUnitUid: isRicocheted ? projectiles.ricochetIgnoreUid[i] : 0,
        })
        : -1;
    let hitTime = hitUnit >= 0 ? projectiles._groundUnitHitFraction : Infinity;
    let hitConvoy = null;
    let hitConvoyEra = 3;
    let hitSiteId = null;
    let hitSiteOwnerFIdx = -1;
    let hitFootprint = null;

    // 单位、车队和建筑/掩体使用同一个弹段参数，较早接触的实体先受击（跳弹与抛物弹同步判定 3D 高度包络）。
    if (hitTime > 0 && canHitMobileTarget && (hitAllFactions || (myWarMask & groundConvoyMask) !== 0)) {
        for (let ci = 0; ci < groundConvoys.length; ci += 1) {
            const cv = groundConvoys[ci];
            if (cv.hp <= 0 || cv.status === 'crashing') continue;
            if (!hitAllFactions && (myWarMask & (1 << cv.factionIdx)) === 0) continue;
            const eraIndex = Number.isFinite(cv.eraIndex) ? cv.eraIndex : getFactionEraIndex(state?.factions?.[cv.factionId], 3);
            const hitAt = intersectSurfaceConvoy(cv, eraIndex, fromX, fromY, nx, ny);
            if (hitAt < hitTime) {
                if (checkAltitude) {
                    const zAt = fromZ + (nz - fromZ) * hitAt;
                    if (isParabolicShaft ? Math.min(zAt, nz) > 0.0056 : zAt > 0.0028) continue;
                }
                hitConvoy = cv;
                hitConvoyEra = eraIndex;
                hitTime = hitAt;
            }
        }
    }

    if (hitTime > 0 && (hitAllFactions || (myWarMask !== 0 && shooterFid)) && sim._siteCount > 0) {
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
                    const eligible = hitAllFactions
                        ? Boolean(footprint)
                        : (siteTargetable[sIdx] && footprint && owner >= 0 && (myWarMask & (1 << owner)) !== 0);
                    if (eligible) {
                        const t = segmentSiteFootprintHit(footprint, fromX, fromY, nx, ny);
                        const siteObj = state?.worldSites?.byId?.[siteIds[sIdx]];
                        if (t < hitTime && siteObj?.status !== 'ruined') {
                            if (checkAltitude) {
                                const zAt = fromZ + (nz - fromZ) * t;
                                if (isParabolicShaft) {
                                    if (Math.min(zAt, nz) > 0.0092) {
                                        sIdx = siteNext[sIdx];
                                        continue;
                                    }
                                } else {
                                    const siteHeightZ = Number.isFinite(footprint.height)
                                        ? footprint.height / ALTITUDE_WORLD_SCALE
                                        : Infinity;
                                    if (zAt > siteHeightZ) {
                                        sIdx = siteNext[sIdx];
                                        continue;
                                    }
                                }
                            }
                            hitTime = t;
                            hitSiteId = siteIds[sIdx];
                            hitSiteOwnerFIdx = owner;
                            hitFootprint = footprint;
                        }
                    }
                    sIdx = siteNext[sIdx];
                }
            }
        }
    }

    // 跳弹若先撞山脊或先触地，必须在落地/撞山点停止，不得穿地打中后方单位或掩体。
    if (isRicocheted && Number.isFinite(mountainTime) && mountainTime < hitTime && mountainTime <= groundTime) {
        projectiles.x[i] = fromX + (nx - fromX) * mountainTime;
        projectiles.y[i] = fromY + (ny - fromY) * mountainTime;
        projectiles.z[i] = Math.max(0, fromZ + (nz - fromZ) * mountainTime);
        projectiles._emitProjectileImpact(i, IMPACT_SURFACES.TERRAIN, { z: 0, duration: 0.25, radius: 0.0028, material: IMPACT_MATERIALS.STONE });
        projectiles._killProjectile(i);
        return;
    }
    if (isRicocheted && reachedGround && groundTime < hitTime) {
        placeGroundContact(projectiles, i, fromX, fromY, fromZ, nx, ny, nz, groundZ);
        emitGroundProjectileImpact(projectiles, i, raster);
        projectiles._killProjectile(i);
        return;
    }

    const isSurfaceSam = pKind === PROJECTILE_KINDS.AA_MISSILE && projectiles.targetAirType[i] === 0;
    const surfaceSamTouchdown = isSurfaceSam && projectiles.ageSec[i] >= 0.14 && nz <= 0.0032;
    if (!Number.isFinite(hitTime)) {
        if (surfaceSamTouchdown) {
            projectiles._detonateSplash(i, sim, state, -1, deferStateWrites);
            projectiles._killProjectile(i);
        } else if (reachedGround) {
            placeGroundContact(projectiles, i, fromX, fromY, fromZ, nx, ny, nz, groundZ);
            emitGroundProjectileImpact(projectiles, i, raster);
            projectiles._killProjectile(i);
        }
        return;
    }

    const hitX = fromX + (nx - fromX) * hitTime;
    const hitY = fromY + (ny - fromY) * hitTime;
    const hitZRaw = fromZ + (nz - fromZ) * hitTime;
    projectiles.x[i] = hitX;
    projectiles.y[i] = hitY;
    projectiles.z[i] = hitZRaw;
    const isHeavyImpact = pKind === PROJECTILE_KINDS.TANK_AP
        || pKind === PROJECTILE_KINDS.AT_ROCKET
        || pKind === PROJECTILE_KINDS.AA_MISSILE;

    if (hitSiteId !== null) {
        const siteObj = state?.worldSites?.byId?.[hitSiteId];
        const material = getSiteImpactMaterial(siteObj, state);
        const normal = { x: 0, y: 0 };
        siteFootprintDistance(hitFootprint, hitX, hitY, normal);
        const isHostileSite = !isRicocheted || (hitSiteOwnerFIdx >= 0 && (myWarMask & (1 << hitSiteOwnerFIdx)) !== 0);
        // 强化步兵小队、重火力和反坦武器对敌对建筑的破坏力；跳弹被友方/中立掩体截住时计受控冲击磨损。
        const siteMult = isHostileSite
            ? (isHeavyImpact
                ? 1.50
                : ((pKind === PROJECTILE_KINDS.RIFLE_TRACER || pKind === PROJECTILE_KINDS.MG_BURST || pKind === PROJECTILE_KINDS.ENERGY_BEAM)
                    ? 1.48
                    : 1.15))
            : 0.50;
        const dmg = Math.max(isHostileSite ? 12 : 4, Math.round(projectiles.damage[i] * siteMult));
        if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
            sim.pendingSocietyMutations.push({
                type: 'damage_site',
                siteId: hitSiteId,
                damage: dmg,
                attackerFactionId: shooterFid,
            });
        } else if (state?.worldSites?.byId?.[hitSiteId]) {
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
            kind: isSurfaceSam ? IMPACT_KINDS.MISSILE_HIT : (isHeavyImpact && !isRicocheted ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK),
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
        const dimensions = getGroundUnitDimensions(role, era);
        const height = dimensions.height;
        const material = vehicle ? (era < 2 ? IMPACT_MATERIALS.WOOD : IMPACT_MATERIALS.METAL) : IMPACT_MATERIALS.FLESH;
        const hitInfo = projectiles._groundUnitHitInfo;
        const hullProfile = hitInfo?.isArmorBox ? getUnitArmorHullProfile(role, era) : null;

        if (hullProfile) {
            const maxHullZ = hullProfile.heightZ;
            const hitZ = (hitZRaw >= 0 && hitZRaw <= maxHullZ)
                ? Math.max(0.00015, hitZRaw)
                : maxHullZ * ARMOR_BALLISTICS_CONFIG.defaultHullImpactHeightFraction;
            const face = resolveArmorFaceNormalWorld(
                hitInfo.localNormalX,
                hitInfo.localNormalY,
                hitInfo.localNormalZ,
                sim.yaw?.[hitUnit] || 0,
                role,
                era,
            );
            const targetSpec = getEraRoleSpec(role, era);
            const armorResult = evaluateArmorContact({
                projectileKind: pKind,
                weaponStyle: projectiles.weaponStyle[i],
                armorPiercing: projectiles.armorPiercing[i],
                penetrationTier: projectiles.penetrationTier[i],
                damage: projectiles.damage[i],
                gravity: projectiles.gravity[i],
                ricochetCount: projectiles.ricochetCount[i],
                maxRicochets: projectiles.maxRicochets[i],
                vx: projectiles.vx[i],
                vy: projectiles.vy[i],
                vz: projectiles.vz[i],
                faceNormalWorld: face,
                zone: face.zone,
                targetArmorTier: targetSpec.armorTier,
                isArmoredTarget: true,
            });
            projectiles.lastArmorOutcome[i] = armorResult.outcome;

            if (armorResult.outcome === ARMOR_OUTCOMES.BLOCKED) {
                projectiles.z[i] = hitZ;
                recordArmorHitTremor(sim, hitUnit, projectiles, i, 0.14);
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.VEHICLE, {
                    kind: IMPACT_KINDS.ARMOR_BLOCK,
                    material: IMPACT_MATERIALS.METAL,
                    normalYaw: armorResult.normalYaw,
                    z: hitZ,
                    duration: 0.24,
                    radius: 0.0032,
                });
                projectiles._killProjectile(i);
                return;
            }

            if (armorResult.outcome === ARMOR_OUTCOMES.RICOCHET) {
                projectiles.z[i] = hitZ;
                if (armorResult.armorChipDamage > 0 && sim.hp[hitUnit] > 1) {
                    sim.hp[hitUnit] = Math.max(1, sim.hp[hitUnit] - armorResult.armorChipDamage);
                }
                recordArmorHitTremor(sim, hitUnit, projectiles, i, 0.22);
                projectiles._emitProjectileImpact(i, IMPACT_SURFACES.VEHICLE, {
                    kind: IMPACT_KINDS.ARMOR_RICOCHET,
                    material: IMPACT_MATERIALS.METAL,
                    normalYaw: armorResult.normalYaw,
                    z: hitZ,
                    duration: 0.34,
                    radius: 0.0046,
                });

                const offsetM = ARMOR_BALLISTICS_CONFIG.ricochetExitOffsetMetres;
                const exitX = hitX + (armorResult.normalWorld.x * offsetM) / PLANE_X_METRES;
                const exitY = hitY + (armorResult.normalWorld.z * offsetM) / PLANE_Y_METRES;
                const exitZ = Math.max(0.00015, hitZ + (armorResult.normalWorld.y * offsetM) / ALTITUDE_METRES);

                projectiles.ricochetCount[i] += 1;
                projectiles.ricochetIgnoreSlot[i] = hitUnit;
                projectiles.ricochetIgnoreUid[i] = sim.unitUid?.[hitUnit] ?? 0;
                projectiles.lastBounceX[i] = hitX;
                projectiles.lastBounceY[i] = hitY;
                projectiles.lastBounceZ[i] = hitZ;
                projectiles.prevX[i] = hitX;
                projectiles.prevY[i] = hitY;
                projectiles.prevZ[i] = hitZ;
                projectiles.x[i] = exitX;
                projectiles.y[i] = exitY;
                projectiles.z[i] = exitZ;
                projectiles.vx[i] = armorResult.nextVx;
                projectiles.vy[i] = armorResult.nextVy;
                projectiles.vz[i] = armorResult.nextVz;
                projectiles.damage[i] = armorResult.nextDamage;
                projectiles.gravity[i] = armorResult.nextGravity;
                if (armorResult.clearSplash) {
                    projectiles.splashRadius[i] = 0;
                }
                const ageAtContact = ageBeforeStep + dt * hitTime;
                projectiles.maxLifeSec[i] = ageAtContact + armorResult.remainingLifeSec;

                const remDt = dt * (1 - hitTime);
                if (subPass === 0 && remDt > 1e-4) {
                    const availDt = Math.max(0, projectiles.maxLifeSec[i] - ageAtContact);
                    const stepDt = Math.min(remDt, availDt);
                    if (stepDt > 1e-5) {
                        advanceSingleProjectileBody(projectiles, i, stepDt);
                        const nx2 = projectiles.x[i];
                        const ny2 = projectiles.y[i];
                        const nz2 = projectiles.z[i];
                        if (nx2 < 0.002 || nx2 > 0.998 || ny2 < 0.002 || ny2 > 0.998) {
                            projectiles._killProjectile(i);
                            return;
                        }
                        resolveGroundSegment(
                            projectiles, i, stepDt, sim, state, raster, mountainMask, RW, RH,
                            groundConvoys, groundConvoyMask, deferStateWrites,
                            exitX, exitY, exitZ, nx2, ny2, nz2, ageAtContact, 1,
                        );
                        if (projectiles.alive[i]) {
                            projectiles.prevX[i] = hitX;
                            projectiles.prevY[i] = hitY;
                            projectiles.prevZ[i] = hitZ;
                        }
                    }
                    if (projectiles.alive[i] && remDt >= availDt) {
                        if (projectiles.z[i] < 0.012) {
                            emitGroundProjectileImpact(projectiles, i, raster, { duration: 0.25, radius: 0.0020 });
                        }
                        projectiles._killProjectile(i);
                    }
                }
                return;
            }

            // PENETRATE 或 DETONATE：按真实接触面与部位倍率结算贯穿/爆轰伤害
            const blast = armorResult.outcome === ARMOR_OUTCOMES.DETONATE || projectiles.splashRadius[i] > 0;
            projectiles._applyHitDamage(i, hitUnit, sim, 1.0, !blast, { armorZoneDamageScale: armorResult.damageMultiplier });
            projectiles.z[i] = hitZ;
            if (blast) {
                projectiles._detonateSplash(i, sim, state, hitUnit, deferStateWrites, surface, null, material);
            } else {
                projectiles._emitProjectileImpact(i, surface, {
                    kind: isHeavyImpact ? IMPACT_KINDS.TANK_HIT : IMPACT_KINDS.SPARK,
                    material,
                    normalYaw: armorResult.normalYaw,
                    z: hitZ,
                    duration: isHeavyImpact ? 0.30 : 0.22,
                    radius: isHeavyImpact ? 0.0052 : 0.0028,
                });
            }
            projectiles._killProjectile(i);
            return;
        }

        const hitZ = Math.max(0, Math.min(projectiles.z[i], height * 0.83 / ALTITUDE_WORLD_SCALE));
        const blast = projectiles.splashRadius[i] > 0;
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
        const fromX = projectiles.x[i];
        const fromY = projectiles.y[i];
        const fromZ = projectiles.z[i];
        projectiles.prevX[i] = fromX;
        projectiles.prevY[i] = fromY;
        projectiles.prevZ[i] = fromZ;
        const ageBeforeStep = projectiles.ageSec[i];
        projectiles.ageSec[i] = ageBeforeStep + dt;
        readProjectileBody(projectiles, i, flightBodies.get(i));
        let nx = projectiles.x[i];
        let ny = projectiles.y[i];
        let nz = projectiles.z[i];
        const isRicocheted = projectiles.ricochetCount[i] > 0;
        const expiredThisStep = projectiles.ageSec[i] >= projectiles.maxLifeSec[i];

        // 大步长下跳弹在寿命到期前仍须先检测有效飞段上的真实接触，避免穿透沿途步兵或掩体后空消。
        if (isRicocheted && expiredThisStep && ageBeforeStep < projectiles.maxLifeSec[i]) {
            const validFrac = Math.max(0, Math.min(1, (projectiles.maxLifeSec[i] - ageBeforeStep) / Math.max(1e-6, dt)));
            nx = fromX + (nx - fromX) * validFrac;
            ny = fromY + (ny - fromY) * validFrac;
            nz = fromZ + (nz - fromZ) * validFrac;
            projectiles.x[i] = nx;
            projectiles.y[i] = ny;
            projectiles.z[i] = nz;
            if (nx >= 0.002 && nx <= 0.998 && ny >= 0.002 && ny <= 0.998) {
                resolveGroundSegment(
                    projectiles, i, dt * validFrac, sim, state, raster, mountainMask, RW, RH,
                    groundConvoys, groundConvoyMask, deferStateWrites,
                    fromX, fromY, fromZ, nx, ny, nz, ageBeforeStep, 0,
                );
            }
            if (projectiles.alive[i]) {
                if (nx >= 0.002 && nx <= 0.998 && ny >= 0.002 && ny <= 0.998 && nz < 0.012) {
                    emitGroundProjectileImpact(projectiles, i, raster, { duration: 0.25, radius: 0.0020 });
                }
                projectiles._killProjectile(i);
            }
            continue;
        }

        if (nx < 0.002 || nx > 0.998 || ny < 0.002 || ny > 0.998 || expiredThisStep) {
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
                    ? intersectAircraftBody(targetAircraft, tgtZ, fromX, fromY, fromZ, nx, ny, nz)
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
                        x: fromX + (nx - fromX) * impactT,
                        y: fromY + (ny - fromY) * impactT,
                        z: fromZ + (nz - fromZ) * impactT,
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

        resolveGroundSegment(
            projectiles, i, dt, sim, state, raster, mountainMask, RW, RH,
            groundConvoys, groundConvoyMask, deferStateWrites,
            fromX, fromY, fromZ, nx, ny, nz, ageBeforeStep, 0,
        );
    }
}
