import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { routeDistance, routeHeading } from '../navigation/routeGeometry.js';
import { approachSpeed, groundSpeedToPlane, signedAngle } from '../simulation/groundVehicleMotion.js';
import { movementSpeedMetres } from '../unitLocomotion.js';

const BASE_PLANE_SCALE = Math.sqrt(W * H) * METRES_PER_WORLD_UNIT;
const MAX_LATERAL_ACCELERATION = 9.81 * Math.tan(0.52);

export function getFlightBank(aircraft, yawStep, dt) {
    const lateral = movementSpeedMetres(aircraft.vx || 0, aircraft.vy || 0) * yawStep / Math.max(0.02, dt);
    return Math.max(-0.52, Math.min(0.52, -Math.atan(lateral / 9.81)));
}

export function advanceAirLeg(aircraft, waypoint, planeCruiseSpeed, dt, runwayTrack) {
    if (!(dt > 0)) return 0;
    const [goalX, goalY] = waypoint;
    const distance = routeDistance(aircraft.x, aircraft.y, goalX, goalY) * METRES_PER_WORLD_UNIT;
    if (distance < 1e-6) return 0;
    const course = routeHeading(aircraft.x, aircraft.y, goalX, goalY);
    const before = Number.isFinite(aircraft.yaw) ? aircraft.yaw : course;
    const error = signedAngle(course - before);
    const recordedSpeed = movementSpeedMetres(aircraft.vx || 0, aircraft.vy || 0);
    const airspeed = recordedSpeed > 0.05 || aircraft.z < 0.014 ? recordedSpeed : BASE_PLANE_SCALE * planeCruiseSpeed;
    const curvature = 2 * Math.abs(Math.sin(error)) / Math.max(18, distance);
    const turnSpeed = runwayTrack ? Infinity : Math.sqrt(MAX_LATERAL_ACCELERATION / Math.max(0.001, curvature));
    const targetSpeed = Math.min(BASE_PLANE_SCALE * planeCruiseSpeed, turnSpeed);
    const speed = approachSpeed(airspeed, targetSpeed, 5.5, 6.5, dt);
    const turnRate = Math.min(0.46, MAX_LATERAL_ACCELERATION / Math.max(12.5, airspeed, speed));
    const yawStep = runwayTrack ? error : Math.sign(error) * Math.min(Math.abs(error), turnRate * dt);
    const mid = runwayTrack ? course : before + yawStep / 2;
    const halfTurn = runwayTrack ? 0 : yawStep * 0.5;
    const chord = Math.abs(halfTurn) < 1e-7 ? 1 : Math.sin(halfTurn) / halfTurn;
    const travel = Math.min(distance, (airspeed + speed) * 0.5 * dt * chord);
    const [dx, dy] = groundSpeedToPlane(travel, mid);
    aircraft.x += dx;
    aircraft.y += dy;
    aircraft.yaw = signedAngle(before + yawStep);
    [aircraft.vx, aircraft.vy] = groundSpeedToPlane(speed, aircraft.yaw);
    return yawStep;
}

export function updateAirConvoyKinematics(c, segStartX, segStartY, segEndX, segEndY, yawDelta, dt, {
    doTakeoffClimb = false,
    doLandingDescent = false,
    runwayPhase = null,
} = {}) {
    const cruiseZ = 0.036;
    const tarmacZ = 0.0005;
    let targetZ = cruiseZ;
    let targetPitch = 0;
    let prog = 0.5;

    if (runwayPhase === 'takeoff') {
        const totalW = Math.max(0.2, Math.hypot((segEndX - segStartX) * W, (segEndY - segStartY) * H));
        const remW = Math.hypot((segEndX - c.x) * W, (segEndY - c.y) * H);
        prog = Math.max(0, Math.min(1, 1 - remW / totalW));
        const rotationProgress = c.takeoffRunwayPlan?.rotationProgress ?? 0.34;
        if (prog < rotationProgress) {
            targetZ = tarmacZ;
            targetPitch = -0.035 * (prog / rotationProgress) ** 3;
        } else {
            const climbT = (prog - rotationProgress) / (1 - rotationProgress);
            const smooth = climbT * climbT * (3 - 2 * climbT);
            targetZ = tarmacZ + (cruiseZ - tarmacZ) * smooth;
            targetPitch = -0.34 * Math.sin(climbT * Math.PI * 0.88);
        }
    } else if (runwayPhase === 'final_approach') {
        const totalW = Math.max(0.4, Math.hypot((segEndX - segStartX) * W, (segEndY - segStartY) * H));
        const remW = Math.hypot((segEndX - c.x) * W, (segEndY - c.y) * H);
        const remFrac = Math.max(0, Math.min(1, remW / totalW));
        prog = 1 - remFrac;
        targetZ = tarmacZ + (cruiseZ - tarmacZ) * Math.pow(remFrac, 1.15);
        targetPitch = remFrac < 0.18
            ? (-0.07 * (1 - remFrac / 0.18))
            : (0.18 * Math.min(1, remFrac / 0.45));
    } else if (runwayPhase === 'rollout') {
        targetZ = tarmacZ;
        targetPitch = 0;
        prog = 1;
    } else {
        const totalD = Math.max(0.01, Math.hypot(segEndX - segStartX, segEndY - segStartY));
        const remD = Math.hypot(segEndX - c.x, segEndY - c.y);
        prog = Math.max(0, Math.min(1, 1 - remD / totalD));
        if (doTakeoffClimb && prog < 0.24) {
            const t = prog / 0.24;
            const smooth = t * t * (3 - 2 * t);
            targetZ = tarmacZ + (cruiseZ - tarmacZ) * smooth;
            targetPitch = -0.36 * Math.sin(Math.pow(t, 0.75) * Math.PI);
        } else if (doLandingDescent && prog > 0.72) {
            const t = (prog - 0.72) / 0.28;
            const smooth = t * t * (3 - 2 * t);
            targetZ = cruiseZ - (cruiseZ - tarmacZ) * smooth;
            targetPitch = 0.28 * Math.sin(Math.pow(t, 0.85) * Math.PI);
        }
    }

    const curZ = Number.isFinite(c.z) ? c.z : targetZ;
    const zBlend = runwayPhase === 'rollout' ? 1 : Math.min(1, dt * 6.8);
    c.z = curZ + (targetZ - curZ) * zBlend;
    c.vz = dt > 1e-4 ? (c.z - curZ) / dt : 0;
    c.pitch = Number.isFinite(c.pitch) ? c.pitch + (targetPitch - c.pitch) * Math.min(1, dt * 6.8) : targetPitch;
    const targetRoll = runwayPhase ? 0 : getFlightBank(c, yawDelta, dt);
    c.roll = Number.isFinite(c.roll) ? c.roll + (targetRoll - c.roll) * Math.min(1, dt * 6.8) : targetRoll;
    c.flightProgress = prog;
}
