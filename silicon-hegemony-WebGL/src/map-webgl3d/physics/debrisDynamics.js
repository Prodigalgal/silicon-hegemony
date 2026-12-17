import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, worldToPlane } from '../webglSandtableLayout.js';
import { RigidCargoWorld } from './rigidCargoWorld.js';

// Small debris collides with the ground. Piles of fragments are an effect,
// and their mutual contacts would consume the budget for cargo and wrecks.
export class DebrisDynamics {
    constructor(capacity) {
        this.slots = new Array(capacity).fill(null);
        this.cursor = 0;
        this.world = null;
        this.surface = null;
    }

    add({ x, y, z, vx, vy, vz, spin, scale, life, color }) {
        this.world ??= new RigidCargoWorld({ terrainGroups: 0x00010002 });
        const i = this.cursor;
        this.cursor = (i + 1) % this.slots.length;
        const old = this.slots[i];
        if (old) this.world.removeBox(old.body);
        const radius = scale * 0.030 * M;
        const body = this.world.addBox({
            position: { x: x * M, y: y * M, z: z * M },
            velocity: { x: vx * M, y: vy * M, z: vz * M },
            yaw: spin, twist: { x: 5.5, y: 2.4, z: spin * 1.6 },
            halfWidth: radius, halfHeight: radius * 0.75, halfDepth: radius * 0.94,
            mass: Math.max(0.04, 13 * radius ** 3), restitution: 0.30, friction: 0.62,
            collisionGroups: 0x00020001,
        });
        this.slots[i] = { body, scale, life, color, age: 0 };
    }

    step(dt, surface, mesh, dummy, tint) {
        if (!this.world) return 0;
        if (this.surface !== surface || !this.sampleHeight) {
            this.surface = surface;
            this.sampleHeight = (x, z) => {
                const y = surface?.(...worldToPlane(x / M, z / M));
                return (Number.isFinite(y) ? y : LAND_SEAM_BASE_Y) * M;
            };
        }
        this.world.step(dt, this.sampleHeight);
        let count = 0;
        for (let i = 0; i < this.slots.length; i++) {
            const item = this.slots[i];
            if (!item) continue;
            item.age += dt;
            if (item.age >= item.life) {
                this.world.removeBox(item.body);
                this.slots[i] = null;
                continue;
            }
            const at = item.body.translation();
            const q = item.body.rotation();
            const shrink = Math.min(1, (1 - item.age / item.life) / 0.28);
            dummy.position.set(at.x / M, at.y / M, at.z / M);
            dummy.quaternion.set(q.x, q.y, q.z, q.w);
            dummy.scale.setScalar(item.scale * shrink);
            dummy.updateMatrix();
            mesh.setMatrixAt(count, dummy.matrix);
            mesh.setColorAt(count++, tint.setHex(item.color));
        }
        commitInstancedRange(mesh, count, true);
        if (!count) this.clear();
        return count;
    }

    clear() {
        this.world?.dispose();
        this.world = null;
        this.slots.fill(null);
    }
}
