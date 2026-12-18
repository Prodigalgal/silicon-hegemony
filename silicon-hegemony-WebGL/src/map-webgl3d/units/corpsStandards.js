import { BoxGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial, PlaneGeometry, Vector3 } from 'three';
import { MAX_BATTLEFIELD_UNITS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const CLOTH_WIDTH = 0.48;
const CLOTH_HEIGHT = 0.32;
const POLE_HEIGHT = 1.33;

export function createCorpsStandards(group) {
    const poleGeometry = new BoxGeometry(0.036, POLE_HEIGHT, 0.036).translate(0, POLE_HEIGHT / 2, 0);
    const clothGeometry = new PlaneGeometry(CLOTH_WIDTH, CLOTH_HEIGHT, 6, 2)
        .translate(-CLOTH_WIDTH / 2, POLE_HEIGHT - CLOTH_HEIGHT / 2, 0);
    const pole = new InstancedMesh(poleGeometry, new MeshLambertMaterial({ color: 0x685141 }), MAX_BATTLEFIELD_UNITS);
    const cloth = new InstancedMesh(clothGeometry, new MeshLambertMaterial({ side: DoubleSide }), MAX_BATTLEFIELD_UNITS);
    pole.name = 'corps-standard-poles';
    cloth.name = 'corps-standard-cloth';
    cloth.setColorAt(0, new Color(1, 1, 1));
    for (const mesh of [pole, cloth]) {
        mesh.count = 0;
        mesh.visible = false;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        group.add(mesh);
    }
    cloth.instanceColor.setUsage(DynamicDrawUsage);
    clothGeometry.attributes.position.setUsage(DynamicDrawUsage);
    return {
        pole, cloth, count: 0, root: new Matrix4(), transform: new Matrix4(),
        origin: new Vector3(), scale: new Vector3().setScalar(metresToWorld(1)), color: new Color(),
    };
}

export function placeCorpsStandard(standards, bucket, body, offset, equipment, r, g, b) {
    const { pole, cloth, root, transform, scale, origin, color } = standards;
    if (standards.count >= pole.instanceMatrix.count) return;
    root.fromArray(body, offset);
    transform.extractRotation(root).scale(scale).setPosition(origin.setFromMatrixPosition(root));
    if (equipment) {
        const hull = bucket.hullMesh.geometry;
        if (!hull.boundingBox) hull.computeBoundingBox();
        const { min, max } = hull.boundingBox;
        origin.set((min.x + max.x) * 0.5, max.y * 0.84, min.z * 0.72).applyMatrix4(root);
    } else {
        origin.set(-0.18, 1.03, -0.26).applyMatrix4(transform);
    }
    transform.setPosition(origin);
    const index = standards.count++;
    pole.setMatrixAt(index, transform);
    cloth.setMatrixAt(index, transform);
    cloth.setColorAt(index, color.setRGB(r, g, b));
}

export function commitCorpsStandards(standards, elapsedSec) {
    const { pole, cloth, count } = standards;
    if (count) {
        const vertices = cloth.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
            const u = -vertices.getX(i) / CLOTH_WIDTH;
            vertices.setZ(i, u * (0.065 * Math.sin(elapsedSec * 6 - u * 6) + 0.025 * Math.sin(elapsedSec * 10 - u * 9)));
        }
        vertices.needsUpdate = true;
        cloth.geometry.computeVertexNormals();
    }
    commitInstancedRange(pole, count, false);
    commitInstancedRange(cloth, count, true);
}

export function disposeCorpsStandards({ pole, cloth }) {
    for (const mesh of [pole, cloth]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose();
    }
}
