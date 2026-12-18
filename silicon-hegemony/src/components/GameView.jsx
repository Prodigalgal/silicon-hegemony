import React from 'react';
import { useSelector } from 'react-redux';
import { Alert, Box, Fade, LinearProgress, Paper, Typography } from '@mui/material';
import {
    areEventLogViewModelsEqual,
    areGameShellViewModelsEqual,
    selectEventLogViewModel,
    selectGameShellViewModel,
} from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { areGameMapViewModelsEqual, selectDisplayedGameMapViewModel } from '@silicon-hegemony/core/store/renderSnapshotSelectors.js';
import { useGameSnapshots } from '../hooks/useGameSnapshots.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import GameMap from './GameMap.jsx';
import MapControls from './MapControls.jsx';
import SandboxToolbar from './SandboxToolbar.jsx';
import TopCommandBar from './hud/TopCommandBar.jsx';
import LeftCommsDrawer from './hud/LeftCommsDrawer.jsx';
import RightCommandDrawer from './hud/RightCommandDrawer.jsx';
import { selectMapThemeMode } from '@silicon-hegemony/core/store/uiSlice.js';

export default function GameView() {
    useGameSnapshots();
    const { t } = useI18n();
    const toolbarHostRef = React.useRef(null);
    const shellRef = React.useRef(null);
    const [leftDrawerOpen, setLeftDrawerOpen] = React.useState(false);
    const [rightDrawerOpen, setRightDrawerOpen] = React.useState(true);

    const shellViewModel = useSelector(selectGameShellViewModel, areGameShellViewModelsEqual);
    const eventLogViewModel = useSelector(selectEventLogViewModel, areEventLogViewModelsEqual);
    const mapThemeMode = useSelector(selectMapThemeMode);
    const { activeCrisis, gameStatus, isReady, turnNumber, winner } = shellViewModel;

    React.useEffect(() => {
        const host = toolbarHostRef.current;
        const shell = shellRef.current;
        if (!host || !shell || typeof ResizeObserver === 'undefined') {
            return undefined;
        }
        const publish = () => {
            const height = Math.round(host.getBoundingClientRect().height);
            shell.style.setProperty('--game-toolbar-stack-h', `${height}px`);
        };
        publish();
        const observer = new ResizeObserver(publish);
        observer.observe(host);
        return () => observer.disconnect();
    }, [isReady]);

    if (!isReady) {
        return (
            <Box sx={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default' }}>
                <LinearProgress sx={{ width: '24%', borderRadius: 2 }} />
            </Box>
        );
    }

    const dockOffsetLeft = leftDrawerOpen && !rightDrawerOpen
        ? 'calc(50% + 170px)'
        : (!leftDrawerOpen && rightDrawerOpen ? 'calc(50% - 190px)' : '50%');
    const dockMaxWidth = `calc(100vw - ${(leftDrawerOpen ? 368 : 28) + (rightDrawerOpen ? 408 : 28)}px)`;

    return (
        <Box
            ref={shellRef}
            className="game-shell"
            data-map-theme={mapThemeMode}
            sx={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', bgcolor: 'background.default' }}
        >
            <Box sx={{ position: 'absolute', inset: 0, zIndex: 1 }}>
                <LiveGameMap />
            </Box>

            <TopCommandBar
                shellViewModel={shellViewModel}
                leftOpen={leftDrawerOpen}
                rightOpen={rightDrawerOpen}
                onToggleLeft={() => setLeftDrawerOpen((prev) => !prev)}
                onToggleRight={() => setRightDrawerOpen((prev) => !prev)}
            />

            <LeftCommsDrawer
                isOpen={leftDrawerOpen}
                onClose={() => setLeftDrawerOpen(false)}
                turnNumber={turnNumber}
                eventLogViewModel={eventLogViewModel}
            />

            <RightCommandDrawer
                isOpen={rightDrawerOpen}
                onClose={() => setRightDrawerOpen(false)}
                gameStatus={gameStatus}
            />

            <Box
                ref={toolbarHostRef}
                className="game-toolbar-dock"
                sx={{
                    left: { xs: '50%', lg: dockOffsetLeft },
                    maxWidth: { xs: 'calc(100vw - 24px)', lg: dockMaxWidth },
                }}
            >
                <SandboxToolbar />
                <MapControls />
            </Box>

            {activeCrisis && (
                <Fade in>
                    <Box sx={{ position: 'absolute', top: 102, left: '50%', transform: 'translateX(-50%)', zIndex: 24, width: { xs: 'calc(100vw - 32px)', sm: 540 } }}>
                        <Alert
                            variant="filled"
                            severity="error"
                            sx={{ borderRadius: '12px', border: '1px solid rgba(251, 113, 133, 0.5)', boxShadow: '0 14px 36px rgba(244, 63, 94, 0.35)' }}
                        >
                            <Typography variant="subtitle1" fontWeight={800}>{t('game.globalCrisis', { name: activeCrisis.name })}</Typography>
                            <Typography variant="body2">{activeCrisis.description}</Typography>
                            <Typography variant="caption" sx={{ mt: 0.5, display: 'block', opacity: 0.9 }}>
                                {t('game.crisisDuration', { duration: activeCrisis.duration })}
                            </Typography>
                        </Alert>
                    </Box>
                </Fade>
            )}

            {winner && (
                <Box sx={{ position: 'absolute', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'rgba(4, 8, 16, 0.84)', backdropFilter: 'blur(8px)' }}>
                    <Paper sx={{ p: 6, textAlign: 'center', borderRadius: '16px', border: '1px solid rgba(56, 189, 248, 0.45)' }}>
                        <Typography variant="h2" color="primary.light" sx={{ mb: 1.5 }}>{t('game.victory')}</Typography>
                        <Typography variant="h5" color="text.primary">{t('game.winner', { name: winner.name })}</Typography>
                    </Paper>
                </Box>
            )}
        </Box>
    );
}

const LiveGameMap = React.memo(function LiveGameMap() {
    const viewModel = useSelector(selectDisplayedGameMapViewModel, areGameMapViewModelsEqual);
    if (!viewModel.data) return null;
    return <GameMap data={viewModel.data} />;
});
