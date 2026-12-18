import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    Collapse,
    IconButton,
    LinearProgress,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import MemoryIcon from '@mui/icons-material/Memory';
import PsychologyIcon from '@mui/icons-material/Psychology';
import SettingsIcon from '@mui/icons-material/Settings';
import KeyIcon from '@mui/icons-material/Key';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import RefreshIcon from '@mui/icons-material/Refresh';
import CodeIcon from '@mui/icons-material/Code';
import { AI_COOLDOWN_MS } from '@silicon-hegemony/core/engine/realtime/realtimeConstants.js';
import { selectAiLiveProgressByFactionId } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { AIServiceController } from '@silicon-hegemony/core/ai/runtime';
import { AI_EXECUTION_MODES, isMcpTokenMode } from '@silicon-hegemony/core/services/aiProviders.js';
import {
    McpHostBridgeController,
    buildMcpClientConfigJson,
    createMcpTokenSession,
    getPublicMcpEndpointUrl,
    rotateMcpFactionToken,
} from '@silicon-hegemony/core/services/mcpFactionBridge.js';
import { useGameClient } from '../../hooks/useGameClient.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import TacticalSubTabs from '../ui/TacticalSubTabs.jsx';
import LocalCivicReviews from './LocalCivicReviews.jsx';

function translateSafe(t, key, fallback) {
    const val = t(key);
    return val !== key ? val : (fallback ?? key);
}

function translateIntentOrOp(type, t) {
    if (!type) return '';
    const intentKey = `commandIntents.${type}`;
    const intentVal = t(intentKey);
    if (intentVal !== intentKey) return intentVal;
    const actionKey = `actions.type.${type}`;
    const actionVal = t(actionKey);
    if (actionVal !== actionKey) return actionVal;
    return type;
}

function translateTech(techId, t) {
    if (!techId) return '';
    return translateSafe(t, `technology.${techId}.name`, techId);
}

function formatLatency(ms, t) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    if (ms >= 1000) return t('aiIntel.latencySec', { sec: (ms / 1000).toFixed(1) });
    return t('aiIntel.latencyMs', { ms: Math.round(ms) });
}

function getAiStatusChipColor(status) {
    if (status === 'thinking') return 'secondary';
    if (status === 'ready') return 'info';
    if (status === 'cooldown') return 'warning';
    if (status === 'defeated') return 'error';
    return 'default';
}

function getDecisionStatusChipColor(status) {
    if (status === 'accepted' || status === 'resolved') return 'success';
    if (status === 'deferred' || status === 'admitting') return 'warning';
    if (status === 'rejected' || status === 'failed' || status === 'has_failure') return 'error';
    return 'default';
}

function getSourceChipColor(source) {
    if (source === 'llm') return 'info';
    if (source === 'mcp') return 'secondary';
    if (source === 'fallback') return 'warning';
    if (source === 'error') return 'error';
    return 'default';
}

function formatRosterStatusLabel(ai, t, computeDelaySec) {
    if (ai.status === 'cooldown') {
        const remainSec = Math.max(0, Math.ceil((ai.cooldownRemainingMs ?? 0) / 1000));
        return remainSec > 0 ? t('aiIntel.cooldownLeft', { sec: remainSec }) : translateSafe(t, 'aiIntel.status.cooldown', 'cooldown');
    }
    if (ai.status === 'idle' && ai.idleReason) {
        if (ai.idleReason === 'waiting_ap') {
            return t('aiIntel.idleReason.waiting_ap', { ap: ai.actionPoints ?? 0 });
        }
        if (ai.idleReason === 'queue_full') {
            return t('aiIntel.idleReason.queue_full', {
                queued: ai.queuedOperationCount ?? 0,
                cap: ai.commandQueueCap ?? 4,
            });
        }
        if (ai.idleReason === 'compute_throttled') {
            const delaySec = computeDelaySec || Math.max(1, Math.ceil(((ai.computeReadiness?.effectiveEligibleAtMs ?? 0) - (ai.simulationTimeMs ?? 0)) / 1000));
            return t('aiIntel.idleReason.compute_throttled', { sec: delaySec });
        }
        const reasonKey = `aiIntel.idleReason.${ai.idleReason}`;
        const translated = t(reasonKey);
        if (translated !== reasonKey) {
            return translated;
        }
    }
    return translateSafe(t, `aiIntel.status.${ai.status || 'idle'}`, ai.status);
}

function computeLiveStageProgressPct(req) {
    const stage = req?.stage;
    if (stage === 'building_prompt') return 10;
    if (stage === 'connecting') return 18;
    if (stage === 'reasoning') {
        return Math.min(78, 26 + Math.floor((req?.reasoningChars || 0) / 140));
    }
    if (stage === 'streaming_output') {
        return Math.min(94, 80 + Math.floor((req?.contentChars || 0) / 180));
    }
    if (stage === 'parsing_admitting') return 97;
    if (stage === 'retrying') return 42;
    return 15;
}

const AiThinkingLiveCard = React.memo(function AiThinkingLiveCard({ factionId, baseRequest, t }) {
    const gameClient = useGameClient();
    const room = useSelector(selectRoom);
    const isOnline = Boolean(room?.isOnline && gameClient?.isOnline);
    const canForceReset = !isOnline || Boolean(room?.isHost);
    const liveProgress = useSelector((state) => selectAiLiveProgressByFactionId(state, factionId));
    const req = liveProgress ? { ...(baseRequest || {}), ...liveProgress } : baseRequest;
    const startedAtWallMs = req?.startedAtWallMs ?? null;
    const [nowWallMs, setNowWallMs] = useState(() => Date.now());

    useEffect(() => {
        if (!startedAtWallMs) return undefined;
        setNowWallMs(Date.now());
        const timer = window.setInterval(() => setNowWallMs(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [startedAtWallMs]);

    const stageKey = req?.stage ? `aiIntel.stage.${req.stage}` : null;
    const stageLabel = stageKey ? translateSafe(t, stageKey, req.stage) : null;
    const thinkingElapsedSec = startedAtWallMs
        ? Math.max(0, Math.floor((nowWallMs - startedAtWallMs) / 1000))
        : null;
    const progressPct = computeLiveStageProgressPct(req);

    return (
        <Box
            sx={{
                mt: 0.8,
                p: 0.75,
                borderRadius: '5px',
                bgcolor: 'rgba(6, 12, 24, 0.72)',
                border: '1px solid rgba(56, 217, 245, 0.25)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 0.45 }}>
                <Stack direction="row" spacing={0.5} alignItems="center">
                    {stageLabel && (
                        <Chip
                            size="small"
                            color={req?.stage === 'retrying' ? 'warning' : 'secondary'}
                            label={stageLabel}
                            sx={{ height: 18, fontSize: '0.64rem', fontWeight: 700 }}
                        />
                    )}
                    {(req?.attempt > 1 || req?.stage === 'retrying') && (
                        <Chip
                            size="small"
                            variant="outlined"
                            color="warning"
                            className="sh-mono"
                            label={t('aiIntel.retryAttempt', {
                                attempt: req.attempt ?? 1,
                                max: req.maxAttempts ?? 5,
                            })}
                            sx={{ height: 18, fontSize: '0.62rem' }}
                        />
                    )}
                </Stack>
                <Stack direction="row" spacing={0.5} alignItems="center">
                    <Typography variant="caption" color="secondary.light" className="sh-mono" fontWeight={700}>
                        {thinkingElapsedSec !== null
                            ? t('aiIntel.thinkingElapsed', { sec: thinkingElapsedSec })
                            : t('aiIntel.status.thinking')}
                    </Typography>
                    {canForceReset && thinkingElapsedSec !== null && thinkingElapsedSec >= 20 && (
                        <Button
                            size="small"
                            color="warning"
                            variant="outlined"
                            onClick={() => {
                                if (isOnline) {
                                    void gameClient.forceResetAiThinking(factionId);
                                    return;
                                }
                                void AIServiceController.forceResetThinkingFaction(
                                    factionId,
                                    translateSafe(t, 'aiIntel.manualResetReason', '手动重置挂起的 AI 思考状态并执行本地保底决策'),
                                );
                            }}
                            sx={{
                                minWidth: 0,
                                px: 0.7,
                                py: 0.1,
                                height: 18,
                                fontSize: '0.6rem',
                                lineHeight: 1.1,
                            }}
                        >
                            {translateSafe(t, 'aiIntel.forceResetThinking', '重置/保底')}
                        </Button>
                    )}
                </Stack>
            </Stack>

            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5} sx={{ mb: 0.4 }}>
                {req?.model ? (
                    <Typography variant="caption" className="sh-mono" color="text.secondary" noWrap sx={{ maxWidth: 180, fontSize: '0.66rem' }}>
                        {req.model}
                        {req.reasoningEffort ? ` · ${req.reasoningEffort}` : ''}
                    </Typography>
                ) : <span />}
                {(req?.reasoningChars > 0 || req?.contentChars > 0) && (
                    <Typography variant="caption" className="sh-mono" color="info.light" sx={{ fontSize: '0.65rem' }}>
                        {t('aiIntel.liveStreamStats', {
                            reasoning: req.reasoningChars ?? 0,
                            content: req.contentChars ?? 0,
                        })}
                    </Typography>
                )}
            </Stack>

            <Box
                sx={{
                    height: 3,
                    borderRadius: 2,
                    bgcolor: 'rgba(148, 163, 184, 0.16)',
                    overflow: 'hidden',
                }}
            >
                <Box
                    sx={{
                        height: '100%',
                        width: `${progressPct}%`,
                        borderRadius: 2,
                        bgcolor: req?.stage === 'retrying' ? 'warning.main' : 'secondary.main',
                        transition: 'width 0.35s ease-out',
                    }}
                />
            </Box>

            {req?.retryReason && (
                <Typography variant="caption" color="warning.light" sx={{ display: 'block', mt: 0.45, fontSize: '0.66rem' }}>
                    {req.retryReason}
                </Typography>
            )}

            {req?.livePreview && (
                <Typography
                    variant="caption"
                    className="sh-mono"
                    color="text.secondary"
                    sx={{
                        display: 'block',
                        mt: 0.45,
                        fontSize: '0.64rem',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                    }}
                >
                    {req.livePreview}
                </Typography>
            )}
        </Box>
    );
});

const AiIntelligencePanel = React.memo(function AiIntelligencePanel({
    aiStateList = [],
    latestDecisionRecords = [],
    factions = {},
    onOpenSettings,
}) {
    const dispatch = useDispatch();
    const gameClient = useGameClient();
    const { t, language } = useI18n();
    const [activeSubTab, setActiveSubTab] = useState('roster');
    const showCivicReviews = useSelector(state => Boolean(state.game?.game?.pixelSandboxEnabled) && !state.room?.isOnline);
    const visibleSubTab = activeSubTab === 'civic' && !showCivicReviews ? 'roster' : activeSubTab;
    const [selectedFactionFilter, setSelectedFactionFilter] = useState('all');
    const [sourceFilter, setSourceFilter] = useState('all');
    const [expandedTraceById, setExpandedTraceById] = useState({});
    const [mcpStatus, setMcpStatus] = useState(() => McpHostBridgeController.getStatusSnapshot());
    const [mcpBusyById, setMcpBusyById] = useState({});
    const [, setConfigTick] = useState(0);

    useEffect(() => McpHostBridgeController.subscribe((snap) => {
        setMcpStatus(snap);
        setConfigTick((n) => n + 1);
    }), []);

    const aiConfigs = gameClient?.getAiConfigurations?.() || AIServiceController.getAiConfigurations() || {};

    const copyMcpText = (text, label) => {
        if (!text) return;
        navigator.clipboard?.writeText(text)
            .then(() => dispatch(showSnackbar({
                message: language === 'en' ? `Copied ${label}` : `已复制${label}`,
                severity: 'success',
            })))
            .catch(() => dispatch(showSnackbar({ message: '剪贴板不可用', severity: 'warning' })));
    };

    const handleEnableOrRotateMcp = async (factionId, factionName, { rotate = false } = {}) => {
        setMcpBusyById((prev) => ({ ...prev, [factionId]: true }));
        try {
            const currentConfigs = gameClient?.getAiConfigurations?.() || AIServiceController.getAiConfigurations() || {};
            const existing = currentConfigs[factionId] || {};
            let sharedBridgeId = existing.mcpBridgeId || '';
            let sharedBridgeSecret = existing.mcpBridgeSecret || '';
            if (!sharedBridgeId || !sharedBridgeSecret) {
                for (const cfg of Object.values(currentConfigs)) {
                    if (cfg?.mcpBridgeId && cfg?.mcpBridgeSecret) {
                        sharedBridgeId = cfg.mcpBridgeId;
                        sharedBridgeSecret = cfg.mcpBridgeSecret;
                        break;
                    }
                }
            }
            const session = rotate && sharedBridgeId && sharedBridgeSecret
                ? await rotateMcpFactionToken({
                    bridgeId: sharedBridgeId,
                    bridgeSecret: sharedBridgeSecret,
                    factionId,
                    factionName,
                })
                : await createMcpTokenSession({
                    factions: [{ factionId, factionName }],
                    bridgeId: sharedBridgeId,
                    bridgeSecret: sharedBridgeSecret,
                    matchLabel: 'Active Match',
                });
            const issued = session.tokensByFactionId?.[factionId];
            if (!issued?.token) throw new Error('后端未返回临时 MCP Token');
            const patch = {
                aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                llmEnabled: false,
                mcpBridgeId: session.bridgeId,
                mcpBridgeSecret: session.bridgeSecret,
                mcpToken: issued.token,
                mcpExpiresAtMs: session.expiresAtMs || 0,
            };
            AIServiceController.updateFactionConfiguration(factionId, patch);
            if (gameClient?.isOnline && typeof gameClient.saveLocalAiConfig === 'function') {
                gameClient.saveLocalAiConfig(factionId, patch);
            } else if (typeof gameClient?.setAiConfigurations === 'function') {
                gameClient.setAiConfigurations(AIServiceController.getAiConfigurations());
            }
            setConfigTick((n) => n + 1);
            void McpHostBridgeController.syncNow();
            dispatch(showSnackbar({
                message: language === 'en'
                    ? `Temporary MCP token ready for ${factionName}`
                    : `已为 ${factionName} ${rotate ? '刷新' : '生成'}临时 MCP Token`,
                severity: 'success',
            }));
        } catch (err) {
            dispatch(showSnackbar({ message: err?.message || 'MCP 令牌操作失败', severity: 'error' }));
        } finally {
            setMcpBusyById((prev) => ({ ...prev, [factionId]: false }));
        }
    };

    const handleReleaseMcpToLocal = (factionId, factionName) => {
        const patch = { aiExecutionMode: AI_EXECUTION_MODES.LOCAL_RULES, llmEnabled: false };
        AIServiceController.updateFactionConfiguration(factionId, patch);
        if (gameClient?.isOnline && typeof gameClient.saveLocalAiConfig === 'function') {
            gameClient.saveLocalAiConfig(factionId, patch);
        } else if (typeof gameClient?.setAiConfigurations === 'function') {
            gameClient.setAiConfigurations(AIServiceController.getAiConfigurations());
        }
        setConfigTick((n) => n + 1);
        dispatch(showSnackbar({
            message: language === 'en' ? `${factionName} switched back to Local Rules` : `${factionName} 已切回本地规则引擎`,
            severity: 'info',
        }));
    };

    const aiDecisions = useMemo(
        () => latestDecisionRecords.filter((record) => record.sourceSystem !== 'player' && record.source !== 'player'),
        [latestDecisionRecords],
    );

    const filteredDecisions = useMemo(
        () => aiDecisions.filter((record) => {
            if (selectedFactionFilter !== 'all' && record.factionId !== selectedFactionFilter) return false;
            if (sourceFilter === 'llm' && record.source !== 'llm') return false;
            if (sourceFilter === 'local' && record.source === 'llm') return false;
            return true;
        }),
        [aiDecisions, selectedFactionFilter, sourceFilter],
    );

    const thinkingCount = aiStateList.filter((a) => a.status === 'thinking').length;
    const readyCount = aiStateList.filter((a) => a.status === 'ready').length;
    const queuedCount = aiStateList.filter(
        (a) => a.status === 'ready' || (a.status === 'idle' && Number.isFinite(a.queuePosition) && a.queuePosition > 0),
    ).length;
    const cooldownCount = aiStateList.filter((a) => a.status === 'cooldown').length;

    const sortedAiStateList = useMemo(() => {
        const rankStatus = (ai) => {
            if (ai.status === 'thinking') return 0;
            if (ai.status === 'ready') return 1;
            if (ai.status === 'idle' && Number.isFinite(ai.queuePosition) && ai.queuePosition > 0) return 2;
            if (ai.status === 'idle') return 3;
            if (ai.status === 'cooldown') return 4;
            return 5;
        };
        return [...aiStateList].sort((a, b) => {
            const diff = rankStatus(a) - rankStatus(b);
            if (diff !== 0) return diff;
            if (a.queuePosition != null && b.queuePosition != null && a.queuePosition !== b.queuePosition) {
                return a.queuePosition - b.queuePosition;
            }
            return String(a.factionId).localeCompare(String(b.factionId));
        });
    }, [aiStateList]);

    const toggleTrace = (recordId) => {
        setExpandedTraceById((prev) => ({ ...prev, [recordId]: !prev[recordId] }));
    };

    const subTabItems = useMemo(() => [
        { value: 'roster', label: t('info.subtab.ai.roster', { count: aiStateList.length }) },
        { value: 'decisions', label: t('info.subtab.ai.decisions', { count: aiDecisions.length }) },
        ...(showCivicReviews ? [{value:'civic',label:language==='en'?'Civic decisions':'民生决策'}] : []),
    ], [aiDecisions.length, aiStateList.length, language, showCivicReviews, t]);

    return (
        <Stack spacing={1.25} data-testid="ai-intelligence-panel">
            <Box
                className="game-command-module"
                sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 0.75 }}
            >
                <Stack direction="row" spacing={0.6} flexWrap="wrap" sx={{ gap: 0.5 }}>
                    <Chip
                        size="small"
                        color={thinkingCount > 0 ? 'secondary' : 'default'}
                        variant={thinkingCount > 0 ? 'filled' : 'outlined'}
                        label={t('aiIntel.summaryThinking', { count: thinkingCount })}
                    />
                    <Chip size="small" color="info" variant="outlined" label={t('aiIntel.summaryReady', { count: readyCount })} />
                    {queuedCount > 0 && (
                        <Chip size="small" color="primary" variant="outlined" label={t('aiIntel.summaryQueued', { count: queuedCount })} />
                    )}
                    <Chip size="small" color={cooldownCount > 0 ? 'warning' : 'default'} variant="outlined" label={t('aiIntel.summaryCooldown', { count: cooldownCount })} />
                    <Chip size="small" variant="outlined" label={t('aiIntel.summaryRecords', { count: aiDecisions.length })} />
                </Stack>
                {onOpenSettings && (
                    <Tooltip title={t('aiIntel.openSettingsHint')}>
                        <IconButton size="small" onClick={onOpenSettings} aria-label={t('settings.open')}>
                            <SettingsIcon sx={{ fontSize: 17 }} />
                        </IconButton>
                    </Tooltip>
                )}
            </Box>

            <TacticalSubTabs
                value={visibleSubTab}
                onChange={setActiveSubTab}
                items={subTabItems}
                ariaLabel={t('aiIntel.rosterTitle')}
                testIdPrefix="ai-subtab"
            />

            {visibleSubTab === 'civic' ? <LocalCivicReviews t={t} isEn={language==='en'} />
                : visibleSubTab === 'roster' ? (
                <Box data-testid="ai-intel-roster">
                    <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.9, display: 'flex', alignItems: 'center', gap: 0.6 }}>
                        <PsychologyIcon fontSize="small" color="primary" />
                        {t('aiIntel.rosterTitle')}
                    </Typography>

                    {aiStateList.length === 0 ? (
                        <Typography variant="caption" color="text.secondary">{t('aiIntel.noAiFactions')}</Typography>
                    ) : (
                        <Stack spacing={1}>
                            {sortedAiStateList.map((ai) => {
                                const factionColor = ai.color || factions[ai.factionId]?.color || '#38bdf8';
                                const computeDelaySec = ai.computeReadiness?.delayMs > 0
                                    ? Math.ceil(ai.computeReadiness.delayMs / 1000)
                                    : 0;
                                const statusLabel = formatRosterStatusLabel(ai, t, computeDelaySec);
                                const sourceLabel = ai.lastDecisionSource
                                    ? translateSafe(t, `aiIntel.source.${ai.lastDecisionSource}`, ai.lastDecisionSource)
                                    : null;
                                const latencyLabel = formatLatency(ai.lastLatencyMs, t);
                                const commanderLabel = ai.commanderName
                                    ? translateSafe(t, `commanders.${ai.commanderName}.name`, ai.commanderName)
                                    : '';
                                const factionCfg = aiConfigs[ai.factionId] || {};
                                const isMcpControlled = isMcpTokenMode(factionCfg);
                                const mcpTelemetry = mcpStatus?.telemetryByFactionId?.[ai.factionId] || null;
                                const mcpToken = factionCfg.mcpToken || '';
                                const mcpBusy = Boolean(mcpBusyById[ai.factionId]);
                                const showLlmModeBadge = !isMcpControlled && (ai.activeRequest
                                    ? ai.activeRequest.source === 'llm'
                                    : Boolean(ai.llmStrategyEnabled && (ai.lastModel || ai.lastDecisionSource === 'llm')));
                                const cooldownProgress = ai.status === 'cooldown'
                                    ? Math.max(0, Math.min(100, ((ai.cooldownRemainingMs ?? 0) / AI_COOLDOWN_MS) * 100))
                                    : 0;

                                return (
                                    <Box
                                        key={ai.factionId}
                                        data-testid={`ai-state-card-${ai.factionId}`}
                                        sx={{
                                            borderRadius: '6px',
                                            border: '1px solid rgba(148, 163, 184, 0.16)',
                                            borderLeft: `3px solid ${factionColor}`,
                                            bgcolor: 'rgba(12, 18, 30, 0.72)',
                                            p: 1.1,
                                        }}
                                    >
                                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                                            <Box sx={{ minWidth: 0 }}>
                                                <Stack direction="row" spacing={0.6} alignItems="center">
                                                    <Typography variant="body2" fontWeight={800} noWrap sx={{ color: factionColor }}>
                                                        {ai.factionName}
                                                    </Typography>
                                                    <Chip
                                                        size="small"
                                                        variant={isMcpControlled ? 'filled' : 'outlined'}
                                                        color={isMcpControlled ? 'secondary' : (showLlmModeBadge ? 'info' : 'default')}
                                                        label={isMcpControlled ? 'MCP' : (showLlmModeBadge ? t('aiIntel.modeLlm') : t('aiIntel.modeLocal'))}
                                                        sx={{ height: 17, fontSize: '0.61rem', fontWeight: isMcpControlled ? 700 : 500 }}
                                                    />
                                                </Stack>
                                                {commanderLabel && (
                                                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', fontSize: '0.68rem' }}>
                                                        {commanderLabel}
                                                    </Typography>
                                                )}
                                            </Box>
                                            <Stack direction="row" spacing={0.5} alignItems="center">
                                                {Number.isFinite(ai.queuePosition) && ai.queuePosition > 0 && (
                                                    <Chip
                                                        size="small"
                                                        variant="outlined"
                                                        color="primary"
                                                        className="sh-mono"
                                                        label={t('aiIntel.queuePos', { pos: ai.queuePosition })}
                                                        sx={{ height: 20, fontSize: '0.62rem', fontWeight: 700 }}
                                                    />
                                                )}
                                                <Chip
                                                    size="small"
                                                    color={getAiStatusChipColor(ai.status)}
                                                    icon={ai.status === 'thinking' ? (
                                                        <Box
                                                            sx={{
                                                                width: 6,
                                                                height: 6,
                                                                borderRadius: '50%',
                                                                bgcolor: 'currentColor',
                                                                ml: 0.75,
                                                                boxShadow: '0 0 6px currentColor',
                                                            }}
                                                        />
                                                    ) : undefined}
                                                    label={statusLabel}
                                                    sx={{ fontWeight: 700, height: 22, maxWidth: 165 }}
                                                />
                                            </Stack>
                                        </Stack>

                                        {ai.status === 'thinking' && (
                                            <AiThinkingLiveCard
                                                factionId={ai.factionId}
                                                baseRequest={ai.activeRequest}
                                                t={t}
                                            />
                                        )}

                                        {ai.status === 'cooldown' && (
                                            <Box sx={{ mt: 0.7 }}>
                                                <LinearProgress
                                                    variant="determinate"
                                                    value={cooldownProgress}
                                                    color="warning"
                                                    sx={{ height: 3, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                                                />
                                            </Box>
                                        )}

                                        <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.75, gap: 0.5 }}>
                                            {sourceLabel && (
                                                <Chip
                                                    size="small"
                                                    color={getSourceChipColor(ai.lastDecisionSource)}
                                                    variant="outlined"
                                                    label={sourceLabel}
                                                    sx={{ height: 20, fontSize: '0.67rem' }}
                                                />
                                            )}
                                            {ai.lastModel && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    label={`${ai.lastModel}${ai.lastReasoningEffort ? ` (${ai.lastReasoningEffort})` : ''}`}
                                                    sx={{ height: 20, fontSize: '0.67rem', maxWidth: '100%' }}
                                                />
                                            )}
                                            {latencyLabel && (
                                                <Chip size="small" variant="outlined" className="sh-mono" label={latencyLabel} sx={{ height: 20, fontSize: '0.67rem' }} />
                                            )}
                                            {ai.actionPoints !== null && ai.actionPoints !== undefined && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    className="sh-mono"
                                                    label={`AP ${ai.actionPoints}`}
                                                    sx={{ height: 20, fontSize: '0.67rem' }}
                                                />
                                            )}
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                label={`${t('aiIntel.activeOps', { count: ai.activeOperationCount })} · ${t('aiIntel.queuedOps', { count: ai.queuedOperationCount })}`}
                                                sx={{ height: 20, fontSize: '0.67rem' }}
                                            />
                                            {ai.research?.technologyId && (
                                                <Chip
                                                    size="small"
                                                    color="primary"
                                                    variant="outlined"
                                                    label={t('aiIntel.researching', {
                                                        name: translateTech(ai.research.technologyId, t),
                                                        progress: ai.research.progressPercent ?? 0,
                                                    })}
                                                    sx={{ height: 20, fontSize: '0.67rem' }}
                                                />
                                            )}
                                            {computeDelaySec > 0 && (
                                                <Chip
                                                    size="small"
                                                    color="warning"
                                                    variant="outlined"
                                                    icon={<MemoryIcon sx={{ fontSize: 12 }} />}
                                                    label={t('aiIntel.computeBottleneck', { sec: computeDelaySec })}
                                                    sx={{ height: 20, fontSize: '0.67rem' }}
                                                />
                                            )}
                                        </Stack>

                                        {(ai.memory?.longTermGoal || ai.memory?.shortTermObjective) && (
                                            <Box sx={{ mt: 0.8, p: 0.75, borderRadius: '5px', bgcolor: 'rgba(6, 10, 18, 0.45)' }}>
                                                {ai.memory.longTermGoal && (
                                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.35 }}>
                                                        <strong style={{ color: '#94a3b8' }}>{t('aiIntel.longTermGoal')}:</strong> {ai.memory.longTermGoal}
                                                    </Typography>
                                                )}
                                                {ai.memory.shortTermObjective && (
                                                    <Typography variant="caption" color="primary.light" sx={{ display: 'block', lineHeight: 1.35, mt: 0.25 }}>
                                                        <strong>{t('aiIntel.shortTermObjective')}:</strong> {ai.memory.shortTermObjective}
                                                    </Typography>
                                                )}
                                            </Box>
                                        )}

                                        {ai.lastDecisionSummary && (
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, lineHeight: 1.4 }}>
                                                {ai.lastDecisionSummary}
                                            </Typography>
                                        )}

                                        {isMcpControlled ? (
                                            <Box
                                                sx={{
                                                    mt: 0.75,
                                                    p: 0.75,
                                                    borderRadius: '5px',
                                                    bgcolor: 'rgba(88, 28, 135, 0.16)',
                                                    border: '1px solid rgba(168, 85, 247, 0.32)',
                                                }}
                                            >
                                                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5} flexWrap="wrap" useFlexGap>
                                                    <Chip
                                                        size="small"
                                                        color={mcpTelemetry?.connected ? 'success' : 'secondary'}
                                                        label={
                                                            mcpTelemetry?.connected
                                                                ? `MCP 已接入 · ${mcpTelemetry.callCount ?? 0} 次调用`
                                                                : '等待外部 MCP 接入'
                                                        }
                                                        sx={{ height: 19, fontSize: '0.63rem', fontWeight: 700 }}
                                                    />
                                                    <Stack direction="row" spacing={0.4} alignItems="center" flexWrap="wrap" useFlexGap>
                                                        {mcpToken && (
                                                            <>
                                                                <Button
                                                                    size="small"
                                                                    variant="outlined"
                                                                    startIcon={<ContentCopyIcon sx={{ fontSize: 12 }} />}
                                                                    onClick={() => copyMcpText(getPublicMcpEndpointUrl(mcpToken), 'MCP 接入地址')}
                                                                    sx={{ minWidth: 0, px: 0.65, py: 0.1, fontSize: '0.62rem', height: 21 }}
                                                                >
                                                                    地址
                                                                </Button>
                                                                <Button
                                                                    size="small"
                                                                    variant="outlined"
                                                                    color="info"
                                                                    startIcon={<CodeIcon sx={{ fontSize: 12 }} />}
                                                                    onClick={() => copyMcpText(
                                                                        buildMcpClientConfigJson({
                                                                            endpointUrl: getPublicMcpEndpointUrl(''),
                                                                            token: mcpToken,
                                                                            factionId: ai.factionId,
                                                                            factionName: ai.factionName,
                                                                        }),
                                                                        'mcpServers JSON',
                                                                    )}
                                                                    sx={{ minWidth: 0, px: 0.65, py: 0.1, fontSize: '0.62rem', height: 21 }}
                                                                >
                                                                    JSON
                                                                </Button>
                                                            </>
                                                        )}
                                                        <Button
                                                            size="small"
                                                            variant="text"
                                                            color="secondary"
                                                            disabled={mcpBusy}
                                                            startIcon={<RefreshIcon sx={{ fontSize: 12 }} />}
                                                            onClick={() => handleEnableOrRotateMcp(ai.factionId, ai.factionName, { rotate: Boolean(mcpToken) })}
                                                            sx={{ minWidth: 0, px: 0.55, py: 0.1, fontSize: '0.62rem', height: 21 }}
                                                        >
                                                            {mcpToken ? '刷新' : '签发'}
                                                        </Button>
                                                        <Button
                                                            size="small"
                                                            variant="text"
                                                            color="inherit"
                                                            onClick={() => handleReleaseMcpToLocal(ai.factionId, ai.factionName)}
                                                            sx={{ minWidth: 0, px: 0.55, py: 0.1, fontSize: '0.62rem', height: 21, opacity: 0.8 }}
                                                        >
                                                            切回本地
                                                        </Button>
                                                    </Stack>
                                                </Stack>
                                                {mcpToken && (
                                                    <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ display: 'block', mt: 0.45, fontSize: '0.63rem', wordBreak: 'break-all' }}>
                                                        Token: {mcpToken}
                                                    </Typography>
                                                )}
                                            </Box>
                                        ) : (
                                            <Box sx={{ mt: 0.55 }}>
                                                <Button
                                                    size="small"
                                                    variant="text"
                                                    color="secondary"
                                                    disabled={mcpBusy}
                                                    startIcon={<KeyIcon sx={{ fontSize: 13 }} />}
                                                    onClick={() => handleEnableOrRotateMcp(ai.factionId, ai.factionName, { rotate: false })}
                                                    sx={{ px: 0.5, py: 0.1, fontSize: '0.64rem', minHeight: 22 }}
                                                >
                                                    {language === 'en' ? 'Switch to Temp MCP Token' : '生成临时 MCP Token 交由外部 AI 接管'}
                                                </Button>
                                            </Box>
                                        )}

                                        {ai.lastError && (
                                            <Alert severity="warning" sx={{ mt: 0.75, py: 0.25, px: 1, fontSize: '0.72rem' }}>
                                                {t('aiIntel.lastError', { message: ai.lastError })}
                                            </Alert>
                                        )}
                                    </Box>
                                );
                            })}
                        </Stack>
                    )}
                </Box>
            ) : (
                <Box data-testid="ai-intel-decisions">
                    <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.75 }}>
                        {t('aiIntel.decisionsTitle')}
                    </Typography>

                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5, mb: 0.75 }}>
                        <Chip
                            size="small"
                            clickable
                            label={t('aiIntel.filterAll')}
                            color={selectedFactionFilter === 'all' ? 'primary' : 'default'}
                            variant={selectedFactionFilter === 'all' ? 'filled' : 'outlined'}
                            onClick={() => setSelectedFactionFilter('all')}
                            sx={{ height: 22, fontSize: '0.68rem' }}
                        />
                        {aiStateList.map((ai) => (
                            <Chip
                                key={ai.factionId}
                                size="small"
                                clickable
                                label={ai.factionName}
                                color={selectedFactionFilter === ai.factionId ? 'primary' : 'default'}
                                variant={selectedFactionFilter === ai.factionId ? 'filled' : 'outlined'}
                                onClick={() => setSelectedFactionFilter(ai.factionId)}
                                sx={{ height: 22, fontSize: '0.68rem' }}
                            />
                        ))}
                    </Stack>

                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5, mb: 1.1 }}>
                        {[
                            { id: 'all', label: t('aiIntel.filterAll') },
                            { id: 'llm', label: t('aiIntel.filterLlm') },
                            { id: 'local', label: t('aiIntel.filterLocal') },
                        ].map((opt) => (
                            <Chip
                                key={opt.id}
                                size="small"
                                clickable
                                label={opt.label}
                                color={sourceFilter === opt.id ? 'secondary' : 'default'}
                                variant={sourceFilter === opt.id ? 'filled' : 'outlined'}
                                onClick={() => setSourceFilter(opt.id)}
                                sx={{ height: 20, fontSize: '0.66rem' }}
                            />
                        ))}
                    </Stack>

                    {filteredDecisions.length === 0 ? (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', py: 1 }}>
                            {t('aiIntel.noDecisions')}
                        </Typography>
                    ) : (
                        <Stack spacing={1.1}>
                            {filteredDecisions.map((record) => {
                                const statusLabel = translateSafe(t, `aiIntel.decisionStatus.${record.status}`, record.status);
                                const sourceLabel = translateSafe(t, `aiIntel.source.${record.source || 'local_rule'}`, record.source);
                                const latencyLabel = formatLatency(record.latencyMs, t);
                                const isTraceOpen = Boolean(expandedTraceById[record.id]);
                                const traceLen = record.thinkingTrace?.length ?? 0;

                                return (
                                    <Box
                                        key={record.id}
                                        data-testid={`ai-decision-card-${record.id}`}
                                        sx={{
                                            borderRadius: '6px',
                                            border: '1px solid rgba(56, 217, 245, 0.18)',
                                            borderLeft: `3px solid ${record.factionColor || '#38d9f5'}`,
                                            bgcolor: 'rgba(10, 16, 28, 0.72)',
                                            p: 1.1,
                                        }}
                                    >
                                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                                            <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0 }}>
                                                <Chip size="small" className="sh-mono" label={t('log.dayTag', { day: record.day ?? 1 })} sx={{ height: 19, fontSize: '0.65rem' }} />
                                                <Typography variant="body2" fontWeight={700} noWrap sx={{ color: record.factionColor || 'text.primary' }}>
                                                    {record.factionName}
                                                </Typography>
                                            </Stack>
                                            <Chip
                                                size="small"
                                                color={getDecisionStatusChipColor(record.status)}
                                                label={statusLabel}
                                                sx={{ height: 20, fontSize: '0.66rem', fontWeight: 700 }}
                                            />
                                        </Stack>

                                        <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.6, gap: 0.45 }}>
                                            <Chip size="small" color={getSourceChipColor(record.source)} variant="outlined" label={sourceLabel} sx={{ height: 19, fontSize: '0.65rem' }} />
                                            {record.fallbackKind && (
                                                <Chip size="small" color="warning" variant="outlined" label={translateSafe(t, `aiIntel.fallback.${record.fallbackKind}`, record.fallbackKind)} sx={{ height: 19, fontSize: '0.65rem' }} />
                                            )}
                                            {record.model && (
                                                <Chip size="small" variant="outlined" label={`${record.model}${record.reasoningEffort ? ` · ${record.reasoningEffort}` : ''}`} sx={{ height: 19, fontSize: '0.65rem' }} />
                                            )}
                                            {latencyLabel && (
                                                <Chip size="small" variant="outlined" className="sh-mono" label={latencyLabel} sx={{ height: 19, fontSize: '0.65rem' }} />
                                            )}
                                            {record.researchSelection && (
                                                <Chip size="small" color="primary" variant="outlined" label={t('aiIntel.researchChoice', { name: translateTech(record.researchSelection, t) })} sx={{ height: 19, fontSize: '0.65rem' }} />
                                            )}
                                        </Stack>

                                        <Typography variant="caption" color="text.primary" sx={{ display: 'block', mt: 0.7, lineHeight: 1.45 }}>
                                            {record.reasoningSummary || t('info.noReasoning')}
                                        </Typography>

                                        {record.error && (
                                            <Alert severity="warning" sx={{ mt: 0.65, py: 0.2, px: 0.9, fontSize: '0.7rem' }}>
                                                {record.error}
                                            </Alert>
                                        )}

                                        {traceLen > 0 && (
                                            <Box sx={{ mt: 0.65 }}>
                                                <Button
                                                    size="small"
                                                    variant="text"
                                                    onClick={() => toggleTrace(record.id)}
                                                    endIcon={isTraceOpen ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
                                                    sx={{ py: 0.15, px: 0.5, fontSize: '0.7rem', minHeight: 24 }}
                                                >
                                                    {isTraceOpen
                                                        ? t('aiIntel.hideThinkingTrace')
                                                        : t('aiIntel.showThinkingTrace', { count: traceLen })}
                                                </Button>
                                                <Collapse in={isTraceOpen} unmountOnExit>
                                                    <Box className="game-ai-trace-box">
                                                        <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', mb: 0.35 }}>
                                                            {t('aiIntel.thinkingTraceTitle')}
                                                        </Typography>
                                                        <Typography component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: '0.7rem', lineHeight: 1.45 }}>
                                                            {record.thinkingTrace}
                                                        </Typography>
                                                    </Box>
                                                </Collapse>
                                            </Box>
                                        )}

                                        <Typography variant="caption" color="primary.light" sx={{ display: 'block', mt: 0.65, fontWeight: 600 }}>
                                            {t('info.admissionSummary', {
                                                accepted: record.acceptedCount ?? 0,
                                                deferred: record.deferredCount ?? 0,
                                                rejected: record.rejectedCount ?? 0,
                                            })}
                                        </Typography>

                                        {(record.acceptedItems?.length > 0 || record.deferredItems?.length > 0 || record.rejectedItems?.length > 0) && (
                                            <Stack spacing={0.45} sx={{ mt: 0.55 }}>
                                                {record.acceptedItems?.slice(0, 4).map((item, idx) => (
                                                    <Typography key={`acc-${idx}`} variant="caption" color="success.light" sx={{ fontSize: '0.68rem', lineHeight: 1.35 }}>
                                                        ✓ {translateIntentOrOp(item.type, t)}{item.reason || item.objective ? ` — ${item.reason || item.objective}` : ''}
                                                    </Typography>
                                                ))}
                                                {record.deferredItems?.slice(0, 2).map((item, idx) => (
                                                    <Typography key={`def-${idx}`} variant="caption" color="warning.light" sx={{ fontSize: '0.68rem', lineHeight: 1.35 }}>
                                                        ⏳ {translateIntentOrOp(item.type, t)}{item.reason ? ` — ${item.reason}` : ''}
                                                    </Typography>
                                                ))}
                                                {record.rejectedItems?.slice(0, 3).map((item, idx) => (
                                                    <Typography key={`rej-${idx}`} variant="caption" color="error.light" sx={{ fontSize: '0.68rem', lineHeight: 1.35 }}>
                                                        ✕ {translateIntentOrOp(item.type, t)}{item.reason ? ` — ${item.reason}` : ''}
                                                    </Typography>
                                                ))}
                                            </Stack>
                                        )}

                                        {record.memoryPatch?.shortTermObjective && (
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.55, fontSize: '0.67rem' }}>
                                                {t('aiIntel.memoryUpdated')}: {record.memoryPatch.shortTermObjective}
                                            </Typography>
                                        )}
                                    </Box>
                                );
                            })}
                        </Stack>
                    )}
                </Box>
            )}
        </Stack>
    );
});

export default AiIntelligencePanel;
