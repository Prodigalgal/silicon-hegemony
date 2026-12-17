import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { bevel, contour, fine, mid } from './figureParts.js';

// These are non-functional silhouettes. Keep the grip centre on the wrist chain.
export function buildFigureProps({ trim, base }, look, { left, right }) {
    const { role, era, leather, metal, heavy } = look;
    if (look.undead || look.civilian || look.worker || look.technical || role === R.MEDIC) return;
    const grip = { ...right.wrist, decorative: true, prop: 'PERSONAL' };
    const support = { ...left.wrist, decorative: true, prop: 'PERSONAL' };
    const x = right.x, y = 0.762;
    const shield = role === R.VANGUARD || (role === R.RIFLEMAN && era < 2);
    if (shield) {
        const round = role === R.RIFLEMAN && era === 1;
        const color = era >= 4 ? 0x49bcce : era >= 2 ? 0x445965 : era === 0 ? 0x936544 : 0xae7142;
        const side = left.x - 0.081;
        const width = round ? 0.69 : role === R.VANGUARD ? 0.50 : 0.37;
        const h = round ? 0.69 : role === R.VANGUARD ? 0.91 : 0.62;
        const facing = { ...support, ry: -0.46, ...contour, sections: [[-0.5, round ? 0.45 : 0.82], [-0.27, 1], [0.27, 1], [0.5, round ? 0.45 : 0.82]] };
        if (era === 4) support.socket = facing.socket = 'shieldField';
        // The back of the plate and the glove share a tangible connection
        // even at the coarsest level of detail.
        base(left.x - 0.026, y, 0.067, 0.066, 0.076, 0.123, leather, { ...support, ry: -0.46 });
        base(side, y + 0.03, 0.132, width, h, 0.081, color, facing);
        trim(side - 0.021, y + 0.03, 0.181, width * 0.166, h * 0.84, 0.018, metal, { ...support, ...mid, ry: -0.46 });
        trim(side - 0.042, y + 0.03, 0.206, 0.153, 0.158, 0.055, leather, { ...support, ...mid, ...bevel, ry: -0.46 });
    }
    if (role === R.ARCHER && era < 2) {
        const length = era === 0 ? 0.92 : 1.18;
        base(left.x, y, 0.031, 0.04, 0.136, 0.067, leather, support);
        for (const sign of [-1, 1]) {
            base(left.x, y + sign * length * 0.16, 0.036, 0.039, length * 0.34, 0.044, leather,
                { ...support, rx: -sign * 0.24, projectileSocket: sign > 0 && 'bottom' });
            base(left.x, y + sign * length * 0.39, -0.063, 0.026, length * 0.224, 0.03, leather, { ...support, rx: -sign * 0.66 });
        }
        trim(left.x, y, -0.132, 0.005, length * 0.942, 0.005, 0xf3e6ba, { ...support, ...fine });
        return { kind: 'arc', tag: support.prop };
    }
    if (era < 2 && role !== R.MG_TROOPER) {
        const tall = role === R.RIFLEMAN || role === R.ROCKET_TROOPER || (role === R.MILITIA && era === 1);
        const size = tall ? 1.53 : 0.659;
        const middle = tall ? 0.886 : 0.942;
        const centreZ = 0.016 + (middle - y) * Math.tan(0.09);
        base(x, middle, centreZ, 0.038, size, 0.037, 0x825431,
            { ...grip, rx: 0.09, projectileSocket: role === R.ROCKET_TROOPER && 'center' });
        trim(x, middle + size / 2, centreZ + size * 0.045, tall ? 0.065 : 0.116, 0.166, 0.082,
            metal, { ...grip, ...contour, rx: 0.09 });
        return { kind: tall ? 'staff' : 'short', shield, tag: grip.prop };
    }
    if (role === R.CAPTAIN || role === R.PIONEER) grip.prop = 'FIREARM';
    const paint = era === 4 ? (heavy ? 0x925ed0 : 0x38bfcf) : era <= 2 ? 0x87563b : 0x344452;
    const size = role === R.ARCHER ? 0.94 : heavy ? 0.832 : role === R.CAPTAIN ? 0.354 : 0.703;
    const width = role === R.ROCKET_TROOPER ? 0.136 : heavy ? 0.092 : 0.071;
    const held = { ...grip, rx: 0.235 };
    // Author the entire abstract silhouette in a single wrist-relative
    // frame. Distances here are visual offsets, not functional components.
    const point = (along, up = 0) => [
        y + Math.cos(held.rx) * up - Math.sin(held.rx) * along,
        0.016 + Math.sin(held.rx) * up + Math.cos(held.rx) * along,
    ];
    const silhouette = { ...held, ...contour, sections: [[-0.5, 0.78, 0.81, -0.055],
        [-0.19, 1, 1], [0.26, 1, 1], [0.5, 0.7, 0.86, 0.036]] };
    base(x, ...point(0.09), width, width * 1.15, size, paint, { ...silhouette, projectileSocket: 'front' });
    base(x, ...point(0.116, -width * 0.62), width * 0.9, width, size * 0.31, 0x232d3a, { ...held, ...mid });
    trim(x, ...point(0.05, width * 0.51), width * 0.65, width * 0.25, size * 0.329, metal, { ...held, ...mid });
    // Contrasting livery remains legible on a small low-poly silhouette.
    const stripe = era === 4 ? 0x9cf9ff : era <= 2 ? 0xc69c69 : 0x71899a;
    for (const edge of [-1, 1]) {
        const inset = edge * (width * 0.5 + 0.001);
        trim(x + inset, ...point(0.09 + size * 0.257), 0.007, width * 0.29, size * 0.23, stripe,
            { ...held, ...fine, ...bevel });
        trim(x + inset, ...point(0.09 - size * 0.289), 0.007, width * 0.37, size * 0.066, leather,
            { ...held, ...fine, ...bevel });
    }
    if (role === R.MG_TROOPER && era === 4) {
        const halo = { ...grip, socket: 'rotor' };
        for (let n = 0; n < 3; n += 1) {
            const phase = n * Math.PI * 2 / 3;
            trim(x + Math.sin(phase) * 0.066, 0.762 + Math.cos(phase) * 0.066, 0.254, 0.033, 0.032, 0.252,
                n ? 0x737ac0 : 0x75effb, { ...halo, rz: -phase });
        }
    }
    if (role === R.MG_TROOPER && era === 1) base(x, ...point(0.31), 0.499, 0.042, 0.044, leather, held);
    return { kind: 'long', shield, tag: grip.prop, tilt: held.rx,
        support: shield || role === R.CAPTAIN ? 0 : Math.min(0.29, size * 0.38) };
}
