import {
    DIPLOMACY_STATES,
    adjustTension,
    declareWar,
    escalateHostilitiesToWar,
    normalizeDiplomacyRoot,
    proposeCeasefire,
} from '../../game/diplomacySystem.js';
import { COALITION_POWER_THRESHOLD } from '../../game/constants.js';
import { resolveGlobalCrisisModifiers } from '../../game/crisisCatalog.js';
import { queueWorldEvent } from './realtimeWorldEvents.js';
import { resolveDiplomacyAndCyberModifiers } from '../../game/unifiedModifiers.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../game/broadcastBubbles.js';
import {
    CHRONICLE_CATEGORIES,
    incrementFactionChronicleStat,
    recordChronicleMilestone,
} from '../../game/matchChronicleAnalytics.js';
import { applyTacticalCeasefireLineOfControl } from '../../game/tactical/tacticalTileCombat.js';

/**
   * 外交 tick：让关系自然演化，而不是纯手动开关。
   *
   * - 和平/紧张关系在没有冲突时缓慢降温（tension 回落）；
   * - 停火窗口到期后自动回到和平，避免关系永久卡在 ceasefire；
   * - 战争关系维持，直到停火或一方被消灭。
   *
   * 这里不主动宣战——宣战是决策，由 AI 规划或玩家触发，
   * tick 只负责"时间带来的变化"。
   */
  /**
   * 从新增的战斗事件推高双方紧张度。
   *
   * 规则：
   * - 常规模拟战斗（没明确攻打方）只轻微升温；
   * - 攻打目标地块的战斗显著升温；
   * - 处于交战状态则维持，不做额外升温（避免无上限膨胀）。
   *
   * 这样"反复挑衅最终导致宣战"成为一条可理解的因果链。
   */
export function applyCombatDiplomacyPressure(state, combatHeadIdBefore) {
  const sandbox = state.totalWarSandbox;
  const recentCombatEvents = sandbox?.combatEvents?.recent ?? [];
  if (combatHeadIdBefore === undefined || recentCombatEvents.length === 0) {
    return;
  }

  // 用队首事件 ID 精确截取本次新增事件（修复旧版 recent.length 达到 80 上限后长度差永远为 0 导致外交冻结的 Bug）
  const newEvents = [];
  for (let i = 0; i < recentCombatEvents.length; i += 1) {
    const ev = recentCombatEvents[i];
    if (!ev || ev.id === combatHeadIdBefore) break;
    newEvents.push(ev);
  }
  if (newEvents.length === 0) {
    return;
  }

  const nowMs = state.simulationTimeMs ?? 0;
  sandbox.diplomacy = normalizeDiplomacyRoot(sandbox.diplomacy);
  newEvents.forEach((event) => {
    if (event.type === 'formation_annihilated') {
      if (event.factionId) incrementFactionChronicleStat(state, event.factionId, 'formationsDestroyed', 1);
      if (event.victimFactionId) incrementFactionChronicleStat(state, event.victimFactionId, 'formationsLost', 1);
      const tName = state.territories?.[event.territoryId]?.name || event.territoryId || '';
      recordChronicleMilestone(state, {
        dedupeKey: `annihilated:${event.targetEntityId || event.id}`,
        category: CHRONICLE_CATEGORIES.COMBAT,
        severity: 'important',
        title: `兵团全歼：${tName || '前线'}`,
        summary: event.message || '一支作战编组在交战中被全歼。',
        factionIds: [event.factionId, event.victimFactionId].filter(Boolean),
        territoryId: event.territoryId ?? null,
        timeMs: nowMs,
      });
      if (event.factionId) {
        recordBroadcastBubble(state, {
          factionId: event.factionId,
          territoryId: event.territoryId ?? null,
          category: BROADCAST_CATEGORIES.COMBAT,
          priority: 82,
          title: '围歼捷报',
          text: event.message || `${tName} 敌军成建制被全歼！`,
          createdAtMs: nowMs,
        });
      }
      queueWorldEvent(state, {
        category: 'combat',
        severity: 'important',
        factionIds: [event.factionId, event.victimFactionId].filter(Boolean),
        territoryIds: [event.territoryId].filter(Boolean),
        watchPriority: 88,
        dedupeKey: `annihilated:${event.targetEntityId || event.id}`,
        title: '部队全歼',
        summary: event.message || '一支作战编组在交战中被全歼。',
        occurredAtMs: nowMs,
      });
    } else if (event.type === 'occupation_changed' && !event.contested && event.factionId) {
      if (!event.isTileCapture || event.stateFlipped) {
        incrementFactionChronicleStat(state, event.factionId, 'territoriesCaptured', 1);
        if (event.previousOwnerId && event.previousOwnerId !== event.factionId) {
          incrementFactionChronicleStat(state, event.previousOwnerId, 'territoriesLost', 1);
        }
      }
      const reg = state.territories?.[event.territoryId];
      if (event.collapsed && (reg?.hubTier >= 3 || reg?.population >= 1500000)) {
        const tName = reg?.name || event.territoryId;
        recordChronicleMilestone(state, {
          dedupeKey: `major_collapse:${event.territoryId}:${Math.floor(nowMs / 15000)}`,
          category: CHRONICLE_CATEGORIES.COMBAT,
          severity: 'warning',
          title: `重镇防线崩塌：${tName}`,
          summary: event.message || `${tName} 守军防线崩溃易手！`,
          factionIds: [event.factionId, event.previousOwnerId].filter(Boolean),
          territoryId: event.territoryId ?? null,
          timeMs: nowMs,
        });
        recordBroadcastBubble(state, {
          factionId: event.factionId,
          territoryId: event.territoryId ?? null,
          category: BROADCAST_CATEGORIES.COMBAT,
          priority: 84,
          title: '突破占领',
          text: `强攻夺占战略重镇 ${tName}，守军防线崩溃！`,
          createdAtMs: nowMs,
        });
      }
    } else if (event.type === 'missile_launched' && event.factionId) {
      incrementFactionChronicleStat(state, event.factionId, 'missilesLaunched', 1);
    } else if (event.type === 'missile_intercepted') {
      const defenderEntityId = event.interceptorEntityIds?.[0] || null;
      const interceptorOwner = defenderEntityId
        ? (sandbox.entities?.byId?.[defenderEntityId]?.factionId ?? null)
        : (state.territories?.[event.territoryId]?.owner ?? null);
      if (interceptorOwner) {
        incrementFactionChronicleStat(state, interceptorOwner, 'missilesIntercepted', 1);
        recordBroadcastBubble(state, {
          factionId: interceptorOwner,
          territoryId: event.territoryId ?? null,
          category: BROADCAST_CATEGORIES.STRIKE,
          priority: 86,
          title: '防空拦截',
          text: `${state.territories?.[event.territoryId]?.name || event.territoryId} 防空网成功拦截来袭 ${event.weaponType || '战略导弹'}！`,
          createdAtMs: nowMs,
        });
      }
      recordChronicleMilestone(state, {
        dedupeKey: `intercept:${event.missionId || event.id}`,
        category: CHRONICLE_CATEGORIES.STRIKE,
        severity: 'notice',
        title: `战略导弹遭防空拦截`,
        summary: event.message || '防空阵列高空锁定并摧毁了来袭弹头。',
        factionIds: [event.factionId, interceptorOwner].filter(Boolean),
        territoryId: event.territoryId ?? null,
        timeMs: nowMs,
      });
    } else if (event.type === 'strategic_impact' && (event.damage ?? 0) > 0) {
      const tName = state.territories?.[event.territoryId]?.name || event.territoryId;
      recordChronicleMilestone(state, {
        dedupeKey: `strike_impact:${event.missionId || event.id}`,
        category: CHRONICLE_CATEGORIES.STRIKE,
        severity: 'warning',
        title: `战略打击命中：${tName}`,
        summary: event.message || `${event.weaponType || '导弹'} 突防命中目标区域。`,
        factionIds: [event.factionId, state.territories?.[event.territoryId]?.owner].filter(Boolean),
        territoryId: event.territoryId ?? null,
        timeMs: nowMs,
      });
      if (event.factionId) {
        recordBroadcastBubble(state, {
          factionId: event.factionId,
          territoryId: event.territoryId ?? null,
          category: BROADCAST_CATEGORIES.STRIKE,
          priority: 85,
          title: '导弹突防',
          text: `${event.weaponType || '战略导弹'} 精确命中 ${tName}！`,
          createdAtMs: nowMs,
        });
      }
    }

    const attackerFactionId = event?.factionId;
    if (!attackerFactionId || !state.factions?.[attackerFactionId]) {
      return;
    }

    // 目标势力从目标微地块原主或目标省归属推断；微地块攻占中立格 (previousOwnerId === null) 绝不误判为攻击同省和平第三方！
    const targetTerritoryId = event?.territoryId;
    const hasExplicitTileOwner = Boolean(event?.tileId && Object.hasOwn(event, 'previousOwnerId'));
    const defenderFactionId = hasExplicitTileOwner
      ? (event.previousOwnerId || event.victimFactionId || null)
      : (event?.previousOwnerId
        || event?.victimFactionId
        || (targetTerritoryId ? state.territories?.[targetTerritoryId]?.owner : null));
    if (!defenderFactionId || defenderFactionId === attackerFactionId || !state.factions?.[defenderFactionId]) {
      return;
    }

    const isDirectHostility = [
      'shot_fired',
      'hit',
      'entity_destroyed',
      'building_damaged',
      'missile_launched',
      'strategic_impact',
      'occupation_changed',
      'formation_annihilated',
    ].includes(event.type);

    if (isDirectHostility) {
      const warRes = escalateHostilitiesToWar(state, attackerFactionId, defenderFactionId, {
        nowMs,
        targetTerritoryId,
        reason: event.type === 'missile_launched' || event.type === 'strategic_impact' ? 'strategic_strike' : 'combat_hostilities',
      });
      if (warRes.ok && warRes.escalated) {
        const atkName = state.factions?.[attackerFactionId]?.name ?? attackerFactionId;
        const defName = state.factions?.[defenderFactionId]?.name ?? defenderFactionId;
        recordDiplomacyEvent(state, {
          type: 'war_declared',
          factionIds: [attackerFactionId, defenderFactionId],
          nowMs,
          title: '全面交战',
          summary: `${atkName} 与 ${defName} 爆发武装冲突，双方正式进入战争状态。`,
        });
      }
      return;
    }

    const atkDipMods = resolveDiplomacyAndCyberModifiers(state, attackerFactionId);
    const defDipMods = resolveDiplomacyAndCyberModifiers(state, defenderFactionId);
    const avgEscControl = Math.min(0.6, ((atkDipMods.escalationControl || 0) + (defDipMods.escalationControl || 0)) * 0.5);
    const pressureDelta = Math.max(2, Math.round(6 * (1 - avgEscControl)));
    const result = adjustTension(state, attackerFactionId, defenderFactionId, pressureDelta, {
      nowMs,
      reason: 'combat_pressure',
    });
    if (result.ok) {
      sandbox.diplomacy.relations[result.relationKey] = result.relation;
    }
  });
}

export function processDiplomacyTick(state, deltaMs) {
  const sandbox = state.totalWarSandbox;
  if (!sandbox) {
    return;
  }

  sandbox.diplomacy = normalizeDiplomacyRoot(sandbox.diplomacy);
  const nowMs = state.simulationTimeMs ?? 0;
  const effectiveDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
  if (effectiveDelta <= 0) {
    return;
  }

  const factionIds = Object.keys(state.factions ?? {});
  if (factionIds.length < 2) {
    return;
  }

  // 每 30 秒评估一次，减少无意义的对象分配。
  const DIPLOMACY_TICK_MS = 30000;
  const lastTickMs = sandbox.diplomacy.lastTickAtMs ?? 0;
  if (lastTickMs + DIPLOMACY_TICK_MS > nowMs) {
    return;
  }
  sandbox.diplomacy.lastTickAtMs = nowMs;

  // 反霸权联合评估（COALITION_POWER_THRESHOLD = 0.6）
  const ownedTerritoryCounts = {};
  let totalOwnedCount = 0;
  Object.values(state.territories ?? {}).forEach((t) => {
    if (t?.owner && state.factions?.[t.owner] && !state.factions[t.owner].isDefeated) {
      ownedTerritoryCounts[t.owner] = (ownedTerritoryCounts[t.owner] || 0) + 1;
      totalOwnedCount += 1;
    }
  });
  const aliveOwnersCount = Object.keys(ownedTerritoryCounts).length;
  let coalitionHegemonId = null;
  if (aliveOwnersCount >= 3 && totalOwnedCount >= 5 && nowMs >= 120000) {
    const sorted = Object.entries(ownedTerritoryCounts).sort((a, b) => b[1] - a[1]);
    const [topId, topCount] = sorted[0] || [];
    const topShare = totalOwnedCount > 0 ? topCount / totalOwnedCount : 0;
    if (topId && topShare >= COALITION_POWER_THRESHOLD) {
      coalitionHegemonId = topId;
      if (state.coalitionTarget !== topId) {
        state.coalitionTarget = topId;
        const hegemonName = state.factions?.[topId]?.name ?? topId;
        const sharePct = Math.round(topShare * 100);
        recordChronicleMilestone(state, {
          dedupeKey: `coalition:${topId}:${Math.floor(nowMs / 60000)}`,
          category: CHRONICLE_CATEGORIES.COALITION,
          severity: 'warning',
          title: `反霸权警报：针对 ${hegemonName}`,
          summary: `${hegemonName} 控制了全球 ${sharePct}% 已归属领土，各国趋于联合制衡！`,
          factionIds: [topId],
          timeMs: nowMs,
        });
        recordBroadcastBubble(state, {
          factionId: topId,
          category: BROADCAST_CATEGORIES.DIPLOMACY,
          priority: 90,
          title: '霸权崛起',
          text: `${hegemonName} 已掌控 ${sharePct}% 领土，全球触发反霸权警戒！`,
          createdAtMs: nowMs,
        });
        queueWorldEvent(state, {
          category: 'diplomacy',
          severity: 'warning',
          factionIds: [topId],
          dedupeKey: `coalition_target:${topId}`,
          watchPriority: 90,
          title: `反霸权警报：针对 ${hegemonName}`,
          summary: `${hegemonName} 控制了全球 ${Math.round(topShare * 100)}% 已归属领土，各国对其警惕度飙升并趋于联合制衡！`,
          occurredAtMs: nowMs,
        });
      }
    } else if (state.coalitionTarget && topShare < 0.50) {
      state.coalitionTarget = null;
    }
  } else if (state.coalitionTarget && aliveOwnersCount < 3) {
    state.coalitionTarget = null;
  }

  const tensionDecayPerTick = 2;
  const crisisTensionDelta = resolveGlobalCrisisModifiers(state).tensionDeltaPerTick ?? 0;
  const events = [];

  for (let left = 0; left < factionIds.length; left += 1) {
    for (let right = left + 1; right < factionIds.length; right += 1) {
      const factionAId = factionIds[left];
      const factionBId = factionIds[right];
      const modA = resolveDiplomacyAndCyberModifiers(state, factionAId);
      const modB = resolveDiplomacyAndCyberModifiers(state, factionBId);
      const avgBuffer = Math.min(0.8, ((modA.diplomacyBuffer || 0) + (modB.diplomacyBuffer || 0)) * 0.5);
      const isRepPenaltyActive = (f) => Boolean(
        f?.reputation_penalty
        && (Number(f.reputation_penalty.turns) || 0) > 0
        && (Number(f.reputation_penalty.value) || 0) < 0,
      );
      const hasRepPenalty = isRepPenaltyActive(state.factions?.[factionAId]) || isRepPenaltyActive(state.factions?.[factionBId]);
      let delta;
      if (coalitionHegemonId && (factionAId === coalitionHegemonId || factionBId === coalitionHegemonId)) {
        delta = 8;
      } else if (coalitionHegemonId) {
        delta = -6;
      } else {
        const effectiveDecay = Math.max(1, Math.round(tensionDecayPerTick * (1 + avgBuffer)));
        delta = hasRepPenalty ? -Math.max(0, effectiveDecay - 2) : -effectiveDecay;
      }
      delta += crisisTensionDelta;
      const result = adjustTension(state, factionAId, factionBId, delta, { nowMs });
      if (!result.ok) {
        continue;
      }

      const previous = sandbox.diplomacy.relations[result.relationKey];
      // 停火到期：回到和平。
      const ceasefireExpired = previous?.state === DIPLOMACY_STATES.CEASEFIRE
        && Number.isFinite(previous.ceasefireUntilMs)
        && previous.ceasefireUntilMs <= nowMs;

      const nextRelation = ceasefireExpired
        ? {
          ...result.relation,
          state: DIPLOMACY_STATES.PEACE,
          ceasefireUntilMs: null,
          lastChangeAtMs: nowMs,
          lastChangeReason: 'ceasefire_expired',
        }
        : result.relation;

      sandbox.diplomacy.relations[result.relationKey] = nextRelation;

      if (ceasefireExpired) {
        events.push({
          type: 'ceasefire_expired',
          factionIds: [factionAId, factionBId],
          occurredAtMs: nowMs,
          reason: 'ceasefire_expired',
        });
      }
    }
  }

  events.forEach((event) => {
    sandbox.diplomacy.recentEvents = [event, ...(sandbox.diplomacy.recentEvents ?? [])].slice(0, 32);
  });
}

/**
   * 外交动作：宣战 / 停火。
   *
   * 作为公开方法供玩家指令与 AI 决策共用，保证两条路径经过同一套状态转移与事件记录。
   * 返回 { ok, reason?, relation?, events }，reason 可读，供 UI 与日志直接展示。
   */
export function applyDiplomaticAction(state, factionId, action = {}) {
  const sandbox = state.totalWarSandbox;
  if (!sandbox) {
    return { ok: false, reason: 'no_sandbox' };
  }

  const targetFactionId = action.targetFactionId ?? action.target_faction_id ?? null;
  if (!state.factions?.[targetFactionId]) {
    return { ok: false, reason: 'unknown_target_faction' };
  }

  const nowMs = state.simulationTimeMs ?? 0;
  sandbox.diplomacy = normalizeDiplomacyRoot(sandbox.diplomacy);
  const actionType = action.type ?? action.diplomaticAction;

  if (actionType === 'DECLARE_WAR') {
    const result = declareWar(state, factionId, targetFactionId, {
      nowMs,
      declaredBy: factionId,
      reason: action.reason ?? 'manual_declaration',
    });
    if (!result.ok) {
      return result;
    }

    sandbox.diplomacy.relations[result.relationKey] = result.relation;
    recordDiplomacyEvent(state, {
      type: result.event.type,
      factionIds: result.event.factionIds,
      nowMs,
      title: '宣战',
      summary: `${state.factions?.[factionId]?.name ?? factionId} 向 ${state.factions?.[targetFactionId]?.name ?? targetFactionId} 宣战。`,
    });
    return { ok: true, relation: result.relation, events: [result.event] };
  }

  if (actionType === 'PROPOSE_CEASEFIRE') {
    const result = proposeCeasefire(state, factionId, targetFactionId, {
      nowMs,
      reason: action.reason ?? 'manual_ceasefire',
    });
    if (!result.ok) {
      return result;
    }

    sandbox.diplomacy.relations[result.relationKey] = result.relation;
    applyTacticalCeasefireLineOfControl(state, factionId, targetFactionId, nowMs);
    recordDiplomacyEvent(state, {
      type: result.event.type,
      factionIds: result.event.factionIds,
      nowMs,
      title: '停火',
      summary: `${state.factions?.[factionId]?.name ?? factionId} 与 ${state.factions?.[targetFactionId]?.name ?? targetFactionId} 达成停火。`,
    });
    return { ok: true, relation: result.relation, events: [result.event] };
  }

  return { ok: false, reason: 'unsupported_diplomatic_action' };
}

/** 把外交变化写进 worldEvents，让 UI 时间线与其他事件统一呈现。 */
function recordDiplomacyEvent(state, { type, factionIds = [], nowMs = 0, title = '', summary = '' } = {}) {
  if (type === 'war_declared') {
    const initiatorId = factionIds[0] ?? null;
    if (initiatorId) {
      incrementFactionChronicleStat(state, initiatorId, 'warsDeclared', 1);
    }
    const existingWars = (state.matchChronicle?.milestones || []).filter((m) => m.category === CHRONICLE_CATEGORIES.WAR).length;
    recordChronicleMilestone(state, {
      dedupeKey: `war:${[...factionIds].sort().join('_')}:${Math.floor(nowMs / 10000)}`,
      category: CHRONICLE_CATEGORIES.WAR,
      severity: 'warning',
      title: existingWars === 0 ? `首战爆发：${title}` : title,
      summary,
      factionIds,
      badge: existingWars === 0 ? '首战打响' : null,
      timeMs: nowMs,
    });
    if (initiatorId) {
      recordBroadcastBubble(state, {
        factionId: initiatorId,
        category: BROADCAST_CATEGORIES.DIPLOMACY,
        priority: 90,
        title: '战争宣言',
        text: summary,
        createdAtMs: nowMs,
      });
    }
  }
  queueWorldEvent(state, {
    category: 'diplomacy',
    severity: type === 'war_declared' ? 'warning' : 'info',
    factionIds,
    watchPriority: type === 'war_declared' ? 84 : 62,
    dedupeKey: `diplomacy:${type}:${factionIds.join('_')}:${nowMs}`,
    title,
    summary,
    details: { diplomacyEventType: type },
    occurredAtMs: nowMs,
  });
}
