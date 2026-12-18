import React from 'react';
import { Box, Button, Chip, Divider, IconButton, Paper, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ConstructionIcon from '@mui/icons-material/Construction';
import FortIcon from '@mui/icons-material/Fort';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import PolicyIcon from '@mui/icons-material/Policy';
import RadarIcon from '@mui/icons-material/Radar';
import { useDispatch } from 'react-redux';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { ACTION_TYPES, CYBER_CONSTANTS, ESPIONAGE_SUBTYPES, GENERAL_TRAITS, TAX_RATES, TERRAIN_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import { buildMapViewMetric } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { playerActionDraftSet, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import TerritoryFormationsPanel from './TerritoryFormationsPanel.jsx';

const EMPTY_ENTITY_SUMMARY = Object.freeze({
    activeMissions: 0,
    buildings: 0,
    total: 0,
    units: 0,
    vehicles: 0,
});

function StatusChip({ label, tone = 'default' }) {
    const color = tone === 'warning'
        ? 'warning'
        : tone === 'success'
            ? 'success'
            : tone === 'danger'
                ? 'error'
                : 'default';
    return <Chip size="small" label={label} color={color} variant={tone === 'default' ? 'outlined' : 'filled'} />;
}

function MetricCell({ label, value, tone = 'default', testId }) {
    const colorMap = {
        danger: 'error.light',
        default: 'text.primary',
        success: 'success.light',
        warning: 'warning.light',
    };
    return (
        <Box
            data-testid={testId}
            sx={{
                minWidth: 0,
                border: '1px solid rgba(148, 163, 184, 0.14)',
                borderRadius: '8px',
                bgcolor: 'rgba(15, 23, 42, 0.62)',
                px: 1,
                py: 0.65,
            }}
        >
            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontSize: '0.68rem', lineHeight: 1.2 }}>
                {label}
            </Typography>
            <Typography variant="body2" className="sh-mono" sx={{ mt: 0.2, color: colorMap[tone] || 'text.primary', fontWeight: 700, fontSize: '0.8rem' }}>
                {value}
            </Typography>
        </Box>
    );
}

function InspectorSection({ title, children }) {
    return (
        <Box sx={{ mt: 1.15 }}>
            <Typography
                variant="caption"
                sx={{ color: 'primary.light', display: 'block', fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', mb: 0.6 }}
            >
                {title}
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 0.65 }}>
                {children}
            </Box>
        </Box>
    );
}

function TerritoryDetailsContent({ territory, faction, factions, mapMode, entitySummary = EMPTY_ENTITY_SUMMARY, settlementSummary = null }) {
    const { t } = useI18n();
    if (!territory) return null;

    const formatNumber = (value) => {
        const numericValue = Number(value ?? 0);
        return Number.isFinite(numericValue) ? numericValue.toLocaleString() : '--';
    };
    const formatSigned = (value) => {
        const numericValue = Number(value ?? 0);
        if (!Number.isFinite(numericValue)) return '--';
        return `${numericValue >= 0 ? '+' : ''}${numericValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    };
    const formatPct = (value) => `${Math.round(Number(value ?? 0) * 100)}%`;

    const sandboxEntities = entitySummary || EMPTY_ENTITY_SUMMARY;
    const storage = settlementSummary?.storage || {};
    const resourceShortages = settlementSummary?.resourceShortages || {};
    const productionLines = Array.isArray(settlementSummary?.productionLines) ? settlementSummary.productionLines : [];

    const satisfaction = territory.satisfaction !== undefined ? territory.satisfaction : 50;
    const taxRateMultiplier = faction ? (TAX_RATES[faction.tax_rate]?.money_mult ?? 1.0) : 1.0;
    const satisfactionModifier = Math.max(0.2, Math.min(1.5, satisfaction / 50));
    const totalNextMoney = (territory.money_yield || 0) * taxRateMultiplier * satisfactionModifier;
    const basePopulationGrowth = (territory.population || 0) * 0.01;
    const totalNextPopulationGrowth = basePopulationGrowth * satisfactionModifier;

    const ownerName = faction ? faction.name : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral'));
    const terrainInfo = TERRAIN_TYPES[territory.terrain] || TERRAIN_TYPES.PLAINS;
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const general = territory.generalId && faction ? (faction.generals || []).find((g) => g.id === territory.generalId) : null;
    const generalTrait = general?.trait ? GENERAL_TRAITS[general.trait] : null;
    const cyberNodeLevel = territory.server_node_level || 0;
    const cyberNodeYield = cyberNodeLevel * CYBER_CONSTANTS.CP_PER_NODE_LEVEL;
    const viewMetric = buildMapViewMetric(territory, factions, mapMode);

    const statuses = [
        territory.is_capital ? { label: t('map.popover.capital'), tone: 'success' } : null,
        territory.has_supply_shortage ? { label: t('map.popover.shortage'), tone: 'warning' } : null,
        territory.is_blackout ? { label: t('map.popover.blackout'), tone: 'danger' } : null,
        territory.is_sabotaged ? { label: t('map.popover.sabotaged'), tone: 'danger' } : null,
        territory.is_supplied && !territory.has_supply_shortage ? { label: t('map.popover.supplied'), tone: 'success' } : null,
    ].filter(Boolean);

    return (
        <Box data-testid="territory-details-card" sx={{ width: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="caption" color="text.secondary">
                    {t('map.popover.owner')}: <strong style={{ color: '#f1f5f9' }}>{ownerName}</strong>
                </Typography>
                <StatusChip label={terrainName} />
            </Box>

            {statuses.length > 0 && (
                <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: 'wrap', gap: 0.5 }}>
                    {statuses.map((s) => <StatusChip key={s.label} label={s.label} tone={s.tone} />)}
                </Stack>
            )}

            {general && (
                <Box sx={{ my: 0.9, p: 0.85, bgcolor: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.3)', borderRadius: '8px' }}>
                    <Typography variant="caption" color="warning.light" fontWeight={800} display="block">
                        {t('map.popover.general')}: {general.name}
                    </Typography>
                    {generalTrait && (
                        <Typography variant="caption" color="text.secondary" display="block">
                            {generalTrait.name}: {generalTrait.description}
                        </Typography>
                    )}
                </Box>
            )}

            <Box
                sx={{
                    mt: 0.9,
                    px: 1.1,
                    py: 0.75,
                    borderRadius: '8px',
                    border: '1px solid rgba(56, 189, 248, 0.24)',
                    bgcolor: 'rgba(56, 189, 248, 0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                }}
            >
                <Typography variant="caption" color="primary.light" fontWeight={700} noWrap>
                    {t(viewMetric.labelKey)}
                </Typography>
                <Typography variant="body2" className="sh-mono" fontWeight={800}>
                    {viewMetric.valueLabel}
                </Typography>
            </Box>

            <InspectorSection title={t('map.popover.section.military')}>
                <MetricCell label={t('map.popover.entities')} value={formatNumber(sandboxEntities.total)} />
                <MetricCell label={t('map.popover.units')} value={formatNumber(sandboxEntities.units)} />
                <MetricCell label={t('map.popover.vehicles')} value={formatNumber(sandboxEntities.vehicles)} />
                <MetricCell
                    testId="territory-hover-bunkers"
                    label={t('map.popover.buildings')}
                    value={formatNumber(sandboxEntities.buildings)}
                    tone={(sandboxEntities.buildings || 0) > 0 ? 'success' : 'default'}
                />
                <MetricCell
                    label={t('map.popover.activeMissions')}
                    value={formatNumber(sandboxEntities.activeMissions)}
                    tone={(sandboxEntities.activeMissions || 0) > 0 ? 'warning' : 'default'}
                />
            </InspectorSection>

            <InspectorSection title={t('map.popover.section.industry')}>
                <MetricCell label={t('map.popover.militaryFactories')} value={formatNumber(territory.factories || 0)} />
                <MetricCell label={t('map.popover.civilianFactories')} value={formatNumber(territory.civilian_factories || 0)} />
                <MetricCell label={t('map.popover.supplyDepots')} value={formatNumber(territory.supply_depots || 0)} />
                <MetricCell label={t('map.popover.localSupply')} value={formatNumber(territory.supply || 0)} tone={territory.has_supply_shortage ? 'warning' : 'default'} />
            </InspectorSection>

            {settlementSummary && (
                <InspectorSection title={t('map.popover.section.resources')}>
                    <MetricCell label={t('resources.food')} value={formatNumber(storage[RESOURCE_TYPES.FOOD] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.FOOD] ? 'warning' : 'default'} />
                    <MetricCell label={t('resources.power')} value={formatNumber(storage[RESOURCE_TYPES.POWER] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.POWER] ? 'warning' : 'default'} />
                    <MetricCell label={t('resources.fuel')} value={formatNumber(storage[RESOURCE_TYPES.FUEL] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.FUEL] ? 'warning' : 'default'} />
                    {AMMUNITION_RESOURCE_TYPES.map(key => (
                        <MetricCell key={key} label={t('resources.' + key)} value={formatNumber(storage[key] ?? 0)}
                            tone={resourceShortages[key] ? 'warning' : 'default'} />
                    ))}
                    <MetricCell label={t('resources.industrial_materials')} value={formatNumber(storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ? 'warning' : 'default'} />
                    <MetricCell label={t('resources.compute')} value={formatNumber(storage[RESOURCE_TYPES.COMPUTE] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.COMPUTE] ? 'warning' : 'default'} />
                </InspectorSection>
            )}

            {productionLines.length > 0 && (
                <InspectorSection title={t('map.popover.section.productionLines')}>
                    {productionLines.map((line) => (
                        <MetricCell
                            key={line.type}
                            label={t(line.nameKey)}
                            value={`${formatNumber(line.slots)} · ${formatPct(line.efficiency)}`}
                            tone={(line.bottlenecks?.length ?? 0) > 0 ? 'warning' : 'success'}
                        />
                    ))}
                </InspectorSection>
            )}

            <InspectorSection title={t('map.popover.section.economy')}>
                <MetricCell label={t('map.popover.population')} value={formatNumber(territory.population || 0)} />
                <MetricCell label={t('map.popover.growth')} value={formatSigned(totalNextPopulationGrowth)} />
                <MetricCell label={t('map.popover.satisfaction')} value={`${formatNumber(satisfaction)}%`} tone={satisfaction < 35 ? 'warning' : 'default'} />
                <MetricCell label={t('map.popover.nextIncome')} value={formatSigned(totalNextMoney)} />
            </InspectorSection>

            <InspectorSection title={t('map.popover.section.cyber')}>
                <MetricCell label={t('map.popover.serverNode')} value={formatNumber(cyberNodeLevel)} />
                <MetricCell label={t('map.popover.computeYield')} value={formatSigned(cyberNodeYield)} />
                <MetricCell label={t('map.popover.propagandaTowers')} value={formatNumber(territory.propaganda_towers || 0)} />
                <MetricCell label={t('map.popover.lobbyingFatigue')} value={`${Math.round((territory.lobbying_fatigue || 0) * 100)}%`} />
            </InspectorSection>

            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontStyle: 'italic' }}>
                {t('map.popover.terrainEffect', { moveCost: terrainInfo.move_cost, defense: terrainInfo.defend_mod, attrition: terrainInfo.attrition_mod })}
            </Typography>
        </Box>
    );
}

export default function TerritoryInspectorCard({
    territory,
    territories,
    factions,
    faction,
    activeFaction,
    operations,
    mapMode,
    entitySummary,
    settlementSummary,
    totalWarSandbox,
}) {
    const dispatch = useDispatch();
    const { t } = useI18n();
    if (!territory) return null;

    const isOwned = territory.owner === activeFaction?.id;
    const adjacentFriendly = getAdjacentTerritories(territory.id)
        .map((territoryId) => territories[territoryId])
        .find((item) => item?.owner === activeFaction?.id);

    const createDraft = (type, params) => {
        if (!activeFaction?.isHuman) return;
        dispatch(playerActionDraftSet({ type, params, source: 'territory_details', territoryId: territory.id }));
        dispatch(showSnackbar({ message: t('actions.contextDraftReady', { type }), severity: 'info' }));
    };

    const attackParams = adjacentFriendly ? { from_territory_id: adjacentFriendly.id, to_territory_id: territory.id } : null;
    const relatedOperations = Object.values(operations || {})
        .filter((operation) => {
            const action = operation.action || {};
            return [action.territory_id, action.from_territory_id, action.to_territory_id, action.target_territory_id].includes(territory.id);
        })
        .slice(0, 4);

    return (
        <Paper
            data-testid="territory-details-drawer"
            elevation={0}
            sx={{
                position: 'absolute',
                left: 14,
                bottom: 'var(--game-drawer-bottom)',
                width: { xs: 'calc(100vw - 28px)', sm: 372 },
                maxHeight: '38vh',
                zIndex: 16,
                overflowY: 'auto',
                p: 1.5,
                borderRadius: '12px',
                borderTop: `3px solid ${faction?.color || '#38bdf8'}`,
                bgcolor: 'rgba(8, 13, 24, 0.92)',
                backdropFilter: 'blur(16px)',
            }}
        >
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 0.75 }}>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle1" color="primary.light" fontWeight={800} noWrap>
                        {t('territory.drawerTitle', { name: territory.name || territory.id })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" className="sh-mono">
                        {faction?.name ?? t('map.popover.neutral')} · {territory.id}
                    </Typography>
                </Box>
                <IconButton size="small" onClick={() => dispatch(territorySelected(null))} aria-label={t('common.close')}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </Stack>

            {activeFaction && (
                <Stack direction="row" spacing={0.75} sx={{ mb: 1, flexWrap: 'wrap', gap: 0.65 }}>
                    {isOwned ? (
                        <>
                            <Button size="small" startIcon={<ConstructionIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.BUILD_CIVILIAN_FACTORY, { territory_id: territory.id })}>
                                {t('territory.quickBuild')}
                            </Button>
                            <Button size="small" startIcon={<FortIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.BUILD_FORTIFICATION, { territory_id: territory.id })}>
                                {t('territory.quickFort')}
                            </Button>
                            <Button size="small" startIcon={<MilitaryTechIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.RECRUIT, { territory_id: territory.id, policy: 'STANDARD' })}>
                                {t('territory.quickRecruit')}
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button size="small" startIcon={<MilitaryTechIcon />} variant="outlined" disabled={!attackParams} onClick={() => createDraft(ACTION_TYPES.ATTACK, attackParams)}>
                                {t('territory.quickAttack')}
                            </Button>
                            <Button size="small" startIcon={<RadarIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.SCOUT, { territory_id: territory.id })}>
                                {t('territory.quickScout')}
                            </Button>
                            <Button size="small" startIcon={<PolicyIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.ESPIONAGE, { subtype: ESPIONAGE_SUBTYPES.SABOTAGE, target_territory_id: territory.id })}>
                                {t('territory.quickSpy')}
                            </Button>
                        </>
                    )}
                </Stack>
            )}

            <TerritoryFormationsPanel
                territory={territory}
                factions={factions}
                activeFaction={activeFaction}
                totalWarSandbox={totalWarSandbox}
            />

            <TerritoryDetailsContent
                territory={territory}
                faction={faction}
                factions={factions}
                mapMode={mapMode}
                entitySummary={entitySummary}
                settlementSummary={settlementSummary}
            />

            {relatedOperations.length > 0 && (
                <Box sx={{ mt: 1 }}>
                    <Typography variant="caption" color="primary.light" fontWeight={700}>
                        {t('territory.relatedOps')}
                    </Typography>
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
                        {relatedOperations.map((op) => (
                            <Chip key={op.id} size="small" label={`${op.type} · ${op.status}`} />
                        ))}
                    </Stack>
                </Box>
            )}
        </Paper>
    );
}
