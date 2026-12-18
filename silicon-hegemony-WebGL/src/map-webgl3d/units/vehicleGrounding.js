import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { LIMB_IDS as L } from '../../assets/rig/rigConstants.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../webglSandtableLayout.js';
import { writeYXZMatrixSC, centerBodyMatrix } from './voxelUnitMatrices.js';

const cache = new WeakMap();
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const height = (sample, x, z, fallback) => {
    const value = sample(x / W + 0.5, z / D + 0.5);
    return Number.isFinite(value) ? value : fallback;
};

// Geometry changes replace the mesh and therefore invalidate the cached
// contacts. A rigid crawler rides on the track, not the buried road wheels.
export function chassisContacts(bucket) {
    const geo = bucket.hullMesh.geometry;
    if (cache.has(geo)) return cache.get(geo);
    const rig = geo.userData.vehicleSkeleton;
    if (!rig || bucket.mount) return null;
    const points = [];
    const ground = -bucket.groundOffset / bucket.heightScale;
    const add = (x, y, z, channel = 0) => points.push({ x, y, z, channel,
        lateral: (x - bucket.bodyCenterX) * bucket.widthScale,
        forward: (z - bucket.bodyCenterZ) * bucket.lengthScale, residual: 0 });
    for (const bone of Object.values(rig.bones)) {
        if (bone.limb !== L.ROAD_WHEEL) continue;
        const [x, y, z] = bone.pivot;
        if (bone.kneeDrop) add(bone.kneeDrop, ground, z);
        else add(x, y - bone.amp, z, bone.joint?.[0] ?? 0);
    }
    const hover = points.length === 0 && bucket.rigProfile.locomotion === 'hover';
    if (hover) {
        for (const x of [-0.35, 0.35]) for (const z of [-0.37, 0.37]) {
            add(bucket.bodyCenterX + x, ground, bucket.bodyCenterZ + z);
        }
    }
    if (points.length < 2) return null;
    if (points.length === 2) {
        // A two-wheel body needs the third support under its trailing end.
        add(bucket.bodyCenterX, ground, bucket.bodyCenterZ - 0.36);
    }
    let cx = 0, cz = 0, xx = 0, zz = 0, xz = 0;
    for (const p of points) { cx += p.lateral; cz += p.forward; }
    cx /= points.length; cz /= points.length;
    for (const p of points) {
        p.dx = p.lateral - cx; p.dz = p.forward - cz;
        xx += p.dx * p.dx; xz += p.dx * p.dz; zz += p.dz * p.dz;
    }
    const determinant = xx * zz - xz * xz;
    if (!(determinant > 1e-14)) return null;
    const result = { points, hover, xx, zz, xz, determinant, springs: points.some(p => p.channel > 0) };
    cache.set(geo, result);
    return result;
}

// Resolve the best supporting plane in the yaw frame, then resample at the
// actual rotated footprints. One sprung wheel can climb an uneven patch
// without forcing all of its neighbours off the ground. The simulation
// remains authoritative for every X/Z and yaw, including while paused.
export function fitChassis(root, slot, bucket, contact, x, z, base, sin, cos, pitch, roll, bob, sample) {
    const { points, hover, xx, zz, xz, determinant, springs } = contact;
    let xy = 0, zy = 0;
    for (const p of points) {
        const y = height(sample, x + p.lateral * cos + p.forward * sin, z - p.lateral * sin + p.forward * cos, base) - base;
        xy += p.dx * y; zy += p.dz * y;
    }
    const gradientX = (xy * zz - zy * xz) / determinant;
    const gradientZ = (zy * xx - xy * xz) / determinant;
    const slope = clamp(-Math.atan(gradientZ), -0.55, 0.55);
    const bank = clamp(Math.atan(gradientX * Math.cos(slope)), -0.48, 0.48);
    const terrainWeight = hover ? 0.58 : 1;
    const off = slot * 16;
    writeYXZMatrixSC(root, off, x, base + bucket.groundOffset, z, sin, cos,
        slope * terrainWeight + pitch, bank * terrainWeight + roll, bucket.widthScale, bucket.heightScale, bucket.lengthScale);
    centerBodyMatrix(root, off, bucket);
    let total = 0, highest = -Infinity, fixed = -Infinity;
    for (const p of points) {
        const px = root[off + 12] + root[off] * p.x + root[off + 4] * p.y + root[off + 8] * p.z;
        const py = root[off + 13] + root[off + 1] * p.x + root[off + 5] * p.y + root[off + 9] * p.z;
        const pz = root[off + 14] + root[off + 2] * p.x + root[off + 6] * p.y + root[off + 10] * p.z;
        p.residual = height(sample, px, pz, base) - py;
        total += p.residual;
        highest = Math.max(highest, p.residual);
        if (!p.channel) fixed = Math.max(fixed, p.residual);
    }
    const stroke = metresToWorld(0.14);
    const rest = Number.isFinite(fixed) ? fixed : total / points.length + bob;
    const heave = hover ? highest + bob : springs ? Math.max(highest - stroke, rest) : highest;
    root[off + 13] += heave;
    if (!springs) return;
    const up = Math.max(1e-5, root[off + 5]);
    for (const p of points) {
        if (!p.channel) continue;
        const index = p.channel - 1;
        const attr = index < 4 ? bucket.leftFootAttr : bucket.rightFootAttr;
        const dy = clamp(p.residual - heave, -stroke, stroke);
        attr.array[slot * 4 + index % 4] = dy / up;
    }
}
