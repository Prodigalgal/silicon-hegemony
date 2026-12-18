import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { bevel, contour, fine, mid, rounded } from './figureParts.js';

function backpack({ base, trim }, look, height, fabric) {
    base(0, 1.17, -0.203, 0.333, height, 0.196, fabric, { ...bevel, prop: 'PACK' });
    trim(0, 1.17 + height * 0.18, -0.297, 0.283, 0.139, 0.056, look.leather, { ...mid, ...bevel, prop: 'PACK' });
    for (const side of [-1, 1]) {
        base(side * 0.121, 1.188, 0.109, 0.039, 0.403, 0.047, look.leather, { rz: -0.12 * side, rx: -0.094 });
        trim(side * 0.127, 1.124, 0.143, 0.046, 0.054, 0.012, look.metal, fine);
        trim(side * 0.107, 1.169, -0.309, 0.021, height * 0.84, 0.025, look.leather, { ...mid, prop: 'PACK' });
    }
}

function sideBag({ base, trim }, look, side, color = look.leather) {
    const x = side * 0.144;
    base(x, 0.898, 0.118, 0.107, 0.171, 0.10, color, { ...bevel, ry: side * 0.44 });
    trim(x, 0.923, 0.165, 0.092, 0.047, 0.017, look.leather, { ...mid, ry: side * 0.44 });
    trim(x, 0.913, 0.182, 0.018, 0.019, 0.015, look.metal, fine);
}

function baldric({ trim }, look, side) {
    trim(0, 1.168, 0.126, 0.057, 0.506, 0.032, look.leather, { rz: side * 0.58 });
    trim(-side * 0.062, 1.257, 0.15, 0.07, 0.049, 0.019, look.metal, { ...mid, rz: side * 0.58 });
}

function workKit(parts, look) {
    const { base, trim } = parts;
    const { era, technical, metal } = look;
    const apron = technical ? 0x364b53 : era >= 3 ? 0xba6030 : 0x87543c;
    base(0, 1.046, 0.136, 0.273, 0.359, 0.033, apron, contour);
    for (const s of [-1, 1]) {
        trim(s * 0.103, 1.298, 0.112, 0.043, 0.183, 0.037, apron, { rx: -0.19, rz: -0.18 * s });
        trim(s * 0.088, 1.215, 0.154, 0.031, 0.032, 0.012, metal, fine);
    }
    if (era >= 3) for (const y of [1.126, 1.045]) trim(0, y, 0.156, 0.27, 0.029, 0.014, technical ? 0x90d6db : 0xffde69, mid);
    sideBag(parts, look, -1, 0x866240);
    if (technical) {
        base(0, 1.132, -0.188, 0.332, 0.314, 0.168, 0x4f6973, { ...bevel, prop: 'PACK' });
        for (const x of [-0.105, 0.105]) trim(x, 1.132, -0.276, 0.029, 0.242, 0.018, metal, { ...mid, prop: 'PACK' });
        trim(0, 1.233, -0.29, 0.12, 0.032, 0.015, look.helmet, { ...fine, prop: 'PACK' });
    }
}

function medicKit(parts, look, right) {
    const { trim } = parts;
    backpack(parts, look, look.era < 2 ? 0.289 : 0.371, 0xc5c8ae);
    sideBag(parts, look, 1, 0xe4e8df);
    for (const z of [0.149, -0.337]) {
        const y = z > 0 ? 1.236 : 1.163;
        const label = z < 0 ? { prop: 'PACK' } : {};
        trim(0, y, z, 0.143, 0.136, 0.026, 0xeaf2e4, { ...bevel, ...label });
        trim(0, y, z + Math.sign(z) * 0.017, 0.067, 0.067, 0.012, 0x18877f, { rz: Math.PI / 4, ...label });
    }
    trim(right.x, 0.755, 0.072, 0.114, 0.076, 0.121, 0xf1ecdc, { ...right.wrist, ...rounded, prop: 'MEDICAL', decorative: true });
}

function civilianKit({ trim, base }, look) {
    const { era } = look;
    const color = [0xb49a70, 0x886142, 0x476372, 0x538283, 0x88aaba][era];
    trim(0, 1.295, 0.104, 0.09, 0.234, 0.039, color, { rz: 0.28, rx: -0.14 });
    trim(0, 1.395, 0, 0.227, 0.073, 0.232, color, rounded);
    base(0, 1.072, 0.123, 0.13, 0.092, 0.022, color, mid);
}

export function buildRoleKit(parts, look, { left, right }) {
    const { base, trim } = parts;
    const { role, era, metal, leather } = look;
    if (role === R.WORKER || role === R.REPAIR_TECHNICIAN) return workKit(parts, look);
    if (role === R.MEDIC) return medicKit(parts, look, right);
    if (role === R.CIVILIAN) return civilianKit(parts, look);
    if (role === R.ZOMBIE) {
        for (let i = 0; i < 3; i += 1) trim(-0.084 + i * 0.062, 1.195 - i * 0.045, 0.129,
            0.031, 0.128, 0.015, look.trousers, { ...mid, rz: -0.57 });
        trim(left.x, 1.291, 0.04, 0.15, 0.059, 0.132, 0x6d7044, { ...left.shoulder, ...contour, rz: 0.28 });
        return;
    }
    if (role === R.PIONEER) {
        backpack(parts, look, 0.402, era >= 3 ? 0x4f6b65 : 0x7e563c);
        base(0, 1.401, -0.211, 0.118, 0.408, 0.117, 0xb4a37f, { ...rounded, rz: Math.PI / 2, prop: 'PACK' });
        trim(0, 1.137, 0.158, 0.166, 0.117, 0.028, 0xe4cb93, { ...mid, rz: 0.13 });
    } else if (role === R.CAPTAIN) {
        baldric(parts, look, -1);
        for (const sign of [-1, 1]) trim(sign * 0.165, 1.396, 0.014, 0.136, 0.048, 0.174, look.trim, bevel);
    } else if (role === R.MILITIA) {
        baldric(parts, look, 1);
        sideBag(parts, look, 1, 0x936f4b);
    } else if (role === R.ARCHER) {
        baldric(parts, look, -1);
        trim(0, 1.397, -0.099, 0.335, 0.103, 0.159, look.helmet, rounded);
        base(0, 1.135, -0.18, 0.149, 0.527, 0.113, leather, { ...contour, rz: 0.34, prop: 'PACK' });
    } else if (role === R.VANGUARD) {
        base(0, 1.192, 0.134, 0.392, 0.405, 0.092, era < 2 ? 0x946232 : 0x4f5d64, bevel);
        for (let n = 0; n < 3; n += 1) trim(0, 1.048 + n * 0.079, 0.185, 0.32, 0.021, 0.019, metal, mid);
    } else if (role === R.MG_TROOPER) {
        backpack(parts, look, 0.317, leather);
        for (const s of [-1, 1]) sideBag(parts, look, s);
    } else if (role === R.ROCKET_TROOPER) {
        baldric(parts, look, 1);
        for (let n = 0; n < 3; n += 1) base(-0.104 + 0.104 * n, 1.045, 0.15, 0.092, 0.157, 0.082, leather, bevel);
    } else {
        if (era >= 2) backpack(parts, look, 0.265, era === 2 ? 0x685039 : 0x445965);
        else baldric(parts, look, 1);
        sideBag(parts, look, -1);
    }
}
