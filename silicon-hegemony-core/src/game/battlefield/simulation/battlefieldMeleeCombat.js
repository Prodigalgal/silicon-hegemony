import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    COMBAT_BEHAVIOR_STYLES,
    computeUnitHitRate,
    isVehicleTargetRole,
    UNIT_INTENT_KINDS,
} from '../battlefieldCatalog.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { computeEraArmorDamageMultiplier, getEraRoleSpec } from '../../eraCatalog.js';
import { getUnitFieldCoverProtection } from '../../../ai/tactics/fieldCoverAi.js';
import { getUnitRefitEra, refitBattlefieldUnit } from '../unitEraRefit.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { emitUnitIntent } from '../../../ai/tactics/unitMicroAi.js';
import { chooseMountedCourse, mountedHeading } from '../navigation/mountedCourse.js';
import { recordMedicalTrauma, resolveTraumaKnockdownLaunch } from './medicalWounds.js';
import { knockDownUnit } from './ragdollEvents.js';
import { classifyVehicleFailure } from './vehicleDamageSeverity.js';

export function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

/**
 * 具备"加速接敌→撞击→顺势突进"冲锋循环的兵种（重装铁骑、古典战车）。
 */
export function isChargeCycleSpec(spec) {
    if (!spec) return false;
    if (spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CAVALRY_CYCLE) return true;
    return spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH
        && (spec.chargeBonusMult || 1) > 1;
}

/**
 * 冲锋撞击即主伤害手段的近战武器（骑枪、车辕冲撞）。
 */
export function isChargeMeleeWeapon(spec) {
    const wk = spec?.meleeWeaponKind || spec?.weaponKind;
    return wk === 'melee_cavalry' || wk === 'melee_chariot';
}

/**
 * 依据武器种类解析专属近战骨骼动作与 3D 特效类型（杜绝所有近战一律共用刀光弧！）。
 */
export function resolveMeleeVisualProfile(spec) {
    const wk = spec?.meleeWeaponKind || spec?.weaponKind || 'melee_club';
    if (wk === 'melee_chariot') {
        return {
            animKind: ATTACK_ANIM_KINDS.LANCE_CHARGE,
            impactKind: IMPACT_KINDS.MELEE_CAVALRY_CHARGE,
            duration: 0.34,
            radius: 0.0072,
            moraleHit: 0.14,
            suppAdd: 0.26,
            severity: 0.82,
        };
    }
    if (wk === 'melee_spear' || wk === 'melee_pike') {
        return {
            animKind: ATTACK_ANIM_KINDS.THRUST,
            impactKind: IMPACT_KINDS.MELEE_SPEAR_THRUST,
            duration: 0.22,
            radius: 0.0040,
            moraleHit: 0.08,
            suppAdd: 0.11,
            severity: 0.52,
        };
    }
    if (wk === 'melee_shield') {
        return {
            animKind: ATTACK_ANIM_KINDS.SHIELD_BASH,
            impactKind: IMPACT_KINDS.MELEE_SHIELD_BASH,
            duration: 0.28,
            radius: 0.0048,
            moraleHit: 0.11,
            suppAdd: 0.18,
            severity: 0.62,
        };
    }
    if (wk === 'melee_cavalry') {
        return {
            animKind: ATTACK_ANIM_KINDS.LANCE_CHARGE,
            impactKind: IMPACT_KINDS.MELEE_CAVALRY_CHARGE,
            duration: 0.38,
            radius: 0.0064,
            moraleHit: 0.16,
            suppAdd: 0.30,
            severity: 0.88,
        };
    }
    if (wk === 'melee_blade') {
        return {
            animKind: ATTACK_ANIM_KINDS.CLEAVE,
            impactKind: IMPACT_KINDS.MELEE_CLASH,
            duration: 0.26,
            radius: 0.0044,
            moraleHit: 0.10,
            suppAdd: 0.14,
            severity: 0.60,
        };
    }
    if (wk === 'melee_bite') {
        return {
            animKind: ATTACK_ANIM_KINDS.BITE_LUNGE,
            impactKind: IMPACT_KINDS.MELEE_ZOMBIE_BITE,
            duration: 0.28,
            radius: 0.0046,
            moraleHit: 0.14,
            suppAdd: 0.16,
            severity: 0.72,
        };
    }
    // 默认钝器重砸（石棒/工兵镐锤）
    return {
        animKind: ATTACK_ANIM_KINDS.BLUNT_SMASH,
        impactKind: IMPACT_KINDS.MELEE_BLUNT_SMASH,
        duration: 0.30,
        radius: 0.0046,
        moraleHit: 0.10,
        suppAdd: 0.16,
        severity: 0.60,
    };
}

/**
 * 对指定单位施加受击物理击退冲量（严格遵守重骑兵/重坦免疫击退、盾兵正面抗击退等兵种特性！）。
 */
export function applyUnitKnockback(battlefield, unitIdx, dirX, dirY, impulse = 0.009) {
    if (unitIdx < 0 || unitIdx >= battlefield.capacity || !battlefield.alive[unitIdx]) return false;
    const targetSpec = getEraRoleSpec(battlefield.role[unitIdx], battlefield.unitEra ? battlefield.unitEra[unitIdx] : 3);
    if (targetSpec?.knockbackImmune) return false;
    const len = Math.hypot(dirX, dirY);
    if (len < 1e-5) return false;
    const nx = dirX / len;
    const ny = dirY / len;
    let resist = Math.max(0, Math.min(1, targetSpec?.knockbackResist || 0));
    if ((targetSpec?.frontalShieldReduction || 0) > 0 && battlefield.yaw) {
        const tyaw = battlefield.yaw[unitIdx] || 0;
        const frontDot = Math.sin(tyaw) * (-nx) + Math.cos(tyaw) * (-ny);
        if (frontDot >= (targetSpec.frontalShieldArcCos ?? 0.35)) {
            resist = Math.min(0.92, resist + 0.22);
        }
    }
    const effImpulse = impulse * (1 - resist);
    if (effImpulse <= 1e-5) return false;
    const maxKb = 0.022;
    const nextX = (battlefield.knockbackX[unitIdx] || 0) + nx * effImpulse;
    const nextY = (battlefield.knockbackY[unitIdx] || 0) + ny * effImpulse;
    const mag = Math.hypot(nextX, nextY);
    if (mag > maxKb) {
        battlefield.knockbackX[unitIdx] = (nextX / mag) * maxKb;
        battlefield.knockbackY[unitIdx] = (nextY / mag) * maxKb;
    } else {
        battlefield.knockbackX[unitIdx] = nextX;
        battlefield.knockbackY[unitIdx] = nextY;
    }
    return true;
}

/**
 * 骑兵完成一次冲锋撞击后沿原冲锋方向继续向前破阵突进（BREAKTHROUGH），
 * 顺势切穿敌阵冲向纵深目标，绝不戳一次就掉头折返跑！
 */
export function enterCavalryDisengage(battlefield, unitIdx, tgtX, tgtY, isCellPassable = null, { braced = false } = {}) {
    battlefield.chargeTimer[unitIdx] = braced ? 0.16 : (0.44 + (unitIdx % 3) * 0.06);
    const heading = mountedHeading(battlefield, unitIdx, tgtX, tgtY);
    const clear = chooseMountedCourse(battlefield, unitIdx, heading, isCellPassable);
    battlefield.chargePhase[unitIdx] = clear ? 1 : 0;
    if (!clear) battlefield.chargeTimer[unitIdx] = 0;
}

/**
 * 真实近战搏杀结算（按武器分派专属动作与特效，落实正面盾防、重骑免疫击退、枪兵反骑架矛与铁骑冲锋动能！）：
 * - 零弹药消耗，结合跨时代护甲/穿甲压制曲线；
 * - 盾兵正面扇区格挡减伤 50~55% 并迸发 SHIELD_BLOCK 护盾火花，侧翼/背刺全额命中；
 * - 重骑兵/主战坦克免疫击退；重骑冲锋命中后触发脱离拉距再冲锋循环！
 */
export function resolveMeleeStrikeUnit(battlefield, attackerIdx, targetIdx, attackerSpec, { forceHit = false, isCellPassable = null } = {}) {
    if (!battlefield.alive[attackerIdx] || !battlefield.alive[targetIdx]) return false;
    const spec = attackerSpec || getEraRoleSpec(battlefield.role[attackerIdx], battlefield.unitEra[attackerIdx]);
    const targetSpec = getEraRoleSpec(battlefield.role[targetIdx], battlefield.unitEra[targetIdx]);
    const visual = resolveMeleeVisualProfile(spec);

    const dx = battlefield.x[targetIdx] - battlefield.x[attackerIdx];
    const dy = battlefield.y[targetIdx] - battlefield.y[attackerIdx];
    const d = Math.max(1e-4, Math.hypot(dx, dy));
    const strikeYaw = Math.atan2(dx, dy);
    const midX = (battlefield.x[attackerIdx] + battlefield.x[targetIdx]) * 0.5;
    const midY = (battlefield.y[attackerIdx] + battlefield.y[targetIdx]) * 0.5;

    // 触发武器专属近战骨骼动作与冷却
    battlefield.fireRecoil[attackerIdx] = 1.0;
    battlefield.attackAnimKind[attackerIdx] = visual.animKind;
    battlefield.attackAnimPhase[attackerIdx] = 1.0;
    battlefield.attackCooldown[attackerIdx] = spec.fireIntervalSec || 0.88;

    const isCavalryCycle = isChargeCycleSpec(spec);
    const chargeMomentum = isCavalryCycle
        ? (battlefield.chargePhase[attackerIdx] === 1
            ? 0.78
            : Math.max(0, Math.min(1, (battlefield.chargeTimer[attackerIdx] || 0) / 1.05)))
        : 0;

    // 近战保持既有星级判定，远程动作另行评分。
    const hitRate = computeUnitHitRate(
        battlefield.veteranRank ? battlefield.veteranRank[attackerIdx] : 0,
        battlefield.traitFlags ? battlefield.traitFlags[attackerIdx] : 0,
        spec,
    );
    if (!forceHit && battlefield._nextRand() > hitRate) {
        battlefield.projectiles.spawnImpact({
            kind: visual.impactKind,
            factionIdx: battlefield.factionIdx[attackerIdx],
            x: midX,
            y: midY,
            z: 0.0045,
            duration: visual.duration * 0.68,
            radius: visual.radius * 0.68,
            yaw: strikeYaw,
        });
        if (isCavalryCycle) {
            battlefield._enterCavalryDisengage(attackerIdx, battlefield.x[targetIdx], battlefield.y[targetIdx], isCellPassable);
        }
        return false;
    }

    // 计算目标正面朝向夹角（用于盾兵正面特化防御 & 枪兵正面架矛破骑兵冲锋！）
    const targetYaw = battlefield.yaw ? (battlefield.yaw[targetIdx] || 0) : 0;
    const targetFwdX = Math.sin(targetYaw);
    const targetFwdY = Math.cos(targetYaw);
    // 向量指向攻击者（即受击方位相对于目标正面的余弦值）
    const frontDot = (targetFwdX * (-dx) + targetFwdY * (-dy)) / d;

    let frontalShieldMit = 0;
    let shieldBlocked = false;
    if ((targetSpec.frontalShieldReduction || 0) > 0 && frontDot >= (targetSpec.frontalShieldArcCos ?? 0.35)) {
        frontalShieldMit = targetSpec.frontalShieldReduction;
        shieldBlocked = frontalShieldMit >= 0.18;
        if (shieldBlocked) {
            battlefield.projectiles.spawnImpact({
                kind: IMPACT_KINDS.SHIELD_BLOCK,
                factionIdx: battlefield.factionIdx[targetIdx],
                x: battlefield.x[targetIdx] + targetFwdX * 0.0018,
                y: battlefield.y[targetIdx] + targetFwdY * 0.0018,
                z: 0.0048,
                duration: 0.26,
                radius: 0.0044,
                yaw: targetYaw,
            });
        }
    }

    // 枪兵正面架矛可彻底破除来袭骑兵的冲锋动能加成！
    const bracedSpearIntercept = isCavalryCycle
        && (targetSpec.antiCavalryBonus || 1) > 1.2
        && frontDot >= 0.35;
    const chargeMult = (isCavalryCycle && !bracedSpearIntercept && chargeMomentum > 0.15)
        ? (1 + ((spec.chargeBonusMult || 1.75) - 1) * chargeMomentum)
        : 1.0;

    const armorMult = computeEraArmorDamageMultiplier(spec.penetrationTier, targetSpec.armorTier);
    const moraleScale = Math.max(0.45, battlefield.morale[attackerIdx]);
    const vetMult = 1 + (battlefield.veteranRank[attackerIdx] || 0) * 0.12;
    const coverMit = (!targetSpec.isVehicle && battlefield.coverBonus)
        ? Math.min(0.24, Math.max(
            battlefield.coverBonus[targetIdx] || 0,
            battlefield.entrenchCover?.[targetIdx] || 0,
            getUnitFieldCoverProtection(battlefield, targetIdx, battlefield.x[attackerIdx], battlefield.y[attackerIdx]),
        ) * 0.7)
        : 0;
    const antiVehMult = (isVehicleTargetRole(battlefield.role[targetIdx], battlefield.unitEra[targetIdx]) && spec.antiVehicleBonus > 1.0)
        ? spec.antiVehicleBonus
        : 1.0;
    // 枪兵对骑兵/战车（isMounted）具真实反骑特攻（不作用于现代重装甲坦克！）
    const antiCavMult = (targetSpec.isMounted && (spec.antiCavalryBonus || 1.0) > 1.0)
        ? spec.antiCavalryBonus
        : 1.0;

    const finalDmg = spec.damage
        * (spec.meleeDamageMult ?? 1)
        * armorMult
        * antiVehMult
        * antiCavMult
        * chargeMult
        * moraleScale
        * vetMult
        * (1 - coverMit)
        * (1 - frontalShieldMit);

    const hpBefore = battlefield.hp[targetIdx];
    battlefield.hp[targetIdx] -= finalDmg;
    const moraleHit = visual.moraleHit * (chargeMult > 1.15 ? 1.35 : 1.0) * (1 - frontalShieldMit * 0.55);
    battlefield.morale[targetIdx] = Math.max(0.05, battlefield.morale[targetIdx] - moraleHit * Math.max(0.35, armorMult));
    if (!targetSpec.isVehicle && battlefield.suppression) {
        const staggerAdd = visual.suppAdd + (spec.bluntStagger || 0);
        battlefield.suppression[targetIdx] = Math.min(
            1.0,
            battlefield.suppression[targetIdx] + staggerAdd * (chargeMult > 1.15 ? 1.3 : 1.0) * (1 - frontalShieldMit * 0.55),
        );
    }

    // 物理击退推力（严格遵守重骑兵/坦克 knockbackImmune 与盾兵正面抗击退！）
    if (!targetSpec.knockbackImmune) {
        const isTargetZombie = battlefield.role[targetIdx] === BATTLEFIELD_ROLES.ZOMBIE;
        const kbScale = targetSpec.isVehicle ? 0.18 : 1.0;
        const chargeKbMult = chargeMult > 1.15 ? (1 + chargeMomentum * 0.65) : 1.0;
        let kbResist = Math.max(0, Math.min(1, targetSpec.knockbackResist || 0));
        if (shieldBlocked) kbResist = Math.min(0.92, kbResist + 0.22);
        const kbImpulse = isTargetZombie
            ? (isChargeMeleeWeapon(spec) ? 0.0110 : 0.0056) * chargeKbMult
            : (spec.meleeKnockback || 0.0014) * 5.2 * kbScale * chargeKbMult;
        battlefield.applyUnitKnockback(targetIdx, dx / d, dy / d, kbImpulse);
        const velKick = (spec.meleeKnockback || 0.0014) * kbScale * chargeKbMult * 3.8 * (1 - kbResist);
        battlefield.vx[targetIdx] += (dx / d) * velKick;
        battlefield.vy[targetIdx] += (dy / d) * velKick;
    }
    if (battlefield.lastHitDirX) {
        battlefield.lastHitDirX[targetIdx] = dx / d;
        battlefield.lastHitDirY[targetIdx] = dy / d;
        battlefield.lastHitSeverity[targetIdx] = visual.severity * (shieldBlocked ? 0.45 : 1.0);
        battlefield.lastHitIsEnergy[targetIdx] = (battlefield.unitEra && battlefield.unitEra[attackerIdx] >= 4) ? 1 : 0;
    }

    battlefield.projectiles.spawnImpact({
        kind: visual.impactKind,
        factionIdx: battlefield.factionIdx[attackerIdx],
        x: midX,
        y: midY,
        z: 0.0045,
        duration: visual.duration * (chargeMult > 1.15 ? 1.18 : 1.0),
        radius: visual.radius * (chargeMult > 1.15 ? 1.18 : 1.0),
        yaw: strikeYaw,
    });

    if (isCavalryCycle) {
        battlefield._enterCavalryDisengage(attackerIdx, battlefield.x[targetIdx], battlefield.y[targetIdx], isCellPassable, {
            braced: bracedSpearIntercept,
        });
    }

    if (battlefield.hp[targetIdx] <= 0) {
        battlefield.hp[targetIdx] = 0;
        const vehicleFailure = targetSpec.isVehicle
            ? classifyVehicleFailure({
                damage: finalDmg,
                hpBefore,
                maxHp: battlefield.maxHp[targetIdx],
                explosive: false,
                role: battlefield.role[targetIdx],
                era: battlefield.unitEra?.[targetIdx] ?? 3,
                ammo: battlefield.ammo?.[targetIdx] ?? 0,
                maxAmmo: battlefield.maxAmmo?.[targetIdx] ?? 0,
            })
            : null;
        battlefield.killUnit(targetIdx, attackerIdx, vehicleFailure ? { vehicleFailure } : undefined);
    } else {
        const traumaSource = {
            weaponKind: spec.meleeWeaponKind || spec.weaponKind || 'melee_club',
            chargeMult,
            shieldBlocked,
            attackerEra: battlefield.unitEra?.[attackerIdx] ?? 3,
        };
        const wound = recordMedicalTrauma(battlefield, targetIdx, finalDmg, traumaSource);
        if (wound) {
            const launch = resolveTraumaKnockdownLaunch(battlefield, targetIdx, finalDmg, traumaSource);
            if (launch > 0) knockDownUnit(battlefield, targetIdx, launch);
        }
    }
    return true;
}

/**
 * 老兵途经己方主城 / 兵营 / 军工厂时，补办其装备谱系允许的换装。
 */
export function tryVeteranReequip(battlefield, unitIdx, myFIdx, ux, uy, state) {
    if (battlefield.unitEraLocked[unitIdx]) return false;
    const targetEra = battlefield._factionEraByIdx[myFIdx];
    const currentEra = battlefield.unitEra[unitIdx];
    if (getUnitRefitEra(battlefield.role[unitIdx], currentEra, targetEra) <= currentEra) return false;
    const sitesById = state?.worldSites?.byId;
    if (!sitesById || battlefield._siteCount <= 0) return false;
    const hx = Math.max(0, Math.min(HASH_W - 1, Math.floor(ux * HASH_W)));
    const hy = Math.max(0, Math.min(HASH_H - 1, Math.floor(uy * HASH_H)));
    const siteCellHead = battlefield._siteCellHead;
    const siteNext = battlefield._siteNext;
    const siteX = battlefield._siteX;
    const siteY = battlefield._siteY;
    const siteOwnerFIdx = battlefield._siteOwnerFIdx;
    const siteIds = battlefield._siteIds;

    for (let dyCell = -2; dyCell <= 2; dyCell += 1) {
        const ny = hy + dyCell;
        if (ny < 0 || ny >= HASH_H) continue;
        const rowOff = ny * HASH_W;
        for (let dxCell = -2; dxCell <= 2; dxCell += 1) {
            const nx = hx + dxCell;
            if (nx < 0 || nx >= HASH_W) continue;
            let sIdx = siteCellHead[rowOff + nx];
            while (sIdx >= 0) {
                if (siteOwnerFIdx[sIdx] === myFIdx) {
                    const site = sitesById[siteIds[sIdx]];
                    if (
                        site
                        && site.status === 'operational'
                        && (
                            site.kind === WORLD_SITE_KINDS.CITY
                            || site.kind === WORLD_SITE_KINDS.BARRACKS
                            || site.kind === WORLD_SITE_KINDS.MILITARY_FACTORY
                        )
                    ) {
                        const d = Math.hypot(siteX[sIdx] - ux, siteY[sIdx] - uy);
                        if (d <= 0.032 && refitBattlefieldUnit(battlefield, unitIdx, targetEra)) {
                            emitUnitIntent(battlefield, unitIdx, UNIT_INTENT_KINDS.RALLY_PROMOTE, 2.2, true);
                            battlefield.projectiles.spawnImpact({
                                kind: IMPACT_KINDS.RESUPPLY,
                                factionIdx: myFIdx,
                                x: ux,
                                y: uy,
                                z: 0.005,
                                duration: 0.55,
                                radius: 0.0068,
                            });
                            battlefield.summaryRevision += 1;
                            return true;
                        }
                    }
                }
                sIdx = siteNext[sIdx];
            }
        }
    }
    return false;
}
