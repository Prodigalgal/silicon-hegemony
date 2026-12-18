import { BATTLEFIELD_ROLES, COMBAT_BEHAVIOR_STYLES, isSocietyManagedRole, UNIT_INTENT_KINDS, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { footVelocityBlend, movementDistanceMetres, movementSpeedMetres, regularGaitSpeed, speedLimitFactor, strideRadiansPerSecond } from '../unitLocomotion.js';
import { getUnitPerformance } from '../unitPerformance.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';
import { getGroundRepairJob, shouldBrakeForFieldService, vehicleDamageDriveFactor } from './repairDamage.js';
import { equipmentCannotOperate } from './equipmentCrew.js';
import { getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { stepUnitSupplyTrip } from '../logistics/unitSupplyTrips.js';
import { canUseFieldCover, releaseFieldCoverSlot, selectFieldCoverPoint } from '../../../ai/tactics/fieldCoverAi.js';
import { canAssistFieldCoverNow, stepUnitAssistFieldCoverBuild } from '../fieldCoverConstruction.js';
import {
    computeStaticCoverBonusAt,
    emitUnitIntent,
    evaluateInfantryCombatUtility,
    tryCaptainRallyWhistle,
    UTILITY_ACTIONS,
} from '../../../ai/tactics/unitMicroAi.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { isChargeCycleSpec, normalizeAngle } from './battlefieldMeleeCombat.js';
import { HASH_H, HASH_W, ROLE_WORLD_RADIUS_LUT } from './battlefieldSpatialIndex.js';
import { scanRegularUnitHostiles, stepRegularUnitAttack } from './battlefieldTargeting.js';
import { BACKPEDAL_MAX_METRES_PER_SECOND, isInfantryBackpedaling } from './infantryAttackFacing.js';
import { stepLoosePatrolVelocity } from './battlefieldPatrolMovement.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { clampToPassablePlanePoint, computeTerrainContourTarget, hasClearLineOnRaster } from '../continuousPathfinding.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { continueMountedCourse, mountedPathBlocked } from '../navigation/mountedCourse.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { getGroundDriveProfile, getGroundWheelbase, groundLongitudinalSpeed, groundSpeedToPlane, integrateGroundDrive } from './groundVehicleMotion.js';
import { isHoldingDefensiveLine, POST_COVER_RADIUS_WORLD, reportGarrisonCover } from './garrisonPosts.js';
import { corpsMemberOrder, hasCorpsCaptain, isCorpsCaptain } from './corpsLeadership.js';
import { rememberUnitSight, unitThreatContact } from '../autonomy/unitThreatMemory.js';
import { isSharingSupply } from '../logistics/unitSupplySharing.js';

// 快速 1 - exp(-x) 二阶有理逼近（0 <= x <= 1.2 时误差 < 0.001，较原生 Math.exp 快 8~12 倍！）
function fastAlpha(rate, dt) {
    const x = rate * dt;
    if (x <= 0) return 0;
    if (x >= 3.5) return 0.97;
    return x / (1 + x * (0.5 + x * 0.16667));
}

export function computeRegularUnitDesiredVelocity(battlefield, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, scan, meleeInContact, isCellPassable, out, deferStateWrites = false) {
    const campaignMap = state.campaignMap;
    const nearestHostile = scan.nearestHostile;
    const nearestHostileD2 = scan.nearestHostileD2;
    const hasTargetSite = scan.hasTargetSite;
    const hasHostileInRange = nearestHostile >= 0 || hasTargetSite;
    const assaultSiteIdx = scan.assaultSiteIdx;
    // 'out' is shared by the entire loop. Never reuse the previous unit's goal.
    out.assigned = false;
    out.urgentWork = false;
    out.metres = nearestHostile >= 0
        ? movementDistanceMetres(battlefield.x[nearestHostile] - ux, battlefield.y[nearestHostile] - uy)
        : hasTargetSite ? movementDistanceMetres(scan.targetSiteX - ux, scan.targetSiteY - uy) : undefined;
    let desVx = 0;
    let desVy = 0;
    const isRouting = mode === UNIT_ORDER_MODES.ROUTING;
    const corps = mode === UNIT_ORDER_MODES.GARRISON_LINE ? battlefield.corpsById.get(battlefield.corpsId[i]) : null;
    const guardingPost = isHoldingDefensiveLine(corps);
    rememberUnitSight(battlefield, i, nearestHostile, guardingPost ? corps : null);
    const outsidePost = guardingPost && Math.hypot(
        (ux - battlefield.homeX[i]) * SANDTABLE_WORLD_W, (uy - battlefield.homeY[i]) * SANDTABLE_WORLD_H,
    ) >= POST_COVER_RADIUS_WORLD;
    const isHeavilySuppressed = !spec.isVehicle && battlefield.suppression[i] >= 0.55;
    // 古典远程兵抛射物打空：收起弓弩/标枪转为白刃战（战车转为车撞），补给满弹药后自动恢复射击。
    const meleeFallback = !spec.isMelee && Boolean(spec.meleeWeaponKind)
        && battlefield.maxAmmo[i] > 0 && battlefield.ammo[i] <= 0;
    // 古典战车（青铜车/原始车）保留游射的同时具备骑兵式冲锋：冷却就绪且在近距窗口内才发起撞击。
    const chargeCycle = isChargeCycleSpec(spec);
    const chariotChargeTrigger = Math.max(0.009, spec.range * 0.8);
    const chariotChargeWindow = chargeCycle && !spec.isMelee && (
        battlefield.chargePhase[i] === 1
        || (battlefield.chargeTimer[i] >= 0
            && nearestHostile >= 0
            && nearestHostileD2 <= chariotChargeTrigger * chariotChargeTrigger)
    );
    const meleeCharging = !isRouting
        && !outsidePost
        && (spec.isMelee || meleeFallback || chariotChargeWindow)
        && (hasHostileInRange || (assaultSiteIdx >= 0 && mode !== UNIT_ORDER_MODES.CORPS_MARCH))
        && (!guardingPost || (nearestHostile >= 0 && Math.hypot(
            (battlefield.x[nearestHostile] - battlefield.homeX[i]) * SANDTABLE_WORLD_W,
            (battlefield.y[nearestHostile] - battlefield.homeY[i]) * SANDTABLE_WORLD_H,
        ) <= POST_COVER_RADIUS_WORLD))
        && mode !== UNIT_ORDER_MODES.RALLY_TO_CAPTAIN
        && mode !== UNIT_ORDER_MODES.RETREAT;
    const targetingSiteOnly = hasTargetSite && nearestHostile < 0;
    const siteStandOffLimit = Math.max(0.010, scan.effRange * 0.85);
    const isChariotMobileSkirmish = spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH
        && nearestHostile >= 0
        && !isHeavilySuppressed;
    const holdToFire = !isRouting
        && !outsidePost
        && !spec.isMelee
        && !meleeFallback
        && !isChariotMobileSkirmish
        && (hasHostileInRange || isHeavilySuppressed)
        && mode !== UNIT_ORDER_MODES.RALLY_TO_CAPTAIN
        && mode !== UNIT_ORDER_MODES.RETREAT
        && (
            isHeavilySuppressed
            || (targetingSiteOnly && scan.targetSiteEdgeDist <= siteStandOffLimit)
            || rCode === BATTLEFIELD_ROLES.ARTILLERY
            || rCode === BATTLEFIELD_ROLES.MG_TROOPER
            || rCode === BATTLEFIELD_ROLES.ARCHER
            || rCode === BATTLEFIELD_ROLES.ROCKET_TROOPER
            || (rCode === BATTLEFIELD_ROLES.RIFLEMAN && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.78) ** 2)
            || (rCode === BATTLEFIELD_ROLES.VANGUARD && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.56) ** 2)
            || (rCode === BATTLEFIELD_ROLES.TANK && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.52) ** 2)
            || (rCode === BATTLEFIELD_ROLES.CHARIOT && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.42) ** 2)
            || (rCode === BATTLEFIELD_ROLES.AA_VEHICLE && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.75) ** 2)
            || (rCode === BATTLEFIELD_ROLES.SAM_VEHICLE && nearestHostile >= 0 && nearestHostileD2 < (spec.range * 0.80) ** 2)
        );
    const assaultNearbySite = !isRouting
        && !guardingPost
        && !meleeCharging
        && !holdToFire
        && nearestHostile < 0
        && assaultSiteIdx >= 0
        && mode !== UNIT_ORDER_MODES.RALLY_TO_CAPTAIN
        && mode !== UNIT_ORDER_MODES.RETREAT
        && (
            mode === UNIT_ORDER_MODES.LOOSE_PATROL
            || mode === UNIT_ORDER_MODES.GARRISON_LINE
            || mode === UNIT_ORDER_MODES.CORPS_HOLD
            || (mode === UNIT_ORDER_MODES.CORPS_MARCH && scan.assaultSiteEdgeDist <= 0.056)
        );

    let seekSupplyCrate = null;
    if (!isRouting && mode !== UNIT_ORDER_MODES.RETREAT && battlefield.supplyCrates?.length && rCode !== BATTLEFIELD_ROLES.CIVILIAN) {
        let bestCrateD2 = 0.11 * 0.11;
        const needsSupply = (battlefield.maxAmmo[i] > 0 && battlefield.ammo[i] < battlefield.maxAmmo[i] * 0.78)
            || (battlefield.maxHp[i] > 0 && battlefield.hp[i] < battlefield.maxHp[i] * 0.80);
        const crates = battlefield.supplyCrates;
        for (let ci = 0; ci < crates.length; ci += 1) {
            const cr = crates[ci];
            if (!cr || cr.status !== 'landed') continue;
            if (guardingPost && (!needsSupply || Math.hypot(
                (cr.x - battlefield.homeX[i]) * SANDTABLE_WORLD_W, (cr.y - battlefield.homeY[i]) * SANDTABLE_WORLD_H,
            ) > POST_COVER_RADIUS_WORLD)) continue;
            const isOwnCrate = cr.factionIdx === myFIdx;
            const isEnemyCrate = !isOwnCrate
                && rCode !== BATTLEFIELD_ROLES.WORKER
                && ((myWarMask & (1 << cr.factionIdx)) !== 0);
            if (!isOwnCrate && !isEnemyCrate) continue;
            if (isOwnCrate && cr.claimedByUnitIdx === i) { seekSupplyCrate = cr; break; }
            if (isEnemyCrate && cr.raiderUnitIdx === i) { seekSupplyCrate = cr; break; }
            if (isOwnCrate && !needsSupply && hasHostileInRange) continue;
            if (isOwnCrate && cr.claimedByUnitIdx >= 0 && cr.claimedByUnitIdx !== i && battlefield.alive[cr.claimedByUnitIdx]) continue;
            if (isEnemyCrate && cr.raiderUnitIdx >= 0 && cr.raiderUnitIdx !== i && battlefield.alive[cr.raiderUnitIdx]) continue;
            const cdx = cr.x - ux;
            const cdy = cr.y - uy;
            const cd2 = cdx * cdx + cdy * cdy;
            if (cd2 < bestCrateD2) {
                bestCrateD2 = cd2;
                seekSupplyCrate = cr;
            }
        }
    }

    const supplyTrip = battlefield.supplyTrips.get(i);
    const supplyPressure = isHeavilySuppressed || (supplyTrip?.paused && battlefield.suppression[i] > 0.32);
    if (seekSupplyCrate || isRouting || mode === UNIT_ORDER_MODES.RETREAT || battlefield.ammo[i] >= battlefield.maxAmmo[i]) {
        battlefield.supplyTrips.delete(i);
    } else if (supplyPressure || (battlefield.ammo[i] < battlefield.maxAmmo[i] * 0.2 && isSharingSupply(battlefield, i))) {
        if (supplyTrip) {
            supplyTrip.paused = true;
            supplyTrip.pickupAt = null;
        }
    } else if (stepUnitSupplyTrip(battlefield, state, i, spec, raster, out, hasHostileInRange)) {
        if (battlefield._fieldCoverSlots[i]) releaseFieldCoverSlot(battlefield, i);
        return;
    }

    if (guardingPost || battlefield._fieldCoverSlots[i] || battlefield._fieldCoverLayoutsById.size > 0) {
        const recentIncoming = myWarMask !== 0 && battlefield.lastThreatAge[i] <= 2.5;
        const contact = nearestHostile < 0 && !recentIncoming && guardingPost ? unitThreatContact(battlefield, i, corps) : null;
        const maySeekCover = canUseFieldCover(spec, rCode, mode) && !seekSupplyCrate
            && (nearestHostile >= 0 || recentIncoming || contact);
        if (maySeekCover && !battlefield.influenceField.sampleArtilleryEscape(ux, uy, battlefield._retreatGradOut)) {
            const threatX = nearestHostile >= 0 ? battlefield.x[nearestHostile] : contact?.x ?? battlefield.lastThreatX[i];
            const threatY = nearestHostile >= 0 ? battlefield.y[nearestHostile] : contact?.y ?? battlefield.lastThreatY[i];
            const coverPoint = selectFieldCoverPoint(battlefield, raster, i, ux, uy, hx, hy, threatX, threatY,
                guardingPost ? POST_COVER_RADIUS_WORLD : null);
            if (guardingPost && !contact) reportGarrisonCover(battlefield, corps, i, battlefield._fieldCoverSlots[i], threatX, threatY);
            if (coverPoint) {
                if ((battlefield.stepCount + i) % 5 === 0) {
                    battlefield.coverBonus[i] = computeStaticCoverBonusAt(battlefield, raster, i, ux, uy, myFIdx, hx, hy);
                }
                const dx = coverPoint.x - ux;
                const dy = coverPoint.y - uy;
                const remaining = Math.hypot(dx, dy);
                out.metres = movementDistanceMetres(dx, dy);
                out.assigned = true;
                const slot = battlefield._fieldCoverSlots[i];
                const arrived = (coverPoint === slot || coverPoint === slot?.firePoints[slot.fireControl?.pointIndex])
                    && Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H) <= 0.085;
                const speed = arrived ? 0 : Math.min(spec.speed * 0.75, remaining / Math.max(dt * 3, 1e-4));
                out.vx = remaining > 0 ? dx / remaining * speed : 0;
                out.vy = remaining > 0 ? dy / remaining * speed : 0;
                out.holdToFire = arrived;
                emitUnitIntent(battlefield, i, UNIT_INTENT_KINDS.TAKE_COVER, 1.65);
                return;
            }
        } else {
            releaseFieldCoverSlot(battlefield, i);
        }
    }

    // 所有己方常规作战单位（非溃逃/非激战状态）均可就地协助修建/抢修附近己方野战掩体（城墙/沙包/木栅/碉堡）！
    if (
        !isRouting
        && !guardingPost
        && !hasHostileInRange
        && !meleeCharging
        && !seekSupplyCrate
        && (
            mode === UNIT_ORDER_MODES.LOOSE_PATROL
            || mode === UNIT_ORDER_MODES.GARRISON_LINE
            || mode === UNIT_ORDER_MODES.CORPS_HOLD
        )
    ) {
        const myFid = battlefield.factionIds[myFIdx];
        if (myFid && canAssistFieldCoverNow(battlefield, state, myFid, i) && stepUnitAssistFieldCoverBuild({
            sim: battlefield,
            state,
            i,
            fid: myFid,
            fIdx: myFIdx,
            spec,
            ux,
            uy,
            dt,
            deferStateWrites,
            raster,
            outVel: out,
        })) {
            out.assigned = true;
            return;
        }
    }

    if (isRouting) {
        const hasGrad = battlefield.influenceField.sampleSafeRetreatGradient(
            myFIdx, myWarMask, battlefield.factionIds.length, ux, uy, battlefield._retreatGradOut,
        );
        let rx = hasGrad ? battlefield._retreatGradOut.x : battlefield.homeX[i];
        let ry = hasGrad ? battlefield._retreatGradOut.y : battlefield.homeY[i];
        let rdx = rx - ux;
        let rdy = ry - uy;
        out.metres = movementDistanceMetres(rdx, rdy);
        let rd = Math.hypot(rdx, rdy);
        if (rd > 0.001) {
            if (!isCellPassable(ux + (rdx / rd) * 0.010, uy + (rdy / rd) * 0.010)) {
                const det = computeTerrainContourTarget(raster, ux, uy, rx, ry, i, battlefield._steerOut);
                rdx = det[0] - ux;
                rdy = det[1] - uy;
                rd = Math.hypot(rdx, rdy);
            }
            if (rd > 0.0005) {
                desVx = (rdx / rd) * spec.speed * 1.24;
                desVy = (rdy / rd) * spec.speed * 1.24;
            }
        }
        const recoverRate = hasHostileInRange ? 0.035 : 0.11;
        battlefield.morale[i] = Math.min(1.0, battlefield.morale[i] + dt * recoverRate);
        if (battlefield.morale[i] >= 0.36) {
            const recoveringCorps = battlefield.corpsById.get(battlefield.corpsId[i]);
            battlefield.orderMode[i] = corpsMemberOrder(recoveringCorps);
        }
    } else if (seekSupplyCrate && (!isHeavilySuppressed || battlefield.ammo[i] <= 2)) {
        out.assigned = true;
        out.metres = movementDistanceMetres(seekSupplyCrate.x - ux, seekSupplyCrate.y - uy);
        const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, seekSupplyCrate.x, seekSupplyCrate.y, false, raster);
        const cdx = nav[0] - ux;
        const cdy = nav[1] - uy;
        const cd = Math.max(1e-4, Math.hypot(cdx, cdy));
        const pickupSpd = spec.speed * 1.15;
        desVx = (cdx / cd) * pickupSpd;
        desVy = (cdy / cd) * pickupSpd;
    } else if (meleeCharging) {
        const tgtX = nearestHostile >= 0
            ? battlefield.x[nearestHostile]
            : (hasTargetSite ? scan.targetSiteX : scan.assaultSiteX);
        const tgtY = nearestHostile >= 0
            ? battlefield.y[nearestHostile]
            : (hasTargetSite ? scan.targetSiteY : scan.assaultSiteY);
        const bStyle = spec.behaviorStyle || COMBAT_BEHAVIOR_STYLES.STANDARD;

        if (chargeCycle) {
            // 重装铁骑 / 古典战车：持续向前破阵突进（高速蓄势冲阵 -> 撞击顺势向前切穿敌阵 -> 保持动能直扑纵深，绝不掉头折返跑！）
            if (battlefield.chargePhase[i] === 1) {
                battlefield.chargeTimer[i] -= dt;
                if (continueMountedCourse(battlefield, i, tgtX, tgtY, isCellPassable)) {
                    const speed = spec.speed * (spec.meleeChargeMult || 1.32);
                    desVx = battlefield.chargeDirX[i] * speed;
                    desVy = battlefield.chargeDirY[i] * speed;
                } else {
                    battlefield.chargeTimer[i] = 0;
                    desVx = desVy = 0;
                }
                if (battlefield.chargeTimer[i] <= 0) {
                    battlefield.chargePhase[i] = 0;
                    // 骑兵立即可再冲；战车用负计时进入撞击后的骑射恢复期，冷却归零后重新具备冲阵能力。
                    battlefield.chargeTimer[i] = spec.isMelee
                        ? (spec.chargeCooldownSec ?? 0.72)
                        : -(spec.chargeCooldownSec ?? 3.4);
                }
            } else {
                // 冲锋阶段：随奔袭时间持续提速至 1.32x 满速向前突进！
                battlefield.chargeTimer[i] = Math.min(2.2, (battlefield.chargeTimer[i] || 0) + dt);
                const ramp = Math.min(1, battlefield.chargeTimer[i] / 0.85);
                const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, tgtX, tgtY, false, raster);
                const cdx = nav[0] - ux;
                const cdy = nav[1] - uy;
                const cd = Math.max(1e-4, Math.hypot(cdx, cdy));
                const maxCharge = spec.meleeChargeMult || 1.32;
                const chargeSpd = spec.speed * (1.08 + (maxCharge - 1.08) * ramp);
                desVx = (cdx / cd) * chargeSpd;
                desVy = (cdy / cd) * chargeSpd;
            }
        } else if (!meleeInContact) {
            const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, tgtX, tgtY, false, raster);
            const cdx = nav[0] - ux;
            const cdy = nav[1] - uy;
            const cd = Math.max(1e-4, Math.hypot(cdx, cdy));
            const chargeSpd = spec.speed * (spec.meleeChargeMult || 1.18);
            desVx = (cdx / cd) * chargeSpd;
            desVy = (cdy / cd) * chargeSpd;
        } else {
            const tdx = tgtX - ux;
            const tdy = tgtY - uy;
            const td = Math.max(1e-4, Math.hypot(tdx, tdy));
            if (bStyle === COMBAT_BEHAVIOR_STYLES.SHIELD_WALL) {
                // 盾兵：举盾稳固抗线，仅轻微向前顶压，绝不乱晃露背！
                const press = td > spec.range * 0.85 ? 0.14 : 0.0;
                desVx = (tdx / td) * spec.speed * press;
                desVy = (tdy / td) * spec.speed * press;
            } else if (bStyle === COMBAT_BEHAVIOR_STYLES.SPEAR_THRUST) {
                // 枪兵：保持阵面直刺敌军，随攻击节律前突一步扎刺并微收步距
                const jabSign = battlefield.attackCooldown[i] < (spec.fireIntervalSec || 0.76) * 0.35 ? 1 : -0.35;
                desVx = (tdx / td) * spec.speed * 0.18 * jabSign;
                desVy = (tdy / td) * spec.speed * 0.18 * jabSign;
            } else if (bStyle === COMBAT_BEHAVIOR_STYLES.BRAWLER_SMASH) {
                // 石棒/工兵：凶猛缠斗侧移重砸
                const strafeDir = ((i + Math.floor(battlefield.simTimeSec * 0.9)) & 1) === 0 ? 1 : -1;
                desVx = (-tdy / td) * strafeDir * spec.speed * 0.28 + (tdx / td) * spec.speed * 0.08;
                desVy = (tdx / td) * strafeDir * spec.speed * 0.28 + (tdy / td) * spec.speed * 0.08;
            } else {
                const strafeDir = ((i + Math.floor(battlefield.simTimeSec * 0.8)) & 1) === 0 ? 1 : -1;
                desVx = (-tdy / td) * strafeDir * spec.speed * 0.22;
                desVy = (tdx / td) * strafeDir * spec.speed * 0.22;
            }
        }
    } else if (isChariotMobileSkirmish && !outsidePost && mode !== UNIT_ORDER_MODES.RALLY_TO_CAPTAIN && mode !== UNIT_ORDER_MODES.RETREAT && !isRouting) {
        // 轻骑战车 / 突击战车：高速侧翼环绕游射，维持最佳游斗距离并避开山海！
        const tgtX = battlefield.x[nearestHostile];
        const tgtY = battlefield.y[nearestHostile];
        const tdx = tgtX - ux;
        const tdy = tgtY - uy;
        const td = Math.max(1e-4, Math.hypot(tdx, tdy));
        const idealR = Math.max(0.011, spec.range * 0.68);
        const orbitDir = (i & 1) === 0 ? 1 : -1;
        let tangX = (-tdy / td) * orbitDir;
        let tangY = (tdx / td) * orbitDir;
        const radialPush = td < idealR * 0.78 ? -0.48 : (td > idealR * 1.18 ? 0.42 : 0.0);
        let mvX = tangX + (tdx / td) * radialPush;
        let mvY = tangY + (tdy / td) * radialPush;
        let mvLen = Math.max(1e-4, Math.hypot(mvX, mvY));
        mvX /= mvLen;
        mvY /= mvLen;
        if (!isCellPassable(ux + mvX * 0.012, uy + mvY * 0.012)) {
            tangX = -tangX;
            tangY = -tangY;
            mvX = tangX + (tdx / td) * radialPush;
            mvY = tangY + (tdy / td) * radialPush;
            mvLen = Math.max(1e-4, Math.hypot(mvX, mvY));
            mvX /= mvLen;
            mvY /= mvLen;
        }
        const skirmishSpd = spec.speed * 0.88;
        desVx = mvX * skirmishSpd;
        desVy = mvY * skirmishSpd;
    } else if (assaultNearbySite) {
        const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, scan.assaultSiteX, scan.assaultSiteY, false, raster);
        const sdx = nav[0] - ux;
        const sdy = nav[1] - uy;
        const sd = Math.max(1e-4, Math.hypot(sdx, sdy));
        const assaultSpd = spec.speed * 1.08;
        desVx = (sdx / sd) * assaultSpd;
        desVy = (sdy / sd) * assaultSpd;
        if (((battlefield.stepCount + i) & 15) === 0) {
            emitUnitIntent(battlefield, i, UNIT_INTENT_KINDS.ALERT_ENEMY, 1.8);
        }
    } else if (holdToFire) {
        const tgtX = nearestHostile >= 0
            ? battlefield.x[nearestHostile]
            : (hasTargetSite ? scan.targetSiteX : battlefield.lastThreatX[i]);
        const tgtY = nearestHostile >= 0
            ? battlefield.y[nearestHostile]
            : (hasTargetSite ? scan.targetSiteY : battlefield.lastThreatY[i]);
        const tdx = tgtX - ux;
        const tdy = tgtY - uy;
        const td = Math.max(1e-4, Math.hypot(tdx, tdy));
        const activeCorps = battlefield.corpsId[i] >= 0 ? battlefield.corpsById.get(battlefield.corpsId[i]) : null;
        let utilityHandled = false;

        if (
            rCode === BATTLEFIELD_ROLES.RIFLEMAN
            || rCode === BATTLEFIELD_ROLES.MG_TROOPER
            || rCode === BATTLEFIELD_ROLES.ARCHER
            || rCode === BATTLEFIELD_ROLES.ROCKET_TROOPER
            || rCode === BATTLEFIELD_ROLES.VANGUARD
        ) {
            const uRes = evaluateInfantryCombatUtility({
                sim: battlefield, raster, isCellPassable, unitIdx: i, rCode, myFIdx, ux, uy, hx, hy,
                tgtX, tgtY, td, hasHostileUnit: nearestHostile >= 0, corps: activeCorps,
            });
            if (uRes.action === UTILITY_ACTIONS.SCATTER_PRONE || uRes.action === UTILITY_ACTIONS.MOVE_TO_TARGET) {
                const udx = uRes.targetX - ux;
                const udy = uRes.targetY - uy;
                const ud = Math.hypot(udx, udy);
                if (ud > 0.0008) {
                    desVx = (udx / ud) * spec.speed * uRes.speedMult;
                    desVy = (udy / ud) * spec.speed * uRes.speedMult;
                }
                utilityHandled = true;
            } else if (uRes.action === UTILITY_ACTIONS.HOLD_IN_COVER) {
                utilityHandled = true;
            }
        }

        if (!utilityHandled) {
            if (
                spec.behaviorStyle === COMBAT_BEHAVIOR_STYLES.ARCHER_KITE
                && nearestHostile >= 0
                && td < 0.0115
            ) {
                // 弓箭手/标枪手/狙击手：敌军逼近危险距离时边退边拉扯射界（检查身后陆地可通行）
                const kdx = -(tdx / td);
                const kdy = -(tdy / td);
                if (isCellPassable(ux + kdx * 0.008, uy + kdy * 0.008)) {
                    desVx = kdx * spec.speed * 0.84;
                    desVy = kdy * spec.speed * 0.84;
                } else {
                    const sDir = (i & 1) === 0 ? 1 : -1;
                    desVx = (-tdy / td) * sDir * spec.speed * 0.62;
                    desVy = (tdx / td) * sDir * spec.speed * 0.62;
                }
            } else if (rCode === BATTLEFIELD_ROLES.ARTILLERY && nearestHostile >= 0 && td < 0.022) {
                desVx = -(tdx / td) * spec.speed * 0.72;
                desVy = -(tdy / td) * spec.speed * 0.72;
            } else if (
                (rCode === BATTLEFIELD_ROLES.AA_VEHICLE || rCode === BATTLEFIELD_ROLES.SAM_VEHICLE)
                && nearestHostile >= 0
                && td < 0.014
            ) {
                desVx = -(tdx / td) * spec.speed * 0.52;
                desVy = -(tdy / td) * spec.speed * 0.52;
            } else if (
                (rCode === BATTLEFIELD_ROLES.RIFLEMAN || rCode === BATTLEFIELD_ROLES.MG_TROOPER)
                && nearestHostile >= 0
                && ((battlefield.hp[i] < battlefield.maxHp[i] * 0.32 || battlefield.ammo[i] === 0) && td < 0.018)
            ) {
                const coverPt = battlefield._findFriendlyCoverPoint(i, myFIdx, ux, uy, tgtX, tgtY, hx, hy);
                if (coverPt) {
                    const cdx = coverPt[0] - ux;
                    const cdy = coverPt[1] - uy;
                    const cd = Math.max(1e-4, Math.hypot(cdx, cdy));
                    desVx = (cdx / cd) * spec.speed * 0.68;
                    desVy = (cdy / cd) * spec.speed * 0.68;
                    emitUnitIntent(battlefield, i, UNIT_INTENT_KINDS.TAKE_COVER, 1.5);
                } else {
                    desVx = -(tdx / td) * spec.speed * 0.58;
                    desVy = -(tdy / td) * spec.speed * 0.58;
                }
            } else if (
                rCode === BATTLEFIELD_ROLES.TANK
                && nearestHostile >= 0
                && battlefield.hp[i] < battlefield.maxHp[i] * 0.30
                && td < 0.026
            ) {
                desVx = -(tdx / td) * spec.speed * 0.42;
                desVy = -(tdy / td) * spec.speed * 0.42;
            } else if (rCode === BATTLEFIELD_ROLES.RIFLEMAN && nearestHostile >= 0 && td < 0.0075) {
                desVx = -(tdx / td) * spec.speed * 0.45;
                desVy = -(tdy / td) * spec.speed * 0.45;
            } else if (rCode === BATTLEFIELD_ROLES.TANK && td > 0.011) {
                desVx = (tdx / td) * spec.speed * 0.24;
                desVy = (tdy / td) * spec.speed * 0.24;
            }
        }
    } else if (guardingPost && (outsidePost || corps.orderType === 'garrison')) {
        const postX = battlefield.homeX[i];
        const postY = battlefield.homeY[i];
        out.metres = movementDistanceMetres(postX - ux, postY - uy);
        const distance = Math.hypot((postX - ux) * SANDTABLE_WORLD_W, (postY - uy) * SANDTABLE_WORLD_H);
        if (distance > 0.23) {
            const [nx, ny] = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, postX, postY, false, raster);
            const dx = nx - ux;
            const dy = ny - uy;
            const length = Math.hypot(dx, dy);
            if (length > 1e-6) {
                const speed = Math.min(spec.speed * 0.78, length / Math.max(3 * dt, 1e-4));
                desVx = (dx / length) * speed;
                desVy = (dy / length) * speed;
            }
        }
    } else if (mode === UNIT_ORDER_MODES.LOOSE_PATROL || mode === UNIT_ORDER_MODES.GARRISON_LINE) {
        stepLoosePatrolVelocity(battlefield, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, hasHostileInRange, isCellPassable, out);
        out.metres ??= movementDistanceMetres(battlefield.goalX[i] - ux, battlefield.goalY[i] - uy);
        out.holdToFire = false;
        return;
    } else if (mode === UNIT_ORDER_MODES.RALLY_TO_CAPTAIN) {
        const corps = battlefield.corpsById.get(battlefield.corpsId[i]);
        const hasCaptain = corps && hasCorpsCaptain(battlefield, corps);
        if (!corps) {
            battlefield.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
            battlefield.corpsId[i] = -1;
        } else if (hasCaptain) {
            const rallyX = corps.rallyX ?? battlefield.x[corps.captainIdx];
            const rallyY = corps.rallyY ?? battlefield.y[corps.captainIdx];
            const wp = corps.waypoints?.[corps.waypointIdx];
            const heading = wp ? Math.atan2((wp[0] - rallyX) * SANDTABLE_WORLD_W, (wp[1] - rallyY) * SANDTABLE_WORLD_H) : 0;
            const fwdX = Math.sin(heading);
            const fwdY = Math.cos(heading);
            const slotForward = i === corps.captainIdx ? 0 : battlefield.formSlotX[i];
            const slotSide = i === corps.captainIdx ? 0 : battlefield.formSlotY[i];
            let slotX = rallyX + fwdX * slotForward + fwdY * slotSide;
            let slotY = rallyY + fwdY * slotForward - fwdX * slotSide;
            if (!isCellPassable(slotX, slotY)) {
                slotX = rallyX;
                slotY = rallyY;
            }
            const dRaw = Math.hypot(slotX - ux, slotY - uy);
            out.metres = movementDistanceMetres(slotX - ux, slotY - uy);
            let navX = slotX;
            let navY = slotY;
            if (dRaw > 0.012) {
                const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, slotX, slotY, false, raster);
                navX = nav[0];
                navY = nav[1];
            }
            const dx = navX - ux;
            const dy = navY - uy;
            const d = Math.hypot(dx, dy);
            if (d > (navX === slotX && navY === slotY ? 0.0014 : 1e-5)) {
                const arriveRamp = Math.min(1, dRaw / 0.0055);
                const targetSpeed = spec.speed * 1.18 * arriveRamp;
                desVx = (dx / d) * targetSpeed;
                desVy = (dy / d) * targetSpeed;
            }
        }
    } else if (mode === UNIT_ORDER_MODES.CORPS_MARCH || mode === UNIT_ORDER_MODES.RETREAT) {
        const corps = battlefield.corpsById.get(battlefield.corpsId[i]);
        const hasCaptain = corps && hasCorpsCaptain(battlefield, corps);
        if (!corps) {
            battlefield.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
            battlefield.corpsId[i] = -1;
        } else if (hasCaptain && i === corps.captainIdx) {
            if (corps.state !== 'embarking') {
                const wp = corps.waypoints?.[corps.waypointIdx];
                if (wp) {
                    const dx = wp[0] - ux;
                    const dy = wp[1] - uy;
                    const end = corps.waypoints.at(-1);
                    out.metres = movementDistanceMetres(end[0] - ux, end[1] - uy);
                    const d = Math.hypot(dx, dy);
                    if (d > 0.0012) {
                        const combatBrake = (corps.inCombat && corps.state !== 'retreating') ? 0.55 : 0.90;
                        const targetSpeed = spec.speed * combatBrake;
                        desVx = (dx / d) * targetSpeed;
                        desVy = (dy / d) * targetSpeed;
                    }
                }
            }
        } else if (hasCaptain) {
            const anchor = corps.marchAnchor;
            const capX = anchor?.x ?? battlefield.x[corps.captainIdx];
            const capY = anchor?.y ?? battlefield.y[corps.captainIdx];
            const wp = corps.waypoints?.[corps.waypointIdx];
            const previous = corps.waypoints?.[corps.waypointIdx - 1];
            const legX = (wp?.[0] ?? capX) - (previous?.[0] ?? capX);
            const legY = (wp?.[1] ?? capY) - (previous?.[1] ?? capY);
            const heading = Math.abs(legX) + Math.abs(legY) > 1e-8
                ? Math.atan2(legX * SANDTABLE_WORLD_W, legY * SANDTABLE_WORLD_H) : battlefield.yaw[corps.captainIdx];
            const fwdX = Math.sin(heading);
            const fwdY = Math.cos(heading);
            const spreadBoost = (corps.inCombat && !spec.isVehicle) ? 1.45 : 1.0;
            let slotX = capX + fwdX * battlefield.formSlotX[i] + fwdY * battlefield.formSlotY[i] * spreadBoost;
            let slotY = capY + fwdY * battlefield.formSlotX[i] - fwdX * battlefield.formSlotY[i] * spreadBoost;
            if (!isCellPassable(slotX, slotY)) {
                slotX = capX + (slotX - capX) * 0.25;
                slotY = capY + (slotY - capY) * 0.25;
                if (!isCellPassable(slotX, slotY)) {
                    slotX = capX;
                    slotY = capY;
                }
            }
            if (anchor && wp && (slotX - ux) * legX + (slotY - uy) * legY < 0) {
                // Already ahead of the handoff position. Continue to the current
                // checkpoint, or hold it if already past it.
                const checkpointAhead = (wp[0] - ux) * legX + (wp[1] - uy) * legY > 0;
                slotX = checkpointAhead ? wp[0] : ux;
                slotY = checkpointAhead ? wp[1] : uy;
            }
            const dRaw = Math.hypot(slotX - ux, slotY - uy);
            out.metres = movementDistanceMetres(slotX - ux, slotY - uy);
            let navX = slotX;
            let navY = slotY;
            if (dRaw > 0.012) {
                const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, slotX, slotY, false, raster);
                navX = nav[0];
                navY = nav[1];
            }
            const dx = navX - ux;
            const dy = navY - uy;
            const d = Math.hypot(dx, dy);
            if (d > (navX === slotX && navY === slotY ? 0.0012 : 1e-5)) {
                const arriveRamp = Math.min(1, dRaw / 0.005);
                const catchUp = dRaw > 0.022 ? 1.15 : 0.96;
                const targetSpeed = spec.speed * catchUp * arriveRamp;
                desVx = (dx / d) * targetSpeed;
                desVy = (dy / d) * targetSpeed;
            }
        }
    } else if (mode === UNIT_ORDER_MODES.CORPS_HOLD) {
        battlefield.wanderTimer[i] -= dt;
        const dHome = Math.hypot(battlefield.homeX[i] - ux, battlefield.homeY[i] - uy);
        if (battlefield.wanderTimer[i] <= 0) {
            const ang = battlefield._nextRand() * Math.PI * 2;
            const rad = 0.012 * battlefield._nextRand();
            const candX = battlefield.homeX[i] + Math.cos(ang) * rad;
            const candY = battlefield.homeY[i] + Math.sin(ang) * rad;
            if (isCellPassable(candX, candY)) {
                battlefield.goalX[i] = candX;
                battlefield.goalY[i] = candY;
            }
            battlefield.wanderTimer[i] = 2.8 + battlefield._nextRand() * 3.5;
        }
        const gxTarget = dHome > 0.022 ? battlefield.homeX[i] : battlefield.goalX[i];
        const gyTarget = dHome > 0.022 ? battlefield.homeY[i] : battlefield.goalY[i];
        out.metres = movementDistanceMetres(gxTarget - ux, gyTarget - uy);
        const dRaw = Math.hypot(gxTarget - ux, gyTarget - uy);
        let navX = gxTarget;
        let navY = gyTarget;
        if (dRaw > 0.012) {
            const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, gxTarget, gyTarget, false, raster);
            navX = nav[0];
            navY = nav[1];
        }
        const dx = navX - ux;
        const dy = navY - uy;
        const d = Math.hypot(dx, dy);
        if (d > (navX === gxTarget && navY === gyTarget ? 0.0014 : 1e-5)) {
            const arriveRamp = Math.min(1, dRaw / 0.0055);
            desVx = (dx / d) * spec.speed * 0.45 * arriveRamp;
            desVy = (dy / d) * spec.speed * 0.45 * arriveRamp;
        }
    }

    if (chargeCycle && !spec.isMelee && battlefield.chargePhase[i] === 0 && battlefield.chargeTimer[i] < 0) {
        // 战车撞击后的骑射恢复期：无论游射、巡逻还是脱离接触，冷却都在向 0 恢复。
        battlefield.chargeTimer[i] = Math.min(0, battlefield.chargeTimer[i] + dt);
    }
    if (!meleeCharging && battlefield.chargePhase[i] !== 0) {
        battlefield.chargePhase[i] = 0;
        battlefield.chargeTimer[i] = 0;
    }
    out.vx = desVx;
    out.vy = desVy;
    out.holdToFire = holdToFire;
}

export function integrateRegularUnitMotion(battlefield, i, spec, mode, ux, uy, dt, raster, isCellPassable, desVx, desVy, sepX, sepY, holdToFire, hasHostileInRange, isIndependentTurretVehicle, goal = null, holdInfantryFacing = false) {
    const RW = raster.width;
    const RH = raster.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const mountainDist = raster.mountainDist || null;
    const seaDist = raster.seaDist || null;
    const hasSea = Boolean(raster.hasSea);
    const terrainCost = raster.terrainCost;

    let gx = (ux * RW) | 0;
    let gy = (uy * RH) | 0;
    if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
    if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
    const tCost = terrainCost[gy * RW + gx];
    const terrainSpeedFactor = Number.isFinite(tCost) ? Math.max(0.62, Math.min(1.08, 1.0 / tCost)) : 0.7;

    // 真实地形坡度阻力/重力助推：上坡减速（重型载具爬坡更明显），下坡微幅顺势加速
    let slopeFactor = 1.0;
    const elevGrid = raster.elevationGrid;
    const desMagSq = desVx * desVx + desVy * desVy;
    if (elevGrid && desMagSq > 1e-10) {
        const stepGx = desVx > 0.00015 ? 1 : (desVx < -0.00015 ? -1 : 0);
        const stepGy = desVy > 0.00015 ? 1 : (desVy < -0.00015 ? -1 : 0);
        const agx = gx + stepGx < 0 ? 0 : (gx + stepGx >= RW ? RW - 1 : gx + stepGx);
        const agy = gy + stepGy < 0 ? 0 : (gy + stepGy >= RH ? RH - 1 : gy + stepGy);
        if (agx !== gx || agy !== gy) {
            const dElev = elevGrid[agy * RW + agx] - elevGrid[gy * RW + gx];
            const slopeSens = (spec.isVehicle && !spec.isMounted) ? 2.35 : (spec.isMounted ? 1.85 : 1.45);
            slopeFactor = Math.max(0.72, Math.min(1.10, 1.0 - dElev * slopeSens));
        }
    }

    const kbX = battlefield.knockbackX[i] || 0;
    const kbY = battlefield.knockbackY[i] || 0;
    if (kbX !== 0 || kbY !== 0) {
        const kbDecay = 1 - fastAlpha(9.5, dt);
        battlefield.knockbackX[i] = Math.abs(kbX) < 1e-5 ? 0 : kbX * kbDecay;
        battlefield.knockbackY[i] = Math.abs(kbY) < 1e-5 ? 0 : kbY * kbDecay;
    }

    // 质量耦合加减速惯性：步兵灵巧起停、骑兵具冲刺惯性、重坦/火炮缓慢加速与扎实制动
    const totalSpeedFactor = terrainSpeedFactor * slopeFactor;
    const canDrive = (!getVehicleFuelCapacity(battlefield.role[i], battlefield.unitEra[i]) || battlefield.unitFuel[i] > 0)
        && (!spec.isVehicle || !shouldBrakeForFieldService(battlefield, i));
    const normalGait = canDrive ? regularGaitSpeed(battlefield, i, spec, mode, hasHostileInRange && !holdToFire,
        goal?.metres, goal?.assigned, goal?.urgentWork)
        * (spec.isVehicle ? vehicleDamageDriveFactor(battlefield, i) : 1) : 0;
    const gait = holdInfantryFacing && isInfantryBackpedaling(battlefield.yaw[i], desVx, desVy)
        ? Math.min(normalGait, BACKPEDAL_MAX_METRES_PER_SECOND) : normalGait;
    const gaitScale = speedLimitFactor(desVx, desVy, gait);
    const avoidScale = speedLimitFactor(sepX, sepY, (spec.isVehicle && gait <= 0) ? 0 : 0.70);
    const requestX = (desVx * gaitScale + sepX * avoidScale) * totalSpeedFactor;
    const requestY = (desVy * gaitScale + sepY * avoidScale) * totalSpeedFactor;
    const ceiling = spec.isVehicle || spec.isMounted ? gait : Math.min(gait * 1.08, getUnitPerformance(battlefield.role[i]).run ?? gait);
    const cap = speedLimitFactor(requestX, requestY, ceiling);
    const targetVx = requestX * cap;
    const targetVy = requestY * cap;
    const mass = Math.max(0.6, spec.mass || 1.0);
    if (spec.isVehicle || spec.isMounted) {
        const role = battlefield.role[i];
        const era = battlefield.unitEra[i];
        const yaw = battlefield.yaw[i];
        const drive = getGroundDriveProfile(role, era, spec);
        const dimensions = getGroundUnitDimensions(role, era);
        const longitudinal = groundLongitudinalSpeed(battlefield.vx[i], battlefield.vy[i], yaw);
        const speed = spec.isMounted ? Math.max(0, longitudinal) : longitudinal;
        const brake = spec.isMounted && mountedPathBlocked(battlefield._siteNavigation,
            ux, uy, yaw, speed, drive.brake, dt, dimensions.radius, isCellPassable);
        const motion = integrateGroundDrive({
            x: ux, y: uy, yaw, dt, drive, wheelbase: getGroundWheelbase(role, era, drive),
            speed, goalDistance: brake ? 0 : Infinity,
            vx: holdToFire ? 0 : targetVx, vy: holdToFire ? 0 : targetVy,
            traction: totalSpeedFactor,
            reverseAllowed: !spec.isMounted && !(role === BATTLEFIELD_ROLES.CHARIOT && era <= 1),
        });
        if (motion.x === ux && motion.y === uy) {
            battlefield.yaw[i] = motion.yaw;
            battlefield.vx[i] = 0;
            battlefield.vy[i] = 0;
        } else if (isCellPassable(motion.x, motion.y)
            && hasClearLineOnRaster(raster, ux, uy, motion.x, motion.y, 0)
            && !firstSiteAlongRoute(battlefield._siteNavigation, ux, uy, motion.x, motion.y, dimensions.radius)) {
            battlefield.x[i] = motion.x;
            battlefield.y[i] = motion.y;
            battlefield.yaw[i] = motion.yaw;
            const [vx, vy] = groundSpeedToPlane(motion.speed, motion.yaw);
            battlefield.vx[i] = vx;
            battlefield.vy[i] = vy;
        } else {
            battlefield.vx[i] = 0;
            battlefield.vy[i] = 0;
        }
    } else {
        const curSpd2 = battlefield.vx[i] * battlefield.vx[i] + battlefield.vy[i] * battlefield.vy[i];
        const desSpd2 = targetVx * targetVx + targetVy * targetVy;
        const isBraking = holdToFire || desSpd2 < curSpd2 * 0.78;
        const respRate = isBraking ? 10.2 : (8.4 / Math.max(0.85, Math.sqrt(mass)));
        const velAlpha = kbX || kbY ? fastAlpha(respRate, dt)
            : footVelocityBlend(battlefield, i, targetVx - battlefield.vx[i],
                targetVy - battlefield.vy[i], dt, fastAlpha(respRate, dt), totalSpeedFactor);
        battlefield.vx[i] += (targetVx + kbX - battlefield.vx[i]) * velAlpha;
        battlefield.vy[i] += (targetVy + kbY - battlefield.vy[i]) * velAlpha;
        if (kbX !== 0 || kbY !== 0) {
            const kbExtra = Math.max(0, fastAlpha(11.0, dt) - velAlpha);
            battlefield.vx[i] += kbX * kbExtra;
            battlefield.vy[i] += kbY * kbExtra;
        }

        const nextX = ux + battlefield.vx[i] * dt;
        const nextY = uy + battlefield.vy[i] * dt;

        if (isCellPassable(nextX, nextY)) {
            battlefield.x[i] = nextX;
            battlefield.y[i] = nextY;
        } else if (isCellPassable(nextX, uy)) {
            battlefield.x[i] = nextX;
            // 贴墙滑行时保留部分垂直速度，避免方向瞬间跳到坐标轴造成"抽搐跑"。
            battlefield.vy[i] *= 0.35;
        } else if (isCellPassable(ux, nextY)) {
            battlefield.y[i] = nextY;
            battlefield.vx[i] *= 0.35;
        } else {
            const dvx = battlefield.vx[i] * dt;
            const dvy = battlefield.vy[i] * dt;
            const hand = (i & 1) === 0 ? 1 : -1;
            const s45x1 = ux + (dvx - dvy * hand) * 0.707;
            const s45y1 = uy + (dvx * hand + dvy) * 0.707;
            const s45x2 = ux + (dvx + dvy * hand) * 0.707;
            const s45y2 = uy + (-dvx * hand + dvy) * 0.707;
            const s90x1 = ux - dvy * hand * 0.92;
            const s90y1 = uy + dvx * hand * 0.92;
            const s90x2 = ux + dvy * hand * 0.92;
            const s90y2 = uy - dvx * hand * 0.92;
            if (isCellPassable(s45x1, s45y1)) {
                battlefield.x[i] = s45x1;
                battlefield.y[i] = s45y1;
            } else if (isCellPassable(s45x2, s45y2)) {
                battlefield.x[i] = s45x2;
                battlefield.y[i] = s45y2;
            } else if (isCellPassable(s90x1, s90y1)) {
                battlefield.x[i] = s90x1;
                battlefield.y[i] = s90y1;
            } else if (isCellPassable(s90x2, s90y2)) {
                battlefield.x[i] = s90x2;
                battlefield.y[i] = s90y2;
            } else {
                battlefield.vx[i] *= 0.15;
                battlefield.vy[i] *= 0.15;
                if (mode === UNIT_ORDER_MODES.LOOSE_PATROL) {
                    battlefield.wanderTimer[i] = Math.min(battlefield.wanderTimer[i], 0.12);
                }
            }
        }
    }

    if (!holdToFire && movementSpeedMetres(targetVx, targetVy) > 0.32) {
        const pdx = battlefield.x[i] - battlefield._unitProgX[i];
        const pdy = battlefield.y[i] - battlefield._unitProgY[i];
        if (movementSpeedMetres(pdx, pdy) >= 0.40) {
            battlefield._unitStallSec[i] = 0;
            battlefield._unitProgX[i] = battlefield.x[i];
            battlefield._unitProgY[i] = battlefield.y[i];
        } else {
            battlefield._unitStallSec[i] += dt;
            if (battlefield._unitStallSec[i] >= 1.25) {
                battlefield._unitStallSec[i] = 0;
                battlefield._unitProgX[i] = battlefield.x[i];
                battlefield._unitProgY[i] = battlefield.y[i];
                battlefield._unitPatrolPath.delete(i);
                battlefield._sitePathByUnit?.delete(i);
                battlefield._losValid[i] = 0;
                let sgx = (battlefield.x[i] * RW) | 0;
                let sgy = (battlefield.y[i] * RH) | 0;
                if (sgx < 0) sgx = 0; else if (sgx >= RW) sgx = RW - 1;
                if (sgy < 0) sgy = 0; else if (sgy >= RH) sgy = RH - 1;
                const sIdx = sgy * RW + sgx;
                const nearMtn = mountainDist && mountainDist[sIdx] <= 2;
                const nearSea = hasSea && seaDist && seaDist[sIdx] <= 2;
                if (!spec.isVehicle && !spec.isMounted && (nearMtn || nearSea)) {
                    let bestNx = sgx;
                    let bestNy = sgy;
                    let bestOpen = -1;
                    for (let ody = -2; ody <= 2; ody += 1) {
                        const ony = sgy + ody;
                        if (ony < 0 || ony >= RH) continue;
                        for (let odx = -2; odx <= 2; odx += 1) {
                            const onx = sgx + odx;
                            if (onx < 0 || onx >= RW) continue;
                            const oIdx = ony * RW + onx;
                            if (regionGrid[oIdx] < 0 || mountainMask?.[oIdx]) continue;
                            const openScore = (mountainDist ? Math.min(6, mountainDist[oIdx]) : 3) * 1.4
                                + (hasSea && seaDist ? Math.min(6, seaDist[oIdx]) : 3)
                                - Math.hypot(odx, ody) * 0.25;
                            if (openScore > bestOpen) {
                                bestOpen = openScore;
                                bestNx = onx;
                                bestNy = ony;
                            }
                        }
                    }
                    if (bestNx !== sgx || bestNy !== sgy) {
                        const tx = (bestNx + 0.5) / RW;
                        const ty = (bestNy + 0.5) / RH;
                        battlefield.x[i] += (tx - battlefield.x[i]) * 0.42;
                        battlefield.y[i] += (ty - battlefield.y[i]) * 0.42;
                    }
                }
                if (mode === UNIT_ORDER_MODES.LOOSE_PATROL || mode === UNIT_ORDER_MODES.CORPS_HOLD) {
                    battlefield.wanderTimer[i] = 0;
                }
            }
        }
    } else {
        battlefield._unitStallSec[i] = 0;
        battlefield._unitProgX[i] = battlefield.x[i];
        battlefield._unitProgY[i] = battlefield.y[i];
    }

    const speedNow = movementSpeedMetres(battlefield.vx[i], battlefield.vy[i]);
    if (!spec.isVehicle && !spec.isMounted) {
        if (holdInfantryFacing) {
            if (speedNow > 0.15) {
                const direction = isInfantryBackpedaling(battlefield.yaw[i], battlefield.vx[i], battlefield.vy[i]) ? -1 : 1;
                battlefield.stridePhase[i] += direction * dt * strideRadiansPerSecond(speedNow);
            }
        } else if (speedNow > 0.15) {
            // 行走时身体始终朝真实位移方向（考虑纵横比），并把单步转向限制在合理角速度内，避免左右抽搐。
            const moveYaw = Math.atan2(battlefield.vx[i] * SANDTABLE_WORLD_W, battlefield.vy[i] * SANDTABLE_WORLD_H);
            const diff = normalizeAngle(moveYaw - battlefield.yaw[i]);
            const turnStep = Math.max(-6.5 * dt, Math.min(6.5 * dt, diff * fastAlpha(9.2, dt)));
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + turnStep);
            battlefield.stridePhase[i] += dt * strideRadiansPerSecond(speedNow);
        } else {
            // 站桩时缓慢转身面对枪口/瞄准方向，而不是瞬间扭动。
            const aimDiff = normalizeAngle(battlefield.turretYaw[i] - battlefield.yaw[i]);
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i]
                + Math.max(-2.8 * dt, Math.min(2.8 * dt, aimDiff * fastAlpha(3.0, dt))));
        }
    }
    if (!hasHostileInRange) {
        const tDiff = normalizeAngle(battlefield.yaw[i] - battlefield.turretYaw[i]);
        const turretRate = spec.isVehicle ? 4.4 : 7.5;
        battlefield.turretYaw[i] = normalizeAngle(battlefield.turretYaw[i] + tDiff * fastAlpha(turretRate, dt));
    }
    // 交战中的步兵/骑乘朝向由攻击逻辑逐拍平滑转向目标，这里不再强制把上身拉回身体朝向。
}

export function stepRegularUnits(battlefield, dt, state, raster, deferStateWrites) {
    const livingIndices = battlefield._livingIndices;
    const livingCount = battlefield._livingCount;
    if (livingCount <= 0) return;
    const alive = battlefield.alive;
    const embarked = battlefield.embarkedFerryId;
    const pioneerSet = battlefield._pioneerUnitSet;
    const roleArr = battlefield.role;
    const warMask = battlefield.warMask;
    const isCellPassable = battlefield._getPassableFn(raster);
    const scan = battlefield._scanOut;
    const vel = battlefield._desVelOut;

    for (let li = 0; li < livingCount; li += 1) {
        const i = livingIndices[li];
        if (!alive[i] || embarked[i] >= 0 || battlefield.passengerTransfersByUnit.has(i) || battlefield.equipmentCrewByUnit.has(i)
            || battlefield.vehicleEvacuationMovement?.has(i) || hasMedicalMovementOverride(battlefield, i)) continue;
        const repair = getGroundRepairJob(battlefield, i);
        if (repair && repair.phase !== 'awaiting' && repair.phase !== 'approach') {
            if (repair.phase !== 'tow') battlefield.vx[i] = battlefield.vy[i] = 0;
            continue;
        }
        const canMove = !equipmentCannotOperate(battlefield, i, 'move');
        if (!canMove && equipmentCannotOperate(battlefield, i, 'fire')) {
            // The team is braking under the driver's control before dismount.
            if (battlefield.equipmentCrews.get(i)?.deckOrder) continue;
            battlefield.vx[i] = battlefield.vy[i] = 0;
            continue;
        }
        if (pioneerSet.size > 0 && pioneerSet.has(i)) continue;
        const rCode = roleArr[i];
        if (rCode === BATTLEFIELD_ROLES.ZOMBIE || rCode === BATTLEFIELD_ROLES.MEDIC || rCode === BATTLEFIELD_ROLES.REPAIR_TECHNICIAN || isSocietyManagedRole(rCode)) continue;

        const mode = battlefield.orderMode[i];
        const ux = battlefield.x[i];
        const uy = battlefield.y[i];
        let hx = (ux * HASH_W) | 0;
        let hy = (uy * HASH_H) | 0;
        if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
        if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;
        const myFIdx = battlefield.factionIdx[i];
        const myWarMask = warMask[myFIdx];

        if (battlefield.unitEra[i] < battlefield._factionEraByIdx[myFIdx] && ((battlefield.stepCount + i) % 40) === 0) {
            battlefield._tryVeteranReequip(i, myFIdx, ux, uy, state);
        }

        const uEra = battlefield.unitEra[i];
        const spec = getEraRoleSpec(rCode, uEra);
        scanRegularUnitHostiles(battlefield, i, rCode, uEra, spec, myFIdx, myWarMask, ux, uy, hx, hy, dt, scan, raster);

        const isIndependentTurretVehicle = Boolean(spec.isVehicle && !spec.isMelee && (
            rCode === BATTLEFIELD_ROLES.TANK
            || rCode === BATTLEFIELD_ROLES.AA_VEHICLE
            || rCode === BATTLEFIELD_ROLES.SAM_VEHICLE
            || (rCode === BATTLEFIELD_ROLES.CHARIOT && uEra >= 2)
        ));
        const meleeInContact = stepRegularUnitAttack(
            battlefield, i, rCode, uEra, spec, myFIdx, ux, uy, dt, mode, state, deferStateWrites, scan, isIndependentTurretVehicle,
        );
        if (!canMove) {
            battlefield.vx[i] = battlefield.vy[i] = 0;
            continue;
        }

        if (((battlefield.stepCount + i) % 5) === 0 && (rCode === BATTLEFIELD_ROLES.CAPTAIN || isCorpsCaptain(battlefield, i))) {
            tryCaptainRallyWhistle(battlefield, i, myFIdx, ux, uy, hx, hy);
        }

        computeRegularUnitDesiredVelocity(
            battlefield, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, scan, meleeInContact, isCellPassable, vel, deferStateWrites,
        );

        integrateRegularUnitMotion(
            battlefield, i, spec, mode, ux, uy, dt, raster, isCellPassable,
            vel.vx, vel.vy, scan.sepX, scan.sepY, vel.holdToFire,
            scan.nearestHostile >= 0 || scan.hasTargetSite, isIndependentTurretVehicle, vel, scan.holdInfantryFacing,
        );
    }
}

export function resolveTerrainCollisions(battlefield, state, raster) {
    if (!raster || !raster.regionGrid) return;
    const RW = raster.width;
    const RH = raster.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const mountainDist = raster.mountainDist || null;
    const seaDist = raster.seaDist || null;
    const hasSea = Boolean(raster.hasSea);
    const invW = 1 / SANDTABLE_WORLD_W;
    const invH = 1 / SANDTABLE_WORLD_H;
    const invRW = 1 / RW;
    const invRH = 1 / RH;
    const MOUNTAIN_CELL_SOLID_R = 0.66;
    const COAST_CELL_SOLID_R = 0.36;
    const aliveIndices = battlefield.aliveIndices;
    const aliveListLen = battlefield.aliveListLen;
    const alive = battlefield.alive;
    const embarked = battlefield.embarkedFerryId;

    for (let ai = 0; ai < aliveListLen; ai += 1) {
        const i = aliveIndices[ai];
        if (!alive[i] || embarked[i] >= 0) continue;
        const transfer = battlefield.passengerTransfersByUnit.get(i);
        if (transfer?.phase === 'enterRamp' || transfer?.phase === 'cross' || transfer?.phase === 'leaveRamp') continue;
        let xi = battlefield.x[i];
        let yi = battlefield.y[i];
        let gx = (xi * RW) | 0;
        let gy = (yi * RH) | 0;
        if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
        if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
        let curIdx = gy * RW + gx;
        if (regionGrid[curIdx] < 0 || mountainMask?.[curIdx]) {
            const clamped = clampToPassablePlanePoint(
                state.campaignMap, xi, yi, 18, { minMountainDist: 2, minSeaDist: 2 },
            );
            xi = clamped[0];
            yi = clamped[1];
            battlefield.x[i] = xi;
            battlefield.y[i] = yi;
            battlefield.vx[i] *= 0.2;
            battlefield.vy[i] *= 0.2;
            battlefield._unitPatrolPath.delete(i);
            gx = Math.max(0, Math.min(RW - 1, (xi * RW) | 0));
            gy = Math.max(0, Math.min(RH - 1, (yi * RH) | 0));
            curIdx = gy * RW + gx;
        }
        const nearMtnOrSea = (!mountainDist || mountainDist[curIdx] <= 2)
            || (hasSea && (!seaDist || seaDist[curIdx] <= 2));
        if (!nearMtnOrSea) continue;

        const rI = ROLE_WORLD_RADIUS_LUT[battlefield.role[i]];
        const uxNow = xi;
        const uyNow = yi;
        for (let dyCell = -1; dyCell <= 1; dyCell += 1) {
            const ny = gy + dyCell;
            if (ny < 0 || ny >= RH) continue;
            const rowOff = ny * RW;
            const cyPlane = (ny + 0.5) * invRH;
            for (let dxCell = -1; dxCell <= 1; dxCell += 1) {
                if (dxCell === 0 && dyCell === 0) continue;
                const nx = gx + dxCell;
                if (nx < 0 || nx >= RW) continue;
                const nIdx = rowOff + nx;
                const isMtn = Boolean(mountainMask?.[nIdx]);
                const isSea = hasSea && regionGrid[nIdx] < 0;
                if (!isMtn && !isSea) continue;

                const cellSolidR = isMtn ? MOUNTAIN_CELL_SOLID_R : COAST_CELL_SOLID_R;
                const minDistW = cellSolidR + rI;
                const cxPlane = (nx + 0.5) * invRW;
                const dxW = (uxNow - cxPlane) * SANDTABLE_WORLD_W;
                if (dxW >= minDistW || dxW <= -minDistW) continue;
                const dyW = (uyNow - cyPlane) * SANDTABLE_WORLD_H;
                if (dyW >= minDistW || dyW <= -minDistW) continue;
                const d2W = dxW * dxW + dyW * dyW;
                if (d2W < minDistW * minDistW && d2W > 1e-8) {
                    const distW = Math.sqrt(d2W);
                    const push = minDistW - distW;
                    const nxPos = xi + (dxW / distW) * push * invW;
                    const nyPos = yi + (dyW / distW) * push * invH;
                    if (nxPos > 0.003 && nxPos < 0.997 && nyPos > 0.003 && nyPos < 0.997) {
                        const gp = ((nyPos * RH) | 0) * RW + ((nxPos * RW) | 0);
                        if (regionGrid[gp] >= 0 && !mountainMask?.[gp]) {
                            xi = nxPos;
                            yi = nyPos;
                            battlefield.x[i] = xi;
                            battlefield.y[i] = yi;
                        }
                    }
                }
            }
        }
    }
}
