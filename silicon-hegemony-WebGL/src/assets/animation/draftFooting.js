import { DRAFT_HORSE as horse } from '../rig/draftHorse.js';

const clamp = (v, n) => Math.max(-n, Math.min(n, v));

// Express the anchor in the heading at mid-stance, independently of how
// the axle rocks today. The same circular arc also works backwards.
export function draftFooting(distance, curvature, plane, front, left) {
    const k = Math.abs(curvature) > 1e-5 ? curvature : 0;
    const a = distance * k, sin = Math.sin(a), cos = Math.cos(a);
    const dx = k ? (1 - cos) / k : 0, dz = k ? sin / k : distance;
    const cp = Math.cos(plane.pitch), sp = Math.sin(plane.pitch);
    const cr = Math.cos(plane.roll), sr = Math.sin(plane.roll);
    const x = left ? -horse.hipX : horse.hipX;
    const z = horse.rootZ + (front ? horse.shoulderZ : horse.hipZ) + horse.soleZ;
    const w = horse.soleWidth / 2, d = horse.soleLength / 2;
    const ground = (u, v) => plane.groundAt?.(dx + u * cos + v * sin, dz + v * cos - u * sin) ?? 0;
    // Estimate the ground normal at the fixed print, not below the moving hip.
    const pitch = clamp(Math.atan((ground(x, z - d) - ground(x, z + d)) / (2 * d)), 0.55);
    const pc = Math.cos(pitch), ps = Math.sin(pitch);
    const roll = clamp(Math.atan((ground(x + w, z) - ground(x - w, z)) * pc / (2 * w)), 0.55);
    const rc = Math.cos(roll), rs = Math.sin(roll);
    const u = x * rc, v = z * pc + x * rs * ps;
    // A ridge can lift just one edge. Support the highest of the centre
    // and four projected corners so the rigid sole cannot cut into it.
    const edge = (side, end) => ground(u + side * rc, v + end * pc + side * rs * ps) - side * rs * pc + end * ps;
    const height = Math.max(ground(u, v), edge(-w, -d), edge(-w, d), edge(w, -d), edge(w, d));
    const sx = dx + u * cos + v * sin, sz = dz + v * cos - u * sin;
    const vertical = cp * height + sp * sz;
    const lateral = cr * sx + sr * vertical - x;
    const reach = cp * sz - sp * height - z;
    const lift = cr * vertical - sr * sx;
    // Extract YXZ angles of the sole relative to the tilted chassis.
    const forwardY = -cp * ps + sp * cos * pc;
    const rightY = cr * (cp * pc * rs + sp * (cos * ps * rs - sin * rc)) - sr * (cos * rc + sin * ps * rs);
    const upY = cr * (cp * pc * rc + sp * (cos * ps * rc + sin * rs)) - sr * (sin * ps * rc - cos * rs);
    return {
        reach, lateral, lift: clamp(lift, 0.105),
        pitch: Math.asin(clamp(sr * sin * pc - cr * forwardY, 1)),
        yaw: Math.atan2(cr * sin * pc + sr * forwardY, cp * cos * pc + sp * ps),
        roll: Math.atan2(rightY, upY),
    };
}
