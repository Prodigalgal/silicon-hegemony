import * as THREE from 'three';
import { hashTerritoryRenderState } from '@silicon-hegemony/core/game/renderSignatureHash.js';
import { normalizeLongitude } from '../three/globeMath.js';
import { buildTotalWarSandboxDescriptors } from '../three/totalWarSandboxDescriptors.js';
import {
    applyMapV3Camera,
    bindMapV3Input,
    resolveCanvasSize,
    resolveDragSensitivity,
    resolveVisibleSize,
    unbindMapV3Input,
    updateBaseVisibleSize,
} from './mapV3CameraController.js';
import {
    CAMERA_ZOOM_DEFAULT,
    CAMERA_ZOOM_MAX,
    CAMERA_ZOOM_MIN,
    COMBAT_EFFECT_LIMIT,
    ENTITY_ANIMATION_FRAME_INTERVAL_MS,
    LOCAL_DETAIL_PICK_TARGET_LIMIT,
    LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
    MAP_V3_CLEAR_COLOR,
    WORLD_HEIGHT,
    WORLD_WIDTH,
    clamp,
    mapPositionFromLonLat,
    resolveEntityPointScreenSize,
} from './mapV3Constants.js';
import {
    readMapV3Debug,
    readMapV3LocalDetailPickTargets,
    readMapV3PickTargets,
} from './mapV3DebugReporter.js';
import {
    createMapV3DynamicBufferGeometry,
    updateMapV3DynamicBufferGeometry,
} from './mapV3DynamicBuffer.js';
import {
    buildMapV3EntityPointBuffers,
    buildMapV3TerritoryPointBuffers,
} from './mapV3EntityBuffers.js';
import { createEmptyMapV3EntityLayerComposition } from './mapV3EntityHelpers.js';
import {
    createMapV3EntityGlyphAtlasMetadata,
    normalizeMapV3EntitySpritesheetMetadata,
} from './mapV3EntityShader.js';
import { buildAllMapV3Layers } from './mapV3LayerBuilder.js';
import {
    areMapV3LocalDetailIndexRefsEqual,
    buildMapV3LocalDetailCandidateIndex,
    buildMapV3LocalDetailCandidateIndexSignature,
    buildMapV3LocalDetailSignature,
    createEmptyMapV3LocalDetailIndexStats,
    resolveMapV3LocalDetailIndexRefs,
} from './mapV3LocalDetailIndex.js';
import {
    buildMapV3LocalDetailPointBuffers,
    createEmptyMapV3LocalDetailBoundaryCounts,
    createEmptyMapV3LocalDetailBuffers,
    createEmptyMapV3LocalDetailCorridorCounts,
    createEmptyMapV3LocalDetailCounts,
    createEmptyMapV3LocalDetailDistrictCounts,
} from './mapV3LocalDetailGeometry.js';
import {
    buildMapV3CombatEffectBuffers,
    buildMapV3CombatEffectBuffersFromDescriptors,
    buildMapV3CombatEffectSignature,
    buildMapV3CoverageRingBuffers,
    buildMapV3CoverageSignature,
    buildMapV3MissionRouteBuffers,
    buildMapV3MissionRouteBuffersFromDescriptors,
    buildMapV3MissionRouteSignature,
    buildTotalWarDescriptorSignature,
    createEmptyMapV3ConstructionSiteSummary,
    createEmptyMapV3CoverageCounts,
    summarizeMapV3ConstructionSites,
} from './mapV3OverlayBuffers.js';
import {
    attachMapV3TerritoryGeometry,
    createMapV3TerritoryPolygonLayer,
    disposeMapV3TerritoryLayer,
    setMapV3TerritoryLayerVisible,
    updateMapV3BoundaryLod,
    updateMapV3TerritoryFillColors,
} from './mapV3TerritoryPolygonLayer.js';
import { drawPixelAtlas } from './mapV3WorldSurface.js';
import { MapV3RenderDataPlane } from './renderDataPlane.js';

export function buildMapV3VisualSignature(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null) {
    return hashTerritoryRenderState(data?.territories, mapMode, selectedTerritoryId);
}

export class WorldMapV3Runtime {
    constructor({ container, onDebugChange, onTerritoryClick, onTerritoryHover, onTerritoryOut }) {
        if (!container) throw new Error('WorldMapV3Runtime requires a container element');

        this.container = container;
        this.onDebugChange = onDebugChange;
        this.onTerritoryClick = onTerritoryClick;
        this.onTerritoryHover = onTerritoryHover;
        this.onTerritoryOut = onTerritoryOut;
        this.cameraZoom = CAMERA_ZOOM_DEFAULT;
        this.cameraPosition = { x: 0, y: 0 };
        this.baseVisibleWidth = WORLD_WIDTH;
        this.baseVisibleHeight = WORLD_HEIGHT;
        this.frameHandle = null;
        this.hoveredLocalDetail = null;
        this.hoveredTerritoryId = null;
        this.isDisposed = false;
        this.interactionLod = 'normal';
        this.lastClickedLocalDetail = null;
        this.lastHoverAt = 0;
        this.latestData = null;
        this.latestMapMode = 'POLITICAL';
        this.pointerState = null;
        this.selectedTerritoryId = null;
        this.territoryCenters = [];
        this.territoryCenterHash = null;
        this.territoryCenterCount = -1;
        this.territoryPointCount = 0;
        this.territoryPolygonLayer = createMapV3TerritoryPolygonLayer();
        this.renderDataPlane = new MapV3RenderDataPlane();

        this.totalWarEntityCount = 0;
        this.totalWarCombatEffectLineCount = 0;
        this.totalWarCombatEffectPointCount = 0;
        this.totalWarCombatEffectTypeCounts = {};
        this.totalWarCoverageCounts = createEmptyMapV3CoverageCounts();
        this.totalWarRenderedCoverageCounts = createEmptyMapV3CoverageCounts();
        this.localDetailBoundaryCounts = createEmptyMapV3LocalDetailBoundaryCounts();
        this.localDetailCorridorCounts = createEmptyMapV3LocalDetailCorridorCounts();
        this.localDetailCounts = createEmptyMapV3LocalDetailCounts();
        this.localDetailDistrictCounts = createEmptyMapV3LocalDetailDistrictCounts();
        this.localDetailIndex = null;
        this.localDetailIndexRefs = null;
        this.localDetailIndexSignature = '';
        this.localDetailBuildingVersion = -1;
        this.localDetailIndexStats = createEmptyMapV3LocalDetailIndexStats();
        this.localDetailVisible = false;
        this.localDetailSamples = [];
        this.localDetailPickTargets = [];
        this.totalWarMissileArcCount = 0;
        this.totalWarMissionRouteCount = 0;
        this.totalWarMissionRouteSegmentCount = 0;
        this.totalWarConstructionSiteSummary = createEmptyMapV3ConstructionSiteSummary();
        this.totalWarEntityGlyphAtlas = createMapV3EntityGlyphAtlasMetadata();
        this.entityGlyphAtlasSource = 'fallback';
        this.entityGlyphAtlasStatus = 'fallback';
        this.entityGlyphTextureLoadPromise = null;
        this.entityGlyphMaskTexture = null;

        const initialSummaries = this.renderDataPlane.readSummaries();
        this.totalWarEntityGlyphSummary = initialSummaries.glyphSummary;
        this.totalWarEntityAnimationSummary = initialSummaries.animationSummary;
        this.totalWarEntityActionFrameSummary = initialSummaries.actionFrameSummary;
        this.totalWarEntitySquadMotionSummary = initialSummaries.squadMotionSummary;
        this.totalWarVisualEntitySummary = initialSummaries.visualEntitySummary;
        this.totalWarVisualEntitySamples = initialSummaries.visualEntitySamples;
        this.totalWarEntityLayerComposition = createEmptyMapV3EntityLayerComposition();
        this.totalWarEntityPositionSourceCounts = initialSummaries.positionSourceCounts;
        this.totalWarMovingEntitySamples = initialSummaries.movingEntitySamples;

        this.atlasSignature = '';
        this.territoryPointSignature = '';
        this.combatEffectSignature = '';
        this.coverageSignature = '';
        this.localDetailSignature = '';
        this.missionRouteSignature = '';
        this.totalWarDescriptorSignature = '';
        this.totalWarDescriptorVersion = null;
        this.dynamicBufferReallocationCount = 0;
        this.entityAnimationTimer = null;
        this.lastDebugNotifyAtMs = 0;
        this.lastRenderAtMs = 0;
        this.debugHook = () => JSON.stringify(this.readDebug());

        this.renderer = new THREE.WebGLRenderer({ alpha: false, antialias: true, powerPreference: 'high-performance' });
        this.renderer.setClearColor(MAP_V3_CLEAR_COLOR, 1);
        this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.5));
        this.renderer.domElement.style.display = 'block';
        this.renderer.domElement.style.height = '100%';
        this.renderer.domElement.style.touchAction = 'none';
        this.renderer.domElement.style.width = '100%';
        this.container.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.camera = new THREE.OrthographicCamera(-2, 2, 1, -1, 0.1, 100);
        this.camera.position.set(0, 0, 10);
        this.camera.lookAt(0, 0, 0);

        this.resizeObserver = new ResizeObserver(() => this.resize());
        buildAllMapV3Layers(this);
        bindMapV3Input(this);
        this.resizeObserver.observe(this.container);
        this.resize();
        this.installDebugHooks();
        this.scheduleRender();
    }

    update({ data, mapMode = 'POLITICAL', selectedTerritoryId = null } = {}) {
        this.latestData = data || null;
        this.latestMapMode = mapMode || 'POLITICAL';
        this.selectedTerritoryId = selectedTerritoryId;
        this.updateTerritoryCenters(data);

        const polygonLayerActive = Boolean(this.territoryPolygonLayer?.geometryCache);
        if (polygonLayerActive) {
            updateMapV3TerritoryFillColors(this.territoryPolygonLayer, data, mapMode, selectedTerritoryId);
        }
        setMapV3TerritoryLayerVisible(this.territoryPolygonLayer, { boundary: polygonLayerActive, fill: polygonLayerActive });
        if (polygonLayerActive) this.updateBoundaryLodForZoom();

        const totalWarDescriptors = this.resolveTotalWarDescriptors(data, mapMode);
        const visualSignature = buildMapV3VisualSignature(data, mapMode, selectedTerritoryId);
        this.updateAtlasTexture(data, mapMode, selectedTerritoryId, visualSignature);
        this.updateTerritoryPoints(data, mapMode, selectedTerritoryId, visualSignature);
        this.updateEntityPoints(data, mapMode, totalWarDescriptors);
        this.updateCoverage(data, mapMode);
        this.updateLocalDetails(data, mapMode);
        this.updateMissionRoutes(data, mapMode, totalWarDescriptors);
        this.updateCombatEffects(data, mapMode, totalWarDescriptors);
        this.scheduleRender();
    }

    setTerritoryGeometry(geometryCache) {
        if (this.isDisposed || !geometryCache) return false;
        const attached = attachMapV3TerritoryGeometry(this.territoryPolygonLayer, geometryCache, this.scene);
        if (!attached) return false;

        setMapV3TerritoryLayerVisible(this.territoryPolygonLayer, { boundary: true, fill: true });
        if (this.territoryPointCount !== 0) {
            this.territoryPointCount = 0;
            this.updateDynamicBuffer(this.territoryPointBuffer, { vertexCount: 0 });
        }
        this.territoryPointSignature = 'polygon-layer';
        if (this.latestData) {
            updateMapV3TerritoryFillColors(this.territoryPolygonLayer, this.latestData, this.latestMapMode, this.selectedTerritoryId);
        }
        this.updateBoundaryLodForZoom();
        this.scheduleRender();
        return true;
    }

    updateBoundaryLodForZoom() {
        const lods = this.territoryPolygonLayer?.boundaryLods;
        if (!Array.isArray(lods) || lods.length === 0) return;
        const selected = updateMapV3BoundaryLod(this.territoryPolygonLayer, this.getZoomPercent(), { visible: true });
        if (selected) {
            this.activeBoundaryLodKey = selected.key;
            this.activeBoundaryLodSegmentCount = selected.segmentCount;
            this.onDebugChange?.(this.readDebug());
        }
    }

    updateEntityPointSize() {
        if (this.entityPointMaterial?.uniforms?.cameraZoom) {
            this.entityPointMaterial.uniforms.cameraZoom.value = this.cameraZoom;
        }
        const uniform = this.entityPointMaterial?.uniforms?.pointSize;
        if (!uniform) return;
        const canvasWidth = this.canvasSizeCache?.width || resolveCanvasSize(this)?.width || 0;
        const visible = resolveVisibleSize(this);
        if (!canvasWidth || !visible?.width) return;
        const clamped = resolveEntityPointScreenSize(this.cameraZoom, visible.width / canvasWidth);
        if (uniform.value === clamped) return;
        uniform.value = clamped;
        this.entityPointScreenSize = clamped;
    }

    zoomByPercent(deltaPercent) { this.setZoomPercent(this.getZoomPercent() + deltaPercent); }

    setZoomPercent(zoomPercent) {
        const clampedZoom = clamp(zoomPercent, 0, 100);
        this.cameraZoom = CAMERA_ZOOM_MIN + (clampedZoom / 100) * (CAMERA_ZOOM_MAX - CAMERA_ZOOM_MIN);
        applyMapV3Camera(this);
        this.updateEntityPointSize();
        this.updateBoundaryLodForZoom();
        this.updateLocalDetails(this.latestData, this.latestMapMode);
        this.scheduleRender();
    }

    getZoomPercent() {
        return Math.round(((this.cameraZoom - CAMERA_ZOOM_MIN) / (CAMERA_ZOOM_MAX - CAMERA_ZOOM_MIN)) * 100);
    }

    resetView() {
        this.cameraZoom = CAMERA_ZOOM_DEFAULT;
        this.cameraPosition = { x: 0, y: 0 };
        applyMapV3Camera(this);
        this.updateEntityPointSize();
        this.updateBoundaryLodForZoom();
        this.updateLocalDetails(this.latestData, this.latestMapMode);
        this.scheduleRender();
    }

    resize() {
        const rect = this.container.getBoundingClientRect();
        const width = Math.max(1, Math.floor(rect.width || this.container.clientWidth || 1));
        const height = Math.max(1, Math.floor(rect.height || this.container.clientHeight || 1));
        this.renderer.setSize(width, height, false);
        updateBaseVisibleSize(this, width / height);
        this.canvasSizeCache = { width, height };
        applyMapV3Camera(this);
        this.updateEntityPointSize();
        this.scheduleRender();
    }

    resolveDragSensitivity() { return resolveDragSensitivity(this); }
    readDebug() { return readMapV3Debug(this); }
    readPickTargets(limit = 12) { return readMapV3PickTargets(this, limit); }
    readLocalDetailPickTargets(limit = LOCAL_DETAIL_PICK_TARGET_LIMIT) { return readMapV3LocalDetailPickTargets(this, limit); }

    updateDynamicBuffer(buffer, { colors, positions, scalars, vertexCount }) {
        const result = updateMapV3DynamicBufferGeometry(buffer, { colors, positions, scalars, vertexCount });
        if (result.reallocated) this.dynamicBufferReallocationCount += 1;
        return result;
    }

    shouldRenderLocalDetails() {
        return this.interactionLod === 'normal' && this.getZoomPercent() >= LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD;
    }

    refreshLocalDetailVisibility() {
        const visible = this.shouldRenderLocalDetails();
        this.localDetailVisible = visible;
        if (this.localDetailBoundaryLines) this.localDetailBoundaryLines.visible = visible;
        if (this.localDetailCorridorLines) this.localDetailCorridorLines.visible = visible;
        if (this.localDetailDistrictMesh) this.localDetailDistrictMesh.visible = visible;
        if (this.localDetailPoints) this.localDetailPoints.visible = visible;
        if (!visible) this.hoveredLocalDetail = null;
    }

    setInteractionLod(interactionLod) {
        if (this.interactionLod === interactionLod) return;
        this.interactionLod = interactionLod;
        const isReduced = interactionLod === 'reduced';
        if (this.gridLines) this.gridLines.visible = !isReduced;
        if (this.territoryPoints) this.territoryPoints.visible = !isReduced;
        if (this.entityPoints) this.entityPoints.visible = !isReduced;
        if (this.coverageLines) this.coverageLines.visible = !isReduced;
        const localVis = !isReduced && this.shouldRenderLocalDetails();
        if (this.localDetailPoints) this.localDetailPoints.visible = localVis;
        if (this.localDetailBoundaryLines) this.localDetailBoundaryLines.visible = localVis;
        if (this.localDetailCorridorLines) this.localDetailCorridorLines.visible = localVis;
        if (this.localDetailDistrictMesh) this.localDetailDistrictMesh.visible = localVis;
        if (isReduced) this.hoveredLocalDetail = null;
        if (this.missionRouteLines) this.missionRouteLines.visible = !isReduced;
        if (this.combatEffectLines) this.combatEffectLines.visible = !isReduced;
        if (this.combatEffectPoints) this.combatEffectPoints.visible = !isReduced;
        if (isReduced) this.clearEntityAnimationTimer();
        else if (this.shouldContinueEntityAnimation()) this.scheduleEntityAnimationRender();
        this.scheduleRender();
    }

    scheduleRender() {
        if (this.isDisposed || this.frameHandle !== null) return;
        this.frameHandle = requestAnimationFrame(() => {
            this.frameHandle = null;
            this.render();
        });
    }

    render() {
        if (this.isDisposed) return;
        const nowMs = performance.now();
        this.lastRenderAtMs = nowMs;
        if (this.entityPointMaterial?.uniforms?.elapsedTime) {
            this.entityPointMaterial.uniforms.elapsedTime.value = nowMs / 1000;
        }
        this.renderer.render(this.scene, this.camera);
        if (this.interactionLod === 'normal' && nowMs - this.lastDebugNotifyAtMs >= 500) {
            this.lastDebugNotifyAtMs = nowMs;
            this.onDebugChange?.(this.readDebug());
        }
        if (this.shouldContinueEntityAnimation()) this.scheduleEntityAnimationRender();
    }

    scheduleEntityAnimationRender() {
        if (this.isDisposed || this.entityAnimationTimer !== null || this.frameHandle !== null) return;
        this.entityAnimationTimer = setTimeout(() => {
            this.entityAnimationTimer = null;
            if (this.shouldContinueEntityAnimation()) this.scheduleRender();
        }, ENTITY_ANIMATION_FRAME_INTERVAL_MS);
    }

    clearEntityAnimationTimer() {
        if (this.entityAnimationTimer !== null) {
            clearTimeout(this.entityAnimationTimer);
            this.entityAnimationTimer = null;
        }
    }

    readEntityAnimationTime() {
        const elapsedTime = this.entityPointMaterial?.uniforms?.elapsedTime?.value;
        return Number.isFinite(elapsedTime) ? Number(elapsedTime.toFixed(2)) : 0;
    }

    shouldContinueEntityAnimation() {
        return this.interactionLod === 'normal'
            && this.entityPoints?.visible !== false
            && (this.totalWarEntityAnimationSummary.active ?? 0) > 0;
    }

    updateTerritoryCenters(data = {}) {
        const territories = data?.territories || {};
        let count = 0;
        let hash = 0x811c9dc5;
        for (const id in territories) {
            if (!Object.prototype.hasOwnProperty.call(territories, id)) continue;
            const t = territories[id];
            hash = Math.imul(hash ^ Math.round(Number(t?.longitude || 0) * 1000), 0x01000193) >>> 0;
            hash = Math.imul(hash ^ Math.round(Number(t?.latitude || 0) * 1000), 0x01000193) >>> 0;
            count += 1;
        }
        if (count === this.territoryCenterCount && hash === this.territoryCenterHash) return;
        this.territoryCenterCount = count;
        this.territoryCenterHash = hash;
        const centers = [];
        for (const territoryId in territories) {
            if (!Object.prototype.hasOwnProperty.call(territories, territoryId)) continue;
            const territory = territories[territoryId];
            const position = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
            if (!position) continue;
            centers.push({
                ...position,
                latitude: clamp(Number(territory.latitude), -90, 90),
                longitude: normalizeLongitude(Number(territory.longitude)),
                territoryId,
            });
        }
        this.territoryCenters = centers;
    }

    updateAtlasTexture(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null, visualSignature = null) {
        const polygonLayerActive = Boolean(this.territoryPolygonLayer?.geometryCache);
        const signature = `${polygonLayerActive ? 'poly' : 'blocks'}|${visualSignature ?? buildMapV3VisualSignature(data, mapMode, selectedTerritoryId)}`;
        if (signature === this.atlasSignature) return;
        this.atlasSignature = signature;
        drawPixelAtlas(this.atlasCanvas.getContext('2d'), data, mapMode, selectedTerritoryId, { skipTerritoryBlocks: polygonLayerActive });
        this.worldTexture.needsUpdate = true;
    }

    updateTerritoryPoints(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null, visualSignature = null) {
        if (this.territoryPolygonLayer?.geometryCache) {
            if (this.territoryPointCount !== 0) {
                this.territoryPointCount = 0;
                this.updateDynamicBuffer(this.territoryPointBuffer, { vertexCount: 0 });
            }
            this.territoryPointSignature = 'polygon-layer';
            return;
        }
        const signature = visualSignature ?? buildMapV3VisualSignature(data, mapMode, selectedTerritoryId);
        if (signature === this.territoryPointSignature) return;
        this.territoryPointSignature = signature;
        const buffers = buildMapV3TerritoryPointBuffers(data, mapMode, selectedTerritoryId);
        this.territoryPointCount = buffers.pointCount;
        this.updateDynamicBuffer(this.territoryPointBuffer, { colors: buffers.colors, positions: buffers.positions, vertexCount: buffers.pointCount });
    }

    updateEntityPoints(data = {}, mapMode = 'POLITICAL', descriptors = null) {
        const syncResult = this.renderDataPlane.sync({ data, descriptors, entityPointBuffer: this.entityPointBuffer, mapMode });
        if (!syncResult.changed) return;
        if (syncResult.reallocated) this.dynamicBufferReallocationCount += 1;
        const summaries = this.renderDataPlane.readSummaries();
        this.totalWarEntityCount = summaries.livePointCount;
        this.totalWarEntityGlyphSummary = summaries.glyphSummary;
        this.totalWarEntityAnimationSummary = summaries.animationSummary;
        this.totalWarEntityActionFrameSummary = summaries.actionFrameSummary;
        this.totalWarEntitySquadMotionSummary = summaries.squadMotionSummary;
        this.totalWarVisualEntitySummary = summaries.visualEntitySummary;
        this.totalWarVisualEntitySamples = summaries.visualEntitySamples;
        this.totalWarEntityLayerComposition = summaries.layerComposition;
        this.totalWarEntityPositionSourceCounts = summaries.positionSourceCounts;
        this.totalWarMovingEntitySamples = summaries.movingEntitySamples;
        if (this.shouldContinueEntityAnimation()) this.scheduleEntityAnimationRender();
        else this.clearEntityAnimationTimer();
    }

    updateCoverage(data = {}, mapMode = 'POLITICAL') {
        const options = { coverageEntityIds: this.renderDataPlane.coverageEntityIds, coverageVersion: this.renderDataPlane.coverageVersion };
        const signature = buildMapV3CoverageSignature(data, mapMode, options);
        if (signature === this.coverageSignature) return;
        this.coverageSignature = signature;
        const buffers = buildMapV3CoverageRingBuffers(data, mapMode, options);
        this.totalWarCoverageCounts = buffers.coverageCounts;
        this.totalWarRenderedCoverageCounts = buffers.renderedCoverageCounts;
        this.updateDynamicBuffer(this.coverageBuffer, { colors: buffers.colors, positions: buffers.positions, vertexCount: buffers.segmentCount * 2 });
    }

    resolveLocalDetailCandidateIndex(data = {}) {
        const refs = resolveMapV3LocalDetailIndexRefs(data);
        const buildingVersion = this.renderDataPlane.localDetailBuildingVersion;
        if (
            this.localDetailIndex
            && this.localDetailBuildingVersion === buildingVersion
            && this.localDetailIndexRefs?.settlementsById === refs.settlementsById
            && this.localDetailIndexRefs?.territoriesById === refs.territoriesById
            && areMapV3LocalDetailIndexRefsEqual(refs, this.localDetailIndexRefs)
        ) {
            return this.localDetailIndex;
        }
        const buildOptions = { buildingIds: this.renderDataPlane.localDetailBuildingIds };
        const signature = buildMapV3LocalDetailCandidateIndexSignature(data, buildOptions);
        if (this.localDetailIndex && signature === this.localDetailIndexSignature) {
            this.localDetailIndexRefs = refs;
            this.localDetailBuildingVersion = buildingVersion;
            return this.localDetailIndex;
        }
        const candidateIndex = buildMapV3LocalDetailCandidateIndex(data, { ...buildOptions, signature });
        this.localDetailIndex = candidateIndex;
        this.localDetailIndexRefs = refs;
        this.localDetailIndexSignature = candidateIndex.signature;
        this.localDetailBuildingVersion = buildingVersion;
        return candidateIndex;
    }

    updateLocalDetails(data = {}, mapMode = 'POLITICAL') {
        const visible = this.shouldRenderLocalDetails();
        const visibleSize = resolveVisibleSize(this);
        const candidateIndex = visible ? this.resolveLocalDetailCandidateIndex(data) : null;
        const signature = buildMapV3LocalDetailSignature(data, mapMode, {
            cameraPosition: this.cameraPosition, candidateIndex, selectedTerritoryId: this.selectedTerritoryId,
            visible, visibleSize, zoomPercent: this.getZoomPercent(),
        });
        if (signature === this.localDetailSignature) {
            this.refreshLocalDetailVisibility();
            return;
        }
        this.localDetailSignature = signature;
        const buffers = visible
            ? buildMapV3LocalDetailPointBuffers(data, mapMode, { cameraPosition: this.cameraPosition, candidateIndex, selectedTerritoryId: this.selectedTerritoryId, visibleSize })
            : createEmptyMapV3LocalDetailBuffers();
        this.localDetailCounts = buffers.detailCounts;
        this.localDetailBoundaryCounts = buffers.boundaryCounts;
        this.localDetailCorridorCounts = buffers.corridorCounts;
        this.localDetailDistrictCounts = buffers.districtCounts;
        this.localDetailIndexStats = buffers.indexStats;
        this.localDetailPickTargets = buffers.pickTargets;
        this.localDetailSamples = buffers.samples;
        this.updateDynamicBuffer(this.localDetailBoundaryBuffer, { colors: buffers.boundaryColors, positions: buffers.boundaryPositions, vertexCount: buffers.boundarySegmentCount * 2 });
        this.updateDynamicBuffer(this.localDetailCorridorBuffer, { colors: buffers.corridorColors, positions: buffers.corridorPositions, vertexCount: buffers.corridorSegmentCount * 2 });
        this.updateDynamicBuffer(this.localDetailDistrictBuffer, { colors: buffers.districtColors, positions: buffers.districtPositions, vertexCount: buffers.districtTriangleCount * 3 });
        this.updateDynamicBuffer(this.localDetailBuffer, { colors: buffers.colors, positions: buffers.positions, scalars: { kindCode: buffers.kindCodes }, vertexCount: buffers.pointCount });
        this.refreshLocalDetailVisibility();
    }

    resolveTotalWarDescriptors(data = {}, mapMode = 'POLITICAL') {
        const signature = buildTotalWarDescriptorSignature(data, mapMode);
        if (signature === this.totalWarDescriptorSignature && this.totalWarDescriptors) return this.totalWarDescriptors;
        this.totalWarDescriptorSignature = signature;
        this.totalWarDescriptors = buildTotalWarSandboxDescriptors(data?.totalWarSandbox, data?.territories, data?.factions, {}, {
            combatEffectRadius: 1, entityRadius: 1, marchTrailRadius: 1, maxCombatEffects: COMBAT_EFFECT_LIMIT, missionRadius: 1, skipEntityDescriptors: true,
        });
        this.totalWarDescriptorVersion = this.totalWarDescriptors?.descriptorVersion ?? null;
        this.totalWarConstructionSiteSummary = summarizeMapV3ConstructionSites(this.totalWarDescriptors?.constructionSiteDescriptors);
        return this.totalWarDescriptors;
    }

    updateMissionRoutes(data = {}, mapMode = 'POLITICAL', descriptors = null) {
        const signature = buildMapV3MissionRouteSignature(data, mapMode, descriptors);
        if (signature === this.missionRouteSignature) return;
        this.missionRouteSignature = signature;
        const buffers = buildMapV3MissionRouteBuffers(data, mapMode, descriptors, { missileArcPoints: 17 });
        this.totalWarMissionRouteCount = buffers.routeCount;
        this.totalWarMissileArcCount = buffers.missileArcCount;
        this.totalWarMissionRouteSegmentCount = buffers.segmentCount;
        this.updateDynamicBuffer(this.missionRouteBuffer, { colors: buffers.colors, positions: buffers.positions, vertexCount: buffers.segmentCount * 2 });
    }

    updateCombatEffects(data = {}, mapMode = 'POLITICAL', descriptors = null) {
        const signature = buildMapV3CombatEffectSignature(data, mapMode, descriptors);
        if (signature === this.combatEffectSignature) return;
        this.combatEffectSignature = signature;
        const buffers = buildMapV3CombatEffectBuffers(data, mapMode, descriptors);
        this.totalWarCombatEffectLineCount = buffers.lineCount;
        this.totalWarCombatEffectPointCount = buffers.pointCount;
        this.totalWarCombatEffectTypeCounts = buffers.effectTypeCounts || {};
        this.updateDynamicBuffer(this.combatEffectLineBuffer, { colors: buffers.lineColors, positions: buffers.linePositions, vertexCount: buffers.lineCount * 2 });
        this.updateDynamicBuffer(this.combatEffectPointBuffer, { colors: buffers.pointColors, positions: buffers.pointPositions, vertexCount: buffers.pointCount });
    }

    installDebugHooks() {
        if (typeof window === 'undefined') return;
        window.render_map_v3_to_text = this.debugHook;
        window.render_map_to_text = this.debugHook;
    }

    uninstallDebugHooks() {
        if (typeof window === 'undefined') return;
        if (window.render_map_v3_to_text === this.debugHook) delete window.render_map_v3_to_text;
        if (window.render_map_to_text === this.debugHook) delete window.render_map_to_text;
    }

    dispose() {
        this.isDisposed = true;
        if (this.frameHandle !== null) {
            cancelAnimationFrame(this.frameHandle);
            this.frameHandle = null;
        }
        this.clearEntityAnimationTimer();
        this.resizeObserver?.disconnect();
        unbindMapV3Input(this);
        this.uninstallDebugHooks();
        disposeMapV3TerritoryLayer(this.territoryPolygonLayer, this.scene);
        this.scene?.traverse?.((child) => {
            child.geometry?.dispose?.();
            if (Array.isArray(child.material)) child.material.forEach((m) => m?.dispose?.());
            else child.material?.dispose?.();
        });
        this.entityGlyphTexture?.dispose?.();
        this.entityGlyphMaskTexture?.dispose?.();
        this.worldTexture?.dispose();
        this.renderer?.dispose();
        this.renderer?.domElement?.remove();
    }
}

export {
    buildMapV3CombatEffectBuffers,
    buildMapV3CombatEffectBuffersFromDescriptors,
    buildMapV3CoverageRingBuffers,
    buildMapV3EntityPointBuffers,
    buildMapV3LocalDetailCandidateIndex,
    buildMapV3LocalDetailPointBuffers,
    buildMapV3MissionRouteBuffers,
    buildMapV3MissionRouteBuffersFromDescriptors,
    buildMapV3TerritoryPointBuffers,
    createMapV3DynamicBufferGeometry,
    createMapV3EntityGlyphAtlasMetadata,
    drawPixelAtlas,
    mapPositionFromLonLat,
    normalizeMapV3EntitySpritesheetMetadata,
    resolveEntityPointScreenSize,
    updateMapV3DynamicBufferGeometry,
};
