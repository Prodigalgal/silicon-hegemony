import { bindVehicle } from './rig/bindVehicle.js';
import { makeSpokedWheel } from './voxelPrimitiveBuilder.js';
import { barrelJoint } from './rig/vehicleJoints.js';

function createFieldGun({ heavy, bore, elevation, barrelLength }, era, presentation) {
    const wheel = heavy ? 0.28 : 0.22;
    const axle = heavy ? 0.42 : 0.34;
    const shieldHeight = heavy ? 0.39 : 0.27;
    const pivotY = wheel + 0.24;
    const pivotZ = 0.04;
    const trunnion = [0, pivotY, pivotZ];
    const tube = barrelJoint(trunnion, trunnion, elevation, heavy ? 0.16 : 0.08, 0);
    return bindVehicle({
        hull: [
            { x: 0, y: wheel, z: -0.06, w: axle * 2, h: 0.13, d: 0.36 },
            { x: 0, y: pivotY - 0.07, z: 0.16, w: axle * 1.72, h: shieldHeight, d: 0.08, rx: -0.17 },
            { x: -0.22, y: 0.18, z: -0.39, w: 0.10, h: 0.08, d: 0.73, ry: 0.26 },
            { x: 0.22, y: 0.18, z: -0.39, w: 0.10, h: 0.08, d: 0.73, ry: -0.26 },
        ],
        accent: [
            { x: 0, y: pivotY, z: pivotZ, w: bore * 3.5, h: bore * 2.4, d: 0.34 },
            { type: 'cyl', x: 0, y: pivotY + Math.sin(elevation) * 0.34, z: 0.34,
                rt: bore, rb: bore * 1.28, h: barrelLength, seg: 10, rx: Math.PI / 2 - elevation, ...tube },
            { x: 0, y: pivotY + Math.sin(elevation) * 0.76, z: 0.77, w: bore * 3, h: bore * 2.8, d: 0.11, rx: -elevation, ...tube, projectileSocket: 'front' },
            { x: 0, y: pivotY - 0.065, z: pivotZ + 0.11, w: bore * 1.6, h: bore * 1.3, d: 0.34, rx: -elevation, ...tube },
        ],
        dark: [
            ...makeSpokedWheel(-axle, wheel, 0, { w: 0.12, r: wheel, seg: 10, physical: true }),
            ...makeSpokedWheel(axle, wheel, 0, { w: 0.12, r: wheel, seg: 10, physical: true }),
            { x: -0.30, y: 0.07, z: -0.74, w: 0.19, h: 0.10, d: 0.17 },
            { x: 0.30, y: 0.07, z: -0.74, w: 0.19, h: 0.10, d: 0.17 },
        ],
    }, { era, style: 'towed' }, presentation);
}

export function createAntiTankGunBundle(presentation, era = 3) {
    return createFieldGun({ heavy: false, bore: 0.043, elevation: 0.06, barrelLength: 0.97 }, era, presentation);
}

export function createFieldHowitzerBundle(presentation, era = 3) {
    return createFieldGun({ heavy: true, bore: 0.074, elevation: 0.47, barrelLength: 0.96 }, era, presentation);
}
