import { box, cyl, mergeBufferGeometries } from '../../map-webgl3d/models/detailedGeometryParts.js';
import { setVehiclePart } from './vehiclePartSlots.js';

function propeller(x, y, z, radius, channel) {
    const hub = cyl(radius * 0.30, radius * 0.26, radius * 0.58, 8, { x, y, z, rx: Math.PI / 2 });
    const parts = [hub];
    for (let blade = 0; blade < 3; blade += 1) {
        const angle = blade * Math.PI * 2 / 3;
        parts.push(box(radius * 0.38, radius * 0.78, radius * 0.10, {
            x: x - Math.sin(angle) * radius * 0.57,
            y: y + Math.cos(angle) * radius * 0.57,
            z, rx: 0.35, rz: angle,
        }));
    }
    const mesh = mergeBufferGeometries(parts);
    for (const part of parts) part.dispose();
    return setVehiclePart(mesh, channel, 'z', [x, y, z]);
}

export function addShipPropellers(bundle, { spread, y, z, radius }) {
    bundle.portPropeller = propeller(-spread, y, z, radius, 'portScrew');
    if (spread > 0) bundle.starboardPropeller = propeller(spread, y, z, radius, 'starboardScrew');
}
