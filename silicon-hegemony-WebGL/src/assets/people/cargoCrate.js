import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';

// Unit cargo instances share this local scale, including older hand-span sized loads.
export const HELD_CRATE_EDGE = 0.28;
export const CARGO_GRIPS = Object.freeze([-1, 1].map((side) => Object.freeze([side * HELD_CRATE_EDGE / 2, 0, 0])));

export const LID_HINGE = [0, 0.100, 0.125];
export const LID_ANGLE = 1.70;
export const LID_GRIPS = [-1, 1].map(side => [side * 0.085, 0.108, -0.116]);

export function buildCargoCrate(piece = 'closed') {
    const parts = [];
    const plank = (x, y, z, w, h, d, color) => parts.push({ x, y, z, w, h, d, color });
    const edge = HELD_CRATE_EDGE, height = edge * CARGO_HEIGHT_METRES / CARGO_EDGE_METRES;
    if (piece === 'lid') {
        for (let i = -1; i <= 1; i++) {
            plank(0, 0.100, i * 0.084, 0.257, 0.017, 0.081, i ? 0xfff6ec : 0xe6dfd6);
        }
        for (const x of [-0.085, 0.085]) plank(x, 0.109, 0, 0.018, 0.006, 0.249, 0x625e58);
        return mergeBoxSpecs(parts, true);
    }
    const open = piece === 'body';
    if (open) {
        plank(0, -0.105, 0, 0.254, 0.014, 0.25, 0x93857b);
        for (const s of [-1, 1]) plank(s * 0.118, -0.008, 0, 0.008, 0.194, 0.24, 0x93857b);
    } else plank(0, 0, 0, edge - 0.033, height - 0.014, edge - 0.029, 0x93857b);
    for (let i = -1; i <= 1; i++) {
        if (!open) plank(0, height / 2 - 0.012, i * 0.084, 0.257, 0.017, 0.081, i ? 0xfff6ec : 0xe6dfd6);
        for (const side of [-1, 1]) {
            plank(0, i * 0.069, side * 0.129, 0.26, 0.066, 0.014, i ? 0xf8f0e8 : 0xe3dbcc);
        }
    }
    for (const side of [-1, 1]) {
        const x = side * 0.086;
        if (open) {
            for (const z of [-0.131, 0.131]) plank(x, -0.006, z, 0.018, height - 0.012, 0.018, 0x625e58);
            plank(x, 0.099, 0.131, 0.042, 0.019, 0.017, 0xb0afaa);
        } else plank(x, 0, 0, 0.018, height, edge, 0x625e58);
        for (const end of [-1, 1]) {
            plank(side * 0.13, 0, end * 0.12, 0.02, height, 0.034, 0xfffbf2);
            plank(side * 0.13, end * 0.081, 0, 0.016, 0.048, 0.216, 0xe9d8c0);
            plank(x, 0.04, end * 0.137, 0.024, 0.028, 0.006, 0xb0afaa);
        }
        plank(side * 0.124, 0, 0, 0.006, 0.083, 0.146, 0x302d2c);
        plank(side * 0.132, 0, 0, 0.016, 0.022, 0.164, 0xe7ded4);
    }
    return mergeBoxSpecs(parts, true);
}
