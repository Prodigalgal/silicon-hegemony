import { hasClearLineOnRaster } from '../continuousPathfinding.js';
import { UNIT_ORDER_MODES } from '../battlefieldCatalog.js';

const REUSE_SECONDS = 6;
const GOAL_TOLERANCE = 0.014;
const ENTRY_RADIUS = 0.032;
const ROUTE_LIMIT = 2;

export function terrainRouteMetrics(sim) {
    return sim._terrainRouteMetrics ??= { searches: 0, shared: 0, budgetWaits: 0, chokeWaits: 0 };
}

export function getCorpsRouteGroup(sim, unit) {
    if (sim._disableSharedCorpsRoutes) return null;
    const mode = sim.orderMode[unit];
    const id = sim.corpsId[unit];
    if (id < 0 || (mode !== UNIT_ORDER_MODES.CORPS_MARCH && mode !== UNIT_ORDER_MODES.RETREAT)) return null;
    const corps = sim.corpsById.get(id);
    if (!corps || !['advancing', 'engaging', 'retreating'].includes(corps.state)) return null;
    const leg = corps.waypoints?.[corps.waypointIdx];
    if (!leg) return null;
    const groups = sim._sharedTerrainRoutes ??= new WeakMap();
    const existing = groups.get(corps);
    if (existing?.leg === leg) return existing;
    const group = { leg, records: [], passages: new Map() };
    groups.set(corps, group);
    return group;
}

export function rememberCorpsTerrainRoute(group, path, tx, ty, now) {
    if (!group || path.length < 3) return;
    group.records.unshift({ path, tx, ty, expiresAt: now + REUSE_SECONDS });
    if (group.records.length > ROUTE_LIMIT) group.records.length = ROUTE_LIMIT;
}

export function findReusableCorpsTerrainRoute(group, raster, ux, uy, tx, ty, now) {
    if (!group || !raster) return null;
    for (const { path, expiresAt, tx: oldX, ty: oldY } of group.records) {
        if (expiresAt < now || Math.hypot(tx - oldX, ty - oldY) > GOAL_TOLERANCE) continue;
        const [endX, endY] = path.at(-1);
        const sameEndpoint = Math.hypot(endX - tx, endY - ty) <= 1e-8;
        if (!sameEndpoint && !hasClearLineOnRaster(raster, endX, endY, tx, ty, 0.82)) continue;
        const nearOrigin = Math.hypot(ux - path[0][0], uy - path[0][1]) <= ENTRY_RADIUS;
        for (let i = path.length - 2; i >= 1; i--) {
            const [x, y] = path[i];
            if ((Math.hypot(ux - x, uy - y) > ENTRY_RADIUS && !(i === 1 && nearOrigin))
                || !hasClearLineOnRaster(raster, ux, uy, x, y, 0.82)) continue;
            const waypoints = sameEndpoint ? path : [...path, [tx, ty]];
            return { tx, ty, idx: i, waypoints, shared: true };
        }
    }
    return null;
}

export function yieldAtSharedPassage(group, sim, raster, unit, ux, uy, route) {
    if (!group || !raster || !route.shared || route.idx + 1 >= route.waypoints.length) return false;
    const point = route.waypoints[route.idx];
    if (Math.hypot(ux - point[0], uy - point[1]) > 0.0018) return false;
    const next = route.waypoints[route.idx + 1];
    const yaw = Math.atan2(next[1] - point[1], next[0] - point[0]);
    const dx = Math.sin(yaw) * 0.0028, dy = Math.cos(yaw) * 0.0028;
    if (hasClearLineOnRaster(raster, point[0], point[1], point[0] + dx, point[1] - dy, 0.32)
        || hasClearLineOnRaster(raster, point[0], point[1], point[0] - dx, point[1] + dy, 0.32)) return false;
    const key = `${Math.round(point[0] * 560)}:${Math.round(point[1] * 560)}`;
    const passage = group.passages.get(key);
    const uid = sim.unitUid[unit];
    if (passage && passage.uid !== uid && passage.until > sim.simTimeSec) {
        terrainRouteMetrics(sim).chokeWaits += 1;
        return true;
    }
    if (!passage || passage.uid !== uid) group.passages.set(key, { uid, until: sim.simTimeSec + 0.21 });
    return false;
}
