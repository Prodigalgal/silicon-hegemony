/**
 * @file HistoryChart.jsx
 * @description 使用轻量遥测采样渲染实时国家实力演化曲线；采样不足 2 点时展示实时战力对比榜。
 */

import React, { useState, useMemo } from 'react';
import { useSelector } from 'react-redux';
import { Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend } from 'chart.js';
import { Box, LinearProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    areHistoryChartViewModelsEqual,
    selectLiveTelemetryChartViewModel,
} from '@silicon-hegemony/core/store/historyUiSelectors.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);

const METRICS = [
    { key: 'totalArmy', labelKey: 'history.army' },
    { key: 'territory_count', labelKey: 'history.territory' },
    { key: 'money', labelKey: 'history.money' },
    { key: 'avgSatisfaction', labelKey: 'history.satisfaction' },
    { key: 'techCompleted', labelKey: 'history.tech' },
    { key: 'warExhaustion', labelKey: 'history.warExhaustion' },
];

function HistoryChart() {
    const [metric, setMetric] = useState('totalArmy');
    const { t } = useI18n();
    const viewModel = useSelector(selectLiveTelemetryChartViewModel, areHistoryChartViewModelsEqual);

    const handleMetricChange = (_event, newMetric) => {
        if (newMetric !== null) {
            setMetric(newMetric);
        }
    };

    const chartData = useMemo(() => {
        if (viewModel.sampleCount < 2) {
            return { labels: [], datasets: [] };
        }
        return {
            labels: viewModel.labels,
            datasets: viewModel.datasetsByMetric[metric] ?? [],
        };
    }, [metric, viewModel]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { position: 'top', labels: { color: '#e2e8f0', boxWidth: 10, font: { size: 11 } } },
            title: { display: true, text: t('history.title'), color: '#f8fafc', font: { size: 14 } },
        },
        scales: {
            x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255, 255, 255, 0.08)' } },
            y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255, 255, 255, 0.08)' } },
        },
    }), [t]);

    const leaderboard = viewModel.leaderboardByMetric?.[metric] ?? [];
    const maxVal = Math.max(1, ...leaderboard.map((item) => Math.abs(item.value || 0)));

    return (
        <Box>
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1.5 }}>
                <ToggleButtonGroup
                    color="primary"
                    value={metric}
                    exclusive
                    onChange={handleMetricChange}
                    aria-label={t('history.metricLabel')}
                    size="small"
                    sx={{ flexWrap: 'wrap', justifyContent: 'center' }}
                >
                    {METRICS.map((item) => (
                        <ToggleButton
                            key={item.key}
                            value={item.key}
                            sx={{ px: 1, py: 0.4, fontSize: '0.7rem', textTransform: 'none' }}
                        >
                            {t(item.labelKey)}
                        </ToggleButton>
                    ))}
                </ToggleButtonGroup>
            </Box>

            {viewModel.sampleCount >= 2 ? (
                <Box sx={{ position: 'relative', height: '300px', width: '100%' }}>
                    <Line options={chartOptions} data={chartData} />
                </Box>
            ) : leaderboard.length > 0 ? (
                <Stack spacing={1} sx={{ p: 1.25, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.56)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ mb: 0.25 }}>
                        {t('history.samplingHint')}
                    </Typography>
                    {leaderboard.map((row) => {
                        const pct = Math.max(4, Math.round(((row.value || 0) / maxVal) * 100));
                        const unit = metric === 'avgSatisfaction' || metric === 'warExhaustion' ? '%' : '';
                        return (
                            <Box key={row.factionId}>
                                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.35 }}>
                                    <Stack direction="row" spacing={0.75} alignItems="center">
                                        <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: row.color }} />
                                        <Typography variant="caption" fontWeight={700}>{row.name}</Typography>
                                    </Stack>
                                    <Typography variant="caption" className="sh-mono" fontWeight={700}>
                                        {Number(row.value || 0).toLocaleString()}{unit}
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
            ) : (
                <Typography sx={{ textAlign: 'center', color: 'text.secondary', mt: 4 }}>{t('history.empty')}</Typography>
            )}
        </Box>
    );
}

export default HistoryChart;
