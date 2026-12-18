import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useStore } from 'react-redux';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { LocalGameClient } from '@silicon-hegemony/core/services/client/LocalGameClient.js';
import { getSaveSlot } from '@silicon-hegemony/core/services/saveGameStorage.js';
import { OnlineGameClient } from '@silicon-hegemony/core/services/client/OnlineGameClient.js';
import { AIServiceController } from '@silicon-hegemony/core/ai/runtime';
import GameLoopController from '../services/GameLoopController.js';
import AppRouter from './AppRouter.jsx';
import { GameContext } from './GameContext.jsx';
import { I18nProvider, useI18n } from '../i18n/I18nContext.jsx';
import { TerritoryGeometryProvider } from './TerritoryGeometryContext.jsx';
import ModeSelectionScreen from '../components/ModeSelectionScreen.jsx';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

export function GameProvider() {
    return (
        <I18nProvider>
            <GameProviderContent />
        </I18nProvider>
    );
}

function GameProviderContent() {
    const [gameMode, setGameMode] = useState(null);
    const [isConnecting, setIsConnecting] = useState(false);
    const [client, setClient] = useState(null);
    const [pendingInviteCode, setPendingInviteCode] = useState(null);
    const store = useStore();
    const dispatch = useDispatch();
    const { t, language, setLanguage } = useI18n();
    const translateRef = useRef(t);
    const [pendingSave, setPendingSave] = useState(null);

    useEffect(() => {
        translateRef.current = t;
    }, [t]);

    useEffect(() => {
        AIServiceController.setResponseLanguage(language);
    }, [language]);

    // 支持邀请链接直达：?room=SH-XXXX 自动切入联机模式并加入对应房间
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const invite = params.get('room');
        if (invite && invite.trim()) {
            setPendingInviteCode(invite.trim().toUpperCase());
            setGameMode('online');
        }
    }, []);

    const handleExitToMainMenu = useCallback(() => {
        setClient(null);
        setGameMode(null);
        setIsConnecting(false);
        setPendingInviteCode(null);
        if (typeof window !== 'undefined' && window.location.search.includes('room=')) {
            const url = new URL(window.location.href);
            url.searchParams.delete('room');
            window.history.replaceState({}, '', url.toString());
        }
    }, []);

    useEffect(() => {
        let cancelled = false;
        if (gameMode === 'local') {
            const newClient = new LocalGameClient(store.dispatch, store.getState, {
                onExitToMainMenu: handleExitToMainMenu,
                onLoadLanguage: setLanguage,
            });
            setClient(newClient);
        } else if (gameMode === 'online') {
            setIsConnecting(true);
            const onlineClient = OnlineGameClient.getInstance(store.dispatch, store.getState, {
                onExitToMainMenu: handleExitToMainMenu,
            });
            onlineClient.connect()
                .then(async () => {
                    if (cancelled) return;
                    setClient(onlineClient);
                    setIsConnecting(false);
                    if (pendingInviteCode) {
                        const codeToJoin = pendingInviteCode;
                        setPendingInviteCode(null);
                        try {
                            await onlineClient.joinRoom(codeToJoin);
                        } catch (joinErr) {
                            dispatch(showSnackbar({
                                message: joinErr?.message || translateRef.current('mode.onlineConnectFailed'),
                                severity: 'warning',
                            }));
                        }
                    }
                })
                .catch((error) => {
                    if (cancelled) return;
                    onlineClient.disconnect();
                    setIsConnecting(false);
                    setClient(null);
                    setGameMode(null);
                    dispatch(showSnackbar({
                        message: error?.message || translateRef.current('mode.onlineConnectFailed'),
                        severity: 'error',
                    }));
                });
        }
        return () => {
            cancelled = true;
        };
    }, [gameMode, store, dispatch, handleExitToMainMenu, setLanguage, pendingInviteCode]);

    useEffect(() => {
        if (!client || !pendingSave) return;
        setPendingSave(null);
        client.loadSavedGame(pendingSave).then(() => {
            dispatch(showSnackbar({ message: translateRef.current('save.loaded'), severity: 'success' }));
        }).catch((error) => {
            dispatch(showSnackbar({ message: error.message || String(error), severity: 'error' }));
            setGameMode(null);
            setClient(null);
        });
    }, [client, pendingSave, dispatch]);

    const handleLoadSlotFromMenu = useCallback(async (slotId) => {
        const slot = await getSaveSlot(slotId);
        if (!slot?.payload?.game) throw new Error('存档不存在或已经损坏。');
        setPendingSave(slot.payload);
        setGameMode('local');
    }, []);

    return (
        <GameContext.Provider value={client}>
            {client && <GameLoopController />}
            {!gameMode ? (
                <ModeSelectionScreen
                    onSetMode={setGameMode}
                    onLoadSlot={handleLoadSlotFromMenu}
                    isConnecting={isConnecting}
                />
            ) : client ? (
                <TerritoryGeometryProvider>
                    <AppRouter />
                </TerritoryGeometryProvider>
            ) : (
                <Box className="sh-backdrop-stage" sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                    <Stack alignItems="center" spacing={2}>
                        <CircularProgress />
                        <Typography>{isConnecting ? t('mode.connecting') : t('mode.initializing')}</Typography>
                    </Stack>
                </Box>
            )}
        </GameContext.Provider>
    );
}
