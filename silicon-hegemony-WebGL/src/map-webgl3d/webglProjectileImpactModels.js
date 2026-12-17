import * as THREE from 'three';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { createProjectileImpactGeometries } from '../assets/projectileImpactGeometries.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, worldToPlane } from './webglSandtableLayout.js';
import { RigidCargoWorld } from './physics/rigidCargoWorld.js';

const LIMITS = Object.freeze({ rock: 112, grit: 180, metal: 128, splinter: 96, sliver: 160, drop: 92, droplet: 72, foam: 72,
    crack: 42, arrow: 52, javelin: 52, crossbow_bolt: 52 });
const MAX_RIGID_FRAGMENTS = 48;

// The simulation tracks the leading point. Anchor that same point on the contact
// surface, even if a replacement mesh has an off-centre origin.
export function poseShaft(dummy, source) {
    dummy.scale.copy(source.userData.metricScale);
    dummy.translateZ(-source.geometry.boundingBox.max.z * dummy.scale.z);
}

export class WebglProjectileImpactModels {
    constructor(shafts) {
        this.group = new THREE.Group();
        this.group.name = 'projectile-impact-models';
        this.dummy = new THREE.Object3D();
        this.dummy.rotation.order = 'YXZ';
        this.color = new THREE.Color();
        this.seed = 26181;
        this.activeCount = 0;
        this.physics = null;
        this.sampleSurface = null;
        this.sampleHeight = (x, z) => {
            const y = this.sampleSurface?.(...worldToPlane(x / M, z / M));
            return (Number.isFinite(y) ? y : LAND_SEAM_BASE_Y) * M;
        };
        this.buckets = Object.fromEntries(Object.entries(createProjectileImpactGeometries()).map(([name, geometry]) => {
            const lit = name === 'rock' || name === 'grit' || name === 'metal' || name === 'splinter';
            const Material = lit ? THREE.MeshStandardMaterial : THREE.MeshBasicMaterial;
            const material = new Material({
                vertexColors: geometry.hasAttribute('color'),
                ...(lit ? {
                    roughness: name === 'metal' ? 0.45 : 0.88,
                    metalness: name === 'metal' ? 0.46 : 0.04,
                } : {}),
                ...(name === 'crack' ? { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 } : {}),
            });
            const mesh = new THREE.InstancedMesh(geometry, material, LIMITS[name]);
            mesh.name = `impact-${name}`;
            mesh.count = 0;
            mesh.frustumCulled = false;
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.group.add(mesh);
            return [name, { mesh, items: [] }];
        }));
        for (const [name, source] of Object.entries(shafts)) {
            const mesh = new THREE.InstancedMesh(source.geometry, source.material, LIMITS[name]);
            mesh.name = 'impact-' + name;
            mesh.count = 0;
            mesh.frustumCulled = false;
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.group.add(mesh);
            this.buckets[name] = { mesh, source, items: [] };
        }
    }

    _random() {
        this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
        return this.seed / 4294967296;
    }

    spawn(name, { x, y, z, yaw = 0, count = 1, speed = 0, lift = 0, size, life, color, floor = y,
        spread = 1.6, bounce = 0, pitch = 0, rigid = false, random }) {
        const { items } = this.buckets[name];
        const fixed = speed === 0 && lift === 0;
        const rand = random ?? (() => this._random());
        for (let index = 0; index < count; index += 1) {
            if (items.length >= LIMITS[name]) this._removeBody(items.shift());
            const aim = fixed ? yaw : yaw + (rand() - 0.5) * spread;
            const velocity = speed * (0.42 + rand() * 0.78);
            const localSize = size * (fixed ? 1 : 0.62 + rand() * 0.64);
            const piece = {
                x, y, z, floor, bounce, pitch, color, fixed,
                vx: Math.sin(aim) * velocity,
                vy: lift * (0.54 + rand() * 0.83),
                vz: Math.cos(aim) * velocity,
                age: 0,
                life: life * (fixed ? 1 : 0.74 + rand() * 0.46),
                size: localSize,
                yaw: aim,
                spin: fixed ? 0 : (3 + rand() * 8),
            };
            if (rigid) this._addBody(piece);
            items.push(piece);
        }
    }

    _addBody(piece) {
        this.physics ??= new RigidCargoWorld({ terrainGroups: 0x00010002 });
        if (this.physics.bodies.size >= MAX_RIGID_FRAGMENTS) return;
        const radius = piece.size * M;
        piece.body = this.physics.addBox({
            position: { x: piece.x * M, y: Math.max(piece.y * M, piece.floor * M + radius), z: piece.z * M },
            velocity: { x: piece.vx * M, y: piece.vy * M, z: piece.vz * M },
            yaw: piece.yaw, twist: { x: piece.spin * 0.6, y: piece.spin, z: piece.spin * 0.4 },
            halfWidth: radius * 0.56, halfHeight: radius * 0.45, halfDepth: radius * 0.54,
            mass: Math.max(0.005, 16 * radius ** 3), friction: 0.8, restitution: piece.bounce,
            collisionGroups: 0x00020001,
        });
    }

    _removeBody(piece) {
        if (piece.body) this.physics.removeBox(piece.body);
    }

    step(dt, sampleSurface) {
        const dummy = this.dummy;
        this.sampleSurface = sampleSurface;
        this.physics?.step(dt, this.sampleHeight);
        let activeCount = 0;
        for (const [name, { mesh, items, source }] of Object.entries(this.buckets)) {
            if (source) mesh.geometry = source.geometry;
            let cursor = 0;
            for (const piece of items) {
                piece.age += dt;
                if (piece.age >= piece.life) {
                    this._removeBody(piece);
                    continue;
                }
                if (piece.body) {
                    const at = piece.body.translation();
                    piece.x = at.x / M;
                    piece.y = at.y / M;
                    piece.z = at.z / M;
                } else if (!piece.fixed && dt > 0) {
                    piece.x += piece.vx * dt;
                    piece.z += piece.vz * dt;
                    if (name === 'foam') {
                        const drag = Math.exp(-dt * 4.5);
                        piece.vx *= drag;
                        piece.vz *= drag;
                    } else {
                        piece.y += piece.vy * dt;
                        piece.vy -= (name === 'sliver' ? 1.2 : 4.1) * dt;
                    }
                    const floor = piece.floor + (source ? 0.003 : piece.size * 0.23);
                    if (name !== 'foam' && piece.y < floor) {
                        piece.y = floor;
                        piece.vy = Math.max(0, -piece.vy * piece.bounce);
                        piece.vx *= 0.64;
                        piece.vz *= 0.64;
                        piece.spin *= 0.61;
                    }
                    piece.pitch += name === 'foam' ? 0 : dt * piece.spin;
                }
                const fade = Math.min(1, Math.max(0.01, (1 - piece.age / piece.life) * 4));
                dummy.position.set(piece.x, piece.y, piece.z);
                if (piece.body) {
                    const rotation = piece.body.rotation();
                    dummy.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
                } else {
                    dummy.rotation.set(piece.pitch, piece.yaw, piece.fixed ? 0 : piece.pitch * 0.61);
                }
                if (source) poseShaft(dummy, source);
                else dummy.scale.setScalar(piece.size * fade);
                dummy.updateMatrix();
                mesh.setMatrixAt(cursor, dummy.matrix);
                mesh.setColorAt(cursor, this.color.set(piece.color));
                items[cursor] = piece;
                cursor += 1;
            }
            items.length = cursor;
            commitInstancedRange(mesh, cursor, true);
            activeCount += cursor;
        }
        this.activeCount = activeCount;
        if (this.physics?.bodies.size === 0) {
            this.physics.dispose();
            this.physics = null;
        }
    }

    clear() {
        this.physics?.dispose();
        this.physics = null;
        for (const { mesh, items } of Object.values(this.buckets)) {
            items.length = 0;
            mesh.count = 0;
        }
        this.activeCount = 0;
    }

    dispose() {
        this.clear();
        for (const { mesh, source } of Object.values(this.buckets)) {
            mesh.dispose();
            if (source) continue; // Shared with flight instances owned by the layer.
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
    }
}
