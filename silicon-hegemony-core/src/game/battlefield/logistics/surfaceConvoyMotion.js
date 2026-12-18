import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { findContinuousSeaPath } from '../continuousPathfinding.js';
import { hasClearSeaLineOnRaster } from '../navigation/terrainPassability.js';
import { roundRouteCorners, routeDistance, routeHeading, routeTangent } from '../navigation/routeGeometry.js';
import { movementSpeedMetres } from '../unitLocomotion.js';
import { approachSpeed, groundSpeedToPlane, signedAngle } from '../simulation/groundVehicleMotion.js';

const ROUTE_TOLERANCE = metresToWorld(0.06);
const activeRoutes = new WeakMap();

function getRoutePlan(c, raster, clearance) {
    const prior = activeRoutes.get(c);
    if (prior?.route === c.waypoints && prior.raster === raster && prior.clearance === clearance) return prior;
    const route = c.waypoints;
    const sea = c.mode === 'sea';
    const points = sea && c.waypointIdx <= 1
        ? roundRouteCorners(route, metresToWorld(c.eraIndex <= 1 ? 15 : 40),
            (ax, ay, bx, by) => hasClearSeaLineOnRaster(raster, ax, ay, bx, by, 0))
        : route;
    c.waypoints = points;
    let last = points.length - 1;
    let stop = clearance;
    if (!sea) {
        // A station clearance can be longer than the final track segment.
        while (last > 1) {
            const length = routeDistance(...points[last - 1], ...points[last]);
            if (length >= stop) break;
            stop -= length;
            last -= 1;
        }
    }
    stop = Math.min(stop, routeDistance(...(points[last - 1] ?? points[last]), ...points[last]) * 0.98);
    const plan = { route: points, raster, points, clearance, index: Math.max(1, c.waypointIdx || 1),
        last, stop, wait: 0 };
    activeRoutes.set(c, plan);
    return plan;
}

function cornerSpeed(points, index, grip, span) {
    if (index >= points.length - 1 || index < 1) return Infinity;
    const before = points[index - 1];
    const point = points[index];
    const after = points[index + 1];
    const angle = Math.abs(signedAngle(routeHeading(...point, ...after) - routeHeading(...before, ...point)));
    if (angle < 0.035) return Infinity;
    const width = Math.min(routeDistance(...before, ...point), routeDistance(...point, ...after), 2 * span);
    return Math.sqrt(grip * Math.max(1.1, width * METRES_PER_WORLD_UNIT / (2 * Math.sin(angle / 2))));
}

export function stepSurfaceConvoyRoute(state, c, dt, stopClearance = 0) {
    if (!c.waypoints?.length) return 'blocked';
    if (!(dt > 0)) return 'moving';
    const sea = c.mode === 'sea';
    const raster = sea ? getBaseMapRaster(state.campaignMap) : null;
    if (sea && !raster) return 'blocked';
    const plan = getRoutePlan(c, raster, stopClearance);
    const { points, last, stop } = plan;
    if (plan.index > last) {
        c.vx = c.vy = c.moveSpeedRatio = 0;
        return 'arrived';
    }
    let index = Math.min(last, plan.index);
    const cruise = c.speed * Math.sqrt(W * H) * METRES_PER_WORLD_UNIT;
    const brake = sea ? 1.55 : 1.75;
    const acceleration = sea ? 0.96 : 1.25;
    const grip = sea ? 0.95 : 1.25;
    const halfSpan = metresToWorld(sea ? (c.eraIndex <= 1 ? 2.5 : 5.5) : 3.5);
    const yaw = c.yaw ?? routeHeading(c.x, c.y, ...points[index]);
    const speed = movementSpeedMetres(c.vx || 0, c.vy || 0);
    let remain = routeDistance(c.x, c.y, ...points[index]);
    let target = cruise;
    let preview = remain;
    for (let i = index; i <= last; i += 1) {
        if (i === last) {
            // Reserve this tick's trapezoidal travel as well as the braking
            // distance after the tick; otherwise arrival cuts off momentum.
            const remaining = Math.max(0, preview - stop) * METRES_PER_WORLD_UNIT;
            const half = brake * dt / 2;
            const safe = Math.sqrt(Math.max(0, half * half + 2 * brake * remaining - brake * speed * dt)) - half;
            target = Math.min(target, Math.max(0, safe));
        } else {
            target = Math.min(target, Math.sqrt(cornerSpeed(points, i, grip, halfSpan) ** 2 + 2 * brake * preview * METRES_PER_WORLD_UNIT));
            preview += routeDistance(...points[i], ...points[i + 1]);
            if (preview > metresToWorld(cruise * cruise / (2 * brake) + 2)) break;
        }
    }
    const nextSpeed = approachSpeed(speed, target, acceleration, brake, dt);
    let budget = metresToWorld((speed + nextSpeed) * 0.5 * dt);
    let moved = 0;
    let heading = yaw;
    while (budget > 1e-8) {
        const [gx, gy] = points[index];
        remain = routeDistance(c.x, c.y, gx, gy);
        const allowed = Math.max(0, remain - (index === last ? stop : 0));
        if (allowed > 1e-8) {
            const step = Math.min(allowed, budget);
            const x = c.x + (gx - c.x) * step / remain;
            const y = c.y + (gy - c.y) * step / remain;
            if (sea && !hasClearSeaLineOnRaster(raster, c.x, c.y, x, y, 0)) {
                c.vx = c.vy = c.moveSpeedRatio = 0;
                plan.wait += dt;
                if (plan.wait < 0.5) return 'moving';
                if (!hasClearSeaLineOnRaster(raster, c.x, c.y, c.x, c.y, 0)) return 'blocked';
                const alternate = findContinuousSeaPath(state.campaignMap, c.x, c.y, ...points[last]);
                if (!alternate.ok) return 'blocked';
                c.waypoints = alternate.waypoints;
                c.waypointIdx = 1;
                return 'moving';
            }
            heading = routeHeading(c.x, c.y, x, y);
            c.x = x;
            c.y = y;
            budget -= step;
            moved += step;
        }
        if (index === last || budget <= 1e-8) break;
        index += 1;
    }
    plan.index = index;
    plan.wait = 0;
    c.waypointIdx = index;
    const arrived = index === last && routeDistance(c.x, c.y, ...points[last]) - stop <= ROUTE_TOLERANCE
        && (moved < 1e-8 || nextSpeed <= brake * dt + 1e-4);
    const tangent = routeTangent(points, index, c.x, c.y, halfSpan, heading);
    const maxTurn = dt * Math.min(sea ? 0.54 : 0.72, grip / Math.max(0.1, speed, nextSpeed));
    const error = signedAngle(tangent - yaw);
    c.yaw = signedAngle(yaw + Math.max(-maxTurn, Math.min(maxTurn, error)));
    const actualSpeed = arrived ? 0 : Math.min(nextSpeed, moved * METRES_PER_WORLD_UNIT / dt + acceleration * dt * 0.5);
    [c.vx, c.vy] = groundSpeedToPlane(actualSpeed, heading);
    c.moveSpeedRatio = actualSpeed / Math.max(cruise, 0.01);
    if (sea) {
        const lateral = actualSpeed * signedAngle(c.yaw - yaw) / dt;
        const heel = Math.max(-0.22, Math.min(0.22, Math.atan(lateral / 9.81)));
        c.roll = (c.roll || 0) + (heel - (c.roll || 0)) * Math.min(1, 3.3 * dt);
    }
    return arrived ? 'arrived' : 'moving';
}
