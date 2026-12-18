/**
 * @file src/components/InfoPanel.jsx
 * @description (修复) 修正了控制逻辑，使用 togglePause action 来控制游戏。
 */

import React, { useState, useEffect, Suspense } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { selectGameData, selectHasHumanPlayer } from '../store/selectors';
import { togglePause } from '../store/gameSlice';
import { useGameClient } from '../hooks/useGameClient.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { selectHistory } from '../store/historySlice';
import TimelineScrubber from './TimelineScrubber';
import FactionDetails from './FactionDetails';
import PlayerActionPanel from './PlayerActionPanel';
import SaveLoadDialog from './SaveLoadDialog.jsx';
import { writeSaveSlot } from '../services/saveGameStorage.js';
import { Box, Button, Divider, FormControl, InputLabel, MenuItem, Select, Typography, Tabs, Tab, Stack, CircularProgress, Chip } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SaveIcon from '@mui/icons-material/Save';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import { showSnackbar } from '../store/uiSlice.js';

// 懒加载 HistoryChart 组件
const HistoryChart = React.lazy(() => import('./HistoryChart'));

function TabPanel(props) {
    const { children, value, index, ...other } = props;
    return (
        <div
            className="game-info-tab-panel"
            role="tabpanel" hidden={value !== index}
            id={`info-tabpanel-${index}`} aria-labelledby={`info-tab-${index}`}
            {...other}
            style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
            {value === index && (
                <Box sx={{ pt: 3, flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'auto', px: 1 }}>
                    {children}
                </Box>
            )}
        </div>
    );
}

function InfoPanel({ liveGameStatus }) {
    const gameClient = useGameClient();
    const dispatch = useDispatch(); // [新增]
    const store = useStore();
    const { t, language } = useI18n();
    const { snapshots } = useSelector(selectHistory);
    const gameData = useSelector(selectGameData);
    const hasHumanPlayer = useSelector(selectHasHumanPlayer);
    const {
        factions = {},
        gameStatus,
        simulationTimeMs = 0,
        operations = {},
        aiStates = {},
        aiDecisionRecords = {},
        hotspots = [],
        worldEvents = [],
    } = gameData || {};
    const isPaused = useSelector(state => state.game.isPaused); // [新增]
    const playerActionDraft = useSelector(state => state.game.view.playerActionDraft);

    const [selectedFactionId, setSelectedFactionId] = useState('');
    const [activeTab, setActiveTab] = useState('global');
    const [saveDialogMode, setSaveDialogMode] = useState(null);
    const displayedActiveTab = hasHumanPlayer || activeTab !== 'command' ? activeTab : 'global';
    const operationList = Object.values(operations)
        .filter((operation) => operation.status === 'running' || operation.status === 'queued')
        .slice(0, 8);
    const aiStateList = Object.values(aiStates)
        .filter((aiState) => !factions[aiState.factionId]?.isHuman)
        .slice(0, 8);
    const latestDecisionRecords = Object.values(aiDecisionRecords)
        .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0))
        .slice(0, 4);

    useEffect(() => {
        const factionList = Object.values(factions || {});
        if (factionList.length > 0 && !selectedFactionId) {
            setSelectedFactionId(factionList[0].id);
        }
    }, [factions, selectedFactionId]);

    useEffect(() => {
        if (playerActionDraft && hasHumanPlayer) {
            setActiveTab('command');
        }
    }, [hasHumanPlayer, playerActionDraft]);

    useEffect(() => {
        if (!hasHumanPlayer && activeTab === 'command') {
            setActiveTab('global');
        }
    }, [activeTab, hasHumanPlayer]);

    const handlePauseToggle = () => {
        console.log("[日志][InfoPanel] 用户切换暂停状态。");
        dispatch(togglePause());
    };

    const handleReset = () => {
        gameClient?.resetGame();
    };

    const handleSaveSlot = (slotId, name) => {
        const slot = writeSaveSlot({
            slotId,
            name,
            state: store.getState(),
            language,
            aiConfigurations: gameClient?.getAiConfigurations?.() ?? {},
        });
        dispatch(showSnackbar({ message: t('save.saved'), severity: 'success' }));
        return slot;
    };

    const handleLoadSlot = (slotId) => {
        gameClient?.loadSavedGame(slotId);
        dispatch(showSnackbar({ message: t('save.loaded'), severity: 'success' }));
    };

    const handleSaveAndExit = (slotId, name) => {
        handleSaveSlot(slotId, name);
        gameClient?.exitToMainMenu();
    };

    const handleTabChange = (event, newValue) => setActiveTab(newValue);

    return (
        <Box className="game-info-panel" sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <Box sx={{ borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                <Tabs value={displayedActiveTab} onChange={handleTabChange} aria-label="info panel tabs" variant="fullWidth">
                    <Tab label={t('info.tabs.global')} value="global" id="info-tab-global" />
                    {hasHumanPlayer ? (
                        <Tab label={t('info.tabs.command')} value="command" id="info-tab-command" />
                    ) : null}
                    <Tab label={t('info.tabs.chart')} value="chart" id="info-tab-chart" />
                    <Tab label={t('info.tabs.faction')} value="faction" id="info-tab-faction" />
                </Tabs>
            </Box>

            <TabPanel value={displayedActiveTab} index="global">
                <Stack spacing={3}>
                    <Box className="game-command-module">
                        <Typography variant="h6" gutterBottom>{t('info.gameControls')}</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            {t('info.realtimeStatus', {
                                day: Math.floor(simulationTimeMs / 60000) + 1,
                                status: gameStatus,
                            })}
                        </Typography>
                        <Stack direction="row" spacing={1} justifyContent="space-between" flexWrap="wrap">
                            {/* [核心修复] 按钮逻辑现在基于 isPaused 状态 */}
                            <Button
                                variant="contained"
                                onClick={handlePauseToggle}
                                color={isPaused ? "success" : "warning"}
                                startIcon={isPaused ? <PlayArrowIcon /> : <PauseIcon />}
                                disabled={liveGameStatus === 'setup' || liveGameStatus === 'finished'}
                                sx={{ minWidth: '100px' }}
                            >
                                {isPaused ? t('common.continue') : t('info.pause')}
                            </Button>

                            <Button
                                variant="outlined"
                                color="error"
                                onClick={handleReset}
                                startIcon={<RestartAltIcon />}
                            >
                                {t('common.reset')}
                            </Button>
                        </Stack>
                        <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mt: 1 }}>
                            <Button
                                variant="outlined"
                                startIcon={<SaveIcon />}
                                onClick={() => setSaveDialogMode('save')}
                            >
                                {t('save.saveGame')}
                            </Button>
                            <Button
                                variant="outlined"
                                startIcon={<FolderOpenIcon />}
                                onClick={() => setSaveDialogMode('load')}
                            >
                                {t('save.loadGame')}
                            </Button>
                            <Button
                                variant="outlined"
                                color="warning"
                                startIcon={<ExitToAppIcon />}
                                onClick={() => setSaveDialogMode('exit')}
                            >
                                {t('save.exitGame')}
                            </Button>
                        </Stack>
                        <SaveLoadDialog
                            open={Boolean(saveDialogMode)}
                            mode={saveDialogMode ?? 'load'}
                            onClose={() => setSaveDialogMode(null)}
                            onLoad={handleLoadSlot}
                            onSave={saveDialogMode === 'exit' ? handleSaveAndExit : handleSaveSlot}
                        />
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.aiStates')}</Typography>
                        <Stack spacing={1}>
                            {aiStateList.map((aiState) => (
                                <Box key={aiState.factionId} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                                    <Typography variant="body2" noWrap>{factions[aiState.factionId]?.name ?? aiState.factionId}</Typography>
                                    <Chip size="small" label={aiState.status} color={aiState.status === 'thinking' ? 'secondary' : aiState.status === 'ready' ? 'info' : 'default'} />
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.aiDecisions')}</Typography>
                        <Stack spacing={1}>
                            {latestDecisionRecords.length === 0 ? (
                                <Typography variant="body2" color="text.secondary">{t('info.noAiDecisions')}</Typography>
                            ) : latestDecisionRecords.map((record) => (
                                <Box key={record.id} sx={{ border: '1px solid rgba(125,248,255,0.14)', borderRadius: 1, p: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{factions[record.factionId]?.name ?? record.factionName ?? record.factionId}</Typography>
                                        <Chip size="small" label={record.status} />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                                        {record.reasoningSummary || t('info.noReasoning')}
                                    </Typography>
                                    <Typography variant="caption" color="primary.light" sx={{ display: 'block', mt: 0.5 }}>
                                        {t('info.admissionSummary', {
                                            accepted: record.accepted?.length ?? 0,
                                            deferred: record.deferred?.length ?? 0,
                                            rejected: record.rejected?.length ?? 0,
                                        })}
                                    </Typography>
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.hotspots')}</Typography>
                        <Stack spacing={1}>
                            {hotspots.length === 0 ? (
                                <Typography variant="body2" color="text.secondary">{t('info.noHotspots')}</Typography>
                            ) : hotspots.slice(0, 6).map((hotspot) => (
                                <Box key={hotspot.id} sx={{ borderLeft: '3px solid rgba(255,213,79,0.76)', pl: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{hotspot.title}</Typography>
                                        <Chip size="small" label={Math.round(hotspot.score ?? 0)} />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary">
                                        {hotspot.summary || hotspot.category}
                                    </Typography>
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.operations')}</Typography>
                        <Stack spacing={1}>
                            {operationList.length === 0 ? (
                                <Typography variant="body2" color="text.secondary">{t('info.noOperations')}</Typography>
                            ) : operationList.map((operation) => (
                                <Box key={operation.id} sx={{ border: '1px solid rgba(255,255,255,0.12)', borderRadius: 1, p: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{operation.type}</Typography>
                                        <Chip size="small" label={operation.status} />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                        {operation.objective || factions[operation.factionId]?.name || operation.factionId}
                                    </Typography>
                                    {operation.riskSummary ? (
                                        <Typography variant="caption" color="warning.light" sx={{ display: 'block' }}>
                                            {operation.riskSummary}
                                        </Typography>
                                    ) : null}
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.worldEvents')}</Typography>
                        <Stack spacing={1}>
                            {worldEvents.slice(0, 6).map((event) => (
                                <Box key={event.id}>
                                    <Typography variant="body2">{event.title}</Typography>
                                    <Typography variant="caption" color="text.secondary">{event.summary}</Typography>
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.history')}</Typography>
                        <TimelineScrubber />
                    </Box>
                </Stack>
            </TabPanel>

            {hasHumanPlayer ? (
                <TabPanel value={displayedActiveTab} index="command">
                    <PlayerActionPanel />
                </TabPanel>
            ) : null}

            <TabPanel value={displayedActiveTab} index="chart">
                <Suspense fallback={<Box sx={{display: 'flex', justifyContent: 'center', p: 4}}><CircularProgress /><Typography sx={{ml: 2}}>{t('info.loadingChart')}</Typography></Box>}>
                    <HistoryChart snapshots={snapshots} />
                </Suspense>
            </TabPanel>

            <TabPanel value={displayedActiveTab} index="faction">
                <Stack spacing={2}>
                    <FormControl fullWidth size="small">
                        <InputLabel>{t('info.viewFaction')}</InputLabel>
                        <Select
                            value={selectedFactionId}
                            label={t('info.viewFaction')}
                            onChange={(e) => setSelectedFactionId(e.target.value)}
                            disabled={Object.keys(factions || {}).length === 0}
                        >
                            {Object.values(factions || {}).map(f => (
                                <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <FactionDetails selectedFactionId={selectedFactionId} />
                </Stack>
            </TabPanel>

        </Box>
    );
}

export default InfoPanel;
