import { formatSimDay } from './realtimeSelectors.js';
import { trimDecisionRecords } from './realtimeRetention.js';
import { ensureFactionTechnologyState, selectResearchTechnology } from '../../game/technologySystem.js';
import { pushLimited } from './realtimeWorldEvents.js';

function appendLimited(list, item, limit = 12) {
  const next = Array.isArray(list) ? [...list, item] : [item];
  return next.slice(-limit);
}

export function appendAiMissionDecisionRecord(state, decisionRecordId, missionResult) {
  const record = state.aiDecisionRecords?.[decisionRecordId];
  if (!record) return;

  record.commandIntents = [
    ...(record.commandIntents ?? []),
    ...missionResult.accepted.map((item) => ({
      intentId: item.intent.intentId,
      type: item.intent.type,
      priority: item.intent.priority,
      status: 'accepted',
      missionId: item.mission?.id ?? null,
      reason: item.intent.reason,
    })),
    ...missionResult.rejected.map((item) => ({
      intentId: item.intent.intentId,
      type: item.intent.type,
      priority: item.intent.priority,
      status: 'rejected',
      reason: item.reason,
    })),
  ];
  record.missionIds = [
    ...(record.missionIds ?? []),
    ...missionResult.acceptedMissionIds,
  ];
  record.accepted = [
    ...record.accepted,
    ...missionResult.accepted.map((item) => ({
      proposalId: item.intent.intentId,
      operationType: item.mission ? 'MISSION' : item.intent.type,
      missionType: item.mission?.type ?? item.intent.type,
      missionId: item.mission?.id ?? null,
      ...(item.directResult?.convoy ? { convoyId: item.directResult.convoy.id, transportMode: item.directResult.convoy.mode } : {}),
      ...(item.directResult?.goalId ? { goalId: item.directResult.goalId, revision: item.directResult.goal.revision,
        requestId: item.intent.requestId ?? item.directResult.goal.requestId } : {}),
      status: item.mission?.status ?? item.directResult?.goal?.status ?? (item.directResult?.convoy ? 'dispatched' : 'completed'),
      reason: item.intent.reason,
    })),
  ];
  record.rejected = [
    ...record.rejected,
    ...missionResult.rejected.map((item) => ({
      proposalId: item.intent.intentId,
      operationType: item.intent.type ?? 'MISSION',
      reason: item.reason,
      priority: item.intent.priority,
    })),
  ];
  record.status = record.accepted.length > 0
    ? 'accepted'
    : record.deferred.length > 0
      ? 'deferred'
      : 'rejected';

  const aiState = state.aiStates?.[record.factionId];
  if (aiState) {
    aiState.lastAdmissionSummary = {
      accepted: record.accepted.length,
      deferred: record.deferred.length,
      rejected: record.rejected.length,
    };
  }
}

export function buildPlayerDecision(actions, metadata = {}) {
  const safeActions = Array.isArray(actions) ? actions : [];
  return {
    proposals: safeActions.map((action, index) => ({
      proposalId: `player_${String(index + 1).padStart(2, '0')}`,
      operationType: action.type,
      priority: safeActions.length - index,
      action,
      objective: metadata.objective ?? `执行玩家指令：${action.type}`,
      expectedOutcome: metadata.expectedOutcome ?? '由实时制 job 完成后结算。',
      riskSummary: metadata.riskSummary ?? '玩家手动指令，准入控制负责校验资源、AP、邻接和战区范围。',
      reason: metadata.reason ?? '玩家手动提交。',
    })),
    reasoningSummary: metadata.reasoningSummary ?? `玩家提交 ${safeActions.length} 个实时指令。`,
    memoryPatch: null,
    diplomaticResponses: [],
  };
}

export function createAiDecisionRecord(state, factionId, batch) {
  const next = state.realtime.nextDecisionRecordId ?? 1;
  state.realtime.nextDecisionRecordId = next + 1;
  const id = `decision_${String(next).padStart(5, '0')}`;
  const faction = state.factions[factionId];
  const aiState = state.aiStates[factionId];
  const meta = batch.aiMeta || {};
  const thinkingTrace = typeof meta.thinkingTrace === 'string' ? meta.thinkingTrace.slice(0, 4000) : '';
  const latencyMs = Number.isFinite(meta.latencyMs) ? Math.max(0, Math.round(meta.latencyMs)) : null;
  const source = meta.source || (faction?.isHuman ? 'player' : 'local_rule');
  const proposals = batch.proposals.map((proposal) => ({
    proposalId: proposal.id,
    operationType: proposal.operationType,
    priority: proposal.priority,
    objective: proposal.objective,
    expectedOutcome: proposal.expectedOutcome,
    riskSummary: proposal.riskSummary,
    reason: proposal.reason,
    action: proposal.action,
  }));

  state.aiDecisionRecords[id] = {
    id,
    factionId,
    factionName: faction?.name ?? factionId,
    createdAtMs: state.simulationTimeMs ?? 0,
    updatedAtMs: state.simulationTimeMs ?? 0,
    day: formatSimDay(state.simulationTimeMs),
    status: 'admitting',
    source,
    ...(source === 'mcp' && typeof meta.mcpCommandId === 'string' ? { mcpCommandId: meta.mcpCommandId } : {}),
    ...(source === 'mcp' && typeof meta.mcpBatchKey === 'string' ? { mcpBatchKey: meta.mcpBatchKey } : {}),
    model: meta.model || null,
    providerLabel: meta.providerLabel || null,
    reasoningEffort: meta.reasoningEffort || null,
    latencyMs,
    thinkingTrace,
    fallbackKind: meta.fallbackKind || null,
    fallbackError: meta.fallbackError || null,
    researchSelection: batch.researchSelection || null,
    inputSummary: {
      actionPoints: faction?.actionPoints ?? 0,
      money: faction?.money ?? 0,
      computingPower: faction?.computing_power ?? 0,
      activeOperationIds: aiState?.activeOperationIds ?? [],
      queuedOperationIds: aiState?.queuedOperationIds ?? [],
      recentEventIds: (state.worldEvents ?? []).slice(0, 5).map((event) => event.id),
    },
    reasoningSummary: batch.reasoningSummary,
    memoryPatch: batch.memoryPatch,
    proposals,
    accepted: [],
    deferred: [],
    rejected: [],
    operationIds: [],
    jobIds: [],
    outcomes: [],
    commandIntents: [],
    missionIds: [],
  };

  if (aiState && !faction?.isHuman) {
    aiState.lastThinkAtMs = state.simulationTimeMs ?? 0;
    aiState.lastDecisionSummary = batch.reasoningSummary || '';
    aiState.lastDecisionSource = source;
    aiState.lastModel = meta.model || null;
    aiState.lastProviderLabel = meta.providerLabel || null;
    aiState.lastReasoningEffort = meta.reasoningEffort || null;
    aiState.lastLatencyMs = latencyMs;
    aiState.lastThinkingTrace = thinkingTrace;
    aiState.lastFallbackKind = meta.fallbackKind || null;
    aiState.lastError = meta.fallbackError || null;
    aiState.activeRequest = null;
  }

  trimDecisionRecords(state);
  return id;
}

export function createAiFailureRecord(state, factionId, errorMessage) {
  const next = state.realtime.nextDecisionRecordId ?? 1;
  state.realtime.nextDecisionRecordId = next + 1;
  const id = `decision_${String(next).padStart(5, '0')}`;
  state.aiDecisionRecords[id] = {
    id,
    factionId,
    factionName: state.factions[factionId]?.name ?? factionId,
    createdAtMs: state.simulationTimeMs ?? 0,
    updatedAtMs: state.simulationTimeMs ?? 0,
    day: formatSimDay(state.simulationTimeMs),
    status: 'failed',
    source: 'error',
    model: null,
    providerLabel: null,
    reasoningEffort: null,
    latencyMs: null,
    thinkingTrace: '',
    fallbackKind: null,
    fallbackError: errorMessage,
    researchSelection: null,
    inputSummary: {
      actionPoints: state.factions[factionId]?.actionPoints ?? 0,
      activeOperationIds: state.aiStates[factionId]?.activeOperationIds ?? [],
      queuedOperationIds: state.aiStates[factionId]?.queuedOperationIds ?? [],
    },
    reasoningSummary: '',
    memoryPatch: null,
    proposals: [],
    accepted: [],
    deferred: [],
    rejected: [{ reason: errorMessage }],
    operationIds: [],
    jobIds: [],
    outcomes: [],
    error: errorMessage,
  };
  state.aiStates[factionId].lastDecisionRecordId = id;
  trimDecisionRecords(state);
  return id;
}

export function finalizeAiDecisionRecord(state, decisionRecordId, result) {
  const record = state.aiDecisionRecords?.[decisionRecordId];
  if (!record) return;

  const acceptedCount = result.accepted.length + (result.acceptedMissionIds?.length ?? 0);
  const rejectedCount = result.rejected.length + (result.rejectedReasons?.length ?? 0);
  record.status = acceptedCount > 0 ? 'accepted' : result.deferred.length > 0 ? 'deferred' : 'rejected';
  record.updatedAtMs = state.simulationTimeMs ?? 0;
  record.accepted = result.accepted.map((item) => ({
    proposalId: item.proposal.id,
    operationType: item.proposal.operationType,
    operationId: item.operationId,
    jobId: item.jobId,
    status: item.status,
    reason: item.proposal.reason,
    objective: item.proposal.objective,
  }));
  record.deferred = result.deferred.map((item) => ({
    proposalId: item.proposal?.id,
    operationType: item.proposal?.operationType,
    reason: item.reason,
    priority: item.proposal?.priority,
  }));
  record.rejected = result.rejected.map((item) => ({
    proposalId: item.proposal?.id,
    operationType: item.proposal?.operationType,
    reason: item.reason,
    priority: item.proposal?.priority,
  }));
  record.operationIds = result.accepted.map((item) => item.operationId);
  record.jobIds = result.accepted.map((item) => item.jobId);

  const aiState = state.aiStates?.[record.factionId];
  if (aiState) {
    aiState.lastDecisionRecordId = decisionRecordId;
    aiState.lastAdmissionSummary = {
      accepted: record.accepted.length,
      deferred: record.deferred.length,
      rejected: rejectedCount,
    };
  }
}

export function appendMcpImmediateActions(state, decisionRecordId, {
  responseCount, processedResponses, cableCount, sentCables, researchSelection, researchResult, memoryPatch,
}) {
  const record = state.aiDecisionRecords?.[decisionRecordId];
  if (!record?.mcpCommandId) return;
  const addResults = (type, requested, completed, failureReason) => {
    for (let i = 0; i < completed; i += 1) {
      record.accepted.push({ operationType: type, status: 'completed' });
    }
    for (let i = completed; i < requested; i += 1) {
      record.rejected.push({ operationType: type, reason: failureReason });
    }
  };
  addResults('DIPLOMATIC_RESPONSE', responseCount, processedResponses, '未找到待处理的外交提案。');
  addResults('SEND_CABLE', cableCount, sentCables.length, '电报未送达，请检查收件势力和正文。');
  if (researchSelection) {
    addResults('RESEARCH_SELECTION', 1, researchResult?.ok ? 1 : 0, researchResult?.reason ?? '研究选择未获准。');
  }
  if (memoryPatch?.longTermGoal || memoryPatch?.shortTermObjective) {
    addResults('SET_AI_GOALS', 1, 1, '');
  }
}

export function appendDecisionOutcome(state, decisionRecordId, outcome) {
  if (!decisionRecordId) return;
  const record = state.aiDecisionRecords?.[decisionRecordId];
  if (!record) return;
  const nextRecord = {
    ...record,
    outcomes: appendLimited(record.outcomes, outcome, 16),
    updatedAtMs: state.simulationTimeMs ?? 0,
  };
  if (outcome.status === 'failed') {
    nextRecord.status = 'has_failure';
  } else if (nextRecord.operationIds.length > 0) {
    const allDone = nextRecord.operationIds.every((operationId) => {
      const status = state.operations?.[operationId]?.status;
      return status === 'completed' || status === 'failed' || status === 'cancelled';
    });
    if (allDone) {
      nextRecord.status = 'resolved';
    }
  }
  state.aiDecisionRecords = {
    ...state.aiDecisionRecords,
    [decisionRecordId]: nextRecord,
  };
}

/**
   * 应用 AI 的科技选择。
   *
   * 只在当前没有研究中的科技时生效，避免覆盖已有进度；
   * 选择失败（前置不足等）时静默跳过，不影响同一批其它决策落地。
   */
export function applyAiResearchSelection(state, factionId, decision) {
  const technologyId = decision?.researchSelection;
  if (!technologyId) {
    return;
  }

  const faction = state.factions?.[factionId];
  if (!faction) {
    return;
  }

  const technology = ensureFactionTechnologyState(faction);
  if (technology.researching?.technologyId) {
    return { ok: false, reason: 'research_in_progress' };
  }

  return selectResearchTechnology(faction, technologyId, { state, nowMs: state.simulationTimeMs ?? 0 });
}

export function applyMemoryPatch(state, factionId, patch, summary, { localPlannerCommitmentAccepted = false } = {}) {
  const memory = state.aiMemories[factionId] ?? { notes: [] };
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    const memoryFields = { ...patch };
    if (!localPlannerCommitmentAccepted) {
      delete memoryFields.localPlannerCommitment;
      delete memoryFields.localPlannerUtilityScore;
    }
    state.aiMemories[factionId] = {
      ...memory,
      ...memoryFields,
      notes: Array.isArray(patch.notes) ? patch.notes.slice(-12) : memory.notes ?? [],
      updatedAtMs: state.simulationTimeMs ?? 0,
    };
  } else if (typeof patch === 'string' && patch.trim()) {
    state.aiMemories[factionId] = {
      ...memory,
      notes: pushLimited(memory.notes, patch.trim(), 12).reverse(),
      updatedAtMs: state.simulationTimeMs ?? 0,
    };
  } else if (summary) {
    state.aiMemories[factionId] = {
      ...memory,
      notes: pushLimited(memory.notes, summary, 12).reverse(),
      updatedAtMs: state.simulationTimeMs ?? 0,
    };
  }
}
