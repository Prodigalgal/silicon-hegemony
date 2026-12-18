import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    BUTTON_ZOOM_PERCENT_STEP,
    CAMERA_DISTANCE_DEFAULT,
    CANVAS_CAMERA_CONFIG,
    CANVAS_DPR,
    CANVAS_GL_OPTIONS,
    COUNTRY_START_CAMERA_DISTANCE,
    EMPTY_TOTAL_WAR_CONSTRUCTION_SITE_SUMMARY,
    EMPTY_TOTAL_WAR_ENTITY_GLYPH_SUMMARY,
    INTERACTION_BOUNDARY_SEGMENT_STRIDE,
    MAP_MODE_TRANSITION_LOD_MS,
    PINCH_ZOOM_PERCENT_STEP,
    WHEEL_ZOOM_PERCENT_STEP,
} from './globe/globeSettings.js';
import { createInitialRendererInfoMetrics } from './globe/globePerformance.js';
import { createInitialWorldOverviewTextureInfo } from './globe/globeOverviewTexture.js';
import { useTerritoryGeometryContext } from '../../context/TerritoryGeometryContext';
import { useDispatch, useSelector } from 'react-redux';
import { selectAnimationQueue, selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { GpuGlobeScene } from './globe/GpuGlobeScene.jsx';
import { areAnimationQueuesEqual, buildAnimationQueueSignature, recordRenderReasons, resolveRenderedBoundaryVertexCount } from './globe/globeSceneDiagnostics.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import {
    CameraDistanceController,
    clampCountryPanOffset,
    getActivePointerDistance,
    getCameraDistanceForZoomPercent,
    getZoomPercent,
    resolveBoundaryLodCameraDistance,
    resolveCameraFov,
    resolveDragSensitivity,
    shouldRenderDenseGlobeFillMesh,
} from './globe/globeViewMath.js';
import { selectMapGeometryBoundaryLod } from '@silicon-hegemony/core/game/mapGeometryCache.js';
import { setMapInteractionClockSuspended } from '@silicon-hegemony/core/services/mapInteractionClock.js';
import { animationCompleted, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import {
    buildScopedTerritoryCatalog,
    summarizeScreenIconProjection,
    summarizeTotalWarConstructionSites,
    summarizeTotalWarEntityGlyphs,
    summarizeTotalWarMarchTrailCount,
} from './globe/globeData.js';
import { Canvas } from '@react-three/fiber';
import { GameplayIconOverlay, MapZoomControls, PerformanceOverlay } from './globe/GlobeOverlay.jsx';

const GpuGlobeMap = ({ data, onTerritoryHover, onTerritoryOut }) => {
    const renderStatsRef = useRef({ mapRenders: 0 });
    const renderDebugRef = useRef({ lastReasons: ['initial'], previous: null, reasonCounts: { initial: 1 } });
    const containerRef = useRef(null);
    const adjustZoomPercentRef = useRef(null);
    const cameraDistanceRef = useRef(CAMERA_DISTANCE_DEFAULT);
    const viewDefaultCameraDistanceRef = useRef(CAMERA_DISTANCE_DEFAULT);
    const activePointersRef = useRef(new Map());
    const appliedStartViewKeyRef = useRef(null);
    const isCountryFocusRef = useRef(false);
    const pinchStateRef = useRef({ distance: null, cameraDistance: CAMERA_DISTANCE_DEFAULT });
    const rotateCallbackRef = useRef(null);
    const interactionActiveRef = useRef(false);
    const interactionMapDataRef = useRef(null);
    const pointerStateRef = useRef({ dragging: false, lastX: 0, lastY: 0, hasDragged: false });
    const totalWarConstructionSiteSummaryRef = useRef(EMPTY_TOTAL_WAR_CONSTRUCTION_SITE_SUMMARY);
    const totalWarEntityGlyphSummaryRef = useRef(EMPTY_TOTAL_WAR_ENTITY_GLYPH_SUMMARY);
    const totalWarMarchTrailCountRef = useRef(0);
    const rendererInfoRef = useRef(createInitialRendererInfoMetrics());
    const worldOverviewTextureInfoRef = useRef(createInitialWorldOverviewTextureInfo());
    const [cameraDistance, setCameraDistance] = useState(CAMERA_DISTANCE_DEFAULT);
    const [countryPanOffset, setCountryPanOffset] = useState({ x: 0, y: 0 });
    const [isInteractionLodActive, setIsInteractionLodActive] = useState(false);
    const [isPerformanceOverlayVisible, setIsPerformanceOverlayVisible] = useState(false);
    const [screenGameplayIcons, setScreenGameplayIcons] = useState([]);
    const {
        beginRotationInteraction,
        finishRotationInteraction,
        focusOnLonLat,
        geometryCache,
        geometryCacheLoading,
        geometryOutlineCache,
        geometryOutlineCacheLoading,
        getRotation,
        isInteracting,
        requestGeometryRenderCache,
        rotateBy,
        rotation,
        subscribeRotation,
        territoryCatalog,
    } = useTerritoryGeometryContext();
    const mapMode = useSelector(selectMapMode);
    const animationQueue = useSelector(selectAnimationQueue, areAnimationQueuesEqual);
    const selectedTerritoryId = useSelector(state => state.game.view.selectedTerritory);
    const previousMapModeRef = useRef(mapMode);
    const dispatch = useDispatch();
    const { t } = useI18n();
    const isCountryFocus = data?.startView?.scope === 'COUNTRY';
    const isMapModeChangeRender = !isCountryFocus && previousMapModeRef.current !== mapMode;
    const [isMapModeTransitionLodActive, setIsMapModeTransitionLodActive] = useState(false);
    const isMapModeTransitionLod = isMapModeChangeRender || isMapModeTransitionLodActive;
    const interactionLod = (isInteracting || isInteractionLodActive || isMapModeTransitionLod) ? 'reduced' : 'normal';
    const isWorldReducedInteractionLod = !isCountryFocus && interactionLod === 'reduced';
    const renderData = useMemo(() => {
        if (isWorldReducedInteractionLod) {
            return interactionMapDataRef.current || data;
        }

        interactionMapDataRef.current = data;
        return data;
    }, [data, isWorldReducedInteractionLod]);
    const shouldRenderDenseFillMesh = shouldRenderDenseGlobeFillMesh({
        cameraDistance,
        geometryCache,
        interactionLod,
        isCountryFocus,
    });
    const debugBoundaryLodCameraDistance = resolveBoundaryLodCameraDistance({
        cameraDistance,
        interactionLod,
        isCountryFocus,
    });
    const debugBoundaryLod = useMemo(
        () => selectMapGeometryBoundaryLod(
            geometryCache?.boundaryLods || geometryOutlineCache?.boundaryLods,
            debugBoundaryLodCameraDistance,
        ),
        [debugBoundaryLodCameraDistance, geometryCache?.boundaryLods, geometryOutlineCache?.boundaryLods],
    );
    const debugBoundaryPositions = debugBoundaryLod?.positions
        || geometryCache?.boundaryPositions
        || geometryOutlineCache?.boundaryPositions;
    const activeGeometryCacheStage = geometryCache?.loadStage
        || geometryOutlineCache?.loadStage
        || (geometryCacheLoading || geometryOutlineCacheLoading ? 'loading' : 'runtime');
    renderStatsRef.current.mapRenders += 1;
    const animationQueueSignature = useMemo(
        () => buildAnimationQueueSignature(animationQueue),
        [animationQueue],
    );
    recordRenderReasons(renderDebugRef.current, {
        animationQueue,
        animationQueueSignature,
        cameraDistance,
        countryPanOffset,
        data: renderData,
        factions: renderData?.factions,
        geometryCache,
        interactionLod,
        isCountryFocus,
        isInteracting,
        mapDisplayTerritoryIds: renderData?.mapDisplayTerritoryIds,
        mapMode,
        playableTerritoryIds: renderData?.playableTerritoryIds,
        rotation,
        screenGameplayIcons,
        selectedTerritoryId,
        startView: renderData?.startView,
        territories: renderData?.territories,
        territoryCatalog,
        totalWarSandbox: renderData?.totalWarSandbox,
    });

    useEffect(() => {
        requestGeometryRenderCache?.({ legacyHeavyRenderCache: true });
    }, [requestGeometryRenderCache]);

    useEffect(() => {
        isCountryFocusRef.current = isCountryFocus;
    }, [isCountryFocus]);

    useEffect(() => {
        if (previousMapModeRef.current === mapMode) {
            return undefined;
        }

        previousMapModeRef.current = mapMode;
        if (isCountryFocus) {
            setIsMapModeTransitionLodActive(false);
            return undefined;
        }

        setIsMapModeTransitionLodActive(true);
        const timeoutId = window.setTimeout(() => {
            setIsMapModeTransitionLodActive(false);
        }, MAP_MODE_TRANSITION_LOD_MS);

        return () => {
            window.clearTimeout(timeoutId);
        };
    }, [isCountryFocus, mapMode]);

    useEffect(() => {
        rotateCallbackRef.current = rotateBy;
    }, [rotateBy]);

    useEffect(() => {
        cameraDistanceRef.current = cameraDistance;
    }, [cameraDistance]);

    const activateInteractionLod = useCallback(() => {
        setMapInteractionClockSuspended(true);
        if (!interactionActiveRef.current) {
            interactionActiveRef.current = true;
            setIsInteractionLodActive(true);
        }
    }, []);

    const deactivateInteractionLod = useCallback(() => {
        setMapInteractionClockSuspended(false);
        interactionActiveRef.current = false;
        setIsInteractionLodActive(false);
    }, []);

    useEffect(() => () => {
        setMapInteractionClockSuspended(false);
    }, []);

    useEffect(() => {
        const startView = renderData?.startView;
        const viewKey = [
            renderData?.turnSeed || 'no-seed',
            startView?.scope || 'WORLD',
            startView?.countryName || '',
            Number.isFinite(startView?.longitude) ? startView.longitude.toFixed(3) : '',
            Number.isFinite(startView?.latitude) ? startView.latitude.toFixed(3) : '',
        ].join('|');

        if (!startView || appliedStartViewKeyRef.current === viewKey) {
            return;
        }

        appliedStartViewKeyRef.current = viewKey;
        if (
            startView.scope === 'COUNTRY'
            && Number.isFinite(startView.longitude)
            && Number.isFinite(startView.latitude)
        ) {
            focusOnLonLat(startView.longitude, startView.latitude);
            viewDefaultCameraDistanceRef.current = COUNTRY_START_CAMERA_DISTANCE;
            setCountryPanOffset({ x: 0, y: 0 });
            setCameraDistance(COUNTRY_START_CAMERA_DISTANCE);
            return;
        }

        viewDefaultCameraDistanceRef.current = CAMERA_DISTANCE_DEFAULT;
        setCountryPanOffset({ x: 0, y: 0 });
        setCameraDistance(CAMERA_DISTANCE_DEFAULT);
    }, [focusOnLonLat, renderData?.startView, renderData?.turnSeed]);

    const adjustZoomPercent = useCallback((deltaPercent) => {
        setCameraDistance((currentDistance) => {
            const currentZoom = getZoomPercent(currentDistance);
            return getCameraDistanceForZoomPercent(currentZoom + deltaPercent);
        });
    }, []);

    const resetCameraDistance = useCallback(() => {
        setCountryPanOffset({ x: 0, y: 0 });
        setCameraDistance(viewDefaultCameraDistanceRef.current);
    }, []);
    const togglePerformanceOverlay = useCallback(() => {
        setIsPerformanceOverlayVisible((currentValue) => !currentValue);
    }, []);

    const adjustCountryPan = useCallback((deltaX, deltaY) => {
        const rect = containerRef.current?.getBoundingClientRect?.();
        const viewportWidth = rect?.width || window.innerWidth || 1440;
        const viewportHeight = rect?.height || window.innerHeight || 900;
        const zoomPercent = getZoomPercent(cameraDistanceRef.current);
        setCountryPanOffset((currentOffset) => ({
            x: clampCountryPanOffset(currentOffset.x + deltaX, 'x', zoomPercent, viewportWidth, viewportHeight),
            y: clampCountryPanOffset(currentOffset.y + deltaY, 'y', zoomPercent, viewportWidth, viewportHeight),
        }));
    }, []);

    const handleActionAnimationComplete = useCallback((queueKey) => {
        if (queueKey) {
            dispatch(animationCompleted(queueKey));
        }
    }, [dispatch]);
    const handleCanvasPointerMissed = useCallback(() => {
        if (!pointerStateRef.current.hasDragged) {
            dispatch(territorySelected(null));
        }
    }, [dispatch]);
    const handleScreenGameplayIconsChange = useCallback((icons) => {
        setScreenGameplayIcons(icons);
    }, []);

    useEffect(() => {
        if (!isCountryFocus && screenGameplayIcons.length > 0) {
            setScreenGameplayIcons([]);
        }
    }, [isCountryFocus, screenGameplayIcons.length]);

    useEffect(() => {
        adjustZoomPercentRef.current = adjustZoomPercent;
    }, [adjustZoomPercent]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return undefined;
        }

        const handleNativeWheel = (event) => {
            event.preventDefault();
            adjustZoomPercentRef.current?.(-event.deltaY * WHEEL_ZOOM_PERCENT_STEP);
        };

        container.addEventListener('wheel', handleNativeWheel, { passive: false });

        return () => {
            container.removeEventListener('wheel', handleNativeWheel);
        };
    }, []);

    useEffect(() => {
        const handlePointerMove = (event) => {
            const activePointers = activePointersRef.current;
            if (activePointers.has(event.pointerId)) {
                activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            }

            const pinchDistance = getActivePointerDistance(activePointers);
            if (pinchDistance !== null) {
                activateInteractionLod();
                const pinchState = pinchStateRef.current;
                if (pinchState.distance === null) {
                    pinchState.distance = pinchDistance;
                    pinchState.cameraDistance = cameraDistanceRef.current;
                    pointerStateRef.current.hasDragged = true;
                    pointerStateRef.current.dragging = false;
                    return;
                }

                const distanceDelta = pinchDistance - pinchState.distance;
                setCameraDistance(getCameraDistanceForZoomPercent(
                    getZoomPercent(pinchState.cameraDistance) + distanceDelta * PINCH_ZOOM_PERCENT_STEP,
                ));
                pointerStateRef.current.hasDragged = true;
                return;
            }

            const pointerState = pointerStateRef.current;
            if (!pointerState.dragging) {
                return;
            }

            activateInteractionLod();

            const deltaX = event.clientX - pointerState.lastX;
            const deltaY = event.clientY - pointerState.lastY;
            if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
                pointerState.hasDragged = true;
            }

            if (isCountryFocusRef.current) {
                const dragSensitivity = resolveDragSensitivity(cameraDistanceRef.current);
                adjustCountryPan(deltaX * dragSensitivity, deltaY * dragSensitivity);
            } else {
                const dragSensitivity = resolveDragSensitivity(cameraDistanceRef.current);
                rotateCallbackRef.current?.(deltaX * dragSensitivity, deltaY * dragSensitivity);
            }
            pointerState.lastX = event.clientX;
            pointerState.lastY = event.clientY;
        };

        const handlePointerUp = (event) => {
            activePointersRef.current.delete(event.pointerId);
            if (activePointersRef.current.size < 2) {
                pinchStateRef.current = { distance: null, cameraDistance: cameraDistanceRef.current };
            }

            if (pointerStateRef.current.dragging && !isCountryFocusRef.current) {
                finishRotationInteraction?.();
            }

            pointerStateRef.current.dragging = false;
            deactivateInteractionLod();
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);

        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
        };
    }, [activateInteractionLod, adjustCountryPan, deactivateInteractionLod, finishRotationInteraction]);

    const handlePointerDown = (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) {
            return;
        }

        event.preventDefault();
        containerRef.current?.focus({ preventScroll: true });
        activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activePointersRef.current.size >= 2) {
            pinchStateRef.current = {
                distance: getActivePointerDistance(activePointersRef.current),
                cameraDistance: cameraDistanceRef.current,
            };
            pointerStateRef.current = {
                dragging: false,
                lastX: event.clientX,
                lastY: event.clientY,
                hasDragged: true,
            };
            activateInteractionLod();
            return;
        }

        pointerStateRef.current = {
            dragging: true,
            lastX: event.clientX,
            lastY: event.clientY,
            hasDragged: false,
        };
        if (!isCountryFocusRef.current) {
            beginRotationInteraction?.();
        }
        deactivateInteractionLod();
    };

    const handleKeyDown = (event) => {
        if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') {
            event.preventDefault();
            adjustZoomPercent(BUTTON_ZOOM_PERCENT_STEP);
        } else if (event.key === '-' || event.code === 'NumpadSubtract') {
            event.preventDefault();
            adjustZoomPercent(-BUTTON_ZOOM_PERCENT_STEP);
        } else if (event.key === '0' || event.code === 'Home') {
            event.preventDefault();
            resetCameraDistance();
        }
    };

    const cameraFov = resolveCameraFov(cameraDistance);
    const zoomPercent = getZoomPercent(cameraDistance);
    const allowedTerritoryIds = isCountryFocus ? renderData?.mapDisplayTerritoryIds : null;
    const screenIconProjectionSummary = useMemo(
        () => summarizeScreenIconProjection(screenGameplayIcons),
        [screenGameplayIcons],
    );
    const totalWarEntityGlyphSummary = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return totalWarEntityGlyphSummaryRef.current;
            }

            const nextSummary = summarizeTotalWarEntityGlyphs(renderData?.totalWarSandbox);
            totalWarEntityGlyphSummaryRef.current = nextSummary;
            return nextSummary;
        },
        [isWorldReducedInteractionLod, renderData?.totalWarSandbox],
    );
    const totalWarMarchTrailCount = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return totalWarMarchTrailCountRef.current;
            }

            const nextCount = summarizeTotalWarMarchTrailCount(renderData?.totalWarSandbox);
            totalWarMarchTrailCountRef.current = nextCount;
            return nextCount;
        },
        [isWorldReducedInteractionLod, renderData?.totalWarSandbox],
    );
    const totalWarConstructionSiteSummary = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return totalWarConstructionSiteSummaryRef.current;
            }

            const nextSummary = summarizeTotalWarConstructionSites(renderData?.totalWarSandbox);
            totalWarConstructionSiteSummaryRef.current = nextSummary;
            return nextSummary;
        },
        [isWorldReducedInteractionLod, renderData?.totalWarSandbox],
    );
    useEffect(() => {
        if (typeof window === 'undefined') {
            return undefined;
        }

        window.render_map_to_text = () => JSON.stringify({
            allowedTerritoryCount: Array.isArray(allowedTerritoryIds) ? allowedTerritoryIds.length : null,
            cameraDistance,
            cameraFov,
            countryPanOffset,
            geometryCacheLoading,
            geometryCacheStage: activeGeometryCacheStage,
            screenIconAnchorSampleCount: screenIconProjectionSummary.sampleCount,
            screenIconMaxAnchorDelta: screenIconProjectionSummary.maxAnchorDelta,
            renderedScreenIconCount: screenGameplayIcons.length,
            totalWarCombatEffectCount: renderData?.totalWarSandbox?.combatEvents?.recent?.length ?? 0,
            totalWarEntityGlyphs: totalWarEntityGlyphSummary,
            totalWarEntityCount: renderData?.totalWarSandbox?.entities?.byId
                ? Object.keys(renderData.totalWarSandbox.entities.byId).length
                : 0,
            totalWarMarchTrailCount,
            totalWarMarchTrailStyle: 'ribbon-arrow',
            totalWarConstructionSites: totalWarConstructionSiteSummary,
            rendersTotalWarCombatEffects: !isWorldReducedInteractionLod,
            rendersTotalWarConstructionSites: !isWorldReducedInteractionLod,
            rendersTotalWarEntities: !isWorldReducedInteractionLod,
            rendersTotalWarMarchTrails: !isWorldReducedInteractionLod,
            mapRenderCount: renderStatsRef.current.mapRenders,
            interactionLod,
            mapModeTransitionLodActive: isMapModeTransitionLod,
            performanceOverlayVisible: isPerformanceOverlayVisible,
            mapMode,
            renderMode: isCountryFocus ? 'country-focus' : 'world-globe',
            rendersActionPulse: !isCountryFocus && interactionLod !== 'reduced',
            rendersTypedActionEffects: !isWorldReducedInteractionLod,
            rendersFillMesh: shouldRenderDenseFillMesh,
            rendersCenterPoints: !isWorldReducedInteractionLod,
            rendersCapitalMarkers: !isWorldReducedInteractionLod,
            rendersGlobeBody: !isCountryFocus,
            rendersGpuGameplayIcons: !isCountryFocus && !isWorldReducedInteractionLod,
            usesScreenSpaceIcons: isCountryFocus,
            boundaryLodKey: debugBoundaryLod?.key ?? null,
            boundaryVertexCount: debugBoundaryPositions ? debugBoundaryPositions.length / 3 : null,
            boundaryInteractionStride: isWorldReducedInteractionLod ? INTERACTION_BOUNDARY_SEGMENT_STRIDE : 1,
            renderedBoundaryVertexCount: resolveRenderedBoundaryVertexCount(
                debugBoundaryPositions,
                isWorldReducedInteractionLod ? INTERACTION_BOUNDARY_SEGMENT_STRIDE : 1,
            ),
            fillTriangleCount: Array.isArray(geometryCache?.fillTerritoryIdsByTriangle)
                ? geometryCache.fillTerritoryIdsByTriangle.length
                : null,
            rendererInfo: rendererInfoRef.current,
            rendererDrawCalls: rendererInfoRef.current.drawCalls,
            rendererTriangles: rendererInfoRef.current.triangles,
            rendererLines: rendererInfoRef.current.lines,
            rendererPoints: rendererInfoRef.current.points,
            rendererGeometries: rendererInfoRef.current.geometries,
            rendererTextures: rendererInfoRef.current.textures,
            rendererPrograms: rendererInfoRef.current.programs,
            worldOverviewTexture: worldOverviewTextureInfoRef.current,
            rendersWorldOverviewTexture: worldOverviewTextureInfoRef.current.visible,
            worldOverviewTextureStrategy: worldOverviewTextureInfoRef.current.strategy,
            worldOverviewTexturePolygonTerritoryCount: worldOverviewTextureInfoRef.current.polygonTerritoryCount,
            worldOverviewTextureCentroidTerritoryCount: worldOverviewTextureInfoRef.current.centroidTerritoryCount,
            worldOverviewTextureTerritoryCount: worldOverviewTextureInfoRef.current.territoryCount,
            worldOverviewTextureSize: worldOverviewTextureInfoRef.current.width > 0
                ? `${worldOverviewTextureInfoRef.current.width}x${worldOverviewTextureInfoRef.current.height}`
                : null,
            canvasDpr: CANVAS_DPR,
            mapDisplayTerritoryCount: renderData?.mapDisplayTerritoryIds?.length,
            lastRenderReasons: renderDebugRef.current.lastReasons,
            renderReasonCounts: renderDebugRef.current.reasonCounts,
            rotation: getRotation?.() ?? rotation,
            rotationDrivenByRendererRef: true,
            selectedTerritoryId,
            zoomPercent,
            dragSensitivity: resolveDragSensitivity(cameraDistance),
        }, null, 2);

        return () => {
            delete window.render_map_to_text;
        };
    }, [activeGeometryCacheStage, allowedTerritoryIds, cameraDistance, cameraFov, countryPanOffset, debugBoundaryLod?.key, debugBoundaryPositions, geometryCache?.fillPositions, geometryCache?.fillTerritoryIdsByTriangle, geometryCacheLoading, getRotation, interactionLod, isCountryFocus, isMapModeTransitionLod, isPerformanceOverlayVisible, isWorldReducedInteractionLod, mapMode, renderData?.mapDisplayTerritoryIds?.length, renderData?.totalWarSandbox, rotation, screenGameplayIcons.length, screenIconProjectionSummary.maxAnchorDelta, screenIconProjectionSummary.sampleCount, selectedTerritoryId, shouldRenderDenseFillMesh, totalWarConstructionSiteSummary, totalWarEntityGlyphSummary, totalWarMarchTrailCount, zoomPercent]);

    const renderTerritoryCatalog = useMemo(
        () => buildScopedTerritoryCatalog(
            territoryCatalog,
            renderData?.mapDisplayTerritoryIds || renderData?.playableTerritoryIds,
        ),
        [renderData?.mapDisplayTerritoryIds, renderData?.playableTerritoryIds, territoryCatalog],
    );
    const scopedGeometryCache = renderTerritoryCatalog === territoryCatalog ? geometryCache : null;
    const scopedGeometryOutlineCache = renderTerritoryCatalog === territoryCatalog ? geometryOutlineCache : null;
    const shouldDeferRuntimeGeometry = renderTerritoryCatalog === territoryCatalog
        && !scopedGeometryCache
        && !scopedGeometryOutlineCache
        && (geometryCacheLoading || geometryOutlineCacheLoading);

    if (!territoryCatalog) {
        return null;
    }

    return (
        <div
            ref={containerRef}
            aria-label={t('map.aria')}
            onPointerDown={handlePointerDown}
            onKeyDown={handleKeyDown}
            role="application"
            style={{ width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#050608', position: 'relative', touchAction: 'none' }}
            tabIndex={0}
        >
            <Canvas
                camera={CANVAS_CAMERA_CONFIG}
                dpr={CANVAS_DPR}
                frameloop="demand"
                gl={CANVAS_GL_OPTIONS}
                onPointerMissed={handleCanvasPointerMissed}
            >
                <CameraDistanceController cameraDistance={cameraDistance} />
                <GpuGlobeScene
                    data={renderData}
                    allowedTerritoryIds={allowedTerritoryIds}
                    cameraDistance={cameraDistance}
                    countryPanOffset={countryPanOffset}
                    interactionLod={interactionLod}
                    isCountryFocus={isCountryFocus}
                    isInteracting={isInteracting}
                    interactionActiveRef={interactionActiveRef}
                    mapMode={mapMode}
                    animationQueue={animationQueue}
                    onActionAnimationComplete={handleActionAnimationComplete}
                    onScreenGameplayIconsChange={handleScreenGameplayIconsChange}
                    onTerritoryClick={(territoryId) => {
                        if (!pointerStateRef.current.hasDragged) {
                            dispatch(territorySelected(territoryId ?? null));
                        }
                    }}
                    onTerritoryHover={onTerritoryHover}
                    onTerritoryOut={onTerritoryOut}
                    rotation={rotation}
                    rendererInfoRef={rendererInfoRef}
                    selectedTerritoryId={selectedTerritoryId}
                    subscribeRotation={subscribeRotation}
                    geometryCache={scopedGeometryCache}
                    geometryOutlineCache={scopedGeometryOutlineCache}
                    shouldDeferRuntimeGeometry={shouldDeferRuntimeGeometry}
                    territoryCatalog={renderTerritoryCatalog}
                    worldOverviewTextureInfoRef={worldOverviewTextureInfoRef}
                />
            </Canvas>
            <GameplayIconOverlay
                hasTotalWarEntities={totalWarEntityGlyphSummary.total > 0}
                icons={screenGameplayIcons}
                interactionLod={interactionLod}
                isVisible={isCountryFocus}
            />
            <MapZoomControls
                isPerformanceOverlayVisible={isPerformanceOverlayVisible}
                onTogglePerformanceOverlay={togglePerformanceOverlay}
                onReset={resetCameraDistance}
                onZoomIn={() => adjustZoomPercent(BUTTON_ZOOM_PERCENT_STEP)}
                onZoomOut={() => adjustZoomPercent(-BUTTON_ZOOM_PERCENT_STEP)}
                t={t}
                zoomPercent={zoomPercent}
            />
            {isPerformanceOverlayVisible ? (
                <PerformanceOverlay
                    boundaryLodKey={debugBoundaryLod?.key ?? null}
                    boundaryVertexCount={debugBoundaryPositions ? debugBoundaryPositions.length / 3 : null}
                    fillTriangleCount={Array.isArray(geometryCache?.fillTerritoryIdsByTriangle)
                        ? geometryCache.fillTerritoryIdsByTriangle.length
                        : null}
                    interactionLod={interactionLod}
                    isMapModeTransitionLod={isMapModeTransitionLod}
                    mapMode={mapMode}
                    rendererInfoRef={rendererInfoRef}
                    rendersCapitalMarkers={!isWorldReducedInteractionLod}
                    rendersCenterPoints={!isWorldReducedInteractionLod}
                    rendersFillMesh={shouldRenderDenseFillMesh}
                    rendersGpuGameplayIcons={!isCountryFocus && !isWorldReducedInteractionLod}
                    rendersTotalWarEntities={!isWorldReducedInteractionLod}
                    t={t}
                />
            ) : null}
        </div>
    );
};

export default React.memo(GpuGlobeMap);
