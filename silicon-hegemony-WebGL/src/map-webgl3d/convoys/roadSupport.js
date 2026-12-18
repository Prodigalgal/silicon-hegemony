import { planeXToWorldX, planeYToWorldZ, worldToPlane, SANDTABLE_WIDTH, SANDTABLE_DEPTH } from '../webglSandtableLayout.js';
import { ROAD_LOADING, ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { DRAFT_HORSE } from '../../assets/rig/draftHorse.js';
import { truckContactPlane } from './truckSuspension.js';

const maxSlope = Math.sin(0.34);
const slopeAngle = n => Math.asin(Math.max(-maxSlope, Math.min(maxSlope, n)));

// The axle is rigid, while the four legs can reach independently. Both
// wheel contacts define the roll. The average at the shoulder and hip
// stations determines shaft pitch without rocking at the horse's step rate.
export function roadContactPlane(surface, wx, wz, yaw, scale, support, ground) {
    const base = Number.isFinite(ground) ? ground : 0;
    if (support === 'tailgate') return truckContactPlane(surface, wx, wz, yaw, scale, base);
    if (!surface || !(scale > 0)) return { y: base, pitch: 0, roll: 0 };
    const { halfTrack, axleZ } = ROAD_WHEELS.cart;
    const { hipX, rootZ, shoulderZ, hipZ, soleZ } = DRAFT_HORSE;
    const front = rootZ + shoulderZ + soleZ, hind = rootZ + hipZ + soleZ;
    const span = (front + hind) * 0.5 - axleZ;
    const sin = Math.sin(yaw) * scale, cos = Math.cos(yaw) * scale;
    const [px, pz] = worldToPlane(wx, wz);
    const probe = (x, z) => {
        const y = surface(px + (x * cos + z * sin) / SANDTABLE_WIDTH, pz + (z * cos - x * sin) / SANDTABLE_DEPTH);
        return Number.isFinite(y) ? (y - base) / scale : 0;
    };
    let pitch = 0, roll = 0, center = 0;
    // Reproject the supports after rotation. A planar grade converges on
    // the second pass and a flat road exits after just six samples.
    for (let pass = 0; pass < 5; pass++) {
        const cp = Math.cos(pitch), cr = Math.cos(roll), tilt = Math.sin(pitch) * Math.sin(roll);
        const lb = probe(-halfTrack * cr, axleZ * cp - halfTrack * tilt);
        const rb = probe(halfTrack * cr, axleZ * cp + halfTrack * tilt);
        const left = -hipX * cr, dz = hipX * tilt;
        const fore = (probe(left, front * cp - dz) + probe(-left, front * cp + dz)
            + probe(left, hind * cp - dz) + probe(-left, hind * cp + dz)) * 0.25;
        const rear = (lb + rb) * 0.5;
        const slope = (rear - fore) / span;
        const nextPitch = slopeAngle(pass ? slope : slope / Math.hypot(1, slope));
        const cross = (rb - lb) / (2 * halfTrack);
        const tangent = cross * Math.cos(nextPitch);
        const nextRoll = slopeAngle(pass ? cross / Math.cos(nextPitch) : tangent / Math.hypot(1, tangent));
        center = rear + axleZ * Math.sin(nextPitch);
        const settled = Math.abs(nextPitch - pitch) + Math.abs(nextRoll - roll) < 1e-7;
        pitch = nextPitch;
        roll = nextRoll;
        if (settled) break;
    }
    return { pitch, roll, y: base + center * scale, groundAt: (x, z) => probe(x, z) - center };
}

export function sampleForwardSlopePitch(sampleSurfaceElev, wx, wz, yaw, halfWheelBase) {
    const dx = Math.sin(yaw) * halfWheelBase;
    const dz = Math.cos(yaw) * halfWheelBase;
    const [fpx, fpy] = worldToPlane(wx + dx, wz + dz);
    const [rpx, rpy] = worldToPlane(wx - dx, wz - dz);
    const fElev = sampleSurfaceElev(fpx, fpy);
    const rElev = sampleSurfaceElev(rpx, rpy);
    if (!Number.isFinite(fElev) || !Number.isFinite(rElev)) return 0;
    const raw = Math.atan2(rElev - fElev, halfWheelBase * 2);
    return Math.max(-0.34, Math.min(0.34, raw));
}

// Sample the deployed platform using the same resting chassis transform as the vehicle layer.
export function roadLoadingSurface(points, surface, ground, side = null) {
    const [px, py] = points.vehicle;
    const { scale, accessYaw } = points;
    const layout = ROAD_LOADING[points.support];
    const { pitch, roll, y } = roadContactPlane(surface, planeXToWorldX(px), planeYToWorldZ(py),
        accessYaw, scale, points.support, surface?.(px, py) ?? ground);
    // Solve the local edge at a given horizontal offset from the vehicle.
    const x = side ?? -layout.topY * scale * Math.sin(roll);
    const height = layout.topY * scale / Math.cos(roll) + x * Math.tan(roll);
    const rear = layout.rear * scale;
    return { x, y: y + height * Math.cos(pitch) + rear * Math.sin(pitch), pitch, roll,
        z: height * Math.sin(pitch) - rear * Math.cos(pitch) };
}
