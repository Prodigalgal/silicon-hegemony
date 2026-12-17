import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { bevel, contour, fine, mid, taper } from './figureParts.js';

function buildLeg({ base }, look, side) {
    const x = side * (look.heavy ? 0.107 : 0.094);
    const name = side < 0 ? 'left' : 'right';
    const thigh = { socket: name + 'Thigh' };
    const calf = { socket: name + 'Shin' };
    const foot = { socket: name + 'Foot' };
    const { trousers, boot, leather, era } = look;
    base(x, 0.626, 0, 0.165, 0.435, 0.198, trousers, { ...thigh, ...taper });
    base(x, 0.268, 0, 0.133, 0.35, 0.15, trousers, { ...calf, ...taper });
    base(x, 0.072, 0.049, 0.134, 0.144, 0.264, boot, { ...foot, ...bevel });
    base(x, 0.016, 0.049, 0.139, 0.032, 0.271, 0x171d24, { ...foot, ...mid, ...contour });
    base(x, 0.156, -0.006, 0.143, 0.106, 0.162, era >= 2 ? boot : leather, { ...calf, ...mid, ...taper });
    base(x, 0.203, -0.003, 0.15, 0.026, 0.166, leather, { ...calf, ...fine, ...contour });
    base(x, 0.418, 0.068, 0.13, 0.128, 0.073, look.heavy ? leather : trousers, { ...calf, ...mid, ...bevel });
    if (era > 0 && !look.civilian && !look.undead) {
        base(x + side * 0.078, 0.649, 0.009, 0.044, 0.145, 0.13, leather, { ...thigh, ...mid, ...bevel });
        base(x + side * 0.103, 0.68, 0.01, 0.009, 0.025, 0.041, look.metal, { ...thigh, ...fine });
    }
}

function buildArm({ body, trim, base }, look, side) {
    const { halfShoulder, era, role, heavy, undead, skin, sleeve, worker, civilian } = look;
    const x = side * halfShoulder;
    const name = side < 0 ? 'left' : 'right';
    const shoulder = { socket: name + 'Arm' };
    const elbow = { socket: name + 'Forearm' };
    const wrist = { socket: name + 'Hand' };
    const width = heavy ? 0.148 : 0.124;
    body(x, 1.226, 0.005, width, 0.352, 0.161, { ...taper, ...shoulder });
    if (civilian || worker || undead || (era < 2 && !heavy)) {
        trim(x, 0.956, 0.005, 0.092, 0.26, 0.114, skin, { ...taper, ...elbow });
    } else {
        body(x, 0.956, 0.005, width * 0.83, 0.26, 0.122, { ...taper, ...elbow });
    }
    const glove = (worker || look.technical || heavy) && era >= 2 ? look.leather : skin;
    trim(x, 0.781, 0.017, 0.092, 0.133, 0.117, glove, { ...taper, ...wrist, grip: true });
    trim(x - side * 0.042, 0.786, 0.057, 0.04, 0.072, 0.058, glove, { ...wrist, ...fine, rx: -0.36 });
    base(x, 1.107, 0.004, width * 0.96, 0.052, 0.156, sleeve, { ...shoulder, ...mid, ...contour });
    base(x, 0.852, 0.006, 0.099, 0.038, 0.121, sleeve, { ...elbow, ...mid, ...contour });
    if (role === R.MEDIC || role === R.CAPTAIN || role === R.MILITIA || era >= 3 && worker) {
        const color = role === R.MEDIC ? 0xf1eddf : worker ? 0xffb440 : look.trim;
        trim(x, 1.256, 0.007, width * 1.04, 0.079, 0.176, color, { ...shoulder, ...contour });
        if (role === R.MEDIC) trim(x + side * 0.064, 1.256, 0.007, 0.009, 0.045, 0.048, 0x148e85, { ...shoulder, ...mid, rx: 0.79 });
    }
    if (heavy || (era === 4 && !civilian && !undead)) {
        body(x, 1.336, 0.002, width * 1.21, 0.148, 0.208, { ...shoulder, ...bevel });
        trim(x, 1.284, 0.005, width * 1.24, 0.021, 0.211, look.trim, { ...shoulder, ...mid, ...contour });
    }
    return { shoulder, elbow, wrist, x };
}

export function buildFigureAnatomy(parts, look) {
    const { body, base, trim } = parts;
    const { halfShoulder, leather, trousers, metal, heavy, undead } = look;
    const chest = 2 * halfShoulder - 0.052;
    body(0, 1.117, 0, chest, 0.638, heavy ? 0.289 : 0.25, {
        type: 'faceted', sections: [[-0.5, 0.96, 0.94], [-0.29, 0.86, 0.93], [0.28, 1], [0.40, 1.09, 0.92], [0.5, 0.49, 0.54]],
    });
    base(0, 0.827, 0, chest * 0.93, 0.143, 0.24, trousers, contour);
    base(0, 0.91, 0, chest * 0.963, 0.068, 0.265, leather, contour);
    trim(0, 0.913, 0.138, 0.077, 0.047, 0.023, metal, mid);
    trim(0, 1.405, 0, 0.205, 0.086, 0.19, undead ? trousers : look.sleeve, { ...contour, ...mid });
    if (!undead) {
        for (const side of [-1, 1]) trim(side * 0.055, 1.363, 0.094, 0.049, 0.119, 0.031,
            look.sleeve, { ...fine, rz: side * -0.64, rx: -0.35 });
        for (let i = 0; i < 4; i += 1) trim(0, 1.248 - i * 0.071, 0.125, 0.012, 0.013, 0.012, metal, fine);
    }
    buildLeg(parts, look, -1);
    buildLeg(parts, look, 1);
    return { left: buildArm(parts, look, -1), right: buildArm(parts, look, 1) };
}
