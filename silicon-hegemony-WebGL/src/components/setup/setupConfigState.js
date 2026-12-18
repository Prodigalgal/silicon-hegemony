import { COMMANDER_ARCHETYPES } from '@silicon-hegemony/core/store/prompt.js';
import { AI_EXECUTION_MODES, normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import {
    DEFAULT_START_LOCATION_CONFIG,
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    START_MAP_SCOPE,
    normalizeStartLocationConfig,
} from '@silicon-hegemony/core/game/utils.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';
import { interpolateTranslation, translations } from '@silicon-hegemony/core/i18n/translations.js';

export const STORAGE_KEY = 'SILICON_HEGEMONY_CONFIG_V1';

export const FACTION_PALETTE = Object.freeze([
    '#e11d48', '#2563eb', '#10b981', '#d97706',
    '#8b5cf6', '#06b6d4', '#ea580c', '#ec4899',
]);

export const commanderOptions = [
    { name: 'Custom', description: "AI的行为将完全由下方的'补充策略'文本框定义。" },
    ...Object.values(COMMANDER_ARCHETYPES),
];

export const createInitialFactionConfig = (index, isHuman = false, language = 'en') => {
    const commander = commanderOptions[(index + 1) % commanderOptions.length] || commanderOptions[1];
    const nameTemplate = translations[language]?.['setup.defaultFactionName'] ?? translations.en['setup.defaultFactionName'];
    return normalizeAiConfig({
        name: interpolateTranslation(nameTemplate, { number: index + 1 }),
        isHuman,
        commanderName: commander.name,
        supplementalStrategy: '',
        providerId: 'openai_compatible',
        // Local Play must be launchable offline. Saved and explicitly selected
        // provider modes still use the normal credentials check.
        aiExecutionMode: AI_EXECUTION_MODES.LOCAL_RULES,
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
    frontierFounding: true,
    startingEra: ERA_IDS.PRIMITIVE,
    mapSeed: generateRandomSeedCode(),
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
                startingEra: stored.startingEra || ERA_IDS.PRIMITIVE,
            });
        }
        return normalizeStartLocationConfig({
            ...stored,
            startMode: stored.startMode || START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            useStrategicBoard: true,
            frontierFounding: stored.frontierFounding !== false,
            startingEra: stored.startingEra || ERA_IDS.PRIMITIVE,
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
        const archKey = `setup.archetype.${normalizedConfig.archetype || 'continental'}`;
        const archTranslated = t(archKey);
        return t('setup.proceduralSummary', {
            seed: normalizedConfig.mapSeed || 'AUTO',
            count: normalizedConfig.regionCount,
            archetype: archTranslated !== archKey ? archTranslated : normalizedConfig.archetype,
        });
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
