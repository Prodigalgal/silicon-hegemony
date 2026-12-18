import { Box, Button, Chip, Stack, Typography } from '@mui/material';

export function TerritoryFrontline({ cohesionPct, contested, t, trendLabel, occupation, language, allContested, factions, ownerColor, territory }) {
    return (
        <Box
            data-testid="territory-frontline-status"
            sx={{
                mb: 1.1,
                p: 0.9,
                borderRadius: '8px',
                border: '1px solid',
                borderColor: cohesionPct <= 42 ? 'rgba(245, 158, 11, 0.55)' : 'rgba(239, 68, 68, 0.35)',
                bgcolor: 'rgba(15, 23, 42, 0.72)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: contested ? 0.5 : 0 }}>
                <Typography variant="caption" color={contested ? 'warning.light' : 'info.light'} fontWeight={800} sx={{ letterSpacing: '0.04em' }}>
                    {contested
                        ? t('formations.frontlineTitle', { trend: trendLabel })
                        : t('formations.reconsolidating')}
                </Typography>
                <Typography variant="caption" className="sh-mono" color={cohesionPct <= 42 ? 'warning.light' : 'text.secondary'} fontWeight={700}>
                    {cohesionPct <= 42
                        ? t('formations.cohesionCritical', { pct: cohesionPct })
                        : t('formations.cohesion', { pct: cohesionPct })}
                </Typography>
            </Stack>
            {occupation?.encirclementSummary && (
                <Stack direction="row" spacing={0.5} flexWrap="wrap" sx={{ mb: 0.5, gap: 0.4 }}>
                    {occupation.encirclementSummary.isEncircled && (
                        <Chip size="small" color="error" label={language === 'en' ? '360° Encircled' : '四面合围断路'} sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }} />
                    )}
                    {occupation.encirclementSummary.totalAxes >= 2 && (
                        <Chip size="small" color="warning" variant="outlined" label={language === 'en' ? `${occupation.encirclementSummary.totalAxes}-Axis Siege` : `${occupation.encirclementSummary.totalAxes} 路夹击围攻`} sx={{ height: 18, fontSize: '0.62rem' }} />
                    )}
                    {occupation.encirclementSummary.attackerCount >= 2 && (
                        <Chip
                            size="small"
                            color={occupation.encirclementSummary.isAlliedJoint ? 'success' : 'secondary'}
                            variant="outlined"
                            label={occupation.encirclementSummary.isAlliedJoint
                                ? (language === 'en' ? 'Allied Joint Offensive' : '同盟联军协同进攻')
                                : (language === 'en' ? `${occupation.encirclementSummary.attackerCount}-Way Dogpile` : `${occupation.encirclementSummary.attackerCount} 阵营混战围殴`)}
                            sx={{ height: 18, fontSize: '0.62rem' }}
                        />
                    )}
                    {occupation.encirclementSummary.alliedDefendersCount > 0 && (
                        <Chip size="small" color="info" variant="outlined" label={language === 'en' ? `Allied Garrison (+${occupation.encirclementSummary.alliedDefendersCount})` : `盟军协防 (+${occupation.encirclementSummary.alliedDefendersCount})`} sx={{ height: 18, fontSize: '0.62rem' }} />
                    )}
                </Stack>
            )}
            {allContested.length > 0 && (
                <>
                    {allContested.map((entry) => {
                        const iPct = Math.round(entry.ratio * 100);
                        const dPct = Math.max(0, 100 - iPct);
                        const iFaction = entry.invaderId ? factions?.[entry.invaderId] : null;
                        const iColor = iFaction?.color || '#ef4444';
                        return (
                            <Box key={entry.invaderId} sx={{ mb: 0.5 }}>
                                <Box sx={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', bgcolor: 'rgba(148,163,184,0.2)', mb: 0.35 }}>
                                    <Box sx={{ width: `${iPct}%`, bgcolor: iColor, transition: 'width 0.25s ease' }} />
                                    <Box sx={{ width: `${dPct}%`, bgcolor: ownerColor, transition: 'width 0.25s ease' }} />
                                </Box>
                                <Stack direction="row" justifyContent="space-between" alignItems="center">
                                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.67rem', color: iColor, fontWeight: 700 }}>
                                        {iFaction?.name || entry.invaderId} {iPct}%
                                    </Typography>
                                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.67rem', color: 'text.secondary' }}>
                                        {territory?.owner ? (factions?.[territory.owner]?.name || territory.owner) : t('formations.neutral')} {dPct}%
                                    </Typography>
                                </Stack>
                            </Box>
                        );
                    })}
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35, fontSize: '0.63rem', lineHeight: 1.35 }}>
                        {t('formations.partialHoldHint')}
                    </Typography>
                </>
            )}
            {occupation?.battleBreakdown && (
                <Box
                    data-testid="territory-battle-breakdown"
                    sx={{
                        mt: 0.75,
                        pt: 0.65,
                        borderTop: '1px dashed rgba(148, 163, 184, 0.25)',
                    }}
                >
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.4 }}>
                        <Typography variant="caption" color="info.light" fontWeight={800} sx={{ fontSize: '0.66rem' }}>
                            {language === 'en' ? 'Live Combat Power Breakdown' : '实时战斗明细与战力对比'}
                        </Typography>
                        <Typography variant="caption" className="sh-mono" fontWeight={800} color="warning.light" sx={{ fontSize: '0.66rem' }}>
                            {language === 'en'
                                ? `ATK ${occupation.battleBreakdown.attackerPower} vs DEF ${occupation.battleBreakdown.defenderPower} (${occupation.battleBreakdown.powerRatio}:1)`
                                : `攻 ${occupation.battleBreakdown.attackerPower} : 防 ${occupation.battleBreakdown.defenderPower} (${occupation.battleBreakdown.powerRatio}:1)`}
                        </Typography>
                    </Stack>
                    {Number.isFinite(occupation.battleBreakdown.pushRatePctPerSec) && occupation.battleBreakdown.pushRatePctPerSec !== 0 && (
                        <Typography variant="caption" className="sh-mono" color={occupation.battleBreakdown.pushRatePctPerSec > 0 ? 'error.light' : 'success.light'} sx={{ display: 'block', mb: 0.45, fontSize: '0.62rem' }}>
                            {language === 'en'
                                ? `Front Velocity: ${occupation.battleBreakdown.pushRatePctPerSec > 0 ? '+' : ''}${occupation.battleBreakdown.pushRatePctPerSec}%/s`
                                : `战线流速：${occupation.battleBreakdown.pushRatePctPerSec > 0 ? `攻方推进 +${occupation.battleBreakdown.pushRatePctPerSec}%/秒` : `守军反推 ${occupation.battleBreakdown.pushRatePctPerSec}%/秒`}`}
                        </Typography>
                    )}
                    {Array.isArray(occupation.battleBreakdown.factors) && occupation.battleBreakdown.factors.length > 0 && (
                        <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.35, mb: 0.5 }}>
                            {occupation.battleBreakdown.factors.map((fac, idx) => {
                                const pctDelta = Math.round((fac.mult - 1) * 100);
                                const signText = pctDelta === 0 ? '×1.00' : `${pctDelta > 0 ? '+' : ''}${pctDelta}%`;
                                const chipColor = fac.side === 'atk'
                                    ? (fac.mult >= 1 ? 'error' : 'info')
                                    : (fac.mult >= 1 ? 'success' : 'warning');
                                return (
                                    <Chip
                                        key={`${fac.label}:${idx}`}
                                        size="small"
                                        variant="outlined"
                                        color={chipColor}
                                        label={`${fac.label} ${signText}`}
                                        sx={{ height: 17, fontSize: '0.59rem' }}
                                    />
                                );
                            })}
                        </Stack>
                    )}
                    {Array.isArray(occupation.battleBreakdown.units) && occupation.battleBreakdown.units.length > 0 && (
                        <Stack spacing={0.25}>
                            {occupation.battleBreakdown.units.map((u) => {
                                const uCol = u.factionId ? (factions?.[u.factionId]?.color || '#94a3b8') : '#94a3b8';
                                const strLabel = u.strength >= 1000 ? `${(u.strength / 1000).toFixed(1)}k` : `${u.strength}`;
                                const roleLabel = u.role === 'attacker' ? (language === 'en' ? 'ATK' : '攻') : (language === 'en' ? 'DEF' : '守');
                                return (
                                    <Stack key={u.id} direction="row" justifyContent="space-between" alignItems="center" sx={{ fontSize: '0.62rem' }}>
                                        <Typography variant="caption" noWrap sx={{ fontSize: '0.62rem', color: uCol, fontWeight: 700, maxWidth: '64%' }}>
                                            [{roleLabel}] {u.name} ({strLabel} · {u.hpPct}%)
                                        </Typography>
                                        <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: 'text.primary', fontWeight: 700 }}>
                                            {language === 'en' ? `PWR ${u.powerIndex}` : `战力 ${u.powerIndex}`}
                                        </Typography>
                                    </Stack>
                                );
                            })}
                        </Stack>
                    )}
                </Box>
            )}
        </Box>
    );
}

export function TerritoryCommitAxes({ t, frontPickIds, submittingFront, handleReinforceTargetFront, adjacentCommitAxes, language, setFrontPickIds }) {
    return (
        <Box
            data-testid="commit-corps-to-front-panel"
            sx={{
                mb: 1.1,
                p: 0.9,
                borderRadius: '8px',
                border: '1px solid rgba(56, 189, 248, 0.34)',
                bgcolor: 'rgba(15, 23, 42, 0.68)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
                <Typography variant="caption" color="primary.light" fontWeight={800}>
                    {t('formations.selectCorpsToPush')}
                </Typography>
                {frontPickIds.length > 0 && (
                    <Button size="small" variant="contained" color="warning" disabled={submittingFront} onClick={handleReinforceTargetFront} sx={{ py: 0.15, px: 1, fontSize: '0.68rem', minHeight: 22 }}>
                        {t('formations.pushButton', { count: frontPickIds.length })}
                    </Button>
                )}
            </Stack>
            <Stack spacing={0.7}>
                {adjacentCommitAxes.map((axis) => (
                    <Box key={axis.fromTerritoryId}>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.35, fontSize: '0.66rem' }}>
                            {t('formations.fromTerritory', { name: axis.fromTerritory?.name || axis.fromTerritoryId })}
                        </Typography>
                        <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                            {axis.corps.map((c) => {
                                const picked = frontPickIds.includes(c.id);
                                return (
                                    <Chip
                                        key={c.id}
                                        size="small"
                                        clickable
                                        color={picked ? 'warning' : 'default'}
                                        variant={picked ? 'filled' : 'outlined'}
                                        label={`${picked ? '✓ ' : ''}${language === 'en' ? c.formationEnName : c.formationName} ${(c.strength / 1000).toFixed(1)}k`}
                                        onClick={() => setFrontPickIds((prev) => (prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]))}
                                        sx={{ fontSize: '0.66rem', height: 22 }}
                                    />
                                );
                            })}
                        </Stack>
                    </Box>
                ))}
            </Stack>
        </Box>
    );
}
