import { getFactionEraIndex } from '../../eraCatalog.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { findContinuousLandPath, hasClearLandLine } from '../continuousPathfinding.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { firstSiteAlongRoute, getSiteNavigation } from '../navigation/siteNavigation.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { detachEquipmentCrew } from '../simulation/equipmentCrew.js';
import { getGroundRepairJob } from '../simulation/repairDamage.js';
import { checkAndReserveTransportVehicle } from '../transportFleet.js';
import { stepRoadConvoyRoute, validateRoadWaypointsOnDryLand } from './convoyRoadMotion.js';
import { assignTransportCrew, waitForTransportCrew } from './transportCrew.js';

const pullSpeed = 2.8;

function plan(state, start, end) {
    const planned = findContinuousLandPath(state.campaignMap, ...start, ...end, { maxExpansions: 8000 });
    return planned.ok && planned.waypoints.length > 1 && validateRoadWaypointsOnDryLand(state.campaignMap, planned.waypoints)
        ? planned.waypoints : null;
}

function useRoute(convoy, waypoints) {
    convoy.waypoints = waypoints;
    convoy.waypointIdx = 1;
    [convoy.targetX, convoy.targetY] = waypoints.at(-1);
}

export function dispatchRepairRecovery(sim, state, repair, site, entry, vehicle) {
    if (sim.convoys.length >= 52) return false;
    const factionId = site.ownerFactionId;
    const reserve = checkAndReserveTransportVehicle(sim, state, factionId, 'road');
    if (!reserve.ok) return false;
    const route = plan(state, entry, [sim.x[vehicle], sim.y[vehicle]]);
    if (!route) return false;
    const eraIndex = getFactionEraIndex(state.factions[factionId], 3);
    const scale = (eraIndex <= 1 ? Math.sqrt(W * H) : 151) * METRES_PER_WORLD_UNIT;
    const [x, y] = route[0];
    const yaw = routeHeading(x, y, ...route[1]);
    const convoy = { id: sim.nextConvoyId++, factionId, factionIdx: sim.factionIdx[vehicle], eraIndex,
        mode: 'road', purpose: 'repair_recovery', status: 'pickup', cargoKind: 'repair', cargoScale: 1,
        x, y, prevX: x, prevY: y, originX: x, originY: y, yaw, prevYaw: yaw, vx: 0, vy: 0,
        hp: 128, maxHp: 128, speed: (eraIndex <= 1 ? 3.3 : 8.0) / scale, towSpeed: pullSpeed / scale,
        vehicleReserved: true, startedAt: sim.simTimeSec, recoveryTarget: vehicle, recoveryUid: repair.uid,
        recoverySiteId: site.id, recoveryBay: entry };
    useRoute(convoy, route);
    assignTransportCrew(sim, convoy, reserve.requiresCrew, null);
    sim.convoys.push(convoy);
    repair.phase = 'recovery';
    repair.convoyId = convoy.id;
    sim.summaryRevision += 1;
    return true;
}

function releaseTow(sim, state, convoy, index, repair, delivered = false) {
    sim.convoys.splice(index, 1);
    if (convoy.crewKey) detachEquipmentCrew(sim, state, convoy.crewKey);
    if (repair) {
        repair.convoyId = null;
        repair.phase = delivered ? 'workshop' : 'awaiting';
        repair.resumeAt = sim.simTimeSec + (delivered ? 1.5 : 8);
        repair.siteId = delivered ? convoy.recoverySiteId : repair.siteId;
    }
    sim.summaryRevision += 1;
}

function pullVehicle(sim, state, convoy, index, dt) {
    const target = convoy.recoveryTarget;
    const nose = [convoy.x, convoy.y];
    const x = sim.x[target], y = sim.y[target];
    const length = routeDistance(x, y, ...nose);
    const body = getGroundUnitDimensions(sim.role[target], sim.unitEra[target]);
    const slack = convoy.towSlack;
    const advance = Math.min(metresToWorld(pullSpeed) * dt, Math.max(0, length - slack));
    const fraction = advance / Math.max(1e-6, length);
    const end = [x + (nose[0] - x) * fraction, y + (nose[1] - y) * fraction];
    if (advance > 0 && (!hasClearLandLine(state.campaignMap, x, y, ...end, 0)
        || firstSiteAlongRoute(getSiteNavigation(state), x, y, ...end, body.radius * 0.53))) {
        [convoy.x, convoy.y, convoy.yaw] = [convoy.prevX, convoy.prevY, convoy.prevYaw];
        convoy.vx = convoy.vy = 0;
        convoy.towBlocked = (convoy.towBlocked ?? 0) + dt;
        if (convoy.towBlocked > 2.4) releaseTow(sim, state, convoy, index, getGroundRepairJob(sim, target));
        return false;
    }
    convoy.towBlocked = 0;
    if (advance > 0) {
        sim.vx[target] = (end[0] - x) / dt;
        sim.vy[target] = (end[1] - y) / dt;
        sim.x[target] = end[0];
        sim.y[target] = end[1];
        sim.yaw[target] = routeHeading(x, y, ...nose);
    } else sim.vx[target] = sim.vy[target] = 0;
    return true;
}

export function stepRepairRecovery(sim, state, convoy, index, dt) {
    if (convoy.purpose !== 'repair_recovery') return false;
    const target = convoy.recoveryTarget;
    const repair = getGroundRepairJob(sim, target);
    const site = state.worldSites.byId[convoy.recoverySiteId];
    if (!repair || !sim.alive[target] || repair.uid !== convoy.recoveryUid || sim.factionIdx[target] !== convoy.factionIdx
        || site?.status !== 'operational' || site.ownerFactionId !== convoy.factionId || sim.simTimeSec - convoy.startedAt > 180) {
        releaseTow(sim, state, convoy, index, repair);
        return true;
    }
    if (waitForTransportCrew(sim, state, convoy)) return true;
    if (convoy.status === 'pickup') {
        const result = stepRoadConvoyRoute(state, convoy, dt, { stopWorldDist: metresToWorld(5.6) });
        if (result === 'unreachable') releaseTow(sim, state, convoy, index, repair);
        if (result === 'arrived') {
            const route = plan(state, [convoy.x, convoy.y], convoy.recoveryBay);
            if (!route || routeDistance(convoy.x, convoy.y, sim.x[target], sim.y[target]) > metresToWorld(10)) {
                releaseTow(sim, state, convoy, index, repair);
                return true;
            }
            convoy.towSlack = Math.min(metresToWorld(6.8), routeDistance(convoy.x, convoy.y, sim.x[target], sim.y[target]));
            convoy.status = 'enroute';
            convoy.speed = convoy.towSpeed;
            repair.phase = 'tow';
            useRoute(convoy, route);
        }
    } else {
        const result = stepRoadConvoyRoute(state, convoy, dt, { stopWorldDist: metresToWorld(1.8), speedFactor: 0.88 });
        if (!pullVehicle(sim, state, convoy, index, dt)) return true;
        if (result === 'unreachable' || result === 'arrived') releaseTow(sim, state, convoy, index, repair, result === 'arrived');
    }
    return true;
}
