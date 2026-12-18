import { LEGACY_SANDTABLE_WORLD_W, LEGACY_SANDTABLE_WORLD_H,
    METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../../physicalScale.js';

export const PLANE_WIDTH_METRES = SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT;
export const PLANE_HEIGHT_METRES = SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT;
const groundScale = SANDTABLE_WORLD_W / LEGACY_SANDTABLE_WORLD_W;

export function planeHeading(from, to) {
    return Math.atan2((to[0] - from[0]) * PLANE_WIDTH_METRES, (to[1] - from[1]) * PLANE_HEIGHT_METRES);
}

export function planeDistanceMetres(from, to) {
    return Math.hypot((to[0] - from[0]) * PLANE_WIDTH_METRES, (to[1] - from[1]) * PLANE_HEIGHT_METRES);
}

export function offsetInPlane(point, yaw, metres) {
    return [point[0] + Math.sin(yaw) * metres / PLANE_WIDTH_METRES, point[1] + Math.cos(yaw) * metres / PLANE_HEIGHT_METRES];
}

export function straightCourseLeg(from, to) {
    return { x: from[0], y: from[1], yaw: planeHeading(from, to), length: planeDistanceMetres(from, to), curvature: 0, groundScale };
}

export function curvedCourseLeg(from, yaw, angle, radius) {
    return { x: from[0], y: from[1], yaw, length: Math.abs(angle) * radius, curvature: Math.sign(angle) / radius, groundScale };
}

export function sampleCourseLeg(leg, metres) {
    const yaw = leg.yaw + leg.curvature * metres;
    const scale = leg.groundScale ?? 1;
    const width = LEGACY_SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT * scale;
    const height = LEGACY_SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT * scale;
    if (leg.curvature === 0) {
        return { planeX: leg.x + Math.sin(yaw) * metres / width, planeY: leg.y + Math.cos(yaw) * metres / height, yaw };
    }
    return {
        planeX: leg.x + (Math.cos(leg.yaw) - Math.cos(yaw)) / (leg.curvature * width),
        planeY: leg.y + (Math.sin(yaw) - Math.sin(leg.yaw)) / (leg.curvature * height),
        yaw,
    };
}

export function reverseCourseHeading(point, yaw, radius, side = 1) {
    const legs = [];
    for (const bend of [Math.PI / 3, -5 * Math.PI / 3, Math.PI / 3]) {
        const leg = curvedCourseLeg(point, yaw, bend * side, radius);
        legs.push(leg);
        const end = sampleCourseLeg(leg, leg.length);
        point = [end.planeX, end.planeY];
        yaw = end.yaw;
    }
    return legs;
}
