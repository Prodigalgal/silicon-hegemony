import { civilResearchPriority } from '../ai/strategy/civilResearchPriority.js';
import { localCivicReview } from './realtime/localCivicReview.js';
import {
    cloneState,
    cloneStateForDecision,
    cloneStateForRealtimeTick,
    cloneStateLight,
    finalizeDecisionRenderRoot,
    finalizeTickRenderRoot,
} from './realtime/realtimeStateSnapshots.js';
import {
    checkForEliminatedFactions,
    checkWinCondition,
    ensureRealtimeState,
    refreshAiOperationLists,
    updateFactionTotals,
} from './realtime/realtimeState.js';
import {
    buildCameraHint,
    getWorldEventRevisionSignature,
    queueWorldEvent,
    refreshHotspots,
} from './realtime/realtimeWorldEvents.js';
import { buildRealtimeTickPlan, getEffectiveDelta } from './realtime/realtimeTickChanges.js';
import { formatSimDay, getOperationIdsByStatus } from './realtime/realtimeSelectors.js';
import {
    processActionPointTicks,
    processEconomyTicks,
    processFormationApTicks,
    processResearchTicks,
    processSupplyTicks,
} from './realtime/realtimeEconomy.js';
import { applyDiplomaticAction, processDiplomacyTick } from './realtime/realtimeDiplomacy.js';
import { advanceCivicTradePolicies } from '../game/civicTradePolicy.js';
import { processCivilianSimulation, processTotalWarSandboxMissions } from './realtime/realtimeMissionTick.js';
import { completeFinishedJobs, retireLegacyJobs, startQueuedJobs } from './realtime/realtimeOperations.js';
import { updateAiEligibility } from '../ai/runtime/realtimeAiEligibility.js';
import { trimRealtimeRetainedState } from './realtime/realtimeRetention.js';
import { AI_COOLDOWN_MS, PLAYER_CONTROL_GUARD_REASON } from './realtime/realtimeConstants.js';
import {
    appendAiMissionDecisionRecord,
    appendMcpImmediateActions,
    applyAiResearchSelection,
    applyMemoryPatch,
    buildPlayerDecision,
    createAiDecisionRecord,
    createAiFailureRecord,
    finalizeAiDecisionRecord,
} from './realtime/realtimeDecisionRecords.js';
import { admitOperationProposalBatch, normalizeDecisionToBatch } from './AdmissionController.js';
import { handleDiplomaticResponses } from '../game/actionHandlers/index.js';
import { submitAiCommandIntents, submitPlayerMissionActions } from './realtime/realtimeCommandSubmission.js';
import { normalizeAiCommandIntents, readAiCommandIntents } from '../game/aiCommandIntentAdapter.js';
import { queueAdmissionEvents, queueAiMissionEvents } from './realtime/realtimeDecisionEvents.js';
import { ACTION_TYPES } from '../game/constants.js';
import { collectFormationStanceIntents } from '../game/formations/formationManagement.js';
import { splitPlayerActionsByCommandIntent } from '../game/playerCommandIntentAdapter.js';
import { deployPlayerEntity, submitPlayerDirectActions } from './realtime/realtimePlayerDeployment.js';
import { applySandboxGodModeInjection } from './realtime/realtimeSandboxGodMode.js';
import { queuePlayerAdmissionEvents, queuePlayerDirectActionEvents, queuePlayerMissionEvents } from './realtime/realtimePlayerEvents.js';
import { createMissionFromCommandIntent } from '../game/totalWarSandboxMissionSystem.js';
import {
    BROADCAST_CATEGORIES,
    formatShortModelBadge,
    recordBroadcastBubble,
} from '../game/broadcastBubbles.js';
import { recordChronicleDecision, recordChronicleMonologue } from '../game/matchChronicleAnalytics.js';
import { applyAiDiplomaticCables } from '../game/diplomaticCables.js';
import { pruneExpiredCognitiveOps } from '../game/cognitiveWarfare.js';
import { processTheaterStaffTick } from '../game/theaterStaffSystem.js';
import { processTheaterEventsTick } from '../game/theaterEventsSystem.js';
import { ensureSovereigntyField } from '../game/sovereignty/sovereigntyField.js';
import { ensureWorldSites, syncDerivedTerritoriesAndSitesFromSovereignty } from '../game/sovereignty/worldSites.js';
import { restoreAirfieldParking } from '../game/missions/airNaval/airfieldParking.js';
import { reconcileWorldSiteMissileLaunchers } from '../game/strategicLauncherSites.js';
import { ensureFormationSpatialCoordinates } from '../game/sovereignty/spatialFormationSystem.js';
import { hasTacticalTileMap } from '../game/tactical/tacticalTileState.js';
import { advanceTacticalRailLogistics } from '../game/tactical/tacticalRailLogistics.js';
import { advanceTacticalProvinceFounding } from '../game/tactical/tacticalProvinceFounding.js';
import { advanceArmyProductionQueues } from '../game/formations/armyProductionSystem.js';
import { ensureBattlefieldSimulation, getBattlefieldSimulation } from '../game/battlefield/battlefieldRegistry.js';
import { paintSovereigntyFromBattlefield } from '../game/battlefield/sovereigntyPainter.js';
import { stepTacticalDoctrineCoordinator } from '../ai/strategy/tacticalDoctrineCoordinator.js';
import { stepAutonomousSettlementSupply } from '../game/battlefield/logistics/settlementSupplyOrders.js';
import { processRebellionSchismTick } from '../game/battlefield/rebellionSchismSystem.js';
import { ensureAllFactionsEraState, stepAutonomousEraProgression } from '../game/eraProgressionSystem.js';
import { stepWorldDirector } from '../game/worldDirectorSystem.js';
import { resolveEndpointFactionPlan, resolveFactionPlan } from '../ai/strategy/factionPlanOptions.js';
import { stepStrategicWorldObjectives } from '../game/battlefield/autonomy/autonomyGoals.js';
import { recordEquipmentObjectiveResult } from '../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { strategicPlayerActionError, STRATEGIC_COMMAND_REQUIRED,
    usesStrategicCommand } from '../game/battlefield/autonomy/strategicCommandPolicy.js';

export { PLAYER_CONTROL_GUARD_REASON } from './realtime/realtimeConstants.js';
export { REALTIME_RETENTION_LIMITS } from './realtime/realtimeConstants.js';
export { calculateFactionEconomyBreakdown } from './realtime/realtimeEconomy.js';

function processFormationStanceAutonomy(state) {
  Object.keys(state?.factions || {}).forEach((factionId) => {
    const intents = collectFormationStanceIntents(state, factionId);
    if (intents.length > 0) {
      submitAiCommandIntents(state, factionId, intents, {
        reasoningSummary: '军团战术姿态自动接敌',
      });
      refreshAiOperationLists(state, factionId);
    }
  });
}

export class RealtimeSimulationEngine {
  initializeState(currentState) {
    const state = cloneState(currentState);
    ensureRealtimeState(state);
    ensureAllFactionsEraState(state);
    retireLegacyJobs(state);
    if (state.campaignMap && (!hasTacticalTileMap(state) || state.pixelSandboxEnabled)) {
      ensureSovereigntyField(state);
      ensureWorldSites(state);
      reconcileWorldSiteMissileLaunchers(state);
      if (!hasTacticalTileMap(state)) {
        ensureFormationSpatialCoordinates(state);
      }
      if (state.pixelSandboxEnabled) {
        restoreAirfieldParking(state);
        const bfSim = ensureBattlefieldSimulation(state);
        if (bfSim) {
          state.battlefieldSummary = bfSim.buildSummarySnapshot();
          updateFactionTotals(state);
        }
      }
    }
    queueWorldEvent(state, {
      category: 'system',
      severity: 'info',
      watchPriority: 36,
      dedupeKey: 'system:realtime_started',
      title: '实时制模拟启动',
      summary: '本局已进入 AI 看海实时沙盘，回合制入口已停用。',
    });
    refreshHotspots(state);
    return state;
  }

  advanceSimulation(currentState, deltaMs, { battlefieldAlreadyAdvanced = false } = {}) {
    const previewEffectiveDelta = getEffectiveDelta(currentState, deltaMs);
    const tickPlan = buildRealtimeTickPlan(currentState, previewEffectiveDelta);
    const territoryStateMayChange = tickPlan.territoryStateMayChange;
    const state = cloneStateForRealtimeTick(currentState, previewEffectiveDelta, tickPlan);
    ensureRealtimeState(state);

    if (state.gameStatus === 'finished' || state.isPaused) {
      finalizeTickRenderRoot(state);
      return state;
    }

    const effectiveDelta = getEffectiveDelta(state, deltaMs);
    if (effectiveDelta <= 0) {
      finalizeTickRenderRoot(state);
      return state;
    }

    state.simulationTimeMs += effectiveDelta;
    state.turn.number = formatSimDay(state.simulationTimeMs);
    state.turn.phase = 'realtime';
    state.turn.factionId = null;
    const worldEventRevisionBefore = getWorldEventRevisionSignature(state);

    processActionPointTicks(state);
    const formationApRan = processFormationApTicks(state);
    if (formationApRan > 0 && !state.pixelSandboxEnabled) {
      processFormationStanceAutonomy(state);
    }
    advanceCivicTradePolicies(state);
    processEconomyTicks(state);
    processResearchTicks(state);
    processSupplyTicks(state);
    processDiplomacyTick(state, effectiveDelta);
    pruneExpiredCognitiveOps(state, state.simulationTimeMs);
    processTheaterStaffTick(state, state.simulationTimeMs);
    processTheaterEventsTick(state, state.simulationTimeMs);
    processCivilianSimulation(state, effectiveDelta);
    processTotalWarSandboxMissions(state, effectiveDelta);
    if (hasTacticalTileMap(state)) {
      advanceTacticalRailLogistics(state, effectiveDelta, state.simulationTimeMs);
      advanceTacticalProvinceFounding(state, effectiveDelta, state.simulationTimeMs);
    }
    let rebellionSpawned = false;
    let sovereigntyChanged = false;
    if (state.pixelSandboxEnabled) {
      const bfSim = ensureBattlefieldSimulation(state);
      if (bfSim) {
        const sovRevBefore = state.sovereigntyField?.revision ?? 0;
        if (!battlefieldAlreadyAdvanced && !bfSim.isDrivenByRenderLoop()) {
          bfSim.advance(effectiveDelta / 1000, state);
        }
        bfSim.flushDeferredStateWrites(state);
        const sitesChanged = stepStrategicWorldObjectives(bfSim, state);
        if (sitesChanged || (state.sovereigntyField?.revision ?? 0) !== sovRevBefore) {
          sovereigntyChanged = true;
          // 建筑被毁或修复导致主权场收缩/扩张时，确保派生省域状态同样同步更新（若本拍 territories 处于冻结态先浅拷贝可变副本）
          if (state.territories && (state.territories === currentState.territories || Object.isFrozen(state.territories)
            || Object.values(state.territories).some((t) => t && Object.isFrozen(t)))) {
            const nextTerritories = {};
            for (const tid in state.territories) {
              if (!Object.hasOwn(state.territories, tid)) continue;
              const t = state.territories[tid];
              nextTerritories[tid] = t ? { ...t } : t;
            }
            state.territories = nextTerritories;
          }
          syncDerivedTerritoriesAndSitesFromSovereignty(state, state.simulationTimeMs ?? 0);
        }
        stepAutonomousSettlementSupply(bfSim, state);
        stepTacticalDoctrineCoordinator(bfSim, state);
        const spawnedRebels = processRebellionSchismTick(state, bfSim, effectiveDelta);
        if (spawnedRebels.length > 0) {
          rebellionSpawned = true;
        }
        const eraAdvances = stepAutonomousEraProgression(state, bfSim);
        if (eraAdvances.length > 0) {
          rebellionSpawned = true;
        }
        const directorRes = stepWorldDirector(state, bfSim);
        if (directorRes?.coalition?.formed || directorRes?.coalition?.dissolved) {
          rebellionSpawned = true;
        }
        if (bfSim.simTimeSec - bfSim._lastPaintAtSec >= 0.35) {
          bfSim._lastPaintAtSec = bfSim.simTimeSec;
          paintSovereigntyFromBattlefield(bfSim, state);
        }
        if (
          rebellionSpawned
          || sovereigntyChanged
          || !state.battlefieldSummary
          || state.battlefieldSummary.revision !== bfSim.summaryRevision
          || bfSim.simTimeSec - (state.battlefieldSummary.simTimeSec ?? -1) >= 0.5
        ) {
          state.battlefieldSummary = bfSim.buildSummarySnapshot();
        }
      }
    } else {
      stepAutonomousEraProgression(state, null);
    }
    advanceArmyProductionQueues(state, effectiveDelta, state.simulationTimeMs, (goalId, success) => {
      const sim = getBattlefieldSimulation(state.battlefieldSessionId);
      if (sim) recordEquipmentObjectiveResult(sim, goalId, success);
    });
    completeFinishedJobs(state);
    startQueuedJobs(state);
    if (territoryStateMayChange || rebellionSpawned || sovereigntyChanged) {
      updateFactionTotals(state);
      checkForEliminatedFactions(state);
      checkWinCondition(state);
    }
    updateAiEligibility(state);
    if (territoryStateMayChange || rebellionSpawned || sovereigntyChanged || worldEventRevisionBefore !== getWorldEventRevisionSignature(state)) {
      refreshHotspots(state);
    }
    trimRealtimeRetainedState(state);
    finalizeTickRenderRoot(state);

    return state;
  }

  markAiThinking(currentState, factionId, meta = null) {
    // 只改 aiStates 里的单条记录：深克隆 aiStates 与 realtime，worldEvents 浅克隆备用，
    // 其余（含 1.8 万实体）按引用共享，避免无谓的整状态深克隆。
    // worldEvents 必须深克隆：_queueWorldEvent 会在 dedupe 命中时原地改已有事件的
    // repeatCount/lastOccurredAtMs，浅克隆会让这些写入泄漏到输入状态。
    const state = cloneStateLight(currentState, {
      deep: ['aiStates', 'realtime', 'worldEvents'],
    });
    ensureRealtimeState(state);
    const aiState = state.aiStates[factionId];
    if (!aiState) return state;
    aiState.status = 'thinking';
    aiState.queuePosition = null;
    aiState.startedThinkingAtMs = state.simulationTimeMs ?? 0;
    aiState.lastError = null;
    aiState.activeRequest = meta
      ? {
          source: meta.source || 'llm',
          model: meta.model || null,
          providerLabel: meta.providerLabel || null,
          reasoningEffort: meta.reasoningEffort || null,
          startedAtWallMs: meta.startedAtWallMs ?? Date.now(),
          stage: meta.stage || (meta.source === 'llm' ? 'building_prompt' : 'local_rule'),
          attempt: meta.attempt ?? 1,
          maxAttempts: meta.maxAttempts ?? 5,
          reasoningChars: meta.reasoningChars ?? 0,
          contentChars: meta.contentChars ?? 0,
          livePreview: meta.livePreview || '',
          retryReason: meta.retryReason || null,
        }
      : null;
    return state;
  }

  markAiFailure(currentState, factionId, errorMessage = 'LLM 调用失败。') {
    // 改动范围：aiStates、aiDecisionRecords、worldEvents、hotspots（均为顶层容器）。
    // 实体/地块/定居点等大对象按引用共享，避免整状态深克隆造成长任务。
    const state = cloneStateLight(currentState, {
      deep: ['aiStates', 'aiDecisionRecords', 'realtime', 'worldEvents', 'log', 'matchChronicle', 'broadcastBubbles'],
    });
    ensureRealtimeState(state);
    const aiState = state.aiStates[factionId];
    if (!aiState) return state;
    aiState.status = 'cooldown';
    aiState.queuePosition = null;
    aiState.cooldownUntilMs = (state.simulationTimeMs ?? 0) + AI_COOLDOWN_MS;
    aiState.lastError = errorMessage;
    aiState.lastDecisionSource = 'error';
    aiState.activeRequest = null;
    const decisionRecordId = createAiFailureRecord(state, factionId, errorMessage);
    recordChronicleDecision(state, factionId, { source: 'error', failed: true });
    queueWorldEvent(state, {
      category: 'ai',
      severity: 'warning',
      factionIds: [factionId],
      decisionRecordId,
      watchPriority: 58,
      dedupeKey: `ai_failure:${factionId}`,
      title: `${state.factions[factionId]?.name ?? factionId} 思考失败`,
      summary: errorMessage,
    });
    refreshHotspots(state);
    return state;
  }

  submitAiDecision(currentState, factionId, decision, aiMeta = null) {
    if (usesStrategicCommand(currentState)) {
      const faction = currentState.factions?.[factionId];
      if (!faction || currentState.gameStatus === 'finished' || faction.isHuman || faction.isDefeated || faction.eliminated) {
        return faction && aiMeta?.source === 'mcp'
          ? this.rejectMcpPlan(currentState, factionId, aiMeta, 'unauthorized_plan') : currentState;
      }
    }
    const mcpPlan = aiMeta?.source === 'mcp' ? aiMeta.mcpPlan : null;
    const endpointPlan = aiMeta?.endpointPlan;
    if (mcpPlan || endpointPlan) {
      const resolved = mcpPlan ? resolveFactionPlan(currentState, factionId, mcpPlan)
        : resolveEndpointFactionPlan(currentState, factionId, endpointPlan);
      if (!resolved.ok) {
        if (mcpPlan) return this.rejectMcpPlan(currentState, factionId, aiMeta, resolved.code);
        if (resolved.code === 'unauthorized_plan') return currentState;
        return this.markAiFailure(currentState, factionId, resolved.code);
      }
      decision = resolved.decision;
      if (mcpPlan && aiMeta.mcpCommandId && decision.commandIntents) {
        decision.commandIntents = decision.commandIntents.map((order, index) => ({
          ...order, requestId: `${aiMeta.mcpCommandId}:${index}`,
        }));
      }
    }
    const state = cloneStateForDecision(currentState);
    ensureRealtimeState(state);

    const faction = state.factions[factionId];
    if (!faction) {
      finalizeDecisionRenderRoot(state);
      return state;
    }

    const batch = normalizeDecisionToBatch(decision, aiMeta, usesStrategicCommand(state));
    const proposalCountBefore = state.diplomaticProposals?.length ?? 0;
    if (Array.isArray(batch.diplomaticResponses) && batch.diplomaticResponses.length > 0) {
      handleDiplomaticResponses(state, factionId, batch.diplomaticResponses);
    }
    const processedResponses = proposalCountBefore - (state.diplomaticProposals?.length ?? 0);

    const aiCables = decision?.diplomaticCables ?? decision?.diplomatic_cables ?? null;
    const sentCables = applyAiDiplomaticCables(state, factionId, aiCables);

    // 科技不由 Mission 链路执行：若决策带了研究选择且当前空置，直接开始研究。
    // 没有这一步，长局科技产出恒为 0（P9 验收实测发现）。
    const reviewLocalCivic = state.pixelSandboxEnabled && !faction.isHuman && aiMeta?.source === 'local_rule'
      && aiMeta?.recordLocalCivicReview === true && !mcpPlan && !endpointPlan;
    const researchCandidate = reviewLocalCivic && decision?.researchSelection ? civilResearchPriority(state, faction) : null;
    const researchResult = applyAiResearchSelection(state, factionId, decision);

    const decisionRecordId = createAiDecisionRecord(state, factionId, batch);
    const intents = usesStrategicCommand(state) ? readAiCommandIntents(decision) : normalizeAiCommandIntents(decision, factionId);
    const missionResult = submitAiCommandIntents(state, factionId, intents, {
      reasoningSummary: batch.reasoningSummary,
      actor: aiMeta?.source === 'mcp' ? 'mcp' : endpointPlan ? 'endpoint' : 'ai',
    });
    const primaryIntentId = decision?.localPlannerPrimaryIntentId;
    const localPlannerCommitmentAccepted = typeof primaryIntentId === 'string'
      && missionResult.accepted.some(({ intent }) => intent.intentId === primaryIntentId);
    applyMemoryPatch(state, factionId, batch.memoryPatch, batch.reasoningSummary, { localPlannerCommitmentAccepted });
    const result = admitOperationProposalBatch(state, factionId, decision, { decisionRecordId });
    finalizeAiDecisionRecord(state, decisionRecordId, result);
    if (aiMeta?.source === 'mcp') {
      appendMcpImmediateActions(state, decisionRecordId, {
        responseCount: Array.isArray(batch.diplomaticResponses) ? batch.diplomaticResponses.length : 0,
        processedResponses,
        cableCount: Array.isArray(aiCables) ? aiCables.length : 0,
        sentCables,
        researchSelection: decision?.researchSelection,
        researchResult,
        memoryPatch: batch.memoryPatch,
      });
    }
    appendAiMissionDecisionRecord(state, decisionRecordId, missionResult);

    const finalizedRecord = state.aiDecisionRecords?.[decisionRecordId];
    if (finalizedRecord) {
      if (reviewLocalCivic) finalizedRecord.civicReview = localCivicReview({
        missionResult, researchSelection: decision?.researchSelection, researchResult, researchCandidate,
      });
      recordChronicleDecision(state, factionId, {
        source: finalizedRecord.source,
        model: finalizedRecord.model,
        providerLabel: finalizedRecord.providerLabel,
        accepted: finalizedRecord.accepted?.length ?? 0,
        rejected: finalizedRecord.rejected?.length ?? 0,
        deferred: finalizedRecord.deferred?.length ?? 0,
        latencyMs: finalizedRecord.latencyMs,
      });
      if (!faction.isHuman && (finalizedRecord.thinkingTrace || batch.reasoningSummary)) {
        recordChronicleMonologue(state, factionId, {
          decisionRecordId,
          model: finalizedRecord.model ?? batch.aiMeta?.model ?? null,
          providerLabel: finalizedRecord.providerLabel ?? batch.aiMeta?.providerLabel ?? null,
          source: finalizedRecord.source ?? batch.aiMeta?.source ?? 'llm',
          reasoningSummary: batch.reasoningSummary || '',
          thinkingTrace: finalizedRecord.thinkingTrace || aiMeta?.thinkingTrace || decision?.thinkingTrace || '',
          acceptedTypes: [
            ...(finalizedRecord.accepted || []).map((a) => a.operationType).filter(Boolean),
            ...missionResult.accepted.map((m) => m.mission?.type).filter(Boolean),
          ].slice(0, 6),
          timeMs: state.simulationTimeMs ?? 0,
        });
      }
    }

    refreshAiOperationLists(state, factionId);
    queueAdmissionEvents(state, factionId, result, decisionRecordId);
    queueAiMissionEvents(state, factionId, missionResult, decisionRecordId);
    refreshHotspots(state);

    const isAggressiveDecision = result.accepted.some((item) => item.proposal.action.type === ACTION_TYPES.ATTACK)
      || missionResult.accepted.some((item) => (
        item.mission?.type === 'ASSAULT_TERRITORY'
        || item.mission?.type === 'AMPHIBIOUS_ASSAULT'
        || item.mission?.type === 'AIR_SORTIE'
        || item.mission?.type === 'NAVAL_OPERATION'
        || item.mission?.type === 'STRATEGIC_STRIKE'
      ));

    if (!faction.isHuman && batch.reasoningSummary) {
      const targetTerritoryId = missionResult.accepted.find((m) => m.mission?.targetTerritoryId)?.mission?.targetTerritoryId
        || result.accepted.find((item) => item.proposal?.action?.to_territory_id || item.proposal?.action?.target_territory_id)?.proposal?.action?.to_territory_id
        || result.accepted.find((item) => item.proposal?.action?.target_territory_id)?.proposal?.action?.target_territory_id
        || null;
      recordBroadcastBubble(state, {
        factionId,
        territoryId: targetTerritoryId,
        category: isAggressiveDecision ? BROADCAST_CATEGORIES.COMBAT : BROADCAST_CATEGORIES.STRATEGY,
        priority: isAggressiveDecision ? 70 : 64,
        modelBadge: formatShortModelBadge({
          model: finalizedRecord?.model ?? batch.aiMeta?.model,
          providerLabel: finalizedRecord?.providerLabel ?? batch.aiMeta?.providerLabel,
          source: finalizedRecord?.source ?? batch.aiMeta?.source,
        }),
        title: isAggressiveDecision ? '战略宣言' : '内政推演',
        text: batch.reasoningSummary,
      });
    }

    state.thoughtBubble = {
      factionId,
      text: batch.reasoningSummary,
      intent: result.accepted.some((item) => item.proposal.action.type === ACTION_TYPES.ATTACK)
        ? 'aggressive'
        : result.accepted.length > 0 || missionResult.accepted.length > 0
          ? 'economic'
      : 'neutral',
      decisionRecordId,
    };

    finalizeDecisionRenderRoot(state);
    return state;
  }

  rejectMcpPlan(currentState, factionId, aiMeta, code) {
    const state = cloneStateLight(currentState, { deep: ['aiStates', 'aiDecisionRecords', 'realtime'] });
    ensureRealtimeState(state);
    const id = createAiDecisionRecord(state, factionId, normalizeDecisionToBatch({}, aiMeta));
    const record = state.aiDecisionRecords[id];
    record.rejected.push({ operationType: 'FACTION_PLAN', reason: code });
    record.status = 'rejected';
    return state;
  }

  submitPlayerOperations(currentState, factionId, actions = [], metadata = {}) {
    const state = cloneStateForDecision(currentState);
    ensureRealtimeState(state);

    const faction = state.factions[factionId];
    if (!faction || !faction.isHuman || (usesStrategicCommand(state) && (faction.isDefeated || faction.eliminated || state.gameStatus === 'finished'))) {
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
      queueWorldEvent(state, {
        category: 'player',
        severity: 'warning',
        factionIds: faction ? [factionId] : [],
        watchPriority: 60,
        dedupeKey: `player_control_guard:${factionId ?? 'missing'}`,
        title: '玩家指令被拒绝',
        summary: PLAYER_CONTROL_GUARD_REASON,
      });
      finalizeDecisionRenderRoot(state);
      return state;
    }

    const refused = [];
    const allowedActions = usesStrategicCommand(state) && Array.isArray(actions) ? actions.filter(action => {
      const reason = strategicPlayerActionError(action);
      if (reason) refused.push({ action, directAction: action ?? {}, reason });
      return !reason;
    }) : actions;
    const { directActions, legacyActions, missionActions } = splitPlayerActionsByCommandIntent(allowedActions, factionId, metadata);
    const totalSubmittedCount = Array.isArray(actions) ? actions.length : 0;
    const summaryMetadata = totalSubmittedCount > 0 && legacyActions.length === 0 && !metadata.reasoningSummary
      ? { ...metadata, reasoningSummary: `玩家提交 ${totalSubmittedCount} 个实时行动指令。` }
      : metadata;
    const directResult = submitPlayerDirectActions(state, factionId, directActions, summaryMetadata);
    directResult.rejected.push(...refused);
    directResult.rejectedReasons.push(...refused.map(({ reason }) => reason));
    const missionResult = submitPlayerMissionActions(state, factionId, missionActions, summaryMetadata);
    const decision = buildPlayerDecision(legacyActions, summaryMetadata);
    const batch = normalizeDecisionToBatch(decision);
    const decisionRecordId = legacyActions.length > 0 || missionActions.length > 0 || directActions.length > 0 || refused.length > 0
      ? createAiDecisionRecord(state, factionId, batch)
      : null;
    const record = state.aiDecisionRecords[decisionRecordId];
    if (record) {
      record.sourceSystem = 'player';
      record.inputSummary = {
        ...record.inputSummary,
        manual: true,
        directActionCount: directActions.length,
        missionIntentCount: missionActions.length,
        runningOperationIds: getOperationIdsByStatus(state, factionId, 'running'),
        queuedOperationIds: getOperationIdsByStatus(state, factionId, 'queued'),
      };
    }

    const result = admitOperationProposalBatch(state, factionId, decision, {
      decisionRecordId,
      updateAiState: false,
    });
    if (decisionRecordId) {
      finalizeAiDecisionRecord(state, decisionRecordId, result);
    }

    if (state.aiDecisionRecords[decisionRecordId]) {
      state.aiDecisionRecords[decisionRecordId].sourceSystem = 'player';
      state.aiDecisionRecords[decisionRecordId].missionIds = missionResult.acceptedMissionIds;
      state.aiDecisionRecords[decisionRecordId].accepted = [
        ...state.aiDecisionRecords[decisionRecordId].accepted,
        ...directResult.acceptedEntityIds.map((entityId) => ({
          proposalId: entityId,
          operationType: ACTION_TYPES.DEPLOY_ENTITY,
          priority: 0,
          entityId,
        })),
        ...directResult.acceptedProductionFocuses.map((productionFocus) => ({
          proposalId: `production_focus:${productionFocus.settlementId}`,
          operationType: productionFocus.operationType ?? ACTION_TYPES.ADJUST_PRODUCTION_FOCUS,
          priority: 0,
          productionFocus,
        })),
        ...(directResult.acceptedFormationOps ?? []).map((formationOp, idx) => ({
          proposalId: `formation_op:${formationOp.type}:${idx + 1}`,
          operationType: formationOp.type,
          priority: 0,
          formationOp,
        })),
        ...(directResult.acceptedDirectOps ?? []).map((directOp, idx) => ({
          proposalId: `direct_op:${directOp.type}:${idx + 1}`,
          operationType: directOp.type,
          priority: 0,
          directOp,
        })),
        ...missionResult.acceptedMissionIds.map((missionId) => ({
          proposalId: missionId,
          operationType: 'MISSION',
          priority: 0,
          missionId,
        })),
      ];
      state.aiDecisionRecords[decisionRecordId].rejected = [
        ...state.aiDecisionRecords[decisionRecordId].rejected,
        ...directResult.rejectedReasons.map((reason, index) => ({
          proposalId: `direct_rejected_${index + 1}`,
          reason,
        })),
        ...missionResult.rejectedReasons.map((reason, index) => ({
          proposalId: `mission_rejected_${index + 1}`,
          reason,
        })),
      ];
      state.aiDecisionRecords[decisionRecordId].status =
        state.aiDecisionRecords[decisionRecordId].accepted.length > 0
          ? 'accepted'
          : state.aiDecisionRecords[decisionRecordId].deferred.length > 0
            ? 'deferred'
            : 'rejected';
      const aiState = state.aiStates?.[factionId];
      if (aiState) {
        aiState.lastAdmissionSummary = {
          accepted: state.aiDecisionRecords[decisionRecordId].accepted.length,
          deferred: state.aiDecisionRecords[decisionRecordId].deferred.length,
          rejected: state.aiDecisionRecords[decisionRecordId].rejected.length,
        };
      }
    }

    refreshAiOperationLists(state, factionId);
    queuePlayerAdmissionEvents(state, factionId, result, decisionRecordId);
    queuePlayerDirectActionEvents(state, factionId, directResult, decisionRecordId);
    queuePlayerMissionEvents(state, factionId, missionResult, decisionRecordId);
    state.playerOperationFeedback = {
      id: decisionRecordId,
      factionId,
      accepted: result.accepted.length
        + missionResult.acceptedMissionIds.length
        + directResult.acceptedEntityIds.length
        + directResult.acceptedProductionFocuses.length
        + (directResult.acceptedFormationOps?.length ?? 0)
        + (directResult.acceptedDirectOps?.length ?? 0),
      deferred: result.deferred.length,
      rejected: result.rejected.length + missionResult.rejectedReasons.length + directResult.rejectedReasons.length,
      acceptedOperationIds: result.accepted.map((item) => item.operationId),
      acceptedMissionIds: missionResult.acceptedMissionIds,
      acceptedEntityIds: directResult.acceptedEntityIds,
      acceptedGoalIds: (directResult.acceptedDirectOps ?? []).map(op => op.goalId).filter(Boolean),
      goalReceipts: (directResult.acceptedDirectOps ?? []).filter(op => op.goalId),
      acceptedProductionFocuses: directResult.acceptedProductionFocuses,
      deferredReasons: result.deferred.map((item) => item.reason),
      rejectedReasons: [
        ...result.rejected.map((item) => item.reason),
        ...directResult.rejectedReasons,
        ...missionResult.rejectedReasons,
      ],
      createdAtMs: state.simulationTimeMs ?? 0,
    };
    refreshHotspots(state);
    finalizeDecisionRenderRoot(state);

    return state;
  }

  submitCommandIntent(currentState, intent, options = {}) {
    // 会创建 Mission 并指派实体，且 createMissionFromCommandIntent 会对 sandbox 做
    // 浅层替换 + 索引重建（missions.byId / entities.byId / entity 记录都会被改写）。
    // 实测轻量克隆会导致输入状态被污染（输入 missions 计数增加），
    // 因此这里保留完整深克隆。优化方向应是把 sandbox 内部容器显式拆分克隆，
    const state = cloneStateForDecision(currentState);
    ensureRealtimeState(state);
    const result = usesStrategicCommand(state) ? { ok: false, errors: [STRATEGIC_COMMAND_REQUIRED] } : createMissionFromCommandIntent(state, intent, {
      createdBy: options.createdBy ?? 'system',
      nowMs: state.simulationTimeMs ?? 0,
    });

    if (result.ok) {
      queueWorldEvent(state, {
        category: 'mission',
        severity: 'notice',
        factionIds: [intent.factionId],
        territoryIds: [result.mission.targetTerritoryId, ...result.mission.sourceTerritoryIds].filter(Boolean),
        watchPriority: 58,
        cameraHint: buildCameraHint(state, [result.mission.targetTerritoryId, ...result.mission.sourceTerritoryIds].filter(Boolean)),
        dedupeKey: `mission_created:${result.mission.id}`,
        title: `${state.factions[intent.factionId]?.name ?? intent.factionId} 创建 Mission`,
        summary: result.mission.intentSummary || result.mission.type,
        details: {
          missionId: result.mission.id,
          missionType: result.mission.type,
          assignedEntityIds: result.mission.assignedEntityIds,
        },
      });
    } else {
      queueWorldEvent(state, {
        category: 'mission',
        severity: 'warning',
        factionIds: [intent?.factionId].filter(Boolean),
        territoryIds: [intent?.targetTerritory, intent?.territoryId,
          ...(Array.isArray(intent?.sourceTerritories) ? intent.sourceTerritories : [])].filter(Boolean),
        watchPriority: 64,
        dedupeKey: `mission_rejected:${intent?.factionId ?? 'missing'}:${state.simulationTimeMs ?? 0}`,
        title: 'Mission 指令被拒绝',
        summary: result.errors.join('; '),
      });
    }

    refreshHotspots(state);
    finalizeDecisionRenderRoot(state);
    return state;
  }

  _ensureRealtimeState(...args) {
    return ensureRealtimeState(...args);
  }

  applyDiplomaticAction(...args) {
    return applyDiplomaticAction(...args);
  }

  _deployPlayerEntity(...args) {
    return deployPlayerEntity(...args);
  }

  applySandboxInjection(currentState, payload = {}) {
    return applySandboxGodModeInjection(currentState, payload);
  }
}
