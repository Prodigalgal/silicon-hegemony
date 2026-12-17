import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getSiteSolidWorldRadius, hasPhysicalWorldSiteBuilding, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { decodeOwnerGrid } from '../../sovereignty/sovereigntyCodec.js';
import { HASH_H, HASH_W, ROLE_WORLD_RADIUS_LUT } from './battlefieldSpatialIndex.js';
import { computeTerrainContourTarget, findContinuousLandPath, hasClearLandLine, hasClearLineOnRaster, lineCrossesMountain } from '../continuousPathfinding.js';
import { BATTLEFIELD_ROLES, isCorpsEligibleRole, UNIT_INTENT_KINDS, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { emitUnitIntent } from '../../../ai/tactics/unitMicroAi.js';
import { getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { steerAroundUnitSites } from '../navigation/siteNavigation.js';
import { normalizeAngle } from './battlefieldMeleeCombat.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { getVehicleFuelCapacity } from '../logistics/unitFieldSupplies.js';
import { findReusableCorpsTerrainRoute, getCorpsRouteGroup, rememberCorpsTerrainRoute, terrainRouteMetrics,
    yieldAtSharedPassage } from '../navigation/sharedCorpsRoutes.js';

export function syncTerritoryPatrolPoints(battlefield, state) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field?.chunks || !raster) return;
    battlefield._syncSiteSpatialCache(state);
    const sovRev = Number(field.revision) || 0;
    const siteRev = Number(state?.worldSites?.structureRevision ?? state?.worldSites?.revision) || 0;
    if (sovRev === battlefield._patrolCacheRev && siteRev === battlefield._patrolCacheSiteRev && battlefield._patrolPointsByFIdx.size > 0) {
        return;
    }
    // 建筑受击掉血/工人搬砖等非结构变动会递增 worldSites.revision，但领土与建筑占地未变；
    // 用轻量结构签名守卫避免每次子弹命中都重跑 60 万次巡逻点全图扫描！
    const sitesById = state?.worldSites?.byId || {};
    let structHash = 2166136261;
    let physCount = 0;
    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        if (!s || !hasPhysicalWorldSiteBuilding(s)) continue;
        physCount += 1;
        const kCode = s.kind === 'city' ? (s.isCapital ? 3 : 2) : 1;
        const stCode = s.status === 'ruined' ? 0 : 1;
        const oCode = s.ownerFactionId ? (battlefield.factionIdxById.get(s.ownerFactionId) ?? 31) : 31;
        const pxQ = (s.planeX * 1000) | 0;
        const pyQ = (s.planeY * 1000) | 0;
        const h = (pxQ * 1009 + pyQ * 37 + kCode * 7 + stCode * 13 + oCode * 53) | 0;
        structHash = Math.imul(structHash ^ h, 16777619) >>> 0;
    }
    const structSig = `${sovRev}|${physCount}|${structHash}`;
    if (structSig === battlefield._patrolSiteStructSig && battlefield._patrolPointsByFIdx.size > 0) {
        battlefield._patrolCacheRev = sovRev;
        battlefield._patrolCacheSiteRev = siteRev;
        return;
    }
    battlefield._patrolSiteStructSig = structSig;
    battlefield._patrolCacheRev = sovRev;
    battlefield._patrolCacheSiteRev = siteRev;
    battlefield._patrolPointsByFIdx.clear();
    battlefield._capitalAnchorsByFIdx.clear();

    const grid = decodeOwnerGrid(field);
    if (!grid) return;
    const W = field.width;
    const H = field.height;
    const regionGrid = raster.regionGrid;
    const mountainMask = raster.mountainMask;
    const mountainDist = raster.mountainDist || null;
    const seaDist = raster.seaDist || null;
    const hasSea = Boolean(raster.hasSea);
    const palette = Array.isArray(field.palette) ? field.palette : [''];

    // 收集首都锚点（建筑碰撞避让改走 _siteCellHead 3×3 空间桶，O(1) 替代 O(4000×S)！）
    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        if (!s || s.kind !== 'city' || !s.ownerFactionId || !hasPhysicalWorldSiteBuilding(s)) continue;
        const fIdx = battlefield.registerFaction(s.ownerFactionId);
        if (fIdx >= 0) {
            let capList = battlefield._capitalAnchorsByFIdx.get(fIdx);
            if (!capList) {
                capList = [];
                battlefield._capitalAnchorsByFIdx.set(fIdx, capList);
            }
            const rad = s.isCapital ? 2.25 : 1.55;
            capList.push([s.planeX, s.planeY, rad, rad * rad]);
        }
    }

    const slotToFIdx = new Int16Array(palette.length);
    slotToFIdx.fill(-1);
    for (let s = 1; s < palette.length; s += 1) {
        const fid = palette[s];
        if (fid) slotToFIdx[s] = battlefield.registerFaction(fid);
    }

    const rawByFIdx = new Map();
    const stride = 3;
    const siteCellHead = battlefield._siteCellHead;
    const siteNext = battlefield._siteNext;
    const siteX = battlefield._siteX;
    const siteY = battlefield._siteY;
    const siteSolidR = battlefield._siteSolidR;
    const hasSites = battlefield._siteCount > 0;
    const invW = 1 / W;
    const invH = 1 / H;

    for (let gy = 2; gy < H - 2; gy += stride) {
        const row = gy * W;
        const py = (gy + 0.5) * invH;
        const hy = Math.min(HASH_H - 1, (py * HASH_H) | 0);
        for (let gx = 2; gx < W - 2; gx += stride) {
            const idx = row + gx;
            if (regionGrid[idx] < 0 || mountainMask?.[idx]) continue;
            const slot = grid[idx];
            if (slot <= 0 || slot >= slotToFIdx.length) continue;
            const fIdx = slotToFIdx[slot];
            if (fIdx < 0) continue;

            if (
                (mountainDist && mountainDist[idx] < 2)
                || (hasSea && seaDist && seaDist[idx] < 2)
                || mountainMask?.[idx - 1] || mountainMask?.[idx + 1]
                || mountainMask?.[idx - W] || mountainMask?.[idx + W]
            ) {
                continue;
            }

            const px = (gx + 0.5) * invW;
            const capList = battlefield._capitalAnchorsByFIdx.get(fIdx);
            let tooCloseToCity = false;
            if (capList) {
                for (let c = 0; c < capList.length; c += 1) {
                    const dxW = (px - capList[c][0]) * SANDTABLE_WORLD_W;
                    const dyW = (py - capList[c][1]) * SANDTABLE_WORLD_H;
                    if (dxW * dxW + dyW * dyW < capList[c][3]) {
                        tooCloseToCity = true;
                        break;
                    }
                }
            }
            if (tooCloseToCity) continue;

            let blockedByBuilding = false;
            if (hasSites) {
                const hx = Math.min(HASH_W - 1, (px * HASH_W) | 0);
                for (let dyC = -1; dyC <= 1 && !blockedByBuilding; dyC += 1) {
                    const ny = hy + dyC;
                    if (ny < 0 || ny >= HASH_H) continue;
                    const rOff = ny * HASH_W;
                    for (let dxC = -1; dxC <= 1 && !blockedByBuilding; dxC += 1) {
                        const nx = hx + dxC;
                        if (nx < 0 || nx >= HASH_W) continue;
                        let sIdx = siteCellHead[rOff + nx];
                        while (sIdx >= 0) {
                            const sr = siteSolidR[sIdx];
                            if (sr > 0.05) {
                                const clearR = sr + 0.55;
                                const dxW = (px - siteX[sIdx]) * SANDTABLE_WORLD_W;
                                if (dxW < clearR && dxW > -clearR) {
                                    const dyW = (py - siteY[sIdx]) * SANDTABLE_WORLD_H;
                                    if (dxW * dxW + dyW * dyW < clearR * clearR) {
                                        blockedByBuilding = true;
                                        break;
                                    }
                                }
                            }
                            sIdx = siteNext[sIdx];
                        }
                    }
                }
            }
            if (blockedByBuilding) continue;

            const rLook = 4;
            const isFrontier = (gx >= rLook && grid[idx - rLook] !== slot)
                || (gx + rLook < W && grid[idx + rLook] !== slot)
                || (gy >= rLook && grid[idx - rLook * W] !== slot)
                || (gy + rLook < H && grid[idx + rLook * W] !== slot);

            let bucket = rawByFIdx.get(fIdx);
            if (!bucket) {
                bucket = { frontier: [], interior: [] };
                rawByFIdx.set(fIdx, bucket);
            }
            if (isFrontier) bucket.frontier.push([px, py]);
            else bucket.interior.push([px, py]);
        }
    }

    const downsample = (arr, maxN) => {
        if (arr.length <= maxN) return arr;
        const out = new Array(maxN);
        const step = arr.length / maxN;
        for (let i = 0; i < maxN; i += 1) {
            out[i] = arr[Math.floor(i * step)];
        }
        return out;
    };

    rawByFIdx.forEach((bucket, fIdx) => {
        const frontier = downsample(bucket.frontier, 84);
        const interior = downsample(bucket.interior, 64);
        battlefield._patrolPointsByFIdx.set(fIdx, {
            frontier,
            interior,
            all: frontier.concat(interior),
        });
    });
}

export function isNearCapitalHub(battlefield, fIdx, px, py) {
    const capList = battlefield._capitalAnchorsByFIdx.get(fIdx);
    if (!capList) return false;
    for (let c = 0; c < capList.length; c += 1) {
        const dw = Math.hypot((px - capList[c][0]) * SANDTABLE_WORLD_W, (py - capList[c][1]) * SANDTABLE_WORLD_H);
        if (dw < capList[c][2]) return true;
    }
    return false;
}

export function assignTerritoryPatrolTarget(battlefield, state, unitIdx, fIdx, ux, uy) {
    battlefield._syncTerritoryPatrolPoints(state);
    const bucket = battlefield._patrolPointsByFIdx.get(fIdx);
    if (!bucket || bucket.all.length === 0) return false;

    const useFrontier = bucket.frontier.length > 0 && (bucket.interior.length === 0 || battlefield._nextRand() < 0.72);
    const pool = useFrontier ? bucket.frontier : bucket.interior;
    const fallbackPool = bucket.all;
    const campaignMap = state?.campaignMap;

    let bestPt = null;
    let bestScore = -Infinity;
    const samples = Math.min(12, pool.length);
    for (let k = 0; k < samples; k += 1) {
        const cand = pool[Math.floor(battlefield._nextRand() * pool.length)];
        const d = Math.hypot(cand[0] - ux, cand[1] - uy);
        if (d < 0.014) continue;
        const clear = campaignMap ? hasClearLandLine(campaignMap, ux, uy, cand[0], cand[1], { clearanceCells: 0.90 }) : true;
        // 优先 0.025~0.125 距离且无山脉直通的领地巡逻点，既覆盖全境又自然连贯
        const distPref = d <= 0.135 ? (1.0 - Math.abs(d - 0.055) * 4.5) : (0.25 - d);
        const score = distPref + (clear ? 0.65 : 0);
        if (score > bestScore) {
            bestScore = score;
            bestPt = { pt: cand, clear };
        }
    }
    if (!bestPt && fallbackPool.length > 0) {
        const cand = fallbackPool[Math.floor(battlefield._nextRand() * fallbackPool.length)];
        bestPt = {
            pt: cand,
            clear: campaignMap ? hasClearLandLine(campaignMap, ux, uy, cand[0], cand[1], { clearanceCells: 0.90 }) : true,
        };
    }
    if (!bestPt) return false;

    const [tx, ty] = bestPt.pt;
    if (bestPt.clear || !campaignMap) {
        battlefield.homeX[unitIdx] = tx;
        battlefield.homeY[unitIdx] = ty;
        battlefield._unitPatrolPath.delete(unitIdx);
        battlefield.goalX[unitIdx] = tx;
        battlefield.goalY[unitIdx] = ty;
        return true;
    }
    if (battlefield._stepAstarBudget > 0) {
        battlefield._stepAstarBudget -= 1;
        const pathRes = findContinuousLandPath(campaignMap, ux, uy, tx, ty, { maxExpansions: 9000 });
        if (pathRes.ok && pathRes.waypoints.length >= 2) {
            battlefield.homeX[unitIdx] = tx;
            battlefield.homeY[unitIdx] = ty;
            battlefield._unitPatrolPath.set(unitIdx, { tx, ty, waypoints: pathRes.waypoints, idx: 1 });
            battlefield.goalX[unitIdx] = tx;
            battlefield.goalY[unitIdx] = ty;
            return true;
        }
    }
    battlefield._unitPatrolPath.delete(unitIdx);
    return false;
}

/**
 * 全运动模式通用单兵避山 A* 导航辅助：
 * - 直线畅通时零开销直走；一旦前方被山脊或海湾阻隔，即按单步预算规划并缓存绕山路径，
 *   彻底消除防线驻守/区域巡逻/军团集结/跟队行军/战后回位直撞山体卡死！
 */
export function steerViaUnitPath(battlefield, campaignMap, unitIdx, ux, uy, targetX, targetY, forceRecompute = false, raster = null) {
    const target = steerViaTerrainPath(battlefield, campaignMap, unitIdx, ux, uy, targetX, targetY, forceRecompute, raster);
    return steerAroundUnitSites(battlefield, unitIdx, ux, uy, target[0], target[1]) ?? target;
}

function steerViaTerrainPath(battlefield, campaignMap, unitIdx, ux, uy, targetX, targetY, forceRecompute, raster) {
    const out = battlefield._steerOut;
    if (!campaignMap) {
        out[0] = targetX;
        out[1] = targetY;
        return out;
    }
    const dtx = targetX - ux;
    const dty = targetY - uy;
    const dist2 = dtx * dtx + dty * dty;
    const r = raster || getBaseMapRaster(campaignMap);
    if (battlefield._unitPathRaster !== r) {
        battlefield._unitPathRaster = r;
        battlefield._losValid.fill(0);
        battlefield._unitPatrolPath.clear();
        battlefield._sharedTerrainRoutes = new WeakMap();
    }
    if (!forceRecompute && dist2 <= 0.000144) {
        // 近距目标（<= 0.012）仍需校验中点是否隔山，杜绝近山嘴直撞卡死！
        if (!r || hasClearLineOnRaster(r, ux, uy, targetX, targetY, 0.32)) {
            out[0] = targetX;
            out[1] = targetY;
            return out;
        }
    }
    const cached = battlefield._unitPatrolPath.get(unitIdx);
    const shared = !forceRecompute ? getCorpsRouteGroup(battlefield, unitIdx) : null;
    if (
        cached
        && !forceRecompute
        && Number.isFinite(cached.tx)
        && ((cached.tx - targetX) * (cached.tx - targetX) + (cached.ty - targetY) * (cached.ty - targetY)) <= 0.000324
    ) {
        if (cached.unreachable && battlefield.simTimeSec < (cached.retryAtSec || 0)) {
            return computeTerrainContourTarget(r, ux, uy, targetX, targetY, unitIdx, out);
        }
        if (Array.isArray(cached.waypoints) && cached.waypoints.length >= 2) {
            if (yieldAtSharedPassage(shared, battlefield, r, unitIdx, ux, uy, cached)) {
                out[0] = ux;
                out[1] = uy;
                return out;
            }
            while (cached.idx < cached.waypoints.length - 1) {
                const wx = cached.waypoints[cached.idx][0] - ux;
                const wy = cached.waypoints[cached.idx][1] - uy;
                if (wx * wx + wy * wy > 1e-7) break;
                const next = cached.waypoints[cached.idx + 1];
                if (r && !hasClearLineOnRaster(r, ux, uy, next[0], next[1], 0)) break;
                cached.idx += 1;
            }
            const point = cached.waypoints[cached.idx];
            if (!r || hasClearLineOnRaster(r, ux, uy, point[0], point[1], 0)) return point;
        }
    }
    // 已验证畅通直线走廊快路径：若目标偏移 < 0.006 且单位仍在已验直线上前进，跳过 100~300 次栅格探测！
    if (!forceRecompute && battlefield._losValid[unitIdx]) {
        const ltx = battlefield._losTargetX[unitIdx];
        const lty = battlefield._losTargetY[unitIdx];
        const td2 = (ltx - targetX) * (ltx - targetX) + (lty - targetY) * (lty - targetY);
        if (td2 <= 0.000036) {
            const lsx = battlefield._losStartX[unitIdx];
            const lsy = battlefield._losStartY[unitIdx];
            const segX = ltx - lsx;
            const segY = lty - lsy;
            const segLen2 = segX * segX + segY * segY;
            if (segLen2 > 1e-8) {
                const proj = ((ux - lsx) * segX + (uy - lsy) * segY) / segLen2;
                if (proj >= -0.02 && proj <= 1.02) {
                    const cross = (ux - lsx) * segY - (uy - lsy) * segX;
                    if ((cross * cross) <= 0.00000144 * segLen2) {
                        if (cached) battlefield._unitPatrolPath.delete(unitIdx);
                        out[0] = targetX;
                        out[1] = targetY;
                        return out;
                    }
                }
            }
        }
    }
    if (!forceRecompute && r && hasClearLineOnRaster(r, ux, uy, targetX, targetY, 0.82)) {
        if (cached) battlefield._unitPatrolPath.delete(unitIdx);
        battlefield._losStartX[unitIdx] = ux;
        battlefield._losStartY[unitIdx] = uy;
        battlefield._losTargetX[unitIdx] = targetX;
        battlefield._losTargetY[unitIdx] = targetY;
        battlefield._losValid[unitIdx] = 1;
        out[0] = targetX;
        out[1] = targetY;
        return out;
    }
    battlefield._losValid[unitIdx] = 0;
    const reused = findReusableCorpsTerrainRoute(shared, r, ux, uy, targetX, targetY, battlefield.simTimeSec);
    if (reused) {
        terrainRouteMetrics(battlefield).shared += 1;
        battlefield._unitPatrolPath.set(unitIdx, reused);
        return reused.waypoints[reused.idx];
    }
    if (battlefield._stepAstarBudget <= 0) {
        terrainRouteMetrics(battlefield).budgetWaits += 1;
        if (cached?.waypoints?.length >= 2) {
            const point = cached.waypoints[Math.min(cached.idx, cached.waypoints.length - 1)];
            if (!r || hasClearLineOnRaster(r, ux, uy, point[0], point[1], 0)) return point;
        }
        // 单步 A* 预算耗尽时绝不退化为直撞山体，先沿山脚等高线切向平滑绕行，待下一拍预算恢复即刻完成 A*！
        return computeTerrainContourTarget(r, ux, uy, targetX, targetY, unitIdx, out);
    }
    battlefield._stepAstarBudget -= 1;
    terrainRouteMetrics(battlefield).searches += 1;
    const pathRes = findContinuousLandPath(campaignMap, ux, uy, targetX, targetY, { maxExpansions: 9000 });
    if (pathRes.ok && pathRes.waypoints.length >= 2) {
        rememberCorpsTerrainRoute(shared, pathRes.waypoints, targetX, targetY, battlefield.simTimeSec);
        battlefield._unitPatrolPath.set(unitIdx, {
            tx: targetX,
            ty: targetY,
            waypoints: pathRes.waypoints,
            idx: 1,
        });
        return pathRes.waypoints[1];
    }
    battlefield._unitPatrolPath.set(unitIdx, {
        tx: targetX,
        ty: targetY,
        waypoints: null,
        idx: 0,
        unreachable: true,
        retryAtSec: battlefield.simTimeSec + 2.5,
    });
    return computeTerrainContourTarget(r, ux, uy, targetX, targetY, unitIdx, out);
}

/**
 * 为受伤/断弹步兵与重火力寻找最近掩体（优先己方坦克装甲掩护，其次己方碉堡/主城/兵营）。
 */
export function findFriendlyCoverPoint(battlefield, unitIdx, myFIdx, ux, uy, threatX, threatY, hx, hy) {
    const cellHead = battlefield.cellHead;
    const nextUnit = battlefield.nextUnit;
    let bestX = NaN;
    let bestY = NaN;
    let bestScore = Infinity;
    const threatDx = ux - threatX;
    const threatDy = uy - threatY;
    const threatD = Math.max(1e-4, Math.hypot(threatDx, threatDy));
    const awayX = threatDx / threatD;
    const awayY = threatDy / threatD;

    // 1. 优先寻求附近己方坦克的装甲掩体（停在其侧后方）
    for (let dyCell = -1; dyCell <= 1; dyCell += 1) {
        const ny = hy + dyCell;
        if (ny < 0 || ny >= HASH_H) continue;
        const rowOff = ny * HASH_W;
        for (let dxCell = -1; dxCell <= 1; dxCell += 1) {
            const nx = hx + dxCell;
            if (nx < 0 || nx >= HASH_W) continue;
            let j = cellHead[rowOff + nx];
            while (j >= 0) {
                if (j !== unitIdx && battlefield.alive[j] && battlefield.factionIdx[j] === myFIdx && battlefield.role[j] === BATTLEFIELD_ROLES.TANK) {
                    const dx = battlefield.x[j] - ux;
                    const dy = battlefield.y[j] - uy;
                    const d2 = dx * dx + dy * dy;
                    if (d2 > 1e-6 && d2 < 0.028 * 0.028) {
                        const score = Math.sqrt(d2);
                        if (score < bestScore) {
                            bestScore = score;
                            bestX = battlefield.x[j] + awayX * 0.0055;
                            bestY = battlefield.y[j] + awayY * 0.0055;
                        }
                    }
                }
                j = nextUnit[j];
            }
        }
    }
    if (Number.isFinite(bestX)) {
        battlefield._coverOut[0] = bestX;
        battlefield._coverOut[1] = bestY;
        return battlefield._coverOut;
    }

    // 2. 其次退向最近己方工事/主城/兵营
    const siteCellHead = battlefield._siteCellHead;
    const siteNext = battlefield._siteNext;
    const siteX = battlefield._siteX;
    const siteY = battlefield._siteY;
    const siteOwnerFIdx = battlefield._siteOwnerFIdx;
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
                    const sx = siteX[sIdx];
                    const sy = siteY[sIdx];
                    const d = Math.hypot(sx - ux, sy - uy);
                    if (d > 0.004 && d < 0.038 && d < bestScore) {
                        // 仅挑选不在敌军正前方的安全掩体
                        const dotThreat = (sx - ux) * awayX + (sy - uy) * awayY;
                        if (dotThreat > -0.006) {
                            bestScore = d;
                            bestX = sx;
                            bestY = sy;
                        }
                    }
                }
                sIdx = siteNext[sIdx];
            }
        }
    }
    if (!Number.isFinite(bestX)) return null;
    battlefield._coverOut[0] = bestX;
    battlefield._coverOut[1] = bestY;
    return battlefield._coverOut;
}

// A declaration of war elsewhere does not justify burning a town's last fuel
// on routine laps. Local contacts and ordered movement always take precedence.
export function parkedBetweenPatrols(sim, i, mode, warMask, nearbyThreat, settlements = null) {
    if (nearbyThreat || !sim.unitFuel) return false;
    if (mode !== UNIT_ORDER_MODES.LOOSE_PATROL && mode !== UNIT_ORDER_MODES.GARRISON_LINE) return false;
    const capacity = getVehicleFuelCapacity(sim.role[i], sim.unitEra[i]);
    if (!capacity) return false;
    if (mode === UNIT_ORDER_MODES.GARRISON_LINE && Math.hypot(sim.x[i] - sim.homeX[i], sim.y[i] - sim.homeY[i]) > 0.015) return false;
    const phase = (sim.simTimeSec + sim.unitUid[i] * 47) % 180;
    if ((!warMask && phase >= 30) || sim.unitFuel[i] < capacity * 0.25) return true;
    const towns = settlements?.byFactionId?.[sim.factionIds[sim.factionIdx[i]]];
    if (!towns?.length) return false;
    for (const id of towns) {
        if ((settlements.byId[id]?.storage?.fuel ?? 0) >= 32) return false;
    }
    return true;
}

export function stepLoosePatrolVelocity(battlefield, i, rCode, spec, myFIdx, myWarMask, mode, ux, uy, hx, hy, dt, state, raster, hasHostileInRange, isCellPassable, out) {
    if (parkedBetweenPatrols(battlefield, i, mode, myWarMask, hasHostileInRange, state.totalWarSandbox?.settlements)) {
        out.vx = out.vy = 0;
        return;
    }
    const campaignMap = state.campaignMap;
    let desVx = 0;
    let desVy = 0;
    battlefield.wanderTimer[i] -= dt;
    const dGoal = Math.hypot(battlefield.goalX[i] - ux, battlefield.goalY[i] - uy);
    const isTerritoryRoamer = mode === UNIT_ORDER_MODES.LOOSE_PATROL
        && (isCorpsEligibleRole(rCode) || rCode === BATTLEFIELD_ROLES.PIONEER);

    if (
        mode === UNIT_ORDER_MODES.LOOSE_PATROL
        && myWarMask !== 0
        && !hasHostileInRange
        && isCorpsEligibleRole(rCode)
        && ((battlefield.stepCount + i) & 3) === 0
    ) {
        const unitRowLo = battlefield._unitRowMaskLo;
        const unitRowHi = battlefield._unitRowMaskHi;
        const rowFMask = battlefield._rowFactionMask;
        const cellFMask = battlefield._cellFactionMask;
        const cellHead = battlefield.cellHead;
        const nextUnit = battlefield.nextUnit;
        let alertX = NaN;
        let alertY = NaN;
        let alertBestD2 = 0.058 * 0.058;
        const ax0 = hx - 3 < 0 ? 0 : hx - 3;
        const ax1 = hx + 3 >= HASH_W ? HASH_W - 1 : hx + 3;
        const aLoM = ax0 < 30 ? (((1 << ((ax1 < 29 ? ax1 : 29) - ax0 + 1)) - 1) << ax0) : 0;
        const aHiStart = ax0 > 30 ? ax0 - 30 : 0;
        const aHiM = ax1 >= 30 ? (((1 << (ax1 - 30 - aHiStart + 1)) - 1) << aHiStart) : 0;
        const ay0 = hy - 3 < 0 ? 0 : hy - 3;
        const ay1 = hy + 3 >= HASH_H ? HASH_H - 1 : hy + 3;
        for (let ny = ay0; ny <= ay1; ny += 1) {
            if (rowFMask && (rowFMask[ny] & myWarMask) === 0) continue;
            const mLo = aLoM ? (unitRowLo[ny] & aLoM) : 0;
            const mHi = aHiM ? (unitRowHi[ny] & aHiM) : 0;
            if ((mLo | mHi) === 0) continue;
            const rowOff = ny * HASH_W;
            for (let half = 0; half < 2; half += 1) {
                let bits = half === 0 ? mLo : mHi;
                const colBase = half === 0 ? 0 : 30;
                while (bits !== 0) {
                    const lsb = bits & -bits;
                    const nx = colBase + (31 - Math.clz32(lsb));
                    bits ^= lsb;
                    const cellIdx = rowOff + nx;
                    if (cellFMask && (cellFMask[cellIdx] & myWarMask) === 0) continue;
                    let eIdx = cellHead[cellIdx];
                    let checks = 0;
                    while (eIdx >= 0 && checks < 24) {
                        checks += 1;
                        if (battlefield.alive[eIdx] && (myWarMask & (1 << battlefield.factionIdx[eIdx])) !== 0) {
                            const er = battlefield.role[eIdx];
                            if (er !== BATTLEFIELD_ROLES.WORKER && er !== BATTLEFIELD_ROLES.CIVILIAN) {
                                const edx = battlefield.x[eIdx] - ux;
                                const edy = battlefield.y[eIdx] - uy;
                                const ed2 = edx * edx + edy * edy;
                                if (ed2 < alertBestD2) {
                                    // 严禁巡逻兵隔着实心山脉警戒锁敌导致迎头撞山！
                                    if (!raster?.mountainMask || !lineCrossesMountain(raster, ux, uy, battlefield.x[eIdx], battlefield.y[eIdx])) {
                                        alertBestD2 = ed2;
                                        alertX = battlefield.x[eIdx];
                                        alertY = battlefield.y[eIdx];
                                    }
                                }
                            }
                        }
                        eIdx = nextUnit[eIdx];
                    }
                }
            }
        }
        if (Number.isFinite(alertX)) {
            battlefield.goalX[i] = alertX;
            battlefield.goalY[i] = alertY;
            battlefield._unitPatrolPath.delete(i);
            battlefield.wanderTimer[i] = 2.0;
            emitUnitIntent(battlefield, i, UNIT_INTENT_KINDS.ALERT_ENEMY, 1.8);
        }
    }

    let pioneerRepairHandled = false;
    if (
        rCode === BATTLEFIELD_ROLES.PIONEER
        && mode === UNIT_ORDER_MODES.LOOSE_PATROL
        && !hasHostileInRange
        && state?.worldSites?.byId
    ) {
        const myFid = battlefield.factionIds[myFIdx];
        let repairSite = battlefield.taskTargetSiteId[i] ? state.worldSites.byId[battlefield.taskTargetSiteId[i]] : null;
        if (
            repairSite
            && (
                repairSite.ownerFactionId !== myFid
                || (repairSite.status !== 'constructing' && (repairSite.hp ?? repairSite.maxHp ?? 100) >= (repairSite.maxHp ?? 100))
            )
        ) {
            repairSite = null;
            battlefield.taskTargetSiteId[i] = null;
        }
        if (!repairSite && ((battlefield.stepCount + i) % 15 === 0) && battlefield._siteCount > 0) {
            let bestSite = null;
            let bestD2 = 0.088 * 0.088;
            const sById = state.worldSites.byId;
            const siteCellHead = battlefield._siteCellHead;
            const siteNext = battlefield._siteNext;
            const siteRowLo = battlefield._siteRowMaskLo;
            const siteRowHi = battlefield._siteRowMaskHi;
            const siteOwnerFIdx = battlefield._siteOwnerFIdx;
            const siteIds = battlefield._siteIds;
            const rx0 = hx - 6 < 0 ? 0 : hx - 6;
            const rx1 = hx + 6 >= HASH_W ? HASH_W - 1 : hx + 6;
            const rLoM = rx0 < 30 ? (((1 << ((rx1 < 29 ? rx1 : 29) - rx0 + 1)) - 1) << rx0) : 0;
            const rHiStart = rx0 > 30 ? rx0 - 30 : 0;
            const rHiM = rx1 >= 30 ? (((1 << (rx1 - 30 - rHiStart + 1)) - 1) << rHiStart) : 0;
            const ry0 = hy - 4 < 0 ? 0 : hy - 4;
            const ry1 = hy + 4 >= HASH_H ? HASH_H - 1 : hy + 4;
            for (let ny = ry0; ny <= ry1; ny += 1) {
                const mLo = rLoM ? (siteRowLo[ny] & rLoM) : 0;
                const mHi = rHiM ? (siteRowHi[ny] & rHiM) : 0;
                if ((mLo | mHi) === 0) continue;
                const rowOff = ny * HASH_W;
                for (let half = 0; half < 2; half += 1) {
                    let bits = half === 0 ? mLo : mHi;
                    const colBase = half === 0 ? 0 : 30;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = colBase + (31 - Math.clz32(lsb));
                        bits ^= lsb;
                        let sIdx = siteCellHead[rowOff + nx];
                        while (sIdx >= 0) {
                            if (siteOwnerFIdx[sIdx] === myFIdx) {
                                const s = sById[siteIds[sIdx]];
                                if (s && s.ownerFactionId === myFid && s.kind !== 'farmland' && s.kind !== 'landmine') {
                                    const needWork = s.status === 'constructing'
                                        || (Number.isFinite(s.hp) && Number.isFinite(s.maxHp) && s.hp < s.maxHp);
                                    if (needWork) {
                                        const sdx = s.planeX - ux;
                                        const sdy = s.planeY - uy;
                                        const sd2 = sdx * sdx + sdy * sdy;
                                        if (sd2 < bestD2) {
                                            bestD2 = sd2;
                                            bestSite = s;
                                        }
                                    }
                                }
                            }
                            sIdx = siteNext[sIdx];
                        }
                    }
                }
            }
            if (bestSite) {
                repairSite = bestSite;
                battlefield.taskTargetSiteId[i] = bestSite.id;
            }
        }
        if (repairSite) {
            pioneerRepairHandled = true;
            const ang = ((i * 2.399963) % (Math.PI * 2));
            const footprint = battlefield._siteIndex.footprintsById.get(repairSite.id);
            const clearance = ROLE_WORLD_RADIUS_LUT[rCode] + 0.16;
            const workRing = Math.max(0.24, getSiteSolidWorldRadius(repairSite.kind, repairSite) + clearance);
            const [pointX, pointY] = footprint ? getSiteFootprintWorkPoint(footprint, ang, clearance) : [
                repairSite.planeX + Math.cos(ang) * workRing / SANDTABLE_WORLD_W,
                repairSite.planeY + Math.sin(ang) * workRing / SANDTABLE_WORLD_H,
            ];
            const wx = Math.max(0.01, Math.min(0.99, pointX));
            const wy = Math.max(0.01, Math.min(0.99, pointY));
            const wd = Math.hypot(wx - ux, wy - uy);
            if (wd > 0.0055) {
                const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, wx, wy, false, raster);
                const sdx = nav[0] - ux;
                const sdy = nav[1] - uy;
                const sd = Math.hypot(sdx, sdy);
                if (sd > 1e-4) {
                    desVx = (sdx / sd) * spec.speed * 0.88;
                    desVy = (sdy / sd) * spec.speed * 0.88;
                }
            } else {
                const faceYaw = Math.atan2(repairSite.planeX - ux, repairSite.planeY - uy);
                battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + normalizeAngle(faceYaw - battlefield.yaw[i]) * Math.min(1, dt * 8));
                battlefield.taskTimer[i] += dt;
                if (battlefield.taskTimer[i] >= 1.15) {
                    battlefield.taskTimer[i] = 0;
                    emitUnitIntent(battlefield, i, UNIT_INTENT_KINDS.WORK_BUILD, 1.5);
                    battlefield.projectiles.spawnImpact({
                        kind: IMPACT_KINDS.SPARK,
                        factionIdx: myFIdx,
                        x: ux + (repairSite.planeX - ux) * 0.55,
                        y: uy + (repairSite.planeY - uy) * 0.55,
                        z: 0.004,
                        duration: 0.30,
                        radius: 0.004,
                    });
                    battlefield.pendingSocietyMutations.push({
                        type: 'worker_site_progress',
                        siteId: repairSite.id,
                        factionId: myFid,
                        unitIndex: i,
                        unitUid: battlefield.unitUid[i],
                        mode: repairSite.status === 'constructing' ? 'build' : 'repair',
                        power: 1.45,
                        laborSeconds: repairSite.status === 'constructing' ? 1.15 : null,
                        nowSec: battlefield.simTimeSec,
                    });
                }
            }
        }
    }

    if (!pioneerRepairHandled) {
        let activePatrolPath = isTerritoryRoamer ? battlefield._unitPatrolPath.get(i) : null;
        if (activePatrolPath?.unreachable) {
            battlefield._unitPatrolPath.delete(i);
            activePatrolPath = null;
            battlefield.wanderTimer[i] = 0;
        } else if (activePatrolPath && dGoal <= 0.0085) {
            battlefield._unitPatrolPath.delete(i);
            activePatrolPath = null;
            battlefield.wanderTimer[i] = 1.4 + battlefield._nextRand() * 2.0;
        }

        const stuckNearCapital = isTerritoryRoamer && !activePatrolPath && battlefield._isNearCapitalHub(myFIdx, ux, uy);
        if (stuckNearCapital && battlefield.wanderTimer[i] > 0.35 && dGoal < 0.012) {
            battlefield.wanderTimer[i] = 0.15 + (i % 24) * 0.07;
        }

        if (battlefield.wanderTimer[i] <= 0 && !activePatrolPath) {
            const shouldPause = !stuckNearCapital && dGoal < 0.004 && battlefield._nextRand() < 0.36;
            if (shouldPause) {
                battlefield.goalX[i] = ux;
                battlefield.goalY[i] = uy;
                battlefield.wanderTimer[i] = 1.6 + battlefield._nextRand() * 2.0;
            } else if (isTerritoryRoamer && battlefield._stepPatrolAssignBudget > 0) {
                battlefield._stepPatrolAssignBudget -= 1;
                if (battlefield._assignTerritoryPatrolTarget(state, i, myFIdx, ux, uy)) {
                    battlefield.wanderTimer[i] = 5.5 + battlefield._nextRand() * 6.5;
                } else {
                    battlefield.wanderTimer[i] = 1.2 + battlefield._nextRand() * 1.5;
                }
            } else if (isTerritoryRoamer) {
                battlefield.wanderTimer[i] = 0.12 + (i % 7) * 0.05;
            } else {
                const patrolRad = mode === UNIT_ORDER_MODES.GARRISON_LINE ? 0.011 : 0.036;
                const ang = battlefield._nextRand() * Math.PI * 2;
                const dist = (0.35 + 0.65 * battlefield._nextRand()) * patrolRad;
                const candX = battlefield.homeX[i] + Math.cos(ang) * dist;
                const candY = battlefield.homeY[i] + Math.sin(ang) * dist;
                if (isCellPassable(candX, candY)) {
                    battlefield.goalX[i] = candX;
                    battlefield.goalY[i] = candY;
                } else {
                    battlefield.goalX[i] = battlefield.homeX[i];
                    battlefield.goalY[i] = battlefield.homeY[i];
                }
                battlefield.wanderTimer[i] = 2.6 + battlefield._nextRand() * 3.8;
            }
        }
        const rawGoalX = battlefield.goalX[i];
        const rawGoalY = battlefield.goalY[i];
        const dRaw = Math.hypot(rawGoalX - ux, rawGoalY - uy);
        let navX = rawGoalX;
        let navY = rawGoalY;
        // 统一始终通过 _steerViaUnitPath 推进/跟进避山 A* 航点（彻底根除原先 !activePatrolPath 跳过航点直撞山体的 BUG！）
        if (dRaw > 0.003) {
            const nav = battlefield._steerViaUnitPath(campaignMap, i, ux, uy, rawGoalX, rawGoalY, false, raster);
            navX = nav[0];
            navY = nav[1];
        }
        const dx = navX - ux;
        const dy = navY - uy;
        const d = Math.hypot(dx, dy);
        if (d > (navX === rawGoalX && navY === rawGoalY ? 0.0016 : 1e-5)) {
            const arriveRamp = Math.min(1, dRaw / 0.0055);
            const speedMult = mode === UNIT_ORDER_MODES.GARRISON_LINE && dRaw > 0.015
                ? 0.92
                : (isTerritoryRoamer ? 0.60 : 0.44);
            const targetSpeed = spec.speed * speedMult * arriveRamp;
            desVx = (dx / d) * targetSpeed;
            desVy = (dy / d) * targetSpeed;
        } else if (!hasHostileInRange && !spec.isVehicle) {
            const scanYaw = Math.sin(battlefield.simTimeSec * 0.85 + i * 1.37) * 0.65 + (i % 7) * 0.9;
            battlefield.yaw[i] = normalizeAngle(battlefield.yaw[i] + normalizeAngle(scanYaw - battlefield.yaw[i]) * Math.min(1, dt * 1.8));
        }
    }

    out.vx = desVx;
    out.vy = desVy;
}
