import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { IMPACT_KINDS, IMPACT_MATERIALS, IMPACT_SURFACES, ProjectilePool, PROJECTILE_KINDS } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { ALTITUDE_METRES, PLANE_X_METRES, PLANE_Y_METRES } from '@silicon-hegemony/core/game/battlefield/projectiles/armorBallistics.js';
import { WebglProjectilesLayer } from '../../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglRibbonTrailsLayer } from '../../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { PROJECTILE_IMPACT_PROFILES, spawnProjectileImpactEffects } from '../../src/map-webgl3d/webglProjectileImpactEffects.js';
import { WebglVolumetricVfxLayer } from '../../src/map-webgl3d/webglVolumetricVfxLayer.js';

test('16 种投射物经真实渲染入口分别派发接触特效，区分插地、甲面、空爆和入水', () => {
    const layer = new WebglProjectilesLayer();
    const volume = new WebglVolumetricVfxLayer();
    const pool = new ProjectilePool({ maxImpacts: 1 });
    const battlefieldSim = { projectiles: pool, accumulatorSec: 0 };
    const emit = (projectileKind, surface, z = 0) => {
        pool.spawnImpact({ kind: IMPACT_KINDS.SPARK, x: 0.45, y: 0.46, z, projectileKind, surface, duration: 0.6, yaw: 0.85 });
        layer.sync({ battlefieldSim, volumetricVfx: volume, sampleSurfaceElev: () => 0.5, isPaused: true });
    };
    const P = PROJECTILE_KINDS;
    const S = IMPACT_SURFACES;
    const count = (name) => layer.impactModels.buckets[name].mesh.count;
    try {
        assert.deepEqual(Object.keys(PROJECTILE_IMPACT_PROFILES).map(Number), Object.values(P));
        emit(P.ARROW, S.TERRAIN);
        assert.equal(count('arrow'), 1);
        const arrowGeo = layer.impactModels.buckets.arrow.mesh.geometry;
        emit(P.JAVELIN, S.TERRAIN);
        assert.equal(count('javelin'), 1);
        assert.equal(arrowGeo, layer.arrowMesh.geometry);
        assert.equal(layer.impactModels.buckets.javelin.mesh.geometry, layer.javelinMesh.geometry);
        assert.notEqual(arrowGeo, layer.javelinMesh.geometry);
        const gritBefore = count('grit');
        emit(P.RIFLE_TRACER, S.TERRAIN);
        assert.ok(count('grit') > gritBefore);
        emit(P.TANK_AP, S.VEHICLE, 0.004);
        assert.ok(count('metal') > 5);
        emit(P.AA_MG, S.AIR, 0.035);
        const matrix = new THREE.Matrix4();
        layer.impactModels.buckets.metal.mesh.getMatrixAt(count('metal') - 1, matrix);
        assert.ok(matrix.elements[13] > 3, '空中冲击保持实际飞行高度');
        const cracks = count('crack');
        const fireballs = volume.fireballs.length;
        emit(P.BOULDER, S.WATER);
        assert.ok(count('drop') >= 6);
        assert.equal(count('crack'), cracks);
        assert.equal(volume.fireballs.length, fireballs);
        emit(P.BOULDER, S.TERRAIN);
        assert.equal(count('crack'), cracks + 1);
        assert.ok(count('rock') >= 8);
        assert.equal(volume.fireballs.length, fireballs);

        for (const projectile of Object.values(P)) {
            layer.impactModels.clear();
            emit(projectile, S.STRUCTURE, 0.004);
            assert.ok(layer.impactModels.activeCount > 0, `弹种 ${projectile} 命中时应有专用模型`);
        }
    } finally {
        layer.dispose();
        volume.dispose();
    }
});

test('池槽位同帧复用时逐次触发，静止时保持姿态，残留模型按时消退', () => {
    const layer = new WebglProjectilesLayer();
    const pool = new ProjectilePool({ maxImpacts: 1 });
    const sync = (isPaused) => layer.sync({ battlefieldSim: { projectiles: pool }, sampleSurfaceElev: () => 0.5, renderDt: 0.05, isPaused });
    try {
        pool.spawnImpact({ x: 0.4, y: 0.4, projectileKind: PROJECTILE_KINDS.BOULDER, surface: IMPACT_SURFACES.TERRAIN });
        sync(true);
        const rocks = layer.impactModels.buckets.rock.items;
        const firstCount = rocks.length;
        const firstHeight = rocks[0].y;
        sync(true);
        assert.equal(rocks.length, firstCount);
        assert.equal(rocks[0].y, firstHeight);
        pool.spawnImpact({ x: 0.6, y: 0.6, projectileKind: PROJECTILE_KINDS.BOULDER, surface: IMPACT_SURFACES.TERRAIN });
        sync(false);
        assert.ok(rocks.length > firstCount);
        assert.ok(rocks[0].y > firstHeight);
        pool.impAlive[0] = 0;
        pool.impactActiveCount = 0;
        for (let i = 0; i < 48; i += 1) sync(false);
        assert.equal(layer.impactModels.activeCount, 0);
        assert.equal(layer.group.visible, false);
    } finally {
        layer.dispose();
    }
});

test('落地标枪与弓箭完整保留顶点木杆棕色而非发白，且实例着色匹配飞行中视觉档案', () => {
    const layer = new WebglProjectilesLayer();
    const pool = new ProjectilePool({ maxImpacts: 4 });
    const battlefieldSim = { projectiles: pool, accumulatorSec: 0 };
    try {
        for (const key of ['javelin', 'arrow']) {
            const { mesh } = layer.impactModels.buckets[key];
            const colorAttr = mesh.geometry.getAttribute('color');
            assert.ok(colorAttr && colorAttr.count > 0, `${key} 落地几何体必须保留顶点 color 属性，严禁合批丢色导致发白`);
            assert.equal(mesh.material.vertexColors, true, `${key} 落地材质必须开启 vertexColors`);
            let hasBrownWoodVert = false;
            for (let i = 0; i < colorAttr.count; i += 1) {
                const r = colorAttr.getX(i);
                const g = colorAttr.getY(i);
                const b = colorAttr.getZ(i);
                if (r > g && g > b && r < 0.7 && b < 0.15) {
                    hasBrownWoodVert = true;
                    break;
                }
            }
            assert.equal(hasBrownWoodVert, true, `${key} 落地几何体必须包含真实暖棕色木杆顶点色`);
        }

        pool.spawnImpact({
            kind: IMPACT_KINDS.SPARK,
            x: 0.48,
            y: 0.48,
            z: 0,
            projectileKind: PROJECTILE_KINDS.JAVELIN,
            surface: IMPACT_SURFACES.TERRAIN,
            duration: 0.65,
            yaw: 0.72,
        });
        layer.sync({ battlefieldSim, sampleSurfaceElev: () => 0.68, isPaused: true });
        const javItem = layer.impactModels.buckets.javelin.items[0];
        assert.ok(javItem, '标枪插地应生成 javelin 残留模型');
        assert.notEqual(javItem.color, 0xffffff, '标枪落地着色应同步飞行视觉配方暖棕/琥珀色调，不得硬编码纯白');
    } finally {
        layer.dispose();
    }
});

test('箭矢在木料中保留杆身，撞甲弹开，命中人体或入水时派发各自的接触效果', () => {
    const layer = new WebglProjectilesLayer();
    const pool = new ProjectilePool({ maxImpacts: 1 });
    const emit = (surface, material) => {
        layer.impactModels.clear();
        pool.spawnImpact({ x: 0.45, y: 0.45, z: 0.0009, yaw: Math.PI, normalYaw: 0,
            projectileKind: PROJECTILE_KINDS.ARROW, surface, material });
        layer.sync({ battlefieldSim: { projectiles: pool }, sampleSurfaceElev: () => 0.5, isPaused: true });
        return layer.impactModels.buckets;
    };
    try {
        const wood = emit(IMPACT_SURFACES.STRUCTURE, IMPACT_MATERIALS.WOOD);
        assert.ok(wood.arrow.items[0].fixed);
        assert.ok(wood.splinter.items.length > 0);
        const metal = emit(IMPACT_SURFACES.VEHICLE, IMPACT_MATERIALS.METAL);
        assert.ok(metal.arrow.items[0].vz > 0, '迎面撞甲后反弹回入射侧');
        assert.ok(!metal.arrow.items[0].fixed);
        const body = emit(IMPACT_SURFACES.UNIT, IMPACT_MATERIALS.FLESH);
        assert.ok(body.droplet.items.length > 0);
        assert.equal(body.rock.items.length, 0);
        const water = emit(IMPACT_SURFACES.WATER);
        assert.ok(water.foam.items.length > 0);
        assert.ok(water.drop.items.length > 0);
        assert.equal(water.arrow.items.length, 0);
    } finally {
        layer.dispose();
    }
});

test('同种炮弹在同一点连续爆炸时烟火有变化，读取同一事件仍得到相同布置', () => {
    const pool = new ProjectilePool({ maxImpacts: 1 });
    const blast = (surface = IMPACT_SURFACES.TERRAIN) => pool.spawnImpact({
        x: 0.44, y: 0.44, projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL, kind: IMPACT_KINDS.ARTILLERY_BLAST,
        surface, material: IMPACT_MATERIALS.SAND, radius: 0.010,
    });
    const render = () => {
        const layer = new WebglProjectilesLayer();
        const volume = new WebglVolumetricVfxLayer();
        const scorches = [];
        try {
            layer.sync({ battlefieldSim: { projectiles: pool }, volumetricVfx: volume, isPaused: true,
                gpuParticles: { spawnScorchDecal: (...args) => scorches.push(args) } });
            return { fire: volume.fireballs, smoke: volume.smokeVolumes, dust: volume.dustSkirts, scorches,
                drops: layer.impactModels.buckets.drop.mesh.count };
        } finally {
            layer.dispose();
            volume.dispose();
        }
    };
    blast();
    const first = render();
    assert.ok(first.fire.length >= 3 && first.dust.length === 1 && first.scorches.length === 1);
    blast();
    const second = render();
    assert.notDeepEqual(second.fire, first.fire);
    assert.notDeepEqual(second.smoke, first.smoke);
    assert.notEqual(second.dust[0].yaw, first.dust[0].yaw);
    assert.deepEqual(render(), second);

    blast(IMPACT_SURFACES.WATER);
    const wet = render();
    assert.ok(wet.drops > 0 && wet.fire.length === 1);
    assert.equal(wet.dust.length + wet.scorches.length, 0);
    blast(IMPACT_SURFACES.AIR);
    const air = render();
    assert.equal(air.drops + air.dust.length + air.scorches.length, 0);
});

test('装甲阻挡与跳弹冲击派发定向金属火花与对应音效且不触发爆炸火球，跳弹轨迹在接触点自然折角', () => {
    const layer = new WebglProjectilesLayer();
    const volume = new WebglVolumetricVfxLayer();
    const ribbons = new WebglRibbonTrailsLayer();
    const sounds = [];
    const scorches = [];
    try {
        // 1. 装甲阻挡与装甲跳弹各自派发定向火花与音效，均不生成火球或弹坑
        const okBlock = spawnProjectileImpactEffects({
            impactKind: IMPACT_KINDS.ARMOR_BLOCK,
            projectileKind: PROJECTILE_KINDS.RIFLE_TRACER,
            surface: IMPACT_SURFACES.VEHICLE,
            material: IMPACT_MATERIALS.METAL,
            wx: 1.0, wz: 2.0, groundY: 0.5, contactY: 0.6,
            yaw: 0, normalYaw: Math.PI, worldRad: 0.35,
            models: layer.impactModels, volumetricVfx: volume,
            gpuParticles: { spawnScorchDecal: (...a) => scorches.push(a) },
            playSound: (evt) => sounds.push(evt.kind),
        });
        assert.equal(okBlock, true);
        assert.equal(sounds.at(-1), 'armorBlock');
        assert.equal(volume.fireballs.length, 0);
        assert.equal(scorches.length, 0);
        assert.ok(layer.impactModels.buckets.sliver.items.length >= 5);

        layer.impactModels.clear();
        const okRicochet = spawnProjectileImpactEffects({
            impactKind: IMPACT_KINDS.ARMOR_RICOCHET,
            projectileKind: PROJECTILE_KINDS.TANK_AP,
            surface: IMPACT_SURFACES.VEHICLE,
            material: IMPACT_MATERIALS.METAL,
            wx: 1.0, wz: 2.0, groundY: 0.5, contactY: 0.6,
            yaw: -0.4, normalYaw: Math.PI * 0.5, worldRad: 0.45,
            models: layer.impactModels, volumetricVfx: volume,
            gpuParticles: { spawnScorchDecal: (...a) => scorches.push(a), pushFlashLight: () => {} },
            playSound: (evt) => sounds.push(evt.kind),
        });
        assert.equal(okRicochet, true);
        assert.equal(sounds.at(-1), 'ricochet');
        assert.equal(volume.fireballs.length, 0, '跳弹不得渲染成贯穿爆炸火球');
        assert.equal(scorches.length, 0);
        assert.ok(layer.impactModels.buckets.sliver.items.length >= 12);

        // 2. 用真实 Core 仿真驱动一次斜角跳弹，验证 WebGL 弹体坐标与丝带拖尾在跳弹接触点衔接
        const sim = new BattlefieldSimulation({ capacity: 16, seed: 5051 });
        const attacker = sim.registerFaction('attacker');
        const defender = sim.registerFaction('defender');
        sim.warMask[attacker] = 1 << defender;
        const tank = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
        sim.yaw[tank] = 0;
        sim._rebuildSpatialHash();

        const incidenceRad = (66 * Math.PI) / 180;
        const speedM = 160;
        const dirXM = -Math.cos(incidenceRad);
        const dirZM = Math.sin(incidenceRad);
        const slot = sim.projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.TANK_AP,
            factionIdx: attacker,
            x: 0.5 + (1.775 - dirXM * 10) / PLANE_X_METRES,
            y: 0.5 + (0 - dirZM * 10) / PLANE_Y_METRES,
            z: 1.0 / ALTITUDE_METRES,
            vx: (dirXM * speedM) / PLANE_X_METRES,
            vy: (dirZM * speedM) / PLANE_Y_METRES,
            vz: 0,
            gravity: 0.0009,
            damage: 60,
            armorPiercing: 1.0,
            penetrationTier: 3,
            splashRadius: 0.0028,
            maxLifeSec: 2.0,
        });

        const sampleElev = () => 0.68;
        layer.sync({ battlefieldSim: sim, volumetricVfx: volume, sampleSurfaceElev: sampleElev, renderDt: 0.05 });
        ribbons.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: sampleElev, projectilesLayer: layer, dt: 0.05 });

        sim.projectiles.step(0.05, sim, { worldSites: { byId: {}, revision: 1 } });
        sim.projectiles.step(0.05, sim, { worldSites: { byId: {}, revision: 1 } });
        assert.equal(sim.projectiles.ricochetCount[slot], 1);
        assert.equal(sim.projectiles.alive[slot], 1);

        layer.sync({ battlefieldSim: sim, volumetricVfx: volume, sampleSurfaceElev: sampleElev, renderDt: 0.05 });
        ribbons.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: sampleElev, projectilesLayer: layer, dt: 0.05 });

        assert.equal(ribbons._histBounceCount[slot], 1, '丝带拖尾应记录真实跳弹折角点');
        assert.ok(ribbons.renderedRibbons >= 1, '跳弹飞行中应继续渲染连续轨迹丝带');
        const renderedY = layer._projWorldY[slot];
        const expectedY = 0.68 + sim.projectiles.z[slot] * 88;
        assert.ok(Math.abs(renderedY - expectedY) < 0.03, `跳弹 3D 渲染高度(${renderedY})应与真实接触高度(${expectedY})一致`);
    } finally {
        layer.dispose();
        volume.dispose();
        ribbons.dispose();
    }
});
