/**
 * @file webglTerritoryShader.js
 * @description GPU DataTexture 与自定义 GLSL 着色器：以 60 FPS 逐像素渲染战区染色、
 *              有机曲线战线侵蚀推移、动效作战斜纹、燃烧交火边缘、濒危琥珀警报与崩塌冲击波。
 */

import { parseHexRgb255 } from './webglSandtableLayout.js';
import * as THREE from 'three';

export { TEX_ROWS, TerritoryGpuStateTexture } from './terrain/territoryStateTexture.js';

const VERTEX_SHADER = /* glsl */ `
attribute float aRegionIndex;
attribute vec2 aPlanePos;
attribute vec2 aCenterPlane;
attribute float aRegionRadius;
attribute float aTerrainKind;
attribute vec4 aBiomeWeights;
attribute float aEdgeDist;
attribute vec4 aTerrainMeta;

varying vec3 vWorldNormal;
varying float vIsSideWall;
varying vec3 vWorldPos;
varying vec2 vPlanePos;
varying vec2 vCenterPlane;
varying float vRegionRadius;
varying float vRegionIndex;
varying float vTerrainKind;
varying vec4 vBiomeWeights;
varying float vEdgeDist;
varying vec4 vTerrainMeta;

void main() {
    // 必须使用世界空间法线判定顶面/侧壁与日光方向；原 normalMatrix 为观察空间法线，
    // 在 3D 沙盘 33° 俯仰角下顶面 vNormal.y ≈ 0.54 < 0.72，会误判全图都是侧壁并跳过战线占领着色！
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vIsSideWall = step(vWorldNormal.y, 0.45);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vPlanePos = aPlanePos;
    vCenterPlane = aCenterPlane;
    vRegionRadius = max(aRegionRadius, 0.005);
    vRegionIndex = aRegionIndex;
    vTerrainKind = aTerrainKind;
    vBiomeWeights = aBiomeWeights;
    vEdgeDist = aEdgeDist;
    vTerrainMeta = aTerrainMeta;
    gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uStateTex;
uniform sampler2D uFrontFieldTex;
uniform sampler2D uSovereigntyTex;
uniform sampler2D uFootpathTex;
uniform vec2 uFieldTexSize;
uniform float uHasFrontField;
uniform float uHasSovereignty;
uniform float uShowTerritoryOverlay;
uniform float uHasFootpath;
uniform float uPureSovereigntyMode;
uniform float uHasSmoothBiome;
uniform float uHasTerrainMeta;
uniform float uTexWidth;
uniform float uTime;
uniform float uIsDarkTheme;
uniform float uMapModePolitical;
uniform vec3 uBasePlains;
uniform vec3 uBaseMountains;
uniform vec3 uBaseForest;
uniform vec3 uBaseDesert;
uniform vec3 uBaseSwamp;
uniform vec3 uBaseUrban;
uniform vec3 uSelectedColor;

varying vec3 vWorldNormal;
varying float vIsSideWall;
varying vec3 vWorldPos;
varying vec2 vPlanePos;
varying vec2 vCenterPlane;
varying float vRegionRadius;
varying float vRegionIndex;
varying float vTerrainKind;
varying vec4 vBiomeWeights;
varying float vEdgeDist;
varying vec4 vTerrainMeta;

vec4 fetchRow(float rowIdx) {
    float u = (vRegionIndex + 0.5) / uTexWidth;
    float v = (rowIdx + 0.5) / 8.0;
    return texture2D(uStateTex, vec2(u, v));
}

vec3 pickTerrainBase(float kind) {
    if (kind < 0.5) return uBasePlains;
    if (kind < 1.5) return uBaseForest;
    if (kind < 2.5) return uBaseMountains;
    if (kind < 3.5) return uBaseDesert;
    if (kind < 4.5) return uBaseSwamp;
    return uBaseUrban;
}

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float terrainFbm(vec2 p) {
    return valueNoise(p) * 0.65 + valueNoise(p * 2.13 + vec2(4.7, 9.2)) * 0.35;
}

void main() {
    // 像素沙盒政治模式下仅采样 uSovereigntyTex 与 uFootpathTex，跳过 8 次冗余 uStateTex 纹理读取（每帧省 1200 万次纹理读！）
    bool needStateRows = (uPureSovereigntyMode < 0.5) || (uMapModePolitical < 0.5);
    vec4 r0 = needStateRows ? fetchRow(0.0) : vec4(0.0);
    vec4 r1 = (uPureSovereigntyMode < 0.5) ? fetchRow(1.0) : vec4(0.0);
    vec4 r2 = (uPureSovereigntyMode < 0.5) ? fetchRow(2.0) : vec4(0.0);
    vec4 r3 = needStateRows ? fetchRow(3.0) : vec4(0.0);
    vec4 r4 = (uPureSovereigntyMode < 0.5) ? fetchRow(4.0) : vec4(0.0);
    vec4 r5 = (uPureSovereigntyMode < 0.5 && uHasSovereignty < 0.5) ? fetchRow(5.0) : vec4(0.0);
    vec4 r6 = (uPureSovereigntyMode < 0.5 && uHasSovereignty < 0.5) ? fetchRow(6.0) : vec4(0.0);
    vec4 r7 = (uPureSovereigntyMode < 0.5 && uHasSovereignty < 0.5) ? fetchRow(7.0) : vec4(0.0);

    vec3 terrainBase = pickTerrainBase(vTerrainKind);
    // 统一连续高度场模式下无垂直海岸盒裙，防止 60° 陡峭山崖被误判为海岸侧壁！
    float isSideWall = uHasTerrainMeta > 0.5 ? 0.0 : vIsSideWall;

    // 低多边形微缩沙盘法线：平原柔和舒展保证战略信息清晰，丘陵/山腰/山峰展现利落雕刻感多边形切面（零顶点翻倍开销！）
    vec3 smoothN = normalize(vWorldNormal);
    vec3 shadeN = smoothN;
    float effSlope = 1.0 - clamp(smoothN.y, 0.0, 1.0);
    float facetSlope = effSlope;
    float elevAboveBase = max(0.0, vWorldPos.y - 0.68);
    if (uHasTerrainMeta > 0.5) {
        vec3 geomN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (geomN.y < 0.0) geomN = -geomN;
        float smoothSlope = 1.0 - clamp(smoothN.y, 0.0, 1.0);
        facetSlope = 1.0 - clamp(geomN.y, 0.0, 1.0);
        // 山体与丘陵切面锐度大幅提升至 0.94，呈现清晰低多边形沙盘棱面；平原保持柔和清爽
        float facetBlend = clamp(
            0.14 + smoothstep(0.14, 0.95, elevAboveBase) * 0.64 + smoothstep(0.03, 0.18, facetSlope) * 0.30,
            0.14,
            0.94
        );
        shadeN = normalize(mix(smoothN, geomN, facetBlend));
        effSlope = mix(smoothSlope, facetSlope, 0.78);
    }

    // 简洁柔和的广域自然色调起伏（摒弃细碎写实杂点，保持低多边形微缩沙盘清透层次）
    float macroN = terrainFbm(vPlanePos * 12.0 + vec2(2.3, 6.1));
    float microN = terrainFbm(vPlanePos * 34.0);
    float fineN = valueNoise(vPlanePos * 96.0);

    if (uHasTerrainMeta > 0.5) {
        // 一体化连续地形材质：
        // 1) 低海拔底色继承周围自然生态（草地/土壤/森林/沙漠/湿地），山脚自然融合绝无黄褐晕圈；
        // 2) 随海拔与真实切面坡度 (facetSlope) 利落过渡至山地草甸 -> 山麓岩土 -> 雕刻感花岗岩壁；
        // 3) 仅在满足高海拔与当地气候寒冷度 (climateCold) 的高山缓脊处生成清晰切面积雪，陡崖鲜明露岩！
        float wF = clamp(vBiomeWeights.x, 0.0, 1.0);
        float wD = clamp(vBiomeWeights.z, 0.0, 1.0);
        float wS = clamp(vBiomeWeights.w, 0.0, 1.0);
        float nonPlainLow = wF + wD + wS;
        if (nonPlainLow > 1.0) {
            float invL = 1.0 / nonPlainLow;
            wF *= invL; wD *= invL; wS *= invL;
            nonPlainLow = 1.0;
        }
        float wP = max(0.0, 1.0 - nonPlainLow);

        vec3 meadowGrass = mix(
            uBasePlains * (uIsDarkTheme > 0.5 ? 0.94 : 0.96),
            uIsDarkTheme > 0.5 ? vec3(0.18, 0.30, 0.22) : vec3(0.58, 0.66, 0.41),
            smoothstep(0.25, 0.78, macroN) * 0.42
        );
        vec3 fertileSoil = uIsDarkTheme > 0.5 ? vec3(0.21, 0.20, 0.16) : vec3(0.61, 0.56, 0.40);
        float soilPatch = smoothstep(0.62, 0.88, microN) * (1.0 - smoothstep(0.22, 0.75, elevAboveBase));
        vec3 colPlains = mix(meadowGrass, fertileSoil, soilPatch * (uIsDarkTheme > 0.5 ? 0.16 : 0.16));
        vec3 colForest = mix(uBaseForest * 0.88, uBaseForest * 1.05, smoothstep(0.26, 0.78, macroN * 0.6 + microN * 0.4));
        vec3 colDesert = mix(uBaseDesert * 0.94, uBaseDesert * 1.05, smoothstep(0.20, 0.82, macroN));
        vec3 colSwamp = mix(
            uBaseSwamp * 0.94,
            uIsDarkTheme > 0.5 ? vec3(0.11, 0.24, 0.30) : vec3(0.28, 0.50, 0.54),
            smoothstep(0.52, 0.80, microN) * 0.36
        );

        vec3 surfCol = colPlains * wP + colForest * wF + colDesert * wD + colSwamp * wS;

        // 海岸沙滩柔和过渡（贴近水线的浅色砂岸，自然融入低地草甸）
        float beachMask = smoothstep(0.78, 0.50, vWorldPos.y) * smoothstep(0.02, 0.14, vWorldPos.y);
        vec3 beachSand = uIsDarkTheme > 0.5 ? vec3(0.28, 0.31, 0.30) : vec3(0.81, 0.76, 0.60);
        surfCol = mix(surfCol, beachSand, beachMask * (1.0 - wS * 0.6) * 0.50);

        // 山麓高地草甸过渡（克制的深橄榄绿/苔藓绿过渡，绝不出现突兀黄褐大斑块！）
        float uplandGrass = smoothstep(0.26, 1.15, elevAboveBase) * (1.0 - smoothstep(1.20, 2.20, elevAboveBase));
        vec3 highlandTurf = uIsDarkTheme > 0.5 ? vec3(0.18, 0.26, 0.21) : vec3(0.45, 0.55, 0.34);
        vec3 screeSoil = uIsDarkTheme > 0.5 ? vec3(0.24, 0.24, 0.22) : vec3(0.52, 0.49, 0.41);
        vec3 foothillCol = mix(highlandTurf, screeSoil, smoothstep(0.08, 0.24, facetSlope) * 0.75);
        surfCol = mix(surfCol, foothillCol, uplandGrass * (1.0 - wD * 0.6) * 0.62);

        // 中高海拔与陡坡岩石（以真实三角面坡度 facetSlope + 海拔双重驱动，低缓丘陵保持温润草坡、真正山腰与陡崖利落转岩！）
        float rockByElev = smoothstep(1.02, 2.15, elevAboveBase + (macroN - 0.5) * 0.22);
        float rockBySlope = smoothstep(0.17, 0.34, facetSlope) * smoothstep(0.30, 0.82, elevAboveBase + facetSlope * 0.85);
        float rockMask = clamp(max(rockByElev, rockBySlope), 0.0, 1.0);
        vec3 warmSlopeRock = uIsDarkTheme > 0.5 ? vec3(0.24, 0.27, 0.32) : vec3(0.51, 0.49, 0.44);
        vec3 alpineGranite = uIsDarkTheme > 0.5 ? vec3(0.32, 0.37, 0.45) : vec3(0.57, 0.59, 0.61);
        float rockAltT = smoothstep(1.45, 3.00, elevAboveBase);
        vec3 rockCol = mix(warmSlopeRock, alpineGranite, rockAltT);
        vec3 desertRock = uIsDarkTheme > 0.5 ? vec3(0.35, 0.29, 0.23) : vec3(0.67, 0.56, 0.41);
        rockCol = mix(rockCol, desertRock, wD * 0.55);
        // 陡峭断崖略微压深，强化低多边形山体棱角雕塑感
        rockCol *= mix(1.03, 0.82, smoothstep(0.24, 0.54, facetSlope));
        surfCol = mix(surfCol, rockCol, rockMask);

        // 气候与海拔双重约束的高山切面积雪（冷纬雪线更低，暖纬仅极高峰积雪；柔和微缩雪色防过曝，陡崖坚决露岩！）
        float climateCold = vTerrainMeta.z;
        float snowLine = mix(3.28, 1.66, climateCold) + (macroN - 0.5) * 0.24;
        float snowByElev = smoothstep(snowLine - 0.16, snowLine + 0.42, elevAboveBase);
        float snowBySlope = smoothstep(0.45, 0.18, facetSlope);
        float snowMask = snowByElev * snowBySlope;
        vec3 snowCol = uIsDarkTheme > 0.5 ? vec3(0.75, 0.82, 0.89) : vec3(0.89, 0.91, 0.94);
        surfCol = mix(surfCol, snowCol, snowMask * (uIsDarkTheme > 0.5 ? 0.86 : 0.90));

        terrainBase = surfCol;
    } else if (uHasSmoothBiome > 0.5 && isSideWall < 0.5) {
        float wJitter = (macroN - 0.5) * 0.22;
        float wF = clamp(vBiomeWeights.x + (vBiomeWeights.x > 0.05 && vBiomeWeights.x < 0.95 ? wJitter : 0.0), 0.0, 1.0);
        float wM = clamp(vBiomeWeights.y + (vBiomeWeights.y > 0.05 && vBiomeWeights.y < 0.95 ? -wJitter : 0.0), 0.0, 1.0);
        float wD = clamp(vBiomeWeights.z + (vBiomeWeights.z > 0.05 && vBiomeWeights.z < 0.95 ? wJitter : 0.0), 0.0, 1.0);
        float wS = clamp(vBiomeWeights.w, 0.0, 1.0);
        float sumNonPlains = wF + wM + wD + wS;
        if (sumNonPlains > 1.0) {
            float invSum = 1.0 / sumNonPlains;
            wF *= invSum;
            wM *= invSum;
            wD *= invSum;
            wS *= invSum;
            sumNonPlains = 1.0;
        }
        float wP = max(0.0, 1.0 - sumNonPlains);
        vec3 acc = vec3(0.0);
        if (wP > 0.001) {
            float contour = 1.0 - smoothstep(0.0, 0.09, abs(fract(microN * 5.0 + vWorldPos.y * 0.38) - 0.5));
            float meadowTint = smoothstep(0.28, 0.76, macroN);
            vec3 goldenField = uIsDarkTheme > 0.5 ? vec3(0.18, 0.28, 0.21) : vec3(0.62, 0.65, 0.45);
            vec3 colPlains = mix(uBasePlains * 0.95, mix(uBasePlains * 1.03, goldenField, 0.26), meadowTint);
            colPlains = mix(colPlains, colPlains * (uIsDarkTheme > 0.5 ? 1.04 : 0.97), contour * 0.08);
            colPlains *= (0.985 + (fineN - 0.5) * 0.035);
            acc += colPlains * wP;
        }
        if (wF > 0.001) {
            float canopy = smoothstep(0.24, 0.82, microN * 0.65 + fineN * 0.35);
            acc += mix(uBaseForest * 0.86, uBaseForest * 1.07, canopy) * wF;
        }
        if (wM > 0.001) {
            float ridge = 1.0 - abs(microN * 2.0 - 1.0);
            vec3 highlandRock = mix(uBaseMountains * 0.86, uBaseMountains * 1.06 + vec3(0.02, 0.02, 0.01), ridge * 0.66);
            vec3 colMountains = mix(highlandRock, vec3(0.49, 0.55, 0.42), (1.0 - ridge) * (uIsDarkTheme > 0.5 ? 0.14 : 0.28));
            float snowVeins = smoothstep(0.72, 0.94, ridge * 0.64 + macroN * 0.42 + (fineN - 0.5) * 0.12);
            colMountains = mix(colMountains, vec3(0.88, 0.90, 0.92), snowVeins * (uIsDarkTheme > 0.5 ? 0.28 : 0.46));
            acc += colMountains * wM;
        }
        if (wD > 0.001) {
            float dune = 0.5 + 0.5 * sin(vPlanePos.x * 112.0 + vPlanePos.y * 48.0 + microN * 4.5);
            acc += mix(uBaseDesert * 0.92, uBaseDesert * 1.06, dune) * wD;
        }
        if (wS > 0.001) {
            float marshPool = smoothstep(0.54, 0.78, microN);
            vec3 waterTint = uIsDarkTheme > 0.5 ? vec3(0.10, 0.24, 0.30) : vec3(0.24, 0.49, 0.56);
            acc += mix(uBaseSwamp * 0.94, waterTint, marshPool * 0.44) * wS;
        }
        terrainBase = acc;
        if (vTerrainKind > 4.5) {
            float gridX = abs(fract(vPlanePos.x * 170.0) - 0.5);
            float gridY = abs(fract(vPlanePos.y * 170.0) - 0.5);
            float street = 1.0 - smoothstep(0.0, 0.14, min(gridX, gridY));
            terrainBase = mix(terrainBase, uBaseUrban * (uIsDarkTheme > 0.5 ? 1.15 : 0.90), 0.36 + street * 0.24);
        }
    } else if (vTerrainKind > 1.5 && vTerrainKind < 2.5) {
        float ridge = 1.0 - abs(microN * 2.0 - 1.0);
        vec3 highlandRock = mix(uBaseMountains * 0.86, uBaseMountains * 1.06 + vec3(0.02, 0.02, 0.01), ridge * 0.66);
        vec3 colMountains = mix(highlandRock, vec3(0.49, 0.55, 0.42), (1.0 - ridge) * (uIsDarkTheme > 0.5 ? 0.14 : 0.28));
        float snowVeins = smoothstep(0.72, 0.94, ridge * 0.64 + macroN * 0.42 + (fineN - 0.5) * 0.12);
        terrainBase = mix(colMountains, vec3(0.88, 0.90, 0.92), snowVeins * (uIsDarkTheme > 0.5 ? 0.28 : 0.46));
    } else if (vTerrainKind > 0.5 && vTerrainKind < 1.5) {
        float canopy = smoothstep(0.24, 0.82, microN * 0.65 + fineN * 0.35);
        terrainBase = mix(uBaseForest * 0.86, uBaseForest * 1.07, canopy);
    } else if (vTerrainKind > 2.5 && vTerrainKind < 3.5) {
        float dune = 0.5 + 0.5 * sin(vPlanePos.x * 112.0 + vPlanePos.y * 48.0 + microN * 4.5);
        terrainBase = mix(uBaseDesert * 0.92, uBaseDesert * 1.06, dune);
    } else if (vTerrainKind > 3.5 && vTerrainKind < 4.5) {
        float marshPool = smoothstep(0.54, 0.78, microN);
        vec3 waterTint = uIsDarkTheme > 0.5 ? vec3(0.10, 0.24, 0.30) : vec3(0.24, 0.49, 0.56);
        terrainBase = mix(uBaseSwamp * 0.94, waterTint, marshPool * 0.44);
    } else if (vTerrainKind > 4.5) {
        float gridX = abs(fract(vPlanePos.x * 170.0) - 0.5);
        float gridY = abs(fract(vPlanePos.y * 170.0) - 0.5);
        float street = 1.0 - smoothstep(0.0, 0.14, min(gridX, gridY));
        terrainBase = mix(uBaseUrban, uBaseUrban * (uIsDarkTheme > 0.5 ? 1.20 : 0.86), street * 0.32);
    } else {
        float contour = 1.0 - smoothstep(0.0, 0.09, abs(fract(microN * 5.0 + vWorldPos.y * 0.38) - 0.5));
        float meadowTint = smoothstep(0.28, 0.76, macroN);
        vec3 goldenField = uIsDarkTheme > 0.5 ? vec3(0.18, 0.28, 0.21) : vec3(0.62, 0.65, 0.45);
        vec3 colPlains = mix(uBasePlains * 0.95, mix(uBasePlains * 1.03, goldenField, 0.26), meadowTint);
        colPlains = mix(colPlains, colPlains * (uIsDarkTheme > 0.5 ? 1.04 : 0.97), contour * 0.08);
        terrainBase = colPlains * (0.985 + (fineN - 0.5) * 0.035);
    }

    // 极轻柔地貌自然起伏，彻底取消生硬单格塑料倒角，让大陆呈现出连续自然山川画卷
    if (isSideWall < 0.5) {
        terrainBase *= mix(0.97, 1.03, macroN);
        // 3A 海岸线动态拍岸白色碎浪泡沫（沿低海拔湿润浅滩周期性涌退，赋予大陆鲜活海洋生命力！）
        float shoreBand = smoothstep(0.56, 0.24, vWorldPos.y);
        if (shoreBand > 0.01) {
            float surfPhase = sin(vWorldPos.y * 28.0 - uTime * 2.6 + microN * 5.2);
            float foamWave = smoothstep(0.45, 0.94, surfPhase) * shoreBand;
            vec3 foamCol = uIsDarkTheme > 0.5 ? vec3(0.46, 0.72, 0.86) : vec3(0.92, 0.96, 0.98);
            terrainBase = mix(terrainBase, foamCol, foamWave * (uIsDarkTheme > 0.5 ? 0.36 : 0.44));
        }
    }

    vec3 color = terrainBase;
    float hasOwner = step(0.2, r0.a);
    float ownerFillAlpha = uIsDarkTheme > 0.5 ? 0.35 : 0.29;

    if (uMapModePolitical > 0.5 && uShowTerritoryOverlay > 0.5) {
        if (uPureSovereigntyMode > 0.5 && isSideWall < 0.5) {
            // 连续动态像素沙盒模式：全大陆完全由 480x300 有机主权纹理着色，零省界/六角格硬切割，山脉永不染色
            vec4 sovSample = texture2D(uSovereigntyTex, vPlanePos);
            float sovOwned = smoothstep(0.32, 0.62, sovSample.a);
            if (sovOwned > 0.01) {
                float isHotFront = step(0.45, sovSample.a) * (1.0 - step(0.92, sovSample.a));
                float rockPreserve = uHasTerrainMeta > 0.5 ? (1.0 - smoothstep(0.30, 0.52, effSlope) * 0.42) : 1.0;
                float fillW = mix(ownerFillAlpha + 0.05, ownerFillAlpha + 0.20, isHotFront) * rockPreserve;
                color = mix(color, sovSample.rgb, fillW * sovOwned);
                if (isHotFront > 0.5) {
                    float stripeWave = sin((vWorldPos.x + vWorldPos.z) * 3.8 - uTime * 2.2);
                    float fineStripe = smoothstep(0.54, 0.76, stripeWave);
                    vec3 stripeTint = mix(color, clamp(sovSample.rgb * (uIsDarkTheme > 0.5 ? 1.12 : 0.78), 0.0, 1.0), 0.54);
                    color = mix(color, stripeTint, fineStripe * (uIsDarkTheme > 0.5 ? 0.28 : 0.24));
                }
            }
        } else if (uHasSovereignty > 0.5 && isSideWall < 0.5) {
            if (r1.a > 0.015) {
                // 活跃交火推进中的微地块：采样带海岸外扩防漏色保护的连续动态主权推进纹理 + 制图斜纹
                vec4 sovSample = texture2D(uSovereigntyTex, vPlanePos);
                float sovOwned = smoothstep(0.04, 0.28, sovSample.a);
                if (sovOwned > 0.01) {
                    float isHotFront = step(0.45, sovSample.a) * (1.0 - step(0.92, sovSample.a));
                    float fillW = mix(ownerFillAlpha, ownerFillAlpha + 0.16, isHotFront);
                    color = mix(color, sovSample.rgb, fillW * sovOwned);
                    if (isHotFront > 0.5) {
                        float stripeWave = sin((vWorldPos.x + vWorldPos.z) * 3.8 - uTime * 1.8);
                        float fineStripe = smoothstep(0.54, 0.76, stripeWave);
                        vec3 stripeTint = mix(color, clamp(sovSample.rgb * (uIsDarkTheme > 0.5 ? 1.10 : 0.78), 0.0, 1.0), 0.54);
                        color = mix(color, stripeTint, fineStripe * (uIsDarkTheme > 0.5 ? 0.28 : 0.24));
                    }
                } else if (hasOwner > 0.5) {
                    color = mix(color, r0.rgb, ownerFillAlpha);
                }
            } else if (hasOwner > 0.5) {
                // 稳定实控微地块：100% 严格按标准六边形全覆盖着色，彻底消除海岸缺口与六角尖端漏色！
                color = mix(color, r0.rgb, ownerFillAlpha);
                float innerRim = (1.0 - smoothstep(0.0, 0.18, vEdgeDist));
                color = mix(color, r0.rgb, innerRim * (uIsDarkTheme > 0.5 ? 0.14 : 0.10));
            }
        } else if (hasOwner > 0.5) {
            color = mix(color, r0.rgb, ownerFillAlpha);
            float innerRim = (1.0 - smoothstep(0.0, 0.24, vEdgeDist));
            color = mix(color, r0.rgb, innerRim * (uIsDarkTheme > 0.5 ? 0.24 : 0.18));
        }
    } else {
        float modeWeight = floor(r3.a * 255.0 / 16.0) / 15.0;
        color = mix(color, r3.rgb, clamp(modeWeight, 0.0, 0.72));
    }

    // WorldBox 级高频人流/车流自然踩踏乡间砂土小路（在连续地形模式下按坡度与高程自然铺展至丘陵与山口，仅避开陡峭岩壁！）
    float canShowFootpath = uHasTerrainMeta > 0.5
        ? (1.0 - smoothstep(0.24, 0.40, effSlope)) * (1.0 - smoothstep(1.85, 2.45, elevAboveBase))
        : (vTerrainKind < 1.5 ? 1.0 : 0.0);
    if (uHasFootpath > 0.5 && uMapModePolitical > 0.5 && isSideWall < 0.5 && canShowFootpath > 0.05) {
        float wearRaw = texture2D(uFootpathTex, vPlanePos).r;
        float pathMask = smoothstep(0.08, 0.54, wearRaw) * (0.86 + 0.14 * fineN) * canShowFootpath;
        vec3 dirtRoad = uIsDarkTheme > 0.5 ? vec3(0.46, 0.41, 0.32) : vec3(0.82, 0.75, 0.59);
        color = mix(color, dirtRoad, pathMask * 0.38);
    }

    // 兼容旧存档/传统 5 战段攻防：仅在未启用上层连续主权场或存在传统交火态时叠加测地侵蚀层
    float maxRatio = max(max(r1.a, r5.a), max(r6.a, r7.a));
    if (uMapModePolitical > 0.5 && uShowTerritoryOverlay > 0.5 && uHasSovereignty < 0.5 && maxRatio > 0.015 && isSideWall < 0.5) {
        float sdf;
        float invSlot = 0.0;
        float isWarOccupation = 1.0;
        if (uHasFrontField > 0.5) {
            vec4 fSample = texture2D(uFrontFieldTex, vPlanePos);
            sdf = fSample.r * 2.0 - 1.0; // <0 已占领/已分治实控, >0 未占领, 0 精确战线
            // 离散槽位 B 与分治实色位 A 采用省内微缩 + 最近 texel 中心采样，彻底杜绝相邻交战省（如朔岛/北沽）跨界串色红点！
            vec2 dirToCenter = normalize((vCenterPlane - vPlanePos) + vec2(0.00001));
            float edgePull = (1.0 - smoothstep(0.0, 0.08, vEdgeDist)) * 0.80;
            vec2 safePos = clamp(vPlanePos + dirToCenter * (edgePull / max(vec2(16.0), uFieldTexSize)), vec2(0.001), vec2(0.999));
            vec2 snapUv = (floor(safePos * uFieldTexSize) + 0.5) / uFieldTexSize;
            vec4 fSlotSample = texture2D(uFrontFieldTex, snapUv);
            invSlot = floor(fSlotSample.b * 3.0 + 0.5);
            isWarOccupation = step(0.5, fSlotSample.a);
        } else {
            vec2 advDir = normalize((r2.rg * 2.0 - 1.0) + vec2(0.0001, 0.0));
            vec2 deltaPlane = (vPlanePos - vCenterPlane) * vec2(1.6, 1.0);
            vec2 advScaled = normalize(advDir * vec2(1.6, 1.0));
            float sNorm = dot(deltaPlane, advScaled) / max(0.006, vRegionRadius * 1.28);
            sdf = sNorm - mix(-0.92, 0.92, clamp(r1.a, 0.02, 0.98));
        }
        vec3 invRgb = r1.rgb;
        if (invSlot > 2.5 && r7.a > 0.01) {
            invRgb = r7.rgb;
        } else if (invSlot > 1.5 && r6.a > 0.01) {
            invRgb = r6.rgb;
        } else if (invSlot > 0.5 && r5.a > 0.01) {
            invRgb = r5.rgb;
        }

        // 基于屏幕导数 fwidth() 的 1.2px 印刷级刀切抗锯齿边界（任意缩放始终锐利）
        float aa = max(fwidth(sdf) * 1.18, 0.0042);
        float inOccupied = 1.0 - smoothstep(-aa, aa, sdf);

        // 1. 交战占领区：高对比阵营色 + 45° 占领细斜线；和平分治区：纯净国土实色（无斜纹，与己方本土无缝衔接）
        float warFillAlpha = uIsDarkTheme > 0.5 ? 0.56 : 0.48;
        float effFillAlpha = mix(ownerFillAlpha, warFillAlpha, isWarOccupation);
        vec3 atkBase = mix(terrainBase, invRgb, effFillAlpha);
        float innerRimPart = (1.0 - smoothstep(0.0, 0.24, vEdgeDist)) * (1.0 - isWarOccupation);
        atkBase = mix(atkBase, invRgb, innerRimPart * (uIsDarkTheme > 0.5 ? 0.24 : 0.18));

        float stripeWave = sin((vWorldPos.x + vWorldPos.z) * 3.6);
        float fineStripe = smoothstep(0.64, 0.80, stripeWave);
        vec3 stripeTint = mix(atkBase, invRgb * (uIsDarkTheme > 0.5 ? 1.26 : 0.78), 0.62);
        vec3 occupiedColor = mix(atkBase, stripeTint, fineStripe * isWarOccupation * (uIsDarkTheme > 0.5 ? 0.30 : 0.24));

        // 紧贴战线内侧的纯正阵营色压迫渐隐，与 3D Steel Division 2 双轨丝带无缝衔接
        float nearAtk = smoothstep(-0.24, 0.0, sdf) * inOccupied * isWarOccupation;
        occupiedColor = mix(occupiedColor, clamp(invRgb * 1.12, 0.0, 1.0), nearAtk * (uIsDarkTheme > 0.5 ? 0.34 : 0.28));

        // 2. 守方侧保持完全干净的国土原貌，仅在前线贴边保留轻盈的蓝/守军对峙色缘
        float nearDef = smoothstep(0.18, 0.0, sdf) * (1.0 - inOccupied) * isWarOccupation;
        vec3 defRefColor = mix(vec3(0.18, 0.42, 0.68), r0.rgb, hasOwner);
        vec3 cleanDefenderColor = mix(color, defRefColor, nearDef * (uIsDarkTheme > 0.5 ? 0.24 : 0.16));

        color = mix(cleanDefenderColor, occupiedColor, inOccupied);
    }

    // 突破防线 / 垮台占领径向金色冲击波（仅非纯连续主权模式走离散省索引，杜绝插值幽灵金线！）
    float flashRemaining = r2.a;
    if (uPureSovereigntyMode < 0.5 && flashRemaining > 0.01 && isSideWall < 0.5) {
        float prog = 1.0 - flashRemaining;
        float distNorm = length(vPlanePos - vCenterPlane) / vRegionRadius;
        float shockDist = (distNorm - prog * 1.45) * 10.0;
        float waveRing = exp(-shockDist * shockDist);
        vec3 shockCol = vec3(0.98, 0.76, 0.22);
        color = mix(color, shockCol, clamp((flashRemaining * flashRemaining * 0.35 + waveRing * 0.65) * flashRemaining, 0.0, 0.9));
    }

    // 选中 / 悬停 / 可突击或机动邻接提示（纯连续主权沙盒模式下绝不使用离散 vRegionIndex 行政省高亮，彻底杜绝锯齿色块与插值幽灵白线！）
    if (uPureSovereigntyMode < 0.5) {
        int flags = int(floor(mod(r3.a * 255.0 + 0.5, 16.0)));
        bool isSelected = (flags - (flags / 2) * 2) == 1;
        bool isHovered = ((flags / 2) - (flags / 4) * 2) == 1;
        bool isReachValid = ((flags / 4) - (flags / 8) * 2) == 1;
        bool isReachAttack = (flags / 8) == 1;

        float rimBand = 1.0 - smoothstep(0.0, 0.11, vEdgeDist);
        float selectRim = 1.0 - smoothstep(0.0, 0.065, vEdgeDist);
        if (isReachAttack) {
            float p = 0.55 + 0.45 * sin(uTime * 5.0);
            color = mix(color, vec3(0.88, 0.16, 0.22), 0.12 + rimBand * 0.34 * p);
        } else if (isReachValid) {
            float p = 0.55 + 0.45 * sin(uTime * 4.5);
            color = mix(color, vec3(0.14, 0.56, 0.92), 0.10 + rimBand * 0.32 * p);
        }
        if (isHovered && !isSelected) {
            color = mix(color, vec3(1.0, 1.0, 1.0), uIsDarkTheme > 0.5 ? 0.12 : 0.09);
        }
        if (isSelected) {
            // 克制的细锐选区描边与微提亮，绝不向省内泼洒大面积浑浊褐晕破坏战线色彩
            color = mix(color, uSelectedColor, selectRim * 0.42);
            color += vec3(0.035, 0.032, 0.022);
        }
    }

    // 方向光阴影 + 柔和环境光遮蔽 + 冷暖半球漫反射（与场景主光 dirKey(66,102,48) 与轮廓背光 dirRim(-72,54,-58) 严格同向）
    vec3 lightDir = normalize(vec3(66.0, 102.0, 48.0));
    vec3 rimDir = normalize(vec3(-72.0, 54.0, -58.0));
    float ndotl = max(dot(shadeN, lightDir), 0.0);
    vec3 finalCol;
    if (uHasTerrainMeta > 0.5) {
        float ao = vTerrainMeta.x;
        float sunVis = vTerrainMeta.y;
        float directLit = ndotl * sunVis;
        float rimLit = pow(max(dot(shadeN, rimDir), 0.0), 1.6) * smoothstep(0.45, 2.20, elevAboveBase);

        // 明快清晰的低多边形微缩沙盘冷暖明暗对比：阳坡温润暖阳不刺眼，背坡与投影区沉稳冷青阴影，立显山脊支脉与沟谷！
        vec3 shadowAmb = uIsDarkTheme > 0.5 ? vec3(0.44, 0.55, 0.72) : vec3(0.51, 0.60, 0.74);
        vec3 sunKeyCol = uIsDarkTheme > 0.5 ? vec3(1.13, 1.09, 1.03) : vec3(1.14, 1.09, 0.98);
        vec3 rimCol = uIsDarkTheme > 0.5 ? vec3(0.36, 0.60, 0.82) : vec3(0.72, 0.86, 0.96);

        vec3 lighting = mix(shadowAmb, sunKeyCol, smoothstep(0.10, 0.88, directLit));
        lighting += rimCol * rimLit * (uIsDarkTheme > 0.5 ? 0.16 : 0.12);
        // 平原区保持柔和明净以突出单位与势力范围，丘陵/山脉及山体投影区完整释放立体光影层次！
        float castShadowFactor = 1.0 - sunVis;
        float reliefContrast = mix(0.68, 1.0, clamp(smoothstep(0.08, 0.65, elevAboveBase + effSlope * 1.6) + castShadowFactor * 0.95, 0.0, 1.0));
        vec3 balancedLight = mix(vec3(0.97), lighting * ao, reliefContrast);
        finalCol = color * balancedLight;
    } else {
        float shade = mix(0.84, 1.04, ndotl);
        if (isSideWall > 0.5) {
            vec3 cliffCol = uIsDarkTheme > 0.5 ? vec3(0.18, 0.23, 0.29) : vec3(0.71, 0.64, 0.50);
            color = mix(color, cliffCol, 0.55);
            shade *= uIsDarkTheme > 0.5 ? 0.78 : 0.89;
            float seaGlow = 1.0 - smoothstep(0.06, 0.34, vWorldPos.y);
            vec3 shallowFoam = uIsDarkTheme > 0.5 ? vec3(0.11, 0.39, 0.55) : vec3(0.42, 0.74, 0.80);
            color = mix(color, shallowFoam, seaGlow * 0.56);
        }
        // 战争迷雾遮蔽层：仅非纯连续主权模式走省索引 r4.a，避免连续网格插值造成伪锯齿迷雾边
        if (uPureSovereigntyMode < 0.5 && r4.a < 0.9) {
            float fogStrength = clamp((1.0 - r4.a) * 0.82, 0.0, 0.78);
            vec3 fogColor = uIsDarkTheme > 0.5 ? vec3(0.05, 0.08, 0.13) : vec3(0.36, 0.42, 0.48);
            color = mix(color, fogColor, fogStrength);
            shade *= mix(1.0, 0.72, fogStrength);
        }
        finalCol = color * shade;
    }

    gl_FragColor = vec4(finalCol, 1.0);
}
`;

export function createTerritorySandtableMaterial(stateTexture, theme, frontFieldTexture = null, sovereigntyTexture = null, footpathTexture = null) {
    const isDark = theme.key === 'dark_ops';
    const toVec3 = (hex) => {
        const [r, g, b] = parseHexRgb255(hex);
        return new THREE.Vector3(r / 255, g / 255, b / 255);
    };

    return new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        extensions: {
            derivatives: true,
        },
        uniforms: {
            uStateTex: { value: stateTexture.texture },
            uFrontFieldTex: { value: frontFieldTexture || stateTexture.texture },
            uSovereigntyTex: { value: sovereigntyTexture || stateTexture.texture },
            uFootpathTex: { value: footpathTexture || stateTexture.texture },
            uFieldTexSize: {
                value: new THREE.Vector2(
                    frontFieldTexture?.image?.width || 512,
                    frontFieldTexture?.image?.height || 320,
                ),
            },
            uHasFrontField: { value: frontFieldTexture ? 1 : 0 },
            uHasSovereignty: { value: 0 },
            uShowTerritoryOverlay: { value: 1 },
            uHasFootpath: { value: footpathTexture ? 1 : 0 },
            uPureSovereigntyMode: { value: 0 },
            uHasSmoothBiome: { value: 0 },
            uHasTerrainMeta: { value: 0 },
            uTexWidth: { value: stateTexture.texWidth },
            uTime: { value: 0 },
            uIsDarkTheme: { value: isDark ? 1 : 0 },
            uMapModePolitical: { value: 1 },
            uBasePlains: { value: toVec3(theme.neutralTerrain.PLAINS) },
            uBaseMountains: { value: toVec3(theme.neutralTerrain.MOUNTAINS) },
            uBaseForest: { value: toVec3(theme.neutralTerrain.FOREST) },
            uBaseDesert: { value: toVec3(theme.neutralTerrain.DESERT) },
            uBaseSwamp: { value: toVec3(theme.neutralTerrain.SWAMP) },
            uBaseUrban: { value: toVec3(theme.neutralTerrain.URBAN) },
            uSelectedColor: { value: toVec3(theme.selectedStroke) },
        },
        side: THREE.FrontSide,
    });
}

export function updateSandtableMaterialTheme(material, theme, mapMode = 'POLITICAL') {
    if (!material?.uniforms) return;
    const isDark = theme.key === 'dark_ops';
    const setV3 = (u, hex) => {
        const [r, g, b] = parseHexRgb255(hex);
        u.value.set(r / 255, g / 255, b / 255);
    };
    material.uniforms.uIsDarkTheme.value = isDark ? 1 : 0;
    material.uniforms.uMapModePolitical.value = mapMode === 'POLITICAL' ? 1 : 0;
    setV3(material.uniforms.uBasePlains, theme.neutralTerrain.PLAINS);
    setV3(material.uniforms.uBaseMountains, theme.neutralTerrain.MOUNTAINS);
    setV3(material.uniforms.uBaseForest, theme.neutralTerrain.FOREST);
    setV3(material.uniforms.uBaseDesert, theme.neutralTerrain.DESERT);
    setV3(material.uniforms.uBaseSwamp, theme.neutralTerrain.SWAMP);
    setV3(material.uniforms.uBaseUrban, theme.neutralTerrain.URBAN);
    setV3(material.uniforms.uSelectedColor, theme.selectedStroke);
}
