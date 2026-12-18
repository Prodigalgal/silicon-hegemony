import { createActiveCrisisState, CRISIS_TYPES } from '../../../game/constants.js';
import { queueWorldEvent } from '../realtimeWorldEvents.js';
import { ECONOMY_TICK_MS } from '../realtimeConstants.js';
import { pickWorldEventProfile, resolveWorldEventEra } from '../../../game/worldEventEra.js';
import { listCrisisProfilesForEra } from '../../../game/crisisCatalog.js';
import { ensureBattlefieldSimulation } from '../../../game/battlefield/battlefieldRegistry.js';
import { CHRONICLE_CATEGORIES, recordChronicleMilestone } from '../../../game/matchChronicleAnalytics.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../../game/broadcastBubbles.js';

function deterministicUnitHash(text) {
  let h = 2166136261;
  const s = String(text || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export function advanceGlobalCrisisLifecycle(state, tickMs) {
  if (!state || Object.isFrozen(state)) return;
  if (state.activeCrisis) {
    const baseRemaining = Number(state.activeCrisis.turns_left ?? state.activeCrisis.duration ?? 1);
    const curTicks = (Number(state.activeCrisis.tickProgress) || 0) + 1;
    let nextTurns = baseRemaining;
    let advancedPhase = false;
    if (curTicks >= 3) {
      nextTurns = Math.max(0, baseRemaining - 1);
      advancedPhase = true;
      state.activeCrisis = {
        ...state.activeCrisis,
        tickProgress: 0,
        turns_left: nextTurns,
        duration: nextTurns,
      };
    } else {
      state.activeCrisis = {
        ...state.activeCrisis,
        tickProgress: curTicks,
        turns_left: baseRemaining,
        duration: baseRemaining,
      };
    }
    if (nextTurns <= 0) {
      const endedType = state.activeCrisis.type || state.activeCrisis.id || 'UNKNOWN';
      const endedName = state.activeCrisis.name || CRISIS_TYPES[endedType]?.name || endedType;
      state.activeCrisis = null;
      if (state.realtime) {
        state.realtime.lastCrisisEndedAtMs = tickMs;
      }
      queueWorldEvent(state, {
        category: 'economy',
        severity: 'info',
        dedupeKey: `crisis_ended:${endedType}:${tickMs}`,
        watchPriority: 68,
        title: `危机解除：${endedName}`,
        summary: `全球危机「${endedName}」影响已逐步消退，各国生产与贸易秩序恢复正常。`,
        occurredAtMs: tickMs,
      });
    } else if (advancedPhase && (state.activeCrisis.type || state.activeCrisis.id) === 'THE_AWAKENING') {
      // 旧网苏醒：高工业化战区（>=3 军工）概率触发 15s 短时电网过载停电
      const heavyTerritories = Object.values(state.territories || {})
        .filter((t) => t && !Object.isFrozen(t) && t.owner && (Number(t.factories) || 0) >= 3 && !t.is_blackout);
      if (heavyTerritories.length > 0) {
        const pickIdx = Math.floor(
          deterministicUnitHash(`awakening_blackout:${state.turnSeed || 'seed'}:${tickMs}`) * heavyTerritories.length,
        ) % heavyTerritories.length;
        const targetT = heavyTerritories[pickIdx];
        targetT.is_blackout = true;
        targetT.blackoutUntilMs = tickMs + 15000;
      }
    }
    return;
  }

  // 仅在开局 3 分钟后且距上次危机结束 4 分钟以上才允许触发随机危机，保证前期发育与短时单元测试稳定
  const lastEndedAt = Number(state.realtime?.lastCrisisEndedAtMs) || 0;
  if ((state.simulationTimeMs ?? 0) < 180000 || (tickMs - lastEndedAt) < 240000) {
    return;
  }
  const roll = deterministicUnitHash(`${state.turnSeed || 'seed'}:${state.turn?.number || 1}:${Math.floor(tickMs / ECONOMY_TICK_MS)}`);
  if (roll >= 0.045) return;

  const worldEraId = resolveWorldEventEra(state);
  const profile = pickWorldEventProfile(
    listCrisisProfilesForEra(worldEraId),
    deterministicUnitHash(`crisis_pick:${state.turnSeed || 'seed'}:${tickMs}`),
    state.lastNaturalCrisisId,
  );
  if (!profile) return;
  const pickedType = profile.id;
  const created = createActiveCrisisState(pickedType, tickMs, { worldEraId });
  state.lastNaturalCrisisId = pickedType;
  state.activeCrisis = created;
  if (pickedType === 'ZOMBIE_OUTBREAK' && state.pixelSandboxEnabled) {
    const bfSim = ensureBattlefieldSimulation(state);
    bfSim?.triggerZombieOutbreak?.(state, { createCrisisState: false });
  }
  const anchorT = Object.values(state.territories || {}).find((t) => t?.owner && t?.is_capital)
    || Object.values(state.territories || {}).find((t) => t?.id);
  recordChronicleMilestone(state, {
    dedupeKey: `crisis:${pickedType}:${tickMs}`,
    category: CHRONICLE_CATEGORIES.CRISIS,
    severity: created.severity === 'info' ? 'info' : 'warning',
    title: `全球危机爆发：${created.name}`,
    summary: created.description,
    territoryId: anchorT?.id ?? null,
    timeMs: tickMs,
  });
  if (anchorT?.id) {
    recordBroadcastBubble(state, {
      factionId: anchorT.owner ?? null,
      territoryId: anchorT.id,
      category: BROADCAST_CATEGORIES.CRISIS,
      priority: 94,
      title: `全球事件：${created.name}`,
      text: created.description,
      createdAtMs: tickMs,
    });
  }
  queueWorldEvent(state, {
    category: 'economy',
    severity: created.severity === 'info' ? 'info' : 'warning',
    dedupeKey: `crisis_started:${pickedType}:${tickMs}`,
    watchPriority: 92,
    title: `全球事件爆发：${created.name}`,
    summary: created.description,
    occurredAtMs: tickMs,
  });
}
