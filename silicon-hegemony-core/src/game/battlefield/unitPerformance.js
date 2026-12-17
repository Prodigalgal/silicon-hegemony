import { BATTLEFIELD_ROLES as ROLE } from './battlefieldCatalog.js';

function foot(walk, march, jog, run, loaded, composure, endurance) {
    return Object.freeze({ stroll: walk * 0.60, walk, march, jog, run, loaded, composure, endurance });
}

function equipment(speeds, composure) {
    return Object.freeze({ speeds: Object.freeze(speeds), composure, endurance: 0 });
}

// Speeds are metres per simulation second. Composure scales recovery after
// suppression, and endurance scales the fatigue added by exertion.
const PERFORMANCE = Object.freeze({
    [ROLE.RIFLEMAN]: foot(1.45, 1.85, 3.10, 4.10, 1.22, 1.00, 1.00),
    [ROLE.MG_TROOPER]: foot(1.37, 1.74, 2.84, 3.76, 1.12, 1.08, 0.86),
    [ROLE.TANK]: equipment([4.1, 4.1, 6.5, 8.3, 9.4], 0.94),
    [ROLE.ARTILLERY]: equipment([2.15, 2.15, 1.1, 6.9, 8.0], 0.95),
    [ROLE.AA_VEHICLE]: equipment([0, 0, 10.2, 11.8, 12.2], 0.97),
    [ROLE.PIONEER]: foot(1.52, 1.92, 3.16, 4.18, 1.26, 1.05, 1.10),
    [ROLE.CAPTAIN]: foot(1.49, 1.88, 3.12, 4.06, 1.19, 1.18, 1.05),
    [ROLE.WORKER]: foot(1.44, 1.72, 2.90, 3.85, 1.26, 0.98, 1.06),
    [ROLE.CIVILIAN]: foot(1.45, 1.70, 2.93, 4.10, 1.20, 0.87, 0.96),
    [ROLE.MILITIA]: foot(1.43, 1.76, 3.00, 4.01, 1.15, 0.91, 0.94),
    [ROLE.ARCHER]: foot(1.51, 1.90, 3.17, 4.13, 1.18, 0.99, 1.03),
    [ROLE.CHARIOT]: equipment([4.4, 4.4, 10.8, 11.8, 13.2], 0.95),
    [ROLE.ROCKET_TROOPER]: foot(1.40, 1.77, 2.93, 3.92, 1.13, 1.01, 0.91),
    [ROLE.VANGUARD]: foot(1.32, 1.70, 2.73, 3.65, 1.10, 1.14, 0.88),
    [ROLE.SAM_VEHICLE]: equipment([0, 0, 9.1, 10.0, 10.8], 0.94),
    [ROLE.ZOMBIE]: foot(1.19, 1.65, 2.65, 3.8, 1.19, 1.15, 0),
    [ROLE.ANTI_TANK_GUN]: equipment([0, 0, 1.2, 1.2, 1.2], 0.92),
    [ROLE.HOWITZER]: equipment([0, 0, 0.85, 0.85, 0.85], 0.88),
    [ROLE.MEDIC]: foot(1.45, 1.79, 3.02, 3.94, 1.05, 1.02, 1.01),
    [ROLE.REPAIR_TECHNICIAN]: foot(1.40, 1.71, 2.75, 3.77, 1.12, 0.96, 1.03),
});

export function getUnitPerformance(role) {
    return PERFORMANCE[role] ?? PERFORMANCE[ROLE.RIFLEMAN];
}

export const MOUNT_WALK = 1.65;
export const VEHICLE_CREEP_RATIO = 0.36;
export const ZOMBIE_PACE = Object.freeze({ minimum: 1.12, maximum: 2.8 });

export function mountedPeak(role) {
    return role === ROLE.CHARIOT ? 9.8 : 10.5;
}

// Healthy, unloaded reference range. An arrival or a forced stop can be slower.
export function getMovementBounds(role, era, spec) {
    if (role === ROLE.ZOMBIE) return ZOMBIE_PACE;
    if (spec.isMounted) return { minimum: MOUNT_WALK, maximum: mountedPeak(role) };
    if (spec.isVehicle) {
        const maximum = getUnitMarchSpeed(role, era, spec);
        return { minimum: maximum * VEHICLE_CREEP_RATIO, maximum };
    }
    const unit = getUnitPerformance(role);
    return { minimum: unit.stroll, maximum: unit.run };
}

export function getUnitMarchSpeed(role, era, spec) {
    const unit = getUnitPerformance(role);
    if (spec.isMounted) return role === ROLE.CHARIOT ? 4.4 : 4.1;
    // A legacy save can still contain a unit below its current research era.
    return unit.speeds ? unit.speeds[era] || unit.speeds[3] : unit.march;
}

export function getUnitExertionDelta(unit, taskIsPhysical, loaded, speed, dt, mounted = false) {
    if (unit.endurance === 0 && !mounted) return 0;
    // A sustained march costs less than running. Taper the cost as a tired
    // walker settles back to walking pace instead of toggling at a threshold.
    const walk = mounted ? 2.2 : unit.walk;
    const run = mounted ? 5.2 : unit.march + 0.28;
    const intensity = Math.max(0, Math.min(1, (speed - walk) / (run - walk)));
    const work = taskIsPhysical || (loaded && speed > 0.45);
    const effort = Math.max(work ? 0.0045 : 0, 0.015 * intensity ** 3);
    if (effort > 0) return dt * effort / (unit.endurance || 1);
    return speed < 0.48 ? -dt * 0.037 : -dt * 0.007 * Math.min(1, (walk - speed) / (walk * 0.25));
}
