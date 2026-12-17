import { BackSide, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { evaluateVoxelLimbTransform } from '../../assets/rigAssetCatalog.js';
import { armReachForSlot } from './handInteractions.js';
import { mountRow } from '../../assets/rig/mountedRig.js';
import { ridesOpenDeck } from './chariotCrew.js';

const world = new Matrix4(), inverse = new Matrix4(), local = new Ray();
const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3(), center = new Vector3();
const point = [0, 0, 0], pivot = [0, 0, 0], meta = [0, 0, 0, 0], joint = [0, 0, 0, 0];

const slice = (attr, slot) => attr?.array.subarray(slot * 4, slot * 4 + 4);
export function voxelPoseForSlot(bucket, slot, limbJoint = joint) {
    return {
        anim: slice(bucket.animStateAttr, slot), rig: slice(bucket.rigStateAttr, slot),
        controls: slice(bucket.rigControlsAttr, slot), leftFoot: slice(bucket.leftFootAttr, slot),
        rightFoot: slice(bucket.rightFootAttr, slot), armReach: armReachForSlot(bucket, slot),
        instanceScales: [bucket.widthScale, bucket.heightScale, bucket.lengthScale], joint: limbJoint, mount: mountRow(bucket, slot),
    };
}

function read(arr, attr, i) {
    arr[0] = attr.getX(i);
    arr[1] = attr.getY(i);
    arr[2] = attr.getZ(i);
    if (arr.length === 4) arr[3] = attr.getW(i);
    return arr;
}

// GPU animation does not modify BufferGeometry. Evaluate only the candidate triangles on a click.
function intersect(mesh, slot, bucket, time, raycaster, nearest) {
    const { geometry, material } = mesh;
    if (!mesh.visible || !material.visible || !raycaster.layers.test(mesh.layers)) return nearest;
    mesh.getMatrixAt(slot, world);
    world.premultiply(mesh.matrixWorld);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const sphere = geometry.boundingSphere;
    center.setFromMatrixPosition(world);
    const radius = (sphere.center.length() + sphere.radius) * world.getMaxScaleOnAxis() * (bucket ? 1.75 : 1);
    if (raycaster.ray.distanceSqToPoint(center) > radius * radius) return nearest;
    local.copy(raycaster.ray).applyMatrix4(inverse.copy(world).invert());
    const { position, aLimbMeta, aLimbPivot, aLimbJoint } = geometry.attributes;
    const state = bucket && aLimbMeta && aLimbPivot ? voxelPoseForSlot(bucket, slot) : null;
    const { start, count } = geometry.drawRange;
    const end = Math.min(geometry.index?.count ?? position.count, start + count);
    const vertex = (k, out) => {
        const i = geometry.index ? geometry.index.getX(k) : k;
        if (!state || (aLimbMeta.getX(i) === 0 && aLimbMeta.getW(i) === 0 && !state.mount)) return out.fromBufferAttribute(position, i);
        if (aLimbJoint) read(joint, aLimbJoint, i);
        else joint.fill(0);
        return out.fromArray(evaluateVoxelLimbTransform(read(point, position, i), read(pivot, aLimbPivot, i),
            read(meta, aLimbMeta, i), state.anim, time, state));
    };
    for (let i = start; i + 2 < end; i += 3) {
        vertex(i, a);
        vertex(i + 1, b);
        vertex(i + 2, c);
        const found = material.side === BackSide ? local.intersectTriangle(c, b, a, true, hit)
            : local.intersectTriangle(a, b, c, material.side !== DoubleSide, hit);
        if (!found) continue;
        const distance = hit.applyMatrix4(world).distanceTo(raycaster.ray.origin);
        if (distance >= raycaster.near && distance <= raycaster.far && distance < nearest) nearest = distance;
    }
    return nearest;
}

export function pickPosedUnit(layer, raycaster, sim) {
    if (!layer.group.visible || !sim) return null;
    let nearest = Infinity, picked = null;
    const time = layer._limbTimeUniform?.value ?? 0;
    const check = (mesh, count, ids, uids, bucket) => {
        if (!count || !mesh.visible) return;
        mesh.updateWorldMatrix(true, false);
        for (let slot = 0; slot < count; slot++) {
            const unitIdx = ids[slot], unitUid = uids[slot];
            if (!sim.alive[unitIdx] || (sim.unitUid?.[unitIdx] ?? 0) !== unitUid) continue;
            let carrier;
            if (sim.embarkedFerryId?.[unitIdx] >= 0) {
                const member = sim.equipmentCrewByUnit?.get(unitIdx);
                const crew = sim.equipmentCrews?.get(member?.equipment);
                if ((member?.phase !== 'seated' && member?.phase !== 'dismounting') || crew?.cabinId !== sim.embarkedFerryId[unitIdx]
                    || !(crew.cartScale ? crew.members[0] === member && member.uid === unitUid : ridesOpenDeck(sim, crew, member))) continue;
                if (!crew.cartScale) carrier = member.equipment;
            }
            const distance = intersect(mesh, slot, bucket, time, raycaster, nearest);
            if (distance < nearest) {
                nearest = distance;
                picked = carrier == null ? { unitIdx, unitUid } : { unitIdx: carrier, unitUid: sim.unitUid[carrier] };
            }
        }
    };
    for (const bucket of layer._allBuckets) {
        if (!bucket.liveCount) continue;
        for (const mesh of [bucket.hullMesh, bucket.accentMesh, bucket.darkMesh]) {
            check(mesh, bucket.liveCount, bucket.unitIndices, bucket.unitUids, bucket);
        }
    }
    for (const model of layer._hands.props.values()) check(model.mesh, model.mesh.count, model.ids, model.uids, null);
    return picked;
}
