import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { buildMapViewMetric } from '@silicon-hegemony/core/game/mapViewMetrics.js';

const EMPTY_ENTITY_SUMMARY = Object.freeze({
    activeMissions: 0,
    buildings: 0,
    total: 0,
    units: 0,
    vehicles: 0,
});

export default function TerritoryHoverTooltip({
    territory,
    faction,
    factions,
    mapMode,
    entitySummary = EMPTY_ENTITY_SUMMARY,
    settlementSummary = null,
}) {
    const { t } = useI18n();
    if (!territory) return null;

    const sandboxEntities = entitySummary || EMPTY_ENTITY_SUMMARY;
    const ownerName = faction
        ? faction.name
        : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral'));
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const status = territory.has_supply_shortage
        ? t('map.popover.shortage')
        : territory.is_supplied
            ? t('map.popover.supplied')
            : t('map.popover.unassignedSupply');
    const statusChipColor = territory.has_supply_shortage
        ? 'warning'
        : territory.is_supplied
            ? 'success'
            : 'default';
    const viewMetric = buildMapViewMetric(territory, factions, mapMode);
    const shortageCount = Object.keys(settlementSummary?.resourceShortages ?? {}).length;

    return (
        <Box
            data-testid="territory-hover-card"
            sx={{
                p: 1,
                width: 242,
                maxWidth: 'calc(100vw - 32px)',
                bgcolor: 'rgba(8, 13, 24, 0.94)',
                border: '1px solid rgba(56, 189, 248, 0.34)',
                borderLeft: `3px solid ${faction?.color || '#64748b'}`,
                borderRadius: '10px',
                boxShadow: '0 14px 32px rgba(2, 6, 16, 0.6)',
                backdropFilter: 'blur(12px)',
            }}
        >
            <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.2 }} noWrap>
                {territory.name || territory.id}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" noWrap sx={{ mt: 0.2 }}>
                {t('map.popover.owner')}: {ownerName}
            </Typography>
            <Typography variant="caption" color="primary.light" display="block" noWrap sx={{ mt: 0.35, fontWeight: 700 }}>
                {t('map.metric.current')}: {t(viewMetric.labelKey)}{viewMetric.valueLabel ? ` · ${viewMetric.valueLabel}` : ''}
            </Typography>
            <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: 'wrap', gap: 0.45 }}>
                <Chip size="small" label={terrainName} />
                <Chip
                    size="small"
                    color={statusChipColor}
                    variant={territory.is_supplied || territory.has_supply_shortage ? 'filled' : 'outlined'}
                    label={status}
                />
                <Chip size="small" variant="outlined" label={`${t('map.popover.entities')} ${(sandboxEntities.total ?? 0).toLocaleString()}`} />
                {shortageCount > 0 ? (
                    <Chip size="small" color="warning" variant="outlined" label={t('map.popover.resourceShortages', { count: shortageCount })} />
                ) : null}
            </Stack>
        </Box>
    );
}
