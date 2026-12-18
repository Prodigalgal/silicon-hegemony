import { MeshStandardMaterial } from 'three';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const IVORY = 0xf0e8cf, SEA = 0x438b77, GLASS = 0x7daba7, EDGE = 0xa6ac9b;
const ERAS = [2, 3, 4];
const LABEL = ['steam', 'road', 'silicon'];
const style = era => era === 2 ? { roof: 0xc3aa7e, skirt: 0x887051, window: 0x967e5a }
    : era >= 4 ? { roof: 0xe2ecea, skirt: 0x67a5a1, window: 0x81abb2 }
        : { roof: IVORY, skirt: SEA, window: GLASS };
const box = (x, y, z, w, h, d, color) => ({ x, y, z, w, h, d, color });

export function createCivicMedicalCoachwork(era = 3) {
    const { roof, skirt, window } = style(era);
    return mergeBoxSpecs([
        // Body kit sits on the same medical deck and leaves a full-width
        // rear opening: the real tailgate and carriers still use their rig.
        box(0, .461, -.139, .34, .033, .428, roof),
        box(0, .482, -.139, .302, .012, .406, roof),
        ...(era === 2 ? [-.31, -.18, -.05, .048].flatMap(z =>
            [-1, 1].map(side => box(side * .154, .477, z, .022, .019, .028, EDGE)))
            : era >= 4 ? [box(0, .475, -.295, .243, .020, .055, 0xa8bfbc)] : []),
        ...[-1, 1].flatMap(side => [
            box(side * .159, .257, -.139, .025, .121, .428, IVORY),
            box(side * .176, .275, -.139, .008, .039, .417, skirt),
            box(side * .161, .411, -.139, .024, .051, .427, IVORY),
            ...[-.335, -.121, .058].map(z => box(side * .159, .347, z, .023, .139, .029, EDGE)),
            box(side * .165, .353, -.224, .013, .059, .108, window),
            box(side * .165, .353, -.035, .013, .059, .104, window),
        ]),
        box(0, .309, .07, .296, .078, .024, IVORY),
        box(0, .456, -.352, .337, .041, .018, EDGE),
        box(0, .490, -.15, .24, .006, .045, SEA),
        box(0, .491, -.15, .048, .008, .203, SEA),
    ], true);
}

export function initCivicMedicalCoachwork(layer, makeInst, capacity) {
    layer.civicMedicalCoachwork = ERAS.map((era, i) => {
        const mesh = makeInst(createCivicMedicalCoachwork(era),
            new MeshStandardMaterial({ vertexColors: true, roughness: .83, flatShading: true }), capacity);
        mesh.name = 'civic-medical-vehicle-' + LABEL[i];
        layer.group.add(mesh);
        return mesh;
    });
    layer.civicMedicalCounts = new Uint8Array(ERAS.length);
}

export function writeCivicMedicalCoachwork(layer, era, matrix) {
    const variant = Math.max(0, Math.min(2, (era | 0) - 2));
    const mesh = layer.civicMedicalCoachwork[variant];
    const index = layer.civicMedicalCounts[variant];
    if (!mesh || index >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(index, matrix);
    layer.civicMedicalCounts[variant]++;
}

export function commitCivicMedicalCoachwork(layer) {
    for (const [i, mesh] of layer.civicMedicalCoachwork.entries()) commitInstancedRange(mesh, layer.civicMedicalCounts[i]);
    layer.civicMedicalCounts.fill(0);
}

export function visibleCivicMedicalCoachwork(layer) {
    return Object.fromEntries(LABEL.map((label, i) => [label,
        layer?.group?.visible ? layer.civicMedicalCoachwork?.[i]?.count ?? 0 : 0]));
}

