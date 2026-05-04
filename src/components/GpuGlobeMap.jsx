import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import CellTowerIcon from '@mui/icons-material/CellTower';
import FactoryIcon from '@mui/icons-material/Factory';
import GppGoodIcon from '@mui/icons-material/GppGood';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, Vector3 } from 'three';
import { useDispatch, useSelector } from 'react-redux';
import { useTerritoryGeometryContext } from '../context/TerritoryGeometryContext';
import { useI18n } from '../i18n/I18nContext.jsx';
import { selectAnimationQueue, selectMapMode } from '../store/selectors';
import { animationCompleted, territorySelected } from '../store/gameSlice';
import {
    buildGpuGlobeGeometry,
    writeCenterColorBuffer,
} from '../three/globeGeometry';
import {
    buildStableGlobeFillGeometry,
    writeFillColorBuffer,
} from '../three/globeFillPreprocess.js';
import {
    buildActionAnimationDescriptors,
    buildCapitalMarkerDescriptors,
    buildGameplayIconDescriptors,
} from '../three/globeGameplayLayers.js';
import { selectMapGeometryBoundaryLod } from '../game/mapGeometryCache.js';
import { vector3ToLonLat } from '../three/globeMath.js';
import {
    buildGlobePickingIndex,
    hydrateGlobePickingIndexFromBucketCache,
    pickTerritoryIdByLonLat,
} from '../three/globePickingIndex.js';

const CAMERA_DISTANCE_LEGACY_MIN = 1.22;
const CAMERA_DISTANCE_MIN = 1.12;
const CAMERA_DISTANCE_MAX = 5.2;
const CAMERA_DISTANCE_DEFAULT = 2.85;
const COUNTRY_START_CAMERA_DISTANCE = 1.48;
const CAMERA_FOV_DEFAULT = 42;
const CAMERA_FOV_MAX_ZOOM = 30;
const BUTTON_ZOOM_PERCENT_STEP = 10;
const WHEEL_ZOOM_PERCENT_STEP = 0.025;
const PINCH_ZOOM_PERCENT_STEP = 0.08;
const DEG_TO_RAD = Math.PI / 180;
const COUNTRY_PAN_LIMIT_MIN_X = 720;
const COUNTRY_PAN_LIMIT_MIN_Y = 520;
const COUNTRY_PAN_DEPTH_MIN = 0.42;
const COUNTRY_SCREEN_ICON_SURFACE_RADIUS = 1.018;
const CENTER_POINT_PIXEL_SIZE = 3.25;
const CENTER_POINT_INTERACTING_PIXEL_SIZE = 2.4;
const SCREEN_ICON_EDGE_PADDING = 18;
const CANVAS_DPR = [1, 2];
const CANVAS_GL_OPTIONS = { antialias: true, alpha: false, powerPreference: 'high-performance' };
const CANVAS_CAMERA_CONFIG = { position: [0, 0, CAMERA_DISTANCE_DEFAULT], fov: CAMERA_FOV_DEFAULT, near: 0.025, far: 20 };
const SPHERE_GEOMETRY_ARGS = [1, 96, 64];

const GAMEPLAY_OVERLAY_ICON_COMPONENTS = {
    cyber: CellTowerIcon,
    defense: GppGoodIcon,
    industry: FactoryIcon,
    military: MilitaryTechIcon,
    supply: WarningAmberIcon,
};

const ROUND_POINT_VERTEX_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uPointSize;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.18, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = uPointSize;
}
`;

const ROUND_POINT_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uOpacity;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float alpha = 1.0 - smoothstep(0.36, 0.5, distanceFromCenter);

    if (alpha <= 0.01) {
        discard;
    }

    gl_FragColor = vec4(vColor, alpha * uOpacity * vFacing);
}
`;

const CAPITAL_BADGE_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uOpacity;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float outerAlpha = 1.0 - smoothstep(0.46, 0.5, distanceFromCenter);
    float ringAlpha = smoothstep(0.29, 0.38, distanceFromCenter) * outerAlpha;
    float coreAlpha = 1.0 - smoothstep(0.09, 0.18, distanceFromCenter);
    float alpha = max(ringAlpha * 0.95, coreAlpha);

    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vColor, vec3(1.0), coreAlpha);
    gl_FragColor = vec4(finalColor, alpha * uOpacity * vFacing);
}
`;

const CAPITAL_BADGE_VERTEX_SHADER = `
attribute float markerSize;
varying vec3 vColor;
varying float vFacing;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = markerSize;
}
`;

const GAMEPLAY_ICON_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vIconKind;
varying float vFacing;
uniform float uOpacity;

float boxShape(vec2 p, vec2 size) {
    vec2 distanceToEdge = abs(p) - size;
    return 1.0 - smoothstep(0.0, 0.075, max(distanceToEdge.x, distanceToEdge.y));
}

float diamondShape(vec2 p, float size) {
    return 1.0 - smoothstep(size, size + 0.08, abs(p.x) + abs(p.y));
}

float circleShape(vec2 p, float radius) {
    return 1.0 - smoothstep(radius, radius + 0.065, length(p));
}

void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float backplate = circleShape(p, 0.82) * 0.24;
    float shape = 0.0;
    float highlight = 0.0;

    if (vIconKind < 0.5) {
        float body = step(abs(p.x), 0.54 - p.y * 0.28) * step(-0.48, p.y) * step(p.y, 0.56);
        float base = boxShape(p - vec2(0.0, -0.38), vec2(0.36, 0.1));
        shape = max(body, base);
        highlight = circleShape(p - vec2(0.0, 0.1), 0.16);
    } else if (vIconKind < 1.5) {
        shape = boxShape(p, vec2(0.48, 0.48));
        float cut = boxShape(p, vec2(0.24, 0.24));
        highlight = max(boxShape(p - vec2(-0.19, -0.19), vec2(0.09, 0.09)), cut * 0.48);
    } else if (vIconKind < 2.5) {
        shape = diamondShape(p, 0.62);
        highlight = diamondShape(p, 0.32) * 0.78;
    } else if (vIconKind < 3.5) {
        shape = max(boxShape(p, vec2(0.15, 0.58)), boxShape(p, vec2(0.58, 0.15)));
        highlight = circleShape(p, 0.18);
    } else {
        float ringOuter = circleShape(p, 0.58);
        float ringInner = circleShape(p, 0.34);
        shape = max(ringOuter * (1.0 - ringInner * 0.82), boxShape(p, vec2(0.1, 0.1)));
        highlight = circleShape(p, 0.15);
    }

    float alpha = max(backplate, shape);
    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vec3(0.02, 0.05, 0.08), vColor, shape);
    finalColor = mix(finalColor, vec3(1.0), highlight * 0.5);
    gl_FragColor = vec4(finalColor, alpha * uOpacity * vFacing);
}
`;

const GAMEPLAY_ICON_VERTEX_SHADER = `
attribute float iconSize;
attribute float iconKindCode;
varying vec3 vColor;
varying float vIconKind;
varying float vFacing;

void main() {
    vColor = color;
    vIconKind = iconKindCode;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = iconSize;
}
`;

const ACTION_PULSE_VERTEX_SHADER = `
varying vec3 vColor;
uniform float uPointSize;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = uPointSize;
}
`;

const ACTION_PULSE_FRAGMENT_SHADER = `
varying vec3 vColor;
uniform float uOpacity;
uniform float uProgress;
uniform float uEffectCode;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float angle = atan(point.y, point.x);
    float ringRadius = mix(0.12, 0.46, uProgress);
    float ringWidth = uEffectCode < 0.5 ? 0.085 : 0.055;
    float ring = 1.0 - smoothstep(0.025, ringWidth, abs(distanceFromCenter - ringRadius));
    float core = (1.0 - smoothstep(0.04, 0.16, distanceFromCenter)) * (1.0 - uProgress * 0.55);
    float sweep = 1.0 - smoothstep(0.0, 0.34, abs(sin(angle - uProgress * 6.2831853)));
    float stealth = (1.0 - smoothstep(0.018, 0.05, abs(distanceFromCenter - mix(0.22, 0.44, uProgress)))) * 0.58;
    float construct = max(
        1.0 - smoothstep(0.04, 0.09, abs(abs(point.x) - ringRadius)),
        1.0 - smoothstep(0.04, 0.09, abs(abs(point.y) - ringRadius))
    ) * (1.0 - smoothstep(0.46, 0.5, distanceFromCenter));
    float cyber = ring * (0.68 + 0.32 * sin(angle * 9.0 + uProgress * 18.0));
    float outerFade = 1.0 - smoothstep(0.47, 0.5, distanceFromCenter);
    float effect = ring;

    if (uEffectCode > 0.5 && uEffectCode < 1.5) {
        effect = max(ring * 0.62, sweep * smoothstep(0.04, 0.42, distanceFromCenter));
    } else if (uEffectCode > 1.5 && uEffectCode < 2.5) {
        effect = stealth;
        core *= 0.36;
    } else if (uEffectCode > 3.5 && uEffectCode < 4.5) {
        effect = construct;
    } else if (uEffectCode > 4.5 && uEffectCode < 5.5) {
        effect = max(ring * 0.76, core * 0.48);
    } else if (uEffectCode > 5.5 && uEffectCode < 6.5) {
        effect = max(ring * 0.52, construct * 0.74);
    } else if (uEffectCode > 6.5) {
        effect = cyber;
    }

    float alpha = max(effect * outerFade * (1.0 - uProgress * 0.28), core);

    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vColor, vec3(1.0), core * 0.82);
    gl_FragColor = vec4(finalColor, alpha * uOpacity);
}
`;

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
    const pointerStateRef = useRef({ dragging: false, lastX: 0, lastY: 0, hasDragged: false });
    const [cameraDistance, setCameraDistance] = useState(CAMERA_DISTANCE_DEFAULT);
    const [countryPanOffset, setCountryPanOffset] = useState({ x: 0, y: 0 });
    const [screenGameplayIcons, setScreenGameplayIcons] = useState([]);
    const { geometryCache, territoryCatalog, focusOnLonLat, rotation, rotateBy, isInteracting } = useTerritoryGeometryContext();
    const mapMode = useSelector(selectMapMode);
    const animationQueue = useSelector(selectAnimationQueue, areAnimationQueuesEqual);
    const selectedTerritoryId = useSelector(state => state.game.view.selectedTerritory);
    const dispatch = useDispatch();
    const { t } = useI18n();
    const isCountryFocus = data?.startView?.scope === 'COUNTRY';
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
        data,
        factions: data?.factions,
        geometryCache,
        isCountryFocus,
        mapDisplayTerritoryIds: data?.mapDisplayTerritoryIds,
        mapMode,
        playableTerritoryIds: data?.playableTerritoryIds,
        rotation,
        screenGameplayIcons,
        selectedTerritoryId,
        startView: data?.startView,
        territories: data?.territories,
        territoryCatalog,
    });

    useEffect(() => {
        isCountryFocusRef.current = isCountryFocus;
    }, [isCountryFocus]);

    useEffect(() => {
        rotateCallbackRef.current = rotateBy;
    }, [rotateBy]);

    useEffect(() => {
        cameraDistanceRef.current = cameraDistance;
    }, [cameraDistance]);

    useEffect(() => {
        const startView = data?.startView;
        const viewKey = [
            data?.turnSeed || 'no-seed',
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
    }, [data?.startView, data?.turnSeed, focusOnLonLat]);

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

            const deltaX = event.clientX - pointerState.lastX;
            const deltaY = event.clientY - pointerState.lastY;
            if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
                pointerState.hasDragged = true;
            }

            if (isCountryFocusRef.current) {
                adjustCountryPan(deltaX, deltaY);
            } else {
                rotateCallbackRef.current?.(deltaX, deltaY);
            }
            pointerState.lastX = event.clientX;
            pointerState.lastY = event.clientY;
        };

        const handlePointerUp = (event) => {
            activePointersRef.current.delete(event.pointerId);
            if (activePointersRef.current.size < 2) {
                pinchStateRef.current = { distance: null, cameraDistance: cameraDistanceRef.current };
            }

            pointerStateRef.current.dragging = false;
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);

        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
        };
    }, [adjustCountryPan]);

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
            return;
        }

        pointerStateRef.current = {
            dragging: true,
            lastX: event.clientX,
            lastY: event.clientY,
            hasDragged: false,
        };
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
    const allowedTerritoryIds = isCountryFocus ? data?.mapDisplayTerritoryIds : null;
    const screenIconProjectionSummary = useMemo(
        () => summarizeScreenIconProjection(screenGameplayIcons),
        [screenGameplayIcons],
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
            screenIconAnchorSampleCount: screenIconProjectionSummary.sampleCount,
            screenIconMaxAnchorDelta: screenIconProjectionSummary.maxAnchorDelta,
            renderedScreenIconCount: screenGameplayIcons.length,
            mapRenderCount: renderStatsRef.current.mapRenders,
            renderMode: isCountryFocus ? 'country-focus' : 'world-globe',
            rendersActionPulse: !isCountryFocus,
            rendersTypedActionEffects: true,
            rendersGlobeBody: !isCountryFocus,
            rendersGpuGameplayIcons: !isCountryFocus,
            usesScreenSpaceIcons: isCountryFocus,
            mapDisplayTerritoryCount: data?.mapDisplayTerritoryIds?.length,
            lastRenderReasons: renderDebugRef.current.lastReasons,
            renderReasonCounts: renderDebugRef.current.reasonCounts,
            rotation,
            selectedTerritoryId,
            zoomPercent,
        }, null, 2);

        return () => {
            delete window.render_map_to_text;
        };
    }, [allowedTerritoryIds, cameraDistance, cameraFov, countryPanOffset, data?.mapDisplayTerritoryIds?.length, isCountryFocus, rotation, screenGameplayIcons.length, screenIconProjectionSummary.maxAnchorDelta, screenIconProjectionSummary.sampleCount, selectedTerritoryId, zoomPercent]);

    const renderTerritoryCatalog = useMemo(
        () => buildScopedTerritoryCatalog(
            territoryCatalog,
            data?.mapDisplayTerritoryIds || data?.playableTerritoryIds,
        ),
        [data?.mapDisplayTerritoryIds, data?.playableTerritoryIds, territoryCatalog],
    );
    const scopedGeometryCache = renderTerritoryCatalog === territoryCatalog ? geometryCache : null;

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
            style={{ width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#050608', touchAction: 'none' }}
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
                    data={data}
                    allowedTerritoryIds={allowedTerritoryIds}
                    cameraDistance={cameraDistance}
                    countryPanOffset={countryPanOffset}
                    isCountryFocus={isCountryFocus}
                    isInteracting={isInteracting}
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
                    selectedTerritoryId={selectedTerritoryId}
                    geometryCache={scopedGeometryCache}
                    territoryCatalog={renderTerritoryCatalog}
                />
            </Canvas>
            <GameplayIconOverlay icons={screenGameplayIcons} isVisible={isCountryFocus} />
            <MapZoomControls
                onReset={resetCameraDistance}
                onZoomIn={() => adjustZoomPercent(BUTTON_ZOOM_PERCENT_STEP)}
                onZoomOut={() => adjustZoomPercent(-BUTTON_ZOOM_PERCENT_STEP)}
                t={t}
                zoomPercent={zoomPercent}
            />
        </div>
    );
};

const CameraDistanceController = ({ cameraDistance }) => {
    const { camera, invalidate } = useThree();

    useEffect(() => {
        camera.position.set(0, 0, cameraDistance);
        camera.fov = resolveCameraFov(cameraDistance);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        invalidate();
    }, [camera, cameraDistance, invalidate]);

    return null;
};

const MapZoomControls = ({ onReset, onZoomIn, onZoomOut, t, zoomPercent }) => (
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
    </Box>
);

const GameplayIconOverlay = React.memo(({ icons, isVisible }) => {
    if (!isVisible || icons.length === 0) {
        return null;
    }

    return (
        <Box className="game-map-icon-overlay" aria-hidden="true">
            {icons.map((icon) => {
                const IconComponent = GAMEPLAY_OVERLAY_ICON_COMPONENTS[icon.iconKind] || CellTowerIcon;
                return (
                    <Box
                        className={`game-map-screen-icon game-map-screen-icon--${icon.iconKind}`}
                        key={icon.id}
                        sx={{
                            '--icon-color': icon.color,
                            left: `${icon.x}px`,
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

function areAnimationQueuesEqual(left = [], right = []) {
    if (left === right) {
        return true;
    }

    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
        return false;
    }

    for (let index = 0; index < left.length; index += 1) {
        const leftItem = left[index] || {};
        const rightItem = right[index] || {};
        if (
            leftItem.key !== rightItem.key
            || leftItem.type !== rightItem.type
            || leftItem.factionId !== rightItem.factionId
            || leftItem.from !== rightItem.from
            || leftItem.to !== rightItem.to
            || leftItem.target !== rightItem.target
            || leftItem.fromTerritoryId !== rightItem.fromTerritoryId
            || leftItem.toTerritoryId !== rightItem.toTerritoryId
            || leftItem.targetTerritoryId !== rightItem.targetTerritoryId
        ) {
            return false;
        }
    }

    return true;
}

function buildAnimationQueueSignature(queue = []) {
    if (!Array.isArray(queue) || queue.length === 0) {
        return '';
    }

    return queue.map((item) => [
        item?.key ?? '',
        item?.type ?? '',
        item?.factionId ?? '',
        item?.from ?? item?.fromTerritoryId ?? '',
        item?.to ?? item?.target ?? item?.toTerritoryId ?? item?.targetTerritoryId ?? '',
        item?.durationMs ?? '',
    ].join(':')).join('|');
}

function recordRenderReasons(debugState, nextInputs) {
    const previous = debugState.previous;
    if (!previous) {
        debugState.previous = nextInputs;
        return;
    }

    const reasons = Object.keys(nextInputs).filter((key) => previous[key] !== nextInputs[key]);
    debugState.lastReasons = reasons.length > 0 ? reasons : ['unknown'];
    debugState.previous = nextInputs;
    debugState.reasonCounts = {
        ...debugState.reasonCounts,
    };
    debugState.lastReasons.forEach((reason) => {
        debugState.reasonCounts[reason] = (debugState.reasonCounts[reason] || 0) + 1;
    });
}

const GpuGlobeScene = ({
    allowedTerritoryIds,
    animationQueue,
    cameraDistance,
    countryPanOffset,
    data,
    isCountryFocus,
    isInteracting,
    mapMode,
    onActionAnimationComplete,
    onScreenGameplayIconsChange,
    onTerritoryClick,
    onTerritoryHover,
    onTerritoryOut,
    rotation,
    selectedTerritoryId,
    geometryCache,
    territoryCatalog,
}) => {
    const groupRef = useRef(null);
    const hoveredTerritoryRef = useRef(null);
    const latestMapDataRef = useRef({ factions: null, territories: null });
    const projectedIconSignatureRef = useRef('');
    const anchorProjectionVectorRef = useRef(new Vector3());
    const pickingLocalPointRef = useRef(new Vector3());
    const projectionVectorRef = useRef(new Vector3());
    const { camera, gl, invalidate, size } = useThree();
    const pixelRatio = gl.getPixelRatio();
    const boundaryLod = useMemo(
        () => selectMapGeometryBoundaryLod(geometryCache?.boundaryLods, cameraDistance),
        [cameraDistance, geometryCache?.boundaryLods],
    );
    const globeGeometry = useMemo(() => {
        if (geometryCache) {
            return {
                boundaryPositions: boundaryLod?.positions || geometryCache.boundaryPositions,
                centerPositions: geometryCache.centerPositions,
                centerTerritoryIds: geometryCache.centerTerritoryIds,
                meta: boundaryLod?.meta?.globe || geometryCache.meta?.globe || {},
            };
        }

        return buildGpuGlobeGeometry(territoryCatalog);
    }, [boundaryLod, geometryCache, territoryCatalog]);
    const territoryAnchorsById = useMemo(
        () => buildTerritoryAnchorMap(globeGeometry.centerTerritoryIds, globeGeometry.centerPositions),
        [globeGeometry.centerPositions, globeGeometry.centerTerritoryIds],
    );
    const pickingIndex = useMemo(
        () => {
            if (geometryCache?.pickingBucketCache) {
                try {
                    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
                    const cachedPickingIndex = hydrateGlobePickingIndexFromBucketCache(
                        territoryCatalog,
                        geometryCache.pickingBucketCache,
                    );
                    if (startedAt > 0) {
                        const durationMs = Math.round(performance.now() - startedAt);
                        console.info(`Hydrated cached globe picking buckets in ${durationMs}ms`);
                    }

                    return cachedPickingIndex;
                } catch (error) {
                    console.warn(`Cached globe picking buckets are unavailable, falling back to runtime build: ${error.message}`);
                }
            }

            const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
            const runtimePickingIndex = buildGlobePickingIndex(territoryCatalog);
            if (startedAt > 0) {
                const durationMs = Math.round(performance.now() - startedAt);
                console.info(`Built runtime globe picking index in ${durationMs}ms`);
            }

            return runtimePickingIndex;
        },
        [geometryCache?.pickingBucketCache, territoryCatalog],
    );
    const fillMeshData = useMemo(() => {
        if (geometryCache) {
            return {
                meta: geometryCache.meta?.fill || {},
                positions: geometryCache.fillPositions,
                territoryIdsByTriangle: geometryCache.fillTerritoryIdsByTriangle,
            };
        }

        return buildStableGlobeFillGeometry(territoryCatalog);
    }, [geometryCache, territoryCatalog]);
    latestMapDataRef.current = {
        factions: data?.factions,
        territories: data?.territories,
    };
    const territoryVisualSignature = useMemo(
        () => buildTerritoryVisualSignature(data?.territories, data?.factions, mapMode, selectedTerritoryId),
        [data?.factions, data?.territories, mapMode, selectedTerritoryId],
    );
    const capitalMarkerSignature = useMemo(
        () => buildCapitalMarkerSignature(data?.territories, data?.factions),
        [data?.factions, data?.territories],
    );
    const gameplayIconSignature = useMemo(
        () => buildGameplayIconSignature(data?.territories, data?.factions, mapMode),
        [data?.factions, data?.territories, mapMode],
    );
    const capitalMarkers = useMemo(
        () => {
            void capitalMarkerSignature;
            return buildCapitalMarkerDescriptors(
                latestMapDataRef.current.territories,
                latestMapDataRef.current.factions,
                territoryCatalog,
                {
                    allowedTerritoryIds,
                    anchorsByTerritoryId: territoryAnchorsById,
                    markerRadius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS : undefined,
                    preserveAnchorRadius: isCountryFocus,
                },
            );
        },
        [allowedTerritoryIds, capitalMarkerSignature, isCountryFocus, territoryAnchorsById, territoryCatalog],
    );
    const actionAnimations = useMemo(
        () => buildActionAnimationDescriptors(
            animationQueue,
            latestMapDataRef.current.territories,
            latestMapDataRef.current.factions,
            territoryCatalog,
            {
                allowedTerritoryIds,
                anchorsByTerritoryId: territoryAnchorsById,
                preserveAnchorRadius: isCountryFocus,
                radius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS : undefined,
            },
        ),
        [allowedTerritoryIds, animationQueue, isCountryFocus, territoryAnchorsById, territoryCatalog],
    );
    const gameplayIcons = useMemo(
        () => {
            void gameplayIconSignature;
            return buildGameplayIconDescriptors(
                latestMapDataRef.current.territories,
                latestMapDataRef.current.factions,
                territoryCatalog,
                {
                    allowedTerritoryIds,
                    anchorsByTerritoryId: territoryAnchorsById,
                    mapMode,
                    preserveAnchorRadius: isCountryFocus,
                    radius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS : undefined,
                },
            );
        },
        [allowedTerritoryIds, gameplayIconSignature, isCountryFocus, mapMode, territoryAnchorsById, territoryCatalog],
    );
    const renderableActionKeys = useMemo(
        () => new Set(actionAnimations.map((animation) => animation.queueKey).filter(Boolean)),
        [actionAnimations],
    );
    const boundaryGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(globeGeometry.boundaryPositions, 3));
        return geometry;
    }, [globeGeometry.boundaryPositions]);
    const fillGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(fillMeshData.positions, 3));
        geometry.computeVertexNormals();
        return geometry;
    }, [fillMeshData.positions]);
    const centerGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(globeGeometry.centerPositions, 3));
        return geometry;
    }, [globeGeometry.centerPositions]);
    const fillColorAttribute = useMemo(
        () => new BufferAttribute(new Float32Array(fillMeshData.territoryIdsByTriangle.length * 9), 3),
        [fillMeshData.territoryIdsByTriangle],
    );
    const centerColorAttribute = useMemo(
        () => new BufferAttribute(new Float32Array(globeGeometry.centerTerritoryIds.length * 3), 3),
        [globeGeometry.centerTerritoryIds],
    );
    useEffect(() => {
        fillGeometry.setAttribute('color', fillColorAttribute);
    }, [fillColorAttribute, fillGeometry]);
    useEffect(() => {
        centerGeometry.setAttribute('color', centerColorAttribute);
    }, [centerColorAttribute, centerGeometry]);
    useEffect(() => {
        const { factions, territories } = latestMapDataRef.current;
        writeFillColorBuffer(
            fillColorAttribute.array,
            fillMeshData.territoryIdsByTriangle,
            territories,
            factions,
                mapMode,
                selectedTerritoryId,
            );
        fillColorAttribute.needsUpdate = true;
        invalidate();
    }, [
        fillColorAttribute,
        fillMeshData.territoryIdsByTriangle,
        invalidate,
        mapMode,
        selectedTerritoryId,
        territoryVisualSignature,
    ]);
    useEffect(() => {
        const { factions, territories } = latestMapDataRef.current;
        writeCenterColorBuffer(
            centerColorAttribute.array,
            globeGeometry.centerTerritoryIds,
            territories,
            factions,
            mapMode,
            selectedTerritoryId,
        );
        centerColorAttribute.needsUpdate = true;
        invalidate();
    }, [
        centerColorAttribute,
        globeGeometry.centerTerritoryIds,
        invalidate,
        mapMode,
        selectedTerritoryId,
        territoryVisualSignature,
    ]);

    useEffect(() => () => {
        boundaryGeometry.dispose();
        fillGeometry.dispose();
        centerGeometry.dispose();
    }, [boundaryGeometry, fillGeometry, centerGeometry]);

    const eulerRotation = useMemo(
        () => [
            -rotation[1] * DEG_TO_RAD,
            rotation[0] * DEG_TO_RAD,
            rotation[2] * DEG_TO_RAD,
        ],
        [rotation],
    );
    const countryPanPosition = useMemo(() => {
        if (!isCountryFocus) {
            return [0, 0, 0];
        }

        const cameraFov = Number.isFinite(camera.fov) ? camera.fov : 42;
        const countrySurfaceDepth = Math.max(COUNTRY_PAN_DEPTH_MIN, cameraDistance - 1);
        const visibleHeight = 2 * countrySurfaceDepth * Math.tan((cameraFov * DEG_TO_RAD) / 2);
        const unitPerPixel = visibleHeight / Math.max(1, size.height || 1);

        return [
            (countryPanOffset?.x || 0) * unitPerPixel,
            -(countryPanOffset?.y || 0) * unitPerPixel,
            0,
        ];
    }, [camera.fov, cameraDistance, countryPanOffset?.x, countryPanOffset?.y, isCountryFocus, size.height]);
    useEffect(() => {
        invalidate();
    }, [
        actionAnimations,
        capitalMarkers,
        countryPanPosition,
        eulerRotation,
        gameplayIcons,
        invalidate,
        isInteracting,
        mapMode,
        selectedTerritoryId,
    ]);

    useEffect(() => {
        (animationQueue || []).forEach((animation) => {
            if (animation?.key && !renderableActionKeys.has(animation.key)) {
                onActionAnimationComplete?.(animation.key);
            }
        });
    }, [animationQueue, onActionAnimationComplete, renderableActionKeys]);

    useEffect(() => {
        if (!isCountryFocus) {
            projectedIconSignatureRef.current = '';
            onScreenGameplayIconsChange?.([]);
        }
    }, [isCountryFocus, onScreenGameplayIconsChange]);

    useFrame(() => {
        if (!isCountryFocus || !groupRef.current || !onScreenGameplayIconsChange) {
            return;
        }

        const projectedIcons = [];
        const projectedSignatureParts = [];
        const canvasWidth = Math.max(1, size.width || 1);
        const canvasHeight = Math.max(1, size.height || 1);
        const vector = projectionVectorRef.current;
        const anchorVector = anchorProjectionVectorRef.current;

        groupRef.current.updateWorldMatrix(true, false);

        gameplayIcons.forEach((icon) => {
            vector.fromArray(icon.position);
            groupRef.current.localToWorld(vector);
            vector.project(camera);

            if (vector.z < -1 || vector.z > 1) {
                return;
            }

            const x = (vector.x * 0.5 + 0.5) * canvasWidth;
            const y = (-vector.y * 0.5 + 0.5) * canvasHeight;
            if (
                x < -SCREEN_ICON_EDGE_PADDING
                || x > canvasWidth + SCREEN_ICON_EDGE_PADDING
                || y < -SCREEN_ICON_EDGE_PADDING
                || y > canvasHeight + SCREEN_ICON_EDGE_PADDING
            ) {
                return;
            }

            const roundedX = Math.round(x * 10) / 10;
            const roundedY = Math.round(y * 10) / 10;
            let anchorDelta = null;
            const anchor = territoryAnchorsById instanceof Map
                ? territoryAnchorsById.get(icon.territoryId)
                : territoryAnchorsById?.[icon.territoryId];
            if (anchor?.length >= 3) {
                anchorVector.fromArray(anchor);
                groupRef.current.localToWorld(anchorVector);
                anchorVector.project(camera);
                if (anchorVector.z >= -1 && anchorVector.z <= 1) {
                    const anchorX = (anchorVector.x * 0.5 + 0.5) * canvasWidth;
                    const anchorY = (-anchorVector.y * 0.5 + 0.5) * canvasHeight;
                    const roundedAnchorX = Math.round(anchorX * 10) / 10;
                    const roundedAnchorY = Math.round(anchorY * 10) / 10;
                    anchorDelta = Math.round(Math.hypot(roundedX - roundedAnchorX, roundedY - roundedAnchorY) * 10) / 10;
                }
            }
            projectedIcons.push({
                anchorDelta,
                color: icon.color,
                iconKind: icon.iconKind,
                id: icon.id,
                label: icon.label,
                priority: icon.priority,
                territoryId: icon.territoryId,
                x: roundedX,
                y: roundedY,
            });
            projectedSignatureParts.push(`${icon.id}:${roundedX}:${roundedY}:${anchorDelta ?? 'n'}`);
        });

        const nextSignature = projectedSignatureParts.join('|');
        if (projectedIconSignatureRef.current !== nextSignature) {
            projectedIconSignatureRef.current = nextSignature;
            onScreenGameplayIconsChange(projectedIcons);
        }
    });

    const pickTerritory = useCallback((event) => {
        if (!groupRef.current || !event.point) {
            return null;
        }

        const localPoint = groupRef.current.worldToLocal(pickingLocalPointRef.current.copy(event.point));
        const lonLat = vector3ToLonLat(localPoint);
        if (!lonLat) {
            return null;
        }

        return pickTerritoryIdByLonLat(lonLat.longitude, lonLat.latitude, pickingIndex);
    }, [pickingIndex]);

    const handlePointerMove = useCallback((event) => {
        event.stopPropagation();

        if (isInteracting) {
            if (hoveredTerritoryRef.current) {
                hoveredTerritoryRef.current = null;
                onTerritoryOut?.();
            }
            return;
        }

        const territoryId = pickTerritory(event);
        if (territoryId === hoveredTerritoryRef.current) {
            return;
        }

        hoveredTerritoryRef.current = territoryId;
        if (!territoryId) {
            onTerritoryOut?.();
            return;
        }

        const sourceEvent = event.nativeEvent || event.sourceEvent || {};
        onTerritoryHover?.({
            clientX: sourceEvent.clientX,
            clientY: sourceEvent.clientY,
        }, territoryId);
    }, [isInteracting, onTerritoryHover, onTerritoryOut, pickTerritory]);

    const handlePointerOut = useCallback(() => {
        hoveredTerritoryRef.current = null;
        onTerritoryOut?.();
    }, [onTerritoryOut]);

    const handleEmptySurfaceClick = useCallback((event) => {
        event.stopPropagation();
        onTerritoryClick?.(null);
    }, [onTerritoryClick]);

    const handleFillClick = useCallback((event) => {
        event.stopPropagation();
        const territoryId = fillMeshData.territoryIdsByTriangle[event.faceIndex];
        onTerritoryClick?.(territoryId ?? null);
    }, [fillMeshData.territoryIdsByTriangle, onTerritoryClick]);

    return (
        <>
            <ambientLight intensity={0.75} />
            <directionalLight position={[3, 2, 5]} intensity={1.35} />
            <group ref={groupRef} position={countryPanPosition} rotation={eulerRotation}>
                <mesh onClick={handleEmptySurfaceClick} onPointerMove={handlePointerMove} onPointerOut={handlePointerOut}>
                    <sphereGeometry args={SPHERE_GEOMETRY_ARGS} />
                    {isCountryFocus ? (
                        <meshBasicMaterial color="#000000" depthWrite={false} opacity={0} transparent />
                    ) : (
                        <meshStandardMaterial color={mapMode === 'CYBER' ? '#071724' : '#101a2a'} roughness={0.72} metalness={0.08} />
                    )}
                </mesh>
                <mesh geometry={fillGeometry} onClick={handleFillClick} onPointerMove={handlePointerMove} onPointerOut={handlePointerOut} renderOrder={1}>
                    <meshBasicMaterial
                        depthWrite={false}
                        opacity={mapMode === 'CYBER' ? 0.3 : 0.26}
                        polygonOffset
                        polygonOffsetFactor={-1}
                        side={DoubleSide}
                        transparent
                        vertexColors
                    />
                </mesh>
                {isCountryFocus ? null : (
                    <mesh scale={1.035}>
                        <sphereGeometry args={SPHERE_GEOMETRY_ARGS} />
                        <meshBasicMaterial color={mapMode === 'CYBER' ? '#0ee7ff' : '#73a9ff'} transparent opacity={0.055} side={BackSide} />
                    </mesh>
                )}
                <lineSegments geometry={boundaryGeometry}>
                    <lineBasicMaterial
                        color={mapMode === 'CYBER' ? '#36f1ff' : '#d2dded'}
                        opacity={isInteracting ? 0.42 : 0.74}
                        transparent
                    />
                </lineSegments>
                <CenterPointLayer
                    cameraDistance={cameraDistance}
                    geometry={centerGeometry}
                    isInteracting={isInteracting}
                    mapMode={mapMode}
                    pixelRatio={pixelRatio}
                />
                <CapitalMarkerLayer
                    isInteracting={isInteracting}
                    mapMode={mapMode}
                    markers={capitalMarkers}
                    pixelRatio={pixelRatio}
                />
                {isCountryFocus ? null : (
                    <GameplayIconLayer
                        icons={gameplayIcons}
                        isInteracting={isInteracting}
                        mapMode={mapMode}
                        pixelRatio={pixelRatio}
                    />
                )}
                <ActionAnimationLayer
                    animations={actionAnimations}
                    onComplete={onActionAnimationComplete}
                    pixelRatio={pixelRatio}
                    showPulse
                />
            </group>
        </>
    );
};

const CenterPointLayer = React.memo(({ cameraDistance, geometry, isInteracting, mapMode, pixelRatio }) => {
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: ROUND_POINT_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.34 },
            uPointSize: { value: CENTER_POINT_PIXEL_SIZE },
        },
        vertexColors: true,
        vertexShader: ROUND_POINT_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (!materialRef.current) {
            return;
        }

        materialRef.current.uniforms.uOpacity.value = resolveCenterPointOpacity(mapMode, isInteracting, cameraDistance);
        materialRef.current.uniforms.uPointSize.value = (isInteracting ? CENTER_POINT_INTERACTING_PIXEL_SIZE : CENTER_POINT_PIXEL_SIZE) * pixelRatio;
    }, [cameraDistance, isInteracting, mapMode, pixelRatio]);

    return (
        <points geometry={geometry}>
            <shaderMaterial
                ref={materialRef}
                args={materialArgs}
                blending={AdditiveBlending}
                depthWrite={false}
                transparent
                vertexColors
            />
        </points>
    );
});

const CapitalMarkerLayer = React.memo(({ isInteracting, mapMode, markers, pixelRatio }) => {
    const geometry = useMemo(() => {
        const markerColor = new Color();
        const positions = new Float32Array(markers.length * 3);
        const colors = new Float32Array(markers.length * 3);
        const pointSizes = new Float32Array(markers.length);

        markers.forEach((marker, index) => {
            positions.set(marker.position, index * 3);
            markerColor.set(marker.color);
            markerColor.toArray(colors, index * 3);
            pointSizes[index] = marker.pixelSize * pixelRatio;
        });

        const markerGeometry = new BufferGeometry();
        markerGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        markerGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        markerGeometry.setAttribute('markerSize', new BufferAttribute(pointSizes, 1));

        return markerGeometry;
    }, [markers, pixelRatio]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.7 : mapMode === 'CYBER' ? 0.98 : 0.9;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: CAPITAL_BADGE_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.9 },
        },
        vertexColors: true,
        vertexShader: CAPITAL_BADGE_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (markers.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={7}>
            <shaderMaterial
                ref={materialRef}
                args={materialArgs}
                blending={AdditiveBlending}
                depthWrite={false}
                transparent
                vertexColors
            />
        </points>
    );
});

const GameplayIconLayer = React.memo(({ icons, isInteracting, mapMode, pixelRatio }) => {
    const geometry = useMemo(() => {
        const iconColor = new Color();
        const positions = new Float32Array(icons.length * 3);
        const colors = new Float32Array(icons.length * 3);
        const pointSizes = new Float32Array(icons.length);
        const iconKinds = new Float32Array(icons.length);

        icons.forEach((icon, index) => {
            positions.set(icon.position, index * 3);
            iconColor.set(icon.color);
            iconColor.toArray(colors, index * 3);
            pointSizes[index] = icon.pixelSize * pixelRatio;
            iconKinds[index] = icon.iconKindCode;
        });

        const iconGeometry = new BufferGeometry();
        iconGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        iconGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        iconGeometry.setAttribute('iconSize', new BufferAttribute(pointSizes, 1));
        iconGeometry.setAttribute('iconKindCode', new BufferAttribute(iconKinds, 1));
        iconGeometry.computeBoundingSphere();

        return iconGeometry;
    }, [icons, pixelRatio]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.55 : mapMode === 'POLITICAL' ? 0.82 : 0.92;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: GAMEPLAY_ICON_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.9 },
        },
        vertexColors: true,
        vertexShader: GAMEPLAY_ICON_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (icons.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={6}>
            <shaderMaterial
                ref={materialRef}
                args={materialArgs}
                blending={AdditiveBlending}
                depthWrite={false}
                transparent
                vertexColors
            />
        </points>
    );
});

const ActionAnimationLayer = React.memo(({ animations, onComplete, pixelRatio, showPulse = true }) => {
    if (animations.length === 0) {
        return null;
    }

    return (
        <>
            {animations.map((animation) => (
                <ActionAnimationPrimitive
                    animation={animation}
                    key={animation.id}
                    onComplete={onComplete}
                    pixelRatio={pixelRatio}
                    showPulse={showPulse}
                />
            ))}
        </>
    );
});

const ActionAnimationPrimitive = React.memo(({ animation, onComplete, pixelRatio, showPulse }) => {
    const lineGeometry = useMemo(() => {
        if (!animation.pathPositions) {
            return null;
        }

        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(animation.pathPositions, 3));
        geometry.setDrawRange(0, 2);
        geometry.computeBoundingSphere();
        return geometry;
    }, [animation.pathPositions]);
    const pulseGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        const color = new Color(animation.color);
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(animation.targetPosition), 3));
        geometry.setAttribute('color', new BufferAttribute(new Float32Array(color.toArray()), 3));
        geometry.computeBoundingSphere();
        return geometry;
    }, [animation.color, animation.targetPosition]);
    const lineMaterialRef = useRef(null);
    const pulseMaterialRef = useRef(null);
    const startedAtRef = useRef(null);
    const completedRef = useRef(false);

    useEffect(() => () => {
        lineGeometry?.dispose();
        pulseGeometry.dispose();
    }, [lineGeometry, pulseGeometry]);

    useFrame(({ clock, invalidate }) => {
        if (completedRef.current) {
            return;
        }

        const now = clock.getElapsedTime() * 1000;
        if (startedAtRef.current === null) {
            startedAtRef.current = now;
        }

        const progress = Math.min(1, (now - startedAtRef.current) / animation.durationMs);
        if (lineGeometry && animation.pathPositions) {
            const vertexCount = animation.pathPositions.length / 3;
            lineGeometry.setDrawRange(0, Math.max(2, Math.ceil(vertexCount * progress)));
        }

        if (lineMaterialRef.current) {
            lineMaterialRef.current.opacity = Math.max(0, 0.82 * (1 - Math.max(0, progress - 0.72) / 0.28));
        }

        if (pulseMaterialRef.current) {
            pulseMaterialRef.current.uniforms.uProgress.value = progress;
            pulseMaterialRef.current.uniforms.uOpacity.value = Math.max(0, 0.9 * (1 - Math.max(0, progress - 0.82) / 0.18));
        }

        if (progress >= 1) {
            completedRef.current = true;
            onComplete?.(animation.queueKey);
            return;
        }

        invalidate();
    });

    return (
        <>
            {lineGeometry && animation.pathStyle === 'dashed' ? (
                <lineSegments geometry={lineGeometry} raycast={() => null} renderOrder={8}>
                    <lineBasicMaterial
                        ref={lineMaterialRef}
                        blending={AdditiveBlending}
                        color={animation.color}
                        depthWrite={false}
                        opacity={0.82}
                        transparent
                    />
                </lineSegments>
            ) : lineGeometry ? (
                <line geometry={lineGeometry} raycast={() => null} renderOrder={8}>
                    <lineBasicMaterial
                        ref={lineMaterialRef}
                        blending={AdditiveBlending}
                        color={animation.color}
                        depthWrite={false}
                        opacity={0.82}
                        transparent
                    />
                </line>
            ) : null}
            {showPulse ? (
                <points geometry={pulseGeometry} raycast={() => null} renderOrder={9}>
                    <shaderMaterial
                        ref={pulseMaterialRef}
                        args={[{
                            blending: AdditiveBlending,
                            depthWrite: false,
                            fragmentShader: ACTION_PULSE_FRAGMENT_SHADER,
                            transparent: true,
                            uniforms: {
                                uOpacity: { value: 0.9 },
                                uEffectCode: { value: animation.effectCode || 0 },
                                uPointSize: { value: animation.pulsePixelSize * pixelRatio },
                                uProgress: { value: 0 },
                            },
                            vertexShader: ACTION_PULSE_VERTEX_SHADER,
                            vertexColors: true,
                        }]}
                        blending={AdditiveBlending}
                        depthWrite={false}
                        transparent
                        vertexColors
                    />
                </points>
            ) : null}
        </>
    );
});

const zoomButtonSx = {
    color: '#dffbff',
    height: 30,
    width: 30,
    '&:hover': {
        bgcolor: 'rgba(17, 231, 255, 0.16)',
        color: '#11e7ff',
    },
};

function clampCameraDistance(value) {
    return Math.max(CAMERA_DISTANCE_MIN, Math.min(CAMERA_DISTANCE_MAX, value));
}

function clampCountryPanOffset(value, axis, zoomPercent, viewportWidth, viewportHeight) {
    const baseLimit = axis === 'x'
        ? Math.max(COUNTRY_PAN_LIMIT_MIN_X, viewportWidth * 0.85)
        : Math.max(COUNTRY_PAN_LIMIT_MIN_Y, viewportHeight * 0.65);
    const zoomBoost = 1 + Math.max(0, zoomPercent - 100) / 100;
    const limit = baseLimit * zoomBoost;
    return Math.max(-limit, Math.min(limit, value));
}

function summarizeScreenIconProjection(icons) {
    return (icons || []).reduce(
        (summary, icon) => {
            if (!Number.isFinite(icon?.anchorDelta)) {
                return summary;
            }

            return {
                maxAnchorDelta: Math.max(summary.maxAnchorDelta, icon.anchorDelta),
                sampleCount: summary.sampleCount + 1,
            };
        },
        { maxAnchorDelta: 0, sampleCount: 0 },
    );
}

function getZoomPercent(cameraDistance) {
    const clampedDistance = clampCameraDistance(cameraDistance);
    if (clampedDistance >= CAMERA_DISTANCE_LEGACY_MIN) {
        const range = CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_LEGACY_MIN;
        const normalized = (CAMERA_DISTANCE_MAX - clampedDistance) / range;
        return Math.round(normalized * 100);
    }

    const extraRange = CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN;
    const extraZoom = extraRange > 0
        ? ((CAMERA_DISTANCE_LEGACY_MIN - clampedDistance) / extraRange) * 50
        : 0;
    return Math.round(100 + extraZoom);
}

function getCameraDistanceForZoomPercent(zoomPercent) {
    const clampedZoom = Math.max(0, Math.min(150, Number(zoomPercent) || 0));
    if (clampedZoom <= 100) {
        const normalized = clampedZoom / 100;
        return clampCameraDistance(CAMERA_DISTANCE_MAX - normalized * (CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_LEGACY_MIN));
    }

    const extraZoom = (clampedZoom - 100) / 50;
    return clampCameraDistance(CAMERA_DISTANCE_LEGACY_MIN - extraZoom * (CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN));
}

function resolveCameraFov(cameraDistance) {
    const clampedDistance = clampCameraDistance(cameraDistance);
    if (clampedDistance >= CAMERA_DISTANCE_LEGACY_MIN) {
        return CAMERA_FOV_DEFAULT;
    }

    const extraRange = CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN;
    const progress = extraRange > 0
        ? Math.min(1, Math.max(0, (CAMERA_DISTANCE_LEGACY_MIN - clampedDistance) / extraRange))
        : 0;
    return CAMERA_FOV_DEFAULT - (CAMERA_FOV_DEFAULT - CAMERA_FOV_MAX_ZOOM) * progress;
}

function getActivePointerDistance(activePointers) {
    if (activePointers.size < 2) {
        return null;
    }

    const [first, second] = Array.from(activePointers.values()).slice(0, 2);
    const deltaX = second.x - first.x;
    const deltaY = second.y - first.y;
    return Math.hypot(deltaX, deltaY);
}

function buildTerritoryAnchorMap(territoryIds = [], positions = []) {
    const anchorsById = new Map();
    territoryIds.forEach((territoryId, index) => {
        const offset = index * 3;
        const x = positions[offset];
        const y = positions[offset + 1];
        const z = positions[offset + 2];
        if (territoryId && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            anchorsById.set(territoryId, [x, y, z]);
        }
    });
    return anchorsById;
}

function buildScopedTerritoryCatalog(territoryCatalog, playableTerritoryIds) {
    if (!territoryCatalog || !Array.isArray(playableTerritoryIds) || playableTerritoryIds.length === 0) {
        return territoryCatalog;
    }

    const allTerritoryIds = territoryCatalog.allTerritoryIds || [];
    if (playableTerritoryIds.length >= allTerritoryIds.length) {
        return territoryCatalog;
    }

    const playableSet = new Set(playableTerritoryIds);
    const scopedAllTerritoryIds = allTerritoryIds.filter((territoryId) => playableSet.has(territoryId));

    if (scopedAllTerritoryIds.length === 0 || scopedAllTerritoryIds.length >= allTerritoryIds.length) {
        return territoryCatalog;
    }

    const definitionsById = {};
    const featuresById = {};
    const adjacencyById = {};

    scopedAllTerritoryIds.forEach((territoryId) => {
        if (territoryCatalog.definitionsById?.[territoryId]) {
            definitionsById[territoryId] = territoryCatalog.definitionsById[territoryId];
        }

        if (territoryCatalog.featuresById?.[territoryId]) {
            featuresById[territoryId] = territoryCatalog.featuresById[territoryId];
        }

        adjacencyById[territoryId] = (territoryCatalog.adjacencyById?.[territoryId] || [])
            .filter((neighborId) => playableSet.has(neighborId));
    });

    return {
        allTerritoryIds: scopedAllTerritoryIds,
        connectedTerritoryIds: (territoryCatalog.connectedTerritoryIds || [])
            .filter((territoryId) => playableSet.has(territoryId)),
        definitionsById,
        adjacencyById,
        featuresById,
    };
}

function buildTerritoryVisualSignature(territories, factions, mapMode, selectedTerritoryId) {
    const shouldTrackSupplyValue = mapMode === 'SUPPLY';
    const territoryParts = Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        const army = territory.army || {};
        return [
            territoryId,
            territory.owner || '',
            territory.satisfaction ?? '',
            territory.money_yield ?? '',
            army.regulars ?? 0,
            army.militia ?? 0,
            territory.factories ?? 0,
            territory.civilian_factories ?? 0,
            territory.supply_depots ?? 0,
            territory.fort_level ?? 0,
            shouldTrackSupplyValue ? territory.supply ?? 0 : '',
            territory.has_supply_shortage ? 1 : 0,
            territory.is_supplied ? 1 : 0,
            territory.is_blackout ? 1 : 0,
            territory.server_node_level ?? 0,
        ].join(':');
    });
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });

    return `${mapMode}|${selectedTerritoryId || ''}|${factionParts.join(',')}|${territoryParts.join(',')}`;
}

function buildCapitalMarkerSignature(territories, factions) {
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });
    const territoryParts = Object.values(territories || {})
        .filter((territory) => territory?.is_capital && territory.owner)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((territory) => [
            territory.id,
            territory.owner,
            territory.server_node_level ?? 0,
        ].join(':'));

    return `${factionParts.join(',')}|${territoryParts.join(',')}`;
}

function buildGameplayIconSignature(territories, factions, mapMode) {
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });
    const territoryParts = Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        const army = territory.army || {};
        return [
            territoryId,
            territory.owner || '',
            territory.is_capital ? 1 : 0,
            army.regulars ?? 0,
            army.militia ?? 0,
            territory.factories ?? 0,
            territory.civilian_factories ?? 0,
            territory.supply_depots ?? 0,
            territory.fort_level ?? 0,
            territory.server_node_level ?? 0,
            territory.has_supply_shortage ? 1 : 0,
            territory.is_supplied ? 1 : 0,
            territory.is_blackout ? 1 : 0,
        ].join(':');
    });

    return `${mapMode}|${factionParts.join(',')}|${territoryParts.join(',')}`;
}

function resolveCenterPointOpacity(mapMode, isInteracting, cameraDistance) {
    if (isInteracting) {
        return 0.22;
    }

    if (cameraDistance < 1.55 && mapMode === 'POLITICAL') {
        return 0.2;
    }

    if (mapMode === 'CYBER') {
        return 0.68;
    }

    return 0.34;
}

export default React.memo(GpuGlobeMap);
