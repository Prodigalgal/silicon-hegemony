import * as THREE from 'three';
import { frontSocket } from '../models/detailedGeometryParts.js';

export const SITE_AO_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const SITE_AO_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float a = exp(-r2 * 2.8) * (1.0 - r2) * 0.42;
    if (a <= 0.005) discard;
    gl_FragColor = vec4(0.04, 0.05, 0.08, a);
}
`;

// 迎风翻卷 3D 建筑势力布旗顶点着色器（固定旗杆侧 x=0，旗尾随风正弦波浪抖动！）
export const CLOTH_FLAG_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vWaveShade;

void main() {
    vUv = uv;
    #ifdef USE_INSTANCING_COLOR
        vColor = instanceColor;
    #else
        vColor = vec3(0.95, 0.25, 0.25);
    #endif
    vec3 p = position;
    float seed = instanceMatrix[3][0] * 0.73 + instanceMatrix[3][2] * 0.41;
    float distFromPole = max(0.0, uv.x);
    float w1 = sin(uTime * 5.8 - uv.x * 9.5 + seed) * 0.14 * distFromPole;
    float w2 = cos(uTime * 9.2 - uv.x * 16.0 + uv.y * 4.0 + seed * 1.7) * 0.045 * distFromPole;
    p.z += w1 + w2;
    p.y += sin(uTime * 4.1 - uv.x * 6.0 + seed) * 0.03 * distFromPole;
    vWaveShade = 0.84 + 0.22 * cos(uTime * 5.8 - uv.x * 9.5 + seed);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

export const CLOTH_FLAG_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vColor;
varying float vWaveShade;

void main() {
    // 燕尾旗微微收边 + 织物高光边饰
    float swallow = step(0.18, abs(vUv.y - 0.5) + (1.0 - vUv.x) * 0.55);
    if (swallow < 0.5 && vUv.x > 0.76) discard;
    float goldTrim = smoothstep(0.06, 0.01, min(vUv.y, 1.0 - vUv.y));
    vec3 col = mix(vColor * vWaveShade, vec3(0.98, 0.86, 0.42), goldTrim * 0.58);
    gl_FragColor = vec4(col, 0.96);
}
`;

// 3D 多瓣扭曲跃动篝火火舌着色器（零球体/圆点！真实火焰随热流螺旋拉尖摇曳）
export const CAMPFIRE_FLAME_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vFlicker;

void main() {
    vUv = uv;
    vec3 p = position;
    float seed = instanceMatrix[3][0] * 1.13 + instanceMatrix[3][2] * 0.87;
    float h = clamp(uv.y, 0.0, 1.0);
    float swayX = sin(uTime * 11.5 - h * 6.5 + seed) * 0.16 * h;
    float swayZ = cos(uTime * 9.8 - h * 5.8 + seed * 1.4) * 0.14 * h;
    float pulse = 0.88 + 0.24 * sin(uTime * 15.0 + seed * 2.1);
    p.x = p.x * (1.0 - h * 0.72) + swayX;
    p.z = p.z * (1.0 - h * 0.72) + swayZ;
    p.y *= pulse;
    vFlicker = pulse;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

export const CAMPFIRE_FLAME_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vFlicker;

void main() {
    float h = clamp(vUv.y, 0.0, 1.0);
    float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float tongue = smoothstep(0.0, 0.35, edge * (1.15 - h * 0.82));
    float baseCut = smoothstep(0.0, 0.14, h) * smoothstep(1.0, 0.18, h);
    float a = tongue * baseCut * 0.94;
    if (a <= 0.02) discard;

    vec3 col = mix(vec3(1.0, 0.98, 0.82), vec3(0.99, 0.48, 0.06), smoothstep(0.08, 0.56, h));
    col = mix(col, vec3(0.86, 0.14, 0.02), smoothstep(0.56, 0.95, h));
    gl_FragColor = vec4(col * a * 1.25 * vFlicker, a);
}
`;

export function createCrossedFlameTongueGeometry() {
    // 3 片互成 60° 交叉的立体火舌面（俯视与任意侧视角均呈饱满火焰形态！）
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let k = 0; k < 3; k += 1) {
        const ang = (k / 3) * Math.PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const base = positions.length / 3;
        const w = 0.24;
        const h = 0.72;
        const segY = 4;
        for (let r = 0; r <= segY; r += 1) {
            const v = r / segY;
            const y = v * h;
            positions.push(-ca * w, y, -sa * w, ca * w, y, sa * w);
            uvs.push(0, v, 1, v);
        }
        for (let r = 0; r < segY; r += 1) {
            const a = base + r * 2;
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

export function createOctagonalHoloFrameGeometry() {
    // 八角折线全息能量棱柱框（取代平面圆环 RingGeometry，展现硅基硬核几何美学！）
    const sides = 8;
    const rOut = 0.34;
    const rIn = 0.26;
    const h = 0.06;
    const positions = [];
    const indices = [];
    for (let i = 0; i < sides; i += 1) {
        const a0 = (i / sides) * Math.PI * 2;
        const a1 = ((i + 1) / sides) * Math.PI * 2;
        const c0 = Math.cos(a0); const s0 = Math.sin(a0);
        const c1 = Math.cos(a1); const s1 = Math.sin(a1);
        const base = positions.length / 3;
        // 顶沿框边 + 外斜立面
        positions.push(
            c0 * rIn, h, s0 * rIn,
            c0 * rOut, 0, s0 * rOut,
            c1 * rOut, 0, s1 * rOut,
            c1 * rIn, h, s1 * rIn,
        );
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function buildColoredArticulatedGeo(parts) {
    const sockets = [];
    const posChunks = [];
    const normChunks = [];
    const colChunks = [];
    const col = new THREE.Color();
    let totalVerts = 0;
    for (let i = 0; i < parts.length; i += 1) {
        const p = parts[i];
        let g;
        if (p.type === 'cyl') {
            g = new THREE.CylinderGeometry(p.rt ?? 0.1, p.rb ?? 0.1, p.h ?? 0.2, p.seg ?? 8);
        } else if (p.type === 'cone') {
            g = new THREE.ConeGeometry(p.r ?? 0.08, p.h ?? 0.2, p.seg ?? 6);
        } else {
            g = new THREE.BoxGeometry(p.w ?? 0.1, p.h ?? 0.1, p.d ?? 0.1);
        }
        if (p.rx) g.rotateX(p.rx);
        if (p.ry) g.rotateY(p.ry);
        if (p.rz) g.rotateZ(p.rz);
        g.translate(p.x ?? 0, p.y ?? 0, p.z ?? 0);
        if (p.projectileSocket) sockets.push(frontSocket(g));
        const nonIdx = g.index ? g.toNonIndexed() : g;
        nonIdx.computeVertexNormals();
        const posAttr = nonIdx.getAttribute('position');
        const normAttr = nonIdx.getAttribute('normal');
        const count = posAttr.count;
        posChunks.push(new Float32Array(posAttr.array));
        normChunks.push(new Float32Array(normAttr.array));
        col.setHex(p.color ?? 0x64748b);
        const cArr = new Float32Array(count * 3);
        for (let v = 0; v < count; v += 1) {
            cArr[v * 3] = col.r;
            cArr[v * 3 + 1] = col.g;
            cArr[v * 3 + 2] = col.b;
        }
        colChunks.push(cArr);
        totalVerts += count;
        if (nonIdx !== g) nonIdx.dispose();
        g.dispose();
    }
    const mergedPos = new Float32Array(totalVerts * 3);
    const mergedNorm = new Float32Array(totalVerts * 3);
    const mergedCol = new Float32Array(totalVerts * 3);
    let offset = 0;
    for (let i = 0; i < posChunks.length; i += 1) {
        mergedPos.set(posChunks[i], offset);
        mergedNorm.set(normChunks[i], offset);
        mergedCol.set(colChunks[i], offset);
        offset += posChunks[i].length;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
    out.setAttribute('color', new THREE.BufferAttribute(mergedCol, 3));
    if (sockets.length) out.userData.projectileSockets = sockets;
    return out;
}

/**
 * 防空机枪阵地可水平旋转炮塔 + 可俯仰四联装速射炮管几何体（+Z 为炮口方向，原点即旋转/俯仰枢轴）。
 */
export function createArticulatedAaMgGeometries() {
    const turret = buildColoredArticulatedGeo([
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.20, rb: 0.24, h: 0.16, seg: 8, color: 0x475569 },
        { type: 'box', x: -0.22, y: 0.09, z: 0, w: 0.11, h: 0.13, d: 0.18, color: 0x64748b },
        { type: 'box', x: 0.22, y: 0.09, z: 0, w: 0.11, h: 0.13, d: 0.18, color: 0x64748b },
        { type: 'box', x: 0, y: 0.17, z: -0.09, w: 0.16, h: 0.09, d: 0.12, color: 0x94a3b8 },
        { type: 'box', x: -0.14, y: 0.14, z: 0.04, w: 0.04, h: 0.10, d: 0.10, color: 0x334155 },
        { type: 'box', x: 0.14, y: 0.14, z: 0.04, w: 0.04, h: 0.10, d: 0.10, color: 0x334155 },
    ]);
    // 炮管沿 +Z 伸出，绕局部 X 轴负向旋转即抬头对空！
    const barrels = buildColoredArticulatedGeo([
        { type: 'box', x: 0, y: 0, z: 0.02, w: 0.24, h: 0.09, d: 0.14, color: 0x334155 },
        { type: 'cyl', x: -0.09, y: -0.02, z: 0.26, rt: 0.022, rb: 0.028, h: 0.48, seg: 6, rx: Math.PI * 0.5, color: 0x1e293b },
        { type: 'cyl', x: 0.09, y: -0.02, z: 0.26, rt: 0.022, rb: 0.028, h: 0.48, seg: 6, rx: Math.PI * 0.5, color: 0x1e293b },
        { projectileSocket: true, type: 'cyl', x: -0.045, y: 0.035, z: 0.25, rt: 0.020, rb: 0.026, h: 0.46, seg: 6, rx: Math.PI * 0.5, color: 0x334155 },
        { projectileSocket: true, type: 'cyl', x: 0.045, y: 0.035, z: 0.25, rt: 0.020, rb: 0.026, h: 0.46, seg: 6, rx: Math.PI * 0.5, color: 0x334155 },
        { projectileSocket: true, type: 'cyl', x: -0.09, y: -0.02, z: 0.50, rt: 0.032, rb: 0.024, h: 0.04, seg: 6, rx: Math.PI * 0.5, color: 0x94a3b8 },
        { projectileSocket: true, type: 'cyl', x: 0.09, y: -0.02, z: 0.50, rt: 0.032, rb: 0.024, h: 0.04, seg: 6, rx: Math.PI * 0.5, color: 0x94a3b8 },
    ]);
    return { turret, barrels };
}

/**
 * 防空导弹阵地可旋转液压转台 + 可俯仰四联装防空导弹箱几何体（+Z 为发射方向）。
 */
export function createArticulatedSamGeometries() {
    const turret = buildColoredArticulatedGeo([
        { type: 'cyl', x: 0, y: 0.05, z: 0, rt: 0.19, rb: 0.22, h: 0.10, seg: 8, color: 0x334155 },
        { type: 'box', x: -0.14, y: 0.13, z: -0.02, w: 0.045, h: 0.14, d: 0.14, color: 0x475569 },
        { type: 'box', x: 0.14, y: 0.13, z: -0.02, w: 0.045, h: 0.14, d: 0.14, color: 0x475569 },
    ]);
    const pod = buildColoredArticulatedGeo([
        { type: 'box', x: -0.075, y: -0.045, z: 0.10, w: 0.11, h: 0.11, d: 0.44, color: 0x475569 },
        { type: 'box', x: 0.075, y: -0.045, z: 0.10, w: 0.11, h: 0.11, d: 0.44, color: 0x475569 },
        { type: 'box', x: -0.075, y: 0.065, z: 0.10, w: 0.11, h: 0.11, d: 0.44, color: 0x64748b },
        { type: 'box', x: 0.075, y: 0.065, z: 0.10, w: 0.11, h: 0.11, d: 0.44, color: 0x64748b },
        { projectileSocket: true, type: 'cone', x: -0.075, y: 0.065, z: 0.36, r: 0.042, h: 0.11, seg: 6, rx: Math.PI * 0.5, color: 0xf8fafc },
        { projectileSocket: true, type: 'cone', x: 0.075, y: 0.065, z: 0.36, r: 0.042, h: 0.11, seg: 6, rx: Math.PI * 0.5, color: 0xf8fafc },
        { projectileSocket: true, type: 'cone', x: -0.075, y: -0.045, z: 0.36, r: 0.042, h: 0.11, seg: 6, rx: Math.PI * 0.5, color: 0xe2e8f0 },
        { projectileSocket: true, type: 'cone', x: 0.075, y: -0.045, z: 0.36, r: 0.042, h: 0.11, seg: 6, rx: Math.PI * 0.5, color: 0xe2e8f0 },
    ]);
    return { turret, pod };
}

/**
 * 战略/战术导弹发射阵地可旋转底座 + 可俯仰导弹起竖发射轨与弹体几何体（+Z 为发射方向）。
 */
export function createArticulatedMissileSiloGeometries() {
    const turret = buildColoredArticulatedGeo([
        { type: 'cyl', x: 0, y: 0.04, z: 0, rt: 0.21, rb: 0.24, h: 0.08, seg: 10, color: 0x334155 },
        { type: 'box', x: -0.15, y: 0.12, z: -0.04, w: 0.05, h: 0.16, d: 0.16, color: 0x475569 },
        { type: 'box', x: 0.15, y: 0.12, z: -0.04, w: 0.05, h: 0.16, d: 0.16, color: 0x475569 },
    ]);
    const rail = buildColoredArticulatedGeo([
        { type: 'box', x: 0, y: -0.06, z: 0.14, w: 0.18, h: 0.05, d: 0.46, color: 0x475569 },
        { type: 'cyl', x: 0, y: 0.03, z: 0.16, rt: 0.068, rb: 0.085, h: 0.48, seg: 8, rx: Math.PI * 0.5, color: 0xe2e8f0 },
        { type: 'cone', x: 0, y: 0.03, z: 0.47, r: 0.068, h: 0.16, seg: 8, rx: Math.PI * 0.5, color: 0xef4444 },
        { type: 'box', x: 0, y: 0.03, z: -0.04, w: 0.22, h: 0.03, d: 0.08, color: 0x64748b },
        { type: 'box', x: 0, y: 0.03, z: -0.04, w: 0.03, h: 0.22, d: 0.08, color: 0x64748b },
    ]);
    const access = buildColoredArticulatedGeo([
        { type: 'cyl', x: 0, y: 0.218, z: 0, r: 0.176, h: 0.055, seg: 12, color: 0x64748b },
        { type: 'box', x: 0, y: 0.253, z: 0, w: 0.026, h: 0.014, d: 0.286, color: 0x94a3b8 },
        { type: 'box', x: 0, y: 0.253, z: 0, w: 0.264, h: 0.014, d: 0.026, color: 0x94a3b8 },
    ]);
    return { turret, rail, access };
}
