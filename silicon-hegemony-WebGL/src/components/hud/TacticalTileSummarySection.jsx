/**
 * @file TacticalTileSummarySection.jsx
 * @description 选中战术微地块详情、动态铁路建设/抢修/一键接轨、三栖补给运输（公路车队/铁路专列/空中运输机 + 运量档位）及前线工事直建卡片。
 */

import React, { useMemo, useState } from 'react';
import { Box, Button, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { useDispatch } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getFormationLiveStrength } from '@silicon-hegemony/core/game/formations/formationManagement.js';
import {
    TACTICAL_DEFENSE_CATALOG,
    TACTICAL_LANDMARK_CATALOG,
} from '@silicon-hegemony/core/game/tactical/tacticalTileOrders.js';
import {
    RAIL_TILE_BUILD_COST,
    RAIL_TILE_BUILD_SUPPLIES,
    RAIL_TILE_REPAIR_COST,
    RAIL_TILE_REPAIR_SUPPLIES,
    isRailEntryBuilt,
    isRailEntryIntact,
    isRailEntryUnderConstruction,
    resolveRailConstructionQuote,
} from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import {
    SUPPLY_TRANSPORT_MODES,
    getTileSupplyDispatchOptions,
} from '@silicon-hegemony/core/game/tactical/tacticalRailLogistics.js';
import {
    getTileBuildingList,
    getTileBuildingSlotUsage,
    isImpassableObstacleTile,
} from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import {
    formatTerrainBonusBadges,
    getTileTerrainProductionProfile,
    resolveBuildingTileSynergy,
} from '@silicon-hegemony/core/game/terrainProductionBonuses.js';
import {
    canFoundProvinceAtTile,
    getProvinceFoundingQuote,
} from '@silicon-hegemony/core/game/tactical/tacticalProvinceFounding.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const TILE_BUILDING_ENTRIES = Object.entries(TACTICAL_DEFENSE_CATALOG).filter(([kind]) => kind !== 'railway');

const CARGO_LOAD_PRESETS = Object.freeze([
    { id: 'light', scale: 0.62, zh: '轻载', en: 'Light' },
    { id: 'standard', scale: 1.0, zh: '标准', en: 'Std' },
    { id: 'heavy', scale: 1.82, zh: '重载', en: 'Heavy' },
]);

export default function TacticalTileSummarySection({
    selectedTileId = null,
    campaignMap = null,
    tacticalTiles = null,
    territories = {},
    factions = {},
    activeFaction = null,
    totalWarSandbox = null,
    pixelSandboxEnabled = false,
}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const isEn = language === 'en';
    const [busyAction, setBusyAction] = useState(null);
    const [cargoPresetId, setCargoPresetId] = useState('standard');

    const tile = selectedTileId && campaignMap?.tilesById?.[selectedTileId]
        ? campaignMap.tilesById[selectedTileId]
        : null;

    const tileGarrison = useMemo(() => {
        if (!tile || !totalWarSandbox?.entities?.byId) return { count: 0, strength: 0 };
        let count = 0;
        let strength = 0;
        const byId = totalWarSandbox.entities.byId;
        for (const eid in byId) {
            if (!Object.hasOwn(byId, eid)) continue;
            const ent = byId[eid];
            if (!ent || ent.state === 'dead' || ent.tileId !== tile.id || !isFormationEntity(ent)) continue;
            count += 1;
            strength += getFormationLiveStrength(ent);
        }
        return { count, strength: Math.round(strength) };
    }, [tile, totalWarSandbox?.entities?.byId]);

    const inboundLogistics = useMemo(() => {
        const counts = { total: 0, rail: 0, road: 0, air: 0 };
        if (!tile || !Array.isArray(tacticalTiles?.railTrains)) return counts;
        tacticalTiles.railTrains.forEach((tr) => {
            if (!tr || (tr.targetTileId !== tile.id && !tr.routeTileIds?.includes(tile.id))) return;
            counts.total += 1;
            const m = tr.transportMode || 'rail';
            if (counts[m] !== undefined) counts[m] += 1;
        });
        return counts;
    }, [tile, tacticalTiles?.railTrains]);

    if (!tile || !tacticalTiles?.ownerByTileId) return null;

    const isMountainObstacle = isImpassableObstacleTile(tile);
    const ownerId = isMountainObstacle ? null : (tacticalTiles.ownerByTileId[tile.id] ?? null);
    const ownerFaction = ownerId ? factions?.[ownerId] : null;
    const isHumanPlayer = Boolean(activeFaction?.isHuman);
    const isOwnedByHuman = Boolean(!isMountainObstacle && isHumanPlayer && ownerId === activeFaction.id);
    const combat = tacticalTiles.combatByTileId?.[tile.id] || null;
    const isEncircled = Boolean(tacticalTiles.encircledTileIds?.includes(tile.id));
    const railEntry = tacticalTiles.railByTileId?.[tile.id] ?? null;
    const isRailBuilding = isRailEntryUnderConstruction(railEntry);
    const hasIntactRail = isRailEntryIntact(railEntry);
    const hasDamagedRail = isRailEntryBuilt(railEntry) && !hasIntactRail && !isRailBuilding;
    const railBuildPct = isRailBuilding ? Math.round((Number(railEntry?.buildProgress) || 0) * 100) : 0;
    const railQuote = resolveRailConstructionQuote(tile, { isRepair: hasDamagedRail });

    const fortLv = Number(tacticalTiles.fortByTileId?.[tile.id]) || 0;
    const depotLv = Number(tacticalTiles.depotByTileId?.[tile.id]) || 0;
    const airDefLv = Number(tacticalTiles.airDefByTileId?.[tile.id]) || 0;
    const tileBuildings = getTileBuildingList(tacticalTiles, tile.id);
    const slotUsage = getTileBuildingSlotUsage(tacticalTiles, tile.id, tile);
    const levelByKind = {
        fortification: fortLv,
        supply_depot: depotLv,
        air_defense_site: airDefLv,
    };
    tileBuildings.forEach((b) => {
        if (b?.kind) levelByKind[b.kind] = Number(b.level) || 1;
    });

    const stateSnapshot = { campaignMap, tacticalTiles, territories, factions, totalWarSandbox };
    const foundCheck = (!isMountainObstacle && !ownerId && isHumanPlayer)
        ? canFoundProvinceAtTile(stateSnapshot, activeFaction.id, tile.id)
        : null;
    const foundQuote = (!isMountainObstacle && !ownerId && isHumanPlayer)
        ? getProvinceFoundingQuote(stateSnapshot, activeFaction.id, tile.id)
        : null;
    const supplyOpts = isOwnedByHuman && !pixelSandboxEnabled
        ? getTileSupplyDispatchOptions(stateSnapshot, activeFaction.id, tile.id)
        : null;

    const activePreset = CARGO_LOAD_PRESETS.find((p) => p.id === cargoPresetId) || CARGO_LOAD_PRESETS[1];
    const terrainLabel = t(`map.terrain.${tile.terrain || 'PLAINS'}`);
    const tileProdProfile = getTileTerrainProductionProfile(tile);
    const tileBonusBadges = formatTerrainBonusBadges(tileProdProfile, language, 4);
    const tileDisplayName = isEn ? (tile.enName || tile.name || tile.id) : (tile.name || tile.id);
    const coordStr = Number.isInteger(tile.q) && Number.isInteger(tile.r) ? `(${tile.q}, ${tile.r})` : '';
    const strengthStr = tileGarrison.strength >= 1000
        ? `${(tileGarrison.strength / 1000).toFixed(1)}k`
        : `${tileGarrison.strength}`;
    const humanMoney = Number(activeFaction?.money) || 0;

    const runAction = async (actionKey, actionPayload, successText, reasonText, { allowUnowned = false } = {}) => {
        if ((!isOwnedByHuman && !(allowUnowned && isHumanPlayer)) || busyAction) return;
        setBusyAction(actionKey);
        tacticalAudio.playOrder();
        try {
            const res = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [actionPayload],
                metadata: { reason: reasonText },
            }));
            const feedback = res?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({
                    message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'),
                    severity: 'warning',
                }));
            } else {
                dispatch(showSnackbar({
                    message: successText,
                    severity: 'success',
                }));
            }
        } finally {
            setBusyAction(null);
        }
    };

    const formatEta = (etaMs) => `${Math.max(1, Math.round((Number(etaMs) || 0) / 1000))}s`;
    const popK = foundQuote ? (foundQuote.populationCost / 10000).toFixed(1) : '3.5';

    return (
        <Box
            data-testid="selected-tactical-tile-section"
            sx={{
                mb: 1.15,
                p: 1,
                borderRadius: '6px',
                border: `1px solid ${ownerFaction?.color ? `${ownerFaction.color}66` : 'rgba(212, 169, 79, 0.42)'}`,
                bgcolor: 'rgba(15, 30, 52, 0.88)',
                boxShadow: 'inset 0 1px 0 rgba(240, 211, 138, 0.12)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.75}>
                <Typography variant="caption" fontWeight={800} sx={{ color: '#f0d38a', letterSpacing: '0.03em' }} noWrap>
                    {isEn ? 'SECTOR HEX' : '选中微地块'} · {tileDisplayName} {coordStr}
                </Typography>
                <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
                    {ownerFaction?.color && (
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: ownerFaction.color, border: '1px solid rgba(255,255,255,0.45)' }} />
                    )}
                    <Typography variant="caption" fontWeight={700} sx={{ color: isMountainObstacle ? '#fca5a5' : '#f1ece1' }}>
                        {isMountainObstacle
                            ? (isEn ? 'Mountain Obstacle' : '山脉天然障碍')
                            : (ownerFaction ? ownerFaction.name : (territories?.[tile.stateId]?.isWilderness ? (isEn ? 'Wilderness' : '未开拓荒野') : t('map.popover.neutral')))}
                    </Typography>
                </Stack>
            </Stack>

            {isMountainObstacle ? (
                <Box data-testid="mountain-obstacle-notice" sx={{ mt: 0.65 }}>
                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                        <Chip size="small" color="error" label={isEn ? 'Impassable · Unbuildable · Unclaimable' : '山脉障碍 · 不可通行/建筑/占领'} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                        <Chip size="small" variant="outlined" color="info" label={isEn ? 'Air Units Can Fly Over' : '空军/空运可飞越'} sx={{ height: 19, fontSize: '0.62rem', fontWeight: 700 }} />
                    </Stack>
                    <Typography variant="caption" sx={{ display: 'block', mt: 0.45, color: '#cbd5e1', fontSize: '0.63rem', lineHeight: 1.4 }}>
                        {isEn
                            ? 'High alpine ridge blocks ground formations, pioneers, trucks, and railways — land routes automatically detour around it.'
                            : '高耸山脉为不可通行障碍，无法建设建筑、铺设铁路、开拓建省或占领，所有陆军、工兵与公路/铁路车队需绕山通行。'}
                    </Typography>
                </Box>
            ) : (
            <>
            <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.6, gap: 0.45 }}>
                <Chip size="small" label={`${terrainLabel} · ${isEn ? tileProdProfile.enTag : tileProdProfile.zhTag}`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                {tileBonusBadges.map((badge) => (
                    <Chip
                        key={`tile-bonus-${badge.key}`}
                        size="small"
                        variant="outlined"
                        color={badge.tone === 'success' ? 'success' : (badge.tone === 'info' ? 'info' : 'warning')}
                        label={badge.label}
                        sx={{ height: 19, fontSize: '0.62rem', fontWeight: 700 }}
                    />
                ))}
                <Chip
                    size="small"
                    variant="outlined"
                    color={slotUsage.used >= slotUsage.max ? 'warning' : 'default'}
                    label={isEn ? `Slots ${slotUsage.used}/${slotUsage.max}` : `建筑槽位 ${slotUsage.used}/${slotUsage.max}`}
                    sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }}
                />
                {hasIntactRail && (
                    <Chip size="small" color="success" variant="outlined" label={isEn ? 'Rail 2.25x (-50% AP)' : '铁路通车 · 2.25x/省50%AP'} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                )}
                {isRailBuilding && (
                    <Chip size="small" color="warning" label={isEn ? `${railEntry?.isRepair ? 'Repairing' : 'Building'} ${railBuildPct}%` : `${railEntry?.isRepair ? '铁轨抢修' : '铁路施工'} ${railBuildPct}%`} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                )}
                {hasDamagedRail && (
                    <Chip size="small" color="error" label={isEn ? 'Rail Damaged' : '铁轨损毁待修'} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />
                )}
                {!hasIntactRail && !hasDamagedRail && !isRailBuilding && (
                    <Chip size="small" variant="outlined" label={isEn ? 'No Railway' : '未铺设铁路'} sx={{ height: 19, fontSize: '0.64rem', opacity: 0.85 }} />
                )}
                {inboundLogistics.total > 0 && (
                    <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        label={isEn
                            ? `In Transit: ${inboundLogistics.total} (R${inboundLogistics.rail}/T${inboundLogistics.road}/A${inboundLogistics.air})`
                            : `补给在途 ${inboundLogistics.total} 路`}
                        sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }}
                    />
                )}
                {tile.isCoast && <Chip size="small" variant="outlined" label={isEn ? 'Coast' : '沿海'} sx={{ height: 19, fontSize: '0.64rem' }} />}
                {isEncircled && <Chip size="small" color="error" label={isEn ? 'Encircled' : '合围断补'} sx={{ height: 19, fontSize: '0.64rem', fontWeight: 700 }} />}
                <Chip
                    size="small"
                    variant="outlined"
                    label={tileGarrison.count > 0
                        ? (isEn ? `${strengthStr} · ${tileGarrison.count} corps` : `本区驻军 ${strengthStr} · ${tileGarrison.count}编`)
                        : (isEn ? 'No Garrison' : '本区无驻军')}
                    sx={{ height: 19, fontSize: '0.64rem' }}
                />
                {tileBuildings.map((b) => {
                    const isMainCity = b.kind === 'main_city';
                    const prof = TACTICAL_LANDMARK_CATALOG[b.kind] || TACTICAL_DEFENSE_CATALOG[b.kind];
                    const lbl = isEn ? (prof?.en || b.kind) : (prof?.zh || b.kind);
                    return (
                        <Chip
                            key={b.kind}
                            size="small"
                            color={isMainCity ? 'warning' : 'primary'}
                            variant={isMainCity ? 'filled' : 'outlined'}
                            data-testid={isMainCity ? 'tile-building-main-city' : undefined}
                            label={isMainCity ? `★ ${lbl} Lv.${b.level || 1}` : `${lbl} Lv.${b.level || 1}`}
                            sx={{ height: 19, fontSize: '0.64rem', fontWeight: isMainCity ? 800 : 600 }}
                        />
                    );
                })}
                {fortLv > 0 && <Chip size="small" color="info" variant="outlined" label={`${isEn ? 'Fort' : '工事'} Lv.${fortLv}`} sx={{ height: 19, fontSize: '0.64rem' }} />}
                {depotLv > 0 && <Chip size="small" color="success" variant="outlined" label={`${isEn ? 'Depot' : '补给站'} Lv.${depotLv}`} sx={{ height: 19, fontSize: '0.64rem' }} />}
                {airDefLv > 0 && <Chip size="small" color="secondary" variant="outlined" label={`${isEn ? 'SAM' : '防空'} Lv.${airDefLv}`} sx={{ height: 19, fontSize: '0.64rem' }} />}
            </Stack>

            {isRailBuilding && (
                <Box sx={{ mt: 0.65 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="caption" sx={{ color: '#f0d38a', fontSize: '0.66rem', fontWeight: 700 }}>
                            {railEntry?.isRepair
                                ? (isEn ? 'Repairing Damaged Track' : '工程队正在抢修损毁铁轨')
                                : (isEn ? 'Constructing Strategic Railway' : '铁路工程正在铺轨施工')}
                        </Typography>
                        <Typography variant="caption" className="sh-mono" sx={{ color: '#f0d38a', fontSize: '0.66rem', fontWeight: 800 }}>
                            {railBuildPct}%
                        </Typography>
                    </Stack>
                    <LinearProgress
                        variant="determinate"
                        value={Math.max(4, Math.min(100, railBuildPct))}
                        color="primary"
                        sx={{ mt: 0.3, height: 4, borderRadius: 2, bgcolor: 'rgba(148,163,184,0.2)' }}
                    />
                </Box>
            )}

            {combat && combat.attackerFactionId && (
                <Box sx={{ mt: 0.7 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="caption" color="warning.light" fontWeight={700} sx={{ fontSize: '0.66rem' }}>
                            {isEn ? 'Active Frontline Battle' : '前线实时激战'}: {factions?.[combat.attackerFactionId]?.name || combat.attackerFactionId}
                        </Typography>
                        <Typography variant="caption" className="sh-mono" color="warning.light" fontWeight={800} sx={{ fontSize: '0.66rem' }}>
                            {Math.round((Number(combat.progress) || 0) * 100)}%
                        </Typography>
                    </Stack>
                    <LinearProgress
                        variant="determinate"
                        value={Math.max(2, Math.min(100, Math.round((Number(combat.progress) || 0) * 100)))}
                        color="warning"
                        sx={{ mt: 0.3, height: 4, borderRadius: 2, bgcolor: 'rgba(148,163,184,0.2)' }}
                    />
                </Box>
            )}

            {!ownerId && isHumanPlayer && foundQuote && (
                <Box sx={{ mt: 0.75 }}>
                    <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ gap: 0.5 }}>
                        <Button
                            size="small"
                            variant="contained"
                            color="primary"
                            disabled={!foundCheck?.ok || !foundQuote.affordable || Boolean(busyAction)}
                            data-testid="tile-direct-found-province"
                            title={!foundCheck?.ok
                                ? (foundCheck?.error || foundCheck?.reason)
                                : (!foundQuote.affordable ? foundQuote.shortfallReason : undefined)}
                            onClick={() => runAction(
                                'found_province',
                                { type: ACTION_TYPES.FOUND_PROVINCE, target_tile_id: tile.id },
                                isEn ? `Dispatched Pioneer Corps to found province at ${tileDisplayName}` : `已派出工兵开拓队前往 ${tileDisplayName} 建省并自动纳管周边微地块`,
                                `派工兵在 ${tileDisplayName} 建省`,
                                { allowUnowned: true },
                            )}
                            sx={{ py: 0.2, px: 0.9, fontSize: '0.66rem', minHeight: 24 }}
                        >
                            {isEn
                                ? `Found Province $${foundQuote.moneyCost}`
                                : `派工兵建省 $${foundQuote.moneyCost}`}
                        </Button>
                        <Typography variant="caption" className="sh-mono" sx={{ color: foundQuote.affordable ? '#cbd5e1' : '#fca5a5', fontSize: '0.61rem' }}>
                            {isEn
                                ? `${foundQuote.materialsCost}mat · ${foundQuote.foodCost}food · ${foundQuote.fuelCost}fuel · ${Math.round(foundQuote.populationCost / 1000)}k pop`
                                : `${foundQuote.materialsCost}材 · ${foundQuote.foodCost}粮 · ${foundQuote.fuelCost}油 · ${popK}万移民`}
                        </Typography>
                    </Stack>
                    {((foundCheck && !foundCheck.ok) || !foundQuote.affordable) && (
                        <Typography variant="caption" sx={{ display: 'block', mt: 0.3, color: '#fca5a5', fontSize: '0.61rem' }}>
                            {(!foundCheck?.ok ? (foundCheck?.error || foundCheck?.reason) : foundQuote.shortfallReason)}
                        </Typography>
                    )}
                </Box>
            )}

            {isOwnedByHuman && supplyOpts && (
                <Box
                    data-testid="tile-supply-dispatch-panel"
                    sx={{
                        mt: 0.75,
                        p: 0.65,
                        borderRadius: '5px',
                        bgcolor: 'rgba(10, 21, 38, 0.72)',
                        border: '1px solid rgba(148, 163, 184, 0.22)',
                    }}
                >
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.45 }}>
                        <Typography variant="caption" sx={{ color: '#cbd5e1', fontSize: '0.62rem', fontWeight: 800 }}>
                            {isEn ? 'LOGISTICS DISPATCH (SIZE SCALES 3D)' : '物资运输调度（运量动态调整车/机规格）'}
                        </Typography>
                        <Stack direction="row" spacing={0.35}>
                            {CARGO_LOAD_PRESETS.map((preset) => {
                                const selected = preset.id === activePreset.id;
                                return (
                                    <Button
                                        key={preset.id}
                                        size="small"
                                        variant={selected ? 'contained' : 'outlined'}
                                        color={selected ? 'primary' : 'inherit'}
                                        data-testid={`supply-load-tier-${preset.id}`}
                                        onClick={() => {
                                            tacticalAudio.playClick();
                                            setCargoPresetId(preset.id);
                                        }}
                                        sx={{
                                            minWidth: 0,
                                            py: 0,
                                            px: 0.55,
                                            minHeight: 18,
                                            fontSize: '0.58rem',
                                            lineHeight: 1.2,
                                            borderColor: selected ? undefined : 'rgba(148,163,184,0.3)',
                                            color: selected ? undefined : '#94a3b8',
                                        }}
                                    >
                                        {isEn ? preset.en : preset.zh}
                                    </Button>
                                );
                            })}
                        </Stack>
                    </Stack>

                    <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                        {supplyOpts.rail.ok && (
                            <Button
                                size="small"
                                variant="contained"
                                color="success"
                                disabled={Boolean(busyAction)}
                                data-testid="tile-dispatch-supply-train"
                                title={isEn
                                    ? `Fast railway train (${formatEta(supplyOpts.rail.etaMs)}, dynamic train length)`
                                    : `铁路高速专列（约 ${formatEta(supplyOpts.rail.etaMs)}，车厢长度随运量动态增减）`}
                                onClick={() => runAction(
                                    'dispatch_train',
                                    {
                                        type: ACTION_TYPES.DISPATCH_RAIL_SUPPLY,
                                        target_tile_id: tile.id,
                                        transport_mode: SUPPLY_TRANSPORT_MODES.RAIL,
                                        cargo_scale: activePreset.scale,
                                    },
                                    isEn ? `Rail train dispatched to ${tileDisplayName}` : `已发铁路专列（${activePreset.zh}）驶往 ${tileDisplayName}`,
                                    `铁路专列发往 ${tileDisplayName}`,
                                )}
                                sx={{ py: 0.15, px: 0.75, fontSize: '0.62rem', minHeight: 22 }}
                            >
                                {isEn
                                    ? `Rail Train ${formatEta(supplyOpts.rail.etaMs)}`
                                    : `铁路发车 ${formatEta(supplyOpts.rail.etaMs)}`}
                            </Button>
                        )}

                        <Button
                            size="small"
                            variant={supplyOpts.rail.ok ? 'outlined' : 'contained'}
                            color="warning"
                            disabled={!supplyOpts.road.ok || Boolean(busyAction)}
                            data-testid={supplyOpts.rail.ok ? 'tile-dispatch-supply-road' : 'tile-dispatch-supply-train'}
                            title={supplyOpts.road.ok
                                ? (isEn
                                    ? `Direct truck convoy without railway (${formatEta(supplyOpts.road.etaMs)}, slower than rail)`
                                    : `无需铁路直接公路发车（约 ${formatEta(supplyOpts.road.etaMs)}，速度较慢，卡车体型随运量变化）`)
                                : supplyOpts.road.reason}
                            onClick={() => runAction(
                                'dispatch_road',
                                {
                                    type: ACTION_TYPES.DISPATCH_RAIL_SUPPLY,
                                    target_tile_id: tile.id,
                                    transport_mode: SUPPLY_TRANSPORT_MODES.ROAD,
                                    cargo_scale: activePreset.scale,
                                },
                                isEn ? `Road truck convoy dispatched to ${tileDisplayName}` : `已发公路补给车队（${activePreset.zh}）驶往 ${tileDisplayName}`,
                                `公路车队发往 ${tileDisplayName}`,
                            )}
                            sx={{ py: 0.15, px: 0.75, fontSize: '0.62rem', minHeight: 22 }}
                        >
                            {supplyOpts.road.ok
                                ? (isEn
                                    ? `Truck Convoy (Slow ${formatEta(supplyOpts.road.etaMs)})`
                                    : `公路发车(慢 ${formatEta(supplyOpts.road.etaMs)})`)
                                : (isEn ? 'No Land Route' : '无陆路通道')}
                        </Button>

                        <Button
                            size="small"
                            variant={supplyOpts.air.ok ? 'contained' : 'outlined'}
                            color="info"
                            disabled={!supplyOpts.air.ok || Boolean(busyAction)}
                            data-testid="tile-dispatch-supply-air"
                            title={supplyOpts.air.ok
                                ? (isEn
                                    ? `Fastest strategic airlift between airbases (${formatEta(supplyOpts.air.etaMs)}, aircraft scales with load)`
                                    : `高速空运补给（约 ${formatEta(supplyOpts.air.etaMs)}，飞机尺寸随运量动态调整）`)
                                : (supplyOpts.air.reason || (isEn ? 'Requires airbases at both origin and destination' : '空运需要出发地与目的地均建有空军基地（机场）'))}
                            onClick={() => runAction(
                                'dispatch_air',
                                {
                                    type: ACTION_TYPES.DISPATCH_RAIL_SUPPLY,
                                    target_tile_id: tile.id,
                                    transport_mode: SUPPLY_TRANSPORT_MODES.AIR,
                                    cargo_scale: activePreset.scale,
                                },
                                isEn ? `Airlift cargo plane launched to ${tileDisplayName}` : `已起飞空运运输机（${activePreset.zh}）直飞 ${tileDisplayName}`,
                                `空运补给发往 ${tileDisplayName}`,
                            )}
                            sx={{ py: 0.15, px: 0.75, fontSize: '0.62rem', minHeight: 22 }}
                        >
                            {supplyOpts.air.ok
                                ? (isEn
                                    ? `Airlift (Fast ${formatEta(supplyOpts.air.etaMs)})`
                                    : `空运(极速 ${formatEta(supplyOpts.air.etaMs)})`)
                                : (isEn ? 'Airlift (Need 2 Airbases)' : '空运(需双机场)')}
                        </Button>
                    </Stack>
                </Box>
            )}

            {isOwnedByHuman && (
                <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.7, gap: 0.45 }}>
                    {!hasIntactRail && !isRailBuilding && (
                        <>
                            <Button
                                size="small"
                                variant="contained"
                                color={hasDamagedRail ? 'warning' : 'primary'}
                                disabled={humanMoney < railQuote.moneyCost || Boolean(busyAction)}
                                data-testid="tile-direct-build-railway"
                                onClick={() => runAction(
                                    'railway',
                                    { type: ACTION_TYPES.BUILD_RAILWAY, tile_id: tile.id },
                                    hasDamagedRail
                                        ? (isEn ? `Started rail repair at ${tileDisplayName}` : `已启动 ${tileDisplayName} 损毁铁轨抢修`)
                                        : (isEn ? `Started railway construction at ${tileDisplayName}` : `已动工在 ${tileDisplayName} 铺设铁路`),
                                    `${tileDisplayName} 铺设/抢修铁路`,
                                )}
                                sx={{ py: 0.15, px: 0.85, fontSize: '0.64rem', minHeight: 22 }}
                            >
                                {hasDamagedRail
                                    ? (isEn ? `Repair Rail $${railQuote.moneyCost}+${RAIL_TILE_REPAIR_SUPPLIES}m` : `抢修铁轨 $${railQuote.moneyCost}+${railQuote.supplyCost}物`)
                                    : (isEn ? `Lay Rail $${railQuote.moneyCost}+${RAIL_TILE_BUILD_SUPPLIES}m` : `铺设铁路 $${railQuote.moneyCost}+${railQuote.supplyCost}物`)}
                            </Button>
                            {!hasDamagedRail && (
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="primary"
                                    disabled={humanMoney < RAIL_TILE_BUILD_COST || Boolean(busyAction)}
                                    data-testid="tile-direct-connect-rail"
                                    onClick={() => runAction(
                                        'railway_corridor',
                                        { type: ACTION_TYPES.BUILD_RAILWAY, tile_id: tile.id, auto_connect_corridor: true },
                                        isEn ? `Started rail corridor to ${tileDisplayName}` : `已启动延伸铁路走廊接通 ${tileDisplayName}`,
                                        `一键接轨 ${tileDisplayName}`,
                                    )}
                                    sx={{ py: 0.15, px: 0.75, fontSize: '0.64rem', minHeight: 22 }}
                                >
                                    {isEn ? 'Auto-Link Rail' : '一键接轨主网'}
                                </Button>
                            )}
                        </>
                    )}

                    {TILE_BUILDING_ENTRIES.map(([kind, profile]) => {
                        if (profile.requireCoast && !tile.isCoast) return null;
                        const curLv = levelByKind[kind] || 0;
                        const maxLv = profile.maxLevel || 3;
                        const isMaxed = curLv >= maxLv;
                        const needsNewSlot = Boolean(profile.usesSlot && curLv === 0);
                        const slotFull = needsNewSlot && slotUsage.used >= slotUsage.max;
                        const affordable = humanMoney >= profile.costMoney;
                        const label = isEn ? profile.en : profile.zh;
                        const synergy = resolveBuildingTileSynergy(tile, kind);
                        const synText = synergy ? (isEn ? synergy.en : synergy.zh) : '';
                        return (
                            <Button
                                key={kind}
                                size="small"
                                variant="outlined"
                                color={isMaxed || slotFull ? 'inherit' : (synergy ? 'warning' : 'info')}
                                disabled={isMaxed || slotFull || !affordable || Boolean(busyAction)}
                                data-testid={`tile-direct-build-${kind}`}
                                onClick={() => runAction(
                                    kind,
                                    { type: ACTION_TYPES.BUILD_TILE_DEFENSE, kind, tile_id: tile.id },
                                    isEn ? `Built ${label} on ${tileDisplayName}` : `已在 ${tileDisplayName} 落成${label}`,
                                    `${tileDisplayName} ${label}`,
                                )}
                                sx={{
                                    py: 0.15,
                                    px: 0.7,
                                    fontSize: '0.63rem',
                                    minHeight: 22,
                                    borderColor: synergy && !isMaxed && !slotFull ? 'rgba(212, 169, 79, 0.72)' : undefined,
                                }}
                                title={slotFull
                                    ? (isEn ? `Tile building slots full (${slotUsage.used}/${slotUsage.max})` : `该微地块槽位已满 (${slotUsage.used}/${slotUsage.max})，请选择同省其他微地块`)
                                    : (!affordable && !isMaxed
                                        ? (isEn ? `Need $${profile.costMoney} (short $${Math.ceil(profile.costMoney - humanMoney)})` : `需要 $${profile.costMoney}（尚差 $${Math.ceil(profile.costMoney - humanMoney)}）`)
                                        : (synText ? `${isEn ? 'Terrain Synergy: ' : '地形协同加成：'}${synText}` : undefined))}
                            >
                                {isMaxed
                                    ? `${label} MAX`
                                    : (curLv > 0
                                        ? `升级${label} $${profile.costMoney}`
                                        : `${synergy ? '★' : ''}${label} $${profile.costMoney}`)}
                            </Button>
                        );
                    })}
                </Stack>
            )}
            </>
            )}
        </Box>
    );
}
