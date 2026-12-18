/* src/components/GameView.jsx */
import React from 'react';
import { useSelector } from 'react-redux';
import { selectGameData } from '../store/selectors';
import { selectHistory } from '../store/historySlice';
import { useGameSnapshots } from '../hooks/useGameSnapshots';
import { useI18n } from '../i18n/I18nContext.jsx';
import GameMap from './GameMap';
import InfoPanel from './InfoPanel';
import EventLogPanel from './EventLogPanel';
import MapControls from './MapControls';
import { Box, Paper, Typography, useTheme, Alert, Fade, LinearProgress } from '@mui/material';
import LanguageSwitcher from './LanguageSwitcher.jsx';

function GameView() {
    useGameSnapshots();
    const theme = useTheme();
    const { t } = useI18n();

    const liveGameData = useSelector(selectGameData);
    const { snapshots, viewingTurn } = useSelector(selectHistory);

    const displayedData = (viewingTurn === -1 || viewingTurn >= snapshots.length)
        ? liveGameData
        : snapshots[viewingTurn];

    if (!displayedData) return (
        <Box sx={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default' }}>
            <LinearProgress sx={{ width: '20%' }} />
        </Box>
    );

    const {
        log,
        factions,
        turn,
        winner,
        gameStatus,
        activeCrisis,
        aiStates = {},
        operations = {},
        worldEvents = [],
    } = displayedData;
    const turnNumber = turn?.number || turn || 0;
    const phase = typeof turn === 'object' && turn?.phase ? turn.phase : 'realtime';
    const phaseLabel = t(`game.phase.${phase}`);
    const thinkingAiCount = Object.values(aiStates).filter((aiState) => aiState.status === 'thinking').length;
    const activeOperationCount = Object.values(operations).filter((operation) =>
        operation.status === 'running' || operation.status === 'queued'
    ).length;

    // HUD 风格面板
    const hudPanelStyle = {
        position: 'absolute',
        top: 20,
        bottom: 20,
        width: 400, // 稍微加宽以容纳更多信息
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        zIndex: 10,
        backgroundColor: 'rgba(10, 14, 20, 0.82)',
        // 顶部彩色线条装饰
        borderTop: '2px solid',
        borderColor: 'primary.main',
        borderRadius: 0, // 直角设计更符合科幻感
        // 底部倒角 (使用 clip-path 模拟)
        clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 20px), calc(100% - 20px) 100%, 0 100%)',
        boxShadow: '0 16px 36px rgba(0,0,0,0.42)',
    };

    return (
        <Box className="game-shell" sx={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', bgcolor: 'background.default' }}>

            {/* 1. 底层：全屏地图 */}
            <Box sx={{ position: 'absolute', inset: 0, zIndex: 1 }}>
                <GameMap data={displayedData} />
            </Box>

            <Box
                key={`${turnNumber}-${phase}-${thinkingAiCount}-${activeOperationCount}`}
                className="game-status-strip"
                sx={{ '--faction-color': '#00e5ff' }}
            >
                <Typography className="game-status-kicker" component="span">
                    {t('game.statusStrip.label')}
                </Typography>
                <Box className="game-status-pill">
                    <span className="game-status-dot" />
                    <Typography component="span" variant="caption">
                        {t('game.statusStrip.turn', { turn: turnNumber })}
                    </Typography>
                </Box>
                <Box className="game-status-pill game-status-pill--wide">
                    <Typography component="span" variant="caption">
                        {t('game.statusStrip.aiThinking', { count: thinkingAiCount })}
                    </Typography>
                </Box>
                <Box className="game-status-pill">
                    <Typography component="span" variant="caption">
                        {phaseLabel}
                    </Typography>
                </Box>
                <Box className="game-status-pill">
                    <Typography component="span" variant="caption">
                        {t('game.statusStrip.ops', { count: activeOperationCount })}
                    </Typography>
                </Box>
            </Box>

            {/* 2. 左侧 HUD：通讯/日志 */}
            <Paper className="game-hud-panel game-hud-panel--left" sx={{ ...hudPanelStyle, left: 20, borderColor: 'secondary.main' }} elevation={0}>
                <Box sx={{ p: 2, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                    <Typography variant="h6" color="secondary.main">{t('game.comms', { turn: turnNumber })}</Typography>
                </Box>
                <Box sx={{ p: 2, flexGrow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    <EventLogPanel
                        factions={factions || {}}
                        log={log || []}
                        turn={turnNumber}
                        worldEvents={worldEvents || []}
                    />
                </Box>
            </Paper>

            {/* 3. 右侧 HUD：指挥/情报 */}
            <Paper className="game-hud-panel game-hud-panel--right" sx={{ ...hudPanelStyle, right: 20, borderColor: 'primary.main' }} elevation={0}>
                <Box sx={{ p: 2, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                    <Box sx={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="h6" color="primary.main">{t('game.commandCenter')}</Typography>
                        <LanguageSwitcher compact />
                    </Box>
                </Box>
                <Box sx={{ p: 2, flexGrow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    <InfoPanel liveGameStatus={gameStatus} />
                </Box>
            </Paper>

            {/* 4. 底部悬浮栏：地图模式切换 */}
            <Box sx={{ position: 'absolute', bottom: 30, left: '50%', transform: 'translateX(-50%)', zIndex: 12 }}>
                <MapControls />
            </Box>

            {/* 5. 顶部：危机横幅 */}
            {activeCrisis && (
                <Fade in={true}>
                    <Box sx={{ position: 'absolute', top: 80, left: '50%', transform: 'translateX(-50%)', zIndex: 20, width: '600px' }}>
                        <Alert
                            variant="filled"
                            severity="error"
                            sx={{
                                border: '1px solid #ff1744',
                                bgcolor: 'rgba(213, 0, 0, 0.9)',
                                boxShadow: '0 0 20px rgba(255, 23, 68, 0.5)',
                                '& .MuiAlert-icon': { fontSize: 30 }
                            }}
                        >
                            <Typography variant="h6" fontWeight="bold">{t('game.globalCrisis', { name: activeCrisis.name })}</Typography>
                            <Typography variant="body2">{activeCrisis.description}</Typography>
                            <Typography variant="caption" sx={{ mt: 1, display: 'block', opacity: 0.8 }}>{t('game.crisisDuration', { duration: activeCrisis.duration })}</Typography>
                        </Alert>
                    </Box>
                </Fade>
            )}

            {/* 6. 胜利弹窗 */}
            {winner && (
                <Box sx={{
                    position: 'absolute', inset: 0, zIndex: 1200,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    bgcolor: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(5px)'
                }}>
                    <Paper
                        elevation={24}
                        sx={{
                            p: 8, textAlign: 'center',
                            background: 'linear-gradient(180deg, rgba(0,20,30,0.95) 0%, rgba(0,10,15,0.95) 100%)',
                            border: `1px solid ${theme.palette.primary.main}`,
                            boxShadow: `0 0 50px ${theme.palette.primary.main}80`
                        }}
                    >
                        <Typography variant="h1" sx={{ color: 'primary.main', textShadow: '0 0 20px currentColor', mb: 2 }}>{t('game.victory')}</Typography>
                        <Typography variant="h4" color="text.primary">{t('game.winner', { name: winner.name })}</Typography>
                    </Paper>
                </Box>
            )}
        </Box>
    );
}

export default GameView;
