import CellTowerIcon from '@mui/icons-material/CellTower';
import GppGoodIcon from '@mui/icons-material/GppGood';
import FactoryIcon from '@mui/icons-material/Factory';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import React, { useEffect, useRef, useState } from 'react';
import {
    createInitialLongTaskStats,
    createInitialPerformanceMetrics,
    createInitialRendererInfoMetrics,
    formatMetric,
    roundMetric,
    sampleRendererInfoMetrics,
} from './globePerformance.js';
import { PERFORMANCE_SAMPLE_INTERVAL_MS } from './globeSettings.js';
import {
    Box,
    IconButton,
    Tooltip,
    Typography,
} from '@mui/material';
import RemoveIcon from '@mui/icons-material/Remove';
import AddIcon from '@mui/icons-material/Add';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SpeedIcon from '@mui/icons-material/Speed';

const zoomButtonSx = {
    color: '#dffbff',
    height: 30,
    width: 30,
    '&:hover': {
        bgcolor: 'rgba(17, 231, 255, 0.16)',
        color: '#11e7ff',
    },
};

const GAMEPLAY_OVERLAY_ICON_COMPONENTS = {
    cyber: CellTowerIcon,
    defense: GppGoodIcon,
    industry: FactoryIcon,
    military: MilitaryTechIcon,
    supply: WarningAmberIcon,
};

export const MapZoomControls = ({
    isPerformanceOverlayVisible,
    onReset,
    onTogglePerformanceOverlay,
    onZoomIn,
    onZoomOut,
    t,
    zoomPercent,
}) => (
    <Box
        className="game-map-zoom-controls"
        onPointerDown={(event) => event.stopPropagation()}
        sx={{
            alignItems: 'center',
            bgcolor: 'rgba(5, 8, 14, 0.76)',
            border: '1px solid rgba(125, 248, 255, 0.28)',
            borderRadius: 1,
            bottom: { xs: 86, md: 86 },
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.32)',
            display: 'flex',
            gap: 0.5,
            left: { xs: 16, md: 436 },
            px: 0.75,
            py: 0.5,
            position: 'absolute',
            zIndex: 13,
        }}
    >
        <Tooltip title={t('map.zoomOut')}>
            <IconButton aria-label={t('map.zoomOut')} onClick={onZoomOut} size="small" sx={zoomButtonSx}>
                <RemoveIcon fontSize="small" />
            </IconButton>
        </Tooltip>
        <Typography
            data-testid="map-zoom-level"
            sx={{
                color: '#dffbff',
                fontFamily: 'monospace',
                fontSize: 12,
                minWidth: 40,
                textAlign: 'center',
            }}
        >
            {zoomPercent}%
        </Typography>
        <Tooltip title={t('map.zoomIn')}>
            <IconButton aria-label={t('map.zoomIn')} onClick={onZoomIn} size="small" sx={zoomButtonSx}>
                <AddIcon fontSize="small" />
            </IconButton>
        </Tooltip>
        <Tooltip title={t('map.resetZoom')}>
            <IconButton aria-label={t('map.resetZoom')} onClick={onReset} size="small" sx={zoomButtonSx}>
                <RestartAltIcon fontSize="small" />
            </IconButton>
        </Tooltip>
        <Tooltip title={isPerformanceOverlayVisible ? t('map.performanceToggleActive') : t('map.performanceToggle')}>
            <IconButton
                aria-label={isPerformanceOverlayVisible ? t('map.performanceToggleActive') : t('map.performanceToggle')}
                aria-pressed={isPerformanceOverlayVisible}
                data-testid="fps-performance-toggle"
                onClick={onTogglePerformanceOverlay}
                size="small"
                sx={[
                    zoomButtonSx,
                    isPerformanceOverlayVisible && {
                        bgcolor: 'rgba(125, 248, 255, 0.9)',
                        color: '#050608',
                        '&:hover': {
                            bgcolor: '#dffbff',
                            color: '#050608',
                        },
                    },
                ]}
            >
                <SpeedIcon fontSize="small" />
            </IconButton>
        </Tooltip>
    </Box>
);

export const PerformanceOverlay = React.memo(({
    boundaryLodKey,
    boundaryVertexCount,
    fillTriangleCount,
    interactionLod,
    isMapModeTransitionLod,
    mapMode,
    rendererInfoRef,
    rendersCapitalMarkers,
    rendersCenterPoints,
    rendersFillMesh,
    rendersGpuGameplayIcons,
    rendersTotalWarEntities,
    t,
}) => {
    const [metrics, setMetrics] = useState(createInitialPerformanceMetrics);
    const longTaskStatsRef = useRef(createInitialLongTaskStats());

    useEffect(() => {
        let animationFrameId = 0;
        let lastFrameAt = 0;
        let sampleStartedAt = 0;
        let sampleFrameCount = 0;
        let sampleGapTotal = 0;
        let sampleMaxGap = 0;
        let observer = null;

        const tick = (now) => {
            if (sampleStartedAt === 0) {
                sampleStartedAt = now;
                lastFrameAt = now;
                animationFrameId = window.requestAnimationFrame(tick);
                return;
            }

            const frameGap = now - lastFrameAt;
            lastFrameAt = now;
            sampleFrameCount += 1;
            sampleGapTotal += frameGap;
            sampleMaxGap = Math.max(sampleMaxGap, frameGap);

            const elapsedMs = now - sampleStartedAt;
            if (elapsedMs >= PERFORMANCE_SAMPLE_INTERVAL_MS) {
                const longTaskStats = longTaskStatsRef.current;
                setMetrics({
                    averageFrameGapMs: roundMetric(sampleFrameCount > 0 ? sampleGapTotal / sampleFrameCount : 0),
                    fps: roundMetric(sampleFrameCount > 0 ? (sampleFrameCount * 1000) / elapsedMs : 0),
                    frameCount: sampleFrameCount,
                    longTaskCount: longTaskStats.count,
                    longTaskTotalMs: roundMetric(longTaskStats.totalMs),
                    longestLongTaskMs: roundMetric(longTaskStats.longestMs),
                    maxFrameGapMs: roundMetric(sampleMaxGap),
                    rendererInfo: sampleRendererInfoMetrics(rendererInfoRef?.current),
                });
                sampleStartedAt = now;
                sampleFrameCount = 0;
                sampleGapTotal = 0;
                sampleMaxGap = 0;
            }

            animationFrameId = window.requestAnimationFrame(tick);
        };

        animationFrameId = window.requestAnimationFrame(tick);

        if (typeof window.PerformanceObserver === 'function') {
            try {
                observer = new window.PerformanceObserver((list) => {
                    const nextStats = { ...longTaskStatsRef.current };
                    for (const entry of list.getEntries()) {
                        nextStats.count += 1;
                        nextStats.totalMs += entry.duration;
                        nextStats.longestMs = Math.max(nextStats.longestMs, entry.duration);
                    }
                    longTaskStatsRef.current = nextStats;
                });
                observer.observe({ entryTypes: ['longtask'] });
            } catch {
                observer = null;
            }
        }

        return () => {
            window.cancelAnimationFrame(animationFrameId);
            observer?.disconnect();
        };
    }, [rendererInfoRef]);

    const layerStateText = [
        `${t('map.performance.layer.fill')}:${rendersFillMesh ? t('map.performance.on') : t('map.performance.off')}`,
        `${t('map.performance.layer.center')}:${rendersCenterPoints ? t('map.performance.on') : t('map.performance.off')}`,
        `${t('map.performance.layer.capital')}:${rendersCapitalMarkers ? t('map.performance.on') : t('map.performance.off')}`,
        `${t('map.performance.layer.icons')}:${rendersGpuGameplayIcons ? t('map.performance.on') : t('map.performance.off')}`,
        `${t('map.performance.layer.entities')}:${rendersTotalWarEntities ? t('map.performance.on') : t('map.performance.off')}`,
    ].join('  ');
    const lodText = `${interactionLod}${isMapModeTransitionLod ? ` / ${t('map.performance.transition')}` : ''}`;
    const rendererInfo = metrics.rendererInfo || createInitialRendererInfoMetrics();

    const rows = [
        [t('map.performance.fps'), `${metrics.fps}`],
        [t('map.performance.frameGap'), `${metrics.averageFrameGapMs} / ${metrics.maxFrameGapMs} ms`],
        [t('map.performance.longTask'), `${metrics.longTaskCount} / ${metrics.longestLongTaskMs} ms`],
        [t('map.performance.drawCalls'), `${formatMetric(rendererInfo.drawCalls)} / ${formatMetric(rendererInfo.triangles)}`],
        [t('map.performance.gpuMemory'), `${formatMetric(rendererInfo.geometries)}g ${formatMetric(rendererInfo.textures)}t ${formatMetric(rendererInfo.programs)}p`],
        [t('map.performance.mapMode'), mapMode],
        [t('map.performance.lod'), lodText],
        [t('map.performance.boundary'), `${boundaryLodKey || '-'} / ${formatMetric(boundaryVertexCount)}`],
        [t('map.performance.fillTriangles'), formatMetric(fillTriangleCount)],
    ];

    return (
        <Box
            data-testid="fps-performance-overlay"
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
            sx={{
                bgcolor: 'rgba(5, 8, 14, 0.84)',
                border: '1px solid rgba(125, 248, 255, 0.3)',
                borderRadius: 1,
                bottom: { xs: 88, sm: 78 },
                boxShadow: '0 14px 32px rgba(0, 0, 0, 0.34)',
                color: '#dffbff',
                left: 16,
                maxWidth: 'calc(100vw - 32px)',
                minWidth: 250,
                p: 1.25,
                pointerEvents: 'auto',
                position: 'absolute',
                width: 284,
                zIndex: 14,
            }}
        >
            <Typography
                sx={{
                    color: '#7df8ff',
                    fontFamily: 'monospace',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: 0,
                    mb: 0.75,
                    textTransform: 'uppercase',
                }}
            >
                {t('map.performancePanelTitle')}
            </Typography>
            <Box sx={{ display: 'grid', gap: 0.45 }}>
                {rows.map(([label, value]) => (
                    <Box
                        key={label}
                        sx={{
                            alignItems: 'baseline',
                            display: 'grid',
                            gap: 1,
                            gridTemplateColumns: '88px minmax(0, 1fr)',
                        }}
                    >
                        <Typography sx={{ color: 'rgba(223, 251, 255, 0.62)', fontSize: 11 }}>
                            {label}
                        </Typography>
                        <Typography
                            sx={{
                                color: '#f7fdff',
                                fontFamily: 'monospace',
                                fontSize: 11,
                                minWidth: 0,
                                overflowWrap: 'anywhere',
                            }}
                        >
                            {value}
                        </Typography>
                    </Box>
                ))}
                <Typography
                    sx={{
                        color: 'rgba(223, 251, 255, 0.74)',
                        fontSize: 11,
                        lineHeight: 1.45,
                        mt: 0.25,
                        overflowWrap: 'anywhere',
                    }}
                >
                    {t('map.performance.layers')}：{layerStateText}
                </Typography>
            </Box>
        </Box>
    );
});

export const GameplayIconOverlay = React.memo(({ hasTotalWarEntities, icons, interactionLod, isVisible }) => {
    if (!isVisible || icons.length === 0) {
        return null;
    }

    const opacity = hasTotalWarEntities
        ? interactionLod === 'reduced' ? 0.16 : 0.34
        : interactionLod === 'reduced' ? 0.54 : 1;

    return (
        <Box
            className={`game-map-icon-overlay${hasTotalWarEntities ? ' game-map-icon-overlay--entity-primary' : ''}`}
            aria-hidden="true"
        >
            {icons.map((icon) => {
                const IconComponent = GAMEPLAY_OVERLAY_ICON_COMPONENTS[icon.iconKind] || CellTowerIcon;
                return (
                    <Box
                        className={`game-map-screen-icon game-map-screen-icon--${icon.iconKind}`}
                        key={icon.id}
                        sx={{
                            '--icon-color': icon.color,
                            left: `${icon.x}px`,
                            opacity,
                            top: `${icon.y}px`,
                        }}
                        title={icon.label}
                    >
                        <IconComponent fontSize="inherit" />
                    </Box>
                );
            })}
        </Box>
    );
});
