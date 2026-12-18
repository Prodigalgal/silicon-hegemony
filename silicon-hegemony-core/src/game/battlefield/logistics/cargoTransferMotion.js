import { METRES_PER_WORLD_UNIT, metresToWorld, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../physicalScale.js';
import { CARRY_KINDS } from '../battlefieldCatalog.js';
import { getUnitPerformance } from '../unitPerformance.js';
import { interactionSpeed, movementSpeedMetres } from '../unitLocomotion.js';

// Normalised time runs from empty hands to a secured load. Release follows the same
// contact interval in reverse. No dependency on the visual rig or its frame rate.
export const GRIP_AT = 0.36;
export const CARGO_EDGE_METRES = 0.40;
export const CARGO_HEIGHT_METRES = 0.32;
const width = W * METRES_PER_WORLD_UNIT, depth = H * METRES_PER_WORLD_UNIT;

export function cargoTransferPlan(convoy, points) {
    const { dock, deck } = points;
    const away = Math.atan2((dock[0] - deck[0]) * width, (dock[1] - deck[1]) * depth);
    const apron = { point: dock, yaw: away, support: 'ground', seconds: 1.45 };
    const vehicle = { point: deck, yaw: points.accessYaw ?? away + Math.PI,
        support: points.support ?? 'ground', seconds: points.support === 'tailgate' ? 1.08 : 1.30 };
    const loading = convoy.status === 'loading';
    return { pickup: loading ? apron : vehicle, drop: loading ? vehicle : apron,
        kind: convoy.cargoKind === 'grain' ? CARRY_KINDS.GRAIN : CARRY_KINDS.MATERIALS };
}

export function cargoContactProgress(handling, alpha = 1) {
    const { transfer, phase, age, prevAge = age } = handling;
    if (phase === 'carryCargo') return 1;
    if (phase !== 'lift' && phase !== 'place') return 0;
    const lift = phase === 'lift';
    const duration = (lift ? transfer.pickup : transfer.drop).seconds;
    const progress = Math.min(1, Math.max(0, (prevAge + (age - prevAge) * alpha) / duration));
    return lift ? progress : 1 - progress;
}

export function approachCargo(sim, index, target, dt, loaded, handling) {
    const dx = (target.point[0] - sim.x[index]) * width;
    const dz = (target.point[1] - sim.y[index]) * depth;
    const distance = Math.hypot(dx, dz);
    const arrived = distance <= (target.corner ? 0.21 : 0.012);
    const yaw = sim.yaw[index];
    const delta = (arrived ? target.yaw : Math.atan2(dx, dz)) - yaw;
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    const limit = (loaded ? 2.24 : 3.35) * dt;
    const facing = yaw + Math.max(-limit, Math.min(limit, turn));
    if (Math.abs(turn) > limit + 0.30 || arrived && Math.abs(turn) > limit) {
        if (!handling.pivot || handling.pivot.angle * turn < 0) handling.pivot = { start: yaw, angle: turn };
    } else if (handling.pivot) {
        handling.pivot = null;
    }
    sim.yaw[index] = Math.atan2(Math.sin(facing), Math.cos(facing));
    const initial = movementSpeedMetres(sim.vx[index], sim.vy[index]);
    sim.vx[index] = sim.vy[index] = 0;
    if (arrived) return Math.abs(turn) <= limit;
    if (dt <= 0 || Math.abs(turn) > limit + 0.30) return false;
    const profile = getUnitPerformance(sim.role[index]);
    const max = interactionSpeed(sim, index, loaded ? profile.loaded : profile.walk, distance);
    const acceleration = loaded ? 1.68 : 2.52;
    // Reserve enough distance to decelerate after this step even with a coarse simulation tick.
    const dv = acceleration * dt;
    const speed = Math.min(max, initial + dv, Math.sqrt(dv * dv + 2 * acceleration * distance) - dv);
    const step = Math.min(distance, speed * dt);
    const scale = metresToWorld(step / distance);
    sim.x[index] += dx * scale / W;
    sim.y[index] += dz * scale / H;
    sim.vx[index] = dx * scale / W / dt;
    sim.vy[index] = dz * scale / H / dt;
    return false;
}
