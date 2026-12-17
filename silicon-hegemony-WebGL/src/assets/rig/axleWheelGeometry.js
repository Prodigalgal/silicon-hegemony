import { Float32BufferAttribute } from 'three';
import { box, cyl, mergeBufferGeometries } from '../../map-webgl3d/models/detailedGeometryParts.js';

export function makeAxleWheelGeometry({ axles, gauge, radius, width, steer = false, depth = 0.70 }) {
    const parts = [];
    const pivots = [];
    for (const z of axles) {
        for (const sign of [-1, 1]) {
            const x = sign * gauge / 2;
            const y = radius;
            const tire = cyl(radius, radius, width, 10, { x, y, z, rz: Math.PI / 2, sz: depth });
            const counterweight = box(0.011, radius * 0.49, radius * 0.88, { x: x + sign * width * 0.52, y: y - radius * 0.29, z });
            for (const part of [tire, counterweight]) {
                const vertices = part.index ? part.index.count : part.getAttribute('position').count;
                const front = steer && z === axles[0];
                for (let v = 0; v < vertices; v += 1) pivots.push(x, y, z, front ? 2 : 1);
                parts.push(part);
            }
        }
    }
    const geometry = mergeBufferGeometries(parts);
    geometry.setAttribute('aWheelPivot', new Float32BufferAttribute(pivots, 4));
    geometry.userData.wheelRadius = radius;
    return geometry;
}
