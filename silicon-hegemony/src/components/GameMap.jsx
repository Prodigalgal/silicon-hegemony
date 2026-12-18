/* src/components/GameMap.jsx */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Popover, Box, Button, Chip, IconButton, Paper, Stack, Typography, Divider } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ConstructionIcon from '@mui/icons-material/Construction';
import FortIcon from '@mui/icons-material/Fort';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import PolicyIcon from '@mui/icons-material/Policy';
import RadarIcon from '@mui/icons-material/Radar';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import { selectMapMode } from '../store/selectors.js';
import { playerActionDraftSet, territorySelected } from '../store/gameSlice.js';
import { showSnackbar } from '../store/uiSlice.js';
import GpuGlobeMap from './GpuGlobeMap';
import { ACTION_TYPES, CYBER_CONSTANTS, ESPIONAGE_SUBTYPES, TAX_RATES, TERRAIN_TYPES, GENERAL_TRAITS } from '../game/constants';
import { getAdjacentTerritories } from '../game/mapUtils.js';
import { buildMapViewMetric } from '../game/mapViewMetrics.js';

const TerritoryDetailsContent = ({ territory, faction, factions, mapMode }) => {
    const { t } = useI18n();
    if (!territory) return null;

    const formatNumber = (value) => {
        const numericValue = Number(value ?? 0);
        return Number.isFinite(numericValue) ? numericValue.toLocaleString() : '--';
    };
    const formatSignedNumber = (value) => {
        const numericValue = Number(value ?? 0);
        if (!Number.isFinite(numericValue)) return '--';
        return `${numericValue >= 0 ? '+' : ''}${numericValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    };
    const Metric = ({ label, value, tone = 'default', testId }) => (
        <Box
            data-testid={testId}
            sx={{
                minWidth: 0,
                border: '1px solid rgba(125, 248, 255, 0.14)',
                borderRadius: 0.75,
                bgcolor: 'rgba(5, 13, 24, 0.72)',
                px: 1,
                py: 0.75,
            }}
        >
            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', lineHeight: 1.2 }}>
                {label}
            </Typography>
            <Typography
                variant="body2"
                sx={{
                    mt: 0.25,
                    color: tone === 'warning'
                        ? 'warning.light'
                        : tone === 'success'
                            ? 'success.light'
                            : tone === 'danger'
                                ? 'error.light'
                                : 'text.primary',
                    fontWeight: 800,
                    lineHeight: 1.25,
                }}
            >
                {value}
            </Typography>
        </Box>
    );
    const Section = ({ title, children }) => (
        <Box sx={{ mt: 1.15 }}>
            <Typography
                variant="caption"
                sx={{
                    color: 'primary.light',
                    display: 'block',
                    fontWeight: 800,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                }}
            >
                {title}
            </Typography>
            <Box
                sx={{
                    display: 'grid',
                    gap: 0.75,
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    mt: 0.65,
                }}
            >
                {children}
            </Box>
        </Box>
    );
    const StatusChip = ({ children, tone = 'default' }) => (
        <Box
            component="span"
            sx={{
                border: '1px solid',
                borderColor: tone === 'warning'
                    ? 'rgba(255, 183, 77, 0.55)'
                    : tone === 'danger'
                        ? 'rgba(255, 82, 82, 0.55)'
                        : tone === 'success'
                            ? 'rgba(105, 240, 174, 0.48)'
                            : 'rgba(125, 248, 255, 0.28)',
                borderRadius: 0.75,
                color: tone === 'warning'
                    ? 'warning.light'
                    : tone === 'danger'
                        ? 'error.light'
                        : tone === 'success'
                            ? 'success.light'
                            : 'text.secondary',
                bgcolor: 'rgba(2, 10, 18, 0.62)',
                fontSize: '0.72rem',
                fontWeight: 800,
                lineHeight: 1.2,
                px: 0.75,
                py: 0.35,
            }}
        >
            {children}
        </Box>
    );

    const army = territory.army || {};
    const regulars = army.regulars || 0;
    const militia = army.militia || 0;
    const totalArmy = regulars + militia;
    const satisfaction = territory.satisfaction || 0;
    const satisfactionModifier = 0.5 + (satisfaction / 100) * 0.75;
    const taxInfo = faction ? TAX_RATES[faction.tax_rate] : TAX_RATES.MEDIUM;
    const baseMoney = territory.money_yield || 0;
    const moneyFromSatisfaction = baseMoney * (satisfactionModifier - 1);
    const moneyFromTax = baseMoney * satisfactionModifier * (taxInfo.rate - 1);
    const totalNextMoney = baseMoney + moneyFromSatisfaction + moneyFromTax;
    const popGrowthRate = 0.01;
    const basePopulationGrowth = (territory.population || 0) * popGrowthRate;
    const popGrowthFromSatisfaction = basePopulationGrowth * (satisfactionModifier - 1);
    const totalNextPopulationGrowth = basePopulationGrowth + popGrowthFromSatisfaction;
    const ownerName = faction ? faction.name : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral'));
    const terrainInfo = TERRAIN_TYPES[territory.terrain] || TERRAIN_TYPES.PLAINS;
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const general = territory.generalId && faction ? (faction.generals || []).find(g => g.id === territory.generalId) : null;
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
        <Box
            data-testid="territory-details-card"
            sx={{
                p: 1.5,
                width: '100%',
                maxWidth: '100%',
                bgcolor: 'rgba(5, 10, 18, 0.94)',
                border: '1px solid rgba(0, 229, 255, 0.38)',
                boxShadow: '0 18px 40px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
                backdropFilter: 'blur(10px)',
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle1" sx={{ color: 'text.primary', fontWeight: 900, lineHeight: 1.15 }}>
                        {territory.name || territory.id}
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.35 }}>
                        {t('map.popover.owner')}: {ownerName}
                    </Typography>
                </Box>
                <StatusChip>{terrainName}</StatusChip>
            </Box>

            {statuses.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                    {statuses.map((status) => (
                        <StatusChip key={status.label} tone={status.tone}>{status.label}</StatusChip>
                    ))}
                </Box>
            )}

            {general && (
                <Box
                    sx={{
                        my: 1,
                        p: 1,
                        bgcolor: 'rgba(255, 183, 77, 0.08)',
                        border: '1px solid rgba(255, 183, 77, 0.32)',
                        borderRadius: 0.75,
                    }}
                >
                    <Typography variant="body2" color="warning.light" fontWeight={900}>
                        {t('map.popover.general')}: {general.name}
                    </Typography>
                    {generalTrait && (
                        <Typography variant="caption" display="block" color="text.secondary">
                            {generalTrait.name}: {generalTrait.description}
                        </Typography>
                    )}
                </Box>
            )}

            <Divider sx={{ my: 1, borderColor: 'rgba(255, 255, 255, 0.08)' }} />

            <Box
                sx={{
                    alignItems: 'center',
                    border: '1px solid rgba(125, 248, 255, 0.18)',
                    bgcolor: 'rgba(0, 229, 255, 0.06)',
                    display: 'flex',
                    gap: 1,
                    justifyContent: 'space-between',
                    mb: 1,
                    p: 1,
                }}
            >
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" display="block">
                        {t('map.metric.current')}
                    </Typography>
                    <Typography variant="body2" color="primary.light" fontWeight={900} noWrap>
                        {t(viewMetric.labelKey)}
                    </Typography>
                </Box>
                <Typography variant="body2" color="text.primary" fontWeight={900}>
                    {viewMetric.valueLabel}
                </Typography>
            </Box>

            <Section title={t('map.popover.section.military')}>
                <Metric label={t('map.popover.garrison')} value={formatNumber(totalArmy)} />
                <Metric label={t('map.popover.regulars')} value={formatNumber(regulars)} />
                <Metric label={t('map.popover.militia')} value={formatNumber(militia)} />
                <Metric
                    testId="territory-hover-bunkers"
                    label={t('map.popover.bunkers')}
                    value={formatNumber(territory.fort_level || 0)}
                    tone={(territory.fort_level || 0) > 0 ? 'success' : 'default'}
                />
            </Section>

            <Section title={t('map.popover.section.industry')}>
                <Metric label={t('map.popover.militaryFactories')} value={formatNumber(territory.factories || 0)} />
                <Metric label={t('map.popover.civilianFactories')} value={formatNumber(territory.civilian_factories || 0)} />
                <Metric label={t('map.popover.supplyDepots')} value={formatNumber(territory.supply_depots || 0)} />
                <Metric
                    label={t('map.popover.localSupply')}
                    value={formatNumber(territory.supply || 0)}
                    tone={territory.has_supply_shortage ? 'warning' : 'default'}
                />
            </Section>

            <Section title={t('map.popover.section.economy')}>
                <Metric label={t('map.popover.population')} value={formatNumber(territory.population || 0)} />
                <Metric label={t('map.popover.growth')} value={formatSignedNumber(totalNextPopulationGrowth)} />
                <Metric label={t('map.popover.satisfaction')} value={`${formatNumber(satisfaction)}%`} tone={satisfaction < 35 ? 'warning' : 'default'} />
                <Metric label={t('map.popover.nextIncome')} value={formatSignedNumber(totalNextMoney)} />
            </Section>

            <Section title={t('map.popover.section.cyber')}>
                <Metric label={t('map.popover.serverNode')} value={formatNumber(cyberNodeLevel)} />
                <Metric label={t('map.popover.computeYield')} value={formatSignedNumber(cyberNodeYield)} />
                <Metric label={t('map.popover.propagandaTowers')} value={formatNumber(territory.propaganda_towers || 0)} />
                <Metric label={t('map.popover.lobbyingFatigue')} value={`${Math.round((territory.lobbying_fatigue || 0) * 100)}%`} />
            </Section>

            <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', fontStyle: 'italic', mt: 1.2 }}
            >
                {t('map.popover.terrainEffect', { moveCost: terrainInfo.move_cost, defense: terrainInfo.defend_mod, attrition: terrainInfo.attrition_mod })}
            </Typography>
        </Box>
    );
};

const TerritoryPopoverContent = ({ territory, faction, factions, mapMode }) => {
    const { t } = useI18n();
    if (!territory) return null;

    const army = territory.army || {};
    const totalArmy = (army.regulars || 0) + (army.militia || 0);
    const ownerName = faction ? faction.name : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral'));
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const status = territory.has_supply_shortage
        ? t('map.popover.shortage')
        : territory.is_supplied
            ? t('map.popover.supplied')
            : t('common.unknown');
    const viewMetric = buildMapViewMetric(territory, factions, mapMode);

    return (
        <Box
            data-testid="territory-hover-card"
            sx={{
                p: 1.1,
                width: 260,
                maxWidth: 'calc(100vw - 32px)',
                bgcolor: 'rgba(5, 10, 18, 0.92)',
                border: '1px solid rgba(0, 229, 255, 0.34)',
                boxShadow: '0 14px 30px rgba(0, 0, 0, 0.48)',
                backdropFilter: 'blur(8px)',
            }}
        >
            <Typography variant="subtitle2" sx={{ fontWeight: 900, lineHeight: 1.2 }} noWrap>
                {territory.name || territory.id}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" noWrap>
                {t('map.popover.owner')}: {ownerName}
            </Typography>
            <Typography variant="caption" color="primary.light" display="block" noWrap sx={{ mt: 0.25 }}>
                {t('map.metric.current')}: {t(viewMetric.labelKey)} · {viewMetric.valueLabel}
            </Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 0.8, flexWrap: 'wrap', gap: 0.5 }}>
                <Chip size="small" label={terrainName} />
                <Chip size="small" color={territory.has_supply_shortage ? 'warning' : 'success'} label={status} />
                <Chip size="small" variant="outlined" label={`${t('map.popover.garrison')} ${totalArmy.toLocaleString()}`} />
            </Stack>
        </Box>
    );
};

function TerritoryDetailsDrawer({ territory, territories, factions, faction, activeFaction, operations, mapMode }) {
    const dispatch = useDispatch();
    const { t } = useI18n();

    if (!territory) {
        return null;
    }

    const isOwned = territory.owner === activeFaction?.id;
    const adjacentFriendly = getAdjacentTerritories(territory.id)
        .map((territoryId) => territories[territoryId])
        .find((item) => item?.owner === activeFaction?.id && ((item.army?.regulars ?? 0) > 0 || (item.army?.militia ?? 0) > 0));

    const createDraft = (type, params) => {
        if (!activeFaction?.isHuman) {
            return;
        }
        dispatch(playerActionDraftSet({
            type,
            params,
            source: 'territory_details',
            territoryId: territory.id,
        }));
        dispatch(showSnackbar({ message: t('actions.contextDraftReady', { type }), severity: 'info' }));
    };

    const attackParams = adjacentFriendly ? {
        from_territory_id: adjacentFriendly.id,
        to_territory_id: territory.id,
        army_to_send: {
            regulars: Math.min(adjacentFriendly.army?.regulars ?? 0, 1000),
            militia: (adjacentFriendly.army?.regulars ?? 0) > 0 ? 0 : Math.min(adjacentFriendly.army?.militia ?? 0, 1000),
        },
    } : null;
    const relatedOperations = Object.values(operations || {})
        .filter((operation) => {
            const action = operation.action || {};
            return [
                action.territory_id,
                action.from_territory_id,
                action.to_territory_id,
                action.target_territory_id,
            ].includes(territory.id);
        })
        .slice(0, 4);

    return (
        <Paper
            data-testid="territory-details-drawer"
            elevation={0}
            sx={{
                position: 'absolute',
                left: { xs: 12, lg: 440 },
                right: { xs: 12, lg: 440 },
                bottom: { xs: 86, md: 104 },
                zIndex: 13,
                maxHeight: { xs: '38vh', md: '34vh' },
                overflow: 'auto',
                bgcolor: 'rgba(6, 12, 20, 0.94)',
                border: '1px solid rgba(0, 229, 255, 0.32)',
                boxShadow: '0 20px 48px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.06)',
                backdropFilter: 'blur(12px)',
                p: 1.25,
            }}
        >
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle1" color="primary" fontWeight={900} noWrap>
                        {t('territory.drawerTitle', { name: territory.name || territory.id })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {faction?.name ?? t('map.popover.neutral')} · {territory.id}
                    </Typography>
                </Box>
                <IconButton size="small" onClick={() => dispatch(territorySelected(null))} aria-label={t('common.close')}>
                    <CloseIcon fontSize="small" />
                </IconButton>
            </Stack>

            {activeFaction ? (
                <Stack direction="row" spacing={1} sx={{ mb: 1, flexWrap: 'wrap', gap: 0.75 }}>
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
            ) : null}

            <TerritoryDetailsContent territory={territory} faction={faction} factions={factions} mapMode={mapMode} />
            {relatedOperations.length > 0 ? (
                <Box sx={{ mt: 1 }}>
                    <Typography variant="caption" color="primary.light" fontWeight={900}>
                        {t('territory.relatedOps')}
                    </Typography>
                    <Stack direction="row" spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
                        {relatedOperations.map((operation) => (
                            <Chip key={operation.id} size="small" label={`${operation.type} · ${operation.status}`} />
                        ))}
                    </Stack>
                </Box>
            ) : null}
        </Paper>
    );
}


function GameMap({ data }) {
    const { territories, factions, turn } = data;
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);

    const [popoverState, setPopoverState] = useState({
        position: null,
        territoryId: null
    });
    const mapFactionsRef = useRef({ signature: '', value: {} });
    const mapTerritoriesRef = useRef({ signature: '', value: {} });
    const mapDisplayTerritoryIdsRef = useRef({ signature: '', value: null });
    const playableTerritoryIdsRef = useRef({ signature: '', value: null });
    const startViewRef = useRef({ signature: '', value: null });

    const factionVisualSignature = useMemo(
        () => buildFactionVisualSignature(factions),
        [factions],
    );
    const mapFactions = useMemo(
        () => {
            if (mapFactionsRef.current.signature !== factionVisualSignature) {
                mapFactionsRef.current = {
                    signature: factionVisualSignature,
                    value: buildMapFactionSnapshot(factions),
                };
            }

            return mapFactionsRef.current.value;
        },
        [factionVisualSignature, factions],
    );
    const territoryVisualSignature = useMemo(
        () => buildTerritoryVisualSignature(territories, mapMode),
        [mapMode, territories],
    );
    const mapTerritories = useMemo(
        () => {
            if (mapTerritoriesRef.current.signature !== territoryVisualSignature) {
                mapTerritoriesRef.current = {
                    signature: territoryVisualSignature,
                    value: buildMapTerritorySnapshot(territories),
                };
            }

            return mapTerritoriesRef.current.value;
        },
        [territories, territoryVisualSignature],
    );
    const mapDisplayTerritorySignature = useMemo(
        () => buildIdListSignature(data.mapDisplayTerritoryIds),
        [data.mapDisplayTerritoryIds],
    );
    const mapDisplayTerritoryIds = useMemo(
        () => {
            if (mapDisplayTerritoryIdsRef.current.signature !== mapDisplayTerritorySignature) {
                mapDisplayTerritoryIdsRef.current = {
                    signature: mapDisplayTerritorySignature,
                    value: cloneIdList(data.mapDisplayTerritoryIds),
                };
            }

            return mapDisplayTerritoryIdsRef.current.value;
        },
        [data.mapDisplayTerritoryIds, mapDisplayTerritorySignature],
    );
    const playableTerritorySignature = useMemo(
        () => buildIdListSignature(data.playableTerritoryIds),
        [data.playableTerritoryIds],
    );
    const playableTerritoryIds = useMemo(
        () => {
            if (playableTerritoryIdsRef.current.signature !== playableTerritorySignature) {
                playableTerritoryIdsRef.current = {
                    signature: playableTerritorySignature,
                    value: cloneIdList(data.playableTerritoryIds),
                };
            }

            return playableTerritoryIdsRef.current.value;
        },
        [data.playableTerritoryIds, playableTerritorySignature],
    );
    const startViewSignature = useMemo(
        () => buildStartViewSignature(data.startView),
        [data.startView],
    );
    const startView = useMemo(
        () => {
            if (startViewRef.current.signature !== startViewSignature) {
                startViewRef.current = {
                    signature: startViewSignature,
                    value: data.startView ? { ...data.startView } : null,
                };
            }

            return startViewRef.current.value;
        },
        [data.startView, startViewSignature],
    );
    const mapRenderData = useMemo(
        () => ({
            factions: mapFactions,
            mapDisplayTerritoryIds,
            playableTerritoryIds,
            startView,
            territories: mapTerritories,
            turnSeed: data.turnSeed,
        }),
        [
            data.turnSeed,
            mapFactions,
            mapDisplayTerritoryIds,
            mapTerritories,
            playableTerritoryIds,
            startView,
        ],
    );

    const getClientPositionFromEvent = useCallback((event) => {
        if (!event) return null;

        if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
            return { left: event.clientX, top: event.clientY };
        }

        const global = event.global || event.data?.global;
        if (!global) return null;

        const canvasRect = event.currentTarget?.canvas?.getBoundingClientRect?.();
        if (!canvasRect) return null;

        return {
            left: canvasRect.left + global.x,
            top: canvasRect.top + global.y,
        };
    }, []);

    const handleTerritoryHover = useCallback((event, territoryId) => {
        const position = getClientPositionFromEvent(event);
        if (!position || !territoryId) {
            setPopoverState({ position: null, territoryId: null });
            return;
        }

        setPopoverState({
            position,
            territoryId
        });
    }, [getClientPositionFromEvent]);

    const handleTerritoryOut = useCallback(() => {
        setPopoverState({ position: null, territoryId: null });
    }, []);

    const popoverTerritory = territories[popoverState.territoryId];
    const popoverFaction = popoverTerritory?.owner ? factions[popoverTerritory.owner] : null;
    const selectedTerritory = territories[selectedTerritoryId];
    const selectedFaction = selectedTerritory?.owner ? factions[selectedTerritory.owner] : null;
    const activeFaction = Object.values(factions || {}).find((faction) => faction.isHuman) ?? null;
    const currentSeason = (turn?.season !== undefined) ? turn.season : ((turn?.number || turn || 1) - 1) % 4;

    const hasValidAnchorPosition = Boolean(
        popoverState.position
        && Number.isFinite(popoverState.position.left)
        && Number.isFinite(popoverState.position.top)
    );
    const anchorPosition = hasValidAnchorPosition ? popoverState.position : { top: 0, left: 0 };

    return (
        <div style={{ width: '100%', height: '100%', position: 'relative' }}>
            <Popover
                id="territory-popover"
                open={hasValidAnchorPosition}
                anchorReference="anchorPosition"
                anchorPosition={anchorPosition}
                onClose={handleTerritoryOut}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
                transformOrigin={{ vertical: 'top', horizontal: 'center' }}
                disableRestoreFocus
                sx={{ pointerEvents: 'none' }}
            >
                <TerritoryPopoverContent
                    territory={popoverTerritory}
                    faction={popoverFaction}
                    factions={factions}
                    mapMode={mapMode}
                    season={currentSeason}
                />
            </Popover>

            <GpuGlobeMap
                data={mapRenderData}
                onTerritoryHover={handleTerritoryHover}
                onTerritoryOut={handleTerritoryOut}
            />
            <TerritoryDetailsDrawer
                territory={selectedTerritory}
                territories={territories}
                factions={factions}
                faction={selectedFaction}
                activeFaction={activeFaction}
                operations={data.operations || {}}
                mapMode={mapMode}
            />
        </div>
    );
}

function buildFactionVisualSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.name || ''}:${faction.color || ''}`;
    }).join('|');
}

function buildTerritoryVisualSignature(territories = {}, mapMode = 'POLITICAL') {
    const shouldTrackSupplyValue = mapMode === 'SUPPLY';

    return Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        const army = territory.army || {};
        return [
            territoryId,
            territory.name || '',
            territory.owner || '',
            territory.satisfaction ?? '',
            territory.money_yield ?? '',
            army.regulars ?? 0,
            army.militia ?? 0,
            territory.factories ?? 0,
            territory.civilian_factories ?? 0,
            territory.supply_depots ?? 0,
            territory.fort_level ?? 0,
            shouldTrackSupplyValue ? territory.supply ?? 0 : '',
            territory.has_supply_shortage ? 1 : 0,
            territory.is_supplied ? 1 : 0,
            territory.is_capital ? 1 : 0,
            territory.is_blackout ? 1 : 0,
            territory.server_node_level ?? 0,
            territory.latitude ?? '',
            territory.longitude ?? '',
        ].join(':');
    }).join('|');
}

function buildIdListSignature(ids) {
    return Array.isArray(ids) ? ids.join('|') : '';
}

function cloneIdList(ids) {
    return Array.isArray(ids) ? [...ids] : null;
}

function buildStartViewSignature(startView) {
    if (!startView) {
        return '';
    }

    return [
        startView.scope || '',
        startView.countryName || '',
        Number.isFinite(startView.longitude) ? startView.longitude.toFixed(4) : '',
        Number.isFinite(startView.latitude) ? startView.latitude.toFixed(4) : '',
    ].join('|');
}

function buildMapTerritorySnapshot(territories = {}) {
    return Object.fromEntries(
        Object.entries(territories || {}).map(([territoryId, territory]) => [
            territoryId,
            {
                army: {
                    militia: territory.army?.militia ?? 0,
                    regulars: territory.army?.regulars ?? 0,
                },
                civilian_factories: territory.civilian_factories ?? 0,
                factories: territory.factories ?? 0,
                fort_level: territory.fort_level ?? 0,
                has_supply_shortage: territory.has_supply_shortage === true,
                id: territory.id || territoryId,
                is_capital: territory.is_capital === true,
                is_blackout: territory.is_blackout === true,
                is_supplied: territory.is_supplied,
                latitude: territory.latitude,
                longitude: territory.longitude,
                money_yield: territory.money_yield ?? 0,
                name: territory.name,
                owner: territory.owner,
                satisfaction: territory.satisfaction ?? 0,
                server_node_level: territory.server_node_level ?? 0,
                supply: territory.supply ?? 0,
                supply_depots: territory.supply_depots ?? 0,
            },
        ]),
    );
}

function buildMapFactionSnapshot(factions = {}) {
    return Object.fromEntries(
        Object.entries(factions || {}).map(([factionId, faction]) => [
            factionId,
            {
                color: faction.color,
                id: faction.id || factionId,
                name: faction.name,
            },
        ]),
    );
}

export default GameMap;
