/**
 * @file webglFrontlineLayer.js
 * @description Steel Division 2 + Eastory 三维贴地双轨动态战线丝带层：
 *              1. 以单批次动态 BufferGeometry (1 Draw Call) 绘制全图所有交火推进战线与跨省敌对对峙阵线；
 *              2. 严格沿 Marching Squares + Chaikin 平滑曲线贴合 3D 地形海拔起伏；
 *              3. 视觉遵循「刀切中缝 + 攻方饱和实色主轨/内晕 + 守方蓝钢对抗副轨 + 推/拉/反推方向锯齿脉冲」，
 *                 彻底告别糊边泥巴晕染，缩放 100%~300% 均保持印刷级锐度。
 */

import * as THREE from 'three';
import { planeToWorld, worldToPlane } from './webglSandtableLayout.js';

const MAX_RIBBON_VERTS = 16000;
const MAX_RIBBON_INDICES = 36000;

const FRONTLINE_VERT = /* glsl */ `
attribute float aEndFade;
attribute float aFadeAlpha;
attribute vec3 aAttackerColor;
attribute vec3 aDefenderColor;
attribute vec4 aMeta; // x=momentum(-1..1), y=intensity(0..1), z=cohesion(0..1), w=isActiveCombat(0|1)

varying vec2 vUv;
varying float vEndFade;
varying float vFadeAlpha;
varying vec3 vAtkColor;
varying vec3 vDefColor;
varying vec4 vMeta;

void main() {
    vUv = uv;
    vEndFade = aEndFade;
    vFadeAlpha = aFadeAlpha;
    vAtkColor = aAttackerColor;
    vDefColor = aDefenderColor;
    vMeta = aMeta;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRONTLINE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIsDarkTheme;

varying vec2 vUv;
varying float vEndFade;
varying float vFadeAlpha;
varying vec3 vAtkColor;
varying vec3 vDefColor;
varying vec4 vMeta;

void main() {
    float s = vUv.x;
    float v = vUv.y; // [-1..+1]: <0 攻方侧, 0 分界中缝, >0 守方侧
    float absV = abs(v);

    float momentum = vMeta.x;
    float intensity = vMeta.y;
    float cohesion = vMeta.z;
    float rawModeVal = vMeta.w;
    float modeVal = rawModeVal < 0.08 ? 0.5 : rawModeVal;
    float isActive = smoothstep(0.55, 0.88, modeVal);
    float isWarStandoff = step(0.40, modeVal) * (1.0 - step(0.80, modeVal));
    float isPeaceNational = step(0.20, modeVal) * (1.0 - step(0.40, modeVal));
    float isNeutralEdge = step(0.10, modeVal) * (1.0 - step(0.20, modeVal));
    float isNeutralRight = step(vDefColor.r + vDefColor.g + vDefColor.b, 0.002);

    float endAlpha = smoothstep(0.0, 0.028, vEndFade);
    if (endAlpha < 0.01) discard;

    float isAdvancing = smoothstep(0.06, 0.24, momentum) * isActive;
    float isPushedBack = smoothstep(-0.06, -0.24, momentum) * isActive;
    float isStalemate = (1.0 - max(isAdvancing, isPushedBack)) * isActive;
    float isCritical = step(cohesion, 0.425) * isActive;

    // 1. HOI4 / Eastory 刀切锐利分割中缝（纸面用深墨炭黑，暗色沙盘用清亮银白）
    float seamHalf = mix(mix(0.072, 0.086, max(isPeaceNational, isNeutralEdge)), 0.092, isActive);
    float seamMask = 1.0 - smoothstep(seamHalf - 0.026, seamHalf + 0.026, absV);
    vec3 seamBase = uIsDarkTheme > 0.5 ? vec3(0.92, 0.96, 1.0) : vec3(0.09, 0.11, 0.14);

    // 局部离散交火微闪点（紧贴中缝的克制暖铜高光，无过曝眩光）
    float sparkWave = sin(s * 2.15 - uTime * 5.2) * cos(s * 5.2 + uTime * 7.2);
    float sparkBurst = smoothstep(0.70, 0.97, sparkWave) * isActive * (0.32 + intensity * 0.38);
    vec3 seamCol = mix(seamBase, vec3(0.96, 0.84, 0.58), sparkBurst * 0.52);

    // 2. 左侧阵营轨 (v < 0) + 干净利落内向色带渐隐
    float staticCoreW = mix(0.22, 0.30, isWarStandoff);
    float atkCoreWidth = mix(staticCoreW, 0.41, isActive) + isAdvancing * 0.08 - isPushedBack * 0.06;
    float inAtk = 1.0 - smoothstep(-0.02, 0.02, v);
    float atkCore = (1.0 - smoothstep(atkCoreWidth - 0.042, atkCoreWidth + 0.032, absV)) * inAtk;
    float atkWashT = clamp((absV - atkCoreWidth) / max(0.05, 1.0 - atkCoreWidth), 0.0, 1.0);
    float staticWashStrength = mix(0.12, 0.22, isWarStandoff);
    float atkWash = pow(1.0 - atkWashT, 2.8) * inAtk * mix(staticWashStrength, 0.32, isActive);

    // 攻势推进刻度（沿推进方轨面向前顶进）
    float atkPhase = fract(s * 0.52 - uTime * mix(0.30, 1.15, isAdvancing) + absV * 0.52);
    float atkTick = smoothstep(0.68, 0.84, atkPhase) * (1.0 - smoothstep(0.84, 0.96, atkPhase));
    vec3 atkPure = clamp(vAtkColor * 0.96, 0.0, 1.0);
    vec3 atkBright = clamp(mix(atkPure, vec3(0.97, 0.92, 0.82), 0.28), 0.0, 1.0);
    vec3 atkCol = mix(atkPure, atkBright, atkTick * isActive * (0.20 + isAdvancing * 0.34 + isStalemate * 0.14));

    // 3. 右侧阵营轨 (v > 0) + 对称推进/防御表现（中立前沿不向空白荒野渲染色带）
    float defCoreWidth = mix(staticCoreW, 0.41, isActive) + isPushedBack * 0.08 - isAdvancing * 0.06;
    float inDef = smoothstep(-0.02, 0.02, v);
    float defCore = (1.0 - smoothstep(defCoreWidth - 0.042, defCoreWidth + 0.032, absV)) * inDef;
    float defWashT = clamp((absV - defCoreWidth) / max(0.05, 1.0 - defCoreWidth), 0.0, 1.0);
    float defWash = pow(1.0 - defWashT, 2.8) * inDef * mix(staticWashStrength, 0.32, isActive);

    float defPhase = fract(s * 0.52 + uTime * mix(0.30, 1.15, isPushedBack) + absV * 0.52);
    float defTick = smoothstep(0.68, 0.84, defPhase) * (1.0 - smoothstep(0.84, 0.96, defPhase));
    vec3 defPure = clamp(vDefColor * 0.96, 0.0, 1.0);
    vec3 defBright = clamp(mix(defPure, vec3(0.97, 0.92, 0.82), 0.28), 0.0, 1.0);
    // 防线濒临垮台（韧性 <= 42%）时，受压方副轨以琥珀警报虚线提示
    float critDash = step(0.45, fract(s * 0.72 - uTime * 1.8));
    vec3 defCol = mix(defPure, vec3(0.98, 0.74, 0.18), isCritical * (1.0 - isPushedBack) * critDash * 0.65);
    defCol = mix(defCol, defBright, defTick * isActive * (0.24 + isPushedBack * 0.42 + isStalemate * 0.18));

    // 僵持拉锯状态：中缝两侧出现交替紧绷脉冲，清晰传达“死死咬住”的对抗张力（中立侧保持空白不吐色带）
    float tugPulse = 0.5 + 0.5 * sin(uTime * 7.5 + s * 1.6);
    float defSideWeight = (1.0 - isNeutralEdge) * (1.0 - isNeutralRight);
    float atkAlpha = clamp(atkCore * (0.94 + isStalemate * tugPulse * 0.06) + atkWash, 0.0, 0.98);
    float defAlpha = clamp((defCore * (0.92 + isStalemate * (1.0 - tugPulse) * 0.08) + defWash) * defSideWeight, 0.0, 0.96);

    vec3 col = mix(defCol, atkCol, inAtk);
    float alpha = max(atkAlpha, defAlpha);

    // 叠加刀切中缝
    col = mix(col, seamCol, seamMask);
    alpha = max(alpha, seamMask * mix(0.80, 0.98, isActive));

    // 分层边界不透明度：活跃交火 > 战时对峙 > 和平国界 > 中立前沿
    float modeOpacity = isActive > 0.5 ? 1.0 : (isWarStandoff > 0.5 ? 0.86 : (isPeaceNational > 0.5 ? 0.78 : 0.74));
    alpha *= modeOpacity * endAlpha * clamp(vFadeAlpha, 0.0, 1.0);
    if (alpha < 0.012) discard;

    gl_FragColor = vec4(col, alpha);
}
`;

function smoothstep01(x) {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
}

export class WebglFrontlineLayer {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'sandtable-frontline-ribbons';

        this.posArr = new Float32Array(MAX_RIBBON_VERTS * 3);
        this.uvArr = new Float32Array(MAX_RIBBON_VERTS * 2);
        this.endFadeArr = new Float32Array(MAX_RIBBON_VERTS);
        this.fadeAlphaArr = new Float32Array(MAX_RIBBON_VERTS);
        this.atkColArr = new Float32Array(MAX_RIBBON_VERTS * 3);
        this.defColArr = new Float32Array(MAX_RIBBON_VERTS * 3);
        this.metaArr = new Float32Array(MAX_RIBBON_VERTS * 4);
        this.idxArr = new Uint32Array(MAX_RIBBON_INDICES);

        this.geometry = new THREE.BufferGeometry();
        this.geometry.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
        this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvArr, 2));
        this.geometry.setAttribute('aEndFade', new THREE.BufferAttribute(this.endFadeArr, 1));
        this.geometry.setAttribute('aFadeAlpha', new THREE.BufferAttribute(this.fadeAlphaArr, 1));
        this.geometry.setAttribute('aAttackerColor', new THREE.BufferAttribute(this.atkColArr, 3));
        this.geometry.setAttribute('aDefenderColor', new THREE.BufferAttribute(this.defColArr, 3));
        this.geometry.setAttribute('aMeta', new THREE.BufferAttribute(this.metaArr, 4));
        this.geometry.setIndex(new THREE.BufferAttribute(this.idxArr, 1));
        this.geometry.setDrawRange(0, 0);

        this.material = new THREE.ShaderMaterial({
            vertexShader: FRONTLINE_VERT,
            fragmentShader: FRONTLINE_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uIsDarkTheme: { value: 0 },
            },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        });

        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 4;
        this.group.add(this.mesh);
        this.lastRibbonCount = 0;
        this.curveFadeMap = new Map();
        this.lastSyncSec = 0;

        // 几何与 GPU 属性上传缓存 + 静态边界曲线世界坐标缓存
        this._lastGeomSignature = '';
        this._hasPendingFade = false;
        this._seenKeysScratch = new Set();
        this._curveGeomCache = new WeakMap();
    }

    _getOrBuildCurveWorldGeom(curve, fieldEngine, regionElevById) {
        const pts = curve.points;
        const n = pts.length;
        const fieldGridRef = fieldEngine?.regionGrid || null;
        const cached = this._curveGeomCache.get(pts);
        const isStaticBorder = !curve.isActiveCombat && Number(curve.borderModeVal ?? 0.5) < 0.8;
        if (
            cached
            && cached.n === n
            && cached.fieldGridRef === fieldGridRef
            && cached.regionElevRef === regionElevById
            && cached.sampleBorderElevRef === (fieldEngine?.sampleBorderElevFn || null)
            && cached.closed === Boolean(curve.closed)
            && cached.isActiveCombat === Boolean(curve.isActiveCombat)
            && cached.isStaticBorder === isStaticBorder
            && cached.fallbackElev === curve.elev
        ) {
            return cached;
        }

        const wxList = new Float32Array(n);
        const wyList = new Float32Array(n);
        const wzList = new Float32Array(n);
        const arcList = new Float32Array(n);
        const nxUnitList = new Float32Array(n);
        const nzUnitList = new Float32Array(n);
        const maxSafeHalfWList = new Float32Array(n);
        maxSafeHalfWList.fill(99.0);

        for (let i = 0; i < n; i += 1) {
            const px = pts[i][0];
            const py = pts[i][1];
            const elev = this._sampleElevationAtPlane(px, py, curve.elev, fieldEngine, regionElevById, isStaticBorder);
            const [wx, , wz] = planeToWorld(px, py, elev);
            wxList[i] = wx;
            wyList[i] = elev + (curve.isActiveCombat ? 0.068 : 0.034);
            wzList[i] = wz;
            if (i > 0) {
                arcList[i] = arcList[i - 1] + Math.hypot(wx - wxList[i - 1], wz - wzList[i - 1]);
            }
        }

        const totalLen = arcList[n - 1];
        if (totalLen >= 0.25) {
            for (let i = 0; i < n; i += 1) {
                const prevIdx = i > 0 ? i - 1 : (curve.closed ? n - 2 : 0);
                const nextIdx = i < n - 1 ? i + 1 : (curve.closed ? 1 : n - 1);

                let tx0 = wxList[i] - wxList[prevIdx];
                let tz0 = wzList[i] - wzList[prevIdx];
                const l0 = Math.hypot(tx0, tz0);
                if (l0 > 1e-5) { tx0 /= l0; tz0 /= l0; }

                let tx1 = wxList[nextIdx] - wxList[i];
                let tz1 = wzList[nextIdx] - wzList[i];
                const l1 = Math.hypot(tx1, tz1);
                if (l1 > 1e-5) { tx1 /= l1; tz1 /= l1; }

                const nx0 = l0 > 1e-5 ? tz0 : tz1;
                const nz0 = l0 > 1e-5 ? -tx0 : -tx1;
                const nx1 = l1 > 1e-5 ? tz1 : tz0;
                const nz1 = l1 > 1e-5 ? -tx1 : -tx0;

                let mx = nx0 + nx1;
                let mz = nz0 + nz1;
                const mLen = Math.hypot(mx, mz);
                let miterScale = 1.0;
                let maxSafeHalfW = 99.0;
                if (mLen > 1e-5) {
                    mx /= mLen;
                    mz /= mLen;
                    const dotN = mx * nx1 + mz * nz1;
                    miterScale = dotN > 0.55 ? Math.min(1.14, 1.0 / dotN) : 1.14;
                    if (dotN < 0.82 && l0 > 1e-5 && l1 > 1e-5 && (curve.closed || (i > 0 && i < n - 1))) {
                        maxSafeHalfW = Math.max(0.06, Math.min(l0, l1) * 0.48);
                    }
                } else {
                    mx = nx1;
                    mz = nz1;
                }
                nxUnitList[i] = mx * miterScale;
                nzUnitList[i] = mz * miterScale;
                maxSafeHalfWList[i] = maxSafeHalfW;
            }
        }

        const built = {
            n,
            fieldGridRef,
            regionElevRef: regionElevById,
            sampleBorderElevRef: fieldEngine?.sampleBorderElevFn || null,
            closed: Boolean(curve.closed),
            isActiveCombat: Boolean(curve.isActiveCombat),
            isStaticBorder,
            fallbackElev: curve.elev,
            wxList,
            wyList,
            wzList,
            arcList,
            nxUnitList,
            nzUnitList,
            maxSafeHalfWList,
            totalLen,
        };
        this._curveGeomCache.set(pts, built);
        return built;
    }

    _sampleElevationAtPlane(px, py, fallbackElev, fieldEngine, regionElevById) {
        if (!fieldEngine || !regionElevById) return fallbackElev;
        // 优先直接查询连续高度场精确高程（并取丝带左右微偏移包络最大值），确保国界/战线在起伏山坡与丘陵上严丝合缝贴地，绝不悬浮或穿山！
        if (typeof fieldEngine.sampleBorderElevFn === 'function') {
            const c = fieldEngine.sampleBorderElevFn(px, py);
            if (Number.isFinite(c)) {
                const epsX = 0.0018;
                const epsY = 0.0028;
                const e1 = fieldEngine.sampleBorderElevFn(Math.min(0.999, px + epsX), py);
                const e2 = fieldEngine.sampleBorderElevFn(Math.max(0.001, px - epsX), py);
                const e3 = fieldEngine.sampleBorderElevFn(px, Math.min(0.999, py + epsY));
                const e4 = fieldEngine.sampleBorderElevFn(px, Math.max(0.001, py - epsY));
                return Math.max(
                    c,
                    Number.isFinite(e1) ? e1 : c,
                    Number.isFinite(e2) ? e2 : c,
                    Number.isFinite(e3) ? e3 : c,
                    Number.isFinite(e4) ? e4 : c,
                );
            }
        }
        const hasRegionGrid = Boolean(
            fieldEngine.regionGrid
            && fieldEngine.regionIds
            && fieldEngine.width > 0
            && fieldEngine.height > 0,
        );
        if (!hasRegionGrid) {
            return fallbackElev;
        }
        const gx = Math.max(0, Math.min(fieldEngine.width - 1, Math.floor(px * fieldEngine.width)));
        const gy = Math.max(0, Math.min(fieldEngine.height - 1, Math.floor(py * fieldEngine.height)));
        let maxElev = fallbackElev;
        // 采样周围 3x3 像素最大地形海拔，确保跨平原-山地交界战线平滑爬坡且绝不穿模下沉
        for (let dy = -1; dy <= 1; dy += 1) {
            const ny = gy + dy;
            if (ny < 0 || ny >= fieldEngine.height) continue;
            const row = ny * fieldEngine.width;
            for (let dx = -1; dx <= 1; dx += 1) {
                const nx = gx + dx;
                if (nx < 0 || nx >= fieldEngine.width) continue;
                const rIdx = fieldEngine.regionGrid[row + nx];
                if (rIdx >= 0) {
                    const id = fieldEngine.regionIds[rIdx];
                    const e = regionElevById[id];
                    if (Number.isFinite(e) && e > maxElev) maxElev = e;
                }
            }
        }
        return maxElev;
    }

    sync({
        fieldEngine,
        regionElevById = {},
        theme,
        elapsedSec = 0,
        detailScale = 1,
        mapMode = 'POLITICAL',
    }) {
        this.material.uniforms.uTime.value = elapsedSec;
        this.material.uniforms.uIsDarkTheme.value = theme?.key === 'dark_ops' ? 1 : 0;

        const dt = Math.max(0.004, Math.min(0.1, elapsedSec - (this.lastSyncSec || elapsedSec)));
        this.lastSyncSec = elapsedSec;
        const fadeStep = dt / 0.22;

        const fieldRevision = fieldEngine?.revision ?? 0;
        const zoomBucket = Math.round(Math.max(0.65, Math.min(8.0, detailScale || 1)) * 16);
        const geomSignature = `${fieldRevision}|${mapMode}|${zoomBucket}`;

        if (!this._hasPendingFade && geomSignature === this._lastGeomSignature) {
            return this.lastRibbonCount;
        }

        const rawCurves = fieldEngine
            ? (fieldEngine.getAllFrontlineCurves() || [])
            : [];
        const nonPoliticalAlphaScale = mapMode === 'POLITICAL' ? 1.0 : 0.56;

        const seenKeys = this._seenKeysScratch;
        seenKeys.clear();
        let anyFadeMoved = false;
        let stillFading = false;

        for (let idx = 0; idx < rawCurves.length; idx += 1) {
            const curve = rawCurves[idx];
            const key = curve.curveKey
                ? curve.curveKey
                : (curve.territoryId
                    ? `act:${curve.territoryId}:${curve.curveIndex ?? idx}`
                    : `sta:${curve.pairKey || idx}:${curve.points?.length || 0}`);
            seenKeys.add(key);
            const existing = this.curveFadeMap.get(key);
            if (existing) {
                if (existing.alpha < 1 || existing.dying) {
                    const nextAlpha = Math.min(1, existing.alpha + fadeStep);
                    if (nextAlpha !== existing.alpha) anyFadeMoved = true;
                    existing.alpha = nextAlpha;
                    existing.dying = false;
                    if (existing.alpha < 1) stillFading = true;
                }
                existing.curve = curve;
            } else {
                const startAlpha = curve.isActiveCombat ? 0.08 : 0.28;
                this.curveFadeMap.set(key, {
                    alpha: startAlpha,
                    curve,
                    dying: false,
                });
                anyFadeMoved = true;
                stillFading = true;
            }
        }

        // 战线消失时保留 0.48s 柔和淡出残影，告别 1 帧生硬闪灭
        for (const [key, entry] of this.curveFadeMap.entries()) {
            if (!seenKeys.has(key)) {
                entry.dying = true;
                entry.alpha = Math.max(0, entry.alpha - fadeStep);
                anyFadeMoved = true;
                if (entry.alpha <= 0.01) {
                    this.curveFadeMap.delete(key);
                } else {
                    stillFading = true;
                }
            }
        }

        this._hasPendingFade = stillFading;
        if (!anyFadeMoved && geomSignature === this._lastGeomSignature) {
            return this.lastRibbonCount;
        }
        this._lastGeomSignature = geomSignature;

        if (this.curveFadeMap.size === 0) {
            this.geometry.setDrawRange(0, 0);
            this.lastRibbonCount = 0;
            return 0;
        }

        // 随缩放比例自适应恒定视觉线宽（100% 宏观清晰，300% 特写依然保持锐利饱实双轨，不缩成 1px 细丝）
        const zoomFactor = 1 / Math.pow(Math.max(0.65, Math.min(8.0, detailScale || 1)), 0.56);
        let vCursor = 0;
        let iCursor = 0;
        let renderedCurves = 0;

        for (const entry of this.curveFadeMap.values()) {
            const { curve, alpha: rawFadeAlpha } = entry;
            const fadeAlpha = smoothstep01(rawFadeAlpha) * (curve.isActiveCombat ? 1.0 : nonPoliticalAlphaScale);
            const pts = curve.points;
            if (!pts || pts.length < 2) continue;

            const n = pts.length;
            if (vCursor + n * 2 >= MAX_RIBBON_VERTS || iCursor + (n - 1) * 6 >= MAX_RIBBON_INDICES) {
                break;
            }

            const modeVal = Number.isFinite(curve.borderModeVal)
                ? curve.borderModeVal
                : (curve.isActiveCombat ? 1.0 : (curve.territoryId ? 0.5 : 0.45));
            const rawHalfBase = modeVal >= 0.80
                ? 0.78
                : (modeVal >= 0.40 ? 0.52 : (modeVal >= 0.25 ? 0.40 : 0.36));
            const baseHalfW = rawHalfBase * zoomFactor;
            const atkR = (curve.attackerRgb?.[0] ?? 220) / 255;
            const atkG = (curve.attackerRgb?.[1] ?? 38) / 255;
            const atkB = (curve.attackerRgb?.[2] ?? 38) / 255;
            const defR = (curve.defenderRgb?.[0] ?? 47) / 255;
            const defG = (curve.defenderRgb?.[1] ?? 93) / 255;
            const defB = (curve.defenderRgb?.[2] ?? 138) / 255;
            const mom = Number.isFinite(curve.momentum) ? curve.momentum : 0;
            const intensity = Number.isFinite(curve.intensity) ? curve.intensity : 0.35;
            const cohesion = Number.isFinite(curve.cohesion) ? curve.cohesion : 1;
            const isAct = modeVal;
            const vMetaArr = curve.vertexMeta || null;

            // 对静态曲线命中缓存（0 elevation/hypot 开销）；动态曲线亦一次采样复用法线单位矢量
            const geomData = this._getOrBuildCurveWorldGeom(curve, fieldEngine, regionElevById);
            const { wxList, wyList, wzList, arcList, nxUnitList, nzUnitList, maxSafeHalfWList, totalLen } = geomData;
            if (totalLen < 0.25) continue;
            const lenScale = 0.48 + 0.52 * Math.min(1, totalLen / 3.6);

            const baseV = vCursor;
            for (let i = 0; i < n; i += 1) {
                const vmOffset = i * 4;
                const vMom = vMetaArr ? vMetaArr[vmOffset] : mom;
                const vInt = vMetaArr ? vMetaArr[vmOffset + 1] : intensity;
                const vCoh = vMetaArr ? vMetaArr[vmOffset + 2] : cohesion;
                const vAct = vMetaArr ? vMetaArr[vmOffset + 3] : isAct;
                const activeWidthFrac = Math.max(0, Math.min(1, (vAct - 0.15) / 0.85));
                const rawHalfW = vMetaArr
                    ? (0.36 + activeWidthFrac * 0.42) * zoomFactor * lenScale
                    : baseHalfW * (curve.isActiveCombat ? lenScale : 1.0);
                const safeCap = maxSafeHalfWList ? maxSafeHalfWList[i] : 99.0;
                const halfW = Math.min(rawHalfW, safeCap);

                const offX = nxUnitList[i] * halfW;
                const offZ = nzUnitList[i] * halfW;
                const s = arcList[i];
                const endFade = curve.closed ? 99.0 : Math.min(s, totalLen - s);

                // 顶点 A (v = -1: 左侧阵营) 与 顶点 B (v = +1: 右侧阵营)：
                // 分别采样偏移点地形高度并取 max，杜绝平原-山地高差交界处丝带半侧埋入山体或悬空
                const v0 = vCursor;
                const v1 = vCursor + 1;
                vCursor += 2;
                const yExtra = curve.isActiveCombat ? 0.068 : 0.036;
                const lx = wxList[i] - offX;
                const lz = wzList[i] - offZ;
                const rx = wxList[i] + offX;
                const rz = wzList[i] + offZ;
                const [lpx, lpy] = worldToPlane(lx, lz);
                const [rpx, rpy] = worldToPlane(rx, rz);
                const yLeftSample = this._sampleElevationAtPlane(lpx, lpy, wyList[i] - yExtra, fieldEngine, regionElevById, true);
                const yRightSample = this._sampleElevationAtPlane(rpx, rpy, wyList[i] - yExtra, fieldEngine, regionElevById, true);
                const ly = Math.max(wyList[i], (Number.isFinite(yLeftSample) ? yLeftSample : wyList[i] - yExtra) + yExtra);
                const ry = Math.max(wyList[i], (Number.isFinite(yRightSample) ? yRightSample : wyList[i] - yExtra) + yExtra);

                const p0 = v0 * 3;
                this.posArr[p0] = lx;
                this.posArr[p0 + 1] = ly;
                this.posArr[p0 + 2] = lz;

                const p1 = v1 * 3;
                this.posArr[p1] = rx;
                this.posArr[p1 + 1] = ry;
                this.posArr[p1 + 2] = rz;

                const u0 = v0 * 2;
                this.uvArr[u0] = s;
                this.uvArr[u0 + 1] = -1;
                const u1 = v1 * 2;
                this.uvArr[u1] = s;
                this.uvArr[u1 + 1] = 1;

                this.endFadeArr[v0] = endFade;
                this.endFadeArr[v1] = endFade;
                this.fadeAlphaArr[v0] = fadeAlpha;
                this.fadeAlphaArr[v1] = fadeAlpha;

                this.atkColArr[p0] = atkR;
                this.atkColArr[p0 + 1] = atkG;
                this.atkColArr[p0 + 2] = atkB;
                this.atkColArr[p1] = atkR;
                this.atkColArr[p1 + 1] = atkG;
                this.atkColArr[p1 + 2] = atkB;

                this.defColArr[p0] = defR;
                this.defColArr[p0 + 1] = defG;
                this.defColArr[p0 + 2] = defB;
                this.defColArr[p1] = defR;
                this.defColArr[p1 + 1] = defG;
                this.defColArr[p1 + 2] = defB;

                const m0 = v0 * 4;
                this.metaArr[m0] = vMom;
                this.metaArr[m0 + 1] = vInt;
                this.metaArr[m0 + 2] = vCoh;
                this.metaArr[m0 + 3] = vAct;

                const m1 = v1 * 4;
                this.metaArr[m1] = vMom;
                this.metaArr[m1 + 1] = vInt;
                this.metaArr[m1 + 2] = vCoh;
                this.metaArr[m1 + 3] = vAct;

                if (i < n - 1) {
                    const a = baseV + i * 2;
                    const b = a + 1;
                    const cIdx = a + 2;
                    const dIdx = a + 3;
                    this.idxArr[iCursor] = a;
                    this.idxArr[iCursor + 1] = b;
                    this.idxArr[iCursor + 2] = cIdx;
                    this.idxArr[iCursor + 3] = b;
                    this.idxArr[iCursor + 4] = dIdx;
                    this.idxArr[iCursor + 5] = cIdx;
                    iCursor += 6;
                }
            }
            renderedCurves += 1;
        }

        this.geometry.attributes.position.needsUpdate = true;
        this.geometry.attributes.uv.needsUpdate = true;
        this.geometry.attributes.aEndFade.needsUpdate = true;
        this.geometry.attributes.aFadeAlpha.needsUpdate = true;
        this.geometry.attributes.aAttackerColor.needsUpdate = true;
        this.geometry.attributes.aDefenderColor.needsUpdate = true;
        this.geometry.attributes.aMeta.needsUpdate = true;
        this.geometry.index.needsUpdate = true;
        this.geometry.setDrawRange(0, iCursor);
        this.lastRibbonCount = renderedCurves;
        return renderedCurves;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
    }
}
