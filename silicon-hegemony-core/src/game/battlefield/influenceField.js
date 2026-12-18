/**
 * @file influenceField.js
 * @description 零 GC 空间战术影响力场（120×75 网格，Cell-Major 缓存行对齐，2 Hz 增量刷新）：
 * - factionThreat：按 cell * 16 + f 紧致排布，单格全势力共处 1 条 64B L1 缓存行；衰减自动清零杜绝 IEEE-754 非规格化浮点停顿；
 * - artilleryDanger：在途高抛炮弹/投石落点预测场，无在途炮弹时 O(1) 短路零扫描；
 * - chokepointScore：地图加载时预计算一次的山口/海峡咽喉战略得分。
 */

import { getBaseMapRaster } from '../sovereignty/sovereigntyRaster.js';
import { PROJECTILE_KINDS } from './projectilePool.js';

export const INF_W = 120;
export const INF_H = 75;
export const INF_CELLS = INF_W * INF_H;
export const MAX_INF_FACTIONS = 16;

// 全部 16 个兵种槽位的火力威胁辐射权重
const ROLE_THREAT_WEIGHT = new Float32Array([
    1.0,  // 0: RIFLEMAN
    1.75, // 1: MG_TROOPER
    3.6,  // 2: TANK
    3.2,  // 3: ARTILLERY
    1.9,  // 4: AA_VEHICLE
    0.55, // 5: PIONEER
    1.4,  // 6: CAPTAIN
    0.05, // 7: WORKER
    0.02, // 8: CIVILIAN
    0.72, // 9: MILITIA
    0.95, // 10: ARCHER
    2.4,  // 11: CHARIOT
    2.1,  // 12: ROCKET_TROOPER
    1.55, // 13: VANGUARD
    2.0,  // 14: SAM_VEHICLE
    1.45, // 15: ZOMBIE
]);

const ERA_THREAT_MULT = new Float32Array([0.62, 0.80, 0.94, 1.08, 1.32]);
const CHOKE_DIR_X = new Int8Array([1, 0, 1, 1]);
const CHOKE_DIR_Y = new Int8Array([0, 1, 1, -1]);

export class TacticalInfluenceField {
    constructor() {
        this.width = INF_W;
        this.height = INF_H;
        // Cell-Major 布局：cell * MAX_INF_FACTIONS + f，单格 16 个势力共占 64 字节 = 1 条 L1 缓存行
        this.factionThreat = new Float32Array(INF_CELLS * MAX_INF_FACTIONS);
        // 在途高抛炮弹/投石弹着危险场（0..3）
        this.artilleryDanger = new Float32Array(INF_CELLS);
        this._hasArtilleryDanger = false;
        // 地形山口咽喉战略得分场（0..1，每图仅算一次）
        this.chokepointScore = new Float32Array(INF_CELLS);
        this._chokepointMapRef = null;
        // 活跃非零威胁格索引表（避免 144,000 次全阵衰减扫描空海域/荒野）
        this._activeThreatCells = new Int32Array(INF_CELLS);
        this._activeThreatCellMask = new Uint8Array(INF_CELLS);
        this._activeThreatCellCount = 0;
        this.revision = 0;
    }

    ensureChokepoints(campaignMap) {
        if (!campaignMap || this._chokepointMapRef === campaignMap) return;
        this._chokepointMapRef = campaignMap;
        this.chokepointScore.fill(0);
        const raster = getBaseMapRaster(campaignMap);
        if (!raster?.regionGrid) return;

        const RW = raster.width;
        const RH = raster.height;
        const regionGrid = raster.regionGrid;
        const mountainMask = raster.mountainMask;
        const mountainDist = raster.mountainDist;
        const seaDist = raster.seaDist;
        const hasSea = Boolean(raster.hasSea);

        for (let iy = 2; iy < INF_H - 2; iy += 1) {
            const gy = Math.min(RH - 1, Math.floor(((iy + 0.5) / INF_H) * RH));
            const rowOff = iy * INF_W;
            for (let ix = 2; ix < INF_W - 2; ix += 1) {
                const gx = Math.min(RW - 1, Math.floor(((ix + 0.5) / INF_W) * RW));
                const rIdx = gy * RW + gx;
                if (regionGrid[rIdx] < 0 || mountainMask?.[rIdx]) continue;
                const mD = mountainDist ? mountainDist[rIdx] : 12;
                const sD = (hasSea && seaDist) ? seaDist[rIdx] : 12;
                const minObs = mD < sD ? mD : sD;
                if (minObs < 2 || minObs > 6) continue;

                let pinchScore = 0;
                for (let d = 0; d < 4; d += 1) {
                    const dx = CHOKE_DIR_X[d];
                    const dy = CHOKE_DIR_Y[d];
                    let distPos = 10;
                    let distNeg = 10;
                    for (let step = 1; step <= 8; step += 1) {
                        const px = gx + dx * step;
                        const py = gy + dy * step;
                        if (px < 0 || px >= RW || py < 0 || py >= RH || regionGrid[py * RW + px] < 0 || mountainMask?.[py * RW + px]) {
                            distPos = step;
                            break;
                        }
                    }
                    for (let step = 1; step <= 8; step += 1) {
                        const nx = gx - dx * step;
                        const ny = gy - dy * step;
                        if (nx < 0 || nx >= RW || ny < 0 || ny >= RH || regionGrid[ny * RW + nx] < 0 || mountainMask?.[ny * RW + nx]) {
                            distNeg = step;
                            break;
                        }
                    }
                    const span = distPos + distNeg;
                    if (span >= 4 && span <= 12) {
                        const s = Math.max(0, 1 - (span - 4) / 9);
                        if (s > pinchScore) pinchScore = s;
                    }
                }
                if (pinchScore > 0.15) {
                    this.chokepointScore[rowOff + ix] = pinchScore;
                }
            }
        }
    }

    _depositThreatCell(cell, fi, val) {
        const off = (cell << 4) + fi;
        this.factionThreat[off] += val;
        if (!this._activeThreatCellMask[cell]) {
            this._activeThreatCellMask[cell] = 1;
            this._activeThreatCells[this._activeThreatCellCount] = cell;
            this._activeThreatCellCount += 1;
        }
    }

    /**
     * 2 Hz 刷新全图火力威胁场与在途炮弹落点危险场（零 GC，仅衰减活跃热区格并清零微小值杜绝次正规数！）。
     */
    update(sim, state) {
        if (!sim) return;
        if (state?.campaignMap) {
            this.ensureChokepoints(state.campaignMap);
        }
        const fCount = Math.min(MAX_INF_FACTIONS, sim.factionIds.length);
        const threat = this.factionThreat;

        // 仅衰减上一拍活跃的非零热力格（通常仅 200~1200 格，比全阵 144,000 次循环快 15× 且绝不产生 IEEE-754 非规格化数！）
        const activeCells = this._activeThreatCells;
        const activeMask = this._activeThreatCellMask;
        let nextActiveCount = 0;
        for (let k = 0; k < this._activeThreatCellCount; k += 1) {
            const cell = activeCells[k];
            const base = cell << 4;
            let anyNonZero = false;
            for (let f = 0; f < fCount; f += 1) {
                const v = threat[base + f] * 0.35;
                if (v < 1e-4) {
                    threat[base + f] = 0;
                } else {
                    threat[base + f] = v;
                    anyNonZero = true;
                }
            }
            if (anyNonZero) {
                activeCells[nextActiveCount] = cell;
                nextActiveCount += 1;
            } else {
                activeMask[cell] = 0;
            }
        }
        this._activeThreatCellCount = nextActiveCount;

        if (this._hasArtilleryDanger) {
            this.artilleryDanger.fill(0);
            this._hasArtilleryDanger = false;
        }

        const aliveIndices = sim.aliveIndices;
        const aliveLen = sim.aliveListLen > 0 ? sim.aliveListLen : sim.capacity;
        const useCompact = Boolean(aliveIndices && sim.aliveListLen > 0);
        const alive = sim.alive;
        const role = sim.role;
        const unitEra = sim.unitEra;
        const factionIdx = sim.factionIdx;
        const uxArr = sim.x;
        const uyArr = sim.y;

        for (let ai = 0; ai < aliveLen; ai += 1) {
            const i = useCompact ? aliveIndices[ai] : ai;
            if (!alive[i]) continue;
            const fi = factionIdx[i];
            if (fi >= fCount) continue;
            const rCode = role[i];
            const baseW = rCode < 16 ? ROLE_THREAT_WEIGHT[rCode] : 0.5;
            if (baseW < 0.1) continue;
            const eIdx = unitEra ? unitEra[i] : 3;
            const eraM = ERA_THREAT_MULT[eIdx > 4 ? 4 : eIdx];
            const weight = baseW * eraM;
            let ix = (uxArr[i] * INF_W) | 0;
            let iy = (uyArr[i] * INF_H) | 0;
            if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
            if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;

            const centerCell = iy * INF_W + ix;
            const wCross = weight * 0.52;
            const wDiag = weight * 0.28;
            this._depositThreatCell(centerCell, fi, weight);
            if (ix > 0) this._depositThreatCell(centerCell - 1, fi, wCross);
            if (ix + 1 < INF_W) this._depositThreatCell(centerCell + 1, fi, wCross);
            if (iy > 0) this._depositThreatCell(centerCell - INF_W, fi, wCross);
            if (iy + 1 < INF_H) this._depositThreatCell(centerCell + INF_W, fi, wCross);
            if (ix > 0 && iy > 0) this._depositThreatCell(centerCell - INF_W - 1, fi, wDiag);
            if (ix + 1 < INF_W && iy > 0) this._depositThreatCell(centerCell - INF_W + 1, fi, wDiag);
            if (ix > 0 && iy + 1 < INF_H) this._depositThreatCell(centerCell + INF_W - 1, fi, wDiag);
            if (ix + 1 < INF_W && iy + 1 < INF_H) this._depositThreatCell(centerCell + INF_W + 1, fi, wDiag);
        }

        // 在途高抛火炮榴弹 / 投石巨石提前标注落点危险区（走紧凑 activeSlots，无炮弹零开销）
        const pool = sim.projectiles;
        if (pool && pool.activeCount > 0) {
            const dang = this.artilleryDanger;
            const useActive = Boolean(pool.activeSlots && pool.activeSlotCount > 0);
            const pLen = useActive ? pool.activeSlotCount : pool.maxProjectiles;
            for (let pi = 0; pi < pLen; pi += 1) {
                const p = useActive ? pool.activeSlots[pi] : pi;
                if (!pool.alive[p]) continue;
                const pk = pool.kind[p];
                if (pk !== PROJECTILE_KINDS.ARTILLERY_SHELL && pk !== PROJECTILE_KINDS.BOULDER) continue;
                const remT = Math.max(0.05, Math.min(1.8, (pool.maxLifeSec[p] || 1.0) - (pool.ageSec[p] || 0)));
                const predX = Math.max(0.01, Math.min(0.99, pool.x[p] + pool.vx[p] * remT * 0.85));
                const predY = Math.max(0.01, Math.min(0.99, pool.y[p] + pool.vy[p] * remT * 0.85));
                let ix = (predX * INF_W) | 0;
                let iy = (predY * INF_H) | 0;
                if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
                if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;
                this._hasArtilleryDanger = true;
                for (let dy = -2; dy <= 2; dy += 1) {
                    const ny = iy + dy;
                    if (ny < 0 || ny >= INF_H) continue;
                    const rowOff = ny * INF_W;
                    const dy2 = dy * dy;
                    for (let dx = -2; dx <= 2; dx += 1) {
                        const d2 = dx * dx + dy2;
                        if (d2 > 4) continue;
                        const nx = ix + dx;
                        if (nx < 0 || nx >= INF_W) continue;
                        dang[rowOff + nx] += (1.6 - d2 * 0.30);
                    }
                }
            }
        }
        this.revision += 1;
    }

    sampleEnemyThreat(myFIdx, warMask, fCount, px, py) {
        let bits = (warMask & ((1 << Math.min(MAX_INF_FACTIONS, fCount)) - 1)) & ~(1 << myFIdx);
        if (bits === 0) return 0;
        let ix = (px * INF_W) | 0;
        let iy = (py * INF_H) | 0;
        if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
        if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;
        const base = (iy * INF_W + ix) << 4;
        const threat = this.factionThreat;
        let sum = 0;
        while (bits !== 0) {
            const lsb = bits & -bits;
            const f = 31 - Math.clz32(lsb);
            sum += threat[base + f];
            bits ^= lsb;
        }
        return sum;
    }

    sampleFriendlySupport(myFIdx, px, py) {
        if (myFIdx < 0 || myFIdx >= MAX_INF_FACTIONS) return 0;
        let ix = (px * INF_W) | 0;
        let iy = (py * INF_H) | 0;
        if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
        if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;
        return this.factionThreat[((iy * INF_W + ix) << 4) + myFIdx];
    }

    /**
     * 探测来袭炮击危险区并输出最佳外撤规避点（无炮火时 O(1) 短路返回 false）。
     */
    sampleArtilleryEscape(px, py, out) {
        if (!this._hasArtilleryDanger) return false;
        let ix = (px * INF_W) | 0;
        let iy = (py * INF_H) | 0;
        if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
        if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;
        const dang = this.artilleryDanger;
        const curDang = dang[iy * INF_W + ix];
        if (curDang < 0.32) return false;

        let bestDang = curDang;
        let bestX = px;
        let bestY = py;
        const invW = 1 / INF_W;
        const invH = 1 / INF_H;
        for (let dy = -2; dy <= 2; dy += 1) {
            const ny = iy + dy;
            if (ny < 0 || ny >= INF_H) continue;
            const rowOff = ny * INF_W;
            for (let dx = -2; dx <= 2; dx += 1) {
                if (dx === 0 && dy === 0) continue;
                const nx = ix + dx;
                if (nx < 0 || nx >= INF_W) continue;
                const d = dang[rowOff + nx];
                if (d < bestDang) {
                    bestDang = d;
                    bestX = (nx + 0.5) * invW;
                    bestY = (ny + 0.5) * invH;
                }
            }
        }
        out.x = bestX;
        out.y = bestY;
        return true;
    }

    /**
     * 智能侧翼包抄走廊采样：比较正面直冲 vs 左/右 58° 翼侧的敌方火力暴露度；
     * 若某侧翼威胁比正面低 22% 以上，输出侧翼包抄目标点并返 true！
     */
    sampleFlankVector(myFIdx, warMask, fCount, px, py, tgtX, tgtY, sideBias, out) {
        const dx = tgtX - px;
        const dy = tgtY - py;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.000064) return false;
        const dist = Math.sqrt(d2);
        const invDist = 1 / dist;
        const ux = dx * invDist;
        const uy = dy * invDist;
        const probe = Math.min(0.022, Math.max(0.011, dist * 0.52));

        const frontX = px + ux * probe;
        const frontY = py + uy * probe;
        const frontThreat = this.sampleEnemyThreat(myFIdx, warMask, fCount, frontX, frontY);
        if (frontThreat < 1.15) return false;

        const cA = 0.53;
        const sA = 0.848;
        const lx = Math.max(0.01, Math.min(0.99, px + (ux * cA - uy * sA) * probe));
        const ly = Math.max(0.01, Math.min(0.99, py + (ux * sA + uy * cA) * probe));
        const rx = Math.max(0.01, Math.min(0.99, px + (ux * cA + uy * sA) * probe));
        const ry = Math.max(0.01, Math.min(0.99, py + (-ux * sA + uy * cA) * probe));

        const lThreat = this.sampleEnemyThreat(myFIdx, warMask, fCount, lx, ly) + (sideBias < 0 ? 0.12 : 0);
        const rThreat = this.sampleEnemyThreat(myFIdx, warMask, fCount, rx, ry) + (sideBias > 0 ? 0.12 : 0);
        const bestThreat = lThreat < rThreat ? lThreat : rThreat;

        if (bestThreat < frontThreat * 0.78) {
            if (lThreat <= rThreat) {
                out.x = lx;
                out.y = ly;
            } else {
                out.x = rx;
                out.y = ry;
            }
            return true;
        }
        return false;
    }

    /**
     * 安全撤退梯度采样（向敌方火力最弱且友军支援最强的相邻格撤退，供溃逃与重伤回撤使用）。
     */
    sampleSafeRetreatGradient(myFIdx, warMask, fCount, px, py, out) {
        let ix = (px * INF_W) | 0;
        let iy = (py * INF_H) | 0;
        if (ix < 0) ix = 0; else if (ix >= INF_W) ix = INF_W - 1;
        if (iy < 0) iy = 0; else if (iy >= INF_H) iy = INF_H - 1;
        let bestScore = -1e9;
        let bestX = px;
        let bestY = py;
        const enemyMask = (warMask & ((1 << Math.min(MAX_INF_FACTIONS, fCount)) - 1)) & ~(1 << myFIdx);
        const threat = this.factionThreat;
        const dang = this.artilleryDanger;
        const hasArty = this._hasArtilleryDanger;
        const invW = 1 / INF_W;
        const invH = 1 / INF_H;

        for (let dy = -2; dy <= 2; dy += 2) {
            const ny = iy + dy;
            if (ny < 0 || ny >= INF_H) continue;
            const rowOff = ny * INF_W;
            for (let dx = -2; dx <= 2; dx += 2) {
                if (dx === 0 && dy === 0) continue;
                const nx = ix + dx;
                if (nx < 0 || nx >= INF_W) continue;
                const cell = rowOff + nx;
                const base = cell << 4;
                let eThreat = 0;
                let bits = enemyMask;
                while (bits !== 0) {
                    const lsb = bits & -bits;
                    eThreat += threat[base + (31 - Math.clz32(lsb))];
                    bits ^= lsb;
                }
                const fSup = myFIdx < MAX_INF_FACTIONS ? threat[base + myFIdx] : 0;
                const score = fSup * 0.45 - eThreat * 1.6 - (hasArty ? dang[cell] * 3.0 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    bestX = (nx + 0.5) * invW;
                    bestY = (ny + 0.5) * invH;
                }
            }
        }
        out.x = bestX;
        out.y = bestY;
        return bestX !== px || bestY !== py;
    }

    /**
     * 供 L2 本地战略 AI 搜索敌我之间的天然山口咽喉筑垒点。
     */
    findBestChokepointNear(originX, originY, towardX, towardY, maxDist = 0.14) {
        if (!Number.isFinite(originX) || !Number.isFinite(originY)) return null;
        let bestScore = 0.25;
        let bestPt = null;
        const cx = Math.floor(originX * INF_W);
        const cy = Math.floor(originY * INF_H);
        const radX = Math.max(4, Math.ceil(maxDist * INF_W));
        const radY = Math.max(4, Math.ceil(maxDist * INF_H));
        const hasDir = Number.isFinite(towardX) && Number.isFinite(towardY);
        const dirX = hasDir ? towardX - originX : 0;
        const dirY = hasDir ? towardY - originY : 0;
        const dirLen = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
        const maxDistSq = maxDist * maxDist;
        const invW = 1 / INF_W;
        const invH = 1 / INF_H;
        const invMaxDistScaled = 1 / (maxDist * 1.45);
        const y0 = Math.max(2, cy - radY);
        const y1 = Math.min(INF_H - 3, cy + radY);
        const x0 = Math.max(2, cx - radX);
        const x1 = Math.min(INF_W - 3, cx + radX);

        for (let iy = y0; iy <= y1; iy += 1) {
            const rowOff = iy * INF_W;
            const py = (iy + 0.5) * invH;
            const dpy = py - originY;
            const dpy2 = dpy * dpy;
            for (let ix = x0; ix <= x1; ix += 1) {
                const choke = this.chokepointScore[rowOff + ix];
                if (choke < 0.25) continue;
                const px = (ix + 0.5) * invW;
                const dpx = px - originX;
                const d2 = dpx * dpx + dpy2;
                if (d2 < 0.000484 || d2 > maxDistSq) continue;
                const d = Math.sqrt(d2);
                let alignBoost = 1.0;
                if (hasDir) {
                    const dot = (dpx * dirX + dpy * dirY) / (d * dirLen);
                    if (dot < -0.15) continue;
                    alignBoost = 0.75 + (dot > 0 ? dot : 0) * 0.55;
                }
                const score = choke * alignBoost * (1.0 - d * invMaxDistScaled);
                if (score > bestScore) {
                    bestScore = score;
                    bestPt = [px, py, choke];
                }
            }
        }
        return bestPt;
    }
}
