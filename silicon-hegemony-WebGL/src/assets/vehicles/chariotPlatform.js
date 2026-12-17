import { CHARIOT_DECKS } from '@silicon-hegemony/core/game/battlefield/logistics/chariotDeck.js';
import { WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';

// Rest frames of the two horse/axle meshes. An empty deck and an occupied
// deck must use exactly the same scale, independent of the visible riders.
const frame = [
    { width: 0.855, length: 1.60462, height: 0.96, origin: 0.37131 },
    { width: 0.83, length: 1.98362, height: 1.095, origin: 0.28181 },
];

export function chariotFit(era, { width, length, height, radius }) {
    const mesh = frame[era];
    return { bodyScale: height / mesh.height, widthScale: width / mesh.width, heightScale: height / mesh.height,
        lengthScale: length / mesh.length, bodyCenterX: 0, bodyCenterZ: mesh.origin, groundOffset: 0, shadowRadius: radius };
}

export function buildChariotPlatform(model, era, palette) {
    const fit = chariotFit(era, getGroundUnitDimensions(BATTLEFIELD_ROLES.CHARIOT, era));
    const { widthScale: sx, heightScale: sy, lengthScale: sz, bodyCenterZ } = fit;
    const { rear, step, stepHeight, floor, rail, stance } = CHARIOT_DECKS[era];
    const edge = stance + 0.287;
    const wood = era ? 0x613a25 : 0x784326;
    const board = (x, y, z, w, h, d, color, detail = 0, projectileSocket) => {
        const target = color ? model.dark : model.hull;
        target.push({ x: x * m / sx, y: y * m / sy, z: z * m / sz + bodyCenterZ,
            w: w * m / sx, h: h * m / sy, d: d * m / sz, color, detail, socket: 'body', projectileSocket });
    };
    const aft = rear + 0.26;
    const mid = (aft + rail) / 2;
    const length = rail - aft;
    board(0, floor - 0.057, mid, 2 * edge, 0.114, length, wood);
    board(0, stepHeight - 0.036, step, edge * 1.95, 0.072, 0.26, wood);
    board(0, floor + 0.34, rail, 2 * edge, 0.69, 0.068);
    board(0, floor + 1.025, rail, 2 * edge + 0.045, 0.06, 0.06, palette.trim, 0, 'top');
    board(0, floor + 0.69, rail, 2 * edge + 0.05, 0.044, 0.095, palette.rim);
    for (const sign of [-1, 1]) {
        const x = sign * edge;
        board(x * 0.85, (stepHeight + floor) / 2 - 0.04, aft, 0.055, floor - stepHeight, 0.094, palette.rim);
        board(x, floor + 0.24, mid, 0.064, 0.485, length);
        board(x, floor + 0.48, mid, 0.08, 0.06, length, palette.rim);
        board(x, floor + 0.86, mid, 0.049, 0.053, length, palette.trim);
        for (const z of [aft, rail]) {
            board(x, floor + 0.51, z, 0.067, 1.1, 0.067, wood);
            board(x, floor + 1.046, z, 0.078, 0.074, 0.078, palette.trim, 1);
            board(x, floor + 0.215, z, 0.084, 0.07, 0.091, palette.trim, 1);
        }
    }
    for (let i = 1; i < 6; i++) board(0, floor, aft + length * i / 6, 2 * edge, 0.003, 0.008, 0x392719, 1);
    return rail * m / sz + bodyCenterZ;
}
