import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    MAX_UNITS_PER_FACTION,
    SOCIETY_TASK_STATES,
    UNIT_INTENT_KINDS,
    UNIT_ORDER_MODES,
} from '../battlefieldCatalog.js';
import { getEraRoleSpec, getFactionEraIndex } from '../../eraCatalog.js';
import { normalizeAngle, steerUnitToward } from './societyLocalMovement.js';
import { unitSupplyGoal } from '../logistics/unitSupplyTrips.js';
import { isSharingSupply } from '../logistics/unitSupplySharing.js';
import { trackGreeting } from './socialBreaks.js';
import { GREETING_SEC } from './activityTiming.js';
import { actionInterrupted, recordRangedChance } from '../unitComposure.js';
import { PLANE_HEIGHT_METRES, PLANE_WIDTH_METRES } from '../navigation/planarCourse.js';
import { findNearestSite, KINDS_MILITIA_CAMP, KINDS_MILITIA_FALLBACK } from './societySiteJobs.js';
import { computeWorldDistBetweenPlane } from '../../sovereignty/worldSiteCatalog.js';
import { queueOrApplyMutation } from './societyMutations.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';
import { canAssistFieldCoverNow, stepUnitAssistFieldCoverBuild } from '../fieldCoverConstruction.js';
import { hasUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { canIssueMilitiaKitAt, REGULAR_RECRUIT_ROLES } from './militiaEquipment.js';
import { BACKPEDAL_MAX_METRES_PER_SECOND, turnInfantryTowardAttack } from '../simulation/infantryAttackFacing.js';
import { getMeleeContactReachPlane } from '../meleeReach.js';

const REGULAR_UPGRADE_COST_INFANTRY = 85;
const REGULAR_SPECIALIZATION_COST = Object.freeze({
    [BATTLEFIELD_ROLES.ARCHER]: 10, [BATTLEFIELD_ROLES.VANGUARD]: 15,
    [BATTLEFIELD_ROLES.ROCKET_TROOPER]: 15, [BATTLEFIELD_ROLES.MG_TROOPER]: 20,
});

const REGULAR_UPGRADE_MIN_TREASURY = 240;

const MILITIA_DETECT_RANGE = 0.145;
const MILITIA_KEEP_LOCK_RANGE = 0.175;
const MILITIA_SITE_BORDER_DEFEND_D2 = 0.032 * 0.032;

function isPointInOwnTerritory(px, py, ownSovSlot, sovGrid, sovW, sovH) {
    if (!sovGrid || ownSovSlot <= 0 || sovW <= 0 || sovH <= 0) return true;
    let gx = (px * sovW) | 0;
    let gy = (py * sovH) | 0;
    if (gx < 0) gx = 0; else if (gx >= sovW) gx = sovW - 1;
    if (gy < 0) gy = 0; else if (gy >= sovH) gy = sovH - 1;
    return sovGrid[gy * sovW + gx] === ownSovSlot;
}

function isEnemyInvadingOwnTerritory(ex, ey, ownSovSlot, sovGrid, sovW, sovH, operationalSites, borderPadCells = 1) {
    if (!sovGrid || ownSovSlot <= 0 || sovW <= 0 || sovH <= 0) return true;
    let gx = (ex * sovW) | 0;
    let gy = (ey * sovH) | 0;
    if (gx < 0) gx = 0; else if (gx >= sovW) gx = sovW - 1;
    if (gy < 0) gy = 0; else if (gy >= sovH) gy = sovH - 1;
    if (sovGrid[gy * sovW + gx] === ownSovSlot) return true;
    if (borderPadCells > 0) {
        const x0 = gx - borderPadCells < 0 ? 0 : gx - borderPadCells;
        const x1 = gx + borderPadCells >= sovW ? sovW - 1 : gx + borderPadCells;
        const y0 = gy - borderPadCells < 0 ? 0 : gy - borderPadCells;
        const y1 = gy + borderPadCells >= sovH ? sovH - 1 : gy + borderPadCells;
        for (let ny = y0; ny <= y1; ny += 1) {
            const row = ny * sovW;
            for (let nx = x0; nx <= x1; nx += 1) {
                if (sovGrid[row + nx] === ownSovSlot) return true;
            }
        }
    }
    if (operationalSites && operationalSites.length > 0) {
        for (let si = 0; si < operationalSites.length; si += 1) {
            const s = operationalSites[si];
            if (!s) continue;
            const dx = ex - s.planeX;
            const dy = ey - s.planeY;
            if (dx * dx + dy * dy <= MILITIA_SITE_BORDER_DEFEND_D2) return true;
        }
    }
    return false;
}

function pickOwnTerritoryPatrolPoint(sim, state, operationalSites, homeX, homeY, ownSovSlot, sovGrid, sovW, sovH) {
    const guardSite = operationalSites.length > 0
        ? operationalSites[Math.floor(sim._nextRand() * operationalSites.length)]
        : null;
    const bx = guardSite ? guardSite.planeX : homeX;
    const by = guardSite ? guardSite.planeY : homeY;
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const ang = sim._nextRand() * Math.PI * 2;
        const rad = (0.010 + sim._nextRand() * 0.022) * (attempt < 4 ? 1.0 : 0.55);
        const [px, py] = clampToPassablePlanePoint(state.campaignMap, bx + Math.cos(ang) * rad, by + Math.sin(ang) * rad);
        if (isPointInOwnTerritory(px, py, ownSovSlot, sovGrid, sovW, sovH)) {
            return [px, py];
        }
    }
    if (guardSite && isPointInOwnTerritory(guardSite.planeX, guardSite.planeY, ownSovSlot, sovGrid, sovW, sovH)) {
        return clampToPassablePlanePoint(state.campaignMap, guardSite.planeX, guardSite.planeY);
    }
    return clampToPassablePlanePoint(state.campaignMap, homeX, homeY);
}

export function stepSocietyMilitia(frame, unit) {
    const {
        sim,
        dt,
        hashW,
        hashH,
        unitRowLo,
        unitRowHi,
        cellHead,
        nextUnit,
        isCellPassable,
        terrainCost,
        RW,
        RH,
        sovGrid,
        sovW,
        sovH,
        state,
        promotedCountThisTick,
        canCheckConversion,
        computePerimeterWorkPoint,
        sitesById,
        distanceToSiteEdge,
        deferStateWrites,
    } = frame;
    const { i, faction, fMeta, ux, uy, operationalSites, fIdx, spec, fid, factionMoney, counts } = unit;

    sim.corpsId[i] = -1;
    const factionEra = getFactionEraIndex(faction, 3);
    const milEra = sim.unitEra ? sim.unitEra[i] : factionEra;
    const milSpec = getEraRoleSpec(BATTLEFIELD_ROLES.MILITIA, milEra);
    const milWorldRad = milSpec.worldRadius || 0.082;
    const ownSovSlot = fMeta ? (fMeta.ownSovSlot || 0) : 0;
    if (sim.attackCooldown[i] > 0) {
        sim.attackCooldown[i] -= dt;
    }
    if (sim._militiaFallbackTimer && sim._militiaFallbackTimer[i] > 0) {
        sim._militiaFallbackTimer[i] = Math.max(0, sim._militiaFallbackTimer[i] - dt);
    }

    // 1. 仅反击「已入侵己方领土范围」的敌军，并锁定已发现目标（消除每帧 span 5/1 交替切换引起的原地打转与抽搐！）
    let threatIdx = -1;
    let threatX = 0;
    let threatY = 0;
    let nearestThreatD2 = MILITIA_DETECT_RANGE * MILITIA_DETECT_RANGE;
    const warBits = fMeta ? fMeta.warBits : 0;

    if (warBits !== 0) {
        // 先核验当前已锁定入侵目标是否仍存活、处于交战态且仍在己方领土（含 2 格边界滞回防临界闪断）
        const prevTgt = sim._militiaTargetIdx ? sim._militiaTargetIdx[i] : -1;
        if (prevTgt >= 0 && prevTgt < sim.capacity && sim.alive[prevTgt] && (warBits & (1 << sim.factionIdx[prevTgt])) !== 0) {
            const pr = sim.role[prevTgt];
            if (pr !== BATTLEFIELD_ROLES.WORKER && pr !== BATTLEFIELD_ROLES.CIVILIAN) {
                const pex = sim.x[prevTgt];
                const pey = sim.y[prevTgt];
                const pd2 = (pex - ux) * (pex - ux) + (pey - uy) * (pey - uy);
                if (
                    pd2 <= MILITIA_KEEP_LOCK_RANGE * MILITIA_KEEP_LOCK_RANGE
                    && isEnemyInvadingOwnTerritory(pex, pey, ownSovSlot, sovGrid, sovW, sovH, operationalSites, 2)
                ) {
                    threatIdx = prevTgt;
                    threatX = pex;
                    threatY = pey;
                    nearestThreatD2 = pd2;
                }
            }
        }

        // 无锁定目标时立即全警戒圈扫描；已有锁定目标时每 4 步检查是否有明显更近的入侵敌军（0.65x 距离滞回避免目标来回横跳）
        const shouldScan = threatIdx < 0 || ((sim.stepCount + i) & 3) === 0;
        if (shouldScan) {
            let bestScanD2 = threatIdx >= 0 ? (nearestThreatD2 * 0.65) : (MILITIA_DETECT_RANGE * MILITIA_DETECT_RANGE);
            let mhx = (ux * hashW) | 0;
            let mhy = (uy * hashH) | 0;
            if (mhx < 0) mhx = 0; else if (mhx >= hashW) mhx = hashW - 1;
            if (mhy < 0) mhy = 0; else if (mhy >= hashH) mhy = hashH - 1;
            const span = 5;
            const xMin = mhx - span < 0 ? 0 : mhx - span;
            const xMax = mhx + span >= hashW ? hashW - 1 : mhx + span;
            const yMin = mhy - span < 0 ? 0 : mhy - span;
            const yMax = mhy + span >= hashH ? hashH - 1 : mhy + span;
            let maskLo = 0;
            let maskHi = 0;
            if (unitRowLo && unitRowHi) {
                if (xMin < 30) {
                    const hiBit = xMax < 29 ? xMax : 29;
                    maskLo = ((1 << (hiBit - xMin + 1)) - 1) << xMin;
                }
                if (xMax >= 30) {
                    const loBit = xMin > 30 ? xMin - 30 : 0;
                    maskHi = ((1 << (xMax - 30 - loBit + 1)) - 1) << loBit;
                }
            }
            const rowFMask = sim._rowFactionMask;
            const cellFMask = sim._cellFactionMask;
            for (let ny = yMin; ny <= yMax; ny += 1) {
                if (rowFMask && (rowFMask[ny] & warBits) === 0) continue;
                const rowOff = ny * hashW;
                if (unitRowLo && unitRowHi) {
                    const occLo = unitRowLo[ny] & maskLo;
                    const occHi = unitRowHi[ny] & maskHi;
                    if ((occLo | occHi) === 0) continue;
                    for (let half = 0; half < 2; half += 1) {
                        let bits = half === 0 ? occLo : occHi;
                        const colBase = half === 0 ? 0 : 30;
                        while (bits !== 0) {
                            const lsb = bits & -bits;
                            const nx = colBase + (31 - Math.clz32(lsb));
                            bits ^= lsb;
                            const cIdx = rowOff + nx;
                            if (cellFMask && (cellFMask[cIdx] & warBits) === 0) continue;
                            let eIdx = cellHead[cIdx];
                            let checks = 0;
                            while (eIdx >= 0 && checks < 18) {
                                checks += 1;
                                if (sim.alive[eIdx] && (warBits & (1 << sim.factionIdx[eIdx])) !== 0) {
                                    const er = sim.role[eIdx];
                                    if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                                        const ex = sim.x[eIdx];
                                        const ey = sim.y[eIdx];
                                        const ddx = ex - ux;
                                        const ddy = ey - uy;
                                        const d2 = ddx * ddx + ddy * ddy;
                                        if (d2 < bestScanD2 && isEnemyInvadingOwnTerritory(ex, ey, ownSovSlot, sovGrid, sovW, sovH, operationalSites, 1)) {
                                            bestScanD2 = d2;
                                            nearestThreatD2 = d2;
                                            threatIdx = eIdx;
                                            threatX = ex;
                                            threatY = ey;
                                        }
                                    }
                                }
                                eIdx = nextUnit[eIdx];
                            }
                        }
                    }
                } else {
                    for (let nx = xMin; nx <= xMax; nx += 1) {
                        const cIdx = rowOff + nx;
                        if (cellFMask && (cellFMask[cIdx] & warBits) === 0) continue;
                        let eIdx = cellHead[cIdx];
                        while (eIdx >= 0) {
                            if (sim.alive[eIdx] && (warBits & (1 << sim.factionIdx[eIdx])) !== 0) {
                                const er = sim.role[eIdx];
                                if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                                    const ex = sim.x[eIdx];
                                    const ey = sim.y[eIdx];
                                    const ddx = ex - ux;
                                    const ddy = ey - uy;
                                    const d2 = ddx * ddx + ddy * ddy;
                                    if (d2 < bestScanD2 && isEnemyInvadingOwnTerritory(ex, ey, ownSovSlot, sovGrid, sovW, sovH, operationalSites, 1)) {
                                        bestScanD2 = d2;
                                        nearestThreatD2 = d2;
                                        threatIdx = eIdx;
                                        threatX = ex;
                                        threatY = ey;
                                    }
                                }
                            }
                            eIdx = nextUnit[eIdx];
                        }
                    }
                }
            }
        }
    }

    if (sim._militiaTargetIdx) {
        sim._militiaTargetIdx[i] = threatIdx;
    }

    const trip = unitSupplyGoal(sim, state, i, milSpec, threatIdx >= 0);
    if (trip) {
        if (trip.phase === 'returning') {
            steerUnitToward(sim, i, trip.x, trip.y, milSpec.speed, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap, 0.0002);
        } else {
            sim.vx[i] = sim.vy[i] = 0;
        }
        return;
    }

    if (threatIdx >= 0) {
        sim.taskState[i] = SOCIETY_TASK_STATES.MILITIA_DEFEND_ENGAGE;
        if (((sim.stepCount + i) % 10) === 0) {
            sim.emitIntent?.(i, UNIT_INTENT_KINDS.ALERT_ENEMY, 1.5);
        }
        const ex = threatX;
        const ey = threatY;
        const eIdx = threatIdx;
        const dist = Math.sqrt(nearestThreatD2);
        const aimYaw = Math.atan2((ex - ux) * PLANE_WIDTH_METRES, (ey - uy) * PLANE_HEIGHT_METRES);

        // 重伤（HP < 32%）或远程断弹时带滞回计时有序后撤回安全城防点，杜绝在固定阈值处来回抽搐！
        const lowHpOrEmpty = sim.hp[i] < sim.maxHp[i] * 0.32 || (!milSpec.isMelee && sim.ammo[i] === 0);
        if (lowHpOrEmpty && dist < 0.045 && sim._militiaFallbackTimer && sim._militiaFallbackTimer[i] <= 0) {
            sim._militiaFallbackTimer[i] = 2.6;
        }
        const inFallback = Boolean(lowHpOrEmpty && sim._militiaFallbackTimer && sim._militiaFallbackTimer[i] > 0 && dist < 0.068);
        const canCoverRetreat = inFallback && !milSpec.isMelee && sim.ammo[i] > 0 && dist <= milSpec.range;
        const retreatFacingReady = canCoverRetreat && turnInfantryTowardAttack(sim, i, aimYaw, dt);
        if (inFallback) {
            const safeSite = findNearestSite(operationalSites, ux, uy, KINDS_MILITIA_FALLBACK);
            const rx = safeSite ? safeSite.planeX : (ux - (ex - ux));
            const ry = safeSite ? safeSite.planeY : (uy - (ey - uy));
            const speed = canCoverRetreat ? BACKPEDAL_MAX_METRES_PER_SECOND / PLANE_WIDTH_METRES : milSpec.speed * 1.08;
            steerUnitToward(sim, i, rx, ry, speed, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap, undefined, canCoverRetreat);
        }
        if (milSpec.isMelee && !inFallback) {
            // 原始/古典石棒与铁矛乡勇：稳定持续逼近并近战搏杀（避免 yaw 与 steer 互相覆盖）
            const meleeReach = getMeleeContactReachPlane(
                sim.role[i],
                sim.unitEra[i],
                milSpec,
                sim.role[eIdx],
                sim.unitEra[eIdx],
            );
            if (dist <= meleeReach) {
                const brake = Math.exp(-8.6 * dt);
                sim.vx[i] *= brake;
                sim.vy[i] *= brake;
                const facingReady = turnInfantryTowardAttack(sim, i, aimYaw, dt);
                if (facingReady && sim.attackCooldown[i] <= 0 && typeof sim._resolveMeleeStrikeUnit === 'function') {
                    sim._resolveMeleeStrikeUnit(i, eIdx, milSpec);
                }
            } else {
                // 到达半径必须小于武器触及距离，否则民兵会在枪尖之外提前停步。
                steerUnitToward(
                    sim, i, ex, ey, milSpec.speed * (milSpec.meleeChargeMult || 1.12), dt,
                    isCellPassable, terrainCost, RW, RH, state.campaignMap,
                    Math.max(0.00012, meleeReach * 0.5),
                );
            }
        } else if (!milSpec.isMelee && dist <= milSpec.range && (!inFallback || canCoverRetreat)) {
            // 射程内稳步架枪/拉弓迎敌射击，不再高频左右折返微移导致朝向猛甩！
            if (!inFallback) {
                const brake = Math.exp(-7.8 * dt);
                sim.vx[i] *= brake;
                sim.vy[i] *= brake;
            }
            const facingReady = inFallback ? retreatFacingReady : turnInfantryTowardAttack(sim, i, aimYaw, dt);
            if (facingReady && sim.attackCooldown[i] <= 0 && sim.ammo[i] > 0 && !isSharingSupply(sim, i)) {
                if (actionInterrupted(sim, i)) return;
                sim.attackCooldown[i] = milSpec.fireIntervalSec;
                sim.fireRecoil[i] = 1.0;
                if (sim.attackAnimKind && sim.attackAnimPhase) {
                    sim.attackAnimKind[i] = milSpec.weaponKind === 'arrow'
                        ? ATTACK_ANIM_KINDS.BOW_DRAW
                        : ATTACK_ANIM_KINDS.GUN_FIRE;
                    sim.attackAnimPhase[i] = 1.0;
                }
                sim.projectiles?.fireForUnit({
                    role: BATTLEFIELD_ROLES.MILITIA,
                    factionIdx: fIdx,
                    startX: ux,
                    startY: uy,
                    targetX: ex,
                    targetY: ey,
                    targetVx: sim.vx[eIdx] || 0,
                    targetVy: sim.vy[eIdx] || 0,
                    damageScale: 0.82 * Math.max(0.5, sim.morale[i]),
                    jitterSeed: sim.stepCount * 0.19 + i,
                    unitEra: milEra,
                    eraSpec: milSpec,
                    hitRate: recordRangedChance(sim, i, milSpec, dist / milSpec.range),
                    attackerIdx: i,
                    attackerUid: sim.unitUid[i],
                });
                sim.ammo[i] -= 1;
            }
        } else if (!inFallback && !milSpec.isMelee) {
            steerUnitToward(sim, i, ex, ey, milSpec.speed * 1.12, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
        }
        return;
    }

    // 1b. 领地警报快速响应：仅当入侵敌军处于己方领土范围内并威胁己方设施时，自治民兵驰援保卫家园！
    const threatenedList = fMeta ? fMeta.threatenedSites : [];
    if (threatenedList.length > 0 && sim.hp[i] >= sim.maxHp[i] * 0.45 && (milSpec.isMelee || sim.ammo[i] > 0)) {
        let bestAlert = null;
        let bestAlertD = 0.145;
        for (let ti = 0; ti < threatenedList.length; ti += 1) {
            const entry = threatenedList[ti];
            if (!isEnemyInvadingOwnTerritory(entry.enemyX, entry.enemyY, ownSovSlot, sovGrid, sovW, sovH, operationalSites, 1)) {
                continue;
            }
            const dAlert = Math.hypot(entry.enemyX - ux, entry.enemyY - uy);
            if (dAlert < bestAlertD) {
                bestAlertD = dAlert;
                bestAlert = entry;
            }
        }
        if (bestAlert) {
            sim.taskState[i] = SOCIETY_TASK_STATES.MILITIA_DEFEND_ENGAGE;
            steerUnitToward(sim, i, bestAlert.enemyX, bestAlert.enemyY, spec.speed * 1.18, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
            return;
        }
    }

    // 1c. 若民兵偏离出己方领土范围（例如交战击退或边界收缩），优先平稳返回己方领土内守卫！
    if (!isPointInOwnTerritory(ux, uy, ownSovSlot, sovGrid, sovW, sovH)) {
        sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        const returnSite = findNearestSite(operationalSites, ux, uy, KINDS_MILITIA_FALLBACK) || operationalSites[0] || null;
        const rx = returnSite ? returnSite.planeX : sim.homeX[i];
        const ry = returnSite ? returnSite.planeY : sim.homeY[i];
        steerUnitToward(sim, i, rx, ry, milSpec.speed * 0.96, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
        return;
    }

    // 1d. 无入侵敌情且非换装转正时，民兵同样可协助修建领土内的己方野战掩体（城墙/沙包/木栅/碉堡）！
    if (
        sim.taskState[i] !== SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR
        && canAssistFieldCoverNow(sim, state, fid, i)
        && stepUnitAssistFieldCoverBuild({
            sim,
            state,
            i,
            fid,
            fIdx,
            spec: milSpec,
            ux,
            uy,
            dt,
            deferStateWrites,
            steerArgs: { isCellPassable, terrainCost, RW, RH },
        })
    ) {
        return;
    }

    // 2. 无紧急敌情且国家物资/军械充裕时，民兵自主前往征兵营/弹药库/军工厂升级转化为正规军！
    const hasBarracksOrArmory = fMeta ? (fMeta.hasArmory || fMeta.hasMilFactory) : false;
    const atWarMilitia = fMeta ? fMeta.atWar : false;
    const canPromoteTo = (role, camp) => hasUnitProductionResearch(faction, role)
        && canIssueMilitiaKitAt(state, fid, camp, atWarMilitia, role);
    const minMilitiaReserve = 4;
    const maxPromoteBatch = atWarMilitia ? 2 : 1;
    const curPromoted = promotedCountThisTick.get(fid) || 0;

    if (
        canCheckConversion
        && curPromoted < maxPromoteBatch
        && REGULAR_RECRUIT_ROLES.some(role => hasUnitProductionResearch(faction, role))
        && sim.taskState[i] !== SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR
        && factionMoney - (faction?.reservedMoney ?? 0) >= REGULAR_UPGRADE_MIN_TREASURY
        && counts.militia - counts.promoting > minMilitiaReserve
        && counts.regular < Math.floor(MAX_UNITS_PER_FACTION * 0.65)
        && (hasBarracksOrArmory || factionMoney >= 420)
    ) {
        const camp = findNearestSite(operationalSites, ux, uy, KINDS_MILITIA_CAMP);
        if (camp && REGULAR_RECRUIT_ROLES.some(role => canPromoteTo(role, camp))) {
            promotedCountThisTick.set(fid, curPromoted + 1);
            counts.promoting++;
            sim.taskTargetSiteId[i] = camp.id;
            const [cxSlot, cySlot] = computePerimeterWorkPoint(camp, i, milWorldRad, 0.08);
            sim.goalX[i] = cxSlot;
            sim.goalY[i] = cySlot;
            sim.taskState[i] = SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR;
        }
    }

    if (sim.taskState[i] === SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR) {
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 1.05, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
        const camp = sim.taskTargetSiteId[i] ? sitesById[sim.taskTargetSiteId[i]] : null;
        const reachW = milWorldRad + (camp ? 0.28 : 0.45);
        const distW = camp
            ? distanceToSiteEdge(camp, sim.x[i], sim.y[i])
            : computeWorldDistBetweenPlane(sim.x[i], sim.y[i], sim.goalX[i], sim.goalY[i]);
        if (distW <= reachW) {
            let nextRole = REGULAR_RECRUIT_ROLES.find(role => canPromoteTo(role, camp));

            if (canPromoteTo(BATTLEFIELD_ROLES.ROCKET_TROOPER, camp) && (counts.rocket || 0) < Math.max(3, Math.floor(counts.regular * 0.16))) {
                nextRole = BATTLEFIELD_ROLES.ROCKET_TROOPER;
            } else if (canPromoteTo(BATTLEFIELD_ROLES.ARCHER, camp) && (counts.archer || 0) < Math.max(3, Math.floor(counts.regular * 0.14))) {
                nextRole = BATTLEFIELD_ROLES.ARCHER;
            } else if (canPromoteTo(BATTLEFIELD_ROLES.VANGUARD, camp) && (counts.vanguard || 0) < Math.max(2, Math.floor(counts.regular * 0.11))) {
                nextRole = BATTLEFIELD_ROLES.VANGUARD;
            } else if (canPromoteTo(BATTLEFIELD_ROLES.MG_TROOPER, camp) && ((counts.mg || 0) < Math.max(3, Math.floor(counts.regular * 0.14)) || sim._nextRand() < 0.18)) {
                nextRole = BATTLEFIELD_ROLES.MG_TROOPER;
            }
            if (nextRole == null) {
                sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
                sim.taskTargetSiteId[i] = null;
                return;
            }
            const cost = REGULAR_UPGRADE_COST_INFANTRY + (REGULAR_SPECIALIZATION_COST[nextRole] ?? 0);
            queueOrApplyMutation(sim, state, { type: 'commission_militia', factionId: fid,
                unitIndex: i, unitUid: sim.unitUid[i], siteId: camp?.id, role: nextRole, cost }, deferStateWrites);
        }
        return;
    }

    // 3. 和平时段自主巡护外围农庄、居民楼、仓库与城镇，偶遇友军驻足敬礼，到点停步哨望
    if (sim.taskState[i] === SOCIETY_TASK_STATES.MILITIA_SALUTE) {
        const brake = Math.exp(-8.6 * dt);
        sim.vx[i] *= brake;
        sim.vy[i] *= brake;
        sim.taskTimer[i] -= dt;
        if (sim.taskTimer[i] <= 0 || !trackGreeting(frame, i)) {
            sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
        }
        return;
    }
    sim.taskState[i] = SOCIETY_TASK_STATES.IDLE;
    sim.wanderTimer[i] -= dt;
    const dGoal = Math.hypot(sim.goalX[i] - ux, sim.goalY[i] - uy);
    if (((sim.stepCount + i) % 25) === 0 && dGoal > 0.004 && sim._nextRand() < 0.18) {
        if (trackGreeting(frame, i, true)) {
            sim.taskState[i] = SOCIETY_TASK_STATES.MILITIA_SALUTE;
            sim.taskTimer[i] = GREETING_SEC;
            sim.morale[i] = Math.min(1.0, sim.morale[i] + 0.05);
            sim.emitIntent?.(i, UNIT_INTENT_KINDS.SOCIAL_CHAT, 1.4);
            return;
        }
    }
    if (sim.wanderTimer[i] <= 0 || !isPointInOwnTerritory(sim.goalX[i], sim.goalY[i], ownSovSlot, sovGrid, sovW, sovH)) {
        const [px, py] = pickOwnTerritoryPatrolPoint(sim, state, operationalSites, sim.homeX[i], sim.homeY[i], ownSovSlot, sovGrid, sovW, sovH);
        sim.goalX[i] = px;
        sim.goalY[i] = py;
        sim.wanderTimer[i] = 3.5 + sim._nextRand() * 4.0;
    }
    if (dGoal > 0.0022) {
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed * 0.62, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap);
    } else {
        const brake = Math.exp(-6.8 * dt);
        sim.vx[i] *= brake;
        sim.vy[i] *= brake;
        const scanYaw = Math.sin(sim.simTimeSec * 0.9 + i * 1.43) * 0.75 + (i % 6);
        sim.yaw[i] = normalizeAngle(sim.yaw[i] + normalizeAngle(scanYaw - sim.yaw[i]) * Math.min(1, dt * 1.9));
    }
}
