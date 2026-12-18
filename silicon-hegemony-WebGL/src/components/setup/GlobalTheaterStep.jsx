import React, { useMemo, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    FormControl,
    Grid,
    IconButton,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import PublicIcon from '@mui/icons-material/Public';
import CasinoIcon from '@mui/icons-material/Casino';
import MapIcon from '@mui/icons-material/Map';
import FlagIcon from '@mui/icons-material/Flag';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import { DEFAULT_CAMPAIGN_REGION_COUNT } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { METRES_PER_WORLD_UNIT, SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '@silicon-hegemony/core/game/physicalScale.js';
import { localizeCountryName } from '@silicon-hegemony/core/game/campaignMap/earthLocaleNames.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import {
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    START_MAP_SCOPE,
    normalizeStartLocationConfig,
} from '@silicon-hegemony/core/game/utils.js';
import { ERA_CATALOG, getEraDefinition } from '@silicon-hegemony/core/game/eraCatalog.js';
import CampaignMapPreview from './CampaignMapPreview.jsx';

const PRESET_FACTION_COUNTS = [2, 4, 6, 8];
const ARCHETYPE_OPTIONS = [
    { id: 'continental', zh: '大陆决战', en: 'Continental' },
    { id: 'corridor', zh: '河山走廊', en: 'Corridor' },
    { id: 'peninsula', zh: '半岛拉锯', en: 'Peninsula' },
    { id: 'archipelago', zh: '群岛海峡', en: 'Archipelago' },
];
const REGION_SCALES = [
    { count: 48, zh: '48 战区 (紧凑)', en: '48 Zones' },
    { count: 76, zh: '76 战区 (标准)', en: '76 Zones' },
    { count: DEFAULT_CAMPAIGN_REGION_COUNT, zh: '108 战区（默认）', en: '108 Zones (Default)' },
];
const SELECT_MENU_PROPS = { PaperProps: { sx: { maxHeight: 340 } } };

function pickDefaultTheaterCountry(countries = []) {
    if (!Array.isArray(countries) || countries.length === 0) return 'China';
    const preferred = ['China', 'United States of America', 'Russia', 'Germany', 'France', 'Japan', 'India'];
    for (const name of preferred) {
        if (countries.some((c) => c.countryName === name)) return name;
    }
    const sortedBySize = [...countries].sort((a, b) => (b.territoryCount || 0) - (a.territoryCount || 0));
    return sortedBySize[0]?.countryName || countries[0].countryName;
}

export default function GlobalTheaterStep({
    factionCount,
    onFactionCountChange,
    onClearCache,
    loadStatus,
    isMapCatalogReady,
    mapDataError,
    startLocationConfig,
    onStartLocationChange,
    startLocationOptions,
    territoryCatalog = null,
}) {
    const { t, language } = useI18n();
    const normalized = normalizeStartLocationConfig(startLocationConfig);
    const activeMapBoardMode = normalized.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN
        ? 'PROCEDURAL'
        : (normalized.mapScope === START_MAP_SCOPE.COUNTRY ? 'COUNTRY' : 'WORLD');

    const isSpecificStart = normalized.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC;
    const isCountryStart = normalized.startScope === START_LOCATION_SCOPE.COUNTRY;
    const [countryQuery, setCountryQuery] = useState('');

    const formatCountryOptionLabel = (option) => {
        if (language === 'en') return option.label || option.countryName;
        const zh = localizeCountryName(option.countryName);
        return zh && zh !== option.countryName ? `${zh} (${option.countryName})` : (option.label || option.countryName);
    };

    const multiProvinceCountries = useMemo(() => {
        const all = [...(startLocationOptions.countries || [])];
        const multi = all.filter((c) => (c.territoryCount || 0) >= 2);
        const base = multi.length > 0 ? multi : all;
        const q = countryQuery.trim().toLowerCase();
        const filtered = q
            ? base.filter((c) => (
                String(c.countryName || '').toLowerCase().includes(q)
                || String(c.label || '').toLowerCase().includes(q)
                || String(localizeCountryName(c.countryName) || '').toLowerCase().includes(q)
            ))
            : base;
        return filtered.sort((a, b) => (b.territoryCount || 0) - (a.territoryCount || 0) || a.label.localeCompare(b.label));
    }, [countryQuery, startLocationOptions.countries]);

    const countryOptionSet = new Set(startLocationOptions.countries.map((option) => option.countryName));
    const selectedCountryValue = countryOptionSet.has(normalized.countryName)
        ? normalized.countryName
        : (startLocationOptions.countries[0]?.countryName || '');
    const selectableCountrySet = new Set(multiProvinceCountries.map((option) => option.countryName));
    const selectedMapCountryValue = selectableCountrySet.has(normalized.mapCountryName)
        ? normalized.mapCountryName
        : pickDefaultTheaterCountry(multiProvinceCountries.length > 0 ? multiProvinceCountries : startLocationOptions.countries);

    const filteredTerritories = useMemo(() => {
        if (activeMapBoardMode === 'COUNTRY' && selectedMapCountryValue) {
            const scoped = startLocationOptions.territories.filter((o) => o.countryName === selectedMapCountryValue);
            if (scoped.length > 0) return scoped;
        }
        return startLocationOptions.territories;
    }, [activeMapBoardMode, selectedMapCountryValue, startLocationOptions.territories]);

    const filteredTerritorySet = new Set(filteredTerritories.map((o) => o.territoryId));
    const selectedTerritoryValue = filteredTerritorySet.has(normalized.territoryId)
        ? normalized.territoryId
        : (filteredTerritories[0]?.territoryId || '');

    return (
        <Stack spacing={2.25}>
            <Box className="game-command-module">
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
                    <Box sx={{ flex: 1 }}>
                        <Typography variant="subtitle1" sx={{ mb: 1 }}>{t('setup.factionCount')}</Typography>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                            <TextField
                                label={t('setup.factionCount')}
                                type="number"
                                size="small"
                                value={factionCount}
                                onChange={(e) => {
                                    const count = parseInt(e.target.value, 10);
                                    if (!Number.isNaN(count) && count >= 2 && count <= 8) {
                                        onFactionCountChange(count);
                                    }
                                }}
                                inputProps={{ min: 2, max: 8 }}
                                sx={{ width: 120 }}
                            />
                            {PRESET_FACTION_COUNTS.map((preset) => (
                                <Chip
                                    key={preset}
                                    label={`${preset}`}
                                    size="small"
                                    color={factionCount === preset ? 'primary' : 'default'}
                                    variant={factionCount === preset ? 'filled' : 'outlined'}
                                    onClick={() => {
                                        tacticalAudio.playClick();
                                        onFactionCountChange(preset);
                                    }}
                                    sx={{ cursor: 'pointer', minWidth: 38 }}
                                />
                            ))}
                        </Stack>
                    </Box>

                    <Box>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75, fontWeight: 700 }}>
                            {t('setup.presetsLabel')}
                        </Typography>
                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                            {[
                                {
                                    id: 'skirmish',
                                    labelKey: 'setup.preset.skirmish',
                                    active: activeMapBoardMode === 'PROCEDURAL' && normalized.archetype === 'continental',
                                    patch: {
                                        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                                        useStrategicBoard: true,
                                        archetype: 'continental',
                                        regionCount: DEFAULT_CAMPAIGN_REGION_COUNT,
                                        mapSeed: normalized.mapSeed || generateRandomSeedCode(),
                                    },
                                },
                                {
                                    id: 'corridor',
                                    labelKey: 'setup.preset.corridor',
                                    active: activeMapBoardMode === 'PROCEDURAL' && normalized.archetype === 'corridor',
                                    patch: {
                                        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                                        useStrategicBoard: true,
                                        archetype: 'corridor',
                                        regionCount: 64,
                                        mapSeed: normalized.mapSeed || generateRandomSeedCode(),
                                    },
                                },
                                {
                                    id: 'archipelago',
                                    labelKey: 'setup.preset.archipelago',
                                    active: activeMapBoardMode === 'PROCEDURAL' && normalized.archetype === 'archipelago',
                                    patch: {
                                        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                                        useStrategicBoard: true,
                                        archetype: 'archipelago',
                                        regionCount: 84,
                                        mapSeed: normalized.mapSeed || generateRandomSeedCode(),
                                    },
                                },
                                {
                                    id: 'world',
                                    labelKey: 'setup.preset.world',
                                    active: activeMapBoardMode === 'WORLD',
                                    patch: {
                                        startMode: START_LOCATION_MODE.WORLD_EARTH,
                                        useStrategicBoard: true,
                                        mapScope: START_MAP_SCOPE.WORLD,
                                    },
                                },
                            ].map((preset) => (
                                <Chip
                                    key={preset.id}
                                    clickable
                                    size="small"
                                    data-testid={`setup-preset-${preset.id}`}
                                    label={t(preset.labelKey)}
                                    color={preset.active ? 'secondary' : 'default'}
                                    variant={preset.active ? 'filled' : 'outlined'}
                                    onClick={() => {
                                        tacticalAudio.playClick();
                                        onStartLocationChange(preset.patch);
                                    }}
                                />
                            ))}
                        </Stack>
                    </Box>

                    <Stack direction="row" spacing={0.85} alignItems="center" flexWrap="wrap" sx={{ gap: 0.75 }}>
                        <Chip
                            clickable
                            data-testid="setup-mode-procedural"
                            icon={<MapIcon />}
                            label={language === 'en' ? 'Procedural Theater' : '随机战役素板'}
                            color={activeMapBoardMode === 'PROCEDURAL' ? 'primary' : 'default'}
                            variant={activeMapBoardMode === 'PROCEDURAL' ? 'filled' : 'outlined'}
                            onClick={() => onStartLocationChange({
                                startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                                useStrategicBoard: true,
                                mapSeed: normalized.mapSeed || generateRandomSeedCode(),
                            })}
                        />
                        <Chip
                            clickable
                            data-testid="setup-mode-world"
                            icon={<PublicIcon />}
                            label={language === 'en' ? 'World Staff Map' : '世界地图素板'}
                            color={activeMapBoardMode === 'WORLD' ? 'secondary' : 'default'}
                            variant={activeMapBoardMode === 'WORLD' ? 'filled' : 'outlined'}
                            onClick={() => onStartLocationChange({
                                startMode: START_LOCATION_MODE.WORLD_EARTH,
                                useStrategicBoard: true,
                                mapScope: START_MAP_SCOPE.WORLD,
                                startScope: START_LOCATION_SCOPE.COUNTRY,
                            })}
                        />
                        <Chip
                            clickable
                            data-testid="setup-mode-country"
                            icon={<FlagIcon />}
                            label={language === 'en' ? 'Single Country' : '单国战区素板'}
                            color={activeMapBoardMode === 'COUNTRY' ? 'warning' : 'default'}
                            variant={activeMapBoardMode === 'COUNTRY' ? 'filled' : 'outlined'}
                            onClick={() => {
                                const defaultCountry = selectedMapCountryValue || pickDefaultTheaterCountry(startLocationOptions.countries);
                                onStartLocationChange({
                                    startMode: START_LOCATION_MODE.WORLD_EARTH,
                                    useStrategicBoard: true,
                                    mapScope: START_MAP_SCOPE.COUNTRY,
                                    startScope: START_LOCATION_SCOPE.TERRITORY,
                                    mapCountryName: defaultCountry,
                                });
                            }}
                        />
                        {loadStatus && (
                            <Typography variant="caption" color="success.light">{t(loadStatus)}</Typography>
                        )}
                        <Tooltip title={t('setup.clearCache')}>
                            <IconButton onClick={onClearCache} color="warning" size="small">
                                <DeleteForeverIcon />
                            </IconButton>
                        </Tooltip>
                    </Stack>
                </Stack>

                {/* 起始时代选择（各势力独立自然演进：原始部落 → 古典铁器 → 蒸汽工业 → 现代机械化 → 硅基霸权） */}
                <Box sx={{ mt: 1.75, pt: 1.5, borderTop: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between">
                        <Box>
                            <Typography variant="caption" sx={{ color: '#f0d38a', fontWeight: 800, display: 'block', mb: 0.6 }}>
                                {language === 'en'
                                    ? 'STARTING ERA (AUTONOMOUS PER-FACTION EVOLUTION)'
                                    : '起始时代（各势力独立 · 全自动自然演进）'}
                            </Typography>
                            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                {ERA_CATALOG.map((era) => {
                                    const active = (normalized.startingEra || 'primitive') === era.id;
                                    const suffix = era.index === 0
                                        ? (language === 'en' ? ' · Evolution' : ' · 文明演进')
                                        : (era.index === 3 ? (language === 'en' ? ' · Skirmish' : ' · 现代快战') : '');
                                    return (
                                        <Chip
                                            key={era.id}
                                            clickable
                                            size="small"
                                            data-testid={`setup-era-${era.id}`}
                                            aria-pressed={active}
                                            label={`E${era.index} ${language === 'en' ? era.en : era.zh}${suffix}`}
                                            variant={active ? 'filled' : 'outlined'}
                                            onClick={() => {
                                                tacticalAudio.playClick();
                                                onStartLocationChange({ startingEra: era.id });
                                            }}
                                            sx={{
                                                fontWeight: 700,
                                                borderColor: active ? era.color : 'rgba(148, 163, 184, 0.34)',
                                                bgcolor: active ? `${era.color}33` : 'transparent',
                                                color: active ? '#f8fafc' : '#cbd5e1',
                                            }}
                                        />
                                    );
                                })}
                            </Stack>
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 420, lineHeight: 1.4 }}>
                            {language === 'en'
                                ? getEraDefinition(normalized.startingEra).descEn
                                : getEraDefinition(normalized.startingEra).descZh}
                        </Typography>
                    </Stack>
                </Box>
            </Box>

            {activeMapBoardMode !== 'PROCEDURAL' && !isMapCatalogReady && (
                <Alert severity={mapDataError ? 'error' : 'info'}>
                    {mapDataError ? t('setup.mapDataError') : t('setup.mapDataLoading')}
                </Alert>
            )}

            <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 6 }}>
                    <Box className="game-command-module" sx={{ height: '100%' }}>
                        {activeMapBoardMode === 'PROCEDURAL' && (
                            <Stack spacing={2}>
                                <Box>
                                    <Typography variant="subtitle1" sx={{ mb: 1 }}>
                                        {language === 'en' ? 'Random Map Seed' : '随机战役种子'}
                                    </Typography>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <TextField
                                            fullWidth
                                            size="small"
                                            data-testid="setup-map-seed-input"
                                            value={normalized.mapSeed || ''}
                                            onChange={(e) => onStartLocationChange('mapSeed', e.target.value)}
                                            placeholder="OP-1948-ALPHA"
                                        />
                                        <Button
                                            variant="outlined"
                                            size="small"
                                            startIcon={<CasinoIcon />}
                                            data-testid="setup-reroll-seed-btn"
                                            onClick={() => onStartLocationChange('mapSeed', generateRandomSeedCode())}
                                            sx={{ flexShrink: 0, height: 40 }}
                                        >
                                            {language === 'en' ? 'Reroll' : '随机'}
                                        </Button>
                                    </Stack>
                                </Box>

                                <Box>
                                    <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
                                        {language === 'en' ? 'Theater Geography' : '地貌构型'}
                                    </Typography>
                                    <Stack direction="row" spacing={0.85} flexWrap="wrap" sx={{ gap: 0.75 }}>
                                        {ARCHETYPE_OPTIONS.map((item) => (
                                            <Chip
                                                key={item.id}
                                                clickable
                                                size="small"
                                                label={language === 'en' ? item.en : item.zh}
                                                color={normalized.archetype === item.id ? 'primary' : 'default'}
                                                variant={normalized.archetype === item.id ? 'filled' : 'outlined'}
                                                onClick={() => onStartLocationChange('archetype', item.id)}
                                            />
                                        ))}
                                    </Stack>
                                </Box>

                                <Box>
                                    <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
                                        {language === 'en' ? 'Sector Scale' : '战区规模'}
                                    </Typography>
                                    <Stack direction="row" spacing={0.85} flexWrap="wrap" sx={{ gap: 0.75 }}>
                                        {REGION_SCALES.map((scale) => (
                                            <Chip
                                                key={scale.count}
                                                clickable
                                                size="small"
                                                data-testid={`setup-region-count-${scale.count}`}
                                                aria-pressed={normalized.regionCount === scale.count}
                                                label={language === 'en' ? scale.en : scale.zh}
                                                color={normalized.regionCount === scale.count ? 'secondary' : 'default'}
                                                variant={normalized.regionCount === scale.count ? 'filled' : 'outlined'}
                                                onClick={() => onStartLocationChange('regionCount', scale.count)}
                                            />
                                        ))}
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" data-testid="setup-sandtable-dimensions" sx={{ display: 'block', mt: 0.7 }}>
                                        {language === 'en' ? 'Sandtable extent' : '沙盘实际范围'}{' '}
                                        {(SANDTABLE_WORLD_W * METRES_PER_WORLD_UNIT / 1000).toFixed(3)} × {(SANDTABLE_WORLD_H * METRES_PER_WORLD_UNIT / 1000).toFixed(3)}
                                        {language === 'en' ? ' km' : ' 公里'}
                                    </Typography>
                                </Box>

                                <Box>
                                    <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
                                        {language === 'en' ? 'Province Opening Mode' : '行省拓荒模式'}
                                    </Typography>
                                    <Stack direction="row" spacing={0.85} flexWrap="wrap" sx={{ gap: 0.75 }}>
                                        <Chip
                                            clickable
                                            size="small"
                                            data-testid="setup-frontier-mode-on"
                                            label={language === 'en' ? 'Frontier Founding (1 Core + Pioneers)' : '拓荒建省（每方1核心行省 · 工兵建省）'}
                                            color={normalized.frontierFounding ? 'primary' : 'default'}
                                            variant={normalized.frontierFounding ? 'filled' : 'outlined'}
                                            onClick={() => onStartLocationChange('frontierFounding', true)}
                                        />
                                        <Chip
                                            clickable
                                            size="small"
                                            data-testid="setup-frontier-mode-off"
                                            label={language === 'en' ? 'Classic City-States' : '经典多省城邦开局'}
                                            color={!normalized.frontierFounding ? 'secondary' : 'default'}
                                            variant={!normalized.frontierFounding ? 'filled' : 'outlined'}
                                            onClick={() => onStartLocationChange('frontierFounding', false)}
                                        />
                                    </Stack>
                                </Box>

                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                                    {normalized.frontierFounding
                                        ? (language === 'en'
                                            ? 'Each faction starts with 1 core province on natural terrain; dispatch Engineer Pioneers to found new provinces and auto-claim nearby micro-tiles.'
                                            : '仅生成自然地貌画卷，每方开局仅拥有 1 座核心首都行省；通过派遣工兵开拓队建立新行省并自动纳管周边微地块。')
                                        : (language === 'en'
                                            ? 'Generates clean staff-map regions, rivers, rail corridors, and corps formations with Movement AP.'
                                            : '每局按种子全新生成素板战区、江河防线与铁路干线；部队升级为师/军团级旗帜编制与编制行动点。')}
                                </Typography>
                            </Stack>
                        )}

                        {activeMapBoardMode === 'WORLD' && (
                            <Stack spacing={1.75}>
                                <Typography variant="subtitle1">
                                    {language === 'en' ? 'Global Staff Theater Options' : '世界地图素板开局设定'}
                                </Typography>
                                <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                    <InputLabel>{t('setup.startScope')}</InputLabel>
                                    <Select
                                        data-testid="setup-start-scope-select"
                                        value={normalized.startScope}
                                        label={t('setup.startScope')}
                                        onChange={(e) => onStartLocationChange('startScope', e.target.value)}
                                    >
                                        <MenuItem value={START_LOCATION_SCOPE.COUNTRY}>{t('setup.country')}</MenuItem>
                                        <MenuItem value={START_LOCATION_SCOPE.TERRITORY}>{t('setup.territory')}</MenuItem>
                                    </Select>
                                </FormControl>
                                <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                    <InputLabel>{t('setup.selectionMode')}</InputLabel>
                                    <Select
                                        data-testid="setup-selection-mode-select"
                                        value={normalized.selectionMode}
                                        label={t('setup.selectionMode')}
                                        onChange={(e) => onStartLocationChange('selectionMode', e.target.value)}
                                    >
                                        <MenuItem value={START_LOCATION_SELECTION_MODE.RANDOM}>{t('setup.random')}</MenuItem>
                                        <MenuItem value={START_LOCATION_SELECTION_MODE.SPECIFIC}>{t('setup.specific')}</MenuItem>
                                    </Select>
                                </FormControl>
                                {isSpecificStart && isCountryStart && (
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.specificCountry')}</InputLabel>
                                        <Select
                                            data-testid="setup-specific-country-select"
                                            value={selectedCountryValue}
                                            label={t('setup.specificCountry')}
                                            MenuProps={SELECT_MENU_PROPS}
                                            onChange={(e) => onStartLocationChange('countryName', e.target.value)}
                                        >
                                            {startLocationOptions.countries.map((option) => (
                                                <MenuItem key={option.countryName} value={option.countryName}>
                                                    {formatCountryOptionLabel(option)} ({option.territoryCount})
                                                </MenuItem>
                                            ))}
                                        </Select>
                                    </FormControl>
                                )}
                                {isSpecificStart && !isCountryStart && (
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.specificTerritory')}</InputLabel>
                                        <Select
                                            data-testid="setup-specific-territory-select"
                                            value={selectedTerritoryValue}
                                            label={t('setup.specificTerritory')}
                                            MenuProps={SELECT_MENU_PROPS}
                                            onChange={(e) => onStartLocationChange('territoryId', e.target.value)}
                                        >
                                            {filteredTerritories.map((option) => (
                                                <MenuItem key={option.territoryId} value={option.territoryId}>
                                                    {option.label}
                                                </MenuItem>
                                            ))}
                                        </Select>
                                    </FormControl>
                                )}
                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                                    {language === 'en'
                                        ? 'Renders real-world nations & provinces as a crisp dual-theme staff map with corps banners and tactical arrows.'
                                        : '将全球真实国家/省州加载为干净的素板战略地图，保留双风格切换、师团旗帜编制与进攻/机动态势箭头。'}
                                </Typography>
                            </Stack>
                        )}

                        {activeMapBoardMode === 'COUNTRY' && (
                            <Stack spacing={1.75}>
                                <Typography variant="subtitle1">
                                    {language === 'en' ? 'Single-Country Operational Theater' : '单个国家战区素板设定'}
                                </Typography>
                                <TextField
                                    fullWidth
                                    size="small"
                                    disabled={!isMapCatalogReady}
                                    value={countryQuery}
                                    onChange={(e) => setCountryQuery(e.target.value)}
                                    placeholder={language === 'en' ? 'Filter country (e.g. China, Germany, Japan)...' : '快捷筛选国家（如：中国、美国、日本、德国）...'}
                                />
                                <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                    <InputLabel>{t('setup.countryMapTarget')}</InputLabel>
                                    <Select
                                        data-testid="setup-map-country-select"
                                        value={selectedMapCountryValue}
                                        label={t('setup.countryMapTarget')}
                                        MenuProps={SELECT_MENU_PROPS}
                                        onChange={(e) => onStartLocationChange({
                                            startMode: START_LOCATION_MODE.WORLD_EARTH,
                                            useStrategicBoard: true,
                                            mapScope: START_MAP_SCOPE.COUNTRY,
                                            startScope: START_LOCATION_SCOPE.TERRITORY,
                                            mapCountryName: e.target.value,
                                            territoryId: '',
                                        })}
                                    >
                                        {multiProvinceCountries.map((option) => (
                                            <MenuItem key={option.countryName} value={option.countryName}>
                                                {formatCountryOptionLabel(option)} ({option.territoryCount})
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                                <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                    <InputLabel>{t('setup.selectionMode')}</InputLabel>
                                    <Select
                                        data-testid="setup-selection-mode-select"
                                        value={normalized.selectionMode}
                                        label={t('setup.selectionMode')}
                                        onChange={(e) => onStartLocationChange('selectionMode', e.target.value)}
                                    >
                                        <MenuItem value={START_LOCATION_SELECTION_MODE.RANDOM}>{t('setup.random')}</MenuItem>
                                        <MenuItem value={START_LOCATION_SELECTION_MODE.SPECIFIC}>{t('setup.specific')}</MenuItem>
                                    </Select>
                                </FormControl>
                                {isSpecificStart && (
                                    <FormControl fullWidth size="small" disabled={!isMapCatalogReady}>
                                        <InputLabel>{t('setup.specificTerritory')}</InputLabel>
                                        <Select
                                            data-testid="setup-specific-territory-select"
                                            value={selectedTerritoryValue}
                                            label={t('setup.specificTerritory')}
                                            MenuProps={SELECT_MENU_PROPS}
                                            onChange={(e) => onStartLocationChange('territoryId', e.target.value)}
                                        >
                                            {filteredTerritories.map((option) => (
                                                <MenuItem key={option.territoryId} value={option.territoryId}>
                                                    {option.regionName || option.label}
                                                </MenuItem>
                                            ))}
                                        </Select>
                                    </FormControl>
                                )}
                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                                    {language === 'en'
                                        ? 'Focuses the campaign entirely inside the selected nation’s provinces with full internal rail networks and corps arrows.'
                                        : '全屏聚焦选定国家的真实省/州版图与干线网络，各大势力在国境诸省内展开逐鹿决战。'}
                                </Typography>
                            </Stack>
                        )}
                    </Box>
                </Grid>

                <Grid size={{ xs: 12, md: 6 }}>
                    <CampaignMapPreview
                        mode={activeMapBoardMode}
                        seed={normalized.mapSeed}
                        regionCount={normalized.regionCount}
                        archetype={normalized.archetype}
                        mapScope={normalized.mapScope}
                        mapCountryName={selectedMapCountryValue}
                        territoryCatalog={territoryCatalog}
                        mapDataError={mapDataError}
                    />
                </Grid>
            </Grid>
        </Stack>
    );
}
