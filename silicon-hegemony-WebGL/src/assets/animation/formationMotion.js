import { TACTICAL_UNIT_ASSET_IDS as ASSET } from '../artAssetContracts.js';

const AIRCRAFT = {
    [ASSET.AIRCRAFT]: { lift: 36, climb: 0.22, bank: 0.42, turnBank: 0.19, gearHeight: 3.6 },
    [ASSET.CARRIER_FIGHTER]: { lift: 35, climb: 0.21, bank: 0.4, turnBank: 0.18, gearHeight: 3.5 },
    [ASSET.BOMBER]: { lift: 29, climb: 0.12, bank: 0.24, turnBank: 0.12, gearHeight: 4.6 },
    [ASSET.HELICOPTER]: { lift: 17, climb: -0.065, bank: 0.26, turnBank: 0.10, gearHeight: 0, rotorCruise: 34, rotorIdle: 15 },
};
const NAVAL = {
    [ASSET.NAVAL]: { swellSpeed: 0.91, heave: 0.36, roll: 0.064, pitch: 0.045, traverse: 2.2, rudder: 0.50, radar: 0.72 },
    [ASSET.STRATEGIC_SHIP]: { swellSpeed: 0.58, heave: 0.24, roll: 0.033, pitch: 0.022, traverse: 0.95, rudder: 0.40, radar: 0.64 },
    [ASSET.DESTROYER]: { swellSpeed: 0.79, heave: 0.31, roll: 0.056, pitch: 0.035, traverse: 3.15, rudder: 0.58, radar: 1.28 },
    [ASSET.SUBMARINE]: { swellSpeed: 0.62, heave: 0.15, roll: 0.017, pitch: 0.023, rudder: 0.32 },
    [ASSET.CARRIER]: { swellSpeed: 0.49, heave: 0.19, roll: 0.020, pitch: 0.015, rudder: 0.29, radar: 0.84 },
    [ASSET.ANTI_SUBMARINE_SHIP]: { swellSpeed: 0.86, heave: 0.35, roll: 0.061, pitch: 0.041, traverse: 2.8, rudder: 0.53, radar: 1.08 },
};

export function getFormationAircraftPoseProfile(assetId) {
    return AIRCRAFT[assetId] ?? AIRCRAFT[ASSET.AIRCRAFT];
}

export function getFormationNavalPoseProfile(assetId) {
    return NAVAL[assetId] ?? NAVAL[ASSET.NAVAL];
}


for (const profile of Object.values(AIRCRAFT)) {
    profile.aileron = 0.80;
    profile.elevator = 0.68;
}
for (const table of [AIRCRAFT, NAVAL]) {
    for (const profile of Object.values(table)) Object.freeze(profile);
    Object.freeze(table);
}

export function formationMotion(id, overrides) {
    const defaults = AIRCRAFT[id] ?? NAVAL[id];
    if (!overrides) return defaults;
    return Object.freeze({ ...defaults, ...overrides });
}

export function validateFormationMotion(id, values) {
    const base = formationMotion(id);
    const bounds = {
        bank: [0, 0.8], turnBank: [0, 0.45], climb: [-0.15, 0.4],
        aileron: [0, 1.5], elevator: [0, 1.5],
        swellSpeed: [0, 2.5], heave: [0, 0.75], pitch: [0, 0.125], roll: [0, 0.17],
    };
    for (const [key, n] of Object.entries(values)) {
        const range = Object.hasOwn(bounds, key) && bounds[key];
        if (!base || !range || !Object.hasOwn(base, key) || !Number.isFinite(n) || n < range[0] || n > range[1]) {
            throw new RangeError(`Invalid formation motion "${id}.${key}"`);
        }
    }
}
