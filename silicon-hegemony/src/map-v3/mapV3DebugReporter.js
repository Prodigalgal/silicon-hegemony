import {
    COVERAGE_RING_RENDER_LIMIT,
    DEFAULT_ATLAS_HEIGHT,
    DEFAULT_ATLAS_WIDTH,
    ENTITY_ACTION_FRAME_STYLE,
    ENTITY_ANIMATION_FRAME_INTERVAL_MS,
    ENTITY_ANIMATION_STYLE,
    ENTITY_DIRECTION_STYLE,
    ENTITY_POINT_SIZE_MAX_PX,
    ENTITY_POINT_SIZE_MIN_PX,
    ENTITY_POINT_WORLD_SIZE,
    ENTITY_SQUAD_MOTION_STYLE,
    LOCAL_DETAIL_BOUNDARY_LINE_LIMIT,
    LOCAL_DETAIL_BOUNDARY_STYLE,
    LOCAL_DETAIL_CORRIDOR_LINE_LIMIT,
    LOCAL_DETAIL_CORRIDOR_STYLE,
    LOCAL_DETAIL_DISTRICT_STYLE,
    LOCAL_DETAIL_DISTRICT_TILE_LIMIT,
    LOCAL_DETAIL_INDEX_MODE,
    LOCAL_DETAIL_PICK_TARGET_LIMIT,
    LOCAL_DETAIL_POINT_LIMIT,
    LOCAL_DETAIL_STYLE,
    LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
} from './mapV3Constants.js';
import {
    createMapV3EntityActionDescriptorIndex,
    createMapV3EntityDirectionSummary,
    createMapV3MovingEntitySample,
    resolveMapV3EntityActionCode,
    resolveMapV3EntityFacingOctant,
    resolveMapV3EntityPosition,
    resolveMapV3EntitySquadMotion,
} from './mapV3EntityHelpers.js';

export function readMapV3PickTargets(runtime, limit = 12) {
    return runtime.territoryCenters
        .map((center) => ({
            distanceFromCamera: Math.round(
                Math.hypot(center.x - runtime.cameraPosition.x, center.y - runtime.cameraPosition.y) * 1000,
            ),
            latitude: Number(center.latitude.toFixed(4)),
            longitude: Number(center.longitude.toFixed(4)),
            territoryId: center.territoryId,
        }))
        .sort((left, right) => left.distanceFromCamera - right.distanceFromCamera)
        .slice(0, limit);
}

export function readMapV3LocalDetailPickTargets(runtime, limit = LOCAL_DETAIL_PICK_TARGET_LIMIT) {
    if (!runtime.shouldRenderLocalDetails()) return [];
    return runtime.localDetailPickTargets
        .map((target) => ({
            ...target,
            distanceFromCamera: Math.round(
                Math.hypot(target.x - runtime.cameraPosition.x, target.y - runtime.cameraPosition.y) * 1000,
            ),
        }))
        .sort((left, right) => left.distanceFromCamera - right.distanceFromCamera)
        .slice(0, limit);
}

export function readMapV3TrackedEntitySamples(runtime, limit = 16) {
    const trackedIds = Array.isArray(globalThis.__siliconHegemonyMapV3TrackedEntityIds)
        ? globalThis.__siliconHegemonyMapV3TrackedEntityIds
        : [];
    if (trackedIds.length === 0) return [];
    return trackedIds
        .filter((entityId) => typeof entityId === 'string' && entityId.length > 0)
        .slice(0, limit)
        .map((entityId) => {
            const entity = runtime.latestData?.totalWarSandbox?.entities?.byId?.[entityId];
            if (!entity) return null;
            const territory = runtime.latestData?.territories?.[entity.territoryId];
            const { position, source } = resolveMapV3EntityPosition(entity, territory);
            const mission = entity.missionId ? runtime.latestData?.totalWarSandbox?.missions?.byId?.[entity.missionId] : null;
            const actionDescriptor = createMapV3EntityActionDescriptorIndex(
                runtime.totalWarDescriptors?.entityActionDescriptors,
                runtime.latestData?.simulationTimeMs,
            ).get(entity.id) || null;
            return createMapV3MovingEntitySample(entity, position, source, {
                actionCode: resolveMapV3EntityActionCode(entity, mission, actionDescriptor),
                actionEventId: actionDescriptor?.eventId || null,
                actionKind: actionDescriptor?.actionKind || null,
                actionSource: actionDescriptor?.source || null,
                actionUntilMs: actionDescriptor?.actionUntilMs ?? null,
                facingOctant: resolveMapV3EntityFacingOctant(entity, position, runtime.latestData?.territories, mission, actionDescriptor),
                squadMotion: resolveMapV3EntitySquadMotion(entity, 0),
            });
        })
        .filter(Boolean);
}

export function readMapV3DynamicBufferCapacities(runtime) {
    return {
        combatEffectLineVertices: runtime.combatEffectLineBuffer?.vertexCapacity ?? 0,
        combatEffectPointVertices: runtime.combatEffectPointBuffer?.vertexCapacity ?? 0,
        coverageVertices: runtime.coverageBuffer?.vertexCapacity ?? 0,
        entities: runtime.entityPointBuffer?.vertexCapacity ?? 0,
        localBoundaryVertices: runtime.localDetailBoundaryBuffer?.vertexCapacity ?? 0,
        localCorridorVertices: runtime.localDetailCorridorBuffer?.vertexCapacity ?? 0,
        localDetails: runtime.localDetailBuffer?.vertexCapacity ?? 0,
        localDistrictVertices: runtime.localDetailDistrictBuffer?.vertexCapacity ?? 0,
        missionRouteVertices: runtime.missionRouteBuffer?.vertexCapacity ?? 0,
        territories: runtime.territoryPointBuffer?.vertexCapacity ?? 0,
    };
}

export function readMapV3Debug(runtime) {
    const renderInfo = runtime.renderer?.info?.render || {};
    return {
        activeChunkCount: runtime.localDetailVisible ? runtime.localDetailCounts.chunkCount : 0,
        atlasSize: `${DEFAULT_ATLAS_WIDTH}x${DEFAULT_ATLAS_HEIGHT}`,
        boundaryLodKey: runtime.activeBoundaryLodKey || 'none',
        boundaryVertexCount: (runtime.activeBoundaryLodSegmentCount || 0) * 2,
        mapV3BoundaryLodKeys: (runtime.territoryPolygonLayer?.boundaryLods || []).map((lod) => lod.key),
        mapV3BoundaryLodOptions: (runtime.territoryPolygonLayer?.boundaryLods || []).map((lod) => ({
            key: lod.key,
            minZoomPercent: lod.minZoomPercent,
            segmentCount: lod.segmentCount,
            tiers: lod.tiers,
            toleranceDegrees: lod.toleranceDegrees,
        })),
        mapV3ActiveBoundarySegmentCount: runtime.activeBoundaryLodSegmentCount || 0,
        mapV3TerritoryPolygonActive: Boolean(runtime.territoryPolygonLayer?.geometryCache),
        mapV3TerritoryPolygonTriangleCount: runtime.territoryPolygonLayer?.fillTerritoryIndexArray?.length ?? 0,
        mapV3TerritoryPolygonBoundarySegmentCount: runtime.territoryPolygonLayer?.boundaryTerritoryIndexArray?.length ?? 0,
        mapV3TerritoryPolygonFillVertexCount: (runtime.territoryPolygonLayer?.fillPositionArray?.length ?? 0) / 3,
        cameraDistance: null,
        cameraFov: null,
        cameraPosition: { ...runtime.cameraPosition },
        cameraZoom: Number(runtime.cameraZoom.toFixed(3)),
        centerPointCount: runtime.territoryPointCount,
        dragSensitivity: Number(runtime.resolveDragSensitivity().toFixed(3)),
        fillTriangleCount: 0,
        instanceCounts: {
            chunks: runtime.localDetailVisible ? runtime.localDetailCounts.chunkCount : 0,
            combatEffectLines: runtime.totalWarCombatEffectLineCount,
            combatEffectPoints: runtime.totalWarCombatEffectPointCount,
            coverageRings: runtime.totalWarCoverageCounts.total,
            entities: runtime.totalWarEntityCount,
            localDetails: runtime.localDetailCounts.rendered,
            missiles: runtime.totalWarMissileArcCount,
            missionRoutes: runtime.totalWarMissionRouteCount,
            territories: runtime.territoryPointCount,
        },
        interactionLod: runtime.interactionLod,
        mapRuntime: 'v3',
        mapV3BufferCapacities: readMapV3DynamicBufferCapacities(runtime),
        mapV3BufferMode: 'reusable-buffer-attributes-draw-range',
        mapV3CoverageCounts: runtime.totalWarCoverageCounts,
        mapV3CoverageRenderedCounts: runtime.totalWarRenderedCoverageCounts,
        mapV3CoverageRenderedRingCount: runtime.totalWarRenderedCoverageCounts.total,
        mapV3CoverageRingRenderLimit: COVERAGE_RING_RENDER_LIMIT,
        mapV3CoverageStyle: 'pixel-plane-coverage-ring-buffer',
        mapV3DynamicBufferReallocations: runtime.dynamicBufferReallocationCount,
        mapV3EntityAnimationStyle: ENTITY_ANIMATION_STYLE,
        mapV3EntityAnimationSummary: runtime.totalWarEntityAnimationSummary,
        mapV3EntityActionFrameStyle: ENTITY_ACTION_FRAME_STYLE,
        mapV3EntityActionFrameSummary: runtime.totalWarEntityActionFrameSummary,
        mapV3EntityDirectionSummary: createMapV3EntityDirectionSummary(runtime.totalWarEntityActionFrameSummary),
        mapV3EntityDirectionStyle: ENTITY_DIRECTION_STYLE,
        mapV3EntitySquadMotionStyle: ENTITY_SQUAD_MOTION_STYLE,
        mapV3EntitySquadMotionSummary: runtime.totalWarEntitySquadMotionSummary,
        mapV3VisualEntityStyle: 'visual-only-worldbox-agent-descriptors-v1',
        mapV3VisualEntitySummary: runtime.totalWarVisualEntitySummary,
        mapV3VisualEntitySamples: runtime.totalWarVisualEntitySamples,
        mapV3EntityAnimationTime: runtime.readEntityAnimationTime(),
        mapV3EntityAnimationFrameIntervalMs: ENTITY_ANIMATION_FRAME_INTERVAL_MS,
        mapV3EntityGlyphAtlas: runtime.totalWarEntityGlyphAtlas,
        mapV3EntityGlyphAtlasSource: runtime.entityGlyphAtlasSource,
        mapV3EntityGlyphAtlasStatus: runtime.entityGlyphAtlasStatus,
        mapV3EntityGlyphStyle: 'pixel-atlas-point-sprite-shader',
        mapV3EntityDrawPointCount: runtime.entityPointGeometry?.drawRange?.count ?? runtime.totalWarEntityCount,
        mapV3EntityPointScreenSize: runtime.entityPointScreenSize ?? null,
        mapV3EntityPointWorldSize: ENTITY_POINT_WORLD_SIZE,
        mapV3EntityPointSizeRange: [ENTITY_POINT_SIZE_MIN_PX, ENTITY_POINT_SIZE_MAX_PX],
        mapV3EntityLayerComposition: runtime.totalWarEntityLayerComposition,
        mapV3EntityLayerDrawCallBudget: 1,
        mapV3EntityMaterialCount: runtime.entityPointMaterial ? 1 : 0,
        mapV3EntityPositionSourceCounts: runtime.totalWarEntityPositionSourceCounts,
        mapV3EntityTextureCount: runtime.entityGlyphTexture ? 1 : 0,
        mapV3LocalBoundaryCounts: runtime.localDetailBoundaryCounts,
        mapV3LocalBoundaryDrawSegmentCount: (runtime.localDetailBoundaryGeometry?.drawRange?.count ?? 0) / 2,
        mapV3LocalBoundaryLineBudget: LOCAL_DETAIL_BOUNDARY_LINE_LIMIT,
        mapV3LocalBoundaryStyle: LOCAL_DETAIL_BOUNDARY_STYLE,
        mapV3LocalBoundaryVisible: runtime.localDetailBoundaryLines?.visible !== false && runtime.localDetailVisible,
        mapV3LocalCorridorCounts: runtime.localDetailCorridorCounts,
        mapV3LocalCorridorDrawSegmentCount: (runtime.localDetailCorridorGeometry?.drawRange?.count ?? 0) / 2,
        mapV3LocalCorridorLineBudget: LOCAL_DETAIL_CORRIDOR_LINE_LIMIT,
        mapV3LocalCorridorStyle: LOCAL_DETAIL_CORRIDOR_STYLE,
        mapV3LocalCorridorVisible: runtime.localDetailCorridorLines?.visible !== false && runtime.localDetailVisible,
        mapV3LocalDetailCounts: runtime.localDetailCounts,
        mapV3LocalDistrictCounts: runtime.localDetailDistrictCounts,
        mapV3LocalDistrictDrawTriangleCount: (runtime.localDetailDistrictGeometry?.drawRange?.count ?? 0) / 3,
        mapV3LocalDistrictStyle: LOCAL_DETAIL_DISTRICT_STYLE,
        mapV3LocalDistrictTileBudget: LOCAL_DETAIL_DISTRICT_TILE_LIMIT,
        mapV3LocalDistrictVisible: runtime.localDetailDistrictMesh?.visible !== false && runtime.localDetailVisible,
        mapV3LocalDetailFilterMode: `${LOCAL_DETAIL_INDEX_MODE}+viewport-selected-neighborhood`,
        mapV3LocalDetailIndexMode: LOCAL_DETAIL_INDEX_MODE,
        mapV3LocalDetailIndexStats: runtime.localDetailIndexStats,
        mapV3LocalDetailPickTargetCount: runtime.shouldRenderLocalDetails() ? runtime.localDetailPickTargets.length : 0,
        mapV3LocalDetailPickTargets: readMapV3LocalDetailPickTargets(runtime, 8),
        mapV3LocalDetailSamples: runtime.localDetailSamples,
        mapV3LocalDetailStyle: LOCAL_DETAIL_STYLE,
        mapV3LocalDetailVisible: runtime.localDetailVisible,
        mapV3LocalDetailPointBudget: LOCAL_DETAIL_POINT_LIMIT,
        mapV3LocalDetailPointCount: runtime.localDetailCounts.rendered,
        mapV3LocalDetailDrawPointCount: runtime.localDetailGeometry?.drawRange?.count ?? 0,
        mapV3LocalDetailMinZoomPercent: LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
        mapV3LocalDetailSelectedNeighborhoodChunkIds: runtime.localDetailCounts.selectedNeighborhoodChunkIds,
        mapV3LocalDetailSelectedNeighborhoodCount: runtime.localDetailCounts.selectedNeighborhood,
        mapV3LocalDetailSelectedTerritoryId: runtime.localDetailCounts.selectedTerritoryId,
        mapV3LocalDetailSourceCounts: runtime.localDetailCounts.bySource,
        mapV3LocalDetailTypeCounts: runtime.localDetailCounts.byKind,
        mapV3LocalDetailZoomThreshold: LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
        mapV3MovingEntitySamples: runtime.totalWarMovingEntitySamples,
        mapV3TrackedEntitySamples: readMapV3TrackedEntitySamples(runtime),
        pickingMode: 'cpu-local-detail-then-nearest-center-90ms',
        renderedBoundaryVertexCount: 0,
        renderMode: 'pixel-strategic-plane-v3',
        rendererDrawCalls: renderInfo.calls ?? 0,
        rendererLines: renderInfo.lines ?? 0,
        rendererPoints: renderInfo.points ?? 0,
        rendererTriangles: renderInfo.triangles ?? 0,
        rendersFillMesh: false,
        rendersGlobalPolygonMesh: false,
        rendersAirDefenseCoverage: runtime.coverageLines?.visible !== false && runtime.totalWarCoverageCounts.airDefense > 0,
        rendersRadarCoverage: runtime.coverageLines?.visible !== false && runtime.totalWarCoverageCounts.radar > 0,
        rendersStrikeCoverage: runtime.coverageLines?.visible !== false && runtime.totalWarCoverageCounts.strike > 0,
        rendersTotalWarCombatEffects: runtime.combatEffectLines?.visible !== false
            && (runtime.totalWarCombatEffectLineCount > 0 || runtime.totalWarCombatEffectPointCount > 0),
        rendersAnimatedTotalWarEntities: runtime.entityPoints?.visible !== false
            && runtime.totalWarEntityAnimationSummary.active > 0,
        rendersLocalDetails: runtime.localDetailPoints?.visible !== false && runtime.localDetailVisible,
        rendersMapV3LocalBoundaries: runtime.localDetailBoundaryLines?.visible !== false && runtime.localDetailVisible
            && runtime.localDetailBoundaryCounts.rendered > 0,
        rendersMapV3LocalCorridors: runtime.localDetailCorridorLines?.visible !== false && runtime.localDetailVisible
            && runtime.localDetailCorridorCounts.rendered > 0,
        rendersMapV3LocalDistricts: runtime.localDetailDistrictMesh?.visible !== false && runtime.localDetailVisible
            && runtime.localDetailDistrictCounts.rendered > 0,
        rendersMapV3LocalDetails: runtime.localDetailPoints?.visible !== false && runtime.localDetailVisible,
        rendersTotalWarEntities: runtime.entityPoints?.visible !== false && runtime.totalWarEntityCount > 0,
        rendersTotalWarConstructionSites: runtime.missionRouteLines?.visible !== false
            && runtime.totalWarConstructionSiteSummary.total > 0,
        rendersTotalWarMarchTrails: runtime.missionRouteLines?.visible !== false && runtime.totalWarMissionRouteCount > 0,
        rendersTotalWarMissileArcs: runtime.missionRouteLines?.visible !== false && runtime.totalWarMissileArcCount > 0,
        rendersWorldOverviewTexture: true,
        runtimeVersion: 3,
        hoveredLocalDetail: runtime.hoveredLocalDetail,
        hoveredTerritoryId: runtime.hoveredTerritoryId,
        lastClickedLocalDetail: runtime.lastClickedLocalDetail,
        mapMode: runtime.latestMapMode,
        selectedTerritoryId: runtime.selectedTerritoryId,
        textureTileCount: 1,
        totalWarCombatEffectCount: runtime.totalWarCombatEffectLineCount + runtime.totalWarCombatEffectPointCount,
        totalWarCombatEffectLineCount: runtime.totalWarCombatEffectLineCount,
        totalWarCombatEffectPointCount: runtime.totalWarCombatEffectPointCount,
        totalWarCombatEffectStyle: 'pixel-plane-line-point-buffer',
        totalWarCombatEffectTypeCounts: runtime.totalWarCombatEffectTypeCounts,
        totalWarCoverageCounts: runtime.totalWarCoverageCounts,
        totalWarCoverageRenderedCounts: runtime.totalWarRenderedCoverageCounts,
        totalWarCoverageStyle: 'pixel-plane-coverage-ring-buffer',
        totalWarEntityCount: runtime.totalWarEntityCount,
        totalWarEntityAnimationStyle: ENTITY_ANIMATION_STYLE,
        totalWarEntityAnimationSummary: runtime.totalWarEntityAnimationSummary,
        totalWarEntityActionFrameStyle: ENTITY_ACTION_FRAME_STYLE,
        totalWarEntityActionFrameSummary: runtime.totalWarEntityActionFrameSummary,
        totalWarEntityDirectionSummary: createMapV3EntityDirectionSummary(runtime.totalWarEntityActionFrameSummary),
        totalWarEntityDirectionStyle: ENTITY_DIRECTION_STYLE,
        totalWarEntitySquadMotionStyle: ENTITY_SQUAD_MOTION_STYLE,
        totalWarEntitySquadMotionSummary: runtime.totalWarEntitySquadMotionSummary,
        totalWarVisualEntityStyle: 'visual-only-worldbox-agent-descriptors-v1',
        totalWarVisualEntitySummary: runtime.totalWarVisualEntitySummary,
        totalWarVisualEntitySamples: runtime.totalWarVisualEntitySamples,
        totalWarEntityAnimationFrameIntervalMs: ENTITY_ANIMATION_FRAME_INTERVAL_MS,
        totalWarEntityGlyphAtlas: runtime.totalWarEntityGlyphAtlas,
        totalWarEntityGlyphAtlasSource: runtime.entityGlyphAtlasSource,
        totalWarEntityGlyphAtlasStatus: runtime.entityGlyphAtlasStatus,
        totalWarEntityGlyphs: runtime.totalWarEntityGlyphSummary,
        totalWarEntityGlyphStyle: 'pixel-atlas-point-sprite-shader',
        totalWarEntityDrawPointCount: runtime.entityPointGeometry?.drawRange?.count ?? runtime.totalWarEntityCount,
        totalWarEntityLayerComposition: runtime.totalWarEntityLayerComposition,
        totalWarEntityLayerDrawCallBudget: 1,
        totalWarEntityMaterialCount: runtime.entityPointMaterial ? 1 : 0,
        totalWarEntityPositionSourceCounts: runtime.totalWarEntityPositionSourceCounts,
        totalWarEntityTextureCount: runtime.entityGlyphTexture ? 1 : 0,
        totalWarLocalDetailCounts: runtime.localDetailCounts,
        totalWarLocalDetailStyle: LOCAL_DETAIL_STYLE,
        totalWarLocalDetailVisible: runtime.localDetailVisible,
        totalWarLocalDetailPointCount: runtime.localDetailCounts.rendered,
        totalWarMovingEntitySamples: runtime.totalWarMovingEntitySamples,
        totalWarTrackedEntitySamples: readMapV3TrackedEntitySamples(runtime),
        totalWarDescriptorVersion: runtime.totalWarDescriptorVersion,
        totalWarConstructionSites: runtime.totalWarConstructionSiteSummary,
        totalWarMarchTrailStyle: 'pixel-plane-line-buffer',
        totalWarMarchTrailCount: runtime.totalWarMissionRouteCount,
        totalWarMissionRouteSegmentCount: runtime.totalWarMissionRouteSegmentCount,
        totalWarMissionRouteStyle: 'pixel-plane-line-buffer',
        totalWarMissileArcCount: runtime.totalWarMissileArcCount,
        totalWarMissileArcStyle: 'pixel-plane-arc-buffer',
        zoomPercent: runtime.getZoomPercent(),
    };
}
