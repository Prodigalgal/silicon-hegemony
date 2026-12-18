/**
 * @file MainMenu.jsx
 * @description 联机战区主大厅：
 * 支持昵称设置、凭邀请码一键加入、创建公开/私密联机房间（支持选择地图模式，进房后房主可继续精调地图与预览）、
 * 服务端分页+搜索的公开房间列表、以及服务端分页+搜索的全服历史战报与 AI 模型天梯。
 */
import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Container,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    FormControlLabel,
    Grid,
    IconButton,
    InputAdornment,
    InputLabel,
    MenuItem,
    Pagination,
    Paper,
    Select,
    Stack,
    Switch,
    Tab,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Tabs,
    TextField,
    Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import LoginIcon from '@mui/icons-material/Login';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import PublicIcon from '@mui/icons-material/Public';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { selectUser, setName } from '@silicon-hegemony/core/store/userSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import { DEFAULT_CAMPAIGN_REGION_COUNT } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import {
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_MAP_SCOPE,
} from '@silicon-hegemony/core/game/utils.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import LanguageSwitcher from '../LanguageSwitcher.jsx';
import Lobby from './Lobby.jsx';
import RoomList from './RoomList.jsx';

const ARCHETYPES = [
    { value: 'continental', labelZh: '大陆决战 (Continental)', labelEn: 'Continental' },
    { value: 'corridor', labelZh: '河山走廊 (Corridor)', labelEn: 'Corridor' },
    { value: 'peninsula', labelZh: '半岛拉锯 (Peninsula)', labelEn: 'Peninsula' },
    { value: 'archipelago', labelZh: '群岛海峡 (Archipelago)', labelEn: 'Archipelago' },
];

const REGION_SCALES = [
    { value: 48, labelZh: '48 战区 (紧凑)', labelEn: '48 Zones (Compact)' },
    { value: 76, labelZh: '76 战区 (标准)', labelEn: '76 Zones (Standard)' },
    { value: DEFAULT_CAMPAIGN_REGION_COUNT, labelZh: '108 战区（默认）', labelEn: '108 Zones (Default)' },
];

const ARCHIVES_PAGE_SIZE = 8;
const LADDER_PAGE_SIZE = 10;

export default function MainMenu() {
    const { t, language } = useI18n();
    const gameClient = useGameClient();
    const roomState = useSelector(selectRoom);
    const { name: playerName } = useSelector(selectUser);
    const dispatch = useDispatch();

    const [activeTab, setActiveTab] = useState('rooms');
    const [newRoomName, setNewRoomName] = useState(() => t('online.defaultRoom'));
    const [isPublic, setIsPublic] = useState(true);
    const [roomPassword, setRoomPassword] = useState('');
    const [factionCount, setFactionCount] = useState(4);
    const [mapBoardMode, setMapBoardMode] = useState('PROCEDURAL'); // 'PROCEDURAL' | 'WORLD' | 'COUNTRY'
    const [archetype, setArchetype] = useState('continental');
    const [regionCount, setRegionCount] = useState(DEFAULT_CAMPAIGN_REGION_COUNT);
    const [isCreating, setIsCreating] = useState(false);

    const [inviteCode, setInviteCode] = useState('');
    const [invitePassword, setInvitePassword] = useState('');
    const [isJoiningCode, setIsJoiningCode] = useState(false);

    // Server-side paginated + searchable Match Archives state
    const [archiveSearchInput, setArchiveSearchInput] = useState('');
    const [archiveQuery, setArchiveQuery] = useState('');
    const [archivePage, setArchivePage] = useState(1);
    const [archivesData, setArchivesData] = useState({ archives: [], total: 0, totalPages: 1 });
    const [loadingArchives, setLoadingArchives] = useState(false);
    const [selectedArchiveDetail, setSelectedArchiveDetail] = useState(null);
    const [loadingArchiveDetail, setLoadingArchiveDetail] = useState(false);

    // Server-side paginated + searchable Model Ladder state
    const [ladderSearchInput, setLadderSearchInput] = useState('');
    const [ladderQuery, setLadderQuery] = useState('');
    const [ladderPage, setLadderPage] = useState(1);
    const [ladderData, setLadderData] = useState({ items: [], total: 0, totalModels: 0, totalPages: 1 });
    const [loadingLadder, setLoadingLadder] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => {
            setArchiveQuery(archiveSearchInput.trim());
            setArchivePage(1);
        }, 260);
        return () => clearTimeout(timer);
    }, [archiveSearchInput]);

    useEffect(() => {
        const timer = setTimeout(() => {
            setLadderQuery(ladderSearchInput.trim());
            setLadderPage(1);
        }, 260);
        return () => clearTimeout(timer);
    }, [ladderSearchInput]);

    useEffect(() => {
        if (activeTab !== 'archives' || !gameClient?.fetchArchives) return;
        let active = true;
        setLoadingArchives(true);
        gameClient.fetchArchives({ q: archiveQuery, page: archivePage, pageSize: ARCHIVES_PAGE_SIZE })
            .then((res) => {
                if (!active) return;
                setArchivesData({
                    archives: res.archives || [],
                    total: res.total ?? 0,
                    totalPages: Math.max(1, res.totalPages ?? 1),
                });
            })
            .catch(() => {
                if (active) setArchivesData({ archives: [], total: 0, totalPages: 1 });
            })
            .finally(() => {
                if (active) setLoadingArchives(false);
            });
        return () => { active = false; };
    }, [activeTab, archivePage, archiveQuery, gameClient]);

    useEffect(() => {
        if (activeTab !== 'archives' || !gameClient?.fetchGlobalLadder) return;
        let active = true;
        setLoadingLadder(true);
        gameClient.fetchGlobalLadder({ q: ladderQuery, page: ladderPage, pageSize: LADDER_PAGE_SIZE })
            .then((res) => {
                if (!active) return;
                setLadderData({
                    items: res.items || [],
                    total: res.total ?? 0,
                    totalModels: res.totalModels ?? 0,
                    totalPages: Math.max(1, res.totalPages ?? 1),
                });
            })
            .catch(() => {
                if (active) setLadderData({ items: [], total: 0, totalModels: 0, totalPages: 1 });
            })
            .finally(() => {
                if (active) setLoadingLadder(false);
            });
        return () => { active = false; };
    }, [activeTab, gameClient, ladderPage, ladderQuery]);

    if (roomState.roomId) {
        return <Lobby />;
    }

    const handleInspectArchive = async (matchId) => {
        if (!gameClient?.fetchArchiveDetail) return;
        setLoadingArchiveDetail(true);
        try {
            const detail = await gameClient.fetchArchiveDetail(matchId);
            if (detail) {
                setSelectedArchiveDetail(detail);
            }
        } catch (err) {
            dispatch(showSnackbar({ message: err?.message || '读取战报详情失败。', severity: 'error' }));
        } finally {
            setLoadingArchiveDetail(false);
        }
    };

    const handleCreateRoom = async () => {
        if (!newRoomName.trim() || !playerName.trim()) {
            dispatch(showSnackbar({ message: t('online.invalidRoom'), severity: 'warning' }));
            return;
        }
        setIsCreating(true);
        try {
            let startLocationConfig;
            if (mapBoardMode === 'WORLD') {
                startLocationConfig = {
                    startMode: START_LOCATION_MODE.WORLD_EARTH,
                    useStrategicBoard: true,
                    mapScope: START_MAP_SCOPE.WORLD,
                    startScope: START_LOCATION_SCOPE.COUNTRY,
                };
            } else if (mapBoardMode === 'COUNTRY') {
                startLocationConfig = {
                    startMode: START_LOCATION_MODE.WORLD_EARTH,
                    useStrategicBoard: true,
                    mapScope: START_MAP_SCOPE.COUNTRY,
                    startScope: START_LOCATION_SCOPE.TERRITORY,
                    mapCountryName: 'China',
                };
            } else {
                startLocationConfig = {
                    startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
                    useStrategicBoard: true,
                    archetype,
                    regionCount,
                    mapSeed: generateRandomSeedCode(),
                };
            }

            await gameClient.createRoom({
                name: newRoomName.trim(),
                isPublic,
                password: roomPassword.trim(),
                maxPlayers: 8,
                factionCount,
                startLocationConfig,
            });
        } catch (error) {
            dispatch(showSnackbar({
                message: error?.message || t('online.createFailed'),
                severity: 'error',
            }));
        } finally {
            setIsCreating(false);
        }
    };

    const handleJoinByCode = async () => {
        const clean = inviteCode.trim().toUpperCase();
        if (!clean || !playerName.trim()) {
            dispatch(showSnackbar({ message: t('online.invalidRoom'), severity: 'warning' }));
            return;
        }
        setIsJoiningCode(true);
        try {
            await gameClient.joinRoom(clean, invitePassword.trim());
        } catch (error) {
            dispatch(showSnackbar({
                message: error?.message || t('online.createFailed'),
                severity: 'error',
            }));
        } finally {
            setIsJoiningCode(false);
        }
    };

    return (
        <Box className="sh-backdrop-stage" sx={{ py: { xs: 2.5, md: 4 }, px: 2 }}>
            <Box className="sh-backdrop-grid" />
            <Container maxWidth="lg" sx={{ position: 'relative', zIndex: 2 }}>
                <Box className="sh-hero-card" sx={{ p: { xs: 2, md: 3.5 } }}>
                    {/* Header */}
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1.5}
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ pb: 2, mb: 2.5, borderBottom: '1px solid rgba(217, 168, 78, 0.22)' }}
                    >
                        <Box>
                            <Stack direction="row" spacing={1} alignItems="center">
                                <Box className={`game-status-dot ${roomState.isConnected ? '' : 'is-paused'}`} />
                                <Typography variant="h5" className="sh-display" fontWeight={900}>
                                    {t('online.title')}
                                </Typography>
                                <Chip
                                    size="small"
                                    color={roomState.isConnected ? 'success' : 'warning'}
                                    variant="outlined"
                                    label={roomState.isConnected
                                        ? `${t('online.connected')}${roomState.pingMs !== null ? ` · ${roomState.pingMs}ms` : ''}`
                                        : t('online.reconnecting', { count: roomState.reconnectAttempts || 1 })}
                                    sx={{ fontFamily: 'var(--sh-font-mono)', fontSize: '0.68rem', height: 20 }}
                                />
                            </Stack>
                            {roomState.serverInfo?.runtime && (
                                <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ display: 'block', mt: 0.4 }}>
                                    {roomState.serverInfo.runtime} · {language === 'en' ? 'Incremental Delta Relay · Client-Initiated AI' : '增量状态转发 · 玩家本机发起 AI'}
                                </Typography>
                            )}
                        </Box>

                        <Stack direction="row" spacing={1} alignItems="center">
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={<ArrowBackIcon fontSize="small" />}
                                onClick={() => gameClient?.exitToMainMenu?.()}
                                data-testid="online-back-to-modes-btn"
                            >
                                {t('online.backToModes')}
                            </Button>
                            <LanguageSwitcher compact />
                        </Stack>
                    </Stack>

                    {/* Player Identity + Quick Join by Invite Code */}
                    <Paper
                        variant="outlined"
                        sx={{
                            p: 2,
                            mb: 2.5,
                            bgcolor: 'rgba(8, 13, 22, 0.8)',
                            borderColor: 'rgba(56, 217, 245, 0.24)',
                        }}
                    >
                        <Grid container spacing={1.5} alignItems="center">
                            <Grid size={{ xs: 12, md: 4 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={t('online.playerName')}
                                    value={playerName}
                                    onChange={(e) => dispatch(setName(e.target.value))}
                                    inputProps={{ maxLength: 28, 'data-testid': 'online-player-name-input' }}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 5, md: 3.5 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    label={t('online.inviteCode')}
                                    placeholder={t('online.inviteCodePlaceholder')}
                                    value={inviteCode}
                                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                                    inputProps={{ 'data-testid': 'online-invite-code-input' }}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 4, md: 2.5 }}>
                                <TextField
                                    size="small"
                                    fullWidth
                                    type="password"
                                    label={t('online.passwordPrompt')}
                                    value={invitePassword}
                                    onChange={(e) => setInvitePassword(e.target.value)}
                                />
                            </Grid>
                            <Grid size={{ xs: 12, sm: 3, md: 2 }}>
                                <Button
                                    fullWidth
                                    variant="contained"
                                    color="secondary"
                                    disabled={isJoiningCode || !inviteCode.trim()}
                                    startIcon={isJoiningCode ? <CircularProgress size={16} color="inherit" /> : <LoginIcon />}
                                    onClick={handleJoinByCode}
                                    data-testid="online-join-by-code-btn"
                                >
                                    {t('online.joinByCode')}
                                </Button>
                            </Grid>
                        </Grid>
                    </Paper>

                    <Tabs
                        value={activeTab}
                        onChange={(_, v) => setActiveTab(v)}
                        sx={{ mb: 2.5, borderBottom: '1px solid rgba(148, 163, 184, 0.16)' }}
                    >
                        <Tab value="rooms" icon={<PublicIcon fontSize="small" />} iconPosition="start" label={t('online.tabRooms')} />
                        <Tab value="archives" icon={<EmojiEventsIcon fontSize="small" />} iconPosition="start" label={t('online.tabArchives')} />
                    </Tabs>

                    {activeTab === 'rooms' ? (
                        <Grid container spacing={2.5}>
                            {/* Create New Room */}
                            <Grid size={{ xs: 12, md: 5 }}>
                                <Paper
                                    variant="outlined"
                                    sx={{
                                        p: 2.25,
                                        bgcolor: 'rgba(8, 13, 22, 0.78)',
                                        borderColor: 'rgba(217, 168, 78, 0.3)',
                                    }}
                                >
                                    <Typography variant="subtitle1" className="sh-display" fontWeight={800} sx={{ mb: 1.5, color: 'primary.light' }}>
                                        {t('online.newSimulation')}
                                    </Typography>
                                    <Stack spacing={1.5}>
                                        <TextField
                                            size="small"
                                            fullWidth
                                            label={t('online.roomName')}
                                            value={newRoomName}
                                            onChange={(e) => setNewRoomName(e.target.value)}
                                            inputProps={{ maxLength: 48, 'data-testid': 'online-room-name-input' }}
                                        />

                                        <Stack direction="row" spacing={1}>
                                            <FormControl size="small" sx={{ flex: 1 }}>
                                                <InputLabel>{t('online.factionCount')}</InputLabel>
                                                <Select
                                                    label={t('online.factionCount')}
                                                    value={factionCount}
                                                    onChange={(e) => setFactionCount(Number(e.target.value))}
                                                >
                                                    {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                                                        <MenuItem key={n} value={n}>{n}</MenuItem>
                                                    ))}
                                                </Select>
                                            </FormControl>
                                            <FormControl size="small" sx={{ flex: 1.6 }}>
                                                <InputLabel>{language === 'en' ? 'Map Mode' : '战区地图模式'}</InputLabel>
                                                <Select
                                                    label={language === 'en' ? 'Map Mode' : '战区地图模式'}
                                                    value={mapBoardMode}
                                                    onChange={(e) => setMapBoardMode(e.target.value)}
                                                >
                                                    <MenuItem value="PROCEDURAL">{language === 'en' ? 'Procedural Theater' : '随机战役素板'}</MenuItem>
                                                    <MenuItem value="WORLD">{language === 'en' ? 'World Staff Map' : '世界地图素板'}</MenuItem>
                                                    <MenuItem value="COUNTRY">{language === 'en' ? 'Single-Country Theater' : '单国战区素板'}</MenuItem>
                                                </Select>
                                            </FormControl>
                                        </Stack>

                                        {mapBoardMode === 'PROCEDURAL' && (
                                            <Stack direction="row" spacing={1}>
                                                <FormControl size="small" sx={{ flex: 1.3 }}>
                                                    <InputLabel>{t('online.mapArchetype')}</InputLabel>
                                                    <Select
                                                        label={t('online.mapArchetype')}
                                                        value={archetype}
                                                        onChange={(e) => setArchetype(e.target.value)}
                                                    >
                                                        {ARCHETYPES.map((item) => (
                                                            <MenuItem key={item.value} value={item.value}>
                                                                {language === 'en' ? item.labelEn : item.labelZh}
                                                            </MenuItem>
                                                        ))}
                                                    </Select>
                                                </FormControl>
                                                <FormControl size="small" sx={{ flex: 1 }}>
                                                    <InputLabel>{language === 'en' ? 'Scale' : '战区规模'}</InputLabel>
                                                    <Select
                                                        label={language === 'en' ? 'Scale' : '战区规模'}
                                                        value={regionCount}
                                                        onChange={(e) => setRegionCount(Number(e.target.value))}
                                                    >
                                                        {REGION_SCALES.map((s) => (
                                                            <MenuItem key={s.value} value={s.value}>
                                                                {language === 'en' ? s.labelEn : s.labelZh}
                                                            </MenuItem>
                                                        ))}
                                                    </Select>
                                                </FormControl>
                                            </Stack>
                                        )}

                                        <TextField
                                            size="small"
                                            fullWidth
                                            type="password"
                                            label={t('online.roomPassword')}
                                            value={roomPassword}
                                            onChange={(e) => setRoomPassword(e.target.value)}
                                        />

                                        <FormControlLabel
                                            control={(
                                                <Switch
                                                    size="small"
                                                    checked={isPublic}
                                                    onChange={(_, checked) => setIsPublic(checked)}
                                                />
                                            )}
                                            label={(
                                                <Typography variant="caption" color="text.secondary">
                                                    {isPublic ? t('online.publicRoom') : t('online.privateRoom')}
                                                </Typography>
                                            )}
                                        />

                                        <Alert severity="info" sx={{ py: 0.25 }}>
                                            <Typography variant="caption">
                                                {language === 'en'
                                                    ? 'After creating the room, the host can fine-tune full map settings with live preview while waiting for players to join and ready up.'
                                                    : '建房进入战备大厅后，房主可随时切换地图模式、种子、国家战区并实时预览地图，同时等待队友进入准备开局。'}
                                            </Typography>
                                        </Alert>

                                        <Button
                                            variant="contained"
                                            size="large"
                                            color="primary"
                                            disabled={isCreating || !roomState.isConnected}
                                            startIcon={isCreating ? <CircularProgress size={18} color="inherit" /> : <AddCircleOutlineIcon />}
                                            onClick={handleCreateRoom}
                                            data-testid="online-create-room-btn"
                                        >
                                            {isCreating ? t('online.creating') : t('online.createAndJoin')}
                                        </Button>
                                    </Stack>
                                </Paper>
                            </Grid>

                            {/* Public Rooms List (Server-side Pagination + Search) */}
                            <Grid size={{ xs: 12, md: 7 }}>
                                <RoomList />
                            </Grid>
                        </Grid>
                    ) : (
                        <Grid container spacing={2.5}>
                            {/* Global Match Archives (Server-side Pagination + Search) */}
                            <Grid size={{ xs: 12, md: 7 }}>
                                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                                    <Typography variant="subtitle2" className="sh-display" fontWeight={800}>
                                        {t('online.archivesTitle')} ({archivesData.total})
                                    </Typography>
                                    {loadingArchiveDetail && <CircularProgress size={16} />}
                                </Stack>

                                <TextField
                                    size="small"
                                    fullWidth
                                    sx={{ mb: 1.25 }}
                                    placeholder={language === 'en' ? 'Search match room, winner, model, or ID...' : '搜索战局名 / 胜者 / 模型 / 对局编号...'}
                                    value={archiveSearchInput}
                                    onChange={(e) => setArchiveSearchInput(e.target.value)}
                                    inputProps={{ 'data-testid': 'archives-search-input' }}
                                    InputProps={{
                                        startAdornment: (
                                            <InputAdornment position="start">
                                                <SearchIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                                            </InputAdornment>
                                        ),
                                        endAdornment: archiveSearchInput ? (
                                            <InputAdornment position="end">
                                                <IconButton size="small" onClick={() => setArchiveSearchInput('')}>
                                                    <ClearIcon sx={{ fontSize: 16 }} />
                                                </IconButton>
                                            </InputAdornment>
                                        ) : null,
                                    }}
                                />

                                {loadingArchives ? (
                                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                                        <CircularProgress size={24} />
                                    </Box>
                                ) : archivesData.archives.length === 0 ? (
                                    <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', bgcolor: 'rgba(6, 10, 18, 0.55)' }}>
                                        <Typography variant="body2" color="text.secondary">
                                            {archiveQuery
                                                ? (language === 'en' ? 'No archives matched your search.' : '未找到匹配的历史战报。')
                                                : t('online.archivesEmpty')}
                                        </Typography>
                                    </Paper>
                                ) : (
                                    <>
                                        <Stack spacing={1}>
                                            {archivesData.archives.map((arch) => (
                                                <Paper
                                                    key={arch.matchId}
                                                    variant="outlined"
                                                    onClick={() => handleInspectArchive(arch.matchId)}
                                                    sx={{
                                                        p: 1.5,
                                                        bgcolor: 'rgba(8, 13, 22, 0.72)',
                                                        cursor: 'pointer',
                                                        transition: 'border-color 0.15s',
                                                        '&:hover': { borderColor: 'primary.main' },
                                                    }}
                                                >
                                                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                                                        <Typography variant="body2" fontWeight={700}>
                                                            {arch.roomName || arch.matchId}
                                                        </Typography>
                                                        <Chip
                                                            size="small"
                                                            color="primary"
                                                            label={`${arch.leaderTier || 'A'} · ${arch.leaderScore ?? 0}`}
                                                            className="sh-mono"
                                                        />
                                                    </Stack>
                                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.4 }}>
                                                        {arch.winnerName || '—'} · D{arch.durationDays} · {arch.factionsCount} {t('online.factionCount')}
                                                        {arch.leaderModelLabel ? ` · ${arch.leaderModelLabel}` : ''}
                                                    </Typography>
                                                </Paper>
                                            ))}
                                        </Stack>
                                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.25 }}>
                                            <Typography variant="caption" className="sh-mono" color="text.secondary">
                                                {language === 'en'
                                                    ? `Page ${archivePage} / ${archivesData.totalPages} · ${archivesData.total} records`
                                                    : `第 ${archivePage} / ${archivesData.totalPages} 页 · 共 ${archivesData.total} 条`}
                                            </Typography>
                                            {archivesData.totalPages > 1 && (
                                                <Pagination
                                                    size="small"
                                                    color="primary"
                                                    page={archivePage}
                                                    count={archivesData.totalPages}
                                                    onChange={(_, nextPage) => setArchivePage(nextPage)}
                                                    data-testid="archives-pagination"
                                                />
                                            )}
                                        </Stack>
                                    </>
                                )}
                            </Grid>

                            {/* Global AI Model Ladder (Server-side Pagination + Search) */}
                            <Grid size={{ xs: 12, md: 5 }}>
                                <Typography variant="subtitle2" className="sh-display" fontWeight={800} sx={{ mb: 1 }}>
                                    {language === 'en'
                                        ? `AI Model Ladder (${ladderData.total}${ladderQuery ? ` / ${ladderData.totalModels}` : ''})`
                                        : `全服 AI 模型天梯 (${ladderData.total}${ladderQuery ? ` / ${ladderData.totalModels}` : ''})`}
                                </Typography>

                                <TextField
                                    size="small"
                                    fullWidth
                                    sx={{ mb: 1.25 }}
                                    placeholder={language === 'en' ? 'Search model or provider...' : '搜索模型名称 / 厂商...'}
                                    value={ladderSearchInput}
                                    onChange={(e) => setLadderSearchInput(e.target.value)}
                                    inputProps={{ 'data-testid': 'ladder-search-input' }}
                                    InputProps={{
                                        startAdornment: (
                                            <InputAdornment position="start">
                                                <SearchIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                                            </InputAdornment>
                                        ),
                                        endAdornment: ladderSearchInput ? (
                                            <InputAdornment position="end">
                                                <IconButton size="small" onClick={() => setLadderSearchInput('')}>
                                                    <ClearIcon sx={{ fontSize: 16 }} />
                                                </IconButton>
                                            </InputAdornment>
                                        ) : null,
                                    }}
                                />

                                {loadingLadder ? (
                                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                                        <CircularProgress size={24} />
                                    </Box>
                                ) : ladderData.items.length === 0 ? (
                                    <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', bgcolor: 'rgba(6, 10, 18, 0.55)' }}>
                                        <Typography variant="body2" color="text.secondary">
                                            {ladderQuery
                                                ? (language === 'en' ? 'No models matched your search.' : '未找到匹配的模型。')
                                                : t('online.archivesEmpty')}
                                        </Typography>
                                    </Paper>
                                ) : (
                                    <>
                                        <Stack spacing={1}>
                                            {ladderData.items.map((m, idx) => (
                                                <Paper
                                                    key={m.modelKey || idx}
                                                    variant="outlined"
                                                    sx={{ p: 1.25, bgcolor: 'rgba(8, 13, 22, 0.72)' }}
                                                >
                                                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                                                        <Typography variant="body2" fontWeight={700} noWrap>
                                                            #{m.rank ?? ((ladderPage - 1) * LADDER_PAGE_SIZE + idx + 1)} {m.modelLabel || m.modelKey}
                                                        </Typography>
                                                        <Chip size="small" color="secondary" label={`ELO ${Math.round(m.rating ?? 1200)}`} className="sh-mono" />
                                                    </Stack>
                                                    <Typography variant="caption" color="text.secondary" className="sh-mono">
                                                        W:{m.wins ?? 0} / M:{m.matches ?? 0}
                                                        {Number.isFinite(m.avgScore) ? ` · AVG:${Math.round(m.avgScore)}` : ''}
                                                        {m.providerLabel ? ` · ${m.providerLabel}` : ''}
                                                    </Typography>
                                                </Paper>
                                            ))}
                                        </Stack>
                                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.25 }}>
                                            <Typography variant="caption" className="sh-mono" color="text.secondary">
                                                {language === 'en'
                                                    ? `Page ${ladderPage} / ${ladderData.totalPages}`
                                                    : `第 ${ladderPage} / ${ladderData.totalPages} 页`}
                                            </Typography>
                                            {ladderData.totalPages > 1 && (
                                                <Pagination
                                                    size="small"
                                                    color="secondary"
                                                    page={ladderPage}
                                                    count={ladderData.totalPages}
                                                    onChange={(_, nextPage) => setLadderPage(nextPage)}
                                                    data-testid="ladder-pagination"
                                                />
                                            )}
                                        </Stack>
                                    </>
                                )}
                            </Grid>
                        </Grid>
                    )}
                </Box>
            </Container>

            {/* Archive Detail Dialog */}
            <Dialog
                open={Boolean(selectedArchiveDetail)}
                onClose={() => setSelectedArchiveDetail(null)}
                maxWidth="md"
                fullWidth
            >
                <DialogTitle>
                    {selectedArchiveDetail?.roomName || selectedArchiveDetail?.matchId}
                </DialogTitle>
                <DialogContent dividers>
                    {selectedArchiveDetail && (
                        <Stack spacing={1.5}>
                            <Typography variant="caption" className="sh-mono" color="text.secondary">
                                Match ID: {selectedArchiveDetail.matchId} · D{selectedArchiveDetail.durationDays ?? 1} · {selectedArchiveDetail.savedAtIso || ''}
                            </Typography>
                            {Array.isArray(selectedArchiveDetail.factionScorecards) && selectedArchiveDetail.factionScorecards.length > 0 && (
                                <TableContainer component={Paper} variant="outlined">
                                    <Table size="small">
                                        <TableHead>
                                            <TableRow>
                                                <TableCell>{language === 'en' ? 'Faction' : '势力'}</TableCell>
                                                <TableCell>{language === 'en' ? 'Model' : '模型'}</TableCell>
                                                <TableCell align="right">{language === 'en' ? 'Tier' : '评级'}</TableCell>
                                                <TableCell align="right">{language === 'en' ? 'Score' : '综合战力'}</TableCell>
                                            </TableRow>
                                        </TableHead>
                                        <TableBody>
                                            {selectedArchiveDetail.factionScorecards.map((card, i) => (
                                                <TableRow key={card.factionId || i}>
                                                    <TableCell>{card.factionName || card.factionId}</TableCell>
                                                    <TableCell className="sh-mono">{card.modelLabel || '—'}</TableCell>
                                                    <TableCell align="right">{card.tier || '—'}</TableCell>
                                                    <TableCell align="right" className="sh-mono">{card.score ?? 0}</TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </TableContainer>
                            )}
                        </Stack>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setSelectedArchiveDetail(null)}>{t('common.close')}</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
