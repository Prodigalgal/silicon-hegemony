// src/game/actionHandlers/diplomacyHandler.js
import { PACT_DURATION } from '../constants.js';
import { advanceCivicTradePolicies } from '../civicTradePolicy.js';
import {
    adjustTension,
    escalateHostilitiesToWar,
    isAtWar,
    normalizeDiplomacyRoot,
    proposeCeasefire,
} from '../diplomacySystem.js';
import { applyTacticalCeasefireLineOfControl } from '../tactical/tacticalTileCombat.js';

export function handleProposeDiplomacy(state, factionId, payload, type) {
    const to_faction_id = payload?.to_faction_id ?? payload?.target_faction_id ?? payload?.targetFactionId;
    const to_faction = state.factions[to_faction_id];
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    if (!to_faction) { state.log.unshift({ turn: turnNum, factionId, message: `${type}提议失败：无效的目标势力。`}); return; }

    const proposalType = type === 'TRADE'
        ? 'TRADE_AGREEMENT'
        : (type === 'CEASEFIRE'
            ? 'CEASEFIRE'
            : (type === 'ALLIANCE' ? 'MILITARY_ALLIANCE' : 'NON_AGGRESSION_PACT'));
    if (proposalType === 'CEASEFIRE' && !isAtWar(state, factionId, to_faction_id)) {
        state.log.unshift({ turn: turnNum, factionId, message: `停火提议失败：当前未与 ${to_faction.name} 交战。` });
        return;
    }
    if (proposalType === 'MILITARY_ALLIANCE' && isAtWar(state, factionId, to_faction_id)) {
        state.log.unshift({ turn: turnNum, factionId, message: `结盟提议失败：当前正与 ${to_faction.name} 交战，须先停火。` });
        return;
    }
    if (!Array.isArray(state.diplomaticProposals)) state.diplomaticProposals = [];
    const existing = state.diplomaticProposals.find(p => p.from === factionId && p.to === to_faction_id && p.type === proposalType);
    if (existing) { state.log.unshift({ turn: turnNum, factionId, message: `${type}提议失败：已存在相同的待定提议。`}); return; }

    state.diplomaticProposals.push({ from: factionId, to: to_faction_id, type: proposalType });
    const label = proposalType === 'TRADE_AGREEMENT'
        ? '贸易协定'
        : (proposalType === 'CEASEFIRE'
            ? '停火协议'
            : (proposalType === 'MILITARY_ALLIANCE' ? '军事同盟条约' : '互不侵犯条约'));
    state.log.unshift({ turn: turnNum, factionId, message: `向 ${to_faction.name} 提出了${label}。` });
}

export const handleProposeNonAggressionPact = (state, factionId, payload) => handleProposeDiplomacy(state, factionId, payload, 'NON_AGGRESSION');
export const handleProposeTradeAgreement = (state, factionId, payload) => handleProposeDiplomacy(state, factionId, payload, 'TRADE');
export const handleProposeCeasefire = (state, factionId, payload) => handleProposeDiplomacy(state, factionId, payload, 'CEASEFIRE');
export const handleProposeAlliance = (state, factionId, payload) => handleProposeDiplomacy(state, factionId, payload, 'ALLIANCE');

export function handleDeclareWar(state, factionId, payload) {
    const targetId = payload?.to_faction_id ?? payload?.target_faction_id ?? payload?.targetFactionId;
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    if (!targetId || targetId === factionId || !state.factions?.[targetId]) {
        state.log.unshift({ turn: turnNum, factionId, message: `宣战失败：无效目标势力。` });
        return;
    }
    escalateHostilitiesToWar(state, factionId, targetId, {
        nowMs: state.simulationTimeMs ?? 0,
        reason: 'formal_declaration',
    });
}

export function handleDiplomaticResponses(state, factionId, responses) {
    if (!responses || !Array.isArray(state.diplomaticProposals)) return;
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    const nowMs = state.simulationTimeMs ?? 0;
    responses.forEach(res => {
        const wantedType = String(res.proposal_type || '').toUpperCase();
        const proposalIndex = state.diplomaticProposals.findIndex(
            p => p.to === factionId && p.from === res.from_faction_id && (!wantedType || p.type.includes(wantedType) || wantedType.includes(p.type))
        );
        if (proposalIndex > -1) {
            const proposal = state.diplomaticProposals[proposalIndex];
            const proposer = state.factions[proposal.from];
            if (res.response === 'ACCEPT') {
                if (proposal.type === 'CEASEFIRE') {
                    if (state.totalWarSandbox) {
                        const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
                        const cease = proposeCeasefire(state, proposal.from, proposal.to, { nowMs, reason: 'ceasefire_proposal_accepted' });
                        if (cease.ok) {
                            root.relations[cease.relationKey] = cease.relation;
                            root.recentEvents = [cease.event, ...root.recentEvents].slice(0, 32);
                        }
                        state.totalWarSandbox.diplomacy = root;
                        applyTacticalCeasefireLineOfControl(state, proposal.from, proposal.to, nowMs);
                    }
                    state.log.unshift({ turn: turnNum, factionId, message: `${state.factions[factionId]?.name || factionId} 接受了来自 ${proposer?.name || proposal.from} 的停火协议，双方进入休战期！` });
                } else {
                    let pactType, duration, message;
                    if (proposal.type === 'NON_AGGRESSION_PACT') {
                        pactType = 'NON_AGGRESSION';
                        duration = PACT_DURATION;
                        message = `${state.factions[factionId].name} 接受了来自 ${proposer.name} 的互不侵犯条约。`;
                    } else if (proposal.type === 'MILITARY_ALLIANCE') {
                        pactType = 'MILITARY_ALLIANCE';
                        duration = Infinity;
                        message = `${state.factions[factionId].name} 与 ${proposer.name} 正式缔结军事同盟，双方开放借道协防与联军协同！`;
                    } else if (proposal.type === 'TRADE_AGREEMENT') {
                        pactType = 'TRADE_AGREEMENT';
                        duration = Infinity;
                        message = `${state.factions[factionId].name} 接受了来自 ${proposer.name} 的贸易协定。`;
                    }
                    if (!state.diplomaticTies[proposal.from]) state.diplomaticTies[proposal.from] = {};
                    if (!state.diplomaticTies[proposal.to]) state.diplomaticTies[proposal.to] = {};
                    const replacedTrade = pactType && pactType !== 'TRADE_AGREEMENT'
                        && (state.diplomaticTies[proposal.from][proposal.to]?.type === 'TRADE_AGREEMENT'
                            || state.diplomaticTies[proposal.to][proposal.from]?.type === 'TRADE_AGREEMENT');
                    state.diplomaticTies[proposal.from][proposal.to] = { type: pactType, turns_left: duration };
                    state.diplomaticTies[proposal.to][proposal.from] = { type: pactType, turns_left: duration };
                    // Commands can replace and re-sign a treaty before the next simulation tick.
                    if (replacedTrade) advanceCivicTradePolicies(state, [proposal.from, proposal.to]);

                    if (state.totalWarSandbox) {
                        const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
                        if (pactType === 'NON_AGGRESSION' && isAtWar(state, proposal.from, proposal.to)) {
                            const cease = proposeCeasefire(state, proposal.from, proposal.to, { nowMs, reason: 'non_aggression_pact' });
                            if (cease.ok) {
                                root.relations[cease.relationKey] = cease.relation;
                            }
                        } else {
                            const cool = adjustTension(state, proposal.from, proposal.to, -22, { nowMs, reason: pactType.toLowerCase() });
                            if (cool.ok) {
                                root.relations[cool.relationKey] = cool.relation;
                            }
                        }
                        state.totalWarSandbox.diplomacy = root;
                    }
                    state.log.unshift({ turn: turnNum, factionId, message });
                }
            } else {
                state.log.unshift({ turn: turnNum, factionId, message: `${state.factions[factionId].name} 拒绝了来自 ${proposer?.name || proposal.from} 的 ${proposal.type}。`});
            }
            state.diplomaticProposals.splice(proposalIndex, 1);
        }
    });
}
