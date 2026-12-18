/**
 * @file webglProjectilesLayer.js
 * @description 100x 精细化 3A 实体弹道、高精度多部件制导导弹与多通道体积特效桥接渲染层（零圆形光环 / 零平面圆片）：
 * - 通过 ArtAssetRegistry 解耦加载多部件 3D 战术导弹与防空追踪地空导弹（光学导引头 + 十字鸭翼/尾翼 + 势力涂装环 + 50Hz 脉动马赫环尾焰锥）；
 * - 精细缩小各兵种实体子弹/炮弹尺寸，新增高射速防空速射机枪（AA_MG）金橙曳光火链；
 * - 精准桥接导弹发射助推烟焰（MISSILE_LAUNCH）、导弹多阶段高热命中爆轰（MISSILE_HIT）与防空空中截击导弹爆裂（MISSILE_INTERCEPT）！
 */

import * as THREE from 'three';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { LEGACY_SANDTABLE_WORLD_W } from '@silicon-hegemony/core/game/physicalScale.js';
import {
    IMPACT_KINDS,
    IMPACT_SURFACES,
    MAX_IMPACTS,
    MAX_PROJECTILES,
    PROJECTILE_KINDS,
} from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { getMetricGeometryScale } from '../assets/metricGeometry.js';
import { PROJECTILE_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import {
    COMBAT_VFX_PROFILES,
    ENVIRONMENT_IMPACT_PROFILES,
    PROJECTILE_IMPACT_PROFILES,
    resolveCombatVfxBudget,
    spawnProjectileImpactEffects,
} from './webglProjectileImpactEffects.js';
import { poseShaft, WebglProjectileImpactModels } from './webglProjectileImpactModels.js';
import { placeLaunchedProjectile, ProjectileLaunchPoses } from './projectileLaunchPose.js';
import { ALTITUDE_WORLD_SCALE } from '@silicon-hegemony/core/game/battlefield/projectiles/shaftMotion.js';
import { impactRandom } from './volumetric/volumetricImpactEffects.js';
import {
    LAND_SEAM_BASE_Y,
    SANDTABLE_DEPTH,
    SANDTABLE_WIDTH,
    commitInstancedRange,
    planeXToWorldX,
    planeYToWorldZ,
} from './webglSandtableLayout.js';

const MAX_SHELLS = 220;
const MAX_MISSILES = 128;
const MAX_ARROWS = 220;
const MAX_BOLTS = 160;
const MAX_JAVELINS = 140;
const MAX_BOULDERS = 120;
const MAX_AT_ROCKETS = 140;
const MAX_RAILGUN_SLUGS = 160;
const MAX_SPARK_SHARDS = MAX_IMPACTS * 4;

/**
 * 计算飞行物真实 3D 世界高度（彻底根治“子弹飞越海湾/谷地随地表高低弯折”BUG！）：
 * - 以发射点 (originX, originY) 的地表高程为绝对物理基准海平面（不低于陆地基准高程）；
 * - 子弹/箭矢/炮弹飞越海湾水域或低谷时，高度严格遵循真实三维抛物/直线弹道，绝不被下方水面拉弯！
 */
function shaftElevation(pool, i, x, y, z, origin, surface, sample) {
    const height = Math.max(0, z) * ALTITUDE_WORLD_SCALE;
    const tx = pool.targetX?.[i], ty = pool.targetY?.[i];
    if (!sample || !tx || !ty) return surface + height;
    const ox = pool.originX[i], oy = pool.originY[i];
    const dx = tx - ox, dy = ty - oy;
    const t = Math.max(0, Math.min(1, ((x - ox) * dx + (y - oy) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
    const baseline = t >= 1 ? surface : origin + (sample(tx, ty) - origin) * t;
    return Math.max(surface, baseline + height);
}

export function computeProjectileWorldY(pool, i, px, py, pz, sampleSurfaceElev) {
    const isRicocheted = (pool?.ricochetCount?.[i] || 0) > 0;
    const hasBounce = isRicocheted && Number.isFinite(pool?.lastBounceX?.[i]) && Number.isFinite(pool?.lastBounceY?.[i]);
    const hasOrigin = hasBounce || Boolean(pool?.originX && pool?.originY && (pool.originX[i] !== 0 || pool.originY[i] !== 0));
    const ox = hasBounce ? pool.lastBounceX[i] : (hasOrigin ? pool.originX[i] : px);
    const oy = hasBounce ? pool.lastBounceY[i] : (hasOrigin ? pool.originY[i] : py);
    const rawOriginElev = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(ox, oy) : LAND_SEAM_BASE_Y;
    const baseElev = Math.max(LAND_SEAM_BASE_Y * 0.96, rawOriginElev);
    const curSurfElev = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : baseElev;
    const kind = pool?.kind?.[i];
    const isShaft = kind === PROJECTILE_KINDS.ARROW || kind === PROJECTILE_KINDS.JAVELIN;
    if (isShaft) return shaftElevation(pool, i, px, py, pz, rawOriginElev, curSurfElev, sampleSurfaceElev);
    if (isRicocheted) return Math.max(curSurfElev + 0.015, rawOriginElev + Math.max(0, pz) * ALTITUDE_WORLD_SCALE);
    return Math.max(curSurfElev + 0.06, baseElev + 0.09 + pz * ALTITUDE_WORLD_SCALE);
}

const COL_FLASH = new THREE.Color(0xfffbeb);
const COL_FIRE = new THREE.Color(0xf97316);
const COL_GOLD = new THREE.Color(0xfde047);

function easeOutQuart(t) {
    const inv = 1 - Math.max(0, Math.min(1, t));
    return 1 - inv * inv * inv * inv;
}

function makeInst(geo, mat, maxCount, renderOrder = 8) {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.renderOrder = renderOrder;
    m.count = 0;
    return m;
}

export class WebglProjectilesLayer {
    constructor({ assetRegistry = null } = {}) {
        this.launchPoses = new ProjectileLaunchPoses();
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-projectiles';
        this.dummy = new THREE.Object3D();
        this.tmpColor = new THREE.Color();
        this.tmpDir = new THREE.Vector3();
        this.tmpQuat = new THREE.Quaternion();
        this.tmpRollQuat = new THREE.Quaternion();
        this.tmpForward = new THREE.Vector3(0, 0, 1);

        this.renderedProjectiles = 0;
        this.renderedMissiles = 0;
        this.renderedImpacts = 0;
        this.combatVfxBudget = COMBAT_VFX_PROFILES.medium;

        // 跟踪已触发体积/碎石/粒子爆发的冲击槽位，避免重复喷射并支持池槽位复用自动重触发
        this._seenImpactAlive = new Uint8Array(MAX_IMPACTS);
        this._seenImpactAge = new Float32Array(MAX_IMPACTS);
        this._seenImpactId = new Uint32Array(MAX_IMPACTS);
        this._impGroundY = new Float32Array(MAX_IMPACTS);
        this._impGroundId = new Int32Array(MAX_IMPACTS);
        this._impGroundId.fill(-1);
        this._lastImpSamplerRef = null;
        this._impactPool = null;
        this._trailFrameCounter = 0;
        // 缓存每枚弹药发射点地表高程与本帧 3D 世界坐标（供 webglRibbonTrailsLayer 直接复用，省 50% sampleSurfaceElev！）
        this._projOriginElev = new Float32Array(MAX_PROJECTILES);
        this._projOriginId = new Int32Array(MAX_PROJECTILES);
        this._projOriginBounce = new Uint8Array(MAX_PROJECTILES);
        this._projWorldX = new Float32Array(MAX_PROJECTILES);
        this._projWorldY = new Float32Array(MAX_PROJECTILES);
        this._projWorldZ = new Float32Array(MAX_PROJECTILES);
        this._projWorldStamp = new Int32Array(MAX_PROJECTILES);
        this._frameStamp = 0;

        this._initMeshes();
        this.impactModels = new WebglProjectileImpactModels({
            arrow: this.arrowMesh, crossbow_bolt: this.crossbowBoltMesh, javelin: this.javelinMesh,
        });
        this.group.add(this.impactModels.group);
        this._unsubAssets = this.assetRegistry.subscribe((evt) => {
            if (evt?.type === 'asset_override') {
                this.refreshProjectileAssetsFromRegistry(evt.assetIds);
            }
        });
    }

    _initMeshes() {
        // 1. 精致微缩口径曳光弹 & 硅基能量脉冲核心
        const tracerGeo = new THREE.OctahedronGeometry(0.010, 0);
        tracerGeo.scale(0.80, 0.80, 4.4);
        const tracerMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.94,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        this.tracerMesh = makeInst(tracerGeo, tracerMat, MAX_PROJECTILES * 2, 9);

        // 2. 紧凑比例穿甲炮弹与火炮榴弹
        const shellGeo = new THREE.OctahedronGeometry(0.030, 0);
        shellGeo.scale(0.75, 0.75, 1.75);
        const shellMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.42,
            metalness: 0.45,
            flatShading: true,
        });
        this.shellMesh = makeInst(shellGeo, shellMat, MAX_SHELLS, 8);

        // 3. 轻量速度拉伸火花弹片兜底
        const sparkGeo = new THREE.OctahedronGeometry(0.012, 0);
        sparkGeo.scale(0.62, 0.62, 3.2);
        const sparkMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        this.sparkMesh = makeInst(sparkGeo, sparkMat, MAX_SPARK_SHARDS, 10);

        // 4. 高精度多部件 3D 制导导弹 + 6 类专属 3D 发射物（箭矢/重弩矢/标枪/投石巨石/反坦火箭/磁浮轨炮弹，全部走 ArtAssetRegistry！）
        const tacBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.TACTICAL_MISSILE);
        const samBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.SAM_MISSILE);
        const arrowBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.ARROW_SHAFT);
        const boltBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.CROSSBOW_BOLT);
        const javelinBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.JAVELIN_SPEAR);
        const boulderBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.BOULDER_ROCK);
        const atRocketBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.AT_ROCKET_ROUND);
        const railgunBundle = this.assetRegistry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.RAILGUN_SLUG);

        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: 0.36,
            metalness: 0.48,
            flatShading: true,
        });
        const accentMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.34,
            metalness: 0.32,
            flatShading: true,
        });
        const thrusterMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const energyModelMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            vertexColors: true,
            transparent: true,
            opacity: 0.96,
        });

        this.tacticalBodyMesh = makeInst(tacBundle.body, bodyMat, MAX_MISSILES, 9);
        this.tacticalAccentMesh = makeInst(tacBundle.accent, accentMat, MAX_MISSILES, 9);
        this.tacticalThrusterMesh = makeInst(tacBundle.thruster, thrusterMat, MAX_MISSILES, 10);

        this.samBodyMesh = makeInst(samBundle.body, bodyMat, MAX_MISSILES, 9);
        this.samAccentMesh = makeInst(samBundle.accent, accentMat, MAX_MISSILES, 9);
        this.samThrusterMesh = makeInst(samBundle.thruster, thrusterMat, MAX_MISSILES, 10);

        this.arrowMesh = makeInst(arrowBundle.body, bodyMat, MAX_ARROWS, 9);
        this.crossbowBoltMesh = makeInst(boltBundle.body, bodyMat, MAX_BOLTS, 9);
        this.javelinMesh = makeInst(javelinBundle.body, bodyMat, MAX_JAVELINS, 9);
        this.boulderMesh = makeInst(boulderBundle.body, bodyMat, MAX_BOULDERS, 8);
        this.atRocketMesh = makeInst(atRocketBundle.body, bodyMat, MAX_AT_ROCKETS, 9);
        this.railgunSlugMesh = makeInst(railgunBundle.body, energyModelMat, MAX_RAILGUN_SLUGS, 10);

        this._setProjectileMetric(this.tacticalBodyMesh, tacBundle, PROJECTILE_ASSET_IDS.TACTICAL_MISSILE);
        this._setProjectileMetric(this.samBodyMesh, samBundle, PROJECTILE_ASSET_IDS.SAM_MISSILE);
        this._setProjectileMetric(this.arrowMesh, arrowBundle, PROJECTILE_ASSET_IDS.ARROW_SHAFT);
        this._setProjectileMetric(this.crossbowBoltMesh, boltBundle, PROJECTILE_ASSET_IDS.CROSSBOW_BOLT);
        this._setProjectileMetric(this.javelinMesh, javelinBundle, PROJECTILE_ASSET_IDS.JAVELIN_SPEAR);
        this._setProjectileMetric(this.boulderMesh, boulderBundle, PROJECTILE_ASSET_IDS.BOULDER_ROCK);
        this._setProjectileMetric(this.atRocketMesh, atRocketBundle, PROJECTILE_ASSET_IDS.AT_ROCKET_ROUND);
        this._setProjectileMetric(this.railgunSlugMesh, railgunBundle, PROJECTILE_ASSET_IDS.RAILGUN_SLUG);

        this.group.add(
            this.tracerMesh,
            this.shellMesh,
            this.sparkMesh,
            this.tacticalBodyMesh,
            this.tacticalAccentMesh,
            this.tacticalThrusterMesh,
            this.samBodyMesh,
            this.samAccentMesh,
            this.samThrusterMesh,
            this.arrowMesh,
            this.crossbowBoltMesh,
            this.javelinMesh,
            this.boulderMesh,
            this.atRocketMesh,
            this.railgunSlugMesh,
        );
    }

    _setProjectileMetric(mesh, bundle, assetId) {
        mesh.userData.metricScale = getMetricGeometryScale(bundle, assetId, ['body', 'accent'])?.scale;
    }

    refreshProjectileAssetsFromRegistry(updatedAssetIds = null) {
        const updatedSet = Array.isArray(updatedAssetIds) && updatedAssetIds.length > 0 ? new Set(updatedAssetIds) : null;
        const swapTri = (assetId, bodyMesh, accentMesh, thrusterMesh) => {
            if (updatedSet && !updatedSet.has(assetId)) return;
            const b = this.assetRegistry.acquireGeometryBundle(assetId);
            if (!b) return;
            bodyMesh.geometry?.dispose?.();
            accentMesh.geometry?.dispose?.();
            thrusterMesh.geometry?.dispose?.();
            bodyMesh.geometry = b.body;
            accentMesh.geometry = b.accent;
            thrusterMesh.geometry = b.thruster;
            this._setProjectileMetric(bodyMesh, b, assetId);
        };
        const swapSingle = (assetId, mesh) => {
            if (!mesh || (updatedSet && !updatedSet.has(assetId))) return;
            const b = this.assetRegistry.acquireGeometryBundle(assetId);
            if (!b?.body) return;
            mesh.geometry?.dispose?.();
            mesh.geometry = b.body;
            this._setProjectileMetric(mesh, b, assetId);
        };
        swapTri(PROJECTILE_ASSET_IDS.TACTICAL_MISSILE, this.tacticalBodyMesh, this.tacticalAccentMesh, this.tacticalThrusterMesh);
        swapTri(PROJECTILE_ASSET_IDS.SAM_MISSILE, this.samBodyMesh, this.samAccentMesh, this.samThrusterMesh);
        swapSingle(PROJECTILE_ASSET_IDS.ARROW_SHAFT, this.arrowMesh);
        swapSingle(PROJECTILE_ASSET_IDS.CROSSBOW_BOLT, this.crossbowBoltMesh);
        swapSingle(PROJECTILE_ASSET_IDS.JAVELIN_SPEAR, this.javelinMesh);
        swapSingle(PROJECTILE_ASSET_IDS.BOULDER_ROCK, this.boulderMesh);
        swapSingle(PROJECTILE_ASSET_IDS.AT_ROCKET_ROUND, this.atRocketMesh);
        swapSingle(PROJECTILE_ASSET_IDS.RAILGUN_SLUG, this.railgunSlugMesh);
    }

    refreshMissileAssetsFromRegistry() {
        return this.refreshProjectileAssetsFromRegistry(null);
    }

    sync({
        runtime = null,
        battlefieldSim = null,
        factions = null,
        sampleSurfaceElev = null,
        gpuParticles = null,
        volumetricVfx = null,
        ribbonTrails = null,
        elapsedSec = 0,
        renderDt = 0.016,
        isPaused = false,
        groundBounds = null,
        enabled = true,
        vfxQuality = undefined,
        reducedMotion = undefined,
        presentationProfile = null,
    }) {
        const budget = resolveCombatVfxBudget({
            vfxQuality,
            reducedMotion,
            presentationProfile: presentationProfile ?? runtime?.civicFrameProfile ?? null,
        });
        this.combatVfxBudget = budget;
        const pool = battlefieldSim?.projectiles;
        if (this._impactPool !== pool || !enabled) {
            if (this._impactPool !== pool) {
                this.launchPoses = new ProjectileLaunchPoses();
                this._projOriginId.fill(-1);
                this._projOriginBounce.fill(0);
            }
            this._impactPool = pool;
            this._seenImpactId.fill(0);
            this._seenImpactAlive.fill(0);
            this.impactModels.clear();
        }
        if (!budget.enabled && this.impactModels.activeCount > 0) {
            this.impactModels.clear();
        }
        this.impactModels.group.visible = budget.enabled;
        if (!enabled || !pool || (pool.activeCount <= 0 && pool.impactActiveCount <= 0 && this.impactModels.activeCount === 0)) {
            this.group.visible = false;
            this.renderedProjectiles = 0;
            this.renderedMissiles = 0;
            this.renderedImpacts = 0;
            this._seenImpactAlive.fill(0);
            return 0;
        }
        this.group.visible = true;
        this._trailFrameCounter += 1;
        this._frameStamp += 1;
        const stamp = this._frameStamp;

        const subStepSec = Math.min(BATTLEFIELD_STEP_DT, Math.max(0, battlefieldSim.accumulatorSec || 0));
        const alpha = Math.max(0, Math.min(1, subStepSec / BATTLEFIELD_STEP_DT));
        const hasPrev = Boolean(pool.prevX && pool.prevY && pool.prevZ);
        const hasSampler = typeof sampleSurfaceElev === 'function';
        const dummy = this.dummy;
        const col = this.tmpColor;
        const hasBounds = Boolean(groundBounds);
        const gbMinPx = hasBounds ? groundBounds.minPx : -1;
        const gbMaxPx = hasBounds ? groundBounds.maxPx : 2;
        const gbMinPy = hasBounds ? groundBounds.minPy : -1;
        const gbMaxPy = hasBounds ? groundBounds.maxPy : 2;

        let tracerCursor = 0;
        let shellCursor = 0;
        let tacCursor = 0;
        let samCursor = 0;
        let arrowCursor = 0;
        let boltCursor = 0;
        let javelinCursor = 0;
        let boulderCursor = 0;
        let atRocketCursor = 0;
        let railgunCursor = 0;
        const maxTracers = MAX_PROJECTILES * 2;
        const useActiveSlots = Boolean(pool.activeSlots && pool.activeCount >= 0);
        const pLoopLen = useActiveSlots ? pool.activeCount : pool.maxProjectiles;
        const originElevArr = this._projOriginElev;
        const originIdArr = this._projOriginId;
        const originBounceArr = this._projOriginBounce;
        const worldXArr = this._projWorldX;
        const worldYArr = this._projWorldY;
        const worldZArr = this._projWorldZ;
        const worldStampArr = this._projWorldStamp;

        for (let pi = 0; pi < pLoopLen; pi += 1) {
            const i = useActiveSlots ? pool.activeSlots[pi] : pi;
            if (!pool.alive[i]) continue;
            const px = hasPrev ? pool.prevX[i] + (pool.x[i] - pool.prevX[i]) * alpha : pool.x[i];
            const py = hasPrev ? pool.prevY[i] + (pool.y[i] - pool.prevY[i]) * alpha : pool.y[i];
            if (hasBounds && (px < gbMinPx || px > gbMaxPx || py < gbMinPy || py > gbMaxPy)) continue;

            const kind = pool.kind[i];
            const ricochetCount = pool.ricochetCount ? pool.ricochetCount[i] : 0;
            const isRicocheted = ricochetCount > 0;
            const isParabolicShaft = kind === PROJECTILE_KINDS.ARROW || kind === PROJECTILE_KINDS.JAVELIN;
            const pz = Math.max((isParabolicShaft || isRicocheted) ? 0 : 0.001, hasPrev ? pool.prevZ[i] + (pool.z[i] - pool.prevZ[i]) * alpha : pool.z[i]);
            let wx = planeXToWorldX(px);
            let wz = planeYToWorldZ(py);
            // 缓存单枚飞行物参考地表高程（跳弹发生后自动切换到真实接触点高程，与装甲火花高度精确贴合！）
            const pid = pool.projId ? pool.projId[i] : 0;
            let baseElev;
            if (pid !== 0 && originIdArr[i] === pid && originBounceArr[i] === ricochetCount) {
                baseElev = originElevArr[i];
            } else {
                const hasBounce = isRicocheted && Number.isFinite(pool.lastBounceX?.[i]) && Number.isFinite(pool.lastBounceY?.[i]);
                const hasOrigin = hasBounce || Boolean(pool.originX && pool.originY && (pool.originX[i] !== 0 || pool.originY[i] !== 0));
                const ox = hasBounce ? pool.lastBounceX[i] : (hasOrigin ? pool.originX[i] : px);
                const oy = hasBounce ? pool.lastBounceY[i] : (hasOrigin ? pool.originY[i] : py);
                const rawOriginElev = hasSampler ? sampleSurfaceElev(ox, oy) : LAND_SEAM_BASE_Y;
                baseElev = (isParabolicShaft || isRicocheted) ? rawOriginElev : Math.max(LAND_SEAM_BASE_Y * 0.96, rawOriginElev);
                originElevArr[i] = baseElev;
                originIdArr[i] = pid;
                originBounceArr[i] = ricochetCount;
            }
            const curSurfElev = hasSampler ? sampleSurfaceElev(px, py) : baseElev;
            let wy = isParabolicShaft
                ? shaftElevation(pool, i, px, py, pz, baseElev, curSurfElev, sampleSurfaceElev)
                : (isRicocheted
                    ? Math.max(curSurfElev + 0.015, baseElev + pz * ALTITUDE_WORLD_SCALE)
                    : Math.max(curSurfElev + 0.06, baseElev + 0.09 + pz * ALTITUDE_WORLD_SCALE));
            if (!isRicocheted) {
                const launch = pool.launches?.[i];
                const socket = this.launchPoses.resolve(launch, runtime, battlefieldSim, pool.ageSec[i]);
                if (socket) {
                    socket.originY ??= computeProjectileWorldY(pool, i, launch.x, launch.y,
                        Math.max(isParabolicShaft ? 0 : 0.001, launch.z), sampleSurfaceElev);
                    placeLaunchedProjectile(socket, launch, socket.originY, wx, wy, wz);
                    wx = socket.wx;
                    wy = socket.wy;
                    wz = socket.wz;
                }
            }
            worldXArr[i] = wx;
            worldYArr[i] = wy;
            worldZArr[i] = wz;
            worldStampArr[i] = stamp;

            const vwx = pool.vx[i] * SANDTABLE_WIDTH;
            const vwy = pool.vz[i] * ALTITUDE_WORLD_SCALE;
            const vwz = pool.vy[i] * SANDTABLE_DEPTH;
            const vLen = Math.hypot(vwx, vwy, vwz) || 1;
            const dirX = vwx / vLen;
            const dirY = vwy / vLen;
            const dirZ = vwz / vLen;
            this.tmpDir.set(dirX, dirY, dirZ);
            this.tmpQuat.setFromUnitVectors(this.tmpForward, this.tmpDir);

            const wStyle = pool.weaponStyle ? pool.weaponStyle[i] : 0;
            const isEnergyFlag = kind === PROJECTILE_KINDS.ENERGY_BEAM
                || kind === PROJECTILE_KINDS.AA_LASER
                || Boolean(pool.isEnergyFlag && pool.isEnergyFlag[i] === 1);
            const vis = this.assetRegistry.getProjectileVisualProfile(wStyle, kind, isEnergyFlag);
            const meshKind = vis?.meshKind || 'tracer';
            const visScale = vis?.scale || [1, 1, 1];
            const isGuidedMissile = meshKind === 'tactical_missile'
                || meshKind === 'sam_missile'
                || kind === PROJECTILE_KINDS.DRONE_MISSILE
                || kind === PROJECTILE_KINDS.AA_MISSILE
                || (pool.isMissile && pool.isMissile[i] === 1);

            if (isGuidedMissile) {
                const isSam = meshKind === 'sam_missile' || kind === PROJECTILE_KINDS.AA_MISSILE;
                const isEnergyMs = isEnergyFlag || Boolean(vis?.isEnergy);
                const age = pool.ageSec[i] || 0;
                const boosterBoost = age < 0.35 ? (1.65 - (age / 0.35) * 0.65) : 1.0;
                const flicker = budget.allowTumbleAndFlicker ? (0.80 + 0.32 * Math.sin(elapsedSec * 58.0 + i * 2.7)) : 0.92;
                const msScale = (isSam ? this.samBodyMesh : this.tacticalBodyMesh).userData.metricScale;
                const spinRoll = budget.allowTumbleAndFlicker ? (age * 3.8 + i * 1.1) : (i * 0.4);
                this.tmpRollQuat.setFromAxisAngle(this.tmpForward, spinRoll);
                dummy.position.set(wx, wy, wz);
                dummy.quaternion.copy(this.tmpQuat).multiply(this.tmpRollQuat);

                const fIdx = pool.factionIdx[i] || 0;
                const fid = battlefieldSim.factionIds?.[fIdx];
                const facHex = (fid && factions?.[fid]?.color) || (isEnergyMs ? '#22d3ee' : '#ef4444');

                if (isSam && samCursor < MAX_MISSILES) {
                    dummy.scale.copy(msScale);
                    dummy.updateMatrix();
                    this.samBodyMesh.setMatrixAt(samCursor, dummy.matrix);
                    col.setHex(0xffffff);
                    this.samBodyMesh.setColorAt(samCursor, col);

                    this.samAccentMesh.setMatrixAt(samCursor, dummy.matrix);
                    col.set(facHex);
                    this.samAccentMesh.setColorAt(samCursor, col);

                    dummy.scale.set(msScale.x * (0.9 + 0.18 * flicker), msScale.y * (0.9 + 0.18 * flicker), msScale.z * boosterBoost * (0.88 + 0.28 * flicker));
                    dummy.updateMatrix();
                    this.samThrusterMesh.setMatrixAt(samCursor, dummy.matrix);
                    col.setHex(isEnergyMs ? (flicker > 0.96 ? 0xe0f2fe : 0x22d3ee) : (flicker > 0.96 ? 0xfffbeb : 0xf97316));
                    this.samThrusterMesh.setColorAt(samCursor, col);
                    samCursor += 1;
                } else if (!isSam && tacCursor < MAX_MISSILES) {
                    dummy.scale.copy(msScale);
                    dummy.updateMatrix();
                    this.tacticalBodyMesh.setMatrixAt(tacCursor, dummy.matrix);
                    col.setHex(0xffffff);
                    this.tacticalBodyMesh.setColorAt(tacCursor, col);

                    this.tacticalAccentMesh.setMatrixAt(tacCursor, dummy.matrix);
                    col.set(facHex);
                    this.tacticalAccentMesh.setColorAt(tacCursor, col);

                    dummy.scale.set(msScale.x * (0.92 + 0.16 * flicker), msScale.y * (0.92 + 0.16 * flicker), msScale.z * boosterBoost * (0.90 + 0.28 * flicker));
                    dummy.updateMatrix();
                    this.tacticalThrusterMesh.setMatrixAt(tacCursor, dummy.matrix);
                    col.setHex(isEnergyMs ? (flicker > 0.96 ? 0xe0f2fe : 0x06b6d4) : (flicker > 0.96 ? 0xfff7ed : 0xfb923c));
                    this.tacticalThrusterMesh.setColorAt(tacCursor, col);
                    tacCursor += 1;
                }

                if (!isPaused && budget.allowTrailPuffs && gpuParticles && ((this._trailFrameCounter + i) % 2) === 0) {
                    const tailBack = msScale.z * 0.62;
                    gpuParticles.emitMissileContrailPuff?.(
                        wx - dirX * tailBack,
                        wy - dirY * tailBack,
                        wz - dirZ * tailBack,
                        { isEnergy: isEnergyMs, isBooster: age < 0.42 },
                    );
                }
                continue;
            }

            dummy.position.set(wx, wy, wz);
            dummy.quaternion.copy(this.tmpQuat);

            if (meshKind === 'arrow' && arrowCursor < MAX_ARROWS) {
                poseShaft(dummy, this.arrowMesh);
                dummy.updateMatrix();
                this.arrowMesh.setMatrixAt(arrowCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? 0xfef3c7);
                this.arrowMesh.setColorAt(arrowCursor, col);
                arrowCursor += 1;
            } else if (meshKind === 'crossbow_bolt' && boltCursor < MAX_BOLTS) {
                poseShaft(dummy, this.crossbowBoltMesh);
                dummy.updateMatrix();
                this.crossbowBoltMesh.setMatrixAt(boltCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? 0xe2e8f0);
                this.crossbowBoltMesh.setColorAt(boltCursor, col);
                boltCursor += 1;
            } else if (meshKind === 'javelin' && javelinCursor < MAX_JAVELINS) {
                poseShaft(dummy, this.javelinMesh);
                dummy.updateMatrix();
                this.javelinMesh.setMatrixAt(javelinCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? 0xfbbf24);
                this.javelinMesh.setColorAt(javelinCursor, col);
                javelinCursor += 1;
            } else if (meshKind === 'boulder' && boulderCursor < MAX_BOULDERS) {
                const spin = (budget.allowTumbleAndFlicker ? (vis?.spinSpeed || 6.5) : 1.2) * (pool.ageSec[i] || 0);
                dummy.rotation.set(spin + i, spin * 0.72, i * 0.9);
                dummy.scale.copy(this.boulderMesh.userData.metricScale);
                dummy.updateMatrix();
                this.boulderMesh.setMatrixAt(boulderCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? 0x9ca3af);
                this.boulderMesh.setColorAt(boulderCursor, col);
                boulderCursor += 1;
                if (!isPaused && budget.allowTrailPuffs && gpuParticles && ((this._trailFrameCounter + i) & 1) === 0) {
                    gpuParticles.emitProjectileTrail(wx - dirX * 0.10, wy - dirY * 0.10, wz - dirZ * 0.10, { isBoulder: true });
                }
            } else if (meshKind === 'at_rocket' && atRocketCursor < MAX_AT_ROCKETS) {
                dummy.scale.copy(this.atRocketMesh.userData.metricScale);
                dummy.updateMatrix();
                this.atRocketMesh.setMatrixAt(atRocketCursor, dummy.matrix);
                col.setHex(isEnergyFlag ? 0x38bdf8 : (vis?.coreColorHex ?? 0xf97316));
                this.atRocketMesh.setColorAt(atRocketCursor, col);
                atRocketCursor += 1;
                if (!isPaused && budget.allowTrailPuffs && gpuParticles && ((this._trailFrameCounter + i) & 1) === 0) {
                    gpuParticles.emitMissileContrailPuff?.(wx - dirX * 0.10, wy - dirY * 0.10, wz - dirZ * 0.10, {
                        isEnergy: isEnergyFlag,
                        isBooster: true,
                    });
                }
            } else if (meshKind === 'railgun_slug' && railgunCursor < MAX_RAILGUN_SLUGS) {
                dummy.scale.copy(this.railgunSlugMesh.userData.metricScale);
                dummy.updateMatrix();
                this.railgunSlugMesh.setMatrixAt(railgunCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? 0xecfeff);
                this.railgunSlugMesh.setColorAt(railgunCursor, col);
                railgunCursor += 1;
                if (tracerCursor < maxTracers) {
                    dummy.scale.set(0.95 * visScale[0], 0.95 * visScale[1], 1.55 * visScale[2]);
                    dummy.updateMatrix();
                    this.tracerMesh.setMatrixAt(tracerCursor, dummy.matrix);
                    col.setHex(vis?.glowColorHex ?? 0x06b6d4);
                    this.tracerMesh.setColorAt(tracerCursor, col);
                    tracerCursor += 1;
                }
            } else if (meshKind === 'shell' || kind === PROJECTILE_KINDS.ARTILLERY_SHELL || kind === PROJECTILE_KINDS.TANK_AP) {
                if (shellCursor >= MAX_SHELLS) continue;
                const isArty = kind === PROJECTILE_KINDS.ARTILLERY_SHELL;
                const sc = isArty ? 0.82 : 0.64;
                if (isRicocheted && budget.allowTumbleAndFlicker) {
                    const tumble = (pool.ageSec[i] || 0) * 18.0 + i * 1.7;
                    this.tmpRollQuat.setFromAxisAngle(this.tmpForward, tumble);
                    dummy.quaternion.multiply(this.tmpRollQuat);
                }
                dummy.scale.set(sc * visScale[0], sc * visScale[1], sc * (isArty ? 1.15 : 1.38) * visScale[2]);
                dummy.updateMatrix();
                this.shellMesh.setMatrixAt(shellCursor, dummy.matrix);
                col.setHex(isRicocheted ? 0xfff3b0 : (vis?.coreColorHex ?? (isArty ? 0xff9f2e : 0xfff08a)));
                this.shellMesh.setColorAt(shellCursor, col);
                shellCursor += 1;

                if (!isPaused && budget.allowTrailPuffs && gpuParticles && isArty && ((this._trailFrameCounter + i) & 1) === 0) {
                    gpuParticles.emitProjectileTrail(wx - dirX * 0.10, wy - dirY * 0.10, wz - dirZ * 0.10, { isBoulder: false });
                }
            } else {
                if (tracerCursor >= maxTracers) continue;
                const isEnergy = isEnergyFlag || Boolean(vis?.isEnergy);
                const ageBoost = 0.88 + Math.min(0.28, (pool.ageSec[i] || 0) * 1.1);
                const wScale = 0.58 * (visScale[0] || 1.0);
                const lenScale = 0.72 * (visScale[2] || 1.0);
                dummy.scale.set(wScale, wScale, lenScale * ageBoost);
                dummy.updateMatrix();
                this.tracerMesh.setMatrixAt(tracerCursor, dummy.matrix);
                col.setHex(vis?.coreColorHex ?? (isEnergy ? 0xe0f2fe : 0xfef08a));
                this.tracerMesh.setColorAt(tracerCursor, col);
                tracerCursor += 1;

                if (isEnergy && tracerCursor < maxTracers) {
                    dummy.scale.set(wScale * 1.55, wScale * 1.55, lenScale * ageBoost * 1.08);
                    dummy.updateMatrix();
                    this.tracerMesh.setMatrixAt(tracerCursor, dummy.matrix);
                    col.setHex(vis?.glowColorHex ?? 0x06b6d4);
                    this.tracerMesh.setColorAt(tracerCursor, col);
                    tracerCursor += 1;
                }
            }
        }

        // 触发全套 100x 真实 3D 体积特效（紧致克制爆炸范围，零圆形光环！）
        let sparkCursor = 0;
        let dispatchedImpacts = 0;
        if (this._lastImpSamplerRef !== sampleSurfaceElev) {
            this._lastImpSamplerRef = sampleSurfaceElev;
            this._impGroundId.fill(-1);
        }

        for (let m = 0; m < pool.maxImpacts; m += 1) {
            if (!pool.impAlive[m]) {
                this._seenImpactAlive[m] = 0;
                continue;
            }
            const curAge = pool.impAge[m];
            const impactId = pool.impId?.[m] || 0;
            const isNewlySpawned = impactId
                ? this._seenImpactId[m] !== impactId
                : !this._seenImpactAlive[m] || curAge + 0.01 < this._seenImpactAge[m];
            this._seenImpactId[m] = impactId;
            this._seenImpactAlive[m] = 1;
            this._seenImpactAge[m] = curAge;

            const t = Math.max(0, Math.min(1, (curAge + subStepSec) / Math.max(0.05, pool.impDuration[m])));
            const px = pool.impX[m];
            const py = pool.impY[m];
            let surfElev;
            if (!hasSampler) {
                surfElev = LAND_SEAM_BASE_Y;
            } else if (!isNewlySpawned && impactId > 0 && this._impGroundId[m] === impactId) {
                surfElev = this._impGroundY[m];
            } else {
                surfElev = sampleSurfaceElev(px, py);
                this._impGroundY[m] = surfElev;
                this._impGroundId[m] = impactId > 0 ? impactId : -1;
            }
            const iKind = pool.impKind[m];
            const origin = this.launchPoses.resolve(pool.impactLaunches?.[m], runtime, battlefieldSim, curAge);
            const wx = origin?.x ?? planeXToWorldX(px);
            const wz = origin?.z ?? planeYToWorldZ(py);
            const fIdx = pool.impFactionIdx[m] || 0;
            const fEra = battlefieldSim._factionEraByIdx ? (battlefieldSim._factionEraByIdx[fIdx] ?? 3) : 3;
            const isSiliconFaction = fEra >= 4;

            const isArty = iKind === IMPACT_KINDS.ARTILLERY_BLAST;
            const isTank = iKind === IMPACT_KINDS.TANK_HIT;
            const isMuzzle = iKind === IMPACT_KINDS.MUZZLE;
            const isResupply = iKind === IMPACT_KINDS.RESUPPLY;
            const isMelee = iKind === IMPACT_KINDS.MELEE_CLASH;
            const isSpearThrust = iKind === IMPACT_KINDS.MELEE_SPEAR_THRUST;
            const isBluntSmash = iKind === IMPACT_KINDS.MELEE_BLUNT_SMASH;
            const isShieldBash = iKind === IMPACT_KINDS.MELEE_SHIELD_BASH;
            const isCavalryCharge = iKind === IMPACT_KINDS.MELEE_CAVALRY_CHARGE;
            const isZombieBite = iKind === IMPACT_KINDS.MELEE_ZOMBIE_BITE;
            const isShieldBlock = iKind === IMPACT_KINDS.SHIELD_BLOCK;
            const impYaw = origin?.yaw ?? (pool.impYaw ? (pool.impYaw[m] || 0) : ((m * 2.399 + elapsedSec) % (Math.PI * 2)));
            const impDirX = Math.sin(impYaw);
            const impDirZ = Math.cos(impYaw);
            const isEraAscend = iKind === IMPACT_KINDS.ERA_ASCEND;
            const isFlakBurst = iKind === IMPACT_KINDS.FLAK_BURST;
            const isSamAirburst = iKind === IMPACT_KINDS.SAM_AIRBURST;
            const isAaLaserHit = iKind === IMPACT_KINDS.AA_LASER_HIT;
            const isMissileLaunch = iKind === IMPACT_KINDS.MISSILE_LAUNCH;
            const isMissileHit = iKind === IMPACT_KINDS.MISSILE_HIT;
            const isMissileIntercept = iKind === IMPACT_KINDS.MISSILE_INTERCEPT;
            const impAirY = origin?.y ?? (surfElev + 0.09 + Math.max(0.002, pool.impZ[m] || 0.004) * ALTITUDE_WORLD_SCALE);
            // Impact sizes were authored against a fixed world reference and follow their source models.
            const worldRad = Math.max(0.18, (pool.impRadius[m] || 0.007) * LEGACY_SANDTABLE_WORLD_W * 0.34);
            const sourceKind = pool.impProjectileKind?.[m] ?? -1;
            const projectileKind = sourceKind < 0 && iKind === IMPACT_KINDS.BOULDER_IMPACT ? PROJECTILE_KINDS.BOULDER : sourceKind;
            const impStyle = pool.impWeaponStyle ? pool.impWeaponStyle[m] : 0;
            const typedEnergy = pool.impEnergy?.[m] === 1;
            const impVis = this.assetRegistry.getProjectileVisualProfile(
                impStyle,
                projectileKind >= 0 ? projectileKind : 0,
                typedEnergy || (projectileKind < 0 && isSiliconFaction),
            );
            const typed = !isMuzzle && !isMissileLaunch && (Object.hasOwn(PROJECTILE_IMPACT_PROFILES, projectileKind)
                || Object.hasOwn(ENVIRONMENT_IMPACT_PROFILES, iKind)
                || iKind === IMPACT_KINDS.ARMOR_BLOCK
                || iKind === IMPACT_KINDS.ARMOR_RICOCHET);
            dispatchedImpacts += 1;

            if (isNewlySpawned) {
                const eventKey = impactId || m + 1;
                const random = impactRandom(eventKey, wx, wz);
                const camera = runtime?.cameraCtrl?.camera;
                const playSound = !isPaused && camera && curAge <= 0.16
                    ? (event) => tacticalAudio.playImpact({ ...event, seed: eventKey, paused: isPaused }, camera) : undefined;
                if (typed) {
                    const worldImpYaw = Math.atan2(Math.sin(impYaw) * SANDTABLE_WIDTH, Math.cos(impYaw) * SANDTABLE_DEPTH);
                    const surface = pool.impSurface?.[m] ?? IMPACT_SURFACES.UNSPECIFIED;
                    spawnProjectileImpactEffects({
                        impactKind: iKind, projectileKind, surface, material: pool.impMaterial?.[m],
                        isEnergy: typedEnergy,
                        visualProfile: projectileKind >= 0 ? impVis : null,
                        weaponStyle: impStyle,
                        wx, wz, groundY: surfElev, yaw: worldImpYaw, pitch: pool.impPitch?.[m], worldRad,
                        normalYaw: pool.impNormalYaw?.[m],
                        contactY: surface === IMPACT_SURFACES.AIR ? impAirY : surfElev + Math.max(0, pool.impZ[m] || 0) * ALTITUDE_WORLD_SCALE,
                        models: this.impactModels, volumetricVfx, gpuParticles, random, playSound,
                        combatVfxBudget: budget,
                    });
                } else if (isResupply) {
                    if (ribbonTrails) {
                        for (let k = 0; k < 4; k += 1) {
                            const ang = (k / 4) * Math.PI * 2 + m * 0.7;
                            const dist = 0.45 + (k % 2) * 0.32;
                            ribbonTrails.spawnSupplyDrop(
                                wx,
                                surfElev,
                                wz,
                                wx + Math.cos(ang) * dist,
                                surfElev,
                                wz + Math.sin(ang) * dist,
                                { kind: k % 2 === 0 ? 'ammo' : 'grain' },
                            );
                        }
                    }
                } else if (!budget.enabled) {
                    if (isMissileHit) playSound?.({ kind: 'missile', power: worldRad * 1.4, x: wx, y: surfElev, z: wz });
                    else if (isMissileIntercept) playSound?.({ kind: 'sam', power: worldRad * 1.25, x: wx, y: impAirY, z: wz });
                    else if (isFlakBurst) playSound?.({ kind: 'flak', power: worldRad, x: wx, y: impAirY, z: wz });
                    else if (isSamAirburst) playSound?.({ kind: 'sam', power: worldRad, x: wx, y: impAirY, z: wz });
                    else if (isArty) playSound?.({ kind: 'shell', power: worldRad, x: wx, y: surfElev, z: wz });
                    else if (isShieldBlock) playSound?.({ kind: 'shieldBlock', power: Math.max(0.55, worldRad), x: wx, y: surfElev, z: wz });
                } else if (isMissileLaunch) {
                    // 导弹发射冷/热点火助推动画：定向助推浓烟柱 + 炽热点火火核 + 迸射推进剂火星 + 瞬时照亮发射阵地！
                    const isAirLaunch = (pool.impZ[m] || 0) >= 0.014;
                    volumetricVfx?.spawnMissileLaunchPlume?.(wx, impAirY, wz, {
                        anchored: Boolean(origin),
                        scale: Math.max(0.55, worldRad * 0.95) * budget.explosionScale,
                        isAirLaunch,
                        isEnergy: isSiliconFaction,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 0,
                        sparkCount: isAirLaunch ? 10 : 18,
                        scale: 0.72,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    if (budget.allowFlashLights) {
                        gpuParticles?.pushFlashLight?.(wx, impAirY + 0.15, wz, isSiliconFaction ? 0x22d3ee : 0xfb923c, 7.5, 11.0, 0.28);
                    }
                } else if (isMissileHit) {
                    // 导弹击中地面/建筑 100x 多阶段高温爆轰动画（白热闪核 + 多瓣翻腾火球 + 升腾蘑菇烟柱 + 贴地冲击尘裙 + 炽热弹片！）
                    volumetricVfx?.spawnMissileImpactBlast?.(wx, surfElev, wz, {
                        scale: Math.max(0.68, worldRad * 1.05) * budget.explosionScale,
                        isEnergy: isSiliconFaction,
                        random,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 16,
                        sparkCount: 28,
                        scale: 0.92,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitExplosion(wx, surfElev, wz, {
                        intensity: 0.95 * budget.explosionScale,
                        isArtillery: true,
                        isEnergy: isSiliconFaction,
                    });
                    if (budget.allowFlashLights) {
                        gpuParticles?.pushFlashLight?.(wx, surfElev + 0.65, wz, isSiliconFaction ? 0x22d3ee : 0xf97316, 12.0, 18.0, 0.48);
                    }
                    playSound?.({ kind: 'missile', power: worldRad * 1.4, x: wx, y: surfElev, z: wz });
                } else if (isMissileIntercept) {
                    // 敌方导弹被防空速射机枪/高炮/SAM 在空中成功击落引爆：剧烈高空闪爆火球 + 浓烟团 + 坠落烧焦弹体碎片与火星！
                    volumetricVfx?.spawnMissileInterceptBlast?.(wx, impAirY, wz, {
                        scale: Math.max(0.68, worldRad * 1.0) * budget.explosionScale,
                        isEnergy: isSiliconFaction,
                        random,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 12,
                        sparkCount: 26,
                        scale: 0.88,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    if (budget.allowFlashLights) {
                        gpuParticles?.pushFlashLight?.(wx, impAirY, wz, isSiliconFaction ? 0x22d3ee : 0xfef08a, 11.0, 16.0, 0.42);
                    }
                    playSound?.({ kind: 'sam', power: worldRad * 1.25, x: wx, y: impAirY, z: wz });
                } else if (isFlakBurst) {
                    volumetricVfx?.spawnFlakAirburst(wx, impAirY, wz, { scale: Math.max(0.55, worldRad * 0.82) * budget.explosionScale, random });
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 2,
                        sparkCount: 8,
                        scale: 0.68,
                        isEnergy: false,
                        combatVfxBudget: budget,
                    });
                    playSound?.({ kind: 'flak', power: worldRad, x: wx, y: impAirY, z: wz });
                } else if (isSamAirburst) {
                    volumetricVfx?.spawnSamAirburst(wx, impAirY, wz, {
                        scale: Math.max(0.65, worldRad * 0.88) * budget.explosionScale,
                        isEnergy: isSiliconFaction,
                        random,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 7,
                        sparkCount: 14,
                        scale: 0.82,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    if (budget.allowFlashLights) {
                        gpuParticles?.pushFlashLight?.(wx, impAirY, wz, isSiliconFaction ? 0x22d3ee : 0xf97316, 8.5, 13.0, 0.38);
                    }
                    playSound?.({ kind: 'sam', power: worldRad, x: wx, y: impAirY, z: wz });
                } else if (isAaLaserHit) {
                    if (budget.allowLightning) {
                        volumetricVfx?.spawnLightningBurst(wx, impAirY, wz, { count: 3, radius: 0.92 });
                    }
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 2,
                        sparkCount: 10,
                        scale: 0.72,
                        isEnergy: true,
                        combatVfxBudget: budget,
                    });
                } else if (isEraAscend) {
                    volumetricVfx?.spawnEraAscensionSpectacle(wx, surfElev, wz, {
                        radius: Math.max(1.85, worldRad * 1.45),
                        eraIndex: fEra,
                    });
                    gpuParticles?.emitEraAscension(wx, surfElev, wz, { isSilicon: isSiliconFaction });
                } else if (isArty) {
                    volumetricVfx?.spawnVolumetricExplosion(wx, surfElev, wz, {
                        scale: Math.max(0.62, worldRad * 0.86) * budget.explosionScale,
                        isArtillery: true,
                        isEnergy: isSiliconFaction,
                        random,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 10,
                        sparkCount: 14,
                        scale: 0.90,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    playSound?.({ kind: 'shell', power: worldRad, x: wx, y: surfElev, z: wz });
                    gpuParticles?.emitExplosion(wx, surfElev, wz, {
                        intensity: 0.82 * budget.explosionScale,
                        isArtillery: true,
                        isEnergy: isSiliconFaction,
                    });
                } else if (isTank) {
                    volumetricVfx?.spawnVolumetricExplosion(wx, surfElev, wz, {
                        scale: Math.max(0.46, worldRad * 0.70) * budget.explosionScale,
                        isArtillery: false,
                        isEnergy: isSiliconFaction,
                        random,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 6,
                        sparkCount: 10,
                        scale: 0.70,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitExplosion(wx, surfElev, wz, {
                        intensity: 0.62 * budget.explosionScale,
                        isArtillery: false,
                        isEnergy: isSiliconFaction,
                    });
                } else if (isSpearThrust) {
                    // 长矛/铁盾矛兵直线穿刺矛芒（克制微缩比例，绝不触发弯月刀光！）
                    volumetricVfx?.spawnSpearThrustVfx?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        isEnergy: isSiliconFaction,
                        scale: Math.max(0.24, Math.min(0.42, worldRad * 1.12)),
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 0,
                        sparkCount: 2,
                        scale: 0.28,
                        isMelee: true,
                        isEnergy: isSiliconFaction,
                        dirX: impDirX,
                        dirZ: impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitSpearThrust?.(wx, surfElev, wz, { yaw: impYaw, isEnergy: isSiliconFaction });
                } else if (isBluntSmash) {
                    // 石棒/攻城工兵钝器重砸：紧致砂土木尘与微碎屑（零金属刀光！）
                    const smashScale = Math.max(0.26, Math.min(0.46, worldRad * 1.15));
                    volumetricVfx?.spawnBluntSmashVfx?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        scale: smashScale,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 4,
                        sparkCount: 1,
                        scale: 0.30,
                        isWood: true,
                        dirX: impDirX,
                        dirZ: impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitBluntSmash?.(wx, surfElev, wz, { scale: smashScale });
                } else if (isShieldBash || isShieldBlock) {
                    // 巨盾勇士/重甲盾卫：贴合盾面比例的微缩盾波 / 正面格挡火花（零刀光！）
                    const shieldEnergy = typedEnergy || isSiliconFaction;
                    volumetricVfx?.spawnShieldBashVfx?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        isBlock: isShieldBlock,
                        scale: Math.max(0.26, Math.min(0.44, worldRad * 1.18)),
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: isShieldBlock ? 0 : 1,
                        sparkCount: isShieldBlock ? 4 : 2,
                        scale: isShieldBlock ? 0.28 : 0.30,
                        isMelee: true,
                        isEnergy: shieldEnergy,
                        dirX: isShieldBlock ? -impDirX : impDirX,
                        dirZ: isShieldBlock ? -impDirZ : impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitShieldImpact?.(wx, surfElev, wz, { yaw: impYaw, isBlock: isShieldBlock });
                    if (isShieldBlock) {
                        playSound?.({ kind: 'shieldBlock', power: Math.max(0.55, worldRad), x: wx, y: surfElev, z: wz });
                    }
                } else if (isCavalryCharge) {
                    // 重装铁骑纵马冲锋：精干骑枪穿刺芒 + 贴地马蹄扬尘（克制不遮挡单位！）
                    const cavScale = Math.max(0.36, Math.min(0.58, worldRad * 1.20));
                    volumetricVfx?.spawnCavalryChargeVfx?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        scale: cavScale,
                        isEnergy: isSiliconFaction,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 3,
                        sparkCount: 4,
                        scale: 0.42,
                        isMelee: true,
                        isEnergy: isSiliconFaction,
                        dirX: impDirX,
                        dirZ: impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitCavalryCharge?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        scale: cavScale,
                    });
                } else if (isZombieBite) {
                    // 丧尸剧毒扑咬/爪击：紧凑翠绿交叉爪痕与细微飞溅（零金属刀光！）
                    volumetricVfx?.spawnZombieBiteVfx?.(wx, surfElev, wz, {
                        yaw: impYaw,
                        scale: Math.max(0.22, Math.min(0.36, worldRad * 1.05)),
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: 2,
                        sparkCount: 2,
                        scale: 0.26,
                        isBlood: true,
                        dirX: impDirX,
                        dirZ: impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitZombieBite?.(wx, surfElev, wz, { yaw: impYaw });
                } else if (isMelee) {
                    // 部落酋长战斧 / 百夫长战剑：克制微缩弯月刃光斩击！
                    const isCav = (pool.impRadius[m] || 0) >= 0.005;
                    volumetricVfx?.spawnMeleeSlashArc(wx, surfElev, wz, {
                        yaw: impYaw,
                        isCavalry: isCav,
                        isEnergy: isSiliconFaction,
                    });
                    ribbonTrails?.spawnDebrisAndSparks(wx, surfElev, wz, {
                        debrisCount: isCav ? 3 : 2,
                        sparkCount: isCav ? 7 : 6,
                        scale: isCav ? 0.36 : 0.26,
                        isMelee: true,
                        isEnergy: isSiliconFaction,
                        dirX: impDirX,
                        dirZ: impDirZ,
                        combatVfxBudget: budget,
                    });
                    gpuParticles?.emitMeleeClash(wx, surfElev, wz, { isCavalry: isCav });
                } else if (isMuzzle) {
                    const mz = impVis?.muzzle || null;
                    const mzScale = mz?.scale ?? ((pool.impRadius[m] || 0) >= 0.004 ? 1.4 : 0.9);
                    const isHeavy = mzScale >= 1.25 || (pool.impRadius[m] || 0) >= 0.004;
                    const isEnergyMz = Boolean(impVis?.isEnergy) || isSiliconFaction;
                    const flashY = origin?.y ?? surfElev;
                    volumetricVfx?.spawnMuzzleCone(wx, flashY, wz, {
                        yaw: impYaw,
                        pitch: origin?.pitch ?? 0,
                        anchored: Boolean(origin),
                        isHeavy,
                        isEnergy: isEnergyMz,
                    });
                    gpuParticles?.emitMuzzleFlash(wx, flashY, wz, { isHeavy, isEnergy: isEnergyMz, scale: mzScale, anchored: Boolean(origin) });
                    if (mz && mz.smokePuffs > 0 && gpuParticles && budget.allowTrailPuffs) {
                        gpuParticles.emitChimneySmoke(wx, origin?.y ?? surfElev + 0.14, wz, {
                            isDarkFire: Boolean(mz.smokeDark),
                            scale: Math.min(0.85, 0.28 * mzScale),
                        });
                    }
                    if (mz?.backblast && ribbonTrails) {
                        ribbonTrails.spawnDebrisAndSparks(wx, origin?.y ?? surfElev + 0.12, wz, {
                            debrisCount: 0,
                            sparkCount: 6,
                            scale: 0.62 * mzScale,
                            isEnergy: isEnergyMz,
                            dirX: -impDirX,
                            dirZ: -impDirZ,
                            combatVfxBudget: budget,
                        });
                    }
                    if (mz?.electricArc && volumetricVfx && budget.allowLightning) {
                        volumetricVfx.spawnLightningBurst(wx, impAirY, wz, {
                            count: mzScale >= 1.5 ? 2 : 1,
                            radius: 0.22 * mzScale,
                        });
                    }
                    if (mzScale >= 1.2 && budget.allowFlashLights) {
                        gpuParticles?.pushFlashLight?.(wx, origin?.y ?? surfElev + 0.16, wz, mz?.colorHex ?? (isEnergyMz ? 0x22d3ee : 0xfbbf24), 3.6 * mzScale, 6.5 * mzScale, 0.14);
                    }
                } else if (iKind === IMPACT_KINDS.SPARK) {
                    ribbonTrails?.spawnDebrisAndSparks(wx, impAirY, wz, {
                        debrisCount: 1,
                        sparkCount: 5,
                        scale: 0.52,
                        isMelee: true,
                        isEnergy: isSiliconFaction,
                        combatVfxBudget: budget,
                    });
                    if (!budget.reducedMotion) {
                        gpuParticles?.emitMeleeClash(wx, impAirY, wz, { isCavalry: false });
                    }
                }
            }

            // 仅在无外部 ribbonTrails 时用轻盈尖针弹片兜底（零圆球、零圆环）
            if (budget.enabled && !typed && !isMuzzle && !isMissileLaunch && !ribbonTrails && !isResupply && sparkCursor < MAX_SPARK_SHARDS) {
                const rawSparks = isArty || isEraAscend || isMissileHit || isMissileIntercept ? 4 : 2;
                const nSparks = budget.reducedMotion ? 1 : (budget.tier === 'low' ? Math.min(2, rawSparks) : rawSparks);
                for (let k = 0; k < nSparks && sparkCursor < MAX_SPARK_SHARDS; k += 1) {
                    const st = Math.min(1, t * 1.25);
                    if (st >= 0.96) continue;
                    const ang = m * 3.71 + k * ((Math.PI * 2) / nSparks);
                    const hDist = Math.max(0.22, worldRad) * easeOutQuart(st) * budget.speedScale;
                    const arcY = Math.max(0.03, 4 * 0.28 * st * (1 - st)) * budget.speedScale;
                    const shrink = 1 - st * st;
                    dummy.position.set(wx + Math.cos(ang) * hDist, impAirY + arcY, wz + Math.sin(ang) * hDist);
                    dummy.rotation.set(budget.allowTumbleAndFlicker ? st * 3.5 : 0, ang, 0);
                    dummy.scale.set(shrink, shrink, shrink * 1.4);
                    dummy.updateMatrix();
                    this.sparkMesh.setMatrixAt(sparkCursor, dummy.matrix);
                    col.copy(COL_FLASH).lerp(isEraAscend ? COL_GOLD : COL_FIRE, Math.min(1, st * 1.2));
                    this.sparkMesh.setColorAt(sparkCursor, col);
                    sparkCursor += 1;
                }
            }
        }

        commitInstancedRange(this.tracerMesh, tracerCursor, true);
        commitInstancedRange(this.shellMesh, shellCursor, true);
        commitInstancedRange(this.sparkMesh, sparkCursor, true);
        commitInstancedRange(this.arrowMesh, arrowCursor, true);
        commitInstancedRange(this.crossbowBoltMesh, boltCursor, true);
        commitInstancedRange(this.javelinMesh, javelinCursor, true);
        commitInstancedRange(this.boulderMesh, boulderCursor, true);
        commitInstancedRange(this.atRocketMesh, atRocketCursor, true);
        commitInstancedRange(this.railgunSlugMesh, railgunCursor, true);
        commitInstancedRange(this.tacticalBodyMesh, tacCursor, true);
        commitInstancedRange(this.tacticalAccentMesh, tacCursor, true);
        commitInstancedRange(this.tacticalThrusterMesh, tacCursor, true);
        commitInstancedRange(this.samBodyMesh, samCursor, true);
        commitInstancedRange(this.samAccentMesh, samCursor, true);
        commitInstancedRange(this.samThrusterMesh, samCursor, true);

        this.renderedMissiles = tacCursor + samCursor;
        this.renderedProjectiles = tracerCursor + shellCursor + arrowCursor + boltCursor + javelinCursor + boulderCursor + atRocketCursor + railgunCursor + this.renderedMissiles;
        this.renderedImpacts = dispatchedImpacts;
        if (budget.enabled) {
            this.impactModels.step(isPaused ? 0 : Math.max(0, Math.min(0.05, renderDt)), sampleSurfaceElev);
        }
        return this.renderedProjectiles;
    }

    dispose() {
        this._unsubAssets?.();
        this.impactModels.dispose();
        const disposedMats = new Set();
        [
            this.tracerMesh,
            this.shellMesh,
            this.sparkMesh,
            this.arrowMesh,
            this.crossbowBoltMesh,
            this.javelinMesh,
            this.boulderMesh,
            this.atRocketMesh,
            this.railgunSlugMesh,
            this.tacticalBodyMesh,
            this.tacticalAccentMesh,
            this.tacticalThrusterMesh,
            this.samBodyMesh,
            this.samAccentMesh,
            this.samThrusterMesh,
        ].forEach((m) => {
            m?.geometry?.dispose?.();
            if (m?.material && !disposedMats.has(m.material)) {
                disposedMats.add(m.material);
                m.material.dispose?.();
            }
        });
    }
}
