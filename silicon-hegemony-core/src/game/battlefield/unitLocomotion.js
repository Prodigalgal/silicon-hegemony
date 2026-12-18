import { METRES_PER_WORLD_UNIT, metresToWorld } from '../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, SOCIETY_TASK_STATES as TASK, UNIT_ORDER_MODES as ORDER } from './battlefieldCatalog.js';
import { getUnitMarchSpeed, getUnitPerformance, MOUNT_WALK, mountedPeak, VEHICLE_CREEP_RATIO } from './unitPerformance.js';
import { travelPace, crewFatigue } from './movementPace.js';
import { medicalMovementFactor } from './simulation/medicalWounds.js';

export const FOOT_SPEED = Object.freeze({ WALK: 1.45, LOAD: 1.20, MARCH: 1.85, JOG: 3.10, RUN: 4.10, CROUCH: 0.92 });

export function movementDistanceMetres(dx, dy) {
    return Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H) * METRES_PER_WORLD_UNIT;
}

export const movementSpeedMetres = movementDistanceMetres;

// Limit the vector change, not each plane component separately: a diagonal
// step and a U-turn share the same push-off budget on the non-square map.
// Impulses / obstacle contacts are external to this voluntary acceleration.
export function footVelocityBlend(sim, i, dx, dy, dt, response, grip = 1) {
    const delta = movementSpeedMetres(dx, dy);
    if (delta < 1e-7) return response;
    // This buffer can also contain residual collision velocity. The push-off
    // budget must not replace the existing independent impact damping:
    // otherwise a knocked-back actor can slide tens of metres after contact.
    const x = sim.vx[i] * SANDTABLE_WORLD_W, y = sim.vy[i] * SANDTABLE_WORLD_H;
    const maximum = metresToWorld((getUnitPerformance(sim.role[i]).run ?? FOOT_SPEED.RUN) + 1e-4);
    if (x * x + y * y > maximum * maximum) return response;
    const opposing = x * dx * SANDTABLE_WORLD_W + y * dy * SANDTABLE_WORLD_H < 0;
    const loaded = (sim.carryKind?.[i] ?? CARRY_KINDS.NONE) !== CARRY_KINDS.NONE;
    const limit = (opposing ? 9 : 6) * (loaded ? 0.74 : 1) * Math.max(0, Math.min(1, grip));
    return Math.min(response, dt * limit / delta);
}

export function getBipedStrideMetres(role, speed, carrying = false, suppressed = false) {
    const unit = getUnitPerformance(role);
    const walkingSpeed = unit.walk ?? FOOT_SPEED.WALK;
    const run = Math.max(0, Math.min(1, (speed - walkingSpeed) / Math.max(0.5, (unit.run ?? FOOT_SPEED.RUN) - walkingSpeed)));
    const baseline = Math.max(0.92, Math.min(1.28, walkingSpeed * 0.79));
    const stride = (baseline + run * 0.77) * (carrying ? 0.82 : 1);
    return suppressed ? stride * 0.74 : stride;
}

export function strideRadiansPerSecond(speed, mounted = false) {
    const strideLength = mounted ? 2.6 + speed * 0.26 : 1.05 + speed * 0.26;
    return speed * Math.PI * 2 / strideLength;
}

export function speedLimitFactor(vx, vy, maxMetresPerSecond) {
    const worldSpeed = Math.hypot(vx * SANDTABLE_WORLD_W, vy * SANDTABLE_WORLD_H);
    return worldSpeed > 0 ? Math.min(1, metresToWorld(maxMetresPerSecond) / worldSpeed) : 1;
}

export function planeSpeedAlong(dx, dy, speedMetres) {
    const worldDistance = Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
    return worldDistance > 0 ? metresToWorld(speedMetres) * Math.hypot(dx, dy) / worldDistance : 0;
}

// Scripted interactions have their own speed ceiling (steps, stretcher,
// transfer aisles). A short approach should not turn into a full sprint.
export function interactionSpeed(sim, index, maximum, metres) {
    const unit = getUnitPerformance(sim.role[index]);
    const limit = Math.min(maximum, unit.run ?? maximum);
    return travelPace(limit * 0.58, limit, metres, sim.fatigue?.[index], 0.80, limit * 1.7) * medicalMovementFactor(sim, index);
}

export function civilianGaitSpeed(sim, index, hurrying = false, metres) {
    const unit = getUnitPerformance(sim.role[index]);
    if (!unit.walk) return FOOT_SPEED.WALK;
    const task = sim.taskState[index];
    const idle = task === TASK.IDLE || task === TASK.SOCIAL_GATHER || task === TASK.CIV_REST_HOME;
    const urgent = hurrying || task === TASK.CIV_FLEE_REFUGE;
    const loaded = sim.carryKind[index] !== CARRY_KINDS.NONE;
    const floor = unit.stroll;
    const limit = loaded ? unit.loaded : urgent ? unit.run : task === TASK.MILITIA_DEFEND_ENGAGE ? unit.jog
        : idle ? floor : unit.walk;
    const pace = travelPace(floor, limit, metres, sim.fatigue?.[index], urgent ? 0.88 : 0.74);
    return pace * medicalMovementFactor(sim, index);
}

export function regularGaitSpeed(sim, index, spec, order, inContact, metres, assigned = false, urgentWork = false) {
    const role = sim.role[index];
    const era = sim.unitEra[index];
    const unit = getUnitPerformance(role);
    const running = order === ORDER.RETREAT || order === ORDER.ROUTING || inContact;
    const marching = order === ORDER.CORPS_MARCH || order === ORDER.RALLY_TO_CAPTAIN || assigned;
    const idle = !running && !marching && (order === ORDER.LOOSE_PATROL || order === ORDER.CORPS_HOLD);
    const fatigue = sim.fatigue?.[index];
    if (spec.isMounted) {
        const charging = sim.chargePhase[index] === 1 || (inContact && sim.chargeTimer[index] > 0.45);
        const fast = role === ROLE.CHARIOT ? 7.8 : 7.0;
        const limit = charging ? mountedPeak(role)
            : running ? fast : idle ? MOUNT_WALK : getUnitMarchSpeed(role, era, spec);
        return travelPace(MOUNT_WALK, limit, metres, fatigue, charging ? 0.92 : 0.68, 36);
    }
    if (spec.isVehicle) {
        const top = getUnitMarchSpeed(role, era, spec);
        const floor = top * VEHICLE_CREEP_RATIO;
        const load = crewFatigue(sim, sim.equipmentCrews?.get(index));
        return travelPace(floor, idle ? floor : top, metres, load * 0.45, running ? 0.83 : 0.58, 48);
    }
    const injury = medicalMovementFactor(sim, index);
    const floor = unit.stroll;
    const loaded = (sim.carryKind?.[index] ?? CARRY_KINDS.NONE) !== CARRY_KINDS.NONE;
    const limit = sim.suppression[index] >= 0.62 && !running ? FOOT_SPEED.CROUCH
        : loaded ? unit.loaded : running ? (order === ORDER.ROUTING ? unit.run : unit.jog)
            : urgentWork ? unit.jog : marching ? unit.march : idle ? floor : unit.walk;
    return travelPace(floor, limit, metres, fatigue, running ? 0.84 : 0.74) * injury;
}
