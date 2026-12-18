import { markPendingRenderEntityDelta } from '../../../engine/renderDeltaTracker.js';
import { PLANE_WIDTH_METRES, planeDistanceMetres } from '../../battlefield/navigation/planarCourse.js';
import { ENTITY_STATES, VEHICLE_ENTITY_TYPES as TYPE } from '../../sandboxSchema/sandboxTypes.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getFormationProfile } from '../../formations/formationCatalog.js';
import { appendMissionEvent } from '../missionState.js';
import { AIR_BASE_RANGE_PLANE } from './theaterControl.js';
import { buildAirfieldParkingRoster, isOperationalAirfield } from './airfieldParking.js';
import { assignDeparture, flightReservations } from './airMissionMotion.js';
import { planFixedWingRoute } from './formationFlightPlans.js';
import { openAirfieldBay } from './carrierFlights.js';
import { deckGroundCourse, resolveCarrierDeck } from './carrierDeck.js';
import { assembleFlight, FLIGHT_PHASES as PHASE, sampleFormationFlight } from './flightTimeline.js';

const point = (pose) => [pose.planeX, pose.planeY];

function carrierExists(sandbox, aircraft, carrierId) {
    const hull = sandbox.entities.byId[carrierId];
    return hull?.type === TYPE.CARRIER && hull.factionId === aircraft.factionId && hull.hp > 0 && hull.state !== ENTITY_STATES.DEAD;
}

function loseAirframe(sandbox, aircraft, now, reason) {
    sandbox.entities.byId[aircraft.id] = { ...aircraft, state: ENTITY_STATES.DEAD, hp: 0, missionId: null,
        metadata: { ...aircraft.metadata, destroyedAtMs: now, lossReason: reason } };
    if (sandbox.render) markPendingRenderEntityDelta(sandbox.render, aircraft.id);
    appendMissionEvent(sandbox, { type: 'aircraft_lost', factionId: aircraft.factionId,
        territoryIds: [aircraft.territoryId], missionId: aircraft.missionId, occurredAtMs: now, message: reason });
}

export function reconcileParkedAircraft(sandbox, now) {
    for (const aircraft of Object.values(sandbox.entities.byId)) {
        const carrierId = aircraft.spatial?.carrierId;
        if (!carrierId || aircraft.hp <= 0 || aircraft.missionId || aircraft.type !== TYPE.CARRIER_FIGHTER) continue;
        if (!carrierExists(sandbox, aircraft, carrierId)) loseAirframe(sandbox, aircraft, now, '母舰损失，停放在甲板上的舰载机一并损失。');
    }
}

function approachUnavailable(state, aircraft, plan) {
    const arrival = plan.endStand ?? plan.stand;
    if (arrival.carrierId) return !carrierExists(state.totalWarSandbox, aircraft, arrival.carrierId);
    if (!plan.transfer) return false;
    const field = state.worldSites?.byId?.[plan.arrivalSiteId];
    return !isOperationalAirfield(field, aircraft.factionId) || state.territories[field.regionId]?.owner !== aircraft.factionId;
}

function alternatives(state, aircraft, plan, from, context) {
    const { campaignMap, totalWarSandbox: sandbox } = state;
    const profile = plan.profile;
    const choices = [];
    const origin = point(from.airborneStart);
    const maxRange = AIR_BASE_RANGE_PLANE * PLANE_WIDTH_METRES * getFormationProfile(aircraft.type).airRangeMultiplier;
    if (aircraft.spatial?.carrierId) {
        const carrier = resolveCarrierDeck(campaignMap, sandbox, aircraft.spatial.carrierId, aircraft.factionId);
        if (carrier?.available) {
            const ground = deckGroundCourse(carrier, aircraft.spatial.deckBay, profile);
            if (ground) choices.push({ ground, regionId: carrier.regionId, distance: planeDistanceMetres(origin, ground.datum) });
        }
    }
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!isOperationalAirfield(site, aircraft.factionId) || state.territories[site.regionId]?.owner !== aircraft.factionId) continue;
        const distance = planeDistanceMetres(origin, point(site));
        if (distance > maxRange) continue;
        const taken = context.bays.get(site.id) ?? new Set();
        const ground = openAirfieldBay(state, context.roster, site, profile, new Set(taken), context.raster, aircraft.id);
        if (ground) choices.push({ ground, regionId: site.regionId, distance });
    }
    return choices.filter((choice) => choice.distance <= maxRange)
        .sort((a, b) => a.distance - b.distance || a.ground.siteId.localeCompare(b.ground.siteId));
}

function planDiversion(state, aircraft, plan, elapsed, context) {
    const startSec = Math.max(elapsed, plan.highRoute.startSec);
    const current = sampleFormationFlight(plan, startSec);
    const height = current.altitudeMetres + (plan.gradeDelta ?? 0) * (current.datumBlend ?? 0);
    const from = { airborneStart: { ...current, altitudeMetres: height, datumBlend: 0 }, siteId: null,
        grade: plan.groundGrade ?? 0, datum: plan.groundDatum, stand: plan.stand };
    const launchAfterSec = plan.launchAfterSec + startSec;
    for (const { ground, regionId } of alternatives(state, aircraft, plan, from, context)) {
        // Only a feasible constant-radius holding pattern can delay an aircraft already aloft.
        for (let holdTurns = 0; holdTurns <= 4; holdTurns++) {
            const route = planFixedWingRoute(context.raster, plan.profile, { ...from, holdTurns }, ground);
            if (!route || assignDeparture(route, context.reservations, startSec - elapsed, true) == null) continue;
            if (!context.bays.has(ground.siteId)) context.bays.set(ground.siteId, new Set());
            context.bays.get(ground.siteId).add(ground.stand.parkingBay ?? 0);
            const diverted = { ...route, launchAfterSec, diverted: true, arrivalTerritoryId: regionId };
            if (elapsed >= startSec) return diverted;
            // Already committed to the takeoff roll. Preserve the original ground and climb stages.
            const prefix = plan.itinerary.filter((stage) => stage.startSec < startSec - 1e-7);
            return assembleFlight([...prefix, ...route.itinerary], { ...diverted,
                launchAfterSec: plan.launchAfterSec, airborneStart: null, siteId: plan.siteId,
                highRoute: { ...route.highRoute, startSec } });
        }
    }
    return null;
}

// Re-evaluate the landing platform before advancing time. An aborted transfer
// never resolves a combat objective and never parks an aircraft on a lost hull.
export function reconcileCarrierFlights(state, mission, now) {
    const plans = mission.metadata?.airFlightPlansById;
    if (!plans) return mission;
    const sandbox = state.totalWarSandbox;
    const clock = mission.progress * mission.metadata.durationMs / 1000;
    const grounded = new Set(mission.metadata.airGroundedUnitIds);
    const revised = {};
    let context;
    let changed = false;
    for (const [id, plan] of Object.entries(plans)) {
        const aircraft = sandbox.entities.byId[id];
        if (!plan.profile.carrierCapable || !(aircraft?.hp > 0) || aircraft.missionId !== mission.id) continue;
        const elapsed = clock - plan.launchAfterSec;
        const departed = plan.stand.carrierId;
        const lostSource = departed && !carrierExists(sandbox, aircraft, departed);
        const lostDestination = !grounded.has(id) && !plan.groundRecall && approachUnavailable(state, aircraft, plan);
        if (!lostSource && !lostDestination) continue;
        const pose = sampleFormationFlight(plan, grounded.has(id) ? 0 : elapsed);
        const arriving = [PHASE.ROLLOUT, PHASE.FOLD, PHASE.TAXI_IN, PHASE.TURNAROUND].includes(pose.phase)
            || elapsed >= plan.totalSec;
        if (lostSource && pose.onGround && (!arriving || plan.groundRecall)) {
            loseAirframe(sandbox, aircraft, now, '母舰损失，舰载机未能离开甲板。');
        } else if (!lostDestination) continue;
        else if (elapsed <= 0) grounded.add(id);
        else if (pose.onGround && arriving) loseAirframe(sandbox, aircraft, now, '降落后停机区域失效，舰载机损失。');
        else if (plan.groundReturn && elapsed <= plan.itinerary.find((stage) => stage.phase === PHASE.LINE_UP)?.startSec) {
            const beforeLineUp = plan.itinerary.slice(0, plan.itinerary.findIndex((stage) => stage.phase === PHASE.LINE_UP));
            revised[id] = assembleFlight([...beforeLineUp, plan.groundReturn], { ...plan, groundRecall: true });
        } else {
            context ??= { raster: getBaseMapRaster(state.campaignMap), bays: new Map(),
                roster: buildAirfieldParkingRoster(state.campaignMap, state.worldSites, sandbox),
                reservations: flightReservations(sandbox, new Set(mission.assignedEntityIds)) };
            const alternate = planDiversion(state, aircraft, plan, elapsed, context);
            if (alternate) revised[id] = alternate;
            else loseAirframe(sandbox, aircraft, now, '舰载机失去降落点，航程内没有可安全降落的备用机位。');
        }
        changed = true;
    }
    if (!changed) return mission;
    const flights = { ...plans, ...revised };
    const end = Math.max(clock, ...Object.entries(flights).map(([id, plan]) =>
        grounded.has(id) || !(sandbox.entities.byId[id]?.hp > 0) ? 0 : plan.launchAfterSec + plan.totalSec));
    const durationMs = Math.max(1, Math.ceil(end * 1000));
    const diverted = Object.values(revised).some((plan) => plan.diverted);
    const reason = diverted ? '降落点失效，舰载机已改飞备用起降点。' : '降落点失效，已中止飞行任务。';
    appendMissionEvent(sandbox, { type: 'air_recovery', missionId: mission.id, factionId: mission.factionId,
        territoryIds: mission.sourceTerritoryIds, occurredAtMs: now, message: reason });
    return { ...mission, progress: clock * 1000 / durationMs, metadata: {
        ...mission.metadata, durationMs, airRecovery: true, airRecoveryReason: reason,
        airGroundedUnitIds: [...grounded], airFlightPlansById: flights,
    } };
}
