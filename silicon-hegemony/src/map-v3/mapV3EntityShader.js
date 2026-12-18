import * as THREE from 'three';
import {
    DEFAULT_ENTITY_POINT_SIZE_PX,
    ENTITY_ACTION_DEFINITIONS,
    ENTITY_ACTION_FRAME_STYLE,
    ENTITY_DIRECTION_STYLE,
    ENTITY_FACING_OCTANTS,
    ENTITY_GLYPH_ATLAS_COLUMNS,
    ENTITY_GLYPH_ATLAS_HEIGHT,
    ENTITY_GLYPH_ATLAS_WIDTH,
    ENTITY_GLYPH_DEFINITIONS,
    ENTITY_GLYPH_TILE_SIZE,
    ENTITY_SPRITESHEET_IMAGE_PATH,
    ENTITY_SPRITESHEET_METADATA_PATH,
} from './mapV3Constants.js';

function drawMapV3EntityGlyphTile(context, x, key) {
    const draw = (color, rects) => {
        context.fillStyle = color;
        rects.forEach(([left, top, width, height]) => {
            context.fillRect(x + left * 2, top * 2, width * 2, height * 2);
        });
    };

    draw('rgba(255, 255, 255, 0.95)', [
        [6, 2, 4, 2],
        [5, 4, 6, 6],
        [4, 10, 8, 2],
        [3, 12, 3, 2],
        [10, 12, 3, 2],
    ]);

    if (key === 'specialist') {
        draw('rgba(255, 255, 255, 0.95)', [[3, 5, 2, 6], [11, 5, 2, 6], [5, 12, 6, 2]]);
        draw('rgba(140, 248, 255, 0.85)', [[6, 5, 4, 2], [7, 2, 2, 12]]);
    } else if (key === 'armor') {
        draw('rgba(255, 255, 255, 0.95)', [[2, 8, 11, 5], [4, 5, 6, 4], [10, 6, 4, 2], [3, 13, 3, 1], [10, 13, 3, 1]]);
    } else if (key === 'supply') {
        draw('rgba(255, 255, 255, 0.95)', [[2, 6, 12, 6], [4, 4, 5, 3], [4, 12, 2, 2], [11, 12, 2, 2]]);
        draw('rgba(105, 240, 174, 0.92)', [[3, 7, 3, 3], [8, 7, 3, 3]]);
    } else if (key === 'drone') {
        draw('rgba(255, 255, 255, 0.92)', [[7, 7, 2, 2], [2, 3, 4, 2], [10, 3, 4, 2], [2, 11, 4, 2], [10, 11, 4, 2], [6, 6, 4, 4]]);
        draw('rgba(140, 248, 255, 0.86)', [[7, 2, 2, 12], [2, 7, 12, 2]]);
    } else if (key === 'missile') {
        draw('rgba(255, 255, 255, 0.96)', [[7, 2, 2, 9], [6, 4, 4, 5], [5, 10, 6, 2]]);
        draw('rgba(255, 207, 102, 0.9)', [[6, 12, 2, 2], [9, 12, 2, 2], [7, 1, 2, 2]]);
    } else if (key === 'building') {
        draw('rgba(255, 255, 255, 0.92)', [[3, 5, 10, 9], [5, 3, 6, 2]]);
        draw('rgba(140, 248, 255, 0.8)', [[5, 7, 2, 2], [9, 7, 2, 2], [5, 11, 2, 2], [9, 11, 2, 2]]);
    } else if (key === 'defense') {
        draw('rgba(255, 255, 255, 0.94)', [[7, 3, 2, 10], [4, 11, 8, 2], [5, 5, 6, 2]]);
        draw('rgba(255, 93, 117, 0.9)', [[3, 3, 2, 2], [11, 3, 2, 2], [2, 8, 2, 2], [12, 8, 2, 2]]);
    } else {
        draw('rgba(140, 248, 255, 0.88)', [[6, 5, 4, 2], [5, 8, 6, 2]]);
    }
}

function drawMapV3EntityGlyphAtlas(context) {
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    ENTITY_GLYPH_DEFINITIONS.forEach((definition, index) => {
        const x = index * ENTITY_GLYPH_TILE_SIZE;
        drawMapV3EntityGlyphTile(context, x, definition.key);
    });
}

export function createMapV3EntityGlyphTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = ENTITY_GLYPH_ATLAS_WIDTH;
    canvas.height = ENTITY_GLYPH_ATLAS_HEIGHT;
    const context = canvas.getContext('2d');
    drawMapV3EntityGlyphAtlas(context);
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return texture;
}

export function createMapV3EntityGlyphMaskFallbackTexture() {
    const data = new Uint8Array([0, 0, 0, 255]);
    const texture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    texture.flipY = false;
    texture.colorSpace = THREE.NoColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
}

export function createMapV3EntityGlyphAtlasMetadata(overrides = {}) {
    const metadata = {
        actionFrameStyle: ENTITY_ACTION_FRAME_STYLE,
        actionCount: ENTITY_ACTION_DEFINITIONS.length,
        actions: ENTITY_ACTION_DEFINITIONS.map((definition) => ({ ...definition })),
        columns: ENTITY_GLYPH_ATLAS_COLUMNS,
        directionCount: ENTITY_FACING_OCTANTS.length,
        directions: ENTITY_FACING_OCTANTS.map((definition) => ({ ...definition })),
        directionStyle: ENTITY_DIRECTION_STYLE,
        fallback: true,
        frameHeight: ENTITY_GLYPH_TILE_SIZE,
        frameWidth: ENTITY_GLYPH_TILE_SIZE,
        framesComputedInShader: true,
        glyphs: ENTITY_GLYPH_DEFINITIONS.map((definition, index) => ({
            ...definition,
            index,
        })),
        height: ENTITY_GLYPH_ATLAS_HEIGHT,
        id: 'map-v3-entity-canvas-fallback',
        image: null,
        imagePath: null,
        layout: 'glyph-columns-fallback-v1',
        maxFrames: 1,
        metadataPath: null,
        rows: 1,
        source: 'fallback',
        tileSize: ENTITY_GLYPH_TILE_SIZE,
        textureLoaded: false,
        usedRows: 1,
        version: 1,
        width: ENTITY_GLYPH_ATLAS_WIDTH,
    };
    return {
        ...metadata,
        ...overrides,
    };
}

export function normalizeMapV3EntitySpritesheetMetadata(rawMetadata = {}) {
    const frameWidth = Number(rawMetadata.frameWidth ?? rawMetadata.tileSize);
    const frameHeight = Number(rawMetadata.frameHeight ?? rawMetadata.tileSize);
    const columns = Number(rawMetadata.columns);
    const rows = Number(rawMetadata.rows);
    const width = Number(rawMetadata.width);
    const height = Number(rawMetadata.height);
    const maxFrames = Number(rawMetadata.maxFrames);
    const glyphs = Array.isArray(rawMetadata.glyphs) ? rawMetadata.glyphs : [];
    const actions = Array.isArray(rawMetadata.actions) ? rawMetadata.actions : [];
    const directions = Array.isArray(rawMetadata.directions) ? rawMetadata.directions : [];
    const imagePath = rawMetadata.imagePath || rawMetadata.image || ENTITY_SPRITESHEET_IMAGE_PATH;
    const maskImagePath = rawMetadata.maskImagePath || null;
    const metadataPath = rawMetadata.metadataPath || ENTITY_SPRITESHEET_METADATA_PATH;

    if (!Number.isInteger(frameWidth) || frameWidth <= 0 || frameWidth !== ENTITY_GLYPH_TILE_SIZE) {
        throw new Error(`Invalid entity spritesheet frameWidth: ${rawMetadata.frameWidth}`);
    }
    if (!Number.isInteger(frameHeight) || frameHeight <= 0 || frameHeight !== ENTITY_GLYPH_TILE_SIZE) {
        throw new Error(`Invalid entity spritesheet frameHeight: ${rawMetadata.frameHeight}`);
    }
    if (!Number.isInteger(columns) || columns <= 0) {
        throw new Error(`Invalid entity spritesheet columns: ${rawMetadata.columns}`);
    }
    if (!Number.isInteger(rows) || rows <= 0) {
        throw new Error(`Invalid entity spritesheet rows: ${rawMetadata.rows}`);
    }
    if (!Number.isInteger(width) || width !== columns * frameWidth) {
        throw new Error(`Entity spritesheet width does not match columns * frameWidth: ${rawMetadata.width}`);
    }
    if (!Number.isInteger(height) || height !== rows * frameHeight) {
        throw new Error(`Entity spritesheet height does not match rows * frameHeight: ${rawMetadata.height}`);
    }
    if (!Number.isInteger(maxFrames) || maxFrames <= 0) {
        throw new Error(`Invalid entity spritesheet maxFrames: ${rawMetadata.maxFrames}`);
    }
    if (glyphs.length !== ENTITY_GLYPH_DEFINITIONS.length) {
        throw new Error(`Entity spritesheet glyph count mismatch: ${glyphs.length}`);
    }
    if (actions.length !== ENTITY_ACTION_DEFINITIONS.length) {
        throw new Error(`Entity spritesheet action count mismatch: ${actions.length}`);
    }
    if (directions.length !== ENTITY_FACING_OCTANTS.length) {
        throw new Error(`Entity spritesheet direction count mismatch: ${directions.length}`);
    }
    if (!imagePath || !metadataPath) {
        throw new Error('Entity spritesheet requires imagePath and metadataPath');
    }

    return {
        ...rawMetadata,
        actionCount: actions.length,
        actionFrameStyle: rawMetadata.actionFrameStyle || ENTITY_ACTION_FRAME_STYLE,
        actions: actions.map((action) => ({ ...action })),
        columns,
        directionCount: directions.length,
        directions: directions.map((direction) => ({ ...direction })),
        directionStyle: rawMetadata.directionStyle || ENTITY_DIRECTION_STYLE,
        fallback: false,
        frameHeight,
        frameWidth,
        framesComputedInShader: true,
        glyphFeatureSchema: rawMetadata.glyphFeatureSchema || 'none',
        glyphs: glyphs.map((glyph) => ({ ...glyph })),
        height,
        image: imagePath,
        imagePath,
        maskImagePath,
        layout: rawMetadata.layout || 'glyph-frame-columns/action-direction-rows-v1',
        maxFrames,
        metadataPath,
        rows,
        source: 'asset',
        textureLoaded: true,
        tileSize: frameWidth,
        usedRows: Number(rawMetadata.usedRows) || actions.length * directions.length,
        width,
    };
}

export function applyMapV3EntitySpritesheetTextureSettings(texture, { isMask = false } = {}) {
    texture.flipY = false;
    texture.colorSpace = isMask ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
}

export function resolveMapV3AssetUrl(assetPath = '') {
    if (/^https?:\/\//i.test(assetPath)) {
        return assetPath;
    }
    const normalizedPath = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
    const basePath = typeof window !== 'undefined' && window.location?.pathname?.startsWith('/silicon-hegemony')
        ? '/silicon-hegemony'
        : '';
    const normalizedBasePath = basePath && basePath !== '/'
        ? (basePath.endsWith('/') ? basePath.slice(0, -1) : basePath)
        : '';
    return `${normalizedBasePath}${normalizedPath}`;
}

export async function loadMapV3EntitySpritesheetTexture({ imageUrl, metadataUrl }) {
    const metadataResponse = await fetch(metadataUrl);
    if (!metadataResponse.ok) {
        throw new Error(`metadata ${metadataResponse.status}`);
    }
    const metadata = normalizeMapV3EntitySpritesheetMetadata(await metadataResponse.json());
    const loader = new THREE.TextureLoader();
    const texture = await loader.loadAsync(imageUrl);
    const imageWidth = Number(texture.image?.naturalWidth || texture.image?.width);
    const imageHeight = Number(texture.image?.naturalHeight || texture.image?.height);
    if (imageWidth !== metadata.width || imageHeight !== metadata.height) {
        texture.dispose?.();
        throw new Error(`image size ${imageWidth}x${imageHeight} does not match metadata ${metadata.width}x${metadata.height}`);
    }

    let maskTexture = null;
    if (metadata.maskImagePath) {
        try {
            const maskUrl = resolveMapV3AssetUrl(metadata.maskImagePath);
            const loadedMask = await loader.loadAsync(maskUrl);
            const maskWidth = Number(loadedMask.image?.naturalWidth || loadedMask.image?.width);
            const maskHeight = Number(loadedMask.image?.naturalHeight || loadedMask.image?.height);
            if (maskWidth === metadata.width && maskHeight === metadata.height) {
                applyMapV3EntitySpritesheetTextureSettings(loadedMask, { isMask: true });
                maskTexture = loadedMask;
            } else {
                loadedMask.dispose?.();
            }
        } catch {
            maskTexture = null;
        }
    }

    return { maskTexture, metadata, texture };
}

export function createMapV3EntityGlyphMaterial(texture, maskTexture = null) {
    const effectiveMaskTexture = maskTexture || createMapV3EntityGlyphMaskFallbackTexture();
    return new THREE.ShaderMaterial({
        depthWrite: false,
        fragmentShader: `
            precision mediump float;
            uniform sampler2D glyphAtlas;
            uniform sampler2D maskAtlas;
            uniform float hasMaskAtlas;
            uniform float atlasColumns;
            uniform float atlasRows;
            uniform float elapsedTime;
            uniform float cameraZoom;
            varying vec3 vColor;
            varying float vActionCode;
            varying float vAnimPhase;
            varying float vFacingOctant;
            varying float vGlyphIndex;
            varying float vHpRatio;
            varying float vSquadOffset;
            varying float vStateCode;
            varying float vWalkIntensity;
            varying float vAlpha;

            void main() {
                vec2 glyphUv = gl_PointCoord;
                // 近景对受损活跃单位在图元顶部绘 2px 战术血条
                if (
                    cameraZoom >= 2.0
                    && vHpRatio < 0.96
                    && vStateCode < 4.5
                    && glyphUv.y >= 0.02
                    && glyphUv.y <= 0.11
                    && glyphUv.x >= 0.16
                    && glyphUv.x <= 0.84
                ) {
                    bool isBorder = glyphUv.y <= 0.045 || glyphUv.y >= 0.085 || glyphUv.x <= 0.19 || glyphUv.x >= 0.81;
                    if (isBorder) {
                        gl_FragColor = vec4(0.04, 0.07, 0.12, 0.92);
                        return;
                    }
                    float barFill = (glyphUv.x - 0.19) / 0.62;
                    vec3 hpColor = vHpRatio > 0.5
                        ? vec3(0.20, 0.84, 0.58)
                        : (vHpRatio > 0.25 ? vec3(0.96, 0.72, 0.18) : vec3(0.96, 0.28, 0.34));
                    gl_FragColor = vec4(barFill <= vHpRatio ? hpColor : vec3(0.12, 0.16, 0.22), 0.95);
                    return;
                }

                float northFacing = step(0.5, vFacingOctant) * step(vFacingOctant, 3.5);
                float westFacing = step(2.5, vFacingOctant) * step(vFacingOctant, 5.5);
                float southFacing = step(4.5, vFacingOctant) * step(vFacingOctant, 7.5);
                float verticalFacing = max(northFacing, southFacing);
                float horizontalFacing = 1.0 - verticalFacing;
                float attackAction = step(1.5, vActionCode) * step(vActionCode, 2.5);
                float walkAction = step(0.5, vActionCode) * step(vActionCode, 1.5);
                float workAction = step(2.5, vActionCode) * step(vActionCode, 3.5);
                float frameCount = mix(2.0, 4.0, max(walkAction, attackAction));
                frameCount = mix(frameCount, 3.0, workAction);
                float frameRate = mix(5.0, 10.0, walkAction);
                frameRate = mix(frameRate, 12.0, attackAction);
                frameRate = mix(frameRate, 7.0, workAction);
                float frame = floor(mod(elapsedTime * frameRate + vAnimPhase * frameCount, frameCount));
                frame = min(frame, frameCount - 1.0);
                float stride = sin(elapsedTime * 7.0 + vAnimPhase * 6.2831853);
                float idle = sin(elapsedTime * 2.3 + vAnimPhase * 6.2831853);
                float attackPulse = step(2.5, vStateCode) * step(vStateCode, 3.5)
                    * smoothstep(0.15, 1.0, abs(sin(elapsedTime * 11.0 + vAnimPhase * 9.0)));
                float walkAmount = clamp(vWalkIntensity, 0.0, 1.0);
                float squadPhase = vSquadOffset * 6.2831853;
                float frameSign = mod(frame, 2.0) * 2.0 - 1.0;
                float bobPixels = round((idle * 0.28 + stride * walkAmount * 0.95 + attackPulse * 0.7 + frameSign * walkAmount * 0.25) * 2.0) / 64.0;
                float squadSway = sin(elapsedTime * 4.4 + squadPhase) * (0.14 + walkAmount * 0.36);
                float sidePixels = round((stride * walkAmount * 0.65 + idle * 0.14 + frameSign * horizontalFacing * 0.26 + squadSway) * 2.0) / 64.0;
                glyphUv.x = mix(glyphUv.x, 1.0 - glyphUv.x, westFacing);
                glyphUv.x = clamp((glyphUv.x - 0.5) * (1.0 + verticalFacing * 0.05 + attackAction * 0.04) + 0.5, 0.0, 1.0);
                glyphUv.y = clamp((glyphUv.y - 0.5) * (1.0 - horizontalFacing * 0.04 + attackAction * 0.06) + 0.5, 0.0, 1.0);
                glyphUv.x = clamp(glyphUv.x - sidePixels, 0.0, 1.0);
                glyphUv.y = clamp(glyphUv.y + bobPixels, 0.0, 1.0);
                float tileX = floor(vGlyphIndex + 0.5);
                float actionRow = floor(vActionCode + 0.5);
                float directionRow = floor(vFacingOctant + 0.5);
                float fallbackAtlas = step(atlasRows, 1.5);
                float fallbackColumn = tileX;
                float assetColumn = tileX * 4.0 + frame;
                float assetRow = actionRow * 8.0 + directionRow;
                vec2 atlasUv = vec2(
                    (mix(assetColumn, fallbackColumn, fallbackAtlas) + glyphUv.x) / atlasColumns,
                    (mix(assetRow, 0.0, fallbackAtlas) + glyphUv.y) / atlasRows
                );
                vec4 glyph = texture2D(glyphAtlas, atlasUv);
                if (glyph.a < 0.12) {
                    discard;
                }

                vec3 baseColor;
                vec3 emissiveColor = vec3(0.0);
                if (hasMaskAtlas > 0.5 && fallbackAtlas < 0.5) {
                    vec4 mask = texture2D(maskAtlas, atlasUv);
                    float lum = dot(glyph.rgb, vec3(0.299, 0.587, 0.114));
                    vec3 factionDyed = vColor * (0.36 + 0.94 * lum);
                    baseColor = mix(glyph.rgb, factionDyed, mask.r * 0.90);
                    baseColor += vec3(0.11, 0.13, 0.16) * mask.b;
                    emissiveColor += glyph.rgb * mask.g * 0.55;
                } else {
                    vec3 tint = mix(vec3(1.0), vColor, glyph.b);
                    baseColor = tint * glyph.r;
                }

                if (vStateCode > 2.5 && vStateCode < 3.5) {
                    emissiveColor += vec3(0.26, 0.05, 0.04) * attackPulse;
                } else if (vStateCode > 1.5 && vStateCode < 2.5) {
                    emissiveColor += vec3(0.04, 0.12, 0.22);
                }
                float damagePulse = smoothstep(0.38, 0.0, vHpRatio) * 0.35;
                baseColor = mix(baseColor, vec3(0.95, 0.22, 0.16), damagePulse);
                float lifePulse = 0.95 + 0.05 * sin(elapsedTime * 2.8 + vAnimPhase * 6.2831853);
                gl_FragColor = vec4((baseColor + emissiveColor) * lifePulse, glyph.a * vAlpha);
            }
        `,
        transparent: true,
        uniforms: {
            atlasColumns: { value: ENTITY_GLYPH_ATLAS_COLUMNS },
            atlasRows: { value: 1 },
            cameraZoom: { value: 1.12 },
            elapsedTime: { value: 0 },
            glyphAtlas: { value: texture },
            hasMaskAtlas: { value: maskTexture ? 1 : 0 },
            maskAtlas: { value: effectiveMaskTexture },
            pointSize: { value: DEFAULT_ENTITY_POINT_SIZE_PX },
        },
        vertexShader: `
            precision mediump float;
            attribute float actionCode;
            attribute float animPhase;
            attribute float facingOctant;
            attribute float glyphIndex;
            attribute float hpRatio;
            attribute float squadOffset;
            attribute float stateCode;
            attribute float walkIntensity;
            uniform float elapsedTime;
            uniform float pointSize;
            uniform float cameraZoom;
            varying vec3 vColor;
            varying float vActionCode;
            varying float vAnimPhase;
            varying float vFacingOctant;
            varying float vGlyphIndex;
            varying float vHpRatio;
            varying float vSquadOffset;
            varying float vStateCode;
            varying float vWalkIntensity;
            varying float vAlpha;

            void main() {
                vColor = color;
                vActionCode = actionCode;
                vAnimPhase = animPhase;
                vFacingOctant = facingOctant;
                vGlyphIndex = glyphIndex;
                vHpRatio = hpRatio;
                vSquadOffset = squadOffset;
                vStateCode = stateCode;
                vWalkIntensity = walkIntensity;
                float isStaticBuilding = step(5.5, glyphIndex) * step(stateCode, 0.5) * step(actionCode, 0.5);
                float buildingZoomFactor = smoothstep(1.15, 2.1, cameraZoom);
                vAlpha = mix(1.0, mix(0.56, 1.0, buildingZoomFactor), isStaticBuilding);

                // 全球视角自适应稀疏化：静止驻防步兵在远景按比例抽稀，放大后自动显现 100% 兵力；
                // 移动/攻击中单位、载具与建筑始终全量渲染。
                float isStaticInfantry = step(glyphIndex, 1.5) * step(stateCode, 0.5) * step(actionCode, 0.5);
                if (isStaticInfantry > 0.5 && cameraZoom < 2.75) {
                    float keepRate = mix(0.28, 1.0, smoothstep(1.2, 2.7, cameraZoom));
                    float keepHash = fract(sin(animPhase * 437.5453 + squadOffset * 127.1) * 19.31);
                    if (keepHash > keepRate) {
                        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
                        gl_PointSize = 0.0;
                        return;
                    }
                }

                float northFacing = step(0.5, facingOctant) * step(facingOctant, 3.5);
                float southFacing = step(4.5, facingOctant) * step(facingOctant, 7.5);
                float verticalFacing = max(northFacing, southFacing);
                float horizontalFacing = 1.0 - verticalFacing;
                float walkAction = step(0.5, actionCode) * step(actionCode, 1.5);
                float attackActionByCode = step(1.5, actionCode) * step(actionCode, 2.5);
                float workAction = step(2.5, actionCode) * step(actionCode, 3.5);
                float frameCount = mix(2.0, 4.0, max(walkAction, attackActionByCode));
                frameCount = mix(frameCount, 3.0, workAction);
                float frameRate = mix(5.0, 10.0, walkAction);
                frameRate = mix(frameRate, 12.0, attackActionByCode);
                frameRate = mix(frameRate, 7.0, workAction);
                float frame = floor(mod(elapsedTime * frameRate + animPhase * frameCount, frameCount));
                float frameSign = mod(frame, 2.0) * 2.0 - 1.0;
                float stride = sin(elapsedTime * 7.0 + animPhase * 6.2831853);
                float idle = sin(elapsedTime * 2.3 + animPhase * 6.2831853);
                float squadPhase = squadOffset * 6.2831853;
                float attackPulse = step(2.5, stateCode) * step(stateCode, 3.5)
                    * smoothstep(0.15, 1.0, abs(sin(elapsedTime * 11.0 + animPhase * 9.0)));
                float squadBob = sin(elapsedTime * 4.4 + squadPhase) * (0.001 + walkIntensity * 0.0032);
                float squadSide = cos(elapsedTime * 3.7 + squadPhase) * (0.0012 + walkIntensity * 0.0036);
                float bob = (idle * 0.0035) + (stride * walkIntensity * 0.008) + (attackPulse * 0.0055) + (frameSign * walkIntensity * 0.0022) + squadBob;
                float side = (stride * walkIntensity * 0.004) + (idle * 0.0014) + (frameSign * horizontalFacing * walkIntensity * 0.0018) + squadSide;
                vec3 animatedPosition = position + vec3(side, bob, 0.0);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(animatedPosition, 1.0);
                float buildingSizeScale = mix(1.0, mix(0.80, 1.0, buildingZoomFactor), isStaticBuilding);
                gl_PointSize = (pointSize + walkIntensity * 2.0 + attackPulse * 2.0 + verticalFacing * 0.75) * buildingSizeScale;
            }
        `,
        vertexColors: true,
    });
}
