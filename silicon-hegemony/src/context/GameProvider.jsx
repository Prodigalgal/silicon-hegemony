import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useStore } from 'react-redux';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { LocalGameClient } from '@silicon-hegemony/core/services/client/LocalGameClient.js';
import { getSaveSlot } from '@silicon-hegemony/core/services/saveGameStorage.js';
import { AIServiceController } from '@silicon-hegemony/core/services/AIServiceController.js';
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

    const handleExitToMainMenu = useCallback(() => {
        setClient(null);
        setGameMode(null);
        setIsConnecting(false);
    }, []);

    useEffect(() => {
        if (gameMode === 'local') {
            const newClient = new LocalGameClient(store.dispatch, store.getState, {
                onExitToMainMenu: handleExitToMainMenu,
                onLoadLanguage: setLanguage,
            });
            setClient(newClient);
        } else if (gameMode === 'online') {
            dispatch(showSnackbar({ message: translateRef.current('mode.onlineDisabledDescription'), severity: 'info' }));
            setGameMode(null);
            setIsConnecting(false);
        }
    }, [gameMode, store, dispatch, handleExitToMainMenu, setLanguage]);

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
                <ModeSelectionScreen onSetMode={setGameMode} onLoadSlot={handleLoadSlotFromMenu} isConnecting={isConnecting} />
            ) : client ? (
                <TerritoryGeometryProvider>
                    <AppRouter />
                </TerritoryGeometryProvider>
            ) : (
                <Box className="sh-backdrop-stage" sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                    <Stack alignItems="center" spacing={2}>
                        <CircularProgress />
                        <Typography>{t('mode.initializing')}</Typography>
                    </Stack>
                </Box>
            )}
        </GameContext.Provider>
    );
}
