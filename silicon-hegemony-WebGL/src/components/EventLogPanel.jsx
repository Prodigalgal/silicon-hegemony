/**
 * @file EventLogPanel.jsx
 * @description 显示事件日志的面板。
 * [最终修复] 增强了对不同日志条目格式的兼容性，确保UI稳定。
 */

import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import BattleReportLog from './BattleReportLog';
import { resolveEventLogCount, shouldShowEventLogEmptyState } from './eventLogHelpers.js';

function translateSafe(t, key, fallback) {
    const val = t(key);
    return val !== key ? val : fallback;
}

function EventLogPanel({ log, factions, turn, worldEvents = [] }) {
    const { t } = useI18n();
    const structuredEvents = Array.isArray(worldEvents) ? worldEvents : [];
    const shouldRenderStructuredEvents = structuredEvents.length > 0;
    // 摘要行显示的条目数。逻辑抽到 eventLogHelpers 以便单测
    // （组件是 JSX，Node 端不渲染；项目既有约定见 setupScreenConfigHelpers）。
    const eventCount = resolveEventLogCount(worldEvents, log);

    return (
        <Box className="game-event-log" sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {/* 原先用 h6 重复显示「回合: N - 事件日志」，而面板头部已有
                「COMMS LOG // T{n}」—— 两个回合号叠在一起。
                改为一行紧凑摘要：保留回合信息，同时补上条目计数（新信息）。 */}
            <Typography
                className="game-event-log-summary"
                component="h2"
                variant="caption"
                sx={{
                    alignItems: 'baseline',
                    color: 'text.secondary',
                    display: 'flex',
                    flexShrink: 0,
                    gap: 1,
                    letterSpacing: '0.03em',
                    mb: 0.75,
                }}
            >
                <Box component="span">{t('log.title', { turn })}</Box>
                <Box
                    component="span"
                    data-testid="event-log-count"
                    sx={{ color: 'primary.light', fontWeight: 700 }}
                >
                    {eventCount}
                </Box>
            </Typography>
            <Box className="game-event-log-stream" sx={{
                flexGrow: 1,
                overflowY: 'auto',
                // 用透明底 + 极淡内描边，让日志区与面板融为一体。
                // 原先用 background.default（近黑实色），开局只有寥寥几条时
                // 会呈现一大块"空黑洞"，看起来像渲染失败。
                bgcolor: 'transparent',
                border: '1px solid rgba(191, 234, 255, 0.10)',
                p: {xs: 1, md: 1.25},
                fontSize: '0.9em',
                // 空态需要居中提示，所以容器用列向 flex
                display: 'flex',
                flexDirection: 'column',
            }}>
                {shouldRenderStructuredEvents && structuredEvents.map((event) => {
                    const factionId = event.factionIds?.[0];
                    const faction = factionId ? factions[factionId] : null;
                    const factionColor = faction?.color || '#90caf9';
                    return (
                        <Box
                            key={event.id}
                            className="game-event-log-entry"
                            sx={{
                                borderLeft: 3,
                                borderColor: factionColor,
                                mb: 1.25,
                                pl: 1.25,
                                py: 0.25,
                                wordBreak: 'break-word',
                            }}
                        >
                            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.35 }}>
                                <Typography component="span" sx={{ fontWeight: 'bold', color: 'text.secondary', fontSize: 12 }}>
                                    {t('log.dayTag', { day: event.day ?? turn })}
                                </Typography>
                                <Chip
                                    size="small"
                                    label={translateSafe(t, `log.category.${String(event.category || 'system').toLowerCase()}`, String(event.category || 'system').toUpperCase())}
                                    sx={{ height: 18, fontSize: 10 }}
                                />
                                <Chip
                                    size="small"
                                    label={translateSafe(t, `log.severity.${String(event.severity || 'info').toLowerCase()}`, String(event.severity || 'info').toUpperCase())}
                                    sx={{ height: 18, fontSize: 10 }}
                                />
                            </Stack>
                            <Typography component="p" sx={{ color: factionColor, fontSize: 14, lineHeight: 1.35 }}>
                                {event.title}
                            </Typography>
                            {event.summary ? (
                                <Typography component="p" sx={{ color: 'text.secondary', fontSize: 12, lineHeight: 1.35 }}>
                                    {event.summary}
                                    {event.repeatCount > 1 ? ` ×${event.repeatCount}` : ''}
                                </Typography>
                            ) : null}
                            {event.details?.operation ? (
                                <EventDetailsChips details={event.details} />
                            ) : null}
                            {event.category === 'battle' && event.details?.battleReport ? (
                                <BattleReportLog report={event.details.battleReport} factions={factions} />
                            ) : null}
                        </Box>
                    );
                })}
                {shouldShowEventLogEmptyState(worldEvents, log) && (
                    <Typography
                        data-testid="event-log-empty"
                        sx={{
                            color: 'text.secondary',
                            textAlign: 'center',
                            // 容器是 flex column：用 margin auto 让提示落在正中，
                            // 避免一大片空白顶部只贴一行小字
                            margin: 'auto',
                            opacity: 0.7,
                        }}
                    >
                        {t('log.empty')}
                    </Typography>
                )}
                {!shouldRenderStructuredEvents && log.map((entry, index) => {
                    // [核心修复] 健壮地处理 entry.turn 可能是数字或对象的情况
                    const turnNumber = entry.turn?.number || entry.turn;
                    const uniqueKey = `${turnNumber}-${index}`;

                    // 根据日志类型进行条件渲染
                    if (entry.type === 'BATTLE_REPORT' && entry.message) {
                        const reportWithFactionIds = {
                            ...entry.message,
                            attacker: { ...entry.message.attacker, id: entry.factionId },
                            defender: { ...entry.message.defender, id: entry.message.defender.factionId || null }
                        };
                        return <BattleReportLog key={uniqueKey} report={reportWithFactionIds} factions={factions} />;
                    }

                    // 默认渲染普通文本日志
                    const factionColor = (entry.factionId && factions[entry.factionId])
                        ? factions[entry.factionId].color
                        : '#ccc';

                    const factionName = (entry.factionId && factions[entry.factionId])
                        ? factions[entry.factionId].name
                        : t('common.system');

                    const messagePrefix = entry.factionId ? `[${factionName}]` : '';

                    return (
                        <Typography key={uniqueKey} className="game-event-log-line" component="p" sx={{ color: factionColor, mb: 1, lineHeight: 1.4, wordBreak: 'break-word', borderLeft: 3, borderColor: factionColor, pl: 1.5 }}>
                            <Typography component="span" sx={{ fontWeight: 'bold', color: 'text.secondary', mr: 1 }}>
                                T{turnNumber}
                            </Typography>
                            {messagePrefix && <Typography component="strong" sx={{ mr: 0.5 }}>{messagePrefix}</Typography>}
                            {String(entry.message)}
                        </Typography>
                    );
                })}
            </Box>
        </Box>
    );
}

function EventDetailsChips({ details }) {
    const { t } = useI18n();
    const operation = details.operation || {};
    const action = details.action || {};
    const job = details.job || {};
    const resources = details.resources?.reserved || {};
    const durationSeconds = Number.isFinite(job.durationMs)
        ? `${Math.round(job.durationMs / 1000)}s`
        : null;
    const territoryLabel = [
        action.fromTerritoryId ? t('log.detail.from', { territory: action.fromTerritoryId }) : null,
        action.toTerritoryId ? t('log.detail.to', { territory: action.toTerritoryId }) : null,
        action.targetTerritoryId && !action.toTerritoryId ? t('log.detail.target', { territory: action.targetTerritoryId }) : null,
    ].filter(Boolean).join(' · ');
    const resourceLabel = [
        Number.isFinite(resources.money) && resources.money > 0 ? `$${resources.money}` : null,
        Number.isFinite(resources.actionPoints) && resources.actionPoints > 0 ? `${resources.actionPoints} AP` : null,
        Number.isFinite(resources.computingPower) && resources.computingPower > 0 ? `${resources.computingPower} CP` : null,
    ].filter(Boolean).join(' · ');

    const chips = [
        operation.type ? translateSafe(t, `actions.type.${operation.type}`, operation.type) : null,
        durationSeconds,
        territoryLabel,
        resourceLabel,
    ].filter(Boolean);

    if (chips.length === 0) {
        return null;
    }

    return (
        <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: 'wrap', gap: 0.5 }}>
            {chips.map((chip) => (
                <Chip
                    key={chip}
                    size="small"
                    label={chip}
                    variant="outlined"
                    sx={{ height: 20, fontSize: 10, color: 'text.secondary' }}
                />
            ))}
        </Stack>
    );
}

export default EventLogPanel;
