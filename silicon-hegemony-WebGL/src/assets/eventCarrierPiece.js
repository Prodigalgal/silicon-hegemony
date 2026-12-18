import { OctahedronGeometry } from 'three';
import { createSupportTruckBundle } from '../map-webgl3d/models/detailedFormationModels.js';

// A faceted board counter sits in a familiar truck bed; the truck remains
// recognizable once this single counter disappears. No moving weapon parts.
export function createEventCarrierPieceBundle() {
    const bundle = createSupportTruckBundle();
    bundle.accent.dispose();
    bundle.accent = new OctahedronGeometry(0.145).translate(0, 0.31, -0.13);
    bundle.accent.userData.isBoardCounter = true;
    return bundle;
}
