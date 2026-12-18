import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { centerBodyMatrix, writeYXZMatrixSC } from './voxelUnitMatrices.js';

function residual(a, o, x, y, z, surface, level) {
    const X = a[o + 12] + x * a[o] + y * a[o + 4] + z * a[o + 8];
    const Z = a[o + 14] + x * a[o + 2] + y * a[o + 6] + z * a[o + 10];
    const Y = a[o + 13] + x * a[o + 1] + y * a[o + 5] + z * a[o + 9];
    return (surface ? surface(X / W + 0.5, Z / H + 0.5) : level) - Y;
}

// A rigid two-wheel carriage rocks about the axle. The hitch follows the
// terrain between the horse's legs, independent of the alternating hoof lifts.
export function fitChariotAxle(a, o, bucket, sin, cos, level, surface) {
    const { axle: [left, right], legs } = bucket.mount.rig;
    const [lx, ly, lz] = left.pivot, [rx, ry, rz] = right.pivot;
    const { widthScale: sx, heightScale: sy, lengthScale: sz, bodyCenterX, bodyCenterZ } = bucket;
    const X = (lx + rx) / 2, Z = (lz + rz) / 2;
    const hitchZ = (legs[0].hip.z + legs[2].hip.z) * 0.5;
    const dx = (rx - lx) * sx, dz = (hitchZ - Z) * sz;
    if (dx < 1e-6 || dz < 1e-6) return;
    const wx = a[o + 12] + bodyCenterX * a[o] + bodyCenterZ * a[o + 8];
    const wz = a[o + 14] + bodyCenterX * a[o + 2] + bodyCenterZ * a[o + 10];
    // Tilting the axle slightly moves each sample in XZ. Re-sample the
    // contacts after each correction and keep the model's world scale.
    for (let k = 0; k < 4; k++) {
        const l = residual(a, o, lx, ly - left.amp, lz, surface, level);
        const r = residual(a, o, rx, ry - right.amp, rz, surface, level);
        const h = residual(a, o, X, 0, hitchZ, surface, level);
        const mean = (l + r) / 2;
        if (Math.abs(r - l) + Math.abs(h - mean) < 1e-6) break;
        const rise = (h - mean) / dz;
        const pitch = -Math.asin(Math.max(-0.5, Math.min(0.5, a[o + 9] / sz + rise)));
        const cross = (r - l - (rz - lz) * sz * rise) / dx;
        const roll = Math.asin(Math.max(-0.5, Math.min(0.5, (a[o + 1] / sx + cross) / Math.cos(pitch))));
        writeYXZMatrixSC(a, o, wx, level, wz, sin, cos, pitch, roll, sx, sy, sz);
        centerBodyMatrix(a, o, bucket);
        a[o + 13] += residual(a, o, X, 0, hitchZ, surface, level);
    }
    a[o + 13] += 0.5 * (residual(a, o, lx, ly - left.amp, lz, surface, level)
        + residual(a, o, rx, ry - right.amp, rz, surface, level));
}
