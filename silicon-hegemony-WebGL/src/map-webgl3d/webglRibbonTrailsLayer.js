/**
 * @file webglRibbonTrailsLayer.js
 * @description 100x 精细化 3A 真实 3D 弹道锥形丝带拖尾 + 物理弹跳碎石弹片 + 速度拉伸火星飞针 + 3D 抛物实体补给箱渲染层：
 * - 零圆形点粒子 / 零圆形光环 / 零 Canvas 依赖，全程仅 4 个 DrawCalls！
 * 1. ribbonMesh：为所有在途箭矢/巨石/炮弹/穿甲弹/防空导弹/硅基光束构建 6 节连续锥形 3D 丝带拖尾（头亮宽、尾渐细羽化）；
 * 2. debrisMesh（320 槽位）：真实重力+地面反弹+三轴翻滚的 3D 土块、碎石、木屑与装甲弹片；
 * 3. sparkNeedleMesh（420 槽位）：严格沿 3D 速度向量拉伸的菱形炽热金属火星针，呈现真实焊花与跳弹金属拉丝质感；
 * 4. 卸货散落箱由刚体模块求解，碰到地图地形后可以弹跳、滚动或停稳。
 */

import * as THREE from 'three';
import {
    MAX_PROJECTILES,
    PROJECTILE_KINDS,
} from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { getDefaultArtAssetRegistry } from '../assets/index.js';
import {
    LAND_SEAM_BASE_Y,
    commitInstancedRange,
    planeXToWorldX,
    planeYToWorldZ,
} from './webglSandtableLayout.js';
import { computeProjectileWorldY } from './webglProjectilesLayer.js';
import { COMBAT_VFX_PROFILES, resolveCombatVfxBudget } from './webglProjectileImpactEffects.js';
import { SupplyCrateEffects } from './physics/supplyCrateEffects.js';
import { DebrisDynamics } from './physics/debrisDynamics.js';

const ALTITUDE_WORLD_SCALE = 88;
const TRAIL_NODES = 16; // 升级至 16 节连续长轨迹：导弹呈现丝滑弯曲双层尾烟带，普通子弹保持纤细短矢
const MAX_TRACKED_TRAILS = 200;
const MAX_DEBRIS = 320;
const MAX_SPARK_NEEDLES = 420;

const DEBRIS_PAL_WOOD = [0x8b5a2b, 0x6b3f1a, 0xa87643, 0x9ca3af];
const DEBRIS_PAL_BLOOD = [0x991b1b, 0x7f1d1d, 0x78716c, 0x57534e];
const DEBRIS_PAL_MELEE = [0x92400e, 0x78716c, 0xa8a29e];
const DEBRIS_PAL_STONE = [0x8c8279, 0x6b635b, 0xa8a29e, 0x57534e, 0x78716c];
const DEBRIS_PAL_ENERGY = [0x0ea5e9, 0x334155, 0x67e8f9];
const DEBRIS_PAL_DEFAULT = [0x57534e, 0x78716c, 0x44403c, 0x854d0e, 0x292524];
const MISSILE_POW_LUT = new Float32Array(TRAIL_NODES + 1);
for (let k = 0; k <= TRAIL_NODES; k += 1) {
    MISSILE_POW_LUT[k] = Math.pow(k / TRAIL_NODES, 1.35);
}

const RIBBON_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;

void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RIBBON_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;

void main() {
    if (vAlpha <= 0.01) discard;
    gl_FragColor = vec4(vColor * vAlpha * 1.15, vAlpha);
}
`;

function createSparkNeedleGeometry() {
    // 尖锐精致微缩菱形火花针（尺寸缩小 ~36%，精致锐利！）
    const geo = new THREE.OctahedronGeometry(0.014, 0);
    geo.scale(0.55, 0.55, 4.2);
    return geo;
}

function createDebrisChunkGeometry() {
    // 紧凑微缩不规则多面岩石/弹片块（尺寸缩小 ~35%）
    const geo = new THREE.DodecahedronGeometry(0.034, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const f = 0.78 + ((i * 37) % 11) * 0.045;
        pos.setXYZ(i, x * f * 1.15, y * f * 0.78, z * f * 1.05);
    }
    geo.computeVertexNormals();
    return geo;
}

function makeInst(geo, mat, maxCount, renderOrder = 9) {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.renderOrder = renderOrder;
    m.count = 0;
    return m;
}

export class WebglRibbonTrailsLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-ribbons-and-debris';
        this.dummy = new THREE.Object3D();
        this.tmpColor = new THREE.Color();
        this.tmpTailColor = new THREE.Color();
        this.tmpDir = new THREE.Vector3();
        this.tmpQuat = new THREE.Quaternion();
        this.tmpForward = new THREE.Vector3(0, 0, 1);
        this._rng = 900137;

        // 每个弹道槽位历史环形节点缓存（零 GC；绑定 projId 防槽位复用拖影折弯！）
        this._histCount = new Uint8Array(MAX_PROJECTILES);
        this._histHead = new Uint8Array(MAX_PROJECTILES);
        this._histProjId = new Int32Array(MAX_PROJECTILES);
        this._histBounceCount = new Uint8Array(MAX_PROJECTILES);
        this._histX = new Float32Array(MAX_PROJECTILES * TRAIL_NODES);
        this._histY = new Float32Array(MAX_PROJECTILES * TRAIL_NODES);
        this._histZ = new Float32Array(MAX_PROJECTILES * TRAIL_NODES);
        this._histLastAge = new Float32Array(MAX_PROJECTILES);

        this.debrisDynamics = new DebrisDynamics(MAX_DEBRIS);

        // 420 速度拉伸火星飞针池
        this._spAlive = new Uint8Array(MAX_SPARK_NEEDLES);
        this._spCursor = 0;
        this._spX = new Float32Array(MAX_SPARK_NEEDLES);
        this._spY = new Float32Array(MAX_SPARK_NEEDLES);
        this._spZ = new Float32Array(MAX_SPARK_NEEDLES);
        this._spVx = new Float32Array(MAX_SPARK_NEEDLES);
        this._spVy = new Float32Array(MAX_SPARK_NEEDLES);
        this._spVz = new Float32Array(MAX_SPARK_NEEDLES);
        this._spGroundY = new Float32Array(MAX_SPARK_NEEDLES);
        this._spAge = new Float32Array(MAX_SPARK_NEEDLES);
        this._spLife = new Float32Array(MAX_SPARK_NEEDLES);
        this._spColorHex = new Uint32Array(MAX_SPARK_NEEDLES);

        // 48 抛物飞行的 3D 实体补给箱/粮袋
        this.supplyCrates = new SupplyCrateEffects();

        this.renderedRibbons = 0;
        this.renderedDebris = 0;
        this.renderedSparks = 0;
        this.renderedSupplyDrops = 0;
        this._spActiveCount = 0;
        this._ribVertCursor = 0;
        this.combatVfxBudget = COMBAT_VFX_PROFILES.medium;

        this._initMeshes();
    }

    _pushTri(ax, ay, az, aa, bx, by, bz, ba, cx, cy, cz, ca, rc, gc, bc) {
        let vc = this._ribVertCursor;
        if (vc + 3 > this._maxRibVerts) return;
        const rp = this._ribPos;
        const rcol = this._ribCol;
        const ra = this._ribAlpha;
        let o = vc * 3;
        rp[o] = ax; rp[o + 1] = ay; rp[o + 2] = az;
        rcol[o] = rc; rcol[o + 1] = gc; rcol[o + 2] = bc;
        ra[vc] = aa;
        vc += 1;

        o = vc * 3;
        rp[o] = bx; rp[o + 1] = by; rp[o + 2] = bz;
        rcol[o] = rc; rcol[o + 1] = gc; rcol[o + 2] = bc;
        ra[vc] = ba;
        vc += 1;

        o = vc * 3;
        rp[o] = cx; rp[o + 1] = cy; rp[o + 2] = cz;
        rcol[o] = rc; rcol[o + 1] = gc; rcol[o + 2] = bc;
        ra[vc] = ca;
        this._ribVertCursor = vc + 1;
    }

    _rand() {
        this._rng = (Math.imul(this._rng, 1664525) + 1013904223) >>> 0;
        return this._rng / 4294967296;
    }

    _initMeshes() {
        // 1. 动态 3D 弹道锥形丝带几何体（预留额外 1.4x 顶点空间以支持导弹双层：外层膨胀尾烟带 + 内层炽热喷焰芯！）
        const maxSegs = Math.ceil(MAX_TRACKED_TRAILS * (TRAIL_NODES - 1) * 1.4);
        const maxVerts = maxSegs * 6 * 2;
        this._maxRibVerts = maxVerts;
        this._ribPos = new Float32Array(maxVerts * 3);
        this._ribCol = new Float32Array(maxVerts * 3);
        this._ribAlpha = new Float32Array(maxVerts);

        const ribGeo = new THREE.BufferGeometry();
        this._ribPosAttr = new THREE.BufferAttribute(this._ribPos, 3);
        this._ribColAttr = new THREE.BufferAttribute(this._ribCol, 3);
        this._ribAlphaAttr = new THREE.BufferAttribute(this._ribAlpha, 1);
        this._ribPosAttr.setUsage(THREE.DynamicDrawUsage);
        this._ribColAttr.setUsage(THREE.DynamicDrawUsage);
        this._ribAlphaAttr.setUsage(THREE.DynamicDrawUsage);
        ribGeo.setAttribute('position', this._ribPosAttr);
        ribGeo.setAttribute('aColor', this._ribColAttr);
        ribGeo.setAttribute('aAlpha', this._ribAlphaAttr);
        ribGeo.setDrawRange(0, 0);

        const ribMat = new THREE.ShaderMaterial({
            vertexShader: RIBBON_VERT,
            fragmentShader: RIBBON_FRAG,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
        });
        this.ribbonMesh = new THREE.Mesh(ribGeo, ribMat);
        this.ribbonMesh.frustumCulled = false;
        this.ribbonMesh.renderOrder = 9;
        this.ribbonMesh.visible = false;

        // 2. 320 物理弹跳碎石/木屑/装甲弹片
        const debrisGeo = createDebrisChunkGeometry();
        const debrisMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.84,
            metalness: 0.16,
            flatShading: true,
        });
        this.debrisMesh = makeInst(debrisGeo, debrisMat, MAX_DEBRIS, 8);

        // 3. 420 速度拉伸金属火星飞针
        const sparkGeo = createSparkNeedleGeometry();
        const sparkMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.96,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        this.sparkNeedleMesh = makeInst(sparkGeo, sparkMat, MAX_SPARK_NEEDLES, 10);

        this.group.add(this.ribbonMesh, this.debrisMesh, this.sparkNeedleMesh, this.supplyCrates.mesh);
    }

    /**
     * 喷射物理 3D 弹跳土块/碎石/木屑/装甲弹片 + 速度拉伸金属火星飞针！
     */
    spawnDebrisAndSparks(wx, wy, wz, {
        debrisCount = 10,
        sparkCount = 14,
        scale = 1.0,
        isEnergy = false,
        isMelee = false,
        isStone = false,
        isWood = false,
        isBlood = false,
        dirX = 0,
        dirZ = 0,
        combatVfxBudget = null,
    } = {}) {
        const budget = combatVfxBudget || this.combatVfxBudget || COMBAT_VFX_PROFILES.medium;
        if (!budget.enabled) return;

        const scaledDebris = debrisCount > 0 && budget.maxDebrisPerEvent > 0 && budget.debrisScale > 0
            ? Math.min(budget.maxDebrisPerEvent, Math.max(1, Math.round(debrisCount * budget.debrisScale)))
            : 0;
        const activeDebris = this.debrisDynamics.world?.bodies?.size ?? 0;
        const finalDebrisCount = Math.min(scaledDebris, Math.max(0, budget.maxActiveDebris - activeDebris));

        const sparkPoolCap = Math.max(0, Math.min(MAX_SPARK_NEEDLES, budget.maxActiveSparks));
        const finalSparkCount = sparkCount > 0 && sparkPoolCap > 0 && budget.maxSparksPerEvent > 0 && budget.sparkScale > 0
            ? Math.min(budget.maxSparksPerEvent, Math.max(1, Math.round(sparkCount * budget.sparkScale)))
            : 0;
        if (finalDebrisCount <= 0 && finalSparkCount <= 0) return;

        const isCloseCombat = isMelee || isWood || isBlood;
        const sc = Math.max(isCloseCombat ? 0.20 : 0.45, Math.min(2.2, scale));
        const speedMul = budget.speedScale;
        const lifeMul = budget.lifeScale;
        const spinMul = budget.allowTumbleAndFlicker ? 1 : 0.25;
        const hasDir = Math.hypot(dirX, dirZ) > 0.1;
        const baseAng = hasDir ? Math.atan2(dirZ, dirX) : 0;
        const debrisPalette = isStone
            ? DEBRIS_PAL_STONE
            : (isWood
                ? DEBRIS_PAL_WOOD
                : (isBlood
                    ? DEBRIS_PAL_BLOOD
                    : (isMelee
                        ? DEBRIS_PAL_MELEE
                        : (isEnergy ? DEBRIS_PAL_ENERGY : DEBRIS_PAL_DEFAULT))));

        for (let k = 0; k < finalDebrisCount; k += 1) {
            const ang = hasDir ? baseAng + (this._rand() - 0.5) * 1.65 : this._rand() * Math.PI * 2;
            const speed = (0.95 + this._rand() * 2.45) * sc * speedMul;
            this.debrisDynamics.add({
                x: wx + Math.cos(ang) * 0.05 * sc, y: wy + (isCloseCombat ? 0.06 : 0.12), z: wz + Math.sin(ang) * 0.05 * sc,
                vx: Math.cos(ang) * speed, vy: (1.5 + this._rand() * 2.7) * sc * speedMul, vz: Math.sin(ang) * speed,
                spin: this._rand() * 6 * spinMul, life: ((isCloseCombat ? 0.40 : 0.85) + this._rand() * 0.65) * lifeMul,
                scale: (isCloseCombat ? 0.34 + this._rand() * 0.32 : 0.62 + this._rand() * 0.85) * sc,
                color: debrisPalette[k % debrisPalette.length],
            });
        }

        for (let k = 0; k < finalSparkCount; k += 1) {
            const idx = this._spCursor % sparkPoolCap;
            this._spCursor = (idx + 1) % sparkPoolCap;
            const ang = hasDir
                ? (baseAng + (this._rand() - 0.5) * 1.45)
                : (this._rand() * Math.PI * 2);
            const spd = (isCloseCombat ? (1.1 + this._rand() * 2.1) : (1.6 + this._rand() * 3.6)) * sc * speedMul;
            if (!this._spAlive[idx]) this._spActiveCount += 1;
            this._spAlive[idx] = 1;
            this._spX[idx] = wx;
            this._spY[idx] = wy + (isCloseCombat ? 0.11 : 0.14);
            this._spZ[idx] = wz;
            this._spVx[idx] = Math.cos(ang) * spd;
            this._spVy[idx] = (isCloseCombat ? (1.2 + this._rand() * 1.9) : (1.8 + this._rand() * 3.2)) * sc * speedMul;
            this._spVz[idx] = Math.sin(ang) * spd;
            this._spGroundY[idx] = wy + 0.02;
            this._spAge[idx] = 0;
            this._spLife[idx] = ((isCloseCombat ? 0.15 : 0.42) + this._rand() * (isCloseCombat ? 0.16 : 0.34)) * lifeMul;
            this._spColorHex[idx] = isEnergy
                ? (k % 2 === 0 ? 0xe0f2fe : 0x06b6d4)
                : (isBlood
                    ? (k % 2 === 0 ? 0xdc2626 : 0xfbbf24)
                    : (k % 3 === 0 ? 0xfffbeb : (k % 3 === 1 ? 0xfde047 : 0xf97316)));
        }
    }

    /**
     * 抛投 3D 实体补给弹药箱/粮袋（彻底取代绿色补给圆环！）。
     */
    spawnSupplyDrop(fromWx, fromWy, fromWz, toWx, toWy, toWz, { kind = 'ammo', yaw, releaseMetres } = {}) {
        this.supplyCrates.spawn([fromWx, fromWy, fromWz], [toWx, toWy, toWz], {
            kind, yaw: yaw ?? this._rand() * Math.PI * 2, releaseMetres: releaseMetres ?? 1.15,
        });
    }

    _releaseCombatEffects() {
        this._histCount.fill(0);
        this._histBounceCount.fill(0);
        this.debrisDynamics.clear();
        this._spAlive.fill(0);
        this._spActiveCount = 0;
        this._ribVertCursor = 0;
        this.ribbonMesh.geometry.setDrawRange(0, 0);
        this.ribbonMesh.visible = false;
        this.debrisMesh.count = 0;
        this.debrisMesh.visible = false;
        this.sparkNeedleMesh.count = 0;
        this.sparkNeedleMesh.visible = false;
        this.renderedRibbons = 0;
        this.renderedDebris = 0;
        this.renderedSparks = 0;
    }

    /**
     * 更新所有在途弹道的 3D 锥形丝带轨迹 + 消费 sim.pendingSupplyDrops + 步进 320 碎石与 420 火星飞针。
     */
    syncAndStep({
        battlefieldSim = null,
        sampleSurfaceElev = null,
        projectilesLayer = null,
        dt = 0.016,
        isPaused = false,
        vfxQuality = undefined,
        reducedMotion = undefined,
        presentationProfile = null,
    } = {}) {
        const budget = (vfxQuality !== undefined || reducedMotion !== undefined || presentationProfile !== null)
            ? resolveCombatVfxBudget({ vfxQuality, reducedMotion, presentationProfile })
            : (projectilesLayer?.combatVfxBudget || resolveCombatVfxBudget());
        this.combatVfxBudget = budget;
        const effDt = isPaused ? 0 : Math.max(0, Math.min(0.06, dt));
        const pool = battlefieldSim?.projectiles || null;
        const hasPendingDrops = Array.isArray(battlefieldSim?.pendingSupplyDrops) && battlefieldSim.pendingSupplyDrops.length > 0;

        // 1. 消费来自后勤车队/贸易商队的实体补给抛投队列
        if (hasPendingDrops) {
            const drops = battlefieldSim.pendingSupplyDrops;
            for (let di = 0; di < drops.length; di += 1) {
                const drop = drops[di];
                if (!drop) continue;
                const e0 = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(drop.fromX, drop.fromY) : LAND_SEAM_BASE_Y;
                const e1 = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(drop.toX, drop.toY) : LAND_SEAM_BASE_Y;
                this.spawnSupplyDrop(
                    planeXToWorldX(drop.fromX), e0, planeYToWorldZ(drop.fromY),
                    planeXToWorldX(drop.toX), e1, planeYToWorldZ(drop.toY),
                    { kind: drop.kind || 'ammo', releaseMetres: drop.releaseMetres, yaw: drop.yaw },
                );
            }
            drops.length = 0;
        }

        if (!budget.enabled) {
            if (
                this.renderedRibbons > 0
                || this.renderedDebris > 0
                || this.renderedSparks > 0
                || this._spActiveCount > 0
                || this.debrisDynamics.world
                || this.ribbonMesh.visible
            ) {
                this._releaseCombatEffects();
            }
            const dropN = this.supplyCrates.step(effDt, sampleSurfaceElev);
            this.renderedSupplyDrops = dropN;
            this.group.visible = dropN > 0;
            return dropN;
        }

        const maxTrackedTrails = Math.min(MAX_TRACKED_TRAILS, budget.maxTrackedTrails);
        const ribbonNodesCap = Math.min(TRAIL_NODES, budget.ribbonNodesCap);

        // 2. 更新在途弹道历史点并构建 3D 锥形丝带顶点缓冲（仅按实际顶点数局部上传 GPU，带宽直降 35x~90x！）
        this._ribVertCursor = 0;
        let ribCount = 0;
        const projWX = projectilesLayer?._projWorldX || null;
        const projWY = projectilesLayer?._projWorldY || null;
        const projWZ = projectilesLayer?._projWorldZ || null;
        const projStamp = projectilesLayer?._projWorldStamp || null;
        const frameStamp = projectilesLayer?._frameStamp ?? -1;

        if (budget.allowRibbons && maxTrackedTrails > 0 && ribbonNodesCap >= 2 && pool && pool.activeCount > 0) {
            const useActive = Boolean(pool.activeSlots && pool.activeCount >= 0);
            const pLen = useActive ? pool.activeCount : pool.maxProjectiles;
            for (let pi = 0; pi < pLen; pi += 1) {
                const i = useActive ? pool.activeSlots[pi] : pi;
                if (!pool.alive[i]) {
                    this._histCount[i] = 0;
                    this._histProjId[i] = 0;
                    this._histBounceCount[i] = 0;
                    continue;
                }
                const curAge = pool.ageSec[i] || 0;
                const curPid = pool.projId ? pool.projId[i] : 0;
                if (curAge + 0.01 < this._histLastAge[i] || (curPid !== 0 && curPid !== this._histProjId[i])) {
                    this._histCount[i] = 0;
                    this._histBounceCount[i] = 0;
                }
                this._histLastAge[i] = curAge;
                this._histProjId[i] = curPid;

                let wx;
                let wy;
                let wz;
                const px = pool.x[i];
                const py = pool.y[i];
                if (projStamp && projStamp[i] === frameStamp) {
                    wx = projWX[i];
                    wy = projWY[i];
                    wz = projWZ[i];
                } else {
                    const pz = Math.max(0.001, pool.z[i] || 0.003);
                    wx = planeXToWorldX(px);
                    wz = planeYToWorldZ(py);
                    wy = computeProjectileWorldY(pool, i, px, py, pz, sampleSurfaceElev);
                }

                const baseOff = i * TRAIL_NODES;
                const ricochetCount = pool.ricochetCount ? pool.ricochetCount[i] : 0;
                const hasNewBounce = ricochetCount > this._histBounceCount[i]
                    && Number.isFinite(pool.lastBounceX?.[i])
                    && Number.isFinite(pool.lastBounceY?.[i]);
                if (hasNewBounce) {
                    const bx = pool.lastBounceX[i];
                    const by = pool.lastBounceY[i];
                    const bz = Math.max(0, pool.lastBounceZ?.[i] || 0);
                    const bwx = planeXToWorldX(bx);
                    const bwz = planeYToWorldZ(by);
                    const bSurf = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(bx, by) : LAND_SEAM_BASE_Y;
                    const bwy = Math.max(bSurf + 0.015, bSurf + bz * ALTITUDE_WORLD_SCALE);
                    if (this._histCount[i] === 0) {
                        this._histHead[i] = 0;
                        this._histCount[i] = 1;
                        this._histX[baseOff] = bwx;
                        this._histY[baseOff] = bwy;
                        this._histZ[baseOff] = bwz;
                    } else {
                        const nextH = (this._histHead[i] + 1) % TRAIL_NODES;
                        this._histHead[i] = nextH;
                        this._histX[baseOff + nextH] = bwx;
                        this._histY[baseOff + nextH] = bwy;
                        this._histZ[baseOff + nextH] = bwz;
                        if (this._histCount[i] < TRAIL_NODES) this._histCount[i] += 1;
                    }
                    this._histBounceCount[i] = ricochetCount;
                }
                if (this._histCount[i] === 0) {
                    const vx = pool.vx?.[i] || 0;
                    const vy = pool.vy?.[i] || 0;
                    const vz = pool.vz?.[i] || 0;
                    const socket = projectilesLayer?.launchPoses?.events.get(pool.launches?.[i]);
                    // Isolated asset previews have no source model or previous frame.
                    const event = pool.launches?.[i];
                    const hasSource = event && (event.unitIndex >= 0 || event.siteId != null || event.sortieId != null);
                    const history = hasSource ? Math.min(0.055, curAge) : 0.055;
                    const twx = socket?.x ?? planeXToWorldX(px - vx * history);
                    const twz = socket?.z ?? planeYToWorldZ(py - vy * history);
                    const twy = socket?.y ?? Math.max(LAND_SEAM_BASE_Y + 0.06, wy - vz * history * ALTITUDE_WORLD_SCALE);
                    const backLen2 = (wx - twx) * (wx - twx) + (wy - twy) * (wy - twy) + (wz - twz) * (wz - twz);
                    if (backLen2 >= 0.0004) {
                        this._histX[baseOff] = twx;
                        this._histY[baseOff] = twy;
                        this._histZ[baseOff] = twz;
                        this._histX[baseOff + 1] = wx;
                        this._histY[baseOff + 1] = wy;
                        this._histZ[baseOff + 1] = wz;
                        this._histHead[i] = 1;
                        this._histCount[i] = 2;
                    } else {
                        this._histHead[i] = 0;
                        this._histCount[i] = 1;
                        this._histX[baseOff] = wx;
                        this._histY[baseOff] = wy;
                        this._histZ[baseOff] = wz;
                    }
                } else if (!isPaused) {
                    const prevSlot = baseOff + this._histHead[i];
                    const mdx = wx - this._histX[prevSlot];
                    const mdy = wy - this._histY[prevSlot];
                    const mdz = wz - this._histZ[prevSlot];
                    const moved2 = mdx * mdx + mdy * mdy + mdz * mdz;
                    if (moved2 > 9.0) {
                        this._histHead[i] = 0;
                        this._histCount[i] = 1;
                        this._histX[baseOff] = wx;
                        this._histY[baseOff] = wy;
                        this._histZ[baseOff] = wz;
                    } else if (moved2 >= 0.0025) {
                        const nextH = (this._histHead[i] + 1) % TRAIL_NODES;
                        this._histHead[i] = nextH;
                        this._histX[baseOff + nextH] = wx;
                        this._histY[baseOff + nextH] = wy;
                        this._histZ[baseOff + nextH] = wz;
                        if (this._histCount[i] < TRAIL_NODES) this._histCount[i] += 1;
                    }
                }

                const cnt = this._histCount[i];
                if (cnt < 2 || ribCount >= maxTrackedTrails) continue;

                const pk = pool.kind[i];
                const wStyle = pool.weaponStyle ? pool.weaponStyle[i] : 0;
                const isEnergyMs = Boolean(pool.isEnergyFlag && pool.isEnergyFlag[i] === 1)
                    || pk === PROJECTILE_KINDS.ENERGY_BEAM
                    || pk === PROJECTILE_KINDS.AA_LASER;
                const vis = this.assetRegistry.getProjectileVisualProfile(wStyle, pk, isEnergyMs);
                const rib = vis?.ribbon || null;
                const isMissile = vis?.meshKind === 'tactical_missile'
                    || vis?.meshKind === 'sam_missile'
                    || pk === PROJECTILE_KINDS.AA_MISSILE
                    || pk === PROJECTILE_KINDS.DRONE_MISSILE
                    || Boolean(pool.isMissile && pool.isMissile[i] === 1);
                const isDoubleLayer = budget.allowDoubleLayerRibbon && (isMissile || Boolean(rib?.doubleLayer));
                this.tmpColor.setHex(rib?.headColorHex ?? (isEnergyMs ? 0x67e8f9 : 0xfef08a));
                this.tmpTailColor.setHex(rib?.tailColorHex ?? (isEnergyMs ? 0x06b6d4 : 0xf97316));
                const headR = this.tmpColor.r;
                const headG = this.tmpColor.g;
                const headB = this.tmpColor.b;
                const tailR = this.tmpTailColor.r;
                const tailG = this.tmpTailColor.g;
                const tailB = this.tmpTailColor.b;
                const baseW = rib?.width ?? 0.012;
                const peakA = ricochetCount > 0 ? Math.min(0.95, (rib?.opacity ?? 0.56) * 1.25) : (rib?.opacity ?? 0.56);
                const rawMaxNodes = isMissile
                    ? TRAIL_NODES
                    : (ricochetCount > 0
                        ? 8
                        : (pk === PROJECTILE_KINDS.AT_ROCKET
                            ? 9
                            : (isDoubleLayer ? 7 : (pk === PROJECTILE_KINDS.SNIPER_ROUND || pk === PROJECTILE_KINDS.AA_LASER || pk === PROJECTILE_KINDS.BOULDER ? 6 : 5))));
                const maxNodesUse = Math.min(ribbonNodesCap, rawMaxNodes);

                const useCnt = Math.min(cnt, maxNodesUse);
                const headIdx = this._histHead[i];
                const invSegs = 1 / (useCnt - 1);

                for (let s = 0; s < useCnt - 1; s += 1) {
                    const idx0 = baseOff + ((headIdx - s + TRAIL_NODES) & 15);
                    const idx1 = baseOff + ((headIdx - s - 1 + TRAIL_NODES) & 15);
                    const x0 = this._histX[idx0]; const y0 = this._histY[idx0]; const z0 = this._histZ[idx0];
                    const x1 = this._histX[idx1]; const y1 = this._histY[idx1]; const z1 = this._histZ[idx1];
                    const dx = x0 - x1;
                    const dy = y0 - y1;
                    const dz = z0 - z1;
                    if (dx * dx + dy * dy + dz * dz < 1e-8) continue;

                    const t0 = 1.0 - s * invSegs;
                    const t1 = 1.0 - (s + 1) * invSegs;
                    const midT = (t0 + t1) * 0.5;
                    const rCol = tailR + (headR - tailR) * midT;
                    const gCol = tailG + (headG - tailG) * midT;
                    const bCol = tailB + (headB - tailB) * midT;
                    const w0 = (isMissile || rib?.smokeLike) ? baseW * (0.72 + (1.0 - t0) * 1.12) : baseW * t0;
                    const w1 = (isMissile || rib?.smokeLike) ? baseW * (0.72 + (1.0 - t1) * 1.12) : baseW * t1;
                    const a0 = peakA * (isMissile ? MISSILE_POW_LUT[(t0 * TRAIL_NODES + 0.5) | 0] : (t0 * t0));
                    const a1 = peakA * (isMissile ? MISSILE_POW_LUT[(t1 * TRAIL_NODES + 0.5) | 0] : (t1 * t1));

                    const hLen = Math.hypot(dx, dz) || 1;
                    const sx = -dz / hLen;
                    const sz = dx / hLen;

                    this._pushTri(x0 - sx * w0, y0, z0 - sz * w0, a0, x0 + sx * w0, y0, z0 + sz * w0, a0, x1 - sx * w1, y1, z1 - sz * w1, a1, rCol, gCol, bCol);
                    this._pushTri(x0 + sx * w0, y0, z0 + sz * w0, a0, x1 + sx * w1, y1, z1 + sz * w1, a1, x1 - sx * w1, y1, z1 - sz * w1, a1, rCol, gCol, bCol);
                    this._pushTri(x0, y0 - w0, z0, a0, x0, y0 + w0, z0, a0, x1, y1 - w1, z1, a1, rCol, gCol, bCol);
                    this._pushTri(x0, y0 + w0, z0, a0, x1, y1 + w1, z1, a1, x1, y1 - w1, z1, a1, rCol, gCol, bCol);

                    if (isDoubleLayer && s < 4) {
                        const ct0 = 1.0 - s * 0.25;
                        const ct1 = 1.0 - (s + 1) * 0.25;
                        const cw0 = Math.min(0.016, baseW * 0.58) * ct0;
                        const cw1 = Math.min(0.016, baseW * 0.58) * ct1;
                        const ca0 = 0.96 * ct0 * ct0;
                        const ca1 = 0.96 * ct1 * ct1;
                        const cr = isEnergyMs ? Math.min(1, headR * 0.95 + 0.05) : 1.0;
                        const cg = isEnergyMs ? Math.min(1, headG * 0.98 + 0.02) : 0.78;
                        const cb = isEnergyMs ? 1.0 : 0.28;
                        this._pushTri(x0 - sx * cw0, y0, z0 - sz * cw0, ca0, x0 + sx * cw0, y0, z0 + sz * cw0, ca0, x1 - sx * cw1, y1, z1 - sz * cw1, ca1, cr, cg, cb);
                        this._pushTri(x0 + sx * cw0, y0, z0 + sz * cw0, ca0, x1 + sx * cw1, y1, z1 + sz * cw1, ca1, x1 - sx * cw1, y1, z1 - sz * cw1, ca1, cr, cg, cb);
                    }
                }
                ribCount += 1;
            }
        }
        const vCursor = this._ribVertCursor;
        this.ribbonMesh.geometry.setDrawRange(0, vCursor);
        this.ribbonMesh.visible = vCursor > 0;
        if (vCursor > 0) {
            if (typeof this._ribPosAttr.clearUpdateRanges === 'function') {
                this._ribPosAttr.clearUpdateRanges();
                this._ribPosAttr.addUpdateRange(0, vCursor * 3);
                this._ribColAttr.clearUpdateRanges();
                this._ribColAttr.addUpdateRange(0, vCursor * 3);
                this._ribAlphaAttr.clearUpdateRanges();
                this._ribAlphaAttr.addUpdateRange(0, vCursor);
            }
            this._ribPosAttr.needsUpdate = true;
            this._ribColAttr.needsUpdate = true;
            this._ribAlphaAttr.needsUpdate = true;
        }
        this.renderedRibbons = ribCount;

        // 3. 步进 320 物理弹跳碎石/木屑/弹片（0 活跃或暂停态 O(1) 跳过！）
        const dummy = this.dummy;
        const col = this.tmpColor;
        const debN = this.debrisDynamics.step(effDt, sampleSurfaceElev, this.debrisMesh, dummy, col);
        this.renderedDebris = debN;

        // 4. 步进 420 速度拉伸金属火星飞针（外提 sparkDrag，0 活跃或暂停态 O(1) 跳过！）
        const sparkCap = Math.max(0, Math.min(MAX_SPARK_NEEDLES, budget.maxActiveSparks));
        let sparksTrimmed = false;
        if (this._spActiveCount > sparkCap) {
            for (let i = MAX_SPARK_NEEDLES - 1; i >= 0 && this._spActiveCount > sparkCap; i -= 1) {
                if (this._spAlive[i]) {
                    this._spAlive[i] = 0;
                    this._spActiveCount = Math.max(0, this._spActiveCount - 1);
                    sparksTrimmed = true;
                }
            }
        }
        let spN = this.renderedSparks;
        if (this._spActiveCount <= 0) {
            spN = 0;
            this.sparkNeedleMesh.count = 0;
            this.sparkNeedleMesh.visible = false;
        } else if (effDt > 0 || spN === 0 || sparksTrimmed) {
            spN = 0;
            const sparkDrag = effDt > 0 ? Math.pow(0.95, effDt * 60) : 1.0;
            for (let i = 0; i < MAX_SPARK_NEEDLES; i += 1) {
                if (!this._spAlive[i]) continue;
                if (effDt > 0) {
                    this._spAge[i] += effDt;
                    if (this._spAge[i] >= this._spLife[i]) {
                        this._spAlive[i] = 0;
                        this._spActiveCount = Math.max(0, this._spActiveCount - 1);
                        continue;
                    }
                    this._spVy[i] -= 10.2 * effDt;
                    this._spVx[i] *= sparkDrag;
                    this._spVz[i] *= sparkDrag;
                    this._spX[i] += this._spVx[i] * effDt;
                    this._spY[i] += this._spVy[i] * effDt;
                    this._spZ[i] += this._spVz[i] * effDt;
                    if (this._spY[i] <= this._spGroundY[i]) {
                        this._spY[i] = this._spGroundY[i];
                        this._spVy[i] = Math.abs(this._spVy[i]) * 0.45;
                        this._spVx[i] *= 0.72;
                        this._spVz[i] *= 0.72;
                    }
                }
                const t = this._spAge[i] / Math.max(0.08, this._spLife[i]);
                const spd = Math.hypot(this._spVx[i], this._spVy[i], this._spVz[i]);
                if (spd > 0.05) {
                    this.tmpDir.set(this._spVx[i] / spd, this._spVy[i] / spd, this._spVz[i] / spd);
                    this.tmpQuat.setFromUnitVectors(this.tmpForward, this.tmpDir);
                } else {
                    this.tmpQuat.identity();
                }
                const fade = 1.0 - t * t;
                const stretch = Math.max(0.45, Math.min(2.6, spd * 0.48)) * fade;
                dummy.position.set(this._spX[i], this._spY[i], this._spZ[i]);
                dummy.quaternion.copy(this.tmpQuat);
                dummy.scale.set(fade * 0.85, fade * 0.85, stretch);
                dummy.updateMatrix();
                this.sparkNeedleMesh.setMatrixAt(spN, dummy.matrix);
                col.setHex(this._spColorHex[i]);
                this.sparkNeedleMesh.setColorAt(spN, col);
                spN += 1;
            }
            commitInstancedRange(this.sparkNeedleMesh, spN, true);
        }
        this.renderedSparks = spN;

        const dropN = this.supplyCrates.step(effDt, sampleSurfaceElev);
        this.renderedSupplyDrops = dropN;

        this.group.visible = (vCursor + debN + spN + dropN) > 0;
        return ribCount + debN + spN + dropN;
    }

    clear() {
        this._histCount.fill(0);
        this._histBounceCount.fill(0);
        this.debrisDynamics.clear();
        this._spAlive.fill(0);
        this._spActiveCount = 0;
        this.supplyCrates.clear();
        this.ribbonMesh.geometry.setDrawRange(0, 0);
        this.ribbonMesh.visible = false;
        this.debrisMesh.count = 0;
        this.debrisMesh.visible = false;
        this.sparkNeedleMesh.count = 0;
        this.sparkNeedleMesh.visible = false;
        this.group.visible = false;
        this.renderedRibbons = 0;
        this.renderedDebris = 0;
        this.renderedSparks = 0;
        this.renderedSupplyDrops = 0;
    }

    dispose() {
        this.debrisDynamics.clear();
        this.supplyCrates.dispose();
        [this.ribbonMesh, this.debrisMesh, this.sparkNeedleMesh].forEach((m) => {
            m?.geometry?.dispose?.();
            m?.material?.dispose?.();
        });
    }
}
