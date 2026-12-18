/**
 * @file src/components/InfoPanel.jsx
 * @description (修复) 修正了控制逻辑，使用 togglePause action 来控制游戏。
 */

import React, { useState, useEffect, Suspense } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { togglePause } from '@silicon-hegemony/core/store/gameSlice.js';
import { useGameClient } from '../hooks/useGameClient.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { areInfoPanelViewModelsEqual, selectInfoPanelViewModel } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import TimelineScrubber from './TimelineScrubber';
import FactionDetails from './FactionDetails';
import PlayerActionPanel from './PlayerActionPanel';
import SaveLoadDialog from './SaveLoadDialog.jsx';
import { writeSaveSlot } from '@silicon-hegemony/core/services/saveGameStorage.js';
import { Box, Button, Divider, FormControl, InputLabel, MenuItem, Select, Typography, Tabs, Tab, Stack, CircularProgress, Chip, LinearProgress } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SaveIcon from '@mui/icons-material/Save';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import AiControlSwitches from './AiControlSwitches.jsx';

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
    const infoViewModel = useSelector(selectInfoPanelViewModel, areInfoPanelViewModelsEqual);
    const {
        aiStateList,
        factions = {},
        gameStatus,
        hasHumanPlayer,
        hotspots = [],
        diplomacy = { relations: [], activeWarGoals: [], atWarWith: [] },
        latestDecisionRecords,
        operationList,
        recentBattleReports = [],
        simulationDay,
        worldEvents = [],
    } = infoViewModel;
    const isPaused = useSelector(state => state.game.isPaused); // [新增]
    const playerActionDraft = useSelector(state => state.game.view.playerActionDraft);

    const [selectedFactionId, setSelectedFactionId] = useState('');
    const [activeTab, setActiveTab] = useState('global');
    const [saveDialogMode, setSaveDialogMode] = useState(null);
    const displayedActiveTab = hasHumanPlayer || activeTab !== 'command' ? activeTab : 'global';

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

    const handleSaveSlot = async (slotId, name) => {
        const slot = await writeSaveSlot({
            slotId,
            name,
            state: store.getState(),
            language,
            aiConfigurations: gameClient?.getAiConfigurations?.() ?? {},
        });
        dispatch(showSnackbar({ message: t('save.saved'), severity: 'success' }));
        return slot;
    };

    const handleLoadSlot = async (slotId) => {
        await gameClient?.loadSavedGame(slotId);
        dispatch(showSnackbar({ message: t('save.loaded'), severity: 'success' }));
    };

    const handleSaveAndExit = async (slotId, name) => {
        await handleSaveSlot(slotId, name);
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
                    <Tab label={t('info.tabs.diplomacy')} value="diplomacy" id="info-tab-diplomacy" />
                </Tabs>
            </Box>

            <TabPanel value={displayedActiveTab} index="global">
                <Stack spacing={2}>
                    <Box className="game-command-module">
                        <Typography variant="h6" gutterBottom>{t('info.gameControls')}</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            {t('info.realtimeStatus', {
                                day: simulationDay,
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
                    <AiControlSwitches />
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('info.aiStates')}</Typography>
                        <Stack spacing={1}>
                            {aiStateList.map((aiState) => (
                                <Box key={aiState.factionId} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                                    <Typography variant="body2" noWrap>{aiState.factionName ?? factions[aiState.factionId]?.name ?? aiState.factionId}</Typography>
                                    <Chip size="small" label={aiState.status} color={aiState.status === 'thinking' ? 'secondary' : aiState.status === 'ready' ? 'info' : 'default'} />
                                </Box>
                            ))}
                        </Stack>
                    </Box>
                    <Divider />
                                        {/* 空态收成一行：标题与占位文字同行。
                        实测原本每个空区块占 107px，4 个合计 428px（占面板内容 31%），
                        开局时用户要白滚大半个屏幕才能看到有用信息。 */}
                    {latestDecisionRecords.length === 0 ? (
                        <Typography variant="h6">
                            {t('info.aiDecisions')}
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                {t('info.noAiDecisions')}
                            </Typography>
                        </Typography>
                    ) : (
                        <Box>
                            <Typography variant="h6" gutterBottom>{t('info.aiDecisions')}</Typography>
                            <Stack spacing={1}>
                                {latestDecisionRecords.map((record) => (
                                <Box key={record.id} sx={{ border: '1px solid rgba(125,248,255,0.14)', borderRadius: 1, p: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{record.factionName ?? factions[record.factionId]?.name ?? record.factionId}</Typography>
                                        <Chip size="small" label={record.status} />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                                        {record.reasoningSummary || t('info.noReasoning')}
                                    </Typography>
                                    <Typography variant="caption" color="primary.light" sx={{ display: 'block', mt: 0.5 }}>
                                        {t('info.admissionSummary', {
                                            accepted: record.acceptedCount ?? 0,
                                            deferred: record.deferredCount ?? 0,
                                            rejected: record.rejectedCount ?? 0,
                                        })}
                                    </Typography>
                                </Box>
                            ))}
                            </Stack>
                        </Box>
                    )}
                    <Divider />
                                        {/* 空态收成一行：标题与占位文字同行。
                        实测原本每个空区块占 107px，4 个合计 428px（占面板内容 31%），
                        开局时用户要白滚大半个屏幕才能看到有用信息。 */}
                    {hotspots.length === 0 ? (
                        <Typography variant="h6">
                            {t('info.hotspots')}
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                {t('info.noHotspots')}
                            </Typography>
                        </Typography>
                    ) : (
                        <Box>
                            <Typography variant="h6" gutterBottom>{t('info.hotspots')}</Typography>
                            <Stack spacing={1}>
                                {hotspots.slice(0, 6).map((hotspot) => (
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
                    )}
                    <Divider />
                                        {/* 空态收成一行：标题与占位文字同行。
                        实测原本每个空区块占 107px，4 个合计 428px（占面板内容 31%），
                        开局时用户要白滚大半个屏幕才能看到有用信息。 */}
                    {operationList.length === 0 ? (
                        <Typography variant="h6">
                            {t('info.operations')}
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                {t('info.noOperations')}
                            </Typography>
                        </Typography>
                    ) : (
                        <Box>
                            <Typography variant="h6" gutterBottom>{t('info.operations')}</Typography>
                            <Stack spacing={1}>
                                {operationList.map((operation) => (
                                <Box key={operation.id} sx={{ border: '1px solid rgba(255,255,255,0.12)', borderRadius: 1, p: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{operation.type}</Typography>
                                        <Chip size="small" label={operation.status} />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                        {operation.objective || operation.factionName || factions[operation.factionId]?.name || operation.factionId}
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
                    )}
                    <Divider />
                                        {/* 空态收成一行：标题与占位文字同行。
                        实测原本每个空区块占 107px，4 个合计 428px（占面板内容 31%），
                        开局时用户要白滚大半个屏幕才能看到有用信息。 */}
                    {recentBattleReports.length === 0 ? (
                        <Typography variant="h6">
                            {t('info.battleReports')}
                            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                {t('info.noBattleReports')}
                            </Typography>
                        </Typography>
                    ) : (
                        <Box>
                            <Typography variant="h6" gutterBottom>{t('info.battleReports')}</Typography>
                            <Stack spacing={1}>
                                {recentBattleReports.map((report) => (
                                <Box key={report.eventId} sx={{ border: '1px solid rgba(255,255,255,0.12)', borderRadius: 1, p: 1 }}>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                        <Typography variant="body2" noWrap>{report.title}</Typography>
                                        <Chip
                                            color={report.captured ? 'success' : report.retreated ? 'warning' : 'default'}
                                            label={report.captured ? t('info.battleCaptured') : report.retreated ? t('info.battleRetreated') : t('info.battleEngaged')}
                                            size="small"
                                        />
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                        {t('info.battleStats', {
                                            damageDealt: report.damageDealt,
                                            damageTaken: report.damageTaken,
                                            hits: report.hits,
                                            misses: report.misses,
                                            shots: report.shotsFired,
                                        })}
                                    </Typography>
                                    {report.summary ? (
                                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                            {report.summary}
                                        </Typography>
                                    ) : null}
                                </Box>
                            ))}
                            </Stack>
                        </Box>
                    )}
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
                    <HistoryChart />
                </Suspense>
            </TabPanel>

            <TabPanel value={displayedActiveTab} index="diplomacy">
                <Stack spacing={2}>
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('diplomacy.relations')}</Typography>
                        {diplomacy.relations.length === 0 ? (
                            <Typography variant="body2" color="text.secondary">{t('diplomacy.noRelations')}</Typography>
                        ) : diplomacy.relations.map((relation) => (
                            <Box key={relation.factionId} sx={{ mb: 1 }}>
                                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                    <Typography variant="body2" noWrap>{relation.factionName}</Typography>
                                    <Chip
                                        size="small"
                                        label={t(`diplomacy.state.${relation.state}`)}
                                        color={relation.atWar ? 'error' : relation.state === 'ceasefire' ? 'info' : 'default'}
                                    />
                                </Stack>
                                {/* 紧张度条：让"离战争有多近"一眼可见 */}
                                <LinearProgress
                                    variant="determinate"
                                    value={relation.tension}
                                    color={relation.tension >= 45 ? 'error' : relation.tension >= 20 ? 'warning' : 'primary'}
                                    sx={{ height: 4, borderRadius: 1, mt: 0.5 }}
                                />
                            </Box>
                        ))}
                    </Box>
                    <Divider />
                    <Box>
                        <Typography variant="h6" gutterBottom>{t('diplomacy.warGoals')}</Typography>
                        {diplomacy.activeWarGoals.length === 0 ? (
                            <Typography variant="body2" color="text.secondary">{t('diplomacy.noWarGoals')}</Typography>
                        ) : diplomacy.activeWarGoals.map((goal) => (
                            <Box key={goal.id} sx={{ border: '1px solid rgba(125,248,255,0.14)', borderRadius: 1, p: 1, mb: 1 }}>
                                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                    <Typography variant="body2">
                                        {t(`diplomacy.goalType.${goal.type}`)}{goal.opponentName ? ` · ${goal.opponentName}` : ''}
                                    </Typography>
                                    <Chip
                                        size="small"
                                        label={t(`diplomacy.role.${goal.role}`)}
                                        color={goal.role === 'attacker' ? 'warning' : 'info'}
                                    />
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={goal.progress}
                                    color={goal.satisfied ? 'success' : 'primary'}
                                    sx={{ height: 6, borderRadius: 1, mt: 0.5 }}
                                />
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                                    {t('diplomacy.goalProgress', { controlled: goal.controlledCount, total: goal.targetCount, percent: goal.progress })}
                                </Typography>
                            </Box>
                        ))}
                    </Box>
                </Stack>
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
