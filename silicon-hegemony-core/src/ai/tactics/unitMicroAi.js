/**
 * @file unitMicroAi.js
 * @description 零 GC 个体 Utility AI 简明黑板与 Squad Micro-AI 小队微战术引擎：
 * - 4 Hz 错峰效用评分（避免 1400+ 单位每帧全量扫描，稳守 60 FPS 预算）；
 * - 地形与掩体采样：自动寻找森林树冠、友方工事/建筑外缘、友方坦克装甲侧翼与背靠山脚掩体，并写入真实减伤率 coverBonus；
 * - 步坦协同护翼：步兵以附近己方坦克为移动中心维持左右 35°~65° 护翼伴随站位；
 * - 交替跃进（Bounding Overwatch）：军团交火推进时分 A/B 两组按 2.8s 节拍轮换火力压制与跃进抢点；
 * - 炮火压制散开与军团长吹哨稳线：高 suppression 自动扇形散开卧倒防团灭，军团长吹哨清减压制并爆发鼓舞金环。
 */

import {
    CONTINUOUS_BIOME,
} from '../../game/sovereignty/sovereigntyRaster.js';
import {
    BATTLEFIELD_ROLES,
    SQUAD_MICRO_ROLES,
    UNIT_INTENT_KINDS,
    UNIT_ORDER_MODES,
    UNIT_TRAITS,
} from '../../game/battlefield/battlefieldCatalog.js';
import { IMPACT_KINDS } from '../../game/battlefield/projectilePool.js';

// 预分配 6 方向单位向量（零 GC 掩体抽样）
const COVER_DIRS_X = new Float32Array([1.0, 0.5, -0.5, -1.0, -0.5, 0.5]);
const COVER_DIRS_Y = new Float32Array([0.0, 0.8660254, 0.8660254, 0.0, -0.8660254, -0.8660254]);

// 意图优先级表（高优先级事件如压制/吹哨/断弹可覆盖低优先级的聊天/劳作提示）
const INTENT_PRIORITY = new Uint8Array([
    0, // NONE
    4, // ALERT_ENEMY
    5, // SUPPRESSED
    3, // TAKE_COVER
    2, // WORK_BUILD
    2, // HARVEST_FARM
    1, // SOCIAL_CHAT
    5, // RALLY_PROMOTE
    4, // LOW_AMMO
]);

// 零分配返回缓冲，供 evaluateCombatUtility 单线程顺序读取
const _utilityOut = {
    action: 0, // 0=default, 1=move_to_target, 2=hold_in_cover, 3=scatter_prone
    targetX: 0,
    targetY: 0,
    speedMult: 0,
};
const _infProbeOut = { x: 0, y: 0 };

export const UTILITY_ACTIONS = Object.freeze({
    DEFAULT: 0,
    MOVE_TO_TARGET: 1,
    HOLD_IN_COVER: 2,
    SCATTER_PRONE: 3,
});

/**
 * 向个体黑板发射一条微型意图标脉冲（带优先级与防闪烁保护）。
 */
export function emitUnitIntent(sim, unitIdx, intentKind, durationSec = 1.65, force = false) {
    if (!sim?.intentKind || unitIdx < 0 || unitIdx >= sim.capacity) return;
    if (intentKind <= UNIT_INTENT_KINDS.NONE) return;
    const curKind = sim.intentKind[unitIdx];
    const curTimer = sim.intentTimer[unitIdx];
    if (!force && curTimer > 0.25 && curKind !== UNIT_INTENT_KINDS.NONE) {
        if (curKind === intentKind && curTimer > durationSec * 0.45) {
            return;
        }
        if (INTENT_PRIORITY[intentKind] < INTENT_PRIORITY[curKind]) {
            return;
        }
    }
    sim.intentKind[unitIdx] = intentKind;
    sim.intentTimer[unitIdx] = durationSec;
}

/**
 * 评估指定坐标处的即时静态掩体减伤率（0..0.35）：
 * - 森林树冠隐蔽：+0.22
 * - 贴近己方建筑/工事：+0.34
 * - 贴近己方坦克装甲侧后：+0.26
 * - 背靠山脚侧翼掩护：+0.12
 */
const COVER_SAMPLE_RADII = new Float32Array([0.0095, 0.0175]);

export function computeStaticCoverBonusAt(sim, raster, unitIdx, px, py, myFIdx, hx, hy) {
    let bonus = 0;
    if (raster) {
        const RW = raster.width;
        const RH = raster.height;
        let gx = (px * RW) | 0;
        let gy = (py * RH) | 0;
        if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
        if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
        const idx = gy * RW + gx;
        if (raster.biomeGrid && raster.biomeGrid[idx] === CONTINUOUS_BIOME.FOREST) {
            bonus = 0.22;
        }
        if (raster.mountainDist && raster.mountainDist[idx] === 2 && bonus < 0.12) {
            bonus = 0.12;
        }
    }

    // 邻近己方建筑/碉堡掩体（3x3 空间哈希 O(1)）
    if (sim._siteCount > 0 && sim._siteCellHead) {
        const siteCellHead = sim._siteCellHead;
        const siteNext = sim._siteNext;
        const siteX = sim._siteX;
        const siteY = sim._siteY;
        const siteOwnerFIdx = sim._siteOwnerFIdx;
        const hashW = sim.hashW;
        const hashH = sim.hashH;
        for (let dy = -1; dy <= 1; dy += 1) {
            const ny = hy + dy;
            if (ny < 0 || ny >= hashH) continue;
            const rowOff = ny * hashW;
            for (let dx = -1; dx <= 1; dx += 1) {
                const nx = hx + dx;
                if (nx < 0 || nx >= hashW) continue;
                let sIdx = siteCellHead[rowOff + nx];
                while (sIdx >= 0) {
                    if (siteOwnerFIdx[sIdx] === myFIdx && !sim._siteIsFieldCover?.[sIdx]) {
                        const sdx = siteX[sIdx] - px;
                        const sdy = siteY[sIdx] - py;
                        if (sdx * sdx + sdy * sdy <= 0.013 * 0.013) {
                            bonus = Math.max(bonus, 0.34);
                            return bonus;
                        }
                    }
                    sIdx = siteNext[sIdx];
                }
            }
        }
    }

    // 邻近己方坦克装甲掩护
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const hashW = sim.hashW;
    const hashH = sim.hashH;
    for (let dy = -1; dy <= 1; dy += 1) {
        const ny = hy + dy;
        if (ny < 0 || ny >= hashH) continue;
        const rowOff = ny * hashW;
        for (let dx = -1; dx <= 1; dx += 1) {
            const nx = hx + dx;
            if (nx < 0 || nx >= hashW) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (j !== unitIdx && sim.alive[j] && sim.factionIdx[j] === myFIdx && sim.role[j] === BATTLEFIELD_ROLES.TANK) {
                    const tdx = sim.x[j] - px;
                    const tdy = sim.y[j] - py;
                    if (tdx * tdx + tdy * tdy <= 0.011 * 0.011) {
                        bonus = Math.max(bonus, 0.26);
                        return bonus;
                    }
                }
                j = nextUnit[j];
            }
        }
    }
    return bonus;
}

/**
 * 为步兵寻找半径 0.026 内最合适的同势力护翼坦克，返回坦克槽位（找不到返回 -1）。
 */
export function findNearestEscortTank(sim, unitIdx, myFIdx, ux, uy, hx, hy) {
    const curTank = sim.escortTankIdx[unitIdx];
    if (
        curTank >= 0
        && curTank < sim.capacity
        && sim.alive[curTank]
        && sim.factionIdx[curTank] === myFIdx
        && sim.role[curTank] === BATTLEFIELD_ROLES.TANK
    ) {
        const cdx = sim.x[curTank] - ux;
        const cdy = sim.y[curTank] - uy;
        if (cdx * cdx + cdy * cdy <= 0.032 * 0.032) {
            return curTank;
        }
    }

    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const hashW = sim.hashW;
    const hashH = sim.hashH;
    const myCorps = sim.corpsId[unitIdx];
    let bestTank = -1;
    let bestD2 = 0.026 * 0.026;

    for (let dy = -1; dy <= 1; dy += 1) {
        const ny = hy + dy;
        if (ny < 0 || ny >= hashH) continue;
        const rowOff = ny * hashW;
        for (let dx = -1; dx <= 1; dx += 1) {
            const nx = hx + dx;
            if (nx < 0 || nx >= hashW) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (j !== unitIdx && sim.alive[j] && sim.factionIdx[j] === myFIdx && sim.role[j] === BATTLEFIELD_ROLES.TANK) {
                    const tdx = sim.x[j] - ux;
                    const tdy = sim.y[j] - uy;
                    let d2 = tdx * tdx + tdy * tdy;
                    if (myCorps >= 0 && sim.corpsId[j] === myCorps) {
                        d2 *= 0.65;
                    }
                    if (d2 < bestD2) {
                        bestD2 = d2;
                        bestTank = j;
                    }
                }
                j = nextUnit[j];
            }
        }
    }
    sim.escortTankIdx[unitIdx] = bestTank;
    return bestTank;
}

/**
 * 在半径 0.018 内以 6 方向零 GC 采样最优战术掩体（森林 / 己方建筑 / 山脚 / 坦克后侧），写入 sim.coverX/Y/Bonus。
 */
export function sampleTacticalCoverSpot(sim, raster, isCellPassable, unitIdx, ux, uy, threatX, threatY, myFIdx, hx, hy) {
    const RW = raster.width;
    const RH = raster.height;
    const biomeGrid = raster.biomeGrid;
    const mtnDist = raster.mountainDist;
    const seaDist = raster.seaDist;
    const hasSea = Boolean(raster.hasSea);

    const awayDx = ux - threatX;
    const awayDy = uy - threatY;
    const awayLen = Math.max(1e-4, Math.sqrt(awayDx * awayDx + awayDy * awayDy));
    const awayNx = awayDx / awayLen;
    const awayNy = awayDy / awayLen;

    // 1. 先给当前位置评分
    const curBonus = computeStaticCoverBonusAt(sim, raster, unitIdx, ux, uy, myFIdx, hx, hy);
    let bestScore = curBonus * 1.35 + 0.05;
    let bestX = ux;
    let bestY = uy;
    let bestBonus = curBonus;

    // 2. 6 方向两圈距离 (0.0095, 0.0175) 抽样评估森林/山脚/远离威胁点
    for (let ri = 0; ri < 2; ri += 1) {
        const rad = COVER_SAMPLE_RADII[ri];
        for (let d = 0; d < 6; d += 1) {
            const cx = ux + COVER_DIRS_X[d] * rad;
            const cy = uy + COVER_DIRS_Y[d] * rad;
            if (!isCellPassable(cx, cy)) continue;
            let gx = (cx * RW) | 0;
            let gy = (cy * RH) | 0;
            if (gx < 0) gx = 0; else if (gx >= RW) gx = RW - 1;
            if (gy < 0) gy = 0; else if (gy >= RH) gy = RH - 1;
            const gIdx = gy * RW + gx;
            if (mtnDist && mtnDist[gIdx] < 2) continue;
            if (hasSea && seaDist && seaDist[gIdx] < 2) continue;

            let candBonus = 0;
            if (biomeGrid && biomeGrid[gIdx] === CONTINUOUS_BIOME.FOREST) {
                candBonus = 0.22;
            } else if (mtnDist && mtnDist[gIdx] === 2) {
                candBonus = 0.12;
            }
            if (candBonus <= 0 && ri === 1) continue;

            const dotAway = COVER_DIRS_X[d] * awayNx + COVER_DIRS_Y[d] * awayNy;
            const score = candBonus * 1.45 + dotAway * 0.09 - rad * 2.2;
            if (score > bestScore) {
                bestScore = score;
                bestX = cx;
                bestY = cy;
                bestBonus = candBonus;
            }
        }
    }

    // 3. 若周边存在己方建筑/碉堡，也作为高分掩体候选（取背敌侧外沿）
    if (sim._siteCount > 0 && sim._siteCellHead) {
        const siteCellHead = sim._siteCellHead;
        const siteNext = sim._siteNext;
        const siteX = sim._siteX;
        const siteY = sim._siteY;
        const siteOwnerFIdx = sim._siteOwnerFIdx;
        for (let dy = -1; dy <= 1; dy += 1) {
            const ny = hy + dy;
            if (ny < 0 || ny >= sim.hashH) continue;
            const rowOff = ny * sim.hashW;
            for (let dx = -1; dx <= 1; dx += 1) {
                const nx = hx + dx;
                if (nx < 0 || nx >= sim.hashW) continue;
                let sIdx = siteCellHead[rowOff + nx];
                while (sIdx >= 0) {
                    if (siteOwnerFIdx[sIdx] === myFIdx && !sim._siteIsFieldCover?.[sIdx]) {
                        const sx = siteX[sIdx] + awayNx * 0.0052;
                        const sy = siteY[sIdx] + awayNy * 0.0052;
                        const sdx = sx - ux;
                        const sdy = sy - uy;
                        const sd2 = sdx * sdx + sdy * sdy;
                        if (sd2 <= 0.000676 && isCellPassable(sx, sy)) {
                            const sd = Math.sqrt(sd2);
                            const score = 0.34 * 1.45 - sd * 3.0;
                            if (score > bestScore) {
                                bestScore = score;
                                bestX = sx;
                                bestY = sy;
                                bestBonus = 0.34;
                            }
                        }
                    }
                    sIdx = siteNext[sIdx];
                }
            }
        }
    }

    sim.coverX[unitIdx] = bestX;
    sim.coverY[unitIdx] = bestY;
    sim.coverBonus[unitIdx] = curBonus;
    return bestBonus > curBonus + 0.04 ? bestBonus : 0;
}

/**
 * 军团长吹哨稳线检查：当周围 0.032 内有 >= 3 名友军处于压制或低士气时，吹哨鼓舞！
 */
export function tryCaptainRallyWhistle(sim, capIdx, myFIdx, ux, uy, hx, hy) {
    if (sim.captainWhistleAge[capIdx] < 8.0) return false;
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const hashW = sim.hashW;
    const hashH = sim.hashH;

    let stressedCount = 0;
    for (let dy = -2; dy <= 2; dy += 1) {
        const ny = hy + dy;
        if (ny < 0 || ny >= hashH) continue;
        const rowOff = ny * hashW;
        for (let dx = -2; dx <= 2; dx += 1) {
            const nx = hx + dx;
            if (nx < 0 || nx >= hashW) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (j !== capIdx && sim.alive[j] && sim.factionIdx[j] === myFIdx) {
                    const ddx = sim.x[j] - ux;
                    const ddy = sim.y[j] - uy;
                    if (ddx * ddx + ddy * ddy <= 0.034 * 0.034) {
                        if (sim.suppression[j] >= 0.38 || sim.morale[j] < 0.68) {
                            stressedCount += 1;
                            if (stressedCount >= 3) break;
                        }
                    }
                }
                j = nextUnit[j];
            }
            if (stressedCount >= 3) break;
        }
        if (stressedCount >= 3) break;
    }

    if (stressedCount < 3) return false;

    // 执行吹哨：清减周边 0.042 范围友军 55% 压制、恢复士气 +0.22，并触发金色光环脉冲！
    sim.captainWhistleAge[capIdx] = 0.0;
    emitUnitIntent(sim, capIdx, UNIT_INTENT_KINDS.RALLY_PROMOTE, 2.2, true);
    sim.projectiles?.spawnImpact({
        kind: IMPACT_KINDS.RESUPPLY,
        factionIdx: myFIdx,
        x: ux,
        y: uy,
        z: 0.004,
        duration: 0.72,
        radius: 0.018,
    });

    for (let dy = -2; dy <= 2; dy += 1) {
        const ny = hy + dy;
        if (ny < 0 || ny >= hashH) continue;
        const rowOff = ny * hashW;
        for (let dx = -2; dx <= 2; dx += 1) {
            const nx = hx + dx;
            if (nx < 0 || nx >= hashW) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (sim.alive[j] && sim.factionIdx[j] === myFIdx) {
                    const ddx = sim.x[j] - ux;
                    const ddy = sim.y[j] - uy;
                    if (ddx * ddx + ddy * ddy <= 0.042 * 0.042) {
                        sim.suppression[j] *= 0.45;
                        sim.morale[j] = Math.min(1.0, sim.morale[j] + 0.22);
                        sim.fatigue[j] = Math.max(0, sim.fatigue[j] - 0.15);
                    }
                }
                j = nextUnit[j];
            }
        }
    }
    return true;
}

/**
 * 战友阵亡情绪传染（由 killUnit 调用）：让近邻 0.022 内的同阵营单位士气震动并记住威胁方向。
 */
export function propagateComradeFallShock(sim, deadIdx, deadFIdx, dx0, dy0, deadRole = -1, deadVetRank = 0) {
    if (!sim?.cellHead || !sim.suppression) return;
    const hx = Math.max(0, Math.min(sim.hashW - 1, Math.floor(dx0 * sim.hashW)));
    const hy = Math.max(0, Math.min(sim.hashH - 1, Math.floor(dy0 * sim.hashH)));
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const tx = sim.lastThreatAge[deadIdx] < 4.0 ? sim.lastThreatX[deadIdx] : dx0;
    const ty = sim.lastThreatAge[deadIdx] < 4.0 ? sim.lastThreatY[deadIdx] : dy0;
    const isLeaderLoss = deadRole === BATTLEFIELD_ROLES.CAPTAIN || deadVetRank >= 2;
    const shockMult = isLeaderLoss ? 2.25 : 1.0;
    const radius2 = isLeaderLoss ? (0.032 * 0.032) : (0.022 * 0.022);

    for (let dy = -1; dy <= 1; dy += 1) {
        const ny = hy + dy;
        if (ny < 0 || ny >= sim.hashH) continue;
        const rowOff = ny * sim.hashW;
        for (let dx = -1; dx <= 1; dx += 1) {
            const nx = hx + dx;
            if (nx < 0 || nx >= sim.hashW) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (j !== deadIdx && sim.alive[j] && sim.factionIdx[j] === deadFIdx) {
                    const ddx = sim.x[j] - dx0;
                    const ddy = sim.y[j] - dy0;
                    if (ddx * ddx + ddy * ddy <= radius2) {
                        const r = sim.role[j];
                        const isArmored = r === BATTLEFIELD_ROLES.TANK
                            || r === BATTLEFIELD_ROLES.CHARIOT
                            || r === BATTLEFIELD_ROLES.ARTILLERY
                            || r === BATTLEFIELD_ROLES.AA_VEHICLE
                            || r === BATTLEFIELD_ROLES.SAM_VEHICLE;
                        if (!isArmored) {
                            const traits = sim.traitFlags ? sim.traitFlags[j] : 0;
                            const isBrave = (traits & UNIT_TRAITS.BRAVE) !== 0;
                            const vetRank = sim.veteranRank ? sim.veteranRank[j] : 0;
                            const courage = (0.72 + (sim.personalitySeed[j] / 255) * 0.56) * (isBrave ? 1.55 : 1.0) * (1 + vetRank * 0.18);
                            sim.morale[j] = Math.max(0.06, sim.morale[j] - (0.075 * shockMult) / courage);
                            sim.suppression[j] = Math.min(1.0, sim.suppression[j] + (0.16 * shockMult) / courage);
                            if (sim.lastThreatAge[j] > 2.5) {
                                sim.lastThreatX[j] = tx;
                                sim.lastThreatY[j] = ty;
                                sim.lastThreatAge[j] = 0.0;
                            }
                            if (sim.suppression[j] >= 0.55) {
                                emitUnitIntent(sim, j, UNIT_INTENT_KINDS.SUPPRESSED, 1.5);
                            }
                            // 局部士气彻底崩盘（<0.15 且非勇敢/英雄）触发真实短暂溃逃（ROUTING），遇军团长吹哨或援军可重整返战！
                            if (
                                sim.morale[j] < 0.15
                                && !isBrave
                                && vetRank < 2
                                && r !== BATTLEFIELD_ROLES.CAPTAIN
                                && r !== BATTLEFIELD_ROLES.WORKER
                                && r !== BATTLEFIELD_ROLES.CIVILIAN
                                && sim.orderMode[j] !== UNIT_ORDER_MODES.ROUTING
                            ) {
                                sim.orderMode[j] = UNIT_ORDER_MODES.ROUTING;
                                emitUnitIntent(sim, j, UNIT_INTENT_KINDS.ALERT_ENEMY, 2.2, true);
                            }
                        }
                    }
                }
                j = nextUnit[j];
            }
        }
    }
}

/**
 * 步兵/重火力交火微战术 Utility AI（4 Hz 刷新掩体与步坦槽位，每步零 GC 返回瞬时战术机动建议）。
 */
export function evaluateInfantryCombatUtility({
    sim,
    raster,
    isCellPassable,
    unitIdx,
    rCode,
    myFIdx,
    ux,
    uy,
    hx,
    hy,
    tgtX,
    tgtY,
    td,
    hasHostileUnit,
    corps,
}) {
    _utilityOut.action = UTILITY_ACTIONS.DEFAULT;
    _utilityOut.targetX = ux;
    _utilityOut.targetY = uy;
    _utilityOut.speedMult = 0;

    const supp = sim.suppression[unitIdx];
    const hpFrac = sim.maxHp[unitIdx] > 0 ? sim.hp[unitIdx] / sim.maxHp[unitIdx] : 1;
    const outOfAmmo = sim.ammo[unitIdx] === 0;
    const traits = sim.traitFlags ? sim.traitFlags[unitIdx] : 0;
    const isBrave = (traits & UNIT_TRAITS.BRAVE) !== 0;
    const isCautious = (traits & UNIT_TRAITS.CAUTIOUS) !== 0;
    const evalTick = ((sim.stepCount + unitIdx) % 5) === 0;

    // 刷新当前站位掩体减伤率（4 Hz）
    if (evalTick) {
        sim.coverBonus[unitIdx] = computeStaticCoverBonusAt(sim, raster, unitIdx, ux, uy, myFIdx, hx, hy);
    }

    // 0. 绝对最高优先：空间影响力场探测到高抛重炮/投石即将砸落脚下 -> 提前 0.8s 向弹着区外飞扑散开！
    if (sim.influenceField && sim.influenceField.sampleArtilleryEscape(ux, uy, _infProbeOut)) {
        if (isCellPassable(_infProbeOut.x, _infProbeOut.y)) {
            emitUnitIntent(sim, unitIdx, UNIT_INTENT_KINDS.SUPPRESSED, 1.4);
            _utilityOut.action = UTILITY_ACTIONS.SCATTER_PRONE;
            _utilityOut.targetX = _infProbeOut.x;
            _utilityOut.targetY = _infProbeOut.y;
            _utilityOut.speedMult = 1.08;
            return _utilityOut;
        }
    }

    // 1. 遭到重炮/密集火力压制 -> 扇形避弹散开并卧倒（勇敢士兵抗压阈值更高，谨慎士兵更早卧倒！）
    const suppThreshold = isBrave ? 0.68 : (isCautious ? 0.44 : 0.55);
    if (supp >= suppThreshold) {
        const threatX = sim.lastThreatAge[unitIdx] < 5.0 ? sim.lastThreatX[unitIdx] : tgtX;
        const threatY = sim.lastThreatAge[unitIdx] < 5.0 ? sim.lastThreatY[unitIdx] : tgtY;
        const baseAng = Math.atan2(uy - threatY, ux - threatX);
        // 按个体性格种子扇形分流 ±55°，自动瓦解密集堆叠！
        const fanOffset = (((sim.personalitySeed[unitIdx] / 255) - 0.5) * 1.9);
        const scatterAng = baseAng + fanOffset;
        const sx = ux + Math.cos(scatterAng) * 0.011;
        const sy = uy + Math.sin(scatterAng) * 0.011;
        emitUnitIntent(sim, unitIdx, UNIT_INTENT_KINDS.SUPPRESSED, 1.55);
        _utilityOut.action = UTILITY_ACTIONS.SCATTER_PRONE;
        _utilityOut.targetX = isCellPassable(sx, sy) ? sx : ux;
        _utilityOut.targetY = isCellPassable(sx, sy) ? sy : uy;
        // 压制越高爬行越慢，已处于掩体则原地卧倒稳守
        _utilityOut.speedMult = sim.coverBonus[unitIdx] >= 0.20 ? 0.14 : 0.44;
        return _utilityOut;
    }

    // 2. 断弹提示（让玩家一眼看出前线谁弹药告罄）
    if (outOfAmmo && evalTick) {
        emitUnitIntent(sim, unitIdx, UNIT_INTENT_KINDS.LOW_AMMO, 2.0);
    }

    // 3. 步坦协同护翼（步兵在接敌或推进中自动贴护最近己方坦克左右 45° 侧翼！）
    if (rCode === BATTLEFIELD_ROLES.RIFLEMAN && hpFrac >= 0.35 && !outOfAmmo) {
        const tankIdx = evalTick ? findNearestEscortTank(sim, unitIdx, myFIdx, ux, uy, hx, hy) : sim.escortTankIdx[unitIdx];
        if (
            tankIdx >= 0
            && tankIdx < sim.capacity
            && sim.alive[tankIdx]
            && sim.factionIdx[tankIdx] === myFIdx
            && sim.role[tankIdx] === BATTLEFIELD_ROLES.TANK
        ) {
            const sideSign = (unitIdx & 1) === 0 ? 1 : -1;
            sim.squadRole[unitIdx] = sideSign > 0 ? SQUAD_MICRO_ROLES.TANK_ESCORT_R : SQUAD_MICRO_ROLES.TANK_ESCORT_L;
            const tYaw = sim.yaw[tankIdx];
            const fwdX = Math.sin(tYaw);
            const fwdY = Math.cos(tYaw);
            const sideX = fwdY;
            const sideY = -fwdX;
            const rankOff = ((unitIdx >> 1) % 3) * 0.0022;
            // 坦克刚开完炮处于装填间隙时，护翼步兵小幅前压掩护，否则护在坦克侧翼 45°
            const tankReloading = sim.attackCooldown[tankIdx] > 0.65;
            const fwdSlot = (tankReloading ? 0.0028 : -0.0012) - rankOff * 0.5;
            const sideSlot = sideSign * (0.0052 + rankOff);
            const ex = sim.x[tankIdx] + fwdX * fwdSlot + sideX * sideSlot;
            const ey = sim.y[tankIdx] + fwdY * fwdSlot + sideY * sideSlot;
            const dEscort = Math.hypot(ex - ux, ey - uy);
            if (dEscort > 0.0024 && dEscort < 0.026 && isCellPassable(ex, ey)) {
                if (evalTick && sim.coverBonus[unitIdx] >= 0.22) {
                    emitUnitIntent(sim, unitIdx, UNIT_INTENT_KINDS.TAKE_COVER, 1.5);
                }
                _utilityOut.action = UTILITY_ACTIONS.MOVE_TO_TARGET;
                _utilityOut.targetX = ex;
                _utilityOut.targetY = ey;
                _utilityOut.speedMult = 0.72;
                return _utilityOut;
            }
        } else {
            sim.escortTankIdx[unitIdx] = -1;
        }
    }

    // 4. 森林/工事掩体伏击（4 Hz 抽样附近更优树林/碉堡掩体并抢占）
    if (hasHostileUnit && hpFrac >= 0.32 && !outOfAmmo && td > 0.0085) {
        if (evalTick && sim.coverBonus[unitIdx] < 0.20) {
            const foundBonus = sampleTacticalCoverSpot(sim, raster, isCellPassable, unitIdx, ux, uy, tgtX, tgtY, myFIdx, hx, hy);
            if (foundBonus >= 0.20) {
                sim.squadRole[unitIdx] = SQUAD_MICRO_ROLES.COVER_AMBUSH;
                emitUnitIntent(sim, unitIdx, UNIT_INTENT_KINDS.TAKE_COVER, 1.65);
            }
        }
        const dCover = Math.hypot(sim.coverX[unitIdx] - ux, sim.coverY[unitIdx] - uy);
        if (sim.squadRole[unitIdx] === SQUAD_MICRO_ROLES.COVER_AMBUSH && dCover > 0.0022 && dCover < 0.024 && isCellPassable(sim.coverX[unitIdx], sim.coverY[unitIdx])) {
            _utilityOut.action = UTILITY_ACTIONS.MOVE_TO_TARGET;
            _utilityOut.targetX = sim.coverX[unitIdx];
            _utilityOut.targetY = sim.coverY[unitIdx];
            _utilityOut.speedMult = 0.68;
            return _utilityOut;
        }
        if (sim.coverBonus[unitIdx] >= 0.20) {
            // 已稳居森林/工事掩体，停步依托掩体精准架枪！
            _utilityOut.action = UTILITY_ACTIONS.HOLD_IN_COVER;
            _utilityOut.speedMult = 0;
            return _utilityOut;
        }
    }

    // 4b. 空间影响力场侧翼包抄（Flanking）：正前方敌方火力密集而左右 58° 侧翼薄弱时，步兵自动绕袭侧翼而非正面硬吃弹雨！
    if (
        hasHostileUnit
        && sim.influenceField
        && rCode === BATTLEFIELD_ROLES.RIFLEMAN
        && hpFrac >= 0.42
        && !outOfAmmo
        && td > 0.009
        && sim.coverBonus[unitIdx] < 0.20
    ) {
        const myWarMask = sim.warMask ? sim.warMask[myFIdx] : 0;
        const sideBias = ((unitIdx & 1) === 0 ? 1 : -1);
        if (sim.influenceField.sampleFlankVector(myFIdx, myWarMask, sim.factionIds.length, ux, uy, tgtX, tgtY, sideBias, _infProbeOut)) {
            if (isCellPassable(_infProbeOut.x, _infProbeOut.y)) {
                _utilityOut.action = UTILITY_ACTIONS.MOVE_TO_TARGET;
                _utilityOut.targetX = _infProbeOut.x;
                _utilityOut.targetY = _infProbeOut.y;
                _utilityOut.speedMult = 0.86;
                return _utilityOut;
            }
        }
    }

    // 5. 军团交替跃进（Bounding Overwatch）：交火中的军团步兵按 A/B 组每 2.8s 交替跃进 0.006，一组架枪压制、一组前扑！
    if (
        corps
        && corps.inCombat
        && corps.readyFireGroups === 3
        && corps.state !== 'retreating'
        && rCode === BATTLEFIELD_ROLES.RIFLEMAN
        && hpFrac >= 0.45
        && !outOfAmmo
        && td > 0.010
    ) {
        const groupIsB = (sim.unitUid[unitIdx] & 1) === 1;
        sim.squadRole[unitIdx] = groupIsB ? SQUAD_MICRO_ROLES.OVERWATCH_B : SQUAD_MICRO_ROLES.OVERWATCH_A;
        const elapsed = sim.simTimeSec - (corps.phaseDecision?.phase === 'engaging' ? corps.phaseDecision.atSec : sim.simTimeSec);
        const cycleBit = (Math.floor(elapsed / 2.8) & 1) === 1;
        const isBoundingNow = groupIsB === cycleBit;
        if (isBoundingNow) {
            const dirX = (tgtX - ux) / Math.max(1e-4, td);
            const dirY = (tgtY - uy) / Math.max(1e-4, td);
            const flankBias = (groupIsB ? 1 : -1) * 0.28;
            const bx = ux + (dirX - dirY * flankBias) * 0.0065;
            const by = uy + (dirY + dirX * flankBias) * 0.0065;
            if (isCellPassable(bx, by)) {
                _utilityOut.action = UTILITY_ACTIONS.MOVE_TO_TARGET;
                _utilityOut.targetX = bx;
                _utilityOut.targetY = by;
                _utilityOut.speedMult = 0.64;
                return _utilityOut;
            }
        } else {
            _utilityOut.action = UTILITY_ACTIONS.HOLD_IN_COVER;
            _utilityOut.speedMult = 0;
            return _utilityOut;
        }
    }

    return _utilityOut;
}
