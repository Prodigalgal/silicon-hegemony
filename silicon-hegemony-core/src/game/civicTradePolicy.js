// A temporary game-only pause on commercial treaty income. It never changes
// faction relations, rights of passage, inventories or physical relief cargo.
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';

export const CIVIC_TRADE_PAUSE_MS = 90_000;
const POLICY_HISTORY_LIMIT = 4;
const recordFor = (state,from,to) => state?.totalWarSandbox?.diplomacy?.civicTradePauses?.[from]?.[to];
const isLive = (record,now) => Number.isFinite(record?.untilMs) && record.untilMs>now && record.liftedAtMs==null;
const clock = state => Number.isFinite(state?.simulationTimeMs) ? state.simulationTimeMs : 0;
const tie = (state,a,b) => state?.diplomaticTies?.[a]?.[b]?.type==='TRADE_AGREEMENT';
const hasAgreement = (state, a, b) => tie(state, a, b) || tie(state, b, a);
const activationOrder = id => Number(id.slice(id.lastIndexOf(':') + 1));
const eligibleFaction = faction => Boolean(faction && !faction.eliminated && !faction.isDefeated);
const hasEligibleAgreement = (state, from, to) => hasAgreement(state, from, to)
    && eligibleFaction(state.factions?.[from]) && eligibleFaction(state.factions?.[to]);

function publicPolicy(record, from, to, now) {
    if (!Number.isFinite(record?.startedAtMs) || !Number.isFinite(record.untilMs)) return null;
    const withdrawn = Number.isFinite(record.liftedAtMs);
    const status = withdrawn ? 'withdrawn' : now >= record.untilMs ? 'expired' : 'active';
    const activation = record.activationRevision ?? Math.max(1, (record.revision ?? 1) - Number(withdrawn));
    return {
        id: 'civic_trade:' + from + ':' + to + ':' + activation,
        issuerFactionId: from,
        targetFactionId: to,
        source: record.source === 'player' ? 'player' : 'legacy',
        status,
        startedAtMs: record.startedAtMs,
        intendedEndAtMs: record.untilMs,
        endedAtMs: status === 'active' ? null : withdrawn ? record.liftedAtMs : record.untilMs,
        reason: status === 'withdrawn' ?
            (record.endedReason === 'agreement_unavailable' ? 'agreement_unavailable' : 'player_withdrew')
            : status === 'expired' ? 'duration_elapsed' : 'player_paused',
    };
}

function pastPolicyRecords(record, now) {
    if (!record) return [];
    const earlier = Array.isArray(record.previousPolicies) ? record.previousPolicies : [];
    // Keep only primitive lifecycle facts, never nest an earlier record's history.
    return [record, ...earlier.slice(0, POLICY_HISTORY_LIMIT)]
        .filter(row => Number.isFinite(row?.startedAtMs) && Number.isFinite(row.untilMs) && !isLive(row, now))
        .slice(0, POLICY_HISTORY_LIMIT);
}

function savePolicyFact(record) {
    const { revision, activationRevision, source, startedAtMs, untilMs, liftedAtMs, endedAtMs, status, endedReason } = record;
    return { revision, activationRevision, source, startedAtMs, untilMs, liftedAtMs, endedAtMs, status, endedReason };
}

export function describeCivicTradePolicy(state, from, to, { includeAudit = false } = {}) {
    if (!state?.pixelSandboxEnabled || !from || !to || from === to
        || !Object.hasOwn(state.factions ?? {}, from) || !Object.hasOwn(state.factions ?? {}, to)) return null;
    const agreementActive = hasEligibleAgreement(state, from, to);
    const mine = recordFor(state, from, to), theirs = recordFor(state, to, from), now = clock(state);
    if (!agreementActive && (!includeAudit || (!mine && !theirs))) return null;
    const selfPaused = agreementActive && isLive(mine, now), peerPaused = agreementActive && isLive(theirs, now);
    const expiresAtMs = selfPaused || peerPaused ? Math.max(selfPaused ? mine.untilMs : 0, peerPaused ? theirs.untilMs : 0) : null;
    const historic = [mine, theirs].filter(r => Number.isFinite(r?.untilMs))
        .sort((a, b) => (b.liftedAtMs ?? b.untilMs) - (a.liftedAtMs ?? a.untilMs))[0];
    const reason = !agreementActive ? 'agreement_unavailable'
        : selfPaused && peerPaused ? 'both_paused' : selfPaused ? 'self_paused' : peerPaused ? 'peer_paused'
        : historic?.liftedAtMs != null ? 'lifted' : historic ? 'expired' : 'active_agreement';
    const summary = { paused: selfPaused || peerPaused, selfPaused, peerPaused, expiresAtMs, reason, revision: mine?.revision ?? 0 };
    if (!includeAudit) return summary;
    const getPast = (record, issuer, target) => pastPolicyRecords(record, now)
        .map(row => publicPolicy(row, issuer, target, now)).filter(Boolean);
    return {
        ...summary,
        agreementActive,
        selfPolicy: agreementActive || !isLive(mine, now) ? publicPolicy(mine, from, to, now) : null,
        peerPolicy: agreementActive || !isLive(theirs, now) ? publicPolicy(theirs, to, from, now) : null,
        history: [...getPast(mine, from, to), ...getPast(theirs, to, from)]
            .sort((a, b) => b.endedAtMs - a.endedAtMs || b.startedAtMs - a.startedAtMs
                || (a.issuerFactionId === b.issuerFactionId ? activationOrder(b.id) - activationOrder(a.id) : 0)
                || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1)),
    };
}

// Finalize reversible policy outcomes from the authoritative simulation clock.
// Expiry records the deadline, not the wall time or the size of the advancing tick.
export function advanceCivicTradePolicies(state, pair = null) {
    if (!state?.pixelSandboxEnabled) return false;
    const root = state.totalWarSandbox?.diplomacy, table = root?.civicTradePauses;
    if (!table || typeof table !== 'object') return false;
    const now = clock(state);
    let updated = null;
    // A treaty replacement settles only this pair. Simulation ticks settle every issuer.
    for (const from of pair ?? Object.keys(table)) {
        const neighbors = table[from];
        const targets = pair ? [from === pair[0] ? pair[1] : pair[0]] : Object.keys(neighbors ?? {});
        let direction = null;
        for (const to of targets) {
            const record = neighbors?.[to];
            if (record?.liftedAtMs != null || record?.status === 'expired' || !Number.isFinite(record?.untilMs)) continue;
            const expired = record.untilMs <= now;
            if (!expired && hasEligibleAgreement(state, from, to)) continue;
            direction ??= { ...neighbors };
            direction[to] = expired ? { ...record, status: 'expired', endedAtMs: record.untilMs }
                : { ...record, revision: (record.revision ?? 0) + 1,
                    activationRevision: record.activationRevision ?? record.revision ?? 1,
                    status: 'withdrawn', endedAtMs: now, liftedAtMs: now, endedReason: 'agreement_unavailable' };
        }
        if (direction) {
            updated ??= { ...table };
            updated[from] = direction;
        }
    }
    if (updated) state.totalWarSandbox = { ...state.totalWarSandbox, diplomacy: { ...root, civicTradePauses: updated } };
    return Boolean(updated);
}

export function isCivicTradeIncomePaused(state, from, to) {
    if (!state?.pixelSandboxEnabled || !hasEligibleAgreement(state, from, to)) return false;
    const now = clock(state);
    return isLive(recordFor(state, from, to), now) || isLive(recordFor(state, to, from), now);
}

export function applyCivicTradePolicy(state, from, { targetFactionId:to, mode, expectedRevision }) {
    const owner=state?.factions?.[from], partner=state?.factions?.[to];
    const root=state?.totalWarSandbox?.diplomacy;
    if (!root || !state.pixelSandboxEnabled || !Object.hasOwn(state.factions??{},to)
        || !owner?.isHuman || owner.eliminated || owner.isDefeated || !partner || partner.eliminated || partner.isDefeated
        || to===from || !describeCivicTradePolicy(state,from,to)) return {ok:false,error:'只能更改本方现有民用贸易协定。'};
    const old=recordFor(state,from,to), now=clock(state), revision=old?.revision??0;
    if (!['pause','resume'].includes(mode)||expectedRevision!==revision) return {ok:false,error:'贸易政策或版本无效，请刷新后再试。'};
    if ((mode==='pause')===isLive(old,now)) return {ok:true,targetFactionId:to,mode,revision};
    const update = mode === 'pause' ? {
        revision: revision + 1, activationRevision: revision + 1, source: 'player', status: 'active',
        startedAtMs: now, untilMs: now + CIVIC_TRADE_PAUSE_MS, liftedAtMs: null, endedAtMs: null,
        previousPolicies: pastPolicyRecords(old, now).map(savePolicyFact),
    } : {
        ...old, revision: revision + 1, status: 'withdrawn', liftedAtMs: now, endedAtMs: now,
    };
    const oldPolicies=root.civicTradePauses??{};
    state.totalWarSandbox={...state.totalWarSandbox,diplomacy:{...root,
        civicTradePauses:{...oldPolicies,[from]:{...(oldPolicies[from]??{}),[to]:update}}}};
    const action=mode==='pause'?'暂停':'恢复';
    queueWorldEvent(state,{
        category:'economy',severity:'info',factionIds:[from,to],watchPriority:48,
        dedupeKey:'civic_trade:'+from+':'+to+':'+update.revision,
        title:action+'民用贸易收益',summary:(owner.name??from)+' '+action+'与 '+(partner.name??to)+' 的贸易红利；救护及实体调拨不变。',
        occurredAtMs:now,
    });
    return {ok:true,targetFactionId:to,mode,revision:update.revision};
}
