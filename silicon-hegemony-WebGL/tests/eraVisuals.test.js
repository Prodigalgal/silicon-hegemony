import test from 'node:test';
import assert from 'node:assert/strict';

import { createDefaultCampaignStartConfig } from '../src/components/setup/setupConfigState.js';
import {
    createVoxelArcherBundle,
    createVoxelCatapultBundle,
    createVoxelCavalryBundle,
    createVoxelClubMilitiaBundle,
    createVoxelSpearmanBundle,
    createVoxelTribalChiefBundle,
    createVoxelWoodenCartBundle,
} from '../src/map-webgl3d/webglVoxelGeometries.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglGpuParticlesLayer } from '../src/map-webgl3d/webglGpuParticlesLayer.js';
import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglVolumetricVfxLayer } from '../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { WebglSandboxConvoysLayer } from '../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { drawPixelSandboxOverlay } from '../src/map-webgl3d/webglBattlefieldOverlay.js';
import {
    createAirbaseBundle,
    createCapitalClassicalBundle,
    createCapitalModernBundle,
    createCapitalPrimitiveBundle,
    createCapitalSiliconBundle,
    createFarmsteadAncientBundle,
    createGranaryAncientBundle,
    createMilFactoryBundle,
    createNavalBaseAncientBundle,
    createNavalBaseBundle,
    createResidentialAncientBundle,
} from '../src/map-webgl3d/webglSiteGeometries.js';
import { getDefaultArtAssetRegistry, SITE_ASSET_IDS } from '../src/assets/index.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { IMPACT_KINDS } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';

function assertValidGeometry(geo, label) {
    assert.ok(geo, `${label} geometry must exist`);
    const pos = geo.getAttribute('position');
    assert.ok(pos && pos.count > 0, `${label} must have vertices`);
    for (let i = 0; i < pos.array.length; i += 1) {
        assert.ok(Number.isFinite(pos.array[i]), `${label} vertex[${i}] must be finite`);
    }
}

test('Setup 默认开局配置指向原始部落（文明演进）', () => {
    const cfg = createDefaultCampaignStartConfig();
    assert.equal(cfg.startingEra, 'primitive');
});

test('原始/古典 6 套专属体素兵种与木轮辎重车几何体均完整无 NaN', () => {
    const unitFactories = [
        ['spearman', createVoxelSpearmanBundle],
        ['archer', createVoxelArcherBundle],
        ['cavalry', createVoxelCavalryBundle],
        ['catapult', createVoxelCatapultBundle],
        ['clubMilitia', createVoxelClubMilitiaBundle],
        ['tribalChief', createVoxelTribalChiefBundle],
    ];
    for (const [name, fn] of unitFactories) {
        const b = fn();
        assertValidGeometry(b.hull, `${name}.hull`);
        assertValidGeometry(b.accent, `${name}.accent`);
        assertValidGeometry(b.dark, `${name}.dark`);
        b.hull.dispose();
        b.accent.dispose();
        b.dark.dispose();
    }

    const cart = createVoxelWoodenCartBundle();
    assertValidGeometry(cart.primary, 'woodenCart.primary');
    assertValidGeometry(cart.secondary, 'woodenCart.secondary');
    assertValidGeometry(cart.accent, 'woodenCart.accent');
    assertValidGeometry(cart.horseLegsA, 'woodenCart.horseLegsA');
    assertValidGeometry(cart.horseLegsB, 'woodenCart.horseLegsB');
    assertValidGeometry(cart.cargoGrain, 'woodenCart.cargoGrain');
    assertValidGeometry(cart.cargoMaterials, 'woodenCart.cargoMaterials');
    assertValidGeometry(cart.cargoAmmo, 'woodenCart.cargoAmmo');
    assertValidGeometry(cart.cargoTrade, 'woodenCart.cargoTrade');
    assertValidGeometry(cart.cargoRefugee, 'woodenCart.cargoRefugee');
    assert.ok(cart.secondary.getAttribute('color'), '马拉木轮大车应包含写实顶点色（橡木/铁箍木轮/栗色挽马/车夫）');
    assert.ok(cart.cargoGrain.getAttribute('color'), '粮车货载应包含金黄麦穗与麻袋顶点色');
    Object.values(cart).forEach((g) => g?.dispose?.());
});

test('WebglVoxelUnitsLayer 按全 5 时代 unitEra 准确分流独立合批桶并支持阵亡物理残骸', () => {
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 42 });
    const uSpear = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.4, y: 0.4, eraIndex: 0 });
    const uHoplite = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.41, y: 0.4, eraIndex: 1 });
    const uCav = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: 0.42, y: 0.4, eraIndex: 1 });
    const uLandship = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: 0.44, y: 0.4, eraIndex: 2 });
    const uMbt = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.TANK, x: 0.55, y: 0.5, eraIndex: 3 });
    const uExo = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.56, y: 0.5, eraIndex: 4 });
    assert.ok(uSpear >= 0 && uHoplite >= 0 && uCav >= 0 && uLandship >= 0 && uMbt >= 0 && uExo >= 0);

    // 触发表位更新
    sim.aliveListLen = 0;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i]) sim.aliveIndices[sim.aliveListLen++] = i;
    }

    const layer = new WebglVoxelUnitsLayer();
    const rendered = layer.sync({
        battlefieldSim: sim,
        factions: {
            faction_1: { color: '#c8232c' },
            faction_2: { color: '#1f5fa8' },
        },
        elapsedSec: 1.0,
        renderDt: 0.016,
    });
    assert.equal(rendered, 6);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.RIFLEMAN, 0).hullMesh.count, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.RIFLEMAN, 1).hullMesh.count, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 1).hullMesh.count, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 2).hullMesh.count, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 3).hullMesh.count, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.RIFLEMAN, 4).hullMesh.count, 1);
    assert.equal(layer.contactShadowMesh.count, 6);

    // 阵亡一个单位：必须自动转入 3D 物理倒地动画池，而非一帧凭空消失！
    sim.killUnit(uSpear);
    layer.sync({
        battlefieldSim: sim,
        factions: { faction_1: { color: '#c8232c' }, faction_2: { color: '#1f5fa8' } },
        elapsedSec: 1.08,
        renderDt: 0.08,
    });
    assert.equal(layer._deathPool.length, 1);
    assert.equal(layer.getUnitBucket(BATTLEFIELD_ROLES.RIFLEMAN, 0).hullMesh.count, 1, 'dying unit must remain rendered during 3D fall animation');
    layer.dispose();
});

test('100x 3A 体积爆炸/月牙刀光/蓝图扫描/圣光束/振翅白鸽/3D丝带与物理弹跳碎石全链路（零圆形光环！）', () => {
    const gpuParticles = new WebglGpuParticlesLayer();
    const volumetricVfx = new WebglVolumetricVfxLayer();
    const ribbonTrails = new WebglRibbonTrailsLayer();
    const projLayer = new WebglProjectilesLayer();
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 77 });
    sim.registerFaction('faction_1');

    // 发射一发炮弹与一发硅基能量束，验证 3D 锥形丝带轨迹
    sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 0,
        startX: 0.40,
        startY: 0.42,
        targetX: 0.48,
        targetY: 0.48,
        unitEra: 3,
    });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.ARTILLERY_BLAST, factionIdx: 0, x: 0.45, y: 0.45, duration: 0.9, radius: 0.012 });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.MELEE_CLASH, factionIdx: 0, x: 0.47, y: 0.46, duration: 0.4, radius: 0.005 });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.RESUPPLY, factionIdx: 0, x: 0.46, y: 0.46, duration: 0.8, radius: 0.012 });
    sim.projectiles.spawnImpact({ kind: IMPACT_KINDS.ERA_ASCEND, factionIdx: 0, x: 0.50, y: 0.50, duration: 2.0, radius: 0.022 });

    // 零圆形环契约校验
    assert.equal(projLayer.ringMesh, undefined, 'ringMesh must not exist in zero-circle VFX architecture');
    assert.equal(projLayer.ascendBeamMesh, undefined, 'flat cylinder ascendBeamMesh must be replaced by volumetric blueprint+godrays');

    projLayer.sync({
        battlefieldSim: sim,
        gpuParticles,
        volumetricVfx,
        ribbonTrails,
        elapsedSec: 1.0,
        enabled: true,
    });

    // 步进 2 帧使弹道移动并拉出 3D 锥形丝带，同时驱动所有体积特效与物理碎石
    sim.projectiles.x[0] += 0.005;
    sim.projectiles.y[0] += 0.004;
    ribbonTrails.syncAndStep({ battlefieldSim: sim, dt: 0.016 });
    sim.projectiles.x[0] += 0.005;
    sim.projectiles.y[0] += 0.004;
    ribbonTrails.syncAndStep({ battlefieldSim: sim, dt: 0.016 });
    volumetricVfx.step(0.016, 1.016, false);

    assert.ok(volumetricVfx.volumetricFireMesh.count >= 2, 'ARTILLERY_BLAST must spawn 3D fBM volumetric fireballs');
    assert.ok(volumetricVfx.volumetricSmokeMesh.count >= 3, 'ARTILLERY_BLAST must spawn 3D billowing mushroom smoke volumes');
    assert.ok(volumetricVfx.dustSkirtMesh.count >= 1, 'ARTILLERY_BLAST must spawn irregular ground dust skirt (not circular ring)');
    assert.ok(volumetricVfx.slashArcMesh.count >= 1, 'MELEE_CLASH must spawn 3D curved crescent blade slash arc');
    assert.ok(volumetricVfx.blueprintScanMesh.count >= 1, 'ERA_ASCEND must spawn ascending golden architectural blueprint scan');
    assert.ok(volumetricVfx.godRayMesh.count >= 6, 'ERA_ASCEND must spawn 6 angled diagonal God-Ray sunbeams');
    assert.ok(volumetricVfx.confettiMesh.count >= 30, 'ERA_ASCEND must spawn 3D fluttering confetti ribbons');
    assert.ok(volumetricVfx.doveMesh.count >= 12, 'ERA_ASCEND must spawn 12 flapping 3D doves/drones');

    assert.ok(ribbonTrails.renderedRibbons >= 1, 'projectiles must generate continuous 3D tapered ribbon trails');
    assert.ok(ribbonTrails.renderedDebris >= 12, 'explosions/melee must launch tumbling 3D physical debris chunks');
    assert.ok(ribbonTrails.renderedSparks >= 20, 'impacts must launch velocity-stretched anisotropic metallic spark needles');
    assert.ok(ribbonTrails.renderedSupplyDrops >= 4, 'RESUPPLY must launch physical 3D flying supply crates instead of green ring');

    const activeParticles = gpuParticles.step({ dt: 0.016, elapsedSec: 1.016, pixelRatio: 1.5 });
    assert.ok(activeParticles >= 30, `expected >= 30 complementary GPU particles, got ${activeParticles}`);
    assert.ok(gpuParticles.activeScorches >= 1, 'ARTILLERY_BLAST must leave an irregular star-blasted scorch crater decal');
    const flashes = gpuParticles.consumeFlashLights();
    assert.ok(flashes.length >= 3, 'explosions, melee clash and era ascension must queue dynamic flash PointLights');

    projLayer.dispose();
    volumetricVfx.dispose();
    ribbonTrails.dispose();
    gpuParticles.dispose();
});

test('精细化多部件建筑建模库：写实顶点色主体占比 >= 75%，势力色仅限少量旗帜/饰条特征部位', () => {
    const bundles = [
        ['capPrimitive', createCapitalPrimitiveBundle],
        ['capClassical', createCapitalClassicalBundle],
        ['capModern', createCapitalModernBundle],
        ['capSilicon', createCapitalSiliconBundle],
        ['farmsteadAncient', createFarmsteadAncientBundle],
        ['granaryAncient', createGranaryAncientBundle],
        ['resAncient', createResidentialAncientBundle],
        ['milFactory', createMilFactoryBundle],
        ['airbase', createAirbaseBundle],
        ['navalBaseAncient', createNavalBaseAncientBundle],
        ['navalBase', createNavalBaseBundle],
    ];
    for (const [name, fn] of bundles) {
        const b = fn();
        assertValidGeometry(b.natural, `${name}.natural`);
        assert.ok(b.natural.getAttribute('color'), `${name}.natural must carry PBR vertex colors`);
        assertValidGeometry(b.accent, `${name}.accent`);
        const natVerts = b.natural.getAttribute('position').count;
        const accVerts = b.accent.getAttribute('position').count;
        assert.ok(natVerts >= 180, `${name}.natural must be multi-part detailed (>=180 verts), got ${natVerts}`);
        assert.ok(accVerts / (natVerts + accVerts) <= 0.30, `${name} faction accent ratio must stay <= 30% (got ${(accVerts / (natVerts + accVerts)).toFixed(2)})`);
        b.natural.dispose();
        b.accent.dispose();
        b.glow?.dispose?.();
    }
});

test('3A 单位受击遥测、战损冒烟与各兵种专属摧毁演出（坦克飞炮塔/硅基电弧解体/投石机木裂/重炮击飞步兵）', () => {
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 108 });
    const gpuParticles = new WebglGpuParticlesLayer();
    const volumetricVfx = new WebglVolumetricVfxLayer();
    const ribbonTrails = new WebglRibbonTrailsLayer();
    const layer = new WebglVoxelUnitsLayer();

    const uTank = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: 0.42, y: 0.44, eraIndex: 3 });
    const uSilTank = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.TANK, x: 0.46, y: 0.44, eraIndex: 4 });
    const uCatapult = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.ARTILLERY, x: 0.40, y: 0.48, eraIndex: 1 });
    const uRifle = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.48, y: 0.48, eraIndex: 3 });

    const refreshAlive = () => {
        sim.aliveListLen = 0;
        for (let i = 0; i < sim.capacity; i += 1) {
            if (sim.alive[i]) sim.aliveIndices[sim.aliveListLen++] = i;
        }
    };
    refreshAlive();

    const factions = { faction_1: { color: '#c8232c' }, faction_2: { color: '#1f5fa8' } };
    // 第 1 帧初始化缓存（_wasAlive / _prevHp）
    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.0, renderDt: 0.016 });

    // 验证 Core 弹道受击遥测（非致命命中：方向矢量 + 能量标记 + 战损冒烟 + 受击火花）
    const pAp = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: 1,
        startX: 0.35,
        startY: 0.44,
        targetX: 0.42,
        targetY: 0.44,
        unitEra: 3,
    });
    const pEnergy = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: 0,
        startX: 0.40,
        startY: 0.44,
        targetX: 0.46,
        targetY: 0.44,
        unitEra: 4,
    });
    const pArt = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 1,
        startX: 0.34,
        startY: 0.48,
        targetX: 0.40,
        targetY: 0.48,
        unitEra: 3,
    });
    sim.projectiles._applyHitDamage(pAp, uTank, sim, 1.0);
    sim.projectiles._applyHitDamage(pEnergy, uSilTank, sim, 0.8);
    assert.ok(sim.lastHitDirX[uTank] > 0.5, 'Core must record normalized incoming hit direction X');
    assert.ok(sim.lastHitSeverity[uTank] >= 0.6, 'Core must record hit severity ratio');
    assert.equal(sim.lastHitIsEnergy[uSilTank], 1, 'Core must mark Era 4 energy weapon hit');

    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.05, renderDt: 0.016 });
    ribbonTrails.syncAndStep({ battlefieldSim: sim, dt: 0.016 });
    assert.ok(layer._hitFlinch[uTank] > 0.5, 'Damaged tank must enter directional hit-recoil flinch');
    assert.ok(ribbonTrails.renderedSparks >= 4, 'Armored tank hit must spray metallic ricochet spark needles');

    // 验证四类兵种致命摧毁：坦克飞炮塔+弹药殉爆 / 硅基坦克电弧解体 / 投石机木裂飞臂 / 步兵重炮定向击飞
    sim.projectiles._applyHitDamage(pAp, uTank, sim, 12.0);
    sim.projectiles._applyHitDamage(pEnergy, uSilTank, sim, 12.0);
    sim.projectiles._applyHitDamage(pArt, uCatapult, sim, 12.0);
    sim.projectiles._applyHitDamage(pArt, uRifle, sim, 12.0);
    refreshAlive();

    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.15, renderDt: 0.016 });
    // 推进 0.18s 使坦克飞炮塔腾空到明显高度并让体积爆炸/电弧展开
    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.33, renderDt: 0.05 });
    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.38, renderDt: 0.05 });
    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.43, renderDt: 0.05 });
    layer.sync({ battlefieldSim: sim, factions, gpuParticles, volumetricVfx, ribbonTrails, elapsedSec: 1.48, renderDt: 0.05 });
    volumetricVfx.step(0.05, 1.43, false);
    ribbonTrails.syncAndStep({ battlefieldSim: sim, dt: 0.05 });
    gpuParticles.step({ dt: 0.05, elapsedSec: 1.43, pixelRatio: 1.5 });

    assert.equal(layer._deathPool.length, 4, 'All 4 destroyed units must enter 3A death/wreck pool');
    const tankWreck = layer._deathPool.find((d) => d.isVehicle && !d.isSilicon);
    const silWreck = layer._deathPool.find((d) => d.isVehicle && d.isSilicon);
    const siegeWreck = layer._deathPool.find((d) => d.isAncientSiege);
    const rifleWreck = layer._deathPool.find((d) => !d.isVehicle && !d.isAncientSiege);
    assert.ok(tankWreck && tankWreck.partVy > 2.4, 'Destroyed modern tank must pop turret skyward (partVy > 2.4)');
    assert.ok(silWreck && silWreck.duration >= 3.5, 'Destroyed silicon vehicle must run energy shatter wreck sequence');
    assert.ok(siegeWreck && siegeWreck.partVy > 1.5, 'Destroyed ancient catapult must snap & launch throwing arm');
    assert.ok(rifleWreck && rifleWreck.hitSev >= 0.70, 'Overkilled infantry must trigger blast-launch ragdoll');

    // 验证现代与硅基两代坦克残骸分别落入专属时代桶，且飞炮塔（accentMesh）Y 轴均高于车体底盘（hullMesh），全矩阵无 NaN
    const tankBucket = layer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 3);
    const silTankBucket = layer.getUnitBucket(BATTLEFIELD_ROLES.TANK, 4);
    assert.equal(tankBucket.hullMesh.count, 1);
    assert.equal(silTankBucket.hullMesh.count, 1);
    assert.notEqual(tankBucket.assetId, silTankBucket.assetId, 'Era 3 MBT and Era 4 Silicon Tank must use distinct models');
    for (const [tb, minPop] of [[tankBucket, 0.15], [silTankBucket, 0.08]]) {
        const hullY = tb.hullMesh.instanceMatrix.array[13];
        const turretY = tb.accentMesh.instanceMatrix.array[13];
        assert.ok(Number.isFinite(hullY) && Number.isFinite(turretY), 'Wreck & turret matrices must be finite');
        assert.ok(turretY > hullY + minPop, `Popped tank turret Y (${turretY.toFixed(3)}) must fly above chassis Y (${hullY.toFixed(3)})`);
    }

    assert.ok(volumetricVfx.volumetricFireMesh.count >= 2, 'Vehicle cook-off must spawn 3D volumetric fireballs');
    assert.ok(volumetricVfx.lightningMesh.count >= 2, 'Silicon tank destruction must spawn branching EMP lightning');
    assert.ok(gpuParticles.activeScorches >= 2, 'Destroyed vehicles/siege must leave star-blasted scorch craters');
    assert.ok(ribbonTrails.renderedDebris >= 20, 'Destruction must scatter armor shrapnel & oak timber splinters');

    layer.dispose();
    volumetricVfx.dispose();
    ribbonTrails.dispose();
    gpuParticles.dispose();
});

test('跨岛轮渡渲染层：Era 0 木帆船与 Era 3 滚装渡轮海面航行 + V 字白浪 + 登船士兵隐藏零伪阵亡', () => {
    const registry = getDefaultArtAssetRegistry();
    const dockRuleEra0 = registry.resolveSiteArchetype({ kind: 'naval_base' }, 0);
    const dockRuleEra3 = registry.resolveSiteArchetype({ kind: 'naval_base' }, 3);
    assert.equal(dockRuleEra0?.assetId, SITE_ASSET_IDS.NAVAL_BASE_ANCIENT, 'Era 0 码头应路由至原始木质栈桥资产');
    assert.equal(dockRuleEra3?.assetId, SITE_ASSET_IDS.NAVAL_BASE, 'Era 3 码头应路由至现代海港码头资产');

    const convoysLayer = new WebglSandboxConvoysLayer({ assetRegistry: registry });
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 2026 });
    const u0 = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.42, y: 0.50, eraIndex: 0 });
    const u1 = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: 0.43, y: 0.50, eraIndex: 0 });
    sim.aliveListLen = 2;
    sim.aliveIndices[0] = u0;
    sim.aliveIndices[1] = u1;

    sim.convoys = [
        {
            id: 701,
            factionId: 'faction_1',
            mode: 'sea',
            purpose: 'ferry_troops',
            status: 'enroute',
            eraIndex: 0,
            x: 0.48,
            y: 0.50,
            prevX: 0.475,
            prevY: 0.50,
            yaw: Math.PI * 0.5,
            prevYaw: Math.PI * 0.5,
            cargoScale: 1.0,
            carriedUnitIndices: [u0],
        },
        {
            id: 702,
            factionId: 'faction_2',
            mode: 'sea',
            purpose: 'transfer',
            status: 'enroute',
            eraIndex: 3,
            x: 0.52,
            y: 0.52,
            prevX: 0.515,
            prevY: 0.52,
            yaw: -Math.PI * 0.5,
            prevYaw: -Math.PI * 0.5,
            cargoScale: 1.2,
            carriedUnitIndices: [],
        },
    ];
    const factions = { faction_1: { color: '#dc2626' }, faction_2: { color: '#2563eb' } };
    convoysLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.2, renderDt: 0.016, enabled: true });

    assert.equal(convoysLayer.woodenFerryMesh.count, 1, 'Era 0 轮渡应渲染木帆渡船');
    assert.equal(convoysLayer.modernFerryMesh.count, 1, 'Era 3 轮渡应渲染现代滚装渡轮');
    assert.equal(convoysLayer.renderedFerries, 2, 'renderedFerries 计数应为 2');
    assert.ok(convoysLayer.waterWakeMesh.count >= 12, '航行中的 2 艘轮渡应拉出双股 V 字白浪尾迹');

    // 验证士兵登船（embarkedFerryId >= 0）后在地面体素层隐藏，且绝对不触发假阵亡动画！
    const unitsLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    unitsLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.0, renderDt: 0.016 });
    assert.equal(unitsLayer.renderedCount, 2, '登船前两名士兵均应在陆地上可见');
    sim.embarkedFerryId[u0] = 701;
    unitsLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.05, renderDt: 0.016 });
    assert.equal(unitsLayer.renderedCount, 1, '登船士兵 u0 航渡期间必须隐于船舱');
    assert.equal(unitsLayer._deathPool.length, 0, '登船绝不能触发任何假阵亡特效或尸体残骸');

    // 下船后重新在彼岸陆地现身
    sim.embarkedFerryId[u0] = -1;
    sim.x[u0] = 0.60;
    unitsLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.12, renderDt: 0.016 });
    assert.equal(unitsLayer.renderedCount, 2, '下船后士兵必须重新现身于彼岸陆地');

    convoysLayer.dispose();
    unitsLayer.dispose();
});

test('停靠卸货动画阻尼归零 & 地图战术气泡防重叠分级显示（杜绝 30+ 巨幅白牌刷屏遮挡）', () => {
    const registry = getDefaultArtAssetRegistry();
    const convoysLayer = new WebglSandboxConvoysLayer({ assetRegistry: registry });
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 3030 });
    const factions = {
        faction_1: { color: '#dc2626', isHuman: true },
        faction_2: { color: '#2563eb', isHuman: false },
    };

    // 1. 验证马车在门前停靠卸货（status='unloading', moveSpeedRatio=0）时不扬起行进车辙尘烟，且马腿停止奔跑！
    sim.convoys = [{
        id: 801,
        factionId: 'faction_1',
        mode: 'road',
        purpose: 'transfer',
        cargoKind: 'grain',
        status: 'unloading',
        moveSpeedRatio: 0,
        eraIndex: 0,
        x: 0.45,
        y: 0.50,
        prevX: 0.45,
        prevY: 0.50,
        yaw: 0.4,
        prevYaw: 0.4,
        cargoScale: 1.0,
        unloadTimerSec: 1.4,
    }];
    convoysLayer.sync({ battlefieldSim: sim, factions, elapsedSec: 1.0, renderDt: 0.016, enabled: true });
    assert.equal(convoysLayer.cartMesh.count, 1, '停靠卸货木车仍应保持完整 3D 展示');
    assert.equal(convoysLayer.roadDustMesh.count, 0, '停靠静止的木车绝不应继续扬起滚滚车轮扬尘');
    convoysLayer.dispose();

    // 2. 验证 24 支相邻军团在远景下启用紧凑防重叠兵牌（不重叠、同屏严格限流 <= 11，且面积远小于旧版 190x36 巨牌）
    const fakeCorps = new Map();
    for (let k = 0; k < 24; k += 1) {
        const capIdx = sim.spawnUnit({
            factionId: k % 2 === 0 ? 'faction_1' : 'faction_2',
            role: BATTLEFIELD_ROLES.CAPTAIN,
            x: 0.35 + (k % 6) * 0.035,
            y: 0.35 + Math.floor(k / 6) * 0.045,
            eraIndex: 4,
        });
        fakeCorps.set(k + 1, {
            id: k + 1,
            factionId: k % 2 === 0 ? 'faction_1' : 'faction_2',
            name: `第${k + 1}混编团`,
            captainIdx: capIdx,
            orderType: 'assault',
            state: k === 0 ? 'engaging' : 'advancing',
            unitCount: 10 + k,
            countsByRole: { rifleman: 10 + k },
            ammoRatio: 0.9,
            encircledRatio: 0,
        });
    }
    sim.corpsById = fakeCorps;

    const mockCtx = {
        save() {},
        restore() {},
        beginPath() {},
        roundRect() {},
        fill() {},
        stroke() {},
        fillRect() {},
        fillText() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        setLineDash() {},
        measureText(t) { return { width: String(t || '').length * 7 }; },
    };
    const mockCamera = {
        getZoomPercent: () => 115,
        projectWorldToScreen: (wx, _wy, wz, w, h) => ({
            visible: true,
            x: w * 0.5 + wx * 12,
            y: h * 0.5 + wz * 12,
        }),
    };
    const hitBoxes = [];
    drawPixelSandboxOverlay(mockCtx, {
        width: 1280,
        height: 720,
        camera: mockCamera,
        factions,
        battlefieldSim: sim,
        selectedCorpsId: null,
        theme: { key: 'dark_ops' },
        language: 'zh',
        elapsedSec: 2.0,
        hitBoxes,
    });
    assert.ok(hitBoxes.length > 0 && hitBoxes.length <= 11, `远景军团兵牌应严格限流 <= 11，实际=${hitBoxes.length}`);
    for (let a = 0; a < hitBoxes.length; a += 1) {
        assert.ok(hitBoxes[a].h <= 20, `未选中远景军团应使用紧凑 18px 战术兵牌，实际 h=${hitBoxes[a].h}`);
        for (let b = a + 1; b < hitBoxes.length; b += 1) {
            const ra = hitBoxes[a];
            const rb = hitBoxes[b];
            const overlaps = !(ra.x + ra.w <= rb.x || rb.x + rb.w <= ra.x || ra.y + ra.h <= rb.y || rb.y + rb.h <= ra.y);
            assert.equal(overlaps, false, `防重叠排版下任意两张兵牌绝不可互相遮盖：#${ra.corpsId} vs #${rb.corpsId}`);
        }
    }
});
