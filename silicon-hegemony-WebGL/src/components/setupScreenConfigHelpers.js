import { normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';

const createDefaultFactionConfig = (index, isHuman = false) => normalizeAiConfig({
    name: `Faction ${index + 1}`,
    isHuman,
    providerId: 'openai_compatible',
});

export function reconcileFactionConfigsForCount(
    previousConfigs = {},
    factionCount = 2,
    createMissingFactionConfig = createDefaultFactionConfig,
) {
    const normalizedCount = Number.isFinite(Number(factionCount))
        ? Math.max(2, Math.floor(Number(factionCount)))
        : 2;
    const newConfigs = {};
    for (let i = 0; i < normalizedCount; i++) {
        const id = `faction_${i + 1}`;
        const fallbackConfig = createMissingFactionConfig(i, i === 0);
        newConfigs[id] = normalizeAiConfig(previousConfigs[id] || fallbackConfig);
    }
    return newConfigs;
}
