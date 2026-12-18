// Compatibility entry for existing clients + shared diplomacy truth projection.
import { generatePromptForFaction as generateBasePromptForFaction } from '../ai/context/promptGenerator.js';
import { summarizeDiplomacy } from './diplomacySystem.js';

export function generatePromptForFaction(faction, factionAiConfig = {}, state, options = {}) {
    const raw = generateBasePromptForFaction(faction, factionAiConfig, state, options);
    if (!faction?.id || !state) {
        return raw;
    }

    let payload;
    try {
        payload = JSON.parse(raw);
    } catch {
        return raw;
    }

    if (payload?.Board?.diplomacy && typeof payload.Board.diplomacy === 'object') {
        const sharedSummary = summarizeDiplomacy(state, faction.id, { verbose: true });
        payload.Board.diplomacy = {
            ...payload.Board.diplomacy,
            factionId: sharedSummary.factionId,
            atWarWith: sharedSummary.atWarWith,
            alliedWith: sharedSummary.alliedWith,
            hostileFactionIds: sharedSummary.hostileFactionIds,
            warCount: sharedSummary.warCount,
            relations: sharedSummary.relations,
            warGoalTypes: sharedSummary.warGoalTypes,
            activeWarGoals: sharedSummary.activeWarGoals,
            resolvedWarGoals: sharedSummary.resolvedWarGoals,
            sanctionedTargets: sharedSummary.sanctionedTargets,
            sanctionedBy: sharedSummary.sanctionedBy,
            sanctions: sharedSummary.sanctions,
            recentEvents: sharedSummary.recentEvents,
            strikeGating: {
                requiredAuthorization: ['active_war', 'retaliation', 'deterrence'],
                forbiddenStates: ['ceasefire', 'alliance'],
            },
        };
    }

    return JSON.stringify(payload);
}
