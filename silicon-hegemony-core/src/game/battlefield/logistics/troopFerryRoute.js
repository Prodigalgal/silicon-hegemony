import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { collectOperationalDocks, resolveDockBerthPoint } from './logisticsFacilities.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    findContinuousSeaPath,
    findNearestLandingShorePoint,
    hasClearLandLine,
} from '../continuousPathfinding.js';

/**
 * 规划「出发岛屿已完工码头 -> 海上连续 A* 轮渡航线 -> 目标岛屿码头或抢滩滩头 -> 目标岛屿陆路」完整跨岛路线！
 * - 一端有码头才能装货/下货/发船：出发岛屿上必须存在至少 1 座与出发点陆路连通的已完工码头（NAVAL_BASE），否则直接拒绝！
 * - 目标岛屿若有已完工码头（己方或贸易伙伴），优先码头对码头直航（双向装卸、返程可带货）；
 * - 若目标岛屿无码头（`destHasDock: false`）：仅允许单向滩头卸货/卸兵，不可在彼岸装货；若 `requireDestDock: true`（如双向跨海通商）则拒绝！
 */
export function findDockToIslandSeaRoute(state, factionId, originX, originY, targetX, targetY, {
    allowPartnerDockFactionId = null,
    requireDestDock = false,
    originDockId = null,
    destinationDockId = null,
} = {}) {
    const campaignMap = state?.campaignMap;
    const raster = getBaseMapRaster(campaignMap);
    if (!campaignMap || !raster?.hasSea) {
        return { ok: false, reason: 'no_sea', error: '当前地图无通航海域' };
    }
    const ownDocks = collectOperationalDocks(state, factionId);
    if (ownDocks.length === 0) {
        return {
            ok: false,
            reason: 'no_origin_dock',
            error: '目标位于跨海岛屿，且无码头岛屿只能单向收货卸兵、不能装货发船，请先在己方海岸修建并完工码头！',
        };
    }

    const [ox, oy] = clampToPassablePlanePoint(campaignMap, originX, originY, 20, { minMountainDist: 1, minSeaDist: 1 });
    const [tx, ty] = clampToPassablePlanePoint(campaignMap, targetX, targetY, 20, { minMountainDist: 1, minSeaDist: 1 });

    // 1. 筛选与出发点位于同一岛屿（陆路连通）的已完工码头，按综合距离排序
    const reachableOriginDocks = [];
    for (let i = 0; i < ownDocks.length; i += 1) {
        const dSite = ownDocks[i];
        if (originDockId && dSite.id !== originDockId) continue;
        const dockLandPt = clampToPassablePlanePoint(campaignMap, dSite.planeX, dSite.planeY, 12, { minMountainDist: 1, minSeaDist: 1 });
        const dDirect = Math.hypot(dockLandPt[0] - ox, dockLandPt[1] - oy);
        const landToDock = (dDirect <= 0.018 && hasClearLandLine(campaignMap, ox, oy, dockLandPt[0], dockLandPt[1], 0.25))
            ? { ok: true, waypoints: [[ox, oy], dockLandPt], length: dDirect }
            : findContinuousLandPath(campaignMap, ox, oy, dockLandPt[0], dockLandPt[1], { maxExpansions: 10000 });
        if (!landToDock.ok || landToDock.waypoints.length < 2) continue;
        const waterPt = resolveDockBerthPoint(campaignMap, dSite);
        if (!waterPt) continue;
        const score = landToDock.length * 1.1 + Math.hypot(dSite.planeX - tx, dSite.planeY - ty) * 0.85;
        reachableOriginDocks.push({
            dock: dSite,
            dockLandPt,
            waterPt,
            landToDock,
            score,
        });
    }
    if (reachableOriginDocks.length === 0) {
        return {
            ok: false,
            reason: 'no_origin_dock',
            error: '出发岛屿无已完工码头：无码头岛屿只能接收单向滩头卸货，不能上货发船，请先在该岛海岸修建码头！',
        };
    }
    reachableOriginDocks.sort((a, b) => a.score - b.score);

    // 2. 收集目标岛屿上可用的已完工码头（优先己方或通商伙伴的码头）
    const destDockCandidates = [...ownDocks];
    if (allowPartnerDockFactionId && allowPartnerDockFactionId !== factionId) {
        destDockCandidates.push(...collectOperationalDocks(state, allowPartnerDockFactionId));
    }

    const originChoices = reachableOriginDocks.slice(0, 3);
    for (let oi = 0; oi < originChoices.length; oi += 1) {
        const orig = originChoices[oi];

        // 2a. 优先匹配目标岛屿上已完工的码头（码头 → 码头双向装卸）
        let bestDestDock = null;
        let bestDestScore = Infinity;
        for (let di = 0; di < destDockCandidates.length; di += 1) {
            const dstDock = destDockCandidates[di];
            if (destinationDockId && dstDock.id !== destinationDockId) continue;
            if (dstDock.id === orig.dock.id) continue;
            const dstLandPt = clampToPassablePlanePoint(campaignMap, dstDock.planeX, dstDock.planeY, 12, { minMountainDist: 1, minSeaDist: 1 });
            const dGoal = Math.hypot(dstLandPt[0] - tx, dstLandPt[1] - ty);
            const landAfter = (dGoal <= 0.018 && hasClearLandLine(campaignMap, dstLandPt[0], dstLandPt[1], tx, ty, 0.25))
                ? { ok: true, waypoints: [dstLandPt, [tx, ty]], length: dGoal }
                : findContinuousLandPath(campaignMap, dstLandPt[0], dstLandPt[1], tx, ty, { maxExpansions: 10000 });
            if (!landAfter.ok || landAfter.waypoints.length < 2) continue;
            const dstWater = resolveDockBerthPoint(campaignMap, dstDock);
            if (!dstWater) continue;
            const seaRes = findContinuousSeaPath(campaignMap, orig.waterPt[0], orig.waterPt[1], dstWater[0], dstWater[1]);
            if (!seaRes.ok || seaRes.waypoints.length < 2) continue;
            const totalScore = seaRes.length + landAfter.length;
            if (totalScore < bestDestScore) {
                bestDestScore = totalScore;
                bestDestDock = {
                    destDock: dstDock,
                    landingShorePt: dstLandPt,
                    landingWaterPt: dstWater,
                    seaPath: seaRes,
                    landAfter,
                };
            }
        }
        if (bestDestDock) {
            return {
                ok: true,
                originDock: orig.dock,
                destDock: bestDestDock.destDock,
                destHasDock: true,
                canLoadAtDestination: true,
                dockLandPt: orig.dockLandPt,
                dockWaterPt: orig.waterPt,
                landingShorePt: bestDestDock.landingShorePt,
                landingWaterPt: bestDestDock.landingWaterPt,
                landLegToDock: orig.landToDock,
                seaWaypoints: bestDestDock.seaPath.waypoints,
                seaLength: bestDestDock.seaPath.length,
                landLegAfterLanding: bestDestDock.landAfter,
            };
        }
    }

    if (requireDestDock) {
        return {
            ok: false,
            reason: 'no_dest_dock',
            error: '目的地岛屿尚无已完工码头：彼岸只能单向卸货，不能上货返程，请先在目的地建好码头后再开展双向跨海贸易！',
        };
    }

    // 2b. 目标岛屿尚无码头：仅支持单向抢滩卸货/卸兵（返程必须空船回母港！）
    for (let oi = 0; oi < originChoices.length; oi += 1) {
        const orig = originChoices[oi];
        const beach = findNearestLandingShorePoint(campaignMap, tx, ty, orig.waterPt[0], orig.waterPt[1]);
        if (beach && beach.seaPath?.ok && beach.seaPath.waypoints.length >= 2) {
            const dGoal = Math.hypot(beach.shorePoint[0] - tx, beach.shorePoint[1] - ty);
            const landAfter = dGoal <= 0.018
                ? { ok: true, waypoints: [beach.shorePoint, [tx, ty]], length: dGoal }
                : findContinuousLandPath(campaignMap, beach.shorePoint[0], beach.shorePoint[1], tx, ty, { maxExpansions: 10000 });
            if (landAfter.ok && landAfter.waypoints.length >= 2) {
                return {
                    ok: true,
                    originDock: orig.dock,
                    destDock: null,
                    destHasDock: false,
                    canLoadAtDestination: false,
                    dockLandPt: orig.dockLandPt,
                    dockWaterPt: orig.waterPt,
                    landingShorePt: beach.shorePoint,
                    landingWaterPt: beach.waterPoint,
                    landLegToDock: orig.landToDock,
                    seaWaypoints: beach.seaPath.waypoints,
                    seaLength: beach.seaPath.length,
                    landLegAfterLanding: landAfter,
                };
            }
        }
    }

    return {
        ok: false,
        reason: 'no_sea_route',
        error: '出发码头与目标岛屿之间暂无可通航海上航道',
    };
}
