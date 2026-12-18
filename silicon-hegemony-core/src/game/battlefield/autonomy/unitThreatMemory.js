import { movementDistanceMetres } from '../unitLocomotion.js';

const MEMORY_SEC = 5;
const REPORT_SEC = 2.5;
const REPORT_RANGE_METRES = 140;
const SAMPLE_STEPS = 5;

export function rememberUnitSight(sim, unit, hostile, corps) {
    if (hostile < 0 || !sim.alive[hostile]) return;
    const uid = sim.unitUid[unit];
    const targetUid = sim.unitUid[hostile];
    const previous = sim.unitSightMemory.get(unit);
    if (previous?.uid === uid && previous.targetUid === targetUid && (sim.stepCount + unit) % SAMPLE_STEPS !== 0) return;
    const contact = {
        uid, targetUid, factionIndex: sim.factionIdx[unit], targetFactionIndex: sim.factionIdx[hostile],
        x: sim.x[hostile], y: sim.y[hostile], atSec: sim.simTimeSec,
    };
    sim.unitSightMemory.set(unit, contact);
    if (corps?.factionIdx === contact.factionIndex) corps.lastThreatReport = contact;
}

export function unitThreatContact(sim, unit, corps) {
    const sight = sim.unitSightMemory.get(unit);
    const faction = sim.factionIdx[unit];
    const war = sim.warMask[faction];
    if (sight?.uid === sim.unitUid[unit] && sight.factionIndex === faction
        && sim.simTimeSec - sight.atSec <= MEMORY_SEC && (war & (1 << sight.targetFactionIndex))) return sight;
    const report = corps?.lastThreatReport;
    if (report?.factionIndex === faction && sim.simTimeSec - report.atSec <= REPORT_SEC
        && (war & (1 << report.targetFactionIndex))
        && movementDistanceMetres(sim.x[unit] - report.x, sim.y[unit] - report.y) <= REPORT_RANGE_METRES) return report;
    return null;
}
