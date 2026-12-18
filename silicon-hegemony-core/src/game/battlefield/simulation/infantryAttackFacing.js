import { PLANE_HEIGHT_METRES, PLANE_WIDTH_METRES } from '../navigation/planarCourse.js';
import { normalizeAngle } from './battlefieldMeleeCombat.js';

const FRONT_ATTACK_ANGLE = Math.PI / 8;
export const BACKPEDAL_MAX_METRES_PER_SECOND = 1.45;

export function turnInfantryTowardAttack(sim, unit, aimYaw, dt) {
    const delta = normalizeAngle(aimYaw - sim.yaw[unit]);
    const limit = 11 * dt;
    const yaw = normalizeAngle(sim.yaw[unit] + Math.max(-limit, Math.min(limit, delta)));
    sim.yaw[unit] = yaw;
    sim.turretYaw[unit] = yaw;
    return Math.abs(normalizeAngle(aimYaw - yaw)) <= FRONT_ATTACK_ANGLE;
}

export function isInfantryBackpedaling(yaw, vx, vy) {
    return vx * PLANE_WIDTH_METRES * Math.sin(yaw) + vy * PLANE_HEIGHT_METRES * Math.cos(yaw) < -0.1;
}
