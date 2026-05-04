/**
 * @file GameProvider.jsx
 * @description (重构) 应用的顶层提供者，现已集成新的TerritoryGeometryProvider。
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useStore, useDispatch } from "react-redux";
import { LocalGameClient } from "../services/client/LocalGameClient.js";
import { AIServiceController } from "../services/AIServiceController.js";
import GameLoopController from "../services/GameLoopController.js";
import AppRouter from "./AppRouter.jsx";
import { GameContext } from "./GameContext.jsx";
import { I18nProvider, useI18n } from "../i18n/I18nContext.jsx";
import { TerritoryGeometryProvider } from "./TerritoryGeometryContext.jsx";
import { Box, Button, CircularProgress, Container, Grid, Paper, Stack, Typography } from '@mui/material';
import ComputerIcon from '@mui/icons-material/Computer';
import GroupsIcon from '@mui/icons-material/Groups';
import { showSnackbar } from '../store/uiSlice.js';
import LanguageSwitcher from '../components/LanguageSwitcher.jsx';
import SaveLoadDialog from '../components/SaveLoadDialog.jsx';
import { readSaveSlots } from '../services/saveGameStorage.js';

// 模式选择UI组件
const ModeSelectionScreen = ({ onSetMode, onLoadSlot, isConnecting }) => {
    const { t } = useI18n();
    const [loadOpen, setLoadOpen] = useState(false);
    const [hasSaves, setHasSaves] = useState(false);

    useEffect(() => {
        setHasSaves(Object.values(readSaveSlots()).some((slot) => Boolean(slot.payload)));
    }, []);

    return (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', p: 2 }}>
            <Container maxWidth="md">
                <Paper elevation={6} sx={{ p: { xs: 3, md: 5 }, textAlign: 'center', position: 'relative' }}>
                    <Box sx={{ position: 'absolute', right: 20, top: 20 }}>
                        <LanguageSwitcher />
                    </Box>
                    <Typography variant="h2" component="h1" gutterBottom color="primary.main">{t('mode.title')}</Typography>
                    <Typography variant="h5" color="text.secondary" sx={{ mb: 5 }}>{t('mode.subtitle')}</Typography>
                    <Grid container spacing={4} justifyContent="center">
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Button fullWidth variant="outlined" color="primary" onClick={() => onSetMode('local')} sx={{ p: 3, height: '100%', flexDirection: 'column' }}>
                                <Stack spacing={1} alignItems="center">
                                    <ComputerIcon sx={{ fontSize: 40 }} />
                                    <Typography variant="h4">{t('mode.local')}</Typography>
                                    <Typography variant="body1" color="text.secondary">{t('mode.localDescription')}</Typography>
                                </Stack>
                            </Button>
                        </Grid>
                        <Grid size={{ xs: 12, md: 6 }}>
                            <Button fullWidth variant="outlined" color="secondary" onClick={() => onSetMode('online')} disabled sx={{ p: 3, height: '100%', flexDirection: 'column' }}>
                                <Stack spacing={1} alignItems="center">
                                    <GroupsIcon sx={{ fontSize: 40 }} />
                                    <Typography variant="h4">{isConnecting ? t('mode.connecting') : t('mode.online')}</Typography>
                                    {isConnecting && <CircularProgress size={24} sx={{ mt: 1 }} color="inherit" />}
                                    <Typography variant="body1" color="text.secondary">{t('mode.onlineDisabledDescription')}</Typography>
                                </Stack>
                            </Button>
                        </Grid>
                    </Grid>
                    <Stack direction="row" justifyContent="center" sx={{ mt: 3 }}>
                        <Button
                            variant="contained"
                            disabled={!hasSaves}
                            onClick={() => setLoadOpen(true)}
                        >
                            {t('save.continueGame')}
                        </Button>
                    </Stack>
                    <SaveLoadDialog
                        open={loadOpen}
                        mode="load"
                        onClose={() => setLoadOpen(false)}
                        onLoad={(slotId) => onLoadSlot(slotId)}
                    />
                </Paper>
            </Container>
        </Box>
    );
};

export function GameProvider() {
    return (
        <I18nProvider>
            <GameProviderContent />
        </I18nProvider>
    );
}

function GameProviderContent() {
    const [gameMode, setGameMode] = useState(null); // 'local' or 'online'
    const [isConnecting, setIsConnecting] = useState(false);
    const [client, setClient] = useState(null);
    const store = useStore();
    const dispatch = useDispatch();
    const { t, language, setLanguage } = useI18n();
    const translateRef = useRef(t);
    const [pendingLoadSlotId, setPendingLoadSlotId] = useState(null);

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
        let newClient = null;
        if (gameMode === 'local') {
            newClient = new LocalGameClient(store.dispatch, store.getState, {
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
        if (!client || !pendingLoadSlotId) {
            return;
        }

        try {
            client.loadSavedGame(pendingLoadSlotId);
            dispatch(showSnackbar({ message: translateRef.current('save.loaded'), severity: 'success' }));
        } catch (error) {
            dispatch(showSnackbar({ message: error.message || String(error), severity: 'error' }));
            setGameMode(null);
            setClient(null);
        } finally {
            setPendingLoadSlotId(null);
        }
    }, [client, pendingLoadSlotId, dispatch]);

    const handleLoadSlotFromMenu = useCallback((slotId) => {
        setPendingLoadSlotId(slotId);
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
                <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
                    <Stack alignItems="center" spacing={2}><CircularProgress /><Typography>{t('mode.initializing')}</Typography></Stack>
                </Box>
            )}
        </GameContext.Provider>
    );
}
