import * as THREE from 'three';

const local = new THREE.Matrix4();
const parentLocal = new THREE.Matrix4();
const offset = new THREE.Matrix4();
const result = new THREE.Matrix4();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const axes = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

function writeLocalMatrix(matrix, part, channels) {
    const [x, y, z] = part.pivot;
    const a = (channels[part.channel] ?? 0) * (part.amount ?? 1);
    const axis = axes[part.axis];
    if (part.slide) return matrix.makeTranslation(axis.x * a, axis.y * a, axis.z * a);
    return matrix.makeTranslation(x, y, z).multiply(offset.makeRotationAxis(axis, a))
        .multiply(offset.makeTranslation(-x, -y, -z));
}

export function writeVehiclePartMotion(mesh, index, root, channels) {
    if (!mesh) return;
    const visible = mesh.geometry.userData.visibleChannel;
    if (visible && !channels[visible]) {
        mesh.setMatrixAt(index, hidden);
        return;
    }
    const part = mesh.userData.vehiclePart ?? mesh.geometry.userData.vehiclePart;
    if (!part) {
        mesh.setMatrixAt(index, root);
        return;
    }
    writeLocalMatrix(local, part, channels);
    if (part.parent) local.premultiply(writeLocalMatrix(parentLocal, part.parent, channels));
    mesh.setMatrixAt(index, result.multiplyMatrices(root, local));
}
