import { metresToWorld } from '../../physicalScale.js';
import { SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { hasMedicalMovementOverride } from '../simulation/medicalWounds.js';
import { civicDecision } from './civicDecisions.js';
import { getPerimeterWorkPoint } from './societySiteJobs.js';
import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { RECEIVING_STANDOFF } from '../../sovereignty/receivingBays.js';
import { getSiteFootprintWorkPoint, siteFootprintDistance } from '../../sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../sovereignty/worldSiteCatalog.js';

// Distance from the centre of the stance to the near edge of the work bay.
// Leave room for both the tool head and the box between the worker and the wall.
export const WORK_STANDOFF = RECEIVING_STANDOFF;
export const WORK_REACH = metresToWorld(0.92);
export const WORK_STOP = metresToWorld(0.045) / W;
const minimum = metresToWorld(0.72);
const normal = { x: 0, y: 0 };

export function workerAtFace(footprint, x, y, yaw) {
    const distance = siteFootprintDistance(footprint, x, y, normal);
    return distance >= minimum && distance <= WORK_REACH
        && normal.x * Math.sin(yaw) + normal.y * Math.cos(yaw) < -0.996;
}

const CLEAR_STAND = metresToWorld(1.10);
const AT_CLAIM = metresToWorld(0.14);
const fnDistance = (x, y, vx, vy) => Math.hypot((x - vx) * W, (y - vy) * H);
const turnOffsets = [0, .18, -.18, .4, -.4, .73, -.73, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, Math.PI];
const participates = (i, sim, site) => site?.status === 'constructing' && !site.isRailCorridor
    && sim.alive[i] && sim.taskTargetSiteId[i] === site.id
    && (sim.taskState[i] === TASK.WORKER_HAUL_TO_SITE || sim.taskState[i] === TASK.WORKER_BUILD_OR_REPAIR)
    && (canWorkOnConstruction(site) || ['loaded', 'committing'].includes(sim.workMaterialOrdersByUnit?.get(i)?.stage))
    && !sim.cargoHandlingByUnit?.has(i) && !hasMedicalMovementOverride(sim, i);

function liveClaim(sim, i, site, claim, landRevision, siteRevision) {
    return claim?.siteId === site.id && claim.uid === sim.unitUid[i] && participates(i, sim, site)
        && claim.siteX === site.planeX && claim.siteY === site.planeY && claim.kind === site.kind
        && (claim.yaw ?? null) === (site.modelYaw ?? null) && (claim.waterYaw ?? null) === (site.waterYaw ?? null)
        && (claim.expansion ?? 0) === (site.modelExpansion ?? 0)
        && claim.landRevision === landRevision && claim.siteRevision === siteRevision;
}

const terrainRevision = frame => frame.state?.campaignMap?.sandboxTerrainRevision ?? 0;
const structureRevision = frame => frame.state?.worldSites?.structureRevision ?? 0;

function validStand(frame, i, site, shape, x, y) {
    const { sim, isCellPassable } = frame;
    const distance = siteFootprintDistance(shape, x, y);
    if (distance < minimum || distance > WORK_REACH || !isCellPassable(x, y)) return false;
    // A wall position must not be inside an adjacent structure.
    const obstruction = firstSiteAlongRoute(sim._siteNavigation, x, y, x + metresToWorld(.025) / W, y, metresToWorld(.34));
    if (obstruction && (obstruction.siteId ?? obstruction.id) !== site.id) return false;
    for (const [peer, claim] of sim.civicWorkStands) {
        if (peer !== i && liveClaim(sim, peer, site, claim, terrainRevision(frame), structureRevision(frame)) && fnDistance(x, y, claim.x, claim.y) < CLEAR_STAND) return false;
    }
    return true;
}

export function claimWorkFacePoint(frame, i, site, shape, x, y) {
    const { sim } = frame;
    if (!sim.civicWorkStands || !participates(i, sim, site)) return true;
    if (!validStand(frame, i, site, shape, x, y)) return false;
    sim.civicWorkStands.set(i, { uid: sim.unitUid[i], siteId: site.id, x, y,
        siteX: site.planeX, siteY: site.planeY, yaw: site.modelYaw ?? null, waterYaw: site.waterYaw ?? null, kind: site.kind,
        expansion: site.modelExpansion ?? 0, landRevision: terrainRevision(frame), siteRevision: structureRevision(frame) });
    return true;
}

export function readyAtClaimedWorkFace(sim, state, i, site) {
    const claim = sim.civicWorkStands?.get(i);
    if (!claim) return true; // Non-physical or older scenarios have no workface claim.
    const context = { state };
    if (!site || !liveClaim(sim, i, site, claim, terrainRevision(context), structureRevision(context))) return false;
    const shape = sim._siteIndex?.footprintsById?.get(site.id);
    return !!shape && workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i])
        && fnDistance(sim.x[i], sim.y[i], claim.x, claim.y) <= AT_CLAIM;
}

export function releaseIdleWorkStands(frame) {
    const { sim, sitesById } = frame;
    for (const [i, claim] of sim.civicWorkStands ?? []) {
        const site = sitesById?.[claim.siteId];
        if (!site || !liveClaim(sim, i, site, claim, terrainRevision(frame), structureRevision(frame))) sim.civicWorkStands.delete(i);
    }
}

function approachClaimedFace(frame, i, site, footprint) {
    const { sim } = frame;
    const x = sim.x[i], y = sim.y[i];
    let claim = sim.civicWorkStands.get(i);
    // If separated by a neighbour while already at the wall, take the free
    // actual stance instead of repeatedly turning back those few centimetres.
    if (!liveClaim(sim, i, site, claim, terrainRevision(frame), structureRevision(frame)) || !frame.isCellPassable(claim.x, claim.y)) {
        sim.civicWorkStands.delete(i);
        if (!claimWorkFacePoint(frame, i, site, footprint, x, y)) {
            const angle = Math.atan2((y - footprint.y) * H, (x - footprint.x) * W);
            for (const offset of turnOffsets) {
                const [sx, sy] = getSiteFootprintWorkPoint(footprint, angle + offset, WORK_STANDOFF);
                if (claimWorkFacePoint(frame, i, site, footprint, sx, sy)) break;
            }
        }
        claim = sim.civicWorkStands.get(i);
    }
    if (!claim) {
        if (sim.goalX[i] !== x || sim.goalY[i] !== y) {
            sim.goalX[i] = x; sim.goalY[i] = y;
            sim._societyPathByUnit.delete(i);
            sim._sitePathByUnit?.delete(i);
        }
        civicDecision(sim, i, { reason: 'waiting_work_face', next: 'wait_for_open_work_face', targetId: site.id });
        return null;
    }
    const distance = siteFootprintDistance(footprint, x, y, normal);
    if (distance >= minimum && distance <= WORK_REACH && fnDistance(x, y, claim.x, claim.y) <= AT_CLAIM) {
        const last = sim.civicDecisions?.get(i);
        if (last?.reason === 'waiting_work_face') {
            civicDecision(sim, i, { reason: 'work_face_open', next: 'work_at_open_face', targetId: site.id });
        }
        return Math.atan2(-normal.x, -normal.y);
    }
    if (sim.goalX[i] !== claim.x || sim.goalY[i] !== claim.y) {
        sim.goalX[i] = claim.x; sim.goalY[i] = claim.y;
        sim._societyPathByUnit.delete(i);
        sim._sitePathByUnit?.delete(i);
    }
    return null;
}

// For a worker already beside a long wall the nearest working position can be
// on a different side from the initial perimeter slot. Never steer through the building.
export function approachWorkFace(frame, i, site, radius, footprint) {
    const { sim, isCellPassable } = frame;
    if (sim.civicWorkStands && participates(i, sim, site)) return approachClaimedFace(frame, i, site, footprint);
    const x = sim.x[i], y = sim.y[i];
    const distance = siteFootprintDistance(footprint, x, y, normal);
    if (distance >= minimum && distance <= WORK_REACH) return Math.atan2(-normal.x, -normal.y);
    const gx = sim.goalX[i], gy = sim.goalY[i];
    const goalDistance = siteFootprintDistance(footprint, gx, gy);
    const offset = WORK_STANDOFF - distance;
    const nx = x + offset * normal.x / W;
    const ny = y + offset * normal.y / H;
    if (distance < metresToWorld(1.8) && isCellPassable(nx, ny)) {
        sim.goalX[i] = nx;
        sim.goalY[i] = ny;
        sim._societyPathByUnit.delete(i);
    } else if (goalDistance < minimum || goalDistance > WORK_REACH || !isCellPassable(gx, gy)) {
        [sim.goalX[i], sim.goalY[i]] = getPerimeterWorkPoint(site, footprint, x, y, i, radius,
            WORK_STANDOFF - radius, frame.raster);
        sim._societyPathByUnit.delete(i);
    }
    return null;
}
