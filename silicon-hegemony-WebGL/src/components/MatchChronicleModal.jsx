import {
    CategoryScale,
    Chart as ChartJS,
    Tooltip as ChartTooltip,
    Legend,
    LinearScale,
    LineElement,
    PointElement,
    Title,
} from 'chart.js';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import { areHistoryChartViewModelsEqual, selectLiveTelemetryChartViewModel, selectMatchChronicleReport } from '@silicon-hegemony/core/store/historyUiSelectors.js';
import { useEffect, useMemo, useState } from 'react';
import { loadPersistentModelLadder, saveMatchReportToModelLadder } from '../services/modelLadderStorage.js';
import { loadMatchArchives, saveMatchToArchive, triggerBrowserFileDownload } from '../services/matchArchiveStorage.js';
import { buildMatchStrategicSummary, formatMatchChronicleCsv, formatMatchChronicleMarkdown } from '@silicon-hegemony/core/game/matchChronicleAnalytics.js';
import { ChronicleTimeline, FILTER_CATEGORIES } from './chronicle/ChronicleTimeline.jsx';
import { tacticalAudio } from '../services/tacticalAudio.js';
import { setViewingTurn } from '@silicon-hegemony/core/store/historySlice.js';
import { Alert, Box, Button, IconButton, Stack, Tab, Tabs, Typography } from '@mui/material';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import TimelineIcon from '@mui/icons-material/Timeline';
import PublicIcon from '@mui/icons-material/Public';
import ArchiveIcon from '@mui/icons-material/Archive';
import DownloadIcon from '@mui/icons-material/Download';
import CloseIcon from '@mui/icons-material/Close';
import TacticalStat from './ui/TacticalStat.jsx';
import ScheduleIcon from '@mui/icons-material/Schedule';
import ShieldIcon from '@mui/icons-material/Shield';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import PostMatchTheaterTab from './hud/PostMatchTheaterTab.jsx';
import { ChronicleTrends } from './chronicle/ChronicleTrends.jsx';
import { ChronicleAfterActionReport } from './chronicle/ChronicleAfterActionReport.jsx';
import { ChronicleLadder } from './chronicle/ChronicleLadder.jsx';
import { ChronicleArchives } from './chronicle/ChronicleArchives.jsx';
import ReplayIcon from '@mui/icons-material/Replay';
import HomeIcon from '@mui/icons-material/Home';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, ChartTooltip, Legend);

function buildArchivedChartData(telemetrySeries = [], metric = 'territory_count') {
    if (!Array.isArray(telemetrySeries) || telemetrySeries.length < 2) {
        return { labels: [], datasets: [] };
    }
    const factionMeta = {};
    telemetrySeries.forEach((s) => {
        Object.values(s?.factions || {}).forEach((f) => {
            if (f?.id && !factionMeta[f.id]) {
                factionMeta[f.id] = { id: f.id, name: f.name || f.id, color: f.color || '#94a3b8' };
            }
        });
    });
    const labels = telemetrySeries.map((s) => `D${s?.simDay ?? 1}`);
    const datasets = Object.keys(factionMeta).sort().map((fid) => {
        const info = factionMeta[fid];
        return {
            backgroundColor: `${info.color}80`,
            borderColor: info.color,
            data: telemetrySeries.map((s) => s?.factions?.[fid]?.[metric] ?? null),
            factionId: fid,
            label: info.name,
            pointRadius: 2,
            spanGaps: true,
            tension: 0.15,
        };
    });
    return { labels, datasets };
}

export default function MatchChronicleModal({
    open,
    isVictoryMode = false,
    winner = null,
    winnerMetrics = null,
    onClose,
    onMinimizeForReplay,
    onPlayAgain,
    onReturnToTitle,
}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const isEn = language === 'en';
    const liveChronicleReport = useSelector(selectMatchChronicleReport);
    const liveTelemetrySeries = useSelector((state) => state.history?.telemetrySeries ?? []);
    const snapshotCount = useSelector((state) => state.history?.snapshots?.length ?? 0);
    const viewingTurn = useSelector((state) => state.history?.viewingTurn ?? -1);
    const telemetryViewModel = useSelector(selectLiveTelemetryChartViewModel, areHistoryChartViewModelsEqual);

    const [activeTab, setActiveTab] = useState(isVictoryMode ? 'ladder' : 'timeline');
    const [trendMetric, setTrendMetric] = useState('territory_count');
    const [timelineFilter, setTimelineFilter] = useState('all');
    const [persistentLadder, setPersistentLadder] = useState(() => loadPersistentModelLadder());
    const [matchArchives, setMatchArchives] = useState(() => loadMatchArchives());
    const [selectedArchive, setSelectedArchive] = useState(null);
    const [archiveSavedNotice, setArchiveSavedNotice] = useState(false);

    const chronicleReport = selectedArchive || liveChronicleReport;

    useEffect(() => {
        if (!open) return;
        setSelectedArchive(null);
        setMatchArchives(loadMatchArchives());
        if (isVictoryMode) {
            setActiveTab('ladder');
        }
    }, [open, isVictoryMode]);

    useEffect(() => {
        if (!open) return;
        if (isVictoryMode && winner && liveChronicleReport?.matchId) {
            setPersistentLadder(saveMatchReportToModelLadder(liveChronicleReport));
            setMatchArchives(saveMatchToArchive(liveChronicleReport, liveTelemetrySeries));
        } else {
            setPersistentLadder(loadPersistentModelLadder());
        }
    }, [open, isVictoryMode, winner, liveChronicleReport, liveTelemetrySeries]);

    const strategicSummary = useMemo(() => {
        if (chronicleReport?.strategicSummary) {
            return chronicleReport.strategicSummary;
        }
        return buildMatchStrategicSummary(chronicleReport || {});
    }, [chronicleReport]);

    const filteredMilestones = useMemo(() => {
        const list = chronicleReport?.milestones || [];
        const allowed = FILTER_CATEGORIES[timelineFilter];
        if (!allowed) return list;
        return list.filter((m) => allowed.has(m.category));
    }, [chronicleReport, timelineFilter]);

    const chartData = useMemo(() => {
        if (selectedArchive) {
            return buildArchivedChartData(selectedArchive.telemetrySeries, trendMetric);
        }
        if ((telemetryViewModel?.sampleCount ?? 0) < 2) {
            return { labels: [], datasets: [] };
        }
        return {
            labels: telemetryViewModel.labels,
            datasets: telemetryViewModel.datasetsByMetric?.[trendMetric] ?? [],
        };
    }, [selectedArchive, telemetryViewModel, trendMetric]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        elements: {
            line: { tension: 0.25, borderWidth: 2 },
            point: { radius: 2, hoverRadius: 4.5 },
        },
        plugins: {
            legend: { position: 'top', labels: { color: '#e2e8f0', boxWidth: 10, font: { size: 11 } } },
        },
        scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255, 255, 255, 0.08)' } },
            y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255, 255, 255, 0.08)' } },
        },
    }), []);

    const persistentModels = useMemo(() => {
        return Object.values(persistentLadder?.models || {})
            .sort((left, right) => right.wins - left.wins || right.winRate - left.winRate || right.avgScore - left.avgScore);
    }, [persistentLadder]);

    if (!open) {
        return null;
    }

    const scorecards = chronicleReport?.factionScorecards || [];
    const leadCard = scorecards[0] || null;
    const effectiveWinner = selectedArchive ? selectedArchive.winner : (winner || chronicleReport?.winner);
    const heroDays = (!selectedArchive && winnerMetrics?.days) ?? chronicleReport?.durationDays ?? 1;
    const heroTerritories = (!selectedArchive && winnerMetrics?.territories) ?? leadCard?.finalTerritories ?? 0;
    const heroPower = (!selectedArchive && winnerMetrics?.power) ?? leadCard?.finalPower ?? 0;
    const heroWarsBetrayals = `${chronicleReport?.summary?.warsCount ?? 0} / ${chronicleReport?.summary?.betrayalsCount ?? 0}`;
    const leaderboardRows = telemetryViewModel?.leaderboardByMetric?.[trendMetric] ?? [];
    const maxLeaderboardVal = Math.max(1, ...leaderboardRows.map((item) => Math.abs(item.value || 0)));

    const handleSaveCurrentArchive = () => {
        tacticalAudio.playClick();
        const nextList = saveMatchToArchive(liveChronicleReport, liveTelemetrySeries);
        setMatchArchives(nextList);
        setArchiveSavedNotice(true);
        window.setTimeout(() => setArchiveSavedNotice(false), 2600);
    };

    const handleExportMarkdown = (targetReport = chronicleReport) => {
        tacticalAudio.playClick();
        const safeId = String(targetReport?.matchId || 'match').replace(/[^a-zA-Z0-9_-]/g, '_');
        const md = formatMatchChronicleMarkdown(targetReport, { language });
        triggerBrowserFileDownload(`silicon-hegemony-report-${safeId}.md`, md, 'text/markdown;charset=utf-8');
    };

    const handleExportJson = (targetReport = chronicleReport) => {
        tacticalAudio.playClick();
        const safeId = String(targetReport?.matchId || 'match').replace(/[^a-zA-Z0-9_-]/g, '_');
        const payload = {
            exportedAtIso: new Date().toISOString(),
            ...targetReport,
            telemetrySeries: targetReport === selectedArchive ? (selectedArchive?.telemetrySeries || []) : liveTelemetrySeries,
        };
        triggerBrowserFileDownload(
            `silicon-hegemony-report-${safeId}.json`,
            JSON.stringify(payload, null, 2),
            'application/json;charset=utf-8',
        );
    };

    const handleExportCsv = (targetReport = chronicleReport) => {
        tacticalAudio.playClick();
        const safeId = String(targetReport?.matchId || 'match').replace(/[^a-zA-Z0-9_-]/g, '_');
        const csv = formatMatchChronicleCsv(targetReport);
        triggerBrowserFileDownload(`silicon-hegemony-scorecard-${safeId}.csv`, csv, 'text/csv;charset=utf-8');
    };

    const handleWatchOn3DMap = () => {
        tacticalAudio.playClick();
        if (snapshotCount >= 2 && viewingTurn === -1) {
            dispatch(setViewingTurn(0));
        }
        if (typeof onMinimizeForReplay === 'function') {
            onMinimizeForReplay();
        } else {
            onClose?.();
        }
    };

    return (
        <Box
            data-testid={isVictoryMode ? 'victory-overlay' : 'chronicle-overlay'}
            sx={{
                position: 'absolute',
                inset: 0,
                zIndex: 1200,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: 'rgba(4, 7, 12, 0.88)',
                backdropFilter: 'blur(6px)',
                p: { xs: 1.25, sm: 2.5 },
            }}
        >
            <Box
                className="sh-hero-card"
                sx={{
                    width: '100%',
                    maxWidth: 1080,
                    maxHeight: '93vh',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    p: { xs: 2, sm: 2.75 },
                }}
            >
                {/* Header */}
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1.5} flexWrap="wrap" useFlexGap>
                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                        <Box
                            sx={{
                                width: 46,
                                height: 46,
                                borderRadius: '999px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                bgcolor: isVictoryMode ? 'rgba(217, 168, 78, 0.18)' : 'rgba(56, 217, 245, 0.14)',
                                border: isVictoryMode ? '1px solid rgba(217, 168, 78, 0.65)' : '1px solid rgba(56, 217, 245, 0.45)',
                                color: isVictoryMode ? 'primary.light' : 'secondary.light',
                                flexShrink: 0,
                            }}
                        >
                            {isVictoryMode ? <EmojiEventsIcon /> : <TimelineIcon />}
                        </Box>
                        <Box sx={{ minWidth: 0 }}>
                            <Typography variant="h5" className="sh-display" color={isVictoryMode ? 'primary.light' : 'text.primary'} fontWeight={800} noWrap>
                                {isVictoryMode ? t('game.victory') : t('chronicle.modalTitle')}
                            </Typography>
                            <Typography variant="body2" color="text.secondary" noWrap>
                                {effectiveWinner ? `${t('game.winner', { name: effectiveWinner.name })} · ` : ''}
                                {isVictoryMode ? t('chronicle.victorySubtitle') : t('chronicle.liveSubtitle')}
                            </Typography>
                        </Box>
                    </Stack>

                    {/* Export / Archive / 3D Replay Action Bar */}
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                        {!selectedArchive && (
                            <Button
                                size="small"
                                variant="outlined"
                                color="info"
                                startIcon={<PublicIcon fontSize="small" />}
                                data-testid="chronicle-watch-map-replay-btn"
                                onClick={handleWatchOn3DMap}
                                sx={{ fontSize: '0.72rem' }}
                            >
                                {t('chronicle.watchMapReplayBtn')}
                            </Button>
                        )}
                        {!selectedArchive && (
                            <Button
                                size="small"
                                variant="outlined"
                                color={archiveSavedNotice ? 'success' : 'primary'}
                                startIcon={<ArchiveIcon fontSize="small" />}
                                data-testid="chronicle-save-archive-btn"
                                onClick={handleSaveCurrentArchive}
                                sx={{ fontSize: '0.72rem' }}
                            >
                                {archiveSavedNotice ? t('chronicle.archiveSavedToast') : t('chronicle.saveArchiveBtn')}
                            </Button>
                        )}
                        <Button
                            size="small"
                            variant="outlined"
                            color="inherit"
                            startIcon={<DownloadIcon fontSize="small" />}
                            data-testid="chronicle-export-md-btn"
                            onClick={() => handleExportMarkdown(chronicleReport)}
                            sx={{ fontSize: '0.72rem' }}
                        >
                            {t('chronicle.exportMdBtn')}
                        </Button>
                        <Button
                            size="small"
                            variant="outlined"
                            color="inherit"
                            data-testid="chronicle-export-json-btn"
                            onClick={() => handleExportJson(chronicleReport)}
                            sx={{ fontSize: '0.72rem', minWidth: 0, px: 1 }}
                        >
                            JSON
                        </Button>
                        <Button
                            size="small"
                            variant="outlined"
                            color="inherit"
                            data-testid="chronicle-export-csv-btn"
                            onClick={() => handleExportCsv(chronicleReport)}
                            sx={{ fontSize: '0.72rem', minWidth: 0, px: 1 }}
                        >
                            CSV
                        </Button>
                        {!isVictoryMode && (
                            <IconButton
                                size="small"
                                data-testid="chronicle-close-icon-btn"
                                aria-label={t('chronicle.close')}
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onClose?.();
                                }}
                            >
                                <CloseIcon fontSize="small" />
                            </IconButton>
                        )}
                    </Stack>
                </Stack>

                {selectedArchive && (
                    <Alert
                        severity="info"
                        sx={{ mt: 1.25, py: 0.25, alignItems: 'center' }}
                        action={(
                            <Button
                                color="inherit"
                                size="small"
                                onClick={() => setSelectedArchive(null)}
                            >
                                {t('chronicle.backToCurrentMatch')}
                            </Button>
                        )}
                    >
                        {t('chronicle.viewingArchiveBanner', {
                            matchId: selectedArchive.matchId,
                            time: selectedArchive.savedAtIso ? new Date(selectedArchive.savedAtIso).toLocaleString() : '',
                        })}
                    </Alert>
                )}

                {/* KPI Strip */}
                <Box
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' },
                        gap: 1,
                        mt: 1.5,
                    }}
                >
                    <TacticalStat compact icon={<ScheduleIcon fontSize="inherit" />} label={t('chronicle.kpi.days')} value={heroDays} tone="gold" />
                    <TacticalStat compact icon={<PublicIcon fontSize="inherit" />} label={t('chronicle.kpi.territories')} value={heroTerritories} tone="cyan" />
                    <TacticalStat compact icon={<ShieldIcon fontSize="inherit" />} label={t('chronicle.kpi.power')} value={Number(heroPower).toLocaleString()} tone="success" />
                    <TacticalStat compact icon={<WarningAmberIcon fontSize="inherit" />} label={t('chronicle.kpi.wars')} value={heroWarsBetrayals} tone="warning" />
                </Box>

                {/* Navigation Tabs */}
                <Tabs
                    value={activeTab}
                    onChange={(_e, nextVal) => {
                        tacticalAudio.playTab();
                        setActiveTab(nextVal);
                    }}
                    variant="scrollable"
                    scrollButtons="auto"
                    sx={{ mt: 1.25, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
                >
                    <Tab
                        value="theater"
                        label={isEn ? 'Omniscient Theater' : '上帝视角剧场'}
                        data-testid="chronicle-tab-theater"
                    />
                    <Tab value="trends" label={t('chronicle.tab.trends')} data-testid="chronicle-tab-trends" />
                    <Tab value="aar" label={t('chronicle.tab.aar')} data-testid="chronicle-tab-aar" />
                    <Tab
                        value="timeline"
                        label={`${t('chronicle.tab.timeline')} (${chronicleReport?.milestones?.length ?? 0})`}
                        data-testid="chronicle-tab-timeline"
                    />
                    <Tab value="ladder" label={t('chronicle.tab.ladder')} data-testid="chronicle-tab-ladder" />
                    <Tab
                        value="archives"
                        label={`${t('chronicle.tab.archives')} (${matchArchives.length})`}
                        data-testid="chronicle-tab-archives"
                    />
                </Tabs>

                {/* Scrollable Body */}
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', py: 2, pr: 0.5 }}>
                    {activeTab === 'theater' && (
                        <PostMatchTheaterTab report={chronicleReport} />
                    )}
                    {activeTab === 'trends' && (
                        <ChronicleTrends
                            selectedArchive={selectedArchive}
                            handleWatchOn3DMap={handleWatchOn3DMap}
                            trendMetric={trendMetric}
                            setTrendMetric={setTrendMetric}
                            t={t}
                            chartData={chartData}
                            chartOptions={chartOptions}
                            leaderboardRows={leaderboardRows}
                            maxLeaderboardVal={maxLeaderboardVal}
                        />
                    )}

                    {activeTab === 'aar' && (
                        <ChronicleAfterActionReport t={t} isEn={isEn} strategicSummary={strategicSummary} scorecards={scorecards} />
                    )}

                    {activeTab === 'timeline' && (
                        <ChronicleTimeline
                            timelineFilter={timelineFilter}
                            t={t}
                            setTimelineFilter={setTimelineFilter}
                            filteredMilestones={filteredMilestones}
                            scorecards={scorecards}
                        />
                    )}

                    {activeTab === 'ladder' && (
                        <ChronicleLadder t={t} scorecards={scorecards} persistentModels={persistentModels} setPersistentLadder={setPersistentLadder} />
                    )}

                    {activeTab === 'archives' && (
                        <ChronicleArchives
                            t={t}
                            matchArchives={matchArchives}
                            setSelectedArchive={setSelectedArchive}
                            setMatchArchives={setMatchArchives}
                            selectedArchive={selectedArchive}
                            setActiveTab={setActiveTab}
                            handleExportMarkdown={handleExportMarkdown}
                            handleExportJson={handleExportJson}
                        />
                    )}
                </Box>

                {/* Footer Actions */}
                <Stack direction="row" spacing={1.5} justifyContent="flex-end" alignItems="center" sx={{ pt: 1.5, borderTop: '1px solid rgba(148, 163, 184, 0.16)', flexShrink: 0 }}>
                    {isVictoryMode ? (
                        <>
                            <Button
                                variant="outlined"
                                color="info"
                                startIcon={<PublicIcon />}
                                onClick={handleWatchOn3DMap}
                            >
                                {t('chronicle.watchMapReplayBtn')}
                            </Button>
                            <Button
                                variant="contained"
                                color="primary"
                                startIcon={<ReplayIcon />}
                                data-testid="victory-play-again-btn"
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onPlayAgain?.();
                                }}
                            >
                                {t('game.playAgain')}
                            </Button>
                            <Button
                                variant="outlined"
                                color="inherit"
                                startIcon={<HomeIcon />}
                                data-testid="victory-return-title-btn"
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onReturnToTitle?.();
                                }}
                            >
                                {t('game.returnToTitle')}
                            </Button>
                        </>
                    ) : (
                        <Button
                            variant="outlined"
                            color="primary"
                            data-testid="chronicle-close-btn"
                            onClick={() => {
                                tacticalAudio.playClick();
                                onClose?.();
                            }}
                        >
                            {t('chronicle.close')}
                        </Button>
                    )}
                </Stack>
            </Box>
        </Box>
    );
}
