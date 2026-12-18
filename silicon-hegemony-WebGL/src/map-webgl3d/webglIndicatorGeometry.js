import * as THREE from 'three';
import { computeQuadraticControlPoint, sampleQuadraticBezier } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { planeToWorld } from './webglSandtableLayout.js';

const ARROW_VERT = /* glsl */ `
attribute float aWall;
varying vec2 vUv;
varying float vWall;
void main() {
    vUv = uv;
    vWall = aWall;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ARROW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHighlightColor;
uniform vec3 uBorderColor;
uniform float uTime;
uniform float uDeployT;
uniform float uAlpha;
uniform float uMode; // 0=assault, 1=move, 2=supply, 3=recon, 4=strike, 5=cyber, 6=diplomacy, 7=air, 8=naval, 9=amphibious
uniform float uRouteLength;
uniform float uHeadStart;
varying vec2 vUv;
varying float vWall;

void main() {
    float latDist = abs(vUv.y - 0.5) * 2.0; // 0 = 中轴, 1 = 边缘
    float borderMask = smoothstep(0.82, 0.94, latDist);
    float tipEdge = smoothstep(0.955, 0.992, vUv.x);
    float tailEdge = 1.0 - smoothstep(0.0, 0.032, vUv.x);
    float outline = max(borderMask, max(tipEdge, tailEdge));
    float spineGlow = (1.0 - smoothstep(0.0, 0.36, latDist)) * 0.22;
    float headBoost = smoothstep(max(0.45, uHeadStart - 0.08), 0.96, vUv.x) * 0.30;

    vec3 patternCol = uColor;
    float patternAlpha = uAlpha;

    if (uMode < 0.5) {
        // 0: ASSAULT HOI4 贴地半透明作战计划突击箭头 — 锐利双护轨 + 内部低遮挡推进箭簇波，绝不糊死底层地形与战线
        float isRail = smoothstep(0.68, 0.84, latDist);
        float chev = fract((vUv.x * 4.8 - uTime * 1.9) - latDist * 0.52);
        float sharpChev = smoothstep(0.54, 0.74, chev) * (1.0 - smoothstep(0.84, 0.96, chev));
        float headMask = smoothstep(0.70, 0.90, vUv.x);
        patternCol = mix(uColor, uHighlightColor, clamp(sharpChev * 0.78 + spineGlow + headBoost, 0.0, 1.0));
        patternAlpha *= mix(0.42, 0.94, max(isRail, max(sharpChev * 0.88, headMask * 0.85)));
    } else if (uMode < 1.5) {
        // 1: MOVE 贴地战术寻路路线箭头 — 按真实世界路径长度等距排布的行军箭簇 + 细锐贴地路线边轨 + 清晰扁平箭尖
        float worldDist = vUv.x * max(4.0, uRouteLength);
        float isHead = smoothstep(uHeadStart - 0.025, uHeadStart + 0.015, vUv.x);
        float chevronPhase = fract(worldDist * 0.78 - uTime * 1.75 - latDist * 0.42);
        float chevronBand = smoothstep(0.42, 0.62, chevronPhase) * (1.0 - smoothstep(0.78, 0.94, chevronPhase));
        float centerTrack = 1.0 - smoothstep(0.46, 0.72, latDist);
        float sideRail = smoothstep(0.74, 0.88, latDist) * (1.0 - smoothstep(0.92, 1.0, latDist));
        float shaftMask = max(sideRail * 0.68, chevronBand * centerTrack * 0.96);
        float headMask = isHead * (1.0 - smoothstep(0.88, 1.0, latDist));
        float combinedMask = max(shaftMask * (1.0 - isHead * 0.65), headMask);
        patternCol = mix(uColor, uHighlightColor, clamp(chevronBand * 0.68 * (1.0 - isHead) + isHead * 0.28 + spineGlow * 0.5, 0.0, 1.0));
        patternAlpha *= mix(0.14, 0.96, combinedMask);
    } else if (uMode < 2.5) {
        // 2: SUPPLY 后勤输送管线 — 按路径长度等距翡翠流向脉冲光珠
        float worldDist = vUv.x * max(4.0, uRouteLength);
        float bead = pow(max(0.0, sin((worldDist * 0.65 - uTime * 2.6) * 6.28318)), 3.0);
        float pipeCore = 1.0 - smoothstep(0.0, 0.55, latDist);
        patternCol = mix(uColor, uHighlightColor, clamp(bead * pipeCore * 0.88 + headBoost * 0.6, 0.0, 1.0));
    } else if (uMode < 3.5) {
        // 3: RECON 战略侦察航迹 — 轻盈高拱穿孔虚线点迹
        float blip = smoothstep(0.42, 0.64, sin((vUv.x * 9.5 - uTime * 2.4) * 6.28318));
        float headSolid = smoothstep(0.76, 0.90, vUv.x);
        patternCol = mix(uColor, uHighlightColor, blip * 0.72 + headBoost);
        patternAlpha *= mix(0.12, 0.94, max(blip, max(headSolid, outline * 0.45)));
    } else if (uMode < 4.5) {
        // 4: STRATEGIC_STRIKE 战略打击高抛弹道 — 前沿聚能弹道光弧 + 尾迹衰减
        float tracer = fract(uTime * 0.55);
        float tailDist = vUv.x - tracer;
        float trailGlow = exp(-abs(tailDist) * 14.0) * step(tailDist, 0.04);
        patternCol = mix(uColor, uHighlightColor, clamp(trailGlow * 1.15 + headBoost, 0.0, 1.0));
        patternAlpha *= clamp(0.42 + trailGlow * 0.58, 0.0, 1.0);
    } else if (uMode < 5.5) {
        // 5: CYBER / ESPIONAGE 电子网络渗透 — 紫青高频数字比特脉冲束
        float bits = step(0.42, fract(vUv.x * 13.0 - uTime * 5.6)) * (1.0 - smoothstep(0.36, 0.66, latDist));
        float rail = smoothstep(0.70, 0.88, latDist);
        patternCol = mix(uColor, uHighlightColor, bits * 0.92 + rail * 0.35);
        patternAlpha *= mix(0.28, 1.0, max(bits, rail));
    } else if (uMode < 6.5) {
        // 6: DIPLOMACY 外交协定弧线 — 金青双向交织协定流珠
        float waveA = pow(0.5 + 0.5 * sin((vUv.x * 5.0 - uTime * 1.8) * 6.28318), 4.0);
        float waveB = pow(0.5 + 0.5 * sin((vUv.x * 5.0 + uTime * 1.8) * 6.28318), 4.0);
        patternCol = mix(uColor, uHighlightColor, clamp((waveA + waveB) * 0.65, 0.0, 1.0));
        patternAlpha *= mix(0.42, 0.94, max(waveA, max(waveB, outline)));
    } else if (uMode < 7.5) {
        // 7: AIR_SORTIE 空军高空走廊 — 高速苍蓝/金橙战机喷流束 + 双翼波纹
        float jet = pow(max(0.0, fract(vUv.x * 3.4 - uTime * 2.9)), 2.2) * (1.0 - smoothstep(0.18, 0.72, latDist));
        float vapor = smoothstep(0.58, 0.82, latDist);
        patternCol = mix(uColor, uHighlightColor, clamp(jet * 0.95 + headBoost, 0.0, 1.0));
        patternAlpha *= mix(0.24, 0.96, max(jet, max(vapor * 0.75, outline * 0.65)));
    } else if (uMode < 8.5) {
        // 8: NAVAL_OP 制海巡弋航道 — 蔚蓝浪峰虚线航迹
        float wake = smoothstep(0.36, 0.62, sin((vUv.x * 8.0 - uTime * 2.0) * 6.28318));
        float keel = 1.0 - smoothstep(0.0, 0.48, latDist);
        patternCol = mix(uColor, uHighlightColor, clamp(wake * keel * 0.82 + headBoost * 0.5, 0.0, 1.0));
        patternAlpha *= mix(0.22, 0.94, max(wake * keel, outline * 0.7));
    } else {
        // 9: AMPHIBIOUS_ASSAULT 跨海两栖突击波 — 锐利双护轨海浪抢滩突击箭簇
        float isRail = smoothstep(0.66, 0.84, latDist);
        float chev = fract((vUv.x * 5.2 - uTime * 2.1) - latDist * 0.55);
        float sharpChev = smoothstep(0.50, 0.74, chev) * (1.0 - smoothstep(0.84, 0.97, chev));
        float headMask = smoothstep(0.70, 0.92, vUv.x);
        patternCol = mix(uColor, uHighlightColor, clamp(sharpChev * 0.85 + headBoost, 0.0, 1.0));
        patternAlpha *= mix(0.36, 0.96, max(isRail, max(sharpChev, headMask)));
    }

    vec3 finalCol = mix(patternCol, uBorderColor, outline * 0.72);
    if (vWall > 0.5) {
        finalCol = mix(uColor * 0.72, uBorderColor, 0.30);
    }

    float sweep = 1.0 - smoothstep(max(0.0, uDeployT - 0.16), uDeployT + 0.04, vUv.x);
    float guideAlpha = max(sweep, outline * 0.45 + 0.30);
    float tailFade = smoothstep(0.0, 0.08, vUv.x);
    gl_FragColor = vec4(finalCol, patternAlpha * guideAlpha * mix(0.76, 1.0, tailFade));
}
`;

export function createArrowMaterial(
    colorHex,
    highlightHex,
    borderHex,
    deployT = 1,
    alpha = 0.96,
    mode = 0,
    { routeLength = 12.0, headStart = 0.78 } = {},
) {
    return new THREE.ShaderMaterial({
        vertexShader: ARROW_VERT,
        fragmentShader: ARROW_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
            uColor: { value: new THREE.Color(colorHex) },
            uHighlightColor: { value: new THREE.Color(highlightHex) },
            uBorderColor: { value: new THREE.Color(borderHex) },
            uTime: { value: 0 },
            uDeployT: { value: Math.max(0.22, Math.min(1, deployT)) },
            uAlpha: { value: alpha },
            uMode: { value: mode },
            uRouteLength: { value: Math.max(2.0, Number(routeLength) || 12.0) },
            uHeadStart: { value: Math.max(0.5, Math.min(0.95, Number(headStart) || 0.78)) },
        },
    });
}

function computeArrowCurveSpec(fromPlane, toPlane, yFrom, yTo, {
    bend = 0.14,
    arcLift = 3.2,
    trimStartWorld = 2.0,
    trimEndWorld = 2.2,
} = {}) {
    const ctrl = computeQuadraticControlPoint(fromPlane[0], fromPlane[1], toPlane[0], toPlane[1], bend);
    const [fx, , fz] = planeToWorld(fromPlane[0], fromPlane[1], 0);
    const [txWorld, , tzWorld] = planeToWorld(toPlane[0], toPlane[1], 0);
    const spanWorld = Math.max(2.5, Math.hypot(txWorld - fx, tzWorld - fz));
    const uStart = Math.min(0.18, trimStartWorld / Math.max(4.5, spanWorld));
    const uEnd = 1 - Math.min(0.20, trimEndWorld / Math.max(4.5, spanWorld));
    const effectiveSpan = Math.max(2.0, spanWorld * (uEnd - uStart));
    const clampedLift = Math.max(0.06, Math.min(arcLift, effectiveSpan * 0.34));
    return {
        fromPlane,
        ctrl,
        toPlane,
        yFrom,
        yTo,
        uStart,
        uEnd,
        effectiveSpan,
        clampedLift,
    };
}

export function sampleArrowCurveWorld(curve, u) {
    const uc = Math.max(0, Math.min(1, u));
    if (curve?.kind === 'polyline' && Array.isArray(curve.samples) && curve.samples.length >= 2) {
        const samples = curve.samples;
        const total = Math.max(1e-5, curve.totalLen || samples[samples.length - 1].s || 1);
        const targetS = uc * total;
        let lo = 0;
        let hi = samples.length - 1;
        while (lo + 1 < hi) {
            const mid = (lo + hi) >> 1;
            if (samples[mid].s <= targetS) lo = mid;
            else hi = mid;
        }
        const a = samples[lo];
        const b = samples[hi];
        const span = Math.max(1e-5, b.s - a.s);
        const t = Math.max(0, Math.min(1, (targetS - a.s) / span));
        const wx = a.wx + (b.wx - a.wx) * t;
        const wz = a.wz + (b.wz - a.wz) * t;
        const yArc = a.yArc + (b.yArc - a.yArc) * t;
        const yFloor = a.yFloor + (b.yFloor - a.yFloor) * t;
        return { wx, yArc, yFloor, wz };
    }
    const bezU = curve.uStart + (curve.uEnd - curve.uStart) * uc;
    const p2 = sampleQuadraticBezier(curve.fromPlane, curve.ctrl, curve.toPlane, bezU);
    const yGround = curve.yFrom + (curve.yTo - curve.yFrom) * bezU;
    const baseOffset = curve.clampedLift <= 0.45 ? 0.14 : 0.32;
    const yArc = yGround + baseOffset + Math.sin(uc * Math.PI) * curve.clampedLift;
    const [wx, , wz] = planeToWorld(p2[0], p2[1], 0);
    return { wx, yArc, yFloor: yGround + 0.05, wz };
}

function smoothCornerPolylineWorld(rawPts, iterations = 2) {
    if (!Array.isArray(rawPts) || rawPts.length <= 2) return rawPts;
    // 严格保持在原友好路径凸包内的折角圆滑（Chaikin 切角），绝不外甩侵占相邻敌占区
    let pts = rawPts;
    for (let iter = 0; iter < iterations; iter += 1) {
        const next = [pts[0]];
        for (let i = 1; i < pts.length - 1; i += 1) {
            const prev = pts[i - 1];
            const curr = pts[i];
            const after = pts[i + 1];
            const ratio = iter === 0 ? 0.24 : 0.22;
            next.push({
                wx: curr.wx + (prev.wx - curr.wx) * ratio,
                wz: curr.wz + (prev.wz - curr.wz) * ratio,
                y: curr.y + (prev.y - curr.y) * ratio,
            });
            next.push({
                wx: curr.wx + (after.wx - curr.wx) * ratio,
                wz: curr.wz + (after.wz - curr.wz) * ratio,
                y: curr.y + (after.y - curr.y) * ratio,
            });
        }
        next.push(pts[pts.length - 1]);
        pts = next;
    }
    return pts;
}

function trimPolylineEnds(pts, trimStart, trimEnd) {
    if (pts.length < 2) return pts;
    const segLens = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
        const l = Math.hypot(pts[i + 1].wx - pts[i].wx, pts[i + 1].wz - pts[i].wz);
        segLens.push(l);
        total += l;
    }
    if (total <= 1e-4) return pts;
    const maxTrim = total * 0.34;
    const startCut = Math.min(Math.max(0, trimStart), maxTrim);
    const endCut = Math.min(Math.max(0, trimEnd), maxTrim);
    const sMin = startCut;
    const sMax = Math.max(sMin + 0.5, total - endCut);

    const out = [];
    let acc = 0;
    const interp = (a, b, t) => ({
        wx: a.wx + (b.wx - a.wx) * t,
        wz: a.wz + (b.wz - a.wz) * t,
        y: a.y + (b.y - a.y) * t,
    });
    for (let i = 0; i < pts.length - 1; i += 1) {
        const segLen = segLens[i];
        const s0 = acc;
        const s1 = acc + segLen;
        acc = s1;
        if (segLen < 1e-5 || s1 < sMin || s0 > sMax) continue;
        const t0 = s0 < sMin ? (sMin - s0) / segLen : 0;
        const t1 = s1 > sMax ? (sMax - s0) / segLen : 1;
        const pStart = t0 > 0 ? interp(pts[i], pts[i + 1], t0) : pts[i];
        const pEnd = t1 < 1 ? interp(pts[i], pts[i + 1], t1) : pts[i + 1];
        if (out.length === 0) out.push(pStart);
        out.push(pEnd);
    }
    return out.length >= 2 ? out : pts;
}

/**
 * 构建贴地扁平寻路路线箭头几何体（零 3D 悬空拱起、零垂直厚墙、零浮空投影）：
 * 严格沿友方寻路地块序列平滑绕行，适用于陆地部队机动与后勤车队。
 */
export function buildGroundedPathfindingArrowGeometry(waypoints = [], opts = {}) {
    const {
        shaftHalfW = 0.17,
        headHalfW = 0.54,
        headLenWorld = 1.38,
        trimStartWorld = 1.15,
        trimEndWorld = 1.25,
        groundOffset = 0.09,
    } = opts;

    const rawWorldPts = (Array.isArray(waypoints) ? waypoints : [])
        .filter((wp) => wp && Number.isFinite(wp.planeX) && Number.isFinite(wp.planeY))
        .map((wp) => {
            const yGround = Number.isFinite(wp.elev) ? wp.elev : 0.65;
            const [wx, , wz] = planeToWorld(wp.planeX, wp.planeY, 0);
            return { wx, wz, y: yGround };
        });

    const deduped = [];
    for (let i = 0; i < rawWorldPts.length; i += 1) {
        const p = rawWorldPts[i];
        const prev = deduped[deduped.length - 1];
        if (!prev || Math.hypot(p.wx - prev.wx, p.wz - prev.wz) > 0.05) {
            deduped.push(p);
        }
    }
    if (deduped.length < 2) {
        const fallbackGeo = new THREE.BufferGeometry();
        return {
            arrowGeo: fallbackGeo,
            curve: { kind: 'polyline', samples: [], totalLen: 0 },
            routeLengthWorld: 0,
            headStartU: 0.78,
            waypointWorldPts: deduped,
        };
    }

    const trimmed = trimPolylineEnds(deduped, trimStartWorld, trimEndWorld);
    const smoothed = trimmed.length >= 3 ? smoothCornerPolylineWorld(trimmed, 2) : trimmed;

    // 计算平滑折线累积弧长并按等弧长均匀重采样，使行军虚线箭簇在长短绕行路线上保持恒定节距
    const cumS = [0];
    for (let i = 1; i < smoothed.length; i += 1) {
        cumS.push(cumS[i - 1] + Math.hypot(smoothed[i].wx - smoothed[i - 1].wx, smoothed[i].wz - smoothed[i - 1].wz));
    }
    const totalLen = Math.max(0.5, cumS[cumS.length - 1]);
    const steps = Math.max(18, Math.min(110, Math.round(totalLen * 2.6)));
    const samples = [];
    let segCursor = 0;
    for (let i = 0; i <= steps; i += 1) {
        const s = (i / steps) * totalLen;
        while (segCursor < smoothed.length - 2 && cumS[segCursor + 1] < s) {
            segCursor += 1;
        }
        const s0 = cumS[segCursor];
        const s1 = cumS[segCursor + 1];
        const localT = Math.max(0, Math.min(1, (s - s0) / Math.max(1e-5, s1 - s0)));
        const a = smoothed[segCursor];
        const b = smoothed[segCursor + 1];
        const yGround = a.y + (b.y - a.y) * localT;
        samples.push({
            u: i / steps,
            s,
            wx: a.wx + (b.wx - a.wx) * localT,
            wz: a.wz + (b.wz - a.wz) * localT,
            yArc: yGround + groundOffset,
            yFloor: yGround + 0.04,
        });
    }

    // 箭头尖端采用固定世界长度（避免 5 格绕行路线箭尖被不成比例拉长）
    const clampedHeadLen = Math.min(headLenWorld, totalLen * 0.36);
    const headStartU = Math.max(0.56, Math.min(0.94, 1 - (clampedHeadLen / totalLen)));
    const flareEndU = Math.min(0.985, headStartU + Math.min(0.028, (1 - headStartU) * 0.14));

    const positions = [];
    const uvs = [];
    const walls = [];
    const indices = [];

    for (let i = 0; i < samples.length; i += 1) {
        const prev = samples[Math.max(0, i - 1)];
        const curr = samples[i];
        const next = samples[Math.min(samples.length - 1, i + 1)];

        let tx;
        let tz;
        if (i === 0) {
            tx = next.wx - curr.wx;
            tz = next.wz - curr.wz;
        } else if (i === samples.length - 1) {
            tx = curr.wx - prev.wx;
            tz = curr.wz - prev.wz;
        } else {
            const d1x = curr.wx - prev.wx;
            const d1z = curr.wz - prev.wz;
            const l1 = Math.hypot(d1x, d1z) || 1;
            const d2x = next.wx - curr.wx;
            const d2z = next.wz - curr.wz;
            const l2 = Math.hypot(d2x, d2z) || 1;
            tx = (d1x / l1) + (d2x / l2);
            tz = (d1z / l1) + (d2z / l2);
            if (Math.hypot(tx, tz) < 1e-4) {
                tx = d2x;
                tz = d2z;
            }
        }
        const tLen = Math.hypot(tx, tz) || 1;
        tx /= tLen;
        tz /= tLen;
        const nx = -tz;
        const nz = tx;

        let halfW;
        if (curr.u <= headStartU) {
            halfW = shaftHalfW;
        } else if (curr.u <= flareEndU) {
            const f = (curr.u - headStartU) / Math.max(1e-4, flareEndU - headStartU);
            halfW = shaftHalfW + (headHalfW - shaftHalfW) * f;
        } else {
            const h = (curr.u - flareEndU) / Math.max(1e-4, 1 - flareEndU);
            halfW = Math.max(0.01, headHalfW * (1 - h));
        }

        // 纯贴地双顶点扁平丝带（aWall = 0），彻底告别悬浮立体厚块箭头
        positions.push(curr.wx + nx * halfW, curr.yArc, curr.wz + nz * halfW);
        positions.push(curr.wx - nx * halfW, curr.yArc, curr.wz - nz * halfW);
        uvs.push(curr.u, 0, curr.u, 1);
        walls.push(0, 0);

        if (i < samples.length - 1) {
            const b = i * 2;
            indices.push(b, b + 2, b + 1, b + 2, b + 3, b + 1);
        }
    }

    const arrowGeo = new THREE.BufferGeometry();
    arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    arrowGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    arrowGeo.setAttribute('aWall', new THREE.Float32BufferAttribute(walls, 1));
    arrowGeo.setIndex(indices);

    return {
        arrowGeo,
        curve: { kind: 'polyline', samples, totalLen },
        routeLengthWorld: totalLen,
        headStartU,
        waypointWorldPts: deduped,
    };
}

export function buildRouteWaypointNodes(waypointWorldPts = [], colorHex = '#38bdf8', borderColorHex = '#1e293b') {
    if (!Array.isArray(waypointWorldPts) || waypointWorldPts.length <= 2) return null;
    const group = new THREE.Group();
    const outerGeo = new THREE.CircleGeometry(0.24, 18);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(borderColorHex),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
    });
    const innerGeo = new THREE.CircleGeometry(0.15, 16);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
    });
    // 仅为中途途经省份绘制贴地拐点航标圆点（首尾除外），清晰标识绕行路径
    for (let i = 1; i < waypointWorldPts.length - 1; i += 1) {
        const wp = waypointWorldPts[i];
        const outer = new THREE.Mesh(outerGeo, outerMat);
        outer.position.set(wp.wx, wp.y + 0.095, wp.wz);
        outer.renderOrder = 17;
        const inner = new THREE.Mesh(innerGeo, innerMat);
        inner.position.set(wp.wx, wp.y + 0.10, wp.wz);
        inner.renderOrder = 18;
        group.add(outer, inner);
    }
    return group;
}

export function build3dBeveledArrowGeometry(fromPlane, toPlane, yFrom, yTo, opts = {}) {
    const {
        tailHalfW = 0.24,
        neckHalfW = 0.48,
        headHalfW = 1.48,
        headSplit = 0.65,
        shape = 'standard',
    } = opts;
    const curve = computeArrowCurveSpec(fromPlane, toPlane, yFrom, yTo, opts);
    const sizeScale = Math.max(0.56, Math.min(1.06, curve.effectiveSpan / 10.5));
    const scaledTailW = tailHalfW * sizeScale;
    const scaledNeckW = neckHalfW * sizeScale;
    const scaledHeadW = headHalfW * sizeScale;
    const thickness = (shape === 'spearhead' ? 0.065 : 0.045) * sizeScale;

    const steps = 30;
    const positions = [];
    const uvs = [];
    const walls = [];
    const indices = [];

    const shadowPositions = [];
    const shadowIndices = [];

    const pts3d = [];
    for (let i = 0; i <= steps; i += 1) {
        const u = i / steps;
        const sample = sampleArrowCurveWorld(curve, u);
        pts3d.push({ u, ...sample });
    }

    for (let i = 0; i <= steps; i += 1) {
        const prev = pts3d[Math.max(0, i - 1)];
        const next = pts3d[Math.min(steps, i + 1)];
        let tx = next.wx - prev.wx;
        let tz = next.wz - prev.wz;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        const nx = -tz;
        const nz = tx;

        const { u, wx, yArc, yFloor, wz } = pts3d[i];
        let halfW;
        if (shape === 'spearhead') {
            if (u <= headSplit) {
                const frac = u / headSplit;
                halfW = scaledTailW + (scaledNeckW - scaledTailW) * Math.pow(frac, 0.85);
            } else if (u <= headSplit + 0.05) {
                const flareFrac = (u - headSplit) / 0.05;
                halfW = scaledNeckW + (scaledHeadW - scaledNeckW) * flareFrac;
            } else {
                const headFrac = (u - (headSplit + 0.05)) / (1 - (headSplit + 0.05));
                halfW = scaledHeadW * (1 - headFrac);
            }
        } else if (u <= headSplit) {
            const frac = u / headSplit;
            halfW = scaledTailW + (scaledNeckW - scaledTailW) * frac;
        } else {
            const headFrac = (u - headSplit) / (1 - headSplit);
            halfW = scaledHeadW * (1 - headFrac);
        }
        const botHalfW = Math.max(0.02, halfW * 1.05);

        positions.push(wx + nx * halfW, yArc, wz + nz * halfW);
        positions.push(wx - nx * halfW, yArc, wz - nz * halfW);
        uvs.push(u, 0, u, 1);
        walls.push(0, 0);

        positions.push(wx + nx * botHalfW, yArc - thickness, wz + nz * botHalfW);
        positions.push(wx - nx * botHalfW, yArc - thickness, wz - nz * botHalfW);
        uvs.push(u, 0, u, 1);
        walls.push(1, 1);

        shadowPositions.push(wx + nx * halfW * 0.85, yFloor, wz + nz * halfW * 0.85);
        shadowPositions.push(wx - nx * halfW * 0.85, yFloor, wz - nz * halfW * 0.85);

        if (i < steps) {
            const b = i * 4;
            const n = (i + 1) * 4;
            indices.push(b, n, b + 1, n, n + 1, b + 1);
            indices.push(b, b + 2, n, n, b + 2, n + 2);
            indices.push(b + 1, n + 1, b + 3, n + 1, n + 3, b + 3);

            const sb = i * 2;
            shadowIndices.push(sb, sb + 2, sb + 1, sb + 2, sb + 3, sb + 1);
        }
    }

    const arrowGeo = new THREE.BufferGeometry();
    arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    arrowGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    arrowGeo.setAttribute('aWall', new THREE.Float32BufferAttribute(walls, 1));
    arrowGeo.setIndex(indices);

    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPositions, 3));
    shadowGeo.setIndex(shadowIndices);

    return { arrowGeo, shadowGeo, curve };
}

export function buildTargetReticle(wx, wy, wz, colorHex, crosshairs = true) {
    const group = new THREE.Group();
    group.position.set(wx, wy + 0.09, wz);

    // 贴地克制制图目标环：移除浮空旋转方块与上下跳动的廉价四棱锥，保持干净严谨的参谋军图质感
    const ringGeo = new THREE.RingGeometry(0.40, 0.47, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.46,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    const innerRing = new THREE.Mesh(ringGeo, ringMat);
    innerRing.renderOrder = 18;
    group.add(innerRing);

    if (crosshairs) {
        const dotGeo = new THREE.CircleGeometry(0.11, 20);
        dotGeo.rotateX(-Math.PI / 2);
        const dotMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.54,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const dotMesh = new THREE.Mesh(dotGeo, dotMat);
        dotMesh.renderOrder = 18;
        group.add(dotMesh);
    }

    group.userData.pulseTarget = true;
    return group;
}
