import { getActiveCommandCount, getAiThinkingCapacity, getAliveFactionIds } from '../../engine/realtime/realtimeSelectors.js';
import { buildAiComputeDataCenterSummariesByFaction, buildAiComputeEligibilityFromSummaries } from './aiComputeReadiness.js';

export function updateAiEligibility(state) {
  const aliveFactionIds = getAliveFactionIds(state);
  const aliveSet = new Set(aliveFactionIds);

  // 单遍结算冷却到期并统计 thinkingCount / readyCount，零 Object.values().filter() 分配
  let thinkingCount = 0;
  let readyCount = 0;
  const aiStates = state.aiStates ?? {};
  const simTimeMs = state.simulationTimeMs ?? 0;
  let nowWallMs = 0;
  for (const key in aiStates) {
    if (!Object.hasOwn(aiStates, key)) continue;
    const aiState = aiStates[key];
    if (!aiState) continue;
    if (!aliveSet.has(aiState.factionId)) {
      aiState.queuePosition = null;
      continue;
    }
    if (aiState.status === 'cooldown' && (aiState.cooldownUntilMs ?? 0) <= simTimeMs) {
      aiState.status = 'idle';
    }
    if (aiState.status === 'thinking') {
      const simThinkingDurationMs = Math.max(0, simTimeMs - (aiState.startedThinkingAtMs ?? 0));
      const wallStartedAtMs = Number(aiState.activeRequest?.startedAtWallMs || 0);
      if (wallStartedAtMs > 0 && nowWallMs === 0) nowWallMs = Date.now();
      const wallThinkingDurationMs = wallStartedAtMs > 0 ? Math.max(0, nowWallMs - wallStartedAtMs) : 0;
      if (simThinkingDurationMs >= 240_000 && (wallStartedAtMs <= 0 || wallThinkingDurationMs >= 165_000)) {
        aiState.status = 'idle';
        aiState.activeRequest = null;
        aiState.startedThinkingAtMs = null;
        aiState.lastError = aiState.lastError || 'AI 思考超时已由引擎自动解锁重排';
      }
    }
    if (aiState.status !== 'idle') {
      aiState.queuePosition = null;
    }
    if (aiState.status === 'thinking') thinkingCount += 1;
    else if (aiState.status === 'ready') readyCount += 1;
  }

  const rawCapacity = getAiThinkingCapacity(state);
  const availableSlots = rawCapacity === Number.POSITIVE_INFINITY
    ? Number.POSITIVE_INFINITY
    : Math.max(0, rawCapacity - thinkingCount - readyCount);

  const idleCandidates = [];
  for (let i = 0; i < aliveFactionIds.length; i += 1) {
    const factionId = aliveFactionIds[i];
    const aiState = aiStates[factionId];
    if (!aiState) continue;
    const faction = state.factions[aiState.factionId];
    if (!faction || faction.isHuman || aiState.status !== 'idle') {
      if (aiState.status === 'idle') aiState.queuePosition = null;
      continue;
    }
    if ((faction.actionPoints ?? 0) < 1) {
      aiState.queuePosition = null;
      continue;
    }
    const hasIncomingOffer = Array.isArray(state.diplomaticProposals)
      && state.diplomaticProposals.some((offer) => offer?.to === aiState.factionId);
    if (!hasIncomingOffer && getActiveCommandCount(state, aiState.factionId) >= (faction.commandQueueCap ?? 4)) {
      aiState.queuePosition = null;
      continue;
    }
    idleCandidates.push(aiState);
  }
  if (idleCandidates.length === 0) return;

  const dataCenterSummariesByFaction = buildAiComputeDataCenterSummariesByFaction(state);
  const candidates = [];
  for (let i = 0; i < idleCandidates.length; i += 1) {
    const aiState = idleCandidates[i];
    const computeEligibility = buildAiComputeEligibilityFromSummaries(
      state,
      aiState,
      dataCenterSummariesByFaction.get(aiState.factionId),
    );
    aiState.aiComputeReadiness = computeEligibility;
    if (computeEligibility.effectiveEligibleAtMs <= simTimeMs) {
      candidates.push({ aiState, computeEligibility });
    } else {
      aiState.queuePosition = null;
    }
  }
  candidates.sort((a, b) => (
    (a.aiState.cooldownUntilMs ?? 0) - (b.aiState.cooldownUntilMs ?? 0)
    || (a.aiState.lastThinkAtMs ?? -1) - (b.aiState.lastThinkAtMs ?? -1)
    || String(a.aiState.factionId).localeCompare(String(b.aiState.factionId))
  ));

  const promoteCount = availableSlots === Number.POSITIVE_INFINITY
    ? candidates.length
    : Math.max(0, availableSlots);
  candidates.slice(0, promoteCount).forEach(({ aiState }) => {
    aiState.status = 'ready';
    aiState.queuePosition = 0;
  });
  candidates.slice(promoteCount).forEach(({ aiState }, idx) => {
    aiState.queuePosition = idx + 1;
  });
}
