import { getSiteSolidWorldRadius, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { metresToWorld } from '../../physicalScale.js';
import { workDistanceMetres, workRouteMetres } from '../logistics/workSupplyArea.js';
import { requiresWorkMaterials, unassignedConstructionBatches } from '../logistics/constructionCommitments.js';
import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { civicConstructionPaused } from '../../civicPrerequisites.js';
import { recentlyUnreachableWorksite } from './civicDecisions.js';
import { workerHaulEstimate } from './workerMaterialRoutes.js';
import { SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { civicProjectPaused, civicWorkDirective, compareCivicGoals } from '../autonomy/civicWorkPolicy.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { getSiteWorkCargo } from '../logistics/constructionCommitments.js';

export const FARM_WORK_REACH_WORLD = metresToWorld(0.20);

// 预分配只读建筑偏好数组与零 GC 复用缓存（彻底消除 20 Hz 每人每步数组与 Map 分配）
const KINDS_WAREHOUSE = Object.freeze([WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, WORLD_SITE_KINDS.SUPPLY_DEPOT, WORLD_SITE_KINDS.CITY]);

export const KINDS_SHELTER = Object.freeze([WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.FORTIFICATION, WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]);

export const KINDS_PIONEER_TRAIN = Object.freeze([WORLD_SITE_KINDS.BARRACKS, WORLD_SITE_KINDS.MILITARY_FACTORY, WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, WORLD_SITE_KINDS.CITY]);

export const KINDS_MILITIA_FALLBACK = Object.freeze([WORLD_SITE_KINDS.BARRACKS, WORLD_SITE_KINDS.CITY]);

export const KINDS_MILITIA_CAMP = Object.freeze([WORLD_SITE_KINDS.BARRACKS, WORLD_SITE_KINDS.AMMO_DEPOT, WORLD_SITE_KINDS.MILITARY_FACTORY, WORLD_SITE_KINDS.CITY]);

export const KINDS_BIRTH_FALLBACK = Object.freeze([WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.FARMSTEAD, WORLD_SITE_KINDS.GRANARY]);

export const EMPTY_ARRAY = Object.freeze([]);

export function siteNeedsWorkForFaction(s, fid, sim) {
    if (!s || (sim && civicProjectPaused(sim, s)) || civicConstructionPaused(sim?._lastStateRef, s) || s.kind === WORLD_SITE_KINDS.FARMLAND) return false;
    if (s.isRailCorridor) {
        return Boolean(s.corridor && s.corridor.status === 'constructing' && s.corridor.factionId === fid);
    }
    if (s.status === 'ruined') return true;
    if (s.ownerFactionId !== fid) return false;
    if (s.decommission) return !s.decommission.draining && s.decommission.workDone < s.decommission.workRequired;
    const maxHp = Number(s.maxHp) || 260;
    const curHp = Number.isFinite(s.hp) ? s.hp : maxHp;
    return s.status === 'constructing' || curHp < maxHp - 2;
}

function closerCrewAvailable(sim, workers, site, distance, places, haulJob, frame, unit) {
    if (!workers || workers.length < places) return false;
    for (const i of workers) {
        if (sim.taskState[i] !== TASK.IDLE && sim.taskState[i] !== TASK.SOCIAL_GATHER) continue;
        const other = haulJob ? workerHaulEstimate(frame, unit, haulJob, i)?.metres ?? Infinity
            : workDistanceMetres(site, sim.x[i], sim.y[i]);
        if (other + 1 < distance && --places <= 0) return true;
    }
    return false;
}

export function constructionCrewNeeds(sim, site, factionId) {
    const open = unassignedConstructionBatches(sim, site, factionId);
    let carried = 0, waiting = 0, loaded = 0;
    for (const order of sim.workMaterialOrdersByUnit.values()) {
        if (order.targetSiteId !== site.id || order.factionId !== factionId) continue;
        if (order.stage === 'waiting') waiting++;
        if (order.stage === 'reserving' || order.stage === 'reserved') carried++;
        if (order.stage === 'loaded' || order.stage === 'committing') loaded++;
    }
    const inbound = site.materialsRequired - (site.materialsDelivered ?? 0) > open + carried + loaded;
    return { haulers: carried + waiting + loaded, pickups: Math.max(0, open - waiting), inbound, loaded };
}

export function pickBestWorkJobForWorker(ownJobs, jobAssignCount, ux, uy, sim, freeWorkers, frame, unit, options = null) {
    let pickedJob = null;
    let bestJobScore = Infinity, bestGoal = null;
    for (let j = 0; j < ownJobs.length; j += 1) {
        const job = ownJobs[j];
        if (job.site.id === options?.excludeId || civicProjectPaused(sim, job.site) || civicConstructionPaused(frame?.state, job.site)
            || (frame && unit && recentlyUnreachableWorksite(sim, frame.state, unit.i, job.site.id))) continue;
        const objective = civicWorkDirective(sim, job.site);
        if (options?.directedOnly && !objective) continue;
        const metres = workDistanceMetres(job.site, ux, uy);
        if (metres > (options?.maxTravelMetres ?? Infinity)) continue;
        const curAssigned = jobAssignCount.get(job.site.id) || 0;
        const baseCap = (job.site.kind === WORLD_SITE_KINDS.CITY || job.mode === 'capture_repair' || job.mode === 'build_rail') ? 4 : 3;
        const crewLimit = metres < 252 ? baseCap + 2 : baseCap;
        let distance = metres;
        let duty = null;
        if (frame && job.mode === 'build' && job.site.materialsRequired > 0 && requiresWorkMaterials(job.site)) {
            const needs = constructionCrewNeeds(sim, job.site, unit.fid);
            const plannedHaul = options?.dispatchClaims?.get(job.site.id)?.haul ?? 0;
            const working = Math.max(0, curAssigned - needs.haulers - plannedHaul);
            const labor = canWorkOnConstruction(job.site);
            if (options?.requireReady && !labor && needs.pickups <= plannedHaul) continue;
            const builders = (labor ? 2 : needs.inbound ? 1 : 0) - working;
            // A loaded courier has already freed the counter for the next
            // batch. Keep at most one additional wave of workers on the road.
            const places = crewLimit - curAssigned + Math.min(crewLimit, needs.loaded);
            if (places <= 0) continue;
            if (builders > 0 && (!options?.requireReady || labor)
                && !closerCrewAvailable(sim, freeWorkers, job.site, metres, Math.min(places, builders))) {
                duty = labor ? 'build' : 'standby';
            } else {
                if (needs.pickups <= plannedHaul) continue;
                const route = workerHaulEstimate(frame, unit, job, unit.i);
                if ((options?.requireReady || job.site.id === options?.preferId) && !route) continue;
                const slots = Math.min(needs.pickups - plannedHaul, places);
                if (closerCrewAvailable(sim, freeWorkers, job.site, route?.metres ?? Infinity, slots, job, frame, unit)) continue;
                // Even an empty town needs a waiting order for its supply request.
                if (!route && closerCrewAvailable(sim, freeWorkers, job.site, metres, slots)) continue;
                distance = route?.metres ?? metres;
                duty = 'haul';
            }
        } else if (curAssigned >= crewLimit) continue;
        else if (job.mode === 'build') {
            const remaining = job.site.materialsRequired - (job.site.materialsDelivered ?? 0);
            const limit = job.site.materialsRequired > 0 ? Math.min(crewLimit, remaining > 0 ? Math.ceil(remaining) : 2) : crewLimit;
            if (curAssigned >= limit || closerCrewAvailable(sim, freeWorkers, job.site, metres, limit - curAssigned)) continue;
        }
        if (options?.requireReady && frame && job.mode !== 'build' && job.mode !== 'build_rail' && job.mode !== 'demolish'
            && !canSpendSettlementCargo(getSettlementCargoEndpoint(frame.state, job.site.regionId), getSiteWorkCargo(job.site))) continue;
        if (options?.requireReachable && frame && duty !== 'haul') {
            distance = workRouteMetres(frame.state.campaignMap, job.site, ux, uy);
            if (!Number.isFinite(distance)) continue;
        }
        if (distance > (options?.maxTravelMetres ?? Infinity)) continue;
        const urgentDmg = job.mode === 'repair' && (Number(job.site.hp) || 0) < (Number(job.site.maxHp) || 260) * 0.5 ? 0.12 : 0;
        const resumeBoost = job.site.id === options?.preferId && duty !== 'standby' ? 0.28 : 0;
        const travelFactor = 1 + (sim.fatigue?.[unit?.i] ?? 0) * 0.28;
        const score = distance * travelFactor / 2800 * 1.65 - job.priority * 0.14 - urgentDmg
            + curAssigned * 0.035 - resumeBoost;
        const goalRank = compareCivicGoals(objective, bestGoal);
        if (!pickedJob || goalRank < 0 || (goalRank === 0 && (score < bestJobScore
            || (score === bestJobScore && job.site.id < pickedJob.site.id)))) {
            bestJobScore = score;
            bestGoal = objective;
            pickedJob = frame ? { ...job, duty, objective, score, travelMetres: distance } : job;
        }
    }
    return pickedJob;
}

export function getPerimeterWorkPoint(site, footprint, ux, uy, unitIndex, unitWorldRad, extraPad, raster = null) {
    if (!site) return [0.5, 0.5];
    const slotFrac = (Math.abs(unitIndex) * 0.6180339887) % 1;
    const slotAngle = slotFrac * Math.PI * 2;
    const isGoodWorkSpot = (px, py, requireClearMargin) => {
        if (!raster?.regionGrid) return true;
        const W = raster.width;
        const H = raster.height;
        const gx = Math.min(W - 1, Math.max(0, (px * W) | 0));
        const gy = Math.min(H - 1, Math.max(0, (py * H) | 0));
        const idx = gy * W + gx;
        if (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx]) return false;
        if (requireClearMargin && raster.mountainDist && raster.mountainDist[idx] < 2) return false;
        return true;
    };
    const evalAngle = (ang) => {
        if (footprint) {
            const [x, y] = getSiteFootprintWorkPoint(footprint, ang, unitWorldRad + extraPad);
            return [Math.max(0.01, Math.min(0.99, x)), Math.max(0.01, Math.min(0.99, y))];
        }
        const solidR = getSiteSolidWorldRadius(site.kind, site);
        const ringR = Math.max(0.16, solidR + unitWorldRad + extraPad);
        return [
            Math.max(0.01, Math.min(0.99, site.planeX + (Math.cos(ang) * ringR) / SANDTABLE_WORLD_W)),
            Math.max(0.01, Math.min(0.99, site.planeY + (Math.sin(ang) * ringR) / SANDTABLE_WORLD_H)),
        ];
    };

    let baseAngle = slotAngle;
    if (footprint) {
        const dx = (ux - footprint.x) * SANDTABLE_WORLD_W;
        const dz = (uy - footprint.y) * SANDTABLE_WORLD_H;
        // 沿来向两侧 ±1.30 rad（约 150° 宽弧）黄金比例分散落位，避免大批平民/工人挤向粮仓同一点卡死
        const spreadOffset = (slotFrac - 0.5) * 2.6;
        baseAngle = dx * dx + dz * dz > 1e-8 ? Math.atan2(dz, dx) + spreadOffset : slotAngle;
    }

    const primary = evalAngle(baseAngle);
    if (!raster || isGoodWorkSpot(primary[0], primary[1], true)) {
        return primary;
    }
    // 临山建筑的靠山一侧不可通行：环绕建筑周边 8 个方位自动优选背离山崖的开阔作业点！
    let fallbackPassable = isGoodWorkSpot(primary[0], primary[1], false) ? primary : null;
    for (let k = 1; k <= 8; k += 1) {
        const altAng = baseAngle + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
        const cand = evalAngle(altAng);
        if (isGoodWorkSpot(cand[0], cand[1], true)) return cand;
        if (!fallbackPassable && isGoodWorkSpot(cand[0], cand[1], false)) fallbackPassable = cand;
    }
    return fallbackPassable || primary;
}

export function ensureFactionStats(sim, fid) {
    if (!sim.societyStats[fid]) {
        sim.societyStats[fid] = {
            gdpGenerated: 0,
            harvestsDelivered: 0,
            workerDeliveries: 0,
            sitesBuilt: 0,
            sitesRepaired: 0,
            ruinsCaptured: 0,
            farmlandsReclaimed: 0,
            civiliansBorn: 0,
            workersTrained: 0,
            pioneersTrained: 0,
            militiaEnlisted: 0,
            regularsPromoted: 0,
        };
    }
    return sim.societyStats[fid];
}

/**
 * 计算平滑铁路折线的总长度，并按进度 [0..1] 采样当前铺轨最前沿（轨头坐标与朝向）。
 */
export function samplePolylineAtProgress(waypoints, progress = 1) {
    if (!Array.isArray(waypoints) || waypoints.length < 2) {
        const p0 = waypoints?.[0] || [0.5, 0.5];
        return { x: p0[0], y: p0[1], yaw: 0, totalLen: 0 };
    }
    let totalLen = 0;
    for (let i = 0; i < waypoints.length - 1; i += 1) {
        totalLen += Math.hypot(waypoints[i + 1][0] - waypoints[i][0], waypoints[i + 1][1] - waypoints[i][1]);
    }
    if (totalLen < 1e-6) {
        return { x: waypoints[0][0], y: waypoints[0][1], yaw: 0, totalLen: 0 };
    }
    const targetDist = Math.max(0, Math.min(1, Number(progress) || 0)) * totalLen;
    let walked = 0;
    for (let i = 0; i < waypoints.length - 1; i += 1) {
        const a = waypoints[i];
        const b = waypoints[i + 1];
        const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (seg < 1e-6) continue;
        if (walked + seg >= targetDist || i === waypoints.length - 2) {
            const t = Math.max(0, Math.min(1, (targetDist - walked) / seg));
            return {
                x: a[0] + (b[0] - a[0]) * t,
                y: a[1] + (b[1] - a[1]) * t,
                yaw: Math.atan2(b[0] - a[0], b[1] - a[1]),
                totalLen,
            };
        }
        walked += seg;
    }
    const last = waypoints[waypoints.length - 1];
    const prev = waypoints[waypoints.length - 2];
    return {
        x: last[0],
        y: last[1],
        yaw: Math.atan2(last[0] - prev[0], last[1] - prev[1]),
        totalLen,
    };
}

/**
 * 推进指定铁路走廊的工人实地铺轨进度（工人从仓库搬料至轨头逐段锤击施工，绝非瞬间生成！）。
 */
export function advanceRailCorridorConstruction(sim, corridor, power = 1.0, workerFactionId = null) {
    if (!sim || !corridor || corridor.status === 'operational') {
        return { ok: false, completed: false };
    }
    const req = Math.max(1, Number(corridor.materialsRequired) || 6);
    corridor.materialsDelivered = Math.min(req, (Number(corridor.materialsDelivered) || 0) + Math.max(0.25, Number(power) || 1.0));
    corridor.builtProgress = Math.max(0, Math.min(1, corridor.materialsDelivered / req));
    const head = samplePolylineAtProgress(corridor.waypoints, corridor.builtProgress);
    corridor.headX = head.x;
    corridor.headY = head.y;
    corridor.headYaw = head.yaw;
    sim.railCorridorVersion = (sim.railCorridorVersion || 0) + 1;
    sim.summaryRevision += 1;

    if (corridor.builtProgress >= 0.999) {
        corridor.builtProgress = 1;
        corridor.status = 'operational';
        corridor.completedAtSec = sim.simTimeSec;
        const fid = workerFactionId || corridor.factionId;
        if (fid) {
            const st = ensureFactionStats(sim, fid);
            st.sitesBuilt = (Number(st.sitesBuilt) || 0) + 1;
        }
        const fIdx = sim.factionIdxById?.get(corridor.factionId) ?? 0;
        sim.projectiles?.spawnImpact({
            kind: IMPACT_KINDS.RESUPPLY,
            factionIdx: fIdx,
            x: head.x,
            y: head.y,
            z: 0.006,
            duration: 0.85,
            radius: 0.009,
        });
        return { ok: true, completed: true };
    }
    return { ok: true, completed: false };
}

export function findNearestSite(sites, x, y, preferredKinds) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < sites.length; i += 1) {
        const s = sites[i];
        const kindIdx = preferredKinds.indexOf(s.kind);
        if (kindIdx < 0) continue;
        // 优先等级靠前的建筑类型，同级按欧氏距离择近
        const dist = Math.hypot(s.planeX - x, s.planeY - y);
        const score = kindIdx * 0.08 + dist;
        if (score < bestScore) {
            bestScore = score;
            best = s;
        }
    }
    return best;
}

export function findBestWarehouseForJob(sites, workerX, workerY, siteX, siteY) {
    const preferredKinds = KINDS_WAREHOUSE;
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < sites.length; i += 1) {
        const s = sites[i];
        const kindIdx = preferredKinds.indexOf(s.kind);
        if (kindIdx < 0) continue;
        const dWorker = Math.hypot(s.planeX - workerX, s.planeY - workerY);
        const dSite = Math.hypot(s.planeX - siteX, s.planeY - siteY);
        // 优先距离工地近的同侧主城/仓库，避免工人无谓跨越远距山脉去取料
        const score = kindIdx * 0.045 + dWorker * 0.65 + dSite * 1.15;
        if (score < bestScore) {
            bestScore = score;
            best = s;
        }
    }
    return best;
}

export function hasClearStraightLine(isCellPassable, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const d2 = dx * dx + dy * dy;
    if (d2 <= 0.000144) return true; // 0.012^2
    if (!isCellPassable(ax + dx * 0.5, ay + dy * 0.5)) return false;
    const dist = Math.sqrt(d2);
    const steps = Math.min(20, Math.max(4, Math.ceil(dist * 90)));
    for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        if (!isCellPassable(ax + dx * t, ay + dy * t)) {
            return false;
        }
    }
    return true;
}
