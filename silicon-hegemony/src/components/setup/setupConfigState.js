import { COMMANDER_ARCHETYPES } from '@silicon-hegemony/core/store/prompt.js';
import { normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import {
    DEFAULT_START_LOCATION_CONFIG,
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    START_MAP_SCOPE,
    normalizeStartLocationConfig,
} from '@silicon-hegemony/core/game/utils.js';

export const STORAGE_KEY = 'SILICON_HEGEMONY_CONFIG_V1';

export const FACTION_PALETTE = Object.freeze([
    '#e11d48', '#2563eb', '#10b981', '#f59e0b',
    '#8b5cf6', '#06b6d4', '#f97316', '#ec4899',
]);

export const commanderOptions = [
    { name: 'Custom', description: "AI的行为将完全由下方的'补充策略'文本框定义。" },
    ...Object.values(COMMANDER_ARCHETYPES),
];

export const createInitialFactionConfig = (index, isHuman = false) => {
    const commander = commanderOptions[(index + 1) % commanderOptions.length] || commanderOptions[1];
    return normalizeAiConfig({
        name: `Faction ${index + 1}`,
        isHuman,
        commanderName: commander.name,
        supplementalStrategy: '',
        providerId: 'openai_compatible',
    });
};

export const normalizeConfigMap = (configs = {}) => Object.fromEntries(
    Object.entries(configs).map(([id, config]) => [id, normalizeAiConfig(config)]),
);

export const getStoredFactionConfig = (savedData) => {
    if (savedData?.factionsConfig && typeof savedData.factionsConfig === 'object') {
        return savedData.factionsConfig;
    }
    return savedData && typeof savedData === 'object' ? savedData : {};
};

export const createDefaultCampaignStartConfig = () => normalizeStartLocationConfig({
    ...DEFAULT_START_LOCATION_CONFIG,
    startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
    useStrategicBoard: true,
    mapSeed: generateRandomSeedCode(),
    regionCount: 76,
    archetype: 'continental',
});

export const getStoredStartLocationConfig = (savedData) => {
    if (savedData?.startLocationConfig && typeof savedData.startLocationConfig === 'object') {
        const stored = savedData.startLocationConfig;
        if (stored.startMode === START_LOCATION_MODE.WORLD_EARTH || (!stored.startMode && (stored.countryName || stored.territoryId))) {
            return normalizeStartLocationConfig({
                ...stored,
                startMode: START_LOCATION_MODE.WORLD_EARTH,
                useStrategicBoard: stored.useStrategicBoard !== false,
            });
        }
        return normalizeStartLocationConfig({
            ...stored,
            startMode: stored.startMode || START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            useStrategicBoard: true,
            mapSeed: stored.mapSeed || generateRandomSeedCode(),
        });
    }
    return createDefaultCampaignStartConfig();
};

export const getMapCountryLabel = (startLocationConfig, countryOptions, t) => {
    if (!startLocationConfig.mapCountryName) {
        return t('setup.followPlayerCountry');
    }
    const country = countryOptions.find((option) => option.countryName === startLocationConfig.mapCountryName);
    return country?.label || startLocationConfig.mapCountryName;
};

export const getStartLocationSummary = (startLocationConfig, countryOptions, territoryOptions, t) => {
    const normalizedConfig = normalizeStartLocationConfig(startLocationConfig);
    if (normalizedConfig.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN) {
        return `随机战役素板 · 种子 ${normalizedConfig.mapSeed || 'AUTO'} · ${normalizedConfig.regionCount || 76} 战区 (${normalizedConfig.archetype})`;
    }
    const scopeLabel = normalizedConfig.startScope === START_LOCATION_SCOPE.COUNTRY
        ? t('setup.country')
        : t('setup.territory');
    const mapScopeLabel = normalizedConfig.mapScope === START_MAP_SCOPE.COUNTRY
        ? t('setup.countryMapSummary', { country: getMapCountryLabel(normalizedConfig, countryOptions, t) })
        : t('setup.wholeGlobe');
    let startLabel = '';

    if (normalizedConfig.selectionMode === START_LOCATION_SELECTION_MODE.RANDOM) {
        startLabel = t('setup.randomScope', { scope: scopeLabel });
    } else if (normalizedConfig.startScope === START_LOCATION_SCOPE.COUNTRY) {
        const country = countryOptions.find((option) => option.countryName === normalizedConfig.countryName);
        startLabel = t('setup.specificCountrySummary', { country: country?.label || t('setup.specificCountry') });
    } else {
        const territory = territoryOptions.find((option) => option.territoryId === normalizedConfig.territoryId);
        startLabel = t('setup.specificTerritorySummary', { territory: territory?.label || t('setup.specificTerritory') });
    }

    return `${startLabel} · ${t('setup.mapSummary', { scope: mapScopeLabel })}`;
};
