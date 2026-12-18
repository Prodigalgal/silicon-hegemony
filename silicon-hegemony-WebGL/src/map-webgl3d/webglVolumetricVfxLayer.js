/**
 * @file webglVolumetricVfxLayer.js
 * @description 100x 精细化 3A 真实游戏体积特效层（零圆形光环 / 零圆形点粒子 / 零 Canvas 依赖）：
 * 1. 3D fBM 顶点置换体积火球与翻卷蘑菇云（volumetricFireMesh / volumetricSmokeMesh）：黑体辐射白热→橙火→暗烬→受光炭黑硝烟，真实蘑菇云对流翻转；
 * 2. 不规则贴地翻滚冲击尘裙（dustSkirtMesh）：16 瓣噪声褶皱贴地气浪泥尘，彻底取代平面圆环；
 * 3. 3D 弯曲月牙金属刀光剑影（slashArcMesh）：沿斩击弧面扫描推进的锋利白钢刀锋 + 炽热金尾，彻底取代近战圆环；
 * 4. 炮口制退器定向 V 形焰锥（muzzleConeMesh）：带侧喷气孔的多翼立体火舌；
 * 5. 硅基时代分叉锯齿闪电电弧（lightningMesh）：多段折线分叉高压青白电弧；
 * 6. 重制版 ERA_ASCEND 文明跃迁史诗奇观（零黄圆环）：
 *    - 金色建筑蓝图线框扫描（blueprintScanMesh，八角晶格自下而上扫过主城）；
 *    - 6 道 28° 斜射丁达尔体积圣光束（godRayMesh）；
 *    - 36 条三轴翻飞 3D 金丝礼花彩带（confettiMesh）；
 *    - 12 只振翅盘旋 3D 白鸽 / Era 4 青色无人机群（doveMesh，顶点着色器真实拍翅）。
 */

import * as THREE from 'three';
import { spawnEraAscensionSpectacle, step } from './volumetric/volumetricEffectAnimation.js';
import {
    spawnBluntSmashVfx,
    spawnCavalryChargeVfx,
    spawnLightningBurst,
    spawnMeleeSlashArc,
    spawnMissileLaunchPlume,
    spawnMuzzleCone,
    spawnShieldBashVfx,
    spawnSpearThrustVfx,
    spawnZombieBiteVfx,
} from './volumetric/volumetricCombatEffects.js';
import {
    spawnBoulderImpact,
    spawnContactCloud,
    spawnFlakAirburst,
    spawnMissileImpactBlast,
    spawnMissileInterceptBlast,
    spawnSamAirburst,
    spawnVolumetricExplosion,
} from './volumetric/volumetricImpactEffects.js';
import { initMeshes } from './volumetric/volumetricEffectResources.js';

export class WebglVolumetricVfxLayer {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'sandtable-volumetric-vfx';
        this.group.visible = false;
        this.dummy = new THREE.Object3D();
        this.tmpColor = new THREE.Color();
        this._rng = 202607;
        this._spawnStamp = 0;
        this._lastPausedStamp = -1;

        this.fireballs = [];
        this.smokeVolumes = [];
        this.dustSkirts = [];
        this.slashArcs = [];
        this.spearThrusts = [];
        this.shieldWaves = [];
        this.muzzleCones = [];
        this.lightningArcs = [];
        this.ascendSpectacles = [];

        this.renderedCount = 0;
        this._initMeshes();
    }

    _rand() {
        this._spawnStamp += 1;
        this._rng = (Math.imul(this._rng, 1664525) + 1013904223) >>> 0;
        return this._rng / 4294967296;
    }

    _initMeshes() {
        return initMeshes(this);
    }

    spawnVolumetricExplosion(wx, wy, wz, options) {
        return spawnVolumetricExplosion(this, wx, wy, wz, options);
    }

    spawnBoulderImpact(wx, wy, wz, options) {
        return spawnBoulderImpact(this, wx, wy, wz, options);
    }

    spawnContactCloud(wx, wy, wz, options) {
        return spawnContactCloud(this, wx, wy, wz, options);
    }

    spawnMissileLaunchPlume(wx, wy, wz, options) {
        return spawnMissileLaunchPlume(this, wx, wy, wz, options);
    }

    spawnMissileImpactBlast(wx, wy, wz, options) {
        return spawnMissileImpactBlast(this, wx, wy, wz, options);
    }

    spawnMissileInterceptBlast(wx, wy, wz, options) {
        return spawnMissileInterceptBlast(this, wx, wy, wz, options);
    }

    spawnFlakAirburst(wx, wy, wz, options) {
        return spawnFlakAirburst(this, wx, wy, wz, options);
    }

    spawnSamAirburst(wx, wy, wz, options) {
        return spawnSamAirburst(this, wx, wy, wz, options);
    }

    spawnMeleeSlashArc(wx, wy, wz, options) {
        return spawnMeleeSlashArc(this, wx, wy, wz, options);
    }

    spawnSpearThrustVfx(wx, wy, wz, options) {
        return spawnSpearThrustVfx(this, wx, wy, wz, options);
    }

    spawnBluntSmashVfx(wx, wy, wz, options) {
        return spawnBluntSmashVfx(this, wx, wy, wz, options);
    }

    spawnShieldBashVfx(wx, wy, wz, options) {
        return spawnShieldBashVfx(this, wx, wy, wz, options);
    }

    spawnCavalryChargeVfx(wx, wy, wz, options) {
        return spawnCavalryChargeVfx(this, wx, wy, wz, options);
    }

    spawnZombieBiteVfx(wx, wy, wz, options) {
        return spawnZombieBiteVfx(this, wx, wy, wz, options);
    }

    spawnMuzzleCone(wx, wy, wz, options) {
        return spawnMuzzleCone(this, wx, wy, wz, options);
    }

    spawnLightningBurst(wx, wy, wz, options) {
        return spawnLightningBurst(this, wx, wy, wz, options);
    }

    spawnEraAscensionSpectacle(wx, wy, wz, options) {
        return spawnEraAscensionSpectacle(this, wx, wy, wz, options);
    }

    step(dt, elapsedSec, isPaused) {
        return step(this, dt, elapsedSec, isPaused);
    }

    clear() {
        this._spawnStamp += 1;
        this._lastPausedStamp = -1;
        this.fireballs.length = 0;
        this.smokeVolumes.length = 0;
        this.dustSkirts.length = 0;
        this.slashArcs.length = 0;
        this.spearThrusts.length = 0;
        this.shieldWaves.length = 0;
        this.muzzleCones.length = 0;
        this.lightningArcs.length = 0;
        this.ascendSpectacles.length = 0;
        this.step(0, 0, true);
    }

    dispose() {
        const disposedMats = new Set();
        [
            this.volumetricFireMesh,
            this.volumetricSmokeMesh,
            this.dustSkirtMesh,
            this.slashArcMesh,
            this.spearThrustMesh,
            this.shieldWaveMesh,
            this.muzzleConeMesh,
            this.lightningMesh,
            this.blueprintScanMesh,
            this.godRayMesh,
            this.confettiMesh,
            this.doveMesh,
        ].forEach((m) => {
            m?.geometry?.dispose?.();
            if (m?.material && !disposedMats.has(m.material)) {
                disposedMats.add(m.material);
                m.material.dispose?.();
            }
        });
    }
}
