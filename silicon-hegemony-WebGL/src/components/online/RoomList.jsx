/**
 * @file RoomList.jsx
 * @description 公开联机房间大厅列表：支持服务端分页、关键字搜索（房间名/邀请码/房主/地图）与状态筛选。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    IconButton,
    InputAdornment,
    Pagination,
    Paper,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import LockIcon from '@mui/icons-material/Lock';
import GroupsIcon from '@mui/icons-material/Groups';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import { selectUser } from '@silicon-hegemony/core/store/userSlice.js';
import { DEFAULT_CAMPAIGN_REGION_COUNT } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

const PAGE_SIZE = 8;

const ARCHETYPE_LABELS = {
    continental: { zh: '大陆决战', en: 'Continental' },
    corridor: { zh: '河山走廊', en: 'Corridor' },
    peninsula: { zh: '半岛拉锯', en: 'Peninsula' },
    archipelago: { zh: '群岛海峡', en: 'Archipelago' },
};

function formatRoomMapBadge(room, language) {
    if (room.startMode === 'WORLD_EARTH') {
        if (room.mapScope === 'COUNTRY') {
            return language === 'en'
                ? `Country · ${room.mapCountryName || 'Theater'}`
                : `单国 · ${room.mapCountryName || '战区'}`;
        }
        return language === 'en' ? 'World Staff Map' : '世界地图素板';
    }
    const arch = ARCHETYPE_LABELS[room.archetype] || { zh: room.archetype || '大陆决战', en: room.archetype || 'Continental' };
    const zones = Number(room.regionCount) || DEFAULT_CAMPAIGN_REGION_COUNT;
    return language === 'en'
        ? `${arch.en} · ${zones}z`
        : `${arch.zh} · ${zones}区`;
}

export default function RoomList({ refreshToken = 0 }) {
    const [rooms, setRooms] = useState([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [searchInput, setSearchInput] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [isLoading, setIsLoading] = useState(true);
    const [joiningId, setJoiningId] = useState(null);
    const [passwordTarget, setPasswordTarget] = useState(null);
    const [passwordInput, setPasswordInput] = useState('');

    const gameClient = useGameClient();
    const { name: playerName } = useSelector(selectUser);
    const dispatch = useDispatch();
    const { t, language } = useI18n();

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedQuery(searchInput.trim());
            setPage(1);
        }, 260);
        return () => clearTimeout(timer);
    }, [searchInput]);

    const fetchRooms = useCallback(async () => {
        if (!gameClient?.listRooms) return;
        setIsLoading(true);
        try {
            const res = await gameClient.listRooms({
                q: debouncedQuery,
                status: statusFilter,
                page,
                pageSize: PAGE_SIZE,
            });
            setRooms(res.rooms || []);
            setTotal(res.total ?? 0);
            setTotalPages(Math.max(1, res.totalPages ?? 1));
            if (Number.isFinite(res.page) && res.page !== page) {
                setPage(res.page);
            }
        } catch (error) {
            dispatch(showSnackbar({
                message: error?.message || t('online.createFailed'),
                severity: 'error',
            }));
        } finally {
            setIsLoading(false);
        }
    }, [debouncedQuery, dispatch, gameClient, page, statusFilter, t]);

    useEffect(() => {
        fetchRooms();
    }, [fetchRooms, refreshToken]);

    const performJoin = async (room, password = '') => {
        if (!playerName?.trim()) {
            dispatch(showSnackbar({ message: t('online.joinFailedNoName'), severity: 'warning' }));
            return;
        }
        setJoiningId(room.roomId);
        try {
            await gameClient.joinRoom(room.roomCode || room.roomId, password);
            setPasswordTarget(null);
            setPasswordInput('');
        } catch (error) {
            dispatch(showSnackbar({
                message: error?.message || t('online.createFailed'),
                severity: 'error',
            }));
        } finally {
            setJoiningId(null);
        }
    };

    const handleJoinClick = (room) => {
        if (room.hasPassword) {
            setPasswordTarget(room);
            setPasswordInput('');
            return;
        }
        void performJoin(room);
    };

    const renderStatusChip = (room) => {
        if (room.status === 'running') {
            return (
                <Chip
                    size="small"
                    color="warning"
                    variant="outlined"
                    label={t('online.statusRunning', { day: room.simulationDay || 1 })}
                    sx={{ height: 20, fontSize: '0.68rem', fontFamily: 'var(--sh-font-mono)' }}
                />
            );
        }
        if (room.status === 'finished') {
            return (
                <Chip
                    size="small"
                    color="default"
                    variant="outlined"
                    label={t('online.statusFinished')}
                    sx={{ height: 20, fontSize: '0.68rem' }}
                />
            );
        }
        return (
            <Chip
                size="small"
                color="success"
                variant="outlined"
                label={t('online.statusLobby')}
                sx={{ height: 20, fontSize: '0.68rem' }}
            />
        );
    };

    return (
        <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <GroupsIcon fontSize="small" color="secondary" />
                    <Typography variant="subtitle2" className="sh-display" fontWeight={800}>
                        {t('online.joinExisting')} ({total})
                    </Typography>
                </Stack>
                <Tooltip title={t('online.refresh')}>
                    <IconButton size="small" onClick={fetchRooms} disabled={isLoading}>
                        <RefreshIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Stack>

            {/* Search + Status Filter Bar */}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1.25 }}>
                <TextField
                    size="small"
                    fullWidth
                    placeholder={language === 'en' ? 'Search room name, code, host, or map...' : '搜索房间名 / 邀请码 / 房主 / 地图...'}
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    inputProps={{ 'data-testid': 'room-list-search-input' }}
                    InputProps={{
                        startAdornment: (
                            <InputAdornment position="start">
                                <SearchIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                            </InputAdornment>
                        ),
                        endAdornment: searchInput ? (
                            <InputAdornment position="end">
                                <IconButton size="small" onClick={() => setSearchInput('')}>
                                    <ClearIcon sx={{ fontSize: 16 }} />
                                </IconButton>
                            </InputAdornment>
                        ) : null,
                    }}
                />
                <Stack direction="row" spacing={0.5} flexShrink={0}>
                    {[
                        { id: 'all', zh: '全部', en: 'All' },
                        { id: 'lobby', zh: '等待中', en: 'Lobby' },
                        { id: 'running', zh: '激战中', en: 'Live' },
                    ].map((opt) => (
                        <Chip
                            key={opt.id}
                            clickable
                            size="small"
                            label={language === 'en' ? opt.en : opt.zh}
                            color={statusFilter === opt.id ? 'primary' : 'default'}
                            variant={statusFilter === opt.id ? 'filled' : 'outlined'}
                            onClick={() => {
                                setStatusFilter(opt.id);
                                setPage(1);
                            }}
                        />
                    ))}
                </Stack>
            </Stack>

            {isLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', py: 5, gap: 1.5 }}>
                    <CircularProgress size={22} />
                    <Typography variant="body2" color="text.secondary">{t('online.loadingRooms')}</Typography>
                </Box>
            ) : rooms.length === 0 ? (
                <Paper
                    variant="outlined"
                    sx={{
                        p: 4,
                        textAlign: 'center',
                        bgcolor: 'rgba(6, 10, 18, 0.55)',
                        borderStyle: 'dashed',
                        borderColor: 'rgba(148, 163, 184, 0.25)',
                    }}
                >
                    <Typography variant="body2" color="text.secondary">
                        {debouncedQuery || statusFilter !== 'all'
                            ? (language === 'en' ? 'No rooms matched your search criteria.' : '没有找到符合搜索条件的公开房间。')
                            : t('online.noRooms')}
                    </Typography>
                </Paper>
            ) : (
                <>
                    <TableContainer
                        component={Paper}
                        variant="outlined"
                        sx={{
                            bgcolor: 'rgba(6, 10, 18, 0.72)',
                            borderColor: 'rgba(148, 163, 184, 0.2)',
                        }}
                    >
                        <Table size="small" aria-label="available rooms table">
                            <TableHead>
                                <TableRow>
                                    <TableCell>{t('online.roomNameColumn')}</TableCell>
                                    <TableCell>{t('online.inviteCode')}</TableCell>
                                    <TableCell>{t('online.mapArchetype')}</TableCell>
                                    <TableCell align="right">{t('online.playersColumn')}</TableCell>
                                    <TableCell align="center">{t('online.actionColumn')}</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {rooms.map((room) => (
                                    <TableRow key={room.roomId} hover>
                                        <TableCell>
                                            <Stack direction="row" spacing={0.75} alignItems="center">
                                                {room.hasPassword && <LockIcon sx={{ fontSize: 14, color: 'warning.light' }} />}
                                                <Box>
                                                    <Typography variant="body2" fontWeight={700}>{room.roomName}</Typography>
                                                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                                                        {renderStatusChip(room)}
                                                        <Typography variant="caption" color="text.secondary">
                                                            {room.factionCount} {t('online.factionCount')}
                                                            {room.hostPlayerName ? ` · ${room.hostPlayerName}` : ''}
                                                        </Typography>
                                                    </Stack>
                                                </Box>
                                            </Stack>
                                        </TableCell>
                                        <TableCell>
                                            <Chip
                                                size="small"
                                                label={room.roomCode}
                                                variant="outlined"
                                                className="sh-mono"
                                                sx={{ fontWeight: 700, borderColor: 'rgba(217, 168, 78, 0.45)', color: 'primary.light' }}
                                            />
                                        </TableCell>
                                        <TableCell>
                                            <Typography variant="caption" className="sh-mono" color="text.secondary">
                                                {formatRoomMapBadge(room, language)}
                                            </Typography>
                                        </TableCell>
                                        <TableCell align="right">
                                            <Typography variant="body2" className="sh-mono" fontWeight={700}>
                                                {room.connectedPlayerCount ?? room.currentPlayerCount}/{room.maxPlayers}
                                            </Typography>
                                        </TableCell>
                                        <TableCell align="center">
                                            <Button
                                                variant="outlined"
                                                size="small"
                                                color={room.status === 'running' ? 'secondary' : 'primary'}
                                                disabled={joiningId === room.roomId || (room.status === 'lobby' && room.currentPlayerCount >= room.maxPlayers)}
                                                onClick={() => handleJoinClick(room)}
                                            >
                                                {joiningId === room.roomId
                                                    ? <CircularProgress size={14} />
                                                    : (room.status === 'lobby' ? t('common.join') : t('online.rejoinBtn'))}
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </TableContainer>

                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.25 }} flexWrap="wrap" useFlexGap>
                        <Typography variant="caption" className="sh-mono" color="text.secondary">
                            {language === 'en'
                                ? `Page ${page} / ${totalPages} · ${total} rooms`
                                : `第 ${page} / ${totalPages} 页 · 共 ${total} 个房间`}
                        </Typography>
                        {totalPages > 1 && (
                            <Pagination
                                size="small"
                                color="primary"
                                page={page}
                                count={totalPages}
                                onChange={(_, nextPage) => setPage(nextPage)}
                                data-testid="room-list-pagination"
                            />
                        )}
                    </Stack>
                </>
            )}

            <Dialog open={Boolean(passwordTarget)} onClose={() => setPasswordTarget(null)} maxWidth="xs" fullWidth>
                <DialogTitle>{passwordTarget?.roomName} · {t('online.passwordPrompt')}</DialogTitle>
                <DialogContent>
                    <TextField
                        autoFocus
                        fullWidth
                        margin="dense"
                        type="password"
                        label={t('online.passwordPrompt')}
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && passwordTarget) {
                                void performJoin(passwordTarget, passwordInput);
                            }
                        }}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPasswordTarget(null)}>{t('common.cancel')}</Button>
                    <Button
                        variant="contained"
                        onClick={() => passwordTarget && void performJoin(passwordTarget, passwordInput)}
                    >
                        {t('common.join')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
}
