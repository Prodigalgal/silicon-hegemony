import { getEraRoleSpec } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { routeDistance } from '../navigation/routeGeometry.js';

export function getRepairableGroundSpec(sim, index) {
    if (!sim.alive[index] || sim.embarkedFerryId[index] >= 0) return null;
    const spec = getEraRoleSpec(sim.role[index], sim.unitEra[index]);
    return spec.isVehicle && !spec.isMounted ? spec : null;
}

export function groundVehicleDamageRatio(sim, index) {
    return Math.max(0, Math.min(1, 1 - sim.hp[index] / Math.max(1, sim.maxHp[index])));
}

export function getGroundRepairJob(sim, index) {
    const job = sim.groundRepairByVehicle?.get(index);
    return job && job.uid === sim.unitUid[index] ? job : null;
}

export function vehicleDamageDriveFactor(sim, index) {
    const damage = groundVehicleDamageRatio(sim, index);
    return damage >= 0.78 ? 0 : damage > 0.55 ? 0.58 : damage > 0.30 ? 0.82 : 1;
}


// The ticket and technician must still refer to each other, even during cleanup
// after the subject no longer exists. An empty assignment is never a match.
export function getRepairTicketTechnician(sim, vehicle, job) {
    if (job?.mechanic == null || job.mechanicUid == null) return null;
    const tech = sim.repairTechnicians?.get(job.mechanic);
    return tech && tech.uid === job.mechanicUid && tech.target === vehicle ? tech : null;
}

// A reused slot never inherits tools, work credit or contact exemptions
// from its old occupant.
export function getAssignedMechanic(sim, vehicle, job) {
    const index = job?.mechanic;
    if (!job || index == null || job.uid !== sim.unitUid[vehicle] || !sim.alive[vehicle] || !sim.alive[index]
        || sim.unitUid[index] !== job.mechanicUid || sim.factionIdx[index] !== sim.factionIdx[vehicle]) return null;
    return getRepairTicketTechnician(sim, vehicle, job);
}



export function shouldBrakeForFieldService(sim, index) {
    const job = getGroundRepairJob(sim, index);
    // Only park when someone is actually coming, and not in immediate danger.
    // The normal drivetrain performs the braking and keeps its contact limits.
    return job?.phase === 'approach' && sim.suppression[index] < 0.5
        && getAssignedMechanic(sim, index, job)
        && routeDistance(sim.x[index], sim.y[index], sim.x[job.mechanic], sim.y[job.mechanic]) < metresToWorld(8.5);
}
