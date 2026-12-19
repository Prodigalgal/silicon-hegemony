import React from 'react';
import { Box, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { buildMapViewMetric } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { summarizeTerritoryFormations } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getFormationLiveStrength } from '@silicon-hegemony/core/game/formations/formationManagement.js';
import { isTerritoryPartitioned } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { CONTINUOUS_BIOME, getBaseMapRaster, planeToGrid } from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { readSettledPopulation } from '@silicon-hegemony/core/game/sandboxRations.js';
import { getConstructionCargoTotal } from '@silicon-hegemony/core/game/sovereignty/siteConstructionProfiles.js';
import {
    SITE_KIND_INFO,
    SITE_KIND_LABELS,
    SITE_MAX_HP_MAP,
    WORLD_SITE_KINDS,
    getSiteTerritoryRadiusCells,
    hasPhysicalWorldSiteBuilding,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { formatEraSiteDisplayName, getEraDefinition, getEraSiteLabel, getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { isRailEntryBuilt, isRailEntryIntact, isRailEntryUnderConstruction } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import {
    getTileBuildingList,
    getTileBuildingSlotUsage,
    isImpassableObstacleTile,
} from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import {
    TACTICAL_DEFENSE_CATALOG,
    TACTICAL_LANDMARK_CATALOG,
} from '@silicon-hegemony/core/game/tactical/tacticalTileOrders.js';
import {
    formatTerrainBonusBadges,
    getTileTerrainProductionProfile,
} from '@silicon-hegemony/core/game/terrainProductionBonuses.js';

const BuildingHoverCard = React.memo(function BuildingHoverCard({ site, factions, isEn, population }) {
    const { t } = useI18n();
    const level = Math.max(1, Number(site.level) || 1);
    const kindMeta = SITE_KIND_LABELS[site.kind] || { zh: site.kind, en: site.kind };
    const infoMeta = SITE_KIND_INFO[site.kind] || null;
    const isRuined = site.status === 'ruined';
    const isConstructing = site.status === 'constructing';
    const isFarmland = site.kind === WORLD_SITE_KINDS.FARMLAND;
    const maxHp = Math.max(100, Number(site.maxHp) || SITE_MAX_HP_MAP[site.kind] || 260);
    const curHp = isRuined ? 0 : Math.max(0, Math.min(maxHp, Number.isFinite(site.hp) ? site.hp : maxHp));
    const hpPct = Math.round((curHp / maxHp) * 100);
    const isDamaged = !isRuined && !isConstructing && !isFarmland && curHp < maxHp - 2;
    const buildPct = Math.round(Math.max(0, Math.min(1, Number(site.buildProgress) || 0)) * 100);
    const requiredBatches = Math.max(1, Number(site.materialsRequired) || 3);
    const deliveredBatches = Number((Number(site.materialsDelivered) || 0).toFixed(1));
    const cargo = Object.entries(getConstructionCargoTotal(site.constructionRecipe, requiredBatches));

    const ownerFaction = site.ownerFactionId ? factions?.[site.ownerFactionId] : null;
    const ownerEraIdx = ownerFaction ? getFactionEraIndex(ownerFaction, 3) : 3;
    const ownerEraDef = ownerFaction ? getEraDefinition(ownerEraIdx) : null;
    const eraKindLabel = getEraSiteLabel(site.kind, ownerEraIdx, isEn ? 'en' : 'zh', kindMeta);
    const formerFaction = site.formerOwnerFactionId ? factions?.[site.formerOwnerFactionId] : null;
    const capturingFaction = site.capturingFactionId ? factions?.[site.capturingFactionId] : null;
    const accentColor = isRuined
        ? '#f59e0b'
        : (ownerFaction?.color || '#38bdf8');

    const baseTerritoryRad = getSiteTerritoryRadiusCells(site.kind);
    const effTerritoryRad = baseTerritoryRad > 0
        ? Number((baseTerritoryRad * (1 + Math.min(3, level - 1) * 0.12)).toFixed(1))
        : 0;

    let statusLabel = isEn ? 'Operational' : '正常运行';
    let statusColor = 'success';
    if (isRuined) {
        statusLabel = isEn ? 'Ruined · Repair to Capture' : '无主废墟 · 修复可占领';
        statusColor = 'warning';
    } else if (isConstructing) {
        statusLabel = isEn ? `Building ${buildPct}%` : `施工中 ${buildPct}%`;
        statusColor = 'warning';
    } else if (isDamaged) {
        statusLabel = isEn ? `Damaged ${hpPct}%` : `受损待修 ${hpPct}%`;
        statusColor = 'error';
    } else if (isFarmland) {
        statusLabel = isEn ? 'Civilian Reclaimed' : '群众自然开垦';
        statusColor = 'success';
    }

    // 建筑名称跟随自身时代等级：势力晋升不会让旧建筑自动换新名字，翻新后才演进。
    const siteEraIdx = Number.isFinite(site.eraTier) ? site.eraTier : ownerEraIdx;
    const displayName = formatEraSiteDisplayName(site, siteEraIdx, isEn ? 'en' : 'zh', kindMeta)
        || (isEn ? (site.enName || kindMeta.en || site.name || site.id) : (site.name || kindMeta.zh || site.id));
    const categoryTag = infoMeta ? (isEn ? infoMeta.categoryEn : infoMeta.categoryZh) : '';
    const descText = infoMeta ? (isEn ? infoMeta.descEn : infoMeta.descZh) : '';

    return (
        <Box
            data-testid="building-hover-card"
            data-site-id={site.id}
            data-site-kind={site.kind}
            sx={{
                p: 1.15,
                width: 288,
                maxWidth: 'calc(100vw - 32px)',
                bgcolor: 'rgba(10, 20, 36, 0.97)',
                border: '1px solid rgba(212, 169, 79, 0.52)',
                borderLeft: `3.5px solid ${accentColor}`,
                borderRadius: '8px',
                boxShadow: '0 16px 36px rgba(3, 10, 22, 0.72)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.6}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.25, color: '#f8fafc' }} noWrap>
                    {site.isCapital ? '★ ' : ''}{displayName}
                </Typography>
                <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: '#f0d38a', flexShrink: 0 }}>
                    Lv.{level} · ({Math.round(site.planeX * 1000)},{Math.round(site.planeY * 1000)})
                </Typography>
            </Stack>

            <Stack direction="row" alignItems="center" spacing={0.6} sx={{ mt: 0.45 }}>
                <Box
                    sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor: accentColor,
                        border: '1px solid rgba(255,255,255,0.45)',
                        flexShrink: 0,
                    }}
                />
                <Typography variant="caption" sx={{ fontWeight: 700, color: '#e2e8f0' }} noWrap>
                    {isRuined
                        ? (isEn
                            ? `Unowned Ruin${formerFaction ? ` (Ex-${formerFaction.name})` : ''}`
                            : `无主废墟${formerFaction ? `（原属 ${formerFaction.name}）` : ''}`)
                        : (isEn
                            ? `Owner: ${ownerFaction ? ownerFaction.name : 'Neutral'}`
                            : `所属势力：${ownerFaction ? ownerFaction.name : '中立'}`)}
                </Typography>
                {categoryTag ? (
                    <Typography variant="caption" sx={{ fontSize: '0.62rem', color: '#94a3b8', ml: 'auto !important', flexShrink: 0 }}>
                        {categoryTag}
                    </Typography>
                ) : null}
            </Stack>

            <Stack direction="row" spacing={0.5} sx={{ mt: 0.65, flexWrap: 'wrap', gap: 0.4 }}>
                <Chip size="small" color={statusColor} label={statusLabel} sx={{ height: 20, fontSize: '0.64rem', fontWeight: 700 }} />
                <Chip
                    size="small"
                    variant="outlined"
                    label={eraKindLabel}
                    sx={{ height: 20, fontSize: '0.64rem', fontWeight: 600 }}
                />
                {ownerEraDef && !isRuined ? (
                    <Chip
                        size="small"
                        variant="outlined"
                        label={`E${ownerEraDef.index} ${isEn ? ownerEraDef.shortEn : ownerEraDef.zh}`}
                        sx={{
                            height: 20,
                            fontSize: '0.63rem',
                            fontWeight: 700,
                            borderColor: `${ownerEraDef.color}88`,
                            color: ownerEraDef.color,
                        }}
                    />
                ) : null}
                {effTerritoryRad > 0 ? (
                    <Chip
                        size="small"
                        color={isRuined || isConstructing ? 'default' : 'info'}
                        variant="outlined"
                        label={
                            isRuined || isConstructing
                                ? (isEn ? `Territory +${effTerritoryRad} (Inactive)` : `完工后扩土 ${effTerritoryRad} 格`)
                                : (isEn ? `Territory Radius ${effTerritoryRad}` : `领土投影 ${effTerritoryRad} 格`)
                        }
                        sx={{ height: 20, fontSize: '0.63rem', fontWeight: 700 }}
                    />
                ) : (
                    <Chip
                        size="small"
                        variant="outlined"
                        label={isEn ? 'No Territory · Buildable Over' : '不扩土 · 可被建筑占用'}
                        sx={{ height: 20, fontSize: '0.63rem', fontWeight: 600 }}
                    />
                )}
                {site.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK ? (
                    <Chip
                        size="small"
                        color="success"
                        variant="outlined"
                        label={isEn
                            ? `Pop Growth +${(0.16 * level).toFixed(2)}/s · Cap +${10 * level}`
                            : `群众增长 +${(0.16 * level).toFixed(2)}/s · 上限 +${10 * level}`}
                        sx={{ height: 20, fontSize: '0.63rem', fontWeight: 700 }}
                    />
                ) : null}
                {site.kind === WORLD_SITE_KINDS.CITY && population != null ? (
                    <Chip
                        size="small"
                        variant="outlined"
                        label={isEn
                            ? `City population ${population.toLocaleString()}`
                            : `城市人口 ${population.toLocaleString()}`}
                        sx={{ height: 20, fontSize: '0.63rem', fontWeight: 600 }}
                    />
                ) : null}
            </Stack>

            {/* 耐久度条 */}
            <Box sx={{ mt: 0.75 }}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.25 }}>
                    <Typography variant="caption" sx={{ fontSize: '0.64rem', color: '#cbd5e1', fontWeight: 700 }}>
                        {isEn ? 'Structural Integrity' : '建筑耐久度'}
                    </Typography>
                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.64rem', color: hpPct < 45 ? '#fca5a5' : '#e2e8f0', fontWeight: 700 }}>
                        {curHp} / {maxHp} ({hpPct}%)
                    </Typography>
                </Stack>
                <LinearProgress
                    variant="determinate"
                    value={hpPct}
                    color={hpPct < 35 ? 'error' : (hpPct < 70 ? 'warning' : 'success')}
                    sx={{ height: 5, borderRadius: 3, bgcolor: 'rgba(148, 163, 184, 0.22)' }}
                />
            </Box>

            {/* 施工或废墟修复占领进度条 */}
            {(isConstructing || isRuined) && (
                <Box sx={{ mt: 0.6 }}>
                    <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.25 }}>
                        <Typography variant="caption" sx={{ fontSize: '0.64rem', color: '#fde68a', fontWeight: 700 }}>
                            {isRuined
                                ? (capturingFaction
                                    ? (isEn ? `Capturing (${capturingFaction.name})` : `${capturingFaction.name} 抢修占领中`)
                                    : (isEn ? 'Awaiting Worker Repair' : '等待任意势力工人修复占领'))
                                : (isEn ? 'Construction Progress' : '工人搬运施工进度')}
                        </Typography>
                        <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.64rem', color: '#fbbf24', fontWeight: 700 }}>
                            {buildPct}% ({deliveredBatches}/{requiredBatches})
                        </Typography>
                    </Stack>
                    <LinearProgress
                        variant="determinate"
                        value={buildPct}
                        color="warning"
                        sx={{ height: 5, borderRadius: 3, bgcolor: 'rgba(251, 191, 36, 0.18)' }}
                    />
                    {isConstructing && site.constructionLaborSeconds > 0 && (
                        <Typography variant="caption" sx={{ display: 'block', mt: 0.45, lineHeight: 1.35, fontSize: '0.63rem', color: '#e2e8f0' }}>
                            {[
                                isEn ? `${site.constructionLaborSeconds} s base labour` : `基础工时 ${site.constructionLaborSeconds} 秒`,
                                ...cargo.map(([resource, amount]) => `${t(`resources.${resource}`)} ×${amount}`),
                            ].join(' · ')}
                        </Typography>
                    )}
                </Box>
            )}
            {site.runway && !isRuined && (
                <Typography variant="caption" sx={{ display: 'block', mt: 0.45, fontSize: '0.63rem', color: '#cbd5e1' }}>
                    {isEn ? 'Runway' : '跑道'} {Math.round(site.runway.length * METRES_PER_WORLD_UNIT)} × {Math.round(site.runway.width * METRES_PER_WORLD_UNIT)} m
                </Typography>
            )}

            {descText ? (
                <Typography
                    variant="caption"
                    sx={{
                        display: 'block',
                        mt: 0.65,
                        fontSize: '0.66rem',
                        lineHeight: 1.42,
                        color: '#94a3b8',
                    }}
                >
                    {descText}
                </Typography>
            ) : null}
        </Box>
    );
});

function TerritoryHoverTooltip({
    territory,
    faction,
    factions,
    mapMode,
    settlementSummary = null,
    totalWarSandbox = null,
    campaignMap = null,
    tacticalTiles = null,
    hoveredTileId = null,
    sovereigntyField = null,
    hoveredPlanePos = null,
    worldSites = null,
    hoveredSiteId = null,
    pixelSandboxEnabled = false,
}) {
    const { t, language } = useI18n();
    const isEn = language === 'en';

    const directSite = hoveredSiteId && worldSites?.byId?.[hoveredSiteId]
        ? worldSites.byId[hoveredSiteId]
        : null;
    const hoveredSite = hasPhysicalWorldSiteBuilding(directSite) ? directSite : null;
    if (hoveredSite) {
        const population = pixelSandboxEnabled
            ? readSettledPopulation(totalWarSandbox, hoveredSite.regionId, hoveredSite.ownerFactionId) : territory?.population;
        return <BuildingHoverCard site={hoveredSite} factions={factions} isEn={isEn} population={population} />;
    }

    if (!territory) return null;

    const formations = summarizeTerritoryFormations(totalWarSandbox, territory.id);
    const totalStrength = formations.reduce((s, f) => s + (f.strength || 0), 0);
    const strengthStr = totalStrength >= 1000
        ? `${(totalStrength / 1000).toFixed(1)}k`
        : `${totalStrength}`;
    const garrisonChipLabel = formations.length > 0
        ? t('formations.hoverStrength', { strength: strengthStr, count: formations.length })
        : t('formations.hoverUnguarded');

    const partitioned = isTerritoryPartitioned(territory);
    const ownerName = partitioned
        ? Object.entries(territory.partitionByFactionId || {})
            .filter(([fid, sh]) => fid && Number(sh) > 0.01)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .map(([fid, sh]) => `${factions?.[fid]?.name || fid} ${Math.round(Number(sh) * 100)}%`)
            .join(' · ')
        : (faction
            ? faction.name
            : (territory.owner ? t('map.popover.rebels') : t('map.popover.neutral')));
    const terrainName = t(`map.terrain.${territory.terrain || 'PLAINS'}`);
    const status = territory.has_supply_shortage
        ? t('map.popover.shortage')
        : territory.is_supplied
            ? t('map.popover.supplied')
            : t('map.popover.unassignedSupply');
    const statusChipColor = territory.has_supply_shortage
        ? 'warning'
        : territory.is_supplied
            ? 'success'
            : 'default';
    const viewMetric = buildMapViewMetric(territory, factions, mapMode);
    const shortageCount = Object.keys(settlementSummary?.resourceShortages ?? {}).length;

    const hoveredTile = hoveredTileId && campaignMap?.tilesById?.[hoveredTileId]
        ? campaignMap.tilesById[hoveredTileId]
        : null;
    const isMountainTile = Boolean(hoveredTile && isImpassableObstacleTile(hoveredTile));
    const tileOwnerId = (!isMountainTile && hoveredTile && tacticalTiles?.ownerByTileId)
        ? (tacticalTiles.ownerByTileId[hoveredTile.id] ?? null)
        : null;
    const tileOwnerFaction = tileOwnerId ? factions?.[tileOwnerId] : null;
    const tileCombat = hoveredTile ? (tacticalTiles?.combatByTileId?.[hoveredTile.id] || null) : null;
    const tileFortLevel = hoveredTile ? (Number(tacticalTiles?.fortByTileId?.[hoveredTile.id]) || 0) : 0;
    const tileDepotLevel = hoveredTile ? (Number(tacticalTiles?.depotByTileId?.[hoveredTile.id]) || 0) : 0;
    const tileAirDefLevel = hoveredTile ? (Number(tacticalTiles?.airDefByTileId?.[hoveredTile.id]) || 0) : 0;
    const tileEncircled = Boolean(hoveredTile && tacticalTiles?.encircledTileIds?.includes(hoveredTile.id));
    const dynRailEntry = hoveredTile && tacticalTiles?.railByTileId ? tacticalTiles.railByTileId[hoveredTile.id] : null;
    const tileRailBuilding = Boolean(hoveredTile && tacticalTiles?.railByTileId && isRailEntryUnderConstruction(dynRailEntry));
    const tileHasRail = hoveredTile && tacticalTiles?.railByTileId
        ? isRailEntryIntact(dynRailEntry)
        : Boolean(hoveredTile && campaignMap?.railTileIds?.includes(hoveredTile.id));
    const tileRailDamaged = Boolean(hoveredTile && tacticalTiles?.railByTileId && isRailEntryBuilt(dynRailEntry) && !isRailEntryIntact(dynRailEntry) && !tileRailBuilding);
    const tileBuildings = hoveredTile && tacticalTiles ? getTileBuildingList(tacticalTiles, hoveredTile.id) : [];
    const tileSlots = hoveredTile && tacticalTiles ? getTileBuildingSlotUsage(tacticalTiles, hoveredTile.id, hoveredTile) : null;
    const isWildernessTile = Boolean(territory.isWilderness && !tileOwnerId && !territory.owner);

    let tileGarrisonCount = 0;
    let tileGarrisonStrength = 0;
    if (hoveredTile && totalWarSandbox?.entities?.byId) {
        const byId = totalWarSandbox.entities.byId;
        for (const eid in byId) {
            if (!Object.hasOwn(byId, eid)) continue;
            const ent = byId[eid];
            if (!ent || ent.state === 'dead' || ent.tileId !== hoveredTile.id || !isFormationEntity(ent)) continue;
            tileGarrisonCount += 1;
            tileGarrisonStrength += getFormationLiveStrength(ent);
        }
    }
    const tileStrengthStr = tileGarrisonStrength >= 1000
        ? `${(tileGarrisonStrength / 1000).toFixed(1)}k`
        : `${Math.round(tileGarrisonStrength)}`;
    const effectiveGarrisonLabel = hoveredTile
        ? (tileGarrisonCount > 0
            ? (isEn ? `Hex ${tileStrengthStr} · ${tileGarrisonCount}` : `本格 ${tileStrengthStr} · ${tileGarrisonCount}编`)
            : (formations.length > 0
                ? (isEn ? `Hex 0 (State ${strengthStr})` : `本格无驻军 (省 ${strengthStr})`)
                : t('formations.hoverUnguarded')))
        : garrisonChipLabel;
    const effectiveStatusLabel = hoveredTile && tileEncircled
        ? (isEn ? 'Cut Off' : '合围断补')
        : status;
    const effectiveStatusColor = hoveredTile && tileEncircled ? 'error' : statusChipColor;

    const pointProbe = (!hoveredTile && sovereigntyField && campaignMap && Array.isArray(hoveredPlanePos))
        ? querySovereigntyAtPlane({ campaignMap, sovereigntyField }, hoveredPlanePos[0], hoveredPlanePos[1])
        : null;
    const isContinuousSandbox = Boolean(pixelSandboxEnabled && pointProbe);
    const isMountainSpot = Boolean(isMountainTile || (isContinuousSandbox && pointProbe?.isMountain));
    const pointOwnerFaction = hoveredTile
        ? tileOwnerFaction
        : (pointProbe?.ownerFactionId ? factions?.[pointProbe.ownerFactionId] : null);
    const pointAccentColor = isMountainSpot
        ? '#ef4444'
        : (pointOwnerFaction?.color || (!isContinuousSandbox ? faction?.color : null) || '#64748b');

    let continuousTerrainKey = territory.terrain || 'PLAINS';
    if (isContinuousSandbox && campaignMap && Array.isArray(hoveredPlanePos)) {
        const raster = getBaseMapRaster(campaignMap);
        if (raster?.biomeGrid) {
            const [gx, gy] = planeToGrid(hoveredPlanePos[0], hoveredPlanePos[1], raster.width, raster.height);
            const b = raster.biomeGrid[gy * raster.width + gx];
            if (b === CONTINUOUS_BIOME.MOUNTAINS) continuousTerrainKey = 'MOUNTAINS';
            else if (b === CONTINUOUS_BIOME.FOREST) continuousTerrainKey = 'FOREST';
            else if (b === CONTINUOUS_BIOME.DESERT) continuousTerrainKey = 'DESERT';
            else if (b === CONTINUOUS_BIOME.SWAMP) continuousTerrainKey = 'SWAMP';
            else continuousTerrainKey = 'PLAINS';
        }
    }
    const tileTerrainLabel = hoveredTile
        ? t(`map.terrain.${hoveredTile.terrain || 'PLAINS'}`)
        : (isContinuousSandbox ? t(`map.terrain.${continuousTerrainKey}`) : terrainName);
    const terrainProdProfile = hoveredTile
        ? getTileTerrainProductionProfile(hoveredTile)
        : getTileTerrainProductionProfile({
            terrain: isContinuousSandbox ? continuousTerrainKey : territory.terrain,
            isCoast: Boolean(territory.isCoast),
        });
    const terrainBonusBadges = formatTerrainBonusBadges(terrainProdProfile, language, 3);

    return (
        <Box
            data-testid="territory-hover-card"
            sx={{
                p: 1.05,
                width: 268,
                maxWidth: 'calc(100vw - 32px)',
                bgcolor: 'rgba(11, 22, 39, 0.96)',
                border: '1px solid rgba(212, 169, 79, 0.44)',
                borderLeft: `3px solid ${pointAccentColor}`,
                borderRadius: '8px',
                boxShadow: '0 14px 32px rgba(3, 10, 22, 0.65)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.2, color: isMountainSpot ? '#fca5a5' : '#f1ece1' }} noWrap>
                    {isMountainSpot
                        ? (isEn ? 'Mountain Obstacle' : '山脉天然障碍')
                        : (isWildernessTile ? (isEn ? 'Unclaimed Wilderness' : '未开拓自然荒野') : (territory.name || territory.id))}
                </Typography>
                {hoveredTile ? (
                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.62rem', color: '#f0d38a', flexShrink: 0 }}>
                        {isEn ? (hoveredTile.enName || hoveredTile.id) : (hoveredTile.name || hoveredTile.id)}
                        {Number.isInteger(hoveredTile.q) && Number.isInteger(hoveredTile.r) ? ` (${hoveredTile.q},${hoveredTile.r})` : ''}
                    </Typography>
                ) : (Array.isArray(hoveredPlanePos) && (
                    <Typography variant="caption" className="sh-mono" color="text.secondary" sx={{ fontSize: '0.6rem', flexShrink: 0 }}>
                        ({Math.round(hoveredPlanePos[0] * 1000)}, {Math.round(hoveredPlanePos[1] * 1000)})
                    </Typography>
                ))}
            </Stack>
            {isMountainSpot ? (
                <Stack direction="row" spacing={0.5} sx={{ mt: 0.65, flexWrap: 'wrap', gap: 0.4 }}>
                    <Chip size="small" color="error" label={isEn ? 'Impassable · Unbuildable · Unclaimable' : '不可通行 · 不可建筑 · 不可占领'} />
                    <Chip size="small" color="info" variant="outlined" label={isEn ? 'Land Must Detour · Air Can Fly Over' : '陆路须绕行 · 空军/空运可飞越'} />
                </Stack>
            ) : (
            <>
            {hoveredTile ? (
                <Stack direction="row" alignItems="center" spacing={0.6} sx={{ mt: 0.35 }}>
                    {tileOwnerFaction?.color && (
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: tileOwnerFaction.color, border: '1px solid rgba(255,255,255,0.45)', flexShrink: 0 }} />
                    )}
                    <Typography variant="caption" sx={{ fontWeight: 700, color: '#f1ece1' }} noWrap>
                        {isEn ? 'Tile Control' : '微地块实控'}: {tileOwnerFaction ? tileOwnerFaction.name : (isWildernessTile ? (isEn ? 'Wilderness (Foundable)' : '无主荒野 · 可派工兵建省') : t('map.popover.neutral'))}
                        {tileCombat ? ` · ${isEn ? 'Battle' : '交火'} ${Math.round((tileCombat.progress || 0) * 100)}%` : ''}
                    </Typography>
                </Stack>
            ) : (pointProbe?.isLand && (
                <Stack direction="row" alignItems="center" spacing={0.6} sx={{ mt: 0.35 }}>
                    {pointOwnerFaction?.color && (
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: pointOwnerFaction.color, border: '1px solid rgba(255,255,255,0.45)', flexShrink: 0 }} />
                    )}
                    <Typography variant="caption" sx={{ fontWeight: 700, color: '#f1ece1' }} noWrap>
                        {isEn ? 'Sovereignty' : '实控主权'}: {pointOwnerFaction ? pointOwnerFaction.name : (isEn ? 'Unclaimed Wilderness' : '无主荒野（中立）')}
                    </Typography>
                </Stack>
            ))}
            {!isWildernessTile && !isContinuousSandbox && (
                <Typography variant="caption" color="text.secondary" display="block" noWrap sx={{ mt: 0.2 }}>
                    {isEn ? 'State' : '行政省'}: {ownerName}
                </Typography>
            )}
            {!isContinuousSandbox && (
                <Typography variant="caption" color="primary.light" display="block" noWrap sx={{ mt: 0.3, fontWeight: 700 }}>
                    {t('map.metric.current')}: {t(viewMetric.labelKey)}{viewMetric.valueLabel ? ` · ${viewMetric.valueLabel}` : ''}
                </Typography>
            )}
            <Stack direction="row" spacing={0.5} sx={{ mt: 0.7, flexWrap: 'wrap', gap: 0.4 }}>
                <Chip size="small" label={`${tileTerrainLabel} · ${isEn ? terrainProdProfile.enTag : terrainProdProfile.zhTag}`} />
                {terrainBonusBadges.map((badge) => (
                    <Chip
                        key={`tb-${badge.key}`}
                        size="small"
                        variant="outlined"
                        color={badge.tone === 'success' ? 'success' : (badge.tone === 'info' ? 'info' : 'warning')}
                        label={badge.label}
                        sx={{ height: 20, fontSize: '0.62rem', fontWeight: 700 }}
                    />
                ))}
                {!isWildernessTile && !isContinuousSandbox && (
                    <Chip
                        size="small"
                        color={effectiveStatusColor}
                        variant={tileEncircled || territory.is_supplied || territory.has_supply_shortage ? 'filled' : 'outlined'}
                        label={effectiveStatusLabel}
                    />
                )}
                {!isContinuousSandbox && (
                    <Chip size="small" variant="outlined" label={effectiveGarrisonLabel} />
                )}
                {tileSlots && (tileOwnerId || tileSlots.used > 0) ? (
                    <Chip size="small" variant="outlined" label={isEn ? `Slots ${tileSlots.used}/${tileSlots.max}` : `槽位 ${tileSlots.used}/${tileSlots.max}`} />
                ) : null}
                {tileHasRail ? <Chip size="small" color="success" variant="outlined" label={isEn ? 'Rail 2.25x' : '铁路通车 · 2.25x'} /> : null}
                {tileRailBuilding ? <Chip size="small" color="warning" label={isEn ? `Rail ${Math.round((dynRailEntry?.buildProgress || 0) * 100)}%` : `铁路施工 ${Math.round((dynRailEntry?.buildProgress || 0) * 100)}%`} /> : null}
                {tileRailDamaged ? <Chip size="small" color="error" label={isEn ? 'Rail Damaged' : '铁轨损毁 · 可抢修'} /> : null}
                {tileBuildings.slice(0, 3).map((b) => {
                    const isMainCity = b.kind === 'main_city';
                    const prof = TACTICAL_LANDMARK_CATALOG[b.kind] || TACTICAL_DEFENSE_CATALOG[b.kind];
                    const lbl = isEn ? (prof?.en || b.kind) : (prof?.zh || b.kind);
                    return (
                        <Chip
                            key={b.kind}
                            size="small"
                            color={isMainCity ? 'warning' : 'primary'}
                            variant={isMainCity ? 'filled' : 'outlined'}
                            label={isMainCity ? `★ ${lbl} Lv.${b.level || 1}` : `${lbl} Lv.${b.level || 1}`}
                        />
                    );
                })}
                {tileFortLevel > 0 ? <Chip size="small" color="info" variant="outlined" label={`${isEn ? 'Fort' : '工事'} Lv.${tileFortLevel}`} /> : null}
                {tileDepotLevel > 0 ? <Chip size="small" color="success" variant="outlined" label={`${isEn ? 'Depot' : '补给站'} Lv.${tileDepotLevel}`} /> : null}
                {tileAirDefLevel > 0 ? <Chip size="small" color="secondary" variant="outlined" label={`${isEn ? 'SAM' : '防空'} Lv.${tileAirDefLevel}`} /> : null}
                {shortageCount > 0 ? (
                    <Chip size="small" color="warning" variant="outlined" label={t('map.popover.resourceShortages', { count: shortageCount })} />
                ) : null}
            </Stack>
            </>
            )}
        </Box>
    );
}

export default React.memo(TerritoryHoverTooltip);
