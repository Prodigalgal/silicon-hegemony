import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { bevel, contour, fine, mid, rounded, taper } from './figureParts.js';

export function buildFaceAndHeadwear({ trim }, look) {
    const { role, hat, skin, hair, helmet, metal, leather, undead, era } = look;
    const head = { socket: 'head' };
    const part = (x, y, z, w, h, d, color, shape = {}) => trim(x, y, z, w, h, d, color, { ...head, ...shape });
    const peaked = hat === 'officer' || hat === 'kepi' || hat === 'flat' || hat === 'cap';
    const armored = ['helmet', 'earguard', 'bronze', 'steel', 'crest', 'hardhat', 'visor', 'optics'].includes(hat);
    part(0, 1.45, -0.002, 0.123, 0.115, 0.116, skin, contour);
    part(0, 1.559, 0.012, 0.186, 0.196, 0.197, skin, {
        type: 'faceted', sections: [[-0.5, 0.64, 0.66, 0.15], [-0.22, 0.94, 0.94, 0.05], [0.18, 1], [0.5, 0.82]],
    });
    part(0, 1.584, -0.061, 0.184, 0.143, 0.092, hair, { ...bevel, ...mid });
    part(0, 1.543, 0.115, 0.028, 0.042, 0.028, skin, { ...taper, ...fine, rx: -0.16 });
    part(0, 1.504, 0.112, undead ? 0.086 : 0.041, undead ? 0.023 : 0.006, 0.009, undead ? 0x392f2b : 0x89513d, fine);
    for (const side of [-1, 1]) {
        part(side * 0.095, 1.551, 0.001, 0.026, 0.05, 0.044, skin, fine);
        part(side * 0.041, 1.563, 0.111, 0.029, 0.015, 0.01, undead ? 0xd5f475 : 0x25272a, mid);
        part(side * 0.042, 1.58, 0.11, 0.039, 0.008, 0.009, hair, { ...fine, rz: side * (undead ? 0.31 : 0.08) });
        if (armored) part(side * 0.092, 1.537, 0.042, 0.016, 0.12, 0.015, leather, { ...fine, rx: 0.39 });
    }
    if (undead || hat === 'hair' || hat === 'band' || hat === 'wrap') {
        part(0, 1.645, -0.006, 0.214, 0.110, 0.222, hair, bevel);
        for (let i = -1; i <= 1; i += 1) part(i * 0.048, 1.611 + i * 0.007, 0.096, 0.051,
            undead ? 0.054 - i * 0.018 : 0.039, 0.026, hair, { ...fine, rz: -0.13 });
        if (hat === 'band' || hat === 'wrap') {
            part(0, 1.604, 0, 0.222, 0.038, 0.251, role === R.MEDIC ? helmet : look.trim, contour);
            part(0.052, 1.563, -0.116, 0.044, 0.112, 0.028, helmet, { ...mid, rz: 0.29 });
        }
        if (undead) part(-0.052, 1.52, 0.107, 0.013, 0.041, 0.01, 0x536442, { ...fine, rz: -0.47 });
    } else if (hat === 'feather' || hat === 'crest') {
        part(0, 1.624, 0, 0.224, 0.121, 0.246, helmet, bevel);
        part(0, 1.652, -0.006, 0.064, 0.096, 0.268, 0xbe4c36, rounded);
        for (const side of [-1, 1]) part(side * 0.103, 1.564, 0.047, 0.029, 0.115, 0.102, metal, { ...mid, ...taper });
    } else if (hat === 'wide' || hat === 'straw' || hat === 'sun') {
        part(0, 1.626, 0, 0.38, 0.036, 0.39, helmet, contour);
        part(0, 1.656, 0, 0.246, 0.088, 0.262, helmet, { type: 'faceted', sections: [[-0.5, 1], [0.5, hat === 'straw' ? 0.15 : 0.78]] });
        part(0, 1.647, 0, 0.245, 0.019, 0.261, leather, { ...contour, ...mid });
    } else if (peaked || hat === 'beret') {
        part(0, 1.619, -0.003, 0.212, 0.048, 0.227, hat === 'officer' ? leather : helmet, contour);
        part(0, 1.658, 0, 0.244, 0.084, 0.241, helmet, hat === 'officer' ? taper : rounded);
        if (peaked) part(0, 1.611, 0.105, 0.198, 0.021, 0.130, leather, { ...contour, rx: 0.12 });
        part(hat === 'beret' ? 0.046 : 0, 1.639, 0.122, 0.042, 0.034, 0.014, look.trim, mid);
    } else {
        const soft = hat === 'hood' || hat === 'coif' || hat === 'fur' || hat === 'leather';
        part(0, 1.642, -0.002, 0.246, 0.116, 0.273, helmet, bevel);
        if (soft) part(0, 1.531, -0.058, 0.24, 0.204, 0.178, helmet, contour);
        else part(0, 1.602, 0.008, 0.255, 0.025, 0.301, hat === 'hardhat' ? helmet : leather, contour);
        if (hat === 'hardhat') {
            part(0, 1.602, 0.122, 0.229, 0.024, 0.106, helmet, contour);
            for (const s of [-1, 1]) part(0.046 * s, 1.674, 0, 0.018, 0.052, 0.191, helmet, { ...bevel, ...mid });
        }
        if (hat === 'visor' || hat === 'optics' || hat === 'earguard' || (era >= 2 && look.technical)) {
            for (const side of [-1, 1]) part(side * 0.115, 1.555, 0, 0.056, 0.101, 0.083, leather, rounded);
            if (hat !== 'earguard') {
                part(0, 1.566, 0.105, 0.214, 0.064, 0.074, 0x182a37, bevel);
                part(0, 1.568, 0.144, 0.175, 0.027, 0.009, era >= 4 ? 0x66f3fd : 0x91b4bd, mid);
            }
        }
    }
    if (role === R.MEDIC) part(0, 1.637, 0.136, 0.056, 0.036, 0.016, 0x188475, mid);
}
