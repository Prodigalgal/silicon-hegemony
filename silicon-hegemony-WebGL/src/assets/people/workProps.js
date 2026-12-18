import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';

// Tool-local coordinates in metres. Positive Y runs up the handle from the contact edge.
const wood = [0x95623d, 0x946033, 0x805132, 0xd99847, 0x477584];
const metal = [0x77726b, 0xab8048, 0x596570, 0x92a0ab, 0xb5dbed];
const band = [0x5f4432, 0x3c3327, 0x2a353d, 0x25323a, 0x3eaeb6];
const box = (x, y, z, w, h, d, color, options) => ({ x, y, z, w, h, d, color, ...options });
const pole = (y, h, r, color) => ({ type: 'cyl', y, h, r, seg: 8, color });
const bevel = { type: 'faceted' };

export function describeWorkProp(type, era) {
    const grip = wood[era], surface = metal[era], trim = band[era];
    if (type === 'mobility-aid') return {
        parts: [pole(0.47, 0.88, 0.019, era < 2 ? grip : surface),
            pole(0.033, 0.066, 0.029, trim),
            box(0, 0.91, 0, 0.043, 0.057, 0.145, grip, bevel),
            pole(0.82, 0.07, 0.024, trim)],
        right: [0, 0.91, 0],
    };
    if (type === 'spade' || type === 'hoe') {
        const shovel = type === 'spade';
        const parts = [pole(0.667, 1.05, 0.022, grip), pole(0.24, 0.186, 0.032, surface),
            pole(1.093, 0.16, 0.027, trim), pole(0.70, 0.154, 0.025, trim)];
        if (shovel) {
            parts.push(box(0, 0.128, 0, 0.205, 0.256, 0.041, surface,
                { type: 'faceted', sections: [[-0.5, 0.35], [-0.28, 0.96], [0.5, 1]] }),
            box(0, 0.207, 0.018, 0.045, 0.16, 0.036, surface, bevel));
            if (era >= 2) parts.push(box(0, 1.18, 0, 0.192, 0.037, 0.047, trim, bevel));
        } else {
            parts.push(box(0, 0.148, 0.022, 0.229, 0.042, 0.086, surface),
                box(0, 0.079, 0.023, 0.197, 0.16, 0.028, surface, { rx: 0.24 }));
        }
        return { parts, left: [0, 0.742, 0], right: [0, 1.06, 0] };
    }
    if (type === 'beam') {
        const parts = [box(0, 0, 0, 1.46, 0.131, 0.128, era === 4 ? 0x91a7b0 : 0xc3884a, bevel)];
        for (const sign of [-1, 1]) {
            parts.push(box(0.676 * sign, 0, 0, 0.046, 0.138, 0.136, trim, bevel));
            if (era <= 3) parts.push(box(0.315 * sign, 0.013, 0.065, 0.356, 0.012, 0.005, 0xa56b38));
        }
        return { parts, left: [-0.232, -0.065, -0.025], right: [0.232, -0.065, -0.025] };
    }
    if (type === 'float') return {
        parts: [box(0, 0.042, 0.091, 0.249, 0.159, 0.019, surface, bevel),
            box(0, 0, 0, 0.143, 0.034, 0.034, grip),
            ...[-1, 1].map((s) => box(s * 0.063, 0.017, 0.048, 0.023, 0.036, 0.10, trim))],
        right: [0, 0, 0],
    };
    if (type === 'spanner') return {
        parts: [box(0, 0.079, 0, 0.036, 0.34, 0.022, surface, bevel),
            box(0, -0.015, 0, 0.047, 0.161, 0.034, trim, bevel),
            box(0, 0.24, 0, 0.122, 0.041, 0.024, surface),
            ...[-1, 1].map((s) => box(0.049 * s, 0.269, 0, 0.031, 0.064, 0.027, surface, { rz: -0.15 * s }))],
        right: [0, 0, 0],
    };
    const mallet = type === 'mallet';
    return {
        parts: [pole(0.105, 0.407, 0.022, grip), pole(-0.012, 0.156, 0.026, trim),
            box(0, 0.272, 0.016, 0.086, mallet ? 0.139 : 0.088, mallet ? 0.197 : 0.143, mallet ? grip : surface, bevel),
            box(0, 0.272, mallet ? 0.117 : 0.091, 0.088, 0.086, 0.025, surface, bevel)],
        right: [0, 0, 0],
    };
}

export function buildWorkProp(type, era) {
    const { parts, left, right } = describeWorkProp(type, era);
    const geometry = mergeBoxSpecs(parts, true);
    geometry.userData.workGrips = { left, right };
    return geometry;
}
