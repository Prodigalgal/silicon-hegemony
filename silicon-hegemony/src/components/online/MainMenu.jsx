/**
 * @file MainMenu.jsx
 * @description 在线游戏的主菜单界面。
 * 提供创建房间和加入现有房间的入口。
 */
import React, { useState } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useGameClient } from '../../hooks/useGameClient.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { selectUser, setName } from '@silicon-hegemony/core/store/userSlice.js';
import Lobby from './Lobby';
import RoomList from './RoomList';
import { Box, Button, Container, Paper, Stack, TextField, Typography, Divider, CircularProgress } from '@mui/material';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import LanguageSwitcher from '../LanguageSwitcher.jsx';

function MainMenu() {
    const { t } = useI18n();
    const [newRoomName, setNewRoomName] = useState(() => t('online.defaultRoom'));
    const [isCreating, setIsCreating] = useState(false);
    const gameClient = useGameClient();
    const { roomId } = useSelector(selectRoom);
    const { name: playerName } = useSelector(selectUser);
    const dispatch = useDispatch();

    if (roomId) { return <Lobby />; }

    const handleCreateRoom = async () => {
        if (!newRoomName.trim() || !playerName.trim()) {
            dispatch(showSnackbar({ message: t('online.invalidRoom'), severity: 'warning' }));
            return;
        }

        console.log(`[日志][MainMenu] 玩家 ${playerName} 尝试创建房间: ${newRoomName}`);
        setIsCreating(true);
        try {
            await gameClient.createRoom(newRoomName, true, 8);
            console.log(`[日志][MainMenu] 房间创建请求已发送。`);
        } catch (error) {
            console.error("[错误][MainMenu] 创建房间失败:", error);
            dispatch(showSnackbar({ message: t('online.createFailed'), severity: 'error' }));
        } finally {
            setIsCreating(false);
        }
    };

    return (
        <Container maxWidth="md" sx={{ py: 4 }}>
            <Paper elevation={3} sx={{ p: { xs: 2, md: 4 }, borderRadius: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
                    <LanguageSwitcher />
                </Box>
                <Stack spacing={4}>
                    <Typography variant="h3" component="h1" align="center" gutterBottom>
                        {t('online.title')}
                    </Typography>

                    <Stack spacing={2} component={Paper} variant="outlined" sx={{ p: 3 }}>
                        <Typography variant="h5" component="h2">{t('online.newSimulation')}</Typography>
                        <TextField
                            label={t('online.playerName')}
                            variant="outlined"
                            value={playerName}
                            onChange={(e) => dispatch(setName(e.target.value))}
                            fullWidth
                        />
                        <TextField
                            label={t('online.roomName')}
                            variant="outlined"
                            value={newRoomName}
                            onChange={(e) => setNewRoomName(e.target.value)}
                            fullWidth
                        />
                        <Button
                            variant="contained"
                            size="large"
                            onClick={handleCreateRoom}
                            disabled={isCreating}
                            startIcon={isCreating ? <CircularProgress size={20} color="inherit" /> : null}
                        >
                            {isCreating ? t('online.creating') : t('online.createAndJoin')}
                        </Button>
                    </Stack>

                    <Divider>
                        <Typography variant="overline">{t('online.or')}</Typography>
                    </Divider>

                    <Box>
                        <Typography variant="h5" component="h2" gutterBottom>{t('online.joinExisting')}</Typography>
                        <RoomList />
                    </Box>
                </Stack>
            </Paper>
        </Container>
    );
}
export default MainMenu;
