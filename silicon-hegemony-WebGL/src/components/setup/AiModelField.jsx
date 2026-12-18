import React, { useEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Button, CircularProgress, Stack, TextField } from '@mui/material';
import { discoverAiModels } from '@silicon-hegemony/core/services/aiModelDiscovery.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

export default function AiModelField({ config, canDiscover, disabled, onChange }) {
    const { t } = useI18n();
    const { apiKey, baseUrl, gatewayClientKey, model } = config;
    const [models, setModels] = useState([]);
    const [status, setStatus] = useState(null);
    const [filterModels, setFilterModels] = useState(false);
    const request = useRef(null);

    useEffect(() => {
        setModels([]);
        setStatus(null);
        return () => request.current?.abort();
    }, [apiKey, baseUrl, gatewayClientKey, disabled]);

    const handleDiscover = async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        setStatus({ loading: true });

        try {
            const foundModels = await discoverAiModels(config, { signal: controller.signal });
            if (controller.signal.aborted) return;
            setModels(foundModels);
            setFilterModels(false);
            setStatus(foundModels.length
                ? { severity: 'success', message: t('setup.modelsFound', { count: foundModels.length }) }
                : { severity: 'info', message: t('setup.noModelsFound') });
        } catch (error) {
            if (controller.signal.aborted) return;
            setModels([]);
            setStatus({ severity: 'warning', message: t('setup.modelDiscoveryFailed', { detail: error.message }) });
        }
    };

    return (
        <Stack spacing={1}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="stretch">
                <Autocomplete
                    freeSolo
                    openOnFocus
                    forcePopupIcon={models.length > 0}
                    options={models}
                    value={models.includes(model) ? model : null}
                    inputValue={model ?? ''}
                    filterOptions={(options, { inputValue }) => filterModels
                        ? options.filter((option) => option.toLowerCase().includes(inputValue.toLowerCase()))
                        : options}
                    onClose={() => setFilterModels(false)}
                    onInputChange={(_, value, reason) => {
                        if (reason === 'input' || reason === 'clear') {
                            setFilterModels(reason === 'input');
                            onChange(value);
                        }
                    }}
                    onChange={(_, value) => onChange(value ?? '')}
                    disabled={disabled}
                    sx={{ flex: 1, minWidth: 0 }}
                    renderInput={(params) => (
                        <TextField {...params} required={!disabled} size="small" label={t('setup.modelName')}
                            helperText={t('setup.modelDiscoveryHint')} />
                    )}
                />
                <Button
                    variant="outlined"
                    sx={{ alignSelf: { sm: 'flex-start' }, minHeight: 44 }}
                    disabled={disabled || !canDiscover || Boolean(status?.loading)}
                    aria-busy={Boolean(status?.loading)}
                    startIcon={status?.loading ? <CircularProgress size={16} color="inherit" /> : null}
                    onClick={handleDiscover}
                >
                    {t(status?.loading ? 'setup.discoveringModels' : 'setup.discoverModels')}
                </Button>
            </Stack>
            {status?.message && <Alert role="status" severity={status.severity}>{status.message}</Alert>}
        </Stack>
    );
}
