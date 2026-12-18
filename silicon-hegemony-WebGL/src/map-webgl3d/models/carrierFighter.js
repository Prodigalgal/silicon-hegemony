import { AIRCRAFT_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { setVehiclePart } from '../../assets/rig/vehiclePartSlots.js';
import { box, cone, cyl, extrudePoly2D, makeBundle, mergeBufferGeometries, sphere } from './detailedGeometryParts.js';
import { landingGear } from './detailedFormationModels.js';

const profile = AIRCRAFT_MOTION_PROFILES.carrier_fighter;
const halfSpan = profile.dimensions[0] / 2;
const hinge = profile.foldedSpan / 2 - 0.12;
const wingY = 2.10;
const wing = (points, depth = 0.14, y = wingY) => extrudePoly2D(points, depth, { y, rx: Math.PI / 2 });

// Geometry is in metres, with the tyres at y=0. Each outboard control
// surface inherits its folding panel's transform before its own deflection.
export function createCarrierFighterBundle() {
    const primary = [
        cyl(0.88, 1.02, 10.9, 14, { y: 2.02, z: -0.18, rx: Math.PI / 2 }),
        cone(0.88, 3.43, 14, { y: 2.02, z: 6.985, rx: Math.PI / 2 }),
        wing([[-0.75, 3.4], [0.75, 3.4], [hinge, -0.34], [hinge, -3.1], [1.1, -3.45],
            [-1.1, -3.45], [-hinge, -3.1], [-hinge, -0.34]], 0.23),
    ];
    const secondary = [box(0.77, 0.64, 1.06, { y: 2.91, z: 2.45 })];
    const accent = [box(0.66, 0.1, 0.47, { y: 2.84, z: 3.96 })];
    for (const side of [-1, 1]) {
        const x = side * 0.91;
        primary.push(
            cyl(0.63, 0.78, 9.45, 12, { x, y: 1.94, z: -1.79, rx: Math.PI / 2 }),
            wing([[side * 0.64, -4.2], [side * 3.36, -6.55], [side * 2.85, -7.45], [side * 0.72, -6.97]], 0.15),
            extrudePoly2D([[-1.97, 0], [0.18, 2.52], [1.68, 2.52], [1.1, 0]], 0.15,
                { x: side * 1.1, y: 2.43, z: -5.64, ry: Math.PI / 2, rz: -side * 0.19 }),
        );
        secondary.push(
            cyl(0.57, 0.69, 1.2, 12, { x, y: 1.94, z: -7.03, rx: Math.PI / 2 }),
            box(0.99, 0.53, 0.26, { x: side * 1.12, y: 1.91, z: 2.87, rx: 0.22 }),
            box(0.15, 0.19, 2.54, { x: side * hinge, y: wingY, z: -1.74 }),
        );
        accent.push(box(0.15, 0.06, 1.73, { x: side * (hinge - 0.29), y: 2.225, z: -1.86 }));
    }
    const bundle = makeBundle(primary, secondary, accent);
    for (const [side, slot, control] of [[-1, 'portWing', 'leftControl'], [1, 'starboardWing', 'rightControl']]) {
        const x = side * hinge;
        const pivot = [x, wingY, -1.73];
        const panel = wing([[x, -0.34], [side * halfSpan, -2.38], [side * halfSpan, -2.92],
            [side * (hinge + 0.16), -2.75], [x, -3.1]], 0.15);
        bundle[slot] = setVehiclePart(panel, 'foldWing', 'z', pivot, { amount: side * Math.PI / 2 });
        const surface = wing([[x, -2.77], [side * 6.45, -2.92], [side * 6.35, -3.28], [x, -3.1]], 0.11);
        bundle[control] = setVehiclePart(surface, 'aileron', 'x', [x, wingY, -2.8],
            { amount: side * 0.74, parent: bundle[slot].userData.vehiclePart });
    }
    bundle.control = setVehiclePart(wing([[-2.82, -7.43], [-0.87, -6.95], [0.87, -6.95],
        [2.82, -7.43], [2.52, -8.7], [-2.52, -8.7]], 0.15), 'elevator', 'x', [0, wingY, -7.35]);
    bundle.access = setVehiclePart(sphere(0.76, 14, 9, { y: 2.81, z: 3.19, sx: 0.86, sz: 2.34 }),
        'access', 'x', [0, 2.83, 1.42], { amount: -0.95 });
    bundle.landingGear = landingGear(1.09, 3.15, -1.62, 0.059 * 11.4, 11.4);
    bundle.tailHook = setVehiclePart(mergeBufferGeometries([
        cyl(0.078, 0.086, 3.1, 8, { y: 1.34, z: -6.75, rx: Math.PI / 2 }),
        box(0.47, 0.18, 0.24, { y: 1.33, z: -8.28 }),
    ]), 'arrestHook', 'x', [0, 1.34, -5.2], { amount: -0.392 });
    return bundle;
}
