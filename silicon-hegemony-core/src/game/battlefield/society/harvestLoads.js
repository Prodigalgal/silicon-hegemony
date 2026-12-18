import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { ensureFactionStats } from './societySiteJobs.js';
import { leaveReceivingLine } from './warehouseBays.js';

export function currentHarvest(sim, i) {
    const load = sim.harvestLoads?.get(i);
    return load?.uid === sim.unitUid[i] ? load : null;
}

export function harvestAmount(row, spec) {
    return Math.max(1, Math.round(row.yield * (spec?.harvestMult ?? 1)));
}

export function packHarvest(sim, unit, farm, row) {
    const { i, fid, spec } = unit;
    if (currentHarvest(sim, i)) return null;
    const amount = harvestAmount(row, spec);
    const load = { id: sim.nextHarvestId++, uid: sim.unitUid[i], factionId: fid, siteId: farm.id,
        regionId: farm.regionId, harvestedAt: sim.simTimeSec, resource: R.GRAIN, amount, money: Math.round(amount * 0.55) };
    if (row.intakeRegion) load.intakeRegion = row.intakeRegion;
    sim.harvestLoads.set(i, load);
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    const stats = ensureFactionStats(sim, fid);
    stats.grainHarvested = (stats.grainHarvested || 0) + amount;
    return load;
}

// Old saves only stored a sack flag. Convert once on first use. Refugees
// without a delivery task never get a saleable load from the old prop.
export function restoreHarvest(sim, unit) {
    const { i, fid, spec } = unit;
    const current = currentHarvest(sim, i);
    if (current) return current;
    if (sim.carryKind[i] !== CARRY_KINDS.GRAIN || (sim.taskState[i] !== TASK.CIV_HAUL_HARVEST
        && sim.taskState[i] !== TASK.CIV_UNLOAD_HARVEST)) return null;
    const multiplier = spec.harvestMult ?? 1;
    const load = { id: sim.nextHarvestId++, uid: sim.unitUid[i], factionId: fid, siteId: null,
        resource: R.FOOD, amount: Math.round(14 * multiplier), money: Math.round(10 * multiplier) };
    sim.harvestLoads.set(i, load);
    return load;
}

export function discardHarvest(sim, i) {
    const load = currentHarvest(sim, i);
    if (!load) return;
    leaveReceivingLine(sim, i, load);
    if (load.resource === R.GRAIN) {
        const stats = ensureFactionStats(sim, load.factionId);
        stats.grainLost = (stats.grainLost || 0) + load.amount;
    }
    sim.harvestLoads.delete(i);
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.taskTargetSiteId[i] = null;
    sim.taskState[i] = TASK.IDLE;
    sim.taskTimer[i] = 0;
}

export function resumeHarvest(sim, i) {
    leaveReceivingLine(sim, i, currentHarvest(sim, i));
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    sim.taskTargetSiteId[i] = null;
    sim.taskTimer[i] = 0;
    sim._societyPathByUnit.delete(i);
}
