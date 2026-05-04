/* src/components/SetupScreen.jsx */
import React, { useState, useEffect, useMemo } from 'react';
import { useDispatch } from 'react-redux';
import { useGameClient } from '../hooks/useGameClient.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { COMMANDER_ARCHETYPES } from '../store/prompt';
import { showSnackbar } from '../store/uiSlice';
import { testAIConnection } from '../services/llmService';
import { useTerritoryGeometryContext } from '../context/TerritoryGeometryContext.jsx';
import {
    buildCountrySelectionOptionsFromCatalog,
    buildTerritorySelectionOptionsFromCatalog,
} from '../game/mapUtils';
import {
    DEFAULT_START_LOCATION_CONFIG,
    START_MAP_SCOPE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    normalizeStartLocationConfig,
} from '../game/utils';
import {
    getProviderById,
    getProviderLabel,
    normalizeAiConfig,
} from '../services/aiProviders';
import {
    Container, Box, Typography, TextField, Select, MenuItem, FormControl, InputLabel, Button,
    Grid, Paper, Checkbox, FormControlLabel, Stack, Tooltip, Stepper, Step, StepLabel,
    StepContent, Chip, CircularProgress, IconButton, Alert
} from '@mui/material';
import PersonIcon from '@mui/icons-material/Person';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import SaveIcon from '@mui/icons-material/Save';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import LanguageSwitcher from './LanguageSwitcher.jsx';

const STORAGE_KEY = 'SILICON_HEGEMONY_CONFIG_V1'; // 本地存储Key

const commanderOptions = [{ name: "Custom", description: "AI的行为将完全由下方的'补充策略'文本框定义。" }, ...Object.values(COMMANDER_ARCHETYPES)];

const createInitialFactionConfig = (index, isHuman = false) => {
    const commander = commanderOptions[(index + 1) % commanderOptions.length] || commanderOptions[1];
    return normalizeAiConfig({
        name: `Faction ${index + 1}`,
        isHuman,
        commanderName: commander.name,
        supplementalStrategy: "",
        providerId: 'openai_compatible',
    });
};

const normalizeConfigMap = (configs = {}) => Object.fromEntries(
    Object.entries(configs).map(([id, config]) => [id, normalizeAiConfig(config)])
);

const getStoredFactionConfig = (savedData) => {
    if (savedData?.factionsConfig && typeof savedData.factionsConfig === 'object') {
        return savedData.factionsConfig;
    }

    return savedData && typeof savedData === 'object' ? savedData : {};
};

const getStoredStartLocationConfig = (savedData) => {
    if (savedData?.startLocationConfig && typeof savedData.startLocationConfig === 'object') {
        return normalizeStartLocationConfig(savedData.startLocationConfig);
    }

    return DEFAULT_START_LOCATION_CONFIG;
};

const getStartLocationSummary = (startLocationConfig, countryOptions, territoryOptions, t) => {
    const normalizedConfig = normalizeStartLocationConfig(startLocationConfig);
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

const getMapCountryLabel = (startLocationConfig, countryOptions, t) => {
    if (!startLocationConfig.mapCountryName) {
        return t('setup.followPlayerCountry');
    }

    const country = countryOptions.find((option) => option.countryName === startLocationConfig.mapCountryName);
    return country?.label || startLocationConfig.mapCountryName;
};

function FactionConfigCard({ config, onConfigChange }) {
    const { t } = useI18n();
    // ... (保持不变，省略以节省篇幅，实际代码中请保留原样)
    const selectedCommander = commanderOptions.find(c => c.name === config.commanderName) || commanderOptions[0];
    const isCustom = config.commanderName === 'Custom';
    const commanderDescription = isCustom ? t('setup.customCommanderDescription') : selectedCommander.description;

    return (
        <Stack spacing={2}>
            <FormControlLabel
                control={<Checkbox checked={config.isHuman} onChange={(e) => onConfigChange('isHuman', e.target.checked)} />}
                label={
                    <Box sx={{ display: 'flex', alignItems: 'center' }}>
                        {config.isHuman ? <PersonIcon sx={{ mr: 1 }} /> : <SmartToyIcon sx={{ mr: 1 }} />}
                        {config.isHuman ? t('setup.humanControlled') : t('setup.aiControlled')}
                    </Box>
                }
            />
            <TextField label={t('setup.factionName')} value={config.name} onChange={(e) => onConfigChange('name', e.target.value)} size="small" />
            {!config.isHuman && (
                <>
                    <FormControl fullWidth size="small">
                        <InputLabel>{t('setup.commanderArchetype')}</InputLabel>
                        <Select value={config.commanderName} label={t('setup.commanderArchetype')} onChange={(e) => onConfigChange('commanderName', e.target.value)}>
                            {commanderOptions.map(cmd => <MenuItem key={cmd.name} value={cmd.name}>{cmd.name}</MenuItem>)}
                        </Select>
                    </FormControl>
                    <Tooltip title={commanderDescription} placement="top-start">
                        <TextField
                            label={t('setup.supplementalStrategy')}
                            multiline
                            rows={4}
                            value={config.supplementalStrategy}
                            onChange={(e) => onConfigChange('supplementalStrategy', e.target.value)}
                            placeholder={isCustom ? t('setup.customStrategyPlaceholder') : t('setup.extraStrategyPlaceholder')}
                            helperText={t('setup.baseStrategy', { description: commanderDescription.substring(0, 50) })}
                        />
                    </Tooltip>
                </>
            )}
        </Stack>
    );
}

function AIServiceConfig({ factionsConfig, onConfigChange }) {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const aiFactions = Object.entries(factionsConfig).filter(([, config]) => !config.isHuman);
    const [testingById, setTestingById] = useState({});
    const [testResultById, setTestResultById] = useState({});

    if (aiFactions.length === 0) {
        return <Typography sx={{ color: 'text.secondary', textAlign: 'center', mt: 2 }}>{t('setup.noAiFactions')}</Typography>;
    }

    const handleTestConnection = async (id) => {
        const config = normalizeAiConfig(factionsConfig[id]);
        const provider = getProviderById();

        if (!config.apiKey.trim()) {
            dispatch(showSnackbar({ message: t('setup.needApiKey', { name: config.name, label: provider.apiKeyLabel }), severity: 'warning' }));
            return;
        }

        if (!config.model.trim()) {
            dispatch(showSnackbar({ message: t('setup.needModel', { name: config.name }), severity: 'warning' }));
            return;
        }

        if (provider.supportsCustomBaseUrl && !config.baseUrl.trim()) {
            dispatch(showSnackbar({ message: t('setup.needBaseUrl', { name: config.name }), severity: 'warning' }));
            return;
        }

        setTestingById(prev => ({ ...prev, [id]: true }));
        setTestResultById(prev => ({ ...prev, [id]: null }));

        try {
            const result = await testAIConnection(config);
            const successMessage = t('setup.connectionOk', {
                model: result.model,
                name: config.name,
                provider: result.providerLabel,
            });
            setTestResultById(prev => ({
                ...prev,
                [id]: {
                    severity: 'success',
                    message: successMessage,
                    detail: result.preview,
                }
            }));
            dispatch(showSnackbar({ message: successMessage, severity: 'success' }));
        } catch (error) {
            setTestResultById(prev => ({
                ...prev,
                [id]: {
                    severity: 'error',
                    message: error.message,
                }
            }));
            dispatch(showSnackbar({ message: error.message, severity: 'error' }));
        } finally {
            setTestingById(prev => ({ ...prev, [id]: false }));
        }
    };

    return (
        <Stack spacing={3}>
            {aiFactions.map(([id, config]) => (
                <Paper key={id} variant="outlined" sx={{ p: 2 }}>
                    <Typography variant="h6" gutterBottom>{t('setup.aiServiceTitle', { name: config.name })}</Typography>
                    {(() => {
                        const provider = getProviderById();
                        const testResult = testResultById[id];
                        const isTesting = !!testingById[id];

                        return (
                            <Stack spacing={2}>
                                <TextField
                                    label={t('setup.modelName')}
                                    value={config.model}
                                    onChange={(e) => onConfigChange(id, 'model', e.target.value)}
                                    size="small"
                                    helperText={provider.placeholder}
                                />

                                <TextField
                                    label={t('setup.baseUrl')}
                                    value={config.baseUrl}
                                    onChange={(e) => onConfigChange(id, 'baseUrl', e.target.value)}
                                    size="small"
                                    placeholder={provider.baseUrlPlaceholder}
                                    helperText={provider.baseUrlHelperText}
                                />

                                <TextField
                                    required
                                    label={provider.apiKeyLabel}
                                    type="password"
                                    value={config.apiKey}
                                    onChange={(e) => onConfigChange(id, 'apiKey', e.target.value)}
                                    size="small"
                                    helperText={t('setup.apiKeyHelper')}
                                />

                                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                                    <Button
                                        variant="outlined"
                                        onClick={() => handleTestConnection(id)}
                                    disabled={isTesting}
                                    startIcon={isTesting ? <CircularProgress size={18} color="inherit" /> : null}
                                >
                                        {isTesting ? t('setup.testing') : t('setup.testConnection')}
                                </Button>
                                </Stack>

                                {testResult && (
                                    <Alert severity={testResult.severity}>
                                        <Typography variant="body2">{testResult.message}</Typography>
                                        {testResult.detail && (
                                            <Typography variant="caption" sx={{ display: 'block', mt: 0.5, opacity: 0.85 }}>
                                                {t('setup.preview', { detail: testResult.detail })}
                                            </Typography>
                                        )}
                                    </Alert>
                                )}
                            </Stack>
                        );
                    })()}
                </Paper>
            ))}
        </Stack>
    );
}

function ReviewStep({ factionsConfig, startLocationConfig, countryOptions, territoryOptions }) {
    const { t } = useI18n();
    // ... (保持不变，请保留原样)
    return (
        <Stack spacing={2}>
            <Typography variant="h6">{t('setup.reviewTitle')}</Typography>
            <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="body1" sx={{ fontWeight: 'bold' }} component="div">
                    {t('setup.reviewPlayerStart')}
                    <Chip
                        label={getStartLocationSummary(startLocationConfig, countryOptions, territoryOptions, t)}
                        color="primary"
                        size="small"
                        sx={{ ml: 1 }}
                    />
                </Typography>
            </Paper>
            {Object.values(factionsConfig).map(config => (
                <Paper key={config.name} variant="outlined" sx={{ p: 1.5 }}>
                    <Typography variant="body1" sx={{ fontWeight: 'bold' }} component="div">
                        {config.name}
                        <Chip
                            label={config.isHuman ? t('common.player') : t('common.ai')}
                            color={config.isHuman ? "success" : "info"}
                            size="small"
                            sx={{ ml: 1 }}
                        />
                    </Typography>
                    {!config.isHuman && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            {t('setup.commander')}: {config.commanderName} | {t('setup.service')}: {getProviderLabel(config)} ({config.model})
                        </Typography>
                    )}
                </Paper>
            ))}
            <Typography sx={{ pt: 2, color: 'text.secondary' }}>
                {t('setup.reviewReady')}
            </Typography>
        </Stack>
    );
}

function SetupScreen({ isSingleFactionMode = false, factionIdToConfigure, initialConfig, onConfigSave, onCancel, isSaving = false }) {
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const { t } = useI18n();
    const {
        error: mapDataError,
        loading: isMapDataLoading,
        territoryCatalog,
    } = useTerritoryGeometryContext();
    const [activeStep, setActiveStep] = useState(0);
    const [factionCount, setFactionCount] = useState(2);
    const [factionsConfig, setFactionsConfig] = useState({});
    const [startLocationConfig, setStartLocationConfig] = useState(DEFAULT_START_LOCATION_CONFIG);
    const [loadStatus, setLoadStatus] = useState('');
    const startLocationOptions = useMemo(() => {
        if (!territoryCatalog) {
            return {
                countries: [],
                territories: [],
            };
        }

        return {
            countries: buildCountrySelectionOptionsFromCatalog(territoryCatalog),
            territories: buildTerritorySelectionOptionsFromCatalog(territoryCatalog),
        };
    }, [territoryCatalog]);
    const isMapCatalogReady = Boolean(territoryCatalog);

    const steps = [
        t('setup.steps.global'),
        t('setup.steps.factions'),
        t('setup.steps.aiService'),
        t('setup.steps.review'),
    ];

    // [Feature 1] 初始化与本地读取
    // 这里只在挂载或模式切换时初始化，避免在用户编辑过程中重复覆盖配置。
    useEffect(() => {
        if (isSingleFactionMode) {
            if (factionIdToConfigure && initialConfig) {
                setFactionsConfig({ [factionIdToConfigure]: normalizeAiConfig(initialConfig) });
            }
            return;
        }

        // 尝试从本地存储读取
        const savedConfigStr = localStorage.getItem(STORAGE_KEY);
        let initialConfigs = {};
        let initialCount = 2;

        if (savedConfigStr) {
            try {
                const savedData = JSON.parse(savedConfigStr);
                // 如果保存的数据是对象形式
                if (savedData && typeof savedData === 'object') {
                    console.log("[日志][SetupScreen] 从本地存储加载配置。");
                    const savedFactionConfig = getStoredFactionConfig(savedData);
                    // 恢复势力数量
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
                console.error("Failed to parse saved config", e);
            }
        }

        // 如果没有存档或存档不完整，补全默认配置
        for (let i = 0; i < initialCount; i++) {
            const id = `faction_${i + 1}`;
            if (!initialConfigs[id]) {
                initialConfigs[id] = createInitialFactionConfig(i, i === 0);
            }
        }

        setFactionsConfig(normalizeConfigMap(initialConfigs));
    }, [isSingleFactionMode, factionIdToConfigure, initialConfig]); // 仅在挂载或模式切换时运行一次

    // 当 factionCount 变化时，动态增删配置
    useEffect(() => {
        if (!isSingleFactionMode) {
            setFactionsConfig(prev => {
                const newConfigs = {};
                for (let i = 0; i < factionCount; i++) {
                    const id = `faction_${i + 1}`;
                    // 保留已有的，新建缺失的
                    newConfigs[id] = normalizeAiConfig(prev[id] || createInitialFactionConfig(i, i === 0));
                }
                return newConfigs;
            });
        }
    }, [factionCount, isSingleFactionMode]);

    useEffect(() => {
        if (isSingleFactionMode) {
            return;
        }

        setStartLocationConfig(prev => {
            const normalizedConfig = normalizeStartLocationConfig(prev);

            if (normalizedConfig.selectionMode !== START_LOCATION_SELECTION_MODE.SPECIFIC) {
                return normalizedConfig;
            }

            if (
                normalizedConfig.startScope === START_LOCATION_SCOPE.COUNTRY
                && !normalizedConfig.countryName
                && startLocationOptions.countries[0]
            ) {
                return {
                    ...normalizedConfig,
                    countryName: startLocationOptions.countries[0].countryName,
                };
            }

            if (
                normalizedConfig.startScope === START_LOCATION_SCOPE.TERRITORY
                && !normalizedConfig.territoryId
                && startLocationOptions.territories[0]
            ) {
                return {
                    ...normalizedConfig,
                    territoryId: startLocationOptions.territories[0].territoryId,
                };
            }

            return normalizedConfig;
        });
    }, [
        isSingleFactionMode,
        startLocationConfig.startScope,
        startLocationConfig.selectionMode,
        startLocationOptions.countries,
        startLocationOptions.territories,
    ]);

    const handleConfigChange = (id, fieldOrConfig, value) => {
        setFactionsConfig(prev => {
            if (typeof fieldOrConfig === 'object' && fieldOrConfig !== null) {
                return { ...prev, [id]: normalizeAiConfig(fieldOrConfig) };
            }

            return { ...prev, [id]: normalizeAiConfig({ ...prev[id], [fieldOrConfig]: value }) };
        });
    };

    const handleStartLocationChange = (field, value) => {
        setStartLocationConfig(prev => normalizeStartLocationConfig({
            ...prev,
            [field]: value,
        }));
    };

    // 清除缓存
    const handleClearCache = () => {
        localStorage.removeItem(STORAGE_KEY);
        setLoadStatus('setup.cacheCleared');
        // 重置为默认
        const defaults = {};
        for (let i = 0; i < factionCount; i++) {
            defaults[`faction_${i + 1}`] = createInitialFactionConfig(i, i === 0);
        }
        setFactionsConfig(defaults);
        setStartLocationConfig(DEFAULT_START_LOCATION_CONFIG);
        dispatch(showSnackbar({ message: t('setup.cacheClearedMessage'), severity: 'info' }));
    };

    const handleNext = () => setActiveStep((prev) => prev + 1);
    const handleBack = () => setActiveStep((prev) => prev - 1);

    const getResolvedStartLocationConfig = () => {
        const normalizedConfig = normalizeStartLocationConfig(startLocationConfig);

        if (normalizedConfig.selectionMode !== START_LOCATION_SELECTION_MODE.SPECIFIC) {
            return normalizedConfig;
        }

        if (normalizedConfig.startScope === START_LOCATION_SCOPE.COUNTRY) {
            return normalizeStartLocationConfig({
                ...normalizedConfig,
                countryName: normalizedConfig.countryName || startLocationOptions.countries[0]?.countryName || '',
            });
        }

        return normalizeStartLocationConfig({
            ...normalizedConfig,
            territoryId: normalizedConfig.territoryId || startLocationOptions.territories[0]?.territoryId || '',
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

        // 验证
        for (const config of finalConfigsArray) {
            if (config.isHuman) continue;
            const normalizedConfig = normalizeAiConfig(config);
            const provider = getProviderById();

            if (!normalizedConfig.apiKey.trim()) {
                dispatch(showSnackbar({ message: t('setup.needAiApiKey', { name: config.name, label: provider.apiKeyLabel }), severity: 'error' }));
                setActiveStep(2); return;
            }

            if (!normalizedConfig.model.trim()) {
                dispatch(showSnackbar({ message: t('setup.needAiModel', { name: config.name }), severity: 'error' }));
                setActiveStep(2); return;
            }

            if (provider.supportsCustomBaseUrl && !normalizedConfig.baseUrl.trim()) {
                dispatch(showSnackbar({ message: t('setup.needAiBaseUrl', { name: config.name }), severity: 'error' }));
                setActiveStep(2); return;
            }
        }

        // [Feature 1] 保存配置到本地
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
                factionsConfig,
                startLocationConfig: finalStartLocationConfig,
            }));
            console.log("[日志][SetupScreen] 配置已保存到本地。");
        } catch (e) {
            console.warn("无法保存配置到本地存储", e);
        }

        console.log("[日志][SetupScreen] 开始游戏，提交最终配置:", finalConfigsArray, finalStartLocationConfig);
        gameClient.setAiConfigurations(factionsConfig);
        gameClient.startGame({
            factionsConfig: finalConfigsArray,
            startLocationConfig: finalStartLocationConfig,
        });
    };

    if (isSingleFactionMode) {
        // 单人配置模式代码保持不变...
        const config = factionsConfig[factionIdToConfigure];
        if (!config) return <Container sx={{py: 4}}><Typography>{t('setup.loadingConfig')}</Typography></Container>;
        return (
            <Container maxWidth="sm" sx={{ py: 4 }}>
                <Paper elevation={3} sx={{ p: { xs: 2, md: 4 } }}>
                    <Typography variant="h5" component="h1" gutterBottom align="center">
                        {t('setup.singleFactionTitle', { name: config.name })}
                    </Typography>
                    <FactionConfigCard
                        config={config}
                        onConfigChange={(field, value) => handleConfigChange(factionIdToConfigure, field, value)}
                    />
                    <Stack direction="row" spacing={2} sx={{ mt: 4 }}>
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

    const getStepContent = (step) => {
        const normalizedStartLocationConfig = normalizeStartLocationConfig(startLocationConfig);
        const isSpecificStart = normalizedStartLocationConfig.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC;
        const isCountryStart = normalizedStartLocationConfig.startScope === START_LOCATION_SCOPE.COUNTRY;
        const isCountryMapStart = normalizedStartLocationConfig.mapScope === START_MAP_SCOPE.COUNTRY;
        const countryOptionSet = new Set(startLocationOptions.countries.map((option) => option.countryName));
        const territoryOptionSet = new Set(startLocationOptions.territories.map((option) => option.territoryId));
        const selectedCountryValue = countryOptionSet.has(normalizedStartLocationConfig.countryName)
            ? normalizedStartLocationConfig.countryName
            : (startLocationOptions.countries[0]?.countryName || '');
        const selectedTerritoryValue = territoryOptionSet.has(normalizedStartLocationConfig.territoryId)
            ? normalizedStartLocationConfig.territoryId
            : (startLocationOptions.territories[0]?.territoryId || '');
        const selectedMapCountryValue = countryOptionSet.has(normalizedStartLocationConfig.mapCountryName)
            ? normalizedStartLocationConfig.mapCountryName
            : '';
        const menuProps = {
            PaperProps: {
                sx: { maxHeight: 360 },
            },
        };

        switch (step) {
            case 0:
                return (
                    <Stack spacing={2}>
                        {!isMapCatalogReady && (
                            <Alert severity={mapDataError ? 'error' : 'info'}>
                                {mapDataError ? t('setup.mapDataError') : t('setup.mapDataLoading')}
                            </Alert>
                        )}
                        <Stack direction="row" spacing={2} alignItems="center">
                            <TextField
                                label={t('setup.factionCount')} type="number" value={factionCount}
                                onChange={(e) => {
                                    const count = parseInt(e.target.value, 10);
                                    if (!isNaN(count) && count >= 2 && count <= 8) setFactionCount(count);
                                }}
                                inputProps={{ min: 2, max: 8 }} fullWidth
                            />
                            <Tooltip title={t('setup.clearCache')}>
                                <IconButton onClick={handleClearCache} color="warning">
                                    <DeleteForeverIcon />
                                </IconButton>
                            </Tooltip>
                        </Stack>
                        {loadStatus && <Typography variant="caption" color="success.main" sx={{mt:1, display:'block'}}>{t(loadStatus)}</Typography>}
                        <Paper variant="outlined" sx={{ p: 2 }}>
                            <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 'bold' }}>
                                {t('setup.playerStart')}
                            </Typography>
                            <Grid container spacing={2}>
                                <Grid size={{ xs: 12, md: 6 }}>
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.startScope')}</InputLabel>
                                        <Select
                                            value={normalizedStartLocationConfig.startScope}
                                            label={t('setup.startScope')}
                                            onChange={(e) => handleStartLocationChange('startScope', e.target.value)}
                                        >
                                            <MenuItem value={START_LOCATION_SCOPE.COUNTRY}>{t('setup.country')}</MenuItem>
                                            <MenuItem value={START_LOCATION_SCOPE.TERRITORY}>{t('setup.territory')}</MenuItem>
                                        </Select>
                                    </FormControl>
                                </Grid>
                                <Grid size={{ xs: 12, md: 6 }}>
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.selectionMode')}</InputLabel>
                                        <Select
                                            value={normalizedStartLocationConfig.selectionMode}
                                            label={t('setup.selectionMode')}
                                            onChange={(e) => handleStartLocationChange('selectionMode', e.target.value)}
                                        >
                                            <MenuItem value={START_LOCATION_SELECTION_MODE.RANDOM}>{t('setup.random')}</MenuItem>
                                            <MenuItem value={START_LOCATION_SELECTION_MODE.SPECIFIC}>{t('setup.specific')}</MenuItem>
                                        </Select>
                                    </FormControl>
                                </Grid>
                                {isSpecificStart && isCountryStart && (
                                    <Grid size={{ xs: 12 }}>
                                        <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                            <InputLabel>{t('setup.specificCountry')}</InputLabel>
                                            <Select
                                                value={selectedCountryValue}
                                                label={t('setup.specificCountry')}
                                                MenuProps={menuProps}
                                                onChange={(e) => handleStartLocationChange('countryName', e.target.value)}
                                            >
                                                {startLocationOptions.countries.map((option) => (
                                                    <MenuItem key={option.countryName} value={option.countryName}>
                                                        {option.label} ({option.territoryCount})
                                                    </MenuItem>
                                                ))}
                                            </Select>
                                        </FormControl>
                                    </Grid>
                                )}
                                {isSpecificStart && !isCountryStart && (
                                    <Grid size={{ xs: 12 }}>
                                        <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                            <InputLabel>{t('setup.specificTerritory')}</InputLabel>
                                            <Select
                                                value={selectedTerritoryValue}
                                                label={t('setup.specificTerritory')}
                                                MenuProps={menuProps}
                                                onChange={(e) => handleStartLocationChange('territoryId', e.target.value)}
                                            >
                                                {startLocationOptions.territories.map((option) => (
                                                    <MenuItem key={option.territoryId} value={option.territoryId}>
                                                        {option.label}
                                                    </MenuItem>
                                                ))}
                                            </Select>
                                        </FormControl>
                                    </Grid>
                                )}
                            </Grid>
                        </Paper>
                        <Paper variant="outlined" sx={{ p: 2 }}>
                            <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 'bold' }}>
                                {t('setup.mapStartView')}
                            </Typography>
                            <Grid container spacing={2}>
                                <Grid size={{ xs: 12, md: 6 }}>
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.mapScope')}</InputLabel>
                                        <Select
                                            data-testid="setup-map-scope-select"
                                            value={normalizedStartLocationConfig.mapScope}
                                            label={t('setup.mapScope')}
                                            onChange={(e) => handleStartLocationChange('mapScope', e.target.value)}
                                        >
                                            <MenuItem value={START_MAP_SCOPE.WORLD}>{t('setup.wholeGlobe')}</MenuItem>
                                            <MenuItem value={START_MAP_SCOPE.COUNTRY}>{t('setup.countryMap')}</MenuItem>
                                        </Select>
                                    </FormControl>
                                </Grid>
                                {isCountryMapStart && (
                                    <Grid size={{ xs: 12, md: 6 }}>
                                        <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                            <InputLabel>{t('setup.countryMapTarget')}</InputLabel>
                                            <Select
                                                data-testid="setup-map-country-select"
                                                value={selectedMapCountryValue}
                                                label={t('setup.countryMapTarget')}
                                                MenuProps={menuProps}
                                                onChange={(e) => handleStartLocationChange('mapCountryName', e.target.value)}
                                            >
                                                <MenuItem value="">{t('setup.followPlayerCountry')}</MenuItem>
                                                {startLocationOptions.countries.map((option) => (
                                                    <MenuItem key={option.countryName} value={option.countryName}>
                                                        {option.label} ({option.territoryCount})
                                                    </MenuItem>
                                                ))}
                                            </Select>
                                        </FormControl>
                                    </Grid>
                                )}
                            </Grid>
                        </Paper>
                    </Stack>
                );
            // Case 1, 2, 3 保持不变
            case 1:
                return (
                    <Grid container spacing={3}>
                        {Object.entries(factionsConfig).map(([id, config], index) => (
                            <Grid size={{ xs: 12, md: 6 }} key={id}>
                                <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                                    <Typography variant="h6" gutterBottom>{t('setup.factionTitle', { index: index + 1 })}</Typography>
                                    <FactionConfigCard config={config} onConfigChange={(field, value) => handleConfigChange(id, field, value)} />
                                </Paper>
                            </Grid>
                        ))}
                    </Grid>
                );
            case 2:
                return <AIServiceConfig factionsConfig={factionsConfig} onConfigChange={handleConfigChange} />;
            case 3:
                return (
                    <ReviewStep
                        factionsConfig={factionsConfig}
                        startLocationConfig={getResolvedStartLocationConfig()}
                        countryOptions={startLocationOptions.countries}
                        territoryOptions={startLocationOptions.territories}
                    />
                );
            default:
                return t('common.unknown');
        }
    };

    return (
        <Container maxWidth="md" sx={{ py: 4 }}>
            <Paper elevation={3} sx={{ p: { xs: 2, md: 4 }, position: 'relative' }}>
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
                    <LanguageSwitcher />
                </Box>
                <Typography variant="h4" component="h1" gutterBottom align="center">{t('setup.title')}</Typography>
                <Stepper activeStep={activeStep} orientation="vertical">
                    {steps.map((label, index) => (
                        <Step key={label}>
                            <StepLabel>{label}</StepLabel>
                            <StepContent>
                                <Box sx={{ my: 2, p: 2, bgcolor: 'background.default', borderRadius: 1 }}>{getStepContent(index)}</Box>
                                <Box sx={{ mb: 2 }}>
                                    <div>
                                        <Button
                                            variant="contained"
                                            onClick={index === steps.length - 1 ? handleStartGame : handleNext}
                                            sx={{ mt: 1, mr: 1 }}
                                            startIcon={index === steps.length - 1 ? <SaveIcon/> : null}
                                            disabled={index === steps.length - 1 && (isMapDataLoading || !isMapCatalogReady)}
                                        >
                                            {index === steps.length - 1 ? t('setup.saveAndStart') : t('setup.next')}
                                        </Button>
                                        <Button disabled={index === 0} onClick={handleBack} sx={{ mt: 1, mr: 1 }}>
                                            {t('common.back')}
                                        </Button>
                                    </div>
                                </Box>
                            </StepContent>
                        </Step>
                    ))}
                </Stepper>
            </Paper>
        </Container>
    );
}

export default SetupScreen;
