import React from 'react';
import {
    Box,
    Checkbox,
    Chip,
    FormControl,
    FormControlLabel,
    Grid,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import PersonIcon from '@mui/icons-material/Person';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { FACTION_PALETTE, commanderOptions } from './setupConfigState.js';

export function FactionConfigCard({ config, onConfigChange }) {
    const { t } = useI18n();
    const selectedCommander = commanderOptions.find((c) => c.name === config.commanderName) || commanderOptions[0];
    const isCustom = config.commanderName === 'Custom';
    const commanderDescKey = `commanders.${selectedCommander.name}.description`;
    const commanderDescVal = t(commanderDescKey);
    const commanderDescription = isCustom
        ? t('setup.customCommanderDescription')
        : (commanderDescVal !== commanderDescKey ? commanderDescVal : selectedCommander.description);

    return (
        <Stack spacing={1.75}>
            <FormControlLabel
                control={<Checkbox checked={config.isHuman} onChange={(e) => onConfigChange('isHuman', e.target.checked)} />}
                label={
                    <Stack direction="row" spacing={0.75} alignItems="center">
                        {config.isHuman ? <PersonIcon fontSize="small" color="success" /> : <SmartToyIcon fontSize="small" color="primary" />}
                        <Typography variant="body2" fontWeight={700}>
                            {t('setup.playerControlledToggle')}
                        </Typography>
                    </Stack>
                }
            />
            <TextField
                label={t('setup.factionName')}
                value={config.name}
                onChange={(e) => onConfigChange('name', e.target.value)}
                size="small"
                fullWidth
            />
            {!config.isHuman && (
                <>
                    <FormControl fullWidth size="small">
                        <InputLabel>{t('setup.commanderArchetype')}</InputLabel>
                        <Select
                            value={config.commanderName}
                            label={t('setup.commanderArchetype')}
                            onChange={(e) => onConfigChange('commanderName', e.target.value)}
                        >
                            {commanderOptions.map((cmd) => {
                                const cmdNameKey = `commanders.${cmd.name}.name`;
                                const cmdLabel = t(cmdNameKey);
                                return (
                                    <MenuItem key={cmd.name} value={cmd.name}>
                                        {cmdLabel !== cmdNameKey ? cmdLabel : cmd.name}
                                    </MenuItem>
                                );
                            })}
                        </Select>
                    </FormControl>
                    <Tooltip title={commanderDescription} placement="top-start">
                        <TextField
                            label={t('setup.supplementalStrategy')}
                            multiline
                            rows={3}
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

export default function FactionRosterStep({ factionsConfig, onConfigChange }) {
    const { t } = useI18n();
    return (
        <Grid container spacing={2}>
            {Object.entries(factionsConfig).map(([id, config], index) => {
                const factionColor = FACTION_PALETTE[index % FACTION_PALETTE.length];
                return (
                    <Grid size={{ xs: 12, md: 6 }} key={id}>
                        <Box
                            className="sh-faction-card"
                            sx={{
                                p: 2,
                                height: '100%',
                                borderTop: `3px solid ${factionColor}`,
                            }}
                        >
                            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    <Box sx={{ width: 10, height: 10, borderRadius: '999px', bgcolor: factionColor }} />
                                    <Typography variant="subtitle1" fontWeight={800}>
                                        {t('setup.factionTitle', { index: index + 1 })}
                                    </Typography>
                                </Stack>
                                <Chip
                                    size="small"
                                    color={config.isHuman ? 'success' : 'info'}
                                    label={config.isHuman ? t('common.player') : t('common.ai')}
                                />
                            </Stack>
                            <FactionConfigCard
                                config={config}
                                onConfigChange={(field, value) => onConfigChange(id, field, value)}
                            />
                        </Box>
                    </Grid>
                );
            })}
        </Grid>
    );
}
