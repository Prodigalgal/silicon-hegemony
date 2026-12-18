import * as THREE from 'three';
import { mergeBufferGeometries } from '../map-webgl3d/webglDetailedGeometries.js';
import { frontSocket } from '../map-webgl3d/models/detailedGeometryParts.js';
import { setVehiclePart } from './rig/vehiclePartSlots.js';
import { makeAxleWheelGeometry } from './rig/axleWheelGeometry.js';
import { addShipPropellers } from './rig/shipPropellers.js';

function box(w, h, d, x = 0, y = 0, z = 0) {
    return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

function merge(parts) {
    const geometry = mergeBufferGeometries(parts);
    parts.forEach((part) => part.dispose());
    return geometry;
}

function bundle(primary, secondary, accent) {
    return { primary: merge(primary), secondary: merge(secondary), accent: merge(accent) };
}

function shipHull(beam, length, height) {
    const shape = new THREE.Shape();
    const halfBeam = beam / 2;
    const halfLength = length / 2;
    shape.moveTo(-halfBeam * 0.82, -halfLength);
    shape.lineTo(halfBeam * 0.82, -halfLength);
    shape.lineTo(halfBeam, -halfLength * 0.55);
    shape.lineTo(halfBeam, halfLength * 0.52);
    shape.lineTo(0, halfLength);
    shape.lineTo(-halfBeam, halfLength * 0.52);
    shape.lineTo(-halfBeam, -halfLength * 0.55);
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
        .rotateX(Math.PI / 2).translate(0, height, 0);
}

function sensorMast(height, x, y, z) {
    return new THREE.CylinderGeometry(0.013, 0.025, height, 6).translate(x, y + height / 2, z);
}

function deckHatch(x, y, z) {
    return setVehiclePart(merge([box(0.072, 0.016, 0.082, x, y, z), box(0.031, 0.013, 0.012, x, y + 0.012, z + 0.020)]),
        'access', 'x', [x, y, z - 0.041], { amount: -1.30 });
}

function fitDeckGun(geometry, y, z, wide) {
    const turret = { channel: 'turret', axis: 'y', pivot: [0, y, z] };
    geometry.articulated = setVehiclePart(box(wide * 2.3, 0.081, 0.145, 0, y, z), 'turret', 'y', turret.pivot);
    const offsets = wide > 0.08 ? [-wide * 0.48, wide * 0.48] : [0];
    const barrels = offsets.map((x) => box(0.037, 0.036, wide * 2.4, x, y + 0.027, z + wide * 1.56));
    const sockets = barrels.map(frontSocket);
    geometry.control = setVehiclePart(merge(barrels), 'gunPitch', 'x', [0, y + 0.027, z + 0.05], { parent: turret });
    geometry.control.userData.projectileSockets = sockets;
    return geometry;
}

function sternRudder(z, y, height) {
    return setVehiclePart(box(0.037, height, 0.13, 0, y, z), 'rudder', 'y', [0, y, z + 0.052]);
}

export function createStrategicShipBundle() {
    const geometry = bundle([
        shipHull(0.54, 1.97, 0.24), box(0.30, 0.15, 0.86, 0, 0.30, -0.09),
        box(0.23, 0.12, 0.38, 0, 0.42, 0.09),
    ], [
        box(0.24, 0.12, 0.30, 0, 0.26, -0.65),
        sensorMast(0.27, 0, 0.48, 0.04),
    ], [box(0.24, 0.035, 0.05, 0, 0.445, 0.28)]);
    geometry.sensor = setVehiclePart(box(0.21, 0.038, 0.07, 0, 0.73, 0.04), 'radar', 'y', [0, 0.72, 0.04]);
    geometry.access = deckHatch(-0.145, 0.25, -0.27);
    geometry.drive = sternRudder(-0.962, 0.085, 0.22);
    addShipPropellers(geometry, { spread: 0.099, y: 0.022, z: -0.925, radius: 0.044 });
    return fitDeckGun(geometry, 0.29, 0.50, 0.114);
}

export function createDestroyerBundle() {
    const geometry = bundle([
        shipHull(0.37, 1.48, 0.16), box(0.225, 0.13, 0.39, 0, 0.21, 0.03),
        box(0.17, 0.12, 0.19, 0, 0.31, 0.085),
    ], [
        box(0.15, 0.12, 0.19, 0, 0.22, -0.28), sensorMast(0.31, 0, 0.36, 0.02),
    ], [box(0.16, 0.035, 0.04, 0, 0.33, 0.178)]);
    geometry.sensor = setVehiclePart(box(0.172, 0.033, 0.05, 0, 0.66, 0.02), 'radar', 'y', [0, 0.64, 0.02]);
    geometry.access = deckHatch(-0.103, 0.17, -0.20);
    geometry.drive = sternRudder(-0.724, 0.046, 0.16);
    addShipPropellers(geometry, { spread: 0.073, y: 0.021, z: -0.695, radius: 0.033 });
    return fitDeckGun(geometry, 0.198, 0.42, 0.065);
}

export { createCarrierBundle } from '../map-webgl3d/models/flightDeck.js';

export function createSubmarineBundle() {
    const hull = new THREE.SphereGeometry(1, 16, 10).scale(0.136, 0.100, 0.67).translate(0, 0.05, 0);
    const geometry = bundle([
        hull, box(0.12, 0.145, 0.20, 0, 0.177, 0.03),
    ], [
        box(0.055, 0.13, 0.13, 0, 0.13, -0.47),
    ], [box(0.109, 0.02, 0.064, 0, 0.218, 0.116)]);
    geometry.control = setVehiclePart(box(0.28, 0.03, 0.10, 0, 0.10, -0.43), 'divePlane', 'x', [0, 0.10, -0.405]);
    geometry.sensor = setVehiclePart(sensorMast(0.105, 0.022, 0.245, 0.07), 'dive', 'y', [0, 0, 0], { slide: true, amount: -0.104 });
    geometry.access = deckHatch(-0.005, 0.255, -0.037);
    geometry.drive = sternRudder(-0.612, 0.092, 0.19);
    addShipPropellers(geometry, { spread: 0, y: 0.054, z: -0.680, radius: 0.064 });
    return geometry;
}

export function createAntiSubmarineShipBundle() {
    const geometry = bundle([
        shipHull(0.34, 1.26, 0.155), box(0.235, 0.125, 0.33, 0, 0.204, -0.08),
        box(0.16, 0.105, 0.16, 0, 0.305, 0.03),
    ], [
        box(0.226, 0.025, 0.39, 0, 0.16, -0.36), sensorMast(0.21, 0.045, 0.32, 0.02),
    ], [
        new THREE.SphereGeometry(0.05, 8, 6).translate(0.045, 0.54, 0.02),
        box(0.16, 0.008, 0.026, 0, 0.178, -0.355), box(0.026, 0.008, 0.12, 0, 0.178, -0.355),
    ]);
    geometry.sensor = setVehiclePart(box(0.142, 0.026, 0.039, 0.045, 0.544, 0.02), 'radar', 'y', [0.045, 0.54, 0.02]);
    geometry.access = deckHatch(-0.09, 0.174, -0.195);
    geometry.drive = sternRudder(-0.61, 0.046, 0.16);
    addShipPropellers(geometry, { spread: 0.057, y: 0.017, z: -0.587, radius: 0.034 });
    return fitDeckGun(geometry, 0.264, 0.22, 0.055);
}

export function createHelicopterUnitBundle() {
    const geometry = bundle([
        new THREE.SphereGeometry(1, 12, 8).scale(0.138, 0.119, 0.254).translate(0, 0.20, 0.073),
        box(0.081, 0.08, 0.49, 0, 0.20, -0.25), box(0.043, 0.17, 0.12, 0, 0.239, -0.47),
    ], [
        sensorMast(0.12, 0, 0.31, 0.015),
        box(0.032, 0.026, 0.40, 0.122, 0.023, 0.046), box(0.032, 0.026, 0.40, -0.122, 0.023, 0.046),
        box(0.28, 0.12, 0.036, 0, 0.078, -0.10), box(0.28, 0.12, 0.036, 0, 0.078, 0.19),
    ], [new THREE.SphereGeometry(1, 10, 7).scale(0.117, 0.092, 0.089).translate(0, 0.227, 0.265)]);
    geometry.articulated = setVehiclePart(merge([
        box(0.96, 0.012, 0.05, 0, 0.425, 0.015), box(0.052, 0.011, 0.96, 0, 0.425, 0.015),
    ]), 'rotor', 'y', [0, 0.425, 0.015]);
    geometry.control = setVehiclePart(merge([
        box(0.022, 0.245, 0.032, 0.044, 0.25, -0.48), box(0.021, 0.035, 0.215, 0.044, 0.25, -0.48),
    ]), 'rotor', 'x', [0.044, 0.25, -0.48], { amount: -4.3 });
    geometry.access = setVehiclePart(merge([box(0.025, 0.154, 0.175, -0.119, 0.20, 0.071),
        box(0.018, 0.016, 0.042, -0.139, 0.171, 0.094)]), 'access', 'z', [0, 0, 0], { slide: true, amount: -0.177 });
    return geometry;
}

export function createMobileMissileLauncherBundle() {
    const geometry = bundle([
        box(0.216, 0.089, 0.80, 0, 0.142), box(0.217, 0.14, 0.21, 0, 0.24, 0.28),
    ], [box(0.158, 0.091, 0.355, 0, 0.20, -0.105)], [
        box(0.194, 0.045, 0.014, 0, 0.266, 0.387),
        box(0.059, 0.058, 0.018, -0.054, 0.295, 0.125), box(0.059, 0.058, 0.018, 0.054, 0.295, 0.125),
    ]);
    geometry.articulated = setVehiclePart(box(0.205, 0.09, 0.525, 0, 0.275, -0.13), 'rack', 'x', [0, 0.23, -0.39], { amount: -1.20 });
    geometry.access = setVehiclePart(box(0.022, 0.103, 0.155, -0.115, 0.242, 0.28),
        'access', 'y', [-0.115, 0.242, 0.354], { amount: 1.36 });
    geometry.drive = makeAxleWheelGeometry({ axles: [0.31, 0.10, -0.094, -0.29], gauge: 0.246,
        radius: 0.071, width: 0.045, steer: true, depth: 1 });
    return geometry;
}
