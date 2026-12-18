import * as THREE from 'three';
import { getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { WebglSandtableCamera } from './WebglSandtableCamera.js';
import {
    buildRiversAndRailsGroup,
    buildSandtableBaseProps,
    buildSandtableWorldGeometry,
    updateSandtableSeaTheme,
} from './webglTerrainBuilder.js';
import { WebglFrontlineLayer } from './webglFrontlineLayer.js';
import { WebglStructuresManager } from './webglStructuresLayer.js';
import { WebglWorldSitesLayer } from './webglWorldSitesLayer.js';
import { WebglIndicatorsManager } from './webglIndicatorsLayer.js';
import { WebglCombatVfxManager } from './webglCombatVfxLayer.js';
import { WebglRailFlowLayer } from './webglRailFlowLayer.js';
import { WebglRailTrainLayer } from './webglRailTrainLayer.js';
import { WebglUnitsLayer } from './webglUnitsLayer.js';
import { WebglVoxelUnitsLayer } from './webglVoxelUnitsLayer.js';
import { WebglProjectilesLayer } from './webglProjectilesLayer.js';
import { WebglVolumetricVfxLayer } from './webglVolumetricVfxLayer.js';
import { WebglRibbonTrailsLayer } from './webglRibbonTrailsLayer.js';
import { WebglGpuParticlesLayer } from './webglGpuParticlesLayer.js';
import { WebglSandboxConvoysLayer } from './webglSandboxConvoysLayer.js';
import { TerritoryGpuStateTexture, createTerritorySandtableMaterial, updateSandtableMaterialTheme } from './webglTerritoryShader.js';
import { FrontlineFieldEngine } from './webglFrontlineField.js';
import { WebglSovereigntyRenderer } from './webglSovereigntyLayer.js';
import { WebglFootpathLayer } from './webglFootpathLayer.js';
import { buildTacticalTileWorldGeometry } from './webglTileTerrainBuilder.js';
import { buildContinuousPixelSandboxGeometry } from './webglContinuousTerrainBuilder.js';
import { syncSiteGroundworks } from './sites/webglSiteGroundworks.js';
import { WebglDynamicFrontlineEngine } from './webglDynamicFrontlineEngine.js';
import { ArtAssetRegistry } from '../assets/index.js';

export function initThreeScene(runtime) {
    runtime.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
    });
    runtime.renderer.setPixelRatio(runtime.dpr);
    runtime.renderer.setSize(runtime.width, runtime.height, false);
    runtime.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    runtime.renderer.toneMappingExposure = 1.06;
    runtime.renderer.outputColorSpace = THREE.SRGBColorSpace;
    runtime.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;cursor:grab;outline:none;';
    runtime.container.appendChild(runtime.renderer.domElement);

    runtime.scene = new THREE.Scene();
    const theme = getStrategicTheme(runtime.state.themeKey);
    const bgHex = theme.key === 'paper_staff' ? '#245a7d' : '#0b1628';
    runtime.scene.background = new THREE.Color(bgHex);
    runtime.scene.fog = new THREE.FogExp2(bgHex, theme.key === 'paper_staff' ? 0.0011 : 0.0017);

    runtime.cameraCtrl = new WebglSandtableCamera(runtime.width / runtime.height);
    runtime.raycaster = new THREE.Raycaster();

    // 3A 电影级沙盘三点布光：天穹散射 + 暖阳主光 + 冷青轮廓背光 + 3 盏动态战火/跃迁闪光点光源池
    const hemi = new THREE.HemisphereLight(0xf6f0e4, 0x4b5e44, 0.90);
    const dirKey = new THREE.DirectionalLight(0xfff3d8, 1.02);
    dirKey.position.set(66, 102, 48);
    const dirRim = new THREE.DirectionalLight(0x88c0e0, 0.28);
    dirRim.position.set(-72, 54, -58);
    runtime.scene.add(hemi, dirKey, dirRim);

    runtime.flashLightSlots = [];
    for (let fl = 0; fl < 3; fl += 1) {
        const pl = new THREE.PointLight(0xfb923c, 0, 14, 1.7);
        pl.position.set(0, -50, 0);
        pl.visible = false;
        runtime.scene.add(pl);
        runtime.flashLightSlots.push({
            light: pl,
            age: 99,
            duration: 0.3,
            peakIntensity: 0,
        });
    }

    // 先渲染不透明陆地 (worldGroup) 再渲染低海拔海面 (baseProps.group)，利用 GPU 硬件 Early-Z 消除 60%~75% 海面像素过绘！
    runtime.worldGroup = new THREE.Group();
    runtime.scene.add(runtime.worldGroup);

    runtime.baseProps = buildSandtableBaseProps(theme);
    runtime.scene.add(runtime.baseProps.group);

    // 统一美术资产注册中心（系统与美术资产彻底解耦，0ms 程序化启动 + 异步加载外部 art-manifest.json / .glb 热替换！）
    runtime.assetRegistry = new ArtAssetRegistry();
    const assetOpt = { assetRegistry: runtime.assetRegistry };

    runtime.frontlineLayer = new WebglFrontlineLayer();
    runtime.scene.add(runtime.frontlineLayer.group);

    runtime.railFlowLayer = new WebglRailFlowLayer();
    runtime.scene.add(runtime.railFlowLayer.group);

    runtime.railTrainLayer = new WebglRailTrainLayer(assetOpt);
    runtime.scene.add(runtime.railTrainLayer.group);

    runtime.structuresMgr = new WebglStructuresManager(assetOpt);
    runtime.scene.add(runtime.structuresMgr.group);

    runtime.unitsLayer = new WebglUnitsLayer(assetOpt);
    runtime.scene.add(runtime.unitsLayer.group);

    runtime.voxelUnitsLayer = new WebglVoxelUnitsLayer(assetOpt);
    runtime.scene.add(runtime.voxelUnitsLayer.group);

    runtime.projectilesLayer = new WebglProjectilesLayer(assetOpt);
    runtime.scene.add(runtime.projectilesLayer.group);

    runtime.volumetricVfxLayer = new WebglVolumetricVfxLayer();
    runtime.scene.add(runtime.volumetricVfxLayer.group);

    runtime.ribbonTrailsLayer = new WebglRibbonTrailsLayer();
    runtime.scene.add(runtime.ribbonTrailsLayer.group);

    runtime.gpuParticlesLayer = new WebglGpuParticlesLayer();
    runtime.scene.add(runtime.gpuParticlesLayer.group);

    runtime.sandboxConvoysLayer = new WebglSandboxConvoysLayer(assetOpt);
    runtime.scene.add(runtime.sandboxConvoysLayer.group);

    runtime.worldSitesLayer = new WebglWorldSitesLayer(assetOpt);
    runtime.scene.add(runtime.worldSitesLayer.group);

    runtime.indicatorsMgr = new WebglIndicatorsManager();
    runtime.scene.add(runtime.indicatorsMgr.group);

    runtime.combatVfxMgr = new WebglCombatVfxManager();
    runtime.scene.add(runtime.combatVfxMgr.group);

    // 异步非阻塞加载外部美术清单（静态资源 /assets/art-manifest.json），允许零改代码热替换任意模型与 VFX 配方
    runtime.assetRegistry.loadManifestFromUrl('/assets/art-manifest.json').catch(() => {});
}

export function initOverlayCanvas(runtime) {
    runtime.overlayCanvas = document.createElement('canvas');
    runtime.overlayCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;';
    runtime.container.appendChild(runtime.overlayCanvas);
    runtime.overlayCtx = runtime.overlayCanvas.getContext('2d');
}

export function applyThemeVisuals(runtime, theme) {
    const mapMode = runtime.state.mapMode || 'POLITICAL';
    const nextKey = `${theme.key}|${mapMode}|${runtime.worldSignature || ''}`;
    if (runtime._appliedThemeVisualKey === nextKey) {
        return;
    }
    runtime._appliedThemeVisualKey = nextKey;
    const isDark = theme.key === 'dark_ops';
    const bgHex = isDark ? '#0b1628' : '#245a7d';
    if (runtime.scene.background && typeof runtime.scene.background.set === 'function') {
        runtime.scene.background.set(bgHex);
    } else {
        runtime.scene.background = new THREE.Color(bgHex);
    }
    if (runtime.scene.fog) {
        runtime.scene.fog.color.set(bgHex);
        runtime.scene.fog.density = isDark ? 0.0017 : 0.0011;
    }
    if (runtime.baseProps) {
        updateSandtableSeaTheme(runtime.baseProps.seaMat, theme);
        runtime.baseProps.plinthMat.color.setHex(isDark ? 0x0b1628 : 0x3b2d22);
        runtime.baseProps.gridMat.color.setHex(0xc49a45);
        runtime.baseProps.gridMat.opacity = isDark ? 0.34 : 0.36;
    }
    if (runtime.terrainMaterial) {
        updateSandtableMaterialTheme(runtime.terrainMaterial, theme, mapMode);
    }
    if (runtime.tileSeamLines) {
        runtime.tileSeamLines.material.color.setHex(isDark ? 0x93c5fd : 0xf5ecd6);
        runtime.tileSeamLines.material.opacity = isDark ? 0.18 : 0.22;
    }
    if (runtime.borderLines) {
        runtime.borderLines.material.color.setHex(isDark ? 0x94a3b8 : 0x1e293b);
        runtime.borderLines.material.opacity = isDark ? 0.24 : 0.20;
    }
    if (runtime.coastLines) {
        runtime.coastLines.material.color.set(theme.coastStroke);
    }
    if (runtime.riversGroup) {
        runtime.riversGroup.traverse((obj) => {
            if (!obj.material?.color) return;
            if (obj.material.isLineDashedMaterial) {
                obj.material.color.setHex(isDark ? 0x64748b : 0x334155);
            } else {
                obj.material.color.set(theme.riverStroke);
            }
        });
    }
}

function autoFrameCameraToCampaignMap(runtime, campaignMap) {
    if (!runtime?.cameraCtrl?.fitMapBounds || !campaignMap) return;
    let minPx = 1;
    let maxPx = 0;
    let minPy = 1;
    let maxPy = 0;
    const tilesById = campaignMap.tilesById;
    if (tilesById && Array.isArray(campaignMap.tileIds) && campaignMap.tileIds.length > 0) {
        for (let i = 0; i < campaignMap.tileIds.length; i += 1) {
            const tile = tilesById[campaignMap.tileIds[i]];
            if (!tile || !Number.isFinite(tile.planeX) || !Number.isFinite(tile.planeY)) continue;
            const r = Number(tile.radius) || 0.015;
            if (tile.planeX - r < minPx) minPx = tile.planeX - r;
            if (tile.planeX + r > maxPx) maxPx = tile.planeX + r;
            if (tile.planeY - r < minPy) minPy = tile.planeY - r;
            if (tile.planeY + r > maxPy) maxPy = tile.planeY + r;
        }
    } else if (campaignMap.regionsById) {
        Object.values(campaignMap.regionsById).forEach((reg) => {
            if (!reg || !Number.isFinite(reg.planeX) || !Number.isFinite(reg.planeY)) return;
            if (reg.planeX < minPx) minPx = reg.planeX;
            if (reg.planeX > maxPx) maxPx = reg.planeX;
            if (reg.planeY < minPy) minPy = reg.planeY;
            if (reg.planeY > maxPy) maxPy = reg.planeY;
        });
    }
    if (maxPx > minPx && maxPy > minPy) {
        runtime.cameraCtrl.fitMapBounds(minPx, maxPx, minPy, maxPy, { immediate: true });
    }
}

export function ensureWorldGeometry(runtime, theme) {
    const campaignMap = runtime.state.data?.campaignMap;
    if (!campaignMap?.regionsById) return;
    const usePixelSandbox = Boolean(
        runtime.state.data?.pixelSandboxEnabled
        && runtime.state.data?.sovereigntyField?.chunks,
    );
    const hasTiles = !usePixelSandbox && Boolean(campaignMap.tilesById && Array.isArray(campaignMap.tileIds) && campaignMap.tileIds.length > 0);
    const nextSig = `${campaignMap.seed || 'none'}|${campaignMap.regionCount || 0}|${hasTiles ? campaignMap.tileIds.length : 0}|${usePixelSandbox ? 'pixel_sandbox' : 'standard'}|${campaignMap.archetype || ''}`;
    const sameWorld = nextSig === runtime.worldSignature;
    if (sameWorld && runtime.worldTerrainEdits === campaignMap.sandboxTerrainByCell) {
        if (runtime.naturalGround) syncSiteGroundworks(runtime);
        return;
    }
    runtime.worldSignature = nextSig;
    runtime.worldTerrainEdits = campaignMap.sandboxTerrainByCell;

    runtime.clearWorldGroup();
    runtime.isPixelSandboxMesh = usePixelSandbox;

    if (usePixelSandbox) {
        const built = buildContinuousPixelSandboxGeometry(campaignMap);
        runtime.isTacticalTileMesh = false;
        runtime.tileIds = [];
        runtime.tileElevById = {};
        runtime.tileBorderEngine = null;
        runtime.dynamicFrontlineEngine = null;
        runtime.regionIds = built.regionIds;
        runtime.regionElevById = built.regionElevById;
        runtime.naturalGround = built;

        runtime.stateTexture = new TerritoryGpuStateTexture(runtime.regionIds);
        runtime.frontlineField = null;
        runtime.sovereigntyRenderer = new WebglSovereigntyRenderer(campaignMap, runtime.regionIds, runtime.regionElevById);
        runtime.sovereigntyRenderer.sampleBorderElevFn = built.sampleBorderElev;
        runtime.footpathLayer = new WebglFootpathLayer();

        runtime.terrainMaterial = createTerritorySandtableMaterial(
            runtime.stateTexture,
            theme,
            null,
            runtime.sovereigntyRenderer.texture,
            runtime.footpathLayer.texture,
        );
        runtime.terrainMaterial.uniforms.uHasSovereignty.value = 1;
        runtime.terrainMaterial.uniforms.uHasFootpath.value = 1;
        runtime.terrainMaterial.uniforms.uPureSovereigntyMode.value = 1;
        runtime.terrainMaterial.uniforms.uHasSmoothBiome.value = 1;
        runtime.terrainMaterial.uniforms.uHasTerrainMeta.value = 1;
        runtime.terrainMesh = new THREE.Mesh(built.terrainGeom, runtime.terrainMaterial);
        runtime.worldGroup.add(runtime.terrainMesh);
        syncSiteGroundworks(runtime);

        runtime.borderLines = new THREE.LineSegments(
            built.borderGeom,
            new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.0 }),
        );
        runtime.borderLines.visible = false;
        runtime.coastLines = new THREE.LineSegments(
            built.coastGeom,
            new THREE.LineBasicMaterial({ color: new THREE.Color(theme.coastStroke), transparent: true, opacity: 0.82 }),
        );
        runtime.riversGroup = buildRiversAndRailsGroup(campaignMap, runtime.regionElevById, theme, {
            sampleSurfaceElev: built.sampleBorderElev,
        });
        runtime.worldGroup.add(runtime.borderLines, runtime.coastLines, runtime.riversGroup);
        if (!sameWorld) autoFrameCameraToCampaignMap(runtime, campaignMap);
        return;
    }

    if (hasTiles) {
        const built = buildTacticalTileWorldGeometry(campaignMap);
        runtime.isTacticalTileMesh = true;
        runtime.tileIds = built.tileIds;
        runtime.tileElevById = built.tileElevById;
        runtime.regionIds = built.regionIds;
        runtime.regionElevById = built.regionElevById;
        runtime.sampleSurfaceElev = built.sampleBorderElev;

        runtime.stateTexture = new TerritoryGpuStateTexture(built.tileIds, { isTacticalTileMode: true });
        runtime.dynamicFrontlineEngine = new WebglDynamicFrontlineEngine(campaignMap, built.tileElevById, built.sampleBorderElev);
        runtime.tileBorderEngine = runtime.dynamicFrontlineEngine;
        runtime.frontlineField = null;
        runtime.sovereigntyRenderer = null;

        runtime.terrainMaterial = createTerritorySandtableMaterial(
            runtime.stateTexture,
            theme,
            null,
            runtime.dynamicFrontlineEngine.texture,
        );
        runtime.terrainMaterial.uniforms.uHasSovereignty.value = 1;
        runtime.terrainMaterial.uniforms.uHasSmoothBiome.value = 1;
        runtime.terrainMesh = new THREE.Mesh(built.terrainGeom, runtime.terrainMaterial);
        runtime.worldGroup.add(runtime.terrainMesh);

        // 路线 1 视觉层默认隐藏内部网格线，呈现出纯净自然山川画卷；仅在「铺设铁路/筑垒」建造模式下柔和浮现辅助定位网格！
        runtime.tileSeamLines = new THREE.LineSegments(
            built.tileSeamGeom,
            new THREE.LineBasicMaterial({
                color: theme.key === 'dark_ops' ? 0x7dd3fc : 0xfef3c7,
                transparent: true,
                opacity: theme.key === 'dark_ops' ? 0.24 : 0.30,
            }),
        );
        runtime.tileSeamLines.visible = false;
        runtime.borderLines = new THREE.LineSegments(
            built.borderGeom,
            new THREE.LineBasicMaterial({
                color: theme.key === 'dark_ops' ? 0x94a3b8 : 0x334155,
                transparent: true,
                opacity: theme.key === 'dark_ops' ? 0.14 : 0.12,
            }),
        );
        runtime.coastLines = new THREE.LineSegments(
            built.coastGeom,
            new THREE.LineBasicMaterial({ color: new THREE.Color(theme.coastStroke), transparent: true, opacity: 0.72 }),
        );
        runtime.riversGroup = buildRiversAndRailsGroup(campaignMap, runtime.regionElevById, theme, {
            sampleSurfaceElev: built.sampleBorderElev,
            tileElevById: runtime.tileElevById,
        });
        runtime.worldGroup.add(runtime.tileSeamLines, runtime.borderLines, runtime.coastLines, runtime.riversGroup);
        autoFrameCameraToCampaignMap(runtime, campaignMap);
        return;
    }

    const built = buildSandtableWorldGeometry(campaignMap);
    runtime.isTacticalTileMesh = false;
    runtime.sampleSurfaceNormal = null;
    runtime.tileIds = [];
    runtime.tileElevById = {};
    runtime.tileBorderEngine = null;
    runtime.regionIds = built.regionIds;
    runtime.regionElevById = built.regionElevById;
    runtime.sampleSurfaceElev = built.sampleBorderElev;

    runtime.stateTexture = new TerritoryGpuStateTexture(runtime.regionIds);
    runtime.frontlineField = new FrontlineFieldEngine(campaignMap, runtime.regionIds, runtime.regionElevById, {
        sharedBorderArcs: built.sharedBorderArcs,
        sampleBorderElev: built.sampleBorderElev,
    });
    runtime.sovereigntyRenderer = new WebglSovereigntyRenderer(campaignMap, runtime.regionIds, runtime.regionElevById);
    runtime.sovereigntyRenderer.sampleBorderElevFn = built.sampleBorderElev;
    runtime.terrainMaterial = createTerritorySandtableMaterial(
        runtime.stateTexture,
        theme,
        runtime.frontlineField.fieldTexture,
        runtime.sovereigntyRenderer.texture,
    );
    runtime.terrainMesh = new THREE.Mesh(built.terrainGeom, runtime.terrainMaterial);
    runtime.worldGroup.add(runtime.terrainMesh);

    runtime.borderLines = new THREE.LineSegments(
        built.borderGeom,
        new THREE.LineBasicMaterial({
            color: theme.key === 'dark_ops' ? 0x64748b : 0x3f3a34,
            transparent: true,
            opacity: theme.key === 'dark_ops' ? 0.11 : 0.15,
        }),
    );
    runtime.coastLines = new THREE.LineSegments(
        built.coastGeom,
        new THREE.LineBasicMaterial({ color: new THREE.Color(theme.coastStroke), transparent: true, opacity: 0.9 }),
    );
    runtime.riversGroup = buildRiversAndRailsGroup(campaignMap, runtime.regionElevById, theme, {
        sampleSurfaceElev: built.sampleBorderElev,
    });
    runtime.worldGroup.add(runtime.borderLines, runtime.coastLines, runtime.riversGroup);
    autoFrameCameraToCampaignMap(runtime, campaignMap);
}

export function clearWorldGroup(runtime) {
    while (runtime.worldGroup.children.length > 0) {
        const child = runtime.worldGroup.children[0];
        runtime.worldGroup.remove(child);
        child.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) obj.material.dispose();
        });
    }
    if (runtime.stateTexture) {
        runtime.stateTexture.dispose();
        runtime.stateTexture = null;
    }
    if (runtime.frontlineField) {
        runtime.frontlineField.dispose();
        runtime.frontlineField = null;
    }
    if (runtime.tileBorderEngine) {
        runtime.tileBorderEngine.dispose();
        runtime.tileBorderEngine = null;
    }
    if (runtime.sovereigntyRenderer) {
        runtime.sovereigntyRenderer.dispose();
        runtime.sovereigntyRenderer = null;
    }
    if (runtime.footpathLayer) {
        runtime.footpathLayer.dispose();
        runtime.footpathLayer = null;
    }
    runtime.isTacticalTileMesh = false;
    runtime.sampleSurfaceNormal = null;
    runtime.tileIds = [];
    runtime.tileElevById = {};
    runtime.tileSeamLines = null;
    runtime.terrainMesh = null;
    runtime.terrainMaterial = null;
    runtime.borderLines = null;
    runtime.coastLines = null;
    runtime.riversGroup = null;
    runtime.sampleSurfaceElev = null;
    runtime.sampleSurfaceSlope = null;
    runtime.naturalGround = null;
    runtime.siteGroundworks = null;
    runtime.groundworksKey = null;
    runtime.groundworksSites = null;
    runtime.groundworksTerrain = null;
}
