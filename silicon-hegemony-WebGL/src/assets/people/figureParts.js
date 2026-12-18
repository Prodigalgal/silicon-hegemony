// Model files use metres and named attachment points. Only the rig adapter writes shader attributes.
export function createFigureParts() {
    const layers = { hull: [], accent: [], dark: [] };
    const attach = (slot, x, y, z, w, h, d, color, options = {}) => {
        layers[slot].push({ socket: 'body', x, y, z, w, h, d, color, ...options });
    };
    return { layers, body: (x, y, z, w, h, d, options) => attach('hull', x, y, z, w, h, d, 0xffffff, options),
        trim: (x, y, z, w, h, d, color, options) => attach('accent', x, y, z, w, h, d, color, options),
        base: (x, y, z, w, h, d, color, options) => attach('dark', x, y, z, w, h, d, color, options) };
}

export const contour = { type: 'faceted' };
export const rounded = { type: 'faceted', sections: [[-0.5, 0.82], [-0.30, 1], [0.25, 1], [0.5, 0.69]] };
export const bevel = { type: 'faceted', sections: [[-0.5, 1], [0.21, 1], [0.5, 0.77]] };
export const taper = { type: 'faceted', sections: [[-0.5, 0.76], [0.5, 1]] };
export const fine = { detail: 2, decorative: true };
export const mid = { detail: 1, decorative: true };
