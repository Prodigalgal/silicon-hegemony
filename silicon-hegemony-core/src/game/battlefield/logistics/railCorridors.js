import { canConnectPassableStraight, collectFactionCities } from './logisticsFacilities.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { findContinuousLandPath, isPassablePlanePoint } from '../continuousPathfinding.js';
import { getEraDefinition, getFactionEraIndex } from '../../eraCatalog.js';
import { samplePolylineAtProgress } from '../societyLifecycleSim.js';

/**
 * 铁路曲线工程平滑（A* 折线去锯齿拉直 → 沿线绕避中间建筑 → 3 轮 Chaikin 大半径圆弧平滑 → 等弧长重采样）：
 * 彻底消除 90° 直角折断、网格锯齿与穿过中间建筑穿模，确保每处弯道均为平滑真实铁路弧线且严格绕山绕海！
 */
export function smoothRailWaypoints(campaignMap, rawWaypoints, { sitesById = null, ignoreSiteIds = null } = {}) {
    if (!Array.isArray(rawWaypoints) || rawWaypoints.length < 2) return rawWaypoints || [];
    // 1. 视线拉直（Line-of-sight string pulling）去除网格阶梯微抖
    let pts = [rawWaypoints[0]];
    let anchorIdx = 0;
    while (anchorIdx < rawWaypoints.length - 1) {
        let farthest = anchorIdx + 1;
        const maxLook = Math.min(rawWaypoints.length - 1, anchorIdx + 24);
        for (let probe = maxLook; probe > anchorIdx + 1; probe -= 1) {
            if (canConnectPassableStraight(
                campaignMap,
                rawWaypoints[anchorIdx][0],
                rawWaypoints[anchorIdx][1],
                rawWaypoints[probe][0],
                rawWaypoints[probe][1],
            )) {
                farthest = probe;
                break;
            }
        }
        pts.push(rawWaypoints[farthest]);
        anchorIdx = farthest;
    }

    // 2. 若段距太长先插分中点，避免 Chaikin 过度削减弯道切线
    const subdivided = [pts[0]];
    for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        const segD = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const pieces = Math.max(1, Math.ceil(segD / 0.016));
        for (let p = 1; p <= pieces; p += 1) {
            const t = p / pieces;
            subdivided.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    pts = subdivided;

    // 2b. 沿线中间建筑平滑绕避：将距离非端点建筑 < 0.0125 的中间路点柔和推至建筑外侧，形成优雅绕行弧线！
    if (sitesById) {
        const obstacles = [];
        for (const sid in sitesById) {
            if (!Object.hasOwn(sitesById, sid)) continue;
            if (ignoreSiteIds && ignoreSiteIds.has(sid)) continue;
            const s = sitesById[sid];
            if (!s || s.kind === WORLD_SITE_KINDS.FARMLAND || s.status === 'ruined') continue;
            obstacles.push(s);
        }
        if (obstacles.length > 0) {
            const avoidR = 0.0128;
            for (let i = 1; i < pts.length - 1; i += 1) {
                let px = pts[i][0];
                let py = pts[i][1];
                const prev = pts[i - 1];
                const next = pts[i + 1];
                const segDx = next[0] - prev[0];
                const segDy = next[1] - prev[1];
                const segL = Math.max(1e-5, Math.hypot(segDx, segDy));
                const perpX = -segDy / segL;
                const perpY = segDx / segL;
                for (let oi = 0; oi < obstacles.length; oi += 1) {
                    const ob = obstacles[oi];
                    const dx = px - ob.planeX;
                    const dy = py - ob.planeY;
                    const d = Math.hypot(dx, dy);
                    if (d < avoidR) {
                        const pushDist = avoidR + 0.0022;
                        const dirX = d > 1e-4 ? dx / d : perpX;
                        const dirY = d > 1e-4 ? dy / d : perpY;
                        const candA = [ob.planeX + dirX * pushDist, ob.planeY + dirY * pushDist];
                        const candB = [ob.planeX - dirX * pushDist, ob.planeY - dirY * pushDist];
                        if (isPassablePlanePoint(campaignMap, candA[0], candA[1])) {
                            px = candA[0];
                            py = candA[1];
                        } else if (isPassablePlanePoint(campaignMap, candB[0], candB[1])) {
                            px = candB[0];
                            py = candB[1];
                        }
                    }
                }
                pts[i] = [px, py];
            }
        }
    }

    // 3. 3 轮 Chaikin 圆弧平滑（每步校验陆地/非山脉可通行性，绝不穿山入海！）
    for (let pass = 0; pass < 3 && pts.length >= 3; pass += 1) {
        const next = [pts[0]];
        for (let i = 0; i < pts.length - 1; i += 1) {
            const a = pts[i];
            const b = pts[i + 1];
            const qx = a[0] * 0.75 + b[0] * 0.25;
            const qy = a[1] * 0.75 + b[1] * 0.25;
            const rx = a[0] * 0.25 + b[0] * 0.75;
            const ry = a[1] * 0.25 + b[1] * 0.75;
            if (i > 0) {
                next.push(isPassablePlanePoint(campaignMap, qx, qy) ? [qx, qy] : a);
            }
            if (i < pts.length - 2) {
                next.push(isPassablePlanePoint(campaignMap, rx, ry) ? [rx, ry] : b);
            }
        }
        next.push(pts[pts.length - 1]);
        pts = next;
    }

    // 4. 等弧长均匀重采样（间距 ~0.0046 平面单位），确保 3D 连续铁轨与列车转向丝滑流畅
    const resampled = [pts[0]];
    const stepLen = 0.0046;
    let accum = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
        let ax = pts[i][0];
        let ay = pts[i][1];
        const bx = pts[i + 1][0];
        const by = pts[i + 1][1];
        let segLen = Math.hypot(bx - ax, by - ay);
        if (segLen < 1e-6) continue;
        while (accum + segLen >= stepLen) {
            const remain = stepLen - accum;
            const t = remain / segLen;
            ax += (bx - ax) * t;
            ay += (by - ay) * t;
            resampled.push([ax, ay]);
            segLen -= remain;
            accum = 0;
        }
        accum += segLen;
    }
    const last = pts[pts.length - 1];
    const tail = resampled[resampled.length - 1];
    if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > 0.0008) {
        resampled.push(last);
    } else {
        resampled[resampled.length - 1] = last;
    }
    return resampled;
}

/**
 * 查找两座中心主城之间已由工人竣工通车（status === 'operational'）的实体铁路走廊。
 */
export function findOperationalRailCorridorBetween(sim, state, factionId, ax, ay, bx, by, maxSnapDist = 0.048) {
    if (!sim || !Array.isArray(sim.railCorridors) || sim.railCorridors.length === 0) return null;
    const byId = state?.worldSites?.byId || {};
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < sim.railCorridors.length; i += 1) {
        const c = sim.railCorridors[i];
        if (!c || c.status !== 'operational' || !Array.isArray(c.waypoints) || c.waypoints.length < 2) continue;
        const fromSite = byId[c.fromSiteId];
        const toSite = byId[c.toSiteId];
        if (!fromSite || !toSite) continue;
        if (fromSite.ownerFactionId !== factionId || toSite.ownerFactionId !== factionId) continue;
        if (fromSite.status === 'ruined' || toSite.status === 'ruined') continue;

        const wStart = c.waypoints[0];
        const wEnd = c.waypoints[c.waypoints.length - 1];
        const dFwd = Math.hypot(wStart[0] - ax, wStart[1] - ay) + Math.hypot(wEnd[0] - bx, wEnd[1] - by);
        const dRev = Math.hypot(wEnd[0] - ax, wEnd[1] - ay) + Math.hypot(wStart[0] - bx, wStart[1] - by);
        if (dFwd <= dRev && Math.hypot(wStart[0] - ax, wStart[1] - ay) <= maxSnapDist && Math.hypot(wEnd[0] - bx, wEnd[1] - by) <= maxSnapDist) {
            if (dFwd < bestScore) {
                bestScore = dFwd;
                best = { corridor: c, waypoints: c.waypoints, fromCity: fromSite, toCity: toSite };
            }
        } else if (Math.hypot(wEnd[0] - ax, wEnd[1] - ay) <= maxSnapDist && Math.hypot(wStart[0] - bx, wStart[1] - by) <= maxSnapDist) {
            if (dRev < bestScore) {
                bestScore = dRev;
                best = { corridor: c, waypoints: c.waypoints.slice().reverse(), fromCity: toSite, toCity: fromSite };
            }
        }
    }
    return best;
}

/**
 * 持久化规划中心主城之间的干线铁路网（仅中心建筑 CITY ↔ CITY 才能修铁路！）：
 * - 绝不覆盖或清空已规划/已建成的铁路（彻底根治铁路闪烁消失 BUG！）；
 * - 所有新规划铁路均以 status='constructing', builtProgress=0 入队，必须由 3D 工人从仓库搬运建材到轨头逐段铺设完成，绝非瞬间生成；
 * - 路径经过 A* 绕山 + 拉直 + 3 轮 Chaikin 大半径圆弧平滑，彻底消除直角折断与网格锯齿！
 */
export function planSandboxRailCorridors(sim, state, { maxNewPerCall = 1, force = false } = {}) {
    if (!sim || !state?.campaignMap || !state?.worldSites?.byId) return;
    if (!Array.isArray(sim.railCorridors)) sim.railCorridors = [];
    if (!sim._railCorridorCache) sim._railCorridorCache = new Map();

    const byId = state.worldSites.byId;
    // 清理两端主城均被永久删除的失效条目（保留被占领或仍在建设的物理轨道，绝不无故消失！）
    for (let i = sim.railCorridors.length - 1; i >= 0; i -= 1) {
        const c = sim.railCorridors[i];
        if (!c || !byId[c.fromSiteId] || !byId[c.toSiteId]) {
            sim.railCorridors.splice(i, 1);
            sim.railCorridorVersion = (sim.railCorridorVersion || 0) + 1;
        }
    }

    const rev = Number(state.worldSites.revision) || 0;
    if (!force && sim._railCorridorSiteRev === rev) return;

    // 仅当主城结构（城市数量/归属/完工态）实际变动时才重新规划铁路，避免建筑掉血/施工进度微增触发无效全扫！
    if (!force) {
        let citySig = 0;
        let cityCnt = 0;
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (!s || s.kind !== WORLD_SITE_KINDS.CITY || s.status === 'constructing' || s.status === 'ruined' || !s.ownerFactionId) continue;
            cityCnt += 1;
            const fIdx = sim.factionIdxById?.get(s.ownerFactionId) ?? 0;
            citySig = (Math.imul(citySig, 31) + ((s.planeX * 1000) | 0) + ((s.planeY * 1000) | 0) * 17 + fIdx * 131) | 0;
        }
        const sigKey = `${cityCnt}:${citySig}:${sim.railCorridors.length}`;
        if (sim._railCorridorCitySig === sigKey) {
            sim._railCorridorSiteRev = rev;
            return;
        }
        sim._railCorridorCitySig = sigKey;
    }

    const existingPairs = new Set();
    const constructingByFaction = new Map();
    for (let i = 0; i < sim.railCorridors.length; i += 1) {
        const c = sim.railCorridors[i];
        const pk = c.pairKey || (c.fromSiteId < c.toSiteId ? `${c.fromSiteId}::${c.toSiteId}` : `${c.toSiteId}::${c.fromSiteId}`);
        existingPairs.add(pk);
        if (c.status === 'constructing') {
            constructingByFaction.set(c.factionId, (constructingByFaction.get(c.factionId) || 0) + 1);
        }
    }

    const factionIds = Object.keys(state.factions || {});
    let computedThisCall = 0;
    let hasPending = false;

    for (let fi = 0; fi < factionIds.length; fi += 1) {
        const fid = factionIds[fi];
        const fac = state.factions[fid];
        if (!fac || fac.isDefeated || fac.eliminated) continue;
        const fEra = getFactionEraIndex(fac, 3);
        if (fEra < 2) continue;

        // 仅中心建筑（CITY 主城/省城）之间允许规划干线铁路！
        const cities = collectFactionCities(state, fid).filter((c) => c.status !== 'constructing');
        if (cities.length < 2) continue;

        // 每个势力同时聚焦修建 1 条铁路（避免工人分散导致多条半拉子工程）
        if ((constructingByFaction.get(fid) || 0) >= 1) continue;

        // Prim 最小生成树连接法：让每座新省城连向距离最近的已入网中心城池，构建自然干线铁路网！
        const capital = cities.find((c) => c.isCapital) || cities[0];
        const connected = new Set([capital.id]);
        for (let i = 0; i < sim.railCorridors.length; i += 1) {
            const c = sim.railCorridors[i];
            if (c.factionId === fid) {
                connected.add(c.fromSiteId);
                connected.add(c.toSiteId);
            }
        }

        let bestPair = null;
        let bestDist = Infinity;
        for (let ci = 0; ci < cities.length; ci += 1) {
            const dst = cities[ci];
            if (connected.has(dst.id)) continue;
            for (let cj = 0; cj < cities.length; cj += 1) {
                const src = cities[cj];
                if (!connected.has(src.id) || src.id === dst.id) continue;
                const pk = src.id < dst.id ? `${src.id}::${dst.id}` : `${dst.id}::${src.id}`;
                if (existingPairs.has(pk) || sim._railCorridorCache.get(pk) === null) continue;
                const d = Math.hypot(src.planeX - dst.planeX, src.planeY - dst.planeY);
                if (d >= 0.042 && d < bestDist) {
                    bestDist = d;
                    bestPair = [src, dst, pk];
                }
            }
        }
        if (!bestPair) continue;
        if (sim.railCorridors.length >= 24) break;
        if (computedThisCall >= maxNewPerCall) {
            hasPending = true;
            continue;
        }
        computedThisCall += 1;

        const [fromCity, toCity, pk] = bestPair;
        let smoothWp = sim._railCorridorCache.get(pk);
        if (!smoothWp) {
            const path = findContinuousLandPath(state.campaignMap, fromCity.planeX, fromCity.planeY, toCity.planeX, toCity.planeY);
            if (!path.ok || path.waypoints.length < 2) {
                sim._railCorridorCache.set(pk, null);
                continue;
            }
            smoothWp = smoothRailWaypoints(state.campaignMap, path.waypoints, {
                sitesById: byId,
                ignoreSiteIds: new Set([fromCity.id, toCity.id]),
            });
            sim._railCorridorCache.set(pk, smoothWp);
        }
        const head0 = samplePolylineAtProgress(smoothWp, 0);
        const materialsRequired = Math.max(4, Math.min(12, Math.round(head0.totalLen * 64)));
        const corridor = {
            id: `rail:${pk}`,
            pairKey: pk,
            factionId: fid,
            fromSiteId: fromCity.id,
            toSiteId: toCity.id,
            fromName: fromCity.name || fromCity.id,
            toName: toCity.name || toCity.id,
            waypoints: smoothWp,
            totalLen: head0.totalLen,
            status: 'constructing',
            builtProgress: 0,
            materialsDelivered: 0,
            materialsRequired,
            headX: head0.x,
            headY: head0.y,
            headYaw: head0.yaw,
            createdAtSec: sim.simTimeSec,
        };
        sim.railCorridors.push(corridor);
        existingPairs.add(pk);
        constructingByFaction.set(fid, (constructingByFaction.get(fid) || 0) + 1);
        sim.railCorridorVersion = (sim.railCorridorVersion || 0) + 1;
        sim.summaryRevision += 1;
    }
    if (!hasPending) {
        sim._railCorridorSiteRev = rev;
    }
}

export const refreshSandboxRailCorridors = planSandboxRailCorridors;

/**
 * 玩家手动下达「修筑铁路」指令（像素沙盒模式）：自动连接目标周边中心主城与最近己方主城，生成待工人铺设的平滑铁路干线！
 */
export function planDirectSandboxRailCorridor(sim, state, factionId, targetX, targetY, {
    targetRegionId = null, materialBudget = Infinity,
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) {
        return { ok: false, error: '缺少战场上下文或势力 ID' };
    }
    const fac = state.factions?.[factionId];
    const fEra = getFactionEraIndex(fac, 3);
    if (fEra < 2) {
        return { ok: false, error: `修筑城际铁路需先演进至【${getEraDefinition(2).zh}时代】` };
    }
    const cities = collectFactionCities(state, factionId).filter((c) => c.status !== 'constructing');
    if (cities.length < 2) {
        return { ok: false, error: '铁路仅用于连接两座中心主城，请先派遣工兵开拓第二座省城' };
    }
    if (!Array.isArray(sim.railCorridors)) sim.railCorridors = [];
    const existingPairs = new Set(sim.railCorridors.map((c) => c.pairKey || (c.fromSiteId < c.toSiteId ? `${c.fromSiteId}::${c.toSiteId}` : `${c.toSiteId}::${c.fromSiteId}`)));

    // 选定距点击坐标最近的中心城池作为端点 A，再连接最近的一座尚未直连铁路的己方中心城池 B
    let dstCity = null;
    let bestClickD = Infinity;
    for (let i = 0; i < cities.length; i += 1) {
        if (targetRegionId && cities[i].regionId !== targetRegionId) continue;
        const d = Math.hypot(cities[i].planeX - targetX, cities[i].planeY - targetY);
        if (d < bestClickD) {
            bestClickD = d;
            dstCity = cities[i];
        }
    }
    if (!dstCity) return { ok: false, error: '目标区域没有可接入铁路的城市。' };
    let srcCity = null;
    let bestLinkD = Infinity;
    for (let i = 0; i < cities.length; i += 1) {
        const cand = cities[i];
        if (cand.id === dstCity.id) continue;
        const pk = cand.id < dstCity.id ? `${cand.id}::${dstCity.id}` : `${dstCity.id}::${cand.id}`;
        if (existingPairs.has(pk)) continue;
        const d = Math.hypot(cand.planeX - dstCity.planeX, cand.planeY - dstCity.planeY);
        if (d < bestLinkD) {
            bestLinkD = d;
            srcCity = cand;
        }
    }
    if (!srcCity) {
        return { ok: false, error: `${dstCity.name || '该主城'} 已与周边全部己方中心主城铺通铁路` };
    }
    const path = findContinuousLandPath(state.campaignMap, srcCity.planeX, srcCity.planeY, dstCity.planeX, dstCity.planeY);
    if (!path.ok || path.waypoints.length < 2) {
        return { ok: false, error: '两座主城之间被海域或连绵山脉阻断，无法陆路铺轨，请使用空运联系' };
    }
    const smoothWp = smoothRailWaypoints(state.campaignMap, path.waypoints, {
        sitesById: state.worldSites?.byId || null,
        ignoreSiteIds: new Set([srcCity.id, dstCity.id]),
    });
    const pk = srcCity.id < dstCity.id ? `${srcCity.id}::${dstCity.id}` : `${dstCity.id}::${srcCity.id}`;
    const head0 = samplePolylineAtProgress(smoothWp, 0);
    const materialsRequired = Math.max(4, Math.min(12, Math.round(head0.totalLen * 64)));
    if (materialsRequired * 3 > materialBudget) return { ok: false, error: '铁路材料额度不足。' };
    const corridor = {
        id: `rail:${pk}`,
        pairKey: pk,
        factionId,
        fromSiteId: srcCity.id,
        toSiteId: dstCity.id,
        fromName: srcCity.name || srcCity.id,
        toName: dstCity.name || dstCity.id,
        waypoints: smoothWp,
        totalLen: head0.totalLen,
        status: 'constructing',
        builtProgress: 0,
        materialsDelivered: 0,
        materialsRequired,
        headX: head0.x,
        headY: head0.y,
        headYaw: head0.yaw,
        createdAtSec: sim.simTimeSec,
    };
    sim.railCorridors.push(corridor);
    sim.railCorridorVersion = (sim.railCorridorVersion || 0) + 1;
    sim.summaryRevision += 1;
    return { ok: true, corridor };
}
