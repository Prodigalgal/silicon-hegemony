import React, { useEffect, useMemo, useRef } from 'react';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { DEFAULT_CAMPAIGN_REGION_COUNT, generateCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { buildGeoCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGeoAdapter.js';
import { STRATEGIC_MAP_THEMES, getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { createViewportMetrics, planeToScreen } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { localizeCountryName } from '@silicon-hegemony/core/game/campaignMap/earthLocaleNames.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

function drawMiniCampaignPreview(ctx, vp, campaignMap, theme) {
    const regions = Object.values(campaignMap?.regionsById || {});
    ctx.save();
    ctx.fillStyle = theme.seaFill;
    ctx.fillRect(0, 0, vp.width, vp.height);

    ctx.strokeStyle = theme.gridStroke;
    ctx.lineWidth = 0.8;
    for (let u = 0; u <= 1.001; u += 0.2) {
        const [x0, y0] = planeToScreen(u, 0, vp);
        const [x1, y1] = planeToScreen(u, 1, vp);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        const [hx0, hy0] = planeToScreen(0, u, vp);
        const [hx1, hy1] = planeToScreen(1, u, vp);
        ctx.beginPath();
        ctx.moveTo(hx0, hy0);
        ctx.lineTo(hx1, hy1);
        ctx.stroke();
    }

    const hexTiles = campaignMap?.tileShape === 'hex' && campaignMap?.tilesById
        ? Object.values(campaignMap.tilesById)
        : null;

    if (hexTiles && hexTiles.length > 0) {
        hexTiles.forEach((tile) => {
            if (!Array.isArray(tile.polygon) || tile.polygon.length < 3) return;
            ctx.beginPath();
            tile.polygon.forEach((pt, idx) => {
                const [sx, sy] = planeToScreen(pt[0], pt[1], vp);
                if (idx === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
            });
            ctx.closePath();
            ctx.fillStyle = theme.neutralTerrain[tile.terrain] || theme.neutralTerrain.PLAINS;
            ctx.fill();
            ctx.strokeStyle = 'rgba(51, 65, 85, 0.24)';
            ctx.lineWidth = 0.45;
            ctx.stroke();
        });
        ctx.strokeStyle = theme.borderStroke;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        (campaignMap.tileBorders || []).forEach((b) => {
            if (b.sameState || !b.a || !b.b) return;
            const [ax, ay] = planeToScreen(b.a[0], b.a[1], vp);
            const [bx, by] = planeToScreen(b.b[0], b.b[1], vp);
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
        });
        ctx.stroke();
    } else {
        regions.forEach((region) => {
            const rings = Array.isArray(region.polygons) && region.polygons.length > 0
                ? region.polygons
                : (region.polygon ? [region.polygon] : []);
            if (rings.length === 0) return;

            ctx.beginPath();
            rings.forEach((poly) => {
                poly.forEach((pt, idx) => {
                    const [sx, sy] = planeToScreen(pt[0], pt[1], vp);
                    if (idx === 0) ctx.moveTo(sx, sy);
                    else ctx.lineTo(sx, sy);
                });
                ctx.closePath();
            });
            ctx.fillStyle = theme.neutralTerrain[region.terrain] || theme.neutralTerrain.PLAINS;
            ctx.fill();
            ctx.strokeStyle = region.isCoast ? theme.coastStroke : theme.borderStroke;
            ctx.lineWidth = region.isCoast ? 1.1 : 0.7;
            ctx.stroke();
        });
    }

    ctx.strokeStyle = theme.riverStroke;
    ctx.lineWidth = 1.6;
    (campaignMap?.rivers || []).forEach((river) => {
        if (!river.points || river.points.length < 2) return;
        ctx.beginPath();
        river.points.forEach((pt, idx) => {
            const [sx, sy] = planeToScreen(pt[0], pt[1], vp);
            if (idx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
    });

    const isDenseWorld = regions.length > 260;
    regions.forEach((region) => {
        if (isDenseWorld && (region.hubTier || 1) < 3) return;
        const [cx, cy] = planeToScreen(region.planeX, region.planeY, vp);
        ctx.fillStyle = (region.hubTier || 1) >= 3 ? '#c81e28' : theme.hubStroke;
        ctx.beginPath();
        ctx.arc(cx, cy, (region.hubTier || 1) >= 3 ? 2.2 : 1.3, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.restore();
}

export default function CampaignMapPreview({
    mode = 'PROCEDURAL',
    seed,
    regionCount,
    archetype,
    mapScope = 'WORLD',
    mapCountryName = '',
    territoryCatalog = null,
    mapDataError = null,
}) {
    const canvasRef = useRef(null);
    const { language } = useI18n();

    const previewMap = useMemo(() => {
        if (mode === 'PROCEDURAL') {
            return generateCampaignMap({
                seed: seed || 'SH-1948-ALPHA',
                regionCount: Number(regionCount) || DEFAULT_CAMPAIGN_REGION_COUNT,
                archetype: archetype || 'continental',
            });
        }
        if (!territoryCatalog) return null;
        return buildGeoCampaignMap(territoryCatalog, {
            mapScope: mode === 'COUNTRY' ? 'COUNTRY' : mapScope,
            countryName: mode === 'COUNTRY' ? (mapCountryName || 'China') : '',
        });
    }, [archetype, mapCountryName, mapScope, mode, regionCount, seed, territoryCatalog]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const width = 460;
        const height = 270;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        if (!previewMap) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            return;
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const vp = createViewportMetrics(width, height, { zoom: 1.06, panX: 0, panY: 0 });
        const theme = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
        drawMiniCampaignPreview(ctx, vp, previewMap, theme);
    }, [previewMap]);

    const footerLeft = mode === 'PROCEDURAL'
        ? (language === 'en' ? `Seed: ${previewMap?.seed || ''}` : `种子: ${previewMap?.seed || ''}`)
        : mode === 'COUNTRY'
            ? (language === 'en'
                ? `Theater: ${mapCountryName || 'Country'}`
                : `国家战区: ${mapCountryName ? localizeCountryName(mapCountryName, 'zh') : '单国'}`)
            : (language === 'en' ? 'Theater: Global Earth' : '战区: 世界战略素板');

    const tileCountLabel = previewMap?.tileCount
        ? (language === 'en' ? ` · ${previewMap.tileCount} hexes` : ` · ${previewMap.tileCount} 六角格`)
        : '';
    const footerRight = previewMap
        ? (mode === 'PROCEDURAL'
            ? (language === 'en'
                ? `${previewMap.regionCount} states${tileCountLabel} · ${previewMap.rivers.length} rivers`
                : `${previewMap.regionCount} 行政省${tileCountLabel} · ${previewMap.rivers.length} 江河`)
            : (language === 'en'
                ? `${previewMap.regionCount} regions${tileCountLabel}`
                : `${previewMap.regionCount} 行政区${tileCountLabel}`))
        : (language === 'en' ? 'Loading map geometry...' : '正在加载地理素板...');

    return (
        <Box
            sx={{
                border: '1px solid rgba(148, 163, 184, 0.24)',
                borderRadius: '10px',
                overflow: 'hidden',
                bgcolor: '#cad8e0',
                position: 'relative',
            }}
        >
            <Box
                component="canvas"
                ref={canvasRef}
                data-testid="setup-campaign-map-preview"
                sx={{ display: 'block', width: '100%', aspectRatio: '460 / 270' }}
            />
            {!previewMap && (
                <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    justifyContent="center"
                    sx={{
                        position: 'absolute',
                        inset: 0,
                        bottom: 32,
                        bgcolor: mapDataError ? 'rgba(127, 29, 29, 0.85)' : 'rgba(202, 216, 224, 0.72)',
                        color: mapDataError ? '#fecaca' : '#1e293b',
                        px: 2,
                    }}
                >
                    {!mapDataError && <CircularProgress size={18} />}
                    <Typography variant="caption" fontWeight={700}>
                        {mapDataError
                            ? (language === 'en' ? 'Failed to load Earth hex atlas. Check network or switch to Procedural.' : '地球六角格图集加载失败，请检查网络或切换随机战役素板。')
                            : (language === 'en' ? 'Loading pre-sampled Earth hex atlas...' : '正在载入预采样地球六角格图集...')}
                    </Typography>
                </Stack>
            )}
            <Stack
                direction="row"
                justifyContent="space-between"
                alignItems="center"
                sx={{ px: 1.25, py: 0.75, bgcolor: 'rgba(10, 16, 28, 0.92)' }}
            >
                <Typography variant="caption" className="sh-mono" color="primary.light" fontWeight={700} noWrap>
                    {footerLeft}
                </Typography>
                <Typography variant="caption" className="sh-mono" color="text.secondary" noWrap>
                    {footerRight}
                </Typography>
            </Stack>
        </Box>
    );
}
