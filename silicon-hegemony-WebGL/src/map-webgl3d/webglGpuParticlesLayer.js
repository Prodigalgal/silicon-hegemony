/**
 * @file webglGpuParticlesLayer.js
 * @description 3A 级 WebGL GPU 自定义 GLSL 着色器粒子与战场焦痕引擎：
 * - 零 Canvas 依赖（100% 兼容无头 Node 测试与高 DPI 无限锐利），全程仅占用 3 个 DrawCalls！
 * - Layer 1 (Additive Glow Points, 1600 粒子)：程序化 GLSL 绘制软核耀斑、星芒刀光、长拖尾火星、篝火舌、硅基电弧与时代星屑；
 * - Layer 2 (Alpha Volumetric Smoke/Dust Points, 1100 粒子)：程序化 GLSL 卷曲云絮着色器绘制体积硝烟、行军扬尘、火炮尾烟与农庄炊烟；
 * - Layer 3 (Ground Scorch Crater Decals, 96 贴花)：自定义 GLSL 焦黑弹坑 + 余烬暗红边缘，炮击后留在沙盘表面并随时间自然风化消退。
 */

import * as THREE from 'three';
import {
    GPU_PARTICLE_SHAPES,
    MAX_ADDITIVE_PARTICLES,
    MAX_ALPHA_PARTICLES,
    MAX_SCORCH_DECALS,
    ParticlePoolBuffer,
} from './particles/gpuParticlePool.js';
import { SCORCH_FRAG, SCORCH_VERT } from './particles/scorchDecalMaterials.js';
import {
    emitBluntSmash,
    emitBoulderImpact,
    emitCavalryCharge,
    emitExplosion,
    emitMeleeClash,
    emitMuzzleFlash,
    emitShieldImpact,
    emitSpearThrust,
    emitZombieBite,
} from './particles/combatParticleEmitters.js';

export { GPU_PARTICLE_SHAPES } from './particles/gpuParticlePool.js';

export class WebglGpuParticlesLayer {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'sandtable-aaa-gpu-particles';

        this.alphaPool = new ParticlePoolBuffer(MAX_ALPHA_PARTICLES, { additive: false, renderOrder: 7 });
        this.additivePool = new ParticlePoolBuffer(MAX_ADDITIVE_PARTICLES, { additive: true, renderOrder: 10 });
        this.group.add(this.alphaPool.points, this.additivePool.points);

        this._initScorchMesh();
        this._rngState = 1337;
        this._ambientAccum = 0;
        this.renderedParticles = 0;
        this.activeScorches = 0;

        // 供动态闪光点光源读取的最新强光冲击请求
        this.pendingFlashLights = [];
    }

    _rand() {
        this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
        return this._rngState / 4294967296;
    }

    _initScorchMesh() {
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        this._scorchLifeArr = new Float32Array(MAX_SCORCH_DECALS);
        this._scorchEmberArr = new Float32Array(MAX_SCORCH_DECALS);
        this._scorchAge = new Float32Array(MAX_SCORCH_DECALS);
        this._scorchDuration = new Float32Array(MAX_SCORCH_DECALS);
        this._scorchAlive = new Uint8Array(MAX_SCORCH_DECALS);
        this._scorchCursor = 0;

        this._scorchLifeAttr = new THREE.InstancedBufferAttribute(this._scorchLifeArr, 1);
        this._scorchEmberAttr = new THREE.InstancedBufferAttribute(this._scorchEmberArr, 1);
        this._scorchLifeAttr.setUsage(THREE.DynamicDrawUsage);
        this._scorchEmberAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aLife', this._scorchLifeAttr);
        geo.setAttribute('aEmber', this._scorchEmberAttr);

        const mat = new THREE.ShaderMaterial({
            vertexShader: SCORCH_VERT,
            fragmentShader: SCORCH_FRAG,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
        });

        this.scorchMesh = new THREE.InstancedMesh(geo, mat, MAX_SCORCH_DECALS);
        this.scorchMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.scorchMesh.frustumCulled = false;
        this.scorchMesh.renderOrder = 4;
        this.scorchMesh.count = 0;
        this.scorchMesh.visible = false;
        this._scorchDummy = new THREE.Object3D();
        this._scorchDirty = false;
        this._scorchMaxIdx = -1;

        // 预填零矩阵避免未初始化垃圾渲染
        this._scorchDummy.scale.setScalar(0.0001);
        this._scorchDummy.updateMatrix();
        for (let i = 0; i < MAX_SCORCH_DECALS; i += 1) {
            this.scorchMesh.setMatrixAt(i, this._scorchDummy.matrix);
        }
        this.scorchMesh.instanceMatrix.needsUpdate = true;
        this.group.add(this.scorchMesh);
    }

    spawnScorchDecal(wx, wy, wz, radius = 0.85, durationSec = 18.0) {
        const idx = this._scorchCursor;
        this._scorchCursor = (idx + 1) % MAX_SCORCH_DECALS;
        this._scorchAlive[idx] = 1;
        this._scorchAge[idx] = 0;
        this._scorchDuration[idx] = Math.max(4.0, durationSec);
        this._scorchLifeArr[idx] = 1.0;
        this._scorchEmberArr[idx] = 1.0;
        if (idx > this._scorchMaxIdx) this._scorchMaxIdx = idx;
        this._scorchDirty = true;

        this._scorchDummy.position.set(wx, wy + 0.025, wz);
        this._scorchDummy.rotation.set(0, this._rand() * Math.PI * 2, 0);
        const sc = Math.max(0.28, radius * 2.1);
        this._scorchDummy.scale.set(sc, 1, sc);
        this._scorchDummy.updateMatrix();
        this.scorchMesh.setMatrixAt(idx, this._scorchDummy.matrix);
        if (typeof this.scorchMesh.instanceMatrix.addUpdateRange === 'function') {
            this.scorchMesh.instanceMatrix.addUpdateRange(idx * 16, 16);
        }
        this.scorchMesh.instanceMatrix.needsUpdate = true;
        this.scorchMesh.count = this._scorchMaxIdx + 1;
        this.scorchMesh.visible = true;
    }

    pushFlashLight(wx, wy, wz, colorHex, intensity = 6.0, distance = 14.0, decaySec = 0.35) {
        if (this.pendingFlashLights.length < 12) {
            this.pendingFlashLights.push({ wx, wy, wz, colorHex, intensity, distance, decaySec });
        }
    }

    emitExplosion(wx, wy, wz, options) {
        return emitExplosion(this, wx, wy, wz, options);
    }

    emitMeleeClash(wx, wy, wz, options) {
        return emitMeleeClash(this, wx, wy, wz, options);
    }

    emitSpearThrust(wx, wy, wz, options) {
        return emitSpearThrust(this, wx, wy, wz, options);
    }

    emitBluntSmash(wx, wy, wz, options) {
        return emitBluntSmash(this, wx, wy, wz, options);
    }

    emitShieldImpact(wx, wy, wz, options) {
        return emitShieldImpact(this, wx, wy, wz, options);
    }

    emitCavalryCharge(wx, wy, wz, options) {
        return emitCavalryCharge(this, wx, wy, wz, options);
    }

    emitZombieBite(wx, wy, wz, options) {
        return emitZombieBite(this, wx, wy, wz, options);
    }

    emitBoulderImpact(wx, wy, wz, options) {
        return emitBoulderImpact(this, wx, wy, wz, options);
    }

    emitMuzzleFlash(wx, wy, wz, options) {
        return emitMuzzleFlash(this, wx, wy, wz, options);
    }

    /**
     * 3A 文明时代跃迁（ERA_ASCEND）补光与细腻热浪/星芒（主体奇观由 WebglVolumetricVfxLayer 的蓝图扫描 + 斜射圣光 + 3D 彩带 + 振翅白鸽承担，零圆点堆积！）
     */
    emitEraAscension(wx, wy, wz, { isSilicon = false } = {}) {
        for (let k = 0; k < 18; k += 1) {
            const ang = (k / 18) * Math.PI * 2 + this._rand() * 0.35;
            const ringR = 0.45 + (k % 5) * 0.28;
            this.additivePool.spawn({
                x: wx + Math.cos(ang) * ringR,
                y: wy + 0.25 + this._rand() * 0.75,
                z: wz + Math.sin(ang) * ringR,
                vx: -Math.sin(ang) * 0.65,
                vy: 1.85 + this._rand() * 2.15,
                vz: Math.cos(ang) * 0.65,
                gravity: -0.25,
                drag: 0.975,
                life: 1.05 + this._rand() * 0.85,
                sizeStart: 0.34 + this._rand() * 0.26,
                sizeEnd: 0.05,
                alpha: 0.94,
                colorStart: isSilicon ? 0xe0f2fe : 0xfffbeb,
                colorEnd: isSilicon ? 0x06b6d4 : 0xf59e0b,
                shape: k % 2 === 0 ? GPU_PARTICLE_SHAPES.STAR_SLASH : GPU_PARTICLE_SHAPES.SPARK_STREAK,
            });
        }
        this.pushFlashLight(wx, wy + 2.8, wz, isSilicon ? 0x22d3ee : 0xfde047, 13.5, 28.0, 1.45);
    }

    /**
     * 原始篝火持续火焰舌 + 升腾火星 + 轻烟
     */
    emitCampfirePulse(wx, wy, wz, scale = 1.0) {
        this.additivePool.spawn({
            x: wx + (this._rand() - 0.5) * 0.12 * scale,
            y: wy + 0.26 * scale,
            z: wz + (this._rand() - 0.5) * 0.12 * scale,
            vx: (this._rand() - 0.5) * 0.14,
            vy: (0.72 + this._rand() * 0.55) * scale,
            vz: (this._rand() - 0.5) * 0.14,
            drag: 0.95,
            life: 0.38 + this._rand() * 0.24,
            sizeStart: 0.48 * scale,
            sizeEnd: 0.14 * scale,
            alpha: 0.88,
            colorStart: 0xfef08a,
            colorEnd: 0xea580c,
            shape: GPU_PARTICLE_SHAPES.FLAME_TONGUE,
        });
        if (this._rand() < 0.55) {
            this.additivePool.spawn({
                x: wx + (this._rand() - 0.5) * 0.16 * scale,
                y: wy + 0.34 * scale,
                z: wz + (this._rand() - 0.5) * 0.16 * scale,
                vx: (this._rand() - 0.5) * 0.36 + 0.10,
                vy: (1.15 + this._rand() * 0.85) * scale,
                vz: (this._rand() - 0.5) * 0.36 - 0.06,
                drag: 0.97,
                life: 0.85 + this._rand() * 0.65,
                sizeStart: 0.16 * scale,
                sizeEnd: 0.04,
                alpha: 0.95,
                colorStart: 0xfde047,
                colorEnd: 0xf97316,
                shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            });
        }
        if (this._rand() < 0.42) {
            this.alphaPool.spawn({
                x: wx + (this._rand() - 0.5) * 0.12 * scale,
                y: wy + 0.52 * scale,
                z: wz + (this._rand() - 0.5) * 0.12 * scale,
                vx: 0.16 + (this._rand() - 0.5) * 0.14,
                vy: 0.62 * scale,
                vz: -0.09 + (this._rand() - 0.5) * 0.12,
                drag: 0.97,
                life: 1.55 + this._rand() * 0.85,
                sizeStart: 0.24 * scale,
                sizeEnd: 0.78 * scale,
                alpha: 0.26,
                colorStart: 0xd6d3d1,
                colorEnd: 0x94a3b8,
                shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
            });
        }
    }

    /**
     * 硅基时代光塔/节点持续上浮青金色全息数据光尘
     */
    emitSiliconMote(wx, wy, wz, scale = 1.0) {
        const ang = this._rand() * Math.PI * 2;
        const rad = (0.18 + this._rand() * 0.46) * scale;
        this.additivePool.spawn({
            x: wx + Math.cos(ang) * rad,
            y: wy + (0.25 + this._rand() * 0.55) * scale,
            z: wz + Math.sin(ang) * rad,
            vx: -Math.sin(ang) * 0.22,
            vy: (0.68 + this._rand() * 0.55) * scale,
            vz: Math.cos(ang) * 0.22,
            drag: 0.98,
            life: 1.15 + this._rand() * 0.8,
            sizeStart: 0.19 * scale,
            sizeEnd: 0.05,
            alpha: 0.86,
            colorStart: 0xa5f3fc,
            colorEnd: 0x06b6d4,
            shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
        });
    }

    /**
     * 行军/铁骑/坦克移动扬尘（紧贴地表柔和薄雾，极具沙盘重量感）
     */
    emitMovementDust(wx, wy, wz, { isHeavy = false, isHover = false } = {}) {
        if (isHover) {
            this.additivePool.spawn({
                x: wx + (this._rand() - 0.5) * 0.12,
                y: wy + 0.08,
                z: wz + (this._rand() - 0.5) * 0.12,
                vx: (this._rand() - 0.5) * 0.16,
                vy: 0.14,
                vz: (this._rand() - 0.5) * 0.16,
                drag: 0.94,
                life: 0.36 + this._rand() * 0.18,
                sizeStart: 0.22,
                sizeEnd: 0.44,
                alpha: 0.55,
                colorStart: 0x67e8f9,
                colorEnd: 0x0284c7,
                shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
            });
            return;
        }
        this.alphaPool.spawn({
            x: wx + (this._rand() - 0.5) * (isHeavy ? 0.18 : 0.08),
            y: wy + 0.04,
            z: wz + (this._rand() - 0.5) * (isHeavy ? 0.18 : 0.08),
            vx: (this._rand() - 0.5) * 0.22 + 0.06,
            vy: (isHeavy ? 0.28 : 0.16) + this._rand() * 0.10,
            vz: (this._rand() - 0.5) * 0.22,
            drag: 0.93,
            life: (isHeavy ? 0.82 : 0.54) + this._rand() * 0.28,
            sizeStart: isHeavy ? 0.26 : 0.16,
            sizeEnd: isHeavy ? 0.72 : 0.42,
            alpha: isHeavy ? 0.34 : 0.24,
            colorStart: 0xd4be9a,
            colorEnd: 0xa89270,
            shape: GPU_PARTICLE_SHAPES.DUST_WISP,
        });
    }

    /**
     * 飞行弹道连续烟迹/光尘（火炮榴弹、投石岩尘、硅基能量尾流）
     */
    emitProjectileTrail(wx, wy, wz, { isEnergy = false, isBoulder = false } = {}) {
        if (isEnergy) {
            this.additivePool.spawn({
                x: wx, y: wy, z: wz,
                vy: 0.05,
                drag: 0.94,
                life: 0.22,
                sizeStart: 0.26,
                sizeEnd: 0.05,
                alpha: 0.82,
                colorStart: 0x67e8f9,
                colorEnd: 0x0284c7,
                shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
            });
            return;
        }
        this.alphaPool.spawn({
            x: wx + (this._rand() - 0.5) * 0.04,
            y: wy + (this._rand() - 0.5) * 0.04,
            z: wz + (this._rand() - 0.5) * 0.04,
            vx: 0.08,
            vy: isBoulder ? -0.10 : 0.14,
            vz: -0.05,
            drag: 0.95,
            life: isBoulder ? 0.45 : 0.72,
            sizeStart: isBoulder ? 0.16 : 0.20,
            sizeEnd: isBoulder ? 0.42 : 0.62,
            alpha: isBoulder ? 0.26 : 0.36,
            colorStart: isBoulder ? 0xa8a29e : 0xe2e8f0,
            colorEnd: 0x64748b,
            shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
        });
    }

    /**
     * 导弹发动机连续高空凝结尾烟羽（精细细腻、轻微膨胀漂散，助推段附带炽热余焰点！）
     */
    emitMissileContrailPuff(wx, wy, wz, { isEnergy = false, isBooster = false } = {}) {
        this.alphaPool.spawn({
            x: wx + (this._rand() - 0.5) * 0.025,
            y: wy + (this._rand() - 0.5) * 0.025,
            z: wz + (this._rand() - 0.5) * 0.025,
            vx: 0.06 + (this._rand() - 0.5) * 0.05,
            vy: 0.06 + this._rand() * 0.06,
            vz: -0.04 + (this._rand() - 0.5) * 0.05,
            drag: 0.96,
            life: isBooster ? 1.35 : 1.05,
            sizeStart: isBooster ? 0.16 : 0.12,
            sizeEnd: isBooster ? 0.52 : 0.38,
            alpha: isBooster ? 0.52 : 0.40,
            colorStart: isEnergy ? 0xbae6fd : 0xf8fafc,
            colorEnd: isEnergy ? 0x38bdf8 : 0x94a3b8,
            shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
        });
        if (isBooster) {
            this.additivePool.spawn({
                x: wx, y: wy, z: wz,
                vy: 0.04,
                drag: 0.92,
                life: 0.16,
                sizeStart: 0.16,
                sizeEnd: 0.04,
                alpha: 0.88,
                colorStart: isEnergy ? 0xe0f2fe : 0xfffbeb,
                colorEnd: isEnergy ? 0x06b6d4 : 0xf97316,
                shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
            });
        }
    }

    /**
     * 工业烟囱与战火废墟升级为体积软烟粒子
     */
    emitChimneySmoke(wx, wy, wz, { isDarkFire = false, scale = 1.0 } = {}) {
        this.alphaPool.spawn({
            x: wx + (this._rand() - 0.5) * 0.08 * scale,
            y: wy,
            z: wz + (this._rand() - 0.5) * 0.08 * scale,
            vx: 0.24 + (this._rand() - 0.5) * 0.14,
            vy: (isDarkFire ? 0.78 : 0.64) * scale,
            vz: -0.14 + (this._rand() - 0.5) * 0.12,
            drag: 0.975,
            life: 1.85 + this._rand() * 0.95,
            sizeStart: 0.28 * scale,
            sizeEnd: (isDarkFire ? 1.15 : 0.92) * scale,
            alpha: isDarkFire ? 0.52 : 0.34,
            colorStart: isDarkFire ? 0x334155 : 0xe2e8f0,
            colorEnd: isDarkFire ? 0x0f172a : 0x94a3b8,
            shape: GPU_PARTICLE_SHAPES.SMOKE_PUFF,
        });
        if (isDarkFire && this._rand() < 0.45) {
            this.additivePool.spawn({
                x: wx + (this._rand() - 0.5) * 0.12 * scale,
                y: wy + 0.04,
                z: wz + (this._rand() - 0.5) * 0.12 * scale,
                vx: 0.16 + (this._rand() - 0.5) * 0.3,
                vy: 1.05 * scale,
                vz: -0.10 + (this._rand() - 0.5) * 0.3,
                drag: 0.96,
                life: 0.75 + this._rand() * 0.45,
                sizeStart: 0.17 * scale,
                sizeEnd: 0.04,
                alpha: 0.92,
                colorStart: 0xfb923c,
                colorEnd: 0xdc2626,
                shape: GPU_PARTICLE_SHAPES.SPARK_STREAK,
            });
        }
    }

    /**
     * 相机近景暖阳微尘大气浮粒（营造 3A 空气纵深感，低俯角放大时自动涌现）
     */
    emitAmbientSunMotes(dt, cameraCtrl, isDark = false) {
        if (!cameraCtrl) return;
        const dist = cameraCtrl.distance || 120;
        if (dist > 68) return;
        this._ambientAccum += dt * (dist < 34 ? 14 : 7);
        while (this._ambientAccum >= 1) {
            this._ambientAccum -= 1;
            const spread = Math.max(8, dist * 0.55);
            const wx = (cameraCtrl.targetX || 0) + (this._rand() - 0.5) * spread * 2;
            const wz = (cameraCtrl.targetZ || 0) + (this._rand() - 0.5) * spread * 1.4;
            const wy = 1.4 + this._rand() * 5.5;
            this.additivePool.spawn({
                x: wx, y: wy, z: wz,
                vx: 0.32 + (this._rand() - 0.5) * 0.25,
                vy: (this._rand() - 0.45) * 0.18,
                vz: -0.16 + (this._rand() - 0.5) * 0.22,
                drag: 0.995,
                life: 2.8 + this._rand() * 2.2,
                sizeStart: 0.11 + this._rand() * 0.08,
                sizeEnd: 0.08,
                alpha: isDark ? 0.36 : 0.28,
                colorStart: isDark ? 0x7dd3fc : 0xfef3c7,
                colorEnd: isDark ? 0x38bdf8 : 0xfde68a,
                shape: GPU_PARTICLE_SHAPES.SOFT_GLOW,
            });
        }
    }

    step({ dt = 0.016, elapsedSec = 0, pixelRatio = 1.5, cameraCtrl = null, isDark = false,
        isPaused = false, ambientMotes = true } = {}) {
        const effDt = isPaused ? 0 : Math.max(0, Math.min(0.06, dt));
        if (ambientMotes && !isPaused && cameraCtrl) {
            this.emitAmbientSunMotes(effDt, cameraCtrl, isDark);
        }

        const nAlpha = this.alphaPool.step(effDt, elapsedSec, pixelRatio);
        const nAdd = this.additivePool.step(effDt, elapsedSec, pixelRatio);
        this.renderedParticles = nAlpha + nAdd;

        // 推进地面焦黑弹坑余烬冷却与缓退（零弹坑或暂停且无新弹坑时 O(1) 跳过！）
        if ((this.activeScorches > 0 && effDt > 0) || this._scorchDirty) {
            let scorches = 0;
            let maxAliveIdx = -1;
            let dirtyScorch = this._scorchDirty;
            const limit = Math.min(MAX_SCORCH_DECALS - 1, this._scorchMaxIdx);
            for (let i = 0; i <= limit; i += 1) {
                if (!this._scorchAlive[i]) continue;
                if (effDt > 0) {
                    this._scorchAge[i] += effDt;
                    dirtyScorch = true;
                }
                const t = this._scorchAge[i] / Math.max(1, this._scorchDuration[i]);
                if (t >= 1) {
                    this._scorchAlive[i] = 0;
                    this._scorchLifeArr[i] = 0;
                    this._scorchEmberArr[i] = 0;
                    dirtyScorch = true;
                    continue;
                }
                // 前 2.2s 余烬暗红微亮，随后转为持久焦黑弹坑并最后 30% 柔滑淡出
                this._scorchEmberArr[i] = Math.max(0, 1 - this._scorchAge[i] / 2.2);
                this._scorchLifeArr[i] = t > 0.70 ? (1 - (t - 0.70) / 0.30) : 1.0;
                scorches += 1;
                maxAliveIdx = i;
            }
            this.activeScorches = scorches;
            this._scorchMaxIdx = maxAliveIdx;
            this._scorchDirty = false;
            const drawCount = maxAliveIdx + 1;
            this.scorchMesh.count = drawCount;
            this.scorchMesh.visible = scorches > 0;
            if (dirtyScorch && drawCount > 0) {
                if (typeof this._scorchLifeAttr.clearUpdateRanges === 'function') {
                    this._scorchLifeAttr.clearUpdateRanges();
                    this._scorchLifeAttr.addUpdateRange(0, drawCount);
                    this._scorchEmberAttr.clearUpdateRanges();
                    this._scorchEmberAttr.addUpdateRange(0, drawCount);
                }
                this._scorchLifeAttr.needsUpdate = true;
                this._scorchEmberAttr.needsUpdate = true;
            }
        }

        return this.renderedParticles;
    }

    consumeFlashLights() {
        if (this.pendingFlashLights.length === 0) return [];
        const out = this.pendingFlashLights;
        this.pendingFlashLights = [];
        return out;
    }

    clear() {
        this.alphaPool.clear();
        this.additivePool.clear();
        this._scorchAlive.fill(0);
        this._scorchLifeArr.fill(0);
        this._scorchEmberArr.fill(0);
        this._scorchLifeAttr.needsUpdate = true;
        this._scorchEmberAttr.needsUpdate = true;
        this.scorchMesh.count = 0;
        this.scorchMesh.visible = false;
        this._scorchDirty = false;
        this._scorchMaxIdx = -1;
        this.renderedParticles = 0;
        this.activeScorches = 0;
        this.pendingFlashLights = [];
    }

    dispose() {
        this.alphaPool.dispose();
        this.additivePool.dispose();
        this.scorchMesh.geometry?.dispose?.();
        this.scorchMesh.material?.dispose?.();
    }
}
