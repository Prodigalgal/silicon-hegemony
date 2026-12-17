import { BATTLEFIELD_ROLES as ROLE } from './battlefieldCatalog.js';

// Model-space calibration in metres, shared by the stride clock and hoof solver.
// Keep the phase continuous across changes of speed, including slow turns.
export const MOUNT_TURN_RADIUS = 0.82;
export function hasHorseGait(role, era) {
    return era <= 1 && (role === ROLE.CHARIOT || (role === ROLE.TANK && era === 1));
}

export function mountedStride(speed) {
    const v = Math.max(0, Math.min(10.5, speed));
    return v < 2 ? 1.15 + v * 0.28 : 1.71 + (v - 2) * 0.30;
}

export function mountedCycles(distanceMetres, turn, speed) {
    const travel = Math.max(distanceMetres, Math.abs(turn) * MOUNT_TURN_RADIUS);
    // A relocation or facing reset is not a step.
    if (distanceMetres > 1.3 || Math.abs(turn) > 0.45) return 0;
    return travel / mountedStride(speed);
}
