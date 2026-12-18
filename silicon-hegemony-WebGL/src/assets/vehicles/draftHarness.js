import { DRAFT_HORSE as rig } from '../rig/draftHorse.js';
import { LIMB_IDS as L } from '../rig/rigConstants.js';

const block = (x, y, z, w, h, d, color, mount) => ({ x, y, z, w, h, d, color, ...mount });
const head = { limb: L.HORSE_HEAD, pivot: rig.neck };
const cap = { limb: L.HEAD, pivot: [0, 0.63, 0.17] };
const leather = 0x482715, brass = 0xc99443, skin = 0xd79c6b, cloth = 0x996036;
const dark = 0x231711, harness = 0x673b21, linen = 0xe6c48a;

function reins(side, arm) {
    const path = t => [
        side * (0.114 - t * 0.025 + 0.074 * Math.sin(t * Math.PI)),
        0.591 + 0.069 * t - 0.016 * Math.sin(t * Math.PI),
        rig.reinStart + t * (rig.reinEnd - rig.reinStart),
    ];
    const parts = [];
    for (let n = 0; n < 8; n++) {
        const [x, y, z] = path(n / 8);
        const [a, b, c] = path((n + 1) / 8);
        const length = Math.hypot(a - x, b - y, c - z);
        parts.push({ ...block((x + a) / 2, (y + b) / 2, (z + c) / 2, 0.009, 0.012, length + 0.004, leather, arm),
            rx: -Math.atan2(b - y, c - z), ry: Math.asin((a - x) / length), joint: [...rig.neck, -2] });
    }
    return parts;
}

export function cartDriver() {
    const parts = [
        block(0, 0.548, 0.167, 0.161, 0.188, 0.12, cloth),
        block(0, 0.496, 0.167, 0.169, 0.031, 0.128, leather),
        block(0, 0.621, 0.17, 0.177, 0.042, 0.134, linen),
        block(0, 0.691, 0.178, 0.122, 0.122, 0.118, skin, cap),
        block(0, 0.706, 0.134, 0.132, 0.093, 0.059, dark, cap),
        block(0, 0.674, 0.238, 0.023, 0.027, 0.019, 0xb87750, cap),
        { type: 'cone', x: 0, y: 0.793, z: 0.177, r: 0.14, h: 0.091, seg: 10, color: 0xbe8c42, ...cap },
        { type: 'cyl', x: 0, y: 0.749, z: 0.177, r: 0.14, h: 0.012, seg: 10, color: 0x855326, ...cap },
        { type: 'cyl', x: 0, y: 0.797, z: 0.177, r: 0.071, h: 0.014, seg: 10, color: harness, ...cap },
    ];
    for (const side of [-1, 1]) {
        const arm = { limb: side < 0 ? L.LEFT_ARM : L.RIGHT_ARM, pivot: [side * 0.106, 0.60, 0.17] };
        const x = side * 0.114;
        parts.push(
            block(side * 0.034, 0.697, 0.239, 0.016, 0.011, 0.006, dark, cap),
            block(side * 0.063, 0.681, 0.171, 0.018, 0.027, 0.032, skin, cap),
            block(side * 0.108, 0.582, 0.212, 0.069, 0.08, 0.137, cloth, { ...arm, rx: 0.36 }),
            block(x, 0.572, 0.304, 0.051, 0.048, 0.113, linen, { ...arm, rx: -0.27 }),
            block(x, 0.581, 0.338, 0.057, 0.053, 0.017, leather, { ...arm, rx: -0.27 }),
            block(x, 0.591, rig.reinStart, 0.046, 0.052, 0.052, skin, arm),
            block(x * 0.86, 0.599, rig.reinStart, 0.025, 0.03, 0.032, skin, arm),
            block(side * 0.058, 0.482, 0.245, 0.078, 0.074, 0.181, 0x433b32),
            block(side * 0.064, 0.394, 0.31, 0.068, 0.163, 0.068, 0x433b32),
            block(side * 0.064, 0.314, 0.329, 0.078, 0.053, 0.115, dark),
            ...reins(side, arm),
        );
    }
    // -2 is the flexible rein, -3 belongs to the driver. Both disappear
    // while the assigned operator is still walking to the open platform.
    for (const part of parts) part.joint ??= [0, 0, 0, -3];
    return parts;
}

export function harnessDetails() {
    const parts = [
        block(0, 0.468, 0.532, 0.304, 0.184, 0.214, 0x95522d),
        block(0, 0.424, 0.905, 0.306, 0.242, 0.151, 0x8a4926),
        block(0, 0.446, 0.886, 0.323, 0.266, 0.046, leather, { rx: 0.18 }),
        block(0, 0.45, 0.648, 0.312, 0.282, 0.027, harness),
        block(0, 0.76, 1.141, 0.16, 0.024, 0.113, 0xa66034, head),
        block(0, 0.696, 1.221, 0.047, 0.105, 0.093, 0xf5d9a4, { ...head, rx: 0.36 }),
        block(0, 0.662, 1.239, 0.158, 0.145, 0.026, leather, { ...head, rx: 0.36 }),
        block(0, 0.612, 1.308, 0.125, 0.021, 0.079, 0x402318, { ...head, rx: 0.32 }),
    ];
    for (const s of [-1, 1]) {
        parts.push(
            block(s * 0.077, 0.708, 1.155, 0.014, 0.024, 0.027, dark, head),
            block(s * 0.085, 0.713, 1.16, 0.005, 0.008, 0.009, 0xf6dfbf, head),
            block(s * 0.057, 0.651, 1.305, 0.014, 0.023, 0.034, dark, { ...head, rx: 0.32 }),
            block(s * 0.08, 0.692, 1.112, 0.014, 0.15, 0.018, leather, { ...head, rx: -0.14 }),
            block(s * 0.082, 0.654, 1.172, 0.014, 0.018, 0.135, leather, { ...head, rx: 0.18 }),
            block(s * 0.089, 0.66, rig.reinEnd, 0.019, 0.036, 0.035, brass, head),
            block(s * 0.168, 0.425, 0.886, 0.017, 0.049, 0.055, brass),
            block(s * 0.178, 0.415, 0.708, 0.018, 0.034, 0.354, harness),
            block(s * 0.178, 0.426, 0.644, 0.021, 0.045, 0.041, brass),
            block(s * 0.19, 0.387, 0.545, 0.037, 0.078, 0.034, leather),
        );
    }
    return parts;
}
