import { findContinuousSeaPath } from '../../battlefield/navigation/continuousAStar.js';
import { getSeaClearanceRaster } from '../../battlefield/navigation/seaClearance.js';
import { hasClearSeaLineOnRaster } from '../../battlefield/navigation/terrainPassability.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { LEGACY_SANDTABLE_WORLD_W, METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import {
    PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H,
    planeDistanceMetres as distance, straightCourseLeg as line, curvedCourseLeg as arc, sampleCourseLeg as sampleNavalLeg,
    reverseCourseHeading,
} from '../../battlefield/navigation/planarCourse.js';
import { sampleCourseTime, timeCourse } from './courseTiming.js';

const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const clearance = (raster, x, y) => hasClearSeaLineOnRaster(raster, x, y, x, y, 0);

function coordinates(pose) {
    return [pose.planeX, pose.planeY];
}

function roundCourse(points, radius) {
    const edges = points.slice(1).map((point, i) => line(points[i], point)).filter((leg) => leg.length > 0.01);
    const headings = edges.map(({ yaw }) => yaw);
    const bends = headings.slice(1).map((yaw, i) => wrap(yaw - headings[i]));
    const trims = [0, ...bends.map((angle) => radius * Math.tan(Math.abs(angle) * 0.5)), 0];
    const legs = [];
    for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        const available = edge.length - trims[i] - trims[i + 1];
        if (available < 0.01) return null;
        const start = sampleNavalLeg(edge, trims[i]);
        legs.push({ ...edge, x: start.planeX, y: start.planeY, length: available });
        if (trims[i + 1] > 0.0001) {
            legs.push(arc(coordinates(sampleNavalLeg(edge, edge.length - trims[i + 1])), edge.yaw, bends[i], radius));
        }
    }
    return legs;
}

export function navalHullFits(raster, pose, profile) {
    const [beam, , length] = profile.dimensions;
    const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);
    const halfWidth = beam * 0.5 + 1.2;
    const halfLength = length * 0.5 + 1.2;
    const bowX = pose.planeX + sin * halfLength / W, bowY = pose.planeY + cos * halfLength / H;
    const sternX = pose.planeX - sin * halfLength / W, sternY = pose.planeY - cos * halfLength / H;
    const crossX = cos * halfWidth / W, crossY = -sin * halfWidth / H;
    const lineIsClear = (ax, ay, bx, by) => hasClearSeaLineOnRaster(raster, ax, ay, bx, by, 0);
    const rails = Math.ceil(2 * Math.hypot(crossX * raster.width, crossY * raster.height)) + 1;
    for (let i = 0; i <= rails; i += 1) {
        const factor = 2 * i / rails - 1;
        if (!lineIsClear(bowX + crossX * factor, bowY + crossY * factor,
            sternX + crossX * factor, sternY + crossY * factor)) return false;
    }
    return lineIsClear(bowX - crossX, bowY - crossY, bowX + crossX, bowY + crossY)
        && lineIsClear(sternX - crossX, sternY - crossY, sternX + crossX, sternY + crossY);
}

function legFits(raster, leg, profile) {
    const cellMetres = Math.min(W / raster.width, H / raster.height);
    const steps = Math.max(1, Math.ceil(leg.length / (cellMetres * 0.58)));
    for (let i = 0; i <= steps; i += 1) {
        if (!navalHullFits(raster, sampleNavalLeg(leg, leg.length * i / steps), profile)) return false;
    }
    return true;
}

export function findNavalBerth(campaignMap, x, y, profile, yaw) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster?.hasSea) return null;
    if (Number.isFinite(yaw) && navalHullFits(raster, { planeX: x, planeY: y, yaw }, profile)) return [x, y];
    const [beam, , length] = profile.dimensions;
    const buffered = getSeaClearanceRaster(raster, Math.hypot(beam, length) * 0.5 + 1.2);
    if (clearance(buffered, x, y)) return [x, y];
    const coastalSearchDistance = W * (290 / (LEGACY_SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT));
    const maxDistance = Math.max(coastalSearchDistance, length * 1.6);
    const { width, height, regionGrid } = buffered;
    let best = null;
    let bestDistance = maxDistance;
    const minRow = Math.max(0, Math.floor((y - maxDistance / H) * height));
    const maxRow = Math.min(height - 1, Math.floor((y + maxDistance / H) * height));
    const minCol = Math.max(0, Math.floor((x - maxDistance / W) * width));
    const maxCol = Math.min(width - 1, Math.floor((x + maxDistance / W) * width));
    for (let row = minRow; row <= maxRow; row += 1) {
        for (let col = minCol; col <= maxCol; col += 1) {
            if (regionGrid[row * width + col] >= 0) continue;
            const candidate = [(col + 0.5) / width, (row + 0.5) / height];
            const separation = distance(candidate, [x, y]);
            if (separation < bestDistance) {
                bestDistance = separation;
                best = candidate;
            }
        }
    }
    return best;
}

function reversalAt(raster, pose, profile) {
    // Three tangent arcs return to the same point facing the opposite way.
    // Try both sides using the same minimum turning radius.
    for (const sign of [1, -1]) {
        const legs = reverseCourseHeading(coordinates(pose), pose.yaw, profile.turnRadius, sign);
        if (legs.every((leg) => legFits(raster, leg, profile))) return legs;
    }
    return null;
}

function reverseLeg(leg) {
    const end = sampleNavalLeg(leg, leg.length);
    return { ...leg, x: end.planeX, y: end.planeY, yaw: end.yaw + Math.PI, curvature: -leg.curvature };
}

function buildRoundTrip(raster, outbound, station, profile) {
    const firstObstruction = outbound.findIndex((leg) => !legFits(raster, leg, profile));
    const lastCandidate = firstObstruction < 0 ? outbound.length - 1 : firstObstruction;
    const stride = profile.turnRadius * 0.18;
    const stationRange = Math.max(150, profile.turnRadius * 2.2);
    for (let i = lastCandidate; i >= 0; i -= 1) {
        const leg = outbound[i];
        for (let along = leg.length; along > 0.01; along -= stride) {
            const turnPoint = sampleNavalLeg(leg, along);
            if (distance(coordinates(turnPoint), station) > stationRange) continue;
            const arrival = { ...leg, length: along };
            if (i === firstObstruction && !legFits(raster, arrival, profile)) continue;
            const reversal = reversalAt(raster, turnPoint, profile);
            if (!reversal) continue;
            const approach = [...outbound.slice(0, i), arrival];
            const course = timeCourse([...approach, ...reversal, ...approach.reverse().map(reverseLeg)], profile);
            return { ...course, onStationSec: course.legs[i + 1].startSec };
        }
    }
    return null;
}

export function buildNavalVoyage(campaignMap, start, target, profile, yaw) {
    const raster = getBaseMapRaster(campaignMap);
    const berth = findNavalBerth(campaignMap, ...start, profile, yaw);
    const station = findNavalBerth(campaignMap, ...target, profile);
    if (!berth || !station) return null;
    if (distance(berth, station) < 1) {
        for (let heading = 0; heading < 2 * Math.PI; heading += Math.PI / 4) {
            for (const sign of [1, -1]) {
                const patrol = arc(berth, heading, 2 * Math.PI * sign, profile.turnRadius);
                if (legFits(raster, patrol, profile)) {
                    const course = timeCourse([patrol], profile);
                    return { ...course, onStationSec: course.totalSec * 0.5 };
                }
            }
        }
        return null;
    }
    const [beam] = profile.dimensions;
    const halfBeam = beam * 0.5;
    const navigable = getSeaClearanceRaster(raster, halfBeam + 2);
    const waypointCandidates = [station];
    for (const offset of [0.8, 1.65]) {
        const radius = offset * profile.turnRadius;
        for (let step = 0; step < 8; step += 1) {
            const angle = step * Math.PI / 4;
            const point = [station[0] + Math.sin(angle) * radius / W, station[1] + Math.cos(angle) * radius / H];
            if (clearance(navigable, ...point)) waypointCandidates.push(point);
        }
    }
    // An approach along the shore can fit even when the closest seaward point
    // leaves no room on its far side to turn the hull.
    for (const waypoint of waypointCandidates) {
        for (const clearanceMetres of [Math.max(halfBeam + 3, profile.turnRadius * 0.46), halfBeam + 2]) {
            const path = findContinuousSeaPath(campaignMap, ...berth, ...waypoint, { clearanceMetres, maxExpansions: 36000 });
            if (!path.ok) continue;
            const outbound = roundCourse(path.waypoints, profile.turnRadius);
            const course = outbound && buildRoundTrip(raster, outbound, station, profile);
            if (course) return course;
        }
    }
    return null;
}

export function recallNavalVoyage(campaignMap, course, progress, initialSpeed, profile) {
    const { leg, along } = sampleCourseTime(course, progress * course.totalSec);
    const index = course.legs.indexOf(leg);
    const pose = sampleNavalLeg(leg, along);
    const originalMetres = (course.originalMetres ?? 0) + leg.startMetres + along;
    const originalTurn = (course.originalTurn ?? 0) + leg.startTurn + leg.curvature * along;
    const tail = { ...leg, x: pose.planeX, y: pose.planeY, yaw: pose.yaw, length: leg.length - along };
    const finish = (parts) => {
        const result = timeCourse(parts.filter((part) => part.length > 1e-5), profile, initialSpeed);
        return result && { ...result, originalMetres, originalTurn };
    };
    if (progress * course.totalSec < course.onStationSec) {
        const raster = getBaseMapRaster(campaignMap);
        const onStationIndex = course.legs.findIndex((part) => part.startSec >= course.onStationSec - 1e-6);
        const outbound = course.legs.slice(0, onStationIndex);
        const stride = profile.turnRadius * 0.14;
        const minBrakingMetres = Math.max(0, (initialSpeed ** 2 - profile.turningSpeed ** 2) / (2 * profile.braking));
        let approachMetres = 0;
        for (let i = index; raster && i < outbound.length; i += 1) {
            const clearLeg = i === index ? tail : outbound[i];
            for (let travel = Math.max(1, minBrakingMetres - approachMetres); travel < clearLeg.length; travel += stride) {
                const reversal = reversalAt(raster, sampleNavalLeg(clearLeg, travel), profile);
                if (!reversal) continue;
                const lead = [...outbound.slice(0, i), { ...outbound[i], length: travel + (i === index ? along : 0) }];
                const shortened = finish([
                    ...(i === index ? [] : [tail, ...outbound.slice(index + 1, i)]),
                    { ...clearLeg, length: travel }, ...reversal, ...lead.reverse().map(reverseLeg),
                ]);
                if (shortened) return shortened;
            }
            approachMetres += clearLeg.length;
        }
    }
    return finish([tail, ...course.legs.slice(index + 1)]);
}

export function sampleNavalVoyage(course, progress, profile) {
    const { leg, along, speed } = sampleCourseTime(course, progress * course.totalSec);
    const pose = sampleNavalLeg(leg, along);
    const sailed = leg.startMetres + along;
    const depthLength = profile.dimensions[2] * 1.25;
    const remaining = course.totalMetres - sailed;
    const outboundMetres = sailed + (course.originalMetres ?? 0);
    const diveProgress = Math.max(0, Math.min(1, Math.min(outboundMetres, remaining) / depthLength));
    const depthMetres = profile.diveDepth * (0.5 - 0.5 * Math.cos(Math.PI * diveProgress));
    const diveSlope = profile.diveDepth * Math.sin(Math.PI * diveProgress) * Math.PI * 0.5 / depthLength;
    return {
        ...pose, travelledMetres: outboundMetres, speedMetres: speed,
        turn: (course.originalTurn ?? 0) + leg.startTurn + leg.curvature * along,
        turnRate: leg.curvature * speed, depthMetres,
        pitch: Math.atan(diveSlope) * (remaining < outboundMetres ? -1 : 1),
    };
}
