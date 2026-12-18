import {
  ACTION_TYPES,
  BASE_ACTION_POINTS,
  CYBER_CONSTANTS,
  REALTIME_RESOURCE_TUNING,
  TAX_RATES,
} from '../game/constants.js';
import { actionHandlers, handleDiplomaticResponses } from '../game/actionHandlers/index.js';
import { calculateFactionTotals } from '../game/utils.js';
import {
  admitOperationProposalBatch,
  normalizeDecisionToBatch,
  validateRealtimeAction,
} from './AdmissionController.js';

const ACTION_POINT_TICK_MS = REALTIME_RESOURCE_TUNING.actionPointTickMs;
const ECONOMY_TICK_MS = REALTIME_RESOURCE_TUNING.economyTickMs;
const SUPPLY_TICK_MS = 30000;
const AI_COOLDOWN_MS = 8000;
const WORLD_EVENT_LIMIT = 80;
const DECISION_RECORD_LIMIT = 40;
const HOTSPOT_LIMIT = 8;
const WORLD_EVENT_DEDUPE_WINDOW_MS = 20000;
export const PLAYER_CONTROL_GUARD_REASON = '玩家指令只能提交给人类控制势力。';

const SEVERITY_WEIGHT = {
  info: 1,
  notice: 2,
  warning: 3,
  important: 4,
  critical: 6,
  era_defining: 8,
};

function cloneState(currentState) {
  return structuredClone(currentState);
}

function clampDelta(deltaMs) {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return 0;
  return Math.min(deltaMs, 60000);
}

function pushLimited(list, item, limit = WORLD_EVENT_LIMIT) {
  const next = Array.isArray(list) ? [item, ...list] : [item];
  return next.slice(0, limit);
}

function appendLimited(list, item, limit = 12) {
  const next = Array.isArray(list) ? [...list, item] : [item];
  return next.slice(-limit);
}

function getAliveFactionIds(state) {
  return Object.keys(state.factions ?? {}).filter((factionId) =>
    Object.values(state.territories ?? {}).some((territory) => territory.owner === factionId),
  );
}

function formatSimDay(simulationTimeMs) {
  return Math.floor((simulationTimeMs ?? 0) / 60000) + 1;
}

function getOperationIdsByStatus(state, factionId, status) {
  return Object.values(state.operations ?? {})
    .filter((operation) => operation.factionId === factionId && operation.status === status)
    .map((operation) => operation.id);
}

function getRunningOperationCount(state, factionId) {
  return getOperationIdsByStatus(state, factionId, 'running').length;
}

function getQueuedOperationCount(state, factionId) {
  return getOperationIdsByStatus(state, factionId, 'queued').length;
}

function getFactionTerritories(state, factionId) {
  return Object.values(state.territories ?? {}).filter((territory) => territory.owner === factionId);
}

function getSeverityWeight(severity) {
  return SEVERITY_WEIGHT[String(severity ?? '').toLowerCase()] ?? 1;
}

function getActionPrimaryTerritoryId(action = {}) {
  return action.to_territory_id
    || action.target_territory_id
    || action.territory_id
    || action.from_territory_id
    || null;
}

function getFactionIncomePerEconomyTick(state, factionId) {
  const faction = state.factions[factionId];
  const taxRate = TAX_RATES[faction?.tax_rate ?? 'MEDIUM']?.rate ?? 1;
  const territoryIncome = getFactionTerritories(state, factionId).reduce((sum, territory) => {
    const satisfactionModifier = 0.5 + ((territory.satisfaction ?? 70) / 100) * 0.75;
    return sum + (territory.money_yield ?? 0) * satisfactionModifier * taxRate;
  }, 0);
  return Math.max(0, Math.floor(territoryIncome * REALTIME_RESOURCE_TUNING.economyIncomeMultiplier));
}

function getFactionComputingPowerPerSupplyTick(state, factionId) {
  return getFactionTerritories(state, factionId).reduce((sum, territory) => {
    return sum + (territory.server_node_level ?? 0) * CYBER_CONSTANTS.CP_PER_NODE_LEVEL;
  }, 0);
}

export class RealtimeSimulationEngine {
  initializeState(currentState) {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);
    this._queueWorldEvent(state, {
      category: 'system',
      severity: 'info',
      watchPriority: 36,
      dedupeKey: 'system:realtime_started',
      title: '实时制模拟启动',
      summary: '本局已进入 AI 看海实时沙盘，回合制入口已停用。',
    });
    this._refreshHotspots(state);
    return state;
  }

  advanceSimulation(currentState, deltaMs) {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);

    if (state.gameStatus === 'finished' || state.isPaused) {
      return state;
    }

    const effectiveDelta = clampDelta(deltaMs) * (state.simulationSpeed ?? 1);
    if (effectiveDelta <= 0) {
      return state;
    }

    state.simulationTimeMs += effectiveDelta;
    state.turn.number = formatSimDay(state.simulationTimeMs);
    state.turn.phase = 'realtime';
    state.turn.factionId = null;

    this._processActionPointTicks(state);
    this._processEconomyTicks(state);
    this._processSupplyTicks(state);
    this._completeFinishedJobs(state);
    this._startQueuedJobs(state);
    this._updateFactionTotals(state);
    this._checkForEliminatedFactions(state);
    this._updateAiEligibility(state);
    this._checkWinCondition(state);
    this._refreshHotspots(state);

    return state;
  }

  markAiThinking(currentState, factionId) {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);
    const aiState = state.aiStates[factionId];
    if (!aiState) return state;
    aiState.status = 'thinking';
    aiState.startedThinkingAtMs = state.simulationTimeMs ?? 0;
    aiState.lastError = null;
    return state;
  }

  markAiFailure(currentState, factionId, errorMessage = 'LLM 调用失败。') {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);
    const aiState = state.aiStates[factionId];
    if (!aiState) return state;
    aiState.status = 'cooldown';
    aiState.cooldownUntilMs = (state.simulationTimeMs ?? 0) + AI_COOLDOWN_MS;
    aiState.lastError = errorMessage;
    const decisionRecordId = this._createAiFailureRecord(state, factionId, errorMessage);
    this._queueWorldEvent(state, {
      category: 'ai',
      severity: 'warning',
      factionIds: [factionId],
      decisionRecordId,
      watchPriority: 58,
      dedupeKey: `ai_failure:${factionId}`,
      title: `${state.factions[factionId]?.name ?? factionId} 思考失败`,
      summary: errorMessage,
    });
    this._refreshHotspots(state);
    return state;
  }

  submitAiDecision(currentState, factionId, decision) {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);

    const faction = state.factions[factionId];
    if (!faction) {
      return state;
    }

    const batch = normalizeDecisionToBatch(decision);
    if (Array.isArray(batch.diplomaticResponses) && batch.diplomaticResponses.length > 0) {
      handleDiplomaticResponses(state, factionId, batch.diplomaticResponses);
    }

    this._applyMemoryPatch(state, factionId, batch.memoryPatch, batch.reasoningSummary);
    const decisionRecordId = this._createAiDecisionRecord(state, factionId, batch);
    const result = admitOperationProposalBatch(state, factionId, decision, { decisionRecordId });
    this._finalizeAiDecisionRecord(state, decisionRecordId, result);

    this._refreshAiOperationLists(state, factionId);
    this._queueAdmissionEvents(state, factionId, result, decisionRecordId);
    this._refreshHotspots(state);

    state.thoughtBubble = {
      factionId,
      text: batch.reasoningSummary,
      intent: result.accepted.some((item) => item.proposal.action.type === ACTION_TYPES.ATTACK)
        ? 'aggressive'
        : result.accepted.length > 0
          ? 'economic'
      : 'neutral',
      decisionRecordId,
    };

    return state;
  }

  submitPlayerOperations(currentState, factionId, actions = [], metadata = {}) {
    const state = cloneState(currentState);
    this._ensureRealtimeState(state);

    const faction = state.factions[factionId];
    if (!faction || !faction.isHuman) {
      state.playerOperationFeedback = {
        id: null,
        factionId,
        accepted: 0,
        deferred: 0,
        rejected: Array.isArray(actions) ? actions.length : 1,
        acceptedOperationIds: [],
        deferredReasons: [],
        rejectedReasons: [PLAYER_CONTROL_GUARD_REASON],
        createdAtMs: state.simulationTimeMs ?? 0,
      };
      this._queueWorldEvent(state, {
        category: 'player',
        severity: 'warning',
        factionIds: faction ? [factionId] : [],
        watchPriority: 60,
        dedupeKey: `player_control_guard:${factionId ?? 'missing'}`,
        title: '玩家指令被拒绝',
        summary: PLAYER_CONTROL_GUARD_REASON,
      });
      return state;
    }

    const decision = this._buildPlayerDecision(actions, metadata);
    const batch = normalizeDecisionToBatch(decision);
    const decisionRecordId = this._createAiDecisionRecord(state, factionId, batch);
    const record = state.aiDecisionRecords[decisionRecordId];
    if (record) {
      record.sourceSystem = 'player';
      record.inputSummary = {
        ...record.inputSummary,
        manual: true,
        runningOperationIds: getOperationIdsByStatus(state, factionId, 'running'),
        queuedOperationIds: getOperationIdsByStatus(state, factionId, 'queued'),
      };
    }

    const result = admitOperationProposalBatch(state, factionId, decision, {
      decisionRecordId,
      updateAiState: false,
    });
    this._finalizeAiDecisionRecord(state, decisionRecordId, result);

    if (state.aiDecisionRecords[decisionRecordId]) {
      state.aiDecisionRecords[decisionRecordId].sourceSystem = 'player';
    }

    this._refreshAiOperationLists(state, factionId);
    this._queuePlayerAdmissionEvents(state, factionId, result, decisionRecordId);
    state.playerOperationFeedback = {
      id: decisionRecordId,
      factionId,
      accepted: result.accepted.length,
      deferred: result.deferred.length,
      rejected: result.rejected.length,
      acceptedOperationIds: result.accepted.map((item) => item.operationId),
      deferredReasons: result.deferred.map((item) => item.reason),
      rejectedReasons: result.rejected.map((item) => item.reason),
      createdAtMs: state.simulationTimeMs ?? 0,
    };
    this._refreshHotspots(state);

    return state;
  }

  _ensureRealtimeState(state) {
    state.gameStatus = state.gameStatus === 'finished' ? 'finished' : 'realtime_running';
    state.simulationTimeMs = state.simulationTimeMs ?? 0;
    state.simulationSpeed = state.simulationSpeed ?? 1;
    state.isPaused = state.isPaused ?? false;
    state.worldEvents = state.worldEvents ?? [];
    state.operations = state.operations ?? {};
    state.jobs = state.jobs ?? {};
    state.aiStates = state.aiStates ?? {};
    state.aiMemories = state.aiMemories ?? {};
    state.aiDecisionRecords = state.aiDecisionRecords ?? {};
    state.hotspots = state.hotspots ?? [];
    state.deferredCandidates = state.deferredCandidates ?? {};
    state.rejectedProposals = state.rejectedProposals ?? {};
    state.playerOperationFeedback = state.playerOperationFeedback ?? null;
    state.realtime = {
      lastActionPointTickMs: 0,
      lastEconomyTickMs: 0,
      lastSupplyTickMs: 0,
      nextOperationId: 1,
      nextJobId: 1,
      nextEventId: 1,
      nextDecisionRecordId: 1,
      maxConcurrentAiThinking: 1,
      ...(state.realtime ?? {}),
    };
    state.turn = {
      number: formatSimDay(state.simulationTimeMs),
      season: 0,
      ...(state.turn ?? {}),
      factionId: null,
      phase: 'realtime',
    };

    Object.values(state.factions ?? {}).forEach((faction, index) => {
      faction.actionPoints = faction.actionPoints ?? BASE_ACTION_POINTS;
      faction.actionPointCap = faction.actionPointCap ?? REALTIME_RESOURCE_TUNING.actionPointCap;
      faction.operationSlots = faction.operationSlots ?? REALTIME_RESOURCE_TUNING.initialOperationSlots;
      faction.commandQueueCap = faction.commandQueueCap ?? REALTIME_RESOURCE_TUNING.commandQueueCap;
      faction.reservedMoney = faction.reservedMoney ?? 0;
      faction.reservedComputingPower = faction.reservedComputingPower ?? 0;

      if (!state.aiStates[faction.id]) {
        state.aiStates[faction.id] = {
          factionId: faction.id,
          status: 'idle',
          cooldownUntilMs: 1500 + index * 1200,
          activeOperationIds: [],
          queuedOperationIds: [],
          lastThinkAtMs: null,
          startedThinkingAtMs: null,
          lastDecisionSummary: '',
          lastError: null,
        };
      }

      state.aiMemories[faction.id] = state.aiMemories[faction.id] ?? {
        longTermGoal: faction.longTermGoal || '',
        shortTermObjective: faction.shortTermObjective || '',
        notes: [],
        updatedAtMs: state.simulationTimeMs ?? 0,
      };
      state.deferredCandidates[faction.id] = state.deferredCandidates[faction.id] ?? [];
      state.rejectedProposals[faction.id] = state.rejectedProposals[faction.id] ?? [];
      this._refreshAiOperationLists(state, faction.id);
    });
  }

  _processActionPointTicks(state) {
    while (state.realtime.lastActionPointTickMs + ACTION_POINT_TICK_MS <= state.simulationTimeMs) {
      state.realtime.lastActionPointTickMs += ACTION_POINT_TICK_MS;
      Object.values(state.factions).forEach((faction) => {
        faction.actionPoints = Math.min(
          faction.actionPointCap ?? REALTIME_RESOURCE_TUNING.actionPointCap,
          (faction.actionPoints ?? 0) + 1,
        );
      });
    }
  }

  _processEconomyTicks(state) {
    while (state.realtime.lastEconomyTickMs + ECONOMY_TICK_MS <= state.simulationTimeMs) {
      state.realtime.lastEconomyTickMs += ECONOMY_TICK_MS;
      Object.keys(state.factions).forEach((factionId) => {
        const income = getFactionIncomePerEconomyTick(state, factionId);
        state.factions[factionId].money += income;
      });
    }
  }

  _processSupplyTicks(state) {
    while (state.realtime.lastSupplyTickMs + SUPPLY_TICK_MS <= state.simulationTimeMs) {
      state.realtime.lastSupplyTickMs += SUPPLY_TICK_MS;
      Object.keys(state.factions).forEach((factionId) => {
        const computingPowerGain = getFactionComputingPowerPerSupplyTick(state, factionId);
        state.factions[factionId].computing_power += computingPowerGain;
      });
    }
  }

  _completeFinishedJobs(state) {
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

      this._releaseReservedResources(faction, job.reservedResources);

      const resourceError = this._validateCompletionResources(faction, job.reservedResources);
      const validation = validateRealtimeAction(state, job.factionId, job.action);
      if (resourceError || !validation.ok) {
        job.status = 'failed';
        operation.status = 'failed';
        operation.completedAtMs = state.simulationTimeMs;
        const failureReason = resourceError ?? validation.reason;
        const failureDetails = this._buildOperationEventDetails(state, operation, job);
        failureDetails.failureReason = failureReason;
        this._appendDecisionOutcome(state, operation.decisionRecordId, {
          operationId: operation.id,
          jobId: job.id,
          status: 'failed',
          reason: failureReason,
          occurredAtMs: state.simulationTimeMs,
          details: failureDetails,
        });
        this._queueWorldEvent(state, {
          category: 'operation',
          severity: 'warning',
          factionIds: [job.factionId],
          territoryIds: this._getActionTerritoryIds(job.action),
          operationId: operation.id,
          decisionRecordId: operation.decisionRecordId,
          watchPriority: 64,
          cameraHint: this._buildCameraHint(state, this._getActionTerritoryIds(job.action)),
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
      const battleReport = this._extractBattleReportFromNewLogs(state, logLengthBeforeHandler);

      job.status = 'completed';
      operation.status = 'completed';
      operation.completedAtMs = state.simulationTimeMs;
      const eventDetails = this._buildOperationEventDetails(state, operation, job, battleReport);
      this._appendDecisionOutcome(state, operation.decisionRecordId, {
        operationId: operation.id,
        jobId: job.id,
        status: 'completed',
        reason: battleReport?.outcome?.summary || operation.expectedOutcome || operation.reason || 'operation 已结算。',
        occurredAtMs: state.simulationTimeMs,
        details: eventDetails,
      });
      this._queueAnimation(state, job.factionId, job.action, operation.id);
      this._queueWorldEvent(state, {
        category: battleReport ? 'battle' : 'operation',
        severity: 'info',
        factionIds: [job.factionId],
        territoryIds: this._getActionTerritoryIds(job.action),
        operationId: operation.id,
        decisionRecordId: operation.decisionRecordId,
        watchPriority: job.action.type === ACTION_TYPES.ATTACK ? 78 : 44,
        cameraHint: this._buildCameraHint(state, this._getActionTerritoryIds(job.action)),
        dedupeKey: `job_completed:${operation.id}`,
        title: battleReport?.title || `${faction.name} 完成 ${job.action.type}`,
        summary: battleReport?.outcome?.summary || operation.reason || 'operation 已结算。',
        details: eventDetails,
      });
    });
  }

  _startQueuedJobs(state) {
    Object.keys(state.factions).forEach((factionId) => {
      const faction = state.factions[factionId];
      const slots = faction.operationSlots ?? 1;
      let runningCount = getRunningOperationCount(state, factionId);
      const queuedJobs = Object.values(state.jobs)
        .filter((job) => job.factionId === factionId && job.status === 'queued')
        .sort((a, b) => {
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

  _updateAiEligibility(state) {
    const thinkingCount = Object.values(state.aiStates).filter((aiState) => aiState.status === 'thinking').length;
    const readyCount = Object.values(state.aiStates).filter((aiState) => aiState.status === 'ready').length;
    if (thinkingCount + readyCount >= (state.realtime.maxConcurrentAiThinking ?? 1)) {
      return;
    }

    const aliveFactionIds = getAliveFactionIds(state);
    const candidate = aliveFactionIds
      .map((factionId) => state.aiStates[factionId])
      .filter(Boolean)
      .sort((a, b) => (a.cooldownUntilMs ?? 0) - (b.cooldownUntilMs ?? 0))
      .find((aiState) => {
        const faction = state.factions[aiState.factionId];
        if (!faction) return false;
        if (faction.isHuman) return false;
        if (aiState.status === 'cooldown' && (aiState.cooldownUntilMs ?? 0) <= state.simulationTimeMs) {
          aiState.status = 'idle';
        }
        if (aiState.status !== 'idle') return false;
        if ((faction.actionPoints ?? 0) < 1) return false;
        return getQueuedOperationCount(state, aiState.factionId) < (faction.commandQueueCap ?? 4);
      });

    if (candidate) {
      candidate.status = 'ready';
    }
  }

  _queueAdmissionEvents(state, factionId, result, decisionRecordId) {
    const factionName = state.factions[factionId]?.name ?? factionId;
    if (result.accepted.length > 0) {
      this._queueWorldEvent(state, {
        category: 'ai',
        severity: 'info',
        factionIds: [factionId],
        decisionRecordId,
        operationId: result.accepted[0]?.operationId,
        territoryIds: result.accepted.flatMap((item) => this._getActionTerritoryIds(item.proposal.action)),
        watchPriority: Math.min(88, 46 + result.accepted.length * 8),
        cameraHint: this._buildCameraHint(
          state,
          result.accepted.flatMap((item) => this._getActionTerritoryIds(item.proposal.action)),
        ),
        dedupeKey: `ai_admitted:${factionId}:${decisionRecordId}`,
        title: `${factionName} 提交 ${result.accepted.length} 个 operation`,
        summary: result.batch.reasoningSummary,
      });
    }
    if (result.deferred.length > 0 || result.rejected.length > 0) {
      this._queueWorldEvent(state, {
        category: 'admission',
        severity: result.rejected.length > 0 ? 'warning' : 'info',
        factionIds: [factionId],
        decisionRecordId,
        territoryIds: [...result.deferred, ...result.rejected].flatMap((item) =>
          this._getActionTerritoryIds(item.proposal?.action ?? {}),
        ),
        watchPriority: result.rejected.length > 0 ? 62 : 48,
        cameraHint: this._buildCameraHint(
          state,
          [...result.deferred, ...result.rejected].flatMap((item) =>
            this._getActionTerritoryIds(item.proposal?.action ?? {}),
          ),
        ),
        dedupeKey: `ai_admission_feedback:${factionId}:${decisionRecordId}`,
        title: `${factionName} 有 proposal 未进入执行队列`,
        summary: `deferred: ${result.deferred.length}, rejected: ${result.rejected.length}`,
      });
    }
  }

  _queuePlayerAdmissionEvents(state, factionId, result, decisionRecordId) {
    const factionName = state.factions[factionId]?.name ?? factionId;
    if (result.accepted.length > 0) {
      this._queueWorldEvent(state, {
        category: 'player',
        severity: 'notice',
        factionIds: [factionId],
        decisionRecordId,
        operationId: result.accepted[0]?.operationId,
        territoryIds: result.accepted.flatMap((item) => this._getActionTerritoryIds(item.proposal.action)),
        watchPriority: Math.min(88, 54 + result.accepted.length * 8),
        cameraHint: this._buildCameraHint(
          state,
          result.accepted.flatMap((item) => this._getActionTerritoryIds(item.proposal.action)),
        ),
        dedupeKey: `player_admitted:${factionId}:${decisionRecordId}`,
        title: `${factionName} 提交 ${result.accepted.length} 个玩家指令`,
        summary: result.batch.reasoningSummary,
      });
    }
    if (result.deferred.length > 0 || result.rejected.length > 0) {
      this._queueWorldEvent(state, {
        category: 'admission',
        severity: result.rejected.length > 0 ? 'warning' : 'info',
        factionIds: [factionId],
        decisionRecordId,
        territoryIds: [...result.deferred, ...result.rejected].flatMap((item) =>
          this._getActionTerritoryIds(item.proposal?.action ?? {}),
        ),
        watchPriority: result.rejected.length > 0 ? 66 : 52,
        cameraHint: this._buildCameraHint(
          state,
          [...result.deferred, ...result.rejected].flatMap((item) =>
            this._getActionTerritoryIds(item.proposal?.action ?? {}),
          ),
        ),
        dedupeKey: `player_admission_feedback:${factionId}:${decisionRecordId}`,
        title: `${factionName} 有玩家指令未进入执行队列`,
        summary: `accepted: ${result.accepted.length}, deferred: ${result.deferred.length}, rejected: ${result.rejected.length}`,
      });
    }
  }

  _buildPlayerDecision(actions, metadata = {}) {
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

  _createAiDecisionRecord(state, factionId, batch) {
    const next = state.realtime.nextDecisionRecordId ?? 1;
    state.realtime.nextDecisionRecordId = next + 1;
    const id = `decision_${String(next).padStart(5, '0')}`;
    const faction = state.factions[factionId];
    const aiState = state.aiStates[factionId];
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
    };
    this._trimDecisionRecords(state);
    return id;
  }

  _createAiFailureRecord(state, factionId, errorMessage) {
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
    this._trimDecisionRecords(state);
    return id;
  }

  _finalizeAiDecisionRecord(state, decisionRecordId, result) {
    const record = state.aiDecisionRecords?.[decisionRecordId];
    if (!record) return;

    record.status = result.accepted.length > 0 ? 'accepted' : result.deferred.length > 0 ? 'deferred' : 'rejected';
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
        rejected: record.rejected.length,
      };
    }
  }

  _appendDecisionOutcome(state, decisionRecordId, outcome) {
    if (!decisionRecordId) return;
    const record = state.aiDecisionRecords?.[decisionRecordId];
    if (!record) return;
    record.outcomes = appendLimited(record.outcomes, outcome, 16);
    record.updatedAtMs = state.simulationTimeMs ?? 0;
    if (outcome.status === 'failed') {
      record.status = 'has_failure';
    } else if (record.operationIds.length > 0) {
      const allDone = record.operationIds.every((operationId) => {
        const status = state.operations?.[operationId]?.status;
        return status === 'completed' || status === 'failed' || status === 'cancelled';
      });
      if (allDone) {
        record.status = 'resolved';
      }
    }
  }

  _trimDecisionRecords(state) {
    const entries = Object.values(state.aiDecisionRecords ?? {})
      .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0));
    entries.slice(DECISION_RECORD_LIMIT).forEach((record) => {
      delete state.aiDecisionRecords[record.id];
    });
  }

  _applyMemoryPatch(state, factionId, patch, summary) {
    const memory = state.aiMemories[factionId] ?? { notes: [] };
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      state.aiMemories[factionId] = {
        ...memory,
        ...patch,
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

  _validateCompletionResources(faction, resources = {}) {
    if ((faction.money ?? 0) < (resources.money ?? 0)) {
      return `结算时资金不足，需要 ${resources.money}。`;
    }
    if ((faction.computing_power ?? 0) < (resources.computingPower ?? 0)) {
      return `结算时算力不足，需要 ${resources.computingPower}。`;
    }
    return null;
  }

  _releaseReservedResources(faction, resources = {}) {
    faction.reservedMoney = Math.max(0, (faction.reservedMoney ?? 0) - (resources.money ?? 0));
    faction.reservedComputingPower = Math.max(
      0,
      (faction.reservedComputingPower ?? 0) - (resources.computingPower ?? 0),
    );
  }

  _queueWorldEvent(state, event) {
    const now = state.simulationTimeMs ?? 0;
    const watchPriority = Number.isFinite(Number(event.watchPriority))
      ? Number(event.watchPriority)
      : getSeverityWeight(event.severity) * 10;
    if (event.dedupeKey) {
      const existing = (state.worldEvents ?? []).find((item) =>
        item.dedupeKey === event.dedupeKey
        && now - (item.lastOccurredAtMs ?? item.timeMs ?? 0) <= WORLD_EVENT_DEDUPE_WINDOW_MS,
      );
      if (existing) {
        existing.lastOccurredAtMs = now;
        existing.repeatCount = (existing.repeatCount ?? 1) + 1;
        existing.watchPriority = Math.max(existing.watchPriority ?? 0, watchPriority);
        if (watchPriority >= (existing.watchPriority ?? 0)) {
          existing.title = event.title ?? existing.title;
          existing.summary = event.summary ?? existing.summary;
          existing.severity = event.severity ?? existing.severity;
          existing.cameraHint = event.cameraHint ?? existing.cameraHint;
          existing.details = event.details ?? existing.details ?? null;
        }
        return existing;
      }
    }

    const id = `event_${String(state.realtime.nextEventId ?? 1).padStart(5, '0')}`;
    state.realtime.nextEventId = (state.realtime.nextEventId ?? 1) + 1;
    const worldEvent = {
      id,
      timeMs: now,
      occurredAtMs: now,
      lastOccurredAtMs: now,
      day: formatSimDay(state.simulationTimeMs),
      category: event.category ?? 'system',
      severity: event.severity ?? 'info',
      factionIds: event.factionIds ?? [],
      territoryIds: event.territoryIds ?? [],
      operationId: event.operationId ?? null,
      decisionRecordId: event.decisionRecordId ?? null,
      sourceSystem: event.sourceSystem ?? event.category ?? 'system',
      watchPriority,
      dedupeKey: event.dedupeKey ?? null,
      cameraHint: event.cameraHint ?? this._buildCameraHint(state, event.territoryIds ?? []),
      repeatCount: 1,
      title: event.title,
      summary: event.summary ?? '',
      details: event.details ?? null,
    };
    state.worldEvents = pushLimited(state.worldEvents, worldEvent);
    state.log.unshift({
      turn: worldEvent.day,
      factionId: worldEvent.factionIds[0],
        message: `[${worldEvent.category}] ${worldEvent.title}${worldEvent.summary ? `：${worldEvent.summary}` : ''}`,
    });
    return worldEvent;
  }

  _buildCameraHint(state, territoryIds = []) {
    const territoryId = territoryIds.find((id) => state.territories?.[id]);
    if (!territoryId) return null;
    const territory = state.territories[territoryId];
    if (!Number.isFinite(territory.longitude) || !Number.isFinite(territory.latitude)) {
      return { territoryId };
    }
    return {
      territoryId,
      longitude: territory.longitude,
      latitude: territory.latitude,
      zoom: 1.6,
    };
  }

  _refreshHotspots(state) {
    const byKey = new Map();
    const addHotspot = (hotspot) => {
      if (!hotspot?.territoryId || !state.territories?.[hotspot.territoryId]) return;
      const territory = state.territories[hotspot.territoryId];
      const key = `${hotspot.category}:${hotspot.territoryId}:${hotspot.factionId ?? 'world'}`;
      const existing = byKey.get(key);
      const next = {
        id: key,
        territoryId: hotspot.territoryId,
        factionId: hotspot.factionId ?? territory.owner ?? null,
        operationId: hotspot.operationId ?? null,
        decisionRecordId: hotspot.decisionRecordId ?? null,
        eventId: hotspot.eventId ?? null,
        category: hotspot.category ?? 'world',
        title: hotspot.title ?? territory.name,
        summary: hotspot.summary ?? '',
        score: hotspot.score ?? 1,
        longitude: territory.longitude,
        latitude: territory.latitude,
        updatedAtMs: state.simulationTimeMs ?? 0,
      };

      if (!existing || next.score > existing.score) {
        byKey.set(key, { ...existing, ...next, score: Math.max(existing?.score ?? 0, next.score) });
      }
    };

    (state.worldEvents ?? []).slice(0, 24).forEach((event) => {
      const territoryId = event.cameraHint?.territoryId || event.territoryIds?.[0];
      const ageMs = Math.max(0, (state.simulationTimeMs ?? 0) - (event.timeMs ?? 0));
      const recency = Math.max(0.25, 1 - ageMs / 120000);
      const score = ((event.watchPriority ?? getSeverityWeight(event.severity) * 10) + getSeverityWeight(event.severity) * 4) * recency;
      addHotspot({
        territoryId,
        factionId: event.factionIds?.[0],
        operationId: event.operationId,
        decisionRecordId: event.decisionRecordId,
        eventId: event.id,
        category: event.category,
        title: event.title,
        summary: event.summary,
        score,
      });
    });

    Object.values(state.operations ?? {})
      .filter((operation) => operation.status === 'running')
      .forEach((operation) => {
        const territoryId = getActionPrimaryTerritoryId(operation.action);
        addHotspot({
          territoryId,
          factionId: operation.factionId,
          operationId: operation.id,
          decisionRecordId: operation.decisionRecordId,
          category: operation.type === ACTION_TYPES.ATTACK ? 'frontline' : 'operation',
          title: operation.objective || operation.type,
          summary: operation.reason || operation.expectedOutcome || '',
          score: operation.type === ACTION_TYPES.ATTACK ? 82 : 52,
        });
      });

    state.hotspots = [...byKey.values()]
      .filter((hotspot) => Number.isFinite(hotspot.longitude) && Number.isFinite(hotspot.latitude))
      .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
      .slice(0, HOTSPOT_LIMIT);
  }

  _queueAnimation(state, factionId, action, keyPart) {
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

  _getActionTerritoryIds(action) {
    return [
      action.territory_id,
      action.target_territory_id,
      action.from_territory_id,
      action.to_territory_id,
    ].filter(Boolean);
  }

  _extractBattleReportFromNewLogs(state, logLengthBeforeHandler) {
    if (!Array.isArray(state.log) || state.log.length <= logLengthBeforeHandler) {
      return null;
    }

    const newEntryCount = state.log.length - logLengthBeforeHandler;
    const newEntries = state.log.slice(0, newEntryCount);
    const battleEntry = newEntries.find((entry) => entry?.type === 'BATTLE_REPORT' && entry.message);
    return battleEntry?.message ?? null;
  }

  _buildOperationEventDetails(state, operation, job, battleReport = null) {
    const action = job?.action || operation?.action || {};
    const territoryIds = this._getActionTerritoryIds(action);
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

  _updateFactionTotals(state) {
    Object.keys(state.factions).forEach((factionId) => {
      const faction = state.factions[factionId];
      Object.assign(faction, calculateFactionTotals(factionId, state.territories));
      this._refreshAiOperationLists(state, factionId);
    });
  }

  _refreshAiOperationLists(state, factionId) {
    const aiState = state.aiStates?.[factionId];
    if (!aiState) return;
    aiState.activeOperationIds = getOperationIdsByStatus(state, factionId, 'running');
    aiState.queuedOperationIds = getOperationIdsByStatus(state, factionId, 'queued');
  }

  _checkForEliminatedFactions(state) {
    Object.keys(state.factions).forEach((factionId) => {
      if (!Object.values(state.territories).some((territory) => territory.owner === factionId)) {
        const faction = state.factions[factionId];
        faction.isDefeated = true;
        const aiState = state.aiStates[factionId];
        if (aiState) aiState.status = 'defeated';
      }
    });
  }

  _checkWinCondition(state) {
    const aliveFactionIds = getAliveFactionIds(state);
    if (aliveFactionIds.length <= 1 && state.gameStatus !== 'finished') {
      state.gameStatus = 'finished';
      state.winner = aliveFactionIds.length === 1 ? state.factions[aliveFactionIds[0]] : null;
      this._queueWorldEvent(state, {
        category: 'system',
        severity: 'critical',
        factionIds: aliveFactionIds,
        title: state.winner ? `${state.winner.name} 取得最终胜利` : '所有势力均已失去控制区',
        summary: '实时制模拟结束。',
      });
    }
  }
}
