import * as THREE from 'three';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { LIMB_IDS as LIMB } from '../../assets/rig/rigConstants.js';
import { LEG_JOINT } from '../../assets/rig/bipedAnatomy.js';
import { RAGDOLL_BONE_COUNT, RAGDOLL_TEXTURE_ROWS } from '../../assets/rig/ragdollRig.js';
import { RagdollDynamics, ragdollBonePairs } from './ragdollDynamics.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const copyAttribute = (attr, index) => v(attr.getX(index), attr.getY(index), attr.getZ(index));
const leftArms = new Set([LIMB.LEFT_ARM, LIMB.SHIELD_ARM, LIMB.ZOMBIE_ARM_L]);
const rightArms = new Set([LIMB.RIGHT_ARM, LIMB.BOW_DRAW_ARM, LIMB.ZOMBIE_ARM_R]);

export function createRagdollTexture() {
    const width = RAGDOLL_BONE_COUNT * 4;
    const texture = new THREE.DataTexture(new Float32Array(width * RAGDOLL_TEXTURE_ROWS * 4), width, RAGDOLL_TEXTURE_ROWS,
        THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return { value: texture };
}

function pivotFrom(geometryList, matches, jointKind = 0) {
    for (const geometry of geometryList) {
        const meta = geometry.getAttribute('aLimbMeta');
        const attr = geometry.getAttribute(jointKind ? 'aLimbJoint' : 'aLimbPivot');
        for (let i = 0; attr && meta && i < attr.count; i += 1) {
            if (matches(meta.getX(i)) && (!jointKind || attr.getW(i) === jointKind)) return copyAttribute(attr, i);
        }
    }
    return null;
}

function extension(start, end, ratio) {
    return end.clone().sub(start).multiplyScalar(ratio).add(end);
}

export function deriveRagdollSkeleton(bucket) {
    const geometries = [bucket.hullMesh.geometry, bucket.darkMesh.geometry, bucket.accentMesh.geometry];
    const neck = pivotFrom(geometries, (limb) => limb === LIMB.HEAD) ?? v(0, 0.61, 0);
    const arm = (side, matches) => {
        const shoulder = pivotFrom(geometries, matches) ?? v(side * 0.21, 0.54, 0);
        const elbow = pivotFrom(geometries, matches, 1) ?? shoulder.clone().add(v(side * 0.015, -0.14, 0.015));
        return [shoulder, elbow, extension(shoulder, elbow, 0.94)];
    };
    const leg = (side, limbId) => {
        const matches = (limb) => limb === limbId;
        const hip = pivotFrom(geometries, matches) ?? v(side * 0.10, 0.28, 0);
        const knee = pivotFrom(geometries, matches, LEG_JOINT.SHIN) ?? hip.clone().add(v(0, -0.13, 0.028));
        const ankle = pivotFrom(geometries, matches, LEG_JOINT.BOOT) ?? v(knee.x, Math.min(0.045, knee.y - 0.03), knee.z - 0.014);
        return [hip, knee, ankle];
    };
    const leftLeg = leg(-1, LIMB.LEFT_LEG), rightLeg = leg(1, LIMB.RIGHT_LEG);
    return [leftLeg[0].clone().lerp(rightLeg[0], 0.5), neck, neck.clone().add(v(0, 0.115, 0.006)),
        ...arm(-1, (limb) => leftArms.has(limb)), ...arm(1, (limb) => rightArms.has(limb)), ...leftLeg, ...rightLeg];
}

export function createRagdollState(skeleton, dimensions, impact, frame = {}) {
    const rest = skeleton.map((point) => point.clone().multiply(dimensions));
    const positions = rest.map((point) => point.clone());
    const edges = ragdollBonePairs.map(([a, b]) => [a, b, rest[a].distanceTo(rest[b])]);
    const state = { rest, positions, edges, dimensions, impact: false, sleeping: false };
    state.dynamics = frame.dynamics ?? new RagdollDynamics();
    state.ownsWorld = !frame.dynamics;
    return state.dynamics.create(state, impact, {
        origin: frame.origin ?? v(0, 0, 0), yaw: frame.yaw ?? 0, missingLimbs: frame.missingLimbs,
    });
}

// Standalone callers may step an isolated rig. The renderer batches all
// active rigs into one update per frame instead.
export function stepRagdoll(state, dt, groundHeight) {
    if (state.groundSampler !== groundHeight) {
        state.groundSampler = groundHeight;
        state.sampleHeightMetres = (x, z) => groundHeight(x / M, z / M) * M;
    }
    state.dynamics.step(dt, state.sampleHeightMetres);
}

export function disposeRagdollState(state) {
    if (state.ownsWorld) state.dynamics.dispose();
    else state.dynamics.remove(state);
}

const matrix = new THREE.Matrix4();
const scale = new THREE.Matrix4();
const unscale = new THREE.Matrix4();
const rotated = new THREE.Vector3();
const offset = new THREE.Vector3();

export function writeRagdollPalette(state, texture, row) {
    const { dimensions, rest, parts } = state;
    const { x, y, z } = dimensions;
    scale.makeScale(x, y, z);
    unscale.makeScale(1 / x, 1 / y, 1 / z);
    for (const [bone, [a]] of ragdollBonePairs.entries()) {
        const part = parts[bone];
        if (!part) matrix.identity();
        else {
            rotated.copy(rest[a]).applyQuaternion(part.rotation);
            matrix.makeRotationFromQuaternion(part.rotation).setPosition(offset.subVectors(part.localStart, rotated));
            matrix.multiply(scale).premultiply(unscale);
        }
        texture.image.data.set(matrix.elements, (row * RAGDOLL_BONE_COUNT + bone) * 16);
    }
    texture.needsUpdate = true;
}
