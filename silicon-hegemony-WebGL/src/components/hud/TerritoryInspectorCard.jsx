import React from 'react';
import { readSettledPopulation } from '@silicon-hegemony/core/game/sandboxRations.js';
import { Box, Button, Chip, Divider, IconButton, Paper, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ConstructionIcon from '@mui/icons-material/Construction';
import DirectionsBoatIcon from '@mui/icons-material/DirectionsBoat';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import FortIcon from '@mui/icons-material/Fort';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import PolicyIcon from '@mui/icons-material/Policy';
import RadarIcon from '@mui/icons-material/Radar';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { ACTION_TYPES, CYBER_CONSTANTS, ESPIONAGE_SUBTYPES, getTerrainProfile } from '@silicon-hegemony/core/game/constants.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import { calculateTerritoryEconomyMetrics } from '@silicon-hegemony/core/engine/realtime/realtimeEconomy.js';
import { buildMapViewMetric } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { summarizeTerritoryFormations } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import { isAirFormation } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import {
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    territoryHasNavalBaseOrFleet,
} from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { resolveTerritoryFieldSupplyState } from '@silicon-hegemony/core/game/supplyLineRules.js';
import { describeTerritoryShortageEffects } from '@silicon-hegemony/core/game/resourceShortageEffects.js';
import { buildSettlementResourceLedger } from '@silicon-hegemony/core/game/sovereignty/resourceLedger.js';
import { SITE_KIND_LABELS, WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getEraSiteLabel, getFactionEraIndex, isComputeEraActive } from '@silicon-hegemony/core/game/eraCatalog.js';
import { isTerritoryPartitioned } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { isRailEntryBuilt, isRailEntryIntact, isRailEntryUnderConstruction } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import {
    formatTerrainBonusBadges,
    resolveTerritoryTerrainProductionProfile,
} from '@silicon-hegemony/core/game/terrainProductionBonuses.js';
import { playerActionDraftSet, submitPlayerOperations, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { armedBuildSiteKindSet, buildBarToggled, selectBuildBarOpen, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import TerritoryFormationsPanel from './TerritoryFormationsPanel.jsx';
import ResourceLedgerPanel from './ResourceLedgerPanel.jsx';
import TacticalTileSummarySection from './TacticalTileSummarySection.jsx';
import { AutonomyGoalsMenu, SettlementGoalControl } from './AutonomyGoalsControls.jsx';
import { usesStrategicCommand } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicCommandPolicy.js';
import { CityFreightForm } from './CityFreightForm.jsx';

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

function TerritoryDetailsContent({
    territory,
    territories,
    campaignMap = null,
    tacticalTiles = null,
    faction,
    factions,
    mapMode,
    entitySummary = EMPTY_ENTITY_SUMMARY,
    settlementSummary = null,
    totalWarSandbox = null,
    worldSites = null,
    pixelSandboxEnabled = false,
}) {
    const { t, language } = useI18n();
    const isEn = language === 'en';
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
    const formations = pixelSandboxEnabled ? [] : summarizeTerritoryFormations(totalWarSandbox, territory.id);
    const totalStrength = formations.reduce((sum, f) => sum + (f.strength || 0), 0);
    const assaultReadyCount = formations.filter((f) => f.canAssault).length;
    const shatteredCount = formations.filter((f) => f.isShattered).length;
    const strengthDisplay = totalStrength >= 1000
        ? `${(totalStrength / 1000).toFixed(1)}k`
        : `${totalStrength}`;
    const storage = settlementSummary?.storage || {};
    const resourceShortages = settlementSummary?.resourceShortages || {};
    const productionLines = Array.isArray(settlementSummary?.productionLines) ? settlementSummary.productionLines : [];

    const satisfaction = territory.satisfaction !== undefined ? territory.satisfaction : 70;
    const territoryEcon = calculateTerritoryEconomyMetrics(
        { territories, factions, totalWarSandbox, campaignMap, tacticalTiles },
        territory,
        faction,
    );
    const terrainProdProfile = territoryEcon.terrainProductionProfile
        || resolveTerritoryTerrainProductionProfile({ campaignMap, tacticalTiles }, territory);
    const terrainProdBadges = formatTerrainBonusBadges(terrainProdProfile, language, 5);
    const totalNextMoney = territoryEcon.taxIncome;
    const territoryFacilityUpkeep = Math.round(territoryEcon.facilityUpkeep);
    const population = pixelSandboxEnabled
        ? readSettledPopulation(totalWarSandbox, territory.id, territory.owner) : territory.population ?? 0;

    const partitioned = isTerritoryPartitioned(territory);
    const partitionEntries = partitioned
        ? Object.entries(territory.partitionByFactionId || {})
            .filter(([fid, sh]) => fid && Number(sh) > 0.01)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
        : [];
    const pixelControlShares = pixelSandboxEnabled && territory.controlSharesByFactionId
        ? Object.entries(territory.controlSharesByFactionId)
            .filter(([fid, sh]) => fid && Number(sh) >= 0.03)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
        : [];
    const effectiveOwnerId = pixelSandboxEnabled
        ? (territory.hubControllerId || pixelControlShares[0]?.[0] || null)
        : territory.owner;
    const effectiveFaction = effectiveOwnerId ? (factions?.[effectiveOwnerId] || null) : null;
    const ownerName = pixelSandboxEnabled
        ? (pixelControlShares.length >= 2
            ? pixelControlShares.map(([fid, sh]) => `${factions?.[fid]?.name || fid} ${Math.round(Number(sh) * 100)}%`).join(' / ')
            : (effectiveFaction ? effectiveFaction.name : `${t('map.popover.neutral')}（无实控建筑）`))
        : (partitioned
            ? partitionEntries.map(([fid, sh]) => `${factions?.[fid]?.name || fid} ${Math.round(Number(sh) * 100)}%`).join(' / ')
            : (faction ? faction.name : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral'))));
    const terrainInfo = getTerrainProfile(territory.terrain);
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const cyberNodeLevel = territory.server_node_level || 0;
    const cyberNodeYield = cyberNodeLevel > 0 ? Math.round(Math.pow(cyberNodeLevel, 0.78) * CYBER_CONSTANTS.CP_PER_NODE_LEVEL) : 0;
    const hasRailSupply = Boolean(territory.hasRail || (territory.rail_level ?? 0) > 0);
    const viewMetric = buildMapViewMetric(
        pixelSandboxEnabled ? { ...territory, owner: effectiveOwnerId } : territory,
        factions,
        mapMode,
    );

    const stationedGeneral = territory.generalId && faction?.generals
        ? faction.generals.find((g) => g && g.id === territory.generalId)
        : null;
    const generalTraitLabel = stationedGeneral
        ? (t(`generalTraits.${stationedGeneral.trait}.name`) !== `generalTraits.${stationedGeneral.trait}.name`
            ? t(`generalTraits.${stationedGeneral.trait}.name`)
            : stationedGeneral.trait)
        : '';

    const activeAirControl = totalWarSandbox?.theaterControl?.airByTerritoryId?.[territory.id] || null;
    const activeSeaControl = totalWarSandbox?.theaterControl?.seaByTerritoryId?.[territory.id] || null;
    const isCoastal = isTerritoryCoastal({ territories, totalWarSandbox, campaignMap }, territory.id);
    const airbaseLevel = Number(territory.facilities?.airbase ?? territory.airbase_level ?? 0);
    const navalBaseLevel = Number(territory.facilities?.navalBase ?? territory.naval_base_level ?? 0);
    const airDefenseLevel = Number(territory.facilities?.airDefense ?? territory.air_defense_level ?? 0);
    const airMode = activeAirControl?.mission || activeAirControl?.mode;
    const seaMode = activeSeaControl?.mission || activeSeaControl?.mode;
    const fieldSupplyState = territory.owner ? resolveTerritoryFieldSupplyState(territory) : null;

    const statuses = [
        partitioned ? { label: '和平分治(共管)', tone: 'success' } : null,
        territory.is_capital ? { label: t('map.popover.capital'), tone: 'success' } : null,
        isCoastal ? { label: t('map.popover.coastal'), tone: 'default' } : null,
        stationedGeneral ? { label: `${t('inspector.stationedGeneral')}: ${stationedGeneral.name} (${generalTraitLabel})`, tone: 'success' } : null,
        hasRailSupply ? { label: t('map.popover.railConnected'), tone: 'success' } : null,
        activeAirControl?.factionId ? {
            label: t(airMode === 'cas' ? 'map.popover.casActive' : 'map.popover.airSuperiorityActive', {
                faction: factions?.[activeAirControl.factionId]?.name || activeAirControl.factionId,
            }),
            tone: activeAirControl.factionId === territory.owner ? 'success' : 'warning',
        } : null,
        activeSeaControl?.factionId ? {
            label: t(
                seaMode === 'blockade'
                    ? 'map.popover.navalBlockadeActive'
                    : (seaMode === 'shore_bombardment' ? 'map.popover.shoreBombardmentActive' : 'map.popover.seaControlActive'),
                { faction: factions?.[activeSeaControl.factionId]?.name || activeSeaControl.factionId },
            ),
            tone: seaMode === 'blockade' ? 'danger' : (activeSeaControl.factionId === territory.owner ? 'success' : 'warning'),
        } : null,
        territory.is_suppressed ? { label: t('map.popover.suppressed'), tone: 'warning' } : null,
        satisfaction < 25 ? { label: t('map.popover.rebellionRisk'), tone: 'danger' } : null,
        fieldSupplyState?.isCutOff ? { label: t('map.popover.supplyCutOff'), tone: 'danger' } : null,
        fieldSupplyState?.isLowFieldSupply ? {
            label: t('map.popover.fieldSupplyLow', { pct: Math.round(fieldSupplyState.fieldSupply ?? 0) }),
            tone: 'warning',
        } : null,
        (fieldSupplyState?.runningOnFieldSupply && !fieldSupplyState?.isLowFieldSupply) ? {
            label: t('map.popover.fieldSupply', { pct: Math.round(fieldSupplyState.fieldSupply ?? 0) }),
            tone: 'default',
        } : null,
        territory.has_supply_shortage && !fieldSupplyState?.isCutOff ? { label: t('map.popover.shortage'), tone: 'warning' } : null,
        territory.is_blackout ? { label: t('map.popover.blackout'), tone: 'danger' } : null,
        (Number(territory.scorchedUntilMs) > 0) ? { label: '焦土迟滞', tone: 'warning' } : null,
        ((territory.sabotaged_turns || 0) > 0 || territory.is_sabotaged) ? { label: t('map.popover.sabotaged'), tone: 'danger' } : null,
        (fieldSupplyState && !fieldSupplyState.isCutOff && !fieldSupplyState.runningOnFieldSupply && !territory.has_supply_shortage) ? {
            label: t(fieldSupplyState.supplySource === 'sea' ? 'map.popover.seaSupplied' : 'map.popover.supplied'),
            tone: 'success',
        } : null,
    ].filter(Boolean);

    return (
        <Box data-testid="territory-details-card" sx={{ width: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mt: 0.75 }}>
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

            <Box
                data-testid="territory-terrain-production-bonuses"
                sx={{
                    mt: 0.9,
                    px: 1.0,
                    py: 0.65,
                    borderRadius: '6px',
                    border: '1px solid rgba(212, 169, 79, 0.30)',
                    bgcolor: 'rgba(15, 28, 48, 0.72)',
                }}
            >
                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5}>
                    <Typography variant="caption" sx={{ color: '#f0d38a', fontWeight: 800, fontSize: '0.67rem' }}>
                        {isEn ? 'REGIONAL PRODUCTION BONUS' : '行省地貌生产加成'} · {isEn ? terrainProdProfile.enTag : terrainProdProfile.zhTag}
                    </Typography>
                    {terrainProdProfile.synergyCount > 0 && (
                        <Chip
                            size="small"
                            color="warning"
                            variant="outlined"
                            label={isEn ? `Synergy ×${terrainProdProfile.synergyCount}` : `建筑协同 ×${terrainProdProfile.synergyCount}`}
                            sx={{ height: 17, fontSize: '0.58rem', fontWeight: 700 }}
                        />
                    )}
                </Stack>
                <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.45, gap: 0.4 }}>
                    {terrainProdBadges.length > 0 ? terrainProdBadges.map((b) => (
                        <Chip
                            key={`prov-tb-${b.key}`}
                            size="small"
                            variant="outlined"
                            color={b.tone === 'success' ? 'success' : (b.tone === 'info' ? 'info' : 'warning')}
                            label={b.label}
                            sx={{ height: 18, fontSize: '0.60rem', fontWeight: 700 }}
                        />
                    )) : (
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.62rem' }}>
                            {isEn ? 'Balanced terrain output (1.0x)' : '均衡地形产出 (1.0x)'}
                        </Typography>
                    )}
                </Stack>
            </Box>

            <InspectorSection title={pixelSandboxEnabled ? t('inspector.fortification') : t('inspector.section.garrison')}>
                {!pixelSandboxEnabled && (
                    <>
                        <MetricCell
                            label={t('inspector.activeStrength')}
                            value={strengthDisplay}
                            tone={totalStrength > 0 ? 'default' : 'warning'}
                        />
                        <MetricCell
                            label={t('inspector.corpsReady')}
                            value={`${formations.length} / ${assaultReadyCount}`}
                            tone={shatteredCount > 0 ? 'warning' : (assaultReadyCount > 0 ? 'success' : 'default')}
                        />
                    </>
                )}
                <MetricCell
                    testId="territory-hover-bunkers"
                    label={t('inspector.fortification')}
                    value={`Lv.${formatNumber(territory.fort_level || 0)}`}
                    tone={(territory.fort_level || 0) > 0 ? 'success' : 'default'}
                />
                {airDefenseLevel > 0 && (
                    <MetricCell
                        label={t('map.popover.airDefense')}
                        value={`Lv.${formatNumber(airDefenseLevel)}`}
                        tone="success"
                    />
                )}
                {airbaseLevel > 0 && (
                    <MetricCell
                        label={t('map.popover.airbase')}
                        value={`Lv.${formatNumber(airbaseLevel)}`}
                        tone="success"
                    />
                )}
                {(navalBaseLevel > 0 || isCoastal) && (
                    <MetricCell
                        label={t('map.popover.navalBase')}
                        value={`Lv.${formatNumber(navalBaseLevel)}`}
                        tone={navalBaseLevel > 0 ? 'success' : 'default'}
                    />
                )}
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
                {(() => {
                    const supplyCap = Number(territory.supply_capacity);
                    const supplyDem = Number(territory.supply_demand);
                    const loadRatio = Number.isFinite(Number(territory.supply_load_ratio))
                        ? Number(territory.supply_load_ratio)
                        : (Number.isFinite(supplyCap) && supplyCap > 0 && Number.isFinite(supplyDem) ? supplyDem / supplyCap : null);
                    if (loadRatio === null && !Number.isFinite(supplyCap)) return null;
                    const loadPct = loadRatio !== null ? `${Math.round(loadRatio * 100)}%` : '--';
                    const capText = Number.isFinite(supplyDem) && Number.isFinite(supplyCap)
                        ? `${Math.round(supplyDem)}/${Math.round(supplyCap)} (${loadPct})`
                        : loadPct;
                    const loadTone = territory.is_supplied === false || (loadRatio !== null && loadRatio > 1.05)
                        ? 'danger'
                        : ((loadRatio !== null && loadRatio >= 0.85) || territory.has_supply_shortage ? 'warning' : 'success');
                    return <MetricCell label={t('map.popover.supplyLoad')} value={capText} tone={loadTone} />;
                })()}
            </InspectorSection>

            {settlementSummary && (() => {
                const localLedger = buildSettlementResourceLedger(
                    { territories, factions, totalWarSandbox, worldSites },
                    territory.id,
                    territory,
                );
                const shortageEffects = describeTerritoryShortageEffects(
                    { territories, totalWarSandbox },
                    territory,
                );
                const regionSites = Object.values(worldSites?.byId || {})
                    .filter((s) => s && s.regionId === territory.id && s.kind !== WORLD_SITE_KINDS.CITY);
                return (
                    <>
                        <Box sx={{ mt: 1.15 }}>
                            {localLedger ? (
                                <ResourceLedgerPanel settlementLedger={localLedger} compact />
                            ) : (
                                <InspectorSection title={t('map.popover.section.resources')}>
                                    <MetricCell label={t('resources.food')} value={formatNumber(storage[RESOURCE_TYPES.FOOD] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.FOOD] ? 'danger' : 'default'} />
                                    <MetricCell label={t('resources.grain')} value={formatNumber(storage[RESOURCE_TYPES.GRAIN] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.GRAIN] ? 'warning' : 'default'} />
                                    <MetricCell label={t('resources.medicine')} value={formatNumber(storage[RESOURCE_TYPES.MEDICINE] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.MEDICINE] ? 'warning' : 'default'} />
                                    <MetricCell label={t('resources.power')} value={formatNumber(storage[RESOURCE_TYPES.POWER] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.POWER] ? 'warning' : 'default'} />
                                    <MetricCell label={t('resources.fuel')} value={formatNumber(storage[RESOURCE_TYPES.FUEL] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.FUEL] ? 'warning' : 'default'} />
                                    {AMMUNITION_RESOURCE_TYPES.map(key => (
                                        <MetricCell key={key} label={t('resources.' + key)} value={formatNumber(storage[key] ?? 0)}
                                            tone={resourceShortages[key] ? 'warning' : 'default'} />
                                    ))}
                                    <MetricCell label={t('resources.industrial_materials')} value={formatNumber(storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ? 'warning' : 'default'} />
                                    <MetricCell label={t('resources.chips')} value={formatNumber(storage[RESOURCE_TYPES.CHIPS] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.CHIPS] ? 'warning' : 'default'} />
                                    {isComputeEraActive(effectiveFaction) && (
                                        <MetricCell label={t('resources.compute')} value={formatNumber(storage[RESOURCE_TYPES.COMPUTE] ?? 0)} tone={resourceShortages[RESOURCE_TYPES.COMPUTE] ? 'warning' : 'default'} />
                                    )}
                                </InspectorSection>
                            )}
                        </Box>
                        {regionSites.length > 0 && (
                            <Box sx={{ mt: 1.0 }}>
                                <Typography variant="caption" sx={{ color: 'primary.light', display: 'block', fontWeight: 700, mb: 0.45 }}>
                                    坐标设施实控归属 ({regionSites.length})
                                </Typography>
                                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                    {regionSites.map((s) => {
                                        const ownerF = s.ownerFactionId ? factions?.[s.ownerFactionId] : null;
                                        const ownerEraIdx = ownerF ? getFactionEraIndex(ownerF, 3) : 3;
                                        const kindZh = getEraSiteLabel(s.kind, ownerEraIdx, 'zh', SITE_KIND_LABELS[s.kind]);
                                        return (
                                            <Chip
                                                key={s.id}
                                                size="small"
                                                variant="outlined"
                                                label={`${kindZh} Lv.${s.level || 1} · ${ownerF?.name || '中立'}`}
                                                sx={{
                                                    height: 20,
                                                    fontSize: '0.62rem',
                                                    borderColor: ownerF?.color || 'rgba(148,163,184,0.35)',
                                                    color: '#e2e8f0',
                                                }}
                                            />
                                        );
                                    })}
                                </Stack>
                            </Box>
                        )}
                        {shortageEffects.length > 0 && (
                            <Stack spacing={0.45} sx={{ mt: 0.75 }}>
                                {shortageEffects.map((item) => (
                                    <Box
                                        key={item.resourceType}
                                        sx={{
                                            px: 0.9,
                                            py: 0.45,
                                            borderRadius: '6px',
                                            border: item.tone === 'danger'
                                                ? '1px solid rgba(239, 68, 68, 0.35)'
                                                : '1px solid rgba(245, 158, 11, 0.32)',
                                            bgcolor: item.tone === 'danger'
                                                ? 'rgba(239, 68, 68, 0.10)'
                                                : 'rgba(245, 158, 11, 0.08)',
                                        }}
                                    >
                                        <Typography variant="caption" sx={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: item.tone === 'danger' ? 'error.light' : 'warning.light' }}>
                                            {item.labelZh}短缺 {item.severityPct}% · {item.effectZh}
                                        </Typography>
                                    </Box>
                                ))}
                            </Stack>
                        )}
                    </>
                );
            })()}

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
                <MetricCell label={t('map.popover.population')} value={population == null ? '—' : formatNumber(population)} />
                {!pixelSandboxEnabled && (
                    <MetricCell label={t('map.popover.growth')} value={formatSigned(population * 0.0006 * (0.5 + (satisfaction / 100) * 0.8))} />
                )}
                <MetricCell label={t('map.popover.satisfaction')} value={`${formatNumber(satisfaction)}%`} tone={satisfaction < 35 ? 'warning' : 'default'} />
                <MetricCell label={t('map.popover.nextIncome')} value={formatSigned(totalNextMoney)} tone={totalNextMoney > 0 ? 'success' : 'default'} />
                <MetricCell label={t('map.popover.facilityUpkeep')} value={territoryFacilityUpkeep > 0 ? `-${territoryFacilityUpkeep}` : '0'} tone={territoryFacilityUpkeep > 0 ? 'warning' : 'default'} />
                {(territory.propaganda_towers || 0) > 0 && (
                    <MetricCell label={t('map.popover.propagandaTowers')} value={formatNumber(territory.propaganda_towers)} />
                )}
            </InspectorSection>

            <InspectorSection title={t('inspector.section.compute')}>
                <MetricCell label={t('map.popover.serverNode')} value={`Lv.${formatNumber(cyberNodeLevel)}`} />
                <MetricCell label={t('map.popover.computeYield')} value={formatSigned(cyberNodeYield)} />
                {(territory.lobbying_fatigue || 0) > 0 && (
                    <MetricCell label={t('map.popover.lobbyingFatigue')} value={formatPct(territory.lobbying_fatigue)} tone="warning" />
                )}
            </InspectorSection>

            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontStyle: 'italic' }}>
                {t('inspector.terrainHintFull', {
                    attack: terrainInfo.attack_mod ?? 1.0,
                    defense: terrainInfo.defend_mod ?? 1.0,
                    attrition: terrainInfo.attrition_mod ?? 1.0,
                })}
            </Typography>
        </Box>
    );
}

function TerritoryInspectorCard({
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
    campaignMap: campaignMapProp = null,
    tacticalTiles = null,
    selectedTileId = null,
    worldSites = null,
}) {
    const dispatch = useDispatch();
    const storeCampaignMap = useSelector((state) => state.game?.game?.campaignMap ?? null);
    const pixelSandboxEnabled = useSelector((state) => Boolean(state.game?.game?.pixelSandboxEnabled));
    const strategicCommand = useSelector(state => usesStrategicCommand(state.game?.game));
    const buildBarOpen = useSelector(selectBuildBarOpen);
    const campaignMap = campaignMapProp || storeCampaignMap;
    const { t } = useI18n();
    if (!territory) return null;

    const pixelShareList = pixelSandboxEnabled && territory.controlSharesByFactionId
        ? Object.entries(territory.controlSharesByFactionId)
            .filter(([fid, sh]) => fid && Number(sh) >= 0.03)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
        : [];
    const pixelOwnerId = pixelSandboxEnabled
        ? (territory.hubControllerId || pixelShareList[0]?.[0] || null)
        : territory.owner;
    const displayFaction = pixelSandboxEnabled
        ? (pixelOwnerId ? (factions?.[pixelOwnerId] || null) : null)
        : faction;
    const isOwned = pixelSandboxEnabled
        ? Boolean(activeFaction?.id && (pixelOwnerId === activeFaction.id || (territory.controlSharesByFactionId?.[activeFaction.id] || 0) >= 0.05))
        : (territory.owner === activeFaction?.id);
    const hasTileBuildMode = Boolean(!pixelSandboxEnabled && tacticalTiles?.ownerByTileId && campaignMap?.tilesById);
    const usePointBuildArm = Boolean(pixelSandboxEnabled || hasTileBuildMode);
    const damagedRailCount = (hasTileBuildMode && isOwned && Array.isArray(campaignMap?.regionsById?.[territory.id]?.tileIds))
        ? campaignMap.regionsById[territory.id].tileIds.filter((tid) => {
            const entry = tacticalTiles.railByTileId?.[tid];
            return tacticalTiles.ownerByTileId?.[tid] === activeFaction?.id
                && isRailEntryBuilt(entry)
                && !isRailEntryIntact(entry)
                && !isRailEntryUnderConstruction(entry);
        }).length
        : 0;

    const armTileBuild = (kind, zhLabel) => {
        if (!activeFaction?.isHuman) return;
        tacticalAudio.playClick();
        if (!buildBarOpen) dispatch(buildBarToggled());
        dispatch(armedBuildSiteKindSet(kind));
        dispatch(showSnackbar({
            message: pixelSandboxEnabled
                ? `已进入坐标建造模式：请点击己方领土上的干燥空地建造「${zhLabel}」（完工后立即显形并扩大领土）`
                : `已进入微地块选址模式：请在地图上点击想要建造「${zhLabel}」的己方微地块`,
            severity: 'info',
        }));
    };
    const adjacentFriendly = getAdjacentTerritories(territory.id)
        .map((territoryId) => territories[territoryId])
        .find((item) => item?.owner === activeFaction?.id);

    const createDraft = (type, params) => {
        if (!activeFaction?.isHuman) return;
        tacticalAudio.playOrder();
        dispatch(playerActionDraftSet({ type, params, source: 'territory_details', territoryId: territory.id }));
        const actionTypeKey = `actions.type.${type}`;
        const translatedType = t(actionTypeKey);
        dispatch(showSnackbar({
            message: t('actions.contextDraftReady', { type: translatedType !== actionTypeKey ? translatedType : type }),
            severity: 'info',
        }));
    };

    const runInstantAction = async (actionPayload, successMsg) => {
        if (!activeFaction?.isHuman) return;
        tacticalAudio.playOrder();
        const res = await dispatch(submitPlayerOperations({
            factionId: activeFaction.id,
            actions: [actionPayload],
            metadata: { reason: successMsg },
        }));
        const feedback = res?.payload?.playerOperationFeedback;
        if (submitPlayerOperations.rejected.match(res) || ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0)) {
            const reason = feedback?.rejectedReasons?.[0] || res?.error?.message;
            dispatch(showSnackbar({
                message: typeof res?.payload === 'string' ? res.payload : reason || t('formations.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            dispatch(showSnackbar({ message: successMsg, severity: 'success' }));
        }
    };

    const attackParams = adjacentFriendly ? { from_territory_id: adjacentFriendly.id, to_territory_id: territory.id } : null;
    const worldCtx = { territories, totalWarSandbox, campaignMap };
    const isTargetCoastal = isTerritoryCoastal(worldCtx, territory.id);
    const ownedTerritories = activeFaction?.id
        ? Object.values(territories || {}).filter((tItem) => tItem && tItem.owner === activeFaction.id)
        : [];
    const amphibiousSource = (!pixelSandboxEnabled && !isOwned && !attackParams && isTargetCoastal)
        ? ownedTerritories.find((srcT) => (
            isTerritoryCoastal(worldCtx, srcT.id)
            && territoryHasNavalBaseOrFleet(worldCtx, activeFaction.id, srcT.id)
            && isWithinAmphibiousRange(worldCtx, srcT.id, territory.id)
        ))
        : null;
    const airSortieSource = !isOwned
        ? ownedTerritories.find((srcT) => {
            const hasAirbaseOrWing = Number(srcT.facilities?.airbase ?? srcT.airbase_level ?? 0) > 0
                || summarizeTerritoryFormations(totalWarSandbox, srcT.id).some((f) => f.factionId === activeFaction.id && isAirFormation(f));
            return hasAirbaseOrWing && isWithinAirRange(worldCtx, srcT.id, territory.id);
        })
        : null;
    const navalOpSource = (!isOwned && isTargetCoastal)
        ? ownedTerritories.find((srcT) => (
            isTerritoryCoastal(worldCtx, srcT.id)
            && territoryHasNavalBaseOrFleet(worldCtx, activeFaction.id, srcT.id)
            && isWithinNavalRange(worldCtx, srcT.id, territory.id)
        ))
        : null;
    const relatedOperations = Object.values(operations || {})
        .filter((operation) => {
            const action = operation.action || {};
            return [action.territory_id, action.from_territory_id, action.to_territory_id, action.target_territory_id].includes(territory.id);
        })
        .slice(0, 4);

    return (
        <Paper
            data-testid="territory-details-drawer"
            className="sh-frame"
            elevation={0}
            sx={{
                position: 'absolute',
                left: 14,
                bottom: 'var(--game-drawer-bottom)',
                width: { xs: 'calc(100vw - 28px)', sm: 382 },
                maxHeight: '52vh',
                zIndex: 18,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'visible',
                borderRadius: '6px',
                border: '1px solid rgba(212, 169, 79, 0.38)',
                borderTop: `3px solid ${displayFaction?.color || '#64748b'}`,
                bgcolor: 'rgba(11, 22, 39, 0.96)',
                boxShadow: '0 18px 42px rgba(2, 6, 18, 0.62)',
                '@keyframes shInspectorEnter': {
                    from: { opacity: 0, transform: 'translateY(10px) scale(0.985)' },
                    to: { opacity: 1, transform: 'translateY(0) scale(1)' },
                },
                animation: 'shInspectorEnter 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
        >
            {/* 窗体外部右上角关闭按钮：牢牢挂在窗体边框上，绝不随内部滚动条消失或挤占正文 */}
            <IconButton
                data-testid="territory-drawer-close-btn"
                size="small"
                onClick={() => {
                    tacticalAudio.playClick();
                    dispatch(territorySelected(null));
                }}
                aria-label={t('common.close')}
                sx={{
                    position: 'absolute',
                    top: -12,
                    right: -12,
                    zIndex: 24,
                    width: 26,
                    height: 26,
                    bgcolor: 'rgba(15, 23, 42, 0.96)',
                    color: '#e2e8f0',
                    border: `1.5px solid ${faction?.color || 'rgba(56, 189, 248, 0.65)'}`,
                    boxShadow: '0 4px 14px rgba(0, 0, 0, 0.55)',
                    transition: 'transform 160ms ease, background-color 160ms ease, color 160ms ease',
                    '&:hover': {
                        bgcolor: 'rgba(239, 68, 68, 0.92)',
                        borderColor: '#fca5a5',
                        color: '#ffffff',
                        transform: 'scale(1.08)',
                    },
                }}
            >
                <CloseIcon sx={{ fontSize: 15 }} />
            </IconButton>

            {/* 固定在窗体顶部的标题栏（不随内容滚动） */}
            <Box
                sx={{
                    px: 1.5,
                    pt: 1.25,
                    pb: 0.9,
                    flexShrink: 0,
                    borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
                    borderTopLeftRadius: '10px',
                    borderTopRightRadius: '10px',
                    bgcolor: 'rgba(15, 23, 42, 0.45)',
                }}
            >
                <Typography variant="subtitle1" color="primary.light" fontWeight={800} noWrap sx={{ pr: 1.5, lineHeight: 1.25 }}>
                    {t('territory.drawerTitle', { name: territory.name || territory.id })}
                </Typography>
                <Typography variant="caption" color="text.secondary" className="sh-mono" sx={{ display: 'block', mt: 0.2 }}>
                    {displayFaction?.name ?? (pixelSandboxEnabled ? `${t('map.popover.neutral')}（无实控建筑）` : t('map.popover.neutral'))}
                    {territory.name && territory.name !== territory.id ? ` · ${territory.id}` : ''}
                </Typography>
            </Box>

            {/* 独立内部滚动体 */}
            <Box
                sx={{
                    px: 1.5,
                    pt: 1,
                    pb: 1.4,
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    '&::-webkit-scrollbar': { width: 5 },
                    '&::-webkit-scrollbar-thumb': {
                        bgcolor: 'rgba(148, 163, 184, 0.34)',
                        borderRadius: 3,
                    },
                }}
            >
                {!strategicCommand && <TacticalTileSummarySection
                    selectedTileId={selectedTileId}
                    campaignMap={campaignMap}
                    tacticalTiles={tacticalTiles}
                    territories={territories}
                    factions={factions}
                    activeFaction={activeFaction}
                    totalWarSandbox={totalWarSandbox}
                    pixelSandboxEnabled={pixelSandboxEnabled}
                />}
                {strategicCommand && activeFaction?.isHuman && (
                    <AutonomyGoalsMenu key={territory.id} factionId={activeFaction.id} initialTerritoryId={territory.id} />
                )}
                {!strategicCommand && pixelSandboxEnabled && activeFaction?.isHuman && territory.owner === activeFaction.id && (
                    <>
                        <CityFreightForm key={territory.id} activeFaction={activeFaction} territory={territory}
                            territories={territories} onDispatch={runInstantAction} />
                        <SettlementGoalControl key={`goal:${territory.id}`} territoryId={territory.id}
                            factionId={activeFaction.id} worldSites={worldSites} />
                    </>
                )}
                {activeFaction && !strategicCommand && (
                    <Stack direction="row" spacing={0.75} sx={{ mb: 1, flexWrap: 'wrap', gap: 0.65 }}>
                        {isOwned ? (
                            <>
                                {damagedRailCount > 0 && (
                                    <Button
                                        size="small"
                                        variant="contained"
                                        color="warning"
                                        data-testid="quick-repair-state-rails-btn"
                                        onClick={() => runInstantAction(
                                            { type: ACTION_TYPES.BUILD_RAILWAY, state_id: territory.id, repair_all_in_state: true },
                                            `已启动 ${territory.name || territory.id} 全部 ${damagedRailCount} 段损毁铁路抢修工程`,
                                        )}
                                    >
                                        抢修损毁铁路 ({damagedRailCount}段)
                                    </Button>
                                )}
                                <Button
                                    size="small"
                                    startIcon={<ConstructionIcon />}
                                    variant="outlined"
                                    onClick={() => (usePointBuildArm ? armTileBuild('civilian_factory', '民用工厂') : createDraft(ACTION_TYPES.BUILD_CIVILIAN_FACTORY, { territory_id: territory.id }))}
                                >
                                    {t('territory.quickBuild')}
                                </Button>
                                <Button
                                    size="small"
                                    startIcon={<FortIcon />}
                                    variant="outlined"
                                    onClick={() => (usePointBuildArm ? armTileBuild('fortification', '战壕工事') : createDraft(ACTION_TYPES.BUILD_FORTIFICATION, { territory_id: territory.id }))}
                                >
                                    {t('territory.quickFort')}
                                </Button>
                                <Button
                                    size="small"
                                    startIcon={<FlightTakeoffIcon />}
                                    variant="outlined"
                                    onClick={() => (usePointBuildArm ? armTileBuild('airbase', '空军基地') : createDraft(ACTION_TYPES.BUILD_AIRBASE, { territory_id: territory.id }))}
                                >
                                    {t('territory.quickAirbase')}
                                </Button>
                                {isTargetCoastal && (
                                    <Button
                                        size="small"
                                        startIcon={<DirectionsBoatIcon />}
                                        variant="outlined"
                                        onClick={() => (usePointBuildArm ? armTileBuild('naval_base', '海军军港') : createDraft(ACTION_TYPES.BUILD_NAVAL_BASE, { territory_id: territory.id }))}
                                    >
                                        {t('territory.quickNavalBase')}
                                    </Button>
                                )}
                                {!pixelSandboxEnabled && (
                                    <Button size="small" startIcon={<MilitaryTechIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.RECRUIT, { territory_id: territory.id, policy: 'STANDARD' })}>
                                        {t('territory.quickRecruit')}
                                    </Button>
                                )}
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="error"
                                    data-testid="quick-scorched-earth-btn"
                                    onClick={() => runInstantAction(
                                        { type: ACTION_TYPES.SCORCHED_EARTH, territory_id: territory.id },
                                        `${territory.name || territory.id} 焦土撤退已启动（敌军推进 -30%）`,
                                    )}
                                >
                                    焦土撤退
                                </Button>
                            </>
                        ) : (
                            <>
                                {!pixelSandboxEnabled && (
                                    <Button size="small" startIcon={<MilitaryTechIcon />} variant="outlined" disabled={!attackParams} onClick={() => createDraft(ACTION_TYPES.ATTACK, attackParams)}>
                                        {t('territory.quickAttack')}
                                    </Button>
                                )}
                                {amphibiousSource && (
                                    <Button
                                        size="small"
                                        startIcon={<DirectionsBoatIcon />}
                                        variant="outlined"
                                        color="warning"
                                        onClick={() => createDraft(ACTION_TYPES.AMPHIBIOUS_ASSAULT, { from_territory_id: amphibiousSource.id, to_territory_id: territory.id })}
                                    >
                                        {t('territory.quickAmphibious')}
                                    </Button>
                                )}
                                {airSortieSource && (
                                    <Button
                                        size="small"
                                        startIcon={<FlightTakeoffIcon />}
                                        variant="outlined"
                                        color="info"
                                        onClick={() => createDraft(ACTION_TYPES.AIR_SORTIE, { from_territory_id: airSortieSource.id, to_territory_id: territory.id, air_mission: 'air_superiority' })}
                                    >
                                        {t('territory.quickAirSortie')}
                                    </Button>
                                )}
                                {!pixelSandboxEnabled && airSortieSource && (
                                    <Button
                                        size="small"
                                        startIcon={<FlightTakeoffIcon />}
                                        variant="outlined"
                                        color="warning"
                                        data-testid="quick-airborne-drop-btn"
                                        onClick={() => createDraft(ACTION_TYPES.AIRBORNE_DROP, { from_territory_id: airSortieSource.id, to_territory_id: territory.id })}
                                    >
                                        空降破袭
                                    </Button>
                                )}
                                {navalOpSource && (
                                    <Button
                                        size="small"
                                        startIcon={<DirectionsBoatIcon />}
                                        variant="outlined"
                                        color="info"
                                        onClick={() => createDraft(ACTION_TYPES.NAVAL_OPERATION, { from_territory_id: navalOpSource.id, to_territory_id: territory.id, naval_mission: 'shore_bombardment' })}
                                    >
                                        {t('territory.quickNavalOp')}
                                    </Button>
                                )}
                                <Button size="small" startIcon={<RadarIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.SCOUT, { territory_id: territory.id })}>
                                    {t('territory.quickScout')}
                                </Button>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="secondary"
                                    data-testid="quick-cognitive-decoy-btn"
                                    onClick={() => runInstantAction(
                                        {
                                            type: ACTION_TYPES.COGNITIVE_DECOY,
                                            target_territory_id: territory.id,
                                            target_faction_id: territory.owner || undefined,
                                            fake_defenders: 3,
                                        },
                                        `已向敌方 AI 视野注入 ${territory.name || territory.id} 幽灵重装师假情报！`,
                                    )}
                                >
                                    幽灵假情报
                                </Button>
                                <Button size="small" startIcon={<PolicyIcon />} variant="outlined" onClick={() => createDraft(ACTION_TYPES.ESPIONAGE, { subtype: ESPIONAGE_SUBTYPES.SABOTAGE, target_territory_id: territory.id })}>
                                    {t('territory.quickSpy')}
                                </Button>
                            </>
                        )}
                    </Stack>
                )}

                <TerritoryFormationsPanel
                    strategicCommand={strategicCommand}
                    territory={territory}
                    territories={territories}
                    factions={factions}
                    activeFaction={activeFaction}
                    totalWarSandbox={totalWarSandbox}
                />

                <TerritoryDetailsContent
                    territory={territory}
                    territories={territories}
                    campaignMap={campaignMap}
                    tacticalTiles={tacticalTiles}
                    faction={displayFaction}
                    factions={factions}
                    mapMode={mapMode}
                    entitySummary={entitySummary}
                    settlementSummary={settlementSummary}
                    totalWarSandbox={totalWarSandbox}
                    worldSites={worldSites}
                    pixelSandboxEnabled={pixelSandboxEnabled}
                />

                {relatedOperations.length > 0 && (
                    <Box sx={{ mt: 1 }}>
                        <Typography variant="caption" color="primary.light" fontWeight={700}>
                            {t('territory.relatedOps')}
                        </Typography>
                        <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
                            {relatedOperations.map((op) => {
                                const typeKey = `actions.type.${op.type}`;
                                const statusKey = `operations.status.${op.status}`;
                                const typeLabel = t(typeKey) !== typeKey ? t(typeKey) : op.type;
                                const statusLabel = t(statusKey) !== statusKey ? t(statusKey) : op.status;
                                return <Chip key={op.id} size="small" label={`${typeLabel} · ${statusLabel}`} />;
                            })}
                        </Stack>
                    </Box>
                )}
            </Box>
        </Paper>
    );
}

export default React.memo(TerritoryInspectorCard);
