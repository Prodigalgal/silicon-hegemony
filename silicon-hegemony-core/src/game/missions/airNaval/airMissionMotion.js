import { AIRCRAFT_MOTION_PROFILES } from '../../formations/physicalFormationProfiles.js';
import { isPhysicalStrategicUnit } from '../../formations/formationCatalog.js';
import { MISSION_STATUSES } from '../../sandboxSchema/sandboxTypes.js';
import { airfieldHasRunwayForProfile, buildFixedWingFlight, buildHelicopterFlight,
    minimumAirfieldRunwayMetres } from './formationFlightPlans.js';
import { FLIGHT_PHASES as PHASE, sampleFormationFlight } from './flightTimeline.js';
import { buildAirfieldParkingRoster } from './airfieldParking.js';
import { AIR_MISSION_MODES, normalizeAirMissionMode } from './theaterControl.js';
import { planCarrierFlight } from './carrierFlights.js';

const ACTIVE = new Set(['queued', 'preparing', 'running', 'paused']);
const runwayBufferSec = 3.5;

function runwayIntervals(plan) {
    if (plan.groundRecall) return [[0, plan.totalSec + runwayBufferSec]];
    const departureEnd = plan.itinerary.find((stage) => stage.phase === PHASE.OUTBOUND).startSec;
    const returnStart = plan.itinerary.find((stage) => stage.phase === (plan.profile.vertical ? PHASE.VERTICAL_LANDING : PHASE.FINAL)).startSec;
    const lineUp = plan.itinerary.find((stage) => stage.phase === PHASE.LINE_UP);
    const recallEnd = plan.groundReturn && lineUp ? lineUp.startSec + plan.groundReturn.durationSec : 0;
    return [[0, Math.max(departureEnd, recallEnd) + runwayBufferSec], [returnStart - runwayBufferSec, plan.totalSec + runwayBufferSec]];
}

function activeStripIntervals(plan) {
    if (plan.transfer || plan.stand.carrierId) return runwayIntervals(plan);
    const lineUp = plan.itinerary.find((stage) => stage.phase === PHASE.LINE_UP);
    if (!lineUp) return runwayIntervals(plan);
    const departure = plan.itinerary.find((stage) => stage.phase === PHASE.OUTBOUND).startSec;
    const approach = plan.itinerary.find((stage) => stage.phase === PHASE.FINAL).startSec;
    const taxi = plan.itinerary.find((stage) => stage.phase === PHASE.TAXI_IN);
    return [[lineUp.startSec, departure + runwayBufferSec],
        [approach - runwayBufferSec, taxi.startSec + taxi.course.legs[0].durationSec + runwayBufferSec]];
}

function tracks(plan, intervals = runwayIntervals(plan)) {
    return intervals.flatMap(([from, to], i) => {
        const site = i === 1 ? plan.arrivalSiteId ?? plan.siteId : plan.siteId;
        return site ? [{ key: site + (plan.profile.vertical ? ':pad' : ':runway'), from, to }] : [];
    });
}

function reserve(reservations, intervals, offset) {
    for (const { key, from, to } of intervals) {
        if (to + offset <= 0) continue;
        if (!reservations.has(key)) reservations.set(key, []);
        reservations.get(key).push([from + offset, to + offset]);
    }
}

export function flightReservations(sandbox, exclude = null) {
    const reservations = new Map();
    for (const mission of Object.values(sandbox?.missions?.byId ?? {})) {
        if (!ACTIVE.has(mission.status)) continue;
        const elapsed = mission.progress * (mission.metadata?.durationMs ?? 0) / 1000;
        for (const [entityId, plan] of Object.entries(mission.metadata?.airFlightPlansById ?? {})) {
            if (exclude?.has(entityId) || mission.metadata.airGroundedUnitIds?.includes(entityId) || !(sandbox.entities.byId[entityId]?.hp > 0)) continue;
            reserve(reservations, tracks(plan), plan.launchAfterSec - elapsed);
        }
    }
    return reservations;
}

export function assignDeparture(plan, reservations, earliest = 0, fixed = false) {
    const next = tracks(plan);
    let start = earliest;
    for (;;) {
        let later = start;
        for (const { key, from, to } of next) {
            for (const [a, b] of reservations.get(key) ?? []) {
                if (start + from < b - 1e-7 && start + to > a) later = Math.max(later, b - from);
            }
        }
        if (later <= start + 1e-7) break;
        if (fixed) return null;
        start = later;
    }
    reserve(reservations, next, start);
    return start;
}

export function planPhysicalAirMission(state, entityIds, targetTerritoryId, intent = {}) {
    const transfer = normalizeAirMissionMode(intent.airMission) === AIR_MISSION_MODES.TRANSFER;
    if (!state.pixelSandboxEnabled || !state.campaignMap) return transfer ? { error: '转场需要实体沙盘。' } : null;
    const target = state.campaignMap.regionsById?.[targetTerritoryId];
    const reservations = flightReservations(state.totalWarSandbox);
    const reservedBays = new Set();
    const flights = {};
    let parking = null;
    let minDurationMs = 0;
    for (const id of entityIds) {
        const entity = state.totalWarSandbox.entities.byId[id];
        if (!isPhysicalStrategicUnit(entity) || !AIRCRAFT_MOTION_PROFILES[entity.type]) {
            if (transfer) return { error: '请选择实体舰载机进行转场。' };
            continue;
        }
        parking ??= buildAirfieldParkingRoster(state.campaignMap, state.worldSites, state.totalWarSandbox);
        const station = parking.get(id);
        if (!station || !target) return { error: '当前驻地或目标缺少合适的起降位置。' };
        const { profile, site, stand, canDepart, aboard } = station;
        if (!aboard && !profile.vertical && !airfieldHasRunwayForProfile(site, profile)) {
            return { error: '该机型需要至少 ' + minimumAirfieldRunwayMetres(profile) + ' 米的可用跑道，当前驻地机场无法起降。' };
        }
        if (!stand || !canDepart) return { error: aboard ? '甲板未开放，请在母舰停稳后再起飞。'
            : '该机尚未分配到可用机位，请检查机场容量或机型所需的机位宽度。' };
        const destination = [target.planeX, target.planeY];
        const plan = aboard || transfer
            ? planCarrierFlight(state, entity, parking, { ...target, id: targetTerritoryId }, transfer ? intent.airStationId : null, reservedBays)
            : profile.vertical ? buildHelicopterFlight(state.campaignMap, stand, destination, profile, site?.id)
                : buildFixedWingFlight(site, state.campaignMap, destination, profile, stand.parkingBay ?? null);
        if (!plan) return { error: '当前机场和目标之间无法规划符合转弯与净空要求的往返航线。' };
        if (plan.error) return plan;
        const launchAfterSec = assignDeparture(plan, reservations);
        flights[id] = { ...plan, launchAfterSec };
        minDurationMs = Math.max(minDurationMs, Math.ceil((launchAfterSec + plan.totalSec) * 1000));
    }
    return minDurationMs > 0 ? { flights, minDurationMs } : null;
}

export function getAirMissionPose(entity, mission, progress = mission?.progress ?? 0) {
    const flight = mission?.metadata?.airFlightPlansById?.[entity?.id];
    if (!flight) return null;
    const elapsed = mission.metadata.airGroundedUnitIds?.includes(entity.id) ? 0
        : progress * (mission.metadata.durationMs ?? flight.totalSec * 1000) / 1000 - flight.launchAfterSec;
    const waiting = elapsed < 0 && !mission.metadata.airGroundedUnitIds?.includes(entity.id);
    return { ...sampleFormationFlight(flight, elapsed), ...(waiting && { phase: PHASE.WAITING_FOR_CLEARANCE }),
        secondsFromStation: elapsed - flight.onStationSec, elapsed };
}

export function getStrategicRunwayRemaining(state, siteId) {
    const missions = state?.totalWarSandbox?.missions?.byId;
    let seconds = 0;
    for (const mission of Object.values(missions ?? {})) {
        if (mission.status !== MISSION_STATUSES.RUNNING && mission.status !== MISSION_STATUSES.PAUSED) continue;
        const plans = mission.metadata?.airFlightPlansById;
        if (!plans) continue;
        const elapsed = mission.progress * mission.metadata.durationMs / 1000;
        for (const [id, plan] of Object.entries(plans)) {
            if (plan.profile.vertical || (plan.siteId !== siteId && plan.arrivalSiteId !== siteId) || mission.metadata.airGroundedUnitIds?.includes(id)
                || !(state.totalWarSandbox.entities.byId[id]?.hp > 0)) continue;
            const cursor = elapsed - plan.launchAfterSec;
            for (const { key, from, to: until } of tracks(plan, activeStripIntervals(plan))) {
                if (key !== siteId + ':runway') continue;
                if (cursor + runwayBufferSec >= from && cursor < until) seconds = Math.max(seconds, until - cursor);
            }
        }
    }
    return seconds;
}
