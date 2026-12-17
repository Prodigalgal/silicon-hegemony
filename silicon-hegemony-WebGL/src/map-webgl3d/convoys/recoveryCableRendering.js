import * as THREE from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { commitInstancedRange, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';

const end = new THREE.Vector3();
const start = new THREE.Vector3();
const direction = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
const transform = new THREE.Object3D();

export function createRecoveryCableMesh() {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5),
        new THREE.MeshStandardMaterial({ color: 0x63554a, metalness: 0.43, roughness: 0.59 }), 24);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
}

export function tryWriteRecoveryCable(layer, sim, convoy, alpha, x, y, z, yaw, sampleGround) {
    const unit = convoy.recoveryTarget;
    if (convoy.purpose !== 'repair_recovery' || convoy.status !== 'enroute' || !sim.alive?.[unit]
        || sim.unitUid[unit] !== convoy.recoveryUid || layer._towCables >= layer.recoveryCableMesh.instanceMatrix.count) return;
    const px = sim.prevX[unit] + (sim.x[unit] - sim.prevX[unit]) * alpha;
    const py = sim.prevY[unit] + (sim.y[unit] - sim.prevY[unit]) * alpha;
    const hullYaw = sim.yaw[unit];
    const hinge = metresToWorld(1.9), hitch = metresToWorld(2.43);
    start.set(x - Math.sin(yaw) * hitch, y + metresToWorld(0.72), z - Math.cos(yaw) * hitch);
    end.set(planeXToWorldX(px) + Math.sin(hullYaw) * hinge, (sampleGround?.(px, py) ?? y) + metresToWorld(0.67),
        planeYToWorldZ(py) + Math.cos(hullYaw) * hinge);
    direction.subVectors(end, start);
    const length = direction.length();
    if (length <= metresToWorld(0.3)) return;
    transform.position.copy(start).lerp(end, 0.5);
    transform.quaternion.setFromUnitVectors(up, direction.multiplyScalar(1 / length));
    transform.scale.set(metresToWorld(0.045), length, metresToWorld(0.045));
    transform.updateMatrix();
    layer.recoveryCableMesh.setMatrixAt(layer._towCables++, transform.matrix);
}

export function commitRecoveryCables(layer) {
    commitInstancedRange(layer.recoveryCableMesh, layer._towCables);
    layer._towCables = 0;
}
