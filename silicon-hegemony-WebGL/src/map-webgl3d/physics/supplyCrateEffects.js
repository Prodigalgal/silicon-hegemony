import { InstancedMesh, DynamicDrawUsage, MeshStandardMaterial, Object3D, Color } from 'three';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { buildCargoCrate, HELD_CRATE_EDGE } from '../../assets/people/cargoCrate.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, worldToPlane } from '../webglSandtableLayout.js';
import { RigidCargoWorld } from './rigidCargoWorld.js';

const MAX_CRATES = 48;
const BOX_WIDTH = CARGO_EDGE_METRES / 2;
const BOX_HEIGHT = CARGO_HEIGHT_METRES / 2;
const CRATE_SCALE = CARGO_EDGE_METRES / (HELD_CRATE_EDGE * M);
const LIFETIME_SEC = 5;

// Stock and deliveries stay in Core. Only loose scenery uses this world.
export class SupplyCrateEffects {
    constructor() {
        this.crates = [];
        this.physics = null;
        this.sampleSurface = null;
        this.sampleHeight = (x, z) => {
            const sampled = this.sampleSurface?.(...worldToPlane(x / M, z / M));
            return (Number.isFinite(sampled) ? sampled : LAND_SEAM_BASE_Y) * M;
        };
        const geometry = buildCargoCrate();
        this.mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.84 }), MAX_CRATES);
        this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.castShadow = true;
        this.mesh.count = 0;
        this.mesh.visible = false;
        this.dummy = new Object3D();
        this.tint = new Color();
    }

    get backend() {
        return 'rapier';
    }

    spawn(from, to, { kind, yaw, releaseMetres }) {
        if (![...from, ...to, yaw, releaseMetres].every(Number.isFinite)) return;
        if (this.crates.length === MAX_CRATES) this.remove(0);
        const position = { x: from[0] * M, y: from[1] * M + releaseMetres, z: from[2] * M };
        const dx = (to[0] - from[0]) * M;
        const dz = (to[2] - from[2]) * M;
        const distance = Math.hypot(dx, dz);
        // A dropped load starts with a short shove from the tail of the bed.
        // Some older events target the warehouse centre, possibly far away.
        const directionScale = Math.min(3.0, distance * 0.8) / Math.max(distance, 1e-6);
        const velocity = { x: dx * directionScale, y: 0.48, z: dz * directionScale };
        this.physics ??= new RigidCargoWorld();
        const body = this.physics.addBox({
            position, velocity, yaw, twist: { x: 1.0 + velocity.z * 0.6, y: 0.35, z: -velocity.x * 0.5 },
            halfWidth: BOX_WIDTH, halfHeight: BOX_HEIGHT, mass: kind === 'grain' ? 18 : 27,
        });
        this.crates.push({ body, kind, age: 0 });
    }

    remove(index) {
        const { body } = this.crates[index];
        if (body) this.physics.removeBox(body);
        this.crates.splice(index, 1);
    }

    step(dt, sampleSurface) {
        const mesh = this.mesh;
        if (!this.crates.length && !mesh.visible) return 0;
        if (this.sampleSurface !== sampleSurface) {
            this.sampleSurface = sampleSurface;
            // Changing the terrain invalidates physics patches. Keep one
            // callback between changes so the engine can retain nearby tiles.
            const sample = this.sampleHeight;
            this.physicsSampler = (x, z) => sample(x, z);
        }
        this.physics?.step(dt, this.physicsSampler ?? this.sampleHeight);
        let count = 0;
        const { dummy } = this;
        for (let i = this.crates.length - 1; i >= 0; i--) {
            const crate = this.crates[i];
            crate.age += dt;
            if (crate.age >= LIFETIME_SEC) {
                this.remove(i);
                continue;
            }
            const at = crate.body.translation();
            const rotation = crate.body.rotation();
            dummy.position.set(at.x / M, at.y / M, at.z / M);
            dummy.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
            dummy.scale.setScalar(CRATE_SCALE);
            dummy.updateMatrix();
            mesh.setMatrixAt(count, dummy.matrix);
            mesh.setColorAt(count++, this.tint.setHex(crate.kind === 'grain' ? 0xe9bf78 : 0xb5b89b));
        }
        commitInstancedRange(mesh, count, true);
        return count;
    }

    clear() {
        this.physics?.dispose();
        this.physics = null;
        this.crates.length = 0;
        this.mesh.count = 0;
        this.mesh.visible = false;
    }

    dispose() {
        this.clear();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
