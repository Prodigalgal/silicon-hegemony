import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W, metresToWorld } from '../../physicalScale.js';
import { makeRectangularFootprint } from '../../sovereignty/worldSiteGeometry.js';
import { firstSiteAlongRoute, getSiteNavigation, routeAroundSites, withParkedVehicle } from '../navigation/siteNavigation.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { ROAD_LOADING } from './roadLoadingLayout.js';

export function parkedCargoFootprint({ vehicle: [x, y], scale, accessYaw: yaw, support, slot }) {
    const layout = ROAD_LOADING[support];
    // A box handler leans over the lowered board. Keep the toes outside the
    // plank but allow the upper body to approach the two rear stacks.
    const side = layout.halfWidth * scale, front = layout.front * scale, rear = (slot ? -layout.hingeZ : layout.rear) * scale;
    const centre = (front - rear) / 2;
    return makeRectangularFootprint(x + Math.sin(yaw) * centre / W, y + Math.cos(yaw) * centre / H,
        side * 2, front + rear, yaw);
}

// Include both the cab and the open tailgate in the local visibility graph. Save
// the actual turns, never the transient navigation index or its terrain cache.
export function cargoWalkRoute(state, handling, start, end) {
    if ((!handling.points.vehicle && handling.mode !== 'rail')
        || Math.hypot((start[0] - end[0]) * W, (start[1] - end[1]) * H) < metresToWorld(0.02)) return [end];
    const buildings = getSiteNavigation(state);
    const index = handling.points.vehicle ? withParkedVehicle(buildings ?? { buckets: [] },
        parkedCargoFootprint(handling.points), handling.parkingYardSiteId) : buildings;
    const radius = getGroundUnitDimensions(BATTLEFIELD_ROLES.WORKER).radius;
    const obstacle = firstSiteAlongRoute(index, ...start, ...end, radius);
    if (!obstacle) return [end];
    const route = routeAroundSites(index, ...start, ...end, radius, obstacle);
    if (!route) return null;
    const last = route.at(-1);
    if (last[0] !== end[0] || last[1] !== end[1]) return null;
    return route.slice(1);
}
