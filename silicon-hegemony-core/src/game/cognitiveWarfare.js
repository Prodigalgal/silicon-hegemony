/**
 * @file cognitiveWarfare.js
 * @description 硅基霸权特色机制：AI 认知战（幽灵假情报注入）与算力/电子压制致盲。
 *              - 幽灵假情报（Deepfake Decoy）：向敌方大模型的 Board 视野注入虚拟重装师团，诱骗其误判防线与兵力部署；
 *              - 算力压制 / 电网瘫痪致盲：当某势力算力断崖或核心节点停电时，压缩其有效视野半径（3格 -> 2格/1格）并放大兵力估算误差。
 */

import { isComputeEraActive } from './eras/eraIndex.js';
import { COSTS } from './constants.js';
import { resolveDiplomacyAndCyberModifiers } from './unifiedModifiers.js';
import { applyCappedDiplomaticTension } from './diplomacySystem.js';
import { CHRONICLE_CATEGORIES, incrementFactionChronicleStat, recordChronicleMilestone } from './matchChronicleAnalytics.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';

export const DEFAULT_DECOY_DURATION_MS = 120_000;
export const DEFAULT_SUPPRESSION_DURATION_MS = 90_000;
export const MAX_ACTIVE_DECOYS = 32;

export function createEmptyCognitiveOpsRoot() {
    return {
        decoys: [],
        suppressionByFactionId: {},
    };
}

export function ensureCognitiveOpsRoot(state) {
    if (!state?.totalWarSandbox || Object.isFrozen(state.totalWarSandbox)) {
        return createEmptyCognitiveOpsRoot();
    }
    const existing = state.totalWarSandbox.cognitiveOps;
    if (!existing || Object.isFrozen(existing)) {
        state.totalWarSandbox.cognitiveOps = {
            decoys: Array.isArray(existing?.decoys) ? existing.decoys.map((d) => ({ ...d })) : [],
            suppressionByFactionId: existing?.suppressionByFactionId ? { ...existing.suppressionByFactionId } : {},
        };
        return state.totalWarSandbox.cognitiveOps;
    }
    if (!Array.isArray(existing.decoys) || Object.isFrozen(existing.decoys)) {
        existing.decoys = Array.isArray(existing.decoys) ? existing.decoys.map((d) => ({ ...d })) : [];
    }
    if (!existing.suppressionByFactionId || Object.isFrozen(existing.suppressionByFactionId)) {
        existing.suppressionByFactionId = existing.suppressionByFactionId ? { ...existing.suppressionByFactionId } : {};
    }
    return existing;
}

export function deployCognitiveDecoy(state, {
    attackerFactionId,
    targetFactionId = null,
    territoryId,
    fakeDefenders = 3,
    fakeBranch = 'armored_division',
    durationMs = DEFAULT_DECOY_DURATION_MS,
    nowMs = null,
} = {}) {
    const attacker = state?.factions?.[attackerFactionId];
    const territory = state?.territories?.[territoryId];
    if (!attacker || !territory) {
        return { ok: false, error: '认知假情报目标领土或发起势力无效。' };
    }
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    const resolvedTargetId = (targetFactionId && targetFactionId !== attackerFactionId && state.factions?.[targetFactionId])
        ? targetFactionId
        : (territory.owner && territory.owner !== attackerFactionId
            ? territory.owner
            : Object.keys(state.factions || {}).find((fid) => fid !== attackerFactionId && !state.factions[fid]?.isDefeated));
    if (!resolvedTargetId) {
        return { ok: false, error: '未找到有效的假情报欺骗对象势力。' };
    }

    const actorMods = resolveDiplomacyAndCyberModifiers(state, attackerFactionId);
    const baseCost = COSTS.COGNITIVE_DECOY ?? 80;
    const cpCost = Math.round(baseCost * (actorMods.cyberCostMult ?? 1));
    if ((attacker.computing_power ?? 0) < cpCost) {
        return { ok: false, error: `算力不足，部署深度伪造假情报需要 ${cpCost} CP。` };
    }

    attacker.computing_power -= cpCost;
    const root = ensureCognitiveOpsRoot(state);
    const count = Math.max(1, Math.min(6, Math.round(Number(fakeDefenders) || 3)));
    const decoy = {
        id: `decoy_${attackerFactionId}_${territoryId}_${Math.round(timeMs)}`,
        attackerFactionId,
        targetFactionId: resolvedTargetId,
        territoryId,
        fakeDefenders: count,
        fakeBranch,
        createdAtMs: timeMs,
        expiresAtMs: timeMs + Math.max(15_000, Number(durationMs) || DEFAULT_DECOY_DURATION_MS),
    };

    // 同一攻击者对同一目标势力在同一领土上的旧假情报自动刷新
    root.decoys = root.decoys.filter((d) => !(
        d.attackerFactionId === attackerFactionId
        && d.targetFactionId === resolvedTargetId
        && d.territoryId === territoryId
    ));
    root.decoys.push(decoy);
    if (root.decoys.length > MAX_ACTIVE_DECOYS) {
        root.decoys = root.decoys.slice(-MAX_ACTIVE_DECOYS);
    }

    applyCappedDiplomaticTension(state, attackerFactionId, resolvedTargetId, 8, {
        maxTension: 90,
        nowMs: timeMs,
        reason: 'cognitive_decoy',
    });
    incrementFactionChronicleStat(state, attackerFactionId, 'cognitiveOpsCount', 1);

    const targetName = state.factions?.[resolvedTargetId]?.name || resolvedTargetId;
    const terrName = territory.name || territoryId;
    recordChronicleMilestone(state, {
        dedupeKey: `decoy:${decoy.id}`,
        category: CHRONICLE_CATEGORIES.STRIKE,
        severity: 'info',
        title: `AI 认知战：${attacker.name || attackerFactionId} 注入幽灵兵团假情报`,
        summary: `向 ${targetName} 的态势视野注入 ${terrName} 方向 +${count} 支虚拟重装师团信号。`,
        factionIds: [attackerFactionId, resolvedTargetId],
        territoryId,
        timeMs,
    });
    queueWorldEvent(state, {
        category: 'cyber',
        severity: 'notice',
        factionIds: [attackerFactionId],
        territoryIds: [territoryId],
        dedupeKey: `cognitive_decoy:${decoy.id}`,
        watchPriority: 64,
        title: `假情报注入生效：${terrName}`,
        summary: `已向 ${targetName} 伪造 ${terrName} 存在 ${count} 支精锐驻军的情报信号（持续 ${Math.round((decoy.expiresAtMs - timeMs) / 1000)}s）。`,
        occurredAtMs: timeMs,
    });

    return { ok: true, decoy, cpCost };
}

export function applyComputeSuppressionDebuff(state, targetFactionId, {
    severity = 1,
    durationMs = DEFAULT_SUPPRESSION_DURATION_MS,
    reason = 'cyber_blackout',
    nowMs = null,
} = {}) {
    if (!targetFactionId || !state?.factions?.[targetFactionId] || !isComputeEraActive(state.factions[targetFactionId])) return null;
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    const root = ensureCognitiveOpsRoot(state);
    const prev = root.suppressionByFactionId[targetFactionId];
    const nextSev = Math.max(prev?.expiresAtMs > timeMs ? (prev.severity || 0) : 0, Math.min(2, Math.max(1, Number(severity) || 1)));
    root.suppressionByFactionId[targetFactionId] = {
        severity: nextSev,
        reason,
        expiresAtMs: Math.max(prev?.expiresAtMs || 0, timeMs + durationMs),
    };
    return root.suppressionByFactionId[targetFactionId];
}

export function pruneExpiredCognitiveOps(state, nowMs = null) {
    const root = state?.totalWarSandbox?.cognitiveOps;
    if (!root || Object.isFrozen(root)) return;
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state?.simulationTimeMs) || 0);
    if (Array.isArray(root.decoys) && !Object.isFrozen(root.decoys)) {
        root.decoys = root.decoys.filter((d) => d && (d.expiresAtMs ?? 0) > timeMs);
    }
    if (root.suppressionByFactionId && !Object.isFrozen(root.suppressionByFactionId)) {
        Object.keys(root.suppressionByFactionId).forEach((fid) => {
            const entry = root.suppressionByFactionId[fid];
            if (!entry || (entry.expiresAtMs ?? 0) <= timeMs) {
                delete root.suppressionByFactionId[fid];
            }
        });
    }
}

export function getActiveCognitiveDecoysForObserver(state, observerFactionId, territoryId = null, nowMs = null) {
    const decoys = state?.totalWarSandbox?.cognitiveOps?.decoys;
    if (!Array.isArray(decoys) || decoys.length === 0) return [];
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state?.simulationTimeMs) || 0);
    return decoys.filter((d) => (
        d
        && d.targetFactionId === observerFactionId
        && (d.expiresAtMs ?? 0) > timeMs
        && (!territoryId || d.territoryId === territoryId)
    ));
}

export function computeFactionIntelSuppression(state, factionId, nowMs = null) {
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state?.simulationTimeMs) || 0);
    const owned = Object.values(state?.territories || {}).filter((t) => t && t.owner === factionId);
    const blackedOutCount = owned.filter((t) => t.is_blackout && (!t.blackoutUntilMs || t.blackoutUntilMs > timeMs)).length;
    const capitalBlackedOut = owned.some((t) => t.is_capital && t.is_blackout && (!t.blackoutUntilMs || t.blackoutUntilMs > timeMs));
    const blackoutRatio = owned.length > 0 ? blackedOutCount / owned.length : 0;

    const explicitDebuff = isComputeEraActive(state?.factions?.[factionId])
        ? state?.totalWarSandbox?.cognitiveOps?.suppressionByFactionId?.[factionId] : null;
    const explicitSeverity = (explicitDebuff && (explicitDebuff.expiresAtMs ?? 0) > timeMs) ? (explicitDebuff.severity || 0) : 0;

    let suppressionLevel = explicitSeverity;
    let reason = explicitSeverity > 0 ? (explicitDebuff.reason || 'electronic_warfare') : null;

    if (capitalBlackedOut || blackoutRatio >= 0.35) {
        suppressionLevel = Math.max(suppressionLevel, 2);
        reason = capitalBlackedOut ? 'capital_blackout' : 'grid_collapse';
    } else if (blackedOutCount >= 1) {
        suppressionLevel = Math.max(suppressionLevel, 1);
        reason = reason || 'regional_blackout';
    }

    if (suppressionLevel >= 2) {
        return {
            suppressed: true,
            level: 2,
            effectiveVisibilityHops: 1,
            defenderNoiseBonus: 2,
            reason,
        };
    }
    if (suppressionLevel === 1) {
        return {
            suppressed: true,
            level: 1,
            effectiveVisibilityHops: 2,
            defenderNoiseBonus: 1,
            reason,
        };
    }
    return {
        suppressed: false,
        level: 0,
        effectiveVisibilityHops: 3,
        defenderNoiseBonus: 0,
        reason: null,
    };
}
