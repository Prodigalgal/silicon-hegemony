import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Badge,
    Box,
    Button,
    ButtonBase,
    Chip,
    CircularProgress,
    IconButton,
    LinearProgress,
    Popover,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import ChatIcon from '@mui/icons-material/Chat';
import WifiIcon from '@mui/icons-material/Wifi';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ForumIcon from '@mui/icons-material/Forum';
import DashboardCustomizeIcon from '@mui/icons-material/DashboardCustomize';
import SettingsIcon from '@mui/icons-material/Settings';
import BoltIcon from '@mui/icons-material/Bolt';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import MemoryIcon from '@mui/icons-material/Memory';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import { setPaused, simulationSpeedChanged, submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { areGameShellViewModelsEqual, selectTopCommandTelemetry } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { ACTION_TYPES, SEASONS } from '@silicon-hegemony/core/game/constants.js';
import { getEraDefinition } from '@silicon-hegemony/core/game/eraCatalog.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import EraResearchPanel from './EraResearchPanel.jsx';

const SPEED_OPTIONS = [
    { value: 1, label: '1x', keyHint: '1' },
    { value: 2, label: '2x', keyHint: '2' },
    { value: 4, label: '4x', keyHint: '3' },
];

export default function TopCommandBar({
    barRef,
    shellViewModel = {},
    leftOpen,
    rightOpen,
    settingsOpen,
    onlineChatOpen = false,
    unreadChatCount = 0,
    soundMuted = false,
    fogOfWarEnabled = false,
    humanCommandTelemetry = null,
    onJumpNextIdleCorps,
    onToggleFogOfWar,
    onQuickDraftCommand,
    onOpenDiplomacy,
    onToggleLeft,
    onToggleRight,
    onToggleOnlineChat,
    onOpenSettings,
    onOpenAiIntel,
    onOpenOverview,
    onOpenChronicle,
    onToggleShortcuts,
    onToggleMute,
    onToggleCrisisAlert,
}) {
    const dispatch = useDispatch();
    const gameClient = useGameClient();
    const { t, language } = useI18n();
    const isPaused = useSelector((state) => state.game.isPaused);
    const room = useSelector(selectRoom);
    const isOnline = Boolean(room?.isOnline && gameClient?.isOnline);
    const canControlTime = !isOnline || Boolean(room?.isHost);
    const {
        activeCrisis,
        coalitionTarget,
        humanFactionSummary,
        season,
        simulationDay,
        simulationSpeed,
    } = useSelector(
        selectTopCommandTelemetry,
        areGameShellViewModelsEqual,
    );
    const seasonName = SEASONS[season ?? 0]?.name || '';

    const {
        activeOperationCount = 0,
        gameStatus = 'setup',
        queuedAiCount = 0,
        thinkingAiCount = 0,
        thinkingFactionNames = [],
        turnNumber = 1,
    } = shellViewModel;
    const displayedThinkingNames = thinkingFactionNames.length > 2
        ? `${thinkingFactionNames.slice(0, 2).join(', ')} +${thinkingFactionNames.length - 2}`
        : thinkingFactionNames.join(', ');
    const thinkingBadgeLabel = thinkingAiCount > 0 && thinkingFactionNames.length > 0
        ? `${t('game.statusStrip.aiThinkingNames', { names: displayedThinkingNames })}${queuedAiCount > 0 ? t('game.statusStrip.aiQueuedSuffix', { count: queuedAiCount }) : ''}`
        : `${t('game.statusStrip.aiThinking', { count: thinkingAiCount })}${queuedAiCount > 0 ? t('game.statusStrip.aiQueuedSuffix', { count: queuedAiCount }) : ''}`;
    const thinkingTooltipTitle = thinkingFactionNames.length > 0
        ? `${t('hud.rail.ai')} [I] · ${thinkingFactionNames.join(', ')}`
        : `${t('hud.rail.ai')} [I]`;

    const handleSpeedSelect = (_event, nextValue) => {
        if (!nextValue || !canControlTime) return;
        if (nextValue === 'pause') {
            tacticalAudio.playPause(true);
            if (isOnline) {
                void gameClient.setPaused(true);
            } else {
                dispatch(setPaused(true));
            }
            return;
        }
        tacticalAudio.playPause(false);
        tacticalAudio.playClick();
        if (isOnline) {
            if (isPaused) void gameClient.setPaused(false);
            void gameClient.setSimulationSpeed(Number(nextValue));
        } else {
            if (isPaused) {
                dispatch(setPaused(false));
            }
            dispatch(simulationSpeedChanged(Number(nextValue)));
        }
    };

    const currentSpeedControl = isPaused ? 'pause' : (SPEED_OPTIONS.some((o) => o.value === simulationSpeed) ? simulationSpeed : 1);
    const isPlayable = gameStatus !== 'setup' && gameStatus !== 'finished';
    const apPercent = humanFactionSummary?.actionPointCap > 0
        ? Math.min(100, Math.round((humanFactionSummary.actionPoints / humanFactionSummary.actionPointCap) * 100))
        : 0;
    const [eraAnchorEl, setEraAnchorEl] = useState(null);
    const humanEra = humanFactionSummary?.era || null;
    const humanEraDef = humanEra ? getEraDefinition(humanEra.index) : null;
    const humanEraPct = humanEra ? Math.min(100, Math.round((Number(humanEra.progress) || 0) * 100)) : 0;
    const handleSelectEraPlan = (planId) => {
        if (!humanFactionSummary?.id || !planId) return;
        tacticalAudio.playClick();
        dispatch(submitPlayerOperations({
            factionId: humanFactionSummary.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN,
                planId,
                plan_id: planId,
            }],
            metadata: { reason: `切换时代科研策略计划：${planId}` },
        }));
    };

    const humanEraTooltip = humanEra && humanEraDef ? (
        <Box sx={{ p: 0.4, maxWidth: 280 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: humanEraDef.color, display: 'block' }}>
                {language === 'en'
                    ? `Era ${humanEraDef.index} · ${humanEraDef.en} (Click for Strategic Plans)`
                    : `Era ${humanEraDef.index} · ${humanEraDef.zh}时代（点击管理科研策略计划）`}
            </Typography>
            <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block', mt: 0.3, lineHeight: 1.35 }}>
                {language === 'en' ? humanEraDef.descEn : humanEraDef.descZh}
            </Typography>
            {humanEra.milestones && humanEra.nextEraId ? (
                <Box sx={{ mt: 0.65, pt: 0.55, borderTop: '1px solid rgba(148,163,184,0.25)', fontSize: '0.68rem', fontFamily: 'var(--sh-font-mono)' }}>
                    <Box sx={{ color: '#f0d38a', fontWeight: 700, mb: 0.35 }}>
                        {language === 'en'
                            ? `Auto-Evolution → ${getEraDefinition(humanEra.nextEraId).en} (${humanEraPct}%)`
                            : `自然演进 → ${getEraDefinition(humanEra.nextEraId).zh}时代 (${humanEraPct}%)`}
                    </Box>
                    <Box sx={{ color: humanEra.milestones.population?.met ? '#4ade80' : '#e2e8f0' }}>
                        {language === 'en' ? 'Pop Units' : '活体人口'}: {humanEra.milestones.population?.cur ?? 0}/{humanEra.milestones.population?.req ?? 0}
                    </Box>
                    <Box sx={{ color: humanEra.milestones.buildings?.met ? '#4ade80' : '#e2e8f0' }}>
                        {language === 'en' ? 'Sites & Farms' : '建筑与农田'}: {humanEra.milestones.buildings?.cur ?? 0}/{humanEra.milestones.buildings?.req ?? 0}
                        {humanEra.milestones.buildings?.keyBuildingMet === false ? (language === 'en' ? ' (Key site needed)' : ' (缺关键建筑)') : ''}
                    </Box>
                    <Box sx={{ color: humanEra.milestones.economy?.met ? '#4ade80' : '#e2e8f0' }}>
                        {language === 'en' ? 'Output / GDP' : '累计产值'}: {humanEra.milestones.economy?.cur ?? 0}/{humanEra.milestones.economy?.req ?? 0}
                    </Box>
                    {humanEra.milestones.plans && (
                        <Box sx={{ color: humanEra.milestones.plans.met ? '#4ade80' : '#fde68a' }}>
                            {language === 'en' ? 'Strategic Plans' : '科研策略计划'}: {humanEra.milestones.plans.cur ?? 0}/{humanEra.milestones.plans.req ?? 0}
                        </Box>
                    )}
                    <Box sx={{ color: humanEra.milestones.maturity?.met ? '#4ade80' : '#e2e8f0' }}>
                        {language === 'en' ? 'Era Maturity' : '时代沉淀'}: {Math.floor((humanEra.milestones.maturity?.cur ?? 0) / 60)}d / {Math.ceil((humanEra.milestones.maturity?.req ?? 0) / 60)}d ({humanEra.milestones.maturity?.cur ?? 0}s/{humanEra.milestones.maturity?.req ?? 0}s)
                    </Box>
                    <Box sx={{ color: '#93c5fd', mt: 0.45, fontSize: '0.64rem' }}>
                        {language === 'en' ? humanEraDef.unlockHighlightEn : humanEraDef.unlockHighlightZh}
                    </Box>
                </Box>
            ) : (
                <Typography variant="caption" sx={{ color: '#22d3ee', display: 'block', mt: 0.45, fontWeight: 700 }}>
                    {language === 'en' ? humanEraDef.unlockHighlightEn : humanEraDef.unlockHighlightZh}
                </Typography>
            )}
        </Box>
    ) : '';

    return (
        <Box ref={barRef} component="header" className="game-top-bar" data-testid="top-command-bar">
            {/* Left Cluster: Faction Emblem Crest + Resources */}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, flexShrink: 1 }}>
                {humanFactionSummary ? (
                    <Stack
                        direction="row"
                        spacing={1.1}
                        alignItems="center"
                        sx={{
                            px: 1.1,
                            py: 0.45,
                            borderRadius: '4px',
                            bgcolor: 'rgba(7, 15, 28, 0.82)',
                            border: '1px solid rgba(212, 169, 79, 0.30)',
                            borderLeft: `3px solid ${humanFactionSummary.color}`,
                            minWidth: 0,
                        }}
                    >
                        <Chip
                            size="small"
                            label={t('hud.cmdBadge')}
                            color="primary"
                            variant="outlined"
                            sx={{
                                height: 18,
                                fontSize: '0.62rem',
                                fontFamily: 'var(--sh-font-mono)',
                                fontWeight: 700,
                                display: { xs: 'none', sm: 'inline-flex' },
                            }}
                        />
                        <Typography variant="caption" className="sh-display" fontWeight={800} noWrap sx={{ maxWidth: { xs: 84, md: 125 } }}>
                            {humanFactionSummary.name}
                        </Typography>
                        {humanEraDef && (
                            <>
                                <Tooltip title={humanEraTooltip} arrow>
                                    <ButtonBase
                                        data-testid="top-era-badge"
                                        data-era-id={humanEraDef.id}
                                        data-era-index={humanEraDef.index}
                                        aria-label={language === 'en' ? 'Open era research' : '打开时代科研'}
                                        aria-expanded={Boolean(eraAnchorEl)}
                                        onClick={(e) => {
                                            tacticalAudio.playClick();
                                            setEraAnchorEl(e.currentTarget);
                                        }}
                                        sx={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            minWidth: 78,
                                            px: 0.7,
                                            py: 0.2,
                                            borderRadius: '4px',
                                            bgcolor: `${humanEraDef.color}22`,
                                            border: `1px solid ${humanEraDef.color}88`,
                                            cursor: 'pointer',
                                            '&.Mui-focusVisible': { outline: '2px solid #93c5fd', outlineOffset: 1 },
                                        }}
                                    >
                                        <Stack direction="row" spacing={0.4} alignItems="center" justifyContent="space-between" className="sh-mono" sx={{ fontSize: '0.66rem', fontWeight: 800, color: '#f8fafc', lineHeight: 1.2 }}>
                                            <span>{language === 'en' ? humanEraDef.shortEn : humanEraDef.zh}</span>
                                            <span style={{ color: humanEraDef.color, fontSize: '0.60rem' }}>
                                                {humanEra.nextEraId ? `${humanEraPct}%` : 'MAX'}
                                            </span>
                                        </Stack>
                                        <LinearProgress
                                            variant="determinate"
                                            value={humanEra.nextEraId ? humanEraPct : 100}
                                            sx={{
                                                mt: 0.25,
                                                height: 2.5,
                                                borderRadius: 2,
                                                bgcolor: 'rgba(148, 163, 184, 0.22)',
                                                '& .MuiLinearProgress-bar': { bgcolor: humanEraDef.color },
                                            }}
                                        />
                                    </ButtonBase>
                                </Tooltip>
                                <Popover
                                    open={Boolean(eraAnchorEl)}
                                    anchorEl={eraAnchorEl}
                                    onClose={() => setEraAnchorEl(null)}
                                    anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                                    transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                                    PaperProps={{
                                        'data-testid': 'era-strategic-plans-popover',
                                        role: 'dialog',
                                        'aria-label': language === 'en' ? 'Era research' : '时代科研',
                                        sx: {
                                            mt: 0.8,
                                            width: 'min(380px, calc(100vw - 36px))',
                                            maxHeight: 'min(72vh, 600px)',
                                            overflowY: 'auto',
                                            p: 1.2,
                                            bgcolor: 'rgba(11, 22, 39, 0.97)',
                                            border: `1px solid ${humanEraDef.color}88`,
                                            color: '#f1f5f9',
                                            boxShadow: '0 16px 36px rgba(2, 6, 23, 0.76)',
                                        },
                                    }}
                                >
                                    <EraResearchPanel
                                        key={humanEra.index}
                                        era={humanEra}
                                        factionId={humanFactionSummary.id}
                                        language={language}
                                        onSelect={handleSelectEraPlan}
                                        onClose={() => setEraAnchorEl(null)}
                                    />
                                </Popover>
                            </>
                        )}
                        <Tooltip title={t('hud.resources.ap')}>
                            <Box sx={{ display: { xs: 'none', md: 'flex' }, flexDirection: 'column', minWidth: 66 }}>
                                <Stack direction="row" spacing={0.35} alignItems="center" className="sh-mono" sx={{ color: 'primary.light', fontSize: '0.7rem', fontWeight: 700 }}>
                                    <BoltIcon sx={{ fontSize: 13 }} />
                                    <span>{humanFactionSummary.actionPoints}/{humanFactionSummary.actionPointCap}</span>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={apPercent}
                                    color="primary"
                                    sx={{ height: 2.5, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                                />
                            </Box>
                        </Tooltip>
                        <Tooltip title={t('hud.resources.money')}>
                            <Stack direction="row" spacing={0.25} alignItems="center" className="sh-mono" sx={{ color: humanFactionSummary.bankrupt ? 'error.light' : 'success.light', fontSize: '0.72rem', fontWeight: 700 }}>
                                <AttachMoneyIcon sx={{ fontSize: 13 }} />
                                <span>{humanFactionSummary.money.toLocaleString()}</span>
                                <Box component="span" sx={{ color: humanFactionSummary.netIncome < 0 ? 'error.light' : 'success.main', fontSize: '0.64rem', ml: 0.2 }}>
                                    ({humanFactionSummary.netIncome >= 0 ? `+${humanFactionSummary.netIncome}` : humanFactionSummary.netIncome})
                                </Box>
                            </Stack>
                        </Tooltip>
                        <Tooltip title={t('hud.resources.compute')}>
                            <Stack
                                direction="row"
                                spacing={0.3}
                                alignItems="center"
                                className="sh-mono"
                                sx={{ color: 'secondary.light', fontSize: '0.72rem', fontWeight: 700, display: { xs: 'none', lg: 'flex' } }}
                            >
                                <MemoryIcon sx={{ fontSize: 13 }} />
                                <span>{humanFactionSummary.computingPower}</span>
                            </Stack>
                        </Tooltip>
                        {humanCommandTelemetry && (
                            <Tooltip title={language === 'en' ? 'Jump to next idle corps [N]' : '跳转至下一支待命空闲兵团 [N]'}>
                                <Chip
                                    clickable
                                    size="small"
                                    data-testid="top-idle-corps-chip"
                                    color={(humanCommandTelemetry.idleCorps?.length || 0) > 0 ? 'warning' : 'default'}
                                    variant={(humanCommandTelemetry.idleCorps?.length || 0) > 0 ? 'filled' : 'outlined'}
                                    label={language === 'en'
                                        ? `Idle ${humanCommandTelemetry.idleCorps?.length || 0} [N]`
                                        : `待命 ${humanCommandTelemetry.idleCorps?.length || 0} [N]`}
                                    onClick={() => onJumpNextIdleCorps?.()}
                                    sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700, fontFamily: 'var(--sh-font-mono)' }}
                                />
                            </Tooltip>
                        )}
                        {humanCommandTelemetry && (
                            <Tooltip title={language === 'en' ? 'Toggle Fog-of-War overlay [F]' : '切换玩家战争迷雾视野遮蔽 [F]'}>
                                <Chip
                                    clickable
                                    size="small"
                                    data-testid="top-fog-toggle-chip"
                                    color={fogOfWarEnabled ? 'info' : 'default'}
                                    variant={fogOfWarEnabled ? 'filled' : 'outlined'}
                                    label={language === 'en'
                                        ? `Fog ${fogOfWarEnabled ? `${humanCommandTelemetry.intelHops}H` : 'OFF'}`
                                        : `迷雾 ${fogOfWarEnabled ? `${humanCommandTelemetry.intelHops}格` : '关'}`}
                                    onClick={() => onToggleFogOfWar?.()}
                                    sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700, display: { xs: 'none', xl: 'inline-flex' } }}
                                />
                            </Tooltip>
                        )}
                        {humanCommandTelemetry?.needsDoctrine && (
                            <Chip
                                clickable
                                size="small"
                                color="warning"
                                variant="outlined"
                                label={language === 'en' ? 'Pick Doctrine!' : '未选战略!'}
                                onClick={() => onQuickDraftCommand?.('CHOOSE_DOCTRINE')}
                                sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700, display: { xs: 'none', xl: 'inline-flex' } }}
                            />
                        )}
                        {!humanCommandTelemetry?.needsDoctrine && humanCommandTelemetry?.needsResearch && (
                            <Chip
                                clickable
                                size="small"
                                color="secondary"
                                variant="outlined"
                                label={language === 'en' ? 'Idle Tech!' : '无在研科技!'}
                                onClick={() => onQuickDraftCommand?.('RESEARCH_TECHNOLOGY')}
                                sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700, display: { xs: 'none', xl: 'inline-flex' } }}
                            />
                        )}
                        {(humanCommandTelemetry?.pendingProposals || 0) > 0 && (
                            <Chip
                                clickable
                                size="small"
                                color="error"
                                variant="filled"
                                label={language === 'en'
                                    ? `Diplo Offer (${humanCommandTelemetry.pendingProposals})`
                                    : `外交提案 (${humanCommandTelemetry.pendingProposals})`}
                                onClick={() => onOpenDiplomacy?.()}
                                sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700 }}
                            />
                        )}
                    </Stack>
                ) : (
                    <Stack
                        direction="row"
                        spacing={0.85}
                        alignItems="center"
                        sx={{
                            px: 1.1,
                            py: 0.45,
                            borderRadius: '4px',
                            bgcolor: 'rgba(7, 15, 28, 0.82)',
                            border: '1px solid rgba(82, 168, 200, 0.38)',
                        }}
                    >
                        <VisibilityIcon sx={{ fontSize: 15, color: 'secondary.light' }} />
                        <Chip
                            size="small"
                            label={t('hud.obsBadge')}
                            color="secondary"
                            variant="outlined"
                            sx={{ height: 18, fontSize: '0.62rem', fontFamily: 'var(--sh-font-mono)', fontWeight: 700 }}
                        />
                        <Typography variant="caption" className="sh-display" color="secondary.light" fontWeight={700} noWrap>
                            {t('hud.observerMode')}
                        </Typography>
                    </Stack>
                )}
            </Stack>

            {/* Center Cluster: Chronometer + Simulation Speed + Live Intel Pills */}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
                <Stack
                    direction="row"
                    spacing={0.85}
                    alignItems="center"
                    sx={{
                        px: 1.1,
                        py: 0.4,
                        borderRadius: '4px',
                        bgcolor: 'rgba(7, 15, 28, 0.82)',
                        border: '1px solid rgba(212, 169, 79, 0.26)',
                    }}
                >
                    <Box className={`game-status-dot ${isPaused ? 'is-paused' : ''}`} />
                    <Typography variant="caption" className="sh-mono" fontWeight={700} noWrap>
                        {t('hud.dayLabel', { day: simulationDay })} · {seasonName ? `${seasonName} · ` : ''}{t('game.statusStrip.turn', { turn: turnNumber })}
                    </Typography>
                </Stack>
                {activeCrisis && (
                    <Tooltip title={t('game.crisisReopenTooltip')}>
                        <Chip
                            size="small"
                            color={activeCrisis.severity === 'info' ? 'info' : (activeCrisis.severity === 'warning' ? 'warning' : 'error')}
                            variant="filled"
                            clickable={Boolean(onToggleCrisisAlert)}
                            onClick={() => {
                                if (!onToggleCrisisAlert) return;
                                tacticalAudio.playClick();
                                onToggleCrisisAlert();
                            }}
                            label={t('hud.crisisBadge', {
                                name: language === 'en' ? (activeCrisis.enName || activeCrisis.name) : activeCrisis.name,
                                turns: activeCrisis.turnsLeft,
                            })}
                            sx={{ height: 22, fontSize: '0.66rem', fontWeight: 700, cursor: onToggleCrisisAlert ? 'pointer' : 'default', display: { xs: 'none', md: 'inline-flex' } }}
                        />
                    </Tooltip>
                )}
                {coalitionTarget && !activeCrisis && (
                    <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        label={t('hud.coalitionBadge')}
                        sx={{ height: 22, fontSize: '0.66rem', fontWeight: 700, display: { xs: 'none', md: 'inline-flex' } }}
                    />
                )}

                <Tooltip title={!canControlTime ? t('online.hostOnlyControl') : ''}>
                    <span>
                        <ToggleButtonGroup
                            size="small"
                            exclusive
                            disabled={!isPlayable || !canControlTime}
                            value={currentSpeedControl}
                            onChange={handleSpeedSelect}
                            aria-label={t('hud.speed.pause')}
                            sx={{
                                bgcolor: 'rgba(6, 10, 16, 0.86)',
                                borderRadius: '4px',
                                '& .MuiToggleButton-root': {
                                    borderColor: 'rgba(148, 163, 184, 0.22)',
                                    color: 'text.secondary',
                                    px: 0.9,
                                    py: 0.35,
                                    fontSize: '0.72rem',
                                    fontFamily: 'var(--sh-font-mono)',
                                    fontWeight: 700,
                                },
                                '& .Mui-selected': {
                                    bgcolor: 'rgba(217, 168, 78, 0.22) !important',
                                    color: 'primary.light',
                                    borderColor: 'rgba(217, 168, 78, 0.6) !important',
                                },
                            }}
                        >
                            <ToggleButton value="pause" aria-label={t('hud.speed.pause')} title={`${t('hud.speed.pause')} [Space]`}>
                                <PauseIcon sx={{ fontSize: 15 }} />
                            </ToggleButton>
                            {SPEED_OPTIONS.map((option) => (
                                <ToggleButton
                                    key={option.value}
                                    value={option.value}
                                    title={`${option.label} [${option.keyHint}]`}
                                >
                                    {option.value === 1 ? <PlayArrowIcon sx={{ fontSize: 15, mr: 0.2 }} /> : null}
                                    {option.label}
                                </ToggleButton>
                            ))}
                        </ToggleButtonGroup>
                    </span>
                </Tooltip>

                {isOnline && (
                    <Chip
                        size="small"
                        icon={<WifiIcon sx={{ fontSize: 13 }} />}
                        color={room.isConnected ? 'success' : 'warning'}
                        variant="outlined"
                        className="sh-mono"
                        data-testid="top-online-room-chip"
                        label={`${room.roomCode || 'MP'}${room.pingMs !== null ? ` · ${room.pingMs}ms` : ''} · ${room.isHost ? t('online.hostBadge') : (room.myFactionId ? t('online.guestBadge') : t('online.spectatorBadge'))}`}
                        sx={{ height: 22, fontSize: '0.67rem', fontWeight: 700, display: { xs: 'none', md: 'inline-flex' } }}
                    />
                )}

                <Tooltip title={thinkingTooltipTitle}>
                    <Chip
                        clickable
                        size="small"
                        onClick={() => {
                            tacticalAudio.playTab();
                            onOpenAiIntel?.();
                        }}
                        icon={thinkingAiCount > 0 ? <CircularProgress size={11} color="inherit" /> : undefined}
                        className="sh-mono"
                        data-testid="top-ai-thinking-chip"
                        label={thinkingBadgeLabel}
                        color={thinkingAiCount > 0 ? 'secondary' : (queuedAiCount > 0 ? 'info' : 'default')}
                        variant={thinkingAiCount > 0 ? 'filled' : 'outlined'}
                        sx={{
                            fontWeight: 700,
                            fontSize: '0.71rem',
                            maxWidth: 260,
                            display: { xs: 'none', sm: 'inline-flex' },
                            animation: thinkingAiCount > 0 ? 'shPulseGlow 2.1s infinite ease-in-out' : 'none',
                        }}
                    />
                </Tooltip>

                <Tooltip title={t('hud.rail.overview')}>
                    <Chip
                        clickable
                        size="small"
                        onClick={() => {
                            tacticalAudio.playTab();
                            onOpenOverview?.();
                        }}
                        className="sh-mono"
                        label={t('game.statusStrip.ops', { count: activeOperationCount })}
                        variant="outlined"
                        sx={{
                            fontWeight: 700,
                            fontSize: '0.71rem',
                            display: { xs: 'none', lg: 'inline-flex' },
                        }}
                    />
                </Tooltip>
            </Stack>

            {/* Right Cluster: Comms / Online Chat / Mute / Hotkeys / Command Drawer / Settings */}
            <Stack direction="row" spacing={0.6} alignItems="center" sx={{ flexShrink: 0 }}>
                {isOnline && (
                    <Tooltip title={t('online.chatTitle')}>
                        <IconButton
                            size="small"
                            data-testid="toggle-online-chat-btn"
                            color={onlineChatOpen ? 'secondary' : 'default'}
                            onClick={() => {
                                tacticalAudio.playTab();
                                onToggleOnlineChat?.();
                            }}
                            sx={{
                                border: '1px solid rgba(56, 217, 245, 0.34)',
                                borderRadius: '4px',
                            }}
                        >
                            <Badge badgeContent={unreadChatCount} color="error" max={99}>
                                <ChatIcon fontSize="small" />
                            </Badge>
                        </IconButton>
                    </Tooltip>
                )}
                <Tooltip title={`${t('hud.toggleComms')} [L]`}>
                    <Button
                        size="small"
                        variant={leftOpen ? 'contained' : 'outlined'}
                        color={leftOpen ? 'primary' : 'inherit'}
                        startIcon={<ForumIcon sx={{ fontSize: 15 }} />}
                        onClick={() => {
                            tacticalAudio.playTab();
                            onToggleLeft?.();
                        }}
                        sx={{ minWidth: 'auto', px: 1, fontSize: '0.74rem' }}
                    >
                        <Box component="span" sx={{ display: { xs: 'none', xl: 'inline' } }}>
                            {t('hud.toggleComms')}
                        </Box>
                    </Button>
                </Tooltip>

                <Tooltip title={`${soundMuted ? t('hud.unmuteAudio') : t('hud.muteAudio')} [M]`}>
                    <IconButton
                        size="small"
                        data-testid="toggle-mute-btn"
                        aria-label={soundMuted ? t('hud.unmuteAudio') : t('hud.muteAudio')}
                        color={soundMuted ? 'default' : 'primary'}
                        onClick={onToggleMute}
                        sx={{
                            border: '1px solid rgba(148, 163, 184, 0.24)',
                            borderRadius: '4px',
                        }}
                    >
                        {soundMuted ? <VolumeOffIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
                    </IconButton>
                </Tooltip>

                <Tooltip title={t('hud.openChronicle')}>
                    <IconButton
                        size="small"
                        data-testid="open-chronicle-btn"
                        aria-label={t('hud.openChronicle')}
                        onClick={() => {
                            tacticalAudio.playTab();
                            onOpenChronicle?.();
                        }}
                        sx={{
                            border: '1px solid rgba(217, 168, 78, 0.34)',
                            borderRadius: '4px',
                            color: 'primary.light',
                        }}
                    >
                        <EmojiEventsIcon fontSize="small" />
                    </IconButton>
                </Tooltip>

                <Tooltip title={`${t('hud.shortcutsBtn')} [?]`}>
                    <IconButton
                        size="small"
                        data-testid="open-shortcuts-btn"
                        aria-label={t('hud.shortcutsBtn')}
                        onClick={() => {
                            tacticalAudio.playClick();
                            onToggleShortcuts?.();
                        }}
                        sx={{
                            border: '1px solid rgba(148, 163, 184, 0.24)',
                            borderRadius: '4px',
                        }}
                    >
                        <HelpOutlineIcon fontSize="small" />
                    </IconButton>
                </Tooltip>

                <Tooltip title={`${t('hud.toggleCommand')} [K]`}>
                    <Button
                        size="small"
                        aria-label={t('hud.toggleCommand')}
                        aria-expanded={rightOpen}
                        aria-controls="game-command-drawer-panel"
                        variant={rightOpen ? 'contained' : 'outlined'}
                        color={rightOpen ? 'primary' : 'inherit'}
                        startIcon={<DashboardCustomizeIcon sx={{ fontSize: 15 }} />}
                        onClick={() => {
                            tacticalAudio.playTab();
                            onToggleRight?.();
                        }}
                        sx={{ minWidth: 'auto', px: 1, fontSize: '0.74rem' }}
                    >
                        <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                            {t('hud.toggleCommand')}
                        </Box>
                    </Button>
                </Tooltip>

                <Tooltip title={t('settings.open')}>
                    <IconButton
                        size="small"
                        aria-label={t('settings.open')}
                        data-testid="open-settings-btn"
                        color={settingsOpen ? 'primary' : 'default'}
                        onClick={() => {
                            tacticalAudio.playClick();
                            onOpenSettings?.();
                        }}
                        sx={{
                            border: '1px solid rgba(217, 168, 78, 0.34)',
                            borderRadius: '4px',
                        }}
                    >
                        <SettingsIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Stack>
        </Box>
    );
}
