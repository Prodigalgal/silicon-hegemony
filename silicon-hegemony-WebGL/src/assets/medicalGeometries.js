import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from './figureAsset.js';
import { mergeBoxSpecs } from './voxelPrimitiveBuilder.js';

const box = (x, y, z, w, h, d, color) => ({ x, y, z, w, h, d, color });

export function createMedicBundle(era = 3) {
    return createHumanFigure(FIGURE_ROLE.MEDIC, era);
}

export function createHospitalBundle() {
    const plaster = 0xdad9d0, trim = 0x728691, pane = 0x466579, red = 0xb64742;
    const natural = [
        box(0, 0.023, 0, 1.10, 0.046, 0.90, 0xbaa98b),
        box(0, 0.231, -0.09, 0.53, 0.37, 0.53, plaster),
        box(-0.399, 0.162, -0.09, 0.27, 0.23, 0.54, plaster),
        box(0.399, 0.162, -0.09, 0.27, 0.23, 0.54, plaster),
        box(0, 0.437, -0.09, 0.552, 0.042, 0.56, trim),
        box(-0.401, 0.293, -0.09, 0.288, 0.036, 0.56, trim),
        box(0.401, 0.293, -0.09, 0.288, 0.036, 0.56, trim),
        box(0, 0.135, 0.179, 0.164, 0.178, 0.018, pane),
        box(0, 0.226, 0.251, 0.257, 0.023, 0.167, trim),
        box(0, 0.337, 0.185, 0.117, 0.113, 0.025, 0xefede5),
        box(0, 0.337, 0.201, 0.074, 0.023, 0.008, red),
        box(0, 0.337, 0.201, 0.023, 0.075, 0.008, red),
        ...[-0.455, -0.347, 0.347, 0.455].map((x) => box(x, 0.186, 0.186, 0.077, 0.073, 0.016, pane)),
        ...[-0.117, 0.117].map((x) => box(x, 0.115, 0.306, 0.024, 0.153, 0.027, trim)),
        box(0, 0.050, 0.314, 0.23, 0.014, 0.234, 0x9c9b92),
    ];
    return { natural: mergeBoxSpecs(natural, true) };
}
