import { COMMANDER_ARCHETYPES } from '../../store/prompt.js';
import { buildAiBoardContext } from './aiBoardContext.js';
import { usesStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { buildAiDecisionRules } from './aiDecisionRules.js';

export function generatePromptForFaction(faction, factionAiConfig = {}, state, options = {}) {
    const language = options.responseLanguage === 'en' ? 'en' : 'zh';
    const { commanderName, supplementalStrategy, customPrompt } = factionAiConfig;
    const planOptions = options.planOptions;
    return JSON.stringify({
        Rules: planOptions ? {
            instruction: language === 'en' ? 'Choose one listed option. Return JSON only.' : '选择一个候选计划，仅返回 JSON。',
            output: { optionId: 'PlanOptions[].id', reasoningSummary: 'string' },
        } : buildAiDecisionRules(language, {
            pixelSandbox: state?.pixelSandboxEnabled, strategicCommand: usesStrategicCommand(state), faction,
        }),
        Board: buildAiBoardContext(state, faction),
        ...(planOptions ? { PlanOptions: planOptions } : {}),
        CustomStrategy: {
            archetype: COMMANDER_ARCHETYPES[commanderName]?.description ?? '',
            playerInstructions: String(supplementalStrategy || customPrompt || '').trim(),
        },
    });
}
