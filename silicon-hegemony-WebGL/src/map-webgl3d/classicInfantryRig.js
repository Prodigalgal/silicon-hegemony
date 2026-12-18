import { Euler, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { CLASSIC_INFANTRY_BINDINGS, createClassicInfantryTravelGeometry } from './models/detailedFormationModels.js';
import { commitInstancedRange } from './webglSandtableLayout.js';

const countBySlot = { secondary: 1, accent: 1, head: 3, pack: 3, leg: 6 };
const slots = Object.keys(countBySlot);
const scale = new Vector3(1, 1, 1), hiddenScale = new Vector3();
const local = new Matrix4(), world = new Matrix4(), hidden = new Matrix4();
const position = new Vector3(), angles = new Euler(0, 0, 0, 'YXZ'), rotation = new Quaternion();

export function createClassicInfantryRig(group, bucket, capacity) {
    const parts = {};
    const geometries = createClassicInfantryTravelGeometry();
    for (const slot of slots) {
        const reference = slot === 'secondary' || slot === 'leg' ? bucket.secondary : bucket.accent;
        const mesh = new InstancedMesh(geometries[slot], reference.material.clone(), capacity * countBySlot[slot]);
        mesh.name = 'classic-infantry-travel-' + slot;
        mesh.count = 0;
        mesh.renderOrder = reference.renderOrder;
        mesh.frustumCulled = false;
        // Only the unchanged model envelope participates in picking.
        mesh.raycast = () => {};
        group.add(mesh);
        parts[slot] = mesh;
    }
    return { parts, count: 0, committed: 0 };
}

export function finishClassicInfantryRig(rig) {
    if (!rig || (!rig.count && !rig.committed)) return;
    for (const slot of slots) commitInstancedRange(rig.parts[slot], rig.count * countBySlot[slot], false);
    rig.committed = rig.count;
}

export function disposeClassicInfantryRig(rig) {
    if (!rig) return;
    for (const part of Object.values(rig.parts)) {
        part.removeFromParent();
        part.geometry.dispose();
        part.material.dispose();
        part.dispose();
    }
}

function partAt(mesh, index, root, channels, id, x, y, z, head = false) {
    const i = id * 6;
    angles.set(channels[i], channels[i + 1], channels[i + 2]);
    rotation.setFromEuler(angles);
    position.set(x + channels[i + 3], y + channels[i + 4], z + channels[i + 5]);
    if (head) {
        // Keep the existing toy mesh's upper silhouette. Its head is a small
        // flattened sphere centered just above the visual pivot.
        const qx = rotation.x, qz = rotation.z;
        const rise = Math.max(0, 1 - 2 * (qx * qx + qz * qz));
        const radius = .068 * Math.sqrt(1 - .19 * rise * rise);
        position.y = Math.min(position.y, .4312 - .02 * rise - radius);
    }
    local.compose(position, rotation, scale);
    mesh.setMatrixAt(index, world.multiplyMatrices(root, local));
}

export function writeClassicInfantryRig(bucket, index, root, sample) {
    const rig = bucket.classicInfantryRig;
    const n = rig.count++;
    const { parts } = rig;
    hidden.copy(root).scale(hiddenScale);
    bucket.secondary.setMatrixAt(index, hidden);
    bucket.accent.setMatrixAt(index, hidden);
    parts.secondary.setMatrixAt(n, root);
    parts.accent.setMatrixAt(n, root);
    for (let i = 0; i < CLASSIC_INFANTRY_BINDINGS.length; i++) {
        const { x, z } = CLASSIC_INFANTRY_BINDINGS[i];
        partAt(parts.head, n * 3 + i, root, sample.body, i, x, .35, z, true);
        partAt(parts.pack, n * 3 + i, root, sample.body, i + 3, x, .27, z - .06);
        partAt(parts.leg, n * 6 + i * 2, root, sample.body, i * 2 + 6, x - .035, .16, z);
        partAt(parts.leg, n * 6 + i * 2 + 1, root, sample.body, i * 2 + 7, x + .035, .16, z);
    }
}
