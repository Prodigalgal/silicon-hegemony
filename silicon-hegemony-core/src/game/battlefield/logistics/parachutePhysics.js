import { GRAVITY_METRES as GRAVITY, RAPIER } from '../../../physics/rapier.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { clampToPassablePlanePoint, isPassablePlanePoint } from '../continuousPathfinding.js';
import { VEHICLE_ALTITUDE_WORLD_SCALE } from '../battlefieldVehicleBounds.js';

const MAP_WIDTH = SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT;
const MAP_DEPTH = SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT;
const ALTITUDE_METRES = VEHICLE_ALTITUDE_WORLD_SCALE * METRES_PER_WORLD_UNIT;
const MAX_STEP_SECONDS = 0.025;
const GROUND_GROUP = 0x00010002;
const AIRDROP_GROUP = 0x00020001;

export const SUPPLY_DESCENT = Object.freeze({
    mass: 70, halfHeight: 0.22, halfWidth: 0.29, terminalSpeed: 0.0065 * ALTITUDE_METRES,
    navGain: 1.15, navMaxSpeed: 23, gustSpeed: 1.2, swayRate: 2.4, initialAltitude: 0.034,
});
export const PERSON_DESCENT = Object.freeze({
    mass: 95, halfHeight: 0.85, halfWidth: 0.28, terminalSpeed: 0.0085 * ALTITUDE_METRES,
    navGain: 1.4, navMaxSpeed: 26, gustSpeed: 1.4, swayRate: 2.8, initialAltitude: 0.032,
});

const activeBySimulation = new WeakMap();

function createDropWorld() {
    // The saved altitude fields are heights above local terrain, rather than
    // absolute elevations. The contact plane represents zero height in that
    // coordinate system; terrain eligibility is checked at the landing point.
    const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    const ground = world.createCollider(new RAPIER.ColliderDesc(new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 }))
        .setCollisionGroups(GROUND_GROUP));
    return { world, ground, entries: new Map() };
}

function getDropWorld(sim, profile) {
    let byProfile = activeBySimulation.get(sim);
    if (!byProfile) activeBySimulation.set(sim, byProfile = new Map());
    let active = byProfile.get(profile);
    if (!active) byProfile.set(profile, active = createDropWorld());
    return active;
}

function releaseWorld(sim, profile) {
    const byProfile = activeBySimulation.get(sim);
    if (!byProfile) return;
    const active = byProfile.get(profile);
    if (!active) return;
    active.world.free();
    byProfile.delete(profile);
    if (!byProfile.size) activeBySimulation.delete(sim);
}

export function disposeParachutePhysics(sim) {
    const byProfile = activeBySimulation.get(sim);
    if (!byProfile) return;
    for (const profile of byProfile.keys()) releaseWorld(sim, profile);
}

function registerDrop(active, drop, profile) {
    const body = active.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation((drop.x - 0.5) * MAP_WIDTH, drop.z * ALTITUDE_METRES + profile.halfHeight, (drop.y - 0.5) * MAP_DEPTH)
        .setLinvel((Number.isFinite(drop.vx) ? drop.vx : 0) * MAP_WIDTH,
            (Number.isFinite(drop.vz) ? drop.vz : -0.002) * ALTITUDE_METRES,
            (Number.isFinite(drop.vy) ? drop.vy : 0) * MAP_DEPTH)
        .lockRotations()
        .setCanSleep(false)
        .setCcdEnabled(true));
    const shape = profile === PERSON_DESCENT
        ? RAPIER.ColliderDesc.capsule(profile.halfHeight - profile.halfWidth, profile.halfWidth)
        : RAPIER.ColliderDesc.cuboid(profile.halfWidth, profile.halfHeight, profile.halfWidth);
    const collider = active.world.createCollider(shape.setCollisionGroups(AIRDROP_GROUP)
        .setMass(profile.mass)
        .setFriction(0.9)
        .setRestitution(0), body);
    active.entries.set(drop, { body, collider });
}

function applyCanopyForces(drop, body, profile, dt) {
    const position = body.translation();
    const velocity = body.linvel();
    const groundClearance = Math.max(0, position.y - profile.halfHeight);
    const heightRatio = Math.min(1, groundClearance / (profile.initialAltitude * ALTITUDE_METRES));
    drop.swayPhase = (Number.isFinite(drop.swayPhase) ? drop.swayPhase : 0) + profile.swayRate * dt;

    // Canopy guidance is expressed as a force, like a pilot commanding a
    // direction with the steering lines. The engine integrates the response.
    const goalX = (drop.landX - 0.5) * MAP_WIDTH - position.x;
    const goalZ = (drop.landY - 0.5) * MAP_DEPTH - position.z;
    const steerGain = profile.navGain + (1 - heightRatio) * 1.15;
    const length = Math.hypot(goalX, goalZ);
    const scale = length > 0 ? Math.min(steerGain, profile.navMaxSpeed / length) : 0;
    const gust = profile.gustSpeed * heightRatio;
    const targetVx = goalX * scale + Math.sin(drop.swayPhase) * gust;
    const targetVz = goalZ * scale + Math.cos(drop.swayPhase * 0.85) * gust;

    // Choose a drag coefficient with the same terminal speed as the existing
    // gameplay. Gravity and this aerodynamic force are summed by Rapier.
    const verticalDrag = -profile.mass * (GRAVITY / profile.terminalSpeed) * velocity.y;
    const steering = profile.mass * 4.2;
    body.resetForces(false);
    body.addForce({ x: steering * (targetVx - velocity.x), y: verticalDrag, z: steering * (targetVz - velocity.z) }, true);
}

function setDropPose(drop, profile, body) {
    const position = body.translation();
    const velocity = body.linvel();
    drop.x = position.x / MAP_WIDTH + 0.5;
    drop.y = position.z / MAP_DEPTH + 0.5;
    drop.z = Math.max(0, position.y - profile.halfHeight) / ALTITUDE_METRES;
    drop.vx = velocity.x / MAP_WIDTH;
    drop.vy = velocity.z / MAP_DEPTH;
    drop.vz = velocity.y / ALTITUDE_METRES;
}

export function resolveParachuteLanding(drop, campaignMap) {
    if (!campaignMap || isPassablePlanePoint(campaignMap, drop.x, drop.y)) return [drop.x, drop.y];
    if (isPassablePlanePoint(campaignMap, drop.landX, drop.landY)) return [drop.landX, drop.landY];
    return clampToPassablePlanePoint(campaignMap, drop.x, drop.y);
}

// A single world per active batch and type. Use saved pose and velocity when
// an older save or a reconstructed drop has no engine body yet.
export function stepParachuteBodies(sim, drops, dt, profile, eligible) {
    const touchedDown = new Set();
    const falling = drops?.filter(drop => eligible(drop)) ?? [];
    if (!falling.length) {
        releaseWorld(sim, profile);
        return touchedDown;
    }
    if (!Number.isFinite(dt) || dt <= 0) return touchedDown;
    const active = getDropWorld(sim, profile);
    const keep = new Set(falling);
    for (const [drop, { body }] of active.entries) {
        if (keep.has(drop)) continue;
        active.world.removeRigidBody(body);
        active.entries.delete(drop);
    }
    for (const drop of falling) {
        drop.prevX = drop.x;
        drop.prevY = drop.y;
        drop.prevZ = drop.z;
        if (!active.entries.has(drop)) registerDrop(active, drop, profile);
    }

    const stepCount = Math.ceil(dt / MAX_STEP_SECONDS);
    active.world.timestep = dt / stepCount;
    for (let i = 0; i < stepCount; i++) {
        for (const [drop, { body }] of active.entries) applyCanopyForces(drop, body, profile, active.world.timestep);
        active.world.step();
        for (const [drop, { body, collider }] of active.entries) {
            if (body.translation().y > profile.halfHeight + 0.045) continue;
            let hasGroundContact = false;
            active.world.contactPair(collider, active.ground, manifold => {
                hasGroundContact ||= manifold.numSolverContacts() > 0;
            });
            if (hasGroundContact) {
                setDropPose(drop, profile, body);
                touchedDown.add(drop);
                active.world.removeRigidBody(body);
                active.entries.delete(drop);
            }
        }
        if (!active.entries.size) break;
    }
    for (const [drop, { body }] of active.entries) setDropPose(drop, profile, body);
    if (!active.entries.size) releaseWorld(sim, profile);
    return touchedDown;
}
