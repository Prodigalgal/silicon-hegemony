import { isSharingSupply } from '../logistics/unitSupplySharing.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    isCorpsEligibleRole,
    SOCIETY_TASK_STATES as TASK,
    UNIT_INTENT_KINDS,
    UNIT_ORDER_MODES,
    UNIT_TRAITS,
} from '../battlefieldCatalog.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { getMeleeContactReachPlane, getMeleeWeaponReachPlane, getUnitSeparationRadiusPlane, getBodyRadiusPlane } from '../meleeReach.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { isChargeCycleSpec, isChargeMeleeWeapon, normalizeAngle, resolveMeleeVisualProfile } from './battlefieldMeleeCombat.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { lineCrossesMountain } from '../continuousPathfinding.js';
import { damageWorldSite } from '../../sovereignty/worldSites.js';
import { emitSiteCollapse, getSiteImpactMaterial } from '../projectiles/projectileContact.js';
import { canUseFieldCover, getUnitFieldCoverProtection, getUnitPeekCoverSlot } from '../../../ai/tactics/fieldCoverAi.js';
import { canFireFromFieldCover, finishFieldCoverShot } from '../fieldCoverFireControl.js';
import { findPriorityAirTargetInRange, getAntiAirMaxRange } from '../aviation/antiAirTargeting.js';
import { equipmentCannotOperate } from './equipmentCrew.js';
import { movementSpeedMetres } from '../unitLocomotion.js';
import { getUnitExertionDelta, getUnitPerformance } from '../unitPerformance.js';
import { actionInterrupted, recordRangedChance, stepComposure } from '../unitComposure.js';
import { aimAtAirTarget, aimIndirectWeapon, recordLaunchElevation } from './unitAimPose.js';
import { ARM_INJURY_MASK, getMedicalWound, medicalSmokeBlocksAim } from './medicalWounds.js';
import { resolveInfantryStance } from './infantryStance.js';
import { turnInfantryTowardAttack } from './infantryAttackFacing.js';
import { isCorpsCaptain } from './corpsLeadership.js';

const _aaAirTargetScratch = { airType: 0, id: -1, x: 0, y: 0, z: 0, dist: 0 };

export function stepUnitBlackboardDecay(battlefield, dt) {
    const aliveIndices = battlefield.aliveIndices;
    const aliveListLen = battlefield.aliveListLen;
    const alive = battlefield.alive;
    const suppression = battlefield.suppression;
    const attackAnimPhase = battlefield.attackAnimPhase;
    const attackAnimKind = battlefield.attackAnimKind;
    const intentTimer = battlefield.intentTimer;
    const intentKind = battlefield.intentKind;
    const lastThreatAge = battlefield.lastThreatAge;
    const role = battlefield.role;
    const captainWhistleAge = battlefield.captainWhistleAge;
    const vx = battlefield.vx;
    const vy = battlefield.vy;
    const fatigue = battlefield.fatigue;
    const supDec = dt * 0.22;
    const animDec = dt * 2.8;

    for (let ai = 0; ai < aliveListLen; ai += 1) {
        const idx = aliveIndices[ai];
        if (!alive[idx]) continue;
        const roleCode = role[idx];
        const era = battlefield.unitEra[idx];
        const condition = getUnitPerformance(roleCode);
        stepComposure(battlefield, idx, dt, condition.composure);
        if (battlefield.aimElevation[idx] !== 0) {
            battlefield.aimElevation[idx] *= 1 - Math.min(1, dt * (attackAnimPhase[idx] > 0 ? 0.6 : 4));
            if (Math.abs(battlefield.aimElevation[idx]) < 0.001) battlefield.aimElevation[idx] = 0;
        }
        if (suppression[idx] > 0) {
            const ns = suppression[idx] - supDec * condition.composure;
            suppression[idx] = ns > 0 ? ns : 0;
        }
        if (attackAnimPhase[idx] > 0) {
            const na = attackAnimPhase[idx] - animDec;
            if (na <= 0) {
                attackAnimPhase[idx] = 0;
                attackAnimKind[idx] = ATTACK_ANIM_KINDS.NONE;
            } else {
                attackAnimPhase[idx] = na;
            }
        }
        if (intentTimer[idx] > 0) {
            const ni = intentTimer[idx] - dt;
            if (ni <= 0) {
                intentTimer[idx] = 0;
                intentKind[idx] = UNIT_INTENT_KINDS.NONE;
            } else {
                intentTimer[idx] = ni;
            }
        }
        if (lastThreatAge[idx] < 60) {
            lastThreatAge[idx] += dt;
        }
        if (captainWhistleAge[idx] < 30 && (roleCode === BATTLEFIELD_ROLES.CAPTAIN || isCorpsCaptain(battlefield, idx))) {
            captainWhistleAge[idx] += dt;
        }
        const mounted = era <= 1 && (roleCode === BATTLEFIELD_ROLES.TANK || roleCode === BATTLEFIELD_ROLES.CHARIOT);
        if ((!condition.endurance && !mounted) || battlefield.embarkedFerryId[idx] >= 0) continue;
        const task = battlefield.taskState[idx];
        const physicalWork = task === TASK.WORKER_BUILD_OR_REPAIR || task === TASK.CIV_FARMING || task === TASK.CIV_RECLAIM_FARM
            || task === TASK.WORKER_HANDLING_CARGO || task === TASK.CIV_UNLOAD_HARVEST || task === TASK.CIV_LIFT_HARVEST;
        const medic = roleCode === BATTLEFIELD_ROLES.MEDIC && battlefield.medicalResponders?.get(idx);
        const carry = medic && (medic.job ?? battlefield.medicalResponders.get(medic.assist)?.job);
        const loaded = battlefield.carryKind[idx] !== CARRY_KINDS.NONE || (carry?.method && carry.phase !== 'assemble');
        const delta = getUnitExertionDelta(condition, physicalWork, loaded,
            movementSpeedMetres(vx[idx], vy[idx]), dt, mounted);
        fatigue[idx] = Math.max(0, Math.min(1, fatigue[idx] + delta));
    }
}

export function scanRegularUnitHostiles(battlefield, i, rCode, uEra, spec, myFIdx, myWarMask, ux, uy, hx, hy, dt, out, raster = null) {
    const cellHead = battlefield.cellHead;
    const nextUnit = battlefield.nextUnit;
    const unitRowLo = battlefield._unitRowMaskLo;
    const unitRowHi = battlefield._unitRowMaskHi;
    const rowFMask = battlefield._rowFactionMask;
    const cellFMask = battlefield._cellFactionMask;
    const alive = battlefield.alive;
    const embarked = battlefield.embarkedFerryId;
    const uxArr = battlefield.x;
    const uyArr = battlefield.y;
    const roleArr = battlefield.role;
    const fIdxArr = battlefield.factionIdx;
    // 分离半径按模型身体尺寸推导（不再使用旧数据表半径形成的隐形气泡），
    // 近战单位才能被推到"枪尖刚好抵到"的距离，而不是隔空互砍。
    const mySepRad = getUnitSeparationRadiusPlane(rCode, uEra);
    const eraArr = battlefield.unitEra;

    let sepX = 0;
    let sepY = 0;
    const indirect = spec.indirectFire || rCode === BATTLEFIELD_ROLES.ARTILLERY;
    const effRange = spec.isMelee
        ? spec.aggroRange
        : (indirect && uEra >= 2 ? Math.max(spec.range, 0.068) : spec.range);
    const scanSpan = myWarMask === 0 ? 1 : (
        indirect
            ? 4
            : ((spec.isMelee && rCode === BATTLEFIELD_ROLES.TANK)
                || rCode === BATTLEFIELD_ROLES.ARCHER
                || rCode === BATTLEFIELD_ROLES.AA_VEHICLE
                || rCode === BATTLEFIELD_ROLES.SAM_VEHICLE
                ? 3
                : 2)
    );
    const preferArmor = rCode === BATTLEFIELD_ROLES.MG_TROOPER
        || rCode === BATTLEFIELD_ROLES.TANK
        || rCode === BATTLEFIELD_ROLES.ROCKET_TROOPER
        || rCode === BATTLEFIELD_ROLES.SAM_VEHICLE || rCode === BATTLEFIELD_ROLES.ANTI_TANK_GUN;
    const effRange2 = effRange * effRange;
    let nearestHostile = -1;
    let nearestHostileScore = effRange2;
    let nearestHostileD2 = effRange2;

    // 仅当单位临近山脉且非曲射火炮时启用实心山脊遮挡判定（平原开阔地 O(1) 短路零开销！）
    let checkMtnLos = false;
    if (raster?.mountainMask && !indirect) {
        const mDist = raster.mountainDist;
        if (!mDist) {
            checkMtnLos = true;
        } else {
            const ugx = Math.min(raster.width - 1, Math.max(0, (ux * raster.width) | 0));
            const ugy = Math.min(raster.height - 1, Math.max(0, (uy * raster.height) | 0));
            checkMtnLos = mDist[ugy * raster.width + ugx] <= 20;
        }
    }

    // O(1) 锁敌快路径：复用上步锁定敌军，在射程内且非重扫帧时仅需扫描近身分离格！
    const lockedIdx = battlefield._lockedHostileIdx ? battlefield._lockedHostileIdx[i] : -1;
    if (
        myWarMask !== 0
        && lockedIdx >= 0
        && lockedIdx < battlefield.capacity
        && alive[lockedIdx]
        && (!embarked || embarked[lockedIdx] < 0)
        && (myWarMask & (1 << fIdxArr[lockedIdx])) !== 0
    ) {
        const ldx = ux - uxArr[lockedIdx];
        const ldy = uy - uyArr[lockedIdx];
        const ld2 = ldx * ldx + ldy * ldy;
        if (ld2 < effRange2 && (!checkMtnLos || !lineCrossesMountain(raster, ux, uy, uxArr[lockedIdx], uyArr[lockedIdx]))) {
            nearestHostile = lockedIdx;
            nearestHostileD2 = ld2;
            nearestHostileScore = ld2 * 0.92;
        }
    }

    // 精确子格分离范围（军团长保留 3×3 士气光环半径，其余单位按子格偏移剪枝从 9 格降至 ~1.6 格！）
    let sepX0;
    let sepX1;
    let sepY0;
    let sepY1;
    const commanding = rCode === BATTLEFIELD_ROLES.CAPTAIN || isCorpsCaptain(battlefield, i);
    if (commanding) {
        sepX0 = hx > 0 ? hx - 1 : 0;
        sepX1 = hx + 1 < HASH_W ? hx + 1 : HASH_W - 1;
        sepY0 = hy > 0 ? hy - 1 : 0;
        sepY1 = hy + 1 < HASH_H ? hy + 1 : HASH_H - 1;
    } else {
        const fx = ux * HASH_W - hx;
        const fy = uy * HASH_H - hy;
        sepX0 = (fx < 0.24 && hx > 0) ? hx - 1 : hx;
        sepX1 = (fx > 0.76 && hx + 1 < HASH_W) ? hx + 1 : hx;
        sepY0 = (fy < 0.24 && hy > 0) ? hy - 1 : hy;
        sepY1 = (fy > 0.76 && hy + 1 < HASH_H) ? hy + 1 : hy;
    }

    const doWideHostileScan = myWarMask !== 0 && (nearestHostile < 0 || ((battlefield.stepCount + i) & 3) === 0);
    let sx0;
    let sx1;
    let sy0;
    let sy1;
    if (!doWideHostileScan) {
        sx0 = sepX0;
        sx1 = sepX1;
        sy0 = sepY0;
        sy1 = sepY1;
    } else {
        sx0 = hx - scanSpan < 0 ? 0 : hx - scanSpan;
        sx1 = hx + scanSpan >= HASH_W ? HASH_W - 1 : hx + scanSpan;
        sy0 = hy - scanSpan < 0 ? 0 : hy - scanSpan;
        sy1 = hy + scanSpan >= HASH_H ? HASH_H - 1 : hy + scanSpan;
    }
    const uLoMaskConst = sx0 < 30 ? (((1 << ((sx1 < 29 ? sx1 : 29) - sx0 + 1)) - 1) << sx0) : 0;
    const uHiStart = sx0 > 30 ? sx0 - 30 : 0;
    const uHiMaskConst = sx1 >= 30 ? (((1 << (sx1 - 30 - uHiStart + 1)) - 1) << uHiStart) : 0;
    const maxCellChecks = !doWideHostileScan ? 12 : 26;

    for (let ny = sy0; ny <= sy1; ny += 1) {
        const nearY = ny >= sepY0 && ny <= sepY1;
        const rowHasHostile = myWarMask !== 0 && (!rowFMask || (rowFMask[ny] & myWarMask) !== 0);
        if (!nearY && !rowHasHostile) continue;
        const mLo = uLoMaskConst ? (unitRowLo[ny] & uLoMaskConst) : 0;
        const mHi = uHiMaskConst ? (unitRowHi[ny] & uHiMaskConst) : 0;
        if ((mLo | mHi) === 0) continue;
        const rowOff = ny * HASH_W;
        for (let half = 0; half < 2; half += 1) {
            let bits = half === 0 ? mLo : mHi;
            const colBase = half === 0 ? 0 : 30;
            while (bits !== 0) {
                const lsb = bits & -bits;
                const nx = colBase + (31 - Math.clz32(lsb));
                bits ^= lsb;
                const isNearCell = nearY && nx >= sepX0 && nx <= sepX1;
                const cellIdx = rowOff + nx;
                const cellHasHostile = rowHasHostile && (!cellFMask || (cellFMask[cellIdx] & myWarMask) !== 0);
                if (!isNearCell && !cellHasHostile) continue;
                let other = cellHead[cellIdx];
                let cellChecks = 0;
                while (other >= 0 && cellChecks < maxCellChecks) {
                    cellChecks += 1;
                    if (other !== i && alive[other]) {
                        const dx = ux - uxArr[other];
                        const dy = uy - uyArr[other];
                        const d2 = dx * dx + dy * dy;
                        if (isNearCell) {
                            const minSep = mySepRad + getUnitSeparationRadiusPlane(roleArr[other], eraArr[other]);
                            if (d2 > 1e-10 && d2 < minSep * minSep) {
                                const d = Math.sqrt(d2);
                                const push = (minSep - d) / minSep;
                                sepX += (dx / d) * push * 0.011;
                                sepY += (dy / d) * push * 0.011;
                            }
                            if (commanding && fIdxArr[other] === myFIdx && d2 < 0.000676) {
                                const nm = battlefield.morale[other] + dt * 0.085;
                                battlefield.morale[other] = nm < 1.0 ? nm : 1.0;
                            }
                        }
                        if (cellHasHostile && d2 < effRange2) {
                            const oFIdx = fIdxArr[other];
                            if ((myWarMask & (1 << oFIdx)) !== 0) {
                                const oRole = roleArr[other];
                                const isEnemyArmor = oRole === BATTLEFIELD_ROLES.TANK
                                    || oRole === BATTLEFIELD_ROLES.CHARIOT
                                    || oRole === BATTLEFIELD_ROLES.ARTILLERY
                                    || oRole === BATTLEFIELD_ROLES.AA_VEHICLE
                                    || oRole === BATTLEFIELD_ROLES.SAM_VEHICLE;
                                const isNonComb = oRole === BATTLEFIELD_ROLES.WORKER || oRole === BATTLEFIELD_ROLES.CIVILIAN;
                                let weight = 1.0;
                                if (oRole === BATTLEFIELD_ROLES.ZOMBIE) {
                                    weight = 0.50;
                                } else if (isNonComb) {
                                    weight = 1.95;
                                } else if (rCode === BATTLEFIELD_ROLES.ROCKET_TROOPER) {
                                    if (isEnemyArmor) weight = 0.38;
                                    else if (oRole === BATTLEFIELD_ROLES.CAPTAIN) weight = 0.78;
                                } else if (rCode === BATTLEFIELD_ROLES.ARCHER) {
                                    if (oRole === BATTLEFIELD_ROLES.CAPTAIN) weight = 0.50;
                                    else if (oRole === BATTLEFIELD_ROLES.ROCKET_TROOPER || oRole === BATTLEFIELD_ROLES.ARCHER) weight = 0.68;
                                    else if (isEnemyArmor) weight = 1.35;
                                } else if (rCode === BATTLEFIELD_ROLES.CHARIOT) {
                                    if (oRole === BATTLEFIELD_ROLES.ARTILLERY || oRole === BATTLEFIELD_ROLES.ARCHER) weight = 0.56;
                                    else if (!isEnemyArmor) weight = 0.76;
                                } else if (rCode === BATTLEFIELD_ROLES.ARTILLERY) {
                                    if (oRole === BATTLEFIELD_ROLES.ARTILLERY) weight = 0.46;
                                    else if (oRole === BATTLEFIELD_ROLES.CAPTAIN) weight = 0.55;
                                    else if (oRole === BATTLEFIELD_ROLES.TANK || oRole === BATTLEFIELD_ROLES.CHARIOT) weight = 0.62;
                                } else if (preferArmor) {
                                    if (isEnemyArmor) weight = 0.55;
                                    else if (oRole === BATTLEFIELD_ROLES.CAPTAIN) weight = 0.68;
                                } else if (oRole === BATTLEFIELD_ROLES.CAPTAIN) {
                                    weight = 0.72;
                                }
                                if (!isNonComb && battlefield.maxHp[other] > 0 && battlefield.hp[other] < battlefield.maxHp[other] * 0.40) {
                                    weight *= 0.62;
                                }
                                const score = d2 * weight;
                                if (score < nearestHostileScore) {
                                    if (!checkMtnLos || !lineCrossesMountain(raster, ux, uy, uxArr[other], uyArr[other])) {
                                        nearestHostileScore = score;
                                        nearestHostileD2 = d2;
                                        nearestHostile = other;
                                    }
                                }
                            }
                        }
                    }
                    other = nextUnit[other];
                }
            }
        }
    }

    // 近邻敌方建筑锁敌（O(1) 缓存复核 + 错峰宽域强攻扫描）
    let targetSiteX = 0;
    let targetSiteY = 0;
    let targetSiteIdx = -1;
    let targetSiteEdgeDist = Infinity;
    let hasTargetSite = false;
    let assaultSiteIdx = -1;
    let assaultSiteX = 0;
    let assaultSiteY = 0;
    let assaultSiteEdgeDist = Infinity;
    const isCombatSiegeUnit = isCorpsEligibleRole(rCode) || rCode === BATTLEFIELD_ROLES.MILITIA;
    if (myWarMask !== 0 && battlefield._siteCount > 0 && isCombatSiegeUnit) {
        const siteCellHead = battlefield._siteCellHead;
        const siteNext = battlefield._siteNext;
        const siteRowLo = battlefield._siteRowMaskLo;
        const siteRowHi = battlefield._siteRowMaskHi;
        const siteRowFMask = battlefield._siteRowFactionMask;
        const siteCellFMask = battlefield._siteCellFactionMask;
        const siteX = battlefield._siteX;
        const siteY = battlefield._siteY;
        const siteOwnerFIdx = battlefield._siteOwnerFIdx;
        const siteTargetable = battlefield._siteTargetable;
        const sitePriorityWeight = battlefield._sitePriorityWeight;
        const fireEdgeLimit = spec.isMelee ? Math.max(effRange + 0.018, 0.028) : (effRange + 0.016);
        const assaultDetectLimit = rCode === BATTLEFIELD_ROLES.ARTILLERY ? 0.115 : 0.076;
        const nearestHostileDist = nearestHostile >= 0 ? Math.sqrt(nearestHostileD2) : Infinity;

        const cachedSIdx = battlefield._lockedSiteIdx[i];
        const siteFootprints = battlefield._siteFootprints;
        if (
            cachedSIdx >= 0
            && cachedSIdx < battlefield._siteCount
            && siteTargetable[cachedSIdx]
            && siteOwnerFIdx[cachedSIdx] >= 0
            && (myWarMask & (1 << siteOwnerFIdx[cachedSIdx])) !== 0
        ) {
            const cachedFp = siteFootprints?.[cachedSIdx];
            const cSdx = siteX[cachedSIdx] - ux;
            const cSdy = siteY[cachedSIdx] - uy;
            const cRawD = Math.hypot(cSdx, cSdy);
            const cWpp = cRawD > 1e-6
                ? (Math.hypot(cSdx * SANDTABLE_WORLD_W, cSdy * SANDTABLE_WORLD_H) / cRawD)
                : SANDTABLE_WORLD_W;
            const edgeDist = cachedFp
                ? (siteFootprintDistance(cachedFp, ux, uy) / cWpp)
                : Math.max(0, cRawD - Math.max(0.003, (battlefield._siteSolidR[cachedSIdx] || 0.25) / SANDTABLE_WORLD_W));
            if (edgeDist <= assaultDetectLimit && (!checkMtnLos || !lineCrossesMountain(raster, ux, uy, siteX[cachedSIdx], siteY[cachedSIdx]))) {
                assaultSiteIdx = cachedSIdx;
                assaultSiteX = siteX[cachedSIdx];
                assaultSiteY = siteY[cachedSIdx];
                assaultSiteEdgeDist = edgeDist;
                if (edgeDist <= fireEdgeLimit) {
                    targetSiteIdx = cachedSIdx;
                    targetSiteX = siteX[cachedSIdx];
                    targetSiteY = siteY[cachedSIdx];
                    targetSiteEdgeDist = edgeDist;
                    hasTargetSite = true;
                }
            } else {
                battlefield._lockedSiteIdx[i] = -1;
            }
        } else {
            battlefield._lockedSiteIdx[i] = -1;
        }

        const doWideSiteScan = ((battlefield.stepCount + i) & 3) === 0;
        const doScan = (nearestHostile < 0 || nearestHostileDist > 0.020) && (doWideSiteScan || !hasTargetSite);
        if (doScan && (doWideSiteScan || assaultSiteIdx < 0)) {
            let bestFireScore = hasTargetSite ? (targetSiteEdgeDist + 0.002) * (sitePriorityWeight[targetSiteIdx] || 1.0) : Infinity;
            let bestAssaultScore = assaultSiteIdx >= 0 ? (assaultSiteEdgeDist + 0.003) * (sitePriorityWeight[assaultSiteIdx] || 1.0) : Infinity;
            const siteSpan = doWideSiteScan
                ? (rCode === BATTLEFIELD_ROLES.ARTILLERY ? 5 : 4)
                : (rCode === BATTLEFIELD_ROLES.ARTILLERY ? 3 : 2);
            const bX0 = hx - siteSpan < 0 ? 0 : hx - siteSpan;
            const bX1 = hx + siteSpan >= HASH_W ? HASH_W - 1 : hx + siteSpan;
            const bLoMask = bX0 < 30 ? (((1 << ((bX1 < 29 ? bX1 : 29) - bX0 + 1)) - 1) << bX0) : 0;
            const bHiStart = bX0 > 30 ? bX0 - 30 : 0;
            const bHiMask = bX1 >= 30 ? (((1 << (bX1 - 30 - bHiStart + 1)) - 1) << bHiStart) : 0;
            const bY0 = hy - siteSpan < 0 ? 0 : hy - siteSpan;
            const bY1 = hy + siteSpan >= HASH_H ? HASH_H - 1 : hy + siteSpan;
            const maxDetectBoundSq = (assaultDetectLimit + 0.028) * (assaultDetectLimit + 0.028);
            for (let ny = bY0; ny <= bY1; ny += 1) {
                if (siteRowFMask && (siteRowFMask[ny] & myWarMask) === 0) continue;
                const mLo = bLoMask ? (siteRowLo[ny] & bLoMask) : 0;
                const mHi = bHiMask ? (siteRowHi[ny] & bHiMask) : 0;
                if ((mLo | mHi) === 0) continue;
                const rowOff = ny * HASH_W;
                for (let half = 0; half < 2; half += 1) {
                    let bits = half === 0 ? mLo : mHi;
                    const colBase = half === 0 ? 0 : 30;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = colBase + (31 - Math.clz32(lsb));
                        bits ^= lsb;
                        const sCellIdx = rowOff + nx;
                        if (siteCellFMask && (siteCellFMask[sCellIdx] & myWarMask) === 0) continue;
                        let sIdx = siteCellHead[sCellIdx];
                        while (sIdx >= 0) {
                            if (siteTargetable[sIdx]) {
                                const oFIdx = siteOwnerFIdx[sIdx];
                                if (oFIdx >= 0 && (myWarMask & (1 << oFIdx)) !== 0) {
                                    const sdx = siteX[sIdx] - ux;
                                    const sdy = siteY[sIdx] - uy;
                                    const rawD2 = sdx * sdx + sdy * sdy;
                                    if (rawD2 <= maxDetectBoundSq) {
                                        const fp = siteFootprints?.[sIdx];
                                        const rawDist = Math.sqrt(rawD2);
                                        const wpp = rawDist > 1e-6
                                            ? (Math.hypot(sdx * SANDTABLE_WORLD_W, sdy * SANDTABLE_WORLD_H) / rawDist)
                                            : SANDTABLE_WORLD_W;
                                        let edgeDist;
                                        if (fp) {
                                            edgeDist = siteFootprintDistance(fp, ux, uy) / wpp;
                                        } else {
                                            const siteSolidPlane = Math.max(0.003, (battlefield._siteSolidR[sIdx] || 0.25) / SANDTABLE_WORLD_W);
                                            edgeDist = rawDist > siteSolidPlane ? rawDist - siteSolidPlane : 0;
                                        }
                                        const prioW = sitePriorityWeight[sIdx] || 1.0;
                                        const siteBlockedByMtn = checkMtnLos && (edgeDist <= assaultDetectLimit) && lineCrossesMountain(raster, ux, uy, siteX[sIdx], siteY[sIdx]);
                                        if (!siteBlockedByMtn && edgeDist <= fireEdgeLimit) {
                                            const score = (edgeDist + 0.002) * prioW;
                                            if (score < bestFireScore) {
                                                bestFireScore = score;
                                                targetSiteX = siteX[sIdx];
                                                targetSiteY = siteY[sIdx];
                                                targetSiteIdx = sIdx;
                                                targetSiteEdgeDist = edgeDist;
                                                hasTargetSite = true;
                                            }
                                        }
                                        if (!siteBlockedByMtn && edgeDist <= assaultDetectLimit) {
                                            const score = (edgeDist + 0.003) * prioW;
                                            if (score < bestAssaultScore) {
                                                bestAssaultScore = score;
                                                assaultSiteX = siteX[sIdx];
                                                assaultSiteY = siteY[sIdx];
                                                assaultSiteIdx = sIdx;
                                                assaultSiteEdgeDist = edgeDist;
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
            battlefield._lockedSiteIdx[i] = targetSiteIdx >= 0 ? targetSiteIdx : assaultSiteIdx;
        }

        // 若近在咫尺存在高价值武装阵地（防空阵地/导弹井）且最近敌兵偏远，允许优先摧毁防空/导弹阵地；普通建筑沿用原有距兵容限避免分散野战注意力
        const targetIsArmedBattery = targetSiteIdx >= 0 && (sitePriorityWeight[targetSiteIdx] || 1.0) <= 0.52;
        if (
            hasTargetSite
            && nearestHostile >= 0
            && targetSiteEdgeDist <= (targetIsArmedBattery ? 0.022 : 0.018)
            && nearestHostileDist > (targetIsArmedBattery ? 0.014 : 0.024)
        ) {
            nearestHostile = -1;
        }
    }

    if (battlefield._lockedHostileIdx) {
        battlefield._lockedHostileIdx[i] = nearestHostile;
    }
    out.sepX = sepX;
    out.sepY = sepY;
    out.nearestHostile = nearestHostile;
    out.nearestHostileD2 = nearestHostileD2;
    out.targetSiteX = targetSiteX;
    out.targetSiteY = targetSiteY;
    out.targetSiteIdx = targetSiteIdx;
    out.targetSiteEdgeDist = targetSiteEdgeDist;
    out.hasTargetSite = hasTargetSite;
    out.assaultSiteIdx = assaultSiteIdx;
    out.assaultSiteX = assaultSiteX;
    out.assaultSiteY = assaultSiteY;
    out.assaultSiteEdgeDist = assaultSiteEdgeDist;
    out.effRange = effRange;
}

export function stepRegularUnitAttack(battlefield, i, rCode, uEra, spec, myFIdx, ux, uy, dt, mode, state, deferStateWrites, scan, isIndependentTurretVehicle) {
    scan.holdInfantryFacing = false;
    if (equipmentCannotOperate(battlefield, i, 'fire')) return false;
    if (battlefield.fireRecoil[i] > 0) {
        const nr = battlefield.fireRecoil[i] - dt * 5.2;
        battlefield.fireRecoil[i] = nr > 0 ? nr : 0;
    }
    if (battlefield.attackCooldown[i] > 0) {
        battlefield.attackCooldown[i] -= dt;
    }
    const nearestHostile = scan.nearestHostile;
    const hasTargetSite = scan.hasTargetSite;
    const hasTarget = nearestHostile >= 0 || hasTargetSite;
    const tgtX = nearestHostile >= 0 ? battlefield.x[nearestHostile] : scan.targetSiteX;
    const tgtY = nearestHostile >= 0 ? battlefield.y[nearestHostile] : scan.targetSiteY;
    // 步兵作战姿态：行军站立，交火停步时蹲姿/卧倒，命中与受弹面随姿态变化。
    battlefield.stance[i] = resolveInfantryStance(battlefield, i, spec, {
        nearestHostile,
        speedNow: movementSpeedMetres(battlefield.vx[i], battlefield.vy[i]),
        hasHostileInRange: hasTarget,
        mode,
    });
    // 古典战车：冷却就绪且进入近距窗口时转为冲锋撞击（突进阶段与蓄势阶段都不再放箭，冷却与弹药留给撞击/游射切换）。
    const chargeCycle = isChargeCycleSpec(spec);
    const chariotChargeTrigger = Math.max(0.009, spec.range * 0.8);
    const chariotChargeLane = chargeCycle && !spec.isMelee && nearestHostile >= 0
        && (battlefield.chargePhase[i] === 1
            || (battlefield.chargeTimer[i] >= 0
                && scan.nearestHostileD2 <= chariotChargeTrigger * chariotChargeTrigger));
    const chariotImpactReach = chargeCycle && !spec.isMelee && nearestHostile >= 0
        ? getMeleeContactReachPlane(
            battlefield.role[i],
            battlefield.unitEra[i],
            spec,
            battlefield.role[nearestHostile],
            battlefield.unitEra[nearestHostile],
        )
        : 0;
    const chariotImpactContact = chariotImpactReach > 0
        && scan.nearestHostileD2 <= chariotImpactReach * chariotImpactReach;
    // 古典远程兵（弓箭/标枪/弩/战车）抛射物打空后改用随身白刃/车撞，直到补给车补满弹药再恢复射击。
    const meleeFallback = !spec.isMelee && Boolean(spec.meleeWeaponKind)
        && battlefield.maxAmmo[i] > 0 && battlefield.ammo[i] <= 0;
    // 战车起势冲锋时立即收弓：把游射残余装填让位给贴身撞击，撞击后再进入突进与冷却。
    if (chargeCycle && !spec.isMelee && battlefield.chargePhase[i] === 0
        && battlefield.chargeTimer[i] >= 0 && battlefield.attackCooldown[i] > 0
        && nearestHostile >= 0 && scan.nearestHostileD2 <= chariotChargeTrigger * chariotChargeTrigger) {
        battlefield.attackCooldown[i] = 0;
    }
    const peekSlot = canUseFieldCover(spec, rCode, mode) ? getUnitPeekCoverSlot(battlefield, i) : null;
    const firingRaster = peekSlot && !peekSlot.layout.profile.canPeekOver ? getBaseMapRaster(state?.campaignMap) : null;
    const mayFire = canFireFromFieldCover(battlefield, i, peekSlot, hasTarget, tgtX, tgtY, firingRaster)
        && ((getMedicalWound(battlefield, i)?.missingLimbs ?? 0) & ARM_INJURY_MASK) !== ARM_INJURY_MASK
        && (spec.isMelee || spec.indirectFire || !medicalSmokeBlocksAim(battlefield, battlefield.x[i], battlefield.y[i], tgtX, tgtY))
        && !chariotChargeLane;
    if (!hasTarget || mode === UNIT_ORDER_MODES.ROUTING || isSharingSupply(battlefield, i)) {
        battlefield.burstShotsLeft[i] = 0;
        battlefield.burstTimer[i] = 0;
        return false;
    }
    // 长点射过程中目标丢失 / 断弹 / 失去射界：立即收枪结束本轮点射。
    if (battlefield.burstShotsLeft[i] > 0 && (!mayFire || battlefield.ammo[i] <= 0)) {
        battlefield.burstShotsLeft[i] = 0;
        battlefield.burstTimer[i] = 0;
    }

    // 防空机枪车 / 防空导弹车严格对空优先：对空射程内若存在敌方空中目标（无人机/空运机/来袭导弹），
    // 炮塔优先转向空情并保留冷却与弹药供 stepAirSortiesAndAntiAir 本拍截击，绝不因打地面目标耽误防空！
    if (rCode === BATTLEFIELD_ROLES.AA_VEHICLE || rCode === BATTLEFIELD_ROLES.SAM_VEHICLE) {
        const myWarBits = battlefield.warMask ? battlefield.warMask[myFIdx] : 0;
        const priorityAir = findPriorityAirTargetInRange(
            battlefield,
            ux,
            uy,
            myWarBits,
            getAntiAirMaxRange(rCode, uEra),
            _aaAirTargetScratch,
        );
        if (priorityAir) {
            aimAtAirTarget(battlefield, i, priorityAir, dt);
            const airYaw = Math.atan2(priorityAir.x - ux, priorityAir.y - uy);
            battlefield.turretYaw[i] = normalizeAngle(
                battlefield.turretYaw[i] + normalizeAngle(airYaw - battlefield.turretYaw[i]) * Math.min(1, dt * 12.0),
            );
            return false;
        }
    }

    const cId = battlefield.corpsId[i];
    if (cId >= 0) {
        const corps = battlefield.corpsById.get(cId);
        if (corps) corps.inCombat = true;
    }

    const aimYaw = spec.isMounted || !spec.isVehicle
        ? Math.atan2((tgtX - ux) * SANDTABLE_WORLD_W, (tgtY - uy) * SANDTABLE_WORLD_H)
        : Math.atan2(tgtX - ux, tgtY - uy);
    if (spec.isVehicle) aimIndirectWeapon(battlefield, i, tgtX, tgtY, spec.weaponKind, dt);
    const isCavalryWheelingOut = chargeCycle && battlefield.chargePhase[i] === 1;
    let facingReady = true;
    if (isIndependentTurretVehicle) {
        battlefield.turretYaw[i] = normalizeAngle(battlefield.turretYaw[i] + normalizeAngle(aimYaw - battlefield.turretYaw[i]) * Math.min(1, dt * 10.5));
        const v2Now = battlefield.vx[i] * battlefield.vx[i] + battlefield.vy[i] * battlefield.vy[i];
        if (v2Now < 0.000018) {
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + normalizeAngle(aimYaw - battlefield.yaw[i]) * Math.min(1, dt * 3.8));
        }
    } else if (!spec.isMounted) {
        if (spec.isVehicle) {
            // 无独立炮塔的牵引/固定载具：车身随瞄准一同转向（反炮兵、对地压制仍按目标校炮）。
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + normalizeAngle(aimYaw - battlefield.yaw[i]) * Math.min(1, dt * 14));
            battlefield.turretYaw[i] = battlefield.yaw[i];
        } else {
            scan.holdInfantryFacing = spec.isMelee || meleeFallback || battlefield.ammo[i] > 0;
            if (scan.holdInfantryFacing) facingReady = turnInfantryTowardAttack(battlefield, i, aimYaw, dt);
        }
    } else {
        battlefield.turretYaw[i] = aimYaw;
    }

    let meleeInContact = false;
    if (spec.isMelee || meleeFallback || (chariotImpactContact && battlefield.chargeTimer[i] >= 0)) {
        if (isCavalryWheelingOut) {
            // 骑兵/战车正在撞击后的前向突进阶段，本拍不原地停步互砍
            return false;
        }
        if (nearestHostile >= 0) {
            const meleeReach = getMeleeContactReachPlane(
                battlefield.role[i],
                battlefield.unitEra[i],
                spec,
                battlefield.role[nearestHostile],
                battlefield.unitEra[nearestHostile],
            );
            if (scan.nearestHostileD2 <= meleeReach * meleeReach) {
                meleeInContact = true;
                if (facingReady && battlefield.attackCooldown[i] <= 0) {
                    const rasterNow = state?.campaignMap ? getBaseMapRaster(state.campaignMap) : null;
                    battlefield._resolveMeleeStrikeUnit(i, nearestHostile, spec, {
                        isCellPassable: rasterNow ? battlefield._getPassableFn(rasterNow) : null,
                    });
                }
            }
        } else if (hasTargetSite && scan.targetSiteIdx >= 0) {
            const siteFp = battlefield._siteFootprints?.[scan.targetSiteIdx];
            // 攻城同样以武器长度判定：人贴到墙边、枪尖/刃口抵住建筑才结算，杜绝隔空拆楼。
            const meleeSiteReachWorld = (
                getBodyRadiusPlane(battlefield.role[i], battlefield.unitEra[i])
                + getMeleeWeaponReachPlane(spec)
            ) * SANDTABLE_WORLD_W + metresToWorld(0.12);
            const inSiteMeleeReach = siteFp
                ? siteFootprintDistance(siteFp, ux, uy) <= meleeSiteReachWorld
                : Math.hypot(tgtX - ux, tgtY - uy) <= Math.max(0.003, (battlefield._siteSolidR[scan.targetSiteIdx] || 0.25) / SANDTABLE_WORLD_W) + 0.0095;
            if (inSiteMeleeReach) {
                meleeInContact = true;
                if (facingReady && battlefield.attackCooldown[i] <= 0) {
                    const visual = resolveMeleeVisualProfile(spec);
                    battlefield.attackCooldown[i] = spec.fireIntervalSec;
                    battlefield.fireRecoil[i] = 1.0;
                    battlefield.attackAnimKind[i] = visual.animKind;
                    battlefield.attackAnimPhase[i] = 1.0;
                    const siegeMult = Math.max(spec.siegeBonus || 1.0, isChargeMeleeWeapon(spec) ? 1.80 : 1.65);
                    const dmg = Math.max(10, Math.round(spec.damage * (spec.meleeDamageMult ?? 1) * siegeMult));
                    const sId = battlefield._siteIds[scan.targetSiteIdx];
                    const attackerFid = battlefield.factionIds[myFIdx];
                    if (deferStateWrites && Array.isArray(battlefield.pendingSocietyMutations)) {
                        battlefield.pendingSocietyMutations.push({
                            type: 'damage_site',
                            siteId: sId,
                            damage: dmg,
                            attackerFactionId: attackerFid,
                        });
                    } else {
                        const material = getSiteImpactMaterial(state.worldSites?.byId?.[sId], state);
                        const dRes = damageWorldSite(state, sId, dmg, { attackerFactionId: attackerFid });
                        if (dRes?.destroyed && dRes.site) {
                            emitSiteCollapse(battlefield.projectiles, dRes.site, material, myFIdx);
                            battlefield.summaryRevision += 1;
                        }
                    }
                    battlefield.projectiles.spawnImpact({
                        kind: visual.impactKind,
                        factionIdx: myFIdx,
                        x: ux + (tgtX - ux) * 0.55,
                        y: uy + (tgtY - uy) * 0.55,
                        z: 0.0045,
                        duration: visual.duration,
                        radius: visual.radius,
                        yaw: aimYaw,
                    });
                    if (chargeCycle) {
                        const rasterNow = state?.campaignMap ? getBaseMapRaster(state.campaignMap) : null;
                        battlefield._enterCavalryDisengage(i, tgtX, tgtY, rasterNow ? battlefield._getPassableFn(rasterNow) : null);
                    }
                }
            }
        }
    } else if (facingReady && mayFire && battlefield.ammo[i] > 0
        && (!battlefield.supplyTrips.has(i) || battlefield.supplyTrips.get(i).phase === 'search')
        && (!spec.isTowed || movementSpeedMetres(battlefield.vx[i], battlefield.vy[i]) < 0.35)) {
        const burstShots = Math.max(1, spec.burstShots || 1);
        const burstInterval = Math.max(0.02, spec.burstIntervalSec || 0.07);
        const moraleScale = Math.max(0.55, battlefield.morale[i]);
        const hasCoverOrLeader = (battlefield.coverBonus[i] >= 0.12) || (battlefield.entrenchCover?.[i] || 0) >= 0.12 || getUnitFieldCoverProtection(battlefield, i, tgtX, tgtY) >= 0.12 || (battlefield.corpsId[i] >= 0);
        const suppPenalty = battlefield.suppression[i] >= 0.55 ? (hasCoverOrLeader ? 1.18 : 1.30) : 1.0;
        const isSharp = (battlefield.traitFlags[i] & UNIT_TRAITS.SHARPSHOOTER) !== 0;
        const vetDmgMult = 1 + (battlefield.veteranRank[i] || 0) * 0.10 + (isSharp ? 0.12 : 0);
        const wk = spec.weaponKind || 'rifle';
        const fireRound = () => {
            const distance = nearestHostile >= 0 ? Math.hypot(tgtX - ux, tgtY - uy) : scan.targetSiteEdgeDist;
            const unitHitRate = recordRangedChance(battlefield, i, spec, distance / (scan.effRange || spec.range));
            battlefield.fireRecoil[i] = 1.0;
            battlefield.attackAnimKind[i] = resolveRangedActionKind(wk, rCode, spec.isTowed);
            battlefield.attackAnimPhase[i] = 1.0;
            const tgtVx = nearestHostile >= 0 ? (battlefield.vx[nearestHostile] || 0) : 0;
            const tgtVy = nearestHostile >= 0 ? (battlefield.vy[nearestHostile] || 0) : 0;
            const burstOffset = burstShots > 1 ? (burstShots - battlefield.burstShotsLeft[i]) * 0.37 : 0;
            const projectile = battlefield.projectiles.fireForUnit({
                role: rCode,
                factionIdx: myFIdx,
                startX: ux,
                startY: uy,
                targetX: tgtX,
                targetY: tgtY,
                targetVx: tgtVx,
                targetVy: tgtVy,
                damageScale: moraleScale * vetDmgMult * (spec.burstDamageScale ?? 1),
                jitterSeed: battlefield.stepCount * 0.13 + i + burstOffset,
                unitEra: uEra,
                eraSpec: spec,
                attackerIdx: i,
                hitRate: unitHitRate,
                attackerUid: battlefield.unitUid[i],
            });
            recordLaunchElevation(battlefield, i, projectile);
            battlefield.ammo[i] -= 1;
        };
        if (battlefield.burstShotsLeft[i] > 0) {
            // 长点射续发：按点射节奏逐发补射，直到弹匣中的本轮点射打完。
            battlefield.burstTimer[i] -= dt;
            if (battlefield.burstTimer[i] <= 0) {
                fireRound();
                battlefield.burstShotsLeft[i] = battlefield.burstShotsLeft[i] > 1
                    ? battlefield.burstShotsLeft[i] - 1 : 0;
                battlefield.burstTimer[i] += burstInterval;
            }
        } else if (battlefield.attackCooldown[i] <= 0) {
            if (actionInterrupted(battlefield, i)) return false;
            fireRound();
            battlefield.burstShotsLeft[i] = burstShots - 1;
            battlefield.burstTimer[i] = burstInterval;
            battlefield.attackCooldown[i] = spec.fireIntervalSec * suppPenalty;
            finishFieldCoverShot(battlefield, peekSlot);
        }
    }
    return meleeInContact;
}

const DISTINCT_RANGED_ACTIONS = Object.freeze({
    arrow: ATTACK_ANIM_KINDS.BOW_DRAW,
    crossbow: ATTACK_ANIM_KINDS.CROSSBOW_RELEASE,
    javelin: ATTACK_ANIM_KINDS.JAVELIN_THROW,
    boulder: ATTACK_ANIM_KINDS.CATAPULT_THROW,
    at_rocket: ATTACK_ANIM_KINDS.SHOULDER_LAUNCH,
    energy_rocket: ATTACK_ANIM_KINDS.SHOULDER_LAUNCH,
});

export function resolveRangedActionKind(weapon, role, towed = false) {
    return DISTINCT_RANGED_ACTIONS[weapon] ?? (towed || role === BATTLEFIELD_ROLES.TANK
        || role === BATTLEFIELD_ROLES.ARTILLERY || role === BATTLEFIELD_ROLES.SAM_VEHICLE
        ? ATTACK_ANIM_KINDS.CANNON_BLAST : ATTACK_ANIM_KINDS.GUN_FIRE);
}
