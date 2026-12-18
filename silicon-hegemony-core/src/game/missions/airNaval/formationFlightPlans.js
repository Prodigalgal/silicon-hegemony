import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getAirfieldRunwayFootprint } from '../../sovereignty/worldSiteGeometry.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { getAirfieldApron, getPreferredRunwayHeading } from '../../sovereignty/sites/airfieldApronGeometry.js';
import {
    curvedCourseLeg, offsetInPlane, planeDistanceMetres, planeHeading, reverseCourseHeading, straightCourseLeg,
} from '../../battlefield/navigation/planarCourse.js';
import { findAirTurnCourse, courseStaysInAirspace } from './airTurnCourse.js';
import { assembleFlight, FLIGHT_PHASES as PHASE, sampleFormationFlight, travelPhase } from './flightTimeline.js';
import { timeCourse } from './courseTiming.js';
import { buildFixedWingTaxi } from './fixedWingTaxiCourse.js';

const pointOf = ({ planeX, planeY }) => [planeX, planeY];
const poseAt = ([planeX, planeY], yaw) => ({ planeX, planeY, yaw });
const signedAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const takeoffDistance = (profile) => profile.takeoffSpeed ** 2 / (2 * profile.rollAcceleration);
const brakeDistance = (profile) => profile.approachSpeed ** 2 / (2 * profile.braking);
const turnSpace = (profile) => 3.15 * profile.groundTurnRadius + 5;

export function minimumAirfieldRunwayMetres(profile) {
    if (profile.vertical) return 0;
    return Math.ceil(turnSpace(profile) + Math.max(takeoffDistance(profile) + 16, brakeDistance(profile) + 24));
}

export function airfieldHasRunwayForProfile(site, profile) {
    return Boolean(getAirfieldRunwayFootprint(site)
        && site.runway.length * METRES_PER_WORLD_UNIT >= minimumAirfieldRunwayMetres(profile));
}

export function fixedWingStand(site, profile) {
    if (!getAirfieldRunwayFootprint(site)) return null;
    const { x, y, length } = site.runway;
    const heading = getPreferredRunwayHeading(site.runway);
    return poseAt(offsetInPlane([x, y], heading, turnSpace(profile) - length * METRES_PER_WORLD_UNIT * 0.5), heading);
}

function terrainMetres(raster, x, y) {
    const col = Math.max(0, Math.min(raster.width - 1, Math.floor(x * raster.width)));
    const row = Math.max(0, Math.min(raster.height - 1, Math.floor(y * raster.height)));
    const i = row * raster.width + col;
    if (raster.regionGrid[i] < 0) return 0;
    const elevation = Math.max(0, (raster.elevationGrid?.[i] ?? 0.45) - 0.34);
    const rise = Math.min(5.25, Math.min(elevation, 0.38) * 0.56 + Math.max(0, elevation - 0.38) ** 1.12 * 1.52);
    return (0.7 + rise) * METRES_PER_WORLD_UNIT;
}

function corridorIsClear(plan, raster, runwayGrade) {
    for (let time = 0.3; time < plan.totalSec; time += 0.3) {
        const pose = sampleFormationFlight(plan, time);
        if (pose.onGround) continue;
        const height = terrainMetres(raster, pose.planeX, pose.planeY);
        const grade = runwayGrade + (plan.gradeDelta ?? 0) * (pose.datumBlend ?? 0);
        if (height > grade + pose.altitudeMetres + 1.4) return false;
    }
    return true;
}

function cruiseAltitude(profile, outbound, inbound, departureHeight, arrivalHeight, afterDeparture) {
    const durationSec = outbound.durationSec + inbound.durationSec;
    const height = Math.min(profile.cruiseHeight,
        departureHeight + profile.climbRate * durationSec * 0.45 / 1.5,
        arrivalHeight + profile.sinkRate * durationSec * 0.45 / 1.5);
    return { startSec: afterDeparture, durationSec, initial: departureHeight, final: arrivalHeight, height,
        climbSec: Math.max(0, (height - departureHeight) * 1.5 / profile.climbRate),
        descentSec: Math.max(0, (height - arrivalHeight) * 1.5 / profile.sinkRate) };
}

export function airfieldGroundCourse(site, profile, raster, parkingBay = 1) {
    if (!airfieldHasRunwayForProfile(site, profile) || !raster) return null;
    const apron = getAirfieldApron(site.runway);
    const taxi = apron && parkingBay != null ? buildFixedWingTaxi(apron, parkingBay, profile) : null;
    if (apron && parkingBay != null && !taxi) return null;
    const runwayStart = taxi?.runwayStart ?? fixedWingStand(site, profile);
    const available = site.runway.length * METRES_PER_WORLD_UNIT - (taxi ? apron.inset : turnSpace(profile));
    const start = pointOf(runwayStart);
    const heading = runwayStart.yaw;
    const gradeSamples = Array.from({ length: 13 }, (_, i) => offsetInPlane(start, heading, available * i / 12));
    return {
        siteId: site.id, datum: [site.runway.x, site.runway.y],
        grade: Math.max(...gradeSamples.map(([x, y]) => terrainMetres(raster, x, y))),
        start, stand: taxi?.stand ?? runwayStart, heading, lift: offsetInPlane(start, heading, takeoffDistance(profile)),
        climbLength: available - takeoffDistance(profile) + 28, touchdown: offsetInPlane(start, heading, available - 21),
        arrivalYaw: heading + Math.PI, stop: start, departure: taxi?.departure ?? [],
        arrival: taxi?.arrival ?? runwayTurnaround(start, heading, profile), groundReturn: taxi?.groundReturn,
    };
}

export function buildFixedWingFlight(site, campaignMap, target, profile, parkingBay = 1) {
    const raster = getBaseMapRaster(campaignMap);
    const ground = airfieldGroundCourse(site, profile, raster, parkingBay);
    return ground && planFixedWingRoute(raster, profile, ground, ground, target);
}

// A sortie flies through its objective. A station transfer flies directly from
// the climb exit to the approach and never creates a combat encounter.
export function planFixedWingRoute(raster, profile, from, to, target = null) {
    if (!raster || !from || !to || (!target && from.siteId === to.siteId)) return null;
    const speeds = from.airborneStart ? [from.airborneStart.speedMetres] : new Set([profile.cruise, profile.maneuverSpeed ?? profile.cruise]);
    for (const speed of speeds) {
        const plan = planWithCruiseSpeed(raster, profile, from, to, target, speed);
        if (plan) return plan;
    }
    return null;
}

function departurePhases(from, profile, speed) {
    if (from.airborneStart) return { entry: from.airborneStart, phases: [],
        height: from.airborneStart.altitudeMetres, duration: 0 };
    const { start, heading, lift, departure } = from;
    const climbLength = Math.max(from.climbLength, (speed ** 2 - profile.takeoffSpeed ** 2) / (2 * profile.airAcceleration));
    const entry = poseAt(offsetInPlane(lift, heading, climbLength), heading);
    const roll = travelPhase(PHASE.TAKEOFF_ROLL, [straightCourseLeg(start, lift)], 0, profile.takeoffSpeed,
        { onGround: true, rotate: true });
    const climb = travelPhase(PHASE.CLIMB, [straightCourseLeg(lift, pointOf(entry))], profile.takeoffSpeed, speed);
    climb.toHeight = Math.min(21, climb.durationSec * profile.climbRate / 1.5);
    const phases = [...departure, roll, climb];
    return { entry, phases, height: climb.toHeight, duration: phases.reduce((total, phase) => total + phase.durationSec, 0) };
}

function planWithCruiseSpeed(raster, profile, from, to, target, speed) {
    const { stand, start } = from;
    const { touchdown, stop, arrival, arrivalYaw } = to;
    const departure = departurePhases(from, profile, speed);
    const { entry } = departure;
    const approachLength = Math.max(176, (speed ** 2 - profile.approachSpeed ** 2) / (2 * profile.airAcceleration));
    const finalFix = poseAt(offsetInPlane(touchdown, arrivalYaw, -approachLength), arrivalYaw);
    const final = travelPhase(PHASE.FINAL, [straightCourseLeg(pointOf(finalFix), touchdown)], speed, profile.approachSpeed);
    final.fromHeight = Math.min(16, final.durationSec * profile.sinkRate / 1.5);
    final.flare = true;
    const rollout = travelPhase(PHASE.ROLLOUT, [straightCourseLeg(touchdown, stop)], profile.approachSpeed, 0, { onGround: true });
    const wingMargin = profile.dimensions[0] * 0.5 + 2;
    const climbLegs = departure.phases.at(-1)?.legs ?? [];
    if (!courseStaysInAirspace([...climbLegs, ...final.legs], wingMargin)) return null;
    const radius = speed ** 2 / (9.81 * Math.tan(profile.maxBank));
    const goalYaw = target ? planeHeading(start, target) : 0;
    const candidates = [];
    for (const deflection of target ? [0, 0.55, -0.55, 1.10, -1.10, 1.65, -1.65, Math.PI] : [0]) {
        const station = target ? poseAt(target, goalYaw + deflection) : finalFix;
        const outboundPath = findAirTurnCourse(entry, station, radius, wingMargin);
        const inboundPath = target && findAirTurnCourse(station, finalFix, radius, wingMargin);
        if (!outboundPath?.length || (target && !inboundPath?.length)) continue;
        if (from.holdTurns) {
            const circle = [1, -1].map((side) => curvedCourseLeg(pointOf(entry), entry.yaw, side * 2 * Math.PI, radius))
                .find((leg) => courseStaysInAirspace([leg], wingMargin));
            if (!circle) continue;
            outboundPath.unshift(...Array(from.holdTurns).fill(circle));
        }
        const outbound = travelPhase(PHASE.OUTBOUND, outboundPath, speed, speed, { highRoute: true });
        const inbound = target && travelPhase(PHASE.INBOUND, inboundPath, speed, speed, { highRoute: true });
        const gradeDelta = to.grade - from.grade;
        const highRoute = cruiseAltitude(profile, outbound, inbound || { durationSec: 0 }, departure.height,
            final.fromHeight + gradeDelta, departure.duration);
        if (highRoute.height < Math.max(departure.height, highRoute.final)) continue;
        const stages = [...departure.phases, outbound, ...(inbound ? [inbound] : []), final, rollout, ...arrival];
        candidates.push(assembleFlight(stages, {
            stand, siteId: from.siteId, profile, highRoute, groundDatum: from.datum, groundGrade: from.grade,
            ...(from.airborneStart && { airborneStart: from.airborneStart }),
            ...(!target && { transfer: true, endStand: to.stand, arrivalSiteId: to.siteId, endGroundDatum: to.datum, gradeDelta }),
            ...(from.groundReturn && { groundReturn: from.groundReturn }),
        }));
    }
    candidates.sort((a, b) => a.totalSec - b.totalSec);
    return candidates.find((plan) => corridorIsClear(plan, raster, from.grade)) ?? null;
}

function runwayTurnaround(start, heading, profile) {
    const course = timeCourse(reverseCourseHeading(start, heading + Math.PI, profile.groundTurnRadius), {
        cruise: 3.1, turningSpeed: 2.7, acceleration: 1.1, braking: 1.4,
    });
    return [{ phase: PHASE.TURNAROUND, course, durationSec: course.totalSec, onGround: true }];
}

function straightHelicopterPhase(phase, from, to, height, profile) {
    const course = timeCourse([straightCourseLeg(from, to)], { ...profile, turningSpeed: profile.cruise });
    return { phase, course, durationSec: course.totalSec, fromHeight: height, toHeight: height };
}

export function buildHelicopterFlight(campaignMap, stand, target, profile, siteId = null) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) return null;
    const start = pointOf(stand);
    const distance = planeDistanceMetres(start, target);
    if (distance < 1) return null;
    const heading = planeHeading(start, target);
    const departureYaw = signedAngle(heading - stand.yaw);
    const arrivalYaw = signedAngle(stand.yaw - heading - Math.PI);
    const terrainSampleCount = Math.ceil(distance / 9);
    let highest = terrainMetres(raster, ...start);
    for (let step = 1; step <= terrainSampleCount; step += 1) {
        highest = Math.max(highest, terrainMetres(raster, ...offsetInPlane(start, heading, distance * step / terrainSampleCount)));
    }
    const height = Math.max(profile.cruiseHeight, highest + 14 - terrainMetres(raster, ...start));
    const outbound = straightHelicopterPhase(PHASE.OUTBOUND, start, target, height, profile);
    const inbound = straightHelicopterPhase(PHASE.INBOUND, target, start, height, profile);
    const itinerary = [
        { phase: PHASE.SPOOL, point: start, yaw: stand.yaw, durationSec: profile.spoolSec, onGround: true },
        { phase: PHASE.VERTICAL_TAKEOFF, point: start, yaw: stand.yaw, yawTravel: departureYaw, toHeight: height,
            durationSec: 1.5 * Math.max(height / profile.climbRate, Math.abs(departureYaw) / profile.maxYawRate) },
        outbound,
        { phase: PHASE.HOVER, point: target, yaw: heading, yawTravel: Math.PI, fromHeight: height, toHeight: height,
            durationSec: 1.5 * Math.PI / profile.maxYawRate },
        inbound,
        { phase: PHASE.VERTICAL_LANDING, point: start, yaw: heading + Math.PI, yawTravel: arrivalYaw, fromHeight: height,
            durationSec: 1.5 * Math.max(height / profile.sinkRate, Math.abs(arrivalYaw) / profile.maxYawRate) },
        { phase: PHASE.SHUTDOWN, point: start, yaw: stand.yaw, durationSec: profile.shutdownSec, onGround: true },
    ];
    return assembleFlight(itinerary, { stand, profile, siteId, groundDatum: start });
}
