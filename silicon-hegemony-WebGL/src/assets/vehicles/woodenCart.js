import { cartWheelJoint } from '../rig/vehicleJoints.js';
import { ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { CART_BENCH as b } from '@silicon-hegemony/core/game/battlefield/logistics/cartBench.js';

const { radius: wheelRadius, halfTrack, axleZ } = ROAD_WHEELS.cart;

export function benchParts() {
    const parts = [];
    const plank = (x, y, z, w, h, d, color) => parts.push({ x, y, z, w, h, d, color });
    const oak = 0x965928, dark = 0x4c301d, brass = 0xc99443;
    plank(0, b.seatY - 0.025, b.seatZ, 0.56, 0.05, 0.15, oak);
    plank(0, b.seatY - 0.006, b.seatZ, 0.38, 0.015, 0.143, 0x603922);
    plank(0, b.footY - 0.014, b.footZ, 0.645, 0.028, 0.144, oak);
    for (const side of [-1, 1]) {
        const x = b.stepX * side, grip = b.railX * side;
        plank(x, b.stepY - 0.013, b.stepZ, 0.117, 0.026, 0.186, oak);
        for (const dz of [-0.065, 0.065]) {
            plank(x, b.stepY - 0.031, b.stepZ + dz, 0.12, 0.012, 0.021, dark);
            plank(0.31 * side, (b.footY + b.stepY) / 2 - 0.02, b.stepZ + dz,
                0.023, b.footY - b.stepY + 0.035, 0.019, dark);
            plank(x, b.stepY, b.stepZ + dz, 0.024, 0.006, 0.013, brass);
        }
        plank(grip, b.railY - 0.061, b.railZ, 0.035, 0.172, 0.035, dark);
        plank(grip, b.railY, b.railZ, 0.046, 0.035, 0.049, brass);
        plank(side * 0.14, 0.49, 0.244, 0.018, 0.114, 0.019, dark);
        plank(side * 0.14, 0.539, 0.244, 0.044, 0.015, 0.029, brass);
    }
    return parts;
}

export function cartShafts() {
    const pieces = [
        { x: 0, y: 0.27, z: 0.28, w: 0.44, h: 0.045, d: 0.05, color: 0x5c3616 },
        { type: 'cyl', x: 0, y: wheelRadius, z: axleZ, r: 0.029, h: 2 * halfTrack, seg: 10,
            rz: Math.PI / 2, color: 0x493224 },
    ];
    for (const side of [-1, 1]) {
        const x = 0.21 * side;
        pieces.push({ x, y: 0.34, z: 0.56, w: 0.048, h: 0.052, d: 0.84, rx: -0.10, color: 0x73441d });
        for (const z of [0.18, 0.28, 0.545, 0.883]) {
            const y = 0.34 + (z - 0.56) * Math.tan(0.10);
            pieces.push({ x, y, z, w: 0.056, h: 0.063, d: 0.036, rx: -0.10, color: 0x482715 },
                { type: 'cyl', x: x + 0.029 * side, y, z, r: 0.009, h: 0.005, seg: 6, rz: Math.PI / 2, color: 0xc89d53 });
        }
        pieces.push({ x: side * 0.19, y: 0.407, z: 0.884, w: 0.048, h: 0.068, d: 0.028, color: 0x583016 });
    }
    return pieces;
}

export function cartWheel(side) {
    const x = side * halfTrack, y = wheelRadius, z = axleZ;
    const joint = cartWheelJoint([x, y, z], y);
    const parts = [];
    const ring = (outer, inner, width, color) => {
        const count = 20;
        const step = Math.PI * 2 / count;
        const radius = (outer + inner) / 2;
        for (let i = 0; i < count; i++) {
            const rx = i * step;
            parts.push({ x, y: y + Math.cos(rx) * radius, z: z + Math.sin(rx) * radius,
                w: width, h: outer - inner, d: 2 * outer * Math.tan(step / 2), rx, color, ...joint });
        }
    };
    ring(wheelRadius, wheelRadius - 0.015, 0.054, 0x353740);
    ring(wheelRadius - 0.015, wheelRadius - 0.046, 0.058, 0x965225);
    for (let i = 0; i < 5; i++) {
        parts.push({ x, y, z, w: 0.034, h: 0.39, d: 0.022, rx: Math.PI * i / 5, color: 0xad7137, ...joint });
    }
    parts.push({ type: 'cyl', x, y, z, r: 0.06, h: 0.084, seg: 12, rz: Math.PI / 2, color: 0x663717, ...joint },
        { type: 'cyl', x: side * 0.412, y, z, r: 0.046, h: 0.013, seg: 10, rz: Math.PI / 2, color: 0x47423e, ...joint });
    return parts;
}

export function cartAxleCap(side) {
    return { type: 'cyl', x: (halfTrack + 0.05) * side, y: wheelRadius, z: axleZ, r: 0.028, h: 0.01,
        seg: 6, rz: Math.PI / 2, ...cartWheelJoint([side * halfTrack, wheelRadius, axleZ], wheelRadius) };
}

export function tiedSheaves() {
    const parts = [];
    for (const side of [-1, 1]) {
        const x = side * 0.108;
        const bale = { type: 'cyl', x, y: 0.553, seg: 10, rx: Math.PI / 2 };
        parts.push({ ...bale, z: -0.245, r: 0.097, h: 0.546, color: side > 0 ? 0xd99b30 : 0xedb845 });
        for (const end of [-1, 1]) {
            parts.push({ ...bale, z: -0.245 + end * 0.148, r: 0.102, h: 0.024, color: 0x805123 },
                { ...bale, z: -0.245 + end * 0.273, r: 0.074, h: 0.008, color: 0xf2c569 },
                { ...bale, z: -0.245 + end * 0.278, r: 0.026, h: 0.007, color: 0xb77b31 });
        }
    }
    return parts;
}
