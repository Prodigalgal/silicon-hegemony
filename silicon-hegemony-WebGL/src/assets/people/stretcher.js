import { CARRY_GEOMETRY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalCarry.js';
import { WORLD_UNITS_PER_METRE } from '@silicon-hegemony/core/game/physicalScale.js';
import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';

export const RAIL_SPACING = 0.684;

export function createStretcher() {
    const half = CARRY_GEOMETRY.stretcher.offset;
    const tube = { type: 'cyl', rx: Math.PI / 2, seg: 10 };
    const pole = [{ ...tube, r: 0.023, h: (half + 0.097) * 2, color: 0x657176 }];
    const bed = [
        { w: RAIL_SPACING, h: 0.048, d: 1.84, color: 0x697954, y: -0.009 },
        { w: 0.56, h: 0.048, d: 1.78, color: 0x9ca780, y: 0.028 },
        { type: 'faceted', w: 0.46, h: 0.085, d: 0.265, color: 0xd0ceb4, y: 0.064, z: -0.70 },
    ];
    for (const sign of [-1, 1]) {
        pole.push({ ...tube, h: 0.219, r: 0.032, z: sign * half, color: 0x3d4041 },
            { ...tube, h: 0.026, r: 0.035, z: sign * 0.979, color: 0xe0b254 });
        bed.push({ x: sign * 0.304, h: 0.052, w: 0.06, d: 1.79, color: 0x75875a, y: 0.02 },
            { w: RAIL_SPACING + 0.036, h: 0.046, d: 0.064, z: sign * 0.821, y: -0.04, color: 0x546567 });
        for (const z of [-0.48, 0.02, 0.50]) {
            bed.push({ w: 0.067, h: 0.052, d: 0.055, x: sign * 0.33, z, color: 0xc2b38a });
        }
    }
    const build = (parts) => {
        const geometry = mergeBoxSpecs(parts, true);
        const scale = WORLD_UNITS_PER_METRE;
        return geometry.scale(scale, scale, scale);
    };
    return { cloth: build(bed), rail: build(pole) };
}
