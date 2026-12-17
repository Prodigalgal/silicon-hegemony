export const VEHICLE_FAILURE = Object.freeze({ DISABLED: 'disabled', BURNING: 'burning', CATASTROPHIC: 'catastrophic' });

// Game balance thresholds expressed as fractions of the vehicle's own hull HP.
// A lightly damaging hit against the last HP leaves time to get out.
export function classifyVehicleFailure({ damage, hpBefore, maxHp, explosive = false }) {
    const strength = damage / Math.max(1, maxHp);
    const overkill = Math.max(0, damage - hpBefore) / Math.max(1, maxHp);
    if (strength >= 0.86 || (explosive && (strength >= 0.56 || overkill >= 0.29))) return VEHICLE_FAILURE.CATASTROPHIC;
    if (explosive || strength >= 0.28) return VEHICLE_FAILURE.BURNING;
    return VEHICLE_FAILURE.DISABLED;
}

export const VEHICLE_FIRE_WINDOW_SEC = 2.8;
