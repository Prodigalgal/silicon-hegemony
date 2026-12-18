import { BATTLEFIELD_ROLES, isCorpsEligibleRole, ROLE_SPEC_BY_CODE, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint, findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { findDockToIslandSeaRoute } from '../sandboxLogistics.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { releaseFieldCoverSlot } from '../../../ai/tactics/fieldCoverAi.js';
import { equipmentLacksCrew } from './equipmentCrew.js';
import { bindGarrisonPost, sampleGarrisonPost } from './garrisonPosts.js';
import { hasCorpsCaptain, isCorpsCaptain, replaceCorpsCaptain, selectInitialCorpsCaptain, setCorpsPhase } from './corpsLeadership.js';

export function isAvailableForReserveAssault(sim, unitIdx) {
    return sim.corpsId[unitIdx] < 0
        && sim.orderMode[unitIdx] === UNIT_ORDER_MODES.LOOSE_PATROL
        && sim.embarkedFerryId[unitIdx] < 0 && !sim.equipmentCrewByUnit.has(unitIdx) && !equipmentLacksCrew(sim, unitIdx);
}

export function issueAssaultOrder(battlefield, state, factionId, targetX, targetY, {
    forceRatio = 0.65,
    corpsId = null,
    name = null,
    rallyX = null,
    rallyY = null,
    reserveLooseUnits = null,
    minimumAssaultUnits = 1,
} = {}) {
    const campaignMap = state?.campaignMap;
    if (!campaignMap || !factionId) return { ok: false, error: '缺少地图或势力参数' };
    const fIdx = battlefield.factionIdxById.get(factionId);
    if (fIdx === undefined) return { ok: false, error: '该势力在战场无活跃部队' };

    const [tx, ty] = clampToPassablePlanePoint(campaignMap, targetX, targetY, 28, { minMountainDist: 2, minSeaDist: 2 });

    if (corpsId !== null && battlefield.corpsById.has(corpsId)) {
        const corps = battlefield.corpsById.get(corpsId);
        if (corps.factionId === factionId && (hasCorpsCaptain(battlefield, corps) || replaceCorpsCaptain(battlefield, corps))) {
            const cx = battlefield.x[corps.captainIdx];
            const cy = battlefield.y[corps.captainIdx];
            let pathRes = findContinuousLandPath(campaignMap, cx, cy, tx, ty);
            let ferryPlan = null;
            if (!pathRes.ok || pathRes.waypoints.length < 2) {
                const seaRoute = findDockToIslandSeaRoute(state, factionId, cx, cy, tx, ty);
                if (!seaRoute.ok) {
                    return {
                        ok: false,
                        error: seaRoute.error || '目标位于跨海岛屿，请先在己方海岸修建并完工码头/渡口后再发起轮渡渡海！',
                    };
                }
                const seaAvail = getFactionVehicleAvailability(battlefield, factionId, 'sea');
                if (seaAvail.total <= 0 && seaAvail.building <= 0) {
                    return {
                        ok: false,
                        reason: seaAvail.destroyed > 0 ? 'all_vehicles_destroyed' : 'no_vehicles_built',
                        error: seaAvail.destroyed > 0
                            ? '全部渡船已被敌方击毁（当前保有 0 艘），请先在「车船机队」于码头重新建造渡船后再渡海突击！'
                            : '码头已完工，但尚未建造渡船（当前保有 0 艘），请先在「车船机队」于码头建造渡船后再渡海突击！',
                    };
                }
                pathRes = seaRoute.landLegToDock;
                ferryPlan = {
                    originDockSiteId: seaRoute.originDock.id,
                    destDockSiteId: seaRoute.destDock?.id || null,
                    dockX: seaRoute.originDock.planeX,
                    dockY: seaRoute.originDock.planeY,
                    seaWaypoints: seaRoute.seaWaypoints,
                    landingShorePt: seaRoute.landingShorePt,
                    landLegAfterLanding: seaRoute.landLegAfterLanding.waypoints,
                    targetX: tx,
                    targetY: ty,
                    phase: 'march_to_dock',
                    embarkTimerSec: 0,
                    ferryConvoyId: -1,
                };
            }
            corps.orderType = 'assault';
            corps.targetX = tx;
            corps.targetY = ty;
            corps.waypoints = pathRes.waypoints;
            corps.waypointIdx = Math.min(1, pathRes.waypoints.length - 1);
            corps.ferryPlan = ferryPlan;
            delete corps.phaseDecision;
            setCorpsPhase(corps, 'advancing', 'new_assault_order', battlefield.simTimeSec);
            delete corps.defense;
            delete corps.marchAnchor;
            corps.lowReadinessSec = 0;
            corps._stallSec = 0;
            corps._lastCapX = cx;
            corps._lastCapY = cy;
            for (let i = 0; i < battlefield.capacity; i += 1) {
                if (battlefield.alive[i] && battlefield.corpsId[i] === corpsId) {
                    releaseFieldCoverSlot(battlefield, i);
                    battlefield.orderMode[i] = UNIT_ORDER_MODES.CORPS_MARCH;
                    battlefield._unitPatrolPath.delete(i);
                }
            }
            battlefield.summaryRevision += 1;
            return {
                ok: true,
                corpsId,
                captainIdx: corps.captainIdx,
                recruitedCount: corps.unitCount,
                viaFerry: Boolean(ferryPlan),
                detouredMountain: Boolean(pathRes.detouredMountain),
                waypoints: pathRes.waypoints,
            };
        }
    }

    const keepFrontReserves = Number.isInteger(reserveLooseUnits) && reserveLooseUnits >= 0;
    const candidates = [];
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (!battlefield.alive[i] || battlefield.factionIdx[i] !== fIdx) continue;
        if (battlefield.embarkedFerryId[i] >= 0 || battlefield.equipmentCrewByUnit.has(i) || equipmentLacksCrew(battlefield, i)) continue;
        // 仅正规军可被集团军集结征调：民兵/工人/普通群众/工兵/军团长绝不受集团军直接控制！
        if (!isCorpsEligibleRole(battlefield.role[i]) || isCorpsCaptain(battlefield, i)) continue;
        if (keepFrontReserves && !isAvailableForReserveAssault(battlefield, i)) continue;
        const m = battlefield.orderMode[i];
        if (m !== UNIT_ORDER_MODES.LOOSE_PATROL && m !== UNIT_ORDER_MODES.GARRISON_LINE && m !== UNIT_ORDER_MODES.CORPS_HOLD) continue;
        candidates.push({ idx: i, role: battlefield.role[i], dist: Math.hypot(battlefield.x[i] - tx, battlefield.y[i] - ty) });
    }

    if (!keepFrontReserves && candidates.length < 4) {
        for (let i = 0; i < battlefield.capacity; i += 1) {
            if (!battlefield.alive[i] || battlefield.factionIdx[i] !== fIdx) continue;
            if (battlefield.embarkedFerryId[i] >= 0 || battlefield.equipmentCrewByUnit.has(i) || equipmentLacksCrew(battlefield, i)) continue;
            if (!isCorpsEligibleRole(battlefield.role[i]) || battlefield.corpsId[i] >= 0) continue;
            if (candidates.some((c) => c.idx === i)) continue;
            candidates.push({ idx: i, role: battlefield.role[i], dist: Math.hypot(battlefield.x[i] - tx, battlefield.y[i] - ty) + 0.15 });
        }
    }

    const maxRecruits = keepFrontReserves ? candidates.length - reserveLooseUnits : candidates.length;
    if (keepFrontReserves && maxRecruits < minimumAssaultUnits) {
        return { ok: false, reason: 'frontline_reserve_required', error: '保留其他战线守备后，当前兵力不足以发起突击' };
    }
    if (maxRecruits <= 0) {
        return { ok: false, error: '当前没有可抽调的机动兵力' };
    }

    candidates.sort((a, b) => a.dist - b.dist);
    const clampedRatio = Math.max(0.2, Math.min(0.95, Number(forceRatio) || 0.65));
    const desiredTotal = Math.min(maxRecruits, Math.max(Math.min(candidates.length, 8), minimumAssaultUnits, Math.round(candidates.length * clampedRatio)));

    const byRole = Array.from({ length: ROLE_SPEC_BY_CODE.length }, () => []);
    for (let i = 0; i < candidates.length; i += 1) {
        const r = candidates[i].role;
        byRole[r]?.push(candidates[i]);
    }
    const selected = [];
    const pickedSet = new Set();
    const pickFromBucket = (bucket, quota) => {
        for (let i = 0; i < bucket.length && i < quota && (!keepFrontReserves || selected.length < maxRecruits); i += 1) {
            if (!pickedSet.has(bucket[i].idx)) {
                pickedSet.add(bucket[i].idx);
                selected.push(bucket[i]);
            }
        }
    };
    pickFromBucket(byRole[BATTLEFIELD_ROLES.TANK], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.TANK].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.CHARIOT], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.CHARIOT].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.ARTILLERY], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.ARTILLERY].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.AA_VEHICLE], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.AA_VEHICLE].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.SAM_VEHICLE], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.SAM_VEHICLE].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.ROCKET_TROOPER], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.ROCKET_TROOPER].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.VANGUARD], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.VANGUARD].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.ARCHER], Math.max(1, Math.round(byRole[BATTLEFIELD_ROLES.ARCHER].length * clampedRatio)));
    pickFromBucket(byRole[BATTLEFIELD_ROLES.MG_TROOPER], Math.max(2, Math.round(byRole[BATTLEFIELD_ROLES.MG_TROOPER].length * clampedRatio)));
    for (let i = 0; i < candidates.length && selected.length < desiredTotal; i += 1) {
        if (!pickedSet.has(candidates[i].idx)) {
            pickedSet.add(candidates[i].idx);
            selected.push(candidates[i]);
        }
    }

    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < selected.length; i += 1) {
        sumX += battlefield.x[selected[i].idx];
        sumY += battlefield.y[selected[i].idx];
    }
    const rawRallyX = Number.isFinite(rallyX) ? rallyX : (sumX / selected.length);
    const rawRallyY = Number.isFinite(rallyY) ? rallyY : (sumY / selected.length);
    const [rx, ry] = clampToPassablePlanePoint(campaignMap, rawRallyX, rawRallyY, 28, { minMountainDist: 2, minSeaDist: 2 });

    let pathRes = findContinuousLandPath(campaignMap, rx, ry, tx, ty);
    let ferryPlan = null;
    if (!pathRes.ok || pathRes.waypoints.length < 2) {
        // 跨海渡岛突击：若本岛已修建并完工码头，自动规划「全团开赴码头 -> 登船轮渡渡海 -> 抢滩/靠港登岸突击」！
        const seaRoute = findDockToIslandSeaRoute(state, factionId, rx, ry, tx, ty);
        if (!seaRoute.ok) {
            const raster = getBaseMapRaster(campaignMap);
            return {
                ok: false,
                error: raster?.hasSea
                    ? (seaRoute.error || '目标位于跨海岛屿，请先在己方海岸修建并完工码头/渡口后再发起轮渡渡海！')
                    : '目标位于陆路不可达区域（跨海或被封闭）',
            };
        }
        const seaAvail = getFactionVehicleAvailability(battlefield, factionId, 'sea');
        if (seaAvail.total <= 0 && seaAvail.building <= 0) {
            return {
                ok: false,
                reason: seaAvail.destroyed > 0 ? 'all_vehicles_destroyed' : 'no_vehicles_built',
                error: seaAvail.destroyed > 0
                    ? '全部渡船已被敌方击毁（当前保有 0 艘），请先在「车船机队」于码头重新建造渡船后再渡海突击！'
                    : '码头已完工，但尚未建造渡船（当前保有 0 艘），请先在「车船机队」于码头建造渡船后再渡海突击！',
            };
        }
        pathRes = seaRoute.landLegToDock;
        ferryPlan = {
            originDockSiteId: seaRoute.originDock.id,
            destDockSiteId: seaRoute.destDock?.id || null,
            dockX: seaRoute.originDock.planeX,
            dockY: seaRoute.originDock.planeY,
            seaWaypoints: seaRoute.seaWaypoints,
            landingShorePt: seaRoute.landingShorePt,
            landLegAfterLanding: seaRoute.landLegAfterLanding.waypoints,
            targetX: tx,
            targetY: ty,
            phase: 'march_to_dock',
            embarkTimerSec: 0,
            ferryConvoyId: -1,
        };
    }

    const newCorpsId = battlefield.nextCorpsId;
    battlefield.nextCorpsId += 1;

    const captainIdx = selectInitialCorpsCaptain(battlefield, selected, rx, ry);
    battlefield.corpsId[captainIdx] = newCorpsId;
    battlefield.orderMode[captainIdx] = UNIT_ORDER_MODES.RALLY_TO_CAPTAIN;
    battlefield._unitPatrolPath.delete(captainIdx);
    battlefield.formSlotX[captainIdx] = 0;
    battlefield.formSlotY[captainIdx] = 0;

    const roleCounters = new Uint16Array(ROLE_SPEC_BY_CODE.length);
    for (let i = 0; i < selected.length; i += 1) {
        const uIdx = selected[i].idx;
        if (uIdx === captainIdx) continue;
        const r = battlefield.role[uIdx];
        const k = roleCounters[r];
        roleCounters[r] += 1;
        const [fx, fy] = battlefield._computeFormationSlot(r, k);
        battlefield.corpsId[uIdx] = newCorpsId;
        battlefield.orderMode[uIdx] = UNIT_ORDER_MODES.RALLY_TO_CAPTAIN;
        battlefield._unitPatrolPath.delete(uIdx);
        battlefield.formSlotX[uIdx] = fx;
        battlefield.formSlotY[uIdx] = fy;
    }

    const corpsRecord = {
        id: newCorpsId,
        factionId,
        factionIdx: fIdx,
        name: name || `第${newCorpsId}混编团`,
        captainIdx,
        captainUid: battlefield.unitUid[captainIdx],
        orderType: 'assault',
        state: 'rallying',
        phaseDecision: { phase: 'rallying', reason: 'new_assault_order', atSec: battlefield.simTimeSec,
            waypointIndex: Math.min(1, pathRes.waypoints.length - 1) },
        rallyX: rx,
        rallyY: ry,
        targetX: tx,
        targetY: ty,
        lineFrom: null,
        lineTo: null,
        waypoints: pathRes.waypoints,
        waypointIdx: Math.min(1, pathRes.waypoints.length - 1),
        ferryPlan,
        rallyElapsedSec: 0,
        rallyDurationSec: 4.0,
        createdAtSec: battlefield.simTimeSec,
        initialUnitCount: selected.length,
        unitCount: selected.length,
        countsByRole: {},
        ammoRatio: 1.0,
        inCombat: false,
    };
    battlefield.corpsById.set(newCorpsId, corpsRecord);
    battlefield._recomputeCorpsCounts(corpsRecord);
    battlefield.summaryRevision += 1;

    return {
        ok: true,
        corpsId: newCorpsId,
        captainIdx,
        recruitedCount: corpsRecord.unitCount,
        viaFerry: Boolean(ferryPlan),
        detouredMountain: Boolean(pathRes.detouredMountain),
        waypoints: pathRes.waypoints,
        rallyPoint: [rx, ry],
    };
}

export function issueGarrisonLineOrder(battlefield, state, factionId, fromX, fromY, toX, toY, {
    forceRatio = 0.50, name = null, acceptCandidate = null, keepReserve = false, acceptPost = null,
} = {}) {
    const campaignMap = state?.campaignMap;
    if (!campaignMap || !factionId) return { ok: false, error: '缺少地图或势力参数' };
    const fIdx = battlefield.factionIdxById.get(factionId);
    if (fIdx === undefined) return { ok: false, error: '该势力在战场无活跃部队' };

    // 沿用户/AI 指定的防线起止点采样，若中间隔山则自动按连续避山 A* 弧线折绕铺设防线，绝不画穿山直线！
    const [fClampedX, fClampedY] = clampToPassablePlanePoint(campaignMap, fromX, fromY, 28, { minMountainDist: 2, minSeaDist: 2 });
    const [tClampedX, tClampedY] = clampToPassablePlanePoint(campaignMap, toX, toY, 28, { minMountainDist: 2, minSeaDist: 2 });
    let posts = [];
    if (hasClearLandLine(campaignMap, fClampedX, fClampedY, tClampedX, tClampedY, { clearanceCells: 0.90 })) {
        const samples = 24;
        for (let s = 0; s <= samples; s += 1) {
            const t = s / samples;
            const px = fClampedX + (tClampedX - fClampedX) * t;
            const py = fClampedY + (tClampedY - fClampedY) * t;
            if (isPassablePlanePoint(campaignMap, px, py)) {
                posts.push([px, py]);
            }
        }
    } else {
        const linePath = findContinuousLandPath(campaignMap, fClampedX, fClampedY, tClampedX, tClampedY);
        if (linePath.ok && linePath.waypoints.length >= 2) {
            const wps = linePath.waypoints;
            for (let w = 0; w < wps.length - 1; w += 1) {
                const segLen = Math.hypot(wps[w + 1][0] - wps[w][0], wps[w + 1][1] - wps[w][1]);
                const subSteps = Math.max(2, Math.min(12, Math.ceil(segLen / 0.008)));
                for (let s = (w === 0 ? 0 : 1); s <= subSteps; s += 1) {
                    const t = s / subSteps;
                    const px = wps[w][0] + (wps[w + 1][0] - wps[w][0]) * t;
                    const py = wps[w][1] + (wps[w + 1][1] - wps[w][1]) * t;
                    if (isPassablePlanePoint(campaignMap, px, py)) {
                        posts.push([px, py]);
                    }
                }
            }
        }
    }
    if (acceptPost) posts = posts.filter(point => acceptPost(...point));
    if (posts.length === 0) {
        if (acceptCandidate) return { ok: false, error: '防线两端之间没有可到达的陆路。' };
        const [cx, cy] = clampToPassablePlanePoint(campaignMap, (fromX + toX) * 0.5, (fromY + toY) * 0.5, 28, { minMountainDist: 2, minSeaDist: 2 });
        posts.push([cx, cy]);
    }

    const midPost = posts[Math.floor(posts.length / 2)];
    const candidates = [];
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (!battlefield.alive[i] || battlefield.factionIdx[i] !== fIdx) continue;
        if (battlefield.embarkedFerryId[i] >= 0 || battlefield.equipmentCrewByUnit.has(i) || equipmentLacksCrew(battlefield, i)) continue;
        if (!isCorpsEligibleRole(battlefield.role[i]) || isCorpsCaptain(battlefield, i)) continue;
        if (battlefield.orderMode[i] !== UNIT_ORDER_MODES.LOOSE_PATROL && battlefield.orderMode[i] !== UNIT_ORDER_MODES.CORPS_HOLD) continue;
        if (acceptCandidate && (!acceptCandidate(i) || battlefield.suppression[i] >= 0.5
            || battlefield.morale[i] < 0.42 || battlefield.hp[i] < battlefield.maxHp[i] * 0.45
            || (battlefield.maxAmmo[i] > 0 && battlefield.ammo[i] <= 1))) continue;
        candidates.push({ idx: i, dist: Math.hypot(battlefield.x[i] - midPost[0], battlefield.y[i] - midPost[1]) });
    }
    if (candidates.length === 0) {
        return { ok: false, error: '暂无松散兵力可派往防线驻守' };
    }
    candidates.sort((a, b) => a.dist - b.dist);
    const desiredCount = Math.max(Math.min(candidates.length, 6), Math.round(candidates.length * Math.max(0.2, Math.min(0.85, forceRatio))));
    const pickCount = keepReserve ? Math.min(desiredCount, Math.max(1, candidates.length - 2)) : desiredCount;
    const selected = candidates.slice(0, pickCount);

    const newCorpsId = battlefield.nextCorpsId;
    battlefield.nextCorpsId += 1;

    const captainIdx = selectInitialCorpsCaptain(battlefield, selected, midPost[0], midPost[1]);
    const captainPost = { x: midPost[0], y: midPost[1] };
    bindGarrisonPost(battlefield, newCorpsId, captainPost, captainIdx);
    const guardPosts = [captainPost];
    const soldiers = selected.filter(({ idx }) => idx !== captainIdx);
    for (let i = 0; i < soldiers.length; i += 1) {
        const [x, y] = sampleGarrisonPost(posts, i, soldiers.length);
        const post = { x, y };
        bindGarrisonPost(battlefield, newCorpsId, post, soldiers[i].idx);
        guardPosts.push(post);
    }

    const corpsRecord = {
        id: newCorpsId,
        factionId,
        factionIdx: fIdx,
        name: name || `第${newCorpsId}守备团`,
        captainIdx,
        captainUid: battlefield.unitUid[captainIdx],
        orderType: 'garrison',
        state: 'holding',
        phaseDecision: { phase: 'holding', reason: 'new_garrison_order', atSec: battlefield.simTimeSec, waypointIndex: 0 },
        rallyX: midPost[0],
        rallyY: midPost[1],
        targetX: midPost[0],
        targetY: midPost[1],
        lineFrom: [posts[0][0], posts[0][1]],
        lineTo: [posts[posts.length - 1][0], posts[posts.length - 1][1]],
        waypoints: posts,
        waypointIdx: 0,
        rallyElapsedSec: 0,
        rallyDurationSec: 0,
        createdAtSec: battlefield.simTimeSec,
        initialUnitCount: guardPosts.length,
        unitCount: guardPosts.length,
        countsByRole: {},
        ammoRatio: 1.0,
        inCombat: false,
        defense: { posts: guardPosts },
    };
    battlefield.corpsById.set(newCorpsId, corpsRecord);
    battlefield._recomputeCorpsCounts(corpsRecord);
    battlefield.summaryRevision += 1;

    return {
        ok: true,
        corpsId: newCorpsId,
        captainIdx,
        assignedCount: corpsRecord.unitCount,
        lineFrom: corpsRecord.lineFrom,
        lineTo: corpsRecord.lineTo,
    };
}

/**
 * 下达高层「区域巡逻」指令（守卫山口、海岸线或后方腹地）。
 */
export function issuePatrolAreaOrder(battlefield, state, factionId, centerX, centerY, { radius = 0.042, forceRatio = 0.35, name = null } = {}) {
    const campaignMap = state?.campaignMap;
    if (!campaignMap || !factionId) return { ok: false, error: '缺少地图或势力参数' };
    const [cx, cy] = clampToPassablePlanePoint(campaignMap, centerX, centerY, 28, { minMountainDist: 2, minSeaDist: 2 });
    const rad = Math.max(0.018, Math.min(0.09, Number(radius) || 0.042));
    const res = battlefield.issueGarrisonLineOrder(
        state,
        factionId,
        cx - rad * 0.7,
        cy - rad * 0.45,
        cx + rad * 0.7,
        cy + rad * 0.45,
        { forceRatio, name: name || `第${battlefield.nextCorpsId}巡逻团` },
    );
    if (res.ok) {
        const corps = battlefield.corpsById.get(res.corpsId);
        if (corps) {
            corps.orderType = 'patrol';
            corps.patrolRadius = rad;
        }
    }
    return res;
}

export function issueRetreatOrder(battlefield, state, factionId, corpsId) {
    const corps = battlefield.corpsById.get(corpsId);
    if (!corps || corps.factionId !== factionId) return { ok: false, error: '未找到己方对应军团' };
    const anchors = battlefield._collectFactionCityAnchors(state, factionId);
    if (anchors.length === 0) return { ok: false, error: '缺少后方主城锚点' };
    const capX = corps.captainIdx >= 0 ? battlefield.x[corps.captainIdx] : corps.targetX;
    const capY = corps.captainIdx >= 0 ? battlefield.y[corps.captainIdx] : corps.targetY;
    let bestAnchor = anchors[0];
    let bestD = Infinity;
    for (let i = 0; i < anchors.length; i += 1) {
        const d = Math.hypot(anchors[i][0] - capX, anchors[i][1] - capY);
        if (d < bestD) {
            bestD = d;
            bestAnchor = anchors[i];
        }
    }
    const res = battlefield.issueAssaultOrder(state, factionId, bestAnchor[0], bestAnchor[1], { corpsId });
    if (res.ok) {
        corps.orderType = 'retreat';
        setCorpsPhase(corps, 'retreating', 'withdrawal_order', battlefield.simTimeSec);
        for (let i = 0; i < battlefield.capacity; i += 1) {
            if (battlefield.alive[i] && battlefield.corpsId[i] === corpsId) battlefield.orderMode[i] = UNIT_ORDER_MODES.RETREAT;
        }
    }
    return res;
}

/**
 * 解散指定军团：将全部尚存活的团属单位平稳释放回领地全域巡逻与机动预备兵池，消除闲置军团滞留。
 */
export function disperseCorps(battlefield, corpsId) {
    const corps = battlefield.corpsById.get(corpsId);
    if (!corps) return { ok: false, error: '未找到指定军团' };
    let released = 0;
    for (let i = 0; i < battlefield.capacity; i += 1) {
        if (!battlefield.alive[i] || battlefield.corpsId[i] !== corpsId) continue;
        releaseFieldCoverSlot(battlefield, i);
        if (i === corps.captainIdx && battlefield.role[i] === BATTLEFIELD_ROLES.CAPTAIN) {
            // 军团长卸任转回普通步兵或原地退编，避免无团孤立旗手堆积
            const rifleSpec = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN];
            battlefield.role[i] = BATTLEFIELD_ROLES.RIFLEMAN;
            battlefield.hp[i] = Math.min(battlefield.hp[i], rifleSpec.hp);
            battlefield.maxHp[i] = rifleSpec.hp;
            battlefield.ammo[i] = Math.min(battlefield.ammo[i], rifleSpec.maxAmmo);
            battlefield.maxAmmo[i] = rifleSpec.maxAmmo;
        }
        battlefield.corpsId[i] = -1;
        battlefield.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
        battlefield.homeX[i] = battlefield.x[i];
        battlefield.homeY[i] = battlefield.y[i];
        battlefield.wanderTimer[i] = 0.25 + battlefield._nextRand() * 1.2;
        battlefield._unitPatrolPath.delete(i);
        released += 1;
    }
    battlefield.corpsById.delete(corpsId);
    battlefield.summaryRevision += 1;
    return { ok: true, released };
}

export function computeFormationSlot(battlefield, role, indexInRole) {
    const sideSign = indexInRole % 2 === 0 ? 1 : -1;
    const pairRank = Math.floor(indexInRole / 2);
    switch (role) {
        case BATTLEFIELD_ROLES.TANK: {
            const col = (indexInRole - 1.5);
            return [0.0062 - Math.abs(col) * 0.0008, col * 0.0044];
        }
        case BATTLEFIELD_ROLES.VANGUARD: {
            const col = (indexInRole - 1.5);
            return [0.0052 - Math.abs(col) * 0.0006, col * 0.0032];
        }
        case BATTLEFIELD_ROLES.CHARIOT: {
            return [0.0042 - pairRank * 0.0024, sideSign * (0.0066 + pairRank * 0.0030)];
        }
        case BATTLEFIELD_ROLES.ARTILLERY: {
            const col = (indexInRole - 1.0);
            return [-0.0088 - Math.floor(indexInRole / 4) * 0.003, col * 0.0048];
        }
        case BATTLEFIELD_ROLES.AA_VEHICLE: {
            return [-0.0052, sideSign * (0.0048 + pairRank * 0.0034)];
        }
        case BATTLEFIELD_ROLES.SAM_VEHICLE: {
            return [-0.0070, sideSign * (0.0042 + pairRank * 0.0034)];
        }
        case BATTLEFIELD_ROLES.ROCKET_TROOPER: {
            return [0.0010 - Math.floor(indexInRole / 4) * 0.0024, sideSign * (0.0046 + (pairRank % 3) * 0.0028)];
        }
        case BATTLEFIELD_ROLES.ARCHER: {
            return [-0.0024 - Math.floor(indexInRole / 4) * 0.0024, sideSign * (0.0026 + (pairRank % 4) * 0.0028)];
        }
        case BATTLEFIELD_ROLES.MG_TROOPER: {
            return [0.0012 - Math.floor(indexInRole / 4) * 0.0026, sideSign * (0.0036 + (pairRank % 3) * 0.0032)];
        }
        default: {
            const row = Math.floor(indexInRole / 8);
            const colInRow = indexInRole % 8;
            const side = (colInRow % 2 === 0 ? 1 : -1) * (Math.floor(colInRow / 2) + 0.65);
            return [0.0024 - row * 0.0029, side * 0.0029];
        }
    }
}
