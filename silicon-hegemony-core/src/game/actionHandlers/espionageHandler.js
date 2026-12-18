// src/game/actionHandlers/espionageHandler.js

import { COSTS, ESPIONAGE_SUBTYPES, INTRIGUE_CONSTANTS } from '../constants.js';
import { createDeterministicRandom } from './battleUtils.js';
import { resolveDiplomacyAndCyberModifiers } from '../unifiedModifiers.js';
import { applyCappedDiplomaticTension } from '../diplomacySystem.js';

export function handleScout(state, factionId, payload) {
    const { territory_id } = payload;
    const faction = state.factions[factionId];
    const territory = state.territories[territory_id];
    const turnNum = state.turn?.number ?? state.turn ?? 1;

    if (!territory) { state.log.unshift({ turn: turnNum, factionId, message: `侦察失败：无效的领土ID。` }); return; }
    if (territory.owner === factionId) { state.log.unshift({ turn: turnNum, factionId, message: `侦察失败：不能侦察自己的领土 ${territory_id}。` }); return; }
    if (faction.money < COSTS.SCOUT) { state.log.unshift({ turn: turnNum, factionId, message: `侦察失败：资金不足，需要 ${COSTS.SCOUT}。` }); return; }

    faction.money -= COSTS.SCOUT;
    if (!faction.scouted_territories) {
        faction.scouted_territories = [];
    }
    if (!faction.scouted_territories.includes(territory_id)) {
        faction.scouted_territories.push(territory_id);
    }
    state.log.unshift({ turn: turnNum, factionId, message: `已派出侦察兵前往 ${territory_id}。` });
}

export function handleEspionage(state, factionId, payload) {
    const { subtype, target_territory_id, target_faction_id } = payload;
    const actingFaction = state.factions[factionId];
    const turnNum = state.turn?.number ?? state.turn ?? 1;
    if (actingFaction.money < COSTS.ESPIONAGE) { state.log.unshift({ turn: turnNum, factionId, message: `间谍行动失败：资金不足。` }); return; }
    let targetFaction;
    let targetTerritory;
    if (subtype === ESPIONAGE_SUBTYPES.STEAL_FUNDS) {
        targetFaction = state.factions[target_faction_id];
        if (!targetFaction) { state.log.unshift({ turn: turnNum, factionId, message: `间谍行动失败：无效的目标势力ID。` }); return; }
    } else {
        targetTerritory = state.territories[target_territory_id];
        if (!targetTerritory) { state.log.unshift({ turn: turnNum, factionId, message: `间谍行动失败：无效的目标领土ID。` }); return; }
        if (!targetTerritory.owner) { state.log.unshift({ turn: turnNum, factionId, message: `间谍行动失败：不能对中立领土执行此行动。` }); return; }
        targetFaction = state.factions[targetTerritory.owner];
    }
    if (targetFaction.id === factionId) { state.log.unshift({ turn: turnNum, factionId, message: `间谍行动失败：不能以自己为目标。` }); return; }
    actingFaction.money -= COSTS.ESPIONAGE;
    const targetFactionIdForPenalty = targetFaction.id;
    const actorMods = resolveDiplomacyAndCyberModifiers(state, factionId);
    const targetMods = resolveDiplomacyAndCyberModifiers(state, targetFactionIdForPenalty);
    const successRate = INTRIGUE_CONSTANTS.ESPIONAGE_BASE_SUCCESS_RATE
        - (targetFaction.avgSatisfaction - 75) / 500
        + actorMods.espionageSuccessBonus
        - targetMods.cyberDefense * 0.35;
    const finalSuccessRate = Math.max(0.1, Math.min(0.95, successRate));
    const seedString = `${turnNum}-${factionId}-${targetFactionIdForPenalty || target_territory_id}`;
    const seededRandom = createDeterministicRandom(seedString);
    const isSuccess = seededRandom() < finalSuccessRate;
    let message = `对 ${targetFaction.name} 发起了 ${subtype} 间谍行动...`;
    if (isSuccess) {
        message += ' 行动成功！';
        switch (subtype) {
            case ESPIONAGE_SUBTYPES.SABOTAGE:
                targetTerritory.sabotaged_turns = (targetTerritory.sabotaged_turns || 0) + 3;
                message += ` ${target_territory_id} 的工厂将在未来3回合内停止运作。`;
                break;
            case ESPIONAGE_SUBTYPES.INCITE_UNREST:
                targetTerritory.satisfaction = Math.max(0, targetTerritory.satisfaction - 30);
                message += ` ${target_territory_id} 的民心大幅下降。`;
                break;
            case ESPIONAGE_SUBTYPES.STEAL_FUNDS: {
                const stolenAmount = Math.floor(targetFaction.money * 0.1);
                targetFaction.money -= stolenAmount;
                actingFaction.money += stolenAmount;
                message += ` 成功窃取了 ${stolenAmount} 资金。`;
                break;
            }
        }
        applyCappedDiplomaticTension(state, factionId, targetFactionIdForPenalty, 8, {
            maxTension: 90,
            nowMs: state.simulationTimeMs ?? 0,
            reason: 'espionage_incident',
        });
    } else {
        message += ' 行动失败并被发现！';
        if (!state.diplomaticTies[factionId]) state.diplomaticTies[factionId] = {};
        if (!state.diplomaticTies[targetFactionIdForPenalty]) state.diplomaticTies[targetFactionIdForPenalty] = {};
        delete state.diplomaticTies[factionId][targetFactionIdForPenalty];
        delete state.diplomaticTies[targetFactionIdForPenalty][factionId];
        actingFaction.reputation_penalty = { turns: 5, value: -10 };
        applyCappedDiplomaticTension(state, factionId, targetFactionIdForPenalty, 16, {
            maxTension: 95,
            nowMs: state.simulationTimeMs ?? 0,
            reason: 'espionage_caught',
        });
        message += ` ${actingFaction.name} 的外交声誉受损。`;
    }
    state.log.unshift({ turn: turnNum, factionId, message });
}
