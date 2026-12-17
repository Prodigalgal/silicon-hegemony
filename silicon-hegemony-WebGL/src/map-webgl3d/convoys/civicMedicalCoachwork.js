import { MeshStandardMaterial } from 'three';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const IVORY = 0xf0e8cf, SEA = 0x438b77, GLASS = 0x7daba7, EDGE = 0xa6ac9b;
const box = (x,y,z,w,h,d,color) => ({x,y,z,w,h,d,color});
export function createCivicMedicalCoachwork() {
    return mergeBoxSpecs([
        // Body kit sits on the same medical deck and leaves a full-width
        // rear opening: the real tailgate and carriers still use their rig.
        box(0,.461,-.139,.34,.033,.428,IVORY),
        box(0,.482,-.139,.302,.012,.406,IVORY),
        ...[-1,1].flatMap(side => [
            box(side*.159,.257,-.139,.025,.121,.428,IVORY),
            box(side*.176,.275,-.139,.008,.039,.417,SEA),
            box(side*.161,.411,-.139,.024,.051,.427,IVORY),
            ...[-.335,-.121,.058].map(z=>box(side*.159,.347,z,.023,.139,.029,EDGE)),
            box(side*.165,.353,-.224,.013,.059,.108,GLASS),
            box(side*.165,.353,-.035,.013,.059,.104,GLASS),
        ]),
        box(0,.309,.07,.296,.078,.024,IVORY),
        box(0,.456,-.352,.337,.041,.018,EDGE),
        box(0,.490,-.15,.24,.006,.045,SEA),
        box(0,.491,-.15,.048,.008,.203,SEA),
    ],true);
}
export function initCivicMedicalCoachwork(layer, makeInst, capacity) {
    const mesh=makeInst(createCivicMedicalCoachwork(),
        new MeshStandardMaterial({vertexColors:true, roughness:.83,flatShading:true}),capacity);
    mesh.name='civic-medical-vehicle-coachwork';
    layer.civicMedicalCoachwork=mesh;
    layer.civicMedicalCount=0;
    layer.group.add(mesh);
}
export function writeCivicMedicalCoachwork(layer, matrix) {
    const mesh=layer.civicMedicalCoachwork;
    const index=layer.civicMedicalCount;
    if(!mesh || index>=mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(index,matrix);
    layer.civicMedicalCount++;
}
export function commitCivicMedicalCoachwork(layer) {
    commitInstancedRange(layer.civicMedicalCoachwork,layer.civicMedicalCount);
    layer.civicMedicalCount=0;
}

