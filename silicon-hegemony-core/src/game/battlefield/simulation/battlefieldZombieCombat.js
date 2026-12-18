import { resetComposure } from '../unitComposure.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    isVehicleTargetRole,
    SOCIETY_TASK_STATES,
    UNIT_ORDER_MODES,
    ZOMBIE_BALANCE,
    ZOMBIE_FACTION_ID,
} from '../battlefieldCatalog.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { footVelocityBlend, movementDistanceMetres, planeSpeedAlong, speedLimitFactor } from '../unitLocomotion.js';
import { ZOMBIE_PACE } from '../unitPerformance.js';
import { travelPace } from '../movementPace.js';
import { releaseFieldCoverSlot } from '../../../ai/tactics/fieldCoverAi.js';
import { formatInfectedZombieName } from '../unitNaming.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { createActiveCrisisState } from '../../crisisCatalog.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../broadcastBubbles.js';
import { queueWorldEvent } from '../../../engine/realtime/realtimeWorldEvents.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { getMeleeContactReachPlane, getUnitSeparationRadiusPlane } from '../meleeReach.js';
import { normalizeAngle } from './battlefieldMeleeCombat.js';

/**
 * 感染累计到转化阈值时，将目标转入尸群并设置新生丧尸的攻击间隔。
 */
export function convertUnitToZombie(battlefield, targetIdx, infectorIdx = -1) {
    if (targetIdx < 0 || targetIdx >= battlefield.capacity || !battlefield.alive[targetIdx]) return false;
    if (battlefield.role[targetIdx] === BATTLEFIELD_ROLES.ZOMBIE || battlefield.countFactionUnits(ZOMBIE_FACTION_ID) >= ZOMBIE_BALANCE.maxHorde) return false;
    const zombieFIdx = battlefield.registerFaction(ZOMBIE_FACTION_ID);
    if (zombieFIdx < 0) return false;

    battlefield.detachUnitFromCorps(targetIdx);
    const zSpec = getEraRoleSpec(BATTLEFIELD_ROLES.ZOMBIE, battlefield.unitEra[targetIdx] ?? 3);
    battlefield.setUnitFaction(targetIdx, zombieFIdx);
    battlefield._losValid[targetIdx] = 0;
    releaseFieldCoverSlot(battlefield, targetIdx);
    battlefield.role[targetIdx] = BATTLEFIELD_ROLES.ZOMBIE;
    resetComposure(battlefield, targetIdx);
    battlefield.orderMode[targetIdx] = UNIT_ORDER_MODES.LOOSE_PATROL;
    battlefield.taskState[targetIdx] = SOCIETY_TASK_STATES.IDLE;
    battlefield.carryKind[targetIdx] = CARRY_KINDS.NONE;
    battlefield.taskTargetSiteId[targetIdx] = null;
    battlefield.hp[targetIdx] = zSpec.hp;
    battlefield.maxHp[targetIdx] = zSpec.hp;
    battlefield.ammo[targetIdx] = 0;
    battlefield.maxAmmo[targetIdx] = 0;
    battlefield.morale[targetIdx] = 1.0;
    battlefield.suppression[targetIdx] = 0;
    battlefield.encircled[targetIdx] = 0;
    battlefield.infectedCount[targetIdx] = 0;
    battlefield.infectionBites[targetIdx] = 0;
    battlefield.attackCooldown[targetIdx] = ZOMBIE_BALANCE.newlyTurnedCooldownSec;
    battlefield._zombieTargetIdx[targetIdx] = -1;
    battlefield.unitName[targetIdx] = formatInfectedZombieName(battlefield.unitName[targetIdx], battlefield.unitUid[targetIdx]);
    battlefield._unitPatrolPath.delete(targetIdx);

    if (infectorIdx >= 0 && infectorIdx < battlefield.capacity && battlefield.alive[infectorIdx]) {
        battlefield.infectedCount[infectorIdx] = Math.min(65535, (battlefield.infectedCount[infectorIdx] || 0) + 1);
        battlefield.killCount[infectorIdx] = Math.min(65535, (battlefield.killCount[infectorIdx] || 0) + 1);
        battlefield.attackAnimKind[infectorIdx] = ATTACK_ANIM_KINDS.BITE_LUNGE;
        battlefield.attackAnimPhase[infectorIdx] = 1.0;
    }
    const biteYaw = (infectorIdx >= 0 && infectorIdx < battlefield.capacity)
        ? Math.atan2(battlefield.x[targetIdx] - battlefield.x[infectorIdx], battlefield.y[targetIdx] - battlefield.y[infectorIdx])
        : (battlefield.yaw[targetIdx] || 0);
    battlefield.projectiles.spawnImpact({
        kind: IMPACT_KINDS.MELEE_ZOMBIE_BITE,
        factionIdx: zombieFIdx,
        x: battlefield.x[targetIdx],
        y: battlefield.y[targetIdx],
        z: 0.0045,
        duration: 0.42,
        radius: 0.0056,
        yaw: biteYaw,
    });
    battlefield._zombieOutbreakActive = true;
    battlefield.summaryRevision += 1;
    return true;
}

export function getZombieExposure(battlefield, unitIdx) {
    return battlefield.simTimeSec - battlefield.lastZombieBiteSec[unitIdx] < ZOMBIE_BALANCE.biteRecoverySec ? battlefield.infectionBites[unitIdx] : 0;
}

export function biteZombieTarget(battlefield, attackerIdx, targetIdx, spec) {
    const targetSpec = getEraRoleSpec(battlefield.role[targetIdx], battlefield.unitEra[targetIdx] ?? 3);
    const armoredVehicle = Boolean(targetSpec.isVehicle && (targetSpec.armorTier ?? 0) >= 2);
    const dx = battlefield.x[targetIdx] - battlefield.x[attackerIdx];
    const dy = battlefield.y[targetIdx] - battlefield.y[attackerIdx];
    const yaw = Math.atan2(dx, dy);
    battlefield.attackCooldown[attackerIdx] = spec.fireIntervalSec;
    battlefield.attackAnimKind[attackerIdx] = ATTACK_ANIM_KINDS.BITE_LUNGE;
    battlefield.attackAnimPhase[attackerIdx] = 1;
    battlefield.hp[targetIdx] -= spec.damage * (armoredVehicle ? ZOMBIE_BALANCE.vehicleDamageMultiplier : 1);
    if (!armoredVehicle) {
        const bites = battlefield._getZombieExposure(targetIdx) + 1;
        battlefield.lastZombieBiteSec[targetIdx] = battlefield.simTimeSec;
        if (bites >= ZOMBIE_BALANCE.bitesToTurn && battlefield._convertUnitToZombie(targetIdx, attackerIdx)) return;
        battlefield.infectionBites[targetIdx] = Math.min(bites, Math.max(0, ZOMBIE_BALANCE.bitesToTurn - 1));
    }
    battlefield.projectiles.spawnImpact({
        kind: IMPACT_KINDS.MELEE_ZOMBIE_BITE,
        factionIdx: battlefield.factionIdx[attackerIdx],
        x: battlefield.x[targetIdx],
        y: battlefield.y[targetIdx],
        z: 0.0045,
        duration: 0.34,
        radius: 0.004,
        yaw,
    });
    if (battlefield.hp[targetIdx] <= 0) battlefield.killUnit(targetIdx, attackerIdx);
}

export function triggerZombieOutbreak(battlefield, state, {
    ratio = ZOMBIE_BALANCE.outbreakRatio,
    minCount = ZOMBIE_BALANCE.outbreakMin,
    maxCount = ZOMBIE_BALANCE.outbreakMax,
    createCrisisState = true,
} = {}) {
    const candidates = [];
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (!battlefield.alive[i]) continue;
        if (battlefield.embarkedFerryId?.[i] >= 0) continue;
        const r = battlefield.role[i];
        if (r === BATTLEFIELD_ROLES.ZOMBIE) continue;
        if (isVehicleTargetRole(r, battlefield.unitEra[i] ?? 3)) continue;
        // 优先挑选各国前线步兵/射手/火箭兵/重步/重火力/民兵（不优先挑工人/平民，无步兵时再兜底）
        const isInfantry = r === BATTLEFIELD_ROLES.RIFLEMAN
            || r === BATTLEFIELD_ROLES.MG_TROOPER
            || r === BATTLEFIELD_ROLES.ARCHER
            || r === BATTLEFIELD_ROLES.ROCKET_TROOPER
            || r === BATTLEFIELD_ROLES.VANGUARD
            || r === BATTLEFIELD_ROLES.MILITIA
            || r === BATTLEFIELD_ROLES.PIONEER;
        if (isInfantry) {
            candidates.push(i);
        }
    }
    if (candidates.length === 0) {
        for (let i = 0; i < battlefield.capacity; i += 1) {
            if (!battlefield.alive[i] || battlefield.embarkedFerryId?.[i] >= 0) continue;
            const r = battlefield.role[i];
            if (r !== BATTLEFIELD_ROLES.ZOMBIE && !isVehicleTargetRole(r, battlefield.unitEra[i] ?? 3)) {
                candidates.push(i);
            }
        }
    }
    if (candidates.length === 0) {
        return { ok: false, error: '当前战场无可感染的步兵单位' };
    }

    // 确定性洗牌后抽取部分步兵异化为丧尸
    for (let k = candidates.length - 1; k > 0; k -= 1) {
        const j = Math.floor(battlefield._nextRand() * (k + 1));
        const tmp = candidates[k];
        candidates[k] = candidates[j];
        candidates[j] = tmp;
    }
    const outbreakRatio = Math.max(0, Math.min(0.20, Number(ratio) || ZOMBIE_BALANCE.outbreakRatio));
    const limit = Math.min(
        Math.max(1, Math.floor(candidates.length * 0.20)),
        ZOMBIE_BALANCE.maxHorde - battlefield.countFactionUnits(ZOMBIE_FACTION_ID),
        Math.max(1, Math.floor(Number(maxCount) || ZOMBIE_BALANCE.outbreakMax)),
    );
    if (limit <= 0) return { ok: false, error: '当前丧尸数量已达上限。' };
    const targetCount = Math.min(limit, Math.max(1, Math.floor(Number(minCount) || 1), Math.round(candidates.length * outbreakRatio)));
    const mutatedIndices = [];
    let firstX = 0.5;
    let firstY = 0.5;
    for (let k = 0; k < targetCount; k += 1) {
        const uIdx = candidates[k];
        if (battlefield._convertUnitToZombie(uIdx)) {
            if (mutatedIndices.length === 0) {
                firstX = battlefield.x[uIdx];
                firstY = battlefield.y[uIdx];
            }
            mutatedIndices.push(uIdx);
        }
    }
    battlefield._refreshWarMask(state);
    battlefield._zombieOutbreakActive = mutatedIndices.length > 0;

    if (state && !Object.isFrozen(state)) {
        const nowMs = state.simulationTimeMs ?? Math.round(battlefield.simTimeSec * 1000);
        if (createCrisisState) {
            state.activeCrisis = createActiveCrisisState('ZOMBIE_OUTBREAK', nowMs);
        }
        const anchorT = Object.values(state.territories || {}).find((t) => t?.owner && t?.is_capital)
            || Object.values(state.territories || {}).find((t) => t?.id);
        if (anchorT?.id) {
            recordBroadcastBubble(state, {
                factionId: anchorT.owner ?? null,
                territoryId: anchorT.id,
                category: BROADCAST_CATEGORIES.CRISIS,
                priority: 98,
                title: '全球事件：丧尸狂潮爆发！',
                text: `前线有 ${mutatedIndices.length} 人突变！活体单位被丧尸攻击一次即刻感染转化，请立即以远程火力或装甲部队拦截！`,
                createdAtMs: nowMs,
            });
        }
        if (state.realtime) {
            queueWorldEvent(state, {
                category: 'combat',
                severity: 'critical',
                watchPriority: 96,
                dedupeKey: `zombie_outbreak:${Math.floor(nowMs / 1000)}`,
                title: `全球丧尸危机爆发（${mutatedIndices.length} 名步兵突变）`,
                summary: '活体人员被丧尸击中一次即刻感染转化，请迅速用远程火力或装甲部队隔离清剿。',
                occurredAtMs: nowMs,
            });
        }
    }
    battlefield.summaryRevision += 1;
    return {
        ok: true,
        mutatedCount: mutatedIndices.length,
        mutatedIndices,
        zombieCount: battlefield.countFactionUnits(ZOMBIE_FACTION_ID),
        epicenter: [firstX, firstY],
    };
}

export function stepZombieUnits(battlefield, dt, state, raster) {
    const zCount = battlefield._zombieCount;
    if (zCount <= 0) return;
    const campaignMap = state.campaignMap;
    const isCellPassable = battlefield._getPassableFn(raster);
    const zIndices = battlefield._zombieIndices;
    const livingIndices = battlefield._livingIndices;
    const livingCount = battlefield._livingCount;
    const hasLivingHash = battlefield._livingHashPopulated && livingCount > 0;
    const livHead = battlefield._livingCellHead;
    const livNext = battlefield._livingNext;
    const livLo = battlefield._livingRowMaskLo;
    const livHi = battlefield._livingRowMaskHi;
    const cellHead = battlefield.cellHead;
    const nextUnit = battlefield.nextUnit;
    const alive = battlefield.alive;
    const role = battlefield.role;
    const embarked = battlefield.embarkedFerryId;
    const uxArr = battlefield.x;
    const uyArr = battlefield.y;
    const kbDecay = Math.exp(-dt * 9.5);
    const velLerp = Math.min(1, dt * 9.0);
    const yawLerp = Math.min(1, dt * 11);
    const minSepZ = getUnitSeparationRadiusPlane(BATTLEFIELD_ROLES.ZOMBIE, 3) * 2;
    const minSepZ2 = minSepZ * minSepZ;

    for (let zi = 0; zi < zCount; zi += 1) {
        const i = zIndices[zi];
        if (!alive[i] || embarked[i] >= 0 || role[i] !== BATTLEFIELD_ROLES.ZOMBIE) continue;
        const spec = getEraRoleSpec(BATTLEFIELD_ROLES.ZOMBIE, battlefield.unitEra[i]);
        const ux = uxArr[i];
        const uy = uyArr[i];
        let hxZ = (ux * HASH_W) | 0;
        let hyZ = (uy * HASH_H) | 0;
        if (hxZ < 0) hxZ = 0; else if (hxZ >= HASH_W) hxZ = HASH_W - 1;
        if (hyZ < 0) hyZ = 0; else if (hyZ >= HASH_H) hyZ = HASH_H - 1;
        battlefield.suppression[i] = 0;
        battlefield.morale[i] = 1.0;
        if (battlefield.attackCooldown[i] > 0) {
            const nc = battlefield.attackCooldown[i] - dt;
            battlefield.attackCooldown[i] = nc > 0 ? nc : 0;
        }

        // A. 仅检查当前格内同胞丧尸做轻量软避让（跨格刚性体积由 _resolveSolidCollisions 精确解算，省 9× 循环！）
        let sepXZ = 0;
        let sepYZ = 0;
        let otherZ = cellHead[hyZ * HASH_W + hxZ];
        let zChecks = 0;
        while (otherZ >= 0 && zChecks < 6) {
            zChecks += 1;
            if (otherZ !== i && alive[otherZ] && role[otherZ] === BATTLEFIELD_ROLES.ZOMBIE) {
                const dx = uxArr[otherZ] - ux;
                const dy = uyArr[otherZ] - uy;
                const d2 = dx * dx + dy * dy;
                if (d2 > 1e-10 && d2 < minSepZ2) {
                    const d = Math.sqrt(d2);
                    const push = (minSepZ - d) / minSepZ;
                    sepXZ -= (dx / d) * push * 0.009;
                    sepYZ -= (dy / d) * push * 0.009;
                }
            }
            otherZ = nextUnit[otherZ];
        }

        // B. 复用锁定目标，错峰搜索周围活体。每次只攻击最近的一个目标。
        let preyIdx = -1;
        let preyBestD2 = 0.22 * 0.22;
        const zombieTargets = battlefield._zombieTargetIdx;
        if (hasLivingHash) {
            // 先 O(1) 复核已锁定猎物
            const cachedPrey = zombieTargets[i];
            if (cachedPrey >= 0 && alive[cachedPrey] && role[cachedPrey] !== BATTLEFIELD_ROLES.ZOMBIE && embarked[cachedPrey] < 0) {
                const cdx = uxArr[cachedPrey] - ux;
                const cdy = uyArr[cachedPrey] - uy;
                const cd2 = cdx * cdx + cdy * cdy;
                if (cd2 < 0.24 * 0.24) {
                    preyIdx = cachedPrey;
                    preyBestD2 = cd2;
                } else {
                    zombieTargets[i] = -1;
                }
            } else if (cachedPrey >= 0) {
                zombieTargets[i] = -1;
            }

            // 每 6 拍或无目标时做远距搜索，其余拍只检查相邻网格。
            const doWideHunt = preyIdx < 0 || ((battlefield.stepCount + i) % 6) === 0;
            const zSpan = doWideHunt ? 6 : 1;
            const zx0 = hxZ - zSpan < 0 ? 0 : hxZ - zSpan;
            const zx1 = hxZ + zSpan >= HASH_W ? HASH_W - 1 : hxZ + zSpan;
            const zLoM = zx0 < 30 ? (((1 << ((zx1 < 29 ? zx1 : 29) - zx0 + 1)) - 1) << zx0) : 0;
            const zHiStart = zx0 > 30 ? zx0 - 30 : 0;
            const zHiM = zx1 >= 30 ? (((1 << (zx1 - 30 - zHiStart + 1)) - 1) << zHiStart) : 0;
            const zy0 = hyZ - zSpan < 0 ? 0 : hyZ - zSpan;
            const zy1 = hyZ + zSpan >= HASH_H ? HASH_H - 1 : hyZ + zSpan;
            for (let ny = zy0; ny <= zy1; ny += 1) {
                const mLo = zLoM ? (livLo[ny] & zLoM) : 0;
                const mHi = zHiM ? (livHi[ny] & zHiM) : 0;
                if ((mLo | mHi) === 0) continue;
                const rowOff = ny * HASH_W;
                for (let half = 0; half < 2; half += 1) {
                    let bits = half === 0 ? mLo : mHi;
                    const colBase = half === 0 ? 0 : 30;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = colBase + (31 - Math.clz32(lsb));
                        bits ^= lsb;
                        let other = livHead[rowOff + nx];
                        let checks = 0;
                        while (other >= 0 && checks < 20) {
                            checks += 1;
                            if (alive[other] && role[other] !== BATTLEFIELD_ROLES.ZOMBIE && embarked[other] < 0) {
                                const dx = uxArr[other] - ux;
                                const dy = uyArr[other] - uy;
                                const d2 = dx * dx + dy * dy;
                                if (d2 < preyBestD2) {
                                    preyBestD2 = d2;
                                    preyIdx = other;
                                }
                            }
                            other = livNext[other];
                        }
                    }
                }
            }
            // 局部网格内无活人时，仅遍历紧凑活体表 _livingIndices 锁敌（每 12 步错峰一次）
            if (preyIdx < 0 && ((battlefield.stepCount + i) % 12) === 0) {
                let globalBestD2 = Infinity;
                for (let k = 0; k < livingCount; k += 1) {
                    const cand = livingIndices[k];
                    if (!alive[cand] || role[cand] === BATTLEFIELD_ROLES.ZOMBIE || embarked[cand] >= 0) continue;
                    const cdx = uxArr[cand] - ux;
                    const cdy = uyArr[cand] - uy;
                    const cd2 = cdx * cdx + cdy * cdy;
                    if (cd2 < globalBestD2) {
                        globalBestD2 = cd2;
                        preyIdx = cand;
                    }
                }
                if (preyIdx >= 0) {
                    battlefield.goalX[i] = uxArr[preyIdx];
                    battlefield.goalY[i] = uyArr[preyIdx];
                }
            }
        }

        if (preyIdx >= 0 && battlefield.attackCooldown[i] <= 0) {
            const preyX = uxArr[preyIdx];
            const preyY = uyArr[preyIdx];
            const reach = getMeleeContactReachPlane(
                BATTLEFIELD_ROLES.ZOMBIE,
                battlefield.unitEra[i],
                spec,
                role[preyIdx],
                battlefield.unitEra[preyIdx],
            );
            if (Math.hypot(preyX - ux, preyY - uy) <= reach && isCellPassable((ux + preyX) * 0.5, (uy + preyY) * 0.5)) {
                battlefield._biteZombieTarget(i, preyIdx, spec);
                if (!alive[preyIdx] || role[preyIdx] === BATTLEFIELD_ROLES.ZOMBIE) preyIdx = -1;
            }
        }
        zombieTargets[i] = preyIdx;

        let zDesVx = 0;
        let zDesVy = 0;
        const tgtX = preyIdx >= 0 ? uxArr[preyIdx] : battlefield.goalX[i];
        const tgtY = preyIdx >= 0 ? uyArr[preyIdx] : battlefield.goalY[i];
        const dPrey = Math.hypot(tgtX - ux, tgtY - uy);
        if (dPrey > 0.0012) {
            let navX = tgtX;
            let navY = tgtY;
            if (dPrey > 0.004) {
                const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, tgtX, tgtY, false, raster);
                navX = nav[0];
                navY = nav[1];
            }
            const ndx = navX - ux;
            const ndy = navY - uy;
            const nd = Math.max(1e-4, Math.hypot(ndx, ndy));
            const pace = preyIdx < 0 ? ZOMBIE_PACE.minimum : travelPace(ZOMBIE_PACE.minimum, ZOMBIE_PACE.maximum,
                movementDistanceMetres(tgtX - ux, tgtY - uy), 0, 0.86, 14);
            const chaseSpeed = planeSpeedAlong(ndx, ndy, pace);
            zDesVx = (ndx / nd) * chaseSpeed;
            zDesVy = (ndy / nd) * chaseSpeed;
            const aimYaw = Math.atan2(ndx, ndy);
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + normalizeAngle(aimYaw - battlefield.yaw[i]) * yawLerp);
            battlefield.turretYaw[i] = battlefield.yaw[i];
        }

        const kbX = battlefield.knockbackX[i] || 0;
        const kbY = battlefield.knockbackY[i] || 0;
        if (kbX !== 0 || kbY !== 0) {
            battlefield.knockbackX[i] = Math.abs(kbX) < 1e-5 ? 0 : kbX * kbDecay;
            battlefield.knockbackY[i] = Math.abs(kbY) < 1e-5 ? 0 : kbY * kbDecay;
            // 迎面受击冲量直接打断前扑动量（真实动量守恒停滞），且外部击退速度单独积分一次不重复叠加！
            if (kbX * battlefield.vx[i] + kbY * battlefield.vy[i] < 0) {
                battlefield.vx[i] *= 0.45;
                battlefield.vy[i] *= 0.45;
            }
        }

        const zVx = zDesVx + sepXZ;
        const zVy = zDesVy + sepYZ;
        const cap = speedLimitFactor(zVx, zVy, preyIdx < 0 ? ZOMBIE_PACE.minimum : ZOMBIE_PACE.maximum);
        const push = footVelocityBlend(battlefield, i, zVx * cap - battlefield.vx[i], zVy * cap - battlefield.vy[i], dt, velLerp);
        battlefield.vx[i] += (zVx * cap - battlefield.vx[i]) * push;
        battlefield.vy[i] += (zVy * cap - battlefield.vy[i]) * push;
        const nextZX = ux + (battlefield.vx[i] + kbX) * dt;
        const nextZY = uy + (battlefield.vy[i] + kbY) * dt;
        if (isCellPassable(nextZX, nextZY)) {
            uxArr[i] = nextZX;
            uyArr[i] = nextZY;
        } else if (isCellPassable(nextZX, uy)) {
            uxArr[i] = nextZX;
            battlefield.vy[i] = 0;
        } else if (isCellPassable(ux, nextZY)) {
            uyArr[i] = nextZY;
            battlefield.vx[i] = 0;
        }
        const mdx = uxArr[i] - ux;
        const mdy = uyArr[i] - uy;
        if (mdx * mdx + mdy * mdy > 1.6e-9) {
            battlefield.stridePhase[i] += dt * 11.5;
        }
    }
}
