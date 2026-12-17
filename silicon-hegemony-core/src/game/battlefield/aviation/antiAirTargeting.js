/**
 * @file antiAirTargeting.js
 * @description 防空单位（AA_VEHICLE / SAM_VEHICLE）与防空阵地（AA_MG_TURRET / AIR_DEFENSE_SITE）的统一索敌辅助：
 * - 对空严格最高优先级（敌方攻击无人机、空运运输机、在途敌方攻击导弹）；
 * - 射程内无敌方空中目标时，无缝降级锁定地面敌军单位或地面补给车队进行对地打击！
 */

import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getAirConvoyAltitude } from '../battlefieldVehicleBounds.js';

export function getAntiAirMaxRange(kindOrRole, eraIndex = 3) {
    const isSilicon = (eraIndex ?? 3) >= 4;
    if (kindOrRole === WORLD_SITE_KINDS.AIR_DEFENSE_SITE) return isSilicon ? 0.165 : 0.145;
    if (kindOrRole === WORLD_SITE_KINDS.AA_MG_TURRET) return isSilicon ? 0.120 : 0.108;
    if (kindOrRole === BATTLEFIELD_ROLES.SAM_VEHICLE) return isSilicon ? 0.138 : 0.124;
    return isSilicon ? 0.106 : 0.095;
}

export function getAntiAirSiteGroundRange(siteKind, eraIndex = 3) {
    const isSilicon = (eraIndex ?? 3) >= 4;
    if (siteKind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE) return isSilicon ? 0.062 : 0.056;
    return isSilicon ? 0.050 : 0.044;
}

/**
 * 实时检索某坐标/阵营对空射程内最高优先级的敌方空中目标（零额外数组分配，直接复用传入的 out 对象）。
 * 供常规单位攻击步（AA_VEHICLE / SAM_VEHICLE）在对地开火前判定「是否应优先对空」。
 */
export function findPriorityAirTargetInRange(sim, originX, originY, warBits, maxRange, out = null) {
    if (!sim || !warBits || maxRange <= 0) return null;
    const maxRangeSq = maxRange * maxRange;
    let bestScore = Infinity;
    let found = false;
    let bestAirType = 0;
    let bestId = -1;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let bestDist = maxRange;

    const airSorties = sim.airSorties;
    if (Array.isArray(airSorties) && airSorties.length > 0) {
        for (let i = 0; i < airSorties.length; i += 1) {
            const s = airSorties[i];
            if (!s || s.state === 'crashing' || s.z < 0.008) continue;
            if ((warBits & (1 << s.factionIdx)) === 0) continue;
            const dx = s.x - originX;
            const dy = s.y - originY;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            if (d < bestScore) {
                bestScore = d;
                bestDist = d;
                bestAirType = 1;
                bestId = s.id;
                bestX = s.x;
                bestY = s.y;
                bestZ = s.z;
                found = true;
            }
        }
    }

    const convoys = sim.convoys;
    if (Array.isArray(convoys) && convoys.length > 0) {
        for (let i = 0; i < convoys.length; i += 1) {
            const c = convoys[i];
            if (!c || c.mode !== 'air' || c.status === 'boarding' || c.status === 'unloading' || c.status === 'crashing') continue;
            if ((warBits & (1 << c.factionIdx)) === 0) continue;
            const cz = getAirConvoyAltitude(c);
            if (cz < 0.006) continue;
            const dx = c.x - originX;
            const dy = c.y - originY;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            const weight = c.purpose === 'paratroop_drop' ? 0.88 : 1.05;
            const score = d * weight;
            if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                bestAirType = 2;
                bestId = c.id;
                bestX = c.x;
                bestY = c.y;
                bestZ = cz;
                found = true;
            }
        }
    }

    const pool = sim.projectiles;
    if (pool && pool.activeCount > 0) {
        const useSlots = Boolean(pool.activeMissileSlots && pool.activeMissileCount !== undefined);
        const len = useSlots ? pool.activeMissileCount : pool.maxProjectiles;
        for (let k = 0; k < len; k += 1) {
            const p = useSlots ? pool.activeMissileSlots[k] : k;
            if (!pool.alive[p] || (!useSlots && !pool.isMissile[p]) || pool.targetAirType[p] !== 0) continue;
            if (pool.projHp[p] <= 0 || pool.z[p] < 0.0035) continue;
            if ((warBits & (1 << pool.factionIdx[p])) === 0) continue;
            const dx = pool.x[p] - originX;
            const dy = pool.y[p] - originY;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            const score = d * 0.62;
            if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                bestAirType = 3;
                bestId = pool.projId[p];
                bestX = pool.x[p];
                bestY = pool.y[p];
                bestZ = pool.z[p];
                found = true;
            }
        }
    }

    if (!found) return null;
    if (out) {
        out.airType = bestAirType;
        out.id = bestId;
        out.x = bestX;
        out.y = bestY;
        out.z = bestZ;
        out.dist = bestDist;
        return out;
    }
    return { airType: bestAirType, id: bestId, x: bestX, y: bestY, z: bestZ, dist: bestDist };
}

/**
 * 固定防空阵地（AA_MG_TURRET / AIR_DEFENSE_SITE）在射程内无敌方空中目标时的地面索敌（空间哈希 O(1) 近邻查询）。
 */
export function findHostileGroundTargetForSite(sim, sx, sy, warBits, maxRange, out = null) {
    if (!sim || !warBits || maxRange <= 0) return null;
    const hashW = sim.hashW;
    const hashH = sim.hashH;
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const alive = sim.alive;
    const uxArr = sim.x;
    const uyArr = sim.y;
    const vxArr = sim.vx;
    const vyArr = sim.vy;
    const roleArr = sim.role;
    const fIdxArr = sim.factionIdx;
    const maxRangeSq = maxRange * maxRange;

    let bestScore = Infinity;
    let found = false;
    let bestX = 0;
    let bestY = 0;
    let bestVx = 0;
    let bestVy = 0;
    let bestDist = maxRange;

    if (cellHead && nextUnit && hashW > 0 && hashH > 0) {
        const hx = Math.max(0, Math.min(hashW - 1, Math.floor(sx * hashW)));
        const hy = Math.max(0, Math.min(hashH - 1, Math.floor(sy * hashH)));
        const spanX = Math.max(1, Math.ceil(maxRange * hashW));
        const spanY = Math.max(1, Math.ceil(maxRange * hashH));
        const x0 = Math.max(0, hx - spanX);
        const x1 = Math.min(hashW - 1, hx + spanX);
        const y0 = Math.max(0, hy - spanY);
        const y1 = Math.min(hashH - 1, hy + spanY);
        const unitRowLo = sim._unitRowMaskLo;
        const unitRowHi = sim._unitRowMaskHi;
        const useRowMask = Boolean(unitRowLo && unitRowHi);
        const loMask = x0 < 30 ? (((1 << ((x1 < 29 ? x1 : 29) - x0 + 1)) - 1) << x0) : 0;
        const hiStart = x0 > 30 ? x0 - 30 : 0;
        const hiMask = x1 >= 30 ? (((1 << (x1 - 30 - hiStart + 1)) - 1) << hiStart) : 0;

        for (let ny = y0; ny <= y1; ny += 1) {
            if (useRowMask) {
                const mLo = loMask ? (unitRowLo[ny] & loMask) : 0;
                const mHi = hiMask ? (unitRowHi[ny] & hiMask) : 0;
                if ((mLo | mHi) === 0) continue;
            }
            const rowOff = ny * hashW;
            for (let nx = x0; nx <= x1; nx += 1) {
                let u = cellHead[rowOff + nx];
                let checks = 0;
                while (u >= 0 && checks < 28) {
                    checks += 1;
                    if (alive[u] && (warBits & (1 << fIdxArr[u])) !== 0 && (!sim.embarkedFerryId || sim.embarkedFerryId[u] < 0)) {
                        const dx = uxArr[u] - sx;
                        const dy = uyArr[u] - sy;
                        const d2 = dx * dx + dy * dy;
                        if (d2 <= maxRangeSq) {
                            const r = roleArr[u];
                            const isNonComb = r === BATTLEFIELD_ROLES.WORKER || r === BATTLEFIELD_ROLES.CIVILIAN;
                            let weight = isNonComb ? 1.95 : (r === BATTLEFIELD_ROLES.ZOMBIE ? 0.65 : 1.0);
                            if (r === BATTLEFIELD_ROLES.TANK || r === BATTLEFIELD_ROLES.ARTILLERY || r === BATTLEFIELD_ROLES.CHARIOT) {
                                weight = 0.78;
                            }
                            const d = Math.sqrt(d2);
                            const score = d * weight;
                            if (score < bestScore) {
                                bestScore = score;
                                bestDist = d;
                                bestX = uxArr[u];
                                bestY = uyArr[u];
                                bestVx = vxArr ? vxArr[u] : 0;
                                bestVy = vyArr ? vyArr[u] : 0;
                                found = true;
                            }
                        }
                    }
                    u = nextUnit[u];
                }
            }
        }
    }

    // 同时检查地面敌方补给车队/列车/渡轮
    const convoys = sim.convoys;
    if (Array.isArray(convoys) && convoys.length > 0) {
        for (let ci = 0; ci < convoys.length; ci += 1) {
            const cv = convoys[ci];
            if (!cv || cv.mode === 'air' || cv.status === 'crashing' || cv.hp <= 0) continue;
            if ((warBits & (1 << cv.factionIdx)) === 0) continue;
            const dx = cv.x - sx;
            const dy = cv.y - sy;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxRangeSq) continue;
            const d = Math.sqrt(d2);
            const score = d * 1.15;
            if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                bestX = cv.x;
                bestY = cv.y;
                bestVx = Number.isFinite(cv.vx) ? cv.vx : 0;
                bestVy = Number.isFinite(cv.vy) ? cv.vy : 0;
                found = true;
            }
        }
    }

    if (!found) return null;
    if (out) {
        out.x = bestX;
        out.y = bestY;
        out.vx = bestVx;
        out.vy = bestVy;
        out.dist = bestDist;
        return out;
    }
    return { x: bestX, y: bestY, vx: bestVx, vy: bestVy, dist: bestDist };
}
