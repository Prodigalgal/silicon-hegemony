import * as THREE from 'three';

function stoneFragment() {
    const geometry = new THREE.IcosahedronGeometry(1, 0);
    const p = geometry.getAttribute('position');
    for (let index = 0; index < p.count; index += 1) {
        const x = p.getX(index);
        const y = p.getY(index);
        const z = p.getZ(index);
        const jagged = 0.89 + 0.20 * Math.sin(x * 13 + y * 7 + z * 17);
        p.setXYZ(index, x * jagged, y * 0.68 * jagged, z * 0.87 * jagged);
    }
    geometry.computeVertexNormals();
    return geometry;
}

function crackedGround() {
    const vertices = [];
    const paths = [
        [[-0.08, -0.03], [0.18, -0.20], [0.39, -0.22], [0.54, -0.44]],
        [[0.02, 0.04], [0.27, 0.12], [0.42, 0.31], [0.69, 0.34]],
        [[0.04, -0.06], [-0.18, 0.16], [-0.35, 0.15], [-0.48, 0.44]],
        [[-0.08, 0.03], [-0.25, -0.08], [-0.43, -0.06]],
        [[0.27, 0.12], [0.46, 0.06], [0.58, 0.13]],
        [[-0.35, 0.15], [-0.55, 0.22], [-0.63, 0.32]],
    ];
    for (const points of paths) {
        for (let i = 1; i < points.length; i += 1) {
            const [ax, az] = points[i - 1];
            const [bx, bz] = points[i];
            const length = Math.hypot(bx - ax, bz - az);
            const dx = (az - bz) / length * (i === 1 ? 0.027 : 0.014);
            const dz = (bx - ax) / length * (i === 1 ? 0.027 : 0.014);
            vertices.push(ax - dx, 0, az - dz, ax + dx, 0, az + dz, bx, 0, bz);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeVertexNormals();
    return geometry;
}

export function createProjectileImpactGeometries() {
    return {
        rock: stoneFragment(),
        grit: new THREE.TetrahedronGeometry(1, 0).scale(0.57, 0.42, 0.9),
        metal: new THREE.CylinderGeometry(0.12, 0.51, 1.55, 3).rotateX(Math.PI / 2),
        splinter: new THREE.TetrahedronGeometry(1, 0).scale(0.22, 0.13, 1.5),
        sliver: new THREE.OctahedronGeometry(1, 0).scale(0.21, 0.15, 1.35),
        drop: new THREE.IcosahedronGeometry(1, 0).scale(0.38, 0.96, 0.38),
        droplet: new THREE.IcosahedronGeometry(1, 0).scale(0.51, 0.62, 0.51),
        foam: new THREE.IcosahedronGeometry(1, 0).scale(1.12, 0.10, 0.46),
        crack: crackedGround(),
    };
}
