/**
 * @file broadcastBubbles.js
 * @description 地图实时悬浮播报气泡（AI 战略宣言 / 外交最后通牒 / 战报捷报 / 全球危机播报）。
 *              设计为纯数据与轻量环形缓冲写入，兼容冻结输入状态与 UI 选择器派生回退。
 */

export const BROADCAST_BUBBLE_LIMIT = 16;
export const BROADCAST_BUBBLE_TTL_MS = 22000;

export const BROADCAST_CATEGORIES = Object.freeze({
    STRATEGY: 'strategy',
    DIPLOMACY: 'diplomacy',
    BETRAYAL: 'betrayal',
    COMBAT: 'combat',
    STRIKE: 'strike',
    CRISIS: 'crisis',
    ECONOMY: 'economy',
});

function truncateText(text, maxLen) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function formatShortModelBadge({
    model = null,
    providerLabel = null,
    source = null,
    isHuman = false,
} = {}) {
    if (isHuman || source === 'player') {
        return 'HUMAN';
    }

    const rawModel = typeof model === 'string' ? model.trim() : '';
    if (rawModel) {
        const tail = rawModel.includes('/') ? rawModel.split('/').pop() : rawModel;
        const compact = tail
            .replace(/-20\d{6}$/, '')
            .replace(/(\d)-(\d)-/g, '$1.$2-')
            .trim();
        return truncateText(compact || tail, 22);
    }

    const rawProvider = typeof providerLabel === 'string' ? providerLabel.trim() : '';
    if (rawProvider) {
        return truncateText(rawProvider, 16);
    }

    return 'LOCAL AI';
}

export function resolveBubbleAnchorTerritoryId(state, { territoryId = null, factionId = null } = {}) {
    const territories = state?.territories;
    if (!territories || typeof territories !== 'object') {
        return null;
    }

    if (territoryId && territories[territoryId]) {
        return territoryId;
    }

    if (!factionId) {
        return null;
    }

    let capitalId = null;
    let bestId = null;
    let bestPop = -1;
    for (const tid in territories) {
        if (!Object.hasOwn(territories, tid)) continue;
        const territory = territories[tid];
        if (!territory || territory.owner !== factionId) continue;
        if (territory.is_capital) {
            capitalId = tid;
            break;
        }
        const pop = Number(territory.population) || 0;
        if (pop > bestPop) {
            bestPop = pop;
            bestId = tid;
        }
    }

    return capitalId || bestId || null;
}

export function recordBroadcastBubble(state, entry = {}) {
    if (!state || Object.isFrozen(state)) {
        return null;
    }

    const text = truncateText(entry.text, 96);
    if (!text) {
        return null;
    }

    const factionId = entry.factionId ?? null;
    const anchorTerritoryId = resolveBubbleAnchorTerritoryId(state, {
        territoryId: entry.territoryId ?? null,
        factionId,
    });
    if (!anchorTerritoryId) {
        return null;
    }

    const faction = factionId ? state.factions?.[factionId] : null;
    const aiState = factionId ? state.aiStates?.[factionId] : null;
    const nowSimMs = Number.isFinite(Number(entry.createdAtMs))
        ? Number(entry.createdAtMs)
        : (Number(state.simulationTimeMs) || 0);
    const priority = Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : 60;
    const category = entry.category || BROADCAST_CATEGORIES.STRATEGY;

    let nextSeq = 1;
    if (state.realtime && !Object.isFrozen(state.realtime)) {
        nextSeq = Number(state.realtime.nextBubbleId) || 1;
        state.realtime.nextBubbleId = nextSeq + 1;
    } else {
        nextSeq = (Array.isArray(state.broadcastBubbles) ? state.broadcastBubbles.length : 0) + 1;
    }

    const modelBadge = entry.modelBadge || formatShortModelBadge({
        model: entry.model ?? aiState?.lastModel,
        providerLabel: entry.providerLabel ?? aiState?.lastProviderLabel,
        source: entry.source ?? aiState?.lastDecisionSource,
        isHuman: Boolean(faction?.isHuman),
    });

    const bubble = {
        id: entry.id || `bubble_${String(nextSeq).padStart(5, '0')}`,
        factionId,
        factionName: entry.factionName || faction?.name || factionId || 'WORLD',
        factionColor: entry.factionColor || faction?.color || '#38bdf8',
        territoryId: anchorTerritoryId,
        category,
        priority,
        modelBadge,
        title: truncateText(entry.title || '', 28),
        text,
        createdAtMs: nowSimMs,
        wallCreatedAtMs: Number.isFinite(Number(entry.wallCreatedAtMs)) ? Number(entry.wallCreatedAtMs) : Date.now(),
        ttlMs: Number.isFinite(Number(entry.ttlMs)) ? Math.max(4000, Number(entry.ttlMs)) : BROADCAST_BUBBLE_TTL_MS,
    };

    const prevList = Array.isArray(state.broadcastBubbles) ? state.broadcastBubbles : [];
    if (factionId) {
        const freshHigherPriority = prevList.find((existing) => (
            existing
            && existing.factionId === factionId
            && existing.category !== category
            && (Number(existing.priority) || 0) > priority
            && (nowSimMs - (Number(existing.createdAtMs) || 0)) < 8000
        ));
        if (freshHigherPriority) {
            return freshHigherPriority;
        }
    }

    const filtered = prevList.filter((existing) => {
        if (!existing) return false;
        if (factionId && existing.factionId === factionId) {
            const ageMs = nowSimMs - (Number(existing.createdAtMs) || 0);
            const shouldReplace = existing.category === category
                || (Number(existing.priority) || 0) <= priority
                || ageMs >= 8000;
            return !shouldReplace;
        }
        return true;
    });

    state.broadcastBubbles = [bubble, ...filtered]
        .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0) || (right.priority ?? 0) - (left.priority ?? 0))
        .slice(0, BROADCAST_BUBBLE_LIMIT);

    return bubble;
}

function buildFallbackBubbles(game) {
    const candidates = [];
    const nowSimMs = Number(game?.simulationTimeMs) || 0;

    if (game?.thoughtBubble?.factionId && game?.thoughtBubble?.text) {
        const fid = game.thoughtBubble.factionId;
        const faction = game.factions?.[fid];
        const aiState = game.aiStates?.[fid];
        const territoryId = resolveBubbleAnchorTerritoryId(game, { factionId: fid });
        if (territoryId && !faction?.isHuman) {
            candidates.push({
                id: `fallback_thought:${game.thoughtBubble.decisionRecordId || fid}`,
                factionId: fid,
                factionName: faction?.name || fid,
                factionColor: faction?.color || '#38bdf8',
                territoryId,
                category: game.thoughtBubble.intent === 'aggressive' ? BROADCAST_CATEGORIES.COMBAT : BROADCAST_CATEGORIES.STRATEGY,
                priority: 64,
                modelBadge: formatShortModelBadge({
                    model: aiState?.lastModel,
                    providerLabel: aiState?.lastProviderLabel,
                    source: aiState?.lastDecisionSource,
                }),
                title: '',
                text: truncateText(game.thoughtBubble.text, 96),
                createdAtMs: aiState?.lastThinkAtMs ?? nowSimMs,
                wallCreatedAtMs: Date.now(),
                ttlMs: BROADCAST_BUBBLE_TTL_MS,
            });
        }
    }

    (game?.worldEvents ?? []).slice(0, 14).forEach((event) => {
        if (!event || (Number(event.watchPriority) || 0) < 75) return;
        const fid = event.factionIds?.[0] ?? null;
        const tid = resolveBubbleAnchorTerritoryId(game, {
            territoryId: event.cameraHint?.territoryId || event.territoryIds?.[0] || null,
            factionId: fid,
        });
        if (!tid) return;
        const faction = fid ? game.factions?.[fid] : null;
        const aiState = fid ? game.aiStates?.[fid] : null;
        const text = truncateText(event.summary || event.title, 96);
        if (!text) return;
        candidates.push({
            id: `fallback_event:${event.id}`,
            factionId: fid,
            factionName: faction?.name || event.title || 'WORLD',
            factionColor: faction?.color || (event.category === 'diplomacy' ? '#f59e0b' : '#ef4444'),
            territoryId: tid,
            category: event.category === 'diplomacy' ? BROADCAST_CATEGORIES.DIPLOMACY : BROADCAST_CATEGORIES.COMBAT,
            priority: Number(event.watchPriority) || 78,
            modelBadge: formatShortModelBadge({
                model: aiState?.lastModel,
                providerLabel: aiState?.lastProviderLabel,
                source: aiState?.lastDecisionSource,
                isHuman: Boolean(faction?.isHuman),
            }),
            title: truncateText(event.title || '', 28),
            text,
            createdAtMs: event.occurredAtMs ?? event.timeMs ?? nowSimMs,
            wallCreatedAtMs: Date.now(),
            ttlMs: BROADCAST_BUBBLE_TTL_MS,
        });
    });

    return candidates;
}

export function selectMapBroadcastBubbles(game, { maxVisible = 3 } = {}) {
    if (!game || !game.territories || typeof game.territories !== 'object') {
        return [];
    }

    const nowSimMs = Number(game.simulationTimeMs) || 0;
    const explicit = Array.isArray(game.broadcastBubbles) ? game.broadcastBubbles : [];
    const pool = explicit.length > 0 ? explicit : buildFallbackBubbles(game);

    const active = pool.filter((bubble) => {
        if (!bubble || !bubble.text || !bubble.territoryId || !game.territories[bubble.territoryId]) {
            return false;
        }
        const createdAtMs = Number(bubble.createdAtMs);
        const ttlMs = Number(bubble.ttlMs) || BROADCAST_BUBBLE_TTL_MS;
        if (Number.isFinite(createdAtMs) && nowSimMs > createdAtMs && (nowSimMs - createdAtMs) > ttlMs) {
            return false;
        }
        return true;
    });

    active.sort((left, right) => {
        const pDiff = (Number(right.priority) || 0) - (Number(left.priority) || 0);
        if (pDiff !== 0) return pDiff;
        return (Number(right.createdAtMs) || 0) - (Number(left.createdAtMs) || 0);
    });

    const deduped = [];
    const seenFactions = new Set();
    for (let i = 0; i < active.length; i += 1) {
        const b = active[i];
        const fKey = b.factionId || `world:${b.category}:${b.territoryId}`;
        if (seenFactions.has(fKey)) continue;
        seenFactions.add(fKey);
        deduped.push(b);
        if (deduped.length >= maxVisible) break;
    }

    return deduped;
}
