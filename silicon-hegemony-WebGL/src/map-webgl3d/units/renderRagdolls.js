import { Vector3 } from 'three';
import { METRES_PER_WORLD_UNIT as M, metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { LAND_SEAM_BASE_Y, SANDTABLE_DEPTH, SANDTABLE_WIDTH, planeXToWorldX, planeYToWorldZ, worldToPlane } from '../webglSandtableLayout.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';
import { createRagdollState, deriveRagdollSkeleton, writeRagdollPalette } from './ragdollPhysics.js';
import { RagdollDynamics } from './ragdollDynamics.js';
import { writeYXZMatrix } from './voxelUnitMatrices.js';

export const FATAL_RAGDOLL_LIFETIME_SCALE = 5;

export function collectRagdollEvents(layer, sim, sampleSurfaceElev, capacity) {
    if (layer._ragdollSim !== sim) {
        if (layer._ragdollSim) {
            layer._ragdollDynamics?.dispose();
            layer._ragdollDynamics = null;
            layer._wreckDynamics?.dispose();
            layer._wreckDynamics = null;
            layer._deathPool.length = 0;
        }
        layer._ragdollSim = sim;
        layer._lastRagdollEvent = 0;
    }
    for (const event of sim.ragdollEvents ?? []) {
        if (event.id <= layer._lastRagdollEvent) continue;
        layer._lastRagdollEvent = event.id;
        const age = Math.max(0, sim.simTimeSec - event.timeSec);
        if (age > (event.fatal ? 1.8 : 1.0)) continue;
        const ordinary = event.fatal && layer._deathPool.find((item) => item.unitUid === event.uid && !item.recovering);
        if (ordinary) {
            ordinary.launch = event.launch;
            ordinary.liftMetres = event.liftMetres;
            ordinary.missingLimbs = event.missingLimbs ?? 0;
            continue;
        }
        if (layer._deathPool.length >= capacity) continue;
        const bucket = layer.ensureUnitEraBucket(event.role, event.era);
        if (!bucket) continue;
        const wy = sampleSurfaceElev?.(event.x, event.y) ?? LAND_SEAM_BASE_Y;
        layer._deathPool.push({
            unitUid: event.uid, role: event.role, era: event.era, fIdx: event.factionIdx,
            wx: planeXToWorldX(event.x), wy, wz: planeYToWorldZ(event.y), yaw: event.yaw,
            initVx: event.vx * SANDTABLE_WIDTH, initVz: event.vy * SANDTABLE_DEPTH,
            hitDirX: event.impulseX, hitDirZ: event.impulseY, hitSev: event.severity,
            scale: bucket.bodyScale, launch: event.launch, liftMetres: event.liftMetres,
            missingLimbs: event.missingLimbs ?? 0,
            duration: event.fatal ? (event.liftMetres > 3 ? 4.5 : 3.5) * FATAL_RAGDOLL_LIFETIME_SCALE : 1.42,
            age: Math.min(age, 0.18), recovering: !event.fatal,
        });
    }
}

export function prepareRagdoll(layer, item, bucket, ground) {
    if (item.ragdoll) return;
    const sin = Math.sin(item.yaw), cos = Math.cos(item.yaw);
    const body = item.scale / bucket.bodyScale;
    const baseY = ground(item.wx, item.wz, item.wy) + bucket.groundOffset * body;
    bucket.ragdollSkeleton ??= deriveRagdollSkeleton(bucket);
    const impulse = metresToWorld(item.launch || 0.65 + item.hitSev * 2.45);
    const vx = item.initVx * 0.72 + item.hitDirX * impulse;
    const vz = item.initVz * 0.72 + item.hitDirZ * impulse;
    layer._ragdollDynamics ??= new RagdollDynamics();
    item.ragdollBaseY = baseY;
    item.ragdoll = createRagdollState(bucket.ragdollSkeleton,
        new Vector3(body * bucket.widthScale, body * bucket.heightScale, body * bucket.lengthScale), {
            x: vx * cos - vz * sin, z: vx * sin + vz * cos, lift: item.liftMetres ?? 0,
            up: metresToWorld(item.launch ? 1.25 + item.hitSev * 1.5 : Math.max(0, item.hitSev - 0.56) * 1.7),
        }, {
            dynamics: layer._ragdollDynamics, origin: new Vector3(item.wx, baseY, item.wz),
            yaw: item.yaw, missingLimbs: item.missingLimbs ?? 0,
        });
}

export function advanceRenderedRagdolls(layer, dt, sampleSurfaceElev) {
    if (!layer._ragdollDynamics) return;
    if (layer._ragdollTerrainRef !== sampleSurfaceElev || !layer._ragdollTerrainMetres) {
        layer._ragdollTerrainRef = sampleSurfaceElev;
        layer._ragdollTerrainMetres = (x, z) => {
            const y = sampleSurfaceElev?.(...worldToPlane(x / M, z / M));
            return (Number.isFinite(y) ? y : LAND_SEAM_BASE_Y) * M;
        };
    }
    layer._ragdollDynamics.step(dt, layer._ragdollTerrainMetres);
}

export function renderRagdoll(layer, item, bucket, slot, row, particles) {
    const sin = Math.sin(item.yaw), cos = Math.cos(item.yaw);
    const baseY = item.ragdollBaseY;
    const physics = item.ragdoll;
    if (physics.impact && !item.landedDust) {
        item.landedDust = true;
        const p = physics.positions[0];
        particles?.emitMovementDust(item.wx + p.x * cos + p.z * sin, baseY, item.wz - p.x * sin + p.z * cos, { isHeavy: item.hitSev > 0.7 });
    }
    writeRagdollPalette(physics, layer._ragdollUniform.value, row);
    const off = slot * 16;
    const hull = bucket.hullMesh.instanceMatrix.array;
    const sink = item.recovering ? 0 : metresToWorld(0.35) * Math.max(0, (item.age / item.duration - 0.78) / 0.22);
    writeYXZMatrix(hull, off, item.wx, baseY - sink, item.wz, item.yaw, 0, 0,
        physics.dimensions.x, physics.dimensions.y, physics.dimensions.z);
    const transform = hull.subarray(off, off + 16);
    bucket.accentMesh.instanceMatrix.array.set(transform, off);
    bucket.darkMesh.instanceMatrix.array.set(transform, off);
    const from = Math.min(item.fIdx, Math.max(0, layer._paletteFCount - 1)) * 3;
    const palette = layer._facRgb;
    bucket.hullMesh.instanceColor.setXYZ(slot, (palette[from] ?? 0.85) * 0.68 + 0.07,
        (palette[from + 1] ?? 0.85) * 0.68 + 0.07, (palette[from + 2] ?? 0.85) * 0.68 + 0.07);
    bucket.animStateAttr.setXYZW(slot, row, 0, 0, MODE.RAGDOLL);
    bucket.rigStateAttr.setXYZW(slot, 0, 0, 0, 0);
    bucket.rigControlsAttr.setXYZW(slot, item.missingLimbs ?? 0, 0, 0, 0);
    bucket.cursor += 1;
}
