/**
 * @file EventLogPanel.jsx
 * @description 显示事件日志的面板。
 * [最终修复] 增强了对不同日志条目格式的兼容性，确保UI稳定。
 */

import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';
import BattleReportLog from './BattleReportLog';

function EventLogPanel({ log, factions, turn, worldEvents = [] }) {
    const { t } = useI18n();
    const structuredEvents = Array.isArray(worldEvents) ? worldEvents : [];
    const shouldRenderStructuredEvents = structuredEvents.length > 0;

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <Typography variant="h6" component="h2" gutterBottom>
                {t('log.title', { turn })}
            </Typography>
            <Box sx={{
                flexGrow: 1,
                overflowY: 'auto',
                bgcolor: 'background.default',
                p: {xs: 1, md: 2},
                fontSize: '0.9em',
                borderRadius: 2,
            }}>
                {shouldRenderStructuredEvents && structuredEvents.map((event) => {
                    const factionId = event.factionIds?.[0];
                    const faction = factionId ? factions[factionId] : null;
                    const factionColor = faction?.color || '#90caf9';
                    return (
                        <Box
                            key={event.id}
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
                                    D{event.day ?? turn}
                                </Typography>
                                <Chip size="small" label={String(event.category || 'system').toUpperCase()} sx={{ height: 18, fontSize: 10 }} />
                                <Chip size="small" label={String(event.severity || 'info').toUpperCase()} sx={{ height: 18, fontSize: 10 }} />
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
                {(!shouldRenderStructuredEvents && (!log || log.length === 0)) && (
                    <Typography sx={{ color: 'text.secondary', textAlign: 'center', p: 2 }}>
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
                        <Typography key={uniqueKey} component="p" sx={{ color: factionColor, mb: 1, lineHeight: 1.4, wordBreak: 'break-word', borderLeft: 3, borderColor: factionColor, pl: 1.5 }}>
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
    const operation = details.operation || {};
    const action = details.action || {};
    const job = details.job || {};
    const resources = details.resources?.reserved || {};
    const durationSeconds = Number.isFinite(job.durationMs)
        ? `${Math.round(job.durationMs / 1000)}s`
        : null;
    const territoryLabel = [
        action.fromTerritoryId ? `from ${action.fromTerritoryId}` : null,
        action.toTerritoryId ? `to ${action.toTerritoryId}` : null,
        action.targetTerritoryId && !action.toTerritoryId ? `target ${action.targetTerritoryId}` : null,
    ].filter(Boolean).join(' · ');
    const resourceLabel = [
        Number.isFinite(resources.money) && resources.money > 0 ? `$${resources.money}` : null,
        Number.isFinite(resources.actionPoints) && resources.actionPoints > 0 ? `${resources.actionPoints} AP` : null,
        Number.isFinite(resources.computingPower) && resources.computingPower > 0 ? `${resources.computingPower} CP` : null,
    ].filter(Boolean).join(' · ');

    const chips = [
        operation.type,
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
