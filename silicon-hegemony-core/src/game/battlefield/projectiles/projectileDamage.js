import { computeEraArmorDamageMultiplier, getEraRoleSpec } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES, isVehicleTargetRole, UNIT_INTENT_KINDS } from '../battlefieldCatalog.js';
import { getUnitFieldCoverProtection } from '../../../ai/tactics/fieldCoverAi.js';
import { getGroundImpactSurface, IMPACT_KINDS, IMPACT_SURFACES, PROJECTILE_KINDS } from './projectileCatalog.js';
import { emitSiteCollapse, getGroundImpactMaterial, getSiteImpactMaterial } from './projectileContact.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { damageWorldSite } from '../../sovereignty/worldSites.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { applyConvoyCombatDamage } from '../sandboxLogistics.js';
import { classifyVehicleFailure, VEHICLE_FAILURE, VEHICLE_HAZARD_STAGES } from '../simulation/vehicleDamageSeverity.js';
import { escalateVehicleHazard } from '../simulation/vehicleOccupantSurvival.js';
import { recordMedicalTrauma, resolveTraumaKnockdownLaunch } from '../simulation/medicalWounds.js';
import { applyArcadeWave, hasArcadeWave } from '../simulation/arcadeShockwave.js';
import { knockDownUnit, ownsVehicleWaveMotion } from '../simulation/ragdollEvents.js';
import { stanceDamageMitigation } from '../simulation/infantryStance.js';

export function applyHitDamage(projectiles, projIdx, unitIdx, sim, mult = 1.0, contact = false, options = null) {
    if (!sim?.alive?.[unitIdx]) return false;
    const targetRole = sim.role[unitIdx];
    const targetEra = sim.unitEra ? sim.unitEra[unitIdx] : 3;
    const targetSpec = getEraRoleSpec(targetRole, targetEra);
    const isArmored = Boolean(targetSpec.isVehicle && !targetSpec.isTowed);
    const isVehicleTarget = isArmored || isVehicleTargetRole(targetRole, targetEra);
    const isRicocheted = (projectiles.ricochetCount?.[projIdx] || 0) > 0;
    const threatOriginX = isRicocheted && Number.isFinite(projectiles.lastBounceX?.[projIdx])
        ? projectiles.lastBounceX[projIdx]
        : projectiles.originX[projIdx];
    const threatOriginY = isRicocheted && Number.isFinite(projectiles.lastBounceY?.[projIdx])
        ? projectiles.lastBounceY[projIdx]
        : projectiles.originY[projIdx];
    const ap = projectiles.armorPiercing[projIdx];
    const baseArmorFactor = isArmored ? Math.max(0.28, ap) : 1.0;
    const eraArmorFactor = computeEraArmorDamageMultiplier(projectiles.penetrationTier[projIdx], targetSpec.armorTier);
    const armorZoneDamageScale = Number.isFinite(options?.armorZoneDamageScale) ? options.armorZoneDamageScale : 1.0;
    const armorFactor = Math.min(1.35, baseArmorFactor * eraArmorFactor * armorZoneDamageScale);
    // 特攻克制倍率：
    // 1) 火箭兵/投矛猎手（AT_ROCKET/JAVELIN）对载具类单位强力特攻（1.85~2.25x！）
    // 2) 无人机等空中武器（DRONE_MISSILE）对地面单位强力特攻（1.85~2.05x！）
    const antiVehicleFactor = isVehicleTarget && projectiles.antiVehicleMult[projIdx] > 1.0
        ? projectiles.antiVehicleMult[projIdx]
        : 1.0;
    const antiGroundFactor = projectiles.antiGroundMult[projIdx] > 1.0
        ? projectiles.antiGroundMult[projIdx]
        : 1.0;
    // 森林/工事/坦克掩体与卧倒姿态对步兵提供最高 52% 真实减伤，且掩体中抗重炮溅射额外减免 30%！
    const isSplashHit = mult < 0.99;
    const cover = isArmored ? 0 : Math.max(
        sim.coverBonus?.[unitIdx] || 0,
        sim.entrenchCover?.[unitIdx] || 0,
        getUnitFieldCoverProtection(
            sim, unitIdx,
            isSplashHit ? projectiles.x[projIdx] : threatOriginX,
            isSplashHit ? projectiles.y[projIdx] : threatOriginY,
        ),
    );
    let coverMitigation = 0;
    if (!isArmored && sim.coverBonus && sim.suppression) {
        const proneBonus = sim.suppression[unitIdx] >= 0.55 ? 0.16 : 0;
        // 主动卧倒/蹲姿缩小受弹面，与掩体、压制叠加（上限 60%）。
        const stanceMit = stanceDamageMitigation(sim.stance?.[unitIdx] || 0);
        coverMitigation = Math.min(0.60, cover * 1.25 + proneBonus + stanceMit);
    }
    const pKind = projectiles.kind[projIdx];
    const entrenchedSplashMit = isSplashHit && cover >= 0.12 ? 0.70 : 1.0;

    // 盾兵/重装防爆兵正面特化防御（仅当来袭方向落在目标朝向正面扇区内时生效；侧翼与背刺全额穿透！）
    let frontalShieldMit = 0;
    let shieldBlocked = false;
    const baseFrontalRed = targetSpec.frontalShieldReduction || 0;
    if (baseFrontalRed > 0 && sim.yaw) {
        let incX = isSplashHit ? (projectiles.x[projIdx] - sim.x[unitIdx]) : -projectiles.vx[projIdx];
        let incY = isSplashHit ? (projectiles.y[projIdx] - sim.y[unitIdx]) : -projectiles.vy[projIdx];
        let incLen = Math.hypot(incX, incY);
        if (incLen < 1e-5) {
            incX = threatOriginX - sim.x[unitIdx];
            incY = threatOriginY - sim.y[unitIdx];
            incLen = Math.hypot(incX, incY);
        }
        if (incLen >= 1e-5) {
            const tyaw = sim.yaw[unitIdx] || 0;
            const fwdX = Math.sin(tyaw);
            const fwdY = Math.cos(tyaw);
            const frontDot = (fwdX * incX + fwdY * incY) / incLen;
            const arcCos = targetSpec.frontalShieldArcCos ?? 0.35;
            if (frontDot >= arcCos) {
                const isOverheadSplash = isSplashHit
                    || pKind === PROJECTILE_KINDS.ARTILLERY_SHELL
                    || pKind === PROJECTILE_KINDS.BOULDER
                    || pKind === PROJECTILE_KINDS.DRONE_MISSILE
                    || pKind === PROJECTILE_KINDS.AA_MISSILE;
                frontalShieldMit = isOverheadSplash ? baseFrontalRed * 0.30 : baseFrontalRed;
                shieldBlocked = frontalShieldMit >= 0.18;
                if (shieldBlocked && !contact) {
                    projectiles.spawnImpact({
                        kind: IMPACT_KINDS.SHIELD_BLOCK,
                        factionIdx: sim.factionIdx[unitIdx],
                        x: sim.x[unitIdx] + fwdX * 0.0018,
                        y: sim.y[unitIdx] + fwdY * 0.0018,
                        z: 0.0048,
                        duration: 0.24,
                        radius: 0.0040,
                        yaw: tyaw,
                    });
                }
            }
        }
    }

    const finalDmg = projectiles.damage[projIdx]
        * armorFactor
        * antiVehicleFactor
        * antiGroundFactor
        * mult
        * (1 - coverMitigation)
        * entrenchedSplashMit
        * (1 - frontalShieldMit);

    const hpBefore = sim.hp[unitIdx];
    sim.hp[unitIdx] -= finalDmg;
    const explosive = isSplashHit || projectiles.splashRadius[projIdx] > 0;
    const isMissileOrd = pKind === PROJECTILE_KINDS.AT_ROCKET
        || pKind === PROJECTILE_KINDS.DRONE_MISSILE
        || pKind === PROJECTILE_KINDS.AA_MISSILE
        || projectiles.isMissile?.[projIdx] === 1;
    const isEnergyOrd = pKind === PROJECTILE_KINDS.ENERGY_BEAM
        || pKind === PROJECTILE_KINDS.AA_LASER
        || ((pKind === PROJECTILE_KINDS.AT_ROCKET || pKind === PROJECTILE_KINDS.AA_MISSILE) && projectiles.isEnergyFlag[projIdx] === 1);
    const traumaSource = {
        projectileKind: pKind,
        isMissile: isMissileOrd,
        isSplash: isSplashHit,
        explosive,
        isEnergy: isEnergyOrd,
        isRicochet: isRicocheted,
        weaponStyle: projectiles.weaponStyle?.[projIdx] ?? 0,
        shieldBlocked,
    };
    const wound = sim.hp[unitIdx] > 0 ? recordMedicalTrauma(sim, unitIdx, finalDmg, traumaSource) : null;
    if (sim.lastHitDirX) {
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
        const isHeavyOrd = pKind === PROJECTILE_KINDS.ARTILLERY_SHELL
            || pKind === PROJECTILE_KINDS.BOULDER
            || pKind === PROJECTILE_KINDS.TANK_AP
            || pKind === PROJECTILE_KINDS.AT_ROCKET
            || pKind === PROJECTILE_KINDS.DRONE_MISSILE
            || pKind === PROJECTILE_KINDS.AA_MISSILE;
        sim.lastHitSeverity[unitIdx] = (isHeavyOrd
            ? Math.min(1.0, 0.85 * Math.max(0.65, mult))
            : (isEnergyOrd ? 0.82 : (pKind === PROJECTILE_KINDS.MG_BURST || pKind === PROJECTILE_KINDS.AUTOCANNON ? 0.48 : 0.36)))
            * (shieldBlocked ? 0.42 : 1.0);
        sim.lastHitIsEnergy[unitIdx] = isEnergyOrd ? 1 : 0;
        // 物理击退冲量（丧尸全武器击退；重炮/巨石/穿甲弹击退普通步兵；重骑兵与主战坦克在 applyUnitKnockback 内免疫击退！）
        // Damage and hit feedback still apply; a pending landing owns movement.
        if (typeof sim.applyUnitKnockback === 'function' && !ownsVehicleWaveMotion(sim, unitIdx)) {
            if (targetRole === BATTLEFIELD_ROLES.ZOMBIE) {
                const kbImpulse = isHeavyOrd
                    ? 0.0125 * Math.max(0.55, mult)
                    : (isEnergyOrd ? 0.0095 : (pKind === PROJECTILE_KINDS.MG_BURST || pKind === PROJECTILE_KINDS.AUTOCANNON ? 0.0082 : 0.0068));
                sim.applyUnitKnockback(unitIdx, hdx / hLen, hdy / hLen, kbImpulse);
            } else if (isHeavyOrd) {
                const kbImpulse = 0.0125 * Math.max(0.50, mult) * (shieldBlocked ? 0.35 : 1.0);
                sim.applyUnitKnockback(unitIdx, hdx / hLen, hdy / hLen, kbImpulse);
            }
        }
    }
    sim.morale[unitIdx] = Math.max(0.05, sim.morale[unitIdx] - (isArmored ? 0.04 : 0.08) * mult * (1 - frontalShieldMit * 0.6));
    if (!isArmored && sim.suppression) {
        const suppAdd = (pKind === PROJECTILE_KINDS.ARTILLERY_SHELL || pKind === PROJECTILE_KINDS.BOULDER)
            ? 0.55
            : (pKind === PROJECTILE_KINDS.TANK_AP || pKind === PROJECTILE_KINDS.ENERGY_BEAM
                ? 0.36
                : (pKind === PROJECTILE_KINDS.MG_BURST ? 0.22 : (pKind === PROJECTILE_KINDS.ARROW ? 0.14 : 0.10)));
        sim.suppression[unitIdx] = Math.min(1.0, sim.suppression[unitIdx] + suppAdd * mult * (1 - frontalShieldMit * 0.55));
        if (sim.lastThreatX && sim.lastThreatY && sim.lastThreatAge) {
            sim.lastThreatX[unitIdx] = projectiles.x[projIdx] - projectiles.vx[projIdx] * 0.25;
            sim.lastThreatY[unitIdx] = projectiles.y[projIdx] - projectiles.vy[projIdx] * 0.25;
            sim.lastThreatAge[unitIdx] = 0.0;
        }
        if (sim.suppression[unitIdx] >= 0.55) {
            sim.emitIntent?.(unitIdx, UNIT_INTENT_KINDS.SUPPRESSED, 1.5);
        }
    }
    if (sim.hp[unitIdx] <= 0) {
        sim.hp[unitIdx] = 0;
        const vehicleFailure = targetSpec.isVehicle ? classifyVehicleFailure({
            damage: finalDmg,
            hpBefore,
            maxHp: sim.maxHp[unitIdx],
            explosive,
            role: targetRole,
            era: targetEra,
            ammo: sim.ammo?.[unitIdx] ?? 0,
            maxAmmo: sim.maxAmmo?.[unitIdx] ?? 0,
        }) : null;
        const shooterFid = sim.factionIds?.[projectiles.factionIdx[projIdx]] ?? null;
        sim.killUnit(unitIdx, projectiles.attackerIdx[projIdx], {
            vehicleFailure,
            killerFactionId: shooterFid,
            killerEra: projectiles.sourceEra?.[projIdx],
            ricochet: isRicocheted,
            projId: projectiles.projId?.[projIdx],
        });
    } else if (wound) {
        const launch = resolveTraumaKnockdownLaunch(sim, unitIdx, finalDmg, traumaSource);
        if (launch > 0) knockDownUnit(sim, unitIdx, launch);
    }
    return shieldBlocked;
}

export function detonateSplash(projectiles, projIdx, sim, state, skipUnit = -1, deferStateWrites = false, surface = null, skipConvoy = null, material = 0) {
    const px = projectiles.x[projIdx];
    const py = projectiles.y[projIdx];
    const rad = Math.max(0.0032, projectiles.splashRadius[projIdx]);
    const r2 = rad * rad;
    const fIdx = projectiles.factionIdx[projIdx];
    const shooterFid = sim.factionIds[fIdx];
    const isBoulder = projectiles.kind[projIdx] === PROJECTILE_KINDS.BOULDER;
    const isArt = projectiles.kind[projIdx] === PROJECTILE_KINDS.ARTILLERY_SHELL
        || projectiles.kind[projIdx] === PROJECTILE_KINDS.DRONE_MISSILE
        || isBoulder;

    const hx = Math.max(0, Math.min(sim.hashW - 1, Math.floor(px * sim.hashW)));
    const hy = Math.max(0, Math.min(sim.hashH - 1, Math.floor(py * sim.hashH)));
    const myWarMask = sim.warMask ? sim.warMask[fIdx] : 0;

    // 炮弹/坦克重炮走空间哈希桶对落点附近敌方建筑造成真实结构损毁，耐久归零后化为废墟！
    if (myWarMask !== 0 && shooterFid && sim._siteCount > 0) {
        const radiusWorld = Math.max(0.48, rad * SANDTABLE_WORLD_W);
        const siteSpan = 1 + Math.ceil(Math.max(rad * sim.hashW, radiusWorld / SANDTABLE_WORLD_H * sim.hashH));
        const siteCellHead = sim._siteCellHead;
        const siteNext = sim._siteNext;
        const siteFootprints = sim._siteFootprints;
        const siteOwnerFIdx = sim._siteOwnerFIdx;
        const siteTargetable = sim._siteTargetable;
        const siteIds = sim._siteIds;
        for (let dy = -siteSpan; dy <= siteSpan; dy += 1) {
            const cy = hy + dy;
            if (cy < 0 || cy >= sim.hashH) continue;
            const row = cy * sim.hashW;
            for (let dx = -siteSpan; dx <= siteSpan; dx += 1) {
                const cx = hx + dx;
                if (cx < 0 || cx >= sim.hashW) continue;
                let sIdx = siteCellHead[row + cx];
                while (sIdx >= 0) {
                    const footprint = siteFootprints[sIdx];
                    if (siteTargetable[sIdx] && footprint) {
                        const oFIdx = siteOwnerFIdx[sIdx];
                        if (oFIdx >= 0 && (myWarMask & (1 << oFIdx)) !== 0) {
                            if (siteFootprintDistance(footprint, px, py) <= radiusWorld) {
                                const sId = siteIds[sIdx];
                                const dmg = Math.max(8, Math.round(projectiles.damage[projIdx] * (isArt ? 1.25 : 0.85)));
                                if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                                    sim.pendingSocietyMutations.push({
                                        type: 'damage_site',
                                        siteId: sId,
                                        damage: dmg,
                                        attackerFactionId: shooterFid,
                                    });
                                } else {
                                    const siteMaterial = getSiteImpactMaterial(state.worldSites?.byId?.[sId], state);
                                    const result = damageWorldSite(state, sId, dmg, { attackerFactionId: shooterFid });
                                    if (result?.destroyed) {
                                        emitSiteCollapse(projectiles, result.site, siteMaterial, fIdx);
                                        sim.summaryRevision += 1;
                                    }
                                }
                            }
                        }
                    }
                    sIdx = siteNext[sIdx];
                }
            }
        }
    }

    const isMissileDet = projectiles.kind[projIdx] === PROJECTILE_KINDS.DRONE_MISSILE || projectiles.isMissile[projIdx] === 1;
    const raster = getBaseMapRaster(state?.campaignMap);
    const impactSurface = surface ?? getGroundImpactSurface(raster, px, py);
    projectiles._emitProjectileImpact(projIdx, impactSurface, {
        kind: isBoulder
            ? IMPACT_KINDS.BOULDER_IMPACT
            : (isMissileDet
                ? IMPACT_KINDS.MISSILE_HIT
                : (isArt ? IMPACT_KINDS.ARTILLERY_BLAST : IMPACT_KINDS.TANK_HIT)),
        z: impactSurface === IMPACT_SURFACES.TERRAIN || impactSurface === IMPACT_SURFACES.WATER ? 0 : Math.max(0, projectiles.z[projIdx]),
        material: impactSurface === IMPACT_SURFACES.TERRAIN ? getGroundImpactMaterial(raster, px, py) : material,
        duration: isMissileDet ? 0.92 : (isArt ? (isBoulder ? 0.98 : 0.68) : 0.38),
        radius: rad * (isMissileDet ? 1.15 : (isArt ? 0.92 : 0.80)),
    });

    if (myWarMask === 0) return;
    const hasWave = hasArcadeWave(projectiles, projIdx);
    // Flight already committed the direct hit before this call. Its centre
    // actor still gets one reaction, never another HP or medical transaction.
    if (hasWave && skipUnit >= 0 && sim.alive[skipUnit] && (myWarMask & (1 << sim.factionIdx[skipUnit])) !== 0) {
        applyArcadeWave(sim, skipUnit, 0, sim.x[skipUnit] - px, sim.y[skipUnit] - py,
            projectiles.vx[projIdx], projectiles.vy[projIdx]);
    }
    // 炮弹/空地导弹/巨石范围溅射同步毁伤敌方地面补给车、铁路专列与跨岛轮渡（可击毁敌方运力资产！）
    if (Array.isArray(sim.convoys) && sim.convoys.length > 0) {
        const cSplashRad = rad + 0.011;
        const cSplashR2 = cSplashRad * cSplashRad;
        for (let ci = sim.convoys.length - 1; ci >= 0; ci -= 1) {
            const cv = sim.convoys[ci];
            if (!cv || cv === skipConvoy || cv.mode === 'air' || cv.status === 'crashing') continue;
            if ((myWarMask & (1 << cv.factionIdx)) === 0) continue;
            const ddx = cv.x - px;
            const ddy = cv.y - py;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 <= cSplashR2) {
                const falloff = Math.max(0.32, 1.0 - (Math.sqrt(d2) / cSplashRad) * 0.65);
                applyConvoyCombatDamage(sim, cv, projectiles.damage[projIdx] * falloff * (isArt ? 1.35 : 0.95), {
                    emitImpact: false,
                    explosive: true,
                    attackerIdx: projectiles.attackerIdx[projIdx],
                    impactKind: isBoulder
                        ? IMPACT_KINDS.BOULDER_IMPACT
                        : (isArt ? IMPACT_KINDS.ARTILLERY_BLAST : IMPACT_KINDS.TANK_HIT),
                });
            }
        }
    }
    if (Array.isArray(sim.vehicleEvacuations) && sim.vehicleEvacuations.length > 0) {
        const wreckR2 = (rad + 0.008) * (rad + 0.008);
        for (let wi = 0; wi < sim.vehicleEvacuations.length; wi += 1) {
            const wreck = sim.vehicleEvacuations[wi];
            if (!wreck || wreck.resolved || wreck.hazardStage !== VEHICLE_HAZARD_STAGES.DISABLED) continue;
            if ((myWarMask & (1 << (wreck.factionIdx ?? 0))) === 0) continue;
            const ddx = wreck.x - px;
            const ddy = wreck.y - py;
            if (ddx * ddx + ddy * ddy <= wreckR2) {
                escalateVehicleHazard(sim, state, wreck.hazardId, VEHICLE_FAILURE.BURNING, {
                    killerIdx: projectiles.attackerIdx[projIdx],
                });
            }
        }
    }
    // 宽域炮火压制圈（1.65x 半径）：即便未在核心致死圈内，近弹覆盖也会令步兵产生强压制卧倒与扇形避弹散开！
    const suppressRad = rad * (isArt ? 1.75 : 1.45);
    const suppressR2 = suppressRad * suppressRad;
    const cellSpan = Math.max(1, Math.ceil(suppressRad * Math.max(sim.hashW, sim.hashH)));

    for (let dy = -cellSpan; dy <= cellSpan; dy += 1) {
        const cy = hy + dy;
        if (cy < 0 || cy >= sim.hashH) continue;
        const row = cy * sim.hashW;
        for (let dx = -cellSpan; dx <= cellSpan; dx += 1) {
            const cx = hx + dx;
            if (cx < 0 || cx >= sim.hashW) continue;
            let u = sim.cellHead[row + cx];
            while (u >= 0) {
                const nextU = sim.nextUnit[u];
                if (u !== skipUnit && sim.alive[u] && (myWarMask & (1 << sim.factionIdx[u])) !== 0) {
                    const ddx = sim.x[u] - px;
                    const ddy = sim.y[u] - py;
                    const d2 = ddx * ddx + ddy * ddy;
                    if (d2 <= r2) {
                        const d = Math.sqrt(d2);
                        const falloff = Math.max(0.25, 1.0 - (d / rad) * 0.72);
                        projectiles._applyHitDamage(projIdx, u, sim, falloff);
                        // 炮弹爆炸物理击退冲击波（更克制细腻）
                        if (hasWave) {
                            applyArcadeWave(sim, u, d / rad, ddx, ddy, projectiles.vx[projIdx], projectiles.vy[projIdx]);
                        } else if (sim.alive[u] && d > 1e-4 && !ownsVehicleWaveMotion(sim, u)) {
                            const kb = (isArt ? 0.013 : 0.0055) * falloff;
                            sim.vx[u] += (ddx / d) * kb;
                            sim.vy[u] += (ddy / d) * kb;
                        }
                    } else if (d2 <= suppressR2 && sim.suppression) {
                        const uRole = sim.role[u];
                        const isArmored = uRole === BATTLEFIELD_ROLES.TANK
                            || uRole === BATTLEFIELD_ROLES.ARTILLERY
                            || uRole === BATTLEFIELD_ROLES.AA_VEHICLE
                            || uRole === BATTLEFIELD_ROLES.SAM_VEHICLE;
                        if (!isArmored) {
                            const d = Math.sqrt(d2);
                            const sFall = Math.max(0.2, 1.0 - d / suppressRad);
                            sim.suppression[u] = Math.min(1.0, sim.suppression[u] + (isArt ? 0.62 : 0.34) * sFall);
                            if (sim.lastThreatX && sim.lastThreatY && sim.lastThreatAge) {
                                sim.lastThreatX[u] = px;
                                sim.lastThreatY[u] = py;
                                sim.lastThreatAge[u] = 0.0;
                            }
                            if (sim.suppression[u] >= 0.55) {
                                sim.emitIntent?.(u, UNIT_INTENT_KINDS.SUPPRESSED, 1.6);
                            }
                            if (d > 1e-4 && !ownsVehicleWaveMotion(sim, u)) {
                                const scatterPush = (isArt ? 0.0045 : 0.0022) * sFall;
                                sim.vx[u] += (ddx / d) * scatterPush;
                                sim.vy[u] += (ddy / d) * scatterPush;
                            }
                        }
                    }
                }
                u = nextU;
            }
        }
    }
}
