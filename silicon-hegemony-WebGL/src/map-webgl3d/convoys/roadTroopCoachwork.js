import * as THREE from 'three';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const wood = 0x724827;
const iron = 0x343b39;
const olive = 0x5b6850;
const composite = 0x526373;

function box(x, y, z, w, h, d, color, rx = 0, rz = 0) {
    return { x, y, z, w, h, d, color, rx, rz };
}

function woodenCoachwork(covered) {
    const parts = [-1, 1].flatMap((side) => [
        box(side * 0.237, 0.377, -0.23, 0.14, 0.042, 0.63, wood),
        box(side * 0.242, 0.318, -0.45, 0.035, 0.11, 0.04, wood),
        box(side * 0.242, 0.318, -0.03, 0.035, 0.11, 0.04, wood),
    ]);
    if (!covered) return parts;
    for (const z of [-0.55, -0.26, 0.04]) {
        parts.push(box(-0.27, 0.58, z, 0.036, 0.31, 0.035, wood), box(0.27, 0.58, z, 0.036, 0.31, 0.035, wood),
            box(0, 0.845, z, 0.24, 0.024, 0.048, wood));
    }
    parts.push(box(-0.197, 0.769, -0.25, 0.207, 0.040, 0.656, 0xb79c68, 0, 0.63),
        box(0.197, 0.769, -0.25, 0.207, 0.040, 0.656, 0xb79c68, 0, -0.63),
        box(0, 0.836, -0.25, 0.246, 0.04, 0.656, 0xc4ad7a));
    return parts;
}

function industrialCoachwork() {
    const parts = [-1, 1].flatMap((side) => [
        box(side * 0.114, 0.214, -0.143, 0.079, 0.022, 0.397, wood),
        box(side * 0.153, 0.294, -0.143, 0.020, 0.034, 0.428, olive),
        ...[-0.34, -0.14, 0.06].map((z) => box(side * 0.151, 0.30, z, 0.022, 0.22, 0.019, iron)),
    ]);
    return [...parts, box(0, 0.414, -0.146, 0.32, 0.023, 0.436, 0x9b946a),
        box(0, 0.391, -0.146, 0.352, 0.030, 0.434, 0x89855f)];
}

function armouredCoachwork(silicon) {
    const body = silicon ? composite : olive;
    const slit = silicon ? 0x75aabc : 0x20292a;
    const walls = [-1, 1].flatMap((side) => [
        box(side * 0.164, 0.303, -0.129, 0.035, 0.168, 0.438, body, 0, side * 0.085),
        box(side * 0.173, 0.203, -0.036, 0.026, 0.050, 0.53, body),
        box(side * 0.186, 0.278, -0.27, 0.015, 0.028, 0.04, iron),
        ...[-0.27, -0.16, -0.05].map((z) => box(side * 0.183, 0.338, z, 0.014, 0.023, 0.068, slit)),
    ]);
    return [...walls, box(0, 0.393, -0.133, 0.344, 0.046, 0.462, body),
        box(0, 0.414, -0.069, 0.165, 0.026, 0.154, iron),
        box(0, 0.353, -0.349, 0.297, 0.024, 0.042, body),
        ...(silicon ? [box(0, 0.428, 0.06, 0.148, 0.026, 0.098, slit),
            box(-0.136, 0.322, 0.248, 0.045, 0.037, 0.151, composite),
            box(0.136, 0.322, 0.248, 0.045, 0.037, 0.151, composite)] : [])];
}

export function initRoadTroopCoachwork(layer, makeInst, capacity) {
    const coachwork = [woodenCoachwork(false), woodenCoachwork(true), industrialCoachwork(), armouredCoachwork(false), armouredCoachwork(true)];
    layer.roadTroopCoachwork = coachwork.map((parts) => makeInst(mergeBoxSpecs(parts, true),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, flatShading: true }), capacity));
    layer.roadTroopCounts = new Uint8Array(coachwork.length);
    layer.group.add(...layer.roadTroopCoachwork);
}

export function writeRoadTroopCoachwork(layer, era, vehicleMatrix) {
    const mesh = layer.roadTroopCoachwork[era];
    const slot = layer.roadTroopCounts[era];
    if (mesh && slot < mesh.instanceMatrix.count) {
        mesh.setMatrixAt(slot, vehicleMatrix);
        layer.roadTroopCounts[era] += 1;
    }
}

export function commitRoadTroopCoachwork(layer) {
    for (const [era, mesh] of layer.roadTroopCoachwork.entries()) commitInstancedRange(mesh, layer.roadTroopCounts[era]);
    layer.roadTroopCounts.fill(0);
}
