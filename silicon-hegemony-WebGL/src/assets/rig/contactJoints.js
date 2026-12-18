import { CONTACT_POSES } from '../animation/contactPoses.js';
import { ANIM_ACTION_MODES as MODE } from './rigConstants.js';

const table = Object.fromEntries(Object.entries(CONTACT_POSES).map(([name, values]) => {
    if (!Object.hasOwn(MODE, name)) throw new Error(`Unknown contact pose ${name}`);
    return [MODE[name], values];
}));

export function sampleContactArm(mode, left, blend, out) {
    const arms = table[mode];
    if (!arms) return;
    const [from, to] = arms[left ? 0 : 1];
    if (out) {
        out.rx = from[0] + blend * (to[0] - from[0]);
        out.ry = from[1] + blend * (to[1] - from[1]);
        out.rz = from[2] + blend * (to[2] - from[2]);
    }
    return from[3] + blend * (to[3] - from[3]);
}

const vec = (values) => `vec4(${values.map((n) => n.toFixed(6)).join(', ')})`;
export const CONTACT_JOINTS_GLSL = `
bool contactArm(float mode, bool left, float amount, out vec4 angles) {
    ${Object.entries(table).map(([mode, [[a, b], [c, d]]]) => `if (mode == ${mode}.0) {
        angles = mix(left ? ${vec(a)} : ${vec(c)}, left ? ${vec(b)} : ${vec(d)}, amount);
        return true;
    }`).join(' else ')}
    return false;
}`;
