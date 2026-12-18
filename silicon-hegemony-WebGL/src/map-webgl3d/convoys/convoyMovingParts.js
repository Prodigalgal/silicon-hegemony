import { VEHICLE_PART_SLOTS } from '../../assets/rig/vehiclePartSlots.js';
import { writeVehiclePartMotion } from '../units/vehiclePartMotion.js';
import { initPartWheelRig } from './webglTruckRig.js';
import { RAIL_BODY_HEIGHT_FACTOR } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';

function updateParts(layer, spec, bundle) {
    for (const slot of spec.slots) {
        const previous = spec.meshes[slot];
        if (previous) {
            layer.group.remove(previous);
            previous.geometry.dispose();
            previous.material.dispose();
            previous.dispose();
            delete spec.meshes[slot];
        }
        if (!bundle[slot]) continue;
        const mesh = spec.make(bundle[slot], spec.material.clone(), spec.capacity, spec.order);
        if (bundle[slot].hasAttribute('color')) {
            mesh.material.vertexColors = true;
            mesh.material.color.setHex(0xffffff);
        }
        initPartWheelRig(mesh);
        spec.meshes[slot] = mesh;
        layer.group.add(mesh);
    }
}

export function initConvoyParts(layer, id, bundle, material, make, capacity, order, slots = VEHICLE_PART_SLOTS) {
    layer._convoyPartModels ??= {};
    const spec = { slots, material, make, capacity, order, meshes: {} };
    layer._convoyPartModels[id] = spec;
    updateParts(layer, spec, bundle);
}

export function swapConvoyParts(layer, id, bundle) {
    const spec = layer._convoyPartModels[id];
    if (spec) updateParts(layer, spec, bundle);
}

export function writeConvoyParts(layer, id, index, root, channels, travel = 0, bodyScale = 1) {
    const spec = layer._convoyPartModels[id];
    if (!spec) return;
    for (const slot of spec.slots) {
        const mesh = spec.meshes[slot];
        if (!mesh) continue;
        writeVehiclePartMotion(mesh, index, root, channels);
        if (mesh.userData.wheels) {
            const radius = mesh.geometry.userData.wheelRadius * bodyScale * RAIL_BODY_HEIGHT_FACTOR;
            mesh.userData.wheels.setXY(index, travel / radius, 0);
        }
    }
}

export function commitConvoyParts(layer, counts, commit, commitRange) {
    for (const [id, spec] of Object.entries(layer._convoyPartModels)) {
        const count = counts[id] ?? 0;
        for (const mesh of Object.values(spec.meshes)) {
            commit(mesh, count);
            if (mesh.userData.wheels) commitRange(mesh.userData.wheels, count);
        }
    }
}

export function disposeConvoyParts(layer) {
    for (const spec of Object.values(layer._convoyPartModels)) updateParts(layer, spec, {});
}
