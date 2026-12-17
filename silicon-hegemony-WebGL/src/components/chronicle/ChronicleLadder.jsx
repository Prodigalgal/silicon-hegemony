import { Box, Button, Chip, Stack, Tooltip, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { clearPersistentModelLadder } from '../../services/modelLadderStorage.js';

export const TIER_COLORS = Object.freeze({
    S: { bg: 'rgba(234, 179, 8, 0.20)', border: '#facc15', text: '#fef08a' },
    A: { bg: 'rgba(56, 189, 248, 0.18)', border: '#38bdf8', text: '#bae6fd' },
    B: { bg: 'rgba(34, 197, 94, 0.16)', border: '#22c55e', text: '#bbf7d0' },
    C: { bg: 'rgba(148, 163, 184, 0.16)', border: '#94a3b8', text: '#e2e8f0' },
    D: { bg: 'rgba(239, 68, 68, 0.16)', border: '#ef4444', text: '#fecaca' },
});

export function ChronicleLadder({ t, scorecards, persistentModels, setPersistentLadder }) {
    return (
        <Stack spacing={2.5}>
            <Box>
                <Typography variant="subtitle2" className="sh-display" color="primary.light" fontWeight={700} sx={{ mb: 1 }}>
                    {t('chronicle.matchScorecardTitle')}
                </Typography>
                <Box sx={{ overflowX: 'auto', border: '1px solid rgba(148, 163, 184, 0.16)', borderRadius: '6px' }}>
                    <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                        <Box component="thead" sx={{ bgcolor: 'rgba(15, 23, 42, 0.85)', color: 'text.secondary' }}>
                            <Box component="tr">
                                <Box component="th" sx={{ p: 1, textAlign: 'left' }}>{t('chronicle.col.rank')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'left' }}>{t('chronicle.col.faction')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'center' }}>{t('chronicle.col.tier')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'right' }}>{t('chronicle.col.score')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'right' }}>{t('chronicle.col.territory')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'right' }}>{t('chronicle.col.admission')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'right' }}>{t('chronicle.col.kd')}</Box>
                                <Box component="th" sx={{ p: 1, textAlign: 'right' }}>{t('chronicle.col.discipline')}</Box>
                            </Box>
                        </Box>
                        <Box component="tbody">
                            {scorecards.map((row, idx) => {
                                const tierStyle = TIER_COLORS[row.tier] || TIER_COLORS.C;
                                return (
                                    <Box
                                        component="tr"
                                        key={row.factionId}
                                        sx={{
                                            borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                                            bgcolor: row.isWinner ? 'rgba(217, 168, 78, 0.08)' : 'transparent',
                                            transition: 'background-color 140ms ease',
                                            '&:hover': {
                                                bgcolor: row.isWinner ? 'rgba(217, 168, 78, 0.14)' : 'rgba(148, 163, 184, 0.08)',
                                            },
                                        }}
                                    >
                                        <Box component="td" className="sh-mono" sx={{ p: 1, fontWeight: 800 }}>
                                            #{idx + 1}
                                        </Box>
                                        <Box component="td" sx={{ p: 1 }}>
                                            <Stack direction="row" spacing={0.75} alignItems="center">
                                                <Box sx={{ width: 9, height: 9, borderRadius: '2px', bgcolor: row.color, flexShrink: 0 }} />
                                                <Box>
                                                    <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>
                                                        {row.factionName} {row.isWinner ? '👑' : ''}
                                                    </Typography>
                                                    <Tooltip title={`${row.providerLabel || 'AI'} · ${row.modelLabel}`} arrow>
                                                        <Chip
                                                            size="small"
                                                            variant="outlined"
                                                            label={row.modelLabel}
                                                            sx={{
                                                                height: 17,
                                                                maxWidth: 168,
                                                                fontSize: '0.62rem',
                                                                fontFamily: 'var(--sh-font-mono)',
                                                                '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' },
                                                            }}
                                                        />
                                                    </Tooltip>
                                                </Box>
                                            </Stack>
                                        </Box>
                                        <Box component="td" sx={{ p: 1, textAlign: 'center' }}>
                                            <Chip
                                                size="small"
                                                label={row.tier}
                                                className="sh-mono"
                                                sx={{
                                                    height: 20,
                                                    fontWeight: 800,
                                                    bgcolor: tierStyle.bg,
                                                    border: `1px solid ${tierStyle.border}`,
                                                    color: tierStyle.text,
                                                }}
                                            />
                                        </Box>
                                        <Box component="td" className="sh-mono" sx={{ p: 1, textAlign: 'right', fontWeight: 800, color: 'primary.light' }}>
                                            {row.score}
                                        </Box>
                                        <Box component="td" className="sh-mono" sx={{ p: 1, textAlign: 'right' }}>
                                            {row.finalTerritories} / {row.peakTerritories}
                                        </Box>
                                        <Box component="td" className="sh-mono" sx={{ p: 1, textAlign: 'right' }}>
                                            {row.decisionsTotal > 0 ? `${row.admissionRate}%` : '—'}
                                        </Box>
                                        <Box component="td" className="sh-mono" sx={{ p: 1, textAlign: 'right' }}>
                                            {row.formationsDestroyed} / {row.formationsLost}
                                        </Box>
                                        <Box component="td" className="sh-mono" sx={{ p: 1, textAlign: 'right', color: (row.treatiesBroken > 0 || row.bankruptcyTicks > 0) ? 'error.light' : 'text.secondary' }}>
                                            {row.treatiesBroken} / {row.bankruptcyTicks}
                                        </Box>
                                    </Box>
                                );
                            })}
                        </Box>
                    </Box>
                </Box>
            </Box>

            {/* Persistent Cross-Match Leaderboard */}
            <Box>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="subtitle2" className="sh-display" color="secondary.light" fontWeight={700}>
                        {t('chronicle.persistentLadderTitle')}
                    </Typography>
                    {persistentModels.length > 0 && (
                        <Button
                            size="small"
                            color="error"
                            variant="text"
                            startIcon={<DeleteOutlineIcon fontSize="small" />}
                            data-testid="reset-model-ladder-btn"
                            onClick={() => {
                                tacticalAudio.playClick();
                                setPersistentLadder(clearPersistentModelLadder());
                            }}
                        >
                            {t('chronicle.resetLadder')}
                        </Button>
                    )}
                </Stack>

                {persistentModels.length === 0 ? (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', p: 1.5, borderRadius: '6px', bgcolor: 'rgba(15, 23, 42, 0.45)', border: '1px dashed rgba(148, 163, 184, 0.24)' }}>
                        {t('chronicle.persistentEmpty')}
                    </Typography>
                ) : (
                    <Box sx={{ overflowX: 'auto', border: '1px solid rgba(56, 217, 245, 0.22)', borderRadius: '6px' }}>
                        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                            <Box component="thead" sx={{ bgcolor: 'rgba(15, 23, 42, 0.85)', color: 'text.secondary' }}>
                                <Box component="tr">
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'left' }}>{t('chronicle.col.rank')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'left' }}>{t('chronicle.col.faction')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.tier')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'right' }}>{t('chronicle.col.matches')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'right' }}>{t('chronicle.col.winRate')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'right' }}>{t('chronicle.col.avgScore')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'right' }}>{t('chronicle.col.avgAdmission')}</Box>
                                    <Box component="th" sx={{ p: 0.9, textAlign: 'right' }}>{t('chronicle.col.betrayals')}</Box>
                                </Box>
                            </Box>
                            <Box component="tbody">
                                {persistentModels.map((entry, idx) => {
                                    const tierStyle = TIER_COLORS[entry.bestTier] || TIER_COLORS.C;
                                    return (
                                        <Box
                                            component="tr"
                                            key={entry.modelKey}
                                            sx={{
                                                borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                                                transition: 'background-color 140ms ease',
                                                '&:hover': { bgcolor: 'rgba(56, 217, 245, 0.06)' },
                                            }}
                                        >
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, fontWeight: 700 }}>#{idx + 1}</Box>
                                            <Box component="td" sx={{ p: 0.9 }}>
                                                <Tooltip title={entry.modelKey || entry.modelLabel} arrow>
                                                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>
                                                        <Typography variant="caption" className="sh-mono" fontWeight={700}>{entry.modelLabel}</Typography>
                                                        <Typography variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>({entry.providerLabel})</Typography>
                                                    </Box>
                                                </Tooltip>
                                            </Box>
                                            <Box component="td" sx={{ p: 0.9, textAlign: 'center' }}>
                                                <Chip
                                                    size="small"
                                                    label={entry.bestTier}
                                                    className="sh-mono"
                                                    sx={{ height: 19, fontWeight: 800, bgcolor: tierStyle.bg, border: `1px solid ${tierStyle.border}`, color: tierStyle.text }}
                                                />
                                            </Box>
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'right' }}>{entry.wins}/{entry.matchesPlayed}</Box>
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'right', color: 'secondary.light', fontWeight: 700 }}>{entry.winRate}%</Box>
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'right', fontWeight: 700 }}>{entry.avgScore}</Box>
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'right' }}>
                                                {entry.avgAdmissionRate !== null && entry.avgAdmissionRate !== undefined ? `${entry.avgAdmissionRate}%` : '—'}
                                            </Box>
                                            <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'right' }}>{entry.totalBetrayals}</Box>
                                        </Box>
                                    );
                                })}
                            </Box>
                        </Box>
                    </Box>
                )}
            </Box>
        </Stack>
    );
}
