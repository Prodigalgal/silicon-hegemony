import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import {
    Box,
    Button,
    CircularProgress,
    Container,
    Grid,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { useGameClient } from '../hooks/useGameClient.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useTerritoryGeometryContext } from '../context/TerritoryGeometryContext.jsx';
import { reconcileFactionConfigsForCount } from './setupScreenConfigHelpers.js';
import {
    buildCountrySelectionOptionsFromCatalog,
    buildTerritorySelectionOptionsFromCatalog,
} from '@silicon-hegemony/core/game/mapUtils.js';
import { setTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import {
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    normalizeStartLocationConfig,
} from '@silicon-hegemony/core/game/utils.js';
import { getProviderById, normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';
import { getAiSetupIssue, hasDefaultAiCredential } from '@silicon-hegemony/core/services/aiModelDiscovery.js';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import GlobalTheaterStep from './setup/GlobalTheaterStep.jsx';
import FactionRosterStep, { FactionConfigCard } from './setup/FactionRosterStep.jsx';
import AiEngineStep from './setup/AiEngineStep.jsx';
import MissionBriefingStep from './setup/MissionBriefingStep.jsx';
import {
    STORAGE_KEY,
    createDefaultCampaignStartConfig,
    createInitialFactionConfig,
    getStoredFactionConfig,
    getStoredStartLocationConfig,
    normalizeConfigMap,
} from './setup/setupConfigState.js';

export default function SetupScreen({
    isSingleFactionMode = false,
    factionIdToConfigure,
    initialConfig,
    onConfigSave,
    onCancel,
    isSaving = false,
}) {
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const { t } = useI18n();
    const { error: mapDataError, loading: isMapDataLoading, territoryCatalog } = useTerritoryGeometryContext();

    const [activeStep, setActiveStep] = useState(0);
    const [factionCount, setFactionCount] = useState(2);
    const [factionsConfig, setFactionsConfig] = useState({});
    const [startLocationConfig, setStartLocationConfig] = useState(createDefaultCampaignStartConfig);
    const [loadStatus, setLoadStatus] = useState('');
    const [hasInitializedFactionConfigs, setHasInitializedFactionConfigs] = useState(false);
    const [hasServerDefaultKey, setHasServerDefaultKey] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        hasDefaultAiCredential(controller.signal)
            .then((available) => {
                if (!controller.signal.aborted) setHasServerDefaultKey(available);
            })
            .catch(() => {});
        return () => controller.abort();
    }, []);

    const startLocationOptions = useMemo(() => {
        if (!territoryCatalog) return { countries: [], territories: [] };
        return {
            countries: buildCountrySelectionOptionsFromCatalog(territoryCatalog),
            territories: buildTerritorySelectionOptionsFromCatalog(territoryCatalog),
        };
    }, [territoryCatalog]);
    const isProceduralMode = startLocationConfig.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN;
    const isMapCatalogReady = isProceduralMode || Boolean(territoryCatalog);

    useEffect(() => {
        if (!isProceduralMode && territoryCatalog) {
            setTerritoryCatalog(territoryCatalog);
        }
    }, [isProceduralMode, territoryCatalog]);

    const steps = [
        t('setup.steps.global'),
        t('setup.steps.factions'),
        t('setup.steps.aiService'),
        t('setup.steps.review'),
    ];

    useEffect(() => {
        if (isSingleFactionMode) {
            if (factionIdToConfigure && initialConfig) {
                setFactionsConfig({ [factionIdToConfigure]: normalizeAiConfig(initialConfig) });
                setHasInitializedFactionConfigs(true);
            }
            return;
        }
        const savedConfigStr = localStorage.getItem(STORAGE_KEY);
        let initialConfigs = {};
        let initialCount = 2;
        if (savedConfigStr) {
            try {
                const savedData = JSON.parse(savedConfigStr);
                if (savedData && typeof savedData === 'object') {
                    const savedFactionConfig = getStoredFactionConfig(savedData);
                    const savedCount = Object.keys(savedFactionConfig).length;
                    if (savedCount >= 2) {
                        initialCount = savedCount;
                        setFactionCount(savedCount);
                    }
                    initialConfigs = normalizeConfigMap(savedFactionConfig);
                    setStartLocationConfig(getStoredStartLocationConfig(savedData));
                    setLoadStatus('setup.cacheRestored');
                }
            } catch (e) {
                console.error('Failed to parse saved config', e);
            }
        }
        for (let i = 0; i < initialCount; i += 1) {
            const id = `faction_${i + 1}`;
            if (!initialConfigs[id]) initialConfigs[id] = createInitialFactionConfig(i, i === 0);
        }
        setFactionsConfig(normalizeConfigMap(initialConfigs));
        setHasInitializedFactionConfigs(true);
    }, [isSingleFactionMode, factionIdToConfigure, initialConfig]);

    useEffect(() => {
        if (!isSingleFactionMode && hasInitializedFactionConfigs) {
            setFactionsConfig((prev) => reconcileFactionConfigsForCount(prev, factionCount, createInitialFactionConfig));
        }
    }, [factionCount, hasInitializedFactionConfigs, isSingleFactionMode]);

    useEffect(() => {
        if (isSingleFactionMode) return;
        setStartLocationConfig((prev) => {
            const normalized = normalizeStartLocationConfig(prev);
            if (normalized.selectionMode !== START_LOCATION_SELECTION_MODE.SPECIFIC) return normalized;
            if (normalized.startScope === START_LOCATION_SCOPE.COUNTRY && !normalized.countryName && startLocationOptions.countries[0]) {
                return { ...normalized, countryName: startLocationOptions.countries[0].countryName };
            }
            if (normalized.startScope === START_LOCATION_SCOPE.TERRITORY && !normalized.territoryId && startLocationOptions.territories[0]) {
                return { ...normalized, territoryId: startLocationOptions.territories[0].territoryId };
            }
            return normalized;
        });
    }, [isSingleFactionMode, startLocationConfig.startScope, startLocationConfig.selectionMode, startLocationOptions.countries, startLocationOptions.territories]);

    const handleConfigChange = (id, fieldOrConfig, value) => {
        setFactionsConfig((prev) => {
            if (typeof fieldOrConfig === 'object' && fieldOrConfig !== null) {
                return { ...prev, [id]: normalizeAiConfig(fieldOrConfig) };
            }
            const config = { ...prev[id], [fieldOrConfig]: value };
            if (fieldOrConfig === 'llmEnabled') delete config.aiExecutionMode;
            return { ...prev, [id]: config };
        });
    };

    const handleStartLocationChange = (fieldOrPatch, value) => {
        setStartLocationConfig((prev) => {
            const patch = typeof fieldOrPatch === 'object' && fieldOrPatch !== null
                ? fieldOrPatch
                : { [fieldOrPatch]: value };
            return normalizeStartLocationConfig({ ...prev, ...patch });
        });
    };

    const handleClearCache = () => {
        localStorage.removeItem(STORAGE_KEY);
        setLoadStatus('setup.cacheCleared');
        const defaults = {};
        for (let i = 0; i < factionCount; i += 1) {
            defaults[`faction_${i + 1}`] = createInitialFactionConfig(i, i === 0);
        }
        setFactionsConfig(defaults);
        setStartLocationConfig(createDefaultCampaignStartConfig());
        dispatch(showSnackbar({ message: t('setup.cacheClearedMessage'), severity: 'info' }));
    };

    const getResolvedStartLocationConfig = () => {
        const normalized = normalizeStartLocationConfig(startLocationConfig);
        if (normalized.startMode === START_LOCATION_MODE.WORLD_EARTH && normalized.mapScope === 'COUNTRY') {
            const fallbackCountry = normalized.mapCountryName
                || (startLocationOptions.countries.some((c) => c.countryName === 'China') ? 'China' : startLocationOptions.countries[0]?.countryName)
                || '';
            const countryTerritories = startLocationOptions.territories.filter((o) => o.countryName === fallbackCountry);
            const fallbackTerritory = countryTerritories.some((o) => o.territoryId === normalized.territoryId)
                ? normalized.territoryId
                : (countryTerritories[0]?.territoryId || startLocationOptions.territories[0]?.territoryId || '');
            return normalizeStartLocationConfig({
                ...normalized,
                mapCountryName: fallbackCountry,
                territoryId: normalized.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC ? fallbackTerritory : normalized.territoryId,
            });
        }
        if (normalized.selectionMode !== START_LOCATION_SELECTION_MODE.SPECIFIC) return normalized;
        if (normalized.startScope === START_LOCATION_SCOPE.COUNTRY) {
            return normalizeStartLocationConfig({
                ...normalized,
                countryName: normalized.countryName || startLocationOptions.countries[0]?.countryName || '',
            });
        }
        return normalizeStartLocationConfig({
            ...normalized,
            territoryId: normalized.territoryId || startLocationOptions.territories[0]?.territoryId || '',
        });
    };

    const handleStartGame = () => {
        if (!isMapCatalogReady) {
            dispatch(showSnackbar({
                message: mapDataError ? t('setup.mapDataError') : t('setup.mapDataLoading'),
                severity: mapDataError ? 'error' : 'info',
            }));
            return;
        }
        const finalConfigsArray = Object.values(factionsConfig);
        const finalStartLocationConfig = getResolvedStartLocationConfig();

        for (const config of finalConfigsArray) {
            if (config.isHuman || !normalizeAiConfig(config).llmEnabled) continue;
            const issue = getAiSetupIssue(config, hasServerDefaultKey);
            if (issue) {
                const provider = getProviderById();
                dispatch(showSnackbar({ message: t(issue, { name: config.name, label: provider.apiKeyLabel }), severity: 'error' }));
                setActiveStep(2);
                return;
            }
        }

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ factionsConfig, startLocationConfig: finalStartLocationConfig }));
        } catch (e) {
            console.warn('无法保存配置到本地存储', e);
        }
        gameClient.setAiConfigurations(factionsConfig);
        gameClient.startGame({ factionsConfig: finalConfigsArray, startLocationConfig: finalStartLocationConfig });
    };

    if (isSingleFactionMode) {
        const config = factionsConfig[factionIdToConfigure];
        if (!config) return <Container sx={{ py: 4 }}><Typography>{t('setup.loadingConfig')}</Typography></Container>;
        return (
            <Container maxWidth="sm" sx={{ py: 4 }}>
                <Paper sx={{ p: { xs: 2.5, md: 4 }, borderRadius: 3 }}>
                    <Typography variant="h5" component="h1" gutterBottom align="center">
                        {t('setup.singleFactionTitle', { name: config.name })}
                    </Typography>
                    <FactionConfigCard
                        config={config}
                        onConfigChange={(field, value) => handleConfigChange(factionIdToConfigure, field, value)}
                    />
                    <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
                        <Button variant="outlined" color="secondary" onClick={onCancel} disabled={isSaving}>{t('common.cancel')}</Button>
                        <Button
                            variant="contained"
                            color="primary"
                            onClick={() => onConfigSave(config)}
                            disabled={isSaving}
                            startIcon={isSaving ? <CircularProgress size={20} color="inherit" /> : null}
                        >
                            {isSaving ? t('setup.saving') : t('setup.saveAndReturn')}
                        </Button>
                    </Stack>
                </Paper>
            </Container>
        );
    }

    const isLastStep = activeStep === steps.length - 1;

    return (
        <Box className="sh-backdrop-stage" sx={{ py: { xs: 2.5, md: 4 }, px: 2 }}>
            <Box className="sh-backdrop-grid" />
            <Container maxWidth="lg" sx={{ position: 'relative', zIndex: 2 }}>
                <Box className="sh-hero-card" sx={{ p: { xs: 2.5, md: 4 } }}>
                    <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={2} sx={{ mb: 3 }}>
                        <Box>
                            <Typography variant="h4" component="h1" sx={{ fontWeight: 900 }}>
                                {t('setup.title')}
                            </Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                                {t('setup.subtitle')}
                            </Typography>
                        </Box>
                        <LanguageSwitcher />
                    </Stack>

                    <Grid container spacing={1.25} sx={{ mb: 3 }}>
                        {steps.map((label, index) => {
                            const isActive = index === activeStep;
                            const isDone = index < activeStep;
                            return (
                                <Grid size={{ xs: 6, md: 3 }} key={label}>
                                    <Box
                                        className={`sh-setup-step-pill ${isActive ? 'is-active' : isDone ? 'is-done' : ''}`}
                                        onClick={() => index <= activeStep && setActiveStep(index)}
                                        sx={{ cursor: index <= activeStep ? 'pointer' : 'default' }}
                                    >
                                        <Box
                                            sx={{
                                                width: 24,
                                                height: 24,
                                                borderRadius: '999px',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                fontSize: '0.75rem',
                                                fontWeight: 800,
                                                bgcolor: isActive ? 'primary.main' : isDone ? 'success.main' : 'rgba(148,163,184,0.18)',
                                                color: isActive || isDone ? '#040a14' : 'text.secondary',
                                                flexShrink: 0,
                                            }}
                                        >
                                            {isDone ? <CheckCircleIcon sx={{ fontSize: 15 }} /> : index + 1}
                                        </Box>
                                        <Typography variant="caption" fontWeight={700} noWrap color={isActive ? 'primary.light' : 'text.primary'}>
                                            {label}
                                        </Typography>
                                    </Box>
                                </Grid>
                            );
                        })}
                    </Grid>

                    <Box sx={{ minHeight: 280 }}>
                        {activeStep === 0 && (
                            <GlobalTheaterStep
                                factionCount={factionCount}
                                onFactionCountChange={setFactionCount}
                                onClearCache={handleClearCache}
                                loadStatus={loadStatus}
                                isMapCatalogReady={isMapCatalogReady}
                                mapDataError={mapDataError}
                                startLocationConfig={startLocationConfig}
                                onStartLocationChange={handleStartLocationChange}
                                startLocationOptions={startLocationOptions}
                                territoryCatalog={territoryCatalog}
                            />
                        )}
                        {activeStep === 1 && (
                            <FactionRosterStep factionsConfig={factionsConfig} onConfigChange={handleConfigChange} />
                        )}
                        {activeStep === 2 && (
                            <AiEngineStep
                                factionsConfig={factionsConfig}
                                onConfigChange={handleConfigChange}
                                hasServerDefaultKey={hasServerDefaultKey}
                            />
                        )}
                        {activeStep === 3 && (
                            <MissionBriefingStep
                                factionsConfig={factionsConfig}
                                startLocationConfig={getResolvedStartLocationConfig()}
                                countryOptions={startLocationOptions.countries}
                                territoryOptions={startLocationOptions.territories}
                            />
                        )}
                    </Box>

                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        sx={{ mt: 3.5, pt: 2.5, borderTop: '1px solid rgba(148, 163, 184, 0.14)' }}
                    >
                        <Button
                            disabled={activeStep === 0}
                            onClick={() => setActiveStep((prev) => prev - 1)}
                            startIcon={<ArrowBackIcon />}
                            variant="outlined"
                        >
                            {t('common.back')}
                        </Button>
                        <Button
                            variant="contained"
                            color="primary"
                            onClick={isLastStep ? handleStartGame : () => setActiveStep((prev) => prev + 1)}
                            startIcon={isLastStep ? <SaveIcon /> : null}
                            endIcon={!isLastStep ? <ArrowForwardIcon /> : null}
                            disabled={isLastStep && !isProceduralMode && (isMapDataLoading || !isMapCatalogReady)}
                            sx={{ px: 3 }}
                        >
                            {isLastStep ? t('setup.saveAndStart') : t('setup.next')}
                        </Button>
                    </Stack>
                </Box>
            </Container>
        </Box>
    );
}
