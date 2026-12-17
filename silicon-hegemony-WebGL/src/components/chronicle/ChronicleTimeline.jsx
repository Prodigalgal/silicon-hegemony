import { Box, Chip, Stack, Typography } from '@mui/material';

const CATEGORY_COLORS = Object.freeze({
    war: '#f59e0b',
    betrayal: '#ef4444',
    capital: '#fb7185',
    combat: '#f97316',
    strike: '#e879f9',
    economy: '#eab308',
    crisis: '#a855f7',
    coalition: '#38bdf8',
    elimination: '#dc2626',
    victory: '#facc15',
});

export const FILTER_CATEGORIES = Object.freeze({
    all: null,
    war: new Set(['war', 'betrayal', 'coalition']),
    combat: new Set(['combat', 'capital', 'strike', 'elimination', 'victory']),
    economy: new Set(['crisis', 'economy']),
});

export function ChronicleTimeline({ timelineFilter, t, setTimelineFilter, filteredMilestones, scorecards }) {
    return (
        <Stack spacing={1.5}>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                {['all', 'war', 'combat', 'economy'].map((flt) => (
                    <Chip
                        key={flt}
                        clickable
                        size="small"
                        color={timelineFilter === flt ? 'primary' : 'default'}
                        variant={timelineFilter === flt ? 'filled' : 'outlined'}
                        label={t(`chronicle.filter.${flt}`)}
                        onClick={() => setTimelineFilter(flt)}
                    />
                ))}
            </Stack>

            {filteredMilestones.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                    {t('chronicle.emptyTimeline')}
                </Typography>
            ) : (
                <Stack spacing={1} sx={{ pl: 1, borderLeft: '2px solid rgba(217, 168, 78, 0.32)' }}>
                    {filteredMilestones.map((ms) => {
                        const catColor = CATEGORY_COLORS[ms.category] || '#94a3b8';
                        const catLabelKey = `chronicle.cat.${ms.category}`;
                        const catText = t(catLabelKey) !== catLabelKey ? t(catLabelKey) : ms.category;
                        return (
                            <Box
                                key={ms.id}
                                sx={{
                                    p: 1.15,
                                    borderRadius: '6px',
                                    bgcolor: 'rgba(15, 23, 42, 0.56)',
                                    border: '1px solid rgba(148, 163, 184, 0.16)',
                                    borderLeft: `3px solid ${catColor}`,
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={0.75}>
                                    <Stack direction="row" spacing={0.85} alignItems="center">
                                        <Typography variant="caption" className="sh-mono" color="primary.light" fontWeight={700}>
                                            D{ms.day}
                                        </Typography>
                                        <Chip
                                            size="small"
                                            label={catText}
                                            sx={{
                                                height: 18,
                                                fontSize: '0.66rem',
                                                fontWeight: 800,
                                                bgcolor: `${catColor}26`,
                                                color: catColor,
                                                border: `1px solid ${catColor}66`,
                                            }}
                                        />
                                        <Typography variant="body2" fontWeight={700}>{ms.title}</Typography>
                                        {ms.badge && (
                                            <Chip size="small" label={ms.badge} color="warning" sx={{ height: 18, fontSize: '0.64rem' }} />
                                        )}
                                    </Stack>
                                    <Stack direction="row" spacing={0.5} alignItems="center">
                                        {(ms.factionIds || []).map((fid) => {
                                            const fCard = scorecards.find((c) => c.factionId === fid);
                                            return (
                                                <Chip
                                                    key={fid}
                                                    size="small"
                                                    variant="outlined"
                                                    label={fCard?.factionName || fid}
                                                    sx={{
                                                        height: 18,
                                                        fontSize: '0.65rem',
                                                        borderColor: fCard?.color || 'rgba(148,163,184,0.4)',
                                                    }}
                                                />
                                            );
                                        })}
                                    </Stack>
                                </Stack>
                                {ms.summary && (
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.45 }}>
                                        {ms.summary}
                                    </Typography>
                                )}
                            </Box>
                        );
                    })}
                </Stack>
            )}
        </Stack>
    );
}
