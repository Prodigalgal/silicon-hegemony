import { TRUCK_CAB } from '@silicon-hegemony/core/game/battlefield/logistics/truckCab.js';
import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';
import { setVehiclePart } from '../rig/vehiclePartSlots.js';

const box = (x, y, z, w, h, d, color) => ({ x, y, z, w, h, d, color });
const frame = 0x344350, silver = 0xa4b0b6, rubber = 0x222930, panel = 0x637988;
const { hinge, handle, swing, seat, lowerStep, upperStep, floor } = TRUCK_CAB;

// The opening stays empty when the door swings out. Windows are open on the
// driver's side so the seat, wheel and boarding animation stay visible.
export function cabShell() {
    return [
        box(0, floor - 0.009, 0.218, 0.30, 0.018, 0.24),
        box(0, 0.219, 0.109, 0.30, 0.164, 0.018),
        box(0, 0.176, 0.321, 0.30, 0.08, 0.035),
        box(0.142, 0.182, 0.213, 0.016, 0.092, 0.198),
        ...[-1, 1].flatMap(side => [
            box(side * 0.14, 0.222, 0.326, 0.02, 0.162, 0.026),
            box(side * 0.141, 0.222, 0.123, 0.018, 0.162, 0.014),
        ]),
    ];
}

export function cabTrim() {
    const parts = [
        { type: 'cyl', x: 0.117, y: 0.323, z: 0.154, r: 0.009, h: 0.016, color: rubber },
        { type: 'cyl', x: 0.117, y: 0.392, z: 0.154, rt: 0.001, rb: 0.002, h: 0.129, seg: 6, color: frame },
        box(0, 0.213, 0.302, 0.257, 0.037, 0.056, rubber),
        box(0, 0.227, 0.271, 0.192, 0.013, 0.008, silver),
        box(0.149, 0.26, 0.22, 0.006, 0.069, 0.172, 0x365665),
        box(-0.168, lowerStep - 0.005, 0.159, 0.04, 0.01, 0.082, silver),
        box(-0.16, upperStep - 0.005, 0.159, 0.053, 0.01, 0.082, frame),
        box(-0.154, 0.193, 0.122, 0.009, 0.104, 0.008, silver),
    ];
    for (const z of [0.13, 0.19]) parts.push(box(-0.15, 0.093, z, 0.01, 0.068, 0.009, frame));
    for (const side of [-1, 1]) {
        const x = side * Math.abs(seat[0]);
        parts.push(box(x, seat[1] - 0.014, seat[2], 0.084, 0.028, 0.084, rubber),
            { ...box(x, 0.201, 0.149, 0.084, 0.096, 0.019, frame), rx: -0.11 },
            box(x, 0.261, 0.144, 0.056, 0.027, 0.018, rubber),
            box(side * 0.169, 0.154, 0.286, 0.038, 0.012, 0.17, frame),
            box(side * 0.169, 0.078, 0.202, 0.037, 0.098, 0.006, rubber),
            box(side * 0.167, 0.081, -0.337, 0.038, 0.101, 0.005, rubber),
            { ...box(side * 0.072, 0.249, 0.347, 0.089, 0.004, 0.004, frame), rz: 0.28 });
    }
    parts.push({ ...box(seat[0], 0.207, 0.266, 0.012, 0.014, 0.059, rubber), rx: 0.42 });
    for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        parts.push({ ...box(seat[0] + 0.029 * Math.sin(a), 0.219 + 0.025 * Math.cos(a),
            0.245 + 0.014 * Math.cos(a), 0.017, 0.005, 0.005, rubber), rz: -a, rx: 0.5 });
    }
    return parts;
}

export function cabDoor() {
    const parts = [
        box(-0.15, 0.181, 0.222, 0.014, 0.08, 0.182, panel),
        box(-0.15, 0.297, 0.222, 0.013, 0.01, 0.182, frame),
        box(-0.151, 0.221, 0.222, 0.016, 0.006, 0.182, silver),
        box(-0.157, 0.153, 0.222, 0.004, 0.006, 0.168, frame),
        box(-0.159, 0.183, handle[2], 0.005, 0.023, 0.047, rubber),
        box(...handle, 0.008, 0.007, 0.04, silver),
    ];
    for (const z of [0.137, 0.307]) parts.push(box(-0.15, 0.258, z, 0.013, 0.076, 0.012, frame));
    for (const dz of [-0.017, 0.017]) parts.push(box(-0.165, handle[1], handle[2] + dz, 0.014, 0.007, 0.005, silver));
    return setVehiclePart(mergeBoxSpecs(parts, true), 'access', 'y', [...hinge], { amount: swing });
}

// A seated representation is present only for the actual member of the driver station.
export function seatedDriver() {
    const [x, y, z] = seat;
    const suit = 0x526e76, skin = 0xce9468;
    const parts = [
        box(x, y + 0.042, z, 0.062, 0.083, 0.041, suit),
        box(x, y + 0.102, z + 0.007, 0.031, 0.037, 0.033, skin),
        box(x, y + 0.119, z + 0.007, 0.036, 0.011, 0.036, frame),
        box(x, y + 0.115, z + 0.027, 0.037, 0.005, 0.017, frame),
    ];
    for (const side of [-1, 1]) {
        parts.push(box(x + side * 0.016, y + 0.01, z + 0.027, 0.027, 0.023, 0.072, frame),
            { ...box(x + side * 0.036, y + 0.059, z + 0.021, 0.015, 0.019, 0.052, suit), rx: 0.42 },
            box(x + side * 0.029, y + 0.057, z + 0.05, 0.014, 0.017, 0.016, skin));
    }
    const geometry = mergeBoxSpecs(parts, true);
    geometry.userData.visibleChannel = 'driver';
    return geometry;
}
