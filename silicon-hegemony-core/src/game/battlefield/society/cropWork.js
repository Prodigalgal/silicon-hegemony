import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { metresToWorld, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { findNonOverlappingSiteSpot } from '../../sovereignty/worldSites.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { SOCIETY_TASK_STATES as TASK, BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { actionInterrupted } from '../unitComposure.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { firstSiteAlongRoute, routeAroundSites } from '../navigation/siteNavigation.js';
import { hasClearLineOnRaster } from '../navigation/terrainPassability.js';
import { movementDistanceMetres, movementSpeedMetres } from '../unitLocomotion.js';
import { MATERIAL_HANDOFF_SEC } from './activityTiming.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { FIELD_ROW_OFFSETS, FIELD_ROW_YIELD, sowRow } from './cropCycle.js';
import { beginHarvestDelivery } from './harvestDelivery.js';
import { allowGrainHarvest } from '../autonomy/productionObjectives.js';
import { harvestAmount, packHarvest } from './harvestLoads.js';
import { grainIntake, chooseGrainIntake, reserveGrainIntake } from './harvestCapacity.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { faceWorkPoint, normalizeAngle } from './walkingTurn.js';
import { planSocietySiteApproach } from './societySiteApproach.js';
import { FARM_WORK_REACH_WORLD } from './societySiteJobs.js';
import { WORK_STANDOFF, WORK_STOP, workerAtFace } from './workerSiteContact.js';

export const ROW_WORK_SEC = 4.2;
export const ROW_WORK_STROKES = 4;
const onTask = task => task === TASK.CIV_FARMING || task === TASK.CIV_LIFT_HARVEST;
const validFarm = (site, fid) => site?.ownerFactionId === fid && site.status === 'operational'
    && (site.hp ?? 1) > 0 && (site.kind === SITE.FARMLAND || site.kind === SITE.FARMSTEAD);

export function reserveReclamation(counts, hub) {
    counts.reclaiming++;
    if (!hub?.regionId) return;
    const planned = counts.reclaimingByRegion ??= new Map();
    planned.set(hub.regionId, (planned.get(hub.regionId) ?? 0) + 1);
}

// Compare nearby towns by existing and planned acreage. A lone residential
// block in the capital should not draw every farmer away from their town.
export function reclamationHub(state, unit) {
    const { operationalSites, fMeta, counts, ux, uy } = unit;
    let best, bestCost = Infinity;
    for (const hub of operationalSites) {
        if (hub.kind !== SITE.CITY && hub.kind !== SITE.RESIDENTIAL_BLOCK) continue;
        const region = hub.regionId;
        let plots = counts.reclaimingByRegion?.get(region) ?? 0;
        for (const farm of fMeta?.farms ?? []) if (farm.regionId === region) plots++;
        const storage = getSettlementCargoEndpoint(state, region)?.settlement.storage;
        const reserve = (storage?.food ?? 0) + (storage?.grain ?? 0) * 0.8;
        const distance = Math.hypot((hub.planeX - ux) * W, (hub.planeY - uy) * H);
        const cost = distance + metresToWorld(plots * 190 + Math.min(120, reserve) * 0.9);
        if (cost < bestCost) {
            best = hub;
            bestCost = cost;
        }
    }
    return best;
}

// A legal farm rectangle is not necessarily reachable from this citizen.
// Use the ordinary land-use authority and require a real walking approach
// before moving an already-stalled worker's goal. No position changes here.
export function reselectReclamationPlot(frame, unit, hub) {
    const { sim, state, sitesById, isCellPassable } = frame;
    const { i, fid } = unit;
    if (hub && (hub.ownerFactionId !== fid || hub.status !== 'operational')) return false;
    const previous = [sim.goalX[i], sim.goalY[i]];
    const x = sim.x[i], y = sim.y[i], navigation = sim._siteNavigation;
    const land = frame.raster ?? navigation?.raster;
    const radius = getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius;
    const clearLand = (ax, ay, bx, by) => !land || hasClearLineOnRaster(land, ax, ay, bx, by, 0);
    let detours = 0;
    const spot = findNonOverlappingSiteSpot(state, {
        factionId: fid, kind: SITE.FARMLAND,
        desiredX: hub?.planeX ?? sim.homeX[i], desiredY: hub?.planeY ?? sim.homeY[i],
        existingSites: sitesById, requireOwnership: true, allowExactDesired: false, allowOccupyFarmland: false,
        startRingWorld: 1.8, maxRingWorld: 9.0, ringStepWorld: 0.75, angleSeed: i * 1.7 + sim.stepCount * 0.13,
        acceptSpot(gx, gy) {
            if (movementDistanceMetres(gx - previous[0], gy - previous[1]) < 2 || !isCellPassable(gx, gy)
                || firstSiteAlongRoute(navigation, gx, gy, gx, gy, radius)) return false;
            const blocked = firstSiteAlongRoute(navigation, x, y, gx, gy, radius);
            if (!blocked) return clearLand(x, y, gx, gy);
            if (++detours > 3) return false;
            const route = routeAroundSites(navigation, x, y, gx, gy, radius, blocked);
            const last = route?.at(-1);
            return last?.[0] === gx && last[1] === gy && route.every(([px,py],n) => n === 0 || clearLand(...route[n-1],px,py));
        },
    });
    if (!spot) return false;
    [sim.goalX[i], sim.goalY[i]] = spot;
    sim.taskTimer[i] = 2 + (sim.unitUid[i] % 7) * 0.2;
    sim._societyPathByUnit.delete(i);
    sim._sitePathByUnit?.delete(i);
    return true;
}

function occupies(sim, row, id) {
    const i = row.worker;
    return i >= 0 && sim.alive[i] && sim.role[i] === ROLE.CIVILIAN && sim.unitUid[i] === row.uid
        && sim.taskTargetSiteId[i] === id && onTask(sim.taskState[i]) && !sim.equipmentCrewByUnit.has(i)
        && sim.embarkedFerryId[i] < 0;
}

export function pruneCropRows(sim, sites) {
    for (const [id, plot] of sim.cropRows) {
        const site = sites[id];
        if (!validFarm(site, plot.fid) || site.kind !== plot.kind) sim.cropRows.delete(id);
    }
}

// A plot owns its rows and recovery dates, independent of who works them.
// Upgrading or turning a building changes contact points but never refreshes the crop.
function plotFor(frame, site, unit) {
    const { sim, state } = frame;
    const era = getFactionEraIndex(unit.faction, 3);
    const shape = frame._footprints?.get(site.id) ?? getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: era });
    if (!shape) return null;
    let plot = sim.cropRows.get(site.id);
    const field = site.kind === SITE.FARMLAND;
    const level = Math.max(1, site.level ?? 1);
    if (plot?.x === shape.x && plot.y === shape.y && plot.cos === shape.cos && plot.sin === shape.sin
        && plot.scale === shape.scale && plot.level === level && plot.fid === unit.fid && plot.kind === site.kind) return plot;
    const rows = [];
    const count = field ? FIELD_ROW_OFFSETS.length : 4;
    for (let n = 0; n < count; n++) {
        let x, y, yaw;
        if (field) {
            // Open furrows can be entered. Keep workers and the box inside the actual rotated field.
            const lateral = FIELD_ROW_OFFSETS[n] * shape.scale;
            x = shape.x + (shape.cos * lateral - shape.sin * metresToWorld(0.55)) / W;
            y = shape.y + (-shape.sin * lateral - shape.cos * metresToWorld(0.55)) / H;
            yaw = Math.atan2(shape.sin, shape.cos);
        } else {
            const angle = n * Math.PI / 2 - Math.atan2(shape.sin, shape.cos);
            [x, y] = getSiteFootprintWorkPoint(shape, angle, WORK_STANDOFF);
            const normal = {};
            siteFootprintDistance(shape, x, y, normal);
            yaw = Math.atan2(-normal.x, -normal.y);
        }
        rows.push({ x, y, yaw, worker: -1, sownAt: plot?.rows[n]?.sownAt, readyAt: plot?.rows[n]?.readyAt ?? 0,
            yield: (field ? FIELD_ROW_YIELD : 17) + (level - 1) * 2 });
    }
    plot = { kind: site.kind, fid: unit.fid, x: shape.x, y: shape.y, cos: shape.cos, sin: shape.sin, scale: shape.scale, level, rows };
    sim.cropRows.set(site.id, plot);
    return plot;
}

export function claimCropRow(frame, unit) {
    const { sim, isCellPassable } = frame;
    const { i, fMeta, fid } = unit;
    const intake = grainIntake(frame, unit);
    let distance = Infinity, best, id, destination;
    let localReadyCost = Infinity;
    for (const farm of fMeta?.farms ?? []) {
        if (!validFarm(farm, fid)) continue;
        const plot = plotFor(frame, farm, unit);
        if (!plot) continue;
        let receiver;
        for (const row of plot.rows) {
            if (occupies(sim, row, farm.id)) continue;
            const gap = Math.hypot((sim.x[i] - row.x) * W, (sim.y[i] - row.y) * H);
            if (gap >= distance || !isCellPassable(row.x, row.y)) continue;
            if (row.readyAt > sim.simTimeSec) {
                // A local crop may ripen before a journey to a distant field
                // would finish. Stay available for local work until it does.
                if (gap <= metresToWorld(50)) {
                    const wait = row.readyAt - sim.simTimeSec;
                    localReadyCost = Math.min(localReadyCost, gap + metresToWorld(wait * 1.35));
                }
                continue;
            }
            if (intake) {
                receiver ??= chooseGrainIntake(frame.state, intake, farm, harvestAmount(row, unit.spec));
                if (!receiver) break;
            }
            best = row;
            destination = receiver;
            distance = gap;
            id = farm.id;
        }
    }
    if (!best || localReadyCost < distance) {
        sim.vx[i] = sim.vy[i] = 0;
        return false;
    }
    best.worker = i;
    best.uid = sim.unitUid[i];
    if (destination) {
        best.intakeRegion = destination.regionId;
        best.expectedYield = harvestAmount(best, unit.spec);
        reserveGrainIntake(destination, best.expectedYield);
    }
    best.assignedAt = sim.simTimeSec;
    best.distance = distance;
    sim.taskTargetSiteId[i] = id;
    sim.goalX[i] = best.x;
    sim.goalY[i] = best.y;
    sim._societyPathByUnit.delete(i);
    sim.taskTimer[i] = ROW_WORK_SEC;
    sim.taskState[i] = TASK.CIV_FARMING;
    return true;
}

function abandon(sim, i, row) {
    if (row) row.worker = -1;
    sim.taskState[i] = TASK.IDLE;
    sim.taskTargetSiteId[i] = null;
    sim.taskTimer[i] = 0;
    sim._societyPathByUnit.delete(i);
}

export function stepCropWork(frame, unit, radius) {
    const { sim, state, dt, isCellPassable, terrainCost, RW, RH } = frame;
    const { i, fid, spec } = unit;
    const id = sim.taskTargetSiteId[i];
    const farm = frame.sitesById[id];
    if (!validFarm(farm, fid)) return abandon(sim, i);
    const plot = plotFor(frame, farm, unit);
    const row = plot?.rows.find(item => item.worker === i && item.uid === sim.unitUid[i]);
    if (!row || row.readyAt > sim.simTimeSec || !isCellPassable(row.x, row.y)) return abandon(sim, i, row);
    const distance = Math.hypot((sim.x[i] - row.x) * W, (sim.y[i] - row.y) * H);
    const field = farm.kind === SITE.FARMLAND;
    const arrived = field ? distance <= FARM_WORK_REACH_WORLD : distance <= metresToWorld(0.075);
    if (!arrived) {
        if (distance + metresToWorld(0.2) < row.distance) {
            row.distance = distance;
            row.assignedAt = sim.simTimeSec;
        }
        if (sim.simTimeSec - row.assignedAt > 16) return abandon(sim, i, row);
        if (sim.taskState[i] === TASK.CIV_LIFT_HARVEST) {
            sim.taskState[i] = TASK.CIV_FARMING;
            sim.taskTimer[i] = 0;
        }
        sim.goalX[i] = row.x;
        sim.goalY[i] = row.y;
        planSocietySiteApproach(frame, i, id, radius);
        steerUnitToward(sim, i, row.x, row.y, spec.speed * 0.88, dt, isCellPassable, terrainCost, RW, RH, state.campaignMap, WORK_STOP);
        return;
    }
    sim._societyPathByUnit.delete(i);
    sim.vx[i] *= Math.exp(-15 * dt);
    sim.vy[i] *= Math.exp(-15 * dt);
    faceWorkPoint(sim, i, row.yaw, dt);
    if (movementSpeedMetres(sim.vx[i], sim.vy[i]) > 0.1 || Math.abs(normalizeAngle(row.yaw - sim.yaw[i])) > 0.045) return;
    if (!field) {
        const shape = frame._footprints?.get(id) ?? getSiteFootprint(farm, { campaignMap: state.campaignMap, eraIndex: getFactionEraIndex(unit.faction, 3) });
        if (!workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i])) return abandon(sim, i, row);
    }
    sim.vx[i] = sim.vy[i] = 0;
    if (sim.taskState[i] === TASK.CIV_FARMING) {
        if (sim.taskTimer[i] >= ROW_WORK_SEC - 1e-5 && actionInterrupted(sim, i)) return;
        sim.taskTimer[i] -= dt * (1 - 0.28 * sim.fatigue[i]);
        if (sim.taskTimer[i] <= 1e-5) {
            sim.taskTimer[i] = MATERIAL_HANDOFF_SEC;
            sim.taskState[i] = TASK.CIV_LIFT_HARVEST;
        }
        return;
    }
    sim.taskTimer[i] -= dt;
    if (sim.taskTimer[i] > 1e-5) return;
    if (!allowGrainHarvest(sim, state, unit.fid, row.intakeRegion ?? farm.regionId, harvestAmount(row, spec))) {
        return abandon(sim, i, row);
    }
    const load = packHarvest(sim, unit, farm, row);
    if (!load) return abandon(sim, i, row);
    row.worker = -1;
    sowRow(row, sim.simTimeSec, state.turn?.season, field);
    beginHarvestDelivery(frame, unit, radius, load);
}
