import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import { areInfoPanelViewModelsEqual, selectInfoPanelViewModel } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { formatMissionTypeLabel } from '@silicon-hegemony/core/game/formatters/combatTextFormatter.js';
import { playerActionDraftSet, submitPlayerOperations, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import {
    buildDiplomacyIaSummary,
    buildStrategicWeaponsIaSummary,
    translateUi,
} from '../i18n/translations.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import TimelineScrubber from './TimelineScrubber';
import { civicTownDirectory } from './hud/civicSiteNavigation.js';
import CommandChronicleFeed from './hud/CommandChronicleFeed.jsx';
import EraResearchPanel from './hud/EraResearchPanel.jsx';
import FactionDetails from './FactionDetails';
import PlayerActionPanel from './PlayerActionPanel';
import MapSmokeItemCard from './hud/MapSmokeItemCard.jsx';
import AiIntelligencePanel from './hud/AiIntelligencePanel.jsx';
import DiplomaticCablesPanel from './hud/DiplomaticCablesPanel.jsx';
import CivicTradePolicyRow from './hud/CivicTradePolicyRow.jsx';
import TheaterStaffCard from './hud/TheaterStaffCard.jsx';
import TacticalPanel from './ui/TacticalPanel.jsx';
import TacticalStat from './ui/TacticalStat.jsx';
import TacticalSubTabs from './ui/TacticalSubTabs.jsx';
import PsychologyIcon from '@mui/icons-material/Psychology';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import TrackChangesIcon from '@mui/icons-material/TrackChanges';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    FormControl,
    InputLabel,
    LinearProgress,
    MenuItem,
    Select,
    Stack,
    Tab,
    Tabs,
    Typography,
} from '@mui/material';

const HistoryChart = React.lazy(() => import('./HistoryChart'));

function translateSafe(t, key, fallback) {
    const val = t(key);
    return val !== key ? val : (fallback ?? key);
}

function formatGameStatusText(t, gameStatus, isPaused) {
    if (isPaused && gameStatus !== 'finished' && gameStatus !== 'setup') {
        return t('game.status.paused');
    }
    return translateSafe(t, `game.status.${gameStatus || 'realtime_running'}`, gameStatus);
}

function TabPanel({ children, value, index, ...other }) {
    return (
        <div
            className="game-info-tab-panel"
            role="tabpanel"
            tabIndex={-1}
            hidden={value !== index}
            id={`info-tabpanel-${index}`}
            aria-labelledby={`info-tab-${index}`}
            {...other}
            style={{ flexGrow: 1, display: value === index ? 'flex' : 'none', flexDirection: 'column', overflow: 'hidden' }}
        >
            {value === index && (
                <Box sx={{ pt: 2, flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'auto', px: 0.75 }}>
                    {children}
                </Box>
            )}
        </div>
    );
}

function InfoPanel({
    activeTab: controlledTab,
    onTabChange,
    onOpenSettings,
    onInspectCivicSite,
}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const isEn = language === 'en';
    const infoViewModel = useSelector(selectInfoPanelViewModel, areInfoPanelViewModelsEqual);
    const liveGame = useSelector((state) => state.game?.game);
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
    const isPaused = useSelector((state) => state.game.isPaused);
    const playerActionDraft = useSelector((state) => state.game.view.playerActionDraft);

    const [selectedFactionId, setSelectedFactionId] = useState('');
    const [factionStartView, setFactionStartView] = useState('summary');
    const [uncontrolledTab, setUncontrolledTab] = useState('overview');
    const [overviewSubTab, setOverviewSubTab] = useState('situation');
    const [diplomacySubTab, setDiplomacySubTab] = useState('wars');
    const [cableDraftRecipients, setCableDraftRecipients] = useState([]);
    const [showFullTechOverlay, setShowFullTechOverlay] = useState(false);
    const activeTab = controlledTab ?? uncontrolledTab;
    const setActiveTab = onTabChange ?? setUncontrolledTab;

    const isOnlineRoom = useSelector((state) => Boolean(state.room?.isOnline));
    const myOnlineFactionId = useSelector((state) => state.room?.myFactionId ?? null);
    const humanFaction = isOnlineRoom
        ? (myOnlineFactionId && factions?.[myOnlineFactionId]?.isHuman ? factions[myOnlineFactionId] : null)
        : (Object.values(factions || {}).find((f) => f?.isHuman) || null);
    const activePlayerMissions = humanFaction && liveGame?.totalWarSandbox?.missions?.byId
        ? Object.values(liveGame.totalWarSandbox.missions.byId)
            .filter((m) => m && m.factionId === humanFaction.id && ['queued', 'preparing', 'running', 'paused'].includes(m.status))
        : [];
    const cableCount = Array.isArray(liveGame?.diplomaticCables) ? liveGame.diplomaticCables.length : 0;

    const runDirectDiploOrRecall = async (actionPayload, successText) => {
        if (!humanFaction?.id) return;
        const res = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [actionPayload],
            metadata: { reason: successText },
        }));
        const fb = res?.payload?.playerOperationFeedback;
        if ((fb?.rejected ?? 0) > 0 && (fb?.accepted ?? 0) === 0) {
            tacticalAudio.playCivicDenial();
            dispatch(showSnackbar({ message: fb.rejectedReasons?.[0] || (isEn ? 'Action rejected' : '操作未通过'), severity: 'warning' }));
        } else {
            if (actionPayload?.type === ACTION_TYPES.DECLARE_WAR) {
                tacticalAudio.playDiplomacyEvent('war', { allowUnlock: true, pauseSensitive: false });
            } else if (actionPayload?.type === ACTION_TYPES.PROPOSE_CEASEFIRE) {
                tacticalAudio.playDiplomacyEvent('ceasefire', { allowUnlock: true, pauseSensitive: false });
            } else if (actionPayload?.type === ACTION_TYPES.PROPOSE_ALLIANCE) {
                tacticalAudio.playDiplomacyEvent('alliance', { allowUnlock: true, pauseSensitive: false });
            } else {
                tacticalAudio.playOrder();
            }
            dispatch(showSnackbar({ message: successText, severity: 'success' }));
        }
    };

    useEffect(() => {
        tacticalAudio.setPaused(Boolean(isPaused));
        return () => tacticalAudio.setPaused(false);
    }, [isPaused]);

    const displayedActiveTab = hasHumanPlayer || activeTab !== 'command' ? activeTab : 'overview';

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
    }, [hasHumanPlayer, playerActionDraft, setActiveTab]);

    useEffect(() => {
        if (!hasHumanPlayer && activeTab === 'command') {
            setActiveTab('overview');
        }
    }, [activeTab, hasHumanPlayer, setActiveTab]);

    const handleTabChange = (event, newValue) => {
        tacticalAudio.playTab();
        setActiveTab(newValue);
    };

    const handleOverviewSubTabChange = (nextSubTab) => {
        tacticalAudio.playTab();
        setOverviewSubTab(nextSubTab);
    };

    const handleDiplomacySubTabChange = (nextSubTab) => {
        tacticalAudio.playTab();
        setDiplomacySubTab(nextSubTab);
    };

    const thinkingAiCount = aiStateList.filter((a) => a.status === 'thinking').length;
    const activeWarsCount = (diplomacy.globalWars || []).length;
    const statusLabel = formatGameStatusText(t, gameStatus, isPaused);
    const infoRef = useRef(null);
    const focusDestination = useRef(null);
    const overviewFactionId = humanFaction?.id || selectedFactionId || diplomacy.factionId || null;
    const viewedDiplomacyFactionId = selectedFactionId || diplomacy.factionId || humanFaction?.id || null;
    const strategicIa = useMemo(
        () => buildStrategicWeaponsIaSummary(liveGame, overviewFactionId, { language }),
        [liveGame, overviewFactionId, language],
    );
    const diplomacyIa = useMemo(
        () => buildDiplomacyIaSummary(liveGame, viewedDiplomacyFactionId, { language }),
        [liveGame, viewedDiplomacyFactionId, language],
    );
    const openStrategicStrikeDraft = (targetTerritoryId = '', fromTerritoryId = '', weaponType = 'cruise_missile') => {
        if (!hasHumanPlayer) return;
        tacticalAudio.playSelect();
        dispatch(playerActionDraftSet({
            type: ACTION_TYPES.STRATEGIC_STRIKE,
            params: {
                ...(fromTerritoryId ? { from_territory_id: fromTerritoryId } : {}),
                ...(targetTerritoryId ? { to_territory_id: targetTerritoryId } : {}),
                weapon_type: weaponType,
            },
        }));
        setActiveTab('command');
    };
    const overviewEra = overviewFactionId ? (liveGame?.factions?.[overviewFactionId]?.era ?? null) : null;
    const civicTowns = useMemo(() => civicTownDirectory({
        worldSites: liveGame?.worldSites, territories: liveGame?.territories,
    }, humanFaction?.id, language), [liveGame?.worldSites, liveGame?.territories, humanFaction?.id, language]);
    useEffect(() => {
        if (focusDestination.current !== displayedActiveTab) return;
        focusDestination.current = null;
        infoRef.current?.querySelector('[role="tabpanel"]:not([hidden])')?.focus({ preventScroll: true });
    }, [displayedActiveTab]);
    const openFactionSection = (section) => {
        if (humanFaction?.id) setSelectedFactionId(humanFaction.id);
        setFactionStartView(section);
        focusDestination.current = 'faction';
        setActiveTab('faction');
    };
    const openRelations = () => {
        if (humanFaction?.id) setSelectedFactionId(humanFaction.id);
        setDiplomacySubTab('relations');
        focusDestination.current = 'diplomacy';
        setActiveTab('diplomacy');
    };

    return (
        <Box ref={infoRef} className="game-info-panel" sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <Box sx={{ borderBottom: 1, borderColor: 'divider', flexShrink: 0, display: { xs: 'block', md: 'none' } }}>
                <Tabs
                    value={displayedActiveTab}
                    onChange={handleTabChange}
                    aria-label={t('game.commandCenter')}
                    variant="scrollable"
                    scrollButtons="auto"
                    allowScrollButtonsMobile
                >
                    <Tab label={t('info.tabs.overview')} value="overview" id="info-tab-overview" />
                    <Tab
                        label={thinkingAiCount > 0 ? `${t('info.tabs.ai')} (${thinkingAiCount})` : t('info.tabs.ai')}
                        value="ai"
                        id="info-tab-ai"
                    />
                    {hasHumanPlayer ? (
                        <Tab label={t('info.tabs.command')} value="command" id="info-tab-command" />
                    ) : null}
                    <Tab label={t('info.tabs.faction')} value="faction" id="info-tab-faction" />
                    <Tab label={t('info.tabs.diplomacy')} value="diplomacy" id="info-tab-diplomacy" />
                    <Tab label={t('info.tabs.chart')} value="chart" id="info-tab-chart" />
                </Tabs>
            </Box>

            <TabPanel value={displayedActiveTab} index="overview">
                <Stack spacing={1.5}>
                    <TacticalSubTabs
                        value={overviewSubTab}
                        onChange={handleOverviewSubTabChange}
                        ariaLabel={t('info.tabs.overview')}
                        testIdPrefix="overview-subtab"
                        items={[
                            { value: 'situation', label: t('info.subtab.overview.situation') },
                            { value: 'ops', label: t('info.subtab.overview.ops') },
                            { value: 'chronicle', label: t('info.subtab.overview.chronicle') },
                        ]}
                    />

                    {overviewSubTab === 'situation' && (
                        <Stack spacing={1.5}>
                            <TacticalPanel
                                title={t('info.overview.status')}
                                subtitle={t('info.realtimeStatus', { day: simulationDay, status: statusLabel })}
                                rightSlot={(
                                    <Typography variant="caption" className="sh-mono" color="primary.light" fontWeight={700}>
                                        {t('hud.dayLabel', { day: simulationDay })}
                                    </Typography>
                                )}
                            >
                                <Box
                                    sx={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                                        gap: 0.75,
                                        mb: 1,
                                    }}
                                >
                                    <Box>
                                        <TacticalStat
                                            compact
                                            icon={<PsychologyIcon fontSize="inherit" />}
                                            label={t('hud.rail.ai')}
                                            value={thinkingAiCount}
                                            tone={thinkingAiCount > 0 ? 'cyan' : 'default'}
                                        />
                                    </Box>
                                    <Box>
                                        <TacticalStat
                                            compact
                                            icon={<MilitaryTechIcon fontSize="inherit" />}
                                            label={t('hud.rail.diplomacy')}
                                            value={activeWarsCount}
                                            tone={activeWarsCount > 0 ? 'danger' : 'default'}
                                        />
                                    </Box>
                                    <TacticalStat
                                        compact
                                        icon={<TrackChangesIcon fontSize="inherit" />}
                                        label={t('hud.rail.overview')}
                                        value={operationList.length}
                                        tone="gold"
                                    />
                                </Box>
                                <Stack component="nav" aria-label={isEn?'Command shortcuts':'指挥快捷入口'}
                                    direction="row" flexWrap="wrap" sx={{ gap: .65 }}>
                                    <Button type="button" size="small" variant="outlined" data-testid="hud-jump-actions" onClick={()=>handleOverviewSubTabChange('ops')}>
                                        {isEn?'Actions & plans':'行动与计划'}
                                    </Button>
                                    <Button type="button" size="small" variant="outlined" data-testid="hud-jump-chronicle" onClick={()=>handleOverviewSubTabChange('chronicle')}>
                                        {isEn?'Event log':'事件日志'}
                                    </Button>
                                </Stack>
                                <Box component="nav" aria-label={isEn ? 'Civic management' : '民生与治理'}
                                    data-testid="civic-command-navigation"
                                    sx={{ mt: 1, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                                    <Typography component="h3" variant="caption" color="primary.light" fontWeight={800} sx={{ mb: .4 }}>
                                        {isEn ? 'Civic management' : '民生与治理'}
                                    </Typography>
                                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: .5,
                                        '& .MuiButton-root': { minHeight: 44, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.25 } }}>
                                        <Button type="button" variant="outlined" size="small" data-testid="hud-jump-resources"
                                            onClick={()=>{ tacticalAudio.playTab(); openFactionSection('resources'); }}>
                                            {isEn ? 'Resource ledger' : '资源台账'}
                                        </Button>
                                        {humanFaction && liveGame?.pixelSandboxEnabled && (
                                            <Button type="button" variant="outlined" size="small" data-testid="hud-jump-research"
                                                onClick={()=>{ tacticalAudio.playTab(); openFactionSection('research'); }}>
                                                {isEn ? 'Civilian research' : '民用科研'}
                                            </Button>
                                        )}
                                        {overviewFactionId && (
                                            <Button type="button" variant={showFullTechOverlay ? 'contained' : 'outlined'} size="small" data-testid="hud-jump-full-tech"
                                                onClick={()=>{ tacticalAudio.playPanelToggle(!showFullTechOverlay); setShowFullTechOverlay((prev) => !prev); }}>
                                                {translateUi(language, 'strategic.techNavButton')}
                                            </Button>
                                        )}
                                        <Button type="button" variant="outlined" size="small" data-testid="hud-jump-strategic"
                                            onClick={()=>{ handleOverviewSubTabChange('ops'); }}>
                                            {translateUi(language, 'strategic.navButton')}
                                        </Button>
                                        <Button type="button" variant="outlined" size="small" data-testid="hud-jump-relations" onClick={()=>{ tacticalAudio.playTab(); openRelations(); }}>
                                            {isEn ? 'Diplomatic relations' : '外交关系'}
                                        </Button>
                                        {onOpenSettings && <Button type="button" variant="outlined" size="small" data-testid="hud-jump-autonomy"
                                            onClick={()=>{ tacticalAudio.playPanelToggle(true); onOpenSettings('ai'); }}>
                                            {isEn ? 'AI controls' : '自治设置'}
                                        </Button>}
                                        {onInspectCivicSite && civicTowns.length > 0 && (
                                            <details data-testid="hud-town-directory" className="game-site-inspector-disclosure"
                                                style={{ gridColumn: '1 / -1', minWidth: 0 }}>
                                                <summary style={{ minHeight: 44, alignContent: 'center', cursor: 'pointer' }}>
                                                    {isEn ? 'My towns' : '我的城镇'}
                                                </summary>
                                                <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', maxHeight: 190, overflowY: 'auto' }}>
                                                    {civicTowns.map(town => (
                                                        <li key={town.id}>
                                                            <Button type="button" size="small" data-testid={'hud-inspect-town-' + town.id}
                                                                sx={{ textAlign: 'start', justifyContent: 'flex-start', width: '100%' }}
                                                                onClick={()=>{ tacticalAudio.playSelect(); onInspectCivicSite(town.id); }}>
                                                                {town.name}
                                                            </Button>
                                                        </li>
                                                    ))}
                                                </Box>
                                            </details>
                                        )}
                                    </Box>
                                </Box>
                                {overviewFactionId && (
                                    <Box
                                        data-testid="overview-strategic-strip"
                                        sx={{
                                            mt: 1,
                                            pt: 0.85,
                                            borderTop: '1px solid',
                                            borderColor: 'divider',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            flexWrap: 'wrap',
                                            gap: 0.5,
                                        }}
                                    >
                                        <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                color={strategicIa.launchers.ready > 0 ? 'info' : 'default'}
                                                label={`${translateUi(language, 'strategic.launchers')} ${strategicIa.launchers.ready}/${strategicIa.launchers.total}`}
                                                sx={{ height: 20, fontSize: '0.64rem' }}
                                            />
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                label={translateUi(language, 'strategic.missilesReady', { count: strategicIa.stockpile.totalMissiles })}
                                                sx={{ height: 20, fontSize: '0.64rem' }}
                                            />
                                            {strategicIa.targetAssessments.length > 0 && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    color={strategicIa.maxInterceptChance >= 0.6 ? 'error' : strategicIa.maxInterceptChance >= 0.25 ? 'warning' : 'success'}
                                                    label={translateUi(language, 'strategic.interceptPct', { percent: Math.round(strategicIa.maxInterceptChance * 100) })}
                                                    sx={{ height: 20, fontSize: '0.64rem' }}
                                                />
                                            )}
                                        </Stack>
                                        {hasHumanPlayer && (
                                            <Button
                                                type="button"
                                                size="small"
                                                variant="outlined"
                                                color="warning"
                                                data-testid="overview-configure-strike-btn"
                                                onClick={() => openStrategicStrikeDraft()}
                                                sx={{ minWidth: 0, px: 0.8, py: 0.15, fontSize: '0.65rem' }}
                                            >
                                                {translateUi(language, 'strategic.openStrikeBtn')}
                                            </Button>
                                        )}
                                    </Box>
                                )}
                                {showFullTechOverlay && overviewFactionId && (
                                    <Box
                                        data-testid="overview-full-tech-drawer"
                                        sx={{
                                            mt: 1,
                                            p: 1,
                                            borderRadius: 1,
                                            bgcolor: 'rgba(8, 15, 29, 0.88)',
                                            border: '1px solid rgba(56, 189, 248, 0.35)',
                                            minWidth: 0,
                                        }}
                                    >
                                        <EraResearchPanel
                                            era={overviewEra ?? { index: 3, nextEraId: null, plans: { completedIds: [], progressById: {} } }}
                                            factionId={overviewFactionId}
                                            language={language}
                                            initialView="tech"
                                            onSelect={humanFaction?.id === overviewFactionId ? (planId) => dispatch(submitPlayerOperations({
                                                factionId: humanFaction.id,
                                                actions: [{ type: ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN, planId, plan_id: planId }],
                                                metadata: { reason: planId },
                                            })) : undefined}
                                            onClose={() => {
                                                tacticalAudio.playPanelToggle(false);
                                                setShowFullTechOverlay(false);
                                            }}
                                        />
                                    </Box>
                                )}
                                {aiStateList.length > 0 && (
                                    <Stack direction="row" flexWrap="wrap" sx={{ mt: 1, gap: 0.5 }}>
                                        {aiStateList.map((aiState) => (
                                            <Chip
                                                key={aiState.factionId}
                                                clickable
                                                size="small"
                                                onClick={() => setActiveTab('ai')}
                                                variant="outlined"
                                                color={aiState.status === 'thinking' ? 'secondary' : aiState.status === 'ready' ? 'info' : 'default'}
                                                label={`${aiState.factionName}: ${translateSafe(t, `aiIntel.status.${aiState.status}`, aiState.status)}`}
                                                sx={{ height: 21, fontSize: '0.67rem', borderColor: aiState.color ? `${aiState.color}66` : undefined }}
                                            />
                                        ))}
                                    </Stack>
                                )}
                            </TacticalPanel>

                            {hasHumanPlayer && <TheaterStaffCard />}

                            {hotspots.length === 0 ? (
                                <Typography variant="subtitle2">
                                    {t('info.hotspots')}
                                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                        {t('info.noHotspots')}
                                    </Typography>
                                </Typography>
                            ) : (
                                <Box>
                                    <Typography variant="subtitle2" gutterBottom>{t('info.hotspots')}</Typography>
                                    <Stack spacing={1}>
                                        {hotspots.slice(0, 6).map((hotspot) => {
                                            const canFocus = Boolean(hotspot.territoryId);
                                            return (
                                                <Box
                                                    key={hotspot.id}
                                                    onClick={canFocus ? () => {
                                                        tacticalAudio.playSelect();
                                                        dispatch(territorySelected(hotspot.tileId
                                                            ? { territoryId: hotspot.territoryId, tileId: hotspot.tileId }
                                                            : hotspot.territoryId));
                                                        if (typeof window !== 'undefined') {
                                                            window.__siliconHegemonyMapSandboxTools?.focusTerritory?.(hotspot.territoryId, hotspot.tileId);
                                                        }
                                                    } : undefined}
                                                    sx={{
                                                        borderLeft: '3px solid rgba(255,213,79,0.76)',
                                                        pl: 1,
                                                        py: 0.35,
                                                        borderRadius: '0 4px 4px 0',
                                                        cursor: canFocus ? 'pointer' : 'default',
                                                        transition: 'background-color 140ms ease',
                                                        '&:hover': canFocus ? { bgcolor: 'rgba(56, 189, 248, 0.10)' } : undefined,
                                                    }}
                                                >
                                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                                        <Typography variant="body2" noWrap>{hotspot.title}</Typography>
                                                        <Chip size="small" label={Math.round(hotspot.score ?? 0)} />
                                                    </Stack>
                                                    <Typography variant="caption" color="text.secondary">
                                                        {hotspot.summary || hotspot.category}
                                                    </Typography>
                                                </Box>
                                            );
                                        })}
                                    </Stack>
                                </Box>
                            )}
                        </Stack>
                    )}

                    {overviewSubTab === 'ops' && (
                        <Stack spacing={1.5}>
                            {overviewFactionId && (
                                <TacticalPanel
                                    title={translateUi(language, 'strategic.title')}
                                    rightSlot={hasHumanPlayer ? (
                                        <Button
                                            type="button"
                                            size="small"
                                            variant="outlined"
                                            color="warning"
                                            data-testid="ops-configure-strike-btn"
                                            onClick={() => openStrategicStrikeDraft()}
                                            sx={{ minWidth: 0, px: 0.75, py: 0.1, fontSize: '0.64rem' }}
                                        >
                                            {translateUi(language, 'strategic.openStrikeBtn')}
                                        </Button>
                                    ) : null}
                                >
                                    <Stack spacing={0.9} data-testid="strategic-weapons-overview">
                                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 0.6 }}>
                                            <Box sx={{ p: 0.65, borderRadius: 1, bgcolor: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(148,163,184,0.2)', minWidth: 0 }}>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.6rem' }} noWrap>
                                                    {translateUi(language, 'strategic.launchers')}
                                                </Typography>
                                                <Typography variant="body2" className="sh-mono" fontWeight={800}>
                                                    {strategicIa.launchers.ready}/{strategicIa.launchers.total}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.58rem' }} noWrap>
                                                    {translateUi(language, 'strategic.silosCount', { count: strategicIa.launchers.silos })} · {translateUi(language, 'strategic.mobileCount', { count: strategicIa.launchers.mobile })}
                                                </Typography>
                                            </Box>
                                            <Box sx={{ p: 0.65, borderRadius: 1, bgcolor: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(148,163,184,0.2)', minWidth: 0 }}>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.6rem' }} noWrap>
                                                    {translateUi(language, 'strategic.stockpile')}
                                                </Typography>
                                                <Typography variant="body2" className="sh-mono" fontWeight={800}>
                                                    {strategicIa.stockpile.totalMissiles}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.58rem' }} noWrap>
                                                    {translateUi(language, 'strategic.ammoReserve', { count: strategicIa.stockpile.missileAmmunition })}
                                                </Typography>
                                            </Box>
                                            <Box sx={{ p: 0.65, borderRadius: 1, bgcolor: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(148,163,184,0.2)', minWidth: 0 }}>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.6rem' }} noWrap>
                                                    {translateUi(language, 'strategic.targetRisk')}
                                                </Typography>
                                                <Typography
                                                    variant="body2"
                                                    className="sh-mono"
                                                    fontWeight={800}
                                                    color={strategicIa.maxInterceptChance >= 0.6 ? 'error.light' : strategicIa.maxInterceptChance >= 0.25 ? 'warning.light' : 'success.light'}
                                                >
                                                    {Math.round(strategicIa.maxInterceptChance * 100)}%
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.58rem' }} noWrap>
                                                    {strategicIa.targetAssessments.length > 0
                                                        ? strategicIa.targetAssessments[0].riskLabel
                                                        : '—'}
                                                </Typography>
                                            </Box>
                                        </Box>

                                        <Box>
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.35, fontSize: '0.63rem' }}>
                                                {translateUi(language, 'strategic.weaponTypes')}
                                            </Typography>
                                            {strategicIa.availableWeapons.some((w) => w.available) ? (
                                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                                                    {strategicIa.availableWeapons.map((weapon) => (
                                                        <Chip
                                                            key={weapon.id}
                                                            size="small"
                                                            clickable={hasHumanPlayer && weapon.available}
                                                            color={weapon.readyCount > 0 ? 'info' : 'default'}
                                                            variant={weapon.available ? 'filled' : 'outlined'}
                                                            label={`${translateSafe(t, `weapons.${weapon.id}`, weapon.id)} (${weapon.readyCount})`}
                                                            onClick={hasHumanPlayer && weapon.available
                                                                ? () => openStrategicStrikeDraft('', '', weapon.id)
                                                                : undefined}
                                                            sx={{ height: 20, fontSize: '0.62rem', opacity: weapon.available ? 1 : 0.55 }}
                                                        />
                                                    ))}
                                                </Stack>
                                            ) : (
                                                <Typography variant="caption" color="text.secondary">
                                                    {translateUi(language, 'strategic.noWeapons')}
                                                </Typography>
                                            )}
                                        </Box>

                                        <Box>
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.35, fontSize: '0.63rem' }}>
                                                {translateUi(language, 'strategic.targetRisk')}
                                            </Typography>
                                            {strategicIa.targetAssessments.length === 0 ? (
                                                <Typography variant="caption" color="text.secondary">
                                                    {translateUi(language, 'strategic.noTargets')}
                                                </Typography>
                                            ) : (
                                                <Stack spacing={0.45}>
                                                    {strategicIa.targetAssessments.slice(0, 3).map((target) => (
                                                        <Box
                                                            key={target.targetTerritoryId}
                                                            sx={{
                                                                px: 0.75,
                                                                py: 0.45,
                                                                borderRadius: 1,
                                                                bgcolor: 'rgba(9, 15, 28, 0.72)',
                                                                border: '1px solid rgba(148,163,184,0.18)',
                                                            }}
                                                        >
                                                            <Stack direction="row" alignItems="center" justifyContent="space-between" gap={0.5} flexWrap="wrap">
                                                                <Typography variant="caption" fontWeight={700} noWrap sx={{ maxWidth: '48%' }}>
                                                                    {target.targetName}
                                                                </Typography>
                                                                <Stack direction="row" spacing={0.4} alignItems="center" flexWrap="wrap">
                                                                    <Chip
                                                                        size="small"
                                                                        variant="outlined"
                                                                        label={translateUi(language, 'strategic.airDefenseSites', { count: target.interceptorCount })}
                                                                        sx={{ height: 17, fontSize: '0.58rem' }}
                                                                    />
                                                                    <Chip
                                                                        size="small"
                                                                        color={target.riskBand === 'high' ? 'error' : target.riskBand === 'medium' ? 'warning' : 'success'}
                                                                        label={translateUi(language, 'strategic.interceptPct', { percent: target.estimatedInterceptPct })}
                                                                        sx={{ height: 17, fontSize: '0.58rem', fontWeight: 700 }}
                                                                    />
                                                                    {target.powerDegraded && (
                                                                        <Chip
                                                                            size="small"
                                                                            color="info"
                                                                            variant="outlined"
                                                                            label={translateUi(language, 'strategic.powerDegraded')}
                                                                            sx={{ height: 17, fontSize: '0.56rem' }}
                                                                        />
                                                                    )}
                                                                    {hasHumanPlayer && (
                                                                        <Button
                                                                            type="button"
                                                                            size="small"
                                                                            variant="text"
                                                                            onClick={() => openStrategicStrikeDraft(target.targetTerritoryId, target.fromTerritoryId || '')}
                                                                            sx={{ minWidth: 0, px: 0.5, py: 0, fontSize: '0.6rem' }}
                                                                        >
                                                                            {translateUi(language, 'strategic.quickPickTarget')}
                                                                        </Button>
                                                                    )}
                                                                </Stack>
                                                            </Stack>
                                                        </Box>
                                                    ))}
                                                </Stack>
                                            )}
                                        </Box>

                                        {strategicIa.recentEvents.length > 0 && (
                                            <Box>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.3, fontSize: '0.63rem' }}>
                                                    {translateUi(language, 'strategic.recentEvents')}
                                                </Typography>
                                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4 }}>
                                                    {strategicIa.recentEvents.slice(0, 3).map((ev) => (
                                                        <Chip
                                                            key={ev.id}
                                                            size="small"
                                                            variant="outlined"
                                                            color={ev.type === 'strategic_impact' ? 'error' : ev.type === 'missile_intercepted' ? 'info' : 'warning'}
                                                            label={ev.targetName ? `${ev.label} · ${ev.targetName}` : ev.label}
                                                            sx={{ height: 18, fontSize: '0.58rem' }}
                                                        />
                                                    ))}
                                                </Stack>
                                            </Box>
                                        )}
                                    </Stack>
                                </TacticalPanel>
                            )}
                            {activePlayerMissions.length > 0 && (
                                <Box>
                                    <Typography variant="subtitle2" gutterBottom color="warning.light">
                                        {isEn ? `Active Missions (${activePlayerMissions.length})` : `我方在途作战与机动任务 (${activePlayerMissions.length})`}
                                    </Typography>
                                    <Stack spacing={0.75}>
                                        {activePlayerMissions.map((m) => {
                                            const tileTarget = m.metadata?.targetTileId
                                                ? liveGame?.campaignMap?.tilesById?.[m.metadata.targetTileId]
                                                : null;
                                            const dstName = tileTarget
                                                ? (isEn ? (tileTarget.enName || tileTarget.name) : (tileTarget.name || tileTarget.id))
                                                : (liveGame?.territories?.[m.targetTerritoryId]?.name || m.targetTerritoryId || '');
                                            const typeLabel = formatMissionTypeLabel(m.type, language);
                                            return (
                                                <Box key={m.id} sx={{ border: '1px solid rgba(245,158,11,0.34)', borderRadius: 1, p: 0.9, bgcolor: 'rgba(15,23,42,0.52)' }}>
                                                    <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between">
                                                        <Typography variant="caption" fontWeight={700} noWrap>
                                                            {typeLabel} → {dstName} ({Math.round((m.progress || 0) * 100)}%)
                                                        </Typography>
                                                        <Button
                                                            size="small"
                                                            variant="outlined"
                                                            color="warning"
                                                            onClick={() => runDirectDiploOrRecall(
                                                                { type: ACTION_TYPES.CANCEL_MISSION, mission_id: m.id },
                                                                isEn ? 'Mission recalled.' : `已撤回前往 ${dstName} 的任务。`,
                                                            )}
                                                            sx={{ minWidth: 0, px: 0.75, py: 0.1, fontSize: '0.64rem' }}
                                                        >
                                                            {isEn ? 'Recall' : '撤回'}
                                                        </Button>
                                                    </Stack>
                                                </Box>
                                            );
                                        })}
                                    </Stack>
                                    <Divider sx={{ mt: 1.25 }} />
                                </Box>
                            )}
                            {operationList.length === 0 ? (
                                <Typography variant="subtitle2">
                                    {t('info.operations')}
                                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                        {t('info.noOperations')}
                                    </Typography>
                                </Typography>
                            ) : (
                                <Box>
                                    <Typography variant="subtitle2" gutterBottom>{t('info.operations')}</Typography>
                                    <Stack spacing={1}>
                                        {operationList.map((operation) => (
                                            <Box key={operation.id} sx={{ border: '1px solid rgba(255,255,255,0.12)', borderRadius: 1, p: 1 }}>
                                                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                                                    <Typography variant="body2" noWrap>
                                                        {translateSafe(t, `actions.type.${operation.type}`, operation.type)}
                                                    </Typography>
                                                    <Chip
                                                        size="small"
                                                        label={translateSafe(t, `operations.status.${operation.status}`, operation.status)}
                                                    />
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

                            {recentBattleReports.length === 0 ? (
                                <Typography variant="subtitle2">
                                    {t('info.battleReports')}
                                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400 }}>
                                        {t('info.noBattleReports')}
                                    </Typography>
                                </Typography>
                            ) : (
                                <Box>
                                    <Typography variant="subtitle2" gutterBottom>{t('info.battleReports')}</Typography>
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
                        </Stack>
                    )}

                    {overviewSubTab === 'chronicle' && (
                        <Stack spacing={1.5}>
                            <Box>
                                <Typography variant="subtitle2" gutterBottom>{t('info.worldEvents')}</Typography>
                                <CommandChronicleFeed events={worldEvents} language={language} />
                            </Box>

                            <Divider />

                            <Box>
                                <Typography variant="subtitle2" gutterBottom>{t('info.history')}</Typography>
                                <TimelineScrubber />
                            </Box>
                        </Stack>
                    )}
                </Stack>
            </TabPanel>

            <TabPanel value={displayedActiveTab} index="ai">
                <AiIntelligencePanel
                    aiStateList={aiStateList}
                    latestDecisionRecords={latestDecisionRecords}
                    factions={factions}
                    onOpenSettings={onOpenSettings ? ()=>onOpenSettings('ai') : undefined}
                />
            </TabPanel>

            {hasHumanPlayer ? (
                <TabPanel value={displayedActiveTab} index="command">
                    {liveGame?.pixelSandboxEnabled && humanFaction?.id && (
                        <MapSmokeItemCard factionId={humanFaction.id} isEn={isEn} />
                    )}
                    <PlayerActionPanel />
                </TabPanel>
            ) : null}

            <TabPanel value={displayedActiveTab} index="chart">
                <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress /><Typography sx={{ ml: 2 }}>{t('info.loadingChart')}</Typography></Box>}>
                    <HistoryChart />
                </Suspense>
            </TabPanel>

            <TabPanel value={displayedActiveTab} index="diplomacy">
                {(() => {
                    const globalWars = diplomacy.globalWars || [];
                    const viewedDiplomacy = (selectedFactionId && diplomacy.byFactionId?.[selectedFactionId]) || diplomacy;
                    const viewedRelations = viewedDiplomacy?.relations || [];
                    const viewedWarGoals = viewedDiplomacy?.activeWarGoals || [];
                    return (
                        <Stack spacing={1.5}>
                            <TacticalSubTabs
                                value={diplomacySubTab}
                                onChange={handleDiplomacySubTabChange}
                                ariaLabel={t('info.tabs.diplomacy')}
                                testIdPrefix="diplomacy-subtab"
                                items={[
                                    { value: 'wars', label: t('info.subtab.diplomacy.wars', { count: globalWars.length }) },
                                    { value: 'relations', label: t('info.subtab.diplomacy.relations') },
                                    { value: 'cables', label: isEn ? `Cables (${cableCount})` : `密电 (${cableCount})` },
                                    { value: 'goals', label: t('info.subtab.diplomacy.goals', { count: viewedWarGoals.length }) },
                                ]}
                            />

                            {diplomacySubTab === 'wars' && (
                                <Box>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                                        <Typography variant="subtitle2">
                                            {t('diplomacy.activeGlobalWars')}
                                        </Typography>
                                        <Chip
                                            size="small"
                                            color={globalWars.length > 0 ? 'error' : 'default'}
                                            label={globalWars.length > 0
                                                ? t('diplomacy.warsCount', { count: globalWars.length })
                                                : t('diplomacy.globalPeace')}
                                        />
                                    </Stack>
                                    {globalWars.length === 0 ? (
                                        <Typography variant="caption" color="text.secondary">
                                            {t('diplomacy.noGlobalWars')}
                                        </Typography>
                                    ) : (
                                        <Stack spacing={1}>
                                            {globalWars.map((war) => (
                                                <Box
                                                    key={war.relationKey}
                                                    sx={{
                                                        border: '1px solid rgba(239, 68, 68, 0.35)',
                                                        bgcolor: 'rgba(127, 29, 29, 0.16)',
                                                        borderRadius: 1.2,
                                                        p: 1,
                                                    }}
                                                >
                                                    <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between">
                                                        <Typography variant="body2" fontWeight={700} noWrap>
                                                            <span style={{ color: war.factionAColor }}>{war.factionAName}</span>
                                                            {' vs '}
                                                            <span style={{ color: war.factionBColor }}>{war.factionBName}</span>
                                                        </Typography>
                                                        <Chip size="small" color="error" label={t('diplomacy.state.war')} />
                                                    </Stack>
                                                    {(war.goals || []).slice(0, 2).map((goal) => {
                                                        const goalMeta = diplomacyIa.goalMetaById[goal.id];
                                                        return (
                                                            <Box key={goal.id} sx={{ mt: 0.65 }}>
                                                                <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="space-between" flexWrap="wrap">
                                                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                                                        {goal.attackerName} → {goal.defenderName} · {(goal.targetNames || []).join(' / ') || t(`diplomacy.goalType.${goal.type}`)} ({goal.progress}%)
                                                                    </Typography>
                                                                    {(goal.satisfied || goalMeta?.ceasefireTrigger) && (
                                                                        <Chip
                                                                            size="small"
                                                                            color="success"
                                                                            variant="outlined"
                                                                            label={translateUi(language, 'diplomacy.ceasefireEligible')}
                                                                            sx={{ height: 16, fontSize: '0.56rem' }}
                                                                        />
                                                                    )}
                                                                </Stack>
                                                                <LinearProgress
                                                                    variant="determinate"
                                                                    value={goal.progress}
                                                                    color={goal.satisfied ? 'success' : 'error'}
                                                                    sx={{ height: 4, borderRadius: 1, mt: 0.3 }}
                                                                />
                                                                {goalMeta?.reasonText && (
                                                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, fontSize: '0.62rem' }}>
                                                                        {translateUi(language, 'diplomacy.goalReasonLabel', { reason: goalMeta.reasonText })}
                                                                    </Typography>
                                                                )}
                                                            </Box>
                                                        );
                                                    })}
                                                </Box>
                                            ))}
                                        </Stack>
                                    )}
                                </Box>
                            )}

                            {diplomacySubTab === 'relations' && (
                                <Box>
                                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                                        <Typography variant="subtitle2">{t('diplomacy.relations')}</Typography>
                                        {Object.keys(factions || {}).length > 1 && (
                                            <FormControl size="small" sx={{ minWidth: 120 }}>
                                                <Select
                                                    value={selectedFactionId || diplomacy.factionId || ''}
                                                    onChange={(e) => setSelectedFactionId(e.target.value)}
                                                    sx={{ fontSize: '0.78rem', height: 28 }}
                                                >
                                                    {Object.values(factions || {}).map((f) => (
                                                        <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>
                                                    ))}
                                                </Select>
                                            </FormControl>
                                        )}
                                    </Stack>
                                    {viewedRelations.length === 0 ? (
                                        <Typography variant="body2" color="text.secondary">{t('diplomacy.noRelations')}</Typography>
                                    ) : viewedRelations.map((relation) => {
                                        const relMeta = diplomacyIa.relationsByFactionId[relation.factionId];
                                        const stateLabel = translateUi(language, `diplomacy.state.${relation.state}`, {}, translateSafe(t, `diplomacy.state.${relation.state}`, relation.state));
                                        const sanctionBadgeKey = relMeta?.sanctions?.direction === 'mutual'
                                            ? 'diplomacy.badge.sanctionsMutual'
                                            : relMeta?.sanctions?.direction === 'imposed'
                                                ? 'diplomacy.badge.sanctionsImposed'
                                                : relMeta?.sanctions?.direction === 'target'
                                                    ? 'diplomacy.badge.sanctionsTarget'
                                                    : 'diplomacy.badge.sanctionsActive';
                                        return (
                                        <Box key={relation.factionId} sx={{ mb: 1 }}>
                                            <Stack direction="row" spacing={0.6} alignItems="center" justifyContent="space-between" flexWrap="wrap">
                                                <Typography variant="body2" noWrap>{relation.factionName}</Typography>
                                                <Stack direction="row" spacing={0.4} alignItems="center" flexWrap="wrap">
                                                    {relMeta?.allied && relation.state !== 'alliance' && (
                                                        <Chip
                                                            size="small"
                                                            color="success"
                                                            variant="outlined"
                                                            label={translateUi(language, 'diplomacy.badge.allied')}
                                                            sx={{ height: 20, fontSize: '0.62rem' }}
                                                        />
                                                    )}
                                                    {relMeta?.sanctions?.active && (
                                                        <Chip
                                                            size="small"
                                                            color="warning"
                                                            variant="outlined"
                                                            data-testid={`relation-sanction-badge-${relation.factionId}`}
                                                            label={relMeta.sanctions.tradePenaltyPct > 0
                                                                ? `${translateUi(language, sanctionBadgeKey)} · ${translateUi(language, 'diplomacy.sanctionsPenalty', { percent: relMeta.sanctions.tradePenaltyPct })}`
                                                                : translateUi(language, sanctionBadgeKey)}
                                                            sx={{ height: 20, fontSize: '0.62rem' }}
                                                        />
                                                    )}
                                                    <Chip
                                                        size="small"
                                                        label={stateLabel}
                                                        color={relation.atWar ? 'error' : relation.state === 'tension' || relation.state === 'sanctions' ? 'warning' : relation.state === 'ceasefire' ? 'info' : relation.state === 'alliance' ? 'success' : 'default'}
                                                    />
                                                </Stack>
                                            </Stack>
                                            <LinearProgress
                                                variant="determinate"
                                                value={relation.tension}
                                                color={relation.atWar || relation.tension >= 45 ? 'error' : relation.tension >= 20 ? 'warning' : 'primary'}
                                                sx={{ height: 4, borderRadius: 1, mt: 0.5 }}
                                            />
                                            {(relMeta?.ceasefireRemainingText || relMeta?.reasonText || relMeta?.warDurationText || relMeta?.ceasefireEligible) && (
                                                <Stack direction="row" spacing={0.5} flexWrap="wrap" alignItems="center" sx={{ mt: 0.35 }}>
                                                    {relMeta.ceasefireRemainingText && (
                                                        <Typography variant="caption" color="info.light" sx={{ fontSize: '0.62rem' }}>
                                                            {translateUi(language, 'diplomacy.ceasefireRemaining', { remaining: relMeta.ceasefireRemainingText })}
                                                        </Typography>
                                                    )}
                                                    {relMeta.warDurationText && (
                                                        <Typography variant="caption" color="error.light" sx={{ fontSize: '0.62rem' }}>
                                                            {translateUi(language, 'diplomacy.warDuration', { duration: relMeta.warDurationText })}
                                                        </Typography>
                                                    )}
                                                    {relMeta.ceasefireEligible && relation.atWar && (
                                                        <Chip
                                                            size="small"
                                                            color="info"
                                                            variant="outlined"
                                                            label={translateUi(language, 'diplomacy.ceasefireEligible')}
                                                            sx={{ height: 16, fontSize: '0.56rem' }}
                                                        />
                                                    )}
                                                    {relMeta.reasonText && (
                                                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.62rem' }}>
                                                            {translateUi(language, 'diplomacy.goalReasonLabel', { reason: relMeta.reasonText })}
                                                        </Typography>
                                                    )}
                                                </Stack>
                                            )}
                                            <CivicTradePolicyRow state={liveGame} viewerId={selectedFactionId || diplomacy.factionId}
                                                factionId={relation.factionId} factionName={relation.factionName} isEn={isEn}
                                                controllable={humanFaction?.id === (selectedFactionId || diplomacy.factionId)} />
                                            {humanFaction && relation.factionId !== humanFaction.id && (selectedFactionId === humanFaction.id || !selectedFactionId) && (
                                                <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap">
                                                    {relation.atWar ? (
                                                        <Button
                                                            size="small"
                                                            variant="outlined"
                                                            color="info"
                                                            onClick={() => runDirectDiploOrRecall(
                                                                { type: ACTION_TYPES.PROPOSE_CEASEFIRE, to_faction_id: relation.factionId },
                                                                isEn ? `Ceasefire proposed to ${relation.factionName}.` : `已向 ${relation.factionName} 发出停火协议。`,
                                                            )}
                                                            sx={{ minWidth: 0, px: 0.7, py: 0.1, fontSize: '0.62rem' }}
                                                        >
                                                            {isEn ? 'Ceasefire' : '提议停火'}
                                                        </Button>
                                                    ) : (
                                                        <>
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                color="success"
                                                                onClick={() => runDirectDiploOrRecall(
                                                                    { type: ACTION_TYPES.PROPOSE_ALLIANCE, to_faction_id: relation.factionId },
                                                                    isEn ? `Military alliance proposed to ${relation.factionName}.` : `已向 ${relation.factionName} 提议缔结军事同盟（开放借道协防与联军进攻）。`,
                                                                )}
                                                                sx={{ minWidth: 0, px: 0.7, py: 0.1, fontSize: '0.62rem' }}
                                                            >
                                                                {isEn ? 'Ally' : '缔结同盟'}
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                color="error"
                                                                onClick={() => runDirectDiploOrRecall(
                                                                    { type: ACTION_TYPES.DECLARE_WAR, to_faction_id: relation.factionId },
                                                                    isEn ? `Declared war on ${relation.factionName}!` : `已正式对 ${relation.factionName} 宣战！`,
                                                                )}
                                                                sx={{ minWidth: 0, px: 0.7, py: 0.1, fontSize: '0.62rem' }}
                                                            >
                                                                {isEn ? 'Declare War' : '正式宣战'}
                                                            </Button>
                                                        </>
                                                    )}
                                                    <Button
                                                        size="small"
                                                        variant="outlined"
                                                        color="secondary"
                                                        onClick={() => {
                                                            tacticalAudio.playTab();
                                                            setCableDraftRecipients([relation.factionId]);
                                                            setDiplomacySubTab('cables');
                                                        }}
                                                        sx={{ minWidth: 0, px: 0.7, py: 0.1, fontSize: '0.62rem' }}
                                                    >
                                                        {isEn ? 'Cable' : '发密电'}
                                                    </Button>
                                                </Stack>
                                            )}
                                        </Box>
                                        );
                                    })}
                                </Box>
                            )}

                            {diplomacySubTab === 'cables' && (
                                <DiplomaticCablesPanel
                                    key={cableDraftRecipients.join(',')}
                                    initialRecipients={cableDraftRecipients}
                                />
                            )}

                            {diplomacySubTab === 'goals' && (
                                <Stack spacing={1.25}>
                                    <Stack direction="row" spacing={0.6} alignItems="center" justifyContent="space-between" flexWrap="wrap">
                                        <Typography variant="subtitle2">{t('diplomacy.warGoals')}</Typography>
                                        <Stack direction="row" spacing={0.45}>
                                            <Chip
                                                size="small"
                                                color={diplomacyIa.sanctionCount > 0 ? 'warning' : 'default'}
                                                variant="outlined"
                                                label={translateUi(language, 'diplomacy.sanctionsCount', { count: diplomacyIa.sanctionCount })}
                                                sx={{ height: 19, fontSize: '0.6rem' }}
                                            />
                                            <Chip
                                                size="small"
                                                color={diplomacyIa.ceasefireCount > 0 ? 'info' : 'default'}
                                                variant="outlined"
                                                label={translateUi(language, 'diplomacy.ceasefireCount', { count: diplomacyIa.ceasefireCount })}
                                                sx={{ height: 19, fontSize: '0.6rem' }}
                                            />
                                        </Stack>
                                    </Stack>
                                    {viewedWarGoals.length === 0 ? (
                                        <Typography variant="body2" color="text.secondary">{t('diplomacy.noWarGoals')}</Typography>
                                    ) : viewedWarGoals.map((goal) => {
                                        const goalMeta = diplomacyIa.goalMetaById[goal.id];
                                        return (
                                            <Box key={goal.id} sx={{ border: '1px solid rgba(125,248,255,0.14)', borderRadius: 1, p: 1 }}>
                                                <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between" flexWrap="wrap">
                                                    <Typography variant="body2">
                                                        {t(`diplomacy.goalType.${goal.type}`)}{goal.opponentName ? ` · ${goal.opponentName}` : ''}
                                                    </Typography>
                                                    <Stack direction="row" spacing={0.45}>
                                                        {goal.satisfied && (
                                                            <Chip
                                                                size="small"
                                                                color="success"
                                                                variant="outlined"
                                                                label={translateUi(language, 'diplomacy.ceasefireEligible')}
                                                                sx={{ height: 20, fontSize: '0.6rem' }}
                                                            />
                                                        )}
                                                        <Chip
                                                            size="small"
                                                            label={t(`diplomacy.role.${goal.role}`)}
                                                            color={goal.role === 'attacker' ? 'warning' : 'info'}
                                                        />
                                                    </Stack>
                                                </Stack>
                                                <LinearProgress
                                                    variant="determinate"
                                                    value={goal.progress}
                                                    color={goal.satisfied ? 'success' : 'primary'}
                                                    sx={{ height: 6, borderRadius: 1, mt: 0.5 }}
                                                />
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.45 }}>
                                                    {t('diplomacy.goalProgress', { controlled: goal.controlledCount, total: goal.targetCount, percent: goal.progress })}
                                                    {goal.targetNames?.length > 0 ? ` · ${goal.targetNames.join(' / ')}` : ''}
                                                </Typography>
                                                {goalMeta?.reasonText && (
                                                    <Typography variant="caption" color="warning.light" sx={{ display: 'block', mt: 0.25, fontSize: '0.64rem' }}>
                                                        {translateUi(language, 'diplomacy.goalReasonLabel', { reason: goalMeta.reasonText })}
                                                    </Typography>
                                                )}
                                            </Box>
                                        );
                                    })}

                                    <Divider />

                                    <Box data-testid="diplomacy-sanctions-section">
                                        <Typography variant="subtitle2" gutterBottom>
                                            {translateUi(language, 'diplomacy.sanctionsSection')}
                                        </Typography>
                                        {diplomacyIa.sanctionsList.length === 0 ? (
                                            <Typography variant="caption" color="text.secondary">
                                                {translateUi(language, 'diplomacy.noSanctions')}
                                            </Typography>
                                        ) : (
                                            <Stack spacing={0.6}>
                                                {diplomacyIa.sanctionsList.map((entry) => (
                                                    <Box key={entry.relationKey || entry.factionId} sx={{ border: '1px solid rgba(245,158,11,0.32)', borderRadius: 1, p: 0.75, bgcolor: 'rgba(120, 53, 15, 0.14)' }}>
                                                        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={0.5} flexWrap="wrap">
                                                            <Typography variant="caption" fontWeight={700}>{entry.factionName}</Typography>
                                                            <Stack direction="row" spacing={0.4}>
                                                                {entry.tradePenaltyPct > 0 && (
                                                                    <Chip
                                                                        size="small"
                                                                        color="warning"
                                                                        variant="outlined"
                                                                        label={translateUi(language, 'diplomacy.sanctionsPenalty', { percent: entry.tradePenaltyPct })}
                                                                        sx={{ height: 17, fontSize: '0.58rem' }}
                                                                    />
                                                                )}
                                                                {entry.remainingText && (
                                                                    <Chip
                                                                        size="small"
                                                                        variant="outlined"
                                                                        label={entry.remainingText}
                                                                        sx={{ height: 17, fontSize: '0.58rem' }}
                                                                    />
                                                                )}
                                                            </Stack>
                                                        </Stack>
                                                        {entry.reasonText && (
                                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, fontSize: '0.62rem' }}>
                                                                {translateUi(language, 'diplomacy.goalReasonLabel', { reason: entry.reasonText })}
                                                            </Typography>
                                                        )}
                                                    </Box>
                                                ))}
                                            </Stack>
                                        )}
                                    </Box>

                                    {diplomacyIa.resolvedOutcomes.length > 0 && (
                                        <Box data-testid="diplomacy-outcomes-section">
                                            <Typography variant="subtitle2" gutterBottom>
                                                {translateUi(language, 'diplomacy.recentOutcomes')}
                                            </Typography>
                                            <Stack spacing={0.5}>
                                                {diplomacyIa.resolvedOutcomes.slice(0, 4).map((item) => (
                                                    <Box key={item.id} sx={{ borderLeft: '2px solid rgba(56,189,248,0.45)', pl: 0.75, py: 0.2 }}>
                                                        <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>
                                                            {item.title}
                                                        </Typography>
                                                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.62rem' }}>
                                                            {item.reasonText}
                                                        </Typography>
                                                    </Box>
                                                ))}
                                            </Stack>
                                        </Box>
                                    )}
                                </Stack>
                            )}
                        </Stack>
                    );
                })()}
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
                            {Object.values(factions || {}).map((f) => (
                                <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <FactionDetails selectedFactionId={selectedFactionId} initialSubTab={factionStartView} />
                </Stack>
            </TabPanel>
        </Box>
    );
}

export default React.memo(InfoPanel);
