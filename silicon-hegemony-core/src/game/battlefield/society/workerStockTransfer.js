import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { hasReceivingBays } from '../../sovereignty/receivingBays.js';
import { getSiteFootprint, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { movementSpeedMetres } from '../unitLocomotion.js';
import { actionInterrupted } from '../unitComposure.js';
import { MATERIAL_HANDOFF_SEC } from './activityTiming.js';
import { steerUnitToward } from './societyLocalMovement.js';
import { faceWorkPoint } from './walkingTurn.js';
import { planSocietySiteApproach } from './societySiteApproach.js';
import { getPerimeterWorkPoint } from './societySiteJobs.js';
import { approachWorkFace, workerAtFace, WORK_STANDOFF, WORK_STOP } from './workerSiteContact.js';
import { leaveReceivingLine, readyAtReceivingBay, stepReceivingBay } from './warehouseBays.js';

function footprint(state, site) {
    return getSiteFootprint(site, { campaignMap: state.campaignMap,
        eraIndex: getFactionEraIndex(state.factions?.[site.ownerFactionId], 3) });
}

export function endWorkerTransfer(sim, order, done = false) {
    if (!order?.transfer) return;
    leaveReceivingLine(sim, order.unitIndex, order.transfer, done);
    delete order.transfer;
}

export function readyToReturnMaterials(sim, state, order, site) {
    const { transfer, unitIndex: i, unitUid, factionId } = order;
    if (!site || transfer?.direction !== 'return' || transfer.storeId !== site.id || transfer.uid !== unitUid
        || !sim.alive[i] || sim.unitUid[i] !== unitUid || sim.role[i] !== BATTLEFIELD_ROLES.WORKER
        || sim.factionIds[sim.factionIdx[i]] !== factionId || sim.carryKind[i] !== CARRY_KINDS.MATERIALS
        || sim.embarkedFerryId[i] >= 0 || sim.equipmentCrewByUnit.has(i)) return false;
    const shape = footprint(state, site);
    if (!shape) return false;
    if (hasReceivingBays(site)) return readyAtReceivingBay(sim, state, site, shape, i, transfer, transfer.bayKey);
    return transfer.elapsed === MATERIAL_HANDOFF_SEC && movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 0.1
        && workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i]);
}

export function stepWorkerTransfer(frame, unit, site, order, radius) {
    const { sim, state, dt, terrainCost, RW, RH, isCellPassable } = frame;
    const { i, spec } = unit;
    const shape = frame._footprints?.get(site.id) ?? footprint(state, site);
    if (!shape) return 'reroute';
    const pickup = order.stage === 'reserved';
    const direction = pickup ? 'pickup' : 'return';
    if (order.transfer?.storeId !== site.id || order.transfer.direction !== direction) {
        endWorkerTransfer(sim, order);
        order.transfer = { uid: order.unitUid, id: order.id, factionId: order.factionId, storeId: site.id, direction };
        sim._societyPathByUnit.delete(i);
        sim._sitePathByUnit?.delete(i);
        if (!hasReceivingBays(site)) {
            const normal = {};
            const offset = WORK_STANDOFF - siteFootprintDistance(shape, sim.x[i], sim.y[i], normal);
            const x = sim.x[i] + offset * normal.x / W;
            const y = sim.y[i] + offset * normal.y / H;
            if (isCellPassable(x, y) && !firstSiteAlongRoute(sim._siteNavigation, sim.x[i], sim.y[i], x, y, radius)) {
                sim.goalX[i] = x;
                sim.goalY[i] = y;
            } else {
                [sim.goalX[i], sim.goalY[i]] = getPerimeterWorkPoint(site, shape, sim.x[i], sim.y[i], i, radius,
                    WORK_STANDOFF - radius, frame.raster);
            }
        }
    }
    const transfer = order.transfer;
    if (hasReceivingBays(site)) return stepReceivingBay(frame, unit, site, transfer, radius, shape);

    // A town or a field depot can issue stock on a clear apron without a hatch.
    const heading = approachWorkFace(frame, i, site, radius, shape);
    if (heading == null) {
        transfer.elapsed = transfer.prevElapsed = 0;
        planSocietySiteApproach(frame, i, site.id, radius);
        steerUnitToward(sim, i, sim.goalX[i], sim.goalY[i], spec.speed, dt, isCellPassable, terrainCost,
            RW, RH, state.campaignMap, WORK_STOP);
        return sim.taskState[i] === TASK.IDLE ? 'reroute' : 'walking';
    }
    const brake = Math.exp(-14 * dt);
    sim.vx[i] *= brake;
    sim.vy[i] *= brake;
    faceWorkPoint(sim, i, heading, dt);
    if (movementSpeedMetres(sim.vx[i], sim.vy[i]) > 0.1 || !workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i])) {
        transfer.elapsed = transfer.prevElapsed = 0;
        return;
    }
    if (!transfer.elapsed && actionInterrupted(sim, i)) return;
    sim.vx[i] = sim.vy[i] = 0;
    transfer.prevElapsed = transfer.elapsed || 0;
    transfer.elapsed = transfer.prevElapsed + dt;
    if (transfer.elapsed >= MATERIAL_HANDOFF_SEC - 1e-6) {
        transfer.elapsed = MATERIAL_HANDOFF_SEC;
        return 'completed';
    }
}
