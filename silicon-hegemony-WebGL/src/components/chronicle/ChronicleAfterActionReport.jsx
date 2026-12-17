import { Box, Chip, Stack, Typography } from '@mui/material';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import { TIER_COLORS } from './ChronicleLadder.jsx';

export function ChronicleAfterActionReport({ t, isEn, strategicSummary, scorecards }) {
    return (
        <Stack spacing={2.25}>
            {/* AI Strategic Summary Card */}
            <Box
                sx={{
                    p: 1.75,
                    borderRadius: '8px',
                    bgcolor: 'rgba(12, 22, 38, 0.78)',
                    border: '1px solid rgba(217, 168, 78, 0.38)',
                }}
            >
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                    <MilitaryTechIcon color="primary" fontSize="small" />
                    <Typography variant="subtitle2" className="sh-display" color="primary.light" fontWeight={800}>
                        {t('chronicle.aar.executiveTitle')}
                    </Typography>
                </Stack>
                <Typography variant="body2" fontWeight={700} color="text.primary" sx={{ mb: 1 }}>
                    {isEn ? strategicSummary?.headline?.en : strategicSummary?.headline?.zh}
                </Typography>
                <Stack spacing={0.65}>
                    {(strategicSummary?.overviewBullets || []).map((bullet, idx) => (
                        <Typography key={idx} variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5 }}>
                            • {isEn ? bullet.en : bullet.zh}
                        </Typography>
                    ))}
                </Stack>
                {strategicSummary?.combinedArms && (
                    <Box
                        sx={{
                            mt: 1.25,
                            p: 1.15,
                            borderRadius: '6px',
                            bgcolor: 'rgba(8, 15, 28, 0.72)',
                            border: '1px solid rgba(56, 217, 245, 0.25)',
                        }}
                    >
                        <Typography variant="caption" color="info.light" fontWeight={800} sx={{ display: 'block', mb: 0.35 }}>
                            {t('chronicle.aar.combinedArmsTitle')}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.55 }}>
                            {isEn ? strategicSummary.combinedArms.en : strategicSummary.combinedArms.zh}
                        </Typography>
                    </Box>
                )}
            </Box>

            {/* Branch & Air-Naval-Amphibious Breakdown Table */}
            <Box>
                <Typography variant="subtitle2" className="sh-display" color="secondary.light" fontWeight={700} sx={{ mb: 1 }}>
                    {t('chronicle.aar.branchTableTitle')}
                </Typography>
                <Box sx={{ overflowX: 'auto', border: '1px solid rgba(148, 163, 184, 0.18)', borderRadius: '6px' }}>
                    <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.73rem' }}>
                        <Box component="thead" sx={{ bgcolor: 'rgba(15, 23, 42, 0.88)', color: 'text.secondary' }}>
                            <Box component="tr">
                                <Box component="th" sx={{ p: 0.9, textAlign: 'left' }}>{t('chronicle.col.faction')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.activeUnits')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.landKd')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.airOps')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.navalOps')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.amphibiousOps')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.missileOps')}</Box>
                                <Box component="th" sx={{ p: 0.9, textAlign: 'center' }}>{t('chronicle.col.logisticsOps')}</Box>
                            </Box>
                        </Box>
                        <Box component="tbody">
                            {scorecards.map((row) => (
                                <Box
                                    component="tr"
                                    key={row.factionId}
                                    sx={{
                                        borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                                        '&:hover': { bgcolor: 'rgba(148, 163, 184, 0.06)' },
                                    }}
                                >
                                    <Box component="td" sx={{ p: 0.9 }}>
                                        <Stack direction="row" spacing={0.75} alignItems="center">
                                            <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: row.color, flexShrink: 0 }} />
                                            <Box>
                                                <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>
                                                    {row.factionName}
                                                </Typography>
                                                <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ fontSize: '0.62rem' }}>
                                                    {row.modelLabel}
                                                </Typography>
                                            </Box>
                                        </Stack>
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center' }}>
                                        {`${row.liveInfantryCount ?? 0} / ${row.liveArmorCount ?? 0} / ${row.liveArtilleryCount ?? 0} / ${row.liveAirCount ?? 0} / ${row.liveNavalCount ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center' }}>
                                        {`${row.infantryDestroyed ?? 0}-${row.infantryLost ?? 0} · ${row.armorDestroyed ?? 0}-${row.armorLost ?? 0} · ${row.artilleryDestroyed ?? 0}-${row.artilleryLost ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center', color: (row.airSorties || 0) > 0 ? 'info.light' : 'text.secondary' }}>
                                        {`${row.airSorties ?? 0} / ${row.strategicBombings ?? 0} / ${row.airKills ?? 0} / ${row.airLosses ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center', color: (row.navalOperations || 0) > 0 ? 'info.light' : 'text.secondary' }}>
                                        {`${row.navalOperations ?? 0} / ${row.navalKills ?? 0} / ${row.navalLosses ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center', color: (row.amphibiousLandings || 0) > 0 ? 'warning.light' : 'text.secondary' }}>
                                        {`${row.amphibiousLandings ?? 0} / ${row.amphibiousCaptures ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center' }}>
                                        {`${row.missilesLaunched ?? 0} / ${row.missilesIntercepted ?? 0}`}
                                    </Box>
                                    <Box component="td" className="sh-mono" sx={{ p: 0.9, textAlign: 'center', color: (row.supplyShortageTicks || 0) > 0 ? 'warning.light' : 'text.secondary' }}>
                                        {`${row.supplyConvoys ?? 0} / ${row.supplyShortageTicks ?? 0}`}
                                    </Box>
                                </Box>
                            ))}
                        </Box>
                    </Box>
                </Box>
            </Box>

            {/* Per-Faction Commander Dossiers */}
            <Box>
                <Typography variant="subtitle2" className="sh-display" color="primary.light" fontWeight={700} sx={{ mb: 1 }}>
                    {t('chronicle.aar.dossiersTitle')}
                </Typography>
                <Stack spacing={1}>
                    {(strategicSummary?.factionDossiers || []).map((dossier) => {
                        const tierStyle = TIER_COLORS[dossier.tier] || TIER_COLORS.C;
                        return (
                            <Box
                                key={dossier.factionId}
                                sx={{
                                    p: 1.25,
                                    borderRadius: '6px',
                                    bgcolor: 'rgba(15, 23, 42, 0.56)',
                                    border: '1px solid rgba(148, 163, 184, 0.16)',
                                    borderLeft: `3px solid ${dossier.color || '#38bdf8'}`,
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={0.75} sx={{ mb: 0.5 }}>
                                    <Stack direction="row" spacing={0.75} alignItems="center">
                                        <Chip
                                            size="small"
                                            label={dossier.tier}
                                            className="sh-mono"
                                            sx={{
                                                height: 19,
                                                fontWeight: 800,
                                                bgcolor: tierStyle.bg,
                                                border: `1px solid ${tierStyle.border}`,
                                                color: tierStyle.text,
                                            }}
                                        />
                                        <Typography variant="body2" fontWeight={800}>
                                            {dossier.factionName} {dossier.isWinner ? '👑' : ''}
                                        </Typography>
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            label={dossier.modelLabel}
                                            className="sh-mono"
                                            sx={{ height: 18, fontSize: '0.64rem' }}
                                        />
                                    </Stack>
                                    <Chip
                                        size="small"
                                        color="info"
                                        variant="outlined"
                                        label={isEn ? dossier.styleTagEn : dossier.styleTagZh}
                                        sx={{ height: 19, fontSize: '0.66rem', fontWeight: 700 }}
                                    />
                                </Stack>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.55 }}>
                                    {isEn ? dossier.summaryEn : dossier.summaryZh}
                                </Typography>
                            </Box>
                        );
                    })}
                </Stack>
            </Box>
        </Stack>
    );
}
