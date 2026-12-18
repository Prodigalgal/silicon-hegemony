import React, { useEffect, useMemo, useRef } from 'react';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { generateCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { buildGeoCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGeoAdapter.js';
import { STRATEGIC_MAP_THEMES, getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { renderStrategicMapBase } from '../../map-strategic/strategicMapBaseLayer.js';
import { createViewportMetrics } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

export default function CampaignMapPreview({
    mode = 'PROCEDURAL',
    seed,
    regionCount,
    archetype,
    mapScope = 'WORLD',
    mapCountryName = '',
    territoryCatalog = null,
}) {
    const canvasRef = useRef(null);
    const { language } = useI18n();

    const previewMap = useMemo(() => {
        if (mode === 'PROCEDURAL') {
            return generateCampaignMap({
                seed: seed || 'SH-1948-ALPHA',
                regionCount: Number(regionCount) || 76,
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
        if (!canvas || !previewMap) return;
        const width = 460;
        const height = 270;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const vp = createViewportMetrics(width, height, { zoom: 1.06, panX: 0, panY: 0 });
        renderStrategicMapBase(ctx, vp, {
            campaignMap: previewMap,
            territories: previewMap.regionsById,
            factions: {},
            mapMode: 'POLITICAL',
            selectedTerritoryId: null,
            theme: getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF),
            language,
            isMiniPreview: true,
        });
    }, [language, previewMap]);

    const footerLeft = mode === 'PROCEDURAL'
        ? (language === 'en' ? `Seed: ${previewMap?.seed || ''}` : `种子: ${previewMap?.seed || ''}`)
        : mode === 'COUNTRY'
            ? (language === 'en' ? `Theater: ${mapCountryName || 'Country'}` : `国家战区: ${mapCountryName || '单国'}`)
            : (language === 'en' ? 'Theater: Global Earth' : '战区: 世界战略素板');

    const footerRight = previewMap
        ? (mode === 'PROCEDURAL'
            ? (language === 'en'
                ? `${previewMap.regionCount} zones · ${previewMap.rivers.length} rivers · ${previewMap.rails.length} rail links`
                : `${previewMap.regionCount} 战区 · ${previewMap.rivers.length} 条江河 · ${previewMap.rails.length} 段铁路`)
            : (language === 'en'
                ? `${previewMap.regionCount} regions · ${previewMap.rails.length} rail trunks`
                : `${previewMap.regionCount} 个行政区 · ${previewMap.rails.length} 段战略干线`))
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
                        bgcolor: 'rgba(202, 216, 224, 0.72)',
                        color: '#1e293b',
                    }}
                >
                    <CircularProgress size={18} />
                    <Typography variant="caption" fontWeight={700}>
                        {language === 'en' ? 'Loading GeoJSON contours...' : '正在载入 GeoJSON 地理轮廓...'}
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
