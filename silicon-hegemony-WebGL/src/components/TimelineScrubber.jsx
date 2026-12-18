/**
 * @file TimelineScrubber.jsx
 * @description 3D 沙盘与战局编年史共用时间轴回放控制器（支持拖拽回溯、逐帧步进与自动巡航回放）。
 */
import React, { useEffect, useState } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { setViewingTurn } from '@silicon-hegemony/core/store/historySlice.js';
import { areTimelineViewModelsEqual, selectTimelineViewModel } from '@silicon-hegemony/core/store/historyUiSelectors.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { Box, Typography, Slider, Button, IconButton, Chip, Stack, Tooltip } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import SkipPreviousIcon from '@mui/icons-material/SkipPrevious';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import PublicIcon from '@mui/icons-material/Public';

function TimelineScrubber({ showWhenCollecting = false, onWatchOnMap = null, compact = false }) {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const {
        hasTimeline,
        maxTurnIndex,
        sliderValue,
        turnNumbers,
        viewingTurn,
    } = useSelector(selectTimelineViewModel, areTimelineViewModelsEqual);
    const snapshotCount = useSelector((state) => state.history?.snapshots?.length ?? 0);
    const snapshotLabels = useSelector((state) => (
        (state.history?.snapshots ?? []).map((s, idx) => (
            s?.snapshotLabel || `D${s?.turn?.number ?? idx + 1} · ${Math.floor((Number(s?.simulationTimeMs) || 0) / 1000)}s`
        ))
    ));
    const [isPlaying, setIsPlaying] = useState(false);

    useEffect(() => {
        if (!isPlaying || !hasTimeline || maxTurnIndex < 1) {
            return undefined;
        }
        const timer = window.setInterval(() => {
            const nextIdx = viewingTurn === -1
                ? 0
                : (viewingTurn + 1 <= maxTurnIndex ? viewingTurn + 1 : -1);
            dispatch(setViewingTurn(nextIdx));
            if (nextIdx === -1) {
                setIsPlaying(false);
            }
        }, 900);
        return () => window.clearInterval(timer);
    }, [dispatch, hasTimeline, isPlaying, maxTurnIndex, viewingTurn]);

    if (!hasTimeline) {
        if (!showWhenCollecting) {
            return null;
        }
        return (
            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    px: 1.5,
                    py: 0.9,
                    borderRadius: '8px',
                    border: '1px solid rgba(56, 217, 245, 0.2)',
                    bgcolor: 'rgba(6, 14, 28, 0.72)',
                }}
            >
                <Typography variant="caption" color="text.secondary">
                    {t('timeline.collectingSnapshots', { count: snapshotCount })}
                </Typography>
                <Chip
                    size="small"
                    label={`${snapshotCount}/2`}
                    color="info"
                    variant="outlined"
                    className="sh-mono"
                    sx={{ height: 20, fontSize: '0.68rem' }}
                />
            </Box>
        );
    }

    const handleSliderChange = (_e, newValue) => {
        setIsPlaying(false);
        dispatch(setViewingTurn(newValue));
    };

    const handleLiveClick = () => {
        setIsPlaying(false);
        dispatch(setViewingTurn(-1));
    };

    const handleTogglePlay = () => {
        if (!isPlaying) {
            if (viewingTurn === -1 || viewingTurn >= maxTurnIndex) {
                dispatch(setViewingTurn(0));
            }
            setIsPlaying(true);
            if (typeof onWatchOnMap === 'function') {
                onWatchOnMap();
            }
        } else {
            setIsPlaying(false);
        }
    };

    const handleStepPrev = () => {
        setIsPlaying(false);
        const currentIdx = viewingTurn === -1 ? maxTurnIndex : viewingTurn;
        dispatch(setViewingTurn(Math.max(0, currentIdx - 1)));
    };

    const handleStepNext = () => {
        setIsPlaying(false);
        if (viewingTurn === -1) return;
        if (viewingTurn + 1 > maxTurnIndex) {
            dispatch(setViewingTurn(-1));
        } else {
            dispatch(setViewingTurn(viewingTurn + 1));
        }
    };

    const getTurnNumber = (index) => turnNumbers[index] ?? 0;
    const getSnapshotLabel = (index) => snapshotLabels[index] || `D${getTurnNumber(index)}`;

    const displayedTurnNumber = viewingTurn === -1
        ? getTurnNumber(maxTurnIndex)
        : getTurnNumber(viewingTurn);
    const activeSnapshotText = viewingTurn === -1
        ? getSnapshotLabel(maxTurnIndex)
        : getSnapshotLabel(viewingTurn);

    const label = viewingTurn === -1
        ? t('timeline.live', { turn: displayedTurnNumber })
        : t('timeline.replay', { turn: displayedTurnNumber });

    return (
        <Box
            sx={{
                display: 'flex',
                alignItems: 'center',
                gap: compact ? 1 : 1.5,
                px: compact ? 1.2 : 1.75,
                py: compact ? 0.65 : 0.9,
                borderRadius: '8px',
                border: viewingTurn === -1
                    ? '1px solid rgba(148, 163, 184, 0.22)'
                    : '1px solid rgba(56, 217, 245, 0.45)',
                bgcolor: viewingTurn === -1
                    ? 'rgba(8, 15, 28, 0.78)'
                    : 'rgba(8, 24, 44, 0.9)',
            }}
        >
            <Stack direction="row" spacing={0.35} alignItems="center">
                <Tooltip title={isPlaying ? t('timeline.pauseReplay') : t('timeline.autoReplay')}>
                    <IconButton
                        size="small"
                        color={isPlaying ? 'warning' : 'info'}
                        onClick={handleTogglePlay}
                        sx={{ border: '1px solid rgba(56, 217, 245, 0.3)', p: 0.45 }}
                    >
                        {isPlaying ? <PauseIcon fontSize="small" /> : <PlayArrowIcon fontSize="small" />}
                    </IconButton>
                </Tooltip>
                <IconButton
                    size="small"
                    onClick={handleStepPrev}
                    disabled={sliderValue <= 0}
                    sx={{ p: 0.35 }}
                >
                    <SkipPreviousIcon fontSize="small" />
                </IconButton>
                <IconButton
                    size="small"
                    onClick={handleStepNext}
                    disabled={viewingTurn === -1}
                    sx={{ p: 0.35 }}
                >
                    <SkipNextIcon fontSize="small" />
                </IconButton>
            </Stack>

            <Box sx={{ minWidth: compact ? 130 : 165 }}>
                <Typography variant="caption" fontWeight={800} sx={{ display: 'block', lineHeight: 1.15 }} color={viewingTurn === -1 ? 'text.primary' : 'info.light'}>
                    {label}
                </Typography>
                <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                    {activeSnapshotText} · #{sliderValue + 1}/{maxTurnIndex + 1}
                </Typography>
            </Box>

            <Slider
                aria-label={t('timeline.aria')}
                value={sliderValue}
                onChange={handleSliderChange}
                min={0}
                max={maxTurnIndex}
                step={1}
                marks={maxTurnIndex <= 30}
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => getSnapshotLabel(value)}
                disabled={!hasTimeline}
                sx={{ flex: 1, mx: 0.5 }}
            />

            <Stack direction="row" spacing={0.75} alignItems="center">
                {typeof onWatchOnMap === 'function' && (
                    <Button
                        variant="outlined"
                        color="info"
                        size="small"
                        startIcon={<PublicIcon fontSize="small" />}
                        onClick={() => {
                            if (viewingTurn === -1) {
                                dispatch(setViewingTurn(0));
                            }
                            onWatchOnMap();
                        }}
                        sx={{ whiteSpace: 'nowrap', fontSize: '0.72rem' }}
                    >
                        {t('timeline.watchOn3DMap')}
                    </Button>
                )}
                <Button
                    variant={viewingTurn === -1 ? 'outlined' : 'contained'}
                    color={viewingTurn === -1 ? 'inherit' : 'warning'}
                    size="small"
                    onClick={handleLiveClick}
                    disabled={viewingTurn === -1}
                    sx={{ whiteSpace: 'nowrap', fontSize: '0.72rem' }}
                >
                    {t('timeline.backToLive')}
                </Button>
            </Stack>
        </Box>
    );
}

export default TimelineScrubber;
