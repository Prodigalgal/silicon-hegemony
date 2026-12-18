import { metresToWorld, METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../continuousPathfinding.js';
import { firstSiteAlongRoute, getSiteNavigation, routeAroundSites } from '../navigation/siteNavigation.js';
import { planeDistanceMetres, offsetInPlane, planeHeading } from '../navigation/planarCourse.js';
import { routeDistance } from '../navigation/routeGeometry.js';

export const NEAR_PATIENT_METRES = 1;
const MEDIC_CLEARANCE = metresToWorld(0.38);
const ROUTE_TAIL_TOLERANCE = 0.12;

export function medicalRouteRevision(state) {
    return (state?.campaignMap?.sandboxTerrainRevision ?? 0) + ':' + (state?.worldSites?.structureRevision ?? state?.worldSites?.revision ?? 0);
}

export function medicalRoute(state, start, end, clearance = MEDIC_CLEARANCE, index = getSiteNavigation(state)) {
    const map = state.campaignMap;
    if (!isPassablePlanePoint(map, ...start) || !isPassablePlanePoint(map, ...end)) return null;
    if (planeDistanceMetres(start, end) < 0.025) return { metres: 0, waypoints: [start, end] };
    let land = [start, end];
    if (!hasClearLandLine(map, ...start, ...end, 0)) {
        const path = findContinuousLandPath(map, ...start, ...end, { maxExpansions: 6500, detailed: true });
        if (!path.ok || path.waypoints?.length < 2) return null;
        land = [start, ...path.waypoints.slice(1, -1), end];
    }
    const waypoints = [start];
    let length = 0;
    for (let i = 1; i < land.length; i += 1) {
        const from = land[i - 1], to = land[i];
        const obstacle = firstSiteAlongRoute(index, ...from, ...to, clearance);
        const leg = obstacle ? routeAroundSites(index, ...from, ...to, clearance, obstacle) : [from, to];
        // The shared site detour may end outside a solid destination. That is
        // a useful walking hint, but not evidence of reaching an exact door.
        if (!leg?.length || planeDistanceMetres(leg.at(-1), to) > ROUTE_TAIL_TOLERANCE) return null;
        for (let n = 1; n < leg.length; n += 1) {
            if (!hasClearLandLine(map, ...leg[n - 1], ...leg[n], 0)) return null;
            length += routeDistance(...leg[n - 1], ...leg[n]);
            waypoints.push(leg[n]);
        }
    }
    return { metres: length * METRES_PER_WORLD_UNIT, waypoints };
}

export function physicallyBesidePatient(state, start, patient, index = getSiteNavigation(state)) {
    return planeDistanceMetres(start, patient) <= NEAR_PATIENT_METRES + 0.02
        && hasClearLandLine(state.campaignMap, ...start, ...patient, 0)
        && !firstSiteAlongRoute(index, ...start, ...patient, 0);
}

export function medicalPatientRoute(state, start, patient, index = getSiteNavigation(state)) {
    if (!isPassablePlanePoint(state.campaignMap, ...patient)) return null;
    if (physicallyBesidePatient(state, start, patient, index)) return { metres: 0, waypoints: [start, start] };
    const direct = medicalRoute(state, start, patient, MEDIC_CLEARANCE, index);
    if (direct) return direct;
    const preferred = planeHeading(patient, start);
    let best = null;
    for (const angle of [0, .75, -.75, 1.55, -1.55, Math.PI]) {
        const contact = offsetInPlane(patient, preferred + angle, 0.72);
        if (!physicallyBesidePatient(state, contact, patient, index)) continue;
        const route = medicalRoute(state, start, contact, MEDIC_CLEARANCE, index);
        if (route && (!best || route.metres < best.metres)) best = route;
    }
    return best;
}
