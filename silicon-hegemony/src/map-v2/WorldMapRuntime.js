import { CAMERA_DISTANCE_MAX, CAMERA_DISTANCE_MIN, CENTER_POINT_RADIUS } from './mapV2Settings.js';
import {
    createEmptyTotalWarEntityGlyphSummary,
    createTotalWarCombatEffectLayer,
    createTotalWarEntityLayer,
    createTotalWarMarchTrailLayer,
    resolveTotalWarDescriptors,
    updateTotalWarCombatEffectLayer,
    updateTotalWarEntityLayer,
    updateTotalWarMarchTrailLayer,
} from './mapV2SandboxLayers.js';
import * as THREE from 'three';
import { setGlobalMapInteractionActive } from './mapV2Math.js';
import {
    bindInput,
    clearHover,
    getZoomPercent,
    handleHover,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    pickTerritoryFromEvent,
    resolveDragSensitivity,
    setZoomPercent,
    unbindInput,
} from './mapV2Input.js';
import { DEG_TO_RAD, vector3ToLonLat } from '../three/globeMath.js';
import { buildVisualSignature, drawAtlas } from './mapV2Atlas.js';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';

export { summarizeMapV2TotalWarEntityGlyphs } from './mapV2SandboxLayers.js';
export { buildMapV2GeometrySnapshot } from './mapV2Math.js';
export { buildMapV2MarchTrailBuffers } from './mapV2SandboxLayers.js';
export { buildMapV2CombatEffectBuffers } from './mapV2SandboxLayers.js';



const CAMERA_DISTANCE_DEFAULT = 2.85;

const CAMERA_FOV = 42;

const DEFAULT_ROTATION = [100, -25, 0];

const DEFAULT_ATLAS_WIDTH = 512;

const DEFAULT_ATLAS_HEIGHT = 256;


const MAP_V2_ATLAS_GRID_ALPHA = 0.42;

const MAP_V2_ATLAS_TERRITORY_ALPHA = 0.92;

const MAP_V2_ATLAS_TERRITORY_PIXEL_SIZE = 4;

const MAP_V2_ATLAS_SELECTED_PIXEL_SIZE = 8;

const MAP_V2_BOUNDARY_COLOR = 0xe7fbff;

export class WorldMapRuntime {
    constructor({
        container,
        onDebugChange,
        onTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
    }) {
        if (!container) {
            throw new Error('WorldMapRuntime requires a container element');
        }

        this.container = container;
        this.onDebugChange = onDebugChange;
        this.onTerritoryClick = onTerritoryClick;
        this.onTerritoryHover = onTerritoryHover;
        this.onTerritoryOut = onTerritoryOut;
        this.cameraDistance = CAMERA_DISTANCE_DEFAULT;
        this.rotation = [...DEFAULT_ROTATION];
        this.interactionLod = 'normal';
        this.frameHandle = null;
        this.isDisposed = false;
        this.pointerState = null;
        this.latestData = null;
        this.latestMapMode = 'POLITICAL';
        this.selectedTerritoryId = null;
        this.territoryCenters = [];
        this.lastHoverAt = 0;
        this.hoveredTerritoryId = null;
        this.boundaryLodKey = null;
        this.boundaryVertexCount = 0;
        this.centerPointCount = 0;
        this.totalWarEntityCount = 0;
        this.totalWarEntityGlyphSummary = createEmptyTotalWarEntityGlyphSummary();
        this.totalWarMarchTrailCount = 0;
        this.totalWarCombatEffectCount = 0;
        this.totalWarCombatEffectLineCount = 0;
        this.totalWarCombatEffectPointCount = 0;
        this.atlasSignature = '';
        this.centerColorSignature = '';
        this.boundarySignature = '';
        this.totalWarEntitySignature = '';
        this.totalWarMarchTrailSignature = '';
        this.totalWarCombatEffectSignature = '';
        this.totalWarDescriptors = null;
        this.totalWarDescriptorSignature = '';
        this.debugHook = () => JSON.stringify(this.readDebug());

        this.renderer = new THREE.WebGLRenderer({
            alpha: true,
            antialias: true,
            powerPreference: 'high-performance',
        });
        this.renderer.setClearColor(0x02060b, 1);
        this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.5));
        this.renderer.domElement.style.display = 'block';
        this.renderer.domElement.style.height = '100%';
        this.renderer.domElement.style.touchAction = 'none';
        this.renderer.domElement.style.width = '100%';
        this.container.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100);
        this.camera.position.set(0, 0, this.cameraDistance);
        this.camera.lookAt(0, 0, 0);

        this.globeGroup = new THREE.Group();
        this.scene.add(this.globeGroup);

        this.raycaster = new THREE.Raycaster();
        this.pointerNdc = new THREE.Vector2();
        this.resizeObserver = new ResizeObserver(() => this.resize());

        this.createGlobe();
        this.createBoundaryLayer();
        this.createCenterPointLayer();
        this.createTotalWarMarchTrailLayer();
        this.createTotalWarEntityLayer();
        this.createTotalWarCombatEffectLayer();
        this.bindInput();
        this.resizeObserver.observe(this.container);
        this.resize();
        this.installDebugHooks();
        this.scheduleRender();
    }

    update({
        data,
        geometry,
        mapMode = 'POLITICAL',
        selectedTerritoryId = null,
        territoryCatalog = null,
    } = {}) {
        this.latestData = data || null;
        this.latestMapMode = mapMode || 'POLITICAL';
        this.selectedTerritoryId = selectedTerritoryId;
        this.territoryCatalog = territoryCatalog;
        this.updateBoundaryGeometry(geometry);
        this.updateCenterPointGeometry(geometry);
        this.updateTerritoryCenters(data, territoryCatalog, geometry);
        this.updateAtlasTexture(data, mapMode, selectedTerritoryId);
        this.updateCenterPointColors(data, mapMode, selectedTerritoryId);
        const totalWarDescriptors = this.resolveTotalWarDescriptors(data, territoryCatalog, mapMode);
        this.updateTotalWarMarchTrailLayer(totalWarDescriptors, mapMode);
        this.updateTotalWarEntityLayer(totalWarDescriptors, mapMode);
        this.updateTotalWarCombatEffectLayer(totalWarDescriptors, mapMode);
        this.scheduleRender();
    }

    zoomByPercent(deltaPercent) {
        this.setZoomPercent(this.getZoomPercent() + deltaPercent);
    }

    resetView() {
        this.cameraDistance = CAMERA_DISTANCE_DEFAULT;
        this.rotation = [...DEFAULT_ROTATION];
        this.applyCamera();
        this.applyRotation();
        this.scheduleRender();
    }

    readDebug() {
        const renderInfo = this.renderer?.info?.render || {};
        return {
            atlasSize: `${DEFAULT_ATLAS_WIDTH}x${DEFAULT_ATLAS_HEIGHT}`,
            boundaryLodKey: this.boundaryLodKey,
            boundaryVertexCount: this.boundaryVertexCount,
            cameraDistance: this.cameraDistance,
            cameraFov: CAMERA_FOV,
            centerPointCount: this.centerPointCount,
            dragSensitivity: this.resolveDragSensitivity(),
            fillTriangleCount: null,
            interactionLod: this.interactionLod,
            mapRuntime: 'v2',
            runtimeVersion: 2,
            renderedBoundaryVertexCount: this.boundaryLines?.visible === false ? 0 : this.boundaryVertexCount,
            rendererDrawCalls: renderInfo.calls ?? 0,
            rendererLines: renderInfo.lines ?? 0,
            rendererPoints: renderInfo.points ?? 0,
            rendererTriangles: renderInfo.triangles ?? 0,
            renderMode: 'world-globe-v2',
            rendersFillMesh: false,
            rendersTotalWarCombatEffects: this.totalWarCombatEffects?.visible !== false && this.totalWarCombatEffectCount > 0,
            rendersTotalWarMarchTrails: this.totalWarMarchTrails?.visible !== false && this.totalWarMarchTrailCount > 0,
            rendersTotalWarEntities: this.totalWarEntities?.visible !== false && this.totalWarEntityCount > 0,
            rendersWorldOverviewTexture: true,
            rotation: [...this.rotation],
            totalWarCombatEffectCount: this.totalWarCombatEffectCount,
            totalWarCombatEffectLineCount: this.totalWarCombatEffectLineCount,
            totalWarCombatEffectPointCount: this.totalWarCombatEffectPointCount,
            totalWarCombatEffectStyle: 'line-point-buffer',
            totalWarEntityCount: this.totalWarEntityCount,
            totalWarEntityGlyphs: this.totalWarEntityGlyphSummary,
            totalWarMarchTrailCount: this.totalWarMarchTrailCount,
            totalWarMarchTrailStyle: 'line-segment-buffer',
            zoomPercent: this.getZoomPercent(),
        };
    }

    dispose() {
        this.isDisposed = true;
        if (this.frameHandle !== null) {
            cancelAnimationFrame(this.frameHandle);
            this.frameHandle = null;
        }

        this.resizeObserver?.disconnect();
        this.unbindInput();
        this.uninstallDebugHooks();
        setGlobalMapInteractionActive(false);
        this.disposeObject(this.globeGroup);
        this.globeTexture?.dispose();
        this.renderer?.dispose();
        this.renderer?.domElement?.remove();
    }

    createGlobe() {
        this.atlasCanvas = document.createElement('canvas');
        this.atlasCanvas.width = DEFAULT_ATLAS_WIDTH;
        this.atlasCanvas.height = DEFAULT_ATLAS_HEIGHT;
        this.globeTexture = new THREE.CanvasTexture(this.atlasCanvas);
        this.globeTexture.colorSpace = THREE.SRGBColorSpace;
        this.globeTexture.anisotropy = 2;

        const geometry = new THREE.SphereGeometry(1, 96, 48);
        const material = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            map: this.globeTexture,
        });
        this.globeMesh = new THREE.Mesh(geometry, material);
        this.globeGroup.add(this.globeMesh);
        this.updateAtlasTexture();
    }

    createBoundaryLayer() {
        this.boundaryGeometry = new THREE.BufferGeometry();
        this.boundaryMaterial = new THREE.LineBasicMaterial({
            color: 0xb9f8ff,
            depthWrite: false,
            opacity: 0.72,
            transparent: true,
        });
        this.boundaryLines = new THREE.LineSegments(this.boundaryGeometry, this.boundaryMaterial);
        this.boundaryLines.renderOrder = 2;
        this.globeGroup.add(this.boundaryLines);
    }

    createCenterPointLayer() {
        this.centerGeometry = new THREE.BufferGeometry();
        this.centerMaterial = new THREE.PointsMaterial({
            depthWrite: false,
            opacity: 0.94,
            size: 0.02,
            sizeAttenuation: true,
            transparent: true,
            vertexColors: true,
        });
        this.centerPoints = new THREE.Points(this.centerGeometry, this.centerMaterial);
        this.centerPoints.renderOrder = 3;
        this.globeGroup.add(this.centerPoints);
    }

    createTotalWarMarchTrailLayer() {
        return createTotalWarMarchTrailLayer(this);
    }

    createTotalWarEntityLayer() {
        return createTotalWarEntityLayer(this);
    }

    createTotalWarCombatEffectLayer() {
        return createTotalWarCombatEffectLayer(this);
    }

    bindInput() {
        return bindInput(this);
    }

    unbindInput() {
        return unbindInput(this);
    }

    onPointerDown(...args) {
        return onPointerDown(this, ...args);
    }

    onPointerMove(...args) {
        return onPointerMove(this, ...args);
    }

    onPointerUp(...args) {
        return onPointerUp(this, ...args);
    }

    onWheel(...args) {
        return onWheel(this, ...args);
    }

    handleHover(...args) {
        return handleHover(this, ...args);
    }

    clearHover() {
        return clearHover(this);
    }

    pickTerritoryFromEvent(...args) {
        return pickTerritoryFromEvent(this, ...args);
    }

    resize() {
        const width = Math.max(1, this.container.clientWidth || 1);
        const height = Math.max(1, this.container.clientHeight || 1);
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.applyCamera();
        this.scheduleRender();
    }

    applyCamera() {
        this.camera.position.set(0, 0, this.cameraDistance);
        this.camera.lookAt(0, 0, 0);
        this.camera.updateProjectionMatrix();
    }

    applyRotation() {
        this.globeGroup.rotation.set(
            -(this.rotation[1] ?? 0) * DEG_TO_RAD,
            (this.rotation[0] ?? 0) * DEG_TO_RAD,
            (this.rotation[2] ?? 0) * DEG_TO_RAD,
        );
    }

    applyInteractionLod() {
        const isReduced = this.interactionLod === 'reduced';
        setGlobalMapInteractionActive(isReduced);
        if (this.boundaryLines) {
            this.boundaryLines.visible = !isReduced;
        }
        if (this.centerPoints) {
            this.centerPoints.visible = !isReduced;
        }
        if (this.totalWarMarchTrails) {
            this.totalWarMarchTrails.visible = !isReduced;
        }
        if (this.totalWarEntities) {
            this.totalWarEntities.visible = !isReduced;
        }
        if (this.totalWarCombatEffects) {
            this.totalWarCombatEffects.visible = !isReduced;
        }
    }

    scheduleRender() {
        if (this.isDisposed || this.frameHandle !== null) {
            return;
        }

        this.frameHandle = requestAnimationFrame(() => {
            this.frameHandle = null;
            this.render();
        });
    }

    render() {
        if (this.isDisposed) {
            return;
        }

        this.renderer.render(this.scene, this.camera);
        if (this.interactionLod === 'normal') {
            this.onDebugChange?.(this.readDebug());
        }
    }

    updateBoundaryGeometry(geometry = {}) {
        const boundaryPositions = geometry?.boundaryPositions;
        const signature = `${geometry?.boundaryLodKey || 'none'}:${boundaryPositions?.length || 0}`;
        if (signature === this.boundarySignature) {
            return;
        }

        this.boundarySignature = signature;
        this.boundaryLodKey = geometry?.boundaryLodKey || null;
        this.boundaryVertexCount = boundaryPositions ? boundaryPositions.length / 3 : 0;
        this.boundaryGeometry.dispose();
        this.boundaryGeometry = new THREE.BufferGeometry();
        if (boundaryPositions?.length) {
            this.boundaryGeometry.setAttribute('position', new THREE.BufferAttribute(boundaryPositions, 3));
        }
        this.boundaryLines.geometry = this.boundaryGeometry;
    }

    updateCenterPointGeometry(geometry = {}) {
        const centerPositions = geometry?.centerPositions;
        const centerTerritoryIds = geometry?.centerTerritoryIds;
        if (!centerPositions?.length || !Array.isArray(centerTerritoryIds)) {
            return;
        }

        const signature = `${centerPositions.length}:${centerTerritoryIds.length}`;
        if (signature === this.centerGeometrySignature) {
            return;
        }

        this.centerGeometrySignature = signature;
        this.centerTerritoryIds = centerTerritoryIds;
        this.centerPointCount = centerTerritoryIds.length;
        this.centerGeometry.dispose();
        this.centerGeometry = new THREE.BufferGeometry();
        this.centerGeometry.setAttribute('position', new THREE.BufferAttribute(centerPositions, 3));
        this.centerGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(centerTerritoryIds.length * 3), 3));
        this.centerPoints.geometry = this.centerGeometry;
        this.centerColorSignature = '';
    }

    updateTerritoryCenters(data, territoryCatalog, geometry = {}) {
        const territories = data?.territories || {};
        const definitionsById = territoryCatalog?.definitionsById || {};
        const centerPositions = geometry?.centerPositions;
        const centerTerritoryIds = geometry?.centerTerritoryIds;
        const signature = `${Object.keys(territories).length}:${centerTerritoryIds?.length || 0}:${territoryCatalog?.allTerritoryIds?.length || 0}`;
        if (signature === this.territoryCenterSignature) {
            return;
        }

        this.territoryCenterSignature = signature;
        if (centerPositions?.length && Array.isArray(centerTerritoryIds)) {
            this.territoryCenters = centerTerritoryIds.map((territoryId, index) => {
                const vector = new THREE.Vector3(
                    centerPositions[index * 3],
                    centerPositions[index * 3 + 1],
                    centerPositions[index * 3 + 2],
                );
                return {
                    latitude: vector3ToLonLat(vector)?.latitude,
                    longitude: vector3ToLonLat(vector)?.longitude,
                    territoryId,
                };
            }).filter((item) => Number.isFinite(item.longitude) && Number.isFinite(item.latitude));
            return;
        }

        this.territoryCenters = Object.entries(territories).map(([territoryId, territory]) => {
            const definition = definitionsById[territoryId] || territory;
            return {
                latitude: definition.latitude,
                longitude: definition.longitude,
                territoryId,
            };
        }).filter((item) => Number.isFinite(item.longitude) && Number.isFinite(item.latitude));
    }

    updateAtlasTexture(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null) {
        const signature = buildVisualSignature(data, mapMode, selectedTerritoryId);
        if (signature === this.atlasSignature) {
            return;
        }

        this.atlasSignature = signature;
        const context = this.atlasCanvas.getContext('2d');
        drawAtlas(context, data, mapMode, selectedTerritoryId);
        this.globeTexture.needsUpdate = true;
    }

    updateCenterPointColors(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null) {
        if (!this.centerGeometry?.attributes?.color || !Array.isArray(this.centerTerritoryIds)) {
            return;
        }

        const signature = buildVisualSignature(data, mapMode, selectedTerritoryId);
        if (signature === this.centerColorSignature) {
            return;
        }

        this.centerColorSignature = signature;
        const colors = this.centerGeometry.attributes.color.array;
        const color = new THREE.Color();
        this.centerTerritoryIds.forEach((territoryId, index) => {
            const territory = data?.territories?.[territoryId];
            color.setHex(resolveMapViewColor(territory, data?.factions, mapMode, selectedTerritoryId === territoryId));
            colors[index * 3] = color.r;
            colors[index * 3 + 1] = color.g;
            colors[index * 3 + 2] = color.b;
        });
        this.centerGeometry.attributes.color.needsUpdate = true;
    }

    resolveTotalWarDescriptors(...args) {
        return resolveTotalWarDescriptors(this, ...args);
    }

    updateTotalWarMarchTrailLayer(...args) {
        return updateTotalWarMarchTrailLayer(this, ...args);
    }

    updateTotalWarEntityLayer(...args) {
        return updateTotalWarEntityLayer(this, ...args);
    }

    updateTotalWarCombatEffectLayer(...args) {
        return updateTotalWarCombatEffectLayer(this, ...args);
    }

    setZoomPercent(...args) {
        return setZoomPercent(this, ...args);
    }

    getZoomPercent() {
        return getZoomPercent(this);
    }

    resolveDragSensitivity() {
        return resolveDragSensitivity(this);
    }

    installDebugHooks() {
        if (typeof window === 'undefined') {
            return;
        }

        window.render_map_v2_to_text = this.debugHook;
        window.render_map_to_text = this.debugHook;
    }

    uninstallDebugHooks() {
        if (typeof window === 'undefined') {
            return;
        }

        if (window.render_map_v2_to_text === this.debugHook) {
            delete window.render_map_v2_to_text;
        }
        if (window.render_map_to_text === this.debugHook) {
            delete window.render_map_to_text;
        }
    }

    disposeObject(object) {
        object?.traverse?.((child) => {
            child.geometry?.dispose?.();
            if (Array.isArray(child.material)) {
                child.material.forEach((material) => material?.dispose?.());
            } else {
                child.material?.dispose?.();
            }
        });
    }
}
