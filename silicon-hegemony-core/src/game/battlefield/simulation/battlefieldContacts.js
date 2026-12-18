import { RAPIER } from '../../../physics/rapier.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { isUnitIndoors } from '../society/residentialVisits.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { ROLE_INV_MASS_LUT } from './battlefieldSpatialIndex.js';
import { equipmentLacksCrew, isAtEquipmentStation } from './equipmentCrew.js';
import { getMedicalWound } from './medicalWounds.js';
import { isRasterPointPassable } from '../continuousPathfinding.js';
import { getAssignedMechanic, getGroundRepairJob } from './repairDamage.js';
import { BattlefieldContactCandidates } from './battlefieldContactCandidates.js';

const WIDTH = SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT;
const DEPTH = SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT;
const CONTACT_STEP = 1 / 20;
const worlds = new WeakMap();
const finalizers = new FinalizationRegistry(({ world, queue }) => {
    queue.free();
    world.free();
});

function isPlanted(sim, i, role) {
    // Uncrewed vehicles cannot drive, but their bodies must still respond
    // to contacts if two vehicles are spawned or pushed into the same space.
    if (sim.equipmentCrews.get(i)?.siteId && equipmentLacksCrew(sim, i)) return true;
    if (role === ROLE.CIVILIAN) return Boolean(sim.harvestLoads.get(i)?.bayKey);
    if (role === ROLE.WORKER) {
        const transfer = sim.workMaterialOrdersByUnit.get(i)?.transfer;
        return Boolean(transfer?.bayKey || transfer?.elapsed);
    }
    if (role !== ROLE.MEDIC) return false;
    const responder = sim.medicalResponders.get(i);
    const job = responder?.job ?? sim.medicalResponders.get(responder?.assist)?.job;
    return Boolean(job?.method && job.phase !== 'assemble');
}

function createContactState(sim) {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    world.timestep = CONTACT_STEP;
    world.numSolverIterations = 4;
    world.integrationParameters.lengthUnit = 4;
    world.integrationParameters.normalizedAllowedLinearError = 0.00025;
    world.integrationParameters.normalizedPredictionDistance = 0.005;
    world.integrationParameters.maxCcdSubsteps = 2;
    const contacts = {
        world, queue: new RAPIER.EventQueue(true), units: new Map(), sites: new Map(), sitesByHandle: new Map(), unitsByHandle: new Map(),
        candidates: new BattlefieldContactCandidates(sim.capacity),
        hooks: {
            filterContactPair(first, second) {
                const site = contacts.sitesByHandle.get(first) ?? contacts.sitesByHandle.get(second);
                const a = contacts.unitsByHandle.get(first);
                const b = contacts.unitsByHandle.get(second);
                const unit = a ?? b;
                if (a?.serviceSurface || b?.serviceSurface) {
                    const surface = a?.serviceSurface ? a : b;
                    const mechanic = a?.serviceSurface ? b : a;
                    return mechanic && !mechanic.serviceSurface && mechanic.index === surface.serviceFor
                        ? RAPIER.SolverFlags.COMPUTE_IMPULSE : null;
                }
                // Only the assigned technician uses the service hull. All
                // other units retain the ordinary collision envelope.
                if (a && b && (a.serviceFor === b.index || b.serviceFor === a.index)) return null;
                if (site != null && (site === unit?.crossingSite || site === unit?.parkingSite)) return null;
                if (a && b && (a.equipment === b.index || b.equipment === a.index)) return null;
                return RAPIER.SolverFlags.COMPUTE_IMPULSE;
            },
            filterIntersectionPair: () => false,
        },
    };
    worlds.set(sim, contacts);
    finalizers.register(sim, { world, queue: contacts.queue }, contacts);
    return contacts;
}

export function disposeBattlefieldContacts(sim) {
    const contacts = worlds.get(sim);
    if (!contacts) return;
    worlds.delete(sim);
    finalizers.unregister(contacts);
    contacts.queue.free();
    contacts.world.free();
}

function addSite(contacts, id, footprint) {
    const { x, y, cos, sin, scale, shape } = footprint;
    const size = scale * METRES_PER_WORLD_UNIT;
    // Bodies are constrained to the ground plane. Extend the footprint
    // vertically so a unit inside a legacy spawn gets a lateral normal.
    const halfHeight = Math.max(2, footprint.radius * METRES_PER_WORLD_UNIT + 1);
    const points = new Float32Array(shape.corners.length * 6);
    for (const [i, corner] of shape.corners.entries()) {
        const x = (cos * corner.x + sin * corner.z) * size;
        const z = (-sin * corner.x + cos * corner.z) * size;
        points.set([x, -halfHeight, z, x, halfHeight, z], i * 6);
    }
    const desc = RAPIER.ColliderDesc.convexHull(points);
    if (!desc) return;
    const collider = contacts.world.createCollider(desc.setTranslation((x - 0.5) * WIDTH, 0, (y - 0.5) * DEPTH)
        .setFriction(0.55).setRestitution(0).setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS));
    contacts.sitesByHandle.set(collider.handle, id);
    contacts.sites.set(id, { footprint, collider });
}

function syncSites(contacts, sim) {
    const footprints = sim._siteIndex.footprintsById;
    // The spatial cache mutates the map in place. Its revision also changes
    // when static geometry or an owning faction's era changes.
    if (contacts.siteRevision === sim._fieldCoverCacheRevision && contacts.siteCache === sim._siteCacheRef) return;
    for (const [id, existing] of contacts.sites) {
        if (footprints.get(id) === existing.footprint) continue;
        contacts.sites.delete(id);
        contacts.sitesByHandle.delete(existing.collider.handle);
        contacts.world.removeCollider(existing.collider, false);
    }
    for (const [id, footprint] of footprints) {
        if (!contacts.sites.has(id)) addSite(contacts, id, footprint);
    }
    contacts.candidates.updateSites(contacts.sites);
    contacts.siteRevision = sim._fieldCoverCacheRevision;
    contacts.siteCache = sim._siteCacheRef;
}

function removeUnit(contacts, i, unit) {
    contacts.units.delete(i);
    contacts.unitsByHandle.delete(unit.collider.handle);
    if (unit.serviceCollider) contacts.unitsByHandle.delete(unit.serviceCollider.handle);
    contacts.world.removeRigidBody(unit.body);
}

function getContactUnit(contacts, sim, i, role, fixed) {
    const radius = getGroundUnitDimensions(role, sim.unitEra[i]).radius * METRES_PER_WORLD_UNIT;
    const uid = sim.unitUid[i];
    let unit = contacts.units.get(i);
    if (unit && (unit.radius !== radius || unit.role !== role || unit.uid !== uid)) {
        removeUnit(contacts, i, unit);
        unit = null;
    }
    if (!unit) {
        const desc = fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic();
        const body = contacts.world.createRigidBody(desc.enabledTranslations(true, false, true)
            .lockRotations().setCanSleep(false).setCcdEnabled(true));
        const mass = 1 / (ROLE_INV_MASS_LUT[role] || 1);
        const collider = contacts.world.createCollider(RAPIER.ColliderDesc.ball(radius)
            .setMass(mass).setFriction(0).setRestitution(0.08).setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS), body);
        unit = { body, collider, radius, role, uid, fixed, index: i };
        contacts.units.set(i, unit);
        contacts.unitsByHandle.set(collider.handle, unit);
    } else if (unit.fixed !== fixed) {
        unit.body.setBodyType(fixed ? RAPIER.RigidBodyType.Fixed : RAPIER.RigidBodyType.Dynamic, true);
        unit.fixed = fixed;
    }
    return unit;
}

function syncServiceHull(contacts, sim, index, unit) {
    const repair = getGroundRepairJob(sim, index);
    const active = repair?.workPort && ['approach', 'evaluate', 'field', 'clear'].includes(repair.phase)
        && getAssignedMechanic(sim, index, repair);
    unit.serviceFor = active ? repair.mechanic : null;
    if (!active) {
        if (unit.serviceCollider) {
            contacts.unitsByHandle.delete(unit.serviceCollider.handle);
            contacts.world.removeCollider(unit.serviceCollider, false);
            unit.serviceCollider = unit.serviceInfo = null;
        }
        return;
    }
    if (!unit.serviceCollider) {
        const { width, length } = getGroundUnitDimensions(sim.role[index], sim.unitEra[index]);
        if (!(width > 0 && length > 0)) { unit.serviceFor = null; return; }
        const desc = RAPIER.ColliderDesc.cuboid(width * METRES_PER_WORLD_UNIT * 0.5, 0.75, length * METRES_PER_WORLD_UNIT * 0.5)
            .setDensity(0).setFriction(0).setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
        unit.serviceCollider = contacts.world.createCollider(desc, unit.body);
        unit.serviceInfo = { serviceSurface: true, index, serviceFor: unit.serviceFor };
        contacts.unitsByHandle.set(unit.serviceCollider.handle, unit.serviceInfo);
    }
    unit.serviceInfo.serviceFor = unit.serviceFor;
    const half = sim.yaw[index] * 0.5;
    unit.serviceCollider.setRotationWrtParent({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
}

// Navigation proposes the next ground position. Rapier resolves the contact
// response at that pose. Subtract free travel so an unobstructed unit doesn't
// advance twice. This world keeps ground agents upright and linear.
export function stepBattlefieldContacts(sim, raster) {
    if (!sim.aliveListLen) {
        disposeBattlefieldContacts(sim);
        return;
    }
    const contacts = worlds.get(sim) ?? createContactState(sim);
    syncSites(contacts, sim);
    contacts.candidates.updateUnits(sim, CONTACT_STEP);
    const position = { x: 0, y: 0, z: 0 };
    const velocity = { x: 0, y: 0, z: 0 };
    const stamp = contacts.stamp = (contacts.stamp ?? 0) + 1;
    for (let k = 0; k < sim.aliveListLen; k++) {
        const i = sim.aliveIndices[k];
        if (!sim.alive[i] || sim.embarkedFerryId[i] >= 0 || isAtEquipmentStation(sim, i)) continue;
        if (!contacts.candidates.hasContactCandidate(i)) continue;
        const visit = sim.residentialVisits.get(i);
        const transfer = sim.passengerTransfersByUnit.get(i);
        const wound = getMedicalWound(sim, i);
        if (isUnitIndoors(visit) || transfer?.ramp || wound?.carriedBy != null || wound?.awaitingLift) continue;
        const handling = sim.cargoHandlingByUnit.get(i);
        const role = sim.role[i];
        const unit = getContactUnit(contacts, sim, i, role, isPlanted(sim, i, role));
        unit.crossingSite = (visit?.phase !== 'approach' ? visit?.siteId : null) ?? transfer?.siteId
            ?? (handling?.mode === 'air' || handling?.mode === 'sea' ? handling.siteId : null);
        unit.parkingSite = handling?.parkingYardSiteId;
        unit.equipment = sim.equipmentCrewByUnit.get(i)?.equipment;
        if (sim.groundRepairByVehicle?.has(i) || unit.serviceCollider) syncServiceHull(contacts, sim, i, unit);
        unit.seen = stamp;
        position.x = (sim.x[i] - 0.5) * WIDTH;
        position.z = (sim.y[i] - 0.5) * DEPTH;
        unit.body.setTranslation(position, false);
        if (unit.fixed) continue;
        velocity.x = sim.vx[i] * WIDTH;
        velocity.z = sim.vy[i] * DEPTH;
        unit.freeX = position.x + velocity.x * CONTACT_STEP;
        unit.freeZ = position.z + velocity.z * CONTACT_STEP;
        unit.body.setLinvel(velocity, false);
    }
    for (const [i, unit] of contacts.units) {
        if (unit.seen !== stamp) removeUnit(contacts, i, unit);
    }
    if (!contacts.units.size) return;
    contacts.world.step(contacts.queue, contacts.hooks);
    for (const [i, unit] of contacts.units) {
        if (unit.fixed) continue;
        const at = unit.body.translation();
        const dx = at.x - unit.freeX;
        const dz = at.z - unit.freeZ;
        if (Math.abs(dx) < 0.0005 && Math.abs(dz) < 0.0005) continue;
        const x = sim.x[i] + dx / WIDTH;
        const y = sim.y[i] + dz / DEPTH;
        if (x >= 0.003 && x <= 0.997 && y >= 0.003 && y <= 0.997
            && (!raster?.regionGrid || isRasterPointPassable(raster, x, y))) {
            sim.x[i] = x;
            sim.y[i] = y;
        }
        const after = unit.body.linvel();
        sim.vx[i] = after.x / WIDTH;
        sim.vy[i] = after.z / DEPTH;
    }
}
