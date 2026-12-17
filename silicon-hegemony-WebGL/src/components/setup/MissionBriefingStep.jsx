import React from 'react';
import { Box, Chip, Grid, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { getProviderLabel, normalizeAiConfig } from '@silicon-hegemony/core/services/aiProviders.js';
import { FACTION_PALETTE, getStartLocationSummary } from './setupConfigState.js';

export default function MissionBriefingStep({
    factionsConfig,
    startLocationConfig,
    countryOptions,
    territoryOptions,
}) {
    const { t } = useI18n();
    return (
        <Stack spacing={2}>
            <Typography variant="h6" color="primary.light">{t('setup.reviewTitle')}</Typography>

            <Box className="game-command-module" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="body2" fontWeight={700}>{t('setup.reviewPlayerStart')}</Typography>
                <Chip
                    label={getStartLocationSummary(startLocationConfig, countryOptions, territoryOptions, t)}
                    color="primary"
                    size="small"
                />
            </Box>

            <Grid container spacing={1.5}>
                {Object.values(factionsConfig).map((config, index) => {
                    const normalizedConfig = normalizeAiConfig(config);
                    const serviceLabel = normalizedConfig.llmEnabled === false
                        ? t('setup.localRulesMode')
                        : `${getProviderLabel(config)} (${normalizedConfig.model})`;
                    const color = FACTION_PALETTE[index % FACTION_PALETTE.length];

                    return (
                        <Grid size={{ xs: 12, sm: 6 }} key={config.name}>
                            <Box className="sh-faction-card" sx={{ p: 1.5, height: '100%', borderLeft: `3px solid ${color}` }}>
                                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                                    <Typography variant="subtitle2" fontWeight={800} noWrap>
                                        {config.name}
                                    </Typography>
                                    <Chip
                                        label={config.isHuman ? t('common.player') : t('common.ai')}
                                        color={config.isHuman ? 'success' : 'info'}
                                        size="small"
                                    />
                                </Stack>
                                {!config.isHuman && (() => {
                                    const cmdNameKey = `commanders.${config.commanderName}.name`;
                                    const cmdLabel = t(cmdNameKey);
                                    const displayedCommander = cmdLabel !== cmdNameKey ? cmdLabel : config.commanderName;
                                    return (
                                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                                            {t('setup.commander')}: {displayedCommander} · {t('setup.service')}: {serviceLabel}
                                        </Typography>
                                    );
                                })()}
                            </Box>
                        </Grid>
                    );
                })}
            </Grid>

            <Typography variant="body2" color="text.secondary" sx={{ pt: 1 }}>
                {t('setup.reviewReady')}
            </Typography>
        </Stack>
    );
}
