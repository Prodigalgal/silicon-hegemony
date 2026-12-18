import { Box, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import TimelineScrubber from '../TimelineScrubber.jsx';
import { Line } from 'react-chartjs-2';

const TREND_METRICS = [
    { key: 'territory_count', labelKey: 'history.territory' },
    { key: 'totalArmy', labelKey: 'history.army' },
    { key: 'money', labelKey: 'history.money' },
    { key: 'techCompleted', labelKey: 'history.tech' },
    { key: 'avgSatisfaction', labelKey: 'history.satisfaction' },
    { key: 'warExhaustion', labelKey: 'history.warExhaustion' },
];

export function ChronicleTrends({ selectedArchive, handleWatchOn3DMap, trendMetric, setTrendMetric, t, chartData, chartOptions, leaderboardRows, maxLeaderboardVal }) {
    return (
        <Stack spacing={1.5}>
            {!selectedArchive && (
                <TimelineScrubber
                    showWhenCollecting
                    onWatchOnMap={handleWatchOn3DMap}
                />
            )}

            <Stack direction="row" justifyContent="center" flexWrap="wrap" useFlexGap>
                <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={trendMetric}
                    onChange={(_e, next) => next && setTrendMetric(next)}
                >
                    {TREND_METRICS.map((item) => (
                        <ToggleButton key={item.key} value={item.key} sx={{ px: 1.25, py: 0.4, fontSize: '0.75rem' }}>
                            {t(item.labelKey)}
                        </ToggleButton>
                    ))}
                </ToggleButtonGroup>
            </Stack>

            {chartData.labels.length >= 2 ? (
                <Box sx={{ height: 270, position: 'relative', width: '100%' }}>
                    <Line options={chartOptions} data={chartData} />
                </Box>
            ) : (
                <Stack spacing={1} sx={{ p: 1.5, borderRadius: '6px', bgcolor: 'rgba(15, 23, 42, 0.5)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    <Typography variant="caption" color="text.secondary">{t('history.samplingHint')}</Typography>
                    {leaderboardRows.map((row) => {
                        const pct = Math.max(4, Math.round(((row.value || 0) / maxLeaderboardVal) * 100));
                        return (
                            <Box key={row.factionId}>
                                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.35 }}>
                                    <Stack direction="row" spacing={0.75} alignItems="center">
                                        <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: row.color }} />
                                        <Typography variant="caption" fontWeight={700}>{row.name}</Typography>
                                    </Stack>
                                    <Typography variant="caption" className="sh-mono" fontWeight={700}>
                                        {Number(row.value || 0).toLocaleString()}
                                    </Typography>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={pct}
                                    sx={{
                                        height: 6,
                                        borderRadius: 3,
                                        bgcolor: 'rgba(148, 163, 184, 0.14)',
                                        '& .MuiLinearProgress-bar': { bgcolor: row.color },
                                    }}
                                />
                            </Box>
                        );
                    })}
                </Stack>
            )}
        </Stack>
    );
}
