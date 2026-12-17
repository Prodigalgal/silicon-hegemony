import { GRAVITY_METRES, RAPIER } from '@silicon-hegemony/core/physics/rapier';
import { RapierTerrain } from '@silicon-hegemony/core/physics/terrain';

const FIXED_STEP = 1 / 120;
const MAX_STEPS = 8;

// Local rendering world. Cargo inventory remains in the Core session.
export class RigidCargoWorld {
    constructor({ terrainGroups } = {}) {
        this.world = new RAPIER.World({ x: 0, y: -GRAVITY_METRES, z: 0 });
        this.world.timestep = FIXED_STEP;
        this.bodies = new Set();
        this.terrain = new RapierTerrain(this.world, { collisionGroups: terrainGroups });
        this.timeBank = 0;
    }

    addBox({ position, velocity, yaw = 0, twist, halfWidth, halfHeight, halfDepth = halfWidth, mass,
        friction = 0.52, restitution = 0.16, collisionGroups }) {
        const desc = RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(position.x, position.y, position.z)
            .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
            .setLinvel(velocity.x, velocity.y, velocity.z)
            .setAngvel(twist).setLinearDamping(0.12).setAngularDamping(0.22).setCcdEnabled(true);
        const body = this.world.createRigidBody(desc);
        const collider = RAPIER.ColliderDesc.cuboid(halfWidth, halfHeight, halfDepth)
            .setMass(mass).setFriction(friction).setRestitution(restitution);
        if (collisionGroups != null) collider.setCollisionGroups(collisionGroups);
        this.world.createCollider(collider, body);
        this.bodies.add(body);
        return body;
    }

    removeBox(body) {
        if (!this.bodies.delete(body)) return;
        this.world.removeRigidBody(body);
        if (!this.bodies.size) {
            this.terrain.clear();
            this.timeBank = 0;
        }
    }

    step(seconds, sampleHeight) {
        if (!this.bodies.size || !(seconds > 0)) return;
        this.timeBank += Math.min(seconds, FIXED_STEP * MAX_STEPS);
        if (this.timeBank < FIXED_STEP) return;
        this.terrain.update(this.bodies, sampleHeight);
        while (this.timeBank + 1e-10 >= FIXED_STEP) {
            this.world.step();
            this.timeBank -= FIXED_STEP;
        }
    }

    dispose() {
        this.terrain.clear();
        this.bodies.clear();
        this.world.free();
    }
}
