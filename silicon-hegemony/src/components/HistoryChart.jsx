/**
 * @file HistoryChart.jsx
 * @description 使用react-chartjs-2显示历史数据图表。
 * [重构后] 使用MUI组件美化了交互控件。
 */

import React, { useState, useMemo } from 'react';
import { useSelector } from 'react-redux';
import { Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend } from 'chart.js';
import { Box, Typography, ToggleButtonGroup, ToggleButton } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import { areHistoryChartViewModelsEqual, selectHistoryChartViewModel } from '@silicon-hegemony/core/store/historyUiSelectors.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);

function HistoryChart() {
    const [metric, setMetric] = useState('totalArmy');
    const { t } = useI18n();
    const viewModel = useSelector(selectHistoryChartViewModel, areHistoryChartViewModelsEqual);

    const handleMetricChange = (event, newMetric) => {
        if (newMetric !== null) {
            console.log(`[日志][HistoryChart] 切换图表指标为: ${newMetric}`);
            setMetric(newMetric);
        }
    };

    const chartData = useMemo(() => {
        if (viewModel.snapshotCount < 2) {
            return { labels: [], datasets: [] };
        }
        console.log(`[日志][HistoryChart] 正在为指标 "${metric}" 重新计算图表数据...`);
        const datasets = viewModel.datasetsByMetric[metric] ?? [];
        console.log(`[日志][HistoryChart] 图表数据计算完毕。`);
        return { labels: viewModel.labels, datasets };
    }, [metric, viewModel]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { position: 'top', labels: { color: '#f8f9fa' } },
            title: { display: true, text: t('history.title'), color: '#f8f9fa', font: { size: 16 } },
        },
        scales: {
            x: { ticks: { color: '#adb5bd' }, grid: { color: 'rgba(255, 255, 255, 0.1)' } },
            y: { ticks: { color: '#adb5bd' }, grid: { color: 'rgba(255, 255, 255, 0.1)' } }
        }
    }), [t]);

    if (viewModel.snapshotCount < 2) {
        return <Typography sx={{ textAlign: 'center', color: 'text.secondary', mt: 4 }}>{t('history.empty')}</Typography>;
    }

    return (
        <Box>
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 2 }}>
                <ToggleButtonGroup
                    color="primary"
                    value={metric}
                    exclusive
                    onChange={handleMetricChange}
                    aria-label={t('history.metricLabel')}
                    size="small"
                >
                    <ToggleButton value="totalArmy">{t('history.army')}</ToggleButton>
                    <ToggleButton value="money">{t('history.money')}</ToggleButton>
                    <ToggleButton value="territory_count">{t('history.territory')}</ToggleButton>
                </ToggleButtonGroup>
            </Box>
            <Box sx={{ position: 'relative', height: '300px', width: '100%' }}>
                <Line options={chartOptions} data={chartData} />
            </Box>
        </Box>
    );
}

export default HistoryChart;
