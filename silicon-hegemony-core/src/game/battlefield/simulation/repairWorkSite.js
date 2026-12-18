import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { routeDistance } from '../navigation/routeGeometry.js';
import { movementSpeedMetres } from '../unitLocomotion.js';

const standOff = metresToWorld(0.52);
const endClearance = metresToWorld(0.59);
const stopDistance = metresToWorld(0.07);
const readyDistance = metresToWorld(0.15);
const VEHICLE_STOP_SPEED = 0.14;
export const REPAIR_INSPECTION_SECONDS = 0.85;
export const fieldRepairSeconds = (era) => era <= 1 ? 5.5 : 4.05;

const toPlane = (x, y, sin, cos, lateral, forward) => [
    x + (cos * lateral + sin * forward) / W,
    y + (-sin * lateral + cos * forward) / H,
];

export function getRepairStand(sim, vehicle, port) {
    const x = sim.x[vehicle], y = sim.y[vehicle], yaw = sim.yaw[vehicle];
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const { width, length, radius } = getGroundUnitDimensions(sim.role[vehicle], sim.unitEra[vehicle]);
    if (!port || !width || !length || (port.side !== -1 && port.side !== 1)
        || ![-0.15, 0.16].includes(port.forward)) return null;
    const halfWidth = width * 0.5, halfLength = length * 0.5;
    const lateral = port.side * (halfWidth + standOff);
    const forward = length * port.forward;
    return {
        point: toPlane(x, y, sin, cos, lateral, forward),
        clearPoint: toPlane(x, y, sin, cos, port.side * (radius + metresToWorld(0.56)), forward),
        clearRadius: radius + metresToWorld(0.43),
        contact: toPlane(x, y, sin, cos, port.side * halfWidth, forward),
        yaw: yaw - port.side * Math.PI * 0.5,
        localX: lateral, localZ: forward, halfWidth, halfLength,
    };
}

export function isRepairStandOpen(state, stand) {
    return stand && isPassablePlanePoint(state.campaignMap, ...stand.point)
        && !firstSiteAlongRoute(getSiteNavigation(state), ...stand.point, ...stand.contact, metresToWorld(0.30));
}

export function pickRepairStand(sim, state, vehicle, mechanic) {
    let result = null, cost = Infinity;
    for (const side of [-1, 1]) for (const forward of [-0.15, 0.16]) {
        const port = { side, forward };
        const stand = getRepairStand(sim, vehicle, port);
        if (!isRepairStandOpen(state, stand)) continue;
        const walk = routeDistance(sim.x[mechanic], sim.y[mechanic], ...stand.point);
        if (walk < cost) { cost = walk; result = port; }
    }
    return result;
}

export function repairApproachPoint(sim, vehicle, mechanic, port, stand) {
    const x = sim.x[vehicle], y = sim.y[vehicle], yaw = sim.yaw[vehicle];
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const dx = (sim.x[mechanic] - x) * W, dy = (sim.y[mechanic] - y) * H;
    const lateral = cos * dx - sin * dy, forward = sin * dx + cos * dy;
    const end = stand.halfLength + endClearance;
    if (port.side * lateral >= stand.halfWidth + metresToWorld(0.32)) return stand.point;
    if (Math.abs(forward) >= end - stopDistance) {
        return toPlane(x, y, sin, cos, stand.localX, Math.sign(forward) * end);
    }
    // Do not cross the vehicle to reach a point on the far side. Follow the
    // outside edge to an end before walking to the chosen service side.
    const side = Math.sign(lateral) || port.side;
    const z = Math.sign(forward || stand.localZ) * end;
    if (Math.abs(lateral) < stand.halfWidth + metresToWorld(0.34)) {
        return toPlane(x, y, sin, cos, side * (stand.halfWidth + standOff), forward);
    }
    return toPlane(x, y, sin, cos, side * (stand.halfWidth + standOff), z);
}

export function readyAtRepairStand(sim, vehicle, mechanic, stand) {
    return Boolean(stand)
        && movementSpeedMetres(sim.vx[vehicle], sim.vy[vehicle]) <= VEHICLE_STOP_SPEED
        && movementSpeedMetres(sim.vx[mechanic], sim.vy[mechanic]) <= 0.13
        && routeDistance(sim.x[mechanic], sim.y[mechanic], ...stand.point) <= readyDistance
        && Math.cos(stand.yaw - sim.yaw[mechanic]) >= 0.997;
}
