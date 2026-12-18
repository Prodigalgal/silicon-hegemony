import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { VEHICLE_ALTITUDE_WORLD_SCALE } from '../battlefieldVehicleBounds.js';

export function recordSiteTurretAim(sim, siteId, originX, originY, originZ, targetX, targetY, targetZ, { targetKind = 'air', pitchOverride = null } = {}) {
    if (!sim || !siteId) return;
    if (!sim._siteTurretAimById) sim._siteTurretAimById = new Map();
    const dWx = (targetX - originX) * SANDTABLE_WORLD_W;
    const dWz = (targetY - originY) * SANDTABLE_WORLD_H;
    const horizWorld = Math.max(0.05, Math.hypot(dWx, dWz));
    const yaw = Math.atan2(dWx, dWz);
    const dWy = (targetZ - originZ) * VEHICLE_ALTITUDE_WORLD_SCALE;
    const rawPitch = Number.isFinite(pitchOverride) ? pitchOverride : Math.atan2(dWy, horizWorld);
    const pitch = Math.max(-0.14, Math.min(1.26, rawPitch));
    const prev = sim._siteTurretAimById.get(siteId);
    if (prev) {
        prev.yaw = yaw;
        prev.pitch = pitch;
        prev.lastFireSec = sim.simTimeSec;
        prev.targetKind = targetKind;
    } else {
        sim._siteTurretAimById.set(siteId, {
            yaw,
            pitch,
            lastFireSec: sim.simTimeSec,
            targetKind,
        });
    }
}
