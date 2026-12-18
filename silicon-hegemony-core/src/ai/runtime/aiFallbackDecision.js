import { createLocalRuleCommandDecision } from '../strategy/localCommandPlanner.js';
import { normalizeResponseLanguage } from '../policy/responseLanguage.js';

function getFallbackCopy(language) {
    if (normalizeResponseLanguage(language) === 'en') {
        return {
            missingConfig: (name) => `Missing AI configuration for ${name}; using local rule command intents.`,
            missingApiKey: (name) => `Missing API Key for ${name}; using local rule command intents.`,
            llmDisabled: (name) => `LLM strategy is disabled for ${name}; using local rule command intents.`,
            requestFailed: (name) => `LLM request failed for ${name}; using local rule command intents.`,
        };
    }

    return {
        missingConfig: (name) => `缺少 ${name} 的 AI 配置，使用本地规则 command intent。`,
        missingApiKey: (name) => `缺少 ${name} 的 API Key，使用本地规则 command intent。`,
        llmDisabled: (name) => `${name} 已关闭 LLM 策略，使用本地规则 command intent。`,
        requestFailed: (name) => `${name} 的 LLM 请求失败，使用本地规则 command intent。`,
    };
}

export function createFallbackDecision(factionId, gameState, reason, responseLanguage = 'zh', options = {}) {
    return createLocalRuleCommandDecision(factionId, gameState, {
        responseLanguage,
        reasoningSummary: reason,
        aiConfig: options.aiConfig ?? null,
    });
}

export function buildFallbackUnavailableReason(kind, factionName, responseLanguage = 'zh') {
    const copy = getFallbackCopy(responseLanguage);
    if (kind === 'apiKey') return copy.missingApiKey(factionName);
    if (kind === 'disabled') return copy.llmDisabled(factionName);
    if (kind === 'requestFailed') return copy.requestFailed(factionName);
    return copy.missingConfig(factionName);
}
