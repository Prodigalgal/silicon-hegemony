import { metresToWorld } from '../physicalScale.js';

// Radii enclose the body/ground contact assembly. Hands, flags and moving
// weapons can extend beyond that assembly.
function profile(radiusMetres, heightMetres, widthMetres = 0, lengthMetres = 0) {
    return Object.freeze({
        radius: metresToWorld(radiusMetres), height: metresToWorld(heightMetres), width: metresToWorld(widthMetres),
        length: metresToWorld(lengthMetres),
    });
}

const HUMAN = profile(0.34, 1.70);
const GUNNER = [profile(0.33, 1.70), profile(0.35, 1.70), profile(0.39, 1.70), profile(0.41, 1.70), profile(0.43, 1.70)];
const PIONEER = [profile(0.35, 1.70), profile(0.35, 1.70), profile(0.36, 1.70), profile(0.37, 1.70), profile(0.39, 1.70)];
const CAPTAIN = [profile(0.34, 1.75), profile(0.36, 1.76), profile(0.36, 1.77), profile(0.37, 1.78), profile(0.39, 1.79)];
const WORKER = profile(0.35, 1.70);
const CIVILIAN = profile(0.32, 1.70);
const MILITIA = profile(0.34, 1.70);
const MARKSMAN = [profile(0.32, 1.70), profile(0.33, 1.70), profile(0.34, 1.70), profile(0.35, 1.70), profile(0.36, 1.70)];
const LAUNCHER = [profile(0.33, 1.70), profile(0.34, 1.70), profile(0.38, 1.70), profile(0.42, 1.70), profile(0.43, 1.70)];
const VANGUARD = [profile(0.40, 1.70), profile(0.41, 1.70), profile(0.42, 1.70), profile(0.43, 1.70), profile(0.44, 1.70)];
const ZOMBIE = profile(0.33, 1.70);
const HORSE_AND_RIDER = profile(1.40, 2.56, 0.88, 2.64);
const VEHICLE_PROFILES = Object.freeze({
    tank: [HORSE_AND_RIDER, HORSE_AND_RIDER, profile(3.48, 2.60, 3.05, 6.25), profile(4.33, 2.75, 3.55, 7.90), profile(4.63, 2.90, 3.75, 8.45)],
    artillery: [profile(1.70, 2.65, 2.05, 2.70), profile(1.70, 2.65, 2.05, 2.70), profile(2.35, 2.30, 2.25, 4.10), profile(4.15, 3, 3.25, 7.60), profile(4.40, 3.10, 3.5, 8.05)],
    aa_vehicle: [profile(3.35, 3.2, 2.50, 6.15), profile(3.35, 3.2, 2.50, 6.15), profile(3.35, 3.2, 2.50, 6.15), profile(3.55, 3.3, 3.05, 6.40), profile(3.65, 3.5, 3.05, 6.60)],
    // Horse, shafts and carriage share one footprint, including space for the hind stride.
    chariot: [profile(2.13, 2.45, 1.8, 3.85), profile(2.41, 2.55, 2.25, 4.25), profile(2.80, 2.35, 2.35, 5.05), profile(3.55, 2.55, 2.9, 6.45), profile(3.85, 2.40, 3.2, 6.98)],
    sam_vehicle: [profile(3.50, 3.1, 2.6, 6.45), profile(3.50, 3.1, 2.6, 6.45), profile(3.50, 3.1, 2.6, 6.45), profile(4.10, 3.3, 3.05, 7.55), profile(4.10, 3.3, 3.05, 7.55)],
});

// Keys follow the stable battlefield role order. Versioned stored role codes
// still resolve the same role, with size determined by each unit's own era.
const ROLE_PROFILES = [
    HUMAN, GUNNER, VEHICLE_PROFILES.tank, VEHICLE_PROFILES.artillery, VEHICLE_PROFILES.aa_vehicle,
    PIONEER, CAPTAIN, WORKER, CIVILIAN, MILITIA, MARKSMAN, VEHICLE_PROFILES.chariot,
    LAUNCHER, VANGUARD, VEHICLE_PROFILES.sam_vehicle, ZOMBIE,
    profile(2.65, 1.75, 2.10, 4.85), profile(3.45, 2.30, 2.50, 6.40), profile(0.36, 1.70), profile(0.37, 1.70),
];

export const MAX_GROUND_UNIT_RADIUS = Math.max(...ROLE_PROFILES.flat().map((item) => item.radius));

export function getGroundUnitDimensions(roleCode, eraIndex = 3) {
    const role = ROLE_PROFILES[roleCode] ?? HUMAN;
    return Array.isArray(role) ? role[eraIndex] ?? role[3] : role;
}
