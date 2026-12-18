import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { getSurfaceConvoyBodyScale, ROAD_TRUCK_AXLE_DISTANCE } from '../battlefieldVehicleBounds.js';
import { roadLoadFraction } from '../logistics/roadPayload.js';
import { getRoadTroopProfile } from '../logistics/roadTroopProfiles.js';

const MX = W * METRES_PER_WORLD_UNIT;
const MY = H * METRES_PER_WORLD_UNIT;
const TRUCK = Object.freeze({ wheelbase: 3.60, steerLimit: 0.59, acceleration: 2.65, brake: 4.2, grip: 3.1, reverse: 2.8 });
const CART = Object.freeze({ wheelbase: 2.65, steerLimit: 0.60, acceleration: 1.25, brake: 2.4, grip: 1.85, reverse: 0.9 });
const MOUNT = Object.freeze({ wheelbase: 1.65, steerLimit: 0.84, acceleration: 4.2, brake: 4.5, grip: 4.1, reverse: 0, pivot: 1.8 });
const TRACKED = Object.freeze({ wheelbase: 4.4, steerLimit: 0.78, acceleration: 1.7, brake: 3.6, grip: 3.8, reverse: 3.2, pivot: 0.98 });
const SELF_PROPELLED_GUN = Object.freeze({ ...TRACKED, wheelbase: 4.55, acceleration: 1.42, brake: 3.20, grip: 3.15, pivot: 0.78 });
const SCOUT_CAR = Object.freeze({ ...TRUCK, wheelbase: 3.15, steerLimit: 0.66, acceleration: 3.05, grip: 3.35 });
const MISSILE_CARRIER = Object.freeze({ ...TRUCK, wheelbase: 4.35, steerLimit: 0.49, acceleration: 2.12, brake: 3.7, grip: 2.65 });
const HOVER = Object.freeze({ ...TRACKED, acceleration: 2.45, brake: 3.1, grip: 3.45, reverse: 3.8, pivot: 1.36 });
const TOWED = Object.freeze({ wheelbase: 2.3, steerLimit: 0.76, acceleration: 0.85, brake: 2.2, grip: 1.8, reverse: 0.65, pivot: 0.65 });
const HEAVY_TOWED = Object.freeze({ ...TOWED, wheelbase: 2.75, acceleration: 0.64, brake: 1.72, grip: 1.35, pivot: 0.46 });

export function signedAngle(angle) {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function approachSpeed(current, desired, acceleration, brake, dt) {
    // Finish braking before changing direction.
    const target = current * desired < 0 ? 0 : desired;
    const rate = Math.abs(target) < Math.abs(current) ? brake : acceleration;
    return current + Math.sign(target - current) * Math.min(Math.abs(target - current), rate * dt);
}

export function getRoadDriveProfile(era) {
    return era <= 1 ? CART : TRUCK;
}

export function getConvoyDriveProfile(convoy) {
    const load = roadLoadFraction(convoy);
    if (convoy.eraIndex <= 1) {
        const pace = getRoadTroopProfile(convoy.eraIndex).speed;
        return { ...CART, speedLimit: pace / (1 + 0.20 * load),
            acceleration: CART.acceleration / (1 + 0.55 * load),
            brake: CART.brake / (1 + 0.28 * load), grip: CART.grip / (1 + 0.20 * load),
            reverse: CART.reverse / (1 + 0.25 * load) };
    }
    if (!load) return TRUCK;
    // More inertia at fixed drive force, with smaller changes in brake and cornering limits.
    return { ...TRUCK, acceleration: TRUCK.acceleration / (1 + 0.4 * load),
        brake: TRUCK.brake / (1 + 0.16 * load), grip: TRUCK.grip / (1 + 0.14 * load) };
}

export function getRoadConvoyWheelbase(convoy) {
    return convoy.eraIndex <= 1 ? CART.wheelbase
        : ROAD_TRUCK_AXLE_DISTANCE * getSurfaceConvoyBodyScale(convoy) * METRES_PER_WORLD_UNIT;
}

export function isTrackedGroundDrive(role, era) {
    return (role === ROLE.TANK && era >= 2 && era <= 3) || (role === ROLE.ARTILLERY && era === 3);
}

export function getGroundDriveProfile(role, era, spec) {
    if (spec.isMounted) return MOUNT;
    if (role === ROLE.HOWITZER || (role === ROLE.ARTILLERY && era === 2)) return HEAVY_TOWED;
    if (spec.isTowed || (role === ROLE.ARTILLERY && era <= 2)) return TOWED;
    if (era >= 4 && (role === ROLE.TANK || role === ROLE.CHARIOT || role === ROLE.AA_VEHICLE || role === ROLE.SAM_VEHICLE)) return HOVER;
    if (role === ROLE.TANK) return TRACKED;
    if (role === ROLE.ARTILLERY && era >= 4) return MISSILE_CARRIER;
    if (role === ROLE.ARTILLERY && isTrackedGroundDrive(role, era)) return SELF_PROPELLED_GUN;
    if (role === ROLE.CHARIOT && era >= 2) return SCOUT_CAR;
    if (role === ROLE.SAM_VEHICLE && era >= 2) return MISSILE_CARRIER;
    return getRoadDriveProfile(era);
}

export function getGroundWheelbase(role, era, drive) {
    const length = getGroundUnitDimensions(role, era).length * METRES_PER_WORLD_UNIT;
    return Math.min(drive.wheelbase, Math.max(1.2, length * 0.68));
}

// Positions and velocities use the normalized simulation plane. Steering and
// integration use metres, including on the shorter north-south map axis.
export function integrateGroundDrive({ x, y, yaw, speed, vx, vy, dt, drive, wheelbase = drive.wheelbase,
    goalDistance = Infinity, aimDistance = goalDistance, steeringHint = 0, reverseAllowed = true, forceReverse = false, traction = 1 }) {
    const desiredSpeed = Math.hypot(vx * MX, vy * MY);
    const heading = desiredSpeed > 1e-5 ? Math.atan2(vx * MX, vy * MY) : yaw;
    const error = signedAngle(heading - yaw);
    const reverse = forceReverse || (reverseAllowed && (speed < -0.08 ? Math.abs(error) > 1.47 : Math.abs(error) > 2.07));
    const direction = reverse ? -1 : 1;
    const courseError = reverse ? signedAngle(error - Math.PI) : error;
    const distanceToAim = Math.max(wheelbase * 0.6, Math.min(wheelbase * 2.0 + Math.abs(speed) * 0.55, aimDistance));
    const maxCurve = Math.tan(drive.steerLimit) / wheelbase;
    const aimError = Math.abs(courseError) > 2 ? Math.sign(courseError) * 2 : courseError;
    const k = Math.max(-maxCurve, Math.min(maxCurve, (2 * Math.sin(aimError) / distanceToAim + steeringHint) * direction));
    // Lateral grip constrains the *current* turn as well as the requested
    // cruise speed. A braking body cannot instantly adopt the requested arc.
    const grip = drive.grip * Math.max(0, Math.min(1, traction));
    const cornerSpeed = Math.sqrt(grip / Math.max(0.001, Math.abs(k)));
    const stopSpeed = Math.sqrt(2 * drive.brake * goalDistance);
    const turnScale = drive.pivot ? Math.max(0, Math.cos(courseError)) : 0.38 + 0.62 * Math.max(0, Math.cos(courseError));
    const target = direction * Math.min(desiredSpeed * turnScale, cornerSpeed, stopSpeed, reverse ? drive.reverse : drive.speedLimit ?? Infinity);
    const nextSpeed = approachSpeed(speed, target, drive.acceleration * traction, drive.brake, dt);
    const travel = (speed + nextSpeed) * 0.5 * dt;
    const pivotThreshold = drive === MOUNT && goalDistance === 0 ? 0.005 : 0.73;
    const canPivot = drive.pivot && Math.abs(speed) < 0.18 && Math.abs(courseError) > pivotThreshold && desiredSpeed > 0.10;
    const pivotStep = canPivot ? Math.sign(courseError) * Math.min(Math.abs(courseError), drive.pivot * dt) : 0;
    const curveLimit = grip / Math.max(0.01, speed * speed, nextSpeed * nextSpeed);
    const curve = Math.max(-curveLimit, Math.min(curveLimit, k));
    const angle = canPivot ? pivotStep : curve * travel;
    const midYaw = yaw + angle * 0.5;
    const chord = canPivot ? 0 : travel * (Math.abs(angle) > 1e-7 ? Math.sin(angle / 2) / (angle / 2) : 1);
    const endYaw = signedAngle(yaw + angle);
    return {
        x: x + Math.sin(midYaw) * chord / MX,
        y: y + Math.cos(midYaw) * chord / MY,
        yaw: endYaw,
        speed: canPivot ? 0 : nextSpeed,
        steer: Math.atan(curve * wheelbase),
    };
}

export function groundLongitudinalSpeed(vx, vy, yaw) {
    return (vx || 0) * MX * Math.sin(yaw) + (vy || 0) * MY * Math.cos(yaw);
}

export function groundSpeedToPlane(speed, yaw) {
    const worldSpeed = metresToWorld(speed);
    return [Math.sin(yaw) * worldSpeed / W, Math.cos(yaw) * worldSpeed / H];
}
