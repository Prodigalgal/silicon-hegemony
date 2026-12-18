/**
 * @file ResourceLedgerPanel.jsx
 * @description 物资入库来源、消耗去向、净收支、库存容量与短缺影响明细面板。
 *              同时支持势力全局汇总模式 (mode="faction") 与单城池/战区明细模式 (mode="settlement")。
 */

import React, { useId, useState } from 'react';
import {
    Box,
    Chip,
    Collapse,
    LinearProgress,
    Stack,
    Typography,
} from '@mui/material';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { translateUi } from '../../i18n/translations.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const CIVILIAN_LEDGER_RESOURCES = new Set(['food', 'grain', 'medicine', 'wood', 'logs', 'stone', 'masonry']);

function formatRate(val, showSign = false) {
    const n = Number(val ?? 0);
    if (!Number.isFinite(n)) return '0';
    const rounded = Number(n.toFixed(2)) || 0;
    const str = rounded.toLocaleString();
    if (showSign && rounded > 0) return `+${str}`;
    return str;
}

function ResourceLedgerRow({ item, isEn, compact = false }) {
    const [expanded, setExpanded] = useState(false);
    const detailId = useId();
    const label = isEn ? (item.labelEn || item.resourceType) : (item.labelZh || item.resourceType);
    const severity = Number(item.maxShortageSeverity ?? item.shortageSeverity ?? 0);
    const isShortage = severity > 0.01;
    const net = Number(item.netRate ?? 0);
    const fillPct = Math.max(0, Math.min(100, Math.round((Number(item.fillRatio) || 0) * 100)));
    const shortageText = isEn ? item.shortageEffectEn : item.shortageEffectZh;
    const netColor = net > 0.05 ? '#4ade80' : (net < -0.05 ? '#f87171' : '#94a3b8');
    const barColor = isShortage ? 'error' : (net < -0.05 ? 'warning' : 'primary');

    return (
        <Box
            data-testid={`resource-ledger-row-${item.resourceType}`}
            sx={{
                borderRadius: '6px',
                border: isShortage
                    ? '1px solid rgba(239, 68, 68, 0.42)'
                    : '1px solid rgba(148, 163, 184, 0.16)',
                bgcolor: isShortage ? 'rgba(127, 29, 29, 0.18)' : 'rgba(10, 16, 28, 0.72)',
                overflow: 'hidden',
            }}
        >
            <Box
                component="button"
                type="button"
                data-testid={`resource-ledger-toggle-${item.resourceType}`}
                aria-expanded={expanded}
                aria-controls={detailId}
                onClick={() => {
                    tacticalAudio.playClick();
                    setExpanded((prev) => !prev);
                }}
                sx={{
                    display: 'block',
                    width: '100%',
                    border: 0,
                    color: 'inherit',
                    bgcolor: 'transparent',
                    font: 'inherit',
                    textAlign: 'start',
                    px: compact ? 0.9 : 1.1,
                    py: compact ? 0.6 : 0.75,
                    cursor: 'pointer',
                    '&:hover': { bgcolor: 'rgba(56, 189, 248, 0.06)' },
                    '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.light', outlineOffset: -2 },
                }}
            >
                <Stack component="span" direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                    <Stack component="span" direction="row" alignItems="center" spacing={0.6} sx={{ minWidth: 0 }}>
                        <Typography variant="caption" fontWeight={800} sx={{ fontSize: compact ? '0.7rem' : '0.76rem', color: '#f1f5f9' }} noWrap>
                            {label}
                        </Typography>
                        {isShortage && (
                            <Chip
                                component="span"
                                size="small"
                                color="error"
                                icon={<WarningAmberIcon sx={{ fontSize: '11px !important' }} />}
                                label={`${Math.round(severity * 100)}%`}
                                sx={{ height: 16, fontSize: '0.58rem', fontWeight: 700 }}
                            />
                        )}
                        {item.ticksToEmpty !== null && item.ticksToEmpty !== undefined && (
                            <Chip
                                component="span"
                                size="small"
                                color={item.ticksToEmpty <= 5 ? 'error' : 'warning'}
                                variant="outlined"
                                label={isEn ? `${item.ticksToEmpty}t left` : `约${item.ticksToEmpty}周期耗尽`}
                                sx={{ height: 16, fontSize: '0.56rem' }}
                            />
                        )}
                    </Stack>

                    <Stack component="span" direction="row" alignItems="center" spacing={0.7} className="sh-mono" sx={{ flexShrink: 0 }}>
                        <Typography variant="caption" sx={{ color: '#4ade80', fontSize: '0.67rem', fontWeight: 700 }}>
                            +{formatRate(item.production + (item.harvestReceived ?? 0))}
                        </Typography>
                        <Typography variant="caption" sx={{ color: '#fb923c', fontSize: '0.67rem', fontWeight: 700 }}>
                            -{formatRate(item.demand + (item.decay ?? 0) + (item.overflow ?? 0))}
                        </Typography>
                        <Typography variant="caption" sx={{ color: netColor, fontSize: '0.7rem', fontWeight: 800, minWidth: 42, textAlign: 'right' }}>
                            {formatRate(net, true)}
                        </Typography>
                        {expanded ? <ExpandLessIcon sx={{ fontSize: 14, color: 'text.secondary' }} /> : <ExpandMoreIcon sx={{ fontSize: 14, color: 'text.secondary' }} />}
                    </Stack>
                </Stack>
            </Box>
            <Box sx={{ px: compact ? 0.9 : 1.1, pb: compact ? 0.6 : 0.75 }}>
                <Stack direction="row" alignItems="center" spacing={0.8}>
                    <LinearProgress
                        variant="determinate"
                        value={fillPct}
                        color={barColor}
                        sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                    />
                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: 'text.secondary', minWidth: 74, textAlign: 'right' }}>
                        {formatRate(item.stockpile + (item.reserved || 0))} / {formatRate(item.storageCap)}
                    </Typography>
                </Stack>

                {item.reserved > 0 && (
                    <Typography variant="caption" sx={{ display: 'block', mt: 0.35, fontSize: '0.63rem', color: 'text.secondary' }}>
                        {isEn ? 'Available ' : '可用 '}{formatRate(item.stockpile)}
                        {' · '}{isEn ? 'Set aside for pickup ' : '预留待取 '}{formatRate(item.reserved)}
                    </Typography>
                )}
                {isShortage && shortageText && (
                    <Typography variant="caption" sx={{ display: 'block', mt: 0.35, fontSize: '0.63rem', color: 'error.light', lineHeight: 1.3 }}>
                        {shortageText}
                    </Typography>
                )}
            </Box>

            <Collapse id={detailId} in={expanded} aria-hidden={!expanded}>
                <Box
                    sx={{
                        px: 1.1,
                        py: 0.75,
                        borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                        bgcolor: 'rgba(4, 8, 16, 0.65)',
                    }}
                >
                    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                        <Box>
                            <Typography variant="caption" sx={{ color: '#4ade80', fontWeight: 700, fontSize: '0.63rem', display: 'block', mb: 0.35 }}>
                                {isEn ? 'Production and receipts' : '生产与实收入库'}
                            </Typography>
                            {(item.productionSources || []).length > 0 ? (
                                <Stack spacing={0.25}>
                                    {item.productionSources.map((src) => (
                                        <Stack key={src.key} direction="row" justifyContent="space-between" spacing={0.5}>
                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.62rem' }} noWrap>
                                                {isEn ? src.labelEn : src.labelZh}
                                            </Typography>
                                            <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: '#86efac', fontWeight: 700 }}>
                                                +{formatRate(src.amount)}
                                            </Typography>
                                        </Stack>
                                    ))}
                                </Stack>
                            ) : (
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.61rem', fontStyle: 'italic' }}>
                                    {isEn ? 'No inflow' : '暂无入库'}
                                </Typography>
                            )}
                        </Box>

                        <Box>
                            <Typography variant="caption" sx={{ color: '#fb923c', fontWeight: 700, fontSize: '0.63rem', display: 'block', mb: 0.35 }}>
                                {isEn ? 'Consumption and losses' : '消耗与损失'}
                            </Typography>
                            {(item.consumptionSinks || []).length > 0 ? (
                                <Stack spacing={0.25}>
                                    {item.consumptionSinks.map((sink) => (
                                        <Stack key={sink.key} direction="row" justifyContent="space-between" spacing={0.5}>
                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.62rem' }} noWrap>
                                                {isEn ? sink.labelEn : sink.labelZh}
                                            </Typography>
                                            <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: '#fdba74', fontWeight: 700 }}>
                                                -{formatRate(sink.amount)}
                                            </Typography>
                                        </Stack>
                                    ))}
                                </Stack>
                            ) : (
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.61rem', fontStyle: 'italic' }}>
                                    {isEn ? 'No demand' : '暂无消耗'}
                                </Typography>
                            )}
                        </Box>
                    </Box>

                    {((item.topProducers?.length > 0) || (item.topConsumers?.length > 0)) && (
                        <Stack direction="row" spacing={1} sx={{ mt: 0.7, pt: 0.6, borderTop: '1px dashed rgba(148, 163, 184, 0.14)' }} flexWrap="wrap" useFlexGap>
                            {item.topProducers?.length > 0 && (
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.61rem' }}>
                                    {isEn ? 'Top Producers: ' : '主力产区: '}
                                    <span style={{ color: '#86efac' }}>
                                        {item.topProducers.map((p) => `${p.name}(+${formatRate(p.amount)})`).join(' · ')}
                                    </span>
                                </Typography>
                            )}
                            {item.topConsumers?.length > 0 && (
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.61rem' }}>
                                    {isEn ? 'Top Consumers: ' : '主要耗区: '}
                                    <span style={{ color: '#fdba74' }}>
                                        {item.topConsumers.map((c) => `${c.name}(-${formatRate(c.amount)})`).join(' · ')}
                                    </span>
                                </Typography>
                            )}
                        </Stack>
                    )}
                </Box>
            </Collapse>
        </Box>
    );
}

function ResourceLedgerPanel({
    ledger = null,
    settlementLedger = null,
    compact = false,
}) {
    const { language } = useI18n();
    const isEn = language === 'en';
    const [groupFilter, setGroupFilter] = useState('all');

    const items = Array.isArray(ledger?.items)
        ? ledger.items
        : (settlementLedger?.rows ? Object.values(settlementLedger.rows) : []);

    if (items.length === 0) {
        return (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', py: 1, fontStyle: 'italic' }}>
                {isEn ? 'Resource ledger initializing on next economy tick…' : '物资收支明细将在下一经济周期生成…'}
            </Typography>
        );
    }

    const hasCivilian = items.some((it) => CIVILIAN_LEDGER_RESOURCES.has(it.resourceType));
    const hasStrategic = items.some((it) => !CIVILIAN_LEDGER_RESOURCES.has(it.resourceType));
    const showFilterBar = !compact && hasCivilian && hasStrategic;
    const filteredItems = showFilterBar && groupFilter !== 'all'
        ? items.filter((it) => (
            groupFilter === 'civilian'
                ? CIVILIAN_LEDGER_RESOURCES.has(it.resourceType)
                : !CIVILIAN_LEDGER_RESOURCES.has(it.resourceType)
        ))
        : items;

    const shortageCount = filteredItems.filter((it) => Number(it.maxShortageSeverity ?? it.shortageSeverity ?? 0) > 0.01).length;
    const deficitCount = filteredItems.filter((it) => Number(it.netRate ?? 0) < -0.05).length;

    return (
        <Box data-testid={compact ? 'local-resource-ledger' : 'faction-resource-ledger'}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.65 }} flexWrap="wrap" gap={0.5}>
                <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ letterSpacing: '0.04em' }}>
                    {isEn ? 'Last cycle · Inflow, demand and losses, net' : '上周期收支（入库、需求与损失、净额）'}
                </Typography>
                <Stack direction="row" spacing={0.5}>
                    {shortageCount > 0 && (
                        <Chip
                            size="small"
                            color="error"
                            label={isEn ? `${shortageCount} Shortages` : `${shortageCount} 项短缺`}
                            sx={{ height: 17, fontSize: '0.58rem', fontWeight: 700 }}
                        />
                    )}
                    {deficitCount > 0 && (
                        <Chip
                            size="small"
                            color="warning"
                            variant="outlined"
                            label={isEn ? `${deficitCount} Deficit` : `${deficitCount} 项入不敷出`}
                            sx={{ height: 17, fontSize: '0.58rem' }}
                        />
                    )}
                </Stack>
            </Stack>

            {showFilterBar && (
                <Stack direction="row" spacing={0.5} sx={{ mb: 0.65 }} role="group" aria-label={isEn ? 'Filter resource ledger' : '筛选资源台账'}>
                    {['all', 'civilian', 'strategic'].map((key) => (
                        <Chip
                            key={key}
                            size="small"
                            clickable
                            data-testid={`resource-ledger-filter-${key}`}
                            color={groupFilter === key ? 'primary' : 'default'}
                            variant={groupFilter === key ? 'filled' : 'outlined'}
                            label={translateUi(language, `ledger.filter.${key}`)}
                            onClick={() => {
                                tacticalAudio.playTab();
                                setGroupFilter(key);
                            }}
                            sx={{ height: 20, fontSize: '0.62rem' }}
                        />
                    ))}
                </Stack>
            )}

            <Stack spacing={compact ? 0.5 : 0.65}>
                {filteredItems.map((item) => (
                    <ResourceLedgerRow
                        key={item.resourceType}
                        item={item}
                        isEn={isEn}
                        compact={compact}
                    />
                ))}
            </Stack>
        </Box>
    );
}

export default React.memo(ResourceLedgerPanel);
