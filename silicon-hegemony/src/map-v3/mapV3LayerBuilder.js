import * as THREE from 'three';
import {
    DEFAULT_ATLAS_HEIGHT,
    DEFAULT_ATLAS_WIDTH,
    ENTITY_GLYPH_ATLAS_COLUMNS,
    ENTITY_SPRITESHEET_IMAGE_PATH,
    ENTITY_SPRITESHEET_METADATA_PATH,
    WORLD_HEIGHT,
    WORLD_WIDTH,
} from './mapV3Constants.js';
import { createMapV3DynamicBufferGeometry } from './mapV3DynamicBuffer.js';
import {
    applyMapV3EntitySpritesheetTextureSettings,
    createMapV3EntityGlyphAtlasMetadata,
    createMapV3EntityGlyphMaterial,
    createMapV3EntityGlyphTexture,
    loadMapV3EntitySpritesheetTexture,
    resolveMapV3AssetUrl,
} from './mapV3EntityShader.js';
import { buildMapV3GridBuffers, drawPixelAtlas } from './mapV3WorldSurface.js';

export function buildAllMapV3Layers(runtime) {
    createWorldSurface(runtime);
    createGridLayer(runtime);
    createTerritoryPointLayer(runtime);
    createEntityPointLayer(runtime);
    createCoverageLayer(runtime);
    createLocalDetailLayer(runtime);
    createMissionRouteLayer(runtime);
    createCombatEffectLayer(runtime);
}

function createWorldSurface(runtime) {
    runtime.atlasCanvas = document.createElement('canvas');
    runtime.atlasCanvas.width = DEFAULT_ATLAS_WIDTH;
    runtime.atlasCanvas.height = DEFAULT_ATLAS_HEIGHT;
    runtime.worldTexture = new THREE.CanvasTexture(runtime.atlasCanvas);
    runtime.worldTexture.colorSpace = THREE.SRGBColorSpace;
    runtime.worldTexture.magFilter = THREE.LinearFilter;
    runtime.worldTexture.minFilter = THREE.LinearFilter;

    const geometry = new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_HEIGHT, 1, 1);
    const material = new THREE.MeshBasicMaterial({ map: runtime.worldTexture, toneMapped: false });
    runtime.worldMesh = new THREE.Mesh(geometry, material);
    runtime.worldMesh.renderOrder = 1;
    runtime.scene.add(runtime.worldMesh);
    drawPixelAtlas(runtime.atlasCanvas.getContext('2d'));
    runtime.worldTexture.needsUpdate = true;
}

function createGridLayer(runtime) {
    const { positions, colors } = buildMapV3GridBuffers();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.LineBasicMaterial({ depthWrite: false, opacity: 0.28, transparent: true, vertexColors: true });
    runtime.gridLines = new THREE.LineSegments(geometry, material);
    runtime.gridLines.renderOrder = 2;
    runtime.scene.add(runtime.gridLines);
}

function createTerritoryPointLayer(runtime) {
    runtime.territoryPointBuffer = createMapV3DynamicBufferGeometry();
    runtime.territoryPointGeometry = runtime.territoryPointBuffer.geometry;
    runtime.territoryPointMaterial = new THREE.PointsMaterial({
        depthWrite: false, opacity: 0.92, size: 4, sizeAttenuation: false, transparent: true, vertexColors: true,
    });
    runtime.territoryPoints = new THREE.Points(runtime.territoryPointGeometry, runtime.territoryPointMaterial);
    runtime.territoryPoints.renderOrder = 3;
    runtime.scene.add(runtime.territoryPoints);
}

function createEntityPointLayer(runtime) {
    runtime.entityPointBuffer = createMapV3DynamicBufferGeometry(0, [
        'actionCode', 'animPhase', 'facingOctant', 'glyphIndex',
        'hpRatio', 'squadOffset', 'stateCode', 'walkIntensity',
    ]);
    runtime.entityPointGeometry = runtime.entityPointBuffer.geometry;
    runtime.entityGlyphTexture = createMapV3EntityGlyphTexture();
    runtime.entityPointMaterial = createMapV3EntityGlyphMaterial(runtime.entityGlyphTexture);
    runtime.entityPoints = new THREE.Points(runtime.entityPointGeometry, runtime.entityPointMaterial);
    runtime.entityPoints.renderOrder = 4;
    runtime.updateEntityPointSize();
    runtime.scene.add(runtime.entityPoints);
    loadEntityGlyphSpritesheet(runtime);
}

function loadEntityGlyphSpritesheet(runtime) {
    if (runtime.entityGlyphTextureLoadPromise || typeof window === 'undefined' || typeof fetch !== 'function') {
        return;
    }
    runtime.entityGlyphAtlasStatus = 'loading';
    const metadataUrl = resolveMapV3AssetUrl(ENTITY_SPRITESHEET_METADATA_PATH);
    const imageUrl = resolveMapV3AssetUrl(ENTITY_SPRITESHEET_IMAGE_PATH);
    runtime.entityGlyphTextureLoadPromise = loadMapV3EntitySpritesheetTexture({ imageUrl, metadataUrl })
        .then(({ maskTexture, metadata, texture }) => {
            if (runtime.isDisposed) {
                texture.dispose?.();
                maskTexture?.dispose?.();
                return;
            }
            applyMapV3EntitySpritesheetTextureSettings(texture);
            const previousTexture = runtime.entityGlyphTexture;
            const previousMask = runtime.entityGlyphMaskTexture;
            runtime.entityGlyphTexture = texture;
            runtime.entityGlyphMaskTexture = maskTexture;
            runtime.totalWarEntityGlyphAtlas = metadata;
            runtime.entityGlyphAtlasSource = metadata.source || 'asset';
            runtime.entityGlyphAtlasStatus = 'loaded';
            const uniforms = runtime.entityPointMaterial?.uniforms;
            if (uniforms) {
                if (uniforms.glyphAtlas) uniforms.glyphAtlas.value = texture;
                if (maskTexture && uniforms.maskAtlas) {
                    uniforms.maskAtlas.value = maskTexture;
                    uniforms.hasMaskAtlas.value = 1;
                }
                if (uniforms.atlasColumns) uniforms.atlasColumns.value = metadata.columns || ENTITY_GLYPH_ATLAS_COLUMNS;
                if (uniforms.atlasRows) uniforms.atlasRows.value = metadata.rows || 1;
                runtime.entityPointMaterial.uniformsNeedUpdate = true;
            }
            previousTexture?.dispose?.();
            previousMask?.dispose?.();
            runtime.onDebugChange?.(runtime.readDebug());
            runtime.scheduleRender();
        })
        .catch((error) => {
            runtime.entityGlyphAtlasSource = 'fallback';
            runtime.entityGlyphAtlasStatus = `fallback:${error?.message || 'asset-load-failed'}`;
            runtime.totalWarEntityGlyphAtlas = createMapV3EntityGlyphAtlasMetadata({ status: runtime.entityGlyphAtlasStatus });
            runtime.onDebugChange?.(runtime.readDebug());
        });
}

function createCoverageLayer(runtime) {
    runtime.coverageBuffer = createMapV3DynamicBufferGeometry();
    runtime.coverageGeometry = runtime.coverageBuffer.geometry;
    runtime.coverageMaterial = new THREE.LineBasicMaterial({
        depthWrite: false, opacity: 0.22, transparent: true, vertexColors: true,
    });
    runtime.coverageLines = new THREE.LineSegments(runtime.coverageGeometry, runtime.coverageMaterial);
    runtime.coverageLines.renderOrder = 4.1;
    runtime.scene.add(runtime.coverageLines);
}

function createLocalDetailLayer(runtime) {
    runtime.localDetailDistrictBuffer = createMapV3DynamicBufferGeometry();
    runtime.localDetailDistrictGeometry = runtime.localDetailDistrictBuffer.geometry;
    runtime.localDetailDistrictMaterial = new THREE.MeshBasicMaterial({
        depthWrite: false, opacity: 0.10, transparent: true, vertexColors: true,
    });
    runtime.localDetailDistrictMesh = new THREE.Mesh(runtime.localDetailDistrictGeometry, runtime.localDetailDistrictMaterial);
    runtime.localDetailDistrictMesh.renderOrder = 4.105;
    runtime.localDetailDistrictMesh.visible = false;
    runtime.scene.add(runtime.localDetailDistrictMesh);

    runtime.localDetailCorridorBuffer = createMapV3DynamicBufferGeometry();
    runtime.localDetailCorridorGeometry = runtime.localDetailCorridorBuffer.geometry;
    runtime.localDetailCorridorMaterial = new THREE.LineBasicMaterial({
        depthWrite: false, opacity: 0.26, transparent: true, vertexColors: true,
    });
    runtime.localDetailCorridorLines = new THREE.LineSegments(runtime.localDetailCorridorGeometry, runtime.localDetailCorridorMaterial);
    runtime.localDetailCorridorLines.renderOrder = 4.11;
    runtime.localDetailCorridorLines.visible = false;
    runtime.scene.add(runtime.localDetailCorridorLines);

    runtime.localDetailBoundaryBuffer = createMapV3DynamicBufferGeometry();
    runtime.localDetailBoundaryGeometry = runtime.localDetailBoundaryBuffer.geometry;
    runtime.localDetailBoundaryMaterial = new THREE.LineBasicMaterial({
        depthWrite: false, opacity: 0.42, transparent: true, vertexColors: true,
    });
    runtime.localDetailBoundaryLines = new THREE.LineSegments(runtime.localDetailBoundaryGeometry, runtime.localDetailBoundaryMaterial);
    runtime.localDetailBoundaryLines.renderOrder = 4.12;
    runtime.localDetailBoundaryLines.visible = false;
    runtime.scene.add(runtime.localDetailBoundaryLines);

    runtime.localDetailBuffer = createMapV3DynamicBufferGeometry(0, ['kindCode']);
    runtime.localDetailGeometry = runtime.localDetailBuffer.geometry;
    runtime.localDetailMaterial = new THREE.PointsMaterial({
        depthWrite: false, opacity: 0.88, size: 5, sizeAttenuation: false, transparent: true, vertexColors: true,
    });
    runtime.localDetailPoints = new THREE.Points(runtime.localDetailGeometry, runtime.localDetailMaterial);
    runtime.localDetailPoints.renderOrder = 4.15;
    runtime.localDetailPoints.visible = false;
    runtime.scene.add(runtime.localDetailPoints);
}

function createMissionRouteLayer(runtime) {
    runtime.missionRouteBuffer = createMapV3DynamicBufferGeometry();
    runtime.missionRouteGeometry = runtime.missionRouteBuffer.geometry;
    runtime.missionRouteMaterial = new THREE.LineBasicMaterial({
        depthWrite: false, opacity: 0.78, transparent: true, vertexColors: true,
    });
    runtime.missionRouteLines = new THREE.LineSegments(runtime.missionRouteGeometry, runtime.missionRouteMaterial);
    runtime.missionRouteLines.renderOrder = 4.2;
    runtime.scene.add(runtime.missionRouteLines);
}

function createCombatEffectLayer(runtime) {
    runtime.combatEffectLineBuffer = createMapV3DynamicBufferGeometry();
    runtime.combatEffectLineGeometry = runtime.combatEffectLineBuffer.geometry;
    runtime.combatEffectLineMaterial = new THREE.LineBasicMaterial({
        depthWrite: false, opacity: 0.88, transparent: true, vertexColors: true,
    });
    runtime.combatEffectLines = new THREE.LineSegments(runtime.combatEffectLineGeometry, runtime.combatEffectLineMaterial);
    runtime.combatEffectLines.renderOrder = 4.4;
    runtime.scene.add(runtime.combatEffectLines);

    runtime.combatEffectPointBuffer = createMapV3DynamicBufferGeometry();
    runtime.combatEffectPointGeometry = runtime.combatEffectPointBuffer.geometry;
    runtime.combatEffectPointMaterial = new THREE.PointsMaterial({
        depthWrite: false, opacity: 0.92, size: 10, sizeAttenuation: false, transparent: true, vertexColors: true,
    });
    runtime.combatEffectPoints = new THREE.Points(runtime.combatEffectPointGeometry, runtime.combatEffectPointMaterial);
    runtime.combatEffectPoints.renderOrder = 4.5;
    runtime.scene.add(runtime.combatEffectPoints);
}
