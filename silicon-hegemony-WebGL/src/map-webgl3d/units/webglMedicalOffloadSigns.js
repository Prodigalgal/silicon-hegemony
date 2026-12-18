import { BoxGeometry, Color, DynamicDrawUsage, InstancedMesh, MeshStandardMaterial, Object3D } from 'three';
import { commitInstancedRange, planeToWorld } from '../webglSandtableLayout.js';

const LIMIT = 16;
const EGRESS = new Set(['seek_exit', 'hold_exit', 'unloading']);

export function syncMedicalOffloadSigns(runtime, sim, viewerId) {
    const candidates = [];
    for (const car of sim?.convoys ?? []) {
        if (car.purpose === 'medical_evacuation' && car.medicalOffload && EGRESS.has(car.medicalStage)
            && (!viewerId || viewerId === car.factionId)) candidates.push(car);
        if (candidates.length >= LIMIT) break;
    }
    if (!candidates.length) {
        if (runtime._medicalOffloadSigns?.mesh.visible) commitInstancedRange(runtime._medicalOffloadSigns.mesh, 0, false);
        return 0;
    }
    if (!runtime._medicalOffloadSigns) {
        const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ roughness: .8 }), LIMIT * 2);
        mesh.name = 'civilian-medical-offload-signs';
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        runtime.scene.add(mesh);
        runtime._medicalOffloadSigns = { mesh, pose: new Object3D(), color: new Color() };
    }
    const { mesh, pose, color } = runtime._medicalOffloadSigns;
    candidates.forEach((car, i) => {
        const h = runtime.sampleSurfaceElev?.(car.x, car.y);
        const [x, , z] = planeToWorld(car.x, car.y, Number.isFinite(h) ? h : .65);
        // Steady badge: interrupted transport is readable with effects and
        // motion off. The real tailgate/ramp and people supply all action.
        pose.position.set(x, (Number.isFinite(h) ? h : .65) + .38, z);
        pose.rotation.set(0, car.yaw || 0, Math.PI / 4);
        pose.scale.set(.135, .135, .054);
        pose.updateMatrix();
        mesh.setMatrixAt(i * 2, pose.matrix);
        mesh.setColorAt(i * 2, color.setHex(0xaf7339));
        pose.scale.set(.047, .047, .060);
        pose.updateMatrix();
        mesh.setMatrixAt(i * 2 + 1, pose.matrix);
        mesh.setColorAt(i * 2 + 1, color.setHex(0xffe2a1));
    });
    commitInstancedRange(mesh, candidates.length * 2, true);
    return candidates.length;
}

export function disposeMedicalOffloadSigns(runtime) {
    const mesh = runtime._medicalOffloadSigns?.mesh;
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
    runtime._medicalOffloadSigns = null;
}

