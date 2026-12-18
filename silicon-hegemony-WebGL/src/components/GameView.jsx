import React from 'react';
import { createSelector } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';
import { Alert, Box, Button, Chip, Fade, IconButton, LinearProgress, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import TimelineIcon from '@mui/icons-material/Timeline';
import {
    areEventLogViewModelsEqual,
    areGameShellViewModelsEqual,
    selectEventLogViewModel,
    selectGameShellViewModel,
} from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { areGameMapViewModelsEqual, selectDisplayedGameMapViewModel } from '@silicon-hegemony/core/store/renderSnapshotSelectors.js';
import { summarizeGlobalWars } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getFormationLiveStrength } from '@silicon-hegemony/core/game/formations/formationManagement.js';
import {
    formationSelected,
    playerActionDraftSet,
    setMapMode,
    setPaused,
    simulationSpeedChanged,
    territorySelected,
    togglePause,
} from '@silicon-hegemony/core/store/gameSlice.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import {
    armedBuildSiteKindSet,
    buildBarClosed,
    fogOfWarToggled,
    sandboxToolChanged,
    selectArmedBuildSiteKind,
    selectBuildBarOpen,
    selectFogOfWarEnabled,
    selectMapThemeMode,
    selectSandboxTool,
    showSnackbar,
} from '@silicon-hegemony/core/store/uiSlice.js';
import { computeFactionIntelSuppression } from '@silicon-hegemony/core/game/cognitiveWarfare.js';
import { useGameClient } from '../hooks/useGameClient.js';
import { useAccessibilityPrefs } from '../hooks/useAccessibilityPrefs.js';
import { useGameHotkeys } from '../hooks/useGameHotkeys.js';
import { useGameSnapshots } from '../hooks/useGameSnapshots.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { tacticalAudio } from '../services/tacticalAudio.js';
import GameMap from './GameMap.jsx';
import MapControls from './MapControls.jsx';
import SandboxToolbar from './SandboxToolbar.jsx';
import TopCommandBar from './hud/TopCommandBar.jsx';
import TheaterEventDialog from './hud/TheaterEventDialog.jsx';
import LeftCommsDrawer from './hud/LeftCommsDrawer.jsx';
import RightCommandDrawer from './hud/RightCommandDrawer.jsx';
import SettingsDrawer from './hud/SettingsDrawer.jsx';
import ShortcutsModal from './ui/ShortcutsModal.jsx';
import MatchChronicleModal from './MatchChronicleModal.jsx';
import TimelineScrubber from './TimelineScrubber.jsx';
import OnlineChatBox from './online/OnlineChatBox.jsx';

function areHumanCommandTelemetryEqual(left, right) {
    if (left === right) return true;
    if (!left || !right) return false;
    if (
        left.factionId !== right.factionId
        || left.intelHops !== right.intelHops
        || left.intelSuppressed !== right.intelSuppressed
        || left.needsDoctrine !== right.needsDoctrine
        || left.needsResearch !== right.needsResearch
        || left.pendingProposals !== right.pendingProposals
        || left.staffEnabled !== right.staffEnabled
        || left.idleCorps.length !== right.idleCorps.length
    ) {
        return false;
    }
    for (let i = 0; i < left.idleCorps.length; i += 1) {
        if (
            left.idleCorps[i].id !== right.idleCorps[i].id
            || left.idleCorps[i].territoryId !== right.idleCorps[i].territoryId
        ) {
            return false;
        }
    }
    return true;
}

function areWinnerMetricsEqual(left, right) {
    if (left === right) return true;
    if (!left || !right) return false;
    return left.days === right.days && left.territories === right.territories && left.power === right.power;
}

const selectActiveWarCount = createSelector(
    [
        (state) => state.game?.game?.factions,
        (state) => state.game?.game?.diplomaticTies,
        (state) => state.game?.game?.totalWarSandbox?.diplomacy,
    ],
    (factions, diplomaticTies, sandboxDiplomacy) => (
        factions
            ? summarizeGlobalWars({ factions, diplomaticTies, totalWarSandbox: { diplomacy: sandboxDiplomacy } }).length
            : 0
    ),
);

function GameView() {
    useGameSnapshots();
    const dispatch = useDispatch();
    const gameClient = useGameClient();
    const { t, language } = useI18n();
    const { prefs, toggleMuted } = useAccessibilityPrefs();
    const toolbarHostRef = React.useRef(null);
    const topBarRef = React.useRef(null);
    const shellRef = React.useRef(null);

    const [leftDrawerOpen, setLeftDrawerOpen] = React.useState(false);
    const [rightDrawerOpen, setRightDrawerOpen] = React.useState(true);
    React.useEffect(() => {
        if (window.matchMedia?.('(max-width: 780px)').matches) setRightDrawerOpen(false);
    }, []);
    const showMapInspection = React.useCallback(() => {
        setRightDrawerOpen(false);
        setSandboxTrayOpen(false);
    }, []);
    const [settingsOpen, setSettingsOpen] = React.useState(false);
    const [settingsEntrySection, setSettingsEntrySection] = React.useState(null);
    const [civicInspectionRequest, setCivicInspectionRequest] = React.useState(null);
    const openSettings = React.useCallback((section) => {
        setSettingsEntrySection(section === 'ai' ? 'ai' : null);
        setSettingsOpen(true);
    }, []);
    const requestCivicInspection = React.useCallback(siteId => {
        setCivicInspectionRequest({ siteId });
    }, []);
    const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
    const [chronicleOpen, setChronicleOpen] = React.useState(false);
    const [victoryMinimizedForReplay, setVictoryMinimizedForReplay] = React.useState(false);
    const [sandboxTrayOpen, setSandboxTrayOpen] = React.useState(false);
    const [activeCommandTab, setActiveCommandTab] = React.useState('overview');
    const [dismissedCrisisKey, setDismissedCrisisKey] = React.useState(null);
    const [onlineChatOpen, setOnlineChatOpen] = React.useState(false);
    const [lastSeenChatCount, setLastSeenChatCount] = React.useState(0);

    const roomState = useSelector(selectRoom);
    const isOnline = Boolean(roomState?.isOnline && gameClient?.isOnline);
    const isOnlineHost = Boolean(isOnline && roomState?.isHost);
    const chatCount = roomState?.chatMessages?.length ?? 0;
    const unreadChatCount = onlineChatOpen ? 0 : Math.max(0, chatCount - lastSeenChatCount);

    React.useEffect(() => {
        if (onlineChatOpen) {
            setLastSeenChatCount(chatCount);
        }
    }, [onlineChatOpen, chatCount]);

    const shellViewModel = useSelector(selectGameShellViewModel, areGameShellViewModelsEqual);
    const eventLogViewModel = useSelector(selectEventLogViewModel, areEventLogViewModelsEqual);
    const mapThemeMode = useSelector(selectMapThemeMode);
    const isPaused = useSelector((state) => state.game.isPaused);
    const viewingTurn = useSelector((state) => state.history?.viewingTurn ?? -1);
    const simulationDay = useSelector((state) => state.game.game?.turn?.number ?? 1);
    const simulationSpeed = useSelector((state) => state.game.game?.simulationSpeed ?? 1);
    const selectedTerritory = useSelector((state) => state.game.view.selectedTerritory);
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const selectedFormationIds = useSelector((state) => state.game.view.selectedFormationIds);
    const sandboxTool = useSelector(selectSandboxTool);
    const buildBarOpen = useSelector(selectBuildBarOpen);
    const armedBuildSiteKind = useSelector(selectArmedBuildSiteKind);
    const fogOfWarEnabled = useSelector(selectFogOfWarEnabled);
    const activeWarCount = useSelector(selectActiveWarCount);
    const idleJumpCursorRef = React.useRef(0);
    const humanCommandTelemetry = useSelector((state) => {
        const game = state.game?.game;
        if (!game?.factions) return null;
        const online = Boolean(state.room?.isOnline);
        const onlineFid = state.room?.myFactionId ?? null;
        const human = online
            ? (onlineFid && game.factions[onlineFid]?.isHuman ? game.factions[onlineFid] : null)
            : (Object.values(game.factions).find((f) => f?.isHuman) || null);
        if (!human) return null;
        const entitiesById = game.totalWarSandbox?.entities?.byId || {};
        const ownedEntityIds = game.totalWarSandbox?.entities?.byFactionId?.[human.id] || [];
        const idleCorps = ownedEntityIds
            .map((eid) => entitiesById[eid])
            .filter((e) => e && e.state === 'idle' && !e.missionId && isFormationEntity(e))
            .map((e) => ({ id: e.id, territoryId: e.territoryId, tileId: e.tileId || null, name: e.metadata?.formationName || e.id }));
        const intel = computeFactionIntelSuppression(game, human.id);
        const needsDoctrine = !human.doctrine;
        const needsResearch = !human.technology?.currentResearch;
        const pendingProposals = (game.diplomaticProposals || []).filter((p) => p?.to === human.id).length;
        const staffEnabled = Boolean(game.theaterStaffByFactionId?.[human.id]?.enabled);
        return {
            factionId: human.id,
            idleCorps,
            intelHops: intel.effectiveVisibilityHops,
            intelSuppressed: intel.suppressed,
            needsDoctrine,
            needsResearch,
            pendingProposals,
            staffEnabled,
        };
    }, areHumanCommandTelemetryEqual);
    const winnerMetrics = useSelector((state) => {
        const game = state.game?.game;
        const winId = shellViewModel.winner?.id;
        if (!game || !winId) return null;
        const territories = Object.values(game.territories || {}).filter((item) => item?.owner === winId).length;
        const winnerFaction = game.factions?.[winId];
        let liveStrength = 0;
        let hasLiveFormations = false;
        if (game.campaignMap && game.totalWarSandbox?.entities?.byId) {
            (game.totalWarSandbox.entities.byFactionId?.[winId] || []).forEach((eid) => {
                const entity = game.totalWarSandbox.entities.byId[eid];
                if (!isFormationEntity(entity)) return;
                hasLiveFormations = true;
                liveStrength += getFormationLiveStrength(entity);
            });
        }
        const fallbackArmy = (winnerFaction?.totalArmy?.regulars ?? 0) + (winnerFaction?.totalArmy?.militia ?? 0);
        const power = Math.round(hasLiveFormations ? liveStrength : (winnerFaction?.militaryPower ?? fallbackArmy));
        return {
            days: game.turn?.number ?? 1,
            territories,
            power,
        };
    }, areWinnerMetricsEqual);

    const { activeCrisis, gameStatus, isReady, thinkingAiCount = 0, turnNumber, winner } = shellViewModel;
    const isPlayable = gameStatus !== 'setup' && gameStatus !== 'finished';
    const activeCrisisKey = activeCrisis ? `${activeCrisis.id || activeCrisis.type}:${activeCrisis.startedAtMs ?? ''}` : null;
    const crisisAlertOpen = Boolean(activeCrisis && activeCrisisKey && dismissedCrisisKey !== activeCrisisKey);

    React.useEffect(() => {
        if (!winner && victoryMinimizedForReplay) {
            setVictoryMinimizedForReplay(false);
        }
    }, [winner, victoryMinimizedForReplay]);

    const openCommandTab = React.useCallback((tabKey) => {
        setActiveCommandTab(tabKey);
        setRightDrawerOpen(true);
    }, []);

    const handleToggleMute = React.useCallback(() => {
        const nextMuted = !prefs.soundMuted;
        toggleMuted();
        if (!nextMuted) {
            setTimeout(() => tacticalAudio.playClick(), 0);
        }
    }, [prefs.soundMuted, toggleMuted]);

    const handleJumpNextIdleCorps = React.useCallback(() => {
        const list = humanCommandTelemetry?.idleCorps || [];
        if (list.length === 0) {
            dispatch(showSnackbar({
                message: language === 'en' ? 'All divisions are currently deployed on missions.' : '当前所有主力兵团均已投入任务，暂无闲置部队。',
                severity: 'info',
            }));
            return;
        }
        const idx = idleJumpCursorRef.current % list.length;
        idleJumpCursorRef.current = (idx + 1) % list.length;
        const target = list[idx];
        tacticalAudio.playSelect();
        dispatch(formationSelected(target.id));
        if (target.territoryId) {
            dispatch(territorySelected({ territoryId: target.territoryId, tileId: target.tileId || null }));
            if (typeof window !== 'undefined') {
                window.__siliconHegemonyMapSandboxTools?.focusTerritory?.(target.territoryId, target.tileId || null);
            }
        }
    }, [dispatch, humanCommandTelemetry?.idleCorps, language]);

    const handleToggleFogOfWar = React.useCallback(() => {
        tacticalAudio.playTab();
        dispatch(fogOfWarToggled());
    }, [dispatch]);

    const handleQuickDraftCommand = React.useCallback((actionType) => {
        tacticalAudio.playTab();
        dispatch(playerActionDraftSet({ type: actionType, params: {}, source: 'top_command_bar' }));
        openCommandTab('command');
    }, [dispatch, openCommandTab]);

    const handleHotkeyAction = React.useCallback((action) => {
        switch (action.type) {
            case 'CLOSE_SHORTCUTS':
                tacticalAudio.playClick();
                setShortcutsOpen(false);
                break;
            case 'CLOSE_SETTINGS':
                tacticalAudio.playClick();
                setSettingsOpen(false);
                break;
            case 'CLOSE_CHRONICLE':
                tacticalAudio.playClick();
                setChronicleOpen(false);
                break;
            case 'CLOSE_CRISIS_ALERT':
                tacticalAudio.playClick();
                if (activeCrisisKey) {
                    setDismissedCrisisKey(activeCrisisKey);
                }
                break;
            case 'CLEAR_SANDBOX_TOOL':
                tacticalAudio.playClick();
                dispatch(sandboxToolChanged(null));
                break;
            case 'CLEAR_BUILD_MODE':
                tacticalAudio.playClick();
                if (armedBuildSiteKind) {
                    dispatch(armedBuildSiteKindSet(null));
                } else {
                    dispatch(buildBarClosed());
                }
                break;
            case 'CLEAR_FORMATION':
                tacticalAudio.playClick();
                dispatch(formationSelected(null));
                break;
            case 'CLEAR_TERRITORY':
                tacticalAudio.playClick();
                dispatch(territorySelected(null));
                break;
            case 'CLOSE_SANDBOX_TRAY':
                tacticalAudio.playClick();
                setSandboxTrayOpen(false);
                break;
            case 'CLOSE_RIGHT_DRAWER':
                tacticalAudio.playClick();
                setRightDrawerOpen(false);
                break;
            case 'CLOSE_LEFT_DRAWER':
                tacticalAudio.playClick();
                setLeftDrawerOpen(false);
                break;
            case 'TOGGLE_SHORTCUTS':
                tacticalAudio.playClick();
                setShortcutsOpen((prev) => !prev);
                break;
            case 'TOGGLE_PAUSE':
                if (isPlayable) {
                    if (isOnline) {
                        if (isOnlineHost) {
                            tacticalAudio.playPause(!isPaused);
                            void gameClient.setPaused(!isPaused);
                        }
                    } else {
                        tacticalAudio.playPause(!isPaused);
                        dispatch(togglePause());
                    }
                }
                break;
            case 'SET_SPEED':
                if (isPlayable) {
                    if (isOnline) {
                        if (isOnlineHost) {
                            tacticalAudio.playPause(false);
                            tacticalAudio.playClick();
                            if (isPaused) void gameClient.setPaused(false);
                            void gameClient.setSimulationSpeed(action.speed);
                        }
                    } else {
                        tacticalAudio.playPause(false);
                        tacticalAudio.playClick();
                        if (isPaused) dispatch(setPaused(false));
                        dispatch(simulationSpeedChanged(action.speed));
                    }
                }
                break;
            case 'SET_MAP_MODE':
                tacticalAudio.playTab();
                dispatch(setMapMode(action.mode));
                break;
            case 'TOGGLE_RIGHT_DRAWER':
                tacticalAudio.playTab();
                setRightDrawerOpen((prev) => !prev);
                break;
            case 'OPEN_TAB':
                tacticalAudio.playTab();
                openCommandTab(action.tab);
                break;
            case 'TOGGLE_LEFT_DRAWER':
                tacticalAudio.playTab();
                setLeftDrawerOpen((prev) => !prev);
                break;
            case 'TOGGLE_SANDBOX_TRAY':
                tacticalAudio.playTab();
                setSandboxTrayOpen((prev) => !prev);
                break;
            case 'TOGGLE_CAMERA_PRESET':
                tacticalAudio.playTab();
                if (typeof window !== 'undefined') {
                    window.__siliconHegemonyMapSandboxTools?.toggleCameraPreset?.();
                }
                break;
            case 'TOGGLE_MUTE':
                handleToggleMute();
                break;
            case 'NEXT_IDLE_FORMATION':
                handleJumpNextIdleCorps();
                break;
            case 'TOGGLE_FOG_OF_WAR':
                handleToggleFogOfWar();
                break;
            default:
                break;
        }
    }, [activeCrisisKey, armedBuildSiteKind, dispatch, gameClient, handleJumpNextIdleCorps, handleToggleFogOfWar, handleToggleMute, isOnline, isOnlineHost, isPaused, isPlayable, openCommandTab]);

    useGameHotkeys({
        enabled: isReady,
        context: {
            shortcutsOpen,
            settingsOpen,
            chronicleOpen,
            crisisAlertOpen,
            hasArmedSandboxTool: Boolean(sandboxTool?.entityType || sandboxTool?.kind),
            hasArmedBuildMode: Boolean(armedBuildSiteKind || buildBarOpen),
            hasSelectedFormation: Boolean(selectedFormationId || (selectedFormationIds && selectedFormationIds.length > 0)),
            hasSelectedTerritory: Boolean(selectedTerritory),
            sandboxTrayOpen,
            rightOpen: rightDrawerOpen,
            leftOpen: leftDrawerOpen,
        },
        handlers: { onAction: handleHotkeyAction },
    });

    React.useEffect(() => {
        const host = toolbarHostRef.current;
        const topBar = topBarRef.current;
        const shell = shellRef.current;
        if (!host || !topBar || !shell) return undefined;
        const publish = () => {
            const toolbarHeight = Math.ceil(host.getBoundingClientRect().height);
            const topBarHeight = Math.ceil(topBar.getBoundingClientRect().height);
            shell.style.setProperty('--game-toolbar-stack-h', `${toolbarHeight}px`);
            shell.style.setProperty('--game-topbar-used-h', `${topBarHeight}px`);
        };
        publish();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(publish);
        observer.observe(host);
        observer.observe(topBar);
        return () => observer.disconnect();
    }, [isReady, sandboxTrayOpen]);

    if (!isReady) {
        return (
            <Box sx={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default' }}>
                <LinearProgress sx={{ width: '24%', borderRadius: 2 }} />
            </Box>
        );
    }

    const pausedVisible = (isPaused || gameStatus === 'paused') && isPlayable && !winner;
    const statusText = pausedVisible ? t('game.status.paused') : t('game.status.realtime_running');

    return (
        <Box
            ref={shellRef}
            className="game-shell"
            data-map-theme={mapThemeMode}
            sx={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', bgcolor: 'background.default' }}
        >
            <Box className="sr-only" role="status" aria-live="polite">
                {t('hud.srStatusAnnounce', {
                    status: statusText,
                    day: simulationDay,
                    speed: simulationSpeed,
                })}
            </Box>

            <Box sx={{ position: 'absolute', inset: 0, zIndex: 1 }}>
                <LiveGameMap commandDrawerOpen={rightDrawerOpen} onOpenMapInspection={showMapInspection} civicInspectionRequest={civicInspectionRequest} />
            </Box>

            <TopCommandBar
                barRef={topBarRef}
                shellViewModel={shellViewModel}
                leftOpen={leftDrawerOpen}
                rightOpen={rightDrawerOpen}
                settingsOpen={settingsOpen}
                onlineChatOpen={onlineChatOpen}
                unreadChatCount={unreadChatCount}
                soundMuted={prefs.soundMuted}
                fogOfWarEnabled={fogOfWarEnabled}
                humanCommandTelemetry={humanCommandTelemetry}
                onJumpNextIdleCorps={handleJumpNextIdleCorps}
                onToggleFogOfWar={handleToggleFogOfWar}
                onQuickDraftCommand={handleQuickDraftCommand}
                onOpenDiplomacy={() => openCommandTab('diplomacy')}
                onToggleLeft={() => setLeftDrawerOpen((prev) => !prev)}
                onToggleRight={() => setRightDrawerOpen((prev) => !prev)}
                onToggleOnlineChat={() => setOnlineChatOpen((prev) => !prev)}
                onOpenSettings={openSettings}
                onOpenAiIntel={() => openCommandTab('ai')}
                onOpenOverview={() => openCommandTab('overview')}
                onOpenChronicle={() => {
                    setVictoryMinimizedForReplay(false);
                    setChronicleOpen(true);
                }}
                onToggleShortcuts={() => setShortcutsOpen((prev) => !prev)}
                onToggleMute={handleToggleMute}
                onToggleCrisisAlert={() => {
                    if (!activeCrisisKey) return;
                    setDismissedCrisisKey((prev) => (prev === activeCrisisKey ? null : activeCrisisKey));
                }}
            />

            {pausedVisible && (
                <Box
                    component="button"
                    type="button"
                    data-testid="paused-banner"
                    className="game-paused-banner"
                    disabled={isOnline && !isOnlineHost}
                    onClick={() => {
                        if (isOnline) {
                            if (!isOnlineHost) return;
                            tacticalAudio.playPause(false);
                            void gameClient.setPaused(false);
                        } else {
                            tacticalAudio.playPause(false);
                            dispatch(setPaused(false));
                        }
                    }}
                    sx={{ cursor: isOnline && !isOnlineHost ? 'default' : 'pointer', fontFamily: 'inherit' }}
                >
                    <PauseIcon sx={{ fontSize: 15 }} />
                    <Typography variant="caption" className="sh-mono" fontWeight={700} sx={{ letterSpacing: '0.06em' }}>
                        {t('hud.pauseBanner')}
                    </Typography>
                    {(!isOnline || isOnlineHost) && <PlayArrowIcon sx={{ fontSize: 15 }} />}
                </Box>
            )}

            <LeftCommsDrawer
                isOpen={leftDrawerOpen}
                onClose={() => setLeftDrawerOpen(false)}
                turnNumber={turnNumber}
                eventLogViewModel={eventLogViewModel}
            />

            <RightCommandDrawer
                open={rightDrawerOpen}
                onOpen={() => setRightDrawerOpen(true)}
                onClose={() => setRightDrawerOpen(false)}
                activeTab={activeCommandTab}
                onTabChange={setActiveCommandTab}
                onOpenSettings={openSettings}
                onInspectCivicSite={requestCivicInspection}
                thinkingCount={thinkingAiCount}
                activeWarCount={activeWarCount}
            />

            <SettingsDrawer
                open={settingsOpen}
                entrySection={settingsEntrySection}
                onClose={() => setSettingsOpen(false)}
                liveGameStatus={gameStatus}
                onOpenShortcuts={() => setShortcutsOpen(true)}
            />

            <ShortcutsModal
                open={shortcutsOpen}
                onClose={() => setShortcutsOpen(false)}
            />

            <TheaterEventDialog />

            <Box ref={toolbarHostRef} className="game-toolbar-dock">
                {(!isOnline || isOnlineHost) && (
                    <SandboxToolbar
                        expanded={sandboxTrayOpen}
                        onToggleExpanded={() => setSandboxTrayOpen((prev) => !prev)}
                    />
                )}
                <MapControls reducedMotion={prefs.reducedMotion} civicFxQuality={prefs.civicFxQuality} />
            </Box>

            {isOnline && onlineChatOpen && (
                <Box
                    data-testid="ingame-online-chat-drawer"
                    sx={{
                        position: 'absolute',
                        left: leftDrawerOpen ? 396 : 16,
                        bottom: 92,
                        zIndex: 29,
                        width: { xs: 'calc(100vw - 32px)', sm: 340 },
                        boxShadow: '0 16px 40px rgba(2, 6, 16, 0.72)',
                        borderRadius: '6px',
                        overflow: 'hidden',
                        border: '1px solid rgba(56, 217, 245, 0.35)',
                        bgcolor: 'rgba(6, 10, 18, 0.96)',
                    }}
                >
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        sx={{
                            px: 1.25,
                            py: 0.75,
                            borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                            bgcolor: 'rgba(15, 23, 42, 0.85)',
                        }}
                    >
                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <Typography variant="caption" className="sh-display" fontWeight={800} sx={{ color: 'secondary.light' }}>
                                {t('online.chatTitle')}
                            </Typography>
                            <Chip
                                size="small"
                                label={`${roomState.roomCode || ''} · ${(roomState.players || []).filter((p) => p.connected).length}P`}
                                variant="outlined"
                                className="sh-mono"
                                sx={{ height: 18, fontSize: '0.62rem' }}
                            />
                        </Stack>
                        <IconButton size="small" onClick={() => setOnlineChatOpen(false)}>
                            <CloseIcon sx={{ fontSize: 15 }} />
                        </IconButton>
                    </Stack>
                    <OnlineChatBox compact maxHeight={260} />
                </Box>
            )}

            {crisisAlertOpen && (
                <Fade in>
                    <Box
                        data-testid="crisis-alert-banner"
                        sx={{
                            position: 'absolute',
                            top: pausedVisible ? 'calc(var(--game-topbar-used-h, var(--sh-topbar-h)) + 52px)' : 'calc(var(--game-topbar-used-h, var(--sh-topbar-h)) + 14px)',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            zIndex: 24,
                            width: { xs: 'calc(100vw - 32px)', sm: 580 },
                        }}
                    >
                        <Alert
                            variant="filled"
                            severity={activeCrisis.severity || 'error'}
                            action={(
                                <IconButton
                                    aria-label={t('game.crisisDismiss')}
                                    color="inherit"
                                    size="small"
                                    data-testid="crisis-alert-close-btn"
                                    onClick={() => {
                                        tacticalAudio.playClick();
                                        setDismissedCrisisKey(activeCrisisKey);
                                    }}
                                >
                                    <CloseIcon fontSize="small" />
                                </IconButton>
                            )}
                            sx={{
                                borderRadius: '6px',
                                border: '1px solid rgba(255, 255, 255, 0.28)',
                                boxShadow: '0 14px 36px rgba(15, 23, 42, 0.55)',
                            }}
                        >
                            <Typography variant="subtitle1" className="sh-display" fontWeight={800}>
                                {t('game.globalEvent', {
                                    name: language === 'en' ? (activeCrisis.enName || activeCrisis.name) : activeCrisis.name,
                                })}
                            </Typography>
                            <Typography variant="body2" sx={{ mt: 0.25 }}>
                                {language === 'en' ? (activeCrisis.enDescription || activeCrisis.description) : activeCrisis.description}
                            </Typography>
                            {(language === 'en' ? activeCrisis.effectsEn : activeCrisis.effectsZh)?.length > 0 && (
                                <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mt: 0.75 }}>
                                    {(language === 'en' ? activeCrisis.effectsEn : activeCrisis.effectsZh).map((effectLabel) => (
                                        <Chip
                                            key={effectLabel}
                                            size="small"
                                            label={effectLabel}
                                            sx={{
                                                height: 20,
                                                fontSize: '0.67rem',
                                                fontWeight: 700,
                                                bgcolor: 'rgba(15, 23, 42, 0.35)',
                                                color: '#fff',
                                            }}
                                        />
                                    ))}
                                </Stack>
                            )}
                            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mt: 0.75 }}>
                                <Typography variant="caption" className="sh-mono" sx={{ opacity: 0.95, fontWeight: 700 }}>
                                    {activeCrisis.totalTurns > 0
                                        ? t('game.crisisDurationRemaining', {
                                            turnsLeft: activeCrisis.turnsLeft ?? activeCrisis.duration ?? 0,
                                            totalTurns: activeCrisis.totalTurns,
                                        })
                                        : t('game.crisisDuration', {
                                            duration: activeCrisis.turnsLeft ?? activeCrisis.duration ?? 0,
                                        })}
                                </Typography>
                                <Typography variant="caption" sx={{ opacity: 0.8, fontSize: '0.68rem' }}>
                                    {t('game.crisisDismiss')}
                                </Typography>
                            </Stack>
                        </Alert>
                    </Box>
                </Fade>
            )}

            {(viewingTurn !== -1 || (Boolean(winner) && victoryMinimizedForReplay)) && (
                <Box
                    data-testid="floating-map-replay-dock"
                    sx={{
                        position: 'absolute',
                        top: pausedVisible ? 98 : 62,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 28,
                        width: { xs: 'calc(100vw - 24px)', sm: 680 },
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 0.75,
                    }}
                >
                    <TimelineScrubber compact showWhenCollecting />
                    <Stack direction="row" justifyContent="center">
                        <Button
                            size="small"
                            variant="contained"
                            color="primary"
                            startIcon={<TimelineIcon fontSize="small" />}
                            onClick={() => {
                                tacticalAudio.playClick();
                                setVictoryMinimizedForReplay(false);
                                setChronicleOpen(true);
                            }}
                            sx={{ fontSize: '0.72rem', boxShadow: '0 8px 24px rgba(0,0,0,0.45)' }}
                        >
                            {t('timeline.openChronicleBtn')}
                        </Button>
                    </Stack>
                </Box>
            )}

            <MatchChronicleModal
                open={(Boolean(winner) && !victoryMinimizedForReplay) || chronicleOpen}
                isVictoryMode={Boolean(winner)}
                winner={winner}
                winnerMetrics={winnerMetrics}
                onClose={() => setChronicleOpen(false)}
                onMinimizeForReplay={() => {
                    setChronicleOpen(false);
                    if (winner) {
                        setVictoryMinimizedForReplay(true);
                    }
                }}
                onPlayAgain={() => gameClient?.resetGame?.()}
                onReturnToTitle={() => gameClient?.exitToMainMenu?.()}
            />
        </Box>
    );
}

const LiveGameMap = React.memo(function LiveGameMap({ commandDrawerOpen, onOpenMapInspection, civicInspectionRequest }) {
    const viewModel = useSelector(selectDisplayedGameMapViewModel, areGameMapViewModelsEqual);
    if (!viewModel.data) return null;
    return <GameMap data={viewModel.data} commandDrawerOpen={commandDrawerOpen} onOpenMapInspection={onOpenMapInspection} civicInspectionRequest={civicInspectionRequest} />;
});

export default React.memo(GameView);
