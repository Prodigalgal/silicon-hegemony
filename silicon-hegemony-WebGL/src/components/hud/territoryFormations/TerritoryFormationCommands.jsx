import { Box, Button, Checkbox, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { preferredAirMissionSet, preferredNavalMissionSet } from '@silicon-hegemony/core/store/uiSlice.js';
import { isStrategicLauncherReady } from '@silicon-hegemony/core/game/strategicCoverage.js';
import { computeFormationCombatPower } from '@silicon-hegemony/core/game/combat/frontlineSectors.js';
import { formatMissionTypeLabel } from '@silicon-hegemony/core/game/formatters/combatTextFormatter.js';
import { formationSelected, formationSelectionToggled } from '@silicon-hegemony/core/store/gameSlice.js';

export function TerritoryFormationOrders({ selectedCanStrike, physicalUnits, isEn, t, selectedOwnedInTerritory, selectedAreAir, availableAirModes, effectiveAirMission, language, dispatch, selectedAreNaval, availableNavalModes, effectiveNavalMission, quickTargetOptions, strikeLauncher, submittingFront, handleCommitFromHereToAxis }) {
    return (
        <Box sx={{ mb: 0.75, p: 0.7, borderRadius: '7px', bgcolor: 'rgba(245, 158, 11, 0.10)', border: '1px solid rgba(245, 158, 11, 0.34)' }}>
            <Typography variant="caption" color="warning.light" fontWeight={700} sx={{ display: 'block', mb: 0.4, fontSize: '0.67rem' }}>
                {selectedCanStrike ? (isEn ? 'Strategic strike' : '战略打击') : t(physicalUnits ? 'formations.assignSelectedUnits' : 'formations.assignSelectedCorps', { count: selectedOwnedInTerritory.length })}
            </Typography>
            {selectedAreAir && (
                <Stack direction="row" spacing={0.4} sx={{ mb: 0.5 }} flexWrap="wrap">
                    {availableAirModes.map((m) => (
                        <Chip
                            key={m.id}
                            size="small"
                            clickable
                            color={effectiveAirMission === m.id ? 'info' : 'default'}
                            variant={effectiveAirMission === m.id ? 'filled' : 'outlined'}
                            aria-pressed={effectiveAirMission === m.id}
                            label={language === 'en' ? m.en : m.zh}
                            onClick={() => dispatch(preferredAirMissionSet(m.id))}
                            sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                        />
                    ))}
                </Stack>
            )}
            {selectedAreNaval && (
                <Stack direction="row" spacing={0.4} sx={{ mb: 0.5 }} flexWrap="wrap">
                    {availableNavalModes.map((m) => (
                        <Chip
                            key={m.id}
                            size="small"
                            clickable
                            color={effectiveNavalMission === m.id ? 'info' : 'default'}
                            variant={effectiveNavalMission === m.id ? 'filled' : 'outlined'}
                            aria-pressed={effectiveNavalMission === m.id}
                            label={language === 'en' ? m.en : m.zh}
                            onClick={() => dispatch(preferredNavalMissionSet(m.id))}
                            sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                        />
                    ))}
                </Stack>
            )}
            {quickTargetOptions.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                    {selectedCanStrike && !isStrategicLauncherReady(strikeLauncher ?? {})
                        ? (isEn ? 'No missiles available.' : '当前没有可发射的导弹。')
                        : (isEn ? 'No eligible targets for this order.' : '这项指令当前没有可用目标。')}
                </Typography>
            )}
            <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                {quickTargetOptions.map((opt) => {
                    const prefixLabel = opt.orderMode === 'AIR_SORTIE'
                        ? t('formations.airSortieArrow')
                        : (opt.orderMode === 'NAVAL_OPERATION'
                            ? t('formations.navalOpArrow')
                            : (opt.orderMode === 'AMPHIBIOUS_ASSAULT'
                                ? t('formations.amphibiousArrow')
                                : opt.orderMode === 'STRATEGIC_STRIKE'
                                    ? (isEn ? 'Strike → ' : '打击 → ')
                                    : (opt.isFriendly ? t('formations.moveArrow') : t('formations.assaultArrow'))));
                    const btnColor = opt.orderMode === 'AMPHIBIOUS_ASSAULT'
                        ? 'warning'
                        : (opt.isFriendly ? 'info' : 'error');
                    return (
                        <Button
                            key={`${opt.orderMode}:${opt.targetId}`}
                            size="small"
                            disabled={submittingFront}
                            variant="outlined"
                            color={btnColor}
                            onClick={() => handleCommitFromHereToAxis(opt.targetId, opt.orderMode)}
                            sx={{ py: 0.1, px: 0.75, fontSize: '0.66rem', minHeight: 22 }}
                        >
                            {prefixLabel}
                            {opt.targetName}
                        </Button>
                    );
                })}
            </Stack>
        </Box>
    );
}

export function TerritoryFormationList({ formations, factions, totalWarSandbox, territory, activeFaction, selectedIds, missionsById, campaignMap, language, territories, t, dispatch, submittingFront, handleCancelMission, handleSetStance, handleSplitFormation }) {
    return (
        <Stack spacing={0.65}>
            {formations.map((f) => {
                const formColor = factions?.[f.factionId]?.color || '#64748b';
                const rawEntity = totalWarSandbox?.entities?.byId?.[f.id] || null;
                const combatPower = rawEntity ? computeFormationCombatPower(rawEntity, { territory }) : null;
                const isOwnedByPlayer = activeFaction?.isHuman && f.factionId === activeFaction?.id;
                const isSelected = selectedIds.includes(f.id);
                const hpPct = Number.isFinite(f.hpPct) ? f.hpPct : (f.maxHp > 0 ? Math.round((f.hp / f.maxHp) * 100) : 100);
                const activeMission = f.missionId ? missionsById[f.missionId] : null;
                const targetTile = activeMission?.metadata?.targetTileId
                    ? campaignMap?.tilesById?.[activeMission.metadata.targetTileId]
                    : null;
                const missionTargetName = targetTile
                    ? (language === 'en' ? (targetTile.enName || targetTile.name || targetTile.id) : (targetTile.name || targetTile.id))
                    : (activeMission?.targetTerritoryId
                        ? (territories?.[activeMission.targetTerritoryId]?.name || activeMission.targetTerritoryId)
                        : '');
                const homeTile = rawEntity?.tileId ? campaignMap?.tilesById?.[rawEntity.tileId] : null;
                const homeTileTag = homeTile
                    ? `${language === 'en' ? (homeTile.enName || homeTile.name || homeTile.id) : (homeTile.name || homeTile.id)}${Number.isInteger(homeTile.q) && Number.isInteger(homeTile.r) ? ` (${homeTile.q},${homeTile.r})` : ''}`
                    : '';
                const strengthStr = f.strength >= 1000 ? `${(f.strength / 1000).toFixed(1)}k` : `${f.strength}`;
                const maxStrengthStr = (f.maxStrength || f.strength) >= 1000 ? `${((f.maxStrength || f.strength) / 1000).toFixed(1)}k` : `${f.maxStrength || f.strength}`;
                const missionActionText = activeMission?.type
                    ? formatMissionTypeLabel(activeMission.type, language)
                    : t('formations.statusActive');
                const statusLabel = activeMission
                    ? `${missionActionText}${missionTargetName ? ` → ${missionTargetName}` : ''}`
                    : (f.isShattered ? t('formations.statusBattered') : t('formations.statusStandby'));

                const apInt = Math.floor(f.ap);
                let readinessChipLabel;
                let readinessChipColor = 'default';
                if (activeMission) {
                    readinessChipLabel = t('formations.chipActive', { ap: apInt, max: f.maxAp });
                    readinessChipColor = 'warning';
                } else if (f.isShattered) {
                    readinessChipLabel = t('formations.chipBattered', { hp: hpPct, ap: apInt, max: f.maxAp });
                    readinessChipColor = 'error';
                } else if (f.canAssault) {
                    readinessChipLabel = t('formations.chipAssaultOk', { ap: apInt, max: f.maxAp });
                    readinessChipColor = 'success';
                } else if (f.canMove) {
                    readinessChipLabel = t('formations.chipMoveOnly', { ap: apInt, max: f.maxAp });
                    readinessChipColor = 'info';
                } else {
                    readinessChipLabel = t('formations.chipRest', { ap: apInt, max: f.maxAp });
                    readinessChipColor = 'default';
                }

                return (
                    <Box
                        key={f.id}
                        data-testid={`formation-card-${f.id}`}
                        onClick={(e) => {
                            if (!isOwnedByPlayer) return;
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                                dispatch(formationSelectionToggled(f.id));
                            } else {
                                dispatch(formationSelected(isSelected && selectedIds.length === 1 ? null : f.id));
                            }
                        }}
                        sx={{
                            px: 1,
                            py: 0.7,
                            borderRadius: '8px',
                            border: '1px solid',
                            borderColor: isSelected
                                ? '#f59e0b'
                                : (f.isShattered ? 'rgba(239, 68, 68, 0.45)' : 'rgba(148, 163, 184, 0.2)'),
                            bgcolor: isSelected
                                ? 'rgba(245, 158, 11, 0.14)'
                                : (f.isShattered ? 'rgba(127, 29, 29, 0.22)' : 'rgba(15, 23, 42, 0.56)'),
                            cursor: isOwnedByPlayer ? 'pointer' : 'default',
                            transition: 'border-color 0.15s ease',
                        }}
                    >
                        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                            <Stack direction="row" alignItems="center" spacing={0.6} sx={{ minWidth: 0 }}>
                                {isOwnedByPlayer && !f.missionId && (
                                    <Checkbox
                                        size="small"
                                        checked={isSelected}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            dispatch(formationSelectionToggled(f.id));
                                        }}
                                        sx={{ p: 0.2 }}
                                    />
                                )}
                                <Box sx={{ width: 6, height: 18, borderRadius: '2px', bgcolor: f.isShattered ? '#ef4444' : formColor, flexShrink: 0 }} />
                                <Box sx={{ minWidth: 0 }}>
                                    <Typography variant="caption" fontWeight={700} noWrap sx={{ display: 'block', lineHeight: 1.2 }}>
                                        {language === 'en' ? f.formationEnName : f.formationName}
                                        {homeTileTag ? ` · ${homeTileTag}` : ''}
                                    </Typography>
                                    <Typography
                                        variant="caption"
                                        color={f.isShattered ? 'error.light' : (activeMission ? 'warning.light' : 'text.secondary')}
                                        className="sh-mono"
                                        sx={{ fontSize: '0.65rem' }}
                                    >
                                    {`${strengthStr}/${maxStrengthStr} (${hpPct}%)`} · {statusLabel}
                                    </Typography>
                                    {combatPower && (
                                        <Typography
                                            variant="caption"
                                            className="sh-mono"
                                            color={combatPower.supplyMult < 0.95 ? 'warning.light' : 'info.light'}
                                            sx={{ display: 'block', fontSize: '0.61rem', lineHeight: 1.25 }}
                                        >
                                            {language === 'en'
                                                ? `PWR ATK ${combatPower.attackIndex} / DEF ${combatPower.defenseIndex}${combatPower.supplyMult < 0.95 ? ` · Supply ×${combatPower.supplyMult.toFixed(2)}` : ''}`
                                                : `战力指数 攻${combatPower.attackIndex} / 防${combatPower.defenseIndex}${combatPower.supplyMult < 0.95 ? ` · 补给×${combatPower.supplyMult.toFixed(2)}` : ''}`}
                                        </Typography>
                                    )}
                                </Box>
                            </Stack>
                            <Chip
                                size="small"
                                className="sh-mono"
                                label={readinessChipLabel}
                                color={readinessChipColor}
                                variant={isSelected || f.isShattered ? 'filled' : 'outlined'}
                                sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700 }}
                            />
                        </Stack>
                        <LinearProgress
                            variant="determinate"
                            value={hpPct}
                            color={f.isShattered ? 'error' : (hpPct < 50 ? 'warning' : 'primary')}
                            sx={{ mt: 0.55, height: 3, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.16)' }}
                        />
                        {isOwnedByPlayer && activeMission && (
                            <Stack
                                direction="row"
                                alignItems="center"
                                justifyContent="space-between"
                                spacing={0.5}
                                sx={{ mt: 0.5 }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <Typography variant="caption" className="sh-mono" color="warning.light" sx={{ fontSize: '0.62rem' }}>
                                    {Math.round((activeMission.progress || 0) * 100)}%
                                </Typography>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="warning"
                                    disabled={submittingFront}
                                    data-testid={`cancel-mission-btn-${activeMission.id}`}
                                    onClick={() => handleCancelMission(activeMission.id)}
                                    sx={{ minWidth: 0, px: 0.75, py: 0, height: 18, fontSize: '0.60rem', lineHeight: 1 }}
                                >
                                    {language === 'en' ? 'Recall' : '撤回任务'}
                                </Button>
                            </Stack>
                        )}
                        {isOwnedByPlayer && !f.missionId && (
                            <Stack
                                direction="row"
                                alignItems="center"
                                justifyContent="space-between"
                                spacing={0.5}
                                sx={{ mt: 0.55 }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <Stack direction="row" spacing={0.35}>
                                    {[
                                        { key: 'defend', color: 'info' },
                                        { key: 'counterattack', color: 'warning' },
                                        { key: 'attack', color: 'error' },
                                    ].map(({ key, color }) => {
                                        const active = (f.stance || 'defend') === key;
                                        return (
                                            <Button
                                                key={key}
                                                size="small"
                                                disabled={submittingFront}
                                                variant={active ? 'contained' : 'outlined'}
                                                color={color}
                                                onClick={() => handleSetStance(f.id, key)}
                                                sx={{
                                                    minWidth: 0,
                                                    px: 0.65,
                                                    py: 0,
                                                    height: 18,
                                                    fontSize: '0.60rem',
                                                    fontWeight: active ? 700 : 500,
                                                    lineHeight: 1,
                                                }}
                                            >
                                                {t(`formations.stance.${key}`)}
                                            </Button>
                                        );
                                    })}
                                </Stack>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    disabled={submittingFront || (f.strength || 0) < 2000}
                                    onClick={() => handleSplitFormation(f.id)}
                                    sx={{
                                        minWidth: 0,
                                        px: 0.65,
                                        py: 0,
                                        height: 18,
                                        fontSize: '0.60rem',
                                        lineHeight: 1,
                                    }}
                                >
                                    {t('formations.split')}
                                </Button>
                            </Stack>
                        )}
                    </Box>
                );
            })}
        </Stack>
    );
}
