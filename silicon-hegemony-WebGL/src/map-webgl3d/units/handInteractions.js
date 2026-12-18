import { DataTexture, DynamicDrawUsage, Euler, FloatType, InstancedMesh, Matrix4, MeshStandardMaterial,
    NearestFilter, RGBAFormat, Vector3 } from 'three';
import { MAX_BATTLEFIELD_UNITS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { REACH_ROW, solveArmReach } from '../../assets/rig/armReach.js';
import { buildWorkProp } from '../../assets/people/workProps.js';
import { pickupWorkTool, sampleWorkContact } from '../../assets/animation/workContact.js';
import { commitWorkStations } from './workStations.js';
import { commitInstancedRange, SANDTABLE_DEPTH as D, SANDTABLE_WIDTH as W } from '../webglSandtableLayout.js';

const inverse = new Matrix4(), euler = new Euler();
const left = new Vector3(), right = new Vector3();

export function createHandInteractions() {
    const data = new Float32Array(MAX_BATTLEFIELD_UNITS * REACH_ROW);
    const texture = new DataTexture(data, REACH_ROW / 4, MAX_BATTLEFIELD_UNITS, RGBAFormat, FloatType);
    texture.magFilter = texture.minFilter = NearestFilter;
    texture.needsUpdate = true;
    return { uniform: { value: texture }, data, props: new Map(), stations: new Map(), count: 0,
        readiness: new Float32Array(MAX_BATTLEFIELD_UNITS), heldUid: new Uint32Array(MAX_BATTLEFIELD_UNITS),
        heldTime: new Float64Array(MAX_BATTLEFIELD_UNITS),
        mobilityContacts: new Map(),
        basis: new Matrix4(), prop: new Matrix4(), tool: {}, handle: new Vector3() };
}

export function ensureHandPropModel(layer, bucket, type) {
    const key = type + '-' + bucket.eraIndex;
    const props = layer._hands.props;
    if (!props.has(key)) {
        const model = buildWorkProp(type, bucket.eraIndex);
        const mesh = new InstancedMesh(model, new MeshStandardMaterial({ vertexColors: true, roughness: 0.81 }),
            Math.min(MAX_BATTLEFIELD_UNITS, bucket.cfg.maxCount));
        mesh.name = 'work-' + key;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        layer.group.add(mesh);
        props.set(key, { mesh, count: 0, grips: model.userData.workGrips,
            ids: new Int32Array(mesh.count), uids: new Uint32Array(mesh.count) });
    }
    return props.get(key);
}

export function reachHands(system, bucket, slot, leftPoint, rightPoint) {
    if (!bucket.hands || system.count >= MAX_BATTLEFIELD_UNITS) return false;
    const mask = bucket.rigControlsAttr.getX(slot) & 3;
    if (mask === 3) return false;
    const index = system.count * REACH_ROW;
    system.data.fill(0, index + 8, index + REACH_ROW);
    inverse.fromArray(bucket.hullMesh.instanceMatrix.array, slot * 16).invert();
    const a = solveArmReach(bucket.hands.anchors[0], leftPoint.applyMatrix4(inverse), system.data, index);
    const b = solveArmReach(bucket.hands.anchors[1], rightPoint.applyMatrix4(inverse), system.data, index + 4);
    if (!Number.isFinite(a + b)) return false;
    const footPlant = bucket.rigControlsAttr.getY(slot) < -0.5;
    bucket.rigControlsAttr.setY(slot, (footPlant ? -1 : 1) * (system.count + 2));
    system.count++;
    return true;
}

export function armReachForSlot(bucket, slot) {
    if (!bucket.reachData) return null;
    const row = Math.abs(bucket.rigControlsAttr.getY(slot)) - 2;
    return row < 0 ? null : bucket.reachData.subarray(row * REACH_ROW, (row + 1) * REACH_ROW);
}

export function prepareWorkContact({ basis, prop, tool }, type, amount, x, y, z, yaw, surface, setup) {
    sampleWorkContact(type, amount, tool);
    if (setup) pickupWorkTool(type, setup.raised, tool);
    basis.makeRotationY(yaw).scale(left.setScalar(M)).setPosition(x, y, z);
    prop.makeRotationFromEuler(euler.set(tool.rx, tool.ry, tool.rz, 'YXZ')).setPosition(tool.x, tool.y, tool.z).premultiply(basis);
    if (tool.soil && surface) {
        const e = prop.elements;
        const ground = surface(e[12] / W + 0.5, e[14] / D + 0.5);
        if (Number.isFinite(ground)) {
            const drop = (ground - y) * Math.max(1 - (setup?.raised ?? 1), Math.min(1, amount * 1.2));
            e[13] += drop;
            return Math.max(-0.163 * M, Math.min(0.064 * M, drop * 0.86));
        }
    }
    return 0;
}

export function placeWorkProp(layer, bucket, slot, type, id, uid, setup) {
    if (!bucket.hands) return;
    const { basis, prop, tool } = layer._hands;
    const model = ensureHandPropModel(layer, bucket, type);
    if (model.count >= model.mesh.instanceMatrix.count) return;
    const { grips } = model;
    const injury = bucket.rigControlsAttr.getX(slot) & 3;
    if ((injury & 2) || (grips.left && injury)) return;
    if (grips.left) left.fromArray(grips.left).applyMatrix4(prop);
    else left.set(tool.leftX, tool.leftY, tool.leftZ).applyMatrix4(basis);
    right.fromArray(grips.right).applyMatrix4(prop);
    if (setup?.grip > 0 && setup.grip < 1) {
        left.lerp(setup.left, 1 - setup.grip);
        right.lerp(setup.right, 1 - setup.grip);
    }
    if (setup?.grip !== 0 && !reachHands(layer._hands, bucket, slot, left, right)) return;
    model.ids[model.count] = id;
    model.uids[model.count] = uid;
    model.mesh.setMatrixAt(model.count++, prop);
    return true;
}

// Reserve a tool batch and solve the hand row. The caller writes the mesh
// at the final wrist transform, even when a hand cannot reach the surface.
export function placeGrippedWorkProp(layer, bucket, slot, type, id, uid, leftPoint, rightPoint) {
    if (!bucket.hands || (bucket.rigControlsAttr.getX(slot) & 2)) return null;
    const model = ensureHandPropModel(layer, bucket, type);
    if (model.count >= model.mesh.instanceMatrix.count || !reachHands(layer._hands, bucket, slot, leftPoint, rightPoint)) return null;
    model.ids[model.count] = id;
    model.uids[model.count] = uid;
    return model;
}

export function commitHandInteractions(system) {
    commitWorkStations(system.stations);
    if (system.count) system.uniform.value.needsUpdate = true;
    for (const model of system.props.values()) {
        commitInstancedRange(model.mesh, model.count);
        model.count = 0;
    }
    system.count = 0;
}

export function disposeHandInteractions(system) {
    for (const { mesh } of [...system.props.values(), ...system.stations.values()]) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose();
    }
    system.props.clear();
    system.mobilityContacts.clear();
    system.stations.clear();
    system.uniform.value.dispose();
}
