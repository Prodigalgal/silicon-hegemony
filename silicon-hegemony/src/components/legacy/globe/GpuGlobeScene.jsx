import {
    COUNTRY_PAN_DEPTH_MIN,
    COUNTRY_SCREEN_ICON_SURFACE_RADIUS,
    DEG_TO_RAD,
    EMPTY_FLOAT32_ARRAY,
    EMPTY_GEOMETRY_CACHE,
    EMPTY_TOTAL_WAR_SANDBOX_DESCRIPTORS,
    INTERACTION_BOUNDARY_SEGMENT_STRIDE,
    SCREEN_ICON_EDGE_PADDING,
    SPHERE_GEOMETRY_ARGS,
} from './globeSettings.js';
import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
} from 'react';
import {
    BackSide,
    BufferAttribute,
    BufferGeometry,
    DoubleSide,
    Vector3,
} from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { applyRotationToGroup, resolveBoundaryLodCameraDistance, shouldRenderDenseGlobeFillMesh } from './globeViewMath.js';
import { selectMapGeometryBoundaryLod } from '@silicon-hegemony/core/game/mapGeometryCache.js';
import { buildGpuGlobeGeometry, writeCenterColorBuffer } from '../../../three/globeGeometry';
import { sampleRendererInfoMetrics } from './globePerformance.js';
import {
    buildCapitalMarkerSignature,
    buildGameplayIconSignature,
    buildTerritoryAnchorMap,
    buildTerritoryVisualSignature,
} from './globeData.js';
import { buildGlobePickingIndex, hydrateGlobePickingIndexFromBucketCache } from '../../../three/globePickingIndex.js';
import { buildStableGlobeFillGeometry, writeFillColorBuffer } from '../../../three/globeFillPreprocess.js';
import { buildWorldOverviewPoliticalTexture, createInitialWorldOverviewTextureInfo, toWorldOverviewTextureDebugInfo } from './globeOverviewTexture.js';
import { buildActionAnimationDescriptors, buildCapitalMarkerDescriptors, buildGameplayIconDescriptors } from '../../../three/globeGameplayLayers.js';
import { buildTotalWarSandboxDescriptors } from '../../../three/totalWarSandboxDescriptors.js';
import { CapitalMarkerLayer, CenterPointLayer, GameplayIconLayer } from './GlobeMarkers.jsx';
import {
    TotalWarCombatEffectLayer,
    TotalWarConstructionSiteLayer,
    TotalWarEntityLayer,
    TotalWarMarchTrailLayer,
} from './GlobeSandboxLayers.jsx';
import { ActionAnimationLayer } from './GlobeActionAnimations.jsx';

import { buildInteractionBoundaryPositions } from './globeSceneDiagnostics.js';
import { useGlobeTerritoryPicking } from './useGlobeTerritoryPicking.js';

export const GpuGlobeScene = ({
    allowedTerritoryIds,
    animationQueue,
    cameraDistance,
    countryPanOffset,
    data,
    interactionLod,
    isCountryFocus,
    isInteracting,
    interactionActiveRef,
    mapMode,
    onActionAnimationComplete,
    onScreenGameplayIconsChange,
    onTerritoryClick,
    onTerritoryHover,
    onTerritoryOut,
    rendererInfoRef,
    rotation,
    selectedTerritoryId,
    shouldDeferRuntimeGeometry,
    subscribeRotation,
    geometryCache,
    geometryOutlineCache,
    territoryCatalog,
    worldOverviewTextureInfoRef,
}) => {
    const groupRef = useRef(null);
    const latestMapDataRef = useRef({ factions: null, territories: null });
    const capitalMarkerSignatureRef = useRef('');
    const gameplayIconSignatureRef = useRef('');
    const projectedIconSignatureRef = useRef('');
    const territoryVisualSignatureRef = useRef('');
    const totalWarSandboxDescriptorsRef = useRef(EMPTY_TOTAL_WAR_SANDBOX_DESCRIPTORS);
    const anchorProjectionVectorRef = useRef(new Vector3());
    const projectionVectorRef = useRef(new Vector3());
    const { camera, gl, invalidate, size } = useThree();
    const pixelRatio = gl.getPixelRatio();
    const isReducedInteractionLod = interactionLod === 'reduced';
    const isWorldReducedInteractionLod = isReducedInteractionLod && !isCountryFocus;
    const activeGeometryCache = geometryCache || geometryOutlineCache || (shouldDeferRuntimeGeometry ? EMPTY_GEOMETRY_CACHE : null);
    const hasCachedFillMesh = Boolean(geometryCache?.fillPositions && geometryCache?.fillTerritoryIdsByTriangle);
    const shouldUseRuntimeGeometry = !activeGeometryCache && !shouldDeferRuntimeGeometry;
    const shouldRenderFillMesh = shouldRenderDenseGlobeFillMesh({
        cameraDistance,
        geometryCache,
        hasRuntimeFillMesh: shouldUseRuntimeGeometry,
        interactionLod,
        isCountryFocus,
    }) && (hasCachedFillMesh || shouldUseRuntimeGeometry);
    const shouldRenderCenterPoints = !isWorldReducedInteractionLod;
    const shouldRenderCapitalMarkers = !isWorldReducedInteractionLod;
    const shouldRenderGpuGameplayIcons = !isCountryFocus && !isWorldReducedInteractionLod;
    const shouldRenderTotalWarEntities = !isWorldReducedInteractionLod;
    const shouldRenderTotalWarConstructionSites = !isWorldReducedInteractionLod;
    const shouldRenderTotalWarMarchTrails = !isWorldReducedInteractionLod;
    const shouldRenderTotalWarCombatEffects = !isWorldReducedInteractionLod;
    const shouldRenderActionAnimations = !isWorldReducedInteractionLod;
    const boundaryLodCameraDistance = resolveBoundaryLodCameraDistance({
        cameraDistance,
        interactionLod,
        isCountryFocus,
    });
    const boundaryLod = useMemo(
        () => selectMapGeometryBoundaryLod(activeGeometryCache?.boundaryLods, boundaryLodCameraDistance),
        [activeGeometryCache?.boundaryLods, boundaryLodCameraDistance],
    );
    const globeGeometry = useMemo(() => {
        if (activeGeometryCache) {
            return {
                boundaryPositions: boundaryLod?.positions || activeGeometryCache.boundaryPositions,
                centerPositions: activeGeometryCache.centerPositions,
                centerTerritoryIds: activeGeometryCache.centerTerritoryIds,
                meta: boundaryLod?.meta?.globe || activeGeometryCache.meta?.globe || {},
            };
        }

        return buildGpuGlobeGeometry(territoryCatalog);
    }, [activeGeometryCache, boundaryLod, territoryCatalog]);
    useFrame(() => {
        if (rendererInfoRef) {
            rendererInfoRef.current = sampleRendererInfoMetrics(gl.info);
        }
    });
    const territoryAnchorsById = useMemo(
        () => buildTerritoryAnchorMap(globeGeometry.centerTerritoryIds, globeGeometry.centerPositions),
        [globeGeometry.centerPositions, globeGeometry.centerTerritoryIds],
    );
    const pickingIndex = useMemo(
        () => {
            if (shouldDeferRuntimeGeometry) {
                return null;
            }

            if (activeGeometryCache?.pickingBucketCache) {
                try {
                    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
                    const cachedPickingIndex = hydrateGlobePickingIndexFromBucketCache(
                        territoryCatalog,
                        activeGeometryCache.pickingBucketCache,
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
        [activeGeometryCache?.pickingBucketCache, shouldDeferRuntimeGeometry, territoryCatalog],
    );
    const fillMeshData = useMemo(() => {
        if (geometryCache) {
            return {
                meta: geometryCache.meta?.fill || {},
                positions: geometryCache.fillPositions,
                territoryIdsByTriangle: geometryCache.fillTerritoryIdsByTriangle,
            };
        }

        if (shouldUseRuntimeGeometry) {
            return buildStableGlobeFillGeometry(territoryCatalog);
        }

        return {
            meta: {},
            positions: EMPTY_FLOAT32_ARRAY,
            territoryIdsByTriangle: [],
        };
    }, [geometryCache, shouldUseRuntimeGeometry, territoryCatalog]);
    latestMapDataRef.current = {
        factions: data?.factions,
        territories: data?.territories,
    };
    const territoryVisualSignature = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return territoryVisualSignatureRef.current;
            }

            const nextSignature = buildTerritoryVisualSignature(data?.territories, data?.factions, mapMode, selectedTerritoryId);
            territoryVisualSignatureRef.current = nextSignature;
            return nextSignature;
        },
        [data?.factions, data?.territories, isWorldReducedInteractionLod, mapMode, selectedTerritoryId],
    );
    const worldOverviewTextureInfo = useMemo(
        () => {
            void territoryVisualSignature;
            if (isCountryFocus) {
                return createInitialWorldOverviewTextureInfo();
            }

            return buildWorldOverviewPoliticalTexture({
                centerPositions: globeGeometry.centerPositions,
                centerTerritoryIds: globeGeometry.centerTerritoryIds,
                factions: latestMapDataRef.current.factions,
                mapMode,
                selectedTerritoryId,
                territoryFeaturesById: territoryCatalog?.featuresById,
                territories: latestMapDataRef.current.territories,
            });
        },
        [
            globeGeometry.centerPositions,
            globeGeometry.centerTerritoryIds,
            isCountryFocus,
            mapMode,
            selectedTerritoryId,
            territoryCatalog?.featuresById,
            territoryVisualSignature,
        ],
    );

    useEffect(() => {
        if (worldOverviewTextureInfoRef) {
            worldOverviewTextureInfoRef.current = toWorldOverviewTextureDebugInfo(worldOverviewTextureInfo);
        }
        invalidate();

        return () => {
            worldOverviewTextureInfo.texture?.dispose?.();
        };
    }, [invalidate, worldOverviewTextureInfo, worldOverviewTextureInfoRef]);
    const capitalMarkerSignature = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return capitalMarkerSignatureRef.current;
            }

            const nextSignature = buildCapitalMarkerSignature(data?.territories, data?.factions);
            capitalMarkerSignatureRef.current = nextSignature;
            return nextSignature;
        },
        [data?.factions, data?.territories, isWorldReducedInteractionLod],
    );
    const gameplayIconSignature = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return gameplayIconSignatureRef.current;
            }

            const nextSignature = buildGameplayIconSignature(data?.territories, data?.factions, mapMode);
            gameplayIconSignatureRef.current = nextSignature;
            return nextSignature;
        },
        [data?.factions, data?.territories, isWorldReducedInteractionLod, mapMode],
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
    const totalWarSandboxDescriptors = useMemo(
        () => {
            if (isWorldReducedInteractionLod) {
                return totalWarSandboxDescriptorsRef.current;
            }

            const nextDescriptors = buildTotalWarSandboxDescriptors(
                data?.totalWarSandbox,
                data?.territories,
                data?.factions,
                territoryCatalog,
                {
                    allowedTerritoryIds,
                    constructionSiteRadius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS + 0.01 : undefined,
                    entityRadius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS + 0.004 : undefined,
                    marchTrailRadius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS + 0.006 : undefined,
                    missionRadius: isCountryFocus ? COUNTRY_SCREEN_ICON_SURFACE_RADIUS + 0.008 : undefined,
                },
            );
            totalWarSandboxDescriptorsRef.current = nextDescriptors;
            return nextDescriptors;
        },
        [allowedTerritoryIds, data?.factions, data?.territories, data?.totalWarSandbox, isCountryFocus, isWorldReducedInteractionLod, territoryCatalog],
    );
    const totalWarEntities = totalWarSandboxDescriptors.entityDescriptors;
    const totalWarConstructionSites = totalWarSandboxDescriptors.constructionSiteDescriptors;
    const totalWarMarchTrails = totalWarSandboxDescriptors.marchTrailDescriptors;
    const totalWarCombatEffects = totalWarSandboxDescriptors.combatEffectDescriptors;
    const renderableActionKeys = useMemo(
        () => new Set(actionAnimations.map((animation) => animation.queueKey).filter(Boolean)),
        [actionAnimations],
    );
    const renderedBoundaryPositions = useMemo(
        () => buildInteractionBoundaryPositions(
            globeGeometry.boundaryPositions,
            isWorldReducedInteractionLod ? INTERACTION_BOUNDARY_SEGMENT_STRIDE : 1,
        ),
        [globeGeometry.boundaryPositions, isWorldReducedInteractionLod],
    );
    const boundaryGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(renderedBoundaryPositions, 3));
        return geometry;
    }, [renderedBoundaryPositions]);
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
        if (isWorldReducedInteractionLod) {
            return;
        }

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
        isWorldReducedInteractionLod,
        mapMode,
        selectedTerritoryId,
        territoryVisualSignature,
    ]);
    useEffect(() => {
        if (isWorldReducedInteractionLod) {
            return;
        }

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
        isWorldReducedInteractionLod,
        mapMode,
        selectedTerritoryId,
        territoryVisualSignature,
    ]);

    useEffect(() => () => {
        boundaryGeometry.dispose();
        fillGeometry.dispose();
        centerGeometry.dispose();
    }, [boundaryGeometry, fillGeometry, centerGeometry]);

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
    useLayoutEffect(() => {
        applyRotationToGroup(groupRef.current, rotation);
        invalidate();
    }, [invalidate, rotation]);
    useEffect(() => {
        if (!subscribeRotation) {
            return undefined;
        }

        return subscribeRotation((nextRotation) => {
            applyRotationToGroup(groupRef.current, nextRotation);
            invalidate();
        });
    }, [invalidate, subscribeRotation]);
    useEffect(() => {
        invalidate();
    }, [
        actionAnimations,
        capitalMarkers,
        countryPanPosition,
        gameplayIcons,
        invalidate,
        interactionLod,
        isInteracting,
        mapMode,
        selectedTerritoryId,
        totalWarEntities,
        totalWarConstructionSites,
        totalWarMarchTrails,
        totalWarCombatEffects,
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

    const { handlePointerMove, handlePointerOut, handleEmptySurfaceClick, handleFillClick } = useGlobeTerritoryPicking({
        groupRef,
        pickingIndex,
        interactionActiveRef,
        isInteracting,
        territoryIdsByTriangle: fillMeshData.territoryIdsByTriangle,
        onTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
    });

    return (
        <>
            <ambientLight intensity={0.75} />
            <directionalLight position={[3, 2, 5]} intensity={1.35} />
            <group ref={groupRef} position={countryPanPosition}>
                <mesh onClick={handleEmptySurfaceClick} onPointerMove={handlePointerMove} onPointerOut={handlePointerOut}>
                    <sphereGeometry args={SPHERE_GEOMETRY_ARGS} />
                    {isCountryFocus ? (
                        <meshBasicMaterial color="#000000" depthWrite={false} opacity={0} transparent />
                    ) : (
                        <meshStandardMaterial
                            color={worldOverviewTextureInfo.texture ? '#ffffff' : mapMode === 'CYBER' ? '#071724' : '#101a2a'}
                            map={worldOverviewTextureInfo.texture || null}
                            roughness={0.72}
                            metalness={0.08}
                        />
                    )}
                </mesh>
                {shouldRenderFillMesh ? (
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
                ) : null}
                {isCountryFocus ? null : (
                    <mesh scale={1.035}>
                        <sphereGeometry args={SPHERE_GEOMETRY_ARGS} />
                        <meshBasicMaterial color={mapMode === 'CYBER' ? '#0ee7ff' : '#73a9ff'} transparent opacity={0.055} side={BackSide} />
                    </mesh>
                )}
                <lineSegments geometry={boundaryGeometry}>
                    <lineBasicMaterial
                        color={mapMode === 'CYBER' ? '#36f1ff' : '#d2dded'}
                        opacity={isReducedInteractionLod ? 0.32 : 0.74}
                        transparent
                    />
                </lineSegments>
                <CenterPointLayer
                    cameraDistance={cameraDistance}
                    geometry={centerGeometry}
                    isInteracting={isReducedInteractionLod}
                    mapMode={mapMode}
                    pixelRatio={pixelRatio}
                    visible={shouldRenderCenterPoints}
                />
                <CapitalMarkerLayer
                    isInteracting={isReducedInteractionLod}
                    mapMode={mapMode}
                    markers={capitalMarkers}
                    pixelRatio={pixelRatio}
                    visible={shouldRenderCapitalMarkers}
                />
                <GameplayIconLayer
                    icons={gameplayIcons}
                    isInteracting={isReducedInteractionLod}
                    mapMode={mapMode}
                    pixelRatio={pixelRatio}
                    visible={shouldRenderGpuGameplayIcons}
                />
                <TotalWarMarchTrailLayer
                    isInteracting={isReducedInteractionLod}
                    mapMode={mapMode}
                    trails={totalWarMarchTrails}
                    visible={shouldRenderTotalWarMarchTrails}
                />
                <TotalWarConstructionSiteLayer
                    isInteracting={isReducedInteractionLod}
                    pixelRatio={pixelRatio}
                    sites={totalWarConstructionSites}
                    visible={shouldRenderTotalWarConstructionSites}
                />
                <TotalWarEntityLayer
                    entities={totalWarEntities}
                    isInteracting={isReducedInteractionLod}
                    mapMode={mapMode}
                    pixelRatio={pixelRatio}
                    visible={shouldRenderTotalWarEntities}
                />
                {shouldRenderTotalWarCombatEffects ? (
                    <TotalWarCombatEffectLayer
                        effects={totalWarCombatEffects}
                        pixelRatio={pixelRatio}
                    />
                ) : null}
                {shouldRenderActionAnimations ? (
                    <ActionAnimationLayer
                        animations={actionAnimations}
                        onComplete={onActionAnimationComplete}
                        pixelRatio={pixelRatio}
                        showPulse={!isReducedInteractionLod}
                    />
                ) : null}
            </group>
        </>
    );
};
