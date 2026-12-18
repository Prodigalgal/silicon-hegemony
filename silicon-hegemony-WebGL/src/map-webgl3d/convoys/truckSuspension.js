import { ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { worldToPlane } from '../webglSandtableLayout.js';

const { halfTrack, axleZ } = ROAD_WHEELS.truck;
const meanZ = (axleZ[0] + axleZ[1] + axleZ[2]) / 3;
const denominator = 2 * axleZ.reduce((sum, z) => sum + (z - meanZ) ** 2, 0);
const limit = angle => Math.max(-0.34, Math.min(0.34, angle));
const mix = (a, b, t) => (a ?? b) + (b - (a ?? b)) * t;
// Asset-local travel limits. A six-metre chassis allows 12.8 cm bump and 17 cm rebound.
export const TRUCK_TRAVEL = Object.freeze({ compression: 0.018, extension: 0.024 });

function sample(surface, x, z, base) {
    if (!surface) return base;
    const value = surface(...worldToPlane(x, z));
    return Number.isFinite(value) ? value : base;
}

// Fit a least-squares plane over all three axles, including their unequal spacing.
// The stored local displacements use the order front L/R, middle L/R, rear L/R.
export function truckContactPlane(surface, wx, wz, yaw, scale, base, suspension, alpha = 1) {
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const travel = new Float64Array(6);
    let sum = 0, moment = 0, cross = 0;
    for (let i = 0; i < 6; i++) {
        const side = i % 2 ? 1 : -1;
        const x = side * halfTrack, z = axleZ[i >> 1];
        const h = sample(surface, wx + scale * (x * cos + z * sin), wz + scale * (z * cos - x * sin), base);
        travel[i] = h;
        sum += h;
        moment += h * (z - meanZ);
        cross += side * h;
    }
    const slope = moment / (scale * denominator);
    const pitch = limit(-Math.atan(slope)) + (suspension ? mix(suspension.prevPitch, suspension.pitch, alpha) : 0);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const roll = limit(Math.atan(cross * cp / (6 * halfTrack * scale)))
        + (suspension ? mix(suspension.prevRoll, suspension.roll, alpha) : 0);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const y = sum / 6 - meanZ * scale * slope;
    const lift = cp * cr * scale;
    let raise = 0;
    for (let i = 0; i < 6; i++) {
        const x = (i % 2 ? 1 : -1) * halfTrack, z = axleZ[i >> 1];
        const low = y + scale * (cp * sr * x - sp * z);
        // Project the foot of the wheel through the same YXZ frame as Three.js.
        // Two corrections also account for travel along a tilted strut.
        let delta = (travel[i] - low) / lift;
        if (surface && (Math.abs(pitch) + Math.abs(roll) > 1e-7)) {
            for (let step = 0; step < 2; step++) {
                const side = cr * x - sr * delta;
                const fore = cp * z + sp * (sr * x + cr * delta);
                const h = sample(surface, wx + scale * (cos * side + sin * fore),
                    wz + scale * (cos * fore - sin * side), base);
                const next = (h - low) / lift;
                const error = Math.abs(next - delta);
                delta = next;
                if (error < 1e-7) break;
            }
        }
        travel[i] = delta;
        raise = Math.max(raise, delta - TRUCK_TRAVEL.compression);
    }
    // A bump stop carries the chassis upward. A deep rut may leave one wheel hanging.
    for (let i = 0; i < 6; i++) travel[i] = Math.max(-TRUCK_TRAVEL.extension, travel[i] - raise);
    return { y: y + raise * lift, pitch, roll, travel };
}

// The deployed ramp, freight deck and boots use the same parked transform.
export function truckRide(surface, wx, wz, yaw, scale, ground, convoy, alpha) {
    const docked = convoy.gateProgress > 0 || convoy.prevGateProgress > 0
        || convoy.passengerTransfer?.ramp?.deployment > 0
        || convoy.status === 'loading' || convoy.status === 'unloading';
    return truckContactPlane(surface, wx, wz, yaw, scale, Number.isFinite(ground) ? ground : 0,
        docked ? null : convoy.suspension, alpha);
}
