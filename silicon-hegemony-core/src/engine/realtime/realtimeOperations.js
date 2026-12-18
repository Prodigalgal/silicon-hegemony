import { validateRealtimeAction } from '../AdmissionController.js';
import { appendDecisionOutcome } from './realtimeDecisionRecords.js';
import { buildCameraHint, queueWorldEvent } from './realtimeWorldEvents.js';
import { actionHandlers } from '../../game/actionHandlers/index.js';
import { ACTION_TYPES } from '../../game/constants.js';
import { strategicOperationError, usesStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';

// Legacy abstract operations do not represent dispatched physical work.
// The simulation owns live sites, deliveries, research and unit assignments;
// those continue independently and must not be restarted on restore.
export function retireLegacyJobs(state) {
  if (!usesStrategicCommand(state)) return;
  let copied = false;
  for (const [jobId, job] of Object.entries(state.jobs ?? {})) {
    if (!['queued', 'running'].includes(job?.status) || !strategicOperationError(job.action)) continue;
    if (!copied) {
      // A newly hydrated host can share frozen subtrees with a checkpoint.
      state.jobs = { ...state.jobs };
      state.operations = { ...state.operations };
      state.factions = { ...state.factions };
      copied = true;
    }
    const operation = state.operations[job.operationId];
    if (state.factions[job.factionId]) {
      const faction = { ...state.factions[job.factionId] };
      const reserved = job.reservedResources ?? operation?.reservedResources ?? {};
      releaseReservedResources(faction, reserved);
      faction.actionPoints = Math.min(faction.actionPointCap ?? Infinity,
        (faction.actionPoints ?? 0) + (reserved.actionPoints ?? 0));
      state.factions[job.factionId] = faction;
    }
    const terminal = { status: 'cancelled', completedAtMs: state.simulationTimeMs ?? 0,
      failureReason: 'strategic_command_migrated' };
    state.jobs[jobId] = { ...job, ...terminal };
    if (operation) state.operations[job.operationId] = { ...operation, ...terminal };
  }
}

export function completeFinishedJobs(state) {
  retireLegacyJobs(state);
  Object.values(state.jobs).forEach((job) => {
    if (job.status !== 'running' || job.endsAtMs > state.simulationTimeMs) {
      return;
    }

    const operation = state.operations[job.operationId];
    const faction = state.factions[job.factionId];
    if (!operation || !faction) {
      job.status = 'failed';
      return;
    }

    releaseReservedResources(faction, job.reservedResources);

    const resourceError = validateCompletionResources(faction, job.reservedResources);
    const validation = validateRealtimeAction(state, job.factionId, job.action);
    if (resourceError || !validation.ok) {
      job.status = 'failed';
      operation.status = 'failed';
      operation.completedAtMs = state.simulationTimeMs;
      const failureReason = resourceError ?? validation.reason;
      const failureDetails = buildOperationEventDetails(state, operation, job);
      failureDetails.failureReason = failureReason;
      appendDecisionOutcome(state, operation.decisionRecordId, {
        operationId: operation.id,
        jobId: job.id,
        status: 'failed',
        reason: failureReason,
        occurredAtMs: state.simulationTimeMs,
        details: failureDetails,
      });
      queueWorldEvent(state, {
        category: 'operation',
        severity: 'warning',
        factionIds: [job.factionId],
        territoryIds: getActionTerritoryIds(job.action),
        operationId: operation.id,
        decisionRecordId: operation.decisionRecordId,
        watchPriority: 64,
        cameraHint: buildCameraHint(state, getActionTerritoryIds(job.action)),
        dedupeKey: `job_failed:${operation.id}`,
        title: `${faction.name} 的 ${job.action.type} 失败`,
        summary: failureReason,
        details: failureDetails,
      });
      return;
    }

    const logLengthBeforeHandler = Array.isArray(state.log) ? state.log.length : 0;
    const handler = actionHandlers[job.action.type];
    if (handler) {
      handler(state, job.factionId, job.action);
    }
    const battleReport = extractBattleReportFromNewLogs(state, logLengthBeforeHandler);

    job.status = 'completed';
    operation.status = 'completed';
    operation.completedAtMs = state.simulationTimeMs;
    const eventDetails = buildOperationEventDetails(state, operation, job, battleReport);
    appendDecisionOutcome(state, operation.decisionRecordId, {
      operationId: operation.id,
      jobId: job.id,
      status: 'completed',
      reason: battleReport?.outcome?.summary || operation.expectedOutcome || operation.reason || 'operation 已结算。',
      occurredAtMs: state.simulationTimeMs,
      details: eventDetails,
    });
    queueAnimation(state, job.factionId, job.action, operation.id);
    queueWorldEvent(state, {
      category: battleReport ? 'battle' : 'operation',
      severity: 'info',
      factionIds: [job.factionId],
      territoryIds: getActionTerritoryIds(job.action),
      operationId: operation.id,
      decisionRecordId: operation.decisionRecordId,
      watchPriority: job.action.type === ACTION_TYPES.ATTACK ? 78 : 44,
      cameraHint: buildCameraHint(state, getActionTerritoryIds(job.action)),
      dedupeKey: `job_completed:${operation.id}`,
      title: battleReport?.title || `${faction.name} 完成 ${job.action.type}`,
      summary: battleReport?.outcome?.summary || operation.reason || 'operation 已结算。',
      details: eventDetails,
    });
  });
}

export function startQueuedJobs(state) {
  retireLegacyJobs(state);
  // 每 tick 只对 jobs/operations 做一次分组，避免在每个 faction 上重复全扫
  // （原实现是 O(factions × (jobs + operations))）。
  const queuedJobsByFaction = new Map();
  Object.values(state.jobs ?? {}).forEach((job) => {
    if (job?.status !== 'queued') {
      return;
    }
    const bucket = queuedJobsByFaction.get(job.factionId);
    if (bucket) {
      bucket.push(job);
    } else {
      queuedJobsByFaction.set(job.factionId, [job]);
    }
  });

  const runningOperationCounts = new Map();
  Object.values(state.operations ?? {}).forEach((operation) => {
    if (operation?.status !== 'running') {
      return;
    }

    runningOperationCounts.set(operation.factionId, (runningOperationCounts.get(operation.factionId) ?? 0) + 1);
  });

  Object.keys(state.factions).forEach((factionId) => {
    const faction = state.factions[factionId];
    const slots = faction.operationSlots ?? 1;
    let runningCount = runningOperationCounts.get(factionId) ?? 0;
    const queuedJobs = queuedJobsByFaction.get(factionId);
    if (!queuedJobs?.length) {
      return;
    }

    queuedJobs.sort((a, b) => {
      const opA = state.operations[a.operationId];
      const opB = state.operations[b.operationId];
      return (opB?.priority ?? 0) - (opA?.priority ?? 0) || a.createdAtMs - b.createdAtMs;
    });

    for (const job of queuedJobs) {
      if (runningCount >= slots) break;
      const operation = state.operations[job.operationId];
      job.status = 'running';
      job.startedAtMs = state.simulationTimeMs;
      job.endsAtMs = state.simulationTimeMs + job.durationMs;
      if (operation) {
        operation.status = 'running';
        operation.startedAtMs = state.simulationTimeMs;
      }
      runningCount += 1;
    }
  });
}

function validateCompletionResources(faction, resources = {}) {
  if ((faction.money ?? 0) < (resources.money ?? 0)) {
    return `结算时资金不足，需要 ${resources.money}。`;
  }
  if ((faction.computing_power ?? 0) < (resources.computingPower ?? 0)) {
    return `结算时算力不足，需要 ${resources.computingPower}。`;
  }
  return null;
}

function releaseReservedResources(faction, resources = {}) {
  faction.reservedMoney = Math.max(0, (faction.reservedMoney ?? 0) - (resources.money ?? 0));
  faction.reservedComputingPower = Math.max(
    0,
    (faction.reservedComputingPower ?? 0) - (resources.computingPower ?? 0),
  );
}

function queueAnimation(state, factionId, action, keyPart) {
  let animationPayload = { type: action.type, factionId, key: `${state.simulationTimeMs}-${factionId}-${keyPart}` };

  if (action.type === ACTION_TYPES.ATTACK || action.type === ACTION_TYPES.MOVE || action.type === ACTION_TYPES.MOVE_SUPPLY) {
    animationPayload.from = action.from_territory_id;
    animationPayload.to = action.to_territory_id;
  } else if ([
    ACTION_TYPES.RECRUIT,
    ACTION_TYPES.BUILD_FACTORY,
    ACTION_TYPES.BUILD_FORTIFICATION,
    ACTION_TYPES.BUILD_PROPAGANDA_TOWER,
    ACTION_TYPES.PROPAGANDA,
    ACTION_TYPES.SCOUT,
    ACTION_TYPES.LOBBYING,
    ACTION_TYPES.ESPIONAGE,
    ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
    ACTION_TYPES.BUILD_SUPPLY_DEPOT,
    ACTION_TYPES.RECRUIT_GENERAL,
    ACTION_TYPES.MOVE_GENERAL,
    ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
    ACTION_TYPES.CYBER_ATTACK_HEIST,
    ACTION_TYPES.CYBER_ATTACK_DEEPFAKE,
  ].includes(action.type)) {
    animationPayload.target = action.territory_id || action.target_territory_id || action.to_territory_id;
    if ([
      ACTION_TYPES.SCOUT,
      ACTION_TYPES.ESPIONAGE,
      ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
      ACTION_TYPES.CYBER_ATTACK_HEIST,
      ACTION_TYPES.CYBER_ATTACK_DEEPFAKE,
    ].includes(action.type)) {
      const homeTerritory =
        Object.values(state.territories).find((territory) => territory.owner === factionId && territory.is_capital) ||
        Object.values(state.territories).find((territory) => territory.owner === factionId);
      if (homeTerritory) animationPayload.from = homeTerritory.id;
    }
  }

  if (animationPayload.from || animationPayload.target) {
    state.animationQueue.push(animationPayload);
  }
}

export function getActionTerritoryIds(action) {
  return [
    action.territory_id,
    action.target_territory_id,
    action.from_territory_id,
    action.to_territory_id,
  ].filter(Boolean);
}

function extractBattleReportFromNewLogs(state, logLengthBeforeHandler) {
  if (!Array.isArray(state.log) || state.log.length <= logLengthBeforeHandler) {
    return null;
  }

  const newEntryCount = state.log.length - logLengthBeforeHandler;
  const newEntries = state.log.slice(0, newEntryCount);
  const battleEntry = newEntries.find((entry) => entry?.type === 'BATTLE_REPORT' && entry.message);
  return battleEntry?.message ?? null;
}

function buildOperationEventDetails(state, operation, job, battleReport = null) {
  const action = job?.action || operation?.action || {};
  const territoryIds = getActionTerritoryIds(action);
  return {
    operation: {
      id: operation?.id ?? job?.operationId ?? null,
      type: operation?.type ?? action.type ?? null,
      status: operation?.status ?? job?.status ?? null,
      objective: operation?.objective ?? null,
      expectedOutcome: operation?.expectedOutcome ?? null,
      riskSummary: operation?.riskSummary ?? null,
      reason: operation?.reason ?? null,
    },
    job: {
      id: job?.id ?? null,
      status: job?.status ?? null,
      durationMs: job?.durationMs ?? null,
      startedAtMs: job?.startedAtMs ?? null,
      endsAtMs: job?.endsAtMs ?? null,
      completedAtMs: state.simulationTimeMs ?? null,
    },
    action: {
      type: action.type ?? null,
      fromTerritoryId: action.from_territory_id ?? null,
      toTerritoryId: action.to_territory_id ?? null,
      targetTerritoryId: action.target_territory_id ?? action.territory_id ?? null,
    },
    territories: territoryIds.map((territoryId) => ({
      id: territoryId,
      name: state.territories?.[territoryId]?.name ?? territoryId,
      owner: state.territories?.[territoryId]?.owner ?? null,
    })),
    resources: {
      reserved: job?.reservedResources ?? operation?.reservedResources ?? null,
    },
    battleReport,
  };
}
