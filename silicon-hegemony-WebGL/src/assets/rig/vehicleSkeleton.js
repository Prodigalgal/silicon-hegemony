import { LIMB_IDS as L } from './rigConstants.js';

export const VEHICLE_RIG_VERSION = 1;
const isDoor = (limb) => limb === L.ACCESS_X || limb === L.ACCESS_Y;
const side = (x) => x < 0 ? 'left' : 'right';

export function validateVehicleMounts(patch) {
    for (const [name, values] of Object.entries(patch)) {
        if (!/^(?:(?:door|(?:left|right)(?:Wheel|Pod))[1-9]\d*|horseHead|horseTail|riderHead)$/.test(name) || !values ||
            typeof values !== 'object' || Array.isArray(values)) throw new TypeError(`Invalid vehicle mount "${name}"`);
        for (const [key, v] of Object.entries(values)) {
            const valid = key === 'pivot' ? Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 2)
                : key === 'swing' && name.startsWith('door') && Number.isFinite(v) && Math.abs(v) <= Math.PI;
            if (!valid) throw new RangeError(`Invalid vehicle mount "${name}.${key}"`);
        }
    }
}

export function mergeVehicleMounts(base, patch) {
    const next = { ...base };
    for (const [name, entry] of Object.entries(patch)) {
        if (entry === null) { delete next[name]; continue; }
        validateVehicleMounts({ [name]: entry });
        const pivot = entry.pivot ? Object.freeze([...entry.pivot]) : next[name]?.pivot;
        next[name] = Object.freeze({ ...next[name], ...entry, ...(pivot && { pivot }) });
    }
    return Object.freeze(next);
}

// Wheel order is front to back, independent of the number/order of decorative pieces.
// Existing procedural shapes supply rest pivots. New parts need only name their socket.
export function describeVehicle(layers, mounts = {}) {
    const parts = Object.values(layers).flat();
    const rows = (id) => [...new Set(parts.filter(p => p.limb === id).map(p => p.pivot[2]))].sort((a, b) => b - a);
    const wheels = rows(L.ROAD_WHEEL), pods = rows(L.HOVER_THRUSTER);
    const doors = [...new Set(parts.filter(p => isDoor(p.limb)).map(p => p.pivot.join(',')))];
    const bones = { body: { limb: L.RIGID, pivot: [0, 0, 0] } };
    function extract(part) {
        const { limb, pivot, amp, phaseOff, joint, kneeDrop, ...shape } = part;
        let socket;
        if (limb === L.ROAD_WHEEL) socket = side(pivot[0]) + 'Wheel' + (wheels.indexOf(pivot[2]) + 1);
        else if (limb === L.HOVER_THRUSTER) socket = side(pivot[0]) + 'Pod' + (pods.indexOf(pivot[2]) + 1);
        else if (isDoor(limb)) socket = 'door' + (doors.indexOf(pivot.join(',')) + 1);
        else if (limb === L.HORSE_HEAD) socket = 'horseHead';
        else if (limb === L.HORSE_TAIL) socket = 'horseTail';
        else if (limb === L.HEAD) socket = 'riderHead';
        else return part;
        if (!bones[socket]) {
            const adjustment = mounts[socket];
            bones[socket] = { limb, pivot: adjustment?.pivot ?? pivot, rest: pivot, amp: adjustment?.swing ?? amp,
                phaseOff, kneeDrop, joint };
        }
        return { ...shape, socket };
    }
    const model = Object.fromEntries(Object.entries(layers).map(([key, values]) => [key, values.map(extract)]));
    const axles = Object.values(bones).filter(bone => bone.limb === L.ROAD_WHEEL);
    const rear = axles.reduce((min, bone) => Math.min(min, bone.pivot[2]), Infinity);
    // Positive joint X is a 1-based suspension channel. Tracks and carts
    // retain their own chain / mounting solutions, never a sprung wheel.
    for (const [index, bone] of axles.entries()) {
        if (bone.kneeDrop || index >= 8) continue;
        bone.joint = [index + 1, 0, 0, bone.phaseOff ? bone.pivot[2] - rear : 0];
    }
    for (const name of Object.keys(mounts)) if (!Object.hasOwn(bones, name)) throw new Error(`Unknown vehicle mount "${name}"`);
    return { model, rig: { family: 'vehicle', version: VEHICLE_RIG_VERSION, bones } };
}

export function fitVehiclePart(shape, rig) {
    if (!shape.socket) return shape;
    const bone = rig.bones[shape.socket];
    if (!bone) throw new RangeError(`Invalid vehicle socket "${shape.socket}"`);
    const { pivot, rest = pivot } = bone;
    // Hinges move inside a door, axle and lift assemblies move as a whole.
    if (bone.limb !== L.ROAD_WHEEL && bone.limb !== L.HOVER_THRUSTER) return { ...shape, ...bone };
    return { ...shape, ...bone, x: shape.x + pivot[0] - rest[0], y: shape.y + pivot[1] - rest[1],
        z: shape.z + pivot[2] - rest[2] };
}
