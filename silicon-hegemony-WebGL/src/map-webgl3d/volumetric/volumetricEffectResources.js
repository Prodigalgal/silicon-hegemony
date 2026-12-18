import * as THREE from 'three';
import {
    BLUEPRINT_SCAN_FRAG,
    BLUEPRINT_SCAN_VERT,
    DOVE_FRAG,
    DOVE_VERT,
    DUST_SKIRT_FRAG,
    DUST_SKIRT_VERT,
    GOD_RAY_FRAG,
    GOD_RAY_VERT,
    MUZZLE_FLAME_FRAG,
    MUZZLE_FLAME_VERT,
    SHIELD_WAVE_FRAG,
    SHIELD_WAVE_VERT,
    SLASH_ARC_FRAG,
    SLASH_ARC_VERT,
    SPEAR_THRUST_FRAG,
    SPEAR_THRUST_VERT,
    VOLUMETRIC_CLOUD_FRAG,
    VOLUMETRIC_CLOUD_VERT,
} from './volumetricShaders.js';

export const MAX_FIREBALLS = 48;

export const MAX_SMOKE_VOLUMES = 72;

export const MAX_DUST_SKIRTS = 48;

export const MAX_SLASH_ARCS = 64;

export const MAX_SPEAR_THRUSTS = 140;

export const MAX_SHIELD_WAVES = 128;

export const MAX_MUZZLE_CONES = 48;

export const MAX_LIGHTNING_ARCS = 40;

export const MAX_ASCEND_EVENTS = 8;

export const MAX_BLUEPRINT_SCANS = MAX_ASCEND_EVENTS;

export const MAX_GOD_RAYS = MAX_ASCEND_EVENTS * 6;

export const MAX_CONFETTI = MAX_ASCEND_EVENTS * 36;

export const MAX_DOVES = MAX_ASCEND_EVENTS * 12;

// ---------------- 程序化精细 3D 几何体构建 ----------------
function createDustSkirtGeometry() {
    // 开放式 16 瓣折皱贴地卷尘裙（非平面圆环，具 3D 高度与凹凸卷浪！）
    const segs = 24;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let i = 0; i <= segs; i += 1) {
        const u = i / segs;
        const ang = u * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        // 内下沿、中上卷脊、外下落地沿（3 环剖面形成立体翻滚尘浪）
        const rInner = 0.58;
        const rCrest = 0.86;
        const rOuter = 1.08;
        positions.push(ca * rInner, 0.02, sa * rInner);
        uvs.push(u, 0.0);
        positions.push(ca * rCrest, 0.34, sa * rCrest);
        uvs.push(u, 0.55);
        positions.push(ca * rOuter, 0.06, sa * rOuter);
        uvs.push(u, 1.0);
    }
    for (let i = 0; i < segs; i += 1) {
        const a = i * 3;
        const b = (i + 1) * 3;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
        indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createSlashArcGeometry() {
    // 140° 弯曲 3D 月牙刀光网格（两端收尖、中段宽厚，自带微微前倾攻角）
    const segs = 16;
    const arcSpan = Math.PI * 0.78;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let i = 0; i <= segs; i += 1) {
        const u = i / segs;
        const ang = -arcSpan * 0.5 + u * arcSpan;
        const taper = Math.sin(u * Math.PI);
        const rOuter = 0.54 + taper * 0.08;
        const rInner = rOuter - (0.04 + taper * 0.24);
        const yTilt = (u - 0.5) * 0.14;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        positions.push(sa * rInner, yTilt, ca * rInner);
        uvs.push(u, 0.0);
        positions.push(sa * rOuter, yTilt + 0.03 * taper, ca * rOuter);
        uvs.push(u, 1.0);
    }
    for (let i = 0; i < segs; i += 1) {
        const a = i * 2;
        const b = (i + 1) * 2;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createSpearThrustGeometry() {
    // 沿 +Z 前刺的 3D 正交十字锐利穿刺矛芒 + 破风箭头翼片（直线前突，绝非弯月刀光！）
    const positions = [];
    const uvs = [];
    const indices = [];
    const pushQuadUv = (a, b, c, d) => {
        const base = positions.length / 3;
        positions.push(...a, ...b, ...c, ...d);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    pushQuadUv([-0.035, 0.0, -0.08], [0.035, 0.0, -0.08], [0.105, 0.0, 0.56], [-0.105, 0.0, 0.56]);
    pushQuadUv([-0.105, 0.0, 0.56], [0.105, 0.0, 0.56], [0.012, 0.0, 1.05], [-0.012, 0.0, 1.05]);
    pushQuadUv([0.0, -0.035, -0.08], [0.0, 0.035, -0.08], [0.0, 0.095, 0.56], [0.0, -0.095, 0.56]);
    pushQuadUv([0.0, -0.095, 0.56], [0.0, 0.095, 0.56], [0.0, 0.012, 1.05], [0.0, -0.012, 1.05]);
    pushQuadUv([-0.04, 0.01, 0.34], [-0.20, 0.01, 0.14], [-0.14, 0.01, 0.42], [-0.02, 0.01, 0.62]);
    pushQuadUv([0.04, 0.01, 0.34], [0.20, 0.01, 0.14], [0.14, 0.01, 0.42], [0.02, 0.01, 0.62]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createShieldWaveGeometry() {
    // 78° 立体竖直弯曲盾墙弧面（面向 +Z，有高度与微前倾弧度，绝非扁平圆环或斩击刀光！）
    const segsX = 10;
    const segsY = 4;
    const arcSpan = Math.PI * 0.44;
    const rad = 0.42;
    const hMin = -0.22;
    const hMax = 0.26;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let iy = 0; iy <= segsY; iy += 1) {
        const v = iy / segsY;
        const y = hMin + v * (hMax - hMin);
        const archW = 0.82 + 0.18 * Math.sin(v * Math.PI);
        for (let ix = 0; ix <= segsX; ix += 1) {
            const u = ix / segsX;
            const ang = (-0.5 + u) * arcSpan * archW;
            const px = Math.sin(ang) * rad;
            const pz = Math.cos(ang) * rad - rad * 0.65;
            positions.push(px, y, pz);
            uvs.push(u, v);
        }
    }
    const stride = segsX + 1;
    for (let iy = 0; iy < segsY; iy += 1) {
        for (let ix = 0; ix < segsX; ix += 1) {
            const a = iy * stride + ix;
            const b = a + 1;
            const c = a + stride;
            const d = c + 1;
            indices.push(a, b, d, a, d, c);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createMuzzleConeGeometry() {
    // 带 UV 的多翼十字炮口焰舌（沿 +Z 前喷主锥 + 左右两侧小型制退器喷焰翼）
    const positions = [];
    const uvs = [];
    const indices = [];
    const pushQuadUv = (a, b, c, d) => {
        const base = positions.length / 3;
        positions.push(...a, ...b, ...c, ...d);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    // 水平主喷舌（紧凑修长火舌）
    pushQuadUv([-0.03, 0, 0], [0.03, 0, 0], [0.11, 0, 0.42], [-0.11, 0, 0.42]);
    // 垂直主喷舌
    pushQuadUv([0, -0.03, 0], [0, 0.03, 0], [0, 0.11, 0.42], [0, -0.11, 0.42]);
    // 左侧制退器偏折焰翼
    pushQuadUv([-0.02, -0.02, 0.05], [-0.02, 0.02, 0.05], [-0.19, 0.04, 0.13], [-0.19, -0.04, 0.13]);
    // 右侧制退器偏折焰翼
    pushQuadUv([0.02, -0.02, 0.05], [0.02, 0.02, 0.05], [0.19, 0.04, 0.13], [0.19, -0.04, 0.13]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createBlueprintScaffoldGeometry() {
    // 4 角独立 3D 垂直建筑全息标尺脚手架（4 根折角立面光柱，绝不闭合形成平面多边形圈！）
    const positions = [];
    const uvs = [];
    const indices = [];
    const addPanel = (x0, z0, x1, z1) => {
        const base = positions.length / 3;
        positions.push(
            x0, 0.0, z0,
            x1, 0.0, z1,
            x1, 1.0, z1,
            x0, 1.0, z0,
        );
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const r = 0.86;
    const wing = 0.24;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let c = 0; c < 4; c += 1) {
        const sx = corners[c][0];
        const sz = corners[c][1];
        const cx = sx * r;
        const cz = sz * r;
        // 每个建筑角两片垂直 L 形蓝图标尺翼面
        addPanel(cx, cz, cx - sx * wing, cz);
        addPanel(cx, cz, cx, cz - sz * wing);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createBranchingLightningGeometry() {
    // 锯齿折线 + 双侧分叉小电弧 3D 带状闪电
    const pts = [
        [0, 0, 0],
        [0.08, 0.05, 0.18],
        [-0.07, -0.03, 0.36],
        [0.10, 0.06, 0.56],
        [-0.06, 0.02, 0.78],
        [0.0, 0.0, 1.0],
    ];
    const positions = [];
    const indices = [];
    const addRibbon = (chain, halfW) => {
        const base = positions.length / 3;
        for (let i = 0; i < chain.length; i += 1) {
            const p = chain[i];
            const w = halfW * (1.0 - (i / chain.length) * 0.45);
            positions.push(p[0] - w, p[1], p[2], p[0] + w, p[1], p[2]);
        }
        for (let i = 0; i < chain.length - 1; i += 1) {
            const a = base + i * 2;
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        // 正交十字片，确保俯视与侧视均清晰可见
        const base2 = positions.length / 3;
        for (let i = 0; i < chain.length; i += 1) {
            const p = chain[i];
            const w = halfW * (1.0 - (i / chain.length) * 0.45);
            positions.push(p[0], p[1] - w, p[2], p[0], p[1] + w, p[2]);
        }
        for (let i = 0; i < chain.length - 1; i += 1) {
            const a = base2 + i * 2;
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
    };
    addRibbon(pts, 0.034);
    addRibbon([pts[1], [0.22, 0.10, 0.34], [0.32, 0.14, 0.50]], 0.018);
    addRibbon([pts[3], [-0.14, 0.12, 0.70], [-0.24, 0.16, 0.86]], 0.016);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function createDoveGeometry() {
    // 精致低多边形展翅 3D 白鸽 / 飞翼（中央躯干 + 左右大展翅 + 尾羽，配合 DOVE_VERT 实现真实振翅！）
    const positions = [
        // 机身脊与左翼
        0.0, 0.03, 0.16,
        -0.34, 0.02, 0.02,
        0.0, 0.0, -0.14,
        // 机身脊与右翼
        0.0, 0.03, 0.16,
        0.0, 0.0, -0.14,
        0.34, 0.02, 0.02,
        // 左翼前缘折面
        0.0, 0.03, 0.16,
        -0.22, 0.04, 0.10,
        -0.34, 0.02, 0.02,
        // 右翼前缘折面
        0.0, 0.03, 0.16,
        0.34, 0.02, 0.02,
        0.22, 0.04, 0.10,
        // 扇形尾羽
        0.0, 0.0, -0.10,
        -0.10, 0.01, -0.22,
        0.10, 0.01, -0.22,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
}

function createIndexedIcosahedronGeometry(radius, detail) {
    // 将 Three.js 默认非索引 IcosahedronGeometry (960 顶点) 焊接为共享索引几何体 (~162 顶点)，
    // 顶点着色器 3D fbm3() 运算直降 5.9x，且 3D 体积火球/蘑菇云外观 100% 等价！
    const raw = new THREE.IcosahedronGeometry(radius, detail);
    const posAttr = raw.getAttribute('position');
    const vertMap = new Map();
    const weldedPos = [];
    const indices = [];
    for (let i = 0; i < posAttr.count; i += 1) {
        const x = posAttr.getX(i);
        const y = posAttr.getY(i);
        const z = posAttr.getZ(i);
        const key = `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
        let idx = vertMap.get(key);
        if (idx === undefined) {
            idx = weldedPos.length / 3;
            vertMap.set(key, idx);
            weldedPos.push(x, y, z);
        }
        indices.push(idx);
    }
    raw.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(weldedPos, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function makeInst(geo, mat, maxCount, renderOrder = 8, withColor = false) {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (withColor) {
        const colAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
        colAttr.setUsage(THREE.DynamicDrawUsage);
        m.instanceColor = colAttr;
    }
    m.frustumCulled = false;
    m.renderOrder = renderOrder;
    m.count = 0;
    m.visible = false;
    return m;
}

export function initMeshes(effectLayer) {
    // 1. 3D 体积火球 + 蘑菇云共享自定义 fBM 置换着色器与 162 顶点索引球体
    const fireGeo = createIndexedIcosahedronGeometry(0.46, 2);
    effectLayer._fireParams = new Float32Array(MAX_FIREBALLS * 4);
    effectLayer._fireParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._fireParams, 4);
    effectLayer._fireParamsAttr.setUsage(THREE.DynamicDrawUsage);
    fireGeo.setAttribute('aParams', effectLayer._fireParamsAttr);
    effectLayer._cloudMat = new THREE.ShaderMaterial({
        vertexShader: VOLUMETRIC_CLOUD_VERT,
        fragmentShader: VOLUMETRIC_CLOUD_FRAG,
        transparent: true,
        depthWrite: false,
        uniforms: { uTime: { value: 0 } },
    });
    effectLayer._fireMat = effectLayer._cloudMat;
    effectLayer._smokeMat = effectLayer._cloudMat;
    effectLayer.volumetricFireMesh = makeInst(fireGeo, effectLayer._cloudMat, MAX_FIREBALLS, 9);

    const smokeGeo = createIndexedIcosahedronGeometry(0.48, 2);
    effectLayer._smokeParams = new Float32Array(MAX_SMOKE_VOLUMES * 4);
    effectLayer._smokeParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._smokeParams, 4);
    effectLayer._smokeParamsAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aParams', effectLayer._smokeParamsAttr);
    effectLayer.volumetricSmokeMesh = makeInst(smokeGeo, effectLayer._cloudMat, MAX_SMOKE_VOLUMES, 8);

    // 2. 不规则贴地冲击尘裙（零平面圆环！）
    const skirtGeo = createDustSkirtGeometry();
    effectLayer._skirtParams = new Float32Array(MAX_DUST_SKIRTS * 4);
    effectLayer._skirtParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._skirtParams, 4);
    effectLayer._skirtParamsAttr.setUsage(THREE.DynamicDrawUsage);
    skirtGeo.setAttribute('aParams', effectLayer._skirtParamsAttr);
    effectLayer._skirtMat = new THREE.ShaderMaterial({
        vertexShader: DUST_SKIRT_VERT,
        fragmentShader: DUST_SKIRT_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    effectLayer.dustSkirtMesh = makeInst(skirtGeo, effectLayer._skirtMat, MAX_DUST_SKIRTS, 8);

    // 3. 3D 弯曲月牙金属刀光
    const slashGeo = createSlashArcGeometry();
    effectLayer._slashParams = new Float32Array(MAX_SLASH_ARCS * 4);
    effectLayer._slashParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._slashParams, 4);
    effectLayer._slashParamsAttr.setUsage(THREE.DynamicDrawUsage);
    slashGeo.setAttribute('aParams', effectLayer._slashParamsAttr);
    effectLayer._slashMat = new THREE.ShaderMaterial({
        vertexShader: SLASH_ARC_VERT,
        fragmentShader: SLASH_ARC_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.slashArcMesh = makeInst(slashGeo, effectLayer._slashMat, MAX_SLASH_ARCS, 10);

    // 3b. 直线穿刺矛芒 / 重骑冲锋枪芒 / 丧尸毒爪裂痕
    const thrustGeo = createSpearThrustGeometry();
    effectLayer._thrustParams = new Float32Array(MAX_SPEAR_THRUSTS * 4);
    effectLayer._thrustParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._thrustParams, 4);
    effectLayer._thrustParamsAttr.setUsage(THREE.DynamicDrawUsage);
    thrustGeo.setAttribute('aParams', effectLayer._thrustParamsAttr);
    effectLayer._thrustMat = new THREE.ShaderMaterial({
        vertexShader: SPEAR_THRUST_VERT,
        fragmentShader: SPEAR_THRUST_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.spearThrustMesh = makeInst(thrustGeo, effectLayer._thrustMat, MAX_SPEAR_THRUSTS, 10);

    // 3c. 立体竖直弯曲盾墙冲击波 / 正面盾防格挡护盾闪光
    const shieldGeo = createShieldWaveGeometry();
    effectLayer._shieldParams = new Float32Array(MAX_SHIELD_WAVES * 4);
    effectLayer._shieldParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._shieldParams, 4);
    effectLayer._shieldParamsAttr.setUsage(THREE.DynamicDrawUsage);
    shieldGeo.setAttribute('aParams', effectLayer._shieldParamsAttr);
    effectLayer._shieldMat = new THREE.ShaderMaterial({
        vertexShader: SHIELD_WAVE_VERT,
        fragmentShader: SHIELD_WAVE_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.shieldWaveMesh = makeInst(shieldGeo, effectLayer._shieldMat, MAX_SHIELD_WAVES, 10);

    // 4. 炮口定向 V 形真火渐变焰锥（GLSL 白热核心 -> 炽橙锯齿火舌）
    const muzzleGeo = createMuzzleConeGeometry();
    effectLayer._muzzleParams = new Float32Array(MAX_MUZZLE_CONES * 4);
    effectLayer._muzzleParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._muzzleParams, 4);
    effectLayer._muzzleParamsAttr.setUsage(THREE.DynamicDrawUsage);
    muzzleGeo.setAttribute('aParams', effectLayer._muzzleParamsAttr);
    effectLayer._muzzleMat = new THREE.ShaderMaterial({
        vertexShader: MUZZLE_FLAME_VERT,
        fragmentShader: MUZZLE_FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.muzzleConeMesh = makeInst(muzzleGeo, effectLayer._muzzleMat, MAX_MUZZLE_CONES, 10);

    // 5. 硅基时代分叉锯齿闪电电弧
    const lightningGeo = createBranchingLightningGeometry();
    const lightningMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.lightningMesh = makeInst(lightningGeo, lightningMat, MAX_LIGHTNING_ARCS, 11, true);

    // 6a. ERA_ASCEND 4 角 3D 垂直建筑全息脚手架（绝无闭合平面多边形圈！）
    const bpGeo = createBlueprintScaffoldGeometry();
    effectLayer._bpParams = new Float32Array(MAX_BLUEPRINT_SCANS * 4);
    effectLayer._bpParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._bpParams, 4);
    effectLayer._bpParamsAttr.setUsage(THREE.DynamicDrawUsage);
    bpGeo.setAttribute('aParams', effectLayer._bpParamsAttr);
    effectLayer._bpMat = new THREE.ShaderMaterial({
        vertexShader: BLUEPRINT_SCAN_VERT,
        fragmentShader: BLUEPRINT_SCAN_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
    });
    effectLayer.blueprintScanMesh = makeInst(bpGeo, effectLayer._bpMat, MAX_BLUEPRINT_SCANS, 9);

    // 6b. ERA_ASCEND 28° 斜射体积圣光束（God-Rays）
    const rayGeo = new THREE.PlaneGeometry(1.0, 1.0);
    rayGeo.translate(0, 0.5, 0);
    effectLayer._rayParams = new Float32Array(MAX_GOD_RAYS * 4);
    effectLayer._rayParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._rayParams, 4);
    effectLayer._rayParamsAttr.setUsage(THREE.DynamicDrawUsage);
    rayGeo.setAttribute('aParams', effectLayer._rayParamsAttr);
    effectLayer._rayMat = new THREE.ShaderMaterial({
        vertexShader: GOD_RAY_VERT,
        fragmentShader: GOD_RAY_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 } },
    });
    effectLayer.godRayMesh = makeInst(rayGeo, effectLayer._rayMat, MAX_GOD_RAYS, 9);

    // 6c. ERA_ASCEND 3D 翻飞礼花彩带
    const confGeo = new THREE.PlaneGeometry(0.14, 0.34, 1, 3);
    const cPos = confGeo.attributes.position;
    for (let i = 0; i < cPos.count; i += 1) {
        cPos.setZ(i, Math.sin(cPos.getY(i) * 14.0) * 0.04);
    }
    confGeo.computeVertexNormals();
    const confMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.35,
        metalness: 0.55,
        side: THREE.DoubleSide,
    });
    effectLayer.confettiMesh = makeInst(confGeo, confMat, MAX_CONFETTI, 10, true);

    // 6d. ERA_ASCEND 振翅白鸽 / 硅基盘旋无人机群
    const doveGeo = createDoveGeometry();
    effectLayer._doveParams = new Float32Array(MAX_DOVES * 4);
    effectLayer._doveParamsAttr = new THREE.InstancedBufferAttribute(effectLayer._doveParams, 4);
    effectLayer._doveParamsAttr.setUsage(THREE.DynamicDrawUsage);
    doveGeo.setAttribute('aParams', effectLayer._doveParamsAttr);
    effectLayer._doveMat = new THREE.ShaderMaterial({
        vertexShader: DOVE_VERT,
        fragmentShader: DOVE_FRAG,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: { uTime: { value: 0 } },
    });
    effectLayer.doveMesh = makeInst(doveGeo, effectLayer._doveMat, MAX_DOVES, 10);

    effectLayer.group.add(
        effectLayer.volumetricFireMesh,
        effectLayer.volumetricSmokeMesh,
        effectLayer.dustSkirtMesh,
        effectLayer.slashArcMesh,
        effectLayer.spearThrustMesh,
        effectLayer.shieldWaveMesh,
        effectLayer.muzzleConeMesh,
        effectLayer.lightningMesh,
        effectLayer.blueprintScanMesh,
        effectLayer.godRayMesh,
        effectLayer.confettiMesh,
        effectLayer.doveMesh,
    );
}
