import * as THREE from 'three';

export const GPU_PARTICLE_SHAPES = Object.freeze({
    SOFT_GLOW: 0,     // 径向软发光球（爆炸闪光核 / 硅基光尘 / 时代星辉）
    STAR_SLASH: 1,    // 尖锐十字星芒（近战冷兵器拼杀刀光 / 暴击跳弹）
    SPARK_STREAK: 2,  // 锐利炽热火星（飞溅弹片 / 篝火火星 / 焊花）
    FLAME_TONGUE: 3,  // 摇曳火焰核心（篝火动态火舌 / 爆炸核心火团）
    SMOKE_PUFF: 4,    // 体积卷曲云团（硝烟 / 蒸汽 / 炮弹烟尾）
    DUST_WISP: 5,     // 柔和薄尘雾（行军扬尘 / 骑兵蹄尘 / 坦克履带烟尘）
});

export const MAX_ADDITIVE_PARTICLES = 1600;

export const MAX_ALPHA_PARTICLES = 1100;

export const MAX_SCORCH_DECALS = 96;

const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aShape;
attribute float aSeed;
attribute vec3 aColor;

varying vec3 vColor;
varying float vAlpha;
varying float vShape;
varying float vSeed;

uniform float uPixelRatio;
uniform float uTime;

void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vShape = aShape;
    vSeed = aSeed;

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float dist = max(6.0, -mvPos.z);
    float ptSize = aSize * uPixelRatio * (185.0 / dist);
    gl_PointSize = clamp(ptSize, 0.0, 96.0);
    if (aAlpha <= 0.002) {
        gl_PointSize = 0.0;
    }
}
`;

const ADDITIVE_PARTICLE_FRAG = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vAlpha;
varying float vShape;
varying float vSeed;

uniform float uTime;

void main() {
    if (vAlpha <= 0.002) discard;
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r = length(uv);
    if (r > 1.0) discard;

    float mask = 0.0;
    float coreBoost = 0.0;

    if (vShape < 0.5) {
        // 0: ANISOTROPIC_GLINT - 非圆点！4角锋利星辉闪片 + 细微噪波残焰（彻底杜绝圆形光点！）
        float ang = vSeed * 6.28318 + uTime * 0.7;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);
        float spikeA = exp(-abs(ruv.y) * 14.0) * max(0.0, 1.0 - abs(ruv.x) * 1.05);
        float spikeB = exp(-abs(ruv.x) * 14.0) * max(0.0, 1.0 - abs(ruv.y) * 1.05);
        float diamond = pow(max(0.0, 1.0 - (abs(ruv.x) + abs(ruv.y)) * 1.18), 1.8);
        mask = clamp(spikeA * 0.85 + spikeB * 0.85 + diamond * 0.75, 0.0, 1.25);
        coreBoost = diamond * 0.92 + (spikeA + spikeB) * 0.30;
    } else if (vShape < 1.5) {
        // 1: STAR_SLASH - 3A 刀矛拼杀锋利十字星芒（带随种子旋转角）
        float ang = vSeed * 6.28318;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);
        float beamX = exp(-abs(ruv.y) * 13.0) * max(0.0, 1.0 - abs(ruv.x));
        float beamY = exp(-abs(ruv.x) * 13.0) * max(0.0, 1.0 - abs(ruv.y));
        float diag = exp(-abs(ruv.x - ruv.y) * 16.0) * max(0.0, 1.0 - r) * 0.45;
        float center = pow(max(0.0, 1.0 - (abs(ruv.x) + abs(ruv.y)) * 1.6), 2.0);
        mask = clamp(beamX * 0.95 + beamY * 0.95 + diag + center, 0.0, 1.35);
        coreBoost = center * 0.95 + (beamX + beamY) * 0.35;
    } else if (vShape < 2.5) {
        // 2: SPARK_STREAK - 细长斜飞炽热针状火星
        float ang = vSeed * 6.28318;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);
        float needle = exp(-abs(ruv.y) * 16.0) * max(0.0, 1.0 - abs(ruv.x) * 1.02);
        mask = needle * 1.15;
        coreBoost = needle * 0.85;
    } else {
        // 3: FLAME_TONGUE - 顶部拉尖的摇曳不规则火舌（非圆团！）
        float flicker = sin(uTime * 15.0 + vSeed * 19.0 + uv.y * 6.0) * 0.18;
        vec2 fuv = vec2((uv.x + flicker * (0.55 - uv.y * 0.45)) * (1.35 + max(0.0, -uv.y) * 1.1), uv.y * 0.88);
        float tear = length(fuv);
        float flame = smoothstep(0.96, 0.16, tear);
        float hotCore = smoothstep(0.52, 0.0, tear);
        mask = flame * 0.88 + hotCore * 0.60;
        coreBoost = hotCore * 0.85;
    }

    vec3 finalCol = mix(vColor, vec3(1.0, 0.99, 0.94), clamp(coreBoost * 0.72, 0.0, 1.0));
    float finalAlpha = clamp(mask * vAlpha, 0.0, 1.0);
    if (finalAlpha <= 0.004) discard;
    gl_FragColor = vec4(finalCol * finalAlpha, finalAlpha);
}
`;

let _sharedParticleNoiseTex = null;

function getSharedParticleNoiseTex() {
    if (_sharedParticleNoiseTex) return _sharedParticleNoiseTex;
    // 128x128 零 Canvas 依赖无接缝可平铺值噪声 DataTexture（R=8周期低频, G=16周期中频），
    // 以 2 次硬件双线性纹理采样替代烟尘片元着色器 8x hash21，片元算力直降 4x！
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    const hash2 = (ix, iy, seed) => {
        let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
        h = (h ^ (h >>> 13)) >>> 0;
        h = Math.imul(h, 1274126177) >>> 0;
        return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    const sampleTileNoise = (u, v, period, seed) => {
        const fx = u * period;
        const fy = v * period;
        const ix0 = Math.floor(fx);
        const iy0 = Math.floor(fy);
        const tx = fx - ix0;
        const ty = fy - iy0;
        const ux = tx * tx * (3 - 2 * tx);
        const uy = ty * ty * (3 - 2 * ty);
        const x0 = ((ix0 % period) + period) % period;
        const y0 = ((iy0 % period) + period) % period;
        const x1 = (x0 + 1) % period;
        const y1 = (y0 + 1) % period;
        const a = hash2(x0, y0, seed);
        const b = hash2(x1, y0, seed);
        const c = hash2(x0, y1, seed);
        const d = hash2(x1, y1, seed);
        return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
    };
    for (let y = 0; y < size; y += 1) {
        const v = y / size;
        for (let x = 0; x < size; x += 1) {
            const u = x / size;
            const nLo = sampleTileNoise(u, v, 8, 17);
            const nHi = sampleTileNoise(u, v, 16, 73);
            const idx = (y * size + x) * 4;
            data[idx] = Math.round(nLo * 255);
            data[idx + 1] = Math.round(nHi * 255);
            data[idx + 2] = 255;
            data[idx + 3] = 255;
        }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    _sharedParticleNoiseTex = tex;
    return tex;
}

const ALPHA_PARTICLE_FRAG = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vAlpha;
varying float vShape;
varying float vSeed;

uniform float uTime;
uniform sampler2D uNoiseTex;

void main() {
    if (vAlpha <= 0.002) discard;
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r = length(uv);
    if (r > 1.0) discard;

    float ang = vSeed * 6.28318 + uTime * (0.28 + fract(vSeed * 3.7) * 0.25);
    float ca = cos(ang);
    float sa = sin(ang);
    vec2 ruv = vec2(uv.x * ca - uv.y * sa, uv.x * sa + uv.y * ca);

    float n = texture2D(uNoiseTex, ruv * 0.325 + vec2(vSeed * 0.8875, vSeed * 0.4125)).r * 0.65
            + texture2D(uNoiseTex, ruv * 0.325 - vec2(uTime * 0.022, vSeed * 0.356)).g * 0.35;

    // 体积阴影立体感：受上方日光微照亮（顶部亮、底部微暗），杜绝扁平灰圆片！
    float sunShade = clamp(0.84 - uv.y * 0.24 + (n - 0.5) * 0.26, 0.52, 1.18);

    float edge = vShape > 4.5
        ? smoothstep(1.0, 0.20, r + (n - 0.5) * 0.26) * 0.72 // DUST_WISP: 更轻薄蓬松
        : smoothstep(1.0, 0.14, r + (n - 0.5) * 0.34);       // SMOKE_PUFF: 饱满翻卷云团

    float finalAlpha = clamp(edge * vAlpha, 0.0, 0.92);
    if (finalAlpha <= 0.004) discard;
    gl_FragColor = vec4(vColor * sunShade, finalAlpha);
}
`;

export class ParticlePoolBuffer {
    constructor(maxCount, { additive = false, renderOrder = 9 } = {}) {
        this.maxCount = maxCount;
        this.cursor = 0;
        this.activeCount = 0;
        this._staticDirty = false;
        this._dirtySincePause = false;

        this.age = new Float32Array(maxCount);
        this.life = new Float32Array(maxCount);
        this.vx = new Float32Array(maxCount);
        this.vy = new Float32Array(maxCount);
        this.vz = new Float32Array(maxCount);
        this.gravity = new Float32Array(maxCount);
        this.logDrag = new Float32Array(maxCount);
        this.sizeStart = new Float32Array(maxCount);
        this.sizeEnd = new Float32Array(maxCount);
        this.alphaPeak = new Float32Array(maxCount);
        this.r0 = new Float32Array(maxCount);
        this.g0 = new Float32Array(maxCount);
        this.b0 = new Float32Array(maxCount);
        this.r1 = new Float32Array(maxCount);
        this.g1 = new Float32Array(maxCount);
        this.b1 = new Float32Array(maxCount);
        this.bounceY = new Float32Array(maxCount);

        this.posArr = new Float32Array(maxCount * 3);
        this.colArr = new Float32Array(maxCount * 3);
        this.sizeArr = new Float32Array(maxCount);
        this.alphaArr = new Float32Array(maxCount);
        this.shapeArr = new Float32Array(maxCount);
        this.seedArr = new Float32Array(maxCount);

        const geo = new THREE.BufferGeometry();
        this.posAttr = new THREE.BufferAttribute(this.posArr, 3);
        this.colAttr = new THREE.BufferAttribute(this.colArr, 3);
        this.sizeAttr = new THREE.BufferAttribute(this.sizeArr, 1);
        this.alphaAttr = new THREE.BufferAttribute(this.alphaArr, 1);
        this.shapeAttr = new THREE.BufferAttribute(this.shapeArr, 1);
        this.seedAttr = new THREE.BufferAttribute(this.seedArr, 1);
        this.posAttr.setUsage(THREE.DynamicDrawUsage);
        this.colAttr.setUsage(THREE.DynamicDrawUsage);
        this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
        this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
        this.shapeAttr.setUsage(THREE.DynamicDrawUsage);
        this.seedAttr.setUsage(THREE.DynamicDrawUsage);

        geo.setAttribute('position', this.posAttr);
        geo.setAttribute('aColor', this.colAttr);
        geo.setAttribute('aSize', this.sizeAttr);
        geo.setAttribute('aAlpha', this.alphaAttr);
        geo.setAttribute('aShape', this.shapeAttr);
        geo.setAttribute('aSeed', this.seedAttr);
        geo.setDrawRange(0, 0);

        const uniforms = {
            uPixelRatio: { value: 1.5 },
            uTime: { value: 0 },
        };
        if (!additive) {
            uniforms.uNoiseTex = { value: getSharedParticleNoiseTex() };
        }
        this.material = new THREE.ShaderMaterial({
            vertexShader: PARTICLE_VERT,
            fragmentShader: additive ? ADDITIVE_PARTICLE_FRAG : ALPHA_PARTICLE_FRAG,
            transparent: true,
            depthWrite: false,
            blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
            uniforms,
        });

        this.points = new THREE.Points(geo, this.material);
        this.points.frustumCulled = false;
        this.points.renderOrder = renderOrder;
        this.points.visible = false;
    }

    spawn({
        x, y, z,
        vx = 0, vy = 0, vz = 0,
        gravity = 0,
        drag = 0.96,
        life = 0.6,
        sizeStart = 0.5,
        sizeEnd = 0.1,
        alpha = 0.9,
        colorStart = 0xffffff,
        colorEnd = null,
        shape = GPU_PARTICLE_SHAPES.SOFT_GLOW,
        groundY = -999,
    }) {
        // 紧致活跃粒子数组 [0..activeCount-1]：满池时环形覆盖最老槽位，零稀疏空洞扫描！
        let idx;
        if (this.activeCount < this.maxCount) {
            idx = this.activeCount;
            this.activeCount += 1;
        } else {
            idx = this.cursor;
            this.cursor = (idx + 1) % this.maxCount;
        }
        this.age[idx] = 0;
        this.life[idx] = Math.max(0.06, life);
        const p3 = idx * 3;
        this.posArr[p3] = x;
        this.posArr[p3 + 1] = y;
        this.posArr[p3 + 2] = z;
        this.vx[idx] = vx;
        this.vy[idx] = vy;
        this.vz[idx] = vz;
        this.gravity[idx] = gravity;
        this.logDrag[idx] = Math.log(Math.max(0.01, Math.min(1, drag))) * 60;
        this.sizeStart[idx] = sizeStart;
        this.sizeEnd[idx] = sizeEnd;
        this.alphaPeak[idx] = alpha;
        this.bounceY[idx] = groundY;

        const c0 = colorStart >>> 0;
        const c1 = (colorEnd ?? colorStart) >>> 0;
        this.r0[idx] = ((c0 >> 16) & 255) / 255;
        this.g0[idx] = ((c0 >> 8) & 255) / 255;
        this.b0[idx] = (c0 & 255) / 255;
        this.r1[idx] = ((c1 >> 16) & 255) / 255;
        this.g1[idx] = ((c1 >> 8) & 255) / 255;
        this.b1[idx] = (c1 & 255) / 255;

        this.colArr[p3] = this.r0[idx];
        this.colArr[p3 + 1] = this.g0[idx];
        this.colArr[p3 + 2] = this.b0[idx];
        this.sizeArr[idx] = sizeStart;
        this.alphaArr[idx] = alpha;
        this.shapeArr[idx] = shape;
        this.seedArr[idx] = ((idx * 0.6180339887) + x * 0.13 + z * 0.17) % 1;
        this._staticDirty = true;
        this._dirtySincePause = true;
    }

    _swapRemove(i, last) {
        if (i !== last) {
            this.age[i] = this.age[last];
            this.life[i] = this.life[last];
            this.vx[i] = this.vx[last];
            this.vy[i] = this.vy[last];
            this.vz[i] = this.vz[last];
            this.gravity[i] = this.gravity[last];
            this.logDrag[i] = this.logDrag[last];
            this.sizeStart[i] = this.sizeStart[last];
            this.sizeEnd[i] = this.sizeEnd[last];
            this.alphaPeak[i] = this.alphaPeak[last];
            this.r0[i] = this.r0[last];
            this.g0[i] = this.g0[last];
            this.b0[i] = this.b0[last];
            this.r1[i] = this.r1[last];
            this.g1[i] = this.g1[last];
            this.b1[i] = this.b1[last];
            this.bounceY[i] = this.bounceY[last];
            const i3 = i * 3;
            const l3 = last * 3;
            this.posArr[i3] = this.posArr[l3];
            this.posArr[i3 + 1] = this.posArr[l3 + 1];
            this.posArr[i3 + 2] = this.posArr[l3 + 2];
            this.colArr[i3] = this.colArr[l3];
            this.colArr[i3 + 1] = this.colArr[l3 + 1];
            this.colArr[i3 + 2] = this.colArr[l3 + 2];
            this.sizeArr[i] = this.sizeArr[last];
            this.alphaArr[i] = this.alphaArr[last];
            this.shapeArr[i] = this.shapeArr[last];
            this.seedArr[i] = this.seedArr[last];
            this._staticDirty = true;
        }
    }

    step(dt, elapsedSec, pixelRatio = 1.5) {
        this.material.uniforms.uTime.value = elapsedSec;
        this.material.uniforms.uPixelRatio.value = pixelRatio;

        let count = this.activeCount;
        if (count <= 0) {
            if (this.points.visible) {
                this.points.visible = false;
                this.points.geometry.setDrawRange(0, 0);
            }
            this._dirtySincePause = false;
            return 0;
        }
        const safeDt = Math.max(0, Math.min(0.06, dt));
        if (safeDt === 0 && !this._dirtySincePause) {
            return count;
        }
        this._dirtySincePause = false;

        const age = this.age;
        const life = this.life;
        const posArr = this.posArr;
        const colArr = this.colArr;
        const sizeArr = this.sizeArr;
        const alphaArr = this.alphaArr;
        const vxArr = this.vx;
        const vyArr = this.vy;
        const vzArr = this.vz;
        const gravArr = this.gravity;
        const logDragArr = this.logDrag;
        const bounceYArr = this.bounceY;

        let i = 0;
        while (i < count) {
            const nextAge = age[i] + safeDt;
            const lf = life[i];
            if (nextAge >= lf) {
                count -= 1;
                this._swapRemove(i, count);
                continue;
            }
            age[i] = nextAge;

            const t = nextAge / lf;
            const p3 = i * 3;
            if (safeDt > 0) {
                const damp = Math.exp(logDragArr[i] * safeDt);
                const nvx = vxArr[i] * damp;
                const nvz = vzArr[i] * damp;
                let nvy = (vyArr[i] - gravArr[i] * safeDt) * damp;
                vxArr[i] = nvx;
                vzArr[i] = nvz;
                vyArr[i] = nvy;

                posArr[p3] += nvx * safeDt;
                let ny = posArr[p3 + 1] + nvy * safeDt;
                posArr[p3 + 2] += nvz * safeDt;

                // 火星触地弹性反弹（真实 3A 物理触地火花！）
                const gy = bounceYArr[i];
                if (gy > -900 && ny < gy && nvy < 0) {
                    ny = gy;
                    vyArr[i] = -nvy * 0.36;
                    vxArr[i] = nvx * 0.62;
                    vzArr[i] = nvz * 0.62;
                }
                posArr[p3 + 1] = ny;
            }

            // 丝滑淡入（前 10%）+ 二次缓出淡消（绝不生硬闪烁）
            const fadeIn = t < 0.10 ? (t * 10) : 1;
            const fadeOut = 1 - t * t;
            alphaArr[i] = this.alphaPeak[i] * fadeIn * fadeOut;

            const invT = 1 - t;
            const easedT = 1 - invT * invT;
            sizeArr[i] = this.sizeStart[i] + (this.sizeEnd[i] - this.sizeStart[i]) * easedT;

            colArr[p3] = this.r0[i] + (this.r1[i] - this.r0[i]) * t;
            colArr[p3 + 1] = this.g0[i] + (this.g1[i] - this.g0[i]) * t;
            colArr[p3 + 2] = this.b0[i] + (this.b1[i] - this.b0[i]) * t;
            i += 1;
        }

        this.activeCount = count;
        this.points.visible = count > 0;
        this.points.geometry.setDrawRange(0, count);
        if (count > 0) {
            const markRange = (attr, itemCount) => {
                if (typeof attr.clearUpdateRanges === 'function') {
                    attr.clearUpdateRanges();
                    attr.addUpdateRange(0, itemCount);
                }
                attr.needsUpdate = true;
            };
            markRange(this.posAttr, count * 3);
            markRange(this.colAttr, count * 3);
            markRange(this.sizeAttr, count);
            markRange(this.alphaAttr, count);
            if (this._staticDirty) {
                markRange(this.shapeAttr, count);
                markRange(this.seedAttr, count);
                this._staticDirty = false;
            }
        }
        return count;
    }

    clear() {
        this.activeCount = 0;
        this.cursor = 0;
        this._staticDirty = false;
        this._dirtySincePause = false;
        this.points.visible = false;
        this.points.geometry.setDrawRange(0, 0);
    }

    dispose() {
        this.points.geometry?.dispose?.();
        this.material?.dispose?.();
    }
}
