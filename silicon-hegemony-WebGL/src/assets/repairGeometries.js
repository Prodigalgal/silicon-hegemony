import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from './figureAsset.js';
import { mergeBoxSpecs } from './voxelPrimitiveBuilder.js';

const box = (x, y, z, w, h, d, color) => ({ x, y, z, w, h, d, color });

export function createRepairTechnicianBundle(era = 3) {
    return createHumanFigure(FIGURE_ROLE.REPAIR_TECHNICIAN, era);
}

export function createRepairWorkshopBundle() {
    const roofing = 0x5b655f, masonry = 0xaca491, beam = 0x4c544d, steel = 0x798e8a;
    const natural = [
        box(0, 0.021, 0, 1.16, 0.042, 0.90, 0x9b927e),
        box(0, 0.210, -0.312, 1.035, 0.334, 0.099, masonry),
        box(-0.485, 0.210, -0.072, 0.102, 0.335, 0.52, masonry),
        box(0.485, 0.210, -0.072, 0.102, 0.335, 0.52, masonry),
        box(0, 0.419, -0.091, 1.115, 0.110, 0.59, roofing),
        ...[-0.35, 0.35].map((x) => box(x, 0.206, 0.200, 0.070, 0.33, 0.087, beam)),
        box(0, 0.350, 0.192, 0.79, 0.069, 0.094, beam),
        box(0, 0.297, 0.190, 0.62, 0.046, 0.046, steel),
        box(0, 0.251, -0.036, 0.64, 0.026, 0.047, steel),
        box(0.107, 0.219, -0.036, 0.039, 0.048, 0.049, 0xb48145),
        ...[-0.183, 0.183].map((x) => box(x, 0.057, 0.199, 0.047, 0.028, 0.331, steel)),
        box(0.438, 0.127, 0.257, 0.134, 0.160, 0.153, beam),
        box(-0.428, 0.073, 0.286, 0.16, 0.052, 0.18, 0xba9b65),
    ];
    return { natural: mergeBoxSpecs(natural, true) };
}
