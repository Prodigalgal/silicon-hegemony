import {
    collectFactionAirbaseAnchors,
    collectFactionCities,
    collectOperationalDocks,
    CONVOY_SPEED,
    findNearestOperationalAirbase,
    findNearestOperationalMotorPool,
    resolveEraSeaSpeed,
    VALID_CONVOY_PURPOSES,
} from './logisticsFacilities.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    hasClearLandLine,
    isPassablePlanePoint,
    isSeaPlanePoint,
} from '../continuousPathfinding.js';
import { getAllowedConvoyModesForEra, getEraDefinition, getFactionEraIndex } from '../../eraCatalog.js';
import { findDockToIslandSeaRoute } from './troopFerry.js';
import { checkAndReserveTransportVehicle, getFactionVehicleAvailability } from '../transportFleet.js';
import { assignTransportCrew } from './transportCrew.js';
import { roadTransportSpeed } from './roadTroopProfiles.js';
import { findOperationalRailCorridorBetween } from './railCorridors.js';
import { AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC, checkAirbaseRunwayReady, markAirbaseRunwayUsed } from '../airSortieSim.js';
import { computeAirbaseRunwayPlan, computeWorldHeadingYaw } from '../aviation/airbaseRunwayGeometry.js';
import { resolveRoadDeparture, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { divideAmmunitionBudget, isAmmunitionResource } from '../../economyResourceCatalog.js';
import { setFieldPayload } from './fieldAmmunition.js';
import { planFieldConvoyCargo, reserveFieldConvoyCargo } from './fieldConvoyCargo.js';
import { packCart } from './cartFreight.js';
import { shipmentEtaSec } from './settlementSupplyForecast.js';

/**
 * 干线到站后末梢卡车分发器：
 * 火车或运输机将大宗物资从中心枢纽 A 运抵中心枢纽 B 后，由 B 中心自动派出 1~2 辆公路货车分发到 B 管辖下的农庄/工厂/工地/兵营/前线！
 */
export function dispatchLastMileDistributionTrucks(sim, state, factionId, hubSite, {
    cargoKind = 'goods',
    maxTrucks = 2,
    preferredTargetSiteId = null,
    preferredTargetX = null,
    preferredTargetY = null,
} = {}) {
    if (!sim || !state?.campaignMap || !factionId || !hubSite) return [];
    const byId = state.worldSites?.byId || {};
    const ownCities = collectFactionCities(state, factionId);
    const dispatched = [];

    const trySendTruck = (tx, ty, targetSiteId = null, purpose = 'distribute', kind = cargoKind) => {
        if (dispatched.length >= maxTrucks) return;
        if (Math.hypot(tx - hubSite.planeX, ty - hubSite.planeY) < 0.012) return;
        const dup = sim.convoys.some((cv) => (
            cv.factionId === factionId
            && cv.mode === 'road'
            && (
                (targetSiteId && cv.targetSiteId === targetSiteId)
                || Math.hypot(cv.targetX - tx, cv.targetY - ty) < 0.014
            )
        ));
        if (dup) return;
        const res = dispatchSandboxSupplyConvoy(sim, state, factionId, {
            originX: hubSite.planeX,
            originY: hubSite.planeY,
            targetX: tx,
            targetY: ty,
            targetSiteId,
            mode: 'road',
            purpose,
            cargoKind: kind,
            cargoScale: 0.92,
        });
        if (res.ok && res.convoy) dispatched.push(res.convoy);
    };

    // 1. 若干线运单携带明确末梢收货建筑或前线坐标，优先发出一辆专线货车直达！
    if (preferredTargetSiteId && byId[preferredTargetSiteId]) {
        const ps = byId[preferredTargetSiteId];
        if (ps.ownerFactionId === factionId && ps.status !== 'ruined') {
            trySendTruck(
                ps.planeX,
                ps.planeY,
                ps.id,
                ps.status === 'constructing' ? 'construction' : 'distribute',
                ps.status === 'constructing' ? 'materials' : cargoKind,
            );
        }
    } else if (Number.isFinite(Number(preferredTargetX)) && Number.isFinite(Number(preferredTargetY))) {
        trySendTruck(Number(preferredTargetX), Number(preferredTargetY), null, cargoKind === 'ammo' ? 'supply' : 'distribute', cargoKind);
    }

    if (dispatched.length >= maxTrucks) return dispatched;

    // 2. 扫描归属本枢纽 B 管辖范围（距离 B <= 0.11 且离 B 比离其他主城更近）的卫星设施，按工地 > 军工/兵营/补给 > 民厂/粮仓/农庄分发！
    const candidates = [];
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.id === hubSite.id || s.status !== 'operational') continue;
        if (s.kind === WORLD_SITE_KINDS.CITY || s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
        const dHub = Math.hypot(s.planeX - hubSite.planeX, s.planeY - hubSite.planeY);
        if (dHub < 0.014 || dHub > 0.11) continue;
        // 仅分发给归属于 B 领地圈的下辖建筑（不越权抢其他主城脚下的建筑）
        let belongsToOtherCity = false;
        for (let ci = 0; ci < ownCities.length; ci += 1) {
            const c = ownCities[ci];
            if (c.id === hubSite.id) continue;
            if (Math.hypot(s.planeX - c.planeX, s.planeY - c.planeY) + 0.008 < dHub) {
                belongsToOtherCity = true;
                break;
            }
        }
        if (belongsToOtherCity) continue;

        let score = 10 - dHub * 40;
        if (s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY || s.kind === WORLD_SITE_KINDS.BARRACKS || s.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT) score += 22;
        else if (s.kind === WORLD_SITE_KINDS.CIVILIAN_FACTORY || s.kind === WORLD_SITE_KINDS.GRANARY || s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE) score += 16;
        else if (s.kind === WORLD_SITE_KINDS.FARMSTEAD || s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE || s.kind === WORLD_SITE_KINDS.AIRBASE) score += 12;
        // 按步数微调轮转顺序，确保下辖各处轮流收到分发货车
        score += ((sim.nextConvoyId + sid.charCodeAt(sid.length - 1)) % 5) * 2.2;
        candidates.push({ site: s, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < candidates.length && dispatched.length < maxTrucks; i += 1) {
        const dst = candidates[i].site;
        trySendTruck(
            dst.planeX,
            dst.planeY,
            dst.id,
            'distribute',
            cargoKind,
        );
    }
    return dispatched;
}

/**
 * 派遣自由坐标三栖物流车队（公路卡车/木车、蒸汽/现代铁路专列、重型空中运输机）：
 * - 支持前线弹药补给（supply）、新城/工地建材运输（construction）、城际物资调拨（transfer）、跨国商队（trade）与难民潮（refugee）。
 */
export function dispatchSandboxSupplyConvoy(sim, state, factionId, {
    targetX = null,
    targetY = null,
    originX = null,
    originY = null,
    corpsId = null,
    mode = 'auto',
    cargoScale = 1.0,
    cargoLimit = Infinity,
    ammoResource = null,
    purpose = 'supply',
    targetFactionId = null,
    targetSiteId = null,
    cargoKind = 'ammo',
    ignoreRunwayCooldown = false,
    shipment = null,
    routeQuote = false,
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) {
        return { ok: false, error: '缺少战场上下文或势力 ID' };
    }
    if (!routeQuote && sim.convoys.length >= 56) {
        return { ok: false, error: '世界运输载具已满，请等待在途运输结束' };
    }
    const anchors = sim._collectFactionCityAnchors(state, factionId);
    if (anchors.length === 0) {
        return { ok: false, error: '当前势力没有可用的出发主城或补给枢纽' };
    }
    const cleanPurpose = VALID_CONVOY_PURPOSES.has(purpose) ? purpose : 'supply';
    const typedKind = isAmmunitionResource(cargoKind) ? cargoKind : null;
    const requestedAmmo = ammoResource ?? typedKind;
    if ((ammoResource != null && (!isAmmunitionResource(ammoResource) || (typedKind && typedKind !== ammoResource)))
        || (!shipment && cleanPurpose === 'supply' && cargoKind != null && cargoKind !== 'ammo' && !typedKind)) {
        return { ok: false, reason: 'invalid_ammunition_resource', error: '未知或不一致的弹药库存类别。' };
    }

    let dstX = targetX == null ? NaN : Number(targetX);
    let dstY = targetY == null ? NaN : Number(targetY);
    if (corpsId !== null && corpsId !== undefined && sim.corpsById.has(corpsId)) {
        const c = sim.corpsById.get(corpsId);
        if (c && c.captainIdx >= 0 && sim.alive[c.captainIdx]) {
            dstX = sim.x[c.captainIdx];
            dstY = sim.y[c.captainIdx];
        }
    }
    if (!Number.isFinite(dstX) || !Number.isFinite(dstY)) {
        // 默认补给弹药最低的活跃军团
        let lowestCorps = null;
        sim.corpsById.forEach((c) => {
            if (c.factionId === factionId && c.captainIdx >= 0 && sim.alive[c.captainIdx]) {
                if (!lowestCorps || (c.ammoRatio ?? 1) < (lowestCorps.ammoRatio ?? 1)) {
                    lowestCorps = c;
                }
            }
        });
        if (lowestCorps) {
            corpsId = lowestCorps.id;
            dstX = sim.x[lowestCorps.captainIdx];
            dstY = sim.y[lowestCorps.captainIdx];
        } else {
            return { ok: false, error: '请指定补给目标坐标或活跃军团' };
        }
    }

    const [tx, ty] = clampToPassablePlanePoint(state.campaignMap, dstX, dstY);
    const hasExplicitOrigin = originX !== null && originX !== undefined
        && originY !== null && originY !== undefined
        && Number.isFinite(Number(originX)) && Number.isFinite(Number(originY));
    let origin = null;
    if (hasExplicitOrigin) {
        origin = clampToPassablePlanePoint(state.campaignMap, Number(originX), Number(originY));
    } else {
        origin = anchors[0];
        let bestD = Infinity;
        for (let i = 0; i < anchors.length; i += 1) {
            const d = Math.hypot(anchors[i][0] - tx, anchors[i][1] - ty);
            if (d < bestD && (cleanPurpose !== 'transfer' || d > 0.025)) {
                bestD = d;
                origin = anchors[i];
            }
        }
    }
    const bestD = Math.hypot(origin[0] - tx, origin[1] - ty);

    const scale = Math.max(0.5, Math.min(2.2, Number(cargoScale) || 1.0));
    const factionEra = getFactionEraIndex(state.factions?.[factionId], 3);
    const allowedModes = getAllowedConvoyModesForEra(factionEra);
    const canRail = allowedModes.includes('rail');
    const canAir = allowedModes.includes('air');
    const canSea = allowedModes.includes('sea');
    const airbases = canAir ? collectFactionAirbaseAnchors(state, factionId)
        .filter(([, , , site]) => !shipment || site.regionId === shipment.originTerritory) : [];
    const ownDocks = canSea ? collectOperationalDocks(state, factionId) : [];
    const ownCities = collectFactionCities(state, factionId);
    let resolvedMode = mode === 'road' || mode === 'rail' || mode === 'air' || mode === 'sea' ? mode : 'auto';
    let waypoints = [[origin[0], origin[1]], [tx, ty]];
    let corridorId = null;
    let hubDestinationSiteId = null;
    let hubFinalTargetSiteId = null;
    let hubFinalTargetX = null;
    let hubFinalTargetY = null;
    let originDockSiteId = null;
    let destDockSiteId = null;
    let landingShorePt = null;
    let outboundSeaWaypoints = null;
    let convoyTakeoffRunwayPlan = null;
    let convoyLandingRunwayPlan = null;

    // 定位目标点所属的最近己方中心城池 / 航空枢纽（用于干线「中心 A → 中心 B → 货车分发至 B 下辖领地」闭环！）
    const findNearestHub = (hubs, px, py, maxRad = Infinity) => {
        let best = null;
        let bd = maxRad;
        for (let h = 0; h < hubs.length; h += 1) {
            const d = Math.hypot(hubs[h].planeX - px, hubs[h].planeY - py);
            if (d < bd) {
                bd = d;
                best = hubs[h];
            }
        }
        return best;
    };
    const originCity = findNearestHub(ownCities, origin[0], origin[1], 0.055);
    const cargoOriginId = querySovereigntyAtPlane(state, origin[0], origin[1]).regionId ?? originCity?.regionId;
    const targetCity = findNearestHub(ownCities, tx, ty, 0.115);

    if (resolvedMode === 'air' && !canAir) {
        return { ok: false, error: `空运运输机需自然演进至【${getEraDefinition(3).zh}时代】方可启用` };
    }
    if (resolvedMode === 'air' && airbases.length === 0) {
        return { ok: false, error: '飞机只能从已建成的空军基地/机场起飞，请先建造机场' };
    }
    if (resolvedMode === 'sea' && ownDocks.length === 0) {
        return { ok: false, error: '跨海轮渡需先在己方海岸修建并完工码头/渡口！' };
    }
    if (resolvedMode === 'rail' && !canRail) {
        if (shipment) return { ok: false, error: '当前时代尚未解锁铁路运输' };
        resolvedMode = 'road';
    }

    const tryBindSeaRoute = () => {
        if (!canSea || ownDocks.length === 0) return { ok: false, error: '跨海轮渡需先在己方海岸修建并完工码头/渡口！' };
        const seaRoute = findDockToIslandSeaRoute(state, factionId, origin[0], origin[1], tx, ty, {
            allowPartnerDockFactionId: cleanPurpose === 'trade' || shipment ? targetFactionId : null,
            // 跨海双向贸易必须在目的地也建有码头才能在彼岸装货返程；单向补给/建材/转运可在无码头滩头单向卸货！
            requireDestDock: cleanPurpose === 'trade' || Boolean(shipment),
            originDockId: shipment?.originSiteId,
            destinationDockId: shipment ? targetSiteId : null,
        });
        if (!seaRoute.ok || !Array.isArray(seaRoute.seaWaypoints) || seaRoute.seaWaypoints.length < 2) {
            return seaRoute;
        }
        originDockSiteId = seaRoute.originDock.id;
        destDockSiteId = seaRoute.destDock?.id || null;
        landingShorePt = seaRoute.landingShorePt;
        waypoints = seaRoute.seaWaypoints.map((p) => [p[0], p[1]]);
        outboundSeaWaypoints = seaRoute.seaWaypoints.map((p) => [p[0], p[1]]);
        origin = [waypoints[0][0], waypoints[0][1]];
        if (seaRoute.destDock) {
            hubDestinationSiteId = seaRoute.destDock.id;
            if (Math.hypot(tx - seaRoute.destDock.planeX, ty - seaRoute.destDock.planeY) > 0.014) {
                hubFinalTargetSiteId = targetSiteId || null;
                hubFinalTargetX = tx;
                hubFinalTargetY = ty;
            }
        }
        return { ok: true, seaRoute };
    };

    const hasIdleVehicle = (m) => (cleanPurpose === 'refugee'
        ? true
        : getFactionVehicleAvailability(sim, factionId, m).available > 0);

    // 尝试匹配两座中心城池之间已由工人铺设完工的实体铁路干线（status === 'operational'）
    const candidateRail = (canRail && (resolvedMode === 'rail' || resolvedMode === 'auto')
        && originCity && targetCity && originCity.id !== targetCity.id && cleanPurpose !== 'refugee' && cleanPurpose !== 'distribute')
        ? findOperationalRailCorridorBetween(sim, state, factionId, originCity.planeX, originCity.planeY, targetCity.planeX, targetCity.planeY, 0.055)
        : null;
    const matchedRail = !shipment || (candidateRail?.fromCity.id === shipment.originSiteId && candidateRail.toCity.id === targetSiteId)
        ? candidateRail : null;

    if (resolvedMode === 'rail') {
        if (matchedRail) {
            waypoints = matchedRail.waypoints;
            origin = [waypoints[0][0], waypoints[0][1]];
            corridorId = matchedRail.corridor.id;
            hubDestinationSiteId = matchedRail.toCity.id;
            // 若最终收货目标是 B 城下辖的农庄/工厂/工地/前线，则火车先停靠中心 B，卸货后由 B 派出公路货车末梢分发！
            const distFromCityB = Math.hypot(tx - matchedRail.toCity.planeX, ty - matchedRail.toCity.planeY);
            if (distFromCityB > 0.012) {
                hubFinalTargetSiteId = targetSiteId || null;
                hubFinalTargetX = tx;
                hubFinalTargetY = ty;
            }
        } else {
            // 严禁在无完工铁轨的荒地或非中心建筑之间强行发火车！降级为公路货车运输
            if (shipment) return { ok: false, error: '出发城市与收货城市之间没有已通车的铁路' };
            resolvedMode = 'road';
        }
    }

    if (resolvedMode === 'sea') {
        const bound = tryBindSeaRoute();
        if (!bound.ok) {
            return { ok: false, error: bound.error || '出发码头与目标之间无可通航海上轮渡航线' };
        }
    } else if (resolvedMode === 'auto') {
        if (matchedRail && hasIdleVehicle('rail') && ((sim.nextConvoyId % 2 === 0) || bestD > 0.085 || !hasIdleVehicle('road'))) {
            resolvedMode = 'rail';
            waypoints = matchedRail.waypoints;
            origin = [waypoints[0][0], waypoints[0][1]];
            corridorId = matchedRail.corridor.id;
            hubDestinationSiteId = matchedRail.toCity.id;
            const distFromCityB = Math.hypot(tx - matchedRail.toCity.planeX, ty - matchedRail.toCity.planeY);
            if (distFromCityB > 0.012) {
                hubFinalTargetSiteId = targetSiteId || null;
                hubFinalTargetX = tx;
                hubFinalTargetY = ty;
            }
        } else {
            const landPath = findContinuousLandPath(state.campaignMap, origin[0], origin[1], tx, ty);
            // 飞机严格要求拥有至少 1 座已建成机场（AIRBASE）且拥有空闲运输机
            const hasAirbase = canAir && airbases.length > 0;
            const hasIdleAir = hasAirbase && hasIdleVehicle('air');
            const dstAirbase = hasAirbase ? findNearestOperationalAirbase(state, factionId, tx, ty, { maxDist: 0.135 }) : null;
            const srcAirbase = hasAirbase ? findNearestOperationalAirbase(state, factionId, origin[0], origin[1]) : null;
            const hasDistinctAirbasePair = Boolean(
                srcAirbase && dstAirbase && srcAirbase.id !== dstAirbase.id
                && Math.hypot(srcAirbase.planeX - dstAirbase.planeX, srcAirbase.planeY - dstAirbase.planeY) >= 0.045,
            );
            const wantsAirlift = hasIdleAir && cleanPurpose !== 'distribute' && cleanPurpose !== 'refugee' && (
                (hasDistinctAirbasePair && bestD > 0.09 && ((sim.nextConvoyId % 2 === 0) || bestD > 0.18 || !hasIdleVehicle('road')))
                || (cleanPurpose === 'supply' && bestD > 0.11 && ((sim.nextConvoyId % 3 === 0) || !hasIdleVehicle('road')))
            );
            if (landPath.ok && landPath.waypoints.length >= 2) {
                if (wantsAirlift) {
                    resolvedMode = 'air';
                } else {
                    resolvedMode = 'road';
                    waypoints = landPath.waypoints;
                }
            } else {
                // 陆路跨海阻断：优先经已完工码头走跨岛轮渡（海运）；若无可用船但有空闲飞机与机场则走空运空投！
                const seaAttempt = ownDocks.length > 0 ? tryBindSeaRoute() : { ok: false };
                if (seaAttempt.ok && (hasIdleVehicle('sea') || !hasIdleAir)) {
                    resolvedMode = 'sea';
                } else if (hasAirbase && (hasIdleAir || !seaAttempt.ok)) {
                    resolvedMode = 'air';
                } else if (seaAttempt.ok) {
                    resolvedMode = 'sea';
                } else {
                    return {
                        ok: false,
                        error: seaAttempt.error || (canAir
                            ? '目标位于跨海岛屿，请先在海岸修建并完工码头（轮渡）或空军基地（空投）！'
                            : '目标位于跨海岛屿，请先在己方海岸修建并完工码头/渡口后再发起轮渡运输！'),
                    };
                }
            }
        }
    } else if (resolvedMode === 'road') {
        const landPath = findContinuousLandPath(state.campaignMap, origin[0], origin[1], tx, ty);
        if (!landPath.ok || landPath.waypoints.length < 2) {
            return { ok: false, error: '目标坐标无法通过陆路避山抵达，请先修建码头走轮渡或使用空运补给' };
        }
        waypoints = landPath.waypoints;
    }

    // 严格航空管制：
    // 1. 飞机只能从己方已建成的空军基地/机场（AIRBASE）起飞；
    // 2. 若目的地邻近另一座已建成己方机场且为城际/建材/贸易运输 -> 机场 A 起飞、机场 B 降落卸货并转货车分发；
    // 3. 若目的地为前线部队或无第二机场 -> 机场 A 起飞、高空飞抵空投区投下实体降落伞物资箱（需士兵实地领取）、随即返航降落于最近己方机场！
    let finalDstX = tx;
    let finalDstY = ty;
    let airMissionType = null;
    let originAirbaseSiteId = null;
    let landingAirbaseSiteId = null;
    let dropX = null;
    let dropY = null;
    let homeParkingSiteId = null;
    let homeParkingX = null;
    let homeParkingY = null;
    let pickupOriginX = origin[0];
    let pickupOriginY = origin[1];
    let deliveryWaypoints = null;
    let roadLoadingSiteId = null;
    let initialStatus = 'enroute';

    // 严格交通工具实体物资校验：先验库存（无车时返回 no_vehicles_built 提示在停车场/码头/机场造车），再验停车场/跑道起降闭环！
    const needsVehicleAsset = cleanPurpose !== 'refugee';
    let requiresCrew = false;
    if (needsVehicleAsset && !routeQuote) {
        const reserveRes = checkAndReserveTransportVehicle(sim, state, factionId, resolvedMode);
        if (!reserveRes.ok) {
            return reserveRes;
        }
        requiresCrew = reserveRes.requiresCrew || Boolean(shipment?.constructionSiteId);
    }

    if (resolvedMode === 'air') {
        const refOriginX = hasExplicitOrigin ? origin[0] : tx;
        const refOriginY = hasExplicitOrigin ? origin[1] : ty;
        let takeoffAb = null;
        if (!ignoreRunwayCooldown && airbases.length > 0) {
            // 优先挑选跑道已完成起飞冷却的最近己方机场
            const sortedAb = airbases
                .map((row) => ({ site: row[3], d: Math.hypot(row[0] - refOriginX, row[1] - refOriginY) }))
                .sort((a, b) => a.d - b.d);
            for (let ai = 0; ai < sortedAb.length; ai += 1) {
                const cand = sortedAb[ai].site;
                if (checkAirbaseRunwayReady(sim, cand.id, state).ok) {
                    takeoffAb = cand;
                    break;
                }
            }
            if (!takeoffAb && sortedAb.length > 0) {
                const rwErr = checkAirbaseRunwayReady(sim, sortedAb[0].site.id, state);
                if (!rwErr.ok) return rwErr;
            }
        }
        if (!takeoffAb) {
            takeoffAb = findNearestOperationalAirbase(state, factionId, refOriginX, refOriginY, {
                minDist: hasExplicitOrigin ? 0 : 0.018,
                regionId: shipment?.originTerritory,
            }) || findNearestOperationalAirbase(state, factionId, refOriginX, refOriginY, {
                regionId: shipment?.originTerritory,
            });
        }
        if (!takeoffAb) {
            return { ok: false, error: '飞机只能从已建成的空军基地/机场起飞，请先建造机场' };
        }
        if (!ignoreRunwayCooldown) {
            const rwCheck = checkAirbaseRunwayReady(sim, takeoffAb.id, state);
            if (!rwCheck.ok) return rwCheck;
        }
        originAirbaseSiteId = takeoffAb.id;
        const takeoffPlan = computeAirbaseRunwayPlan(takeoffAb, state.campaignMap, tx, ty, { forTakeoff: true });
        origin = [takeoffAb.planeX, takeoffAb.planeY];
        const spawnStartPt = takeoffPlan ? takeoffPlan.startPt : origin;

        const dstAirbase = findNearestOperationalAirbase(state, shipment?.targetFactionId ?? factionId, tx, ty, {
            excludeSiteId: takeoffAb.id,
            maxDist: 0.135,
            minDist: 0,
            regionId: shipment?.targetTerritory,
        });
        const allowHubTransfer = Boolean(
            dstAirbase
            && (cleanPurpose === 'transfer' || cleanPurpose === 'construction' || cleanPurpose === 'trade')
            && Math.hypot(dstAirbase.planeX - takeoffAb.planeX, dstAirbase.planeY - takeoffAb.planeY) >= 0.042,
        );

        if (allowHubTransfer) {
            airMissionType = 'hub_transfer';
            hubDestinationSiteId = dstAirbase.id;
            landingAirbaseSiteId = dstAirbase.id;
            const distFromHub = Math.hypot(tx - dstAirbase.planeX, ty - dstAirbase.planeY);
            if (distFromHub > 0.012) {
                hubFinalTargetSiteId = targetSiteId || null;
                hubFinalTargetX = tx;
                hubFinalTargetY = ty;
            }
            const refFrom = takeoffPlan ? takeoffPlan.liftoffPt : spawnStartPt;
            const landPlan = computeAirbaseRunwayPlan(dstAirbase, state.campaignMap, refFrom[0], refFrom[1], { forTakeoff: false });
            finalDstX = landPlan ? landPlan.rolloutStopPt[0] : dstAirbase.planeX;
            finalDstY = landPlan ? landPlan.rolloutStopPt[1] : dstAirbase.planeY;
            waypoints = takeoffPlan && landPlan
                ? [takeoffPlan.startPt, takeoffPlan.liftoffPt, landPlan.approachFix, landPlan.touchdownPt, landPlan.rolloutStopPt]
                : (landPlan
                    ? [spawnStartPt, landPlan.approachFix, landPlan.touchdownPt, landPlan.rolloutStopPt]
                    : [[spawnStartPt[0], spawnStartPt[1]], [finalDstX, finalDstY]]);
            convoyTakeoffRunwayPlan = takeoffPlan;
            convoyLandingRunwayPlan = landPlan;
        } else {
            // 前线空投补给任务：从机场跑道起飞 -> 飞抵空投区高空释放降落伞物资箱（不降落！） -> 立即返航沿跑道降落至最近己方机场！
            if (shipment) return { ok: false, error: '城际空运需要出发省与收货省各有一座可用机场' };
            airMissionType = 'airdrop';
            dropX = tx;
            dropY = ty;
            finalDstX = tx;
            finalDstY = ty;
            landingAirbaseSiteId = takeoffAb.id;
            waypoints = takeoffPlan
                ? [takeoffPlan.startPt, takeoffPlan.liftoffPt, [finalDstX, finalDstY]]
                : [[spawnStartPt[0], spawnStartPt[1]], [finalDstX, finalDstY]];
            convoyTakeoffRunwayPlan = takeoffPlan;
            convoyLandingRunwayPlan = null;
        }
    } else if (resolvedMode === 'road' && cleanPurpose !== 'refugee') {
        // 严格停车场发车闭环：所有公路货运车辆必须从已完工停车场（MOTOR_POOL）出发 → 前往上货点装货 → 前往卸货点 → 卸货后就近停入停车场（否则回原停车场）！
        const homePoolRes = findNearestOperationalMotorPool(state, factionId, origin[0], origin[1], {
            campaignMap: state.campaignMap,
            requireLandPath: true,
        });
        if (!homePoolRes || !homePoolRes.site) {
            return {
                ok: false,
                reason: 'no_motor_pool',
                error: '公路货运车辆必须从已完工停车场/车马驿站发车，请先建造停车场！',
            };
        }
        const homePool = homePoolRes.site;
        const loadsAtCity = originCity?.status === 'operational'
            && Math.hypot(originCity.planeX - origin[0], originCity.planeY - origin[1]) <= 0.007;
        roadLoadingSiteId = shipment?.originSiteId ?? (loadsAtCity ? originCity.id : null);
        homeParkingSiteId = homePool.id;
        homeParkingX = homePool.planeX;
        homeParkingY = homePool.planeY;
        const exit = resolveRoadDeparture(state, homePool, origin, factionEra, Boolean(shipment?.constructionSiteId));
        const [poolX, poolY] = clampToPassablePlanePoint(state.campaignMap, ...exit, 24, { minMountainDist: 1, minSeaDist: 1 });
        const distPoolToPickup = Math.hypot(poolX - origin[0], poolY - origin[1]);
        if (roadLoadingSiteId || distPoolToPickup > 0.014) {
            // 停车场距离装货点有一定路程：先空车从停车场驶往装货点（status = 'pickup'），装货后再沿 deliveryWaypoints 送往卸货点！
            const toPickupPath = findContinuousLandPath(state.campaignMap, poolX, poolY, origin[0], origin[1], { maxExpansions: 10000 });
            if (!toPickupPath.ok || toPickupPath.waypoints.length < 2) {
                return {
                    ok: false,
                    reason: 'no_motor_pool_land_route',
                    error: '停车场与装货点之间无连续陆路连通（严禁车辆下水通行）',
                };
            }
            deliveryWaypoints = waypoints.map((p) => [p[0], p[1]]);
            pickupOriginX = origin[0];
            pickupOriginY = origin[1];
            waypoints = toPickupPath.waypoints;
            origin = [poolX, poolY];
            initialStatus = 'pickup';
        } else {
            // 停车场紧邻装货点：校验从停车场到下一航点纯陆地连通，杜绝海湾擦水直穿！
            const nextPt = waypoints[1] || [tx, ty];
            if (hasClearLandLine(state.campaignMap, poolX, poolY, nextPt[0], nextPt[1], 0.25)) {
                origin = [poolX, poolY];
                waypoints[0] = [poolX, poolY];
            } else {
                const directFromPool = findContinuousLandPath(state.campaignMap, poolX, poolY, tx, ty, { maxExpansions: 10000 });
                if (!directFromPool.ok || directFromPool.waypoints.length < 2) {
                    return {
                        ok: false,
                        reason: 'no_motor_pool_land_route',
                        error: '停车场与目的地之间无连续陆路连通（严禁车辆下水通行）',
                    };
                }
                origin = [poolX, poolY];
                waypoints = directFromPool.waypoints;
            }
        }
    } else if ((resolvedMode === 'rail' || resolvedMode === 'sea') && waypoints.length >= 2) {
        finalDstX = waypoints[waypoints.length - 1][0];
        finalDstY = waypoints[waypoints.length - 1][1];
    }

    // 公路货车/马车硬门槛：发射前二次校验整条航线与起终点严格位于干地，零海域像素！
    if (resolvedMode === 'road') {
        if (
            !isPassablePlanePoint(state.campaignMap, origin[0], origin[1])
            || isSeaPlanePoint(state.campaignMap, origin[0], origin[1])
            || !validateRoadWaypointsOnDryLand(state.campaignMap, waypoints)
            || (deliveryWaypoints && !validateRoadWaypointsOnDryLand(state.campaignMap, deliveryWaypoints))
        ) {
            return {
                ok: false,
                reason: 'road_blocked_by_water',
                error: '公路路径被水域或山脉阻断，请改走码头轮渡或空运！',
            };
        }
    }

    const originSupplySiteId = resolvedMode === 'rail' && cleanPurpose === 'supply' && !shipment ? matchedRail?.fromCity.id : null;
    const originTerminal = state.worldSites?.byId?.[originAirbaseSiteId ?? originDockSiteId ?? originSupplySiteId];
    const paidManifest = !shipment && state.pixelSandboxEnabled && (cleanPurpose === 'supply' || cleanPurpose === 'construction');
    const fieldCargo = paidManifest ? planFieldConvoyCargo(
        state, factionId, originTerminal?.regionId ?? cargoOriginId, cleanPurpose, scale, state.worldSites?.byId?.[targetSiteId], sim, cargoLimit, requestedAmmo,
    ) : null;
    if (paidManifest && !fieldCargo) return { ok: false, error: '出发仓库的补给库存不足。' };

    const initYaw = resolvedMode === 'air'
        ? (convoyTakeoffRunwayPlan?.runwayHeadingWorldYaw ?? computeWorldHeadingYaw(origin[0], origin[1], waypoints[1][0], waypoints[1][1], 0))
        : computeWorldHeadingYaw(origin[0], origin[1], waypoints[1][0], waypoints[1][1], 0);
    const eraRoadSpeed = factionEra <= 1 ? roadTransportSpeed(factionEra) : CONVOY_SPEED.road;
    const resolvedSpeed = resolvedMode === 'road'
        ? eraRoadSpeed
        : (resolvedMode === 'sea' ? resolveEraSeaSpeed(factionEra) : (CONVOY_SPEED[resolvedMode] || CONVOY_SPEED.road));
    if (routeQuote) {
        const etaSec = shipmentEtaSec({
            x: waypoints[0][0], y: waypoints[0][1], waypoints, waypointIdx: 1, mode: resolvedMode,
            eraIndex: factionEra, speed: resolvedSpeed, status: initialStatus, deliveryWaypoints,
        });
        return { ok: true, etaSec };
    }
    const maxAirHp = resolvedMode === 'air'
        ? (factionEra >= 4 ? 195 : 145)
        : (resolvedMode === 'sea' ? (factionEra >= 3 ? 210 : 155) : 120);
    const convoy = {
        id: sim.nextConvoyId,
        factionId,
        targetFactionId: targetFactionId || null,
        targetSiteId: targetSiteId || null,
        corridorId,
        originSupplySiteId,
        hubDestinationSiteId,
        hubFinalTargetSiteId,
        hubFinalTargetX,
        hubFinalTargetY,
        originDockSiteId,
        destDockSiteId,
        destHasDock: Boolean(destDockSiteId),
        unidirectionalUnloadOnly: resolvedMode === 'sea' && !destDockSiteId,
        carryingReturnCargo: false,
        homeParkingSiteId,
        homeParkingX,
        homeParkingY,
        returnParkingSiteId: null,
        pickupOriginX,
        pickupOriginY,
        deliveryWaypoints,
        roadLoadingSiteId,
        loadTimerSec: 0,
        vehicleReserved: needsVehicleAsset,
        vehicleLossRecorded: false,
        landingShorePt,
        outboundSeaWaypoints,
        airMissionType,
        flightLeg: (resolvedMode === 'air' || resolvedMode === 'sea') ? 'outbound' : null,
        originAirbaseSiteId,
        landingAirbaseSiteId,
        takeoffRunwayPlan: convoyTakeoffRunwayPlan,
        landingRunwayPlan: convoyLandingRunwayPlan,
        returnOriginX: null,
        returnOriginY: null,
        dropX,
        dropY,
        droppedCrates: false,
        purpose: cleanPurpose,
        ...(fieldCargo ? { fieldCargo } : {}),
        ...(shipment ? { shipment, _shipmentTerrainRevision: state.campaignMap.sandboxTerrainRevision ?? 0 } : {}),
        cargoKind: isAmmunitionResource(cargoKind) ? 'ammo' : cargoKind || (cleanPurpose === 'construction' ? 'materials' : (cleanPurpose === 'transfer' || cleanPurpose === 'distribute' ? 'goods' : 'ammo')),
        factionIdx: sim.registerFaction(factionId),
        eraIndex: factionEra,
        mode: resolvedMode,
        cargoScale: Number(scale.toFixed(2)),
        originX: origin[0],
        originY: origin[1],
        targetX: finalDstX,
        targetY: finalDstY,
        corpsId: corpsId ?? null,
        waypoints,
        waypointIdx: 1,
        x: (resolvedMode === 'air' && convoyTakeoffRunwayPlan) ? convoyTakeoffRunwayPlan.startPt[0] : origin[0],
        y: (resolvedMode === 'air' && convoyTakeoffRunwayPlan) ? convoyTakeoffRunwayPlan.startPt[1] : origin[1],
        z: resolvedMode === 'air' ? 0.0005 : 0,
        prevX: (resolvedMode === 'air' && convoyTakeoffRunwayPlan) ? convoyTakeoffRunwayPlan.startPt[0] : origin[0],
        prevY: (resolvedMode === 'air' && convoyTakeoffRunwayPlan) ? convoyTakeoffRunwayPlan.startPt[1] : origin[1],
        prevZ: resolvedMode === 'air' ? 0.0005 : 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: initYaw,
        prevYaw: initYaw,
        pitch: 0,
        roll: 0,
        speed: resolvedSpeed,
        status: (shipment && (resolvedMode === 'air' || resolvedMode === 'rail'))
            || (resolvedMode === 'sea' && originDockSiteId && (cleanPurpose === 'transfer' || cleanPurpose === 'trade' || cleanPurpose === 'construction'))
            ? 'loading' : initialStatus,
        unloadTimerSec: 0,
        crashAgeSec: 0,
        ammoPayload: 0,
        hp: maxAirHp,
        maxHp: maxAirHp,
        // 车队燃油：满油出发，按里程消耗，缺油蠕行并在城区仓库补油。
        fuel: 1,
        fuelStarved: false,
        refuelRetrySec: 0,
        createdAtSec: sim.simTimeSec,
    };
    if (!shipment && !fieldCargo && cleanPurpose === 'supply') {
        // Non-inventory scenarios may create a starting load; label it once at creation.
        const units = Math.round(140 * scale);
        setFieldPayload(convoy, requestedAmmo ? { [requestedAmmo]: units } : divideAmmunitionBudget(units, factionEra, 0));
    }
    if (fieldCargo) {
        if (Object.isFrozen(state) || Object.isFrozen(state.totalWarSandbox)) {
            convoy.resumeWithPayload = convoy.status;
            convoy.status = 'awaiting_payload';
            sim.pendingSocietyMutations.push({ type: 'reserve_field_convoy', convoyId: convoy.id });
        } else if (!reserveFieldConvoyCargo(state, convoy)) {
            return { ok: false, error: '出发仓库的补给库存已变更。' };
        }
    }
    if (resolvedMode === 'air' && originAirbaseSiteId && !ignoreRunwayCooldown) {
        markAirbaseRunwayUsed(sim, originAirbaseSiteId, AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC);
    }
    const boxes = packCart(convoy);
    if (boxes) convoy.cartBoxes = boxes;
    sim.nextConvoyId += 1;
    assignTransportCrew(sim, convoy, requiresCrew, originTerminal && resolvedMode === 'sea'
        ? [originTerminal.planeX, originTerminal.planeY] : null);
    sim.convoys.push(convoy);
    sim.summaryRevision += 1;

    return { ok: true, convoy };
}

/**
 * 派遣新城/在建基础设施建材运输车队（支持卡车/蒸汽或现代铁路专列/空运运输机）。
 */
export function dispatchSandboxConstructionConvoy(sim, state, factionId, {
    originX = null,
    originY = null,
    targetSiteId = null,
    targetX = null,
    targetY = null,
    mode = 'auto',
    cargoScale = 1.15,
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) return { ok: false, error: '无效的建材运输参数' };
    let tx = Number(targetX);
    let ty = Number(targetY);
    if (targetSiteId && state.worldSites?.byId?.[targetSiteId]) {
        const s = state.worldSites.byId[targetSiteId];
        tx = s.planeX;
        ty = s.planeY;
    }
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return { ok: false, error: '缺少工地目标坐标' };
    return dispatchSandboxSupplyConvoy(sim, state, factionId, {
        originX,
        originY,
        targetX: tx,
        targetY: ty,
        mode,
        cargoScale,
        purpose: 'construction',
        targetSiteId,
        cargoKind: 'materials',
    });
}

/**
 * 派遣国内城际/枢纽间物资调拨专列、货车或货运飞机（粮食/工业建材/军工产成品城际流转）。
 */
export function dispatchSandboxIntercityTransfer(sim, state, factionId, {
    originX = null,
    originY = null,
    targetX = null,
    targetY = null,
    mode = 'auto',
    cargoScale = 1.1,
    cargoKind = 'goods',
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) return { ok: false, error: '无效的城际调拨参数' };
    return dispatchSandboxSupplyConvoy(sim, state, factionId, {
        originX,
        originY,
        targetX,
        targetY,
        mode,
        cargoScale,
        purpose: 'transfer',
        cargoKind,
    });
}

/**
 * 派遣跨国和平金色贸易商队（陆路沿丝绸之路，跨海且已建码头时自动派遣跨岛商船轮渡，抵达后双边创收并触发技术扩散！）。
 */
export function dispatchSandboxTradeConvoy(sim, state, fromFactionId, toFactionId) {
    if (!sim || !state?.campaignMap || !fromFactionId || !toFactionId || fromFactionId === toFactionId) {
        return { ok: false, error: '无效的跨国贸易参数' };
    }
    const dstAnchors = sim._collectFactionCityAnchors(state, toFactionId);
    if (dstAnchors.length === 0) return { ok: false, error: '目标势力缺少可通商主城' };
    return dispatchSandboxSupplyConvoy(sim, state, fromFactionId, {
        targetX: dstAnchors[0][0],
        targetY: dstAnchors[0][1],
        mode: 'auto',
        cargoScale: 1.15,
        purpose: 'trade',
        targetFactionId: toFactionId,
    });
}
