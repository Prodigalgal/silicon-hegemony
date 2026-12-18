import { disposeCivicShuttleDisplay } from './units/webglCivicShuttles.js';
import { disposeCivilPlacementPreview } from './civilPlacementPreview.js';
import { disposeCivicFeedback } from './civicFeedback.js';
import { disposeCivicFreightTrail } from './civicFreightTrail.js';
import { readCivicFxRuntimeMetrics } from './civicFxMetrics.js';
import { disposeMedicalOffloadSigns } from './units/webglMedicalOffloadSigns.js';
import { visibleCivicMedicalCoachwork } from './convoys/civicMedicalCoachwork.js';
import { STRATEGIC_MAP_THEMES, getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { StrategicMotionTracker } from '@silicon-hegemony/core/strategic/strategicMapMotion.js';
import {
    applyThemeVisuals,
    clearWorldGroup,
    ensureWorldGeometry,
    initOverlayCanvas,
    initThreeScene,
} from './webglSandtableScene.js';
import {
    bindEvents,
    buildHoverOrderPreview,
    handleCanvasClick,
    pickFlagAtScreen,
    pickPlaneAtScreen,
    pickRegionAtScreen,
    pickTileAtScreen,
} from './webglSandtableInput.js';
import { renderFrame } from './webglSandtableFrame.js';
import { sampleBattlefieldFrame } from './battlefieldFrameClock.js';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { getLocalSimulationController } from '@silicon-hegemony/core/services/localSimulationBridge.js';
import { getTerrainElevation, planeToWorld } from './webglSandtableLayout.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { CAMERA_PRESETS, MAX_ZOOM_PERCENT, MIN_ZOOM_PERCENT } from './WebglSandtableCamera.js';

export class WebglSandtableRuntime {
    constructor({
        container,
        onTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
        onFormationSelect,
        onFormationsSelect,
        onFormationToggle,
        onQuickOrder,
        onPointOrder,
        onBuildAtPoint,
        onTileOrder,
        onBuildTileDefense,
        onSandboxEdit,
        onCancelSandboxEdit,
        onSandboxAssault,
        onSandboxGarrisonLine,
        onSandboxPatrol,
        onSandboxFoundCity,
        onSandboxLogistics,
        onSandboxAirdrop,
        onCorpsSelect,
        onUnitSelect,
        onSiteSelect,
        onDebugChange,
    }) {
        this.container = container;
        this.callbacks = {
            onTerritoryClick,
            onTerritoryHover,
            onTerritoryOut,
            onFormationSelect,
            onFormationsSelect,
            onFormationToggle,
            onQuickOrder,
            onPointOrder,
            onBuildAtPoint,
            onTileOrder,
            onBuildTileDefense,
            onSandboxEdit,
            onCancelSandboxEdit,
            onSandboxAssault,
            onSandboxGarrisonLine,
            onSandboxPatrol,
            onSandboxFoundCity,
            onSandboxLogistics,
            onSandboxAirdrop,
            onCorpsSelect,
            onUnitSelect,
            onSiteSelect,
            onDebugChange,
        };

        this.width = Math.max(300, container.clientWidth || 1280);
        this.height = Math.max(240, container.clientHeight || 800);
        this.dpr = Math.min(1.5, window.devicePixelRatio || 1);

        this.state = {
            data: {},
            mapMode: 'POLITICAL',
            selectedTerritoryId: null,
            selectedTileId: null,
            selectedFormationId: null,
            selectedFormationIds: [],
            hoveredTerritoryId: null,
            hoveredTileId: null,
            hoveredPlanePos: null,
            armedBuildSiteKind: null,
            frontlineOrderMode: false,
            sandboxOrderTool: null,
            sandboxEditTool: null,
            selectedCorpsId: null,
            selectedSiteId: null,
            selectedUnit: null,
            followSelectedUnit: false,
            humanFactionId: null,
            themeKey: STRATEGIC_MAP_THEMES.PAPER_STAFF,
            language: 'zh',
            broadcastBubbles: [],
            showAiBubbles: true,
            showRailFlow: true,
            showTerritoryOverlay: true,
            fogOfWarEnabled: false,
        };

        this.flagHitBoxes = [];
        this.bubbleHitBoxes = [];
        this.marqueeBox = null;
        this.frontlineDraft = null;
        this.isPixelSandboxMesh = false;
        this.lastRenderedVoxelUnits = 0;
        this.motionTracker = new StrategicMotionTracker();
        this.cardSmoothingMap = new Map();
        this.bubbleSmoothingMap = new Map();
        this.seenCombatEventKeys = new Set();
        this.eventWallClockByKey = new Map();
        this.dragState = null;
        this.rafId = null;
        this.startTimestamp = performance.now();
        this.lastFrameTimestamp = this.startTimestamp;
        this.lastActionFrameTimestamp = null;
        this.lastRenderedArrowCount = 0;
        this.lastRenderedRailSegments = 0;
        this.lastClickTrace = null;

        this.worldSignature = '';
        this.isTacticalTileMesh = false;
        this.tileIds = [];
        this.tileElevById = {};
        this.tileBorderEngine = null;
        this.tileSeamLines = null;
        this.regionIds = [];
        this.regionElevById = {};
        this.terrainMesh = null;
        this.terrainMaterial = null;
        this.stateTexture = null;
        this.frontlineField = null;
        this.sovereigntyRenderer = null;
        this.worldSitesLayer = null;
        this.borderLines = null;
        this.coastLines = null;
        this.riversGroup = null;

        this.lastEmittedTelemetryMs = 0;
        this.lastEmittedDebugKey = '';
        this._lastEmittedCamTelemetryKey = '';
        this.wasCameraMoving = false;
        this._overlayCache = {};

        this.initThreeScene();
        this.initOverlayCanvas();
        this.bindEvents();
        this.resize();
        this.installDebugHook();
        this.startLoop();
    }

    initThreeScene() {
        return initThreeScene(this);
    }

    initOverlayCanvas() {
        return initOverlayCanvas(this);
    }

    bindEvents() {
        return bindEvents(this);
    }

    pickRegionAtScreen(...args) {
        return pickRegionAtScreen(this, ...args);
    }

    pickTileAtScreen(...args) {
        return pickTileAtScreen(this, ...args);
    }

    pickPlaneAtScreen(...args) {
        return pickPlaneAtScreen(this, ...args);
    }

    pickFlagAtScreen(...args) {
        return pickFlagAtScreen(this, ...args);
    }

    handleCanvasClick(...args) {
        return handleCanvasClick(this, ...args);
    }

    setSelectedFormationId(formationId) {
        this.state.selectedFormationId = formationId || null;
        this.state.selectedFormationIds = formationId ? [formationId] : [];
        this.callbacks.onFormationSelect?.(this.state.selectedFormationId);
    }

    setSelectedFormationIds(formationIds = []) {
        const clean = Array.isArray(formationIds) ? [...new Set(formationIds.filter(Boolean))] : [];
        this.state.selectedFormationIds = clean;
        this.state.selectedFormationId = clean[0] ?? null;
        if (this.callbacks.onFormationsSelect) {
            this.callbacks.onFormationsSelect(clean);
        } else {
            this.callbacks.onFormationSelect?.(this.state.selectedFormationId);
        }
    }

    focusPlane(planeX, planeY) {
        if (!Number.isFinite(planeX) || !Number.isFinite(planeY)) return false;
        const elev = typeof this.sampleSurfaceElev === 'function' ? this.sampleSurfaceElev(planeX, planeY) : 0.65;
        const [wx, , wz] = planeToWorld(planeX, planeY, elev);
        this.cameraCtrl.focusWorldPoint(wx, wz);
        this.emitDebug();
        return true;
    }

    focusTile(tileId) {
        const tile = tileId ? this.state.data?.campaignMap?.tilesById?.[tileId] : null;
        if (!tile) return false;
        const elev = this.tileElevById[tileId] ?? this.regionElevById[tile.stateId] ?? getTerrainElevation(tile);
        const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
        this.cameraCtrl.focusWorldPoint(wx, wz);
        this.emitDebug();
        return true;
    }

    focusTerritory(territoryId, tileId = null) {
        if (tileId && this.focusTile(tileId)) return true;
        const campaignMap = this.state.data?.campaignMap;
        const region = campaignMap?.regionsById?.[territoryId];
        if (!region) return false;
        if (campaignMap?.tileShape === 'hex' && region.hubTileId && campaignMap.tilesById?.[region.hubTileId]) {
            return this.focusTile(region.hubTileId);
        }
        const elev = this.regionElevById[territoryId] ?? getTerrainElevation(region);
        const [wx, , wz] = planeToWorld(region.planeX, region.planeY, elev);
        this.cameraCtrl.focusWorldPoint(wx, wz);
        this.emitDebug();
        return true;
    }

    toggleSelectedFormationId(formationId) {
        if (!formationId) return;
        const prev = Array.isArray(this.state.selectedFormationIds)
            ? this.state.selectedFormationIds
            : (this.state.selectedFormationId ? [this.state.selectedFormationId] : []);
        const next = prev.includes(formationId)
            ? prev.filter((id) => id !== formationId)
            : [...prev, formationId];
        this.state.selectedFormationIds = next;
        this.state.selectedFormationId = next[next.length - 1] ?? null;
        this.callbacks.onFormationToggle?.(formationId);
    }

    setCameraPreset(preset) {
        this.cameraCtrl.setPreset(preset);
        this.emitDebug();
    }

    toggleCameraPreset() {
        const nextPreset = this.cameraCtrl.preset === CAMERA_PRESETS.TOPDOWN
            ? CAMERA_PRESETS.SANDTABLE
            : CAMERA_PRESETS.TOPDOWN;
        this.setCameraPreset(nextPreset);
        return nextPreset;
    }

    tiltByDeg(deltaDeg) {
        this.cameraCtrl.tiltByDeg(deltaDeg);
        this.emitDebug();
    }

    rotateByDeg(deltaDeg) {
        this.cameraCtrl.rotateByDeg(deltaDeg);
        this.emitDebug();
    }

    zoomByPercent(stepPct) {
        this.cameraCtrl.zoomByPercent(stepPct);
        this.emitDebug();
    }

    resetView() {
        this.cameraCtrl.resetView();
        this.emitDebug();
    }

    resize() {
        this.width = Math.max(300, this.container.clientWidth || 1280);
        this.height = Math.max(240, this.container.clientHeight || 800);
        this.dpr = Math.min(1.5, window.devicePixelRatio || 1);

        this.renderer.setPixelRatio(this.dpr);
        this.renderer.setSize(this.width, this.height, false);
        this.cameraCtrl.setAspect(this.width / this.height);

        this.overlayCanvas.width = Math.round(this.width * this.dpr);
        this.overlayCanvas.height = Math.round(this.height * this.dpr);
        this.overlayCanvas.style.width = `${this.width}px`;
        this.overlayCanvas.style.height = `${this.height}px`;
    }

    update({
        data,
        mapMode,
        selectedTerritoryId,
        selectedTileId,
        selectedFormationId,
        selectedFormationIds,
        humanFactionId,
        themeKey,
        language,
        broadcastBubbles,
        showAiBubbles,
        showRailFlow,
        showTerritoryOverlay,
        fogOfWarEnabled,
        armedBuildSiteKind,
        frontlineOrderMode,
        sandboxOrderTool,
        sandboxEditTool,
        selectedCorpsId,
        selectedUnit,
        selectedSiteId,
        civicFreightRoute,
        followSelectedUnit,
        isPaused,
        simulationSpeed,
    }) {
        const prevSession = this.state.data?.battlefieldSessionId;
        const prevPaused = Boolean(this.state.isPaused || this.state.data?.isPaused || this.state.data?.gameStatus === 'paused');
        const prevRate = Number(this.state.simulationSpeed ?? this.state.data?.simulationSpeed ?? 1);
        this.state.data = data || {};
        this.state.mapMode = mapMode || 'POLITICAL';
        this.state.civicFreightRoute = civicFreightRoute ?? null;
        this.state.selectedTerritoryId = selectedTerritoryId || null;
        if (selectedTileId !== undefined) {
            this.state.selectedTileId = selectedTileId || null;
        }
        this.state.selectedFormationId = selectedFormationId || null;
        this.state.selectedFormationIds = Array.isArray(selectedFormationIds) && selectedFormationIds.length > 0
            ? selectedFormationIds
            : (selectedFormationId ? [selectedFormationId] : []);
        if (humanFactionId !== undefined) {
            this.state.humanFactionId = humanFactionId || null;
        }
        this.state.themeKey = themeKey || STRATEGIC_MAP_THEMES.PAPER_STAFF;
        this.state.language = language || 'zh';
        if (broadcastBubbles !== undefined) {
            this.state.broadcastBubbles = Array.isArray(broadcastBubbles) ? broadcastBubbles : [];
        }
        if (showAiBubbles !== undefined) {
            this.state.showAiBubbles = showAiBubbles !== false;
        }
        if (showRailFlow !== undefined) {
            this.state.showRailFlow = showRailFlow !== false;
        }
        if (showTerritoryOverlay !== undefined) {
            this.state.showTerritoryOverlay = showTerritoryOverlay !== false;
        }
        if (fogOfWarEnabled !== undefined) {
            this.state.fogOfWarEnabled = Boolean(fogOfWarEnabled);
        }
        if (armedBuildSiteKind !== undefined) {
            this.state.armedBuildSiteKind = armedBuildSiteKind || null;
        }
        if (frontlineOrderMode !== undefined) {
            this.state.frontlineOrderMode = Boolean(frontlineOrderMode);
        }
        if (sandboxOrderTool !== undefined) {
            this.state.sandboxOrderTool = sandboxOrderTool || null;
        }
        if (sandboxEditTool !== undefined) this.state.sandboxEditTool = sandboxEditTool;
        if (selectedCorpsId !== undefined) {
            this.state.selectedCorpsId = selectedCorpsId ?? null;
        }
        if (selectedUnit !== undefined) {
            this.state.selectedUnit = selectedUnit ?? null;
        }
        if (selectedSiteId !== undefined) {
            this.state.selectedSiteId = selectedSiteId || null;
        }
        if (followSelectedUnit !== undefined) {
            this.state.followSelectedUnit = Boolean(followSelectedUnit);
        }
        if (isPaused !== undefined) {
            this.state.isPaused = Boolean(isPaused);
        }
        if (simulationSpeed !== undefined) {
            this.state.simulationSpeed = Number(simulationSpeed) || 1;
        }
        const paused = Boolean(this.state.isPaused || this.state.data?.isPaused || this.state.data?.gameStatus === 'paused');
        const rate = Number(this.state.simulationSpeed ?? this.state.data?.simulationSpeed ?? 1);
        if (prevPaused !== paused || prevRate !== rate || prevSession !== data?.battlefieldSessionId) {
            // Do not run time spent paused or at a previous rate at the new rate.
            this.lastActionFrameTimestamp = null;
        }

        const theme = getStrategicTheme(this.state.themeKey);
        this.ensureWorldGeometry(theme);
        this.applyThemeVisuals(theme);
        // 仅在首次挂载或相机参数真正改变时通知 React，杜绝 1Hz 仿真 tick 诱发整个桥接组件二次重渲染！
        if (!this._lastEmittedCamTelemetryKey) {
            this.emitDebug();
        }
    }

    applyThemeVisuals(...args) {
        return applyThemeVisuals(this, ...args);
    }

    ensureWorldGeometry(...args) {
        return ensureWorldGeometry(this, ...args);
    }

    clearWorldGroup() {
        return clearWorldGroup(this);
    }

    buildHoverOrderPreview(...args) {
        return buildHoverOrderPreview(this, ...args);
    }

    startLoop() {
        const frame = (now) => {
            this.rafId = window.requestAnimationFrame(frame);
            if (typeof document === 'undefined' || !document.hidden) {
                const elapsedSec = (now - this.startTimestamp) * 0.001;
                const { visualSec } = sampleBattlefieldFrame(now, this.lastFrameTimestamp);
                const { actionSec } = sampleBattlefieldFrame(now, this.lastActionFrameTimestamp);
                this.lastFrameTimestamp = this.lastActionFrameTimestamp = now;
                try {
                    this.renderFrame(elapsedSec, visualSec, actionSec);
                } catch (err) {
                    const msg = String(err?.message || err);
                    if (msg !== this._lastRenderErrorMsg) {
                        this._lastRenderErrorMsg = msg;
                        console.error('[WebglSandtableRuntime] renderFrame error:', err);
                    }
                }
            } else {
                this.lastFrameTimestamp = now;
                this.lastActionFrameTimestamp = null;
            }
        };
        this.rafId = window.requestAnimationFrame(frame);
    }

    renderFrame(...args) {
        return renderFrame(this, ...args);
    }

    getRegionScreenPoint(territoryId) {
        const region = this.state.data?.campaignMap?.regionsById?.[territoryId];
        if (!region) return null;
        const elev = this.regionElevById[territoryId] ?? getTerrainElevation(region);
        const [wx, wy, wz] = planeToWorld(region.planeX, region.planeY, elev);
        const pt = this.cameraCtrl.projectWorldToScreen(wx, wy, wz, this.width, this.height);
        const rect = this.renderer.domElement.getBoundingClientRect();
        return {
            x: Math.round(rect.left + pt.x),
            y: Math.round(rect.top + pt.y),
            localX: Math.round(pt.x),
            localY: Math.round(pt.y),
            visible: pt.visible,
        };
    }

    getFlagHitBoxes() {
        const rect = this.renderer.domElement.getBoundingClientRect();
        return this.flagHitBoxes.map((b) => ({
            ...b,
            cx: Math.round(rect.left + b.x + b.w * 0.5),
            cy: Math.round(rect.top + b.y + b.h * 0.5),
        }));
    }

    readDebug() {
        const entities = Object.values(this.state.data?.totalWarSandbox?.entities?.byId || {});
        const formationCount = entities.filter((e) => isFormationEntity(e)).length;
        const occValues = Object.values(this.state.data?.totalWarSandbox?.occupation?.byTerritoryId || {});
        const contestedCount = occValues.filter((o) => Boolean(o?.contested)).length;
        const sim = getBattlefieldSimulation(this.state.data?.battlefieldSessionId);
        const civicMedicalVariants = visibleCivicMedicalCoachwork(this.sandboxConvoysLayer);
        return {
            civicFreightLinkDrawn: Boolean(this.civicFreightLinkDrawn),
            actionClock: sim ? { seconds: sim.simTimeSec, steps: sim.stepCount, source: sim.isLocalWorkerReplica ? 'worker' : 'main' } : null,
            localSimulation: getLocalSimulationController(this.state.data?.battlefieldSessionId)?.getDiagnostics() ?? null,
            mapRuntime: 'webgl3d',
            renderedCivicMapMode: ['POLITICAL','SUPPLY','ECONOMIC'].includes(this.state.mapMode) ? this.state.mapMode : null,
            civicMapPoliticalUniform: this.terrainMaterial?.uniforms?.uMapModePolitical?.value ?? null,
            civicMapStateTextureVersion: this.stateTexture?.texture?.version ?? null,
            civicMapCameraSettled: !this.wasCameraMoving && this.cameraCtrl.getZoomPercent() === this.cameraCtrl.getTargetZoomPercent(),
            civicMapCameraPan: [Math.round(this.cameraCtrl.targetX*100), Math.round(this.cameraCtrl.targetZ*100)],
            viewPreset: this.cameraCtrl.preset || CAMERA_PRESETS.SANDTABLE,
            cameraPitchDeg: this.cameraCtrl.getPitchDeg(),
            cameraAzimuthDeg: this.cameraCtrl.getAzimuthDeg(),
            drawCalls: this.renderer?.info?.render?.calls ?? 0,
            civicEventVfx: {
                notice: this._civicFeedback?.notice?.kind ?? null,
                markers: this._civicFeedback?.pool.filter(mesh=>mesh.visible).map(mesh=>mesh.userData.civicKind) ?? [],
            },
            themeKey: this.state.themeKey,
            seed: this.state.data?.campaignMap?.seed || null,
            archetype: this.state.data?.campaignMap?.archetype || null,
            regionCount: this.state.data?.campaignMap?.regionCount || 0,
            tileCount: this.state.data?.campaignMap?.tileCount || 0,
            isTacticalTileMesh: Boolean(this.isTacticalTileMesh),
            isPixelSandboxMesh: Boolean(this.isPixelSandboxMesh),
            gradedBuildings: this.siteGroundworks?.grades.size ?? 0,
            gradedRunways: this.siteGroundworks?.runwayCount ?? 0,
            gradedAprons: this.siteGroundworks?.apronCount ?? 0,
            airfieldParkingBays: this.siteGroundworks?.parkingBayCount ?? 0,
            renderedVoxelUnits: this.lastRenderedVoxelUnits ?? 0,
            presentedMedicalModes: { ...this.voxelUnitsLayer?._medicalVisuals?.renderedModes },
            renderedMedicalStretchers: this.lastRenderedVoxelUnits ? (this.voxelUnitsLayer?._medicalVisuals?.cloth?.count ?? 0) : 0,
            renderedProjectiles: this.lastRenderedProjectiles ?? 0,
            renderedImpactModels: this.projectilesLayer?.impactModels.activeCount ?? 0,
            renderedGpuParticles: this.lastRenderedGpuParticles ?? 0,
            renderedVolumetricVfx: this.volumetricVfxLayer?.renderedCount ?? 0,
            renderedRibbonTrails: this.ribbonTrailsLayer?.renderedRibbons ?? 0,
            renderedDebris: this.ribbonTrailsLayer?.renderedDebris ?? 0,
            renderedSparks: this.ribbonTrailsLayer?.renderedSparks ?? 0,
            renderedSupplyDrops: this.ribbonTrailsLayer?.renderedSupplyDrops ?? 0,
            cargoPhysics: this.ribbonTrailsLayer?.supplyCrates.backend ?? null,
            renderedClothFlags: this.worldSitesLayer?._clothFlagMesh?.count ?? 0,
            civicIndustryStates: this.worldSitesLayer?.civicIndustryStates ?? null,
            renderedCivicShuttles: this.renderedCivicShuttles ?? null,
            renderedMedicalOffloadSigns: this.renderedMedicalOffloadSigns ?? 0,
            renderedCivicMedicalCoachwork: Object.values(civicMedicalVariants).reduce((sum,n)=>sum+n,0),
            renderedCivicMedicalVariants: civicMedicalVariants,
            activeScorchDecals: this.gpuParticlesLayer?.activeScorches ?? 0,
            renderedSandboxConvoys: this.lastRenderedSandboxConvoys ?? 0,
            renderedFerries: this.sandboxConvoysLayer?.renderedFerries ?? 0,
            renderedAirSorties: this.sandboxConvoysLayer?.renderedAirSorties ?? 0,
            renderedSupplyCrates: this.sandboxConvoysLayer?.renderedSupplyCrates ?? 0,
            renderedRailTracks: this.sandboxConvoysLayer?.renderedRailTrackSegments ?? 0,
            renderedRailSurvey: this.sandboxConvoysLayer?.renderedRailSurveySegments ?? 0,
            activeUnitWrecks: this.voxelUnitsLayer?.renderedDeathAnims ?? 0,
            artAssets: this.assetRegistry?.getInventorySnapshot() ?? null,
            activeCorpsCount: this.state.data?.battlefieldSummary?.corps?.length ?? 0,
            riverCount: this.state.data?.campaignMap?.rivers?.length || 0,
            railCount: this.state.data?.campaignMap?.rails?.length || 0,
            formationCount,
            contestedCount,
            renderedFlagCards: this.flagHitBoxes.length,
            renderedBroadcastBubbles: this.bubbleHitBoxes.length,
            railFlowSegments: this.lastRenderedRailSegments,
            activeRailTrains: this.lastActiveRailTrains ?? 0,
            renderedUnitModels: this.lastRenderedUnitModels ?? 0,
            activeMissileContrails: this.combatVfxMgr?.missileContrails?.length ?? 0,
            renderedArrows: this.lastRenderedArrowCount,
            frontlineRibbonCount: this.frontlineLayer?.lastRibbonCount ?? 0,
            indicatorsDebug: this.indicatorsMgr.getDebugSummary(),
            zoomPercent: this.cameraCtrl.getZoomPercent(),
            minZoomPercent: MIN_ZOOM_PERCENT,
            maxZoomPercent: MAX_ZOOM_PERCENT,
            atMinZoom: this.cameraCtrl.isAtMinZoom(),
            atMaxZoom: this.cameraCtrl.isAtMaxZoom(),
            showTerritoryOverlay: this.state.showTerritoryOverlay !== false,
            selectedTerritoryId: this.state.selectedTerritoryId,
            selectedTileId: this.state.selectedTileId,
            selectedFormationId: this.state.selectedFormationId,
            lastClickTrace: this.lastClickTrace,
            civicPlacementPreview: this.civicPlacementPreview ?? null,
            civicFreightTrail: this.civicFreightTrailSummary ?? null,
            civicFxStats: readCivicFxRuntimeMetrics(this),
        };
    }

    readCameraTelemetry() {
        return {
            mapRuntime: 'webgl3d',
            viewPreset: this.cameraCtrl.preset || CAMERA_PRESETS.SANDTABLE,
            cameraPitchDeg: this.cameraCtrl.getPitchDeg(),
            cameraAzimuthDeg: this.cameraCtrl.getAzimuthDeg(),
            zoomPercent: this.cameraCtrl.getZoomPercent(),
            minZoomPercent: MIN_ZOOM_PERCENT,
            maxZoomPercent: MAX_ZOOM_PERCENT,
            atMinZoom: this.cameraCtrl.isAtMinZoom(),
            atMaxZoom: this.cameraCtrl.isAtMaxZoom(),
            themeKey: this.state.themeKey,
            selectedTerritoryId: this.state.selectedTerritoryId,
            selectedTileId: this.state.selectedTileId,
            selectedFormationId: this.state.selectedFormationId,
            hoveredTerritoryId: this.state.hoveredTerritoryId,
        };
    }

    emitDebug() {
        const preset = this.cameraCtrl.preset || CAMERA_PRESETS.SANDTABLE;
        const pitch = this.cameraCtrl.getPitchDeg();
        const az = this.cameraCtrl.getAzimuthDeg();
        const zoom = this.cameraCtrl.getZoomPercent();
        const atMax = this.cameraCtrl.isAtMaxZoom() ? 1 : 0;
        const atMin = this.cameraCtrl.isAtMinZoom() ? 1 : 0;
        const key = `${preset}|${pitch}|${az}|${zoom}|${atMin}|${atMax}`;
        if (key === this._lastEmittedCamTelemetryKey) return;
        this._lastEmittedCamTelemetryKey = key;
        this.callbacks.onDebugChange?.(this.readCameraTelemetry());
    }

    installDebugHook() {
        if (typeof window === 'undefined') return;
        this.debugHook = () => JSON.stringify(this.readDebug(), null, 2);
        window.render_map_to_text = this.debugHook;
        window.__SILICON_ART_ASSETS__ = this.assetRegistry || null;
    }

    dispose() {
        disposeCivilPlacementPreview(this);
        disposeCivicFeedback(this);
        disposeCivicFreightTrail(this);
        this.ambientPresentation?.dispose();
        this.ambientPresentation=null;
        if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
        const inputEl = this.renderer?.domElement;
        window.removeEventListener('resize', this.handleResize);
        window.removeEventListener('pointermove', this.handlePointerMove);
        window.removeEventListener('pointerup', this.handlePointerUp);
        window.removeEventListener('pointercancel', this.handlePointerCancel);
        window.removeEventListener('keydown', this.handleKeyDown);
        this.resizeObserver?.disconnect();
        if (inputEl) {
            inputEl.removeEventListener('wheel', this.handleWheel);
            inputEl.removeEventListener('pointerdown', this.handlePointerDown);
            inputEl.removeEventListener('contextmenu', this.handleContextMenu);
        }
        if (typeof window !== 'undefined' && window.render_map_to_text === this.debugHook) {
            delete window.render_map_to_text;
        }
        if (typeof window !== 'undefined' && window.__SILICON_ART_ASSETS__ === this.assetRegistry) {
            delete window.__SILICON_ART_ASSETS__;
        }
        this.clearWorldGroup();
        this.dynamicFrontlineEngine?.dispose?.();
        this.frontlineLayer?.dispose();
        this.railFlowLayer?.dispose();
        this.railTrainLayer?.dispose?.();
        this.unitsLayer?.dispose?.();
        this.voxelUnitsLayer?.dispose?.();
        this.projectilesLayer?.dispose?.();
        this.volumetricVfxLayer?.dispose?.();
        this.ribbonTrailsLayer?.dispose?.();
        this.gpuParticlesLayer?.dispose?.();
        this.sandboxConvoysLayer?.dispose?.();
        this.structuresMgr.dispose();
        this.worldSitesLayer?.dispose();
        disposeCivicShuttleDisplay(this);
        disposeMedicalOffloadSigns(this);
        this.indicatorsMgr.dispose();
        this.combatVfxMgr.dispose();
        this.assetRegistry?.dispose?.();
        if (this.baseProps?.group) {
            this.baseProps.group.traverse((obj) => {
                if (obj.geometry) obj.geometry.dispose();
                if (obj.material) obj.material.dispose();
            });
        }
        this.overlayCanvas?.remove();
        if (this._overlayCache?.hubsCanvas) {
            this._overlayCache.hubsCanvas.width = 0;
            this._overlayCache.hubsCanvas.height = 0;
            this._overlayCache.hubsCanvas = null;
            this._overlayCache.hubsCtx = null;
        }
        this.renderer?.dispose();
        inputEl?.remove();
    }
}
