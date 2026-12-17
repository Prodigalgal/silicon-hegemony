import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';
import { describeVehicle, fitVehiclePart } from './vehicleSkeleton.js';
import { detailVehicle } from '../vehicles/coachwork.js';
import { hitchHorse } from '../vehicles/horseTeam.js';
import { articulateBipedParts } from './bipedJoints.js';
import { LIMB_IDS as L } from './rigConstants.js';

export function bindVehicle(layers, design, presentation = {}) {
    if (design.style === 'cart') hitchHorse(layers, design.era);
    const parts = design.rider ? articulateBipedParts(layers) : layers;
    const { model, rig } = describeVehicle(parts, presentation.mounts);
    if (design.style === 'cart') {
        // The existing road-wheel transform subtracts offset times cumulative yaw.
        for (const bone of Object.values(rig.bones)) {
            if (bone.limb === L.ROAD_WHEEL) bone.kneeDrop = bone.pivot[0];
        }
    }
    detailVehicle(model, design, presentation.finish);
    const bundle = {};
    try {
        for (const [slot, parts] of Object.entries(model)) {
            const shapes = parts.map(p => fitVehiclePart(p, rig));
            shapes.sort((a, b) => (a.detail ?? 0) - (b.detail ?? 0));
            const geo = bundle[slot] = mergeBoxSpecs(shapes, slot !== 'hull');
            geo.userData.authoredColors = slot !== 'hull';
            geo.userData.vehicleDesign = design;
            if (slot === 'hull') geo.userData.vehicleSkeleton = rig;
            const rings = shapes.filter(p => p.reinSocket).sort((a, b) => a.reinSocket - b.reinSocket);
            if (rings.length === 2) geo.userData.reinSockets = rings.map(p => [p.x, p.y, p.z]);
        }
        return bundle;
    } catch (error) {
        for (const geometry of Object.values(bundle)) geometry.dispose();
        throw error;
    }
}
