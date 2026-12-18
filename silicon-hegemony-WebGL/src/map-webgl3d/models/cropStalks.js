import { BufferGeometry, Float32BufferAttribute } from 'three';

// One reusable mesh per row. Each stalk has a tapered stem, swept leaf and
// pointed ear. Vary their azimuths so the field reads from every viewing angle.
export function createCropGeometry() {
    const vertices = [], colors = [];
    const blade = (x, z, height, angle, drift, tone) => {
        const dx = Math.cos(angle), dz = Math.sin(angle);
        const point = (side, y, lean, intensity) => {
            vertices.push(x + dx * side - dz * lean, height * y, z + dz * side + dx * lean);
            colors.push(intensity, intensity * 0.97, intensity * 0.76);
        };
        point(-0.004, 0, 0, 0.27);
        point(0.004, 0, 0, 0.4);
        point(0, 0.91, drift, 0.85);
        point(-0.002, 0.3, 0, 0.37);
        point(0.003, 0.37, drift / 2, 0.51);
        point(0.012, 0.76, drift - 0.007, 0.77);
        point(0, 0.68, drift * 0.7, 0.67);
        point(0.0038, 0.87, drift, tone);
        point(-0.0038, 0.87, drift, tone);
        point(-0.0038, 0.87, drift, tone);
        point(0.0038, 0.87, drift, tone);
        point(0, 1.09, drift * 1.25, 1);
    };
    function cluster(x, z, seed, scale = 1) {
        for (let j = 0; j < 16; j++) {
            const angle = j * 2.4 + seed;
            const r = Math.sqrt((j + 1) / 16);
            const h = 0.084 + Math.sin(angle * 4.7) * 0.017;
            blade(x + Math.cos(angle) * r * 0.021, z + Math.sin(angle) * r * 0.036,
                h * scale, angle + 1.21, Math.sin(j + seed) * 0.009, 0.78 + 0.2 * r);
        }
    }
    for (const z of [-0.355, -0.26, -0.165, 0.107, 0.217, 0.327]) {
        for (const x of [-0.092, -0.046, 0.046, 0.092]) cluster(x, z, 17 * x + 11 * z);
    }
    // The near end of the row is within the tool's ground contact patch.
    cluster(-0.022, 0.016, 1, 0.78);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    return geometry;
}
