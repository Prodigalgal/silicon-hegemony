import {
    CIVILIAN_AGENT_STATES,
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_TYPES,
    createCivilianJob,
    indexCivilianAgents,
    indexCivilianJobs,
    indexSettlements,
} from './totalWarSandboxSchema.js';
import { RESOURCE_TYPES } from './economyResourceCatalog.js';

const CIVILIAN_EVENT_LIMIT = 48;
const CIVILIAN_JOB_RETAIN_LIMIT = 240;
const DEFAULT_JOB_DURATION_MS = 12000;
const ACTIVE_JOB_STATUSES = new Set([
    CIVILIAN_JOB_STATUSES.QUEUED,
    CIVILIAN_JOB_STATUSES.RUNNING,
]);

export function advanceCivilianSimulation(state, deltaMs, options = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox) {
        return { events: [] };
    }

    if (state.pixelSandboxEnabled) {
        const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : state.simulationTimeMs ?? 0;
        syncSettlementOwnershipCopyOnWrite(state, nowMs);
        retireAbstractCivilianJobs(sandbox, nowMs);
        return { events: [] };
    }

    const hasAgents = Object.keys(sandbox.agents?.byId ?? {}).length > 0;
    const hasJobs = Object.keys(sandbox.civilianJobs?.byId ?? {}).length > 0;
    if (!hasAgents && !hasJobs) {
        if (!state.realtime || state.realtime.nextCivilianJobId === undefined) {
            state.realtime = {
                nextCivilianJobId: 1,
                ...(state.realtime ?? {}),
            };
        }
        if (!sandbox.civilianEvents) {
            sandbox.civilianEvents = { recent: [] };
        }
        if (!sandbox.civilianJobs) {
            sandbox.civilianJobs = { byId: {}, bySettlementId: {}, byFactionId: {} };
        }
        const nowMsFast = Number.isFinite(options.nowMs) ? options.nowMs : state.simulationTimeMs ?? 0;
        syncSettlementOwnershipCopyOnWrite(state, nowMsFast);
        return { events: [] };
    }

    state.realtime = {
        nextCivilianJobId: 1,
        ...(state.realtime ?? {}),
    };
    sandbox.civilianEvents = {
        recent: [],
        ...(sandbox.civilianEvents ?? {}),
    };
    sandbox.civilianJobs = {
        byId: {},
        bySettlementId: {},
        byFactionId: {},
        ...(sandbox.civilianJobs ?? {}),
    };

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : state.simulationTimeMs ?? 0;
    const effectiveDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    const eventsBefore = sandbox.civilianEvents?.recent?.length ?? 0;
    const settlementJobsIndex = createSettlementJobsIndex(sandbox);

    syncSettlementOwnership(state, nowMs);
    completeRunningJobs(state, effectiveDelta, nowMs);
    seedSettlementJobs(state, nowMs, settlementJobsIndex);
    startQueuedJobs(state, nowMs, settlementJobsIndex);
    trimCivilianJobs(sandbox);
    refreshCivilianIndexes(sandbox);

    const events = (sandbox.civilianEvents?.recent ?? []).slice(0, Math.max(0, (sandbox.civilianEvents?.recent?.length ?? 0) - eventsBefore));
    return { events };
}

function retireAbstractCivilianJobs(sandbox, nowMs) {
    const active = Object.values(sandbox.civilianJobs?.byId ?? {}).filter((job) => ACTIVE_JOB_STATUSES.has(job.status));
    if (active.length === 0) return;

    const jobsById = { ...sandbox.civilianJobs.byId };
    const agentsById = { ...sandbox.agents?.byId };
    for (const job of active) {
        jobsById[job.id] = {
            ...job,
            status: CIVILIAN_JOB_STATUSES.FAILED,
            completedAtMs: nowMs,
            metadata: { ...job.metadata, failureReason: 'pixel_society_takes_over' },
        };
        for (const agentId of job.assignedAgentIds ?? []) {
            const agent = agentsById[agentId];
            if (!agent || agent.jobId !== job.id) continue;
            agentsById[agentId] = { ...agent, state: CIVILIAN_AGENT_STATES.IDLE, jobId: null, updatedAtMs: nowMs };
        }
    }
    sandbox.civilianJobs = indexCivilianJobs(Object.values(jobsById));
    sandbox.agents = indexCivilianAgents(Object.values(agentsById));
}

// 战役模式零拷贝快速路径：不原地修改共享 settlement 对象，仅在确有字段变更时按需浅拷贝写回。
function syncSettlementOwnershipCopyOnWrite(state, nowMs) {
    const sandbox = state.totalWarSandbox;
    const oldById = sandbox.settlements?.byId;
    if (!oldById) return false;
    let nextById = null;
    for (const sid in oldById) {
        if (!Object.hasOwn(oldById, sid)) continue;
        const settlement = oldById[sid];
        if (!settlement) continue;
        const territory = state.territories?.[settlement.territoryId];
        if (!territory) continue;

        const nextFactionId = state.pixelSandboxEnabled ? territory.owner ?? null : territory.owner ?? settlement.factionId ?? null;
        const nextPopulation = state.pixelSandboxEnabled ? settlement.population
            : Math.max(0, Number(territory.population) || settlement.population || 0);
        const nextExpansionPressure = state.pixelSandboxEnabled ? 0 : calculateExpansionPressure({ ...settlement, population: nextPopulation });
        if (
            settlement.factionId === nextFactionId
            && settlement.population === nextPopulation
            && settlement.expansionPressure === nextExpansionPressure
        ) {
            continue;
        }
        if (!nextById) {
            nextById = { ...oldById };
        }
        nextById[sid] = {
            ...settlement,
            factionId: nextFactionId,
            population: nextPopulation,
            expansionPressure: nextExpansionPressure,
            updatedAtMs: nowMs,
        };
    }
    if (nextById) {
        sandbox.settlements = indexSettlements(Object.values(nextById));
        return true;
    }
    return false;
}

// 同步定居点归属与民生派生值。
//
// 关键改动：只在值真正变化时才写入。
// 原先每 tick 无条件写 updatedAtMs（该字段只写不读），使所有 settlement 在每 tick
// 都"被修改"，进而迫使引擎每 tick 全量深克隆 settlements/agents/civilianJobs ——
// 这是主线程克隆开销的主要来源之一。改为条件写入后，未变化的定居点保持对象引用不变。
function syncSettlementOwnership(state, nowMs) {
    const sandbox = state.totalWarSandbox;
    let anyChanged = false;
    Object.values(sandbox.settlements?.byId ?? {}).forEach((settlement) => {
        if (!settlement || Object.isFrozen(settlement)) {
            return;
        }
        const territory = state.territories?.[settlement.territoryId];
        if (!territory) {
            return;
        }

        const nextFactionId = territory.owner ?? settlement.factionId ?? null;
        const nextPopulation = Math.max(0, Number(territory.population) || settlement.population || 0);
        const nextExpansionPressure = calculateExpansionPressure({ ...settlement, population: nextPopulation });

        const factionChanged = settlement.factionId !== nextFactionId;
        const populationChanged = settlement.population !== nextPopulation;
        const pressureChanged = settlement.expansionPressure !== nextExpansionPressure;

        if (factionChanged) {
            settlement.factionId = nextFactionId;
            anyChanged = true;
        }
        if (populationChanged) {
            settlement.population = nextPopulation;
            anyChanged = true;
        }
        if (pressureChanged) {
            settlement.expansionPressure = nextExpansionPressure;
            anyChanged = true;
        }

        // 仅在确有变化时刷新时间戳，避免"时间戳每 tick 变"污染未变化判断。
        if ((factionChanged || populationChanged || pressureChanged) && settlement.updatedAtMs !== nowMs) {
            settlement.updatedAtMs = nowMs;
        }
    });

    Object.values(sandbox.agents?.byId ?? {}).forEach((agent) => {
        const settlement = sandbox.settlements?.byId?.[agent.settlementId];
        if (!settlement) {
            return;
        }
        if (agent.factionId !== settlement.factionId) {
            agent.factionId = settlement.factionId;
        }
        if (agent.territoryId !== settlement.territoryId) {
            agent.territoryId = settlement.territoryId;
        }
        const nextSafety = Math.max(0, Math.min(100, settlement.safety));
        if (agent.needs?.safety !== nextSafety) {
            agent.needs.safety = nextSafety;
        }
    });
    return anyChanged;
}

function completeRunningJobs(state, deltaMs, nowMs) {
    const sandbox = state.totalWarSandbox;
    Object.values(sandbox.civilianJobs?.byId ?? {}).forEach((job) => {
        if (job.status !== CIVILIAN_JOB_STATUSES.RUNNING) {
            return;
        }

        const settlement = sandbox.settlements?.byId?.[job.settlementId];
        if (!settlement) {
            failJob(state, job, nowMs, 'settlement missing');
            return;
        }

        const productivity = getAssignedProductivity(sandbox, job);
        job.progress = Math.min(1, (job.progress ?? 0) + (deltaMs / job.durationMs) * productivity);
        if (job.progress < 1) {
            return;
        }

        completeJob(state, settlement, job, nowMs);
    });
}

function seedSettlementJobs(state, nowMs, settlementJobsIndex) {
    const sandbox = state.totalWarSandbox;
    Object.values(sandbox.settlements?.byId ?? {}).forEach((settlement) => {
        if (!settlement.factionId) {
            return;
        }

        const activeJobs = settlementJobsIndex.get(settlement.id)
            .filter((job) => ACTIVE_JOB_STATUSES.has(job.status));
        if (activeJobs.length >= (settlement.jobCapacity ?? 1)) {
            return;
        }

        const idleAgentIds = getIdleAgentIds(sandbox, settlement.id);
        if (idleAgentIds.length === 0) {
            return;
        }

        const jobType = chooseNextJobType(settlement, sandbox, idleAgentIds);
        const nextId = state.realtime.nextCivilianJobId ?? 1;
        state.realtime.nextCivilianJobId = nextId + 1;
        const job = createCivilianJob({
            id: `civilian_job_${String(nextId).padStart(5, '0')}`,
            type: jobType,
            status: CIVILIAN_JOB_STATUSES.QUEUED,
            factionId: settlement.factionId,
            settlementId: settlement.id,
            territoryId: settlement.territoryId,
            priority: getJobPriority(jobType, settlement),
            durationMs: getJobDuration(jobType, settlement),
            createdAtMs: nowMs,
            metadata: {
                source: 'local_civilian_rules',
            },
        });
        sandbox.civilianJobs.byId[job.id] = job;
        settlementJobsIndex.appendJob(job);
        pushCivilianEvent(sandbox, {
            type: 'civilian_job_queued',
            job,
            settlement,
            nowMs,
            message: `${settlement.name} queued ${job.type}.`,
        });
    });
}

function startQueuedJobs(state, nowMs, settlementJobsIndex) {
    const sandbox = state.totalWarSandbox;
    Object.values(sandbox.settlements?.byId ?? {}).forEach((settlement) => {
        const settlementJobs = settlementJobsIndex.get(settlement.id);
        const runningCount = settlementJobs
            .filter((job) => job.status === CIVILIAN_JOB_STATUSES.RUNNING)
            .length;
        let availableSlots = Math.max(0, (settlement.jobCapacity ?? 1) - runningCount);
        if (availableSlots <= 0) {
            return;
        }

        const queuedJobs = settlementJobs
            .filter((job) => job.status === CIVILIAN_JOB_STATUSES.QUEUED)
            .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0) || (left.createdAtMs ?? 0) - (right.createdAtMs ?? 0));

        for (const job of queuedJobs) {
            if (availableSlots <= 0) {
                break;
            }

            const agentId = chooseAgentForJob(sandbox, settlement.id, job.type);
            if (!agentId) {
                continue;
            }

            const agent = sandbox.agents.byId[agentId];
            job.status = CIVILIAN_JOB_STATUSES.RUNNING;
            job.startedAtMs = nowMs;
            job.assignedAgentIds = [agentId];
            agent.state = job.type === CIVILIAN_JOB_TYPES.REST
                ? CIVILIAN_AGENT_STATES.RESTING
                : CIVILIAN_AGENT_STATES.WORKING;
            agent.jobId = job.id;
            agent.updatedAtMs = nowMs;
            availableSlots -= 1;
        }
    });
}

function completeJob(state, settlement, job, nowMs) {
    const sandbox = state.totalWarSandbox;
    const agents = job.assignedAgentIds
        .map((agentId) => sandbox.agents?.byId?.[agentId])
        .filter(Boolean);

    applyJobResult(settlement, job, agents);
    job.status = CIVILIAN_JOB_STATUSES.COMPLETED;
    job.completedAtMs = nowMs;
    job.progress = 1;
    settlement.expansionPressure = calculateExpansionPressure(settlement);
    settlement.updatedAtMs = nowMs;

    agents.forEach((agent) => {
        agent.state = CIVILIAN_AGENT_STATES.IDLE;
        agent.jobId = null;
        agent.needs.rest = Math.max(0, Math.min(100, agent.needs.rest - (job.type === CIVILIAN_JOB_TYPES.REST ? -18 : 6)));
        agent.updatedAtMs = nowMs;
    });

    pushCivilianEvent(sandbox, {
        type: 'civilian_job_completed',
        job,
        settlement,
        nowMs,
        message: `${settlement.name} completed ${job.type}.`,
    });
}

function failJob(state, job, nowMs, reason) {
    const sandbox = state.totalWarSandbox;
    job.status = CIVILIAN_JOB_STATUSES.FAILED;
    job.completedAtMs = nowMs;
    job.metadata = {
        ...(job.metadata ?? {}),
        failureReason: reason,
    };
    job.assignedAgentIds.forEach((agentId) => {
        const agent = sandbox.agents?.byId?.[agentId];
        if (agent) {
            agent.state = CIVILIAN_AGENT_STATES.IDLE;
            agent.jobId = null;
            agent.updatedAtMs = nowMs;
        }
    });
}

function applyJobResult(settlement, job, agents) {
    const productivity = agents.reduce((sum, agent) => sum + (agent.productivity ?? 1), 0) || 1;
    if (job.type === CIVILIAN_JOB_TYPES.GATHER_FOOD) {
        settlement.storage[RESOURCE_TYPES.FOOD] += Math.round(34 * productivity);
    } else if (job.type === CIVILIAN_JOB_TYPES.GATHER_MATERIALS) {
        settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] += Math.round(28 * productivity);
    } else if (job.type === CIVILIAN_JOB_TYPES.BUILD_HOUSING) {
        settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = Math.max(0, settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] - 20);
        settlement.housingCapacity += 250000;
    } else if (job.type === CIVILIAN_JOB_TYPES.PATROL) {
        settlement.safety = Math.min(100, settlement.safety + 8);
    } else if (job.type === CIVILIAN_JOB_TYPES.REST) {
        agents.forEach((agent) => {
            agent.needs.rest = Math.min(100, agent.needs.rest + 30);
        });
    }
}

function chooseNextJobType(settlement, sandbox, idleAgentIds) {
    const foodTarget = Math.max(80, Math.round(settlement.population / 45000));
    if ((settlement.storage?.[RESOURCE_TYPES.FOOD] ?? 0) < foodTarget) {
        return CIVILIAN_JOB_TYPES.GATHER_FOOD;
    }

    if (settlement.housingCapacity < settlement.population * 1.05) {
        return (settlement.storage?.[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ?? 0) >= 20
            ? CIVILIAN_JOB_TYPES.BUILD_HOUSING
            : CIVILIAN_JOB_TYPES.GATHER_MATERIALS;
    }

    if ((settlement.safety ?? 0) < 68) {
        return CIVILIAN_JOB_TYPES.PATROL;
    }

    const tiredAgent = idleAgentIds
        .map((agentId) => sandbox.agents?.byId?.[agentId])
        .filter(Boolean)
        .some((agent) => (agent.needs?.rest ?? 100) < 45);
    if (tiredAgent) {
        return CIVILIAN_JOB_TYPES.REST;
    }

    return CIVILIAN_JOB_TYPES.GATHER_MATERIALS;
}

function getJobPriority(jobType, settlement) {
    if (jobType === CIVILIAN_JOB_TYPES.GATHER_FOOD) return 80;
    if (jobType === CIVILIAN_JOB_TYPES.BUILD_HOUSING) return 74 + Math.round(settlement.expansionPressure ?? 0);
    if (jobType === CIVILIAN_JOB_TYPES.PATROL) return 70;
    if (jobType === CIVILIAN_JOB_TYPES.REST) return 48;
    return 52;
}

function getJobDuration(jobType, settlement) {
    if (jobType === CIVILIAN_JOB_TYPES.BUILD_HOUSING) {
        return DEFAULT_JOB_DURATION_MS + Math.max(0, 3 - (settlement.industry?.civilian ?? 0)) * 1200;
    }
    if (jobType === CIVILIAN_JOB_TYPES.PATROL) {
        return 9000;
    }
    return DEFAULT_JOB_DURATION_MS;
}

function chooseAgentForJob(sandbox, settlementId, jobType) {
    const candidates = getIdleAgentIds(sandbox, settlementId)
        .map((agentId) => sandbox.agents?.byId?.[agentId])
        .filter(Boolean);

    if (jobType === CIVILIAN_JOB_TYPES.REST) {
        candidates.sort((left, right) => (left.needs?.rest ?? 100) - (right.needs?.rest ?? 100));
    } else {
        candidates.sort((left, right) => (right.productivity ?? 1) - (left.productivity ?? 1) || left.id.localeCompare(right.id));
    }

    return candidates[0]?.id ?? null;
}

function getAssignedProductivity(sandbox, job) {
    const agents = job.assignedAgentIds
        .map((agentId) => sandbox.agents?.byId?.[agentId])
        .filter(Boolean);
    if (agents.length === 0) {
        return 1;
    }

    return agents.reduce((sum, agent) => sum + (agent.productivity ?? 1), 0) / agents.length;
}

function getIdleAgentIds(sandbox, settlementId) {
    return (sandbox.agents?.bySettlementId?.[settlementId] ?? [])
        .map((agentId) => sandbox.agents?.byId?.[agentId])
        .filter((agent) => agent?.state === CIVILIAN_AGENT_STATES.IDLE && !agent.jobId)
        .map((agent) => agent.id);
}

/**
 * 一次性把 jobs 按 settlement 分组，供本 tick 的 seed/start 阶段复用。
 * 取代“每个 settlement 都全扫一遍 jobs”的 O(settlements × jobs) 模式。
 * 调用方新增 job 时需通过 appendJob 同步维护，保证与本 tick 状态一致。
 */
function createSettlementJobsIndex(sandbox) {
    const jobsBySettlementId = new Map();
    Object.values(sandbox.civilianJobs?.byId ?? {}).forEach((job) => {
        if (!job?.settlementId) {
            return;
        }

        const bucket = jobsBySettlementId.get(job.settlementId);
        if (bucket) {
            bucket.push(job);
        } else {
            jobsBySettlementId.set(job.settlementId, [job]);
        }
    });

    return {
        get(settlementId) {
            return jobsBySettlementId.get(settlementId) ?? [];
        },
        appendJob(job) {
            if (!job?.settlementId) {
                return;
            }

            const bucket = jobsBySettlementId.get(job.settlementId);
            if (bucket) {
                bucket.push(job);
            } else {
                jobsBySettlementId.set(job.settlementId, [job]);
            }
        },
    };
}

function calculateExpansionPressure(settlement) {
    if (!settlement.population || !settlement.housingCapacity) {
        return 0;
    }
    return Math.max(0, Math.min(100, Math.round((settlement.population / settlement.housingCapacity) * 100) - 75));
}

function pushCivilianEvent(sandbox, event) {
    const nextId = `${event.type}:${event.job.id}:${event.nowMs}`;
    const payload = {
        id: nextId,
        type: event.type,
        jobId: event.job.id,
        jobType: event.job.type,
        settlementId: event.settlement.id,
        territoryId: event.settlement.territoryId,
        factionId: event.settlement.factionId,
        occurredAtMs: event.nowMs,
        message: event.message,
    };
    sandbox.civilianEvents.recent = [payload, ...(sandbox.civilianEvents?.recent ?? [])].slice(0, CIVILIAN_EVENT_LIMIT);
}

function trimCivilianJobs(sandbox) {
    const jobs = Object.values(sandbox.civilianJobs?.byId ?? {})
        .sort((left, right) => (right.completedAtMs ?? right.createdAtMs ?? 0) - (left.completedAtMs ?? left.createdAtMs ?? 0));
    const retained = jobs.slice(0, CIVILIAN_JOB_RETAIN_LIMIT);
    sandbox.civilianJobs = indexCivilianJobs(retained);
}

function refreshCivilianIndexes(sandbox) {
    sandbox.settlements = indexSettlements(Object.values(sandbox.settlements?.byId ?? {}));
    sandbox.agents = indexCivilianAgents(Object.values(sandbox.agents?.byId ?? {}));
    sandbox.civilianJobs = indexCivilianJobs(Object.values(sandbox.civilianJobs?.byId ?? {}));
}
