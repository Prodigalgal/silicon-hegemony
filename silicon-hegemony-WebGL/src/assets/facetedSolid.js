import { BufferGeometry, Float32BufferAttribute } from 'three';

// Horizontal octagonal sections. The XZ loop is clockwise as viewed from above.
const loop = [[-0.63, -1], [0.63, -1], [1, -0.63], [1, 0.63], [0.63, 1], [-0.63, 1], [-1, 0.63], [-1, -0.63]];

export function facetedSolid({ w, h, d, sections = [[-0.5, 1], [0.5, 0.91]] }) {
    const rings = sections.map(([y, width, depth = width, offset = 0]) =>
        loop.map(([x, z]) => [x * width * w / 2, y * h, (z * depth * 0.5 + offset) * d]));
    const points = [];
    const last = rings.at(-1);
    for (let i = 0; i < 8; i += 1) {
        const next = (i + 1) % 8;
        for (let k = 1; k < rings.length; k += 1) {
            const lower = rings[k - 1], upper = rings[k];
            points.push(...lower[i], ...upper[i], ...upper[next], ...lower[i], ...upper[next], ...lower[next]);
        }
        if (i > 0 && i < 7) points.push(...rings[0][0], ...rings[0][i], ...rings[0][next], ...last[0], ...last[next], ...last[i]);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.computeVertexNormals();
    return geometry;
}
