import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { VEHICLE_ALTITUDE_WORLD_SCALE } from '../battlefieldVehicleBounds.js';
import { getWeaponProjectileBinding, PROJECTILE_KINDS } from '../projectiles/projectileCatalog.js';
import { getIndirectFlight } from '../projectiles/indirectFlight.js';

export function aimAtAirTarget(sim, index, target, dt) {
    const dx = (target.x - sim.x[index]) * SANDTABLE_WORLD_W;
    const dz = (target.y - sim.y[index]) * SANDTABLE_WORLD_H;
    const dy = ((target.z ?? 0.0075) - 0.0075) * VEHICLE_ALTITUDE_WORLD_SCALE;
    const angle = Math.max(-0.22, Math.min(1.30, Math.atan2(dy, Math.hypot(dx, dz))));
    sim.aimElevation[index] += (angle - sim.aimElevation[index]) * Math.min(1, dt * 15);
}

export function aimIndirectWeapon(sim, index, targetX, targetY, weaponKind, dt) {
    const binding = getWeaponProjectileBinding(weaponKind);
    if (binding.projectileKind !== PROJECTILE_KINDS.ARTILLERY_SHELL) return;
    const dx = targetX - sim.x[index];
    const dy = targetY - sim.y[index];
    const { flightTime, vz } = getIndirectFlight(binding, Math.hypot(dx, dy));
    const verticalTravel = vz * flightTime * VEHICLE_ALTITUDE_WORLD_SCALE;
    const groundTravel = Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H);
    const angle = Math.max(-0.22, Math.min(1.30, Math.atan2(verticalTravel, groundTravel)));
    sim.aimElevation[index] += (angle - sim.aimElevation[index]) * Math.min(1, dt * 10);
}

export function recordLaunchElevation(sim, index, projectile) {
    if (projectile < 0) return;
    const { vx, vy, vz } = sim.projectiles;
    const headingSpeed = Math.hypot(vx[projectile] * SANDTABLE_WORLD_W, vy[projectile] * SANDTABLE_WORLD_H);
    const elevation = Math.atan2(vz[projectile] * VEHICLE_ALTITUDE_WORLD_SCALE, headingSpeed);
    sim.aimElevation[index] = Math.max(-0.22, Math.min(1.30, elevation));
}
