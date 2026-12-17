import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS as CARRY, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { CARGO_EDGE_METRES, GRIP_AT } from '../logistics/cargoTransferMotion.js';
import { movementDistanceMetres, movementSpeedMetres } from '../unitLocomotion.js';
import { actionInterrupted } from '../unitComposure.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../physicalScale.js';
import { MATERIAL_HANDOFF_SEC, TOOL_PICKUP_SEC } from './activityTiming.js';
import { CONSTRUCTION_PULSE_SEC } from '../../sovereignty/siteConstructionWork.js';
import { claimWorkFacePoint, workerAtFace } from './workerSiteContact.js';
import { faceWorkPoint, normalizeAngle } from './walkingTurn.js';

export const UNPACK_SEC = 1.15;
export const SITE_DROP_SEC = MATERIAL_HANDOFF_SEC + UNPACK_SEC;
export const DROP_REACH_M = 0.48;
const clearance = CARGO_EDGE_METRES * Math.SQRT2 + 0.04;

// Stop the normal release stroke while both hands travel from the side grips
// to the lid. The same clock drives the hinge, wrists and ownership transfer.
export function constructionDropPose(drop, alpha = 1) {
    const elapsed = drop.prevElapsed + (drop.elapsed - drop.prevElapsed) * alpha;
    const extra = Math.max(0, Math.min(UNPACK_SEC, elapsed - MATERIAL_HANDOFF_SEC * (1 - GRIP_AT)));
    const unpack = extra / UNPACK_SEC;
    const t = Math.max(0, Math.min(1, 1 - (elapsed - extra) / MATERIAL_HANDOFF_SEC));
    const p = Math.max(0, Math.min(1, (unpack - 0.32) / 0.68));
    return { t, unpack, open: p * p * (3 - 2 * p) };
}

export function remainingBatch(site, box) {
    if (!site || site.status !== 'constructing' || site.ownerFactionId !== box.factionId
        || site.planeX !== box.siteX || site.planeY !== box.siteY || !(site.materialsDelivered >= box.batch)) return 0;
    const base = site.wasOperational ? 0.35 : 0.08;
    const used = Math.max(0, (site.buildProgress || 0) - base) / (1 - base) * site.materialsRequired;
    const fraction = box.batch - used;
    return fraction > 1e-6 ? Math.min(1, fraction) : 0;
}

export function sweepConstructionBoxes(sim, state) {
    for (const [key, box] of sim.constructionBoxes) {
        if (!remainingBatch(state.worldSites?.byId?.[box.siteId], box)) sim.constructionBoxes.delete(key);
    }
}

function conflicts(sim, site, i, x, y) {
    const close = item => movementDistanceMetres(item.x - x, item.y - y) < clearance;
    for (const box of sim.constructionBoxes.values()) {
        if (close(box) && (box.siteId !== site.id || remainingBatch(site, box))) return true;
    }
    for (const [index, order] of sim.workMaterialOrdersByUnit) {
        if (index !== i && order.siteDrop && close(order.siteDrop)) return true;
    }
    return false;
}

function chooseDrop(frame, i, site, shape, face, px = frame.sim.x[i], py = frame.sim.y[i]) {
    const { sim, isCellPassable } = frame;
    // Stage beside the working stance, clear of the workbench directly ahead.
    for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const yaw = normalizeAngle(face + angle);
        const x = px + Math.sin(yaw) * DROP_REACH_M / W, y = py + Math.cos(yaw) * DROP_REACH_M / H;
        if (!isCellPassable(x, y) || siteFootprintDistance(shape, x, y) < metresToWorld(clearance / 2)
            || conflicts(sim, site, i, x, y)) continue;
        return { px, py, face, yaw, x, y, siteX: site.planeX, siteY: site.planeY,
            kind: site.kind, modelYaw: site.modelYaw, waterYaw: site.waterYaw, expansion: site.modelExpansion,
            elapsed: 0, prevElapsed: 0 };
    }
    return null;
}

// A busy wall does not invalidate the load. Step sideways to a free stance
// and check it again on arrival before starting the normal handoff.
function tryAdjacentStand(frame, i, site, shape, face, order) {
    const { sim, isCellPassable } = frame;
    order.blockedAtSec ??= sim.simTimeSec;
    if (sim.simTimeSec - order.blockedAtSec > 15) return false;
    for (const offset of [1.3, -1.3, 2.6, -2.6, 3.9, -3.9]) {
        const x = sim.x[i] + Math.cos(face) * offset / W;
        const y = sim.y[i] - Math.sin(face) * offset / H;
        if (!isCellPassable(x, y) || !workerAtFace(shape, x, y, face)
            || firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i], x, y, metresToWorld(0.35))
            || !chooseDrop(frame, i, site, shape, face, x, y) || !claimWorkFacePoint(frame, i, site, shape, x, y)) continue;
        sim.goalX[i] = x;
        sim.goalY[i] = y;
        sim.taskState[i] = TASK.WORKER_HAUL_TO_SITE;
        sim._societyPathByUnit.delete(i);
        sim._sitePathByUnit?.delete(i);
        order.moveAlongWallUntilSec = sim.simTimeSec + 8;
        break;
    }
    return true;
}

export function movingAlongWorkFace(sim, i) {
    const order = sim.workMaterialOrdersByUnit.get(i);
    if (!order?.moveAlongWallUntilSec) return false;
    if (sim.simTimeSec < order.moveAlongWallUntilSec
        && movementDistanceMetres(sim.goalX[i] - sim.x[i], sim.goalY[i] - sim.y[i]) > 0.08) return true;
    delete order.moveAlongWallUntilSec;
    return false;
}

function atStand(sim, i, drop, site, shape) {
    // The spatial index may still describe the previous footprint until
    // the next tick. Discard a stance reserved before a site edit.
    return shape && site?.planeX === drop.siteX && site.planeY === drop.siteY
        && site.kind === drop.kind && site.modelYaw === drop.modelYaw
        && site.waterYaw === drop.waterYaw && site.modelExpansion === drop.expansion
        && movementDistanceMetres(drop.px - sim.x[i], drop.py - sim.y[i]) < 0.035
        && workerAtFace(shape, sim.x[i], sim.y[i], drop.face);
}

export function stepConstructionDrop(frame, i, site, shape, face, order) {
    const { sim, dt } = frame;
    if (movementSpeedMetres(sim.vx[i], sim.vy[i]) > 0.10) return false;
    sim.vx[i] = sim.vy[i] = 0;
    if (order.siteDrop && !atStand(sim, i, order.siteDrop, site, shape)) delete order.siteDrop;
    const drop = order.siteDrop ??= chooseDrop(frame, i, site, shape, face);
    if (!drop) {
        if (tryAdjacentStand(frame, i, site, shape, face, order)) return false;
        order.stage = 'returning';
        order.retryAtSec = sim.simTimeSec;
        return false;
    }
    faceWorkPoint(sim, i, drop.yaw, dt);
    if (Math.abs(normalizeAngle(drop.yaw - sim.yaw[i])) > 0.005) return false;
    if (!drop.elapsed && actionInterrupted(sim, i)) return false;
    drop.prevElapsed = drop.elapsed;
    drop.elapsed = Math.min(SITE_DROP_SEC, drop.elapsed + dt);
    sim.taskTimer[i] = SITE_DROP_SEC - drop.elapsed;
    return drop.elapsed >= SITE_DROP_SEC - 1e-6;
}

// Recheck deferred commits against the live worker and site. Never turn a
// stale receipt into a second delivery or into a local inventory withdrawal.
export function readyForConstructionDelivery(sim, order, site) {
    const { unitIndex: i, unitUid, siteDrop: drop } = order;
    const shape = sim._siteIndex?.footprintsById?.get(site.id);
    return !!drop && drop.elapsed >= SITE_DROP_SEC - 1e-6 && sim.alive[i] && sim.unitUid[i] === unitUid
        && sim.role[i] === ROLE.WORKER && sim.factionIds[sim.factionIdx[i]] === order.factionId
        && sim.taskState[i] === TASK.WORKER_BUILD_OR_REPAIR && sim.taskTargetSiteId[i] === site.id
        && sim.carryKind[i] === CARRY.MATERIALS && sim.embarkedFerryId[i] < 0 && !sim.equipmentCrewByUnit.has(i)
        && movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 0.1 && atStand(sim, i, drop, site, shape)
        && Math.abs(normalizeAngle(drop.yaw - sim.yaw[i])) <= 0.005 && !conflicts(sim, site, i, drop.x, drop.y);
}

export function stageConstructionBox(sim, order, site) {
    const { unitIndex, siteDrop, id, factionId } = order;
    sim.constructionBoxes.set(id, { siteId: site.id, siteX: siteDrop.siteX, siteY: siteDrop.siteY, factionId,
        x: siteDrop.x, y: siteDrop.y, yaw: siteDrop.yaw, batch: site.materialsDelivered, cargo: order.cargo });
    sim.carryKind[unitIndex] = CARRY.NONE;
    sim.taskTimer[unitIndex] = CONSTRUCTION_PULSE_SEC + TOOL_PICKUP_SEC;
}
