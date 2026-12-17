import { resolveUnitSocket } from './units/projectileSockets.js';
import { resolveLargeSocket } from './units/largeProjectileSockets.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D, planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';
import { ALTITUDE_WORLD_SCALE } from '@silicon-hegemony/core/game/battlefield/projectiles/shaftMotion.js';

// The origin is sampled once per shot, after animation and instancing. Never
// reattach an airborne object to a turning unit or to a recycled unit slot.
export class ProjectileLaunchPoses {
    constructor() {
        this.events = new WeakMap();
    }

    resolve(event, runtime, sim, age) {
        if (!event) return null;
        if (this.events.has(event)) return this.events.get(event);
        let point = null;
        if (age <= 0.30 && runtime) {
            if (event.unitIndex >= 0) {
                const uid = sim.unitUid?.[event.unitIndex];
                if (uid != null && (event.unitUid == null || uid === event.unitUid)) {
                    point = resolveUnitSocket(runtime.voxelUnitsLayer, event.unitIndex, uid, event.shotId);
                }
            } else {
                point = resolveLargeSocket(runtime, event, event.shotId);
            }
        }
        if (point) {
            const vx = event.vx * W, vy = event.vz * ALTITUDE_WORLD_SCALE, vz = event.vy * D;
            const distance = Math.hypot((event.endX - event.x) * W, (event.endY - event.y) * D);
            point.span = Number.isFinite(distance) && distance > 0 ? distance : 1;
            point.yaw = Math.atan2(vx, vz);
            point.pitch = -Math.atan2(vy, Math.hypot(vx, vz));
        }
        this.events.set(event, point);
        return point;
    }
}

// Replace the origin, retaining the simulation's arc and eventual contact.
// Use cumulative progress so a turning projectile cannot snap back to its source.
export function placeLaunchedProjectile(socket, launch, originY, x, y, z) {
    const ox = planeXToWorldX(launch.x), oz = planeYToWorldZ(launch.y);
    const travelled = Math.hypot(x - ox, z - oz);
    socket.progress = Math.min(1, Math.max(socket.progress ?? 0, travelled / socket.span));
    const weight = 1 - socket.progress;
    socket.wx = x + (socket.x - ox) * weight;
    socket.wy = y + (socket.y - originY) * weight;
    socket.wz = z + (socket.z - oz) * weight;
}
