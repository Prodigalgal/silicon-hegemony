import { ACTION_TYPES } from '../game/constants.js';
import { getAdjacentTerritories } from '../game/mapUtils.js';

function normalizeResponseLanguage(language) {
    return language === 'en' ? 'en' : 'zh';
}

function getFallbackCopy(language) {
    if (normalizeResponseLanguage(language) === 'en') {
        return {
            missingConfig: (name) => `Missing AI configuration for ${name}; using a local fallback proposal.`,
            missingApiKey: (name) => `Missing API Key for ${name}; using a local fallback proposal.`,
            attackReason: 'No usable LLM configuration is available, so the local fallback keeps the simulation moving with minimal border pressure.',
            attackObjective: 'Maintain border pressure.',
            buildReason: 'No usable LLM configuration is available, so the local fallback prioritizes the economic base.',
            buildObjective: 'Strengthen the economy and long-term industrial base.',
            waitObjective: 'Wait for an executable opportunity.',
        };
    }

    return {
        missingConfig: (name) => `缺少 ${name} 的 AI 配置，使用本地保底 proposal。`,
        missingApiKey: (name) => `缺少 ${name} 的 API Key，使用本地保底 proposal。`,
        attackReason: '缺少可用 LLM 配置时，使用最低限度本地策略保持模拟流动。',
        attackObjective: '维持边境压力。',
        buildReason: '缺少可用 LLM 配置时，优先补强经济基础。',
        buildObjective: '补强经济与长期工业基础。',
        waitObjective: '等待可执行机会。',
    };
}

export function createFallbackDecision(factionId, gameState, reason, responseLanguage = 'zh') {
    const copy = getFallbackCopy(responseLanguage);
    const ownedTerritories = Object.values(gameState.territories ?? {})
        .filter((territory) => territory.owner === factionId);

    const attackCandidate = ownedTerritories
        .map((from) => {
            const targetId = getAdjacentTerritories(from.id)
                .find((neighborId) => gameState.territories[neighborId]?.owner !== factionId);
            return targetId ? { from, target: gameState.territories[targetId] } : null;
        })
        .find(Boolean);

    if (attackCandidate && (attackCandidate.from.army?.regulars ?? 0) >= 1000) {
        return {
            proposals: [{
                proposalId: `fallback_attack_${Date.now()}`,
                operationType: ACTION_TYPES.ATTACK,
                priority: 60,
                params: {
                    from_territory_id: attackCandidate.from.id,
                    to_territory_id: attackCandidate.target.id,
                    army_to_send: {
                        regulars: Math.min(3000, Math.floor((attackCandidate.from.army.regulars ?? 0) * 0.25)),
                        militia: 0,
                    },
                },
                reason: copy.attackReason,
            }],
            memoryPatch: { shortTermObjective: copy.attackObjective },
            reasoningSummary: reason,
        };
    }

    const buildTarget = ownedTerritories.find((territory) => (territory.civilian_factories ?? 0) < 3)
        ?? ownedTerritories[0];

    if (buildTarget) {
        return {
            proposals: [{
                proposalId: `fallback_build_${Date.now()}`,
                operationType: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
                priority: 40,
                params: { territory_id: buildTarget.id },
                reason: copy.buildReason,
            }],
            memoryPatch: { shortTermObjective: copy.buildObjective },
            reasoningSummary: reason,
        };
    }

    return {
        proposals: [],
        memoryPatch: { shortTermObjective: copy.waitObjective },
        reasoningSummary: reason,
    };
}

export function buildFallbackUnavailableReason(kind, factionName, responseLanguage = 'zh') {
    const copy = getFallbackCopy(responseLanguage);
    return kind === 'apiKey' ? copy.missingApiKey(factionName) : copy.missingConfig(factionName);
}
