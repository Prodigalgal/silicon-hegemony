import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { findContinuousLandPath, hasClearLandLine } from '../continuousPathfinding.js';
import { PLANE_WIDTH_METRES, PLANE_HEIGHT_METRES } from '../navigation/planarCourse.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint } from './settlementCargo.js';

export const WORK_WAREHOUSE_KINDS = new Set([SITE.MATERIAL_WAREHOUSE, SITE.SUPPLY_DEPOT, SITE.CITY]);
export const WORK_HAUL_RADIUS_METRES = 360;

export function workDistanceMetres(site, x, y) {
    return Math.hypot((site.planeX - x) * PLANE_WIDTH_METRES, (site.planeY - y) * PLANE_HEIGHT_METRES);
}

// Use the same terrain clearance as the pedestrian navigator. The A* length is
// in normalized map coordinates, so measure each leg on the actual rectangle.
export function workRouteMetres(map, from, x, y) {
    if (hasClearLandLine(map, from.planeX, from.planeY, x, y, 0.55)) return workDistanceMetres(from, x, y);
    const path = findContinuousLandPath(map, from.planeX, from.planeY, x, y, { maxExpansions: 9000 });
    if (!path.ok || path.waypoints.length < 2) return Infinity;
    let length = 0;
    for (let i = 1; i < path.waypoints.length; i++) {
        const [ax, ay] = path.waypoints[i - 1];
        const [bx, by] = path.waypoints[i];
        length += Math.hypot((bx - ax) * PLANE_WIDTH_METRES, (by - ay) * PLANE_HEIGHT_METRES);
    }
    return length;
}

export function canWalkToWorkSite(map, from, x, y) {
    return Number.isFinite(workRouteMetres(map, from, x, y));
}

// A controlled building may straddle a wilderness boundary. Only a real,
// reachable depot can serve that land. Never replace an existing town's stock.
export function resolveWorkTerritory(state, site, factionId, warehouses = null) {
    if (!site || !factionId) return null;
    const region = site.regionId ?? querySovereigntyAtPlane(state, site.planeX, site.planeY).regionId;
    const local = getSettlementCargoEndpoint(state, region);
    if (local?.territory.owner === factionId) return region;
    if (!state.pixelSandboxEnabled || !state.campaignMap || state.totalWarSandbox?.settlements?.byTerritoryId?.[region]
        || (state.territories?.[region]?.owner && state.territories[region].owner !== factionId)) return null;
    const control = querySovereigntyAtPlane(state, site.planeX, site.planeY);
    if (!control.isPassable || control.ownerFactionId !== factionId) return null;
    let closest = null;
    let shortest = WORK_HAUL_RADIUS_METRES;
    for (const source of warehouses ?? Object.values(state.worldSites?.byId ?? {})) {
        if (source.ownerFactionId !== factionId || !WORK_WAREHOUSE_KINDS.has(source.kind)) continue;
        const distance = workDistanceMetres(source, site.planeX, site.planeY);
        if (!(distance <= shortest)) continue;
        const depot = getOperationalSettlementWarehouse(state, source.id, factionId);
        if (!depot || !canWalkToWorkSite(state.campaignMap, source, site.planeX, site.planeY)) continue;
        shortest = distance;
        closest = depot.territory.id;
    }
    return closest;
}
