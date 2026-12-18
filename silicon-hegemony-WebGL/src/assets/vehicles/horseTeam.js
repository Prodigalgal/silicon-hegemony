import { LIMB_IDS as L } from '../rig/rigConstants.js';
import { FIRST_REIN, REIN_LINKS } from '../rig/mountedRig.js';
import { buildChariotPlatform } from './chariotPlatform.js';

const face = { type: 'faceted', sections: [[-0.5, 0.73], [-0.12, 1], [0.37, 0.95], [0.5, 0.76]] };
const dark = 0x2c211d;
const coat = 0x915b3b;
const leather = 0x603922;
const skin = 0xc38f68;
const lead = [0.33, 0.41];

// Offset the whole horse, including knee and ankle bind points, before
// extracting the skeleton. A custom mount pivot is already in vehicle space.
export function hitchHorse(layers, era) {
    const dz = lead[era];
    for (const part of Object.values(layers).flat()) {
        if (!part.horse && !(part.limb >= L.HORSE_FL && part.limb <= L.HORSE_TAIL)) continue;
        part.z += dz;
        if (part.pivot) part.pivot = [part.pivot[0], part.pivot[1], part.pivot[2] + dz];
        if (part.joint) part.joint = [part.joint[0], part.joint[1], part.joint[2] + dz, part.joint[3]];
    }
}

export function detailHorseTeam(model, palette, style, era) {
    const saddle = style === 'rider';
    const parts = Object.values(model).flat();
    const heads = parts.filter(p => p.socket === 'horseHead');
    const muzzle = heads.reduce((a, b) => a.z > b.z ? a : b);
    const rider = parts.filter(p => p.socket === 'riderHead').sort((a, b) => a.y - b.y)[0];
    const add = (socket, x, y, z, w, h, d, color, options, detail = 1) =>
        model.dark.push({ socket, x, y, z, w, h, d, color, detail, decorative: true, ...options });
    for (const p of parts) {
        if (p.horse && model.dark.includes(p)) Object.assign(p, face, { color: coat });
        if (p.socket === 'horseHead') {
            p.color = p.w <= 0.08 ? dark : coat;
            if (p.w > 0.08) Object.assign(p, face);
        }
        if (p.socket === 'horseTail') Object.assign(p, face, { color: dark });
        if (p.limb >= L.HORSE_FL && p.limb <= L.HORSE_BR) {
            p.color = p.joint?.[3] === 2 ? dark : p.kneeDrop ? 0x85533c : coat;
            Object.assign(p, face);
            const { limb, pivot, kneeDrop, amp, joint } = p;
            const hinge = { limb, pivot, amp, kneeDrop, joint, decorative: true };
            if (joint?.[3] === 2) {
                model.dark.push({ ...hinge, ...face, x: p.x, y: p.h * 0.20, z: p.z, w: p.w * 1.03,
                    h: p.h * 0.28, d: p.d * 1.03, color: 0x362b24, detail: 1 });
            } else if (kneeDrop) {
                model.dark.push({ ...hinge, ...face, x: pivot[0], y: pivot[1] - kneeDrop, z: pivot[2],
                    w: p.w * 1.20, h: p.w * 1.18, d: p.d * 1.16, color: 0x79482f, detail: 1 });
            } else {
                model.dark.push({ ...hinge, ...face, x: p.x, y: pivot[1] + 0.014, z: pivot[2],
                    w: p.w * 1.21, h: p.h * 0.79, d: p.d * 1.42, color: coat, detail: 0 });
            }
        }
        if (p.socket === 'riderHead') {
            Object.assign(p, face);
            p.color = p === rider && saddle ? skin : palette.rim;
        }
    }
    const { x, y, z, w, h, d } = muzzle;
    const earTop = Math.max(...heads.filter(p => p.w > 0.08).map(p => p.y + p.h / 2));
    const eyeZ = z - d * 0.29;
    const rear = saddle ? 0 : buildChariotPlatform(model, era, palette);
    for (const side of [-1, 1]) {
        const edge = x + side * w * 0.485;
        add('horseHead', edge, y + h * 0.11, eyeZ, 0.026, 0.029, 0.033, dark, face);
        add('horseHead', edge + side * 0.014, y + h * 0.14, eyeZ + 0.004, 0.005, 0.009, 0.008, 0xffecca, null, 2);
        add('horseHead', edge, y + 0.006, z + d * 0.24, 0.018, h * 0.85, 0.025, leather, { rx: 0.25 });
        add('horseHead', edge + side * 0.008, y - 0.022, z + d * 0.24, 0.017, 0.035, 0.034, palette.trim, face);
        add('horseHead', side * w * 0.22, y - 0.015, z + d * 0.488, 0.022, 0.021, 0.013, dark, face);
        if (era === 1 && !saddle) add('horseHead', side * 0.052, earTop + 0.021, z - 0.086, 0.036, 0.096, 0.04, coat,
            { ...face, rz: -side * 0.21 }, 0);
        const ring = [edge + side * 0.016, y - 0.022, z + d * 0.24];
        add('horseHead', ...ring, 0.013, 0.048, 0.048, palette.trim, { ...face, reinSocket: side }, 0);
        // Bind each short strip inside the body. The mounted palette
        // places it between the gloved palm and the two cheek rings.
        for (let n = 0; n < REIN_LINKS; n++) {
            const bone = FIRST_REIN + (side < 0 ? 0 : REIN_LINKS) + n;
            add('body', 0, 0.45, 0, 0.009, 0.014, 0.10, 0x45291a, { joint: [bone, 0, 0, 5] }, 0);
        }
        if (saddle) {
            add('body', side * 0.201, 0.61, 0.014, 0.115, 0.139, 0.227, leather, { ...face, rx: 0.44 }, 0);
            add('body', side * 0.224, 0.46, 0.068, 0.094, 0.236, 0.108, dark, { ...face, rx: 0.14 }, 0);
            add('body', side * 0.225, 0.339, 0.089, 0.106, 0.083, 0.157, dark, face, 0);
            add('body', side * 0.222, 0.298, 0.081, 0.135, 0.019, 0.097, palette.trim);
            add('body', side * 0.214, 0.459, -0.209, 0.118, 0.168, 0.191, leather, face);
            add('body', side * 0.276, 0.45, -0.21, 0.018, 0.066, 0.042, palette.trim);
        } else {
            const flank = side * (era ? 0.205 : 0.17);
            const chest = lead[era] + (era ? 0.46 : 0.49);
            const poleY = era ? 0.415 : 0.363;
            add('body', flank, poleY, (rear + chest) / 2, 0.03, 0.035, chest - rear, leather, face, 0);
            add('body', flank, poleY + 0.014, chest, 0.051, 0.083, 0.047, palette.trim, face);
            add('body', flank * 0.93, poleY + 0.057, chest, 0.025, era ? 0.31 : 0.25, 0.04, leather, { rx: 0.16 });
        }
        if (rider) add('riderHead', side * 0.038, rider.y, rider.z + rider.d * 0.5, 0.026, 0.012, 0.014, dark);
    }
    add('horseHead', 0, y + 0.012, z + d * 0.24, w * 1.045, h * 0.98, 0.027, leather, { rx: 0.25 });
    if (rider) add('riderHead', 0, rider.y + 0.022, rider.z + rider.d * 0.46, rider.w * 0.77, 0.038, 0.027, palette.trim);
    const forearm = parts.find(p => p.limb === L.LEFT_ARM && p.handAnchor);
    if (forearm) {
        const [x, y, z] = forearm.handAnchor;
        model.dark.push({ ...face, limb: L.LEFT_ARM, pivot: forearm.pivot, joint: forearm.joint,
            x, y, z, amp: forearm.amp, w: 0.106, h: 0.09, d: 0.092, color: 0x583823, decorative: true });
    }
    if (saddle) {
        const torso = { ...face, joint: [0, 0.63, -0.04, 4] };
        add('body', 0, 0.706, -0.04, 0.352, 0.044, 0.273, leather, torso);
        add('body', 0, 0.709, 0.10, 0.06, 0.034, 0.025, palette.trim, torso);
        add('body', 0, 0.908, -0.038, 0.24, 0.061, 0.272, 0x562e23, torso);
        add('riderHead', 0, 1.016, -0.04, 0.313, 0.027, 0.31, palette.trim, face);
        add('riderHead', 0, 0.947, -0.135, 0.211, 0.139, 0.079, dark, face);
        for (const side of [-1, 1]) {
            add('riderHead', side * 0.12, 0.964, -0.041, 0.027, 0.111, 0.114, palette.panel, face);
            add('riderHead', side * 0.137, 0.983, -0.021, 0.012, 0.021, 0.021, palette.trim, face, 2);
            add('body', side * 0.218, 0.467, 0.195, 0.022, 0.207, 0.037, leather, { rx: 0.20 });
            add('body', side * 0.235, 0.481, 0.198, 0.019, 0.052, 0.052, palette.trim, face);
            add('body', side * 0.214, 0.489, -0.213, 0.124, 0.035, 0.204, 0x482c20, face);
        }
        for (let tuft = 0; tuft < 6; tuft++) {
            add('horseHead', 0, 0.545 + 0.039 * tuft, 0.232 + 0.023 * tuft, 0.065, 0.115, 0.051, dark,
                { ...face, rx: -0.35 }, 1);
        }
        const right = parts.find(p => p.limb === L.RIGHT_ARM && p.handAnchor);
        if (right) for (const p of parts) if (p.limb === L.BANNER) {
            p.pivot = right.pivot;
            p.amp = right.amp;
            p.joint = [...right.joint.slice(0, 3), 3];
            p.y -= 0.03;
        }
        add('body', 0, 0.593, -0.048, 0.409, 0.079, 0.389, leather, face, 0);
        add('body', 0, 0.645, -0.06, 0.326, 0.108, 0.26, 0x42281d, face, 0);
        add('body', 0, 0.635, -0.211, 0.367, 0.105, 0.065, leather, { ...face, rx: -0.2 });
        for (const side of [-1, 1]) {
            add('body', side * 0.219, 0.456, -0.113, 0.018, 0.283, 0.039, leather);
            add('body', side * 0.23, 0.536, -0.114, 0.016, 0.042, 0.051, palette.trim);
        }
    }
}
