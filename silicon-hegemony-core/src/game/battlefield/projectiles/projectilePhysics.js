import { GRAVITY_METRES, RAPIER } from '../../../physics/rapier.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { ALTITUDE_WORLD_SCALE } from './shaftMotion.js';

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
const cleanup = new FinalizationRegistry(world => world.free());

function flightFor(pool) {
    let flight = flights.get(pool);
    if (flight) return flight;
    const world = new RAPIER.World({ x: 0, y: -FLIGHT_GRAVITY, z: 0 });
    // Free-flight bodies have no contacts to iterate. One solver iteration
    // keeps the established discrete launch arc used by the aiming profiles.
    world.numSolverIterations = 1;
    flight = {
        world,
        bodies: new Map(),
        translation: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
    };
    flights.set(pool, flight);
    cleanup.register(pool, world, flight);
    return flight;
}

export function disposeProjectileFlight(pool) {
    const flight = flights.get(pool);
    if (!flight) return;
    flights.delete(pool);
    cleanup.unregister(flight);
    flight.world.free();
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
const unitRotation = { x: 0, y: 0, z: 0, w: 1 };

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
        let variants = cylinderProfiles.get(dimensions);
        if (!variants) cylinderProfiles.set(dimensions, variants = new Map());
        let shape = variants.get(extraRadius);
        if (!shape) {
            shape = new RAPIER.Cylinder(dimensions.height * METRES_PER_WORLD_UNIT * 0.5,
                (dimensions.radius + extraRadius) * METRES_PER_WORLD_UNIT);
            variants.set(extraRadius, shape);
        }
        origin.x = (fromX - x) * PLANE_X_METRES;
        origin.z = (fromY - y) * PLANE_Y_METRES;
        center.y = checkAltitude ? shape.halfHeight : 0;
        if (pointOnly) return shape.containsPoint(center, unitRotation, origin) ? 0 : Infinity;
        const time = shape.castRay(ray, center, unitRotation, 1, true);
        return time >= 0 && time <= 1 ? time : Infinity;
    };
}
