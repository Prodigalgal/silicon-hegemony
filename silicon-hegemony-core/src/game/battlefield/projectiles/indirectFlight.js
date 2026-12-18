import { BATTLEFIELD_STEP_DT } from '../battlefieldCatalog.js';
import { PROJECTILE_KINDS } from './projectileCatalog.js';

export function getIndirectFlight(binding, distance) {
    const flightTime = Math.max(0.75, Math.min(4.60, Math.max(0.004, distance) / binding.speed));
    const startZ = binding.projectileKind === PROJECTILE_KINDS.BOULDER ? 0.007 : 0.006;
    const vz = (0.0022 - startZ + 0.5 * binding.gravity * flightTime * (flightTime + BATTLEFIELD_STEP_DT)) / flightTime;
    return { flightTime, startZ, vz };
}
