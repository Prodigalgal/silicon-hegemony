import { BATTLEFIELD_ROLES, ROLE_KEY_BY_CODE, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { unitAccuracy } from '../unitComposure.js';
import { launchTroopFerry } from '../sandboxLogistics.js';
import { clampToPassablePlanePoint, findContinuousLandPath } from '../continuousPathfinding.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { isHoldingDefensiveLine, stepGarrisonReinforcements } from './garrisonPosts.js';
import { hasCorpsCaptain, isCorpsMarching, replaceCorpsCaptain, setCorpsPhase } from './corpsLeadership.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';

const _corpsAccumScratch = new Map();
const _corpsAccumPool = [];

export function stepCorpsState(battlefield, corps, dt, state) {
    if (!corps || (!hasCorpsCaptain(battlefield, corps) && !replaceCorpsCaptain(battlefield, corps))) return;
    const capIdx = corps.captainIdx;
    const capX = battlefield.x[capIdx];
    const capY = battlefield.y[capIdx];
    const captainUnavailable = battlefield.orderMode[capIdx] === UNIT_ORDER_MODES.ROUTING
        || hasMedicalMovementOverride(battlefield, capIdx);
    if (captainUnavailable && isCorpsMarching(corps)) {
        corps.marchAnchor ??= { x: corps._captainX ?? capX, y: corps._captainY ?? capY };
    }
    corps.captainUid ??= battlefield.unitUid[capIdx];
    corps._captainX = capX;
    corps._captainY = capY;

    if (state?.pixelSandboxEnabled && isHoldingDefensiveLine(corps)) {
        stepGarrisonReinforcements(battlefield, state, corps);
        return;
    }

    // 残编自动归建：若原先具备正规编制的军团被打残至 <=2 人（仅剩孤身军团长），自动解散归入国家预备池，杜绝满图残留 1 人幽灵军团！
    if (
        corps.initialUnitCount >= 4
        && corps.unitCount <= 2
        && corps.state !== 'ferrying'
        && corps.state !== 'embarking'
    ) {
        battlefield.disperseCorps(corps.id);
        return;
    }

    // 单次压制和换帅引起的士气波动不应立即终止进攻。
    const canAutoRetreat = corps.orderType === 'assault'
        && (corps.state === 'advancing' || corps.state === 'engaging')
        && corps.initialUnitCount >= 8;
    const lowReadiness = canAutoRetreat && ((corps.ammoRatio ?? 1) < 0.14 || (corps.moraleRatio ?? 1) < 0.32);
    const lowReadinessSec = corps.lowReadinessSec || 0;
    corps.lowReadinessSec = lowReadiness ? Math.max(0, lowReadinessSec + (corps.inCombat ? dt : -dt)) : 0;
    if (canAutoRetreat && (corps.unitCount < corps.initialUnitCount * 0.45 || corps.lowReadinessSec >= 3)) {
        const reason = corps.unitCount < corps.initialUnitCount * 0.45 ? 'heavy_losses'
            : (corps.ammoRatio ?? 1) < 0.14 ? 'low_ammunition' : 'low_morale';
        if (battlefield.issueRetreatOrder(state, corps.factionId, corps.id).ok) {
            setCorpsPhase(corps, 'retreating', reason, battlefield.simTimeSec);
        }
        return;
    }

    // 闲置占点/回撤重整军团自动回归预备兵池：静默 holding 超过阈值自动解散（残编 <=3 人加快 6s 解散）！
    if (corps.state === 'holding') {
        if (corps.inCombat) {
            corps.idleHoldSec = 0;
        } else if (corps.unitCount <= 3) {
            corps.idleHoldSec = (corps.idleHoldSec || 0) + dt;
            if (corps.idleHoldSec >= 6.0) {
                battlefield.disperseCorps(corps.id);
                return;
            }
        } else if (corps.orderType !== 'garrison' && corps.orderType !== 'patrol') {
            corps.idleHoldSec = (corps.idleHoldSec || 0) + dt;
            if (corps.idleHoldSec >= 18.0) {
                battlefield.disperseCorps(corps.id);
                return;
            }
        }
        return;
    }
    corps.idleHoldSec = 0;

    if (corps.state === 'rallying') {
        corps.rallyElapsedSec += dt;
        const rallyX = corps.rallyX ?? capX;
        const rallyY = corps.rallyY ?? capY;
        let totalMembers = 0;
        let arrivedMembers = 0;
        const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
        const scanLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
        const aliveIdx = battlefield.aliveIndices;
        for (let ai = 0; ai < scanLen; ai += 1) {
            const i = useCompact ? aliveIdx[ai] : ai;
            if (!battlefield.alive[i] || battlefield.corpsId[i] !== corps.id) continue;
            totalMembers += 1;
            const rdx = battlefield.x[i] - rallyX;
            const rdy = battlefield.y[i] - rallyY;
            if ((rdx * rdx + rdy * rdy) <= 0.032 * 0.032) {
                arrivedMembers += 1;
            }
        }
        const readyRatio = totalMembers > 0 ? arrivedMembers / totalMembers : 1;
        if ((corps.rallyElapsedSec >= 1.1 && readyRatio >= 0.72) || corps.rallyElapsedSec >= corps.rallyDurationSec) {
            setCorpsPhase(corps, 'advancing', readyRatio >= 0.72 ? 'rally_ready' : 'rally_timeout', battlefield.simTimeSec);
            for (let ai = 0; ai < scanLen; ai += 1) {
                const i = useCompact ? aliveIdx[ai] : ai;
                if (battlefield.alive[i] && battlefield.corpsId[i] === corps.id) {
                    battlefield.orderMode[i] = UNIT_ORDER_MODES.CORPS_MARCH;
                }
            }
            battlefield.summaryRevision += 1;
        }
        return;
    }

    if (corps.state === 'ferrying') {
        // 军团正乘坐轮渡渡海：校验轮渡船存活；若意外消失则立即释放登船士兵防止卡死！
        const ferryId = corps.ferryPlan?.ferryConvoyId ?? -1;
        const activeFerry = ferryId >= 0 ? battlefield.convoys.find((cv) => cv.id === ferryId) : null;
        if (!activeFerry) {
            if (corps.ferryPlan?.phase === 'boarding') {
                corps.ferryPlan = null;
                setCorpsPhase(corps, 'holding', 'ferry_unavailable', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
                return;
            }
            const safeShore = corps.ferryPlan?.landingShorePt || [capX, capY];
            const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
            const scanLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
            const aliveIdx = battlefield.aliveIndices;
            for (let ai = 0; ai < scanLen; ai += 1) {
                const i = useCompact ? aliveIdx[ai] : ai;
                if (battlefield.alive[i] && battlefield.corpsId[i] === corps.id && battlefield.embarkedFerryId[i] >= 0) {
                    battlefield.embarkedFerryId[i] = -1;
                    battlefield.x[i] = safeShore[0];
                    battlefield.y[i] = safeShore[1];
                    battlefield.orderMode[i] = UNIT_ORDER_MODES.CORPS_MARCH;
                }
            }
            corps.waypoints = corps.ferryPlan?.landLegAfterLanding || [[safeShore[0], safeShore[1]], [corps.targetX, corps.targetY]];
            corps.waypointIdx = Math.min(1, corps.waypoints.length - 1);
            setCorpsPhase(corps, 'advancing', 'resume_after_ferry', battlefield.simTimeSec);
            if (corps.ferryPlan) corps.ferryPlan.phase = 'landed';
            battlefield.summaryRevision += 1;
        }
        return;
    }

    if (corps.state === 'embarking' && corps.ferryPlan) {
        // 军团已在码头岸边集结登船：等待队尾士兵赶到码头（最多等 2.8s 或 75% 成员就位），随即发船渡海！
        corps.ferryPlan.embarkTimerSec = (corps.ferryPlan.embarkTimerSec || 0) + dt;
        const dockX = corps.ferryPlan.dockX;
        const dockY = corps.ferryPlan.dockY;
        const memberIndices = [];
        let nearDockCount = 0;
        const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
        const scanLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
        const aliveIdx = battlefield.aliveIndices;
        for (let ai = 0; ai < scanLen; ai += 1) {
            const i = useCompact ? aliveIdx[ai] : ai;
            if (!battlefield.alive[i] || battlefield.corpsId[i] !== corps.id) continue;
            memberIndices.push(i);
            const ddx = battlefield.x[i] - dockX;
            const ddy = battlefield.y[i] - dockY;
            if ((ddx * ddx + ddy * ddy) <= 0.048 * 0.048) {
                nearDockCount += 1;
            }
        }
        const readyFrac = memberIndices.length > 0 ? nearDockCount / memberIndices.length : 1;
        if ((corps.ferryPlan.embarkTimerSec >= 0.9 && readyFrac >= 0.72) || corps.ferryPlan.embarkTimerSec >= 2.8) {
            const originDock = state?.worldSites?.byId?.[corps.ferryPlan.originDockSiteId] || null;
            const dockValid = Boolean(
                originDock
                && originDock.ownerFactionId === corps.factionId
                && originDock.status !== 'constructing'
                && originDock.status !== 'ruined',
            );
            if (!dockValid) {
                corps.ferryPlan = null;
                setCorpsPhase(corps, 'holding', 'dock_unavailable', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
                return;
            }
            const destDock = corps.ferryPlan.destDockSiteId
                ? (state?.worldSites?.byId?.[corps.ferryPlan.destDockSiteId] || null)
                : null;
            const launchRes = launchTroopFerry(battlefield, state, {
                factionId: corps.factionId,
                originDock,
                destDock,
                seaWaypoints: corps.ferryPlan.seaWaypoints,
                landingShorePt: corps.ferryPlan.landingShorePt,
                landingTargetX: corps.ferryPlan.targetX,
                landingTargetY: corps.ferryPlan.targetY,
                landLegAfterLanding: corps.ferryPlan.landLegAfterLanding,
                unitIndices: memberIndices,
                corpsId: corps.id,
                purpose: 'ferry_troops',
            });
            if (launchRes.ok) {
                corps.ferryPlan.phase = 'boarding';
                corps.ferryPlan.ferryConvoyId = launchRes.ferry.id;
                setCorpsPhase(corps, 'ferrying', 'ferry_boarding', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
            } else if (launchRes.reason === 'all_vehicles_busy' || launchRes.reason === 'vehicles_building') {
                // 渡船正在航行或船坞建造中：军团在码头岸边有序待命候船，待渡船返港/完工后立刻登船起航！
                corps.ferryPlan.embarkTimerSec = 1.6;
                setCorpsPhase(corps, 'embarking', launchRes.reason, battlefield.simTimeSec);
                return;
            } else {
                corps.ferryPlan = null;
                setCorpsPhase(corps, 'holding', launchRes.reason ?? 'ferry_unavailable', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
            }
        }
        return;
    }

    if (isCorpsMarching(corps)) {
        if (corps.state !== 'retreating') {
            if (corps.inCombat) corps.lastEngagementSec = battlefield.simTimeSec;
            const contact = corps.inCombat || (corps.state === 'engaging'
                && battlefield.simTimeSec - (corps.lastEngagementSec ?? -Infinity) < 1.6);
            const phase = contact ? 'engaging' : 'advancing';
            if (phase !== corps.state) {
                setCorpsPhase(corps, phase, contact ? 'enemy_contact' : 'resume_route', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
            }
        }
        const wps = corps.waypoints;
        if (!Array.isArray(wps) || wps.length === 0) {
            setCorpsPhase(corps, 'holding', 'route_missing', battlefield.simTimeSec);
            battlefield.summaryRevision += 1;
            return;
        }
        const curWp = wps[Math.min(corps.waypointIdx, wps.length - 1)];
        const anchor = corps.marchAnchor;
        if (anchor && !captainUnavailable) {
            const previous = wps[corps.waypointIdx - 1];
            const dx = curWp[0] - (previous?.[0] ?? anchor.x);
            const dy = curWp[1] - (previous?.[1] ?? anchor.y);
            if ((capX - anchor.x) * dx + (capY - anchor.y) * dy > 0) {
                anchor.x = capX;
                anchor.y = capY;
            }
        }
        const dWp = Math.hypot(curWp[0] - capX, curWp[1] - capY);
        const reachTol = (corps.ferryPlan?.phase === 'march_to_dock' && corps.waypointIdx + 1 >= wps.length) ? 0.018 : 0.011;
        if (!captainUnavailable && dWp <= reachTol) {
            delete corps.marchAnchor;
            corps._stallSec = 0;
            corps._lastCapX = capX;
            corps._lastCapY = capY;
            if (corps.waypointIdx + 1 < wps.length) {
                corps.waypointIdx += 1;
                battlefield.summaryRevision += 1;
            } else if (corps.ferryPlan?.phase === 'march_to_dock') {
                // 军团已开抵己方沿海码头：立即进入登船待发状态！
                corps.ferryPlan.phase = 'embarking';
                corps.ferryPlan.embarkTimerSec = 0;
                setCorpsPhase(corps, 'embarking', 'dock_reached', battlefield.simTimeSec);
                battlefield.summaryRevision += 1;
            } else {
                setCorpsPhase(corps, 'holding', 'destination_reached', battlefield.simTimeSec);
                if (corps.orderType === 'retreat') {
                    // 回撤抵港重整完毕后保持可自动解散归队的 regroup 编制，杜绝变成永不消失的巡逻幽灵团！
                    corps.orderType = 'regroup';
                }
                const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
                const scanLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
                const aliveIdx = battlefield.aliveIndices;
                for (let ai = 0; ai < scanLen; ai += 1) {
                    const i = useCompact ? aliveIdx[ai] : ai;
                    if (battlefield.alive[i] && battlefield.corpsId[i] === corps.id) {
                        battlefield.orderMode[i] = UNIT_ORDER_MODES.CORPS_HOLD;
                        const rawHx = corps.targetX + battlefield.formSlotX[i] * 0.7;
                        const rawHy = corps.targetY + battlefield.formSlotY[i] * 0.7;
                        const [chx, chy] = state?.campaignMap
                            ? clampToPassablePlanePoint(state.campaignMap, rawHx, rawHy, 14, { minMountainDist: 2, minSeaDist: 2 })
                            : [rawHx, rawHy];
                        battlefield.homeX[i] = chx;
                        battlefield.homeY[i] = chy;
                        battlefield._unitPatrolPath.delete(i);
                    }
                }
                battlefield.summaryRevision += 1;
            }
        } else if (!captainUnavailable && !corps.inCombat && state?.campaignMap) {
            // 脱困重算：若行军中的军团长被挤偏或卡在山麓超过 2.4 秒，自动实时重规划避山 A* 路径！
            const moved = Number.isFinite(corps._lastCapX)
                ? Math.hypot(capX - corps._lastCapX, capY - corps._lastCapY)
                : 1;
            if (moved < 0.0014) {
                corps._stallSec = (corps._stallSec || 0) + dt;
                if (corps._stallSec >= 3.2) {
                    corps._stallSec = 0;
                    corps._lastCapX = capX;
                    corps._lastCapY = capY;
                    const [legX, legY] = wps.at(-1);
                    const repath = findContinuousLandPath(state.campaignMap, capX, capY, legX, legY);
                    if (repath.ok && repath.waypoints.length >= 2) {
                        corps.waypoints = repath.waypoints;
                        corps.waypointIdx = Math.min(1, repath.waypoints.length - 1);
                    }
                }
            } else {
                corps._stallSec = 0;
                corps._lastCapX = capX;
                corps._lastCapY = capY;
            }
        }
    }
}

export function recomputeAllCorpsCounts(battlefield) {
    if (battlefield.corpsById.size === 0) return;
    const accumById = _corpsAccumScratch;
    accumById.clear();
    let poolIdx = 0;
    battlefield.corpsById.forEach((corps, cid) => {
        let acc = _corpsAccumPool[poolIdx];
        if (!acc) {
            acc = {
                corps,
                total: 0, ammoSum: 0, ammoMax: 0, moraleSum: 0,
                encircledCnt: 0, vetSum: 0, hitRateSum: 0, vetUnitCnt: 0,
                readyFireGroups: 0,
            };
            _corpsAccumPool[poolIdx] = acc;
        } else {
            acc.corps = corps;
            acc.total = 0; acc.ammoSum = 0; acc.ammoMax = 0; acc.moraleSum = 0;
            acc.encircledCnt = 0; acc.vetSum = 0; acc.hitRateSum = 0; acc.vetUnitCnt = 0;
            acc.readyFireGroups = 0;
        }
        let counts = corps.countsByRole;
        if (!counts || Object.isFrozen(counts)) {
            counts = {
                rifleman: 0, mg_trooper: 0, archer: 0, chariot: 0,
                rocket_trooper: 0, vanguard: 0, tank: 0, artillery: 0,
                aa_vehicle: 0, sam_vehicle: 0, pioneer: 0, captain: 0,
            };
            corps.countsByRole = counts;
        } else {
            counts.rifleman = 0; counts.mg_trooper = 0; counts.archer = 0; counts.chariot = 0;
            counts.rocket_trooper = 0; counts.vanguard = 0; counts.tank = 0; counts.artillery = 0;
            counts.aa_vehicle = 0; counts.sam_vehicle = 0; counts.pioneer = 0; counts.captain = 0;
        }
        acc.counts = counts;
        accumById.set(cid, acc);
        poolIdx += 1;
    });
    const aliveIndices = battlefield.aliveIndices;
    const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
    const aliveLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
    for (let ai = 0; ai < aliveLen; ai += 1) {
        const i = useCompact ? aliveIndices[ai] : ai;
        if (!battlefield.alive[i]) continue;
        const cid = battlefield.corpsId[i];
        if (cid < 0) continue;
        const acc = accumById.get(cid);
        if (!acc) continue;
        const rC = battlefield.role[i];
        if (rC === BATTLEFIELD_ROLES.RIFLEMAN && battlefield.orderMode[i] === UNIT_ORDER_MODES.CORPS_MARCH
            && battlefield.ammo[i] > 0 && battlefield.suppression[i] < 0.5 && battlefield.morale[i] >= 0.36
            && battlefield.hp[i] >= battlefield.maxHp[i] * 0.45 && battlefield.embarkedFerryId[i] < 0
            && !battlefield.supplyTrips.has(i)
            && !hasMedicalMovementOverride(battlefield, i)) {
            const hostile = battlefield._lockedHostileIdx[i];
            const seesHostile = hostile >= 0 && battlefield.alive[hostile]
                && (battlefield.warMask[battlefield.factionIdx[i]] & (1 << battlefield.factionIdx[hostile]));
            if (seesHostile || battlefield.lastThreatAge[i] < 2.5) {
                acc.readyFireGroups |= 1 << (battlefield.unitUid[i] & 1);
            }
        }
        const rk = ROLE_KEY_BY_CODE[rC] || 'rifleman';
        acc.counts[rk] = (acc.counts[rk] || 0) + 1;
        acc.total += 1;
        acc.ammoSum += battlefield.ammo[i];
        acc.ammoMax += battlefield.maxAmmo[i];
        acc.moraleSum += battlefield.morale[i];
        if (battlefield.encircled[i]) acc.encircledCnt += 1;
        const vr = battlefield.veteranRank ? (battlefield.veteranRank[i] || 0) : 0;
        acc.vetSum += vr;
        if (vr >= 1) acc.vetUnitCnt += 1;
        const uSpec = getEraRoleSpec(rC, battlefield.unitEra ? battlefield.unitEra[i] : 3);
        acc.hitRateSum += unitAccuracy(battlefield, i, uSpec);
    }
    accumById.forEach((acc, cid) => {
        const { corps, total } = acc;
        corps.unitCount = total;
        corps.countsByRole = acc.counts;
        corps.ammoRatio = acc.ammoMax > 0 ? Math.round((acc.ammoSum / acc.ammoMax) * 100) / 100 : 1;
        corps.moraleRatio = total > 0 ? Math.round((acc.moraleSum / total) * 100) / 100 : 1;
        corps.encircledRatio = total > 0 ? Math.round((acc.encircledCnt / total) * 100) / 100 : 0;
        corps.avgVeteranRank = total > 0 ? Math.round((acc.vetSum / total) * 100) / 100 : 0;
        corps.avgAccuracyPct = total > 0 ? Math.round((acc.hitRateSum / total) * 100) : 50;
        corps.veteranCount = acc.vetUnitCnt;
        corps.readyFireGroups = acc.readyFireGroups;
        if (total === 0) {
            battlefield.corpsById.delete(cid);
        }
    });
}

export function recomputeCorpsCounts(battlefield, corps) {
    const counts = {
        rifleman: 0,
        mg_trooper: 0,
        archer: 0,
        chariot: 0,
        rocket_trooper: 0,
        vanguard: 0,
        tank: 0,
        artillery: 0,
        aa_vehicle: 0,
        sam_vehicle: 0,
        pioneer: 0,
        captain: 0,
    };
    let total = 0;
    let ammoSum = 0;
    let ammoMax = 0;
    let moraleSum = 0;
    let encircledCnt = 0;
    let vetSum = 0;
    let hitRateSum = 0;
    let vetUnitCnt = 0;
    const aliveIndices = battlefield.aliveIndices;
    const useCompact = battlefield.aliveListLen > 0 && battlefield.aliveListLen === battlefield.activeCount;
    const aliveLen = useCompact ? battlefield.aliveListLen : battlefield.capacity;
    for (let ai = 0; ai < aliveLen; ai += 1) {
        const i = useCompact ? aliveIndices[ai] : ai;
        if (!battlefield.alive[i] || battlefield.corpsId[i] !== corps.id) continue;
        const rC = battlefield.role[i];
        const rk = ROLE_KEY_BY_CODE[rC] || 'rifleman';
        counts[rk] = (counts[rk] || 0) + 1;
        total += 1;
        ammoSum += battlefield.ammo[i];
        ammoMax += battlefield.maxAmmo[i];
        moraleSum += battlefield.morale[i];
        if (battlefield.encircled[i]) encircledCnt += 1;
        const vr = battlefield.veteranRank ? (battlefield.veteranRank[i] || 0) : 0;
        vetSum += vr;
        if (vr >= 1) vetUnitCnt += 1;
        const uSpec = getEraRoleSpec(rC, battlefield.unitEra ? battlefield.unitEra[i] : 3);
        hitRateSum += unitAccuracy(battlefield, i, uSpec);
    }
    corps.unitCount = total;
    corps.countsByRole = counts;
    corps.ammoRatio = ammoMax > 0 ? Math.round((ammoSum / ammoMax) * 100) / 100 : 1;
    corps.moraleRatio = total > 0 ? Math.round((moraleSum / total) * 100) / 100 : 1;
    corps.encircledRatio = total > 0 ? Math.round((encircledCnt / total) * 100) / 100 : 0;
    corps.avgVeteranRank = total > 0 ? Math.round((vetSum / total) * 100) / 100 : 0;
    corps.avgAccuracyPct = total > 0 ? Math.round((hitRateSum / total) * 100) : 50;
    corps.veteranCount = vetUnitCnt;
    if (total === 0) {
        battlefield.corpsById.delete(corps.id);
    }
}
