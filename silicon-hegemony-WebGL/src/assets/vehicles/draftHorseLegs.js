import { mergeColoredPrimitives } from '../voxelPrimitiveBuilder.js';
import { DRAFT_HORSE as skeleton } from '../rig/draftHorse.js';
import { LIMB_IDS as L } from '../rig/rigConstants.js';

function leg(front, left) {
    const { upper, lower, hoof, shoulderZ, hipZ, hipX } = skeleton;
    const x = (left ? -1 : 1) * hipX;
    const z = front ? shoulderZ : hipZ;
    const limb = front ? (left ? L.HORSE_FL : L.HORSE_FR) : (left ? L.HORSE_BL : L.HORSE_BR);
    const hip = { limb, pivot: [x, 0, z], amp: 0.92 };
    const shin = { ...hip, kneeDrop: upper };
    const ankle = -upper - lower;
    const foot = { ...shin, joint: [x, ankle, z, 2] };
    return [
        { x, y: -upper * 0.32, z, w: 0.093, h: upper + 0.035, d: front ? 0.106 : 0.123, color: 0x8f4e25, ...hip },
        { x, y: -upper * 0.68, z, w: 0.073, h: upper * 0.75, d: 0.081, color: 0x7a3e1b, ...hip },
        { x, y: -upper, z, w: 0.067, h: 0.046, d: 0.078, color: 0x653016, ...shin },
        { x, y: -upper - lower * 0.5, z, w: 0.05, h: lower, d: 0.054, color: 0x522810, ...shin },
        { x, y: ankle + 0.018, z, w: 0.059, h: 0.052, d: 0.065, color: left === front ? 0xe5c497 : 0x361c10, ...shin },
        { x, y: ankle - hoof * 0.40, z: z + 0.004, w: 0.067, h: hoof * 0.86, d: 0.077, color: 0x39261c, ...foot },
        { x, y: ankle + 0.002, z: z - 0.007, w: 0.056, h: 0.033, d: 0.060, color: 0x5c3d2c, ...foot },
        { x, y: ankle - hoof * 0.89, z: z + skeleton.soleZ, w: skeleton.soleWidth, h: hoof * 0.22, d: skeleton.soleLength, color: 0x231e1b, ...foot },
    ];
}

export function draftLegPair(frontLeft) {
    return mergeColoredPrimitives([...leg(true, frontLeft), ...leg(false, !frontLeft)]);
}
