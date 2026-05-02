import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, DoubleSide, Vector3 } from 'three';
import { useDispatch, useSelector } from 'react-redux';
import { useTerritoryGeometryContext } from '../context/TerritoryGeometryContext';
import { selectMapMode } from '../store/selectors';
import { territorySelected } from '../store/gameSlice';
import {
    buildGpuGlobeGeometry,
    writeCenterColorBuffer,
} from '../three/globeGeometry';
import {
    buildStableGlobeFillGeometry,
    writeFillColorBuffer,
} from '../three/globeFillPreprocess.js';
import { vector3ToLonLat } from '../three/globeMath.js';
import { buildGlobePickingIndex, pickTerritoryIdByLonLat } from '../three/globePickingIndex.js';

const CAMERA_DISTANCE_MIN = 1.9;
const CAMERA_DISTANCE_MAX = 4.7;
const CAMERA_DISTANCE_DEFAULT = 2.85;
const BUTTON_ZOOM_STEP = 0.24;
const WHEEL_ZOOM_STEP = 0.0022;
const PINCH_ZOOM_STEP = 0.0042;
const DEG_TO_RAD = Math.PI / 180;

const GpuGlobeMap = ({ data, onTerritoryHover, onTerritoryOut }) => {
    const containerRef = useRef(null);
    const adjustCameraDistanceRef = useRef(null);
    const cameraDistanceRef = useRef(CAMERA_DISTANCE_DEFAULT);
    const activePointersRef = useRef(new Map());
    const pinchStateRef = useRef({ distance: null, cameraDistance: CAMERA_DISTANCE_DEFAULT });
    const rotateCallbackRef = useRef(null);
    const pointerStateRef = useRef({ dragging: false, lastX: 0, lastY: 0, hasDragged: false });
    const [cameraDistance, setCameraDistance] = useState(CAMERA_DISTANCE_DEFAULT);
    const { territoryCatalog, rotation, rotateBy, isInteracting } = useTerritoryGeometryContext();
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector(state => state.game.view.selectedTerritory);
    const dispatch = useDispatch();

    useEffect(() => {
        rotateCallbackRef.current = rotateBy;
    }, [rotateBy]);

    useEffect(() => {
        cameraDistanceRef.current = cameraDistance;
    }, [cameraDistance]);

    const adjustCameraDistance = useCallback((delta) => {
        setCameraDistance((currentDistance) => clampCameraDistance(currentDistance + delta));
    }, []);

    const resetCameraDistance = useCallback(() => {
        setCameraDistance(CAMERA_DISTANCE_DEFAULT);
    }, []);

    useEffect(() => {
        adjustCameraDistanceRef.current = adjustCameraDistance;
    }, [adjustCameraDistance]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return undefined;
        }

        const handleNativeWheel = (event) => {
            event.preventDefault();
            adjustCameraDistanceRef.current?.(event.deltaY * WHEEL_ZOOM_STEP);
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
                setCameraDistance(clampCameraDistance(pinchState.cameraDistance - distanceDelta * PINCH_ZOOM_STEP));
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

            rotateCallbackRef.current?.(deltaX, deltaY);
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
    }, []);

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
            adjustCameraDistance(-BUTTON_ZOOM_STEP);
        } else if (event.key === '-' || event.code === 'NumpadSubtract') {
            event.preventDefault();
            adjustCameraDistance(BUTTON_ZOOM_STEP);
        } else if (event.key === '0' || event.code === 'Home') {
            event.preventDefault();
            resetCameraDistance();
        }
    };

    const zoomPercent = getZoomPercent(cameraDistance);

    if (!territoryCatalog) {
        return null;
    }

    return (
        <div
            ref={containerRef}
            aria-label="GPU 球体地图"
            onPointerDown={handlePointerDown}
            onKeyDown={handleKeyDown}
            role="application"
            style={{ width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#050608', touchAction: 'none' }}
            tabIndex={0}
        >
            <Canvas
                camera={{ position: [0, 0, cameraDistance], fov: 42, near: 0.1, far: 20 }}
                dpr={[1, 2]}
                frameloop="demand"
                gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
            >
                <CameraDistanceController cameraDistance={cameraDistance} />
                <GpuGlobeScene
                    data={data}
                    isInteracting={isInteracting}
                    mapMode={mapMode}
                    onTerritoryClick={(territoryId) => {
                        if (!pointerStateRef.current.hasDragged) {
                            dispatch(territorySelected(territoryId));
                        }
                    }}
                    onTerritoryHover={onTerritoryHover}
                    onTerritoryOut={onTerritoryOut}
                    rotation={rotation}
                    selectedTerritoryId={selectedTerritoryId}
                    territoryCatalog={territoryCatalog}
                />
            </Canvas>
            <MapZoomControls
                onReset={resetCameraDistance}
                onZoomIn={() => adjustCameraDistance(-BUTTON_ZOOM_STEP)}
                onZoomOut={() => adjustCameraDistance(BUTTON_ZOOM_STEP)}
                zoomPercent={zoomPercent}
            />
        </div>
    );
};

const CameraDistanceController = ({ cameraDistance }) => {
    const { camera, invalidate } = useThree();

    useEffect(() => {
        camera.position.set(0, 0, cameraDistance);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        invalidate();
    }, [camera, cameraDistance, invalidate]);

    return null;
};

const MapZoomControls = ({ onReset, onZoomIn, onZoomOut, zoomPercent }) => (
    <Box
        onPointerDown={(event) => event.stopPropagation()}
        sx={{
            alignItems: 'center',
            bgcolor: 'rgba(5, 8, 14, 0.76)',
            border: '1px solid rgba(125, 248, 255, 0.28)',
            borderRadius: 1,
            bottom: 24,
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
        <Tooltip title="缩小地图">
            <IconButton aria-label="缩小地图" onClick={onZoomOut} size="small" sx={zoomButtonSx}>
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
        <Tooltip title="放大地图">
            <IconButton aria-label="放大地图" onClick={onZoomIn} size="small" sx={zoomButtonSx}>
                <AddIcon fontSize="small" />
            </IconButton>
        </Tooltip>
        <Tooltip title="重置缩放">
            <IconButton aria-label="重置地图缩放" onClick={onReset} size="small" sx={zoomButtonSx}>
                <RestartAltIcon fontSize="small" />
            </IconButton>
        </Tooltip>
    </Box>
);

const GpuGlobeScene = ({
    data,
    isInteracting,
    mapMode,
    onTerritoryClick,
    onTerritoryHover,
    onTerritoryOut,
    rotation,
    selectedTerritoryId,
    territoryCatalog,
}) => {
    const groupRef = useRef(null);
    const hoveredTerritoryRef = useRef(null);
    const pickingLocalPointRef = useRef(new Vector3());
    const { invalidate } = useThree();
    const globeGeometry = useMemo(
        () => buildGpuGlobeGeometry(territoryCatalog),
        [territoryCatalog],
    );
    const pickingIndex = useMemo(
        () => buildGlobePickingIndex(territoryCatalog),
        [territoryCatalog],
    );
    const fillMeshData = useMemo(
        () => buildStableGlobeFillGeometry(territoryCatalog),
        [territoryCatalog],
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
        writeFillColorBuffer(
            fillColorAttribute.array,
            fillMeshData.territoryIdsByTriangle,
            data?.territories,
            data?.factions,
            mapMode,
            selectedTerritoryId,
        );
        fillColorAttribute.needsUpdate = true;
        invalidate();
    }, [
        data?.factions,
        data?.territories,
        fillColorAttribute,
        fillMeshData.territoryIdsByTriangle,
        invalidate,
        mapMode,
        selectedTerritoryId,
    ]);
    useEffect(() => {
        writeCenterColorBuffer(
            centerColorAttribute.array,
            globeGeometry.centerTerritoryIds,
            data?.territories,
            data?.factions,
            mapMode,
            selectedTerritoryId,
        );
        centerColorAttribute.needsUpdate = true;
        invalidate();
    }, [
        centerColorAttribute,
        data?.factions,
        data?.territories,
        globeGeometry.centerTerritoryIds,
        invalidate,
        mapMode,
        selectedTerritoryId,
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
    useEffect(() => {
        invalidate();
    }, [eulerRotation, invalidate, isInteracting, mapMode, selectedTerritoryId]);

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

    const handleClick = useCallback((event) => {
        event.stopPropagation();
        const territoryId = pickTerritory(event);
        if (territoryId) {
            onTerritoryClick?.(territoryId);
        }
    }, [onTerritoryClick, pickTerritory]);

    return (
        <>
            <ambientLight intensity={0.75} />
            <directionalLight position={[3, 2, 5]} intensity={1.35} />
            <group ref={groupRef} rotation={eulerRotation}>
                <mesh onClick={handleClick} onPointerMove={handlePointerMove} onPointerOut={handlePointerOut}>
                    <sphereGeometry args={[1, 96, 64]} />
                    <meshStandardMaterial color={mapMode === 'CYBER' ? '#071724' : '#101a2a'} roughness={0.72} metalness={0.08} />
                </mesh>
                <mesh geometry={fillGeometry} raycast={() => null} renderOrder={1}>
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
                <mesh scale={1.035}>
                    <sphereGeometry args={[1, 96, 64]} />
                    <meshBasicMaterial color={mapMode === 'CYBER' ? '#0ee7ff' : '#73a9ff'} transparent opacity={0.055} side={BackSide} />
                </mesh>
                <lineSegments geometry={boundaryGeometry}>
                    <lineBasicMaterial
                        color={mapMode === 'CYBER' ? '#36f1ff' : '#d2dded'}
                        opacity={isInteracting ? 0.42 : 0.74}
                        transparent
                    />
                </lineSegments>
                <points geometry={centerGeometry}>
                    <pointsMaterial
                        size={isInteracting ? 0.009 : 0.013}
                        sizeAttenuation
                        transparent
                        opacity={mapMode === 'CYBER' ? 0.95 : 0.82}
                        vertexColors
                        blending={AdditiveBlending}
                        depthWrite={false}
                    />
                </points>
            </group>
        </>
    );
};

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

function getZoomPercent(cameraDistance) {
    const range = CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_MIN;
    const normalized = (CAMERA_DISTANCE_MAX - clampCameraDistance(cameraDistance)) / range;
    return Math.round(normalized * 100);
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

export default React.memo(GpuGlobeMap);
