import { Matrix3, Matrix4, Ray, Vector3 } from 'three';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { getAssignedMechanic, getGroundRepairJob } from '@silicon-hegemony/core/game/battlefield/simulation/repairDamage.js';
import { fieldRepairSeconds, REPAIR_INSPECTION_SECONDS } from '@silicon-hegemony/core/game/battlefield/simulation/repairWorkSite.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS as LIMB } from '../../assets/rig/rigConstants.js';
import { placeGrippedWorkProp, reachHands } from './handInteractions.js';
import { sampleHandPositions } from './unitCarriedCargo.js';

const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const ports = new WeakMap();
const ray = new Ray(), a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3(), n = new Vector3();
const roots = new Matrix4(), tool = new Matrix4(), normalMatrix = new Matrix3();
const normal = new Vector3(), tangent = new Vector3(), barrelUp = new Vector3(), toolRight = new Vector3();
const anchor = new Vector3(), palm = new Vector3(), work = new Vector3(), rest = new Vector3();
const left = new Vector3(), right = new Vector3(), actual = new Vector3();

// Probe only fixed chassis triangles. Height is an ergonomic band, not a
// point guessed from a weapon, turret, or swinging appendage. Cache per
// asset geometry, side, and station; model hot-reload naturally invalidates it.
export function findChassisServiceSurface(bucket, port) {
    const hull = bucket.hullMesh.geometry;
    let cache = ports.get(hull);
    if (!cache) { cache = new Map(); ports.set(hull, cache); }
    const key = port.side + ':' + port.forward;
    if (cache.has(key)) return cache.get(key);
    const { width, length } = getGroundUnitDimensions(bucket.cfg.role, bucket.eraIndex);
    const { widthScale, heightScale, lengthScale } = bucket;
    const half = width * 0.5 / widthScale;
    const z = bucket.bodyCenterZ + length * port.forward / lengthScale;
    const edge = bucket.bodyCenterX + port.side * half;
    let best = null, score = Infinity;
    for (const height of [1.08, 0.93, 1.22, 0.77, 1.36, 0.62, 0.47]) {
        const y = (height * M - bucket.groundOffset) / heightScale;
        ray.origin.set(edge + port.side * 0.4 * M / widthScale, y, z);
        ray.direction.set(-port.side, 0, 0);
        for (const { geometry } of [bucket.hullMesh, bucket.darkMesh, bucket.accentMesh]) {
            const pos = geometry.getAttribute('position');
            const limbs = geometry.getAttribute('aLimbMeta');
            const index = geometry.index;
            for (let i = 0, end = index?.count ?? pos?.count ?? 0; i + 2 < end; i += 3) {
                const i0 = index ? index.getX(i) : i, i1 = index ? index.getX(i + 1) : i + 1, i2 = index ? index.getX(i + 2) : i + 2;
                if (limbs && (limbs.getX(i0) !== LIMB.RIGID || limbs.getX(i1) !== LIMB.RIGID || limbs.getX(i2) !== LIMB.RIGID)) continue;
                a.fromBufferAttribute(pos, i0);
                b.fromBufferAttribute(pos, i1);
                c.fromBufferAttribute(pos, i2);
                if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
                n.crossVectors(b.sub(a), c.sub(a)).normalize();
                if (n.x * port.side < 0.52) continue;
                const setback = (edge - hit.x) * port.side * widthScale / M;
                const cost = Math.abs(height - 1.08) * 0.65 + Math.max(0, setback);
                if (setback > 0.65 || cost >= score) continue;
                best = { point: hit.clone(), outward: n.clone() };
                score = cost;
            }
        }
    }
    cache.set(key, best);
    return best;
}

export function fieldRepairPose(sim, mechanic, alpha) {
    const tech = sim.repairTechnicians?.get(mechanic);
    if (tech?.target == null) return null;
    const vehicle = tech.target;
    const job = getGroundRepairJob(sim, vehicle);
    if (!job?.workPort || job.mechanic !== mechanic || getAssignedMechanic(sim, vehicle, job) !== tech) return null;
    const inspection = job.phase === 'evaluate';
    if (!inspection && job.phase !== 'field') return null;
    if (inspection) {
        const t = Math.max(0, 1 - (job.resumeAt - sim.simTimeSec) / REPAIR_INSPECTION_SECONDS);
        const touch = smooth(t / 0.32) * smooth((1 - t) / 0.28);
        return { vehicle, port: job.workPort, inspection, touch, mode: MODE.SEARCH,
            amount: touch, lean: 0.29 * touch, sink: 0.075 * touch };
    }
    const duration = fieldRepairSeconds(sim.unitEra[vehicle]);
    const current = job.fieldElapsed ?? 0, previous = job.prevFieldElapsed ?? current;
    const elapsed = previous + alpha * (current - previous);
    const rise = smooth(elapsed / 0.43) * smooth((duration - elapsed) / 0.31);
    const cycle = (Math.max(0, elapsed - 0.43) / 1.08) % 1;
    const touch = smooth(cycle / 0.16) * smooth((0.90 - cycle) / 0.22) * rise;
    const adjustment = smooth((cycle - 0.17) / 0.49);
    return { vehicle, port: job.workPort, inspection, touch, rise, mode: MODE.ASSEMBLE,
        angle: -0.68 + adjustment * 1.10, amount: touch, lean: 0.13 + 0.30 * rise, sink: 0.049 + 0.085 * rise };
}

// Finish after all living instance matrices are written. The vehicle may be
// on a transverse slope or drawn later in the compact entity order.
export function drawFieldRepairs(layer, sim, entries, clock) {
    for (const { service, bucket, slot, unit } of entries) {
        const target = layer._unitBuckets[service.vehicle];
        const targetSlot = layer._unitSlots[service.vehicle];
        if (!target || targetSlot >= target.cursor || target.unitIndices[targetSlot] !== service.vehicle
            || target.unitUids[targetSlot] !== sim.unitUid[service.vehicle]) continue;
        const surface = findChassisServiceSurface(target, service.port);
        if (!surface || !sampleHandPositions(bucket, slot, clock, left, right, true)) continue;
        roots.fromArray(target.hullMesh.instanceMatrix.array, targetSlot * 16);
        normalMatrix.getNormalMatrix(roots);
        normal.copy(surface.outward).applyNormalMatrix(normalMatrix);
        anchor.copy(surface.point).applyMatrix4(roots);
        tangent.set(0, 0, -service.port.side).transformDirection(roots);
        tangent.addScaledVector(normal, -tangent.dot(normal)).normalize();
        barrelUp.crossVectors(tangent, normal).normalize();
        if (barrelUp.y < 0) barrelUp.negate();
        if (service.inspection) {
            left.lerp(anchor, service.touch);
            reachHands(layer._hands, bucket, slot, left, right);
            continue;
        }
        // Rotate the prop about its head while it touches the panel. The
        // workpiece-facing normal stays independent of the technician's yaw.
        const headGap = (0.014 + (1 - service.touch) * 0.144) * M;
        barrelUp.applyAxisAngle(normal, service.angle);
        toolRight.crossVectors(barrelUp, normal).normalize();
        palm.copy(anchor).addScaledVector(tangent, -0.11 * M).addScaledVector(normal, 0.062 * M);
        left.lerp(palm, service.rise * (0.55 + service.touch * 0.45));
        work.copy(anchor).addScaledVector(normal, headGap).addScaledVector(barrelUp, -0.267 * M);
        rest.copy(right);
        right.lerp(work, service.rise);
        tool.makeBasis(toolRight, barrelUp, normal).scale(actual.setScalar(M)).setPosition(right);
        const model = placeGrippedWorkProp(layer, bucket, slot, 'spanner', unit, sim.unitUid[unit], left, right);
        if (!model) continue;
        // Keep the spanner in the actual right hand, even with a perturbed
        // stance or a short replacement rig. Never leave it suspended at a panel.
        sampleHandPositions(bucket, slot, clock, left, actual, true);
        if (service.rise < 0.5) {
            // Draw the same tool out of the hip area; do not pop it in at the vehicle.
            const restTilt = (1 - service.rise * 2) * 0.76;
            const oldUp = barrelUp.clone().applyAxisAngle(normal, restTilt);
            tool.makeBasis(toolRight.crossVectors(oldUp, normal), oldUp, normal).scale(rest.setScalar(M));
        }
        tool.setPosition(actual);
        model.mesh.setMatrixAt(model.count++, tool);
    }
}
