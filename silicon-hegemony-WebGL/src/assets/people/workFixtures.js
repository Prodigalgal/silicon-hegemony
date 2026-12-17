import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';

// Local metres, like workProps. Uprights extend independently down to the terrain.
const timber = 0x91552f, grain = 0xc58c53, iron = 0x484945;
const box = (x, y, z, w, h, d, color, rz = 0) => ({ x, y, z, w, h, d, color, rz });
const sides = [-1, 1];

export const footing = Object.freeze({
    spade: { side: 0.62, depth: 0.77, top: 0.30, width: 0.046 },
    beam: { side: 0.789, depth: 0.394, top: 1.975, width: 0.108 },
    mallet: { side: 0.438, depth: 0.62, top: 0.94, width: 0.105 },
    float: { side: 0.496, depth: 0.713, top: 1.69, width: 0.086 },
});

function fixtures(type) {
    switch (type) {
        case 'post': return [box(0, 0.5, 0, 1, 1, 1, timber)];
        case 'cord': return [box(0, 0.5, 0, 0.018, 1, 0.018, 0xe6c497)];
        case 'earth': return [{ type: 'dodeca', r: 1, sy: 0.74, color: 0x83532f }];
        case 'spade': return sides.flatMap(s => [
            box(s * 0.62, 0.245, 0.77, 0.054, 0.047, 0.054, 0xf1b461),
            box(s * 0.62, 0.299, 0.77, 0.049, 0.015, 0.049, grain),
        ]);
        case 'beam': return [
            box(0, 2.025, 0.394, 1.754, 0.10, 0.117, grain),
            ...sides.flatMap(s => [
                box(s * 0.789, 1.866, 0.394, 0.126, 0.064, 0.126, iron),
                box(s * 0.683, 1.92, 0.394, 0.057, 0.118, 0.073, iron),
                { type: 'cyl', x: s * 0.683, y: 1.894, z: 0.394, rz: Math.PI / 2, r: 0.053, h: 0.073, color: grain },
                box(s * 0.652, 1.808, 0.468, 0.052, 0.52, 0.041, timber, -s * 0.725),
            ]),
        ];
        case 'mallet': return [
            box(0, 0.878, 0.516, 1.028, 0.119, 0.058, timber),
            box(0, 0.990, 0.620, 1.123, 0.10, 0.306, grain),
            box(0, 1.055, 0.545, 1.123, 0.030, 0.151, 0xe1ae72),
            box(0, 1.055, 0.698, 1.123, 0.030, 0.148, 0xd29a60),
            ...sides.flatMap(s => [
                box(s * 0.438, 0.877, 0.484, 0.042, 0.043, 0.016, iron),
                box(s * 0.297, 0.717, 0.62, 0.063, 0.44, 0.061, grain, s * 0.72),
                box(s * 0.454, 1.057, 0.62, 0.03, 0.04, 0.31, iron),
            ]),
        ];
        case 'float': return [
            box(0, 1.087, 0.645, 1.105, 1.19, 0.071, 0x967c68),
            box(0.087, 1.271, 0.600, 0.855, 0.757, 0.019, 0xe5d4b6),
            box(0, 1.701, 0.65, 1.17, 0.049, 0.14, grain),
            box(0, 0.51, 0.638, 1.17, 0.076, 0.15, timber),
            box(0.312, 0.852, 0.564, 0.277, 0.023, 0.086, timber),
            ...Array.from({ length: 2 }, (_, k) => {
                const offset = k % 2 ? 0.062 : 0;
                return [-1, 0, 1].map(i => box(i * 0.32 + offset - 0.03, 0.609 + k * 0.159, 0.602,
                    0.308, 0.147, 0.016, (i + k) % 2 ? 0xb36545 : 0xa75939));
            }).flat(),
            ...Array.from({ length: 5 }, (_, k) => box(-0.442, 0.951 + k * 0.159, 0.602,
                0.19, 0.147, 0.016, k % 2 ? 0xb36545 : 0xa75939)),
        ];
        default: throw new RangeError('Unknown work fixture ' + type);
    }
}

export function buildWorkFixture(type) {
    return mergeBoxSpecs(fixtures(type), true);
}
