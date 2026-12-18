import { getEraRoleSpec } from '../../eraCatalog.js';
import { isWorldAutonomyEnabled } from '../../../ai/policy/aiControlSwitches.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { compareCivicGoals } from '../autonomy/civicWorkPolicy.js';
import { pickBestWorkJobForWorker } from './societySiteJobs.js';
import { getMedicalWound, medicalRecoveryMode } from '../simulation/medicalWounds.js';

const INTERVAL_STEPS = 5;
const MAX_WORKERS_PER_ROUND = 28;
const EMPTY_OFFERS = new Map();
const cmpId = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export const isBookedCivicWork = job => job.mode === 'build' || job.mode === 'build_rail' || job.mode === 'demolish';

// Match competing offers together on a bounded simulation cadence. The
// result is advisory for this tick only; the worker still checks hazards,
// medical priority, capability and the live ledger before claiming.
export function buildCivicOffers(frame, countsByFaction, factions, jobsByFaction) {
    const { sim, state } = frame;
    const tick = Math.max(1, sim.stepCount) - 1;
    if (tick % INTERVAL_STEPS !== 0 || !jobsByFaction.size) return EMPTY_OFFERS;
    const natural = isWorldAutonomyEnabled(state);
    const offers = new Map();
    const assigned = new Map(frame.jobAssignCount);
    const planned = new Map();

    for (const [fid, counts] of countsByFaction) {
        const workers = counts.freeWorkers;
        const jobs = jobsByFaction.get(fid);
        if (!workers?.length || !jobs?.length) continue;
        const atWork = natural ? jobs : jobs.filter(isBookedCivicWork);
        if (!atWork.length) continue;
        const crew = [...workers].sort((a, b) => sim.unitUid[a] - sim.unitUid[b]);
        const start = (Math.floor(tick / INTERVAL_STEPS) * MAX_WORKERS_PER_ROUND) % crew.length;
        const options = { dispatchClaims: planned };
        const pick = i => {
            const unit = { i, fid, counts, ux: sim.x[i], uy: sim.y[i],
                spec: getEraRoleSpec(ROLE.WORKER, sim.unitEra[i]), operationalSites: factions.get(fid)?.operationalSites ?? [] };
            return pickBestWorkJobForWorker(atWork, assigned, unit.ux, unit.uy, sim, null, frame, unit, options);
        };
        const candidates = [];
        for (let n = 0; n < Math.min(crew.length, MAX_WORKERS_PER_ROUND); n++) {
            const i = crew[(start + n) % crew.length];
            if (sim.taskState[i] !== TASK.IDLE && sim.taskState[i] !== TASK.SOCIAL_GATHER) continue;
            const recovery = medicalRecoveryMode(getMedicalWound(sim, i));
            if (recovery && recovery !== 'independent') continue;
            const choice = pick(i);
            if (choice) candidates.push({ i, choice });
        }
        candidates.sort((a, b) => compareCivicGoals(a.choice.objective, b.choice.objective)
            || a.choice.score - b.choice.score || cmpId(a.choice.site.id, b.choice.site.id) || sim.unitUid[a.i] - sim.unitUid[b.i]);
        for (const { i, choice } of candidates) {
            const job = planned.has(choice.site.id) ? pick(i) : choice;
            if (!job) continue;
            const id = job.site.id;
            offers.set(i, job);
            assigned.set(id, (assigned.get(id) ?? 0) + 1);
            if (!planned.has(id)) planned.set(id, { haul: 0 });
            if (job.duty === 'haul') planned.get(id).haul++;
        }
    }
    return offers;
}
