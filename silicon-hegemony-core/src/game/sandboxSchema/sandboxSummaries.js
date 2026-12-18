import { createEmptyTotalWarSandboxState } from '../totalWarSandboxSchema.js';
import {
    ACTIVE_MISSION_STATUSES,
    CIVILIAN_JOB_STATUSES,
    ENTITY_CATEGORIES,
    TERMINAL_ENTITY_STATES,
} from './sandboxTypes.js';

export function summarizeTerritoryEntities(totalWarSandboxState, territoryId) {
    const sandbox = totalWarSandboxState ?? createEmptyTotalWarSandboxState();
    const entityIds = sandbox.entities?.byTerritoryId?.[territoryId] ?? [];
    const missionIds = sandbox.missions?.byTerritoryId?.[territoryId] ?? [];
    const summary = {
        territoryId,
        total: 0,
        units: 0,
        vehicles: 0,
        buildings: 0,
        activeMissions: 0,
        byType: {},
    };

    entityIds.forEach((entityId) => {
        const entity = sandbox.entities?.byId?.[entityId];
        if (!entity || TERMINAL_ENTITY_STATES.has(entity.state)) {
            return;
        }

        summary.total += 1;
        summary.byType[entity.type] = (summary.byType[entity.type] ?? 0) + 1;

        if (entity.category === ENTITY_CATEGORIES.UNIT) {
            summary.units += 1;
        } else if (entity.category === ENTITY_CATEGORIES.VEHICLE) {
            summary.vehicles += 1;
        } else if (entity.category === ENTITY_CATEGORIES.BUILDING) {
            summary.buildings += 1;
        }
    });

    summary.activeMissions = missionIds
        .map((missionId) => sandbox.missions?.byId?.[missionId])
        .filter((mission) => mission && ACTIVE_MISSION_STATUSES.has(mission.status))
        .length;

    return summary;
}

export function summarizeSettlementForTerritory(totalWarSandboxState, territoryId) {
    const sandbox = totalWarSandboxState ?? createEmptyTotalWarSandboxState();
    const settlementId = sandbox.settlements?.byTerritoryId?.[territoryId];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;

    if (!settlement) {
        return null;
    }

    const agentIds = sandbox.agents?.bySettlementId?.[settlementId] ?? [];
    const jobIds = sandbox.civilianJobs?.bySettlementId?.[settlementId] ?? [];
    const jobs = jobIds
        .map((jobId) => sandbox.civilianJobs?.byId?.[jobId])
        .filter(Boolean);
    const activeJobs = jobs.filter((job) => [
        CIVILIAN_JOB_STATUSES.QUEUED,
        CIVILIAN_JOB_STATUSES.RUNNING,
    ].includes(job.status));

    const econEntry = settlementId ? (sandbox.economy?.bySettlementId?.[settlementId] ?? null) : null;
    const fullProdLineSummary = econEntry?.productionLines || settlement.productionLineSummary || {};

    return {
        id: settlement.id,
        territoryId,
        factionId: settlement.factionId,
        population: settlement.population,
        housingCapacity: settlement.housingCapacity,
        safety: settlement.safety,
        expansionPressure: settlement.expansionPressure,
        storage: { ...settlement.storage },
        industry: { ...settlement.industry },
        resourceDeltas: settlement.resourceDeltas ? { ...settlement.resourceDeltas } : {},
        resourceShortages: settlement.resourceShortages ? { ...settlement.resourceShortages } : {},
        productionLineSummary: fullProdLineSummary ? structuredClone(fullProdLineSummary) : {},
        productionLines: Array.isArray(fullProdLineSummary?.lines) ? fullProdLineSummary.lines : [],
        economy: econEntry ? { ...econEntry } : {},
        agentCount: agentIds.length,
        activeJobCount: activeJobs.length,
        runningJobCount: activeJobs.filter((job) => job.status === CIVILIAN_JOB_STATUSES.RUNNING).length,
        queuedJobCount: activeJobs.filter((job) => job.status === CIVILIAN_JOB_STATUSES.QUEUED).length,
        latestJobType: activeJobs[0]?.type ?? jobs[0]?.type ?? null,
    };
}
