import { detailHorseTeam } from './horseTeam.js';

// Authored in each vehicle shell's local bind space. No animation or simulation state here.
const palettes = {
    0: { rim: 0x96663c, trim: 0xbc9863, glass: 0x565655, rubber: 0x67482f, panel: 0x463020, lamp: 0xf1bd70 },
    1: { rim: 0xac743c, trim: 0xe3ae4b, glass: 0x42434c, rubber: 0x503326, panel: 0x624537, lamp: 0xffcf84 },
    2: { rim: 0x836346, trim: 0xc69c60, glass: 0x3d5359, rubber: 0x392f28, panel: 0x6a6252, lamp: 0xffdb94 },
    3: { rim: 0x576271, trim: 0xaab6b8, glass: 0x183742, rubber: 0x202835, panel: 0x475867, lamp: 0xffedb2 },
    4: { rim: 0x516487, trim: 0x63d9ec, glass: 0x172540, rubber: 0x192232, panel: 0x3c486e, lamp: 0xb6fbff },
};

export function validateFinish(patch) {
    for (const [key, color] of Object.entries(patch)) {
        if (!Object.hasOwn(palettes[3], key) || !Number.isInteger(color) || color < 0 || color > 0xffffff)
            throw new RangeError(`Invalid vehicle finish "${key}"`);
    }
}

function panel(x, y, z, w, h, d, color, detail = 1, options) {
    return { x, y, z, w, h, d, color, decorative: true, detail, ...options };
}

function addRollingTrim(model, palette, era, openDeck) {
    for (const wheel of model.dark.slice()) {
        if (wheel.type !== 'cyl' || !wheel.socket?.includes('Wheel')) continue;
        const { x, y, z, r, h, socket } = wheel;
        const side = Math.sign(x), face = x + side * (h / 2 + 0.013);
        if (side < 0 && h > 0.05) {
            model.dark.push(panel(0, y, z, Math.abs(x) * 2, r * (openDeck ? 0.28 : 0.54), r * 0.54, palette.panel, 0));
            if (!openDeck) model.dark.push(panel(0, y + r * 0.48, z, Math.abs(x) * 1.22, r * 0.81, r * 0.69, palette.rubber, 0));
        }
        const ring = (ratio, offset, height, color, detail) => model.dark.push({
            x: face + side * offset, y, z, r: r * ratio, h: height, type: 'cyl', rz: Math.PI / 2,
            seg: 12, color, detail, socket, decorative: true,
        });
        ring(0.73, -0.002, 0.012, palette.rim, 1);
        ring(0.51, 0.005, 0.008, palette.rubber, 1);
        ring(0.24, 0.012, 0.012, palette.trim, 1);
        for (let i = 0; i < (era === 2 ? 4 : 3); i++) {
            const rx = i * Math.PI / (era === 2 ? 4 : 3);
            model.dark.push(panel(face + side * 0.011, y, z, 0.007, r * 1.18, r * 0.12, palette.rim, 2, { rx, socket }));
        }
        model.dark.push(panel(face + side * 0.019, y + r * 0.606, z, 0.006, r * 0.142, r * 0.2, palette.lamp, 2, { socket }));
    }
    for (const pod of model.accent.slice()) {
        if (!pod.socket?.includes('Pod')) continue;
        model.accent.push({ ...pod, rt: pod.rt * 1.04, rb: pod.rt * 1.04, h: 0.026, y: pod.y + 0.037, color: palette.rubber, detail: 1 },
            { ...pod, rt: pod.rb * 1.26, rb: pod.rb * 1.18, h: 0.012, y: pod.y - 0.039, color: palette.trim, detail: 1 });
    }
}

function addCabWindows(model, cab, palette) {
    const { y, z, w, h, d } = cab;
    const face = z + d / 2, eye = y + h * 0.105;
    model.dark.push(panel(0, eye, face + 0.004, w * 0.89, h * 0.545, 0.018, palette.rubber, 0));
    for (const s of [-1, 1]) {
        model.dark.push(panel(w * s * 0.213, eye, face + 0.015, w * 0.39, h * 0.39, 0.011, palette.glass, 0),
            panel(w * s * 0.213, eye + h * 0.116, face + 0.022, w * 0.308, 0.009, 0.005, palette.trim, 2));
        const door = model.accent.find(p => p.socket?.startsWith('door') && p.x * s > 0 && p.h > h * 0.5);
        const opts = door ? { socket: door.socket } : undefined;
        const cx = door?.x ?? s * w / 2;
        model.dark.push(panel(cx + s * 0.012, eye, door?.z ?? z, 0.014, h * 0.38,
            (door?.d ?? d) * 0.67, palette.glass, 1, opts));
    }
    model.dark.push(panel(0, y + h * 0.49, z + 0.004, w * 1.015, 0.021, d * 1.04, palette.panel));
}

function addBodyTrim(model, era, palette, style) {
    const body = model.hull[0];
    const { w, h, d, z, y } = body;
    const front = z + d / 2, rear = z - d / 2;
    const tracked = style === 'crawler' || style === 'trackedBox';
    const sleek = era === 4;
    const strip = tracked ? 0.064 : 0.042;
    const lensY = y + h * 0.09;
    const n = era === 2 ? 4 : sleek ? 2 : 3;
    for (const s of [-1, 1]) {
        const x = s * w * 0.373;
        model.dark.push(panel(x, lensY, front + 0.015, 0.112, 0.06, 0.056, palette.rubber, 0, { type: 'faceted' }),
            panel(x, lensY, front + 0.044, 0.078, sleek ? 0.015 : 0.026, 0.011, palette.lamp, 0),
            panel(x, lensY, rear - 0.008, 0.088, 0.045, 0.023, palette.rubber),
            panel(x, lensY, rear - 0.022, 0.062, 0.026, 0.011, 0xda4f36));
        const top = y + h * 0.4;
        const side = w / 2;
        model.dark.push(panel(s * (side + 0.005), top, z, strip + 0.016, 0.024, d * 0.946, palette.panel, 0),
            panel(s * (side + strip / 2 + 0.015), top, z + d * 0.226, 0.009, 0.018, d * 0.304, palette.trim, 1));
        for (let i = 0; i < n; i++) {
            const pz = z - d * 0.42 + (i + 0.5) * d * 0.84 / n;
            model.hull.push(panel(s * (side + 0.005), top - 0.049, pz, strip, 0.096, d * 0.78 / n, null, 1, { type: 'faceted' }));
            model.dark.push(panel(s * (side + strip / 2 + 0.007), top - 0.045, pz, 0.008, 0.034, 0.079, palette.rim, 2),
                panel(s * (side + strip / 2 + 0.012), top - 0.042, pz, 0.005, 0.013, 0.043, palette.trim, 2));
        }
    }
    const grille = style === 'carrier' || style === 'crawler';
    const depth = grille ? rear - 0.009 : front + 0.009;
    if (style !== 'carrier') {
        model.dark.push(panel(0, y, depth, w * 0.43, h * 0.56, 0.021, palette.rubber, 1));
        for (let n = -2; n <= 2; n++) model.dark.push(panel(0, y + h * n * 0.096, depth + (grille ? -0.013 : 0.013),
            w * 0.37, 0.009, 0.009, palette.rim, 2));
    }
    if (style === 'carrier') {
        const ramp = model.hull.find(p => p.socket?.startsWith('door'));
        if (ramp) for (let n = -2; n <= 2; n++) model.dark.push(panel(0, ramp.y + n * ramp.h * 0.136, ramp.z - ramp.d / 2 - 0.005,
            ramp.w * 0.74, 0.009, 0.012, palette.panel, 1, { socket: ramp.socket }));
    }
}

export function detailVehicle(model, { era, style, cab }, finish) {
    const palette = { ...palettes[era], ...finish };
    const accent = era < 2 ? palette.trim : era === 2 ? 0xaa7745 : era === 4 ? 0x7999b6 : 0x81959e;
    for (const part of model.dark) part.color ??= palette.rubber;
    for (const part of model.accent) {
        part.color ??= part.socket?.startsWith('door') ? palette.rim : accent;
        if (!part.type && part.w >= 0.18 && part.h >= 0.12) part.type = 'faceted';
    }
    for (const part of model.hull) {
        if (!part.type && !part.socket && part.w > 0.32 && part.d > 0.15) {
            part.type = 'faceted';
            part.sections = [[-0.5, 0.89, 0.95], [-0.24, 1], [0.32, 1], [0.5, 0.91, 0.96]];
        }
    }
    addRollingTrim(model, palette, era, style === 'cart');
    if (style === 'rider' || style === 'cart') detailHorseTeam(model, palette, style, era);
    else if (style !== 'towed') addBodyTrim(model, era, palette, style);
    if (cab != null) addCabWindows(model, model.hull[cab], palette);
    return model;
}
