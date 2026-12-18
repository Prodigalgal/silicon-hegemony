import React, { useState } from 'react';
import { useDispatch } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    FormControlLabel,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import AiModelField from './AiModelField.jsx';
import { canUseAiEndpoint, getAiSetupIssue } from '@silicon-hegemony/core/services/aiModelDiscovery.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { testAIConnection } from '@silicon-hegemony/core/services/llmService.js';
import { getProviderById, hasExplicitAiCredential, normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

export default function AiEngineStep({ factionsConfig, onConfigChange, hasServerDefaultKey }) {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const aiFactions = Object.entries(factionsConfig).filter(([, config]) => !config.isHuman);
    const [testingById, setTestingById] = useState({});
    const [testResultById, setTestResultById] = useState({});

    if (aiFactions.length === 0) {
        return (
            <Box className="game-command-module" sx={{ textAlign: 'center', py: 4 }}>
                <Typography color="text.secondary">{t('setup.noAiFactions')}</Typography>
            </Box>
        );
    }

    const handleTestConnection = async (id) => {
        const rawConfig = factionsConfig[id];
        const config = normalizeAiConfig(rawConfig);
        const provider = getProviderById();

        if (config.llmEnabled === false) {
            dispatch(showSnackbar({ message: t('setup.localRulesActive', { name: config.name }), severity: 'info' }));
            return;
        }
        const issue = getAiSetupIssue(rawConfig, hasServerDefaultKey);
        if (issue) {
            dispatch(showSnackbar({ message: t(issue, { name: config.name, label: provider.apiKeyLabel }), severity: 'warning' }));
            return;
        }

        setTestingById((prev) => ({ ...prev, [id]: true }));
        setTestResultById((prev) => ({ ...prev, [id]: null }));
        try {
            const result = await testAIConnection(config);
            const successMessage = t('setup.connectionOk', {
                model: result.model,
                name: config.name,
                provider: result.providerLabel,
            });
            setTestResultById((prev) => ({
                ...prev,
                [id]: { severity: 'success', message: successMessage, detail: result.preview },
            }));
            dispatch(showSnackbar({ message: successMessage, severity: 'success' }));
        } catch (error) {
            setTestResultById((prev) => ({
                ...prev,
                [id]: { severity: 'error', message: error.message },
            }));
            dispatch(showSnackbar({ message: error.message, severity: 'error' }));
        } finally {
            setTestingById((prev) => ({ ...prev, [id]: false }));
        }
    };

    return (
        <Stack spacing={2}>
            {aiFactions.map(([id, config]) => {
                const provider = getProviderById();
                const testResult = testResultById[id];
                const isTesting = Boolean(testingById[id]);
                const normalizedConfig = normalizeAiConfig(config);
                const llmEnabled = normalizedConfig.llmEnabled !== false;

                return (
                    <Box key={id} className="sh-faction-card" sx={{ p: 2 }}>
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" sx={{ mb: 1.5 }}>
                            <Typography variant="subtitle1" fontWeight={800}>
                                {t('setup.aiServiceTitle', { name: config.name })}
                            </Typography>
                            <Stack direction="row" spacing={1} alignItems="center">
                                <FormControlLabel
                                    control={(
                                        <Switch
                                            checked={llmEnabled}
                                            onChange={(e) => onConfigChange(id, 'llmEnabled', e.target.checked)}
                                            inputProps={{ 'aria-label': t('setup.llmMode') }}
                                        />
                                    )}
                                    label={t('setup.llmMode')}
                                />
                                <Chip
                                    size="small"
                                    color={llmEnabled ? 'info' : 'success'}
                                    label={llmEnabled ? t('setup.llmModeChip') : t('setup.localRulesMode')}
                                />
                            </Stack>
                        </Stack>

                        <Stack spacing={1.5}>
                            <TextField
                                label={t('setup.baseUrl')}
                                value={config.baseUrl}
                                onChange={(e) => onConfigChange(id, 'baseUrl', e.target.value)}
                                size="small"
                                placeholder={provider.baseUrlPlaceholder}
                                disabled={!llmEnabled}
                                helperText={provider.baseUrlHelperText}
                            />
                            <TextField
                                required={llmEnabled && !canUseAiEndpoint(config, hasServerDefaultKey)}
                                label={provider.apiKeyLabel}
                                type="password"
                                value={hasExplicitAiCredential(config.apiKey) ? config.apiKey : ''}
                                onChange={(e) => onConfigChange(id, 'apiKey', e.target.value)}
                                size="small"
                                disabled={!llmEnabled}
                                helperText={t('setup.apiKeyHelper')}
                            />
                            <AiModelField
                                config={config}
                                canDiscover={canUseAiEndpoint(config, hasServerDefaultKey)}
                                disabled={!llmEnabled}
                                onChange={(value) => onConfigChange(id, 'model', value)}
                            />
                            <Stack direction="row" spacing={1} alignItems="center">
                                <Button
                                    variant="outlined"
                                    size="small"
                                    onClick={() => handleTestConnection(id)}
                                    disabled={isTesting || !llmEnabled}
                                    startIcon={isTesting ? <CircularProgress size={16} color="inherit" /> : null}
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
                    </Box>
                );
            })}
        </Stack>
    );
}
