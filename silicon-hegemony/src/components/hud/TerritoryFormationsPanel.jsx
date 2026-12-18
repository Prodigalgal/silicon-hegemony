import React from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { formationSelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { summarizeTerritoryFormations } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import { summarizeFacilityIcons } from '@silicon-hegemony/core/game/formations/territoryFacilities.js';
import { getFormationProfile } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { isPixelFormationProfile } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { resolveBestContestedOccupation } from '../../map-strategic/strategicMapFrontSplit.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

export default function TerritoryFormationsPanel({ territory, factions, activeFaction, totalWarSandbox }) {
    const dispatch = useDispatch();
    const { language, t } = useI18n();
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const pixelSandboxEnabled = useSelector((state) => Boolean(state.game?.game?.pixelSandboxEnabled));

    const formations = summarizeTerritoryFormations(totalWarSandbox, territory?.id)
        .filter((formation) => !pixelSandboxEnabled || isPixelFormationProfile(getFormationProfile(formation.branch)));
    const facilities = summarizeFacilityIcons(territory);
    const occupation = totalWarSandbox?.occupation?.byTerritoryId?.[territory?.id] || null;
    const contested = resolveBestContestedOccupation(occupation, territory?.owner ?? null);
    const showFrontline = !pixelSandboxEnabled && Boolean(contested || (occupation && (occupation.cohesion ?? 1) < 0.99));

    if (formations.length === 0 && facilities.length === 0 && !showFrontline) {
        return null;
    }

    const invaderPct = contested ? Math.round(contested.ratio * 100) : 0;
    const defenderPct = Math.max(0, 100 - invaderPct);
    const cohesionPct = Math.round((Number.isFinite(occupation?.cohesion) ? occupation.cohesion : 1) * 100);
    const invaderFaction = contested?.invaderId ? factions?.[contested.invaderId] : null;
    const ownerColor = territory?.owner ? (factions?.[territory.owner]?.color || '#3b82f6') : '#94a3b8';
    const invaderColor = invaderFaction?.color || '#ef4444';

    return (
        <Box sx={{ mt: 1.1 }}>
            {showFrontline && (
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
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                        <Typography variant="caption" color="warning.light" fontWeight={800} sx={{ letterSpacing: '0.04em' }}>
                            {language === 'en' ? 'FRONTLINE & COHESION' : '战线侵蚀与守军韧性'}
                        </Typography>
                        <Typography variant="caption" className="sh-mono" color={cohesionPct <= 42 ? 'warning.light' : 'text.secondary'} fontWeight={700}>
                            {cohesionPct <= 42
                                ? (language === 'en' ? `COHESION ${cohesionPct}% CRITICAL` : `韧性 ${cohesionPct}% · 濒临垮台`)
                                : (language === 'en' ? `COHESION ${cohesionPct}%` : `防线韧性 ${cohesionPct}%`)}
                        </Typography>
                    </Stack>
                    {contested && (
                        <>
                            <Box sx={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', bgcolor: 'rgba(148,163,184,0.2)', mb: 0.45 }}>
                                <Box sx={{ width: `${invaderPct}%`, bgcolor: invaderColor, transition: 'width 0.25s ease' }} />
                                <Box sx={{ width: `${defenderPct}%`, bgcolor: ownerColor, transition: 'width 0.25s ease' }} />
                            </Box>
                            <Stack direction="row" justifyContent="space-between" alignItems="center">
                                <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.67rem', color: invaderColor, fontWeight: 700 }}>
                                    {invaderFaction?.name || contested.invaderId} {invaderPct}%
                                </Typography>
                                <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.67rem', color: 'text.secondary' }}>
                                    {territory?.owner ? (factions?.[territory.owner]?.name || territory.owner) : '中立'} {defenderPct}%
                                </Typography>
                            </Stack>
                        </>
                    )}
                </Box>
            )}
            {facilities.length > 0 && (
                <Box sx={{ mb: 1.1 }}>
                    <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', mb: 0.5, letterSpacing: '0.06em' }}>
                        {language === 'en' ? 'INTEGRATED TERRITORY FACILITIES' : '领地融合战略设施'}
                    </Typography>
                    <Stack direction="row" spacing={0.6} flexWrap="wrap" sx={{ gap: 0.55 }}>
                        {facilities.map((fac) => (
                            <Chip
                                key={fac.key}
                                size="small"
                                variant="outlined"
                                label={`${fac.badge} ${fac.labelZh} Lv.${fac.level}`}
                                sx={{ fontSize: '0.68rem', height: 22, borderColor: 'rgba(56, 189, 248, 0.28)' }}
                            />
                        ))}
                    </Stack>
                </Box>
            )}

            {formations.length > 0 && (
                <Box>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                        <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ letterSpacing: '0.06em' }}>
                            {pixelSandboxEnabled ? t('formations.stationedSpecializedUnits') : t('formations.stationedFormations')} ({formations.length})
                        </Typography>
                        {!pixelSandboxEnabled && activeFaction?.id === territory?.owner && (
                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
                                {language === 'en' ? 'Select → click neighbor to order' : '点选编制后点击邻区部署箭头'}
                            </Typography>
                        )}
                    </Stack>
                    <Stack spacing={0.65}>
                        {formations.map((f) => {
                            const ownerColor = factions?.[f.factionId]?.color || '#64748b';
                            const isOwnedByPlayer = activeFaction?.isHuman && f.factionId === activeFaction?.id;
                            const isSelected = f.id === selectedFormationId;
                            const hpPct = f.maxHp > 0 ? Math.round((f.hp / f.maxHp) * 100) : 100;

                            return (
                                <Box
                                    key={f.id}
                                    data-testid={`formation-card-${f.id}`}
                                    onClick={() => {
                                        if (isOwnedByPlayer) {
                                            dispatch(formationSelected(isSelected ? null : f.id));
                                        }
                                    }}
                                    sx={{
                                        px: 1,
                                        py: 0.7,
                                        borderRadius: '8px',
                                        border: '1px solid',
                                        borderColor: isSelected ? '#f59e0b' : 'rgba(148, 163, 184, 0.2)',
                                        bgcolor: isSelected ? 'rgba(245, 158, 11, 0.14)' : 'rgba(15, 23, 42, 0.56)',
                                        cursor: isOwnedByPlayer ? 'pointer' : 'default',
                                        transition: 'border-color 0.15s ease',
                                    }}
                                >
                                    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                                        <Stack direction="row" alignItems="center" spacing={0.85} sx={{ minWidth: 0 }}>
                                            <Box sx={{ width: 6, height: 18, borderRadius: '2px', bgcolor: ownerColor, flexShrink: 0 }} />
                                            <Box sx={{ minWidth: 0 }}>
                                                <Typography variant="caption" fontWeight={700} noWrap sx={{ display: 'block', lineHeight: 1.2 }}>
                                                    {language === 'en' ? f.formationEnName : f.formationName}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" className="sh-mono" sx={{ fontSize: '0.66rem' }}>
                                                    {pixelSandboxEnabled ? `${hpPct}%` : `${(f.strength / 1000).toFixed(1)}k`} · {f.state}
                                                </Typography>
                                            </Box>
                                        </Stack>
                                        <Chip
                                            size="small"
                                            className="sh-mono"
                                            label={`AP ${Math.floor(f.ap)}/${f.maxAp}`}
                                            color={f.ap >= 1 ? 'success' : 'default'}
                                            variant={isSelected ? 'filled' : 'outlined'}
                                            sx={{ height: 20, fontSize: '0.67rem', fontWeight: 700 }}
                                        />
                                    </Stack>
                                    <LinearProgress
                                        variant="determinate"
                                        value={hpPct}
                                        sx={{ mt: 0.55, height: 3, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                                    />
                                </Box>
                            );
                        })}
                    </Stack>
                </Box>
            )}
        </Box>
    );
}
