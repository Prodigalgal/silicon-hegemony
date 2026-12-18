import { computeWorldDistBetweenPlane, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { segmentSiteFootprintHit } from '../../sovereignty/worldSiteGeometry.js';
import { hasClearLineOnRaster } from '../continuousPathfinding.js';
import { getOperationalSettlementWarehouse } from '../logistics/settlementCargo.js';

export const HARVEST_STORAGE_KINDS = [
    WORLD_SITE_KINDS.GRANARY, WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
];

function getClearanceCorners(footprint, clearance) {
    const { shape, scale, cos, sin } = footprint;
    return shape.edges.map((edge, index) => {
        const previous = shape.edges[(index + shape.edges.length - 1) % shape.edges.length];
        const offset = clearance / (1 + edge.nx * previous.nx + edge.nz * previous.nz);
        const x = edge.x * scale + (edge.nx + previous.nx) * offset;
        const z = edge.z * scale + (edge.nz + previous.nz) * offset;
        return [
            footprint.x + (cos * x + sin * z) / SANDTABLE_WORLD_W,
            footprint.y + (-sin * x + cos * z) / SANDTABLE_WORLD_H,
        ];
    });
}

function findDetour(footprint, raster, start, goal, clearance) {
    const corners = getClearanceCorners(footprint, clearance);
    const isVisible = (from, to) => segmentSiteFootprintHit(footprint, ...from, ...to) === Infinity
        && hasClearLineOnRaster(raster, ...from, ...to, 0.55);
    const exits = corners.map((point) => isVisible(point, goal));
    const openEdges = corners.map((point, index) => isVisible(point, corners[(index + 1) % corners.length]));
    let shortestPath = null;
    let shortestDistance = Infinity;
    for (let i = 0; i < corners.length; i += 1) {
        if (!isVisible(start, corners[i])) continue;
        for (const direction of [-1, 1]) {
            const waypoints = [start, corners[i]];
            let index = i;
            let distance = computeWorldDistBetweenPlane(...start, ...corners[i]);
            for (let step = 0; step < corners.length; step += 1) {
                if (exits[index]) {
                    const total = distance + computeWorldDistBetweenPlane(...corners[index], ...goal);
                    if (total < shortestDistance) {
                        shortestPath = [...waypoints, goal];
                        shortestDistance = total;
                    }
                    break;
                }
                const next = (index + direction + corners.length) % corners.length;
                if (!openEdges[direction === 1 ? index : next]) break;
                distance += computeWorldDistBetweenPlane(...corners[index], ...corners[next]);
                waypoints.push(corners[next]);
                index = next;
            }
        }
    }
    return shortestPath;
}

export function planSocietySiteApproach(frame, unitIndex, destinationId, unitRadius, storageFactionId = null) {
    const { sim, raster } = frame;
    const paths = sim._societyPathByUnit;
    const path = paths.get(unitIndex);
    if (((path?.siteDetour || path?.harvestDetour) && path.wpIdx < path.waypoints.length - 1)
        || sim._unitStallSec[unitIndex] < 0.8 || (sim.stepCount + unitIndex) % 5 !== 0) return;

    const x = sim.x[unitIndex];
    const y = sim.y[unitIndex];
    const goalX = sim.goalX[unitIndex];
    const goalY = sim.goalY[unitIndex];
    if (computeWorldDistBetweenPlane(x, y, goalX, goalY) <= unitRadius) return;

    let obstacle = null;
    let obstacleSiteId = null;
    let firstHit = Infinity;
    for (let siteIndex = 0; siteIndex < sim._siteCount; siteIndex += 1) {
        const footprint = sim._siteFootprints[siteIndex];
        if (!footprint || sim._siteIds[siteIndex] === destinationId || sim._siteSolidR[siteIndex] <= 0) continue;
        const distanceToSite = computeWorldDistBetweenPlane(footprint.x, footprint.y, x, y);
        if (distanceToSite > footprint.radius + 0.4) continue;
        const hit = segmentSiteFootprintHit(footprint, x, y, goalX, goalY);
        if (hit < firstHit) {
            obstacle = footprint;
            obstacleSiteId = sim._siteIds[siteIndex];
            firstHit = hit;
        }
    }
    if (!obstacle) return;

    const nearerStorage = frame.sitesById[obstacleSiteId];
    if (storageFactionId && HARVEST_STORAGE_KINDS.includes(nearerStorage?.kind)
        && getOperationalSettlementWarehouse(frame.state, nearerStorage.id, storageFactionId)) {
        return nearerStorage;
    }
    const waypoints = findDetour(obstacle, raster, [x, y], [goalX, goalY], unitRadius + 0.12);
    if (waypoints) {
        paths.set(unitIndex, { tx: goalX, ty: goalY, waypoints, wpIdx: 1, siteDetour: true, terrainRevision: frame.state.campaignMap?.sandboxTerrainRevision ?? 0 });
    }
}
