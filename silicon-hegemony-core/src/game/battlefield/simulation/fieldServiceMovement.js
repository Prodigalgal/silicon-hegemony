import { metresToWorld } from '../../physicalScale.js';
import { findContinuousLandPath, hasClearLandLine } from '../continuousPathfinding.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { getSiteNavigation, getSiteRouteGuide } from '../navigation/siteNavigation.js';
import { interactionSpeed, movementDistanceMetres } from '../unitLocomotion.js';

const navigationState = new WeakMap();

export function getFieldServiceTarget(sim, state, unit, target, job, clearance = 0.36) {
    const x = sim.x[unit], y = sim.y[unit];
    let goal = target;
    if (!hasClearLandLine(state.campaignMap, x, y, ...target, 0)) {
        if (!job.path || sim.simTimeSec >= (job.repathAt ?? 0)) {
            const route = findContinuousLandPath(state.campaignMap, x, y, ...target, { maxExpansions: 3600 });
            job.path = route.ok ? route.waypoints : [];
            job.waypoint = 1;
            job.repathAt = sim.simTimeSec + 2;
        }
        goal = job.path[job.waypoint];
        if (!goal) return null;
        if (routeDistance(x, y, ...goal) < metresToWorld(0.35)) {
            job.waypoint += 1;
            goal = job.path[job.waypoint] ?? target;
        }
    }
    let navigation = navigationState.get(job);
    if (!navigation) {
        navigation = {};
        navigationState.set(job, navigation);
    }
    return getSiteRouteGuide(getSiteNavigation(state), navigation, x, y, ...goal, metresToWorld(clearance), sim.simTimeSec) ?? goal;
}

export function moveFieldServiceUnit(sim, state, unit, target, speed, dt, job, stop = 0, minimum = 0.12, facing = null) {
    const x = sim.x[unit], y = sim.y[unit];
    if (routeDistance(x, y, ...target) <= Math.max(stop, metresToWorld(minimum))) {
        sim.vx[unit] = sim.vy[unit] = 0;
        return true;
    }
    const goal = dt > 0 && getFieldServiceTarget(sim, state, unit, target, job);
    if (!goal) {
        sim.vx[unit] = sim.vy[unit] = 0;
        return false;
    }
    const distance = routeDistance(x, y, ...goal);
    const pace = interactionSpeed(sim, unit, speed, movementDistanceMetres(target[0] - x, target[1] - y));
    const ratio = Math.min(1, metresToWorld(pace) * dt / Math.max(1e-7, distance));
    sim.vx[unit] = (goal[0] - x) * ratio / dt;
    sim.vy[unit] = (goal[1] - y) * ratio / dt;
    sim.x[unit] += sim.vx[unit] * dt;
    sim.y[unit] += sim.vy[unit] * dt;
    sim.yaw[unit] = facing ?? routeHeading(x, y, ...goal);
    return false;
}
