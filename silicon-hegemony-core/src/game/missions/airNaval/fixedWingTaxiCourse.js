import { apronParkingPose, apronPoint } from '../../sovereignty/sites/airfieldApronGeometry.js';
import { curvedCourseLeg, offsetInPlane, reverseCourseHeading, sampleCourseLeg, straightCourseLeg } from '../../battlefield/navigation/planarCourse.js';
import { timeCourse } from './courseTiming.js';
import { FLIGHT_PHASES as PHASE } from './flightTimeline.js';

export function canUseApronBay(apron, profile) {
    return Boolean(apron && profile.dimensions[0] <= apron.width - 1 && profile.dimensions[2] <= apron.length - 1
        && profile.groundTurnRadius <= apron.turnRadius);
}

function endOf(leg) {
    const { planeX, planeY } = sampleCourseLeg(leg, leg.length);
    return [planeX, planeY];
}

export function lateralTaxiLegs(from, yaw, turn, radius, shift) {
    const turnIn = curvedCourseLeg(from, yaw, turn * Math.PI / 2, radius);
    const sideYaw = yaw + turn * Math.PI / 2;
    const turnEnd = endOf(turnIn);
    const straight = straightCourseLeg(turnEnd, offsetInPlane(turnEnd, sideYaw, shift - 2 * radius));
    return [turnIn, straight, curvedCourseLeg(endOf(straight), sideYaw, -turn * Math.PI / 2, radius)];
}

export function buildFixedWingTaxi(apron, bay, profile) {
    if (!canUseApronBay(apron, profile) || !(bay >= 1 && bay <= apron.bays)) return null;
    const stand = apronParkingPose(apron, bay);
    const along = apron.firstBay + (bay - 1) * apron.baySpacing;
    const back = apron.heading + Math.PI;
    const side = apron.side;
    const radius = profile.groundTurnRadius;
    const laneStart = apronPoint(apron, 0, apron.lane);
    const shift = apron.stand - apron.lane;
    const taxiOut = [
        ...lateralTaxiLegs([stand.planeX, stand.planeY], back, side, radius, shift),
        straightCourseLeg(apronPoint(apron, along - 2 * radius, apron.lane), laneStart),
    ];
    const lineUp = [curvedCourseLeg(laneStart, back, side * Math.PI, apron.lane / 2)];
    const laneExit = apronPoint(apron, along, apron.lane);
    const returnToBay = [
        straightCourseLeg(laneStart, laneExit),
        curvedCourseLeg(laneExit, apron.heading, side * Math.PI, shift / 2),
    ];
    const taxiMotion = profile.taxi;
    const travel = (phase, legs) => {
        const course = timeCourse(legs, taxiMotion);
        return { phase, onGround: true, durationSec: course.totalSec, course };
    };
    return { stand, runwayStart: { planeX: apron.origin[0], planeY: apron.origin[1], yaw: apron.heading },
        departure: [travel(PHASE.TAXI_OUT, taxiOut),
            { phase: PHASE.HOLD_SHORT, point: laneStart, yaw: back, durationSec: 2, onGround: true },
            travel(PHASE.LINE_UP, lineUp)],
        arrival: [travel(PHASE.TAXI_IN, [curvedCourseLeg(apron.origin, back, -side * Math.PI, apron.lane / 2), ...returnToBay])],
        groundReturn: travel(PHASE.TAXI_IN, [...reverseCourseHeading(laneStart, back, radius, side), ...returnToBay]),
    };
}
