import { Quaternion, Vector3 } from 'three';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { GRAVITY_METRES, RAPIER } from '@silicon-hegemony/core/physics/rapier';
import { RapierTerrain } from '@silicon-hegemony/core/physics/terrain';
import { LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';

export const RAGDOLL_STEP = 1 / 120;
const yAxis = new Vector3(0, 1, 0);
const xAxis = { x: 1, y: 0, z: 0 };
const r = new Quaternion();
const worldRotation = new Quaternion();
const temp = new Vector3();

const parts = [
    { nodes: [0, 1], mass: 37, radius: 0.17 },
    { nodes: [1, 2], mass: 5, radius: 0.105 },
    { nodes: [3, 4], mass: 2.3, radius: 0.060, mask: LIMB_INJURY.LEFT_ARM },
    { nodes: [4, 5], mass: 1.3, radius: 0.049, mask: LIMB_INJURY.LEFT_ARM },
    { nodes: [6, 7], mass: 2.3, radius: 0.060, mask: LIMB_INJURY.RIGHT_ARM },
    { nodes: [7, 8], mass: 1.3, radius: 0.049, mask: LIMB_INJURY.RIGHT_ARM },
    { nodes: [9, 10], mass: 8, radius: 0.082, mask: LIMB_INJURY.LEFT_LEG },
    { nodes: [10, 11], mass: 4, radius: 0.064, mask: LIMB_INJURY.LEFT_LEG },
    { nodes: [12, 13], mass: 8, radius: 0.082, mask: LIMB_INJURY.RIGHT_LEG },
    { nodes: [13, 14], mass: 4, radius: 0.064, mask: LIMB_INJURY.RIGHT_LEG },
];
export const ragdollBonePairs = parts.map(({ nodes }) => nodes);

// Necks, shoulders and hips rotate freely inside their collision volumes.
// Elbows and knees use hinges with separate flexion and extension limits.
const jointLayout = [
    { parent: 0, child: 1, point: 1 },
    { parent: 0, child: 2, point: 3 },
    { parent: 2, child: 3, point: 4, limits: [-2.35, 0.13] },
    { parent: 0, child: 4, point: 6 },
    { parent: 4, child: 5, point: 7, limits: [-2.35, 0.13] },
    { parent: 0, child: 6, point: 9 },
    { parent: 6, child: 7, point: 10, limits: [-0.10, 2.30] },
    { parent: 0, child: 8, point: 12 },
    { parent: 8, child: 9, point: 13, limits: [-0.10, 2.30] },
];

export class RagdollDynamics {
    constructor() {
        this.world = new RAPIER.World({ x: 0, y: -GRAVITY_METRES, z: 0 });
        this.world.timestep = RAGDOLL_STEP;
        this.world.integrationParameters.numSolverIterations = 8;
        this.world.integrationParameters.maxCcdSubsteps = 2;
        this.terrain = new RapierTerrain(this.world, { tileMetres: 8, cellCount: 8, padding: 2 });
        this.bodies = new Set();
        this.states = new Set();
        this.accumulator = 0;
    }

    create(state, impact, { origin, yaw, missingLimbs = 0 }) {
        const { world } = this;
        const spin = new Quaternion().setFromAxisAngle(yAxis, yaw);
        const frame = { origin: origin.clone().multiplyScalar(M), spin, inverseSpin: spin.clone().invert() };
        state.frame = frame;
        const rest = state.rest.map((position) => position.clone().multiplyScalar(M));
        const lift = impact.lift ?? 0;
        state.parts = parts.map(({ nodes: [a, b], mass, radius, mask }, index) => {
            if (mask & missingLimbs) return null;
            const centre = rest[a].clone().lerp(rest[b], 0.5);
            const position = centre.clone().applyQuaternion(spin).add(frame.origin);
            position.y += lift;
            const length = rest[a].distanceTo(rest[b]);
            const height = Math.min(1.2, Math.max(0, centre.y / Math.max(0.64, rest[2].y)));
            const momentum = new Vector3(
                (impact.x ?? 0) * M * (0.52 + 0.67 * height),
                (impact.up ?? 0) * M * (0.73 + 0.30 * height),
                (impact.z ?? 0) * M * (0.52 + 0.67 * height),
            ).applyQuaternion(spin);
            const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(position.x, position.y, position.z)
                .setRotation(spin)
                .setLinvel(momentum.x, momentum.y, momentum.z)
                .setLinearDamping(0.36)
                .setAngularDamping(1.25)
                .setCcdEnabled(true));
            this.bodies.add(body);
            const direction = temp.subVectors(rest[b], rest[a]);
            r.setFromUnitVectors(yAxis, direction.normalize());
            const colliderRadius = Math.min(radius, length * 0.43);
            const shape = index === 0
                ? RAPIER.ColliderDesc.roundCuboid(
                    Math.max(0.16, rest[3].distanceTo(rest[6]) * 0.39) - 0.035,
                    Math.max(0.15, length * 0.50) - 0.035, 0.11, 0.035)
                : RAPIER.ColliderDesc.capsule(Math.max(0.008, length * 0.52 - colliderRadius), colliderRadius);
            const collider = world.createCollider(shape.setRotation(r).setMass(mass)
                .setFriction(0.66).setRestitution(0.08), body);
            return {
                body, collider, centre, start: rest[a].clone().sub(centre), end: rest[b].clone().sub(centre),
                rotation: new Quaternion(), localStart: new Vector3(),
            };
        });
        for (const { parent, child, point, limits } of jointLayout) {
            const first = state.parts[parent], second = state.parts[child];
            if (!first || !second) continue;
            const a = rest[point].clone().sub(first.centre);
            const b = rest[point].clone().sub(second.centre);
            const descriptor = limits ? RAPIER.JointData.revolute(a, b, xAxis) : RAPIER.JointData.spherical(a, b);
            const joint = world.createImpulseJoint(descriptor, first.body, second.body, true);
            joint.setContactsEnabled(false);
            if (limits) joint.setLimits(...limits);
        }
        this.states.add(state);
        this.sample(state);
        return state;
    }

    sample(state) {
        const { frame, positions } = state;
        for (const [i, part] of state.parts.entries()) {
            if (!part) continue;
            const [a, b] = ragdollBonePairs[i];
            const q = part.body.rotation();
            worldRotation.set(q.x, q.y, q.z, q.w);
            part.rotation.multiplyQuaternions(frame.inverseSpin, worldRotation);
            const centre = part.body.translation();
            part.localStart.copy(part.start).applyQuaternion(worldRotation).add(centre)
                .sub(frame.origin).applyQuaternion(frame.inverseSpin).multiplyScalar(1 / M);
            positions[a].copy(part.localStart);
            positions[b].copy(part.end).applyQuaternion(worldRotation).add(centre)
                .sub(frame.origin).applyQuaternion(frame.inverseSpin).multiplyScalar(1 / M);
        }
        if (!state.impact) {
            const onGround = (other) => { if (other.parent() === null) state.impact = true; };
            this.world.contactPairsWith(state.parts[0].collider, onGround);
            this.world.contactPairsWith(state.parts[1].collider, onGround);
        }
        state.sleeping = state.parts.every((part) => !part || part.body.isSleeping());
    }

    step(dt, groundHeight) {
        if (!(dt > 0) || !this.bodies.size) return;
        this.terrain.update(this.bodies, groundHeight);
        this.accumulator += Math.min(dt, 0.066);
        while (this.accumulator >= RAGDOLL_STEP - 1e-10) {
            this.world.step();
            this.accumulator -= RAGDOLL_STEP;
        }
        for (const state of this.states) this.sample(state);
    }

    remove(state) {
        if (!this.states.delete(state)) return;
        for (const part of state.parts ?? []) {
            if (!part) continue;
            this.bodies.delete(part.body);
            this.world.removeRigidBody(part.body);
        }
        if (this.bodies.size === 0) {
            this.accumulator = 0;
            this.terrain.clear();
        }
    }

    dispose() {
        this.terrain.clear();
        this.world.free();
        this.bodies.clear();
        this.states.clear();
    }
}
