import { VEHICLE_ENTITY_TYPES as TYPE } from '../sandboxSchema/sandboxTypes.js';

function ship(dimensions, draft, cruise, turningSpeed, turnRadius, acceleration, braking, diveDepth = 0) {
    return Object.freeze({
        dimensions: Object.freeze(dimensions), draft, cruise, turningSpeed, turnRadius, acceleration, braking, diveDepth,
    });
}

// Metres, seconds and metres per second. The same hull dimensions drive
// navigation clearance and the dimensions of the meshes on the sandtable.
export const SHIP_MOTION_PROFILES = Object.freeze({
    [TYPE.WARSHIP]: ship([8.4, 11.2, 48], 2.6, 14.0, 8.0, 33, 0.66, 0.85),
    [TYPE.STRATEGIC_SHIP]: ship([23, 23, 179], 6.8, 13.0, 7.0, 127, 0.24, 0.36),
    [TYPE.DESTROYER]: ship([17.2, 22, 142], 5.4, 16.0, 9.2, 91, 0.39, 0.53),
    [TYPE.SUBMARINE]: ship([8.6, 9.8, 77], 4.6, 10.5, 6.2, 52, 0.30, 0.44, 10),
    [TYPE.CARRIER]: ship([64, 38, 262], 9.1, 14.3, 7.7, 168, 0.18, 0.29),
    [TYPE.ANTI_SUBMARINE_SHIP]: ship([12.8, 17.2, 96], 4.1, 13.7, 8.3, 62, 0.48, 0.61),
});

function aircraft(dimensions, motion) {
    return Object.freeze({ dimensions: Object.freeze(dimensions), ...motion });
}

// Speeds and heights are calibrated to the tactical world and its airfields.
export const AIRCRAFT_MOTION_PROFILES = Object.freeze({
    [TYPE.FIGHTER_AIRCRAFT]: aircraft([12.6, 4.8, 16.5], {
        takeoffSpeed: 30, approachSpeed: 29, cruise: 43, maneuverSpeed: 35, rollAcceleration: 4.4, braking: 4.6,
        airAcceleration: 3.2, stallSpeed: 25.5, climbRate: 8, sinkRate: 6.0, cruiseHeight: 106,
        maxBank: 0.70, rotationPitch: 0.113, bayHeight: 9.5, groundTurnRadius: 5.4,
        taxi: Object.freeze({ cruise: 5.2, turningSpeed: 2.8, acceleration: 1.1, braking: 1.35 }),
    }),
    [TYPE.CARRIER_FIGHTER]: aircraft([13.2, 4.95, 17.4], {
        carrierCapable: true, foldedSpan: 8.6, foldSec: 3.8, hookSec: 1.7,
        takeoffSpeed: 31, approachSpeed: 28, cruise: 42, maneuverSpeed: 33, rollAcceleration: 4.0, braking: 4.35,
        airAcceleration: 3, stallSpeed: 24.5, climbRate: 7.7, sinkRate: 5.65, cruiseHeight: 104,
        maxBank: 0.69, rotationPitch: 0.12, bayHeight: 9.3, groundTurnRadius: 5.2,
        taxi: Object.freeze({ cruise: 4.7, turningSpeed: 2.55, acceleration: 1.03, braking: 1.29 }),
    }),
    [TYPE.BOMBER_AIRCRAFT]: aircraft([34.2, 8.1, 27.6], {
        takeoffSpeed: 41, approachSpeed: 39, cruise: 48, maneuverSpeed: 42, rollAcceleration: 3.0, braking: 3.5,
        airAcceleration: 2.1, stallSpeed: 34, climbRate: 5.8, sinkRate: 4.7, cruiseHeight: 111,
        maxBank: 0.49, rotationPitch: 0.091, bayHeight: 12, groundTurnRadius: 8.6,
        taxi: Object.freeze({ cruise: 4.4, turningSpeed: 2.45, acceleration: 0.80, braking: 1.1 }),
    }),
    [TYPE.HELICOPTER]: aircraft([14.6, 4.6, 15.5], {
        vertical: true, cruise: 32, acceleration: 2.35, braking: 2.8,
        climbRate: 5, sinkRate: 3.4, cruiseHeight: 36, maxYawRate: 0.71, rotorRate: 34,
        spoolSec: 4.5, shutdownSec: 3.2,
    }),
});
