import {
    Alert,
    Box,
    Button,
    Chip,
    FormControl,
    FormControlLabel,
    Grid,
    InputLabel,
    MenuItem,
    Paper,
    Select,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import MapIcon from '@mui/icons-material/Map';
import { START_LOCATION_MODE, START_LOCATION_SCOPE, START_LOCATION_SELECTION_MODE, START_MAP_SCOPE } from '@silicon-hegemony/core/game/utils.js';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import { DEFAULT_CAMPAIGN_REGION_COUNT } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import PublicIcon from '@mui/icons-material/Public';
import FlagIcon from '@mui/icons-material/Flag';
import CasinoIcon from '@mui/icons-material/Casino';
import CampaignMapPreview from '../../setup/CampaignMapPreview.jsx';
import { AI_CONTROL_SWITCH_KEYS, AI_CONTROL_SWITCH_LABEL_KEYS } from '@silicon-hegemony/core/game/aiControlSwitches.js';
import { pickDefaultTheaterCountry } from './lobbyMapDefaults.js';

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

const SELECT_MENU_PROPS = { PaperProps: { sx: { maxHeight: 320 } } };

export function LobbyMapSettings({ language, isHost, t, factionCount, runAction, gameClient, activeMapBoardMode, pushMapPatch, normalizedMap, selectedMapCountryValue, startLocationOptions, isProceduralMode, isMapCatalogReady, mapDataError, seedDraft, setSeedDraft, commitSeedDraft, isSpecificStart, isCountryStart, selectedCountryValue, formatCountryOptionLabel, selectedTerritoryValue, filteredTerritories, multiProvinceCountries, territoryCatalog, aiControls }) {
    return (
        <Paper
            variant="outlined"
            sx={{
                p: 2,
                bgcolor: 'rgba(8, 13, 22, 0.76)',
                borderColor: 'rgba(148, 163, 184, 0.22)',
            }}
            data-testid="lobby-map-settings-panel"
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                <Typography variant="subtitle2" className="sh-display" fontWeight={800} sx={{ color: 'secondary.light' }}>
                    {language === 'en' ? 'Theater Map & Match Configuration' : '战区地图与对局设置（实时同步全房）'}
                </Typography>
                {!isHost && (
                    <Chip
                        size="small"
                        variant="outlined"
                        label={language === 'en' ? 'Host controls map' : '由房主配置 · 队员实时预览'}
                        sx={{ height: 20, fontSize: '0.66rem' }}
                    />
                )}
            </Stack>

            {/* Faction Count + Board Mode Selector */}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                    <FormControl size="small" disabled={!isHost} sx={{ minWidth: 96 }}>
                        <InputLabel>{t('online.factionCount')}</InputLabel>
                        <Select
                            label={t('online.factionCount')}
                            value={factionCount}
                            onChange={(e) => runAction(() => gameClient.updateRoomSettings({ factionCount: Number(e.target.value) }))}
                        >
                            {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                                <MenuItem key={n} value={n}>{n}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    {PRESET_FACTION_COUNTS.map((preset) => (
                        <Chip
                            key={preset}
                            size="small"
                            clickable={isHost}
                            disabled={!isHost}
                            label={`${preset}`}
                            color={factionCount === preset ? 'primary' : 'default'}
                            variant={factionCount === preset ? 'filled' : 'outlined'}
                            onClick={() => isHost && runAction(() => gameClient.updateRoomSettings({ factionCount: preset }))}
                        />
                    ))}
                </Stack>

                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    <Chip
                        clickable={isHost}
                        disabled={!isHost}
                        data-testid="lobby-mode-procedural"
                        icon={<MapIcon />}
                        label={language === 'en' ? 'Procedural Theater' : '随机战役素板'}
                        color={activeMapBoardMode === 'PROCEDURAL' ? 'primary' : 'default'}
                        variant={activeMapBoardMode === 'PROCEDURAL' ? 'filled' : 'outlined'}
                        onClick={() => pushMapPatch({
                            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                            useStrategicBoard: true,
                            mapSeed: normalizedMap.mapSeed || generateRandomSeedCode(),
                        })}
                    />
                    <Chip
                        clickable={isHost}
                        disabled={!isHost}
                        data-testid="lobby-mode-world"
                        icon={<PublicIcon />}
                        label={language === 'en' ? 'World Staff Map' : '世界地图素板'}
                        color={activeMapBoardMode === 'WORLD' ? 'secondary' : 'default'}
                        variant={activeMapBoardMode === 'WORLD' ? 'filled' : 'outlined'}
                        onClick={() => pushMapPatch({
                            startMode: START_LOCATION_MODE.WORLD_EARTH,
                            useStrategicBoard: true,
                            mapScope: START_MAP_SCOPE.WORLD,
                            startScope: START_LOCATION_SCOPE.COUNTRY,
                        })}
                    />
                    <Chip
                        clickable={isHost}
                        disabled={!isHost}
                        data-testid="lobby-mode-country"
                        icon={<FlagIcon />}
                        label={language === 'en' ? 'Single Country' : '单国战区素板'}
                        color={activeMapBoardMode === 'COUNTRY' ? 'warning' : 'default'}
                        variant={activeMapBoardMode === 'COUNTRY' ? 'filled' : 'outlined'}
                        onClick={() => pushMapPatch({
                            startMode: START_LOCATION_MODE.WORLD_EARTH,
                            useStrategicBoard: true,
                            mapScope: START_MAP_SCOPE.COUNTRY,
                            startScope: START_LOCATION_SCOPE.TERRITORY,
                            mapCountryName: selectedMapCountryValue || pickDefaultTheaterCountry(startLocationOptions.countries),
                        })}
                    />
                </Stack>
            </Stack>

            {!isProceduralMode && !isMapCatalogReady && (
                <Alert severity={mapDataError ? 'error' : 'info'} sx={{ mb: 1.5, py: 0.25 }}>
                    <Typography variant="caption">
                        {mapDataError ? t('setup.mapDataError') : t('setup.mapDataLoading')}
                    </Typography>
                </Alert>
            )}

            {/* Map Parameters + Live Preview Grid */}
            <Grid container spacing={2} sx={{ mb: 1.75 }}>
                <Grid size={{ xs: 12, md: 6 }}>
                    {activeMapBoardMode === 'PROCEDURAL' && (
                        <Stack spacing={1.5}>
                            <Stack direction="row" spacing={1} alignItems="center">
                                <TextField
                                    fullWidth
                                    size="small"
                                    disabled={!isHost}
                                    label={language === 'en' ? 'Random Map Seed' : '随机战役种子'}
                                    value={seedDraft}
                                    onChange={(e) => setSeedDraft(e.target.value)}
                                    onBlur={commitSeedDraft}
                                    onKeyDown={(e) => { if (e.key === 'Enter') commitSeedDraft(); }}
                                    placeholder="OP-1948-ALPHA"
                                    inputProps={{ 'data-testid': 'lobby-map-seed-input' }}
                                />
                                <Button
                                    variant="outlined"
                                    size="small"
                                    disabled={!isHost}
                                    startIcon={<CasinoIcon />}
                                    onClick={() => {
                                        const nextSeed = generateRandomSeedCode();
                                        setSeedDraft(nextSeed);
                                        pushMapPatch({ mapSeed: nextSeed });
                                    }}
                                    sx={{ flexShrink: 0, height: 40 }}
                                    data-testid="lobby-reroll-seed-btn"
                                >
                                    {language === 'en' ? 'Reroll' : '随机'}
                                </Button>
                            </Stack>

                            <Box>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.6 }}>
                                    {language === 'en' ? 'Theater Geography' : '地貌构型'}
                                </Typography>
                                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                    {ARCHETYPE_OPTIONS.map((item) => (
                                        <Chip
                                            key={item.id}
                                            clickable={isHost}
                                            disabled={!isHost}
                                            size="small"
                                            label={language === 'en' ? item.en : item.zh}
                                            color={normalizedMap.archetype === item.id ? 'primary' : 'default'}
                                            variant={normalizedMap.archetype === item.id ? 'filled' : 'outlined'}
                                            onClick={() => pushMapPatch({ archetype: item.id })}
                                        />
                                    ))}
                                </Stack>
                            </Box>

                            <Box>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.6 }}>
                                    {language === 'en' ? 'Sector Scale' : '战区规模'}
                                </Typography>
                                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                    {REGION_SCALES.map((scale) => (
                                        <Chip
                                            key={scale.count}
                                            clickable={isHost}
                                            disabled={!isHost}
                                            size="small"
                                            label={language === 'en' ? scale.en : scale.zh}
                                            color={normalizedMap.regionCount === scale.count ? 'secondary' : 'default'}
                                            variant={normalizedMap.regionCount === scale.count ? 'filled' : 'outlined'}
                                            onClick={() => pushMapPatch({ regionCount: scale.count })}
                                        />
                                    ))}
                                </Stack>
                            </Box>
                        </Stack>
                    )}

                    {activeMapBoardMode === 'WORLD' && (
                        <Stack spacing={1.5}>
                            <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                <InputLabel>{t('setup.startScope')}</InputLabel>
                                <Select
                                    value={normalizedMap.startScope}
                                    label={t('setup.startScope')}
                                    onChange={(e) => pushMapPatch({ startScope: e.target.value })}
                                >
                                    <MenuItem value={START_LOCATION_SCOPE.COUNTRY}>{t('setup.country')}</MenuItem>
                                    <MenuItem value={START_LOCATION_SCOPE.TERRITORY}>{t('setup.territory')}</MenuItem>
                                </Select>
                            </FormControl>
                            <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                <InputLabel>{t('setup.selectionMode')}</InputLabel>
                                <Select
                                    value={normalizedMap.selectionMode}
                                    label={t('setup.selectionMode')}
                                    onChange={(e) => pushMapPatch({ selectionMode: e.target.value })}
                                >
                                    <MenuItem value={START_LOCATION_SELECTION_MODE.RANDOM}>{t('setup.random')}</MenuItem>
                                    <MenuItem value={START_LOCATION_SELECTION_MODE.SPECIFIC}>{t('setup.specific')}</MenuItem>
                                </Select>
                            </FormControl>
                            {isSpecificStart && isCountryStart && (
                                <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                    <InputLabel>{t('setup.specificCountry')}</InputLabel>
                                    <Select
                                        value={selectedCountryValue}
                                        label={t('setup.specificCountry')}
                                        MenuProps={SELECT_MENU_PROPS}
                                        onChange={(e) => pushMapPatch({ countryName: e.target.value })}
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
                                <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                    <InputLabel>{t('setup.specificTerritory')}</InputLabel>
                                    <Select
                                        value={selectedTerritoryValue}
                                        label={t('setup.specificTerritory')}
                                        MenuProps={SELECT_MENU_PROPS}
                                        onChange={(e) => pushMapPatch({ territoryId: e.target.value })}
                                    >
                                        {filteredTerritories.map((option) => (
                                            <MenuItem key={option.territoryId} value={option.territoryId}>
                                                {option.label}
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                            )}
                        </Stack>
                    )}

                    {activeMapBoardMode === 'COUNTRY' && (
                        <Stack spacing={1.5}>
                            <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                <InputLabel>{t('setup.countryMapTarget')}</InputLabel>
                                <Select
                                    value={selectedMapCountryValue}
                                    label={t('setup.countryMapTarget')}
                                    MenuProps={SELECT_MENU_PROPS}
                                    onChange={(e) => pushMapPatch({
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
                            <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                <InputLabel>{t('setup.selectionMode')}</InputLabel>
                                <Select
                                    value={normalizedMap.selectionMode}
                                    label={t('setup.selectionMode')}
                                    onChange={(e) => pushMapPatch({ selectionMode: e.target.value })}
                                >
                                    <MenuItem value={START_LOCATION_SELECTION_MODE.RANDOM}>{t('setup.random')}</MenuItem>
                                    <MenuItem value={START_LOCATION_SELECTION_MODE.SPECIFIC}>{t('setup.specific')}</MenuItem>
                                </Select>
                            </FormControl>
                            {isSpecificStart && (
                                <FormControl fullWidth size="small" disabled={!isHost || !isMapCatalogReady}>
                                    <InputLabel>{t('setup.specificTerritory')}</InputLabel>
                                    <Select
                                        value={selectedTerritoryValue}
                                        label={t('setup.specificTerritory')}
                                        MenuProps={SELECT_MENU_PROPS}
                                        onChange={(e) => pushMapPatch({ territoryId: e.target.value })}
                                    >
                                        {filteredTerritories.map((option) => (
                                            <MenuItem key={option.territoryId} value={option.territoryId}>
                                                {option.regionName || option.label}
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>
                            )}
                        </Stack>
                    )}
                </Grid>

                <Grid size={{ xs: 12, md: 6 }}>
                    <CampaignMapPreview
                        mode={activeMapBoardMode}
                        seed={seedDraft || normalizedMap.mapSeed}
                        regionCount={normalizedMap.regionCount}
                        archetype={normalizedMap.archetype}
                        mapScope={normalizedMap.mapScope}
                        mapCountryName={selectedMapCountryValue}
                        territoryCatalog={territoryCatalog}
                        mapDataError={mapDataError}
                    />
                </Grid>
            </Grid>

            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                {AI_CONTROL_SWITCH_KEYS.map((key) => (
                    <FormControlLabel
                        key={key}
                        control={(
                            <Switch
                                size="small"
                                disabled={!isHost}
                                checked={Boolean(aiControls[key])}
                                onChange={(_, checked) => runAction(() => gameClient.setAiControlSwitch(key, checked))}
                            />
                        )}
                        label={<Typography variant="caption">{t(AI_CONTROL_SWITCH_LABEL_KEYS[key])}</Typography>}
                    />
                ))}
            </Stack>

            <Alert severity="info" sx={{ mt: 1.25, py: 0.25 }}>
                <Typography variant="caption">
                    {language === 'en'
                        ? 'Pure-relay incremental sync: each player initiates AI requests locally in their own browser (keys never leave your browser); the JDK 25 virtual-thread backend only forwards missing state deltas.'
                        : '纯转发增量同步模式：AI 请求由各玩家在自己浏览器发起（API Key 仅保存在本机，绝不上传服务端），未填 Key 时自动走本地规则 AI；JDK 25 虚拟线程后端仅按玩家缺失版本做增量状态转发。'}
                </Typography>
            </Alert>
        </Paper>
    );
}
