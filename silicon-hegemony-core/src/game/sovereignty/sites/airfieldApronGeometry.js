import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { PLANE_WIDTH_METRES, PLANE_HEIGHT_METRES, offsetInPlane } from '../../battlefield/navigation/planarCourse.js';

const APRON_SIZES = {
    light: { inset: 22, lane: 23, stand: 46, firstBay: 24, baySpacing: 33,
        turnRadius: 5.4, width: 16, length: 21 },
    heavy: { inset: 32.1, lane: 36, stand: 84, firstBay: 39, baySpacing: 65,
        turnRadius: 8.6, width: 38, length: 32 },
};

export function runwayForwardRoom(runway, heading) {
    const dx = Math.sin(heading), dy = Math.cos(heading);
    const room = (coord, axis, scale) => Math.abs(axis) < 1e-8 ? Infinity
        : (axis > 0 ? 1 - coord : coord) * scale / Math.abs(axis);
    return Math.min(room(runway.x, dx, PLANE_WIDTH_METRES), room(runway.y, dy, PLANE_HEIGHT_METRES));
}

export function getPreferredRunwayHeading(runway) {
    const forward = runway.yaw + Math.PI / 2;
    return runwayForwardRoom(runway, forward) >= runwayForwardRoom(runway, forward + Math.PI) ? forward : forward + Math.PI;
}

export function getAirfieldApron(runway) {
    const apron = runway?.apron;
    if (!Object.hasOwn(APRON_SIZES, apron?.size) || !Number.isInteger(apron.bays) || apron.bays < 1 || apron.bays > 6
        || !Number.isFinite(runway.x + runway.y + runway.yaw) || !(runway.length > 0 && runway.width > 0)) return null;
    const size = APRON_SIZES[apron.size];
    const heading = runway.yaw + Math.PI / 2 + (apron.reverse ? Math.PI : 0);
    const origin = offsetInPlane([runway.x, runway.y], heading, size.inset - runway.length * METRES_PER_WORLD_UNIT * 0.5);
    const lastBay = size.firstBay + (apron.bays - 1) * size.baySpacing;
    return { ...size, bays: apron.bays, origin, heading, side: apron.side < 0 ? -1 : 1, lastBay,
        start: -Math.max(size.lane / 2, size.turnRadius * 2.75) - 5,
        end: lastBay + (size.stand - size.lane) / 2 + size.length / 2 + 2,
        inside: runway.width * METRES_PER_WORLD_UNIT * 0.5 - 1.8, outside: size.stand + size.width * 0.5 + 2 };
}

export function apronPoint(apron, along, across) {
    return offsetInPlane(offsetInPlane(apron.origin, apron.heading, along), apron.heading + apron.side * Math.PI / 2, across);
}

export function apronParkingPose(apron, bay) {
    const [planeX, planeY] = apronPoint(apron, apron.firstBay + (bay - 1) * apron.baySpacing, apron.stand);
    return { planeX, planeY, yaw: apron.heading + Math.PI, parkingBay: bay };
}

export function apronPavingRectangle(apron, extraMetres = 0) {
    const center = apronPoint(apron, (apron.start + apron.end) * 0.5, (apron.inside + apron.outside) * 0.5);
    return [center[0], center[1], metresToWorld(apron.end - apron.start + 2 * extraMetres),
        metresToWorld(apron.outside - apron.inside + 2 * extraMetres), apron.heading - Math.PI / 2];
}
