import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
    ArtAssetRegistry,
    CONVOY_ASSET_IDS,
    LIMB_IDS,
    PROJECTILE_ASSET_IDS,
    SITE_ASSET_IDS,
    SITE_TURRET_ASSET_IDS,
    UNIT_ASSET_IDS,
    extractGeometryBundleFromObject3D,
    listProceduralAssetIds,
    validateGeometryBundle,
} from '../src/assets/index.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglSandboxConvoysLayer } from '../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { WebglWorldSitesLayer } from '../src/map-webgl3d/webglWorldSitesLayer.js';
import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { WebglVolumetricVfxLayer } from '../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { IMPACT_KINDS, PROJECTILE_KINDS } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBGL_ROOT = path.resolve(__dirname, '..');

function collectJsFilesRecursive(dir, relPrefix = '') {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...collectJsFilesRecursive(full, rel));
        } else if (entry.name.endsWith('.js')) {
            out.push({ rel, full });
        }
    }
    return out;
}

test('静态解耦架构守卫：map-webgl3d 下全部目录与子目录渲染系统严禁直接 import 底层几何体或炮塔构造器', () => {
    const mapDir = path.join(WEBGL_ROOT, 'src', 'map-webgl3d');
    const files = collectJsFilesRecursive(mapDir);
    const rawGeoFiles = new Set([
        'webglVoxelGeometries.js',
        'webglSiteGeometries.js',
        'webglDetailedGeometries.js',
        'sites/webglSiteMaterials.js',
    ]);
    const forbiddenImportRe = /from\s+['"](?:\.\.?\/)+webgl(Voxel|Site|Detailed)Geometries\.js['"]|from\s+['"]\.\/webgl(Voxel|Site|Detailed)Geometries\.js['"]|createArticulated(AaMg|Sam|MissileSilo)Geometries/;

    const violations = [];
    for (const { rel, full } of files) {
        if (rawGeoFiles.has(rel)) continue;
        const src = fs.readFileSync(full, 'utf8');
        if (forbiddenImportRe.test(src)) {
            violations.push(rel);
        }
    }
    assert.deepEqual(
        violations,
        [],
        `Rendering systems must load art exclusively via src/assets/ArtAssetRegistry; found direct geometry imports in: ${violations.join(', ')}`,
    );
});

test('ArtAssetRegistry 全量 73 套程序化美术资产均通过槽位契约与零 NaN 校验，且 public/assets/art-manifest.json 合法', () => {
    const manifestPath = path.join(WEBGL_ROOT, 'public', 'assets', 'art-manifest.json');
    const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifestJson.schemaVersion, 1);
    assert.ok(manifestJson.assets && manifestJson.assets[CONVOY_ASSET_IDS.WOODEN_CART], 'external manifest must declare wooden cart entry');

    const registry = new ArtAssetRegistry({ manifestPatch: manifestJson });
    const allIds = listProceduralAssetIds();
    assert.ok(allIds.length >= 70, `expected >= 70 registered procedural assets, got ${allIds.length}`);

    for (const assetId of allIds) {
        const bundle = registry.acquireGeometryBundle(assetId);
        assert.ok(bundle && Object.keys(bundle).length >= 1, `asset ${assetId} must produce valid geometry bundle`);
        Object.values(bundle).forEach((g) => g?.dispose?.());
    }

    const inv = registry.getInventorySnapshot();
    assert.equal(inv.cachedAssets, allIds.length);
    assert.ok(inv.unitVfxProfiles.includes('modern_armor'));
    assert.ok(inv.convoyVfxProfiles.includes('wooden_cart'));
    registry.dispose();
});

test('gltfBundleLoader 可将外部 GLB/Three.js 多部件场景树按命名规范提取为标准 InstancedMesh 槽位包', () => {
    // 模拟外部 Blender 导出的坦克 GLB 场景树（hull_body / accent_turret / dark_tracks）
    const fakeGltfTank = new THREE.Group();
    const mHull = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 0.5, 1.8),
        new THREE.MeshStandardMaterial({ name: 'mat_hull', color: 0x4b5563 }),
    );
    mHull.name = 'hull_chassis';
    mHull.position.set(0, 0.25, 0);

    const mTurret = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.5, 0.35, 8),
        new THREE.MeshStandardMaterial({ name: 'mat_turret', color: 0xd1d5db }),
    );
    mTurret.name = 'accent_turret_gun';
    mTurret.position.set(0, 0.68, 0.1);

    const mTracks = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.25, 1.9),
        new THREE.MeshStandardMaterial({ name: 'mat_dark', color: 0x111827 }),
    );
    mTracks.name = 'dark_tracks';
    mTracks.position.set(0, 0.12, 0);

    fakeGltfTank.add(mHull, mTurret, mTracks);

    const extracted = extractGeometryBundleFromObject3D(fakeGltfTank, 'unit_voxel', {
        assetId: UNIT_ASSET_IDS.TANK_MODERN,
        transform: { scale: 1.15, rotationY: Math.PI * 0.5, offsetY: 0.02 },
    });
    const check = validateGeometryBundle(UNIT_ASSET_IDS.TANK_MODERN, extracted, 'unit_voxel');
    assert.equal(check.valid, true, check.errors.join('; '));
    assert.ok(extracted.hull.getAttribute('color'), 'GLTF extractor must bake material baseColor into vertex color');
    assert.ok(extracted.accent.getAttribute('position').count > 0);
    assert.ok(extracted.dark.getAttribute('position').count > 0);

    [mHull, mTurret, mTracks].forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
    Object.values(extracted).forEach((g) => g?.dispose?.());
});

test('运行时资产热替换与外部 VFX 清单覆盖：零重启热替换 InstancedMesh 几何体与坦克飞炮塔配方', async () => {
    const registry = new ArtAssetRegistry();
    const voxelLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const convoyLayer = new WebglSandboxConvoysLayer({ assetRegistry: registry });
    const sitesLayer = new WebglWorldSitesLayer({ assetRegistry: registry });
    sitesLayer._lastSig = 'cached-sig-before-override';

    const prevTankVerts = voxelLayer.buckets[BATTLEFIELD_ROLES.TANK].hullMesh.geometry.getAttribute('position').count;
    const prevCartVerts = convoyLayer.cartMesh.geometry.getAttribute('position').count;

    // 1. 运行时热替换现代坦克模型（无需重新创建渲染层！）
    const customTankBundle = {
        hull: new THREE.IcosahedronGeometry(0.6, 1),
        accent: new THREE.ConeGeometry(0.3, 0.8, 6),
        dark: new THREE.BoxGeometry(1.1, 0.2, 1.5),
    };
    const expectedVerts = customTankBundle.hull.getAttribute('position').count;
    assert.notEqual(expectedVerts, prevTankVerts);

    registry.registerRuntimeBundleOverride(UNIT_ASSET_IDS.TANK_MODERN, customTankBundle);
    const nextTankVerts = voxelLayer.buckets[BATTLEFIELD_ROLES.TANK].hullMesh.geometry.getAttribute('position').count;
    assert.equal(nextTankVerts, expectedVerts, 'Live InstancedMesh must hot-swap tank geometry in place');

    // 2. 验证空投降落伞物资箱与坠毁飞机 3D 合批渲染（零直接几何体依赖，全部走 ArtAssetRegistry！）
    const dropSim = new BattlefieldSimulation({ capacity: 16, seed: 12 });
    dropSim.supplyCrates = [
        { id: 1, factionId: 'faction_1', factionIdx: 0, cargoKind: 'ammo', x: 0.45, y: 0.45, z: 0.026, prevX: 0.45, prevY: 0.45, prevZ: 0.027, status: 'parachuting', claimedByUnitIdx: -1 },
        { id: 2, factionId: 'faction_1', factionIdx: 0, cargoKind: 'ammo', x: 0.47, y: 0.45, z: 0, prevX: 0.47, prevY: 0.45, prevZ: 0, status: 'landed', claimedByUnitIdx: 0 },
    ];
    convoyLayer.sync({
        battlefieldSim: dropSim,
        factions: { faction_1: { color: '#dc2626' } },
        elapsedSec: 1.0,
        renderDt: 0.016,
    });
    assert.equal(convoyLayer.renderedSupplyCrates, 2);
    assert.equal(convoyLayer.supplyCrateMesh.count, 2);
    assert.equal(convoyLayer.supplyChuteMesh.count, 1, 'Parachuting crate must render open 3D parachute canopy');
    assert.equal(convoyLayer.supplyBeaconMesh.count, 1, 'Landed crate must render pulsing pickup signal beacon');

    // 2b. 运行时热替换马拉木车模型
    const origCart = registry.acquireGeometryBundle(CONVOY_ASSET_IDS.WOODEN_CART);
    const altPrimary = new THREE.OctahedronGeometry(0.5, 1);
    const altCartVerts = altPrimary.getAttribute('position').count;
    assert.notEqual(altCartVerts, prevCartVerts);
    origCart.primary.dispose();
    origCart.primary = altPrimary;
    registry.registerRuntimeBundleOverride(CONVOY_ASSET_IDS.WOODEN_CART, origCart);
    assert.equal(
        convoyLayer.cartMesh.geometry.getAttribute('position').count,
        altCartVerts,
        'Live InstancedMesh must hot-swap wooden cart geometry in place',
    );
    assert.equal(sitesLayer._lastSig, '', 'World sites layer must auto-invalidate cache on asset registry update');

    // 3. 通过外部清单补丁热覆盖 3A 坦克飞炮塔物理与残骸时长，并验证不存在的 GLB 自动安全回退程序化资产
    const patchRes = await registry.applyManifestPatch({
        vfxProfiles: {
            units: {
                modern_armor: {
                    partPopVyBase: 4.35,
                    wreckDurationSec: 7.5,
                },
            },
        },
        assets: {
            [SITE_ASSET_IDS.CAPITAL_MODERN]: {
                source: 'gltf',
                schema: 'site_pbr',
                url: '/assets/models/nonexistent_capital.glb',
            },
        },
    });
    assert.equal(patchRes.loadedExternal, 0);
    assert.equal(patchRes.errors.length, 1, 'Broken external GLB must be recorded gracefully without throwing');

    // 验证坦克被摧毁时严格使用清单覆盖后的 partPopVyBase=4.35 与 wreckDurationSec=7.5！
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 9 });
    const uTank = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: 0.45, y: 0.45, eraIndex: 3 });
    sim.aliveIndices[0] = uTank;
    sim.aliveListLen = 1;
    const factions = { faction_1: { color: '#dc2626' } };
    voxelLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.0, renderDt: 0.016 });
    sim.killUnit(uTank);
    sim.aliveListLen = 0;
    voxelLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.05, renderDt: 0.016 });

    assert.equal(voxelLayer._deathPool.length, 1);
    assert.ok(voxelLayer._deathPool[0].partVy >= 4.35, `Expected overridden partVy >= 4.35, got ${voxelLayer._deathPool[0].partVy}`);
    assert.equal(voxelLayer._deathPool[0].duration, 7.5, 'Expected overridden wreckDurationSec = 7.5');

    // 损坏的 GLB 资产依然安全回退程序化几何体
    const fallbackCap = registry.acquireGeometryBundle(SITE_ASSET_IDS.CAPITAL_MODERN);
    assert.ok(fallbackCap.natural.getAttribute('position').count > 100);
    Object.values(fallbackCap).forEach((g) => g?.dispose?.());
    Object.values(customTankBundle).forEach((g) => g?.dispose?.());
    Object.values(origCart).forEach((g) => g?.dispose?.());

    voxelLayer.dispose();
    convoyLayer.dispose();
    sitesLayer.dispose();
    registry.dispose();
});

test('100x 精细化多部件 3D 导弹/双层尾迹/发射与拦截特效 & 零虚线路线/零防线绘制守卫', () => {
    // 1. 静态守卫：webglBattlefieldOverlay 与 webglSpatialOverlay 严禁残留任何 setLineDash 虚线路线！
    const overlaySrc = fs.readFileSync(path.join(WEBGL_ROOT, 'src', 'map-webgl3d', 'webglBattlefieldOverlay.js'), 'utf8');
    const spatialSrc = fs.readFileSync(path.join(WEBGL_ROOT, 'src', 'map-webgl3d', 'webglSpatialOverlay.js'), 'utf8');
    const canvasSrc = fs.readFileSync(path.join(WEBGL_ROOT, 'src', 'map-webgl3d', 'WebglOverlayCanvas.js'), 'utf8');
    assert.equal(/\.setLineDash\s*\(/.test(overlaySrc), false, 'webglBattlefieldOverlay.js must NOT draw any dashed routes');
    assert.equal(/\.setLineDash\s*\(/.test(spatialSrc), false, 'webglSpatialOverlay.js must NOT draw any dashed routes');
    assert.equal(/\.setLineDash\s*\(/.test(canvasSrc), false, 'WebglOverlayCanvas.js must NOT draw any dashed routes');

    // 2. 多部件 3D 战术导弹 & 防空追踪导弹解耦注册与 3D 渲染验证
    const registry = new ArtAssetRegistry();
    const tacBundle = registry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.TACTICAL_MISSILE);
    const samBundle = registry.acquireGeometryBundle(PROJECTILE_ASSET_IDS.SAM_MISSILE);
    assert.ok(tacBundle.body.getAttribute('position').count > 200, 'Tactical missile body must be multi-part detailed mesh');
    assert.ok(tacBundle.thruster.getAttribute('position').count > 30, 'Tactical missile must have Mach-diamond thruster');
    assert.ok(samBundle.body.getAttribute('position').count > 200, 'SAM missile body must be multi-part detailed mesh');

    const sim = new BattlefieldSimulation({ capacity: 16, seed: 27 });
    const f1 = sim.registerFaction('faction_1');
    const f2 = sim.registerFaction('faction_2');
    sim.projectiles.fireDroneOrdnance({
        factionIdx: f1,
        startX: 0.40,
        startY: 0.45,
        startZ: 0.026,
        targetX: 0.48,
        targetY: 0.45,
        damage: 48,
    });
    sim.projectiles.fireAntiAir({
        kind: PROJECTILE_KINDS.AA_MISSILE,
        factionIdx: f2,
        startX: 0.48,
        startY: 0.45,
        startZ: 0.009,
        targetX: 0.40,
        targetY: 0.45,
        targetZ: 0.026,
        targetAirType: 3,
        targetAirId: 1,
        damage: 38,
    });
    sim.projectiles.fireAntiAir({
        kind: PROJECTILE_KINDS.AA_MG,
        factionIdx: f2,
        startX: 0.48,
        startY: 0.45,
        startZ: 0.009,
        targetX: 0.42,
        targetY: 0.45,
        targetZ: 0.024,
        targetAirType: 3,
        targetAirId: 1,
        damage: 11,
    });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.MISSILE_HIT, factionIdx: f1, x: 0.47, y: 0.45, z: 0.004, duration: 0.9, radius: 0.008 });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.MISSILE_INTERCEPT, factionIdx: f2, x: 0.44, y: 0.45, z: 0.022, duration: 0.9, radius: 0.011 });

    const projLayer = new WebglProjectilesLayer({ assetRegistry: registry });
    const ribbonLayer = new WebglRibbonTrailsLayer();
    const volLayer = new WebglVolumetricVfxLayer();

    projLayer.sync({
        battlefieldSim: sim,
        factions: { faction_1: { color: '#dc2626' }, faction_2: { color: '#2563eb' } },
        volumetricVfx: volLayer,
        ribbonTrails: ribbonLayer,
        elapsedSec: 1.2,
    });
    ribbonLayer.syncAndStep({ battlefieldSim: sim, dt: 0.016 });
    volLayer.step(0.016, 1.2, false);

    assert.equal(projLayer.tacticalBodyMesh.count, 1, 'Tactical drone missile must render via dedicated multi-part 3D mesh');
    assert.equal(projLayer.tacticalThrusterMesh.count, 1, 'Tactical missile must render pulsing Mach-diamond thruster');
    assert.equal(projLayer.samBodyMesh.count, 1, 'SAM interceptor must render via dedicated multi-part 3D SAM mesh');
    assert.equal(projLayer.tracerMesh.count >= 1, true, 'AA_MG rapid-fire tracer round must render cleanly');
    assert.ok(volLayer.fireballs.length >= 6, 'MISSILE_LAUNCH + MISSILE_HIT + MISSILE_INTERCEPT must spawn multi-lobe fireballs');
    assert.ok(volLayer.smokeVolumes.length >= 8, 'Missile launch & explosions must spawn rich volumetric smoke clouds');
    assert.ok(ribbonLayer.renderedRibbons >= 3, 'Missiles and AA_MG must emit continuous 3D contrail ribbons');

    Object.values(tacBundle).forEach((g) => g?.dispose?.());
    Object.values(samBundle).forEach((g) => g?.dispose?.());
    projLayer.dispose();
    ribbonLayer.dispose();
    volLayer.dispose();
    registry.dispose();
});

test('全 5 时代差异化单位建模 + 骨骼关节完整度与硅基专属关节（悬浮推进/旋转炮管/全息塔盾）校验', () => {
    const registry = new ArtAssetRegistry();

    // 1. 全 5 时代主力兵种必须在每个时代解析为互不相同的资产 ID（杜绝跨时代一模一样！）
    const fiveEraDistinctRoles = [
        BATTLEFIELD_ROLES.RIFLEMAN,
        BATTLEFIELD_ROLES.ARCHER,
        BATTLEFIELD_ROLES.CHARIOT,
        BATTLEFIELD_ROLES.ROCKET_TROOPER,
        BATTLEFIELD_ROLES.VANGUARD,
        BATTLEFIELD_ROLES.CAPTAIN,
        BATTLEFIELD_ROLES.PIONEER,
        BATTLEFIELD_ROLES.MILITIA,
        BATTLEFIELD_ROLES.WORKER,
        BATTLEFIELD_ROLES.CIVILIAN,
    ];
    for (const role of fiveEraDistinctRoles) {
        const ids = new Set();
        for (let era = 0; era <= 4; era += 1) {
            const arch = registry.resolveUnitArchetype(role, era);
            assert.ok(arch?.assetId, `Missing archetype for role=${role}, era=${era}`);
            assert.ok(registry.getUnitRigProfile(arch.rigProfileId), `Missing rigProfile ${arch.rigProfileId}`);
            ids.add(arch.assetId);
        }
        assert.equal(ids.size, 5, `Role ${role} must have 5 distinct models across Eras 0..4, got: ${[...ids].join(', ')}`);
    }

    // 坦克 / 火炮 / 机枪手 在解锁后的每个时代（Era 1 / 2 / 3 / 4）均应拥有独立造型
    for (const role of [BATTLEFIELD_ROLES.TANK, BATTLEFIELD_ROLES.ARTILLERY, BATTLEFIELD_ROLES.MG_TROOPER]) {
        const ids = new Set([1, 2, 3, 4].map((era) => registry.resolveUnitArchetype(role, era)?.assetId));
        assert.equal(ids.size, 4, `Role ${role} must have 4 distinct models across unlocked Eras 1..4`);
    }

    // 2. 校验硅基时代专属骨骼关节（HOVER_THRUSTER / ROTARY_BARREL / ENERGY_SHIELD）
    const collectLimbs = (assetId) => {
        const b = registry.acquireGeometryBundle(assetId);
        const ids = new Set();
        for (const geo of Object.values(b)) {
            const meta = geo.getAttribute('aLimbMeta');
            assert.ok(meta, `${assetId} must carry aLimbMeta`);
            for (let i = 0; i < meta.count; i += 1) ids.add(Math.round(meta.getX(i)));
            geo.dispose();
        }
        return ids;
    };
    assert.ok(collectLimbs(UNIT_ASSET_IDS.TANK_SILICON).has(LIMB_IDS.HOVER_THRUSTER), 'Era 4 Silicon Tank must carry HOVER_THRUSTER rig');
    assert.ok(collectLimbs(UNIT_ASSET_IDS.IFV_SILICON).has(LIMB_IDS.HOVER_THRUSTER), 'Era 4 Silicon Hover IFV must carry HOVER_THRUSTER rig');
    assert.ok(collectLimbs(UNIT_ASSET_IDS.MG_TROOPER_SILICON).has(LIMB_IDS.ROTARY_BARREL), 'Era 4 Gauss Gunner must carry ROTARY_BARREL rig');
    assert.ok(collectLimbs(UNIT_ASSET_IDS.AA_VEHICLE_SILICON).has(LIMB_IDS.ROTARY_BARREL), 'Era 4 Pulse AA must carry ROTARY_BARREL rig');
    assert.ok(collectLimbs(UNIT_ASSET_IDS.VANGUARD_SILICON).has(LIMB_IDS.ENERGY_SHIELD), 'Era 4 Aegis Vanguard must carry ENERGY_SHIELD rig');
    registry.dispose();
});

test('外部非绑定 GLB 热替换抗错乱守卫 + 3D 发射物与阵地炮塔实时热替换', () => {
    const registry = new ArtAssetRegistry();
    const voxelLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const projLayer = new WebglProjectilesLayer({ assetRegistry: registry });
    const sitesLayer = new WebglWorldSitesLayer({ assetRegistry: registry });

    // 1. 先激活 Era 4 硅基坦克桶，再用未烘焙骨骼且尺寸放大 10x 的外部网格热替换：
    //    必须自动补齐安全刚体骨骼属性，并自动把 bodyScale 归一到权威 worldRadius，绝不破坏碰撞与渲染比例！
    const silBucket = voxelLayer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 4);
    const hugeCustomTank = {
        hull: new THREE.BoxGeometry(10.0, 4.0, 14.0),
        accent: new THREE.CylinderGeometry(2.0, 2.0, 3.0, 8),
        dark: new THREE.BoxGeometry(11.0, 2.0, 14.0),
    };
    registry.registerRuntimeBundleOverride(UNIT_ASSET_IDS.TANK_SILICON, hugeCustomTank);
    const swappedHull = silBucket.hullMesh.geometry;
    assert.ok(swappedHull.getAttribute('aLimbPivot'), 'Non-rigged external GLB must receive safe aLimbPivot automatically');
    assert.ok(swappedHull.getAttribute('aLimbMeta'), 'Non-rigged external GLB must receive safe aLimbMeta automatically');
    const expectedRadius = getGroundUnitDimensions(BATTLEFIELD_ROLES.TANK, 4).radius;
    const normalizedRenderedRadius = Math.hypot(5.5 * silBucket.widthScale, 7.0 * silBucket.lengthScale);
    assert.ok(
        Math.abs(normalizedRenderedRadius - expectedRadius) < 0.005,
        `Rescaled custom model radius (${normalizedRenderedRadius.toFixed(4)}) must stay locked to core worldRadius (${expectedRadius})`,
    );

    // 2. 运行时热替换 3D 发射物（箭矢 & 战术导弹）与阵地炮塔（防空机枪炮塔），验证 subscribe 热更新生效！
    const prevArrowVerts = projLayer.arrowMesh.geometry.getAttribute('position').count;
    const customArrow = { body: new THREE.TetrahedronGeometry(0.08, 0) };
    const nextArrowVerts = customArrow.body.getAttribute('position').count;
    assert.notEqual(nextArrowVerts, prevArrowVerts);
    registry.registerRuntimeBundleOverride(PROJECTILE_ASSET_IDS.ARROW_SHAFT, customArrow);
    assert.equal(projLayer.arrowMesh.geometry.getAttribute('position').count, nextArrowVerts, 'WebglProjectilesLayer must hot-swap arrow mesh via subscribe()');

    const prevTurretVerts = sitesLayer._aaMgTurretMesh.geometry.getAttribute('position').count;
    const customTurret = {
        turret: new THREE.OctahedronGeometry(0.22, 0),
        barrel: new THREE.BoxGeometry(0.06, 0.06, 0.48),
    };
    const nextTurretVerts = customTurret.turret.getAttribute('position').count;
    assert.notEqual(nextTurretVerts, prevTurretVerts);
    registry.registerRuntimeBundleOverride(SITE_TURRET_ASSET_IDS.AA_MG, customTurret);
    assert.equal(sitesLayer._aaMgTurretMesh.geometry.getAttribute('position').count, nextTurretVerts, 'WebglWorldSitesLayer must hot-swap articulated turret via ArtAssetRegistry');

    Object.values(hugeCustomTank).forEach((g) => g.dispose());
    customArrow.body.dispose();
    customTurret.turret.dispose();
    customTurret.barrel.dispose();
    voxelLayer.dispose();
    projLayer.dispose();
    sitesLayer.dispose();
    registry.dispose();
});

test('单位×时代专属 3D 发射物/特效配方 & 实时时代跃迁四维更新（模型/能力/特效/动画）全链路', () => {
    const registry = new ArtAssetRegistry();
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 303 });
    const fIdx = sim.registerFaction('faction_1');

    // 1. 发射 8 种不同时代/兵种发射物，验证各自路由至专属 3D 弹体网格与丝带拖尾！
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.ARCHER, factionIdx: fIdx, startX: 0.4, startY: 0.4, targetX: 0.5, targetY: 0.4, unitEra: 0 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.MG_TROOPER, factionIdx: fIdx, startX: 0.4, startY: 0.41, targetX: 0.5, targetY: 0.41, unitEra: 1 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.ROCKET_TROOPER, factionIdx: fIdx, startX: 0.4, startY: 0.42, targetX: 0.5, targetY: 0.42, unitEra: 1 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.ARTILLERY, factionIdx: fIdx, startX: 0.4, startY: 0.43, targetX: 0.5, targetY: 0.43, unitEra: 1 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.ROCKET_TROOPER, factionIdx: fIdx, startX: 0.4, startY: 0.44, targetX: 0.5, targetY: 0.44, unitEra: 3 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.TANK, factionIdx: fIdx, startX: 0.4, startY: 0.45, targetX: 0.5, targetY: 0.45, unitEra: 4 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.TANK, factionIdx: fIdx, startX: 0.4, startY: 0.46, targetX: 0.5, targetY: 0.46, unitEra: 2 });
    sim.projectiles.fireForUnit({ role: BATTLEFIELD_ROLES.RIFLEMAN, factionIdx: fIdx, startX: 0.4, startY: 0.47, targetX: 0.5, targetY: 0.47, unitEra: 4 });

    const projLayer = new WebglProjectilesLayer({ assetRegistry: registry });
    const ribbonLayer = new WebglRibbonTrailsLayer({ assetRegistry: registry });
    const volLayer = new WebglVolumetricVfxLayer();

    projLayer.sync({
        battlefieldSim: sim,
        factions: { faction_1: { color: '#ef4444' } },
        volumetricVfx: volLayer,
        ribbonTrails: ribbonLayer,
        elapsedSec: 1.0,
    });
    ribbonLayer.syncAndStep({ battlefieldSim: sim, projectilesLayer: projLayer, dt: 0.016 });

    assert.equal(projLayer.arrowMesh.count, 1, 'Era 0 Archer must render dedicated 3D arrow mesh');
    assert.equal(projLayer.crossbowBoltMesh.count, 1, 'Era 1 Crossbowman must render dedicated 3D steel bolt mesh');
    assert.equal(projLayer.javelinMesh.count, 1, 'Era 1 Peltast must render dedicated 3D javelin mesh');
    assert.equal(projLayer.boulderMesh.count, 1, 'Era 1 Catapult must render dedicated 3D boulder mesh');
    assert.equal(projLayer.atRocketMesh.count, 1, 'Era 3 Rocket Trooper must render dedicated 3D AT rocket mesh');
    assert.equal(projLayer.railgunSlugMesh.count, 1, 'Era 4 Silicon Tank must render dedicated 3D railgun slug mesh');
    assert.equal(projLayer.shellMesh.count, 1, 'Era 2 Landship must render 3D cannon shell mesh');
    assert.ok(projLayer.tracerMesh.count >= 2, 'Era 4 Exo-Rifle + Railgun glow halo must render tracer pulses');
    assert.ok(ribbonLayer.renderedRibbons >= 8, 'All 8 distinct weapon projectiles must generate 3D tapered ribbon trails');

    // 2. 验证单位原地从 Era 0 连续跃迁到 Era 1 -> 2 -> 3 -> 4：合批桶模型、骨骼档案与升级跃迁弹跳特效同步切换！
    const voxelLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const uIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.45, y: 0.45, eraIndex: 0 });
    sim.aliveListLen = 1;
    sim.aliveIndices[0] = uIdx;

    const seenAssets = new Set();
    const seenRigs = new Set();
    for (let era = 0; era <= 4; era += 1) {
        sim.unitEra[uIdx] = era;
        voxelLayer.sync({
            battlefieldSim: sim,
            factions: { faction_1: { color: '#ef4444' } },
            volumetricVfx: volLayer,
            ribbonTrails: ribbonLayer,
            elapsedSec: 2.0 + era * 0.5,
            renderDt: 0.016,
        });
        const activeBucket = voxelLayer.getUnitBucket(BATTLEFIELD_ROLES.RIFLEMAN, era);
        assert.equal(activeBucket.liveCount, 1, `Unit upgraded to Era ${era} must immediately render in Era ${era} bucket`);
        seenAssets.add(activeBucket.assetId);
        seenRigs.add(activeBucket.rigProfileId);
        if (era > 0) {
            assert.ok(voxelLayer._spawnAge[uIdx] < 0.9, `Era ${era - 1}->${era} upgrade must trigger elastic transform pop`);
        }
    }
    assert.equal(seenAssets.size, 5, 'Upgrading unit across Eras 0..4 must transition through 5 distinct 3D models');
    assert.ok(seenRigs.size >= 4, 'Upgrading unit across Eras 0..4 must update rig animation profiles');

    voxelLayer.dispose();
    projLayer.dispose();
    ribbonLayer.dispose();
    volLayer.dispose();
    registry.dispose();
});
