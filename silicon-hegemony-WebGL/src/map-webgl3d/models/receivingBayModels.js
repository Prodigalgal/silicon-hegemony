import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getSiteModelMetrics } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import {
    getReceivingBayLayout,
    RECEIVING_WIDTH, RECEIVING_HEIGHT, RECEIVING_DEPTH, RECEIVING_TRAY_TRAVEL,
} from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { buildBundle } from './siteGeometryParts.js';

// Recess the bed into the foundation. Its top remains the cargo contact plane
// even when a site expansion changes the height and span independently.
export const TRAY_BED_FRACTION = 0.18;

function box(x, y, z, w, h, d, color) {
    return { type: 'box', x, y, z, w, h, d, color };
}

// Leave real openings in the authored mesh. The removable jambs, lining and
// doors below are built in metres, so each opening stays human-sized on upgrade.
export function receivingShell(kind, era, { halfWidth, baseColor, wallColor, capColor, bottom = 0 }) {
    const granary = kind === SITE.GRANARY;
    const layout = getReceivingBayLayout(kind, era);
    const { scale, scaleY } = getSiteModelMetrics({ kind }, era);
    const { floorY } = layout[0];
    const bed = floorY * (1 - TRAY_BED_FRACTION);
    const face = Math.min(...layout.map(({ z }) => Math.abs(z)));
    const back = granary ? face - (RECEIVING_DEPTH + 0.06 * M) / scale : 0.18;
    const halfGap = (RECEIVING_WIDTH / 2 + 0.05 * M) / scale;
    const soffit = floorY + (RECEIVING_HEIGHT + 0.05 * M) / scaleY;
    const top = soffit + 0.16 * M / scaleY;
    const left = granary ? -halfWidth : -0.29;
    const right = granary ? halfWidth : 0.15;
    const natural = [box(0, (bed + bottom) / 2, 0, halfWidth * 2, bed - bottom, face * 2, baseColor)];
    if (granary) {
        natural.push(box(0, (bed + soffit) / 2, 0, right - left, soffit - bed, 2 * back, wallColor));
        // The raised centre sill on the timber granary also defines its footprint.
        const nose = Math.max(...layout.map(({ z }) => z)) - face;
        if (nose > 0) natural.push(box(0.02, (bed + bottom) / 2, face + nose / 2, 0.14, bed - bottom, nose, baseColor));
    } else {
        // Keep the yard and stored goods at the original level beside the two tracks.
        natural.push(box(0, (floorY + bed) / 2, (back - face) / 2, halfWidth * 2, floorY - bed, face + back, baseColor));
        for (const [x0, x1] of [[-halfWidth, left], [right, halfWidth]]) {
            natural.push(box((x0 + x1) / 2, (floorY + bed) / 2, (back + face) / 2, x1 - x0, floorY - bed, face - back, baseColor));
        }
    }
    for (const side of granary ? [1, -1] : [1]) {
        let start = left;
        const z = side * (back + face) / 2;
        for (const bay of layout) {
            if (Math.sign(bay.z) !== side) continue;
            const end = bay.x - halfGap;
            natural.push(box((start + end) / 2, (bed + soffit) / 2, z, end - start, soffit - bed, face - back, wallColor));
            start = bay.x + halfGap;
        }
        natural.push(box((start + right) / 2, (bed + soffit) / 2, z, right - start, soffit - bed, face - back, wallColor));
    }
    const rear = granary ? -face : back;
    natural.push(box((left + right) / 2, (soffit + top) / 2, (face + rear) / 2, right - left, top - soffit, face - rear, capColor));
    return { natural, top };
}

const width = RECEIVING_WIDTH / M;
const height = RECEIVING_HEIGHT / M;
const depth = RECEIVING_DEPTH / M;
const travel = RECEIVING_TRAY_TRAVEL / M;

function geometry(parts) {
    const { natural } = buildBundle({ natural: parts });
    natural.computeBoundingBox();
    return natural;
}

export function createReceivingFrame(ancient) {
    const lining = ancient ? 0x56381f : 0x34434f;
    const trim = ancient ? 0x996137 : 0xa0b1bd;
    const edge = ancient ? 0xd5a55b : 0xf4b542;
    const rail = ancient ? 0x3d302b : 0x233343;
    const parts = [
        // Boxed-in passage and level receiving bench behind the retracted tray.
        box(0, (height - 0.05) / 2, -depth - 0.02, width, height + 0.05, 0.04, ancient ? 0x291c11 : 0x17212a),
        box(0, height + 0.02, -depth / 2, width, 0.04, depth, lining),
        box(0, -0.025, -(travel + depth) / 2, 0.65, 0.05, depth - travel, trim),
        // A sleeve keeps the raised panel above the opening, even on an open yard.
        // The pull handle projects 12.6 cm. Leave it clear behind the front guard.
        box(0, height * 1.5, 0.025, width, height, 0.05, lining),
        box(0, height * 1.5, 0.162, width + 0.16, height, 0.04, ancient ? 0x774523 : 0x425765),
        box(0, height * 2 + 0.05, 0.105, width + 0.48, 0.10, 0.24, trim),
        box(0, height + 0.032, 0.196, width + 0.16, 0.064, 0.03, edge),
    ];
    if (ancient) {
        for (let j = 0; j < 4; j++) {
            parts.push(box(0, height + 0.16 + j * 0.182, 0.195, width + 0.14, 0.17, 0.026, j % 2 ? 0x965c32 : 0xb8783f));
        }
    } else {
        for (let j = 0; j < 3; j++) {
            parts.push(box(0, height + 0.31 + j * 0.085, 0.2, width * 0.68, 0.033, 0.038, rail));
        }
    }
    for (const side of [-1, 1]) {
        parts.push(
            box(side * (width / 2 + 0.11), height * 1.5, 0.138, 0.06, height, 0.156, trim),
            box(side * (width / 2 + 0.02), height / 2, -depth / 2, 0.04, height, depth, lining),
            box(side * (width / 2 + 0.12), height, 0.03, 0.24, height * 2, 0.06, trim),
            box(side * (width / 2 + 0.03), height, 0.085, 0.06, height * 2, 0.05, rail),
            box(side * (width / 2 + 0.14), 0.13, 0.07, 0.12, 0.26, 0.02, edge),
        );
    }
    return geometry(parts);
}

export function createReceivingDoor(ancient) {
    const parts = [box(0, height / 2, 0.073, width, height, 0.034, ancient ? 0x503019 : 0x354553)];
    if (ancient) {
        for (let i = 0; i < 6; i++) {
            parts.push(box((i - 2.5) * width / 6, height / 2, 0.096, width / 6 - 0.01, height, 0.012, i % 2 ? 0x99572c : 0xb67841));
        }
        for (const y of [0.12, height - 0.12]) parts.push(box(0, y, 0.111, width, 0.072, 0.018, 0x5a3824));
    } else {
        for (let i = 0; i < 7; i++) {
            parts.push(box(0, (i + 0.5) * height / 7, 0.1, width, height / 7 - 0.013, 0.02, i ? 0x859ba7 : 0xf6b942));
        }
    }
    parts.push(box(0, 0.23, 0.114, 0.26, 0.036, 0.024, ancient ? 0x403731 : 0x192632));
    return geometry(parts);
}

// Y ranges from -1 (sliding on the foundation) to 0 (crate bottom). The
// runners straddle the fixed rear bench and stay seated at full extension.
export function createReceivingTray(ancient) {
    const runnerDepth = depth - 0.035;
    const parts = [
        box(0, -0.31, -(travel + 0.032) / 2, 0.9, 0.22, travel - 0.032, ancient ? 0x57351f : 0x314556),
        box(0, -0.21, -0.016, 0.9, 0.42, 0.032, ancient ? 0xf0bf75 : 0xffbd41),
    ];
    for (const side of [-1, 1]) {
        parts.push(box(side * 0.388, -0.71, -runnerDepth / 2, 0.095, 0.58, runnerDepth, ancient ? 0x724224 : 0x677b8a));
    }
    const pitch = (travel - 0.032) / 5;
    for (let i = 0; i < 5; i++) {
        parts.push(box(0, -0.1, -0.032 - (i + 0.5) * pitch, 0.9, 0.2, pitch,
            ancient ? (i % 2 ? 0xbc8145 : 0xce9857) : (i % 2 ? 0x98aeb9 : 0xced9db)));
    }
    return geometry(parts);
}
