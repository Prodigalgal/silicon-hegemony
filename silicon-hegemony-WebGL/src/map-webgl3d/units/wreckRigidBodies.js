import { Matrix4, Vector3, Quaternion } from 'three';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { LAND_SEAM_BASE_Y, worldToPlane } from '../webglSandtableLayout.js';
import { RigidCargoWorld } from '../physics/rigidCargoWorld.js';

const matrix = new Matrix4();
const rotation = new Quaternion();
const pivot = new Vector3();
const centre = new Vector3();
const modelScale = new Vector3();

function makePiece(world, geometry, origin, yaw, scales, maxSize, velocity, twist, mass) {
    geometry.boundingBox ?? geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const bounds = ['x', 'y', 'z'];
    const center = new Vector3();
    const halves = [];
    for (const [i, axis] of bounds.entries()) {
        const authored = (min[axis] + max[axis]) * 0.5;
        const half = (max[axis] - min[axis]) * scales[i] * M * 0.5;
        center[axis] = Number.isFinite(authored) ? authored : 0;
        halves[i] = Math.max(0.12, Math.min(maxSize[i], Number.isFinite(half) ? half : 0.12));
    }
    const [halfWidth, halfHeight, halfDepth] = halves;
    const body = world.addBox({
        position: { x: origin.x * M, y: origin.y * M + halfHeight, z: origin.z * M },
        velocity, yaw, twist, halfWidth, halfHeight, halfDepth, mass, friction: 0.74, restitution: 0.12,
    });
    return { body, center, halfHeight };
}

export function prepareWreckRigidBodies(layer, item, bucket, ground) {
    if (item.wreckPhysics) return;
    layer._wreckDynamics ??= new RigidCargoWorld();
    const world = layer._wreckDynamics;
    const scale = item.scale / bucket.bodyScale;
    const scales = [bucket.widthScale * scale, bucket.heightScale * scale, bucket.lengthScale * scale];
    const dim = getGroundUnitDimensions(item.role, item.era);
    const width = Math.max(dim.width * 0.55, dim.radius * 0.28) * M;
    const length = Math.max(dim.length * 0.55, dim.radius * 0.45) * M;
    const height = dim.height * 0.55 * M;
    const origin = { x: item.wx, y: ground(item.wx, item.wz, item.wy) + 0.06 / M, z: item.wz };
    const heavy = item.isVehicle && !item.isAncientSiege;
    const lift = item.failure === 'disabled' ? 0 : heavy ? 0.85 : 1.24;
    const hull = makePiece(world, bucket.hullMesh.geometry, origin, item.yaw, scales, [width, height, length],
        { x: (item.initVx || 0) * M + item.hitDirX * 0.85, y: lift, z: (item.initVz || 0) * M + item.hitDirZ * 0.85 },
        { x: lift * 0.29, y: lift * 0.12, z: item.fallSign * lift * 0.8 }, heavy ? 12000 : 850);
    const partOrigin = { ...origin, y: origin.y + hull.halfHeight * 2 / M + 0.10 };
    const part = makePiece(world, bucket.accentMesh.geometry, partOrigin, item.turretYaw, scales,
        [width * 0.82, height * 0.82, length * 0.9], {
            x: item.partVx * M * 0.56, y: Math.min(8, item.partVy * M * 0.32), z: item.partVz * M * 0.56,
        }, { x: item.partSpinX * 0.46, y: item.fallSign * 0.92, z: item.partSpinZ * 0.46 }, heavy ? 1250 : 90);
    item.wreckPhysics = { hull, part };
}

export function removeWreckRigidBodies(layer, item) {
    if (!item.wreckPhysics) return;
    layer._wreckDynamics?.removeBox(item.wreckPhysics.hull.body);
    layer._wreckDynamics?.removeBox(item.wreckPhysics.part.body);
}

export function advanceWreckRigidBodies(layer, dt, sampleSurface) {
    if (!layer._wreckDynamics) return;
    if (layer._wreckTerrain !== sampleSurface || !layer._wreckSampleMetres) {
        layer._wreckTerrain = sampleSurface;
        layer._wreckSampleMetres = (x, z) => {
            const h = sampleSurface?.(...worldToPlane(x / M, z / M));
            return (Number.isFinite(h) ? h : LAND_SEAM_BASE_Y) * M;
        };
    }
    layer._wreckDynamics.step(dt, layer._wreckSampleMetres);
}

export function writeWreckPiece(array, off, piece, sx, sy, sz) {
    const at = piece.body.translation();
    const q = piece.body.rotation();
    rotation.set(q.x, q.y, q.z, q.w);
    modelScale.set(sx, sy, sz);
    centre.set(at.x / M, at.y / M, at.z / M);
    pivot.copy(piece.center).multiply(modelScale).applyQuaternion(rotation);
    matrix.compose(centre.sub(pivot), rotation, modelScale).toArray(array, off);
    return at;
}
