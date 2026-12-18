/**
 * @file RoomList.jsx
 * @description 从服务器获取并显示可用房间列表的组件。
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useSelector, useDispatch } from 'react-redux';
import { selectUser } from '@silicon-hegemony/core/store/userSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { SERVER_URL } from '@silicon-hegemony/core/game/constants.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import {
    Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Paper, Button, CircularProgress, Box, Typography, IconButton, Tooltip
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';

function RoomList() {
    const [rooms, setRooms] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const gameClient = useGameClient();
    const { name: playerName } = useSelector(selectUser);
    const dispatch = useDispatch();
    const { t } = useI18n();

    const fetchRooms = useCallback(async () => {
        console.log("[日志][RoomList] 开始获取房间列表...");
        setIsLoading(true);
        try {
            const response = await fetch(`${SERVER_URL}/api/rooms`);
            if (response.ok) {
                const roomData = await response.json();
                setRooms(roomData);
                console.log(`[日志][RoomList] 成功获取到 ${roomData.length} 个房间。`);
            } else {
                throw new Error(`服务器响应错误: ${response.status}`);
            }
        } catch (error) {
            console.error("[错误][RoomList] 获取房间列表失败:", error);
            dispatch(showSnackbar({ message: t('online.createFailed'), severity: 'error' }));
        } finally {
            setIsLoading(false);
        }
    }, [dispatch, t]);

    useEffect(() => {
        fetchRooms();
    }, [fetchRooms]);

    const handleJoin = (roomId) => {
        if (playerName.trim()) {
            console.log(`[日志][RoomList] 玩家 ${playerName} 尝试加入房间 ${roomId}`);
            gameClient.joinRoom(roomId);
        } else {
            dispatch(showSnackbar({ message: t('online.joinFailedNoName'), severity: 'warning' }));
        }
    };

    if (isLoading) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                <CircularProgress />
                <Typography sx={{ ml: 2 }}>{t('online.loadingRooms')}</Typography>
            </Box>
        );
    }

    return (
        <Box>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
                <Tooltip title={t('online.refresh')}>
                    <IconButton onClick={fetchRooms} disabled={isLoading}>
                        <RefreshIcon />
                    </IconButton>
                </Tooltip>
            </Box>
            {rooms.length === 0 ? (
                <Typography sx={{ textAlign: 'center', p: 4, color: 'text.secondary' }}>{t('online.noRooms')}</Typography>
            ) : (
                <TableContainer component={Paper} variant="outlined">
                    <Table aria-label="available rooms table">
                        <TableHead>
                            <TableRow>
                                <TableCell>{t('online.roomNameColumn')}</TableCell>
                                <TableCell align="right">{t('online.playersColumn')}</TableCell>
                                <TableCell align="center">{t('online.actionColumn')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {rooms.map((room) => (
                                <TableRow key={room.roomId} hover>
                                    <TableCell component="th" scope="row">{room.roomName}</TableCell>
                                    <TableCell align="right">{`${room.currentPlayerCount}/${room.maxPlayers}`}</TableCell>
                                    <TableCell align="center">
                                        <Button
                                            variant="outlined"
                                            size="small"
                                            onClick={() => handleJoin(room.roomId)}
                                            disabled={room.currentPlayerCount >= room.maxPlayers}
                                        >
                                            {t('common.join')}
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
            )}
        </Box>
    );
}
export default RoomList;
