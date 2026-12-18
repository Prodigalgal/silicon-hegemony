import { ROAD_LOADING, ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';
import { accessJoint, roadWheelJoint } from '../rig/vehicleJoints.js';
import { cabTrim } from './freightCab.js';

const plank = (x, y, z, w, h, d, color) => ({ x, y, z, w, h, d, color });
const graphite = 0x28323b, trim = 0x717c81, steel = 0xbcc5c3, leather = 0x554337;

export function freightTruckTrim() {
    const { radius, halfTrack, axleZ } = ROAD_WHEELS.truck;
    const parts = [
        ...cabTrim(),
        plank(0, 0.10, 0.02, 0.26, 0.06, 0.78, graphite),
        plank(0, 0.119, 0.456, 0.336, 0.038, 0.038, trim),
        plank(0, 0.18, 0.452, 0.172, 0.071, 0.008, graphite),
        plank(0, 0.31, 0.218, 0.308, 0.016, 0.253, trim),
        plank(0, 0.25, 0.341, 0.276, 0.086, 0.009, 0x243e4a),
        plank(0, 0.25, 0.349, 0.009, 0.088, 0.01, graphite),
        plank(0, 0.094, -0.362, 0.285, 0.035, 0.016, graphite),
        plank(0, 0.097, -0.37, 0.058, 0.016, 0.001, 0xe0d7b1),
    ];
    for (let n = -2; n <= 2; n++) parts.push(plank(0, 0.18 + n * 0.012, 0.458, 0.152, 0.004, 0.005, trim));
    for (const side of [-1, 1]) {
        const x = side * halfTrack;
        parts.push(
            plank(side * 0.114, 0.092, -0.369, 0.041, 0.019, 0.003, 0xe55d40),
            plank(side * 0.168, 0.28, 0.31, 0.032, 0.007, 0.009, graphite),
            plank(side * 0.18, 0.264, 0.31, 0.013, 0.046, 0.026, trim),
            plank(side * 0.159, 0.252, -0.14, 0.027, 0.008, 0.44, trim),
        );
        for (const z of [-0.335, -0.202, -0.062, 0.063]) {
            parts.push(plank(side * 0.173, 0.197, z, 0.009, 0.109, 0.015, trim),
                plank(side * 0.178, 0.22, z, 0.003, 0.006, 0.006, steel));
        }
        for (const z of axleZ) {
            const joint = roadWheelJoint([x, radius, z], radius, z > 0);
            const hub = (r, w, offset, color, seg) => ({ type: 'cyl', x: x + side * offset,
                y: radius, z, r, h: w, rz: Math.PI * 0.5, seg, color, ...joint });
            parts.push(hub(radius, 0.052, 0, 0x202326, 24), hub(0.039, 0.004, 0.025, trim, 16),
                hub(0.021, 0.004, 0.026, steel, 8));
            for (let n = 0; n < 16; n++) {
                const a = n * Math.PI / 8;
                parts.push({ ...plank(x + side * 0.026, radius + Math.sin(a) * 0.055,
                    z + Math.cos(a) * 0.055, 0.003, 0.007, 0.016, 0x30363c), rx: -a, ...joint });
            }
            for (let n = 0; n < 6; n++) {
                const angle = n * Math.PI / 3;
                parts.push({ ...plank(x + side * 0.027, radius + Math.sin(angle) * 0.029,
                    z + Math.cos(angle) * 0.029, 0.002, 0.008, 0.008, graphite), ...joint });
            }
        }
    }
    return mergeBoxSpecs(parts, true);
}

export function freightTailgate() {
    const { hingeY: y, hingeZ: z, gateHeight: height } = ROAD_LOADING.tailgate;
    const parts = [plank(0, y + height / 2, z, 0.315, height, 0.019, trim)];
    for (let n = -5; n <= 5; n++) {
        parts.push(plank(n * 0.027, y + height / 2, z + 0.0105, 0.023, height - 0.009, 0.003, n % 2 ? steel : 0xa0aaae));
    }
    for (const side of [-1, 1]) {
        parts.push(plank(side * 0.143, y + height / 2, z, 0.012, height, 0.024, graphite),
            plank(side * 0.115, y + 0.054, z - 0.0105, 0.045, 0.016, 0.003, 0xe99539),
            { type: 'cyl', x: side * 0.092, y, z, r: 0.012, h: 0.084, rz: Math.PI / 2, color: graphite });
    }
    return mergeBoxSpecs(parts, true);
}

export function cartTailboard() {
    const { hingeY: y, hingeZ: z } = ROAD_LOADING.cart;
    const joint = accessJoint([0, y, z], -Math.PI / 2, { axis: 'x' });
    return [
        plank(0, 0.300, -0.58, 0.62, 0.059, 0.045, 0x8f5b2b),
        plank(0, 0.361, -0.58, 0.62, 0.058, 0.045, 0x9f6834),
        ...[-1, 1].flatMap(side => [
            plank(side * 0.214, 0.33, -0.606, 0.046, 0.12, 0.009, graphite),
            plank(side * 0.214, 0.36, -0.613, 0.019, 0.019, 0.008, steel),
            { type: 'cyl', x: side * 0.214, y, z, r: 0.022, h: 0.13, rz: Math.PI / 2, color: trim },
        ]),
    ].map(part => ({ ...part, ...joint }));
}

export function truckBedFreight() {
    const parts = [plank(0, 0.181, -0.13, 0.25, 0.021, 0.30, leather)];
    for (const side of [-1, 1]) {
        for (const row of [-1, 1]) {
            const x = side * 0.061, z = row * 0.073 - 0.13;
            parts.push(plank(x, 0.268, z, 0.117, 0.153, 0.139, side === row ? 0xab804b : 0xcc9a61),
                plank(x, 0.269, z, 0.011, 0.16, 0.143, leather),
                plank(x, 0.269, z, 0.12, 0.16, 0.011, leather));
        }
    }
    return mergeBoxSpecs(parts, true);
}
