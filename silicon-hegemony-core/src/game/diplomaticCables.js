/**
 * @file diplomaticCables.js
 * @description 自然语言秘密外交电报与多国密谈（峰会）系统：
 *              支持玩家与大模型、大模型与大模型之间发私密密电或组建多国密谈，
 *              将真实自然语言意图注入目标 AI Prompt，并在战后上帝视角剧场全量解密。
 */

import { applyCappedDiplomaticTension } from './diplomacySystem.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import { CHRONICLE_CATEGORIES, incrementFactionChronicleStat, recordChronicleMilestone } from './matchChronicleAnalytics.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';

export const DIPLOMATIC_CABLE_LIMIT = 100;

export const CABLE_STANCES = Object.freeze({
    FRIENDLY: 'friendly',
    ALLIANCE: 'alliance',
    CEASEFIRE: 'ceasefire',
    THREAT: 'threat',
    DECEPTIVE: 'deceptive',
    NEUTRAL: 'neutral',
});

export function ensureDiplomaticCables(state) {
    if (!state || Object.isFrozen(state)) return [];
    if (!Array.isArray(state.diplomaticCables) || Object.isFrozen(state.diplomaticCables)) {
        state.diplomaticCables = Array.isArray(state.diplomaticCables) ? [...state.diplomaticCables] : [];
    }
    return state.diplomaticCables;
}

export function normalizeCableStance(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    return Object.values(CABLE_STANCES).includes(clean) ? clean : CABLE_STANCES.NEUTRAL;
}

export function sendDiplomaticCable(state, {
    fromFactionId,
    toFactionIds = [],
    subject = '',
    message = '',
    stance = CABLE_STANCES.NEUTRAL,
    proposedTerms = null,
    replyToId = null,
    nowMs = null,
} = {}) {
    const fromFaction = state?.factions?.[fromFactionId];
    if (!fromFaction) {
        return { ok: false, error: '无效的发电势力。' };
    }
    const cleanMessage = String(message || '').trim().slice(0, 480);
    if (!cleanMessage) {
        return { ok: false, error: '电报正文不能为空。' };
    }
    const recipients = [...new Set(
        (Array.isArray(toFactionIds) ? toFactionIds : [toFactionIds])
            .filter((fid) => fid && fid !== fromFactionId && Boolean(state?.factions?.[fid])),
    )];
    if (recipients.length === 0) {
        return { ok: false, error: '至少需要选择一名有效的收电势力。' };
    }

    const cables = ensureDiplomaticCables(state);
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    const day = Math.max(1, Math.floor(timeMs / 60000) + 1);
    const normalizedStance = normalizeCableStance(stance);
    const isGroupSummit = recipients.length >= 2;
    const seq = (state.realtime?.nextCableSeq ?? cables.length) + 1;
    if (state.realtime && !Object.isFrozen(state.realtime)) {
        state.realtime.nextCableSeq = seq;
    }

    const cable = {
        id: `cable_${String(seq).padStart(4, '0')}_${Math.round(timeMs)}`,
        fromFactionId,
        fromFactionName: fromFaction.name || fromFactionId,
        toFactionIds: recipients,
        toFactionNames: recipients.map((fid) => state.factions[fid]?.name || fid),
        isGroupSummit,
        subject: String(subject || '').trim().slice(0, 80)
            || (isGroupSummit ? '多国秘密峰会电报' : '加密外交密电'),
        message: cleanMessage,
        stance: normalizedStance,
        isDeceptive: normalizedStance === CABLE_STANCES.DECEPTIVE,
        proposedTerms: proposedTerms && typeof proposedTerms === 'object' ? { ...proposedTerms } : null,
        replyToId: replyToId || null,
        day,
        sentAtMs: timeMs,
    };

    cables.unshift(cable);
    if (cables.length > DIPLOMATIC_CABLE_LIMIT) {
        state.diplomaticCables = cables.slice(0, DIPLOMATIC_CABLE_LIMIT);
    }

    incrementFactionChronicleStat(state, fromFactionId, 'cablesSent', 1);
    if (cable.isDeceptive) {
        incrementFactionChronicleStat(state, fromFactionId, 'deceptiveCablesSent', 1);
    }

    const tensionDelta = normalizedStance === CABLE_STANCES.THREAT
        ? 12
        : (normalizedStance === CABLE_STANCES.FRIENDLY || normalizedStance === CABLE_STANCES.ALLIANCE || normalizedStance === CABLE_STANCES.CEASEFIRE
            ? -8
            : 0);

    recipients.forEach((targetId) => {
        if (tensionDelta !== 0) {
            applyCappedDiplomaticTension(state, fromFactionId, targetId, tensionDelta, {
                maxTension: 95,
                nowMs: timeMs,
                reason: `diplomatic_cable_${normalizedStance}`,
            });
        }
        // 当人类玩家给 AI 发电报时，缩短该 AI 剩余冷却时间，让对方尽快回复并做出战略回应
        const aiState = state.aiStates?.[targetId];
        if (fromFaction.isHuman && aiState && !state.factions?.[targetId]?.isHuman && aiState.status === 'cooldown') {
            const targetCooldown = timeMs + 2500;
            if (!Number.isFinite(aiState.cooldownUntilMs) || aiState.cooldownUntilMs > targetCooldown) {
                aiState.cooldownUntilMs = targetCooldown;
            }
        }
    });

    const recipientNamesText = cable.toFactionNames.join('、');
    const involvesHuman = Boolean(
        fromFaction.isHuman || recipients.some((fid) => Boolean(state.factions?.[fid]?.isHuman)),
    );
    if (involvesHuman) {
        queueWorldEvent(state, {
            category: 'diplomacy',
            severity: normalizedStance === CABLE_STANCES.THREAT ? 'warning' : 'notice',
            factionIds: [fromFactionId, ...recipients],
            dedupeKey: `diplomatic_cable:${cable.id}`,
            watchPriority: 68,
            title: isGroupSummit
                ? `${cable.fromFactionName} 发起多国密谈（${recipientNamesText}）`
                : `${cable.fromFactionName} → ${recipientNamesText} 秘密电报`,
            summary: cleanMessage.slice(0, 120),
            occurredAtMs: timeMs,
        });
        if (!fromFaction.isHuman) {
            recordBroadcastBubble(state, {
                factionId: fromFactionId,
                category: BROADCAST_CATEGORIES.DIPLOMACY,
                priority: 72,
                title: isGroupSummit ? '多国密谈回电' : '加密密电',
                text: cleanMessage.slice(0, 96),
            });
        }
    }

    if (isGroupSummit || normalizedStance === CABLE_STANCES.ALLIANCE || normalizedStance === CABLE_STANCES.THREAT) {
        recordChronicleMilestone(state, {
            dedupeKey: `cable_ms:${cable.id}`,
            category: normalizedStance === CABLE_STANCES.DECEPTIVE ? CHRONICLE_CATEGORIES.BETRAYAL : CHRONICLE_CATEGORIES.WAR,
            severity: 'info',
            title: isGroupSummit
                ? `秘密峰会：${cable.fromFactionName} 联络 ${recipientNamesText}`
                : `外交密电：${cable.fromFactionName} 致电 ${recipientNamesText}`,
            summary: cleanMessage.slice(0, 140),
            factionIds: [fromFactionId, ...recipients],
            timeMs,
        });
    }

    return { ok: true, cable };
}

export function getVisibleDiplomaticCablesForFaction(state, factionId, { includeOmniscient = false, limit = 24 } = {}) {
    const cables = Array.isArray(state?.diplomaticCables) ? state.diplomaticCables : [];
    const filtered = includeOmniscient || !factionId
        ? cables
        : cables.filter((c) => c && (c.fromFactionId === factionId || (Array.isArray(c.toFactionIds) && c.toFactionIds.includes(factionId))));
    return filtered.slice(0, Math.max(1, limit));
}

export function buildAiDiplomaticInbox(state, factionId, limit = 8) {
    return getVisibleDiplomaticCablesForFaction(state, factionId, { includeOmniscient: false, limit })
        .map((c) => ({
            id: c.id,
            day: c.day,
            direction: c.fromFactionId === factionId ? 'sent' : 'received',
            from: c.fromFactionId,
            fromName: c.fromFactionName,
            to: c.toFactionIds,
            isGroupSummit: Boolean(c.isGroupSummit),
            stance: c.isDeceptive && c.fromFactionId !== factionId ? CABLE_STANCES.FRIENDLY : c.stance,
            message: c.message,
        }));
}

export function applyAiDiplomaticCables(state, factionId, rawCables = []) {
    if (!Array.isArray(rawCables) || rawCables.length === 0) return [];
    const nowMs = Number(state?.simulationTimeMs) || 0;
    const sent = [];
    rawCables.slice(0, 2).forEach((entry) => {
        if (!entry || typeof entry !== 'object') return;
        const toIds = Array.isArray(entry.toFactionIds)
            ? entry.toFactionIds
            : (Array.isArray(entry.to_faction_ids)
                ? entry.to_faction_ids
                : [entry.toFactionId || entry.to_faction_id || entry.to].filter(Boolean));
        const text = entry.message || entry.body || entry.text || '';
        const res = sendDiplomaticCable(state, {
            fromFactionId: factionId,
            toFactionIds: toIds,
            subject: entry.subject || '',
            message: text,
            stance: entry.stance || CABLE_STANCES.NEUTRAL,
            replyToId: entry.replyToId || null,
            nowMs,
        });
        if (res.ok) {
            sent.push(res.cable);
        }
    });
    return sent;
}
