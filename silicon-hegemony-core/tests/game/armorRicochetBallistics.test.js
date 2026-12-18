import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import {
    disposeBattlefieldSimulation,
    getBattlefieldSimulation,
} from '../../src/game/battlefield/battlefieldRegistry.js';
import { getGroundUnitDimensions } from '../../src/game/battlefield/groundUnitDimensions.js';
import {
    ARMOR_OUTCOMES,
    IMPACT_KINDS,
    IMPACT_MATERIALS,
    IMPACT_SURFACES,
    PROJECTILE_KINDS,
    WEAPON_PROJECTILE_BINDINGS,
} from '../../src/game/battlefield/projectilePool.js';
import {
    ALTITUDE_METRES,
    PLANE_X_METRES,
    PLANE_Y_METRES,
} from '../../src/game/battlefield/projectiles/armorBallistics.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave } from '../../src/store/gameSlice.js';

const STEP_SEC = 0.05;

function createArena() {
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 4041 });
    const attacker = sim.registerFaction('attacker');
    const defender = sim.registerFaction('defender');
    const neutral = sim.registerFaction('neutral');
    sim.warMask[attacker] = 1 << defender;
    sim.warMask[defender] = 1 << attacker;
    const state = {
        factions: {
            attacker: { id: 'attacker', era: ERA_IDS.MODERN },
            defender: { id: 'defender', era: ERA_IDS.MODERN },
            neutral: { id: 'neutral', era: ERA_IDS.MODERN },
        },
        worldSites: { byId: {}, revision: 1 },
    };
    return { sim, attacker, defender, neutral, state };
}

function collectImpactsForProjectile(pool, projId) {
    const hits = [];
    for (let m = 0; m < pool.maxImpacts; m += 1) {
        if (!pool.impAlive[m]) continue;
        if (pool.impProjId[m] !== projId) continue;
        hits.push({
            slot: m,
            impId: pool.impId[m],
            kind: pool.impKind[m],
            surface: pool.impSurface[m],
            material: pool.impMaterial[m],
            x: pool.impX[m],
            y: pool.impY[m],
            z: pool.impZ[m],
            normalYaw: pool.impNormalYaw[m],
        });
    }
    return hits.sort((a, b) => a.impId - b.impId);
}

/**
 * 构造固定角度的斜向坦克穿甲弹射击，精准打中坦克侧甲并稳定跳弹。
 * 坦克朝向 yaw = 0（+Z 朝南，右侧面法线为 +X）。
 * 炮弹从右侧偏后斜向射向坦克右侧面（入射方向 (-cos(66°), 0, sin(66°))，与法线夹角 66° > 54°），
 * 命中后严格沿镜像方向 (+cos(66°), 0, sin(66°)) 弹向坦克右前方！
 */
function buildStandardRicochetFixture() {
    const arena = createArena();
    const { sim, attacker, state } = arena;
    const tank = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
    const shooter = sim.spawnUnit({ factionId: 'attacker', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.506, y: 0.486 });
    sim.yaw[tank] = 0; // 车头朝 +Y（+Z），右侧面在 +X 方向（halfWidth = 1.775m）
    sim._rebuildSpatialHash();

    // 以真实米制空间构造 66° 入射角打向坦克右侧面中心 (x = +1.775m, z = 0)
    const incidenceRad = (66 * Math.PI) / 180;
    const speedM = 160; // m/s
    const startDistM = 10;
    // 撞击点在坦克右侧面 (1.775m, 0)
    const hitLocalXM = 1.775;
    const dirXM = -Math.cos(incidenceRad); // 向左(-X)贴着车体侧甲切入
    const dirZM = Math.sin(incidenceRad);  // 向前(+Z)斜掠
    const startX = 0.5 + (hitLocalXM - dirXM * startDistM) / PLANE_X_METRES;
    const startY = 0.5 + (0 - dirZM * startDistM) / PLANE_Y_METRES;
    const startZ = 1.0 / ALTITUDE_METRES; // 1.0 米高（处于车体装甲带内，且低于步兵 1.7m 与掩体高度）

    const fireShell = () => sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.TANK_AP,
        factionIdx: attacker,
        attackerIdx: shooter,
        sourceRole: BATTLEFIELD_ROLES.TANK,
        sourceEra: 3,
        x: startX,
        y: startY,
        z: startZ,
        vx: (dirXM * speedM) / PLANE_X_METRES,
        vy: (dirZM * speedM) / PLANE_Y_METRES,
        vz: 0,
        gravity: WEAPON_PROJECTILE_BINDINGS.tank_ap.gravity,
        damage: 60,
        armorPiercing: 1.0,
        penetrationTier: 3,
        splashRadius: WEAPON_PROJECTILE_BINDINGS.tank_ap.splashRadius,
        maxLifeSec: 2.0,
    });

    // 预计算精确的跳弹单位方向（世界米制空间）供同一场景摆放目标/掩体/擦过位置
    const reflDirXM = -dirXM; // +cos(66°)
    const reflDirZM = dirZM;  // +sin(66°)
    const pointAlongRicochet = (distanceMetres, lateralMetres = 0) => {
        const hitX = 0.5 + hitLocalXM / PLANE_X_METRES;
        const hitY = 0.5;
        // 垂直于反射方向的水平法向量 (-reflDirZ, reflDirX)
        const pxM = distanceMetres * reflDirXM - lateralMetres * reflDirZM;
        const pzM = distanceMetres * reflDirZM + lateralMetres * reflDirXM;
        return [hitX + pxM / PLANE_X_METRES, hitY + pzM / PLANE_Y_METRES];
    };

    return { ...arena, tank, shooter, fireShell, pointAlongRicochet, state };
}

test('A1: 同种步枪弹命中普通软车体造成伤害，命中装甲战车与坦克时被装甲阻挡零伤', () => {
    const { sim, attacker, defender, state } = createArena();
    const rifleBinding = WEAPON_PROJECTILE_BINDINGS.rifle; // armorPiercing = 0.58

    // 1. 普通软载具：Era 2 蒸汽高射炮车 (armorTier = 1) 与货运卡车车队
    const flakTruck = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.AA_VEHICLE, eraIndex: 2, x: 0.5, y: 0.5 });
    const truckConvoy = {
        id: 'soft-truck', factionId: 'defender', factionIdx: defender, mode: 'road', status: 'en_route',
        x: 0.5, y: 0.56, yaw: 0, eraIndex: 3, cargoScale: 1, hp: 100, maxHp: 100,
    };
    sim.convoys.push(truckConvoy);

    // 2. 装甲载具：Era 3 步兵战车 IFV (armorTier = 2) 与 Era 3 主战坦克 MBT (armorTier = 3)
    const ifv = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.CHARIOT, eraIndex: 3, x: 0.5, y: 0.62 });
    const tank = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.68 });
    sim.yaw[ifv] = 0;
    sim.yaw[tank] = 0;
    sim._rebuildSpatialHash();

    const shootRifleAt = (targetY) => sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.RIFLE_TRACER,
        factionIdx: attacker,
        x: 0.495,
        y: targetY,
        z: 0.001,
        vx: 0.01 / STEP_SEC,
        vy: 0,
        vz: 0,
        damage: 24,
        armorPiercing: rifleBinding.armorPiercing,
        penetrationTier: 3,
        splashRadius: 0,
        maxLifeSec: 1.0,
    });

    const flakHp0 = sim.hp[flakTruck];
    const ifvHp0 = sim.hp[ifv];
    const tankHp0 = sim.hp[tank];

    const s1 = shootRifleAt(0.5);
    const s2 = shootRifleAt(0.56);
    const s3 = shootRifleAt(0.62);
    const s4 = shootRifleAt(0.68);
    const id3 = sim.projectiles.projId[s3];
    const id4 = sim.projectiles.projId[s4];

    sim.projectiles.step(STEP_SEC, sim, state);

    assert.equal(sim.projectiles.alive[s1], 0);
    assert.equal(sim.projectiles.alive[s2], 0);
    assert.equal(sim.projectiles.alive[s3], 0);
    assert.equal(sim.projectiles.alive[s4], 0);
    assert.ok(sim.hp[flakTruck] < flakHp0, '普通无装甲高炮车应被步枪弹打伤');
    assert.ok(truckConvoy.hp < 100, '普通货运卡车应被步枪弹打伤');
    assert.equal(sim.hp[ifv], ifvHp0, '现代步兵战车装甲应阻挡普通步枪弹');
    assert.equal(sim.hp[tank], tankHp0, '现代主战坦克装甲应阻挡普通步枪弹');
    assert.equal(sim.projectiles.lastArmorOutcome[s3], ARMOR_OUTCOMES.BLOCKED);
    assert.equal(sim.projectiles.lastArmorOutcome[s4], ARMOR_OUTCOMES.BLOCKED);
    assert.equal(collectImpactsForProjectile(sim.projectiles, id3)[0]?.kind, IMPACT_KINDS.ARMOR_BLOCK);
    assert.equal(collectImpactsForProjectile(sim.projectiles, id4)[0]?.kind, IMPACT_KINDS.ARMOR_BLOCK);
});

test('A1: 同坦克同穿甲弹按入射角稳定区分垂直贯穿与大倾角跳弹，且后甲贯穿高于前甲，爆炸弹正常引爆', () => {
    // 1. 垂直击穿（侧甲 0° 入射）vs 倾斜跳弹（66° 入射）
    const { sim, attacker, state } = createArena();
    const tankSide = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
    const tankFront = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.58 });
    const tankRear = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.66 });
    const tankRocket = sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.74 });
    sim.yaw[tankSide] = 0;
    sim.yaw[tankFront] = Math.PI / 2;  // 车头朝 +X，正面迎向从 +X 来的炮弹
    sim.yaw[tankRear] = -Math.PI / 2;  // 车尾朝 +X，后甲迎向从 +X 来的炮弹
    sim.yaw[tankRocket] = 0;
    sim._rebuildSpatialHash();

    const hpSide0 = sim.hp[tankSide];
    const hpFront0 = sim.hp[tankFront];
    const hpRear0 = sim.hp[tankRear];
    const hpRocket0 = sim.hp[tankRocket];

    const firePerp = (y, kind = PROJECTILE_KINDS.TANK_AP) => sim.projectiles._spawnRaw({
        kind,
        factionIdx: attacker,
        x: 0.506,
        y,
        z: 1.0 / ALTITUDE_METRES,
        vx: -0.012 / STEP_SEC,
        vy: 0,
        vz: 0,
        damage: 50,
        armorPiercing: 1.0,
        penetrationTier: 3,
        splashRadius: kind === PROJECTILE_KINDS.AT_ROCKET ? 0.0034 : 0.0028,
        maxLifeSec: 1.0,
    });

    const pSide = firePerp(0.5);
    const pFront = firePerp(0.58);
    const pRear = firePerp(0.66);
    const pRocket = firePerp(0.74, PROJECTILE_KINDS.AT_ROCKET);

    sim.projectiles.step(STEP_SEC, sim, state);

    assert.equal(sim.projectiles.lastArmorOutcome[pSide], ARMOR_OUTCOMES.PENETRATE);
    assert.equal(sim.projectiles.lastArmorOutcome[pFront], ARMOR_OUTCOMES.PENETRATE);
    assert.equal(sim.projectiles.lastArmorOutcome[pRear], ARMOR_OUTCOMES.PENETRATE);
    assert.equal(sim.projectiles.lastArmorOutcome[pRocket], ARMOR_OUTCOMES.DETONATE);
    assert.equal(sim.projectiles.alive[pSide], 0);
    assert.equal(sim.projectiles.alive[pRocket], 0);

    const dmgFront = hpFront0 - sim.hp[tankFront];
    const dmgSide = hpSide0 - sim.hp[tankSide];
    const dmgRear = hpRear0 - sim.hp[tankRear];
    assert.ok(dmgFront > 0 && dmgSide > dmgFront && dmgRear > dmgSide,
        `部位穿透应满足前甲(${dmgFront}) < 侧甲(${dmgSide}) < 后甲(${dmgRear})`);
    assert.ok(sim.hp[tankRocket] < hpRocket0, '反坦火箭命中装甲应直接引爆结算');

    // 2. 同款坦克与同款穿甲弹在 66° 斜角命中下稳定跳弹且保持同弹存活续飞
    const ric = buildStandardRicochetFixture();
    const tankHp0 = ric.sim.hp[ric.tank];
    const slot = ric.fireShell();
    const shotId = ric.sim.projectiles.projId[slot];
    // 飞两拍完成命中并离开装甲
    ric.sim.projectiles.step(STEP_SEC, ric.sim, ric.state);
    ric.sim.projectiles.step(STEP_SEC, ric.sim, ric.state);

    assert.equal(ric.sim.hp[ric.tank], tankHp0, '跳弹默认不造成车体穿甲掉血');
    assert.equal(ric.sim.projectiles.alive[slot], 1, '跳弹后同一枚弹体必须保持存活继续飞行');
    assert.equal(ric.sim.projectiles.projId[slot], shotId, '跳弹保持原始弹体 ID');
    assert.equal(ric.sim.projectiles.ricochetCount[slot], 1);
    assert.equal(ric.sim.projectiles.lastArmorOutcome[slot], ARMOR_OUTCOMES.RICOCHET);
    assert.ok(ric.sim.projectiles.vx[slot] > 0, '从右侧面跳开的弹体水平 X 速度必须反射回 +X 方向');
    assert.ok(ric.sim.projectiles.damage[slot] < 60 && ric.sim.projectiles.damage[slot] > 0, '跳弹剩余伤害按游戏参数衰减');
    assert.equal(ric.sim.projectiles.splashRadius[slot], 0, '跳弹后不再携带破甲爆轰溅射，仅以实体碰撞判伤');
    const impacts = collectImpactsForProjectile(ric.sim.projectiles, shotId);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].kind, IMPACT_KINDS.ARMOR_RICOCHET);
});

test('A2 核心三结果同场景验证：同一跳弹分别击中沿途人员（含友军和平民）、被掩体截住、从人员身旁擦过', () => {
    // 场景 1：击中沿途人员（覆盖敌军步兵、友军步兵、中立平民）
    for (const bystanderSpec of [
        { label: '敌方步兵', factionId: 'defender', role: BATTLEFIELD_ROLES.RIFLEMAN },
        { label: '友方步兵', factionId: 'attacker', role: BATTLEFIELD_ROLES.RIFLEMAN },
        { label: '中立平民', factionId: 'neutral', role: BATTLEFIELD_ROLES.CIVILIAN },
    ]) {
        const fx = buildStandardRicochetFixture();
        const [bx, by] = fx.pointAlongRicochet(16, 0);
        const bystander = fx.sim.spawnUnit({
            factionId: bystanderSpec.factionId,
            role: bystanderSpec.role,
            eraIndex: 3,
            x: bx,
            y: by,
        });
        // 把血量设为低于跳弹残余伤害，同步验证伤亡归因与友军不涨战功
        fx.sim.hp[bystander] = 20;
        fx.sim._rebuildSpatialHash();

        const shooterKillsBefore = fx.sim.killCount[fx.shooter];
        const tankHpBefore = fx.sim.hp[fx.tank];
        const slot = fx.fireShell();
        const shotId = fx.sim.projectiles.projId[slot];

        for (let s = 0; s < 25 && fx.sim.projectiles.alive[slot]; s += 1) {
            fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        }

        assert.equal(fx.sim.hp[fx.tank], tankHpBefore, `${bystanderSpec.label}: 首撞坦克仅跳弹`);
        assert.equal(fx.sim.alive[bystander], 0, `${bystanderSpec.label}: 位于真实跳弹路径上的沿途人员必须被击中并结算`);
        assert.equal(fx.sim.projectiles.alive[slot], 0, `${bystanderSpec.label}: 二次命中后回收弹体`);

        const impacts = collectImpactsForProjectile(fx.sim.projectiles, shotId);
        assert.equal(impacts.length, 2, `${bystanderSpec.label}: 应产生首撞跳弹与二次命中两个独立事件`);
        assert.notEqual(impacts[0].impId, impacts[1].impId);
        assert.equal(impacts[0].kind, IMPACT_KINDS.ARMOR_RICOCHET);
        assert.equal(impacts[1].surface, IMPACT_SURFACES.UNIT);
        assert.equal(impacts[1].material, IMPACT_MATERIALS.FLESH);

        const casualty = fx.sim.recentBattleCasualties.at(-1);
        assert.ok(casualty, `${bystanderSpec.label}: 应记录伤亡归因`);
        assert.equal(casualty.killerFactionId, 'attacker');
        assert.equal(casualty.ricochet, true);
        assert.equal(casualty.projId, shotId);
        if (bystanderSpec.factionId === 'attacker') {
            assert.equal(fx.sim.killCount[fx.shooter], shooterKillsBefore, '友军跳弹误伤不得为开火者记战功');
        } else {
            assert.equal(fx.sim.killCount[fx.shooter], shooterKillsBefore + 1);
        }
    }

    // 场景 2：同一跳弹、同一人员位置，在路径前方架设友方混凝土碉堡/木栅掩体 → 被掩体截住，人员无伤！
    {
        const fx = buildStandardRicochetFixture();
        const [bx, by] = fx.pointAlongRicochet(16, 0);
        const [cx, cy] = fx.pointAlongRicochet(9, 0);
        const bystander = fx.sim.spawnUnit({
            factionId: 'attacker',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            eraIndex: 3,
            x: bx,
            y: by,
        });
        const coverSite = {
            id: 'ricochet-cover',
            kind: WORLD_SITE_KINDS.CONCRETE_BUNKER,
            ownerFactionId: 'attacker', // 即使掩体属于友方，物理上也必须截住跳弹！
            status: 'operational',
            planeX: cx,
            planeY: cy,
            modelYaw: 0,
            hp: 300,
            maxHp: 300,
        };
        fx.state.worldSites.byId[coverSite.id] = coverSite;
        fx.sim._rebuildSpatialHash();
        fx.sim._syncSiteSpatialCache(fx.state);

        const bystanderHp0 = fx.sim.hp[bystander];
        const slot = fx.fireShell();
        const shotId = fx.sim.projectiles.projId[slot];
        for (let s = 0; s < 25 && fx.sim.projectiles.alive[slot]; s += 1) {
            fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        }

        assert.equal(fx.sim.projectiles.alive[slot], 0, '跳弹撞到掩体后应停止并回收');
        assert.equal(fx.sim.hp[bystander], bystanderHp0, '掩体后方的士兵必须毫发无伤');
        assert.ok(coverSite.hp < 300, '掩体承受了真实撞击磨损');
        const impacts = collectImpactsForProjectile(fx.sim.projectiles, shotId);
        assert.equal(impacts.length, 2);
        assert.equal(impacts[0].kind, IMPACT_KINDS.ARMOR_RICOCHET);
        assert.equal(impacts[1].surface, IMPACT_SURFACES.STRUCTURE);
        assert.equal(impacts[1].material, IMPACT_MATERIALS.STONE);
    }

    // 场景 3：同一跳弹，人员横移至物理半径外侧 → 从身旁擦过，零伤害并最终按射程/触地回收！
    {
        const fx = buildStandardRicochetFixture();
        const humanRadiusM = getGroundUnitDimensions(BATTLEFIELD_ROLES.RIFLEMAN, 3).radius * 16;
        const [bx, by] = fx.pointAlongRicochet(16, humanRadiusM * 2.2);
        const bystander = fx.sim.spawnUnit({
            factionId: 'defender',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            eraIndex: 3,
            x: bx,
            y: by,
        });
        fx.sim._rebuildSpatialHash();

        const bystanderHp0 = fx.sim.hp[bystander];
        const slot = fx.fireShell();
        const shotId = fx.sim.projectiles.projId[slot];
        const recordedById = new Map();
        for (let s = 0; s < 40 && fx.sim.projectiles.alive[slot]; s += 1) {
            fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
            for (const imp of collectImpactsForProjectile(fx.sim.projectiles, shotId)) {
                if (!recordedById.has(imp.impId)) recordedById.set(imp.impId, imp);
            }
        }

        assert.equal(fx.sim.hp[bystander], bystanderHp0, '从人员身旁擦过不得扣血');
        assert.equal(fx.sim.projectiles.alive[slot], 0, '跳弹飞完射程或触地后必须正常回收');
        assert.equal(fx.sim.projectiles.activeCount, 0);
        const impacts = [...recordedById.values()].sort((a, b) => a.impId - b.impId);
        assert.equal(impacts[0]?.kind, IMPACT_KINDS.ARMOR_RICOCHET);
        assert.ok(impacts.every((imp) => imp.surface !== IMPACT_SURFACES.UNIT));
    }

    // 场景 4：3D 高度包络校验 —— 沙袋掩体高 0.85m，低飞跳弹（0.6m）被截住，高飞跳弹（1.35m）越过掩体击中后方步兵
    {
        const runSandbagHeightCase = (startHeightMetres) => {
            const fx = buildStandardRicochetFixture();
            const [bx, by] = fx.pointAlongRicochet(16, 0);
            const [cx, cy] = fx.pointAlongRicochet(9, 0);
            const bystander = fx.sim.spawnUnit({
                factionId: 'defender',
                role: BATTLEFIELD_ROLES.RIFLEMAN,
                eraIndex: 3,
                x: bx,
                y: by,
            });
            const sandbag = {
                id: 'low-sandbag',
                kind: WORLD_SITE_KINDS.SANDBAG_WALL, // 高度 0.85m
                ownerFactionId: 'defender',
                status: 'operational',
                planeX: cx,
                planeY: cy,
                modelYaw: 0,
                hp: 200,
                maxHp: 200,
            };
            fx.state.worldSites.byId[sandbag.id] = sandbag;
            fx.sim._rebuildSpatialHash();
            fx.sim._syncSiteSpatialCache(fx.state);

            const hp0 = fx.sim.hp[bystander];
            const slot = fx.fireShell();
            fx.sim.projectiles.z[slot] = startHeightMetres / ALTITUDE_METRES;
            for (let s = 0; s < 25 && fx.sim.projectiles.alive[slot]; s += 1) {
                fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
            }
            return { bystanderHit: fx.sim.hp[bystander] < hp0, sandbagHit: sandbag.hp < 200 };
        };

        const low = runSandbagHeightCase(0.60);
        assert.equal(low.sandbagHit, true, '0.60m 低飞跳弹应被 0.85m 沙袋截住');
        assert.equal(low.bystanderHit, false, '沙袋截住低飞跳弹后，后方步兵应无伤');

        const high = runSandbagHeightCase(1.35);
        assert.equal(high.sandbagHit, false, '1.35m 高飞跳弹应越过 0.85m 低矮沙袋');
        assert.equal(high.bystanderHit, true, '越过低矮沙袋的 1.35m 跳弹应击中 1.70m 站立步兵');
    }
});

test('A2 边界验证：大步长不穿模、首撞不连判、达反弹上限不再二次跳弹、临近地面先触地拦截', () => {
    // 1. 大步长 (dt = 0.22s)：同一帧先撞坦克跳弹，再在剩余子步击中 10m 外士兵，无首撞双判
    {
        const fx = buildStandardRicochetFixture();
        const [bx, by] = fx.pointAlongRicochet(10, 0);
        const soldier = fx.sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, x: bx, y: by });
        fx.sim._rebuildSpatialHash();
        const tankHp0 = fx.sim.hp[fx.tank];
        const soldierHp0 = fx.sim.hp[soldier];

        const slot = fx.fireShell();
        const shotId = fx.sim.projectiles.projId[slot];
        fx.sim.projectiles.step(0.22, fx.sim, fx.state);

        assert.equal(fx.sim.hp[fx.tank], tankHp0, '大步长下首撞坦克不能被同帧连判扣血');
        assert.ok(fx.sim.hp[soldier] < soldierHp0, '大步长子步续飞必须命中 10m 外士兵而非穿模');
        assert.equal(fx.sim.projectiles.alive[slot], 0);
        const impacts = collectImpactsForProjectile(fx.sim.projectiles, shotId);
        assert.equal(impacts.length, 2);
        assert.equal(impacts[0].kind, IMPACT_KINDS.ARMOR_RICOCHET);
        assert.equal(impacts[1].surface, IMPACT_SURFACES.UNIT);
    }

    // 2. 反弹上限 = 1：沿跳弹路径放置第二辆斜角坦克，命中后不再二次跳弹而是直接结算并回收
    {
        const fx = buildStandardRicochetFixture();
        const [tx2, ty2] = fx.pointAlongRicochet(14, 0);
        const secondTank = fx.sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: tx2, y: ty2 });
        fx.sim.yaw[secondTank] = 0; // 同样是斜角入射
        fx.sim._rebuildSpatialHash();
        const tank2Hp0 = fx.sim.hp[secondTank];

        const slot = fx.fireShell();
        for (let s = 0; s < 25 && fx.sim.projectiles.alive[slot]; s += 1) {
            fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        }
        assert.equal(fx.sim.projectiles.ricochetCount[slot], 1, '首版反弹上限为 1，不得出现二次反弹');
        assert.equal(fx.sim.projectiles.alive[slot], 0);
        assert.ok(fx.sim.hp[secondTank] < tank2Hp0, '用完反弹次数的跳弹击中第二辆坦克后直接结算贯穿并回收');
    }

    // 3. 临近地面先触地：跳弹带俯角向地面扎去时先触地，不能穿地击伤落地后方的士兵
    {
        const fx = buildStandardRicochetFixture();
        const [bx, by] = fx.pointAlongRicochet(18, 0);
        const soldier = fx.sim.spawnUnit({ factionId: 'defender', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, x: bx, y: by });
        fx.sim._rebuildSpatialHash();
        const soldierHp0 = fx.sim.hp[soldier];

        const slot = fx.fireShell();
        // 先跑 2 步完成跳弹，再把跳弹设为低空俯冲测试触地优先
        fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        assert.equal(fx.sim.projectiles.ricochetCount[slot], 1);
        fx.sim.projectiles.z[slot] = 0.25 / ALTITUDE_METRES;
        fx.sim.projectiles.vz[slot] = -12 / ALTITUDE_METRES;

        for (let s = 0; s < 15 && fx.sim.projectiles.alive[slot]; s += 1) {
            fx.sim.projectiles.step(STEP_SEC, fx.sim, fx.state);
        }
        assert.equal(fx.sim.projectiles.alive[slot], 0);
        assert.equal(fx.sim.hp[soldier], soldierHp0, '先触地的跳弹不得穿地击中后方步兵');
    }
});

test('A2 跳弹中途冷读档：恢复同一弹体身份、忽略列表、剩余寿命与轨迹并命中同一二次目标', () => {
    const engine = new RealtimeSimulationEngine();
    const game = engine.initializeState(createInitialGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: true },
    ], { startMode: 'PROCEDURAL_CAMPAIGN', regionCount: 48, mapSeed: 'RICOCHET-SAVE-01', startingEra: ERA_IDS.MODERN }));
    const sim = getBattlefieldSimulation(game.battlefieldSessionId);

    // 清空开局点附近干扰，构造可控跳弹中途存档
    const f1 = sim.registerFaction('faction_1');
    const f2 = sim.registerFaction('faction_2');
    sim.warMask[f1] = 1 << f2;
    sim.warMask[f2] = 1 << f1;
    const baseX = 0.52;
    const baseY = 0.52;
    const tank = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: baseX, y: baseY });
    sim.yaw[tank] = 0;

    const incidenceRad = (66 * Math.PI) / 180;
    const speedM = 160;
    const hitLocalXM = 1.775;
    const dirXM = -Math.cos(incidenceRad);
    const dirZM = Math.sin(incidenceRad);
    const startX = baseX + (hitLocalXM - dirXM * 8) / PLANE_X_METRES;
    const startY = baseY + (0 - dirZM * 8) / PLANE_Y_METRES;
    const soldierX = baseX + (hitLocalXM + (-dirXM) * 24) / PLANE_X_METRES;
    const soldierY = baseY + (dirZM * 24) / PLANE_Y_METRES;
    const soldier = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, x: soldierX, y: soldierY });
    const soldierUid = sim.unitUid[soldier];
    const soldierHp0 = sim.hp[soldier];
    sim._rebuildSpatialHash();

    const slot = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.TANK_AP,
        factionIdx: f1,
        x: startX,
        y: startY,
        z: 1.0 / ALTITUDE_METRES,
        vx: (dirXM * speedM) / PLANE_X_METRES,
        vy: (dirZM * speedM) / PLANE_Y_METRES,
        vz: 0,
        gravity: WEAPON_PROJECTILE_BINDINGS.tank_ap.gravity,
        damage: 60,
        armorPiercing: 1.0,
        penetrationTier: 3,
        splashRadius: 0.0028,
        maxLifeSec: 2.0,
    });
    const shotId = sim.projectiles.projId[slot];

    // 推进至刚完成跳弹、尚未击中 24m 外士兵的空中状态
    sim.projectiles.step(STEP_SEC, sim, game);
    sim.projectiles.step(STEP_SEC, sim, game);
    assert.equal(sim.projectiles.alive[slot], 1);
    assert.equal(sim.projectiles.ricochetCount[slot], 1);
    assert.equal(sim.hp[soldier], soldierHp0);

    // 冷存档 -> 销毁原会话 -> 从 JSON 反序列化冷读档
    const saved = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game } } })));
    disposeBattlefieldSimulation(game.battlefieldSessionId);

    const coldGame = gameReducer(undefined, gameLoadedFromSave(saved)).game;
    const restored = getBattlefieldSimulation(coldGame.battlefieldSessionId);
    try {
        assert.equal(restored.projectiles.alive[slot], 1);
        assert.equal(restored.projectiles.projId[slot], shotId);
        assert.equal(restored.projectiles.ricochetCount[slot], 1);
        assert.equal(restored.projectiles.ricochetIgnoreSlot[slot], tank);
        assert.ok(Number.isFinite(restored.projectiles.lastBounceX[slot]));

        const restoredSoldier = restored.findUnitIdxByUid(soldierUid);
        assert.ok(restoredSoldier >= 0);
        for (let s = 0; s < 25 && restored.projectiles.alive[slot]; s += 1) {
            restored.projectiles.step(STEP_SEC, restored, coldGame);
        }
        assert.equal(restored.projectiles.alive[slot], 0);
        assert.ok(restored.hp[restoredSoldier] < soldierHp0, '冷读档续跑的跳弹必须沿原轨迹真实命中目标步兵');
    } finally {
        disposeBattlefieldSimulation(coldGame.battlefieldSessionId);
    }

    // 校验旧版本存档（缺少新增跳弹缓冲区）仍能兼容读入
    const legacySaved = JSON.parse(JSON.stringify(saved));
    delete legacySaved.battlefield.projectiles.buffers.ricochetCount;
    delete legacySaved.battlefield.projectiles.buffers.maxRicochets;
    delete legacySaved.battlefield.projectiles.buffers.ricochetIgnoreSlot;
    delete legacySaved.battlefield.projectiles.buffers.ricochetIgnoreUid;
    delete legacySaved.battlefield.projectiles.buffers.lastBounceX;
    delete legacySaved.battlefield.projectiles.buffers.lastBounceY;
    delete legacySaved.battlefield.projectiles.buffers.lastBounceZ;
    delete legacySaved.battlefield.projectiles.buffers.lastArmorOutcome;
    delete legacySaved.battlefield.projectiles.buffers.impProjId;
    const legacyGame = gameReducer(undefined, gameLoadedFromSave(legacySaved)).game;
    const legacySim = getBattlefieldSimulation(legacyGame.battlefieldSessionId);
    try {
        assert.equal(legacySim.projectiles.ricochetCount[slot], 0);
        assert.equal(legacySim.projectiles.ricochetIgnoreSlot[slot], -1);
    } finally {
        disposeBattlefieldSimulation(legacyGame.battlefieldSessionId);
    }
});
