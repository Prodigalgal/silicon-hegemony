import {
    PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H, offsetInPlane, planeDistanceMetres, planeHeading,
    sampleCourseLeg, curvedCourseLeg, straightCourseLeg,
} from '../../battlefield/navigation/planarCourse.js';

const TAU = Math.PI * 2;
const turnDelta = (from, to, side) => (((side * (to - from)) % TAU + TAU) % TAU) * side;
const pointOf = ({ planeX, planeY }) => [planeX, planeY];

function tangentCourses(from, to, radius) {
    const candidates = [];
    for (const entry of [-1, 1]) {
        const first = offsetInPlane(pointOf(from), from.yaw + Math.PI / 2, radius * entry);
        for (const exit of [-1, 1]) {
            const last = offsetInPlane(pointOf(to), to.yaw + Math.PI / 2, radius * exit);
            const separation = planeDistanceMetres(first, last);
            if (separation < 1e-6) {
                if (entry === exit) candidates.push([curvedCourseLeg(pointOf(from), from.yaw, turnDelta(from.yaw, to.yaw, entry), radius)]);
                continue;
            }
            const centerHeading = planeHeading(first, last);
            const cross = (exit - entry) * radius / separation;
            if (Math.abs(cross) < 1 - 1e-8) {
                const heading = centerHeading - Math.asin(cross);
                const a = offsetInPlane(first, heading + Math.PI / 2, -radius * entry);
                const b = offsetInPlane(last, heading + Math.PI / 2, -radius * exit);
                candidates.push([
                    curvedCourseLeg(pointOf(from), from.yaw, turnDelta(from.yaw, heading, entry), radius),
                    straightCourseLeg(a, b),
                    curvedCourseLeg(b, heading, turnDelta(heading, to.yaw, exit), radius),
                ]);
            }
            if (entry !== exit || separation >= 4 * radius) continue;
            const center = [(first[0] + last[0]) * 0.5, (first[1] + last[1]) * 0.5];
            const offset = Math.sqrt(4 * radius ** 2 - separation ** 2 * 0.25);
            for (const side of [-1, 1]) {
                const middle = offsetInPlane(center, centerHeading + side * Math.PI / 2, offset);
                const a = [(first[0] + middle[0]) * 0.5, (first[1] + middle[1]) * 0.5];
                const b = [(last[0] + middle[0]) * 0.5, (last[1] + middle[1]) * 0.5];
                const yawA = planeHeading(a, first) - entry * Math.PI / 2;
                const yawB = planeHeading(b, last) - exit * Math.PI / 2;
                candidates.push([
                    curvedCourseLeg(pointOf(from), from.yaw, turnDelta(from.yaw, yawA, entry), radius),
                    curvedCourseLeg(a, yawA, turnDelta(yawA, yawB, -entry), radius),
                    curvedCourseLeg(b, yawB, turnDelta(yawB, to.yaw, exit), radius),
                ]);
            }
        }
    }
    return candidates;
}

export function courseStaysInAirspace(legs, wingMargin) {
    const padX = wingMargin / W, padY = wingMargin / H;
    return legs.every((leg) => {
        const checks = Math.max(1, Math.ceil(leg.length / 14));
        for (let i = 0; i <= checks; i += 1) {
            const { planeX, planeY } = sampleCourseLeg(leg, leg.length * i / checks);
            if (planeX < padX || planeX > 1 - padX || planeY < padY || planeY > 1 - padY) return false;
        }
        return true;
    });
}

export function findAirTurnCourse(from, to, radius, wingMargin) {
    let best = null;
    let shortest = Infinity;
    for (const path of tangentCourses(from, to, radius)) {
        const legs = path.filter(({ length }) => length > 1e-5);
        const distance = legs.reduce((length, leg) => length + leg.length, 0);
        if (distance < shortest && courseStaysInAirspace(legs, wingMargin)) {
            best = legs;
            shortest = distance;
        }
    }
    return best;
}
