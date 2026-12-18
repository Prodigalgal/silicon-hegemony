import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';

export const PATIENT_COST = Object.freeze({ [R.FOOD]: 2, [R.MEDICINE]: 2 });

export function operationalHospital(site) {
    return site?.kind === WORLD_SITE_KINDS.HOSPITAL && site.status === 'operational' && site.hp > 0
        && !site.decommission && !site.disabled && site.operational !== false && site.ownerFactionId;
}

// A real carrier with a live, same-faction patient and an operating same-faction
// destination holds one intake kit. No hold is created just for being injured.
export function *activeAdmissionDestinations(sim, state, except = null) {
    if (sim?.isRemoteReplica && !sim.isLocalWorkerReplica) return;
    const seen = new Set();
    for (const [unit, responder] of sim?.medicalResponders ?? []) {
        const job = responder.job;
        if (!job?.hospitalId || job.abandon || job.patient === except || seen.has(job.patientUid) || !sim.alive[unit] || !sim.alive[job.patient]
            || responder.uid !== sim.unitUid[unit] || job.patientUid !== sim.unitUid[job.patient]
            || sim.factionIdx[unit] !== sim.factionIdx[job.patient]) continue;
        const site = state.worldSites?.byId?.[job.hospitalId];
        const factionId = sim.factionIds[sim.factionIdx[unit]];
        if (!operationalHospital(site) || site.ownerFactionId !== factionId
            || state.territories?.[site.regionId]?.owner !== factionId) continue;
        seen.add(job.patientUid);
        yield site;
    }
}

export function indexAdmissionHold(sim, state) {
    const holds = new Map();
    for (const site of activeAdmissionDestinations(sim, state)) {
        const cost = holds.get(site.regionId) ?? { [R.FOOD]: 0, [R.MEDICINE]: 0 };
        cost[R.FOOD] += PATIENT_COST[R.FOOD];
        cost[R.MEDICINE] += PATIENT_COST[R.MEDICINE];
        holds.set(site.regionId, cost);
    }
    return holds;
}
