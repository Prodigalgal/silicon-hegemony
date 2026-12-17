import { GRAVITY_METRES, RAPIER } from '../../../physics/rapier.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { ALTITUDE_WORLD_SCALE } from './shaftMotion.js';
import { getUnitArmorHullProfile } from './armorBallistics.js';

const PLANE_X_METRES = SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT;
const PLANE_Y_METRES = SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT;
const ALTITUDE_METRES = ALTITUDE_WORLD_SCALE * METRES_PER_WORLD_UNIT;
// The free-flight world uses sandtable units so the engine's velocity limit
// remains above the fastest projectile after unit conversion.
const FLIGHT_X = SANDTABLE_WORLD_W;
const FLIGHT_Y = SANDTABLE_WORLD_H;
const FLIGHT_HEIGHT = ALTITUDE_WORLD_SCALE;
const FLIGHT_GRAVITY = GRAVITY_METRES / METRES_PER_WORLD_UNIT;
const flights = new WeakMap();
const cleanup = new FinalizationRegistry((worlds) => {
    worlds.world?.free?.();
    worlds.substepWorld?.free?.();
});

function flightFor(pool) {
    let flight = flights.get(pool);
    if (flight) return flight;
    const world = new RAPIER.World({ x: 0, y: -FLIGHT_GRAVITY, z: 0 });
    // Free-flight bodies have no contacts to iterate. One solver iteration
    // keeps the established discrete launch arc used by the aiming profiles.
    world.numSolverIterations = 1;
    const worlds = { world, substepWorld: null };
    flight = {
        world,
        worlds,
        bodies: new Map(),
        substepBody: null,
        translation: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
    };
    flights.set(pool, flight);
    cleanup.register(pool, worlds, flight);
    return flight;
}

function substepFlightFor(pool) {
    const flight = flightFor(pool);
    if (!flight.worlds.substepWorld) {
        const substepWorld = new RAPIER.World({ x: 0, y: -FLIGHT_GRAVITY, z: 0 });
        substepWorld.numSolverIterations = 1;
        flight.worlds.substepWorld = substepWorld;
        flight.substepBody = substepWorld.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setAdditionalMass(1),
        );
    }
    return flight;
}

export function disposeProjectileFlight(pool) {
    const flight = flights.get(pool);
    if (!flight) return;
    flights.delete(pool);
    cleanup.unregister(flight);
    flight.worlds.world?.free?.();
    flight.worlds.substepWorld?.free?.();
    flight.worlds.world = null;
    flight.worlds.substepWorld = null;
    flight.substepBody = null;
}

export function releaseProjectileBody(pool, index) {
    const flight = flights.get(pool);
    if (!flight) return;
    if (!pool.activeSlotCount) {
        disposeProjectileFlight(pool);
        return;
    }
    const body = flight.bodies.get(index);
    if (body) {
        flight.world.removeRigidBody(body);
        flight.bodies.delete(index);
    }
}

export function advanceProjectileBodies(pool, stepSlots, stepLen, dt) {
    const flight = flightFor(pool);
    const { world, bodies, translation, velocity } = flight;
    world.timestep = dt;
    // Snapshots retain only the projectile arrays. Resync the transient
    // bodies before every step, including immediately after loading a save.
    for (const [index, body] of bodies) {
        if (pool.alive[index]) continue;
        world.removeRigidBody(body);
        bodies.delete(index);
    }
    for (let k = 0; k < stepLen; k++) {
        const i = stepSlots[k];
        if (!pool.alive[i]) continue;
        let body = bodies.get(i);
        if (!body) {
            body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setAdditionalMass(1));
            bodies.set(i, body);
        }
        translation.x = (pool.x[i] - 0.5) * FLIGHT_X;
        translation.y = pool.z[i] * FLIGHT_HEIGHT;
        translation.z = (pool.y[i] - 0.5) * FLIGHT_Y;
        velocity.x = pool.vx[i] * FLIGHT_X;
        velocity.y = pool.vz[i] * FLIGHT_HEIGHT;
        velocity.z = pool.vy[i] * FLIGHT_Y;
        body.setTranslation(translation, false);
        body.setLinvel(velocity, false);
        const gravity = Number.isFinite(pool.gravity[i]) ? pool.gravity[i] : 0;
        body.setGravityScale(gravity * FLIGHT_HEIGHT / FLIGHT_GRAVITY, false);
    }
    world.step();
    return bodies;
}

/**
 * 在独立单刚体 Rapier 子步世界推进单枚跳弹的剩余时间片，不重步池中其他弹体。
 */
export function advanceSingleProjectileBody(pool, index, dt) {
    if (!pool.alive[index] || !(dt > 0)) return;
    const flight = substepFlightFor(pool);
    const substepWorld = flight.worlds.substepWorld;
    const body = flight.substepBody;
    const { translation, velocity } = flight;
    substepWorld.timestep = dt;
    translation.x = (pool.x[index] - 0.5) * FLIGHT_X;
    translation.y = pool.z[index] * FLIGHT_HEIGHT;
    translation.z = (pool.y[index] - 0.5) * FLIGHT_Y;
    velocity.x = pool.vx[index] * FLIGHT_X;
    velocity.y = pool.vz[index] * FLIGHT_HEIGHT;
    velocity.z = pool.vy[index] * FLIGHT_Y;
    body.setTranslation(translation, false);
    body.setLinvel(velocity, false);
    const gravity = Number.isFinite(pool.gravity[index]) ? pool.gravity[index] : 0;
    body.setGravityScale(gravity * FLIGHT_HEIGHT / FLIGHT_GRAVITY, false);
    substepWorld.step();
    readProjectileBody(pool, index, body);
}

export function readProjectileBody(pool, index, body) {
    const next = body.translation();
    const velocity = body.linvel();
    pool.x[index] = next.x / FLIGHT_X + 0.5;
    pool.y[index] = next.z / FLIGHT_Y + 0.5;
    pool.z[index] = next.y / FLIGHT_HEIGHT;
    pool.vz[index] = velocity.y / FLIGHT_HEIGHT;
}

// Keep the strategic spatial index and allegiance gate. The narrow-phase
// intersection is evaluated by Rapier using the existing unit dimensions.
const cylinderProfiles = new WeakMap();
const cuboidProfiles = new WeakMap();
const unitRotation = { x: 0, y: 0, z: 0, w: 1 };

function getCylinderShape(dimensions, extraRadius) {
    let variants = cylinderProfiles.get(dimensions);
    if (!variants) cylinderProfiles.set(dimensions, variants = new Map());
    let shape = variants.get(extraRadius);
    if (!shape) {
        shape = new RAPIER.Cylinder(
            dimensions.height * METRES_PER_WORLD_UNIT * 0.5,
            (dimensions.radius + extraRadius) * METRES_PER_WORLD_UNIT,
        );
        variants.set(extraRadius, shape);
    }
    return shape;
}

function getCuboidShape(hullProfile, extraRadius) {
    let variants = cuboidProfiles.get(hullProfile);
    if (!variants) cuboidProfiles.set(hullProfile, variants = new Map());
    let shape = variants.get(extraRadius);
    if (!shape) {
        const extraM = extraRadius * METRES_PER_WORLD_UNIT;
        shape = new RAPIER.Cuboid(
            hullProfile.halfWidthM + extraM,
            hullProfile.halfHeightM,
            hullProfile.halfLengthM + extraM,
        );
        variants.set(extraRadius, shape);
    }
    return shape;
}

function fallbackBoxLocalNormal(localX, localY, localZ, halfW, halfH, halfL, localDirX, localDirY, localDirZ) {
    const rx = Math.abs(localX) / Math.max(1e-4, halfW);
    const ry = Math.abs(localY) / Math.max(1e-4, halfH);
    const rz = Math.abs(localZ) / Math.max(1e-4, halfL);
    if (rx >= ry && rx >= rz) {
        return { x: localX !== 0 ? Math.sign(localX) : (localDirX <= 0 ? 1 : -1), y: 0, z: 0 };
    }
    if (rz >= ry) {
        return { x: 0, y: 0, z: localZ !== 0 ? Math.sign(localZ) : (localDirZ <= 0 ? 1 : -1) };
    }
    return { x: 0, y: localY !== 0 ? Math.sign(localY) : (localDirY <= 0 ? 1 : -1), z: 0 };
}

export function createProjectileSweep(fromX, fromY, toX, toY, fromZ, toZ, checkAltitude) {
    const origin = { x: 0, y: checkAltitude ? fromZ * ALTITUDE_METRES : 0, z: 0 };
    const dir = {
        x: (toX - fromX) * PLANE_X_METRES,
        y: checkAltitude ? (toZ - fromZ) * ALTITUDE_METRES : 0,
        z: (toY - fromY) * PLANE_Y_METRES,
    };
    const ray = new RAPIER.Ray(origin, dir);
    const center = { x: 0, y: 0, z: 0 };
    const pointOnly = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z <= 1e-12;
    return (x, y, dimensions, extraRadius) => {
        const shape = getCylinderShape(dimensions, extraRadius);
        origin.x = (fromX - x) * PLANE_X_METRES;
        origin.z = (fromY - y) * PLANE_Y_METRES;
        center.y = checkAltitude ? shape.halfHeight : 0;
        if (pointOnly) return shape.containsPoint(center, unitRotation, origin) ? 0 : Infinity;
        const time = shape.castRay(ray, center, unitRotation, 1, true);
        return time >= 0 && time <= 1 ? time : Infinity;
    };
}

/**
 * 统一地面单位 3D Rapier 连续射线扫掠：
 * - 封闭装甲载具使用与可见模型对齐的朝向简化碰撞盒（Cuboid + yaw），返回命中参数与精确面法线；
 * - 步兵与软目标使用既有圆柱体（Cylinder），返回命中参数与外法线。
 */
export function createGroundUnitSweep(fromX, fromY, toX, toY, fromZ, toZ, checkAltitude) {
    const origin = { x: 0, y: checkAltitude ? fromZ * ALTITUDE_METRES : 0, z: 0 };
    const dir = {
        x: (toX - fromX) * PLANE_X_METRES,
        y: checkAltitude ? (toZ - fromZ) * ALTITUDE_METRES : 0,
        z: (toY - fromY) * PLANE_Y_METRES,
    };
    const ray = new RAPIER.Ray(origin, dir);
    const center = { x: 0, y: 0, z: 0 };
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    const dirLen = Math.hypot(dir.x, dir.y, dir.z);
    const pointOnly = dirLen <= 1e-6;

    return (x, y, yaw, roleCode, eraIndex, dimensions, extraRadius, outHit) => {
        origin.x = (fromX - x) * PLANE_X_METRES;
        origin.z = (fromY - y) * PLANE_Y_METRES;
        const hullProfile = getUnitArmorHullProfile(roleCode, eraIndex);
        if (hullProfile) {
            const shape = getCuboidShape(hullProfile, extraRadius);
            center.y = checkAltitude ? hullProfile.halfHeightM : 0;
            const halfYaw = (yaw || 0) * 0.5;
            rot.y = Math.sin(halfYaw);
            rot.w = Math.cos(halfYaw);
            const cosYaw = Math.cos(yaw || 0);
            const sinYaw = Math.sin(yaw || 0);

            let toi = Infinity;
            let nx = 0;
            let ny = 0;
            let nz = 0;
            if (pointOnly) {
                if (!shape.containsPoint(center, rot, origin)) return Infinity;
                toi = 0;
            } else {
                const hit = shape.castRayAndGetNormal(ray, center, rot, 1, true);
                if (!hit) return Infinity;
                toi = hit.timeOfImpact ?? hit.toi ?? Infinity;
                if (!(toi >= 0 && toi <= 1)) return Infinity;
                nx = hit.normal?.x ?? 0;
                ny = hit.normal?.y ?? 0;
                nz = hit.normal?.z ?? 0;
            }

            let nLen = Math.hypot(nx, ny, nz);
            let localNx;
            let localNy;
            let localNz;
            if (nLen > 1e-4) {
                nx /= nLen;
                ny /= nLen;
                nz /= nLen;
                // 反旋回局部车体坐标系（-yaw）
                localNx = nx * cosYaw - nz * sinYaw;
                localNy = ny;
                localNz = nx * sinYaw + nz * cosYaw;
            } else {
                // 射线起点已在包围盒内部时，按局部点位与入射线推导有效外法线
                const hitOx = origin.x + dir.x * toi;
                const hitOy = origin.y + dir.y * toi - center.y;
                const hitOz = origin.z + dir.z * toi;
                const localX = hitOx * cosYaw - hitOz * sinYaw;
                const localZ = hitOx * sinYaw + hitOz * cosYaw;
                const localDx = dir.x * cosYaw - dir.z * sinYaw;
                const localDz = dir.x * sinYaw + dir.z * cosYaw;
                const fb = fallbackBoxLocalNormal(
                    localX, hitOy, localZ,
                    hullProfile.halfWidthM, hullProfile.halfHeightM, hullProfile.halfLengthM,
                    localDx, dir.y, localDz,
                );
                localNx = fb.x;
                localNy = fb.y;
                localNz = fb.z;
                nx = localNx * cosYaw + localNz * sinYaw;
                ny = localNy;
                nz = -localNx * sinYaw + localNz * cosYaw;
            }

            if (outHit) {
                outHit.toi = toi;
                outHit.normalX = nx;
                outHit.normalY = ny;
                outHit.normalZ = nz;
                outHit.localNormalX = localNx;
                outHit.localNormalY = localNy;
                outHit.localNormalZ = localNz;
                outHit.isArmorBox = true;
            }
            return toi;
        }

        const shape = getCylinderShape(dimensions, extraRadius);
        center.y = checkAltitude ? shape.halfHeight : 0;
        let toi = Infinity;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        if (pointOnly) {
            if (!shape.containsPoint(center, unitRotation, origin)) return Infinity;
            toi = 0;
        } else {
            const hit = shape.castRayAndGetNormal(ray, center, unitRotation, 1, true);
            if (!hit) return Infinity;
            toi = hit.timeOfImpact ?? hit.toi ?? Infinity;
            if (!(toi >= 0 && toi <= 1)) return Infinity;
            nx = hit.normal?.x ?? 0;
            ny = hit.normal?.y ?? 0;
            nz = hit.normal?.z ?? 0;
        }
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-4) {
            nx /= nLen;
            ny /= nLen;
            nz /= nLen;
        } else if (!pointOnly) {
            nx = -dir.x / dirLen;
            ny = -dir.y / dirLen;
            nz = -dir.z / dirLen;
        } else {
            nx = 0;
            ny = 0;
            nz = 1;
        }
        if (outHit) {
            outHit.toi = toi;
            outHit.normalX = nx;
            outHit.normalY = ny;
            outHit.normalZ = nz;
            outHit.localNormalX = nx;
            outHit.localNormalY = ny;
            outHit.localNormalZ = nz;
            outHit.isArmorBox = false;
        }
        return toi;
    };
}
