import { getUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import {
    cloneWorldSitesForMutation,
    ensureWorldSites,
    isSitePlacementValidOnTerrain,
    syncDerivedTerritoriesAndSitesFromSovereignty,
    syncSovereigntyFromWorldSites,
} from '../../sovereignty/worldSites.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { FOUND_CITY_MONEY_COST, MIN_CITY_SEPARATION } from './logisticsFacilities.js';
import { clampToPassablePlanePoint, findContinuousLandPath, isPassablePlanePoint } from '../continuousPathfinding.js';
import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { findDockToIslandSeaRoute, launchTroopFerry } from './troopFerry.js';
import {
    getBaseMapRaster,
    getChunkIndexForCell,
    planeToGrid,
    SOVEREIGNTY_MOUNTAIN_SLOT,
    SOVEREIGNTY_NEUTRAL_SLOT,
    SOVEREIGNTY_SEA_SLOT,
} from '../../sovereignty/sovereigntyRaster.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { commitOwnerGridEdits, decodeOwnerGrid, getSlotForFaction } from '../../sovereignty/sovereigntyCodec.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { dispatchSandboxConstructionConvoy } from './supplyConvoyDispatch.js';
import { refreshSandboxRailCorridors } from './railCorridors.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { steerAroundUnitSites } from '../navigation/siteNavigation.js';
import { footVelocityBlend, movementDistanceMetres, planeSpeedAlong, regularGaitSpeed } from '../unitLocomotion.js';

/**
 * 派遣工兵开拓班前往自由荒野坐标建造新主城（自动避山、落成产出 main_city 并画地）。
 */
export function dispatchSandboxPioneerCity(sim, state, factionId, targetX, targetY, { chargeCost = true } = {}) {
    if (!sim || !state?.campaignMap || !factionId) {
        return { ok: false, error: '缺少战场上下文或势力 ID' };
    }
    const probe = querySovereigntyAtPlane(state, targetX, targetY);
    if (!probe.isLand) {
        return { ok: false, error: '目标坐标位于海域或地图外，无法建立主城' };
    }
    if (probe.isMountain) {
        return { ok: false, error: '山脉障碍地形无法建造主城，请选择山谷或平原荒野坐标' };
    }
    if (!isSitePlacementValidOnTerrain(state, targetX, targetY, WORLD_SITE_KINDS.CITY, { allowRelaxedCoast: true })) {
        return { ok: false, error: '该处紧邻水域或山体，无法容纳主城主体，请向内陆平地选址' };
    }
    if (probe.ownerFactionId && probe.ownerFactionId !== factionId) {
        return { ok: false, error: '目标坐标已被其他势力控制，无法直接建主城' };
    }

    const sites = ensureWorldSites(state);
    if (sites?.byId) {
        for (const id in sites.byId) {
            if (!Object.hasOwn(sites.byId, id)) continue;
            const s = sites.byId[id];
            if (s && s.kind === WORLD_SITE_KINDS.CITY) {
                if (Math.hypot(s.planeX - targetX, s.planeY - targetY) < MIN_CITY_SEPARATION) {
                    return { ok: false, error: '距现有主城过近，请选择更开阔的荒野坐标拓城' };
                }
            }
        }
    }

    const faction = state.factions?.[factionId];
    if (chargeCost && faction && (Number(faction.money) || 0) < FOUND_CITY_MONEY_COST) {
        return { ok: false, error: `资金不足，工兵拓建主城需要 $${FOUND_CITY_MONEY_COST}` };
    }

    const anchors = sim._collectFactionCityAnchors(state, factionId);
    if (anchors.length === 0) {
        return { ok: false, error: '缺少出发主城' };
    }

    const [tx, ty] = clampToPassablePlanePoint(state.campaignMap, targetX, targetY, 28, { minMountainDist: 2, minSeaDist: 2 });
    let origin = anchors[0];
    let bestD = Infinity;
    for (let i = 0; i < anchors.length; i += 1) {
        const d = Math.hypot(anchors[i][0] - tx, anchors[i][1] - ty);
        if (d < bestD) {
            bestD = d;
            origin = anchors[i];
        }
    }

    // 优先征用距离目标最近的闲置工兵并从其真实坐标规划避山路径；若无可达闲置工兵则从出发主城新派 1 名体素工兵
    const fIdx = sim.registerFaction(factionId);
    let pioneerIdx = -1;
    let bestPioneerDist = Infinity;
    let pathRes = null;
    let ferryPlan = null;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (
            sim.alive[i]
            && sim.factionIdx[i] === fIdx
            && sim.role[i] === BATTLEFIELD_ROLES.PIONEER
            && !(sim.embarkedFerryId && sim.embarkedFerryId[i] >= 0)
            && !sim.pioneerMissions.some((m) => m.unitIdx === i)
        ) {
            const pd = Math.hypot(sim.x[i] - tx, sim.y[i] - ty);
            if (pd < bestPioneerDist) {
                bestPioneerDist = pd;
                pioneerIdx = i;
            }
        }
    }
    if (pioneerIdx >= 0) {
        const fromPio = findContinuousLandPath(state.campaignMap, sim.x[pioneerIdx], sim.y[pioneerIdx], tx, ty);
        if (fromPio.ok && fromPio.waypoints.length >= 2) {
            pathRes = fromPio;
        } else {
            pioneerIdx = -1;
        }
    }
    if (!pathRes) {
        pathRes = findContinuousLandPath(state.campaignMap, origin[0], origin[1], tx, ty);
        if (!pathRes.ok || pathRes.waypoints.length < 2) {
            // 跨海拓城：若出发岛屿已修建并完工码头，自动规划「工兵赴码头 -> 乘轮渡渡海 -> 登岸行军拓建主城」！
            const seaRoute = findDockToIslandSeaRoute(state, factionId, origin[0], origin[1], tx, ty);
            if (!seaRoute.ok) {
                const raster = getBaseMapRaster(state.campaignMap);
                return {
                    ok: false,
                    error: raster?.hasSea
                        ? (seaRoute.error || '目标位于跨海岛屿，请先在己方海岸修建并完工码头/渡口后再派工兵渡海拓城！')
                        : '工兵无法陆路避山抵达该荒野坐标',
                };
            }
            // 跨海拓城需保有或正在建造至少 1 艘渡船（不能无船空手渡海！）
            const seaAvail = getFactionVehicleAvailability(sim, factionId, 'sea');
            if (seaAvail.total <= 0 && seaAvail.building <= 0) {
                return {
                    ok: false,
                    reason: seaAvail.destroyed > 0 ? 'all_vehicles_destroyed' : 'no_vehicles_built',
                    error: seaAvail.destroyed > 0
                        ? '全部渡船已被敌方击毁（保有 0 艘），请先在「车船机队」于码头重新建造渡船后再派工兵渡海拓城！'
                        : '码头已完工，但尚未建造轮渡船只（保有 0 艘），请先在「车船机队」于码头建造渡船后再渡海拓城！',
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
                phase: 'marching_to_dock',
                ferryConvoyId: -1,
            };
        }
    }

    // Reusing an existing pioneer is a mission, not recruitment. Gate only a
    // newly minted pioneer, before charging for the settlement order.
    if (pioneerIdx < 0) {
        const license = getUnitProductionResearch(faction, 'pioneer');
        if (!license.ok) return license;
        pioneerIdx = sim.spawnUnit({
            factionId,
            role: BATTLEFIELD_ROLES.PIONEER,
            x: origin[0],
            y: origin[1],
            homeX: tx,
            homeY: ty,
            orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
            campaignMap: state.campaignMap,
        });
    }
    if (pioneerIdx < 0) {
        return { ok: false, error: '当前战场活体单位已达上限，无法新派工兵' };
    }

    if (chargeCost && faction) {
        faction.money = Math.max(0, Math.round((Number(faction.money) || 0) - FOUND_CITY_MONEY_COST));
    }

    const mission = {
        id: sim.nextPioneerMissionId,
        factionId,
        factionIdx: fIdx,
        unitIdx: pioneerIdx,
        originX: origin[0],
        originY: origin[1],
        targetX: tx,
        targetY: ty,
        waypoints: pathRes.waypoints,
        waypointIdx: 1,
        status: ferryPlan ? 'marching_to_dock' : 'marching', // 'marching_to_dock' | 'ferry_sailing' | 'marching' | 'building'
        ferryPlan,
        buildElapsedSec: 0,
        buildDurationSec: 24,
        stallSec: 0,
        lastProgX: sim.x[pioneerIdx],
        lastProgY: sim.y[pioneerIdx],
        createdAtSec: sim.simTimeSec,
    };
    sim.nextPioneerMissionId += 1;
    sim.pioneerMissions.push(mission);
    sim.summaryRevision += 1;

    return { ok: true, mission, viaFerry: Boolean(ferryPlan), detouredMountain: Boolean(pathRes.detouredMountain) };
}

function stampFoundedMainCityTerritory(state, factionId, px, py) {
    const field = state?.sovereigntyField;
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!field?.chunks || !raster) return;
    const ownSlot = getSlotForFaction(field, factionId);
    if (!ownSlot) return;
    const baseGrid = decodeOwnerGrid(field);
    if (!baseGrid) return;

    const W = field.width;
    const H = field.height;
    const [cx, cy] = planeToGrid(px, py, W, H);
    const rad = 10;
    const workingGrid = new Uint8Array(baseGrid);
    const dirtyChunks = new Set();

    for (let dy = -rad - 2; dy <= rad + 2; dy += 1) {
        const gy = cy + dy;
        if (gy < 0 || gy >= H) continue;
        const row = gy * W;
        for (let dx = -rad - 2; dx <= rad + 2; dx += 1) {
            const gx = cx + dx;
            if (gx < 0 || gx >= W) continue;
            const idx = row + gx;
            if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) continue;
            const cur = workingGrid[idx];
            if (cur !== SOVEREIGNTY_NEUTRAL_SLOT || cur === SOVEREIGNTY_SEA_SLOT || cur === SOVEREIGNTY_MOUNTAIN_SLOT) continue;
            const effR = rad * (0.84 + (raster.organicNoise?.[idx] ?? 0.5) * 0.32);
            if (Math.hypot(dx, dy) <= effR) {
                workingGrid[idx] = ownSlot;
                dirtyChunks.add(getChunkIndexForCell(gx, gy));
            }
        }
    }
    if (dirtyChunks.size > 0) {
        commitOwnerGridEdits(state, workingGrid, dirtyChunks);
    }
}

function finalizePioneerMainCity(sim, state, mission) {
    const probe = querySovereigntyAtPlane(state, mission.targetX, mission.targetY);
    if (!probe.isPassable || !isSitePlacementValidOnTerrain(state, mission.targetX, mission.targetY,
        WORLD_SITE_KINDS.CITY, { allowRelaxedCoast: true })) return null;
    let sites = ensureWorldSites(state);
    if (!sites?.byId) return null;
    if (Object.isFrozen(sites) || Object.isFrozen(sites.byId)) {
        if (Object.isFrozen(state)) return null;
        sites = cloneWorldSitesForMutation(sites);
        state.worldSites = sites;
    }
    const seq = sites.nextSiteSeq ?? 1;
    sites.nextSiteSeq = seq + 1;
    const cityId = `site:main_city:${String(seq).padStart(4, '0')}`;
    const regionName = state.territories?.[probe.regionId]?.name || '新拓边疆';
    const cityRecord = {
        id: cityId,
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        name: `${regionName}·主城`,
        enName: `${state.territories?.[probe.regionId]?.enName || 'Frontier'} Main City`,
        planeX: Number(mission.targetX.toFixed(5)),
        planeY: Number(mission.targetY.toFixed(5)),
        regionId: probe.regionId,
        ownerFactionId: mission.factionId,
        level: 1,
        isCapital: false,
        population: 180000,
        moneyYield: 42,
        status: 'operational',
        wasOperational: true,
        buildProgress: 1,
        materialsDelivered: 0,
        materialsRequired: 0,
        hp: 600,
        maxHp: 600,
        builtAtMs: state.simulationTimeMs ?? 0,
    };
    sites.byId[cityId] = cityRecord;
    sites.revision = (sites.revision ?? 0) + 1;

    if (state.pixelSandboxEnabled) {
        syncSovereigntyFromWorldSites(state);
        syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
    } else {
        stampFoundedMainCityTerritory(state, mission.factionId, mission.targetX, mission.targetY);
    }

    // 落成后安置随开拓队迁来的工人和居民。
    const fEra = getFactionEraIndex(state.factions?.[mission.factionId], 3);
    const starter = [
        BATTLEFIELD_ROLES.WORKER,
        BATTLEFIELD_ROLES.WORKER,
        BATTLEFIELD_ROLES.CIVILIAN,
        BATTLEFIELD_ROLES.CIVILIAN,
    ];
    for (let k = 0; k < starter.length; k += 1) {
        const ang = (k / starter.length) * Math.PI * 2;
        sim.spawnUnit({
            factionId: mission.factionId,
            role: starter[k],
            x: mission.targetX + Math.cos(ang) * 0.012,
            y: mission.targetY + Math.sin(ang) * 0.012,
            homeX: mission.targetX,
            homeY: mission.targetY,
            orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
            campaignMap: state.campaignMap,
            eraIndex: fEra,
        });
    }
    dispatchSandboxConstructionConvoy(sim, state, mission.factionId, {
        originX: mission.originX,
        originY: mission.originY,
        targetSiteId: cityId,
        targetX: mission.targetX,
        targetY: mission.targetY,
        mode: 'auto',
        cargoScale: 1.3,
    });
    refreshSandboxRailCorridors(sim, state);
    sim.projectiles?.spawnImpact({
        kind: IMPACT_KINDS.RESUPPLY,
        factionIdx: mission.factionIdx,
        x: mission.targetX,
        y: mission.targetY,
        z: 0.005,
        duration: 1.4,
        radius: 0.024,
    });
    sim.summaryRevision += 1;
    return cityRecord;
}

export function normalizeAngleDiff(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

/**
 * 在可变 Redux state 周期内提交所有由 60 FPS 渲染帧排队等待落成的工兵主城（O(M) 顺序消费，零 shift）。
 */
export function flushCompletedPioneerMissions(sim, state) {
    const queue = sim?.pendingPioneerCompletions;
    if (!sim || !state || !Array.isArray(queue) || queue.length === 0) {
        return 0;
    }
    const len = queue.length;
    let committed = 0;
    for (let k = 0; k < len; k += 1) {
        const m = queue[k];
        if (!m) continue;
        if (finalizePioneerMainCity(sim, state, m)) committed += 1;
    }
    if (queue.length === len) {
        queue.length = 0;
    } else {
        queue.splice(0, len);
    }
    return committed;
}

export function stepPioneerMissions(sim, dt, state, deferStateWrites) {
    // 2. 推进工兵开拓建主城任务（含跨海码头登船轮渡 -> 登岸行军 -> 建城闭环！）
    for (let i = sim.pioneerMissions.length - 1; i >= 0; i -= 1) {
        const m = sim.pioneerMissions[i];
        const uIdx = m.unitIdx;
        if (uIdx < 0 || !sim.alive[uIdx]) {
            sim.pioneerMissions.splice(i, 1);
            continue;
        }
        if (m.status === 'ferry_sailing') {
            // 工兵已登船渡海中，位置由对应轮渡船实时同步；若渡船意外消失则立即安全释放回岸边防卡死
            const ferryId = m.ferryPlan?.ferryConvoyId ?? -1;
            const activeFerry = ferryId >= 0 ? sim.convoys.find((cv) => cv.id === ferryId) : null;
            if (!activeFerry) {
                if (m.ferryPlan?.phase === 'boarding') {
                    m.status = 'marching_to_dock';
                    m.ferryPlan.phase = 'march_to_dock';
                    m.ferryPlan.ferryConvoyId = -1;
                    continue;
                }
                if (sim.embarkedFerryId) sim.embarkedFerryId[uIdx] = -1;
                const safeShore = m.ferryPlan?.landingShorePt || [m.targetX, m.targetY];
                sim.x[uIdx] = safeShore[0];
                sim.y[uIdx] = safeShore[1];
                m.waypoints = m.ferryPlan?.landLegAfterLanding || [[safeShore[0], safeShore[1]], [m.targetX, m.targetY]];
                m.waypointIdx = Math.min(1, m.waypoints.length - 1);
                m.status = 'marching';
            }
            continue;
        }
        if (m.status === 'marching' || m.status === 'marching_to_dock') {
            const wp = m.waypoints[Math.min(m.waypointIdx, m.waypoints.length - 1)];
            const dx = wp[0] - sim.x[uIdx];
            const dy = wp[1] - sim.y[uIdx];
            const d = Math.hypot(dx, dy);
            const isLastPioWp = m.waypointIdx + 1 >= m.waypoints.length;
            const isDockFinalWp = m.status === 'marching_to_dock' && isLastPioWp;
            const pioBrake = (isLastPioWp && d < 0.016) ? (0.35 + 0.65 * Math.sqrt(Math.max(0, d / 0.016))) : 1.0;
            const end = m.waypoints.at(-1);
            const remaining = movementDistanceMetres(end[0] - sim.x[uIdx], end[1] - sim.y[uIdx]);
            const pace = regularGaitSpeed(sim, uIdx, {}, UNIT_ORDER_MODES.CORPS_MARCH, false, remaining);
            const speed = planeSpeedAlong(dx, dy, pace) * pioBrake;
            const stepDist = speed * dt;
            // 码头自身具备实心建筑碰撞半径（~0.013），工兵走到码头入口外沿（0.018）即安全登船，不强行挤进建筑墙体！
            const reachDist = isDockFinalWp
                ? 0.018
                : (isLastPioWp ? (stepDist + 0.0018) : Math.max(stepDist * 1.15, 0.0028));
            if (d <= reachDist) {
                const remainToMove = isDockFinalWp ? Math.max(0, d - 0.012) : d;
                if (remainToMove > 1e-5 && d > 1e-5) {
                    const adv = Math.min(stepDist, remainToMove);
                    const nxStep = sim.x[uIdx] + (dx / d) * adv;
                    const nyStep = sim.y[uIdx] + (dy / d) * adv;
                    if (isPassablePlanePoint(state.campaignMap, nxStep, nyStep)) {
                        sim.x[uIdx] = nxStep;
                        sim.y[uIdx] = nyStep;
                    }
                }
                m.stallSec = 0;
                m.lastProgX = sim.x[uIdx];
                m.lastProgY = sim.y[uIdx];
                if (m.waypointIdx + 1 < m.waypoints.length) {
                    m.waypointIdx += 1;
                } else if (m.status === 'marching_to_dock' && m.ferryPlan) {
                    // 工兵已抵达出发码头：检核码头仍存活可用并登船起航渡海！
                    const originDock = state?.worldSites?.byId?.[m.ferryPlan.originDockSiteId] || null;
                    const dockValid = Boolean(
                        originDock
                        && originDock.ownerFactionId === m.factionId
                        && originDock.status !== 'constructing'
                        && originDock.status !== 'ruined',
                    );
                    if (!dockValid) {
                        sim.pioneerMissions.splice(i, 1);
                        continue;
                    }
                    const destDock = m.ferryPlan.destDockSiteId ? (state?.worldSites?.byId?.[m.ferryPlan.destDockSiteId] || null) : null;
                    const launchRes = launchTroopFerry(sim, state, {
                        factionId: m.factionId,
                        originDock,
                        destDock,
                        seaWaypoints: m.ferryPlan.seaWaypoints,
                        landingShorePt: m.ferryPlan.landingShorePt,
                        landingTargetX: m.targetX,
                        landingTargetY: m.targetY,
                        landLegAfterLanding: m.ferryPlan.landLegAfterLanding,
                        unitIndices: [uIdx],
                        pioneerMissionId: m.id,
                        purpose: 'ferry_pioneer',
                    });
                    if (launchRes.ok) {
                        m.ferryPlan.phase = 'boarding';
                        m.ferryPlan.ferryConvoyId = launchRes.ferry.id;
                        m.status = 'ferry_sailing';
                    } else if (launchRes.reason === 'all_vehicles_busy' || launchRes.reason === 'vehicles_building') {
                        // 渡船正在航行或船坞建造中：工兵在码头耐心候船，待渡船靠港或完工后立刻登船！
                        m.stallSec = 0;
                        sim.vx[uIdx] = 0;
                        sim.vy[uIdx] = 0;
                    } else {
                        sim.pioneerMissions.splice(i, 1);
                    }
                } else {
                    m.status = 'building';
                    m.buildElapsedSec = 0;
                    sim.taskState[uIdx] = SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
                    sim.vx[uIdx] = 0;
                    sim.vy[uIdx] = 0;
                }
            } else {
                const curX = sim.x[uIdx];
                const curY = sim.y[uIdx];
                // Terrain routing alone does not see a newly erected solid
                // building. Follow the same local clearance guide as walkers.
                const guide = steerAroundUnitSites(sim, uIdx, curX, curY, wp[0], wp[1]) ?? wp;
                const gx = guide[0] - curX, gy = guide[1] - curY;
                const length = Math.max(1e-9, Math.hypot(gx, gy));
                const paceNow = Math.min(planeSpeedAlong(gx, gy, pace) * pioBrake, length / dt);
                const ax = gx / length * paceNow - sim.vx[uIdx];
                const ay = gy / length * paceNow - sim.vy[uIdx];
                const blend = footVelocityBlend(sim, uIdx, ax, ay, dt, 1);
                const vx = sim.vx[uIdx] + ax * blend;
                const vy = sim.vy[uIdx] + ay * blend;
                const nx = curX + vx * dt;
                const ny = curY + vy * dt;
                if (isPassablePlanePoint(state.campaignMap, nx, ny)) {
                    sim.x[uIdx] = nx;
                    sim.y[uIdx] = ny;
                } else if (isPassablePlanePoint(state.campaignMap, nx, curY)) {
                    sim.x[uIdx] = nx;
                } else if (isPassablePlanePoint(state.campaignMap, curX, ny)) {
                    sim.y[uIdx] = ny;
                } else {
                    const dvx = vx * dt;
                    const dvy = vy * dt;
                    const sx1 = curX + (dvx - dvy) * 0.707;
                    const sy1 = curY + (dvx + dvy) * 0.707;
                    const sx2 = curX + (dvx + dvy) * 0.707;
                    const sy2 = curY + (-dvx + dvy) * 0.707;
                    if (isPassablePlanePoint(state.campaignMap, sx1, sy1)) {
                        sim.x[uIdx] = sx1;
                        sim.y[uIdx] = sy1;
                    } else if (isPassablePlanePoint(state.campaignMap, sx2, sy2)) {
                        sim.x[uIdx] = sx2;
                        sim.y[uIdx] = sy2;
                    }
                }
                const movedProg = Math.hypot(sim.x[uIdx] - (m.lastProgX ?? curX), sim.y[uIdx] - (m.lastProgY ?? curY));
                if (movedProg >= 0.00020) {
                    m.stallSec = 0;
                    m.lastProgX = sim.x[uIdx];
                    m.lastProgY = sim.y[uIdx];
                } else {
                    m.stallSec = (m.stallSec || 0) + dt;
                    if (m.stallSec >= 1.4) {
                        m.stallSec = 0;
                        m.lastProgX = sim.x[uIdx];
                        m.lastProgY = sim.y[uIdx];
                        const endpoint = m.status === 'marching_to_dock' ? m.waypoints.at(-1) : [m.targetX, m.targetY];
                        const repath = findContinuousLandPath(state.campaignMap, sim.x[uIdx], sim.y[uIdx], ...endpoint);
                        if (repath.ok && repath.waypoints.length >= 2) {
                            m.waypoints = repath.waypoints;
                            m.waypointIdx = 1;
                        }
                    }
                }
                sim.vx[uIdx] = (sim.x[uIdx] - curX) / dt;
                sim.vy[uIdx] = (sim.y[uIdx] - curY) / dt;
                const targetYaw = Math.atan2(gx * W, gy * H);
                sim.yaw[uIdx] = normalizeAngleDiff(sim.yaw[uIdx] + normalizeAngleDiff(targetYaw - sim.yaw[uIdx]) * Math.min(1, dt * 9.0));
                sim.stridePhase[uIdx] += dt * 7.8;
            }
        } else {
            sim.vx[uIdx] = 0;
            sim.vy[uIdx] = 0;
            m.buildElapsedSec += dt;
            sim.taskTimer[uIdx] = 0.85 - m.buildElapsedSec % 0.85;
            if (m.buildElapsedSec >= m.buildDurationSec) {
                if (deferStateWrites) {
                    sim.pendingPioneerCompletions.push(m);
                } else {
                    finalizePioneerMainCity(sim, state, m);
                }
                sim.homeX[uIdx] = m.targetX;
                sim.homeY[uIdx] = m.targetY;
                sim.taskState[uIdx] = SOCIETY_TASK_STATES.IDLE;
                sim.pioneerMissions.splice(i, 1);
            }
        }
    }
}

