import { findNearestOperationalMotorPool } from './logisticsFacilities.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    hasClearLandLine,
    hasClearLineOnRaster,
    isPassablePlanePoint,
    isRasterPointPassable,
    isSeaPlanePoint,
} from '../continuousPathfinding.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getSiteFootprint } from '../../sovereignty/worldSiteGeometry.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { getRoadConvoyClearance, getRoadConvoySweptBody, getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { firstSiteAlongRoute, getSiteNavigation, getSiteRouteGuide, SITE_AVOIDANCE_LOOKAHEAD_WORLD } from '../navigation/siteNavigation.js';
import { getRoadConvoyWheelbase, getConvoyDriveProfile, groundLongitudinalSpeed, groundSpeedToPlane, integrateGroundDrive, signedAngle } from '../simulation/groundVehicleMotion.js';
import { routeDistance as roadDistance, routeHeading } from '../navigation/routeGeometry.js';
import { roadSpeedScale } from './roadTroopProfiles.js';
import { travelPace } from '../movementPace.js';
import { offsetInPlane } from '../navigation/planarCourse.js';
import { ROAD_LOADING } from './roadLoadingLayout.js';

const roadGuides = new WeakMap();
const ARRIVAL_DISTANCE = metresToWorld(1.20);

function getVehicleNoseClearance(c) {
    if (c.mode === 'road') return getRoadConvoyClearance(c);
    const nose = c.mode === 'rail' ? 0.38 : (c.eraIndex <= 1 ? 1.35 : 0.48);
    return nose * getSurfaceConvoyBodyScale(c);
}

export function getSiteVehicleClearance(c, state, site) {
    const eraIndex = getFactionEraIndex(state.factions?.[site?.ownerFactionId], 3);
    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex });
    const centerShift = footprint
        ? Math.hypot((footprint.x - site.planeX) * SANDTABLE_WORLD_W, (footprint.y - site.planeY) * SANDTABLE_WORLD_H)
        : 0;
    // Leave steering room for a loaded vehicle to turn away from the warehouse.
    const apron = c.shipment?.constructionSiteId && c.status === 'pickup' ? 4 : 1;
    return (footprint?.radius ?? 0.22) + centerShift + getVehicleNoseClearance(c) + metresToWorld(apron);
}

/**
 * 公路货车卸货完毕后，优先寻找距当前位置最近的陆路可达已完工停车场驶入停放；若附近无更近停车场则沿路返回原出发停车场！
 */
export function sendRoadConvoyToParkingLot(sim, state, c) {
    if (!sim || !state?.campaignMap || !c || c.mode !== 'road' || c.purpose === 'refugee') return false;
    const nearestRes = findNearestOperationalMotorPool(state, c.factionId, c.x, c.y, {
        campaignMap: state.campaignMap,
        requireLandPath: true,
        preferSiteId: c.homeParkingSiteId || null,
    });
    if (!nearestRes || !nearestRes.site || !nearestRes.path?.ok || nearestRes.path.waypoints.length < 2) {
        return false;
    }
    const destPool = nearestRes.site;
    c.returnParkingSiteId = destPool.id;
    c.targetSiteId = destPool.id;
    c.targetX = destPool.planeX;
    c.targetY = destPool.planeY;
    c.waypoints = nearestRes.path.waypoints;
    c.waypointIdx = 1;
    c.status = 'returning';
    c.flightLeg = 'returning';
    sim.summaryRevision += 1;
    return true;
}

/**
 * 解析运输载具在最终目的地建筑/泊位前的物理停靠留白半径与柔和减速制动区（世界单位，168 × 105）：
 * - 公路马车/卡车、铁路专列严格在目标建筑大门/站台外缘平稳刹停卸货，绝不撞入建筑实体内部；
 * - 跨海轮渡在码头泊位外侧轻柔靠泊；空投飞机高空平飞掠过投箱；返航/干线货机平顺下滑落地跑道。
 */
export function resolveConvoyCurbsideStopSpec(c, state, wp) {
    if (!c || !wp) {
        return { stopWorldDist: 0.45, brakeZoneWorld: 2.0, targetSite: null };
    }
    const mode = c.mode || 'road';
    if (mode === 'air') {
        if ((c.airMissionType === 'airdrop' || c.airMissionType === 'paratroop_drop') && c.status === 'enroute') {
            return { stopWorldDist: 0.08, brakeZoneWorld: 0, targetSite: null };
        }
        return { stopWorldDist: 0.14, brakeZoneWorld: 3.0, targetSite: null };
    }
    if (mode === 'sea') {
        const ferry = c.purpose === 'ferry_troops' || c.purpose === 'ferry_pioneer';
        return { stopWorldDist: ferry ? metresToWorld(0.32) : 0.42, brakeZoneWorld: 2.6, targetSite: null };
    }

    const wsRev = Number(state?.worldSites?.structureRevision ?? state?.worldSites?.revision) || 0;
    const wpX = wp[0];
    const wpY = wp[1];
    const prevCache = c._curbStopCache;
    if (
        prevCache
        && prevCache.wsRev === wsRev
        && prevCache.mode === mode
        && prevCache.targetSiteId === c.targetSiteId
        && prevCache.hubDestId === c.hubDestinationSiteId
        && prevCache.era === getFactionEraIndex(state.factions?.[prevCache.spec.targetSite?.ownerFactionId], 3)
        && prevCache.wpX === wpX
        && prevCache.wpY === wpY
    ) {
        return prevCache.spec;
    }

    const byId = state?.worldSites?.byId || null;
    let targetSite = null;
    if (byId) {
        const directId = (typeof c.targetSiteId === 'string' && !c.targetSiteId.startsWith('rail:'))
            ? c.targetSiteId
            : null;
        if (directId && byId[directId]) {
            targetSite = byId[directId];
        } else if (c.hubDestinationSiteId && byId[c.hubDestinationSiteId]) {
            const hub = byId[c.hubDestinationSiteId];
            const dwx = (hub.planeX - wpX) * SANDTABLE_WORLD_W;
            const dwy = (hub.planeY - wpY) * SANDTABLE_WORLD_H;
            if (dwx * dwx + dwy * dwy <= 2.56) { // 1.6^2
                targetSite = hub;
            }
        }
        if (!targetSite) {
            let bestW2 = 1.45 * 1.45;
            for (const sid in byId) {
                if (!Object.hasOwn(byId, sid)) continue;
                const s = byId[sid];
                if (!s || s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
                const dwx = (s.planeX - wpX) * SANDTABLE_WORLD_W;
                const dwy = (s.planeY - wpY) * SANDTABLE_WORLD_H;
                const wd2 = dwx * dwx + dwy * dwy;
                if (wd2 < bestW2) {
                    bestW2 = wd2;
                    targetSite = s;
                }
            }
        }
    }

    const spec = {
        stopWorldDist: targetSite ? getSiteVehicleClearance(c, state, targetSite)
            : getVehicleNoseClearance(c) + metresToWorld(mode === 'rail' ? 3.5 : 2.0),
        brakeZoneWorld: mode === 'rail' ? 3.6 : (targetSite ? 2.6 : 2.2),
        targetSite,
    };
    c._curbStopCache = {
        wsRev,
        mode,
        targetSiteId: c.targetSiteId,
        hubDestId: c.hubDestinationSiteId,
        wpX,
        wpY,
        era: getFactionEraIndex(state.factions?.[targetSite?.ownerFactionId], 3),
        spec,
    };
    return spec;
}

/**
 * 计算平滑制动系数：进入制动区后按二次缓出柔和降速，杜绝终点突加速撞击或卡死不前。
 */
export function computeSmoothBrakeFactor(remainWorld, brakeZoneWorld) {
    if (brakeZoneWorld <= 0 || remainWorld >= brakeZoneWorld) return 1.0;
    const t = Math.max(0, Math.min(1, remainWorld / brakeZoneWorld));
    return 0.20 + 0.80 * Math.sqrt(t);
}

/**
 * 生成卸货时散落的箱子表现事件，货物交割使用原有仓库账本。
 */
export function emitCurbsideUnloadCrates(sim, c, count, kindResolver) {
    if (c.cargoHandling?.transfer && c.cargoHandling.operation === 'unloading' && c.cargoHandling.phase === 'complete') return;
    if (!Array.isArray(sim.pendingSupplyDrops)) return;
    const tx = Number.isFinite(c.targetX) ? c.targetX : c.x;
    const ty = Number.isFinite(c.targetY) ? c.targetY : c.y;
    const hasBuildingDir = Math.hypot(tx - c.x, ty - c.y) > 0.002;
    const road = c.mode === 'road';
    const yaw = Number.isFinite(c.yaw) ? c.yaw : 0;
    const layout = c.eraIndex <= 1 ? ROAD_LOADING.cart : ROAD_LOADING.tailgate;
    const scale = road ? getSurfaceConvoyBodyScale(c) * METRES_PER_WORLD_UNIT : 0;
    for (let k = 0; k < count; k += 1) {
        const ang = (k / Math.max(1, count)) * Math.PI * 2 + sim.stepCount * 0.25;
        const dstX = hasBuildingDir ? (tx + Math.cos(ang) * 0.0032) : (c.x + Math.cos(ang) * 0.010);
        const dstY = hasBuildingDir ? (ty + Math.sin(ang) * 0.0032) : (c.y + Math.sin(ang) * 0.010);
        // Space packages across the tailgate before releasing them downhill.
        // Use the deck's scaled dimensions even for early draft carts.
        const tail = road ? offsetInPlane([c.x, c.y], yaw + Math.PI, layout.rear * scale) : [c.x, c.y];
        const lateral = Math.min(0.7, layout.halfWidth * scale) * (2 * (k + 0.5) / count - 1);
        const [fromX, fromY] = road ? offsetInPlane(tail, yaw + Math.PI / 2, lateral) : tail;
        const [toX, toY] = road
            ? offsetInPlane([fromX, fromY], yaw + Math.PI + 0.62 * lateral, 1.6 + k % 2 * 0.5)
            : [dstX, dstY];
        sim.pendingSupplyDrops.push({
            fromX, fromY, toX, toY,
            ...(road ? { yaw, releaseMetres: layout.topY * scale + 0.18 + (k % 2) * 0.35 } : {}),
            kind: typeof kindResolver === 'function' ? kindResolver(k) : (kindResolver || 'grain'),
            factionIdx: c.factionIdx,
            timeSec: sim.simTimeSec,
        });
    }
    if (sim.pendingSupplyDrops.length > 48) {
        sim.pendingSupplyDrops.splice(0, sim.pendingSupplyDrops.length - 48);
    }
}

/**
 * 校验整条公路航线是否 100% 位于可通行干地上（零海格、零穿山段）。
 */
export function validateRoadWaypointsOnDryLand(campaignMap, waypoints) {
    if (!campaignMap || !Array.isArray(waypoints) || waypoints.length < 2) return false;
    for (let i = 0; i < waypoints.length; i += 1) {
        const pt = waypoints[i];
        if (!Array.isArray(pt) || !isPassablePlanePoint(campaignMap, pt[0], pt[1]) || isSeaPlanePoint(campaignMap, pt[0], pt[1])) {
            return false;
        }
        if (i > 0 && !hasClearLandLine(campaignMap, waypoints[i - 1][0], waypoints[i - 1][1], pt[0], pt[1], 0.0)) {
            return false;
        }
    }
    return true;
}

function civilianBerthPhase(convoy) {
    const shipment = convoy.shipment;
    if (convoy.purpose !== 'transfer' || convoy.shipmentRecovery || convoy.payloadDelivered
        || shipment?.targetFactionId !== convoy.factionId) return null;
    const food = (shipment.cargo?.food ?? 0) > 0;
    const grain = (shipment.cargo?.grain ?? 0) > 0;
    if (convoy.status === 'pickup' && (food || grain) && shipment.originSiteId) return 'pickup';
    if (convoy.status === 'enroute' && (food || grain)) return shipment.circuitLeg > 0 ? 'second_stop' : 'delivery';
    return null;
}

function civicBerthEntry(sites,raster,point,heading,body) {
    const sin=Math.sin(heading)/SANDTABLE_WORLD_W, cos=Math.cos(heading)/SANDTABLE_WORLD_H;
    // Guard the straight final apron as well as the truck body at the bay.
    const entry = metresToWorld(12);
    const rear = [point[0] - sin * entry, point[1] - cos * entry];
    if (!hasClearLineOnRaster(raster, ...rear, ...point, 0)) return null;
    if (firstSiteAlongRoute(sites, ...rear, ...point, body.radius + metresToWorld(0.72))) return null;
    return body.centers.every(offset=>{
        const ox=sin*offset,oy=cos*offset;
        return !firstSiteAlongRoute(sites,rear[0]+ox,rear[1]+oy,point[0]+ox,point[1]+oy,body.radius);
    }) ? rear : null;
}

function advanceCivicCurb(convoy, bay) {
    if (!bay?.entry || bay.onApron) return bay?.point ?? null;
    if (roadDistance(convoy.x, convoy.y, ...bay.entry) <= metresToWorld(2.5)) {
        bay.onApron = true;
        return bay.point;
    }
    return bay.entry;
}

function roadStopPoint(convoy, goal, index, offset, raster, civic = null) {
    if (offset <= 0) return goal;
    const from = convoy.waypoints[Math.max(0, index - 1)];
    const distance = roadDistance(...from, ...goal);
    const yaw = distance < 1e-6 ? convoy.yaw || 0 : routeHeading(...from, ...goal);
    const approaches=[0,0.35,-0.35,0.7,-0.7,1.3,-1.3,2.2,-2.2,Math.PI];
    const key = civic ? ['civic-bay-v2', civic.revision, ...from, ...goal, offset, ...(civic.phase !== 'second_stop' ? [civic.phase] : [])].join(':') : null;
    if (civic && convoy._civilCircuitCurb?.key === key && !convoy._civilCircuitCurb.repick)
        return advanceCivicCurb(convoy, convoy._civilCircuitCurb);
    const tried = civic && convoy._civilCircuitCurb?.key === key ? convoy._civilCircuitCurb.tried ?? [] : [];
    let alternative = null;
    let fallbackScore = Infinity;
    // Prefer the incoming route when both the actual vehicle and the steering guide can use it.
    for (const turn of civic ? approaches : [0,0.35,-0.35,0.7,-0.7,1.3,-1.3,Math.PI]) {
        const heading = yaw + turn;
        const point = [goal[0] - Math.sin(heading) * offset / SANDTABLE_WORLD_W,
            goal[1] - Math.cos(heading) * offset / SANDTABLE_WORLD_H];
        if (!isRasterPointPassable(raster,...point)) continue;
        if (!civic) return point;
        if (tried.includes(turn)) continue;
        const entry = civicBerthEntry(civic.sites, raster, point, heading, civic.body);
        if (!entry) continue;
        const pad=civic.body.radius+metresToWorld(0.72);
        const previewDistance=Math.min(roadDistance(convoy.x,convoy.y,...point),metresToWorld(24));
        const incoming=routeHeading(convoy.x,convoy.y,...point);
        const preview=[point[0]-Math.sin(incoming)*previewDistance/SANDTABLE_WORLD_W,
            point[1]-Math.cos(incoming)*previewDistance/SANDTABLE_WORLD_H];
        const entersClear=hasClearLineOnRaster(raster,...preview,...point,0)
            && !firstSiteAlongRoute(civic.sites,...preview,...point,pad);
        const direct=entersClear && hasClearLineOnRaster(raster,convoy.x,convoy.y,...point,0)
            && !firstSiteAlongRoute(civic.sites,convoy.x,convoy.y,...point,pad);
        const staged = turn !== 0 || civic.phase !== 'second_stop';
        const stageDirect = staged && hasClearLineOnRaster(raster, convoy.x, convoy.y, ...entry, 0)
            && !firstSiteAlongRoute(civic.sites, convoy.x, convoy.y, ...entry, pad);
        const score = (staged ? (stageDirect ? 0 : 3) : (direct ? 0 : entersClear ? 4 : 8)) + Math.abs(turn);
        if (score < fallbackScore) {
            alternative = { point, entry: staged ? entry : null, turn };
            fallbackScore = score;
        }
    }
    if (!civic) return goal;
    // Persist the chosen bay in the convoy so a cold checkpoint cannot switch
    // sides while it is manoeuvring. Cache is discarded on topology edits.
    convoy._civilCircuitCurb = { key, tried, point: alternative?.point ?? null,
        entry: alternative?.entry ?? null, turn: alternative?.turn };
    return advanceCivicCurb(convoy, convoy._civilCircuitCurb);
}

export function stepRoadConvoyRoute(state, c, dt, { stopWorldDist = 0, speedFactor = 1, evadeX = 0, evadeY = 0 } = {}) {
    const map = state.campaignMap;
    const raster = getBaseMapRaster(map);
    const route = c.waypoints;
    if (!raster || !route?.length) return 'unreachable';
    const last = route.length - 1;
    let index = Math.min(last, Math.max(1, c.waypointIdx || 1));
    const sites = getSiteNavigation(state, true);
    const body = getRoadConvoySweptBody(c);
    const phase = civilianBerthPhase(c);
    const civic=phase ? {sites,body,phase,
        revision:[map.sandboxTerrainRevision??0,state.worldSites?.structureRevision??state.worldSites?.revision??0].join('/')} : null;
    let goal = index === last ? roadStopPoint(c, route[last], last, stopWorldDist, raster,civic) : route[index];
    if (!goal) return 'unreachable';
    const clearance = body.radius;
    const clearSegment = (x, y, margin = clearance) => hasClearLineOnRaster(raster, c.x, c.y, x, y, 0)
        && !firstSiteAlongRoute(sites, c.x, c.y, x, y, margin);

    if (!isRasterPointPassable(raster, c.x, c.y)) {
        const [x, y] = clampToPassablePlanePoint(map, c.x, c.y, 16, { minMountainDist: 1, minSeaDist: 1 });
        if (!isRasterPointPassable(raster, x, y)) return 'unreachable';
        c.x = c.prevX = x;
        c.y = c.prevY = y;
        c.vx = c.vy = 0;
    }
    const yaw = Number.isFinite(c.yaw) ? c.yaw : routeHeading(c.x, c.y, ...goal);
    const driving = getConvoyDriveProfile(c);
    const speed = groundLongitudinalSpeed(c.vx, c.vy, yaw);
    const lookahead = metresToWorld(Math.max(2.4, Math.min(12, 2.4 + Math.abs(speed) * 0.43)));
    while (index < last) {
        const previous = route[index - 1];
        const passed = (c.x - goal[0]) * (goal[0] - previous[0]) * SANDTABLE_WORLD_W ** 2
            + (c.y - goal[1]) * (goal[1] - previous[1]) * SANDTABLE_WORLD_H ** 2 >= 0;
        if (!passed && roadDistance(c.x, c.y, ...goal) > lookahead) break;
        const next = index + 1 === last ? roadStopPoint(c, route[last], last, stopWorldDist, raster,civic) : route[index + 1];
        if (!next) return 'unreachable';
        // Check the turn corridor while the local guide handles farther buildings.
        if (!hasClearLineOnRaster(raster, c.x, c.y, ...next, 0)) break;
        const nextDistance = roadDistance(c.x, c.y, ...next);
        const preview = Math.min(1, SITE_AVOIDANCE_LOOKAHEAD_WORLD / Math.max(1e-8, nextDistance));
        const previewX = c.x + (next[0] - c.x) * preview;
        const previewY = c.y + (next[1] - c.y) * preview;
        if (firstSiteAlongRoute(sites, c.x, c.y, previewX, previewY, clearance)) break;
        c.waypointIdx = ++index;
        goal = next;
    }

    const distance = roadDistance(c.x, c.y, ...goal);
    // A returning empty truck can park anywhere along the clear apron. Requiring
    // one exact point can trap it in a three-point turn inside the parking area.
    const atGarage = index === last && c.status === 'returning' && c.returnParkingSiteId && stopWorldDist > 0
        && roadDistance(c.x, c.y, ...route[last]) <= stopWorldDist && clearSegment(...goal);
    const curb = civic && index === last ? c._civilCircuitCurb : null;
    const staging = Boolean(curb?.entry && !curb.onApron);
    if (curb && distance < metresToWorld(35)) {
        // Never orbit the same bay forever. Ingress or parking must make physical
        // progress; otherwise try up to two different legal bays and recover.
        if (curb.stage !== staging || !Number.isFinite(curb.bestDistance)
            || distance < curb.bestDistance - metresToWorld(0.35)) {
            curb.stage = staging;
            curb.bestDistance = distance;
            curb.stalledSec = 0;
        } else {
            curb.stalledSec += dt;
            if (curb.stalledSec >= 22) {
                if (curb.tried.length >= 2) return 'unreachable';
                curb.tried.push(curb.turn);
                curb.repick = true;
                roadGuides.delete(c);
                return 'moving';
            }
        }
    }
    if (!staging && index === last && (distance <= ARRIVAL_DISTANCE || atGarage) && Math.abs(speed) < 1.15) {
        c.vx = c.vy = c.moveSpeedRatio = 0;
        return 'arrived';
    }
    let holder = roadGuides.get(c);
    const startingRoute = !holder || holder.route !== route;
    if (startingRoute) {
        holder = { route, age: 0, blocked: 0, reversing: 0, turnSide: 0 };
        roadGuides.set(c, holder);
    }
    holder.age += dt;
    let aim = getSiteRouteGuide(sites, holder, c.x, c.y, ...goal, clearance + metresToWorld(0.72), holder.age,
        metresToWorld(1.35)) ?? goal;
    const reverseRecovery = holder.reversing > 0;
    if (reverseRecovery) {
        holder.reversing -= dt;
        aim = [c.x - Math.sin(yaw) / SANDTABLE_WORLD_W, c.y - Math.cos(yaw) / SANDTABLE_WORLD_H];
    }
    const dx = aim[0] - c.x;
    const dy = aim[1] - c.y;
    const length = roadDistance(c.x, c.y, ...aim);
    const error = length > 1e-5 ? signedAngle(routeHeading(c.x, c.y, ...aim) - yaw) : 0;
    const reversingTurn = !reverseRecovery && length > metresToWorld(10)
        && (holder.turnSide ? Math.abs(error) > 1.35 : Math.abs(error) > 2.25 && Math.abs(speed) < 1.5);
    if (reversingTurn && !holder.turnSide) {
        const yawLeft = yaw - 0.55;
        const yawRight = yaw + 0.55;
        const left = clearSegment(c.x + Math.sin(yawLeft) * 0.45 / SANDTABLE_WORLD_W, c.y + Math.cos(yawLeft) * 0.45 / SANDTABLE_WORLD_H);
        const right = clearSegment(c.x + Math.sin(yawRight) * 0.45 / SANDTABLE_WORLD_W, c.y + Math.cos(yawRight) * 0.45 / SANDTABLE_WORLD_H);
        holder.turnSide = left === right ? Math.sign(error) || 1 : (right ? 1 : -1);
    } else if (!reversingTurn) holder.turnSide = 0;
    // Legacy carts may still request a motor vehicle's pace. Apply the cap
    // before evasive slowdown, and keep lower scenario-specific limits.
    const cruiseSpeed = Math.min(c.speed * roadSpeedScale(c.eraIndex), driving.speedLimit ?? Infinity);
    const cart = c.eraIndex <= 1;
    const operator = Math.max(cart ? c.draftFatigue ?? 0 : 0, (c.driverFatigue ?? 0) * 0.45);
    const remaining = roadDistance(c.x, c.y, ...route[last]) * METRES_PER_WORLD_UNIT;
    const pace = travelPace(cruiseSpeed * 0.45, cruiseSpeed, remaining, operator,
        c.evading || c.purpose === 'repair_recovery' ? 0.85 : 0.65, cart ? 22 : 62);
    const desired = metresToWorld(pace * speedFactor) / Math.max(1e-5, length);
    const approach = index === last && aim === goal && !reverseRecovery;
    const turnLimit = approach ? Math.max(0, (length - ARRIVAL_DISTANCE * 0.77) * METRES_PER_WORLD_UNIT)
        : Math.max(3.2, length * METRES_PER_WORLD_UNIT);
    const wheelbase = getRoadConvoyWheelbase(c);
    // A loading bay can leave the first detour corner behind the vehicle.
    // Probe one turning diameter ahead. In a tight bay allow a short
    // reverse toward that corner without changing later waypoint turns.
    if (startingRoute && speed === 0 && aim !== goal && Math.abs(error) > Math.PI / 2) {
        const diameter = metresToWorld(2 * wheelbase / Math.tan(driving.steerLimit));
        if (!clearSegment(c.x + Math.sin(yaw) * diameter / SANDTABLE_WORLD_W,
            c.y + Math.cos(yaw) * diameter / SANDTABLE_WORLD_H, body.clearance)) holder.backingTo = aim;
    }
    const command = {
        x: c.x, y: c.y, yaw, speed, dt, drive: driving, goalDistance: turnLimit, aimDistance: length * METRES_PER_WORLD_UNIT,
        wheelbase,
        vx: dx * desired + (approach || reverseRecovery ? 0 : evadeX / dt * 0.25),
        vy: dy * desired + (approach || reverseRecovery ? 0 : evadeY / dt * 0.25),
        reverseAllowed: reverseRecovery || ((index === last || aim === holder.backingTo) && length < metresToWorld(10)),
        forceReverse: reversingTurn,
        steeringHint: reversingTurn ? holder.turnSide * 0.48 : 0,
    };
    let motion = integrateGroundDrive(command);
    let clear = roadBodyStepClear(sites, raster, c.x, c.y, yaw, motion, body);
    if (!clear && length > 1e-5) {
        // Choose a tighter arc on the same side, then see whether the other
        // side leaves more clearance. The signed drive speed is preserved.
        for (const hint of [0.25, -0.25]) {
            const turn = Math.sign(error || 1) * hint * (speed < 0 ? -1 : 1);
            const alternative = integrateGroundDrive({ ...command, steeringHint: command.steeringHint + turn });
            if (Math.abs(alternative.speed) > 1e-6 && roadBodyStepClear(sites, raster, c.x, c.y, yaw, alternative, body)) {
                motion = alternative;
                clear = true;
                break;
            }
        }
    }
    if (length > 1e-5 && clear) {
        c.x = motion.x;
        c.y = motion.y;
        c.yaw = motion.yaw;
        [c.vx, c.vy] = groundSpeedToPlane(motion.speed, motion.yaw);
        c.moveSpeedRatio = Math.min(1, Math.abs(motion.speed) / Math.max(0.01, cruiseSpeed));
        if (!reverseRecovery) holder.blocked = 0;
        return 'moving';
    }

    c.vx = c.vy = c.moveSpeedRatio = 0;
    holder.blocked += dt;
    if (holder.blocked < 0.25 || reverseRecovery) return 'moving';
    if (holder.blocked < 2.0) {
        if (holder.reversing <= 0) holder.reversing = 1.35;
        return 'moving';
    }
    const [gx, gy] = route[last];
    const repath = findContinuousLandPath(map, c.x, c.y, gx, gy, { maxExpansions: 8000 });
    if (!repath.ok || !validateRoadWaypointsOnDryLand(map, repath.waypoints)) return 'unreachable';
    c.waypoints = repath.waypoints;
    c.waypointIdx = 1;
    return 'moving';
}

function roadBodyStepClear(sites, raster, x, y, yaw, motion, body) {
    if (!hasClearLineOnRaster(raster, x, y, motion.x, motion.y, 0)) return false;
    const oldX = Math.sin(yaw) / SANDTABLE_WORLD_W;
    const oldY = Math.cos(yaw) / SANDTABLE_WORLD_H;
    const nextX = Math.sin(motion.yaw) / SANDTABLE_WORLD_W;
    const nextY = Math.cos(motion.yaw) / SANDTABLE_WORLD_H;
    return body.centers.every((offset) => !firstSiteAlongRoute(sites,
        x + oldX * offset, y + oldY * offset, motion.x + nextX * offset, motion.y + nextY * offset, body.radius));
}

export function resolveRoadDeparture(state, pool, waypoint, eraIndex, requireDriverAccess = false) {
    const raster = getBaseMapRaster(state.campaignMap);
    // A crew walking to the cab cannot cross a garage's pedestrian footprint.
    const sites = getSiteNavigation(state, !requireDriverAccess);
    const clearance = getRoadConvoyClearance({ mode: 'road', eraIndex });
    const heading = routeHeading(pool.planeX, pool.planeY, ...waypoint);
    for (const distance of [0, 0.42, 0.83, 1.24, 1.65, 2.06]) {
        for (const turn of (distance ? [0, -0.40, 0.40, -0.84, 0.84, -1.34, 1.34, Math.PI] : [0])) {
            const x = pool.planeX + Math.sin(heading + turn) * distance / SANDTABLE_WORLD_W;
            const y = pool.planeY + Math.cos(heading + turn) * distance / SANDTABLE_WORLD_H;
            const yaw = routeHeading(x, y, ...waypoint);
            const preview = Math.min(0.52, roadDistance(x, y, ...waypoint));
            if (!hasClearLineOnRaster(raster, pool.planeX, pool.planeY, x, y, 0)
                || firstSiteAlongRoute(sites, x, y, x, y, clearance)
                || !hasClearLineOnRaster(raster, x, y, x + Math.sin(yaw) * preview / SANDTABLE_WORLD_W,
                    y + Math.cos(yaw) * preview / SANDTABLE_WORLD_H, 0)
                || firstSiteAlongRoute(sites, x, y, x + Math.sin(yaw) * preview / SANDTABLE_WORLD_W,
                    y + Math.cos(yaw) * preview / SANDTABLE_WORLD_H, clearance)) continue;
            return [x, y];
        }
    }
    return [pool.planeX, pool.planeY];
}
