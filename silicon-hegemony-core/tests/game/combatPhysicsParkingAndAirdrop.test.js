import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import {
    BASE_UNIT_HIT_RATE,
    BATTLEFIELD_ROLES,
    MAX_UNIT_HIT_RATE,
    PROJECTILE_PHYSICS_MODES,
    ROLE_SPEC_BY_CODE,
    computeUnitHitRate,
    isVehicleTargetRole,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import {
    ERA_IDS,
    ERA_STRATEGIC_PLANS,
    getEraRoleSpec,
    getEraStrategicPlans,
    isRoleUnlockedForEra,
    isSiteKindUnlockedForEra,
} from '../../src/game/eraCatalog.js';
import { advanceFactionToEra, ensureFactionEraPlans } from '../../src/game/eraProgressionSystem.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    FACILITY_WEAPON_BINDINGS,
    PROJECTILE_KINDS,
    WEAPON_PROJECTILE_BINDINGS,
    resolveUnitProjectileBinding,
} from '../../src/game/battlefield/projectilePool.js';
import {
    AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC,
    applyAntiAirDamage,
    checkAirbaseRunwayReady,
    stepAirSortiesAndAntiAir,
} from '../../src/game/battlefield/airSortieSim.js';
import {
    dispatchParatrooperAirdrop,
    dispatchSandboxSupplyConvoy,
    stepParatrooperDrops,
} from '../../src/game/battlefield/sandboxLogistics.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';

function createSandbox(seed = 'COMBAT-PHYS-01', startingEra = ERA_IDS.MODERN) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '蓝穹联邦', isHuman: true },
            { name: '赤铁帝国', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra,
        },
    );
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { engine, state, sim };
}

function findDryLandNear(campaignMap, cx, cy, minR = 0.015, maxR = 0.14) {
    for (let r = minR; r <= maxR; r += 0.008) {
        for (let a = 0; a < 24; a += 1) {
            const ang = (a / 24) * Math.PI * 2;
            const px = Math.max(0.06, Math.min(0.94, cx + Math.cos(ang) * r));
            const py = Math.max(0.06, Math.min(0.94, cy + Math.sin(ang) * r));
            if (isPassablePlanePoint(campaignMap, px, py)) {
                return [px, py];
            }
        }
    }
    return [cx, cy];
}

test('1. 跨时代保留旧兵种和老兵星级，新训练单位使用当前时代武器', () => {
    const { state, sim } = createSandbox('NEW-ROLES-BIND-01', ERA_IDS.PRIMITIVE);
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(cap);

    // 1. Era 0 已解锁 4 条原生前置兵种线；防空机枪车于 Era 2 解锁，防空导弹车于 Era 3 解锁
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.ARCHER, 0), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.CHARIOT, 0), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.ROCKET_TROOPER, 0), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.VANGUARD, 0), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.AA_VEHICLE, 2), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.SAM_VEHICLE, 2), false);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.SAM_VEHICLE, 3), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.AA_MG_TURRET, 2), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.MOTOR_POOL, 0), true);

    // 2. 权威绑定表校验：绝不搞串武器与飞行物
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.ARCHER, 0).projectileKind, PROJECTILE_KINDS.ARROW);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.ARCHER, 3).projectileKind, PROJECTILE_KINDS.SNIPER_ROUND);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.ROCKET_TROOPER, 0).projectileKind, PROJECTILE_KINDS.JAVELIN);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.ROCKET_TROOPER, 3).projectileKind, PROJECTILE_KINDS.AT_ROCKET);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.CHARIOT, 3).projectileKind, PROJECTILE_KINDS.AUTOCANNON);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.AA_VEHICLE, 3).projectileKind, PROJECTILE_KINDS.AA_MG);
    assert.equal(resolveUnitProjectileBinding(BATTLEFIELD_ROLES.SAM_VEHICLE, 3).projectileKind, PROJECTILE_KINDS.AA_MISSILE);
    assert.equal(FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AIR_DEFENSE_SITE].allowedProjectileKinds.includes(PROJECTILE_KINDS.AA_MISSILE), true);
    assert.equal(FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AIR_DEFENSE_SITE].forbiddenProjectileKinds.includes(PROJECTILE_KINDS.AA_MG), true);
    assert.equal(FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AA_MG_TURRET].allowedProjectileKinds.includes(PROJECTILE_KINDS.AA_MG), true);
    assert.equal(FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AA_MG_TURRET].forbiddenProjectileKinds.includes(PROJECTILE_KINDS.AA_MISSILE), true);
    assert.equal(WEAPON_PROJECTILE_BINDINGS.aa_laser.physics, PROJECTILE_PHYSICS_MODES.BEAM_STRAIGHT);
    assert.equal(WEAPON_PROJECTILE_BINDINGS.at_rocket.physics, PROJECTILE_PHYSICS_MODES.ROCKET_STRAIGHT);

    // 3. 原始装备谱系延续至古典时代，工业兵种从新时代的训练入口取得。
    const rolesToTest = [
        BATTLEFIELD_ROLES.ARCHER,
        BATTLEFIELD_ROLES.CHARIOT,
        BATTLEFIELD_ROLES.ROCKET_TROOPER,
        BATTLEFIELD_ROLES.VANGUARD,
    ];
    const spawned = rolesToTest.map((r, idx) => {
        const [px, py] = findDryLandNear(state.campaignMap, cap.planeX, cap.planeY, 0.014 + idx * 0.004);
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: r,
            x: px,
            y: py,
            eraIndex: 0,
            campaignMap: state.campaignMap,
        });
        sim.veteranRank[u] = 2;
        return u;
    });

    const adv = advanceFactionToEra(state, sim, 'faction_1', 3);
    assert.equal(adv.ok, true);
    for (let i = 0; i < spawned.length; i += 1) {
        const u = spawned[i];
        const role = rolesToTest[i];
        assert.equal(sim.unitEra[u], 1);
        assert.equal(sim.veteranRank[u], 2);
        const classicSpec = getEraRoleSpec(role, 1);
        assert.equal(sim.maxHp[u], Math.round(classicSpec.hp * 1.14 ** 2));
        assert.equal(sim.maxAmmo[u], classicSpec.maxAmmo);

        const currentUnit = sim.spawnUnit({
            factionId: 'faction_1',
            role,
            x: sim.x[u],
            y: sim.y[u],
            campaignMap: state.campaignMap,
        });
        assert.ok(currentUnit >= 0);
        assert.equal(sim.unitEra[currentUnit], 3);
        assert.equal(sim.maxHp[currentUnit], getEraRoleSpec(role, 3).hp);
    }
});

test('2. 近战基础命中率 50% -> 3★ 满级 100% 上限、步兵提速 +20%、火箭兵反载具特攻与无人机对地特攻', () => {
    assert.equal(BASE_UNIT_HIT_RATE, 0.5);
    assert.equal(MAX_UNIT_HIT_RATE, 1.0);
    assert.equal(computeUnitHitRate(0), 0.5);
    assert.ok(Math.abs(computeUnitHitRate(1) - (0.5 + 1 / 6)) < 1e-6);
    assert.ok(Math.abs(computeUnitHitRate(2) - (0.5 + 2 / 6)) < 1e-6);
    assert.equal(computeUnitHitRate(3), 1.0);
    assert.equal(computeUnitHitRate(99), 1.0);

    // 载具识别与特攻倍率校验
    assert.equal(isVehicleTargetRole(BATTLEFIELD_ROLES.TANK), true);
    assert.equal(isVehicleTargetRole(BATTLEFIELD_ROLES.CHARIOT), true);
    assert.equal(isVehicleTargetRole(BATTLEFIELD_ROLES.SAM_VEHICLE), true);
    assert.equal(isVehicleTargetRole(BATTLEFIELD_ROLES.RIFLEMAN), false);

    // 步兵提速 +20% 梯度：明显快于老版本且仍慢于坦克
    const rifle = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN];
    const tank = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK];
    assert.ok(rifle.speed >= 0.0049 && rifle.speed < tank.speed, `步兵提速后应在合理区间，actual=${rifle.speed}`);

    // 实测近战命中率统计：0★ 接近 50%，3★ 100% 必中
    const { state, sim } = createSandbox('HIT-RATE-STAT-01', ERA_IDS.PRIMITIVE);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '命中率统计' });
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const attacker = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: cap.planeX, y: cap.planeY, eraIndex: 0, campaignMap: state.campaignMap });
    const target = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: cap.planeX + 0.002, y: cap.planeY, eraIndex: 0, campaignMap: state.campaignMap });
    const spec0 = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 0);

    let hits0 = 0;
    sim.veteranRank[attacker] = 0;
    for (let i = 0; i < 200; i += 1) {
        sim.hp[target] = 9999;
        sim.maxHp[target] = 9999;
        sim._resolveMeleeStrikeUnit(attacker, target, spec0);
        if (sim.hp[target] < 9999) hits0 += 1;
    }
    const ratio0 = hits0 / 200;
    assert.ok(ratio0 >= 0.36 && ratio0 <= 0.64, `0★ 实测命中率应围绕 50%，实际=${(ratio0 * 100).toFixed(1)}%`);

    let hits3 = 0;
    sim.veteranRank[attacker] = 3;
    for (let i = 0; i < 60; i += 1) {
        sim.hp[target] = 9999;
        sim.maxHp[target] = 9999;
        sim._resolveMeleeStrikeUnit(attacker, target, spec0);
        if (sim.hp[target] < 9999) hits3 += 1;
    }
    assert.equal(hits3, 60, '3★ 满星老兵命中率必须达到 100%');

    // 火箭兵反载具特攻 & 无人机对地特攻校验
    const rocketVsTank = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ROCKET_TROOPER,
        factionIdx: 0,
        startX: 0.3,
        startY: 0.3,
        targetX: 0.33,
        targetY: 0.3,
        unitEra: 3,
        hitRate: 1.0,
    });
    assert.equal(sim.projectiles.kind[rocketVsTank], PROJECTILE_KINDS.AT_ROCKET);
    assert.ok(sim.projectiles.antiVehicleMult[rocketVsTank] >= 2.0, `火箭弹应具备 >=2.0x 反载具特攻，actual=${sim.projectiles.antiVehicleMult[rocketVsTank]}`);

    const droneMsl = sim.projectiles.fireDroneOrdnance({
        factionIdx: 0,
        startX: 0.3,
        startY: 0.3,
        startZ: 0.025,
        targetX: 0.33,
        targetY: 0.3,
        damage: 40,
        isSilicon: false,
    });
    assert.equal(sim.projectiles.kind[droneMsl], PROJECTILE_KINDS.DRONE_MISSILE);
    assert.ok(sim.projectiles.antiGroundMult[droneMsl] >= 1.85, '无人机对地导弹必须携带对地特攻倍率');
});

test('3. 真实物理弹道守卫：子弹/狙击/机枪/激光/AT火箭严禁横向拐弯，仅追踪导弹可机动变向', () => {
    const { state, sim } = createSandbox('REAL-BALLISTICS-01', ERA_IDS.MODERN);
    const pool = sim.projectiles;

    // 发射多种非制导直瞄弹药（步枪/狙击/机枪炮/AT火箭 + 防空机枪/激光），确认零水平拐弯且严格记录 originX/Y！
    const firedSlots = [
        pool.fireForUnit({ role: BATTLEFIELD_ROLES.RIFLEMAN, factionIdx: 0, startX: 0.25, startY: 0.40, targetX: 0.45, targetY: 0.40, unitEra: 3, hitRate: 1.0 }),
        pool.fireForUnit({ role: BATTLEFIELD_ROLES.ARCHER, factionIdx: 0, startX: 0.25, startY: 0.40, targetX: 0.45, targetY: 0.40, unitEra: 3, hitRate: 1.0 }),
        pool.fireForUnit({ role: BATTLEFIELD_ROLES.CHARIOT, factionIdx: 0, startX: 0.25, startY: 0.40, targetX: 0.45, targetY: 0.40, unitEra: 3, hitRate: 1.0 }),
        pool.fireForUnit({ role: BATTLEFIELD_ROLES.ROCKET_TROOPER, factionIdx: 0, startX: 0.25, startY: 0.40, targetX: 0.45, targetY: 0.40, unitEra: 3, hitRate: 1.0 }),
        pool.fireAntiAir({ kind: PROJECTILE_KINDS.AA_MG, factionIdx: 0, startX: 0.25, startY: 0.40, startZ: 0.004, targetX: 0.45, targetY: 0.40, targetZ: 0.025, hitRate: 1.0 }),
        pool.fireAntiAir({ kind: PROJECTILE_KINDS.AA_LASER, factionIdx: 0, startX: 0.25, startY: 0.40, startZ: 0.004, targetX: 0.45, targetY: 0.40, targetZ: 0.025, hitRate: 1.0 }),
    ];
    for (const idx of firedSlots) {
        assert.ok(idx >= 0, '直瞄/助推/激光发射失败');
        const k = pool.kind[idx];
        assert.ok(Math.abs(pool.originX[idx] - 0.25) < 0.004, `发射点 originX 必须记录在枪口发射点附近，actual=${pool.originX[idx]}`);
        assert.ok(Math.abs(pool.originY[idx] - 0.40) < 0.004, `发射点 originY 必须记录在枪口发射点附近，actual=${pool.originY[idx]}`);
        const ang0 = Math.atan2(pool.vy[idx], pool.vx[idx]);
        for (let s = 0; s < 6; s += 1) {
            if (!pool.alive[idx]) break;
            pool.step(0.03, sim, state);
            if (!pool.alive[idx]) break;
            const angNow = Math.atan2(pool.vy[idx], pool.vx[idx]);
            assert.ok(Math.abs(angNow - ang0) < 1e-4, `kind=${k} 水平速度方向发生异常弯折: dAng=${Math.abs(angNow - ang0)}`);
        }
    }
});

test('4. 严格四分科防空（导弹阵地/机枪阵地/机枪车/导弹车不搞串 + 机枪射速降低 100%）与机场 8 秒跑道冷却', () => {
    const { state, sim } = createSandbox('AA-SPLIT-CD-01', ERA_IDS.MODERN);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '防空分科测试' });
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const ab1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.AIRBASE);
    assert.ok(cap1 && ab1);

    // 1. 验证机场跑道 8.0s 起飞冷却（支持多机场自动分流；当己方全部机场均处于冷却中时严禁立即再起飞）
    assert.equal(AIRBASE_RUNWAY_TAKEOFF_COOLDOWN_SEC, 8.0);
    const f1Airbases = Object.values(state.worldSites.byId).filter(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.AIRBASE,
    );
    assert.ok(f1Airbases.length >= 1);
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: f1Airbases.length + 2, immediate: true, chargeCost: false });
    sim._airbaseLaunchReadyAtBySiteId?.clear();
    const [tx, ty] = findDryLandNear(state.campaignMap, cap1.planeX, cap1.planeY, 0.08, 0.14);
    const usedAirbases = new Set();
    for (let k = 0; k < f1Airbases.length; k += 1) {
        const airLaunch = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
            originX: ab1.planeX,
            originY: ab1.planeY,
            targetX: tx,
            targetY: ty,
            mode: 'air',
        });
        assert.equal(airLaunch.ok, true, `第 ${k + 1} 架空闲机场起飞应成功，实际=${airLaunch.error}`);
        assert.equal(usedAirbases.has(airLaunch.convoy.originAirbaseSiteId), false, '冷却中的跑道严禁重复起飞，应自动切换其他空闲机场');
        usedAirbases.add(airLaunch.convoy.originAirbaseSiteId);
        assert.equal(checkAirbaseRunwayReady(sim, airLaunch.convoy.originAirbaseSiteId).ok, false, '刚起飞完的机场应进入 8 秒跑道冷却');
    }

    const airBlocked = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: ab1.planeX,
        originY: ab1.planeY,
        targetX: tx,
        targetY: ty,
        mode: 'air',
    });
    assert.equal(airBlocked.ok, false, '全部机场均在 8 秒冷却期内时严禁立即起飞');
    assert.equal(airBlocked.reason, 'runway_cooldown');

    // 推进 8.2 秒后跑道冷却结束，允许再次起飞
    sim.simTimeSec += 8.2;
    assert.equal(checkAirbaseRunwayReady(sim, ab1.id).ok, true);
    const airAfterCd = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: ab1.planeX,
        originY: ab1.planeY,
        targetX: tx,
        targetY: ty,
        mode: 'air',
    });
    assert.equal(airAfterCd.ok, true, `冷却 8 秒后应允许再次起飞，实际=${airAfterCd.error}`);

    // 2. 验证四分科防空：仅放置敌机 + 单独测试每种防空单位/建筑发出的飞行物种类
    const clearAllAirAndSites = () => {
        sim.projectiles.alive.fill(0);
        sim.projectiles.activeCount = 0;
        sim.airSorties = [];
        sim.convoys = [];
        for (let u = 0; u < sim.capacity; u += 1) {
            if (sim.alive[u] && (sim.role[u] === BATTLEFIELD_ROLES.AA_VEHICLE || sim.role[u] === BATTLEFIELD_ROLES.SAM_VEHICLE)) {
                sim.alive[u] = 0;
            }
        }
        for (const sid of Object.keys(state.worldSites.byId)) {
            const s = state.worldSites.byId[sid];
            if (s && (s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE || s.kind === WORLD_SITE_KINDS.AA_MG_TURRET)) {
                delete state.worldSites.byId[sid];
            }
        }
        sim._rebuildSpatialHash();
    };
    const spawnEnemyDroneNear = (px, py) => {
        sim._refreshWarMask(state);
        sim._rebuildSpatialHash();
        sim.airSorties.push({
            id: 901,
            factionId: 'faction_2',
            factionIdx: sim.registerFaction('faction_2'),
            eraIndex: 3,
            originAirbaseId: 'site:enemy_ab',
            originX: px - 0.08,
            originY: py,
            x: px + 0.025,
            y: py,
            z: 0.026,
            prevX: px + 0.025,
            prevY: py,
            prevZ: 0.026,
            vx: 0.01,
            vy: 0,
            vz: 0,
            yaw: 0,
            prevYaw: 0,
            pitch: 0,
            roll: 0,
            speed: 0.025,
            state: 'outbound',
            hp: 500,
            maxHp: 500,
            payloadRemaining: 2,
            targetX: px,
            targetY: py,
        });
    };
    const collectFiredKinds = () => {
        const fired = new Set();
        for (let i = 0; i < sim.projectiles.maxProjectiles; i += 1) {
            if (sim.projectiles.alive[i]) fired.add(sim.projectiles.kind[i]);
        }
        return fired;
    };

    // 2a. 仅防空机枪阵地（AA_MG_TURRET）-> 只发 AA_MG/AA_FLAK，绝不发导弹，且射速冷却 >= 0.55s！
    clearAllAirAndSites();
    state.worldSites.byId['site:test_aa_mg_only'] = {
        id: 'site:test_aa_mg_only',
        kind: WORLD_SITE_KINDS.AA_MG_TURRET,
        ownerFactionId: 'faction_1',
        planeX: cap1.planeX,
        planeY: cap1.planeY,
        status: 'operational',
        hp: 280,
        maxHp: 280,
        level: 1,
    };
    spawnEnemyDroneNear(cap1.planeX, cap1.planeY);
    sim.simTimeSec += 2.0;
    stepAirSortiesAndAntiAir(sim, state, 0.05);
    const mgTurretKinds = collectFiredKinds();
    assert.ok(mgTurretKinds.has(PROJECTILE_KINDS.AA_MG) || mgTurretKinds.has(PROJECTILE_KINDS.AA_FLAK), `防空机枪阵地应发射机枪/高炮，实际=${[...mgTurretKinds]}`);
    assert.equal(mgTurretKinds.has(PROJECTILE_KINDS.AA_MISSILE), false, '防空机枪阵地绝不可发射防空导弹');
    assert.equal(mgTurretKinds.has(PROJECTILE_KINDS.AA_LASER), false, '防空机枪阵地绝不可发射激光');
    const mgCdEntry = sim._aaSiteCooldownBySiteId?.get('site:test_aa_mg_only');
    assert.ok(mgCdEntry && (mgCdEntry.mgAt - sim.simTimeSec) >= 0.55, `防空机枪阵地射速应降低 100%（冷却>=0.55s），actual=${mgCdEntry ? (mgCdEntry.mgAt - sim.simTimeSec).toFixed(2) : 'missing'}`);

    // 2b. 仅防空导弹阵地（AIR_DEFENSE_SITE）-> 只发 AA_MISSILE，绝不发机枪/高炮！
    clearAllAirAndSites();
    state.worldSites.byId['site:test_sam_site_only'] = {
        id: 'site:test_sam_site_only',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        ownerFactionId: 'faction_1',
        planeX: cap1.planeX,
        planeY: cap1.planeY,
        status: 'operational',
        hp: 340,
        maxHp: 340,
        level: 1,
    };
    spawnEnemyDroneNear(cap1.planeX, cap1.planeY);
    sim.simTimeSec += 3.0;
    stepAirSortiesAndAntiAir(sim, state, 0.05);
    const samSiteKinds = collectFiredKinds();
    assert.equal(samSiteKinds.has(PROJECTILE_KINDS.AA_MISSILE), true, `防空导弹阵地应发射防空导弹，实际=${[...samSiteKinds]}`);
    assert.equal(samSiteKinds.has(PROJECTILE_KINDS.AA_MG), false, '防空导弹阵地绝不可发射机枪子弹');
    assert.equal(samSiteKinds.has(PROJECTILE_KINDS.AA_FLAK), false, '防空导弹阵地绝不可发射高炮弹');

    // 2c. 仅防空导弹车（SAM_VEHICLE）-> 只发 AA_MISSILE，绝不发 AA_MG！
    clearAllAirAndSites();
    const samVeh = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.SAM_VEHICLE,
        x: cap1.planeX,
        y: cap1.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.attackCooldown[samVeh] = 0;
    spawnEnemyDroneNear(cap1.planeX, cap1.planeY);
    sim.simTimeSec += 3.0;
    stepAirSortiesAndAntiAir(sim, state, 0.05);
    const samVehKinds = collectFiredKinds();
    assert.equal(samVehKinds.has(PROJECTILE_KINDS.AA_MISSILE), true, `防空导弹车应发射防空导弹，实际=${[...samVehKinds]}`);
    assert.equal(samVehKinds.has(PROJECTILE_KINDS.AA_MG), false, '防空导弹车绝不可发射机枪子弹');

    // 2d. 仅防空机枪车（AA_VEHICLE）-> 只发 AA_MG/AA_FLAK 且冷却 >= 0.50s，绝不发 AA_MISSILE！
    clearAllAirAndSites();
    const aaGunVeh = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.AA_VEHICLE,
        x: cap1.planeX,
        y: cap1.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.attackCooldown[aaGunVeh] = 0;
    sim._aaVehicleMgAt?.clear();
    spawnEnemyDroneNear(cap1.planeX, cap1.planeY);
    sim.simTimeSec += 3.0;
    stepAirSortiesAndAntiAir(sim, state, 0.05);
    const aaGunKinds = collectFiredKinds();
    assert.ok(aaGunKinds.has(PROJECTILE_KINDS.AA_MG) || aaGunKinds.has(PROJECTILE_KINDS.AA_FLAK), `防空机枪车应发射机枪/高炮，实际=${[...aaGunKinds]}`);
    assert.equal(aaGunKinds.has(PROJECTILE_KINDS.AA_MISSILE), false, '防空机枪车绝不可发射防空导弹');
    const aaGunNextAt = sim._aaVehicleMgAt?.get(aaGunVeh) || 0;
    assert.ok(aaGunNextAt - sim.simTimeSec >= 0.50, `防空机枪车射速应降低 100%（冷却>=0.50s），actual=${(aaGunNextAt - sim.simTimeSec).toFixed(2)}`);
});

test('5. 货运停车场（MOTOR_POOL）完整闭环：无停车场不可造车 -> 停车场出发 -> 上货 -> 卸货 -> 就近停入停车场（或回原场）', () => {
    const { state, sim } = createSandbox('MOTOR-POOL-LOOP-01', ERA_IDS.PRIMITIVE);
    // Keep the parking experiment on the same map while the convoy is driving.
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap);

    // 1. Era 0 开局无停车场，建造公路货车必须被拒
    const noPoolBuild = sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false });
    assert.equal(noPoolBuild.ok, false, '没有已完工停车场时严禁建造公路货运车辆');

    // 2. 在距离主城约 0.032 处建造 1 号停车场，在卸货点附近建造 2 号停车场
    const [pool1X, pool1Y] = findDryLandNear(state.campaignMap, cap.planeX, cap.planeY, 0.030, 0.055);
    const [dropX, dropY] = findDryLandNear(state.campaignMap, cap.planeX, cap.planeY, 0.060, 0.095);
    const [pool2X, pool2Y] = findDryLandNear(state.campaignMap, dropX, dropY, 0.012, 0.025);

    state.worldSites.byId['site:motor_pool_1'] = {
        id: 'site:motor_pool_1',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '西郊车马驿站',
        ownerFactionId: 'faction_1',
        planeX: pool1X,
        planeY: pool1Y,
        status: 'operational',
        hp: 280,
        maxHp: 280,
        level: 1,
    };
    state.worldSites.byId['site:motor_pool_2'] = {
        id: 'site:motor_pool_2',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '前线货运停车场',
        ownerFactionId: 'faction_1',
        planeX: pool2X,
        planeY: pool2Y,
        status: 'operational',
        hp: 280,
        maxHp: 280,
        level: 1,
    };
    assert.equal(sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false }).ok, true);

    const res = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: dropX,
        targetY: dropY,
        mode: 'road',
        purpose: 'transfer',
    });
    assert.equal(res.ok, true, `停车场就绪后应成功派车，实际=${res.error}`);
    const cv = res.convoy;
    assert.equal(cv.homeParkingSiteId, 'site:motor_pool_1', '应记录发车原停车场 ID');
    assert.equal(cv.status, 'pickup', '停车场距上货点 >0.014 时应先以 pickup 空车前往上货点');

    const seenStates = new Set([cv.status]);
    let returnSiteChosen = null;
    for (let step = 0; step < 2000; step += 1) {
        sim._fixedStep(0.08, state);
        if (!sim.convoys.includes(cv)) break;
        seenStates.add(cv.status);
        if (cv.status === 'returning' && cv.returnParkingSiteId) {
            returnSiteChosen = cv.returnParkingSiteId;
        }
    }
    assert.equal(seenStates.has('pickup'), true, '应经历从停车场驶往上货点的 pickup 阶段');
    assert.equal(seenStates.has('loading'), true, '应经历在上货点装货的 loading 阶段');
    assert.equal(seenStates.has('enroute'), true, '应经历满载送货的 enroute 阶段');
    assert.equal(seenStates.has('unloading'), true, '应经历在卸货点卸货的 unloading 阶段');
    assert.equal(seenStates.has('returning'), true, '卸货后应自动驶回停车场');
    assert.equal(returnSiteChosen, 'site:motor_pool_2', '卸货点附近有更近的 2 号停车场时应就近停入 2 号停车场');
    assert.equal(sim.convoys.includes(cv), false, '停入停车场后车队任务正常完结归库');
});

test('6. 伞兵空投全闭环（机场集结登机 -> 批量起飞 -> 抵近提前投放 -> 盘旋巡航投放 -> 返航）与中途被击落全员阵亡', () => {
    const { state, sim } = createSandbox('PARATROOP-DROP-01', ERA_IDS.MODERN);
    const ab1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.AIRBASE);
    assert.ok(ab1);
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    sim._airbaseLaunchReadyAtBySiteId?.clear();

    // 在机场周边生成 8 名待空降步兵
    const paraUnits = [];
    for (let i = 0; i < 8; i += 1) {
        const [ux, uy] = findDryLandNear(state.campaignMap, ab1.planeX, ab1.planeY, 0.004, 0.012);
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: ux,
            y: uy,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        paraUnits.push(u);
    }

    const [dropX, dropY] = findDryLandNear(state.campaignMap, ab1.planeX, ab1.planeY, 0.10, 0.16);
    const dropRes = dispatchParatrooperAirdrop(sim, state, 'faction_1', {
        targetX: dropX,
        targetY: dropY,
        maxTroops: 8,
        minBatch: 6,
        airbaseSiteId: ab1.id,
    });
    assert.equal(dropRes.ok, true, `空降命令应成功下达，实际=${dropRes.error}`);
    const plane = dropRes.convoy;
    assert.equal(plane.status, 'boarding', '应先进入机场集结登机 boarding 阶段');

    const seenPlaneStates = new Set([plane.status]);
    let sawActiveParachutes = false;
    let sawPreArrivalRelease = false;
    let sawVisibleBoarding = false;
    for (let step = 0; step < 2000; step += 1) {
        sim._fixedStep(0.08, state);
        if (plane.status === 'boarding' && plane.passengerTransfer?.passengers.some((p) => p.phase === 'cross'
            && sim.embarkedFerryId[p.index] < 0)) sawVisibleBoarding = true;
        if (sim.paratrooperDrops.length > 0) {
            sawActiveParachutes = true;
            if (plane.status === 'enroute') sawPreArrivalRelease = true;
        }
        if (sim.convoys.includes(plane)) {
            seenPlaneStates.add(plane.status);
        } else if (sim.paratrooperDrops.length === 0 && seenPlaneStates.has('returning')) {
            break;
        }
    }
    // 推进剩余降落伞落地
    for (let s = 0; s < 120 && sim.paratrooperDrops.length > 0; s += 1) {
        stepParatrooperDrops(sim, state, 0.1);
    }

    assert.equal(seenPlaneStates.has('boarding'), true, '应经历机场集结登机阶段');
    assert.equal(sawVisibleBoarding, true, '乘员应在跳板上可见，走到机舱后才标记为已登机');
    assert.equal(seenPlaneStates.has('enroute'), true, '凑齐多兵后应批量起飞飞赴目标空域');
    assert.equal(sawPreArrivalRelease, true, '快到目的地时应开始提前空投');
    assert.equal(seenPlaneStates.has('orbit_drop'), true, '到达目标尚未投完时应转圈盘旋巡航投放直至投完');
    assert.equal(seenPlaneStates.has('returning'), true, '全部投放完毕后应返航降落');
    assert.equal(sawActiveParachutes, true, '应生成 3D 伞兵降落伞实体');

    const landedAlive = paraUnits.filter((u) => sim.alive[u] && sim.embarkedFerryId[u] < 0);
    assert.ok(landedAlive.length >= 6, `应至少批量空投 6 名伞兵并安全着陆，实际=${landedAlive.length}`);

    // 场景 B：空降运输机满载 6 名士兵飞至半途被敌方防空击落 -> 机舱内未投放士兵全部阵亡！
    sim._airbaseLaunchReadyAtBySiteId?.clear();
    const doomedUnits = [];
    for (let i = 0; i < 6; i += 1) {
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: ab1.planeX,
            y: ab1.planeY,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        doomedUnits.push(u);
    }
    const doomedRes = dispatchParatrooperAirdrop(sim, state, 'faction_1', {
        targetX: dropX,
        targetY: dropY,
        maxTroops: 6,
        minBatch: 6,
        airbaseSiteId: ab1.id,
        ignoreRunwayCooldown: true,
    });
    assert.equal(doomedRes.ok, true);
    const doomedPlane = doomedRes.convoy;
    // 推进直到飞机起飞在途（enroute）且机舱内仍有全部 6 名士兵
    const boardingSteps = Math.ceil((doomedPlane.maxBoardingSec + 4) / 0.08);
    for (let step = 0; step < boardingSteps && doomedPlane.status === 'boarding'; step += 1) {
        sim._fixedStep(0.08, state);
    }
    assert.equal(doomedPlane.status, 'enroute', '测试机应已起飞在途');
    const onboardBeforeCrash = [...doomedPlane.carriedUnitIndices];
    assert.ok(onboardBeforeCrash.length >= 5, `起飞时应满载机上士兵，实际=${onboardBeforeCrash.length}`);

    // 遭受致命防空导弹打击坠毁（targetAirType=2 代表空运/空降运输机）
    const hitApplied = applyAntiAirDamage(sim, 2, doomedPlane.id, 9999, { attackerFactionIdx: 1 });
    assert.equal(hitApplied, true, '防空致命打击应命中并击落运输机');
    assert.equal(doomedPlane.status, 'crashing', '运输机应转入坠毁状态');
    assert.equal(doomedPlane.carriedUnitIndices.length, 0, '坠机后机舱清空');
    for (const u of onboardBeforeCrash) {
        assert.equal(sim.alive[u], 0, `中途运输机被击落后机舱内士兵 u=${u} 必须全员阵亡！`);
    }
});

test('7. 时代科研策略计划与玩家手动切换指令 SANDBOX_SELECT_ERA_PLAN 全链路生效', () => {
    for (const eraIndex of [0, 1, 2, 3]) {
        assert.ok(ERA_STRATEGIC_PLANS[eraIndex].length > 20);
    }

    const { engine, state } = createSandbox('ERA-PLAN-ACTION-01', ERA_IDS.PRIMITIVE);
    const era0Plans = getEraStrategicPlans(0);
    const plansBefore = ensureFactionEraPlans(state.factions.faction_1, 0);
    assert.equal(plansBefore.activePlanId, era0Plans[0].id);

    const targetPlanId = era0Plans[2].id;
    const nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN,
        planId: targetPlanId,
    }]);
    assert.equal(nextState.factions.faction_1.era.plans.activePlanId, targetPlanId, '玩家点击切换时代科研策略计划应立即生效');
});

test('8. 标枪 3D 抛物线越头碰撞判定、移动目标提前量与全谱系飞行物观赏速度阶梯', () => {
    // 1. 校验全谱系观赏速度单调阶梯：巨石 < 标枪 < 火炮 < 火箭炮 < 弓箭 < 空地导弹 < 反坦火箭 < 防空导弹 < 弩箭 < 燧发枪 < 步枪 < 机枪 < 机关炮 < 坦克穿甲弹 < 狙击 < 磁轨炮 < 防空激光
    const speedOrder = [
        'boulder',
        'javelin',
        'artillery',
        'guided_rocket',
        'arrow',
        'drone_missile',
        'at_rocket',
        'aa_missile',
        'crossbow',
        'musket',
        'rifle',
        'mg',
        'autocannon',
        'tank_ap',
        'sniper',
        'railgun',
        'aa_laser',
    ];
    for (let k = 1; k < speedOrder.length; k += 1) {
        const prevKey = speedOrder[k - 1];
        const currKey = speedOrder[k];
        const prevSpd = WEAPON_PROJECTILE_BINDINGS[prevKey].speed;
        const currSpd = WEAPON_PROJECTILE_BINDINGS[currKey].speed;
        assert.ok(
            prevSpd < currSpd,
            `飞行物观赏速度阶梯错误：${prevKey}(${prevSpd}) 应慢于 ${currKey}(${currSpd})`,
        );
    }

    // 2. 3D 抛物线越头判定：投矛手越过前排敌兵抛投后排目标时，不得在高空提前撞击前排，应准确落中后排目标！
    const { state, sim } = createSandbox('JAVELIN-3D-ARC-01', ERA_IDS.PRIMITIVE);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '标枪3D弹道测试' });
    const arena = { ...state, worldSites: { ...state.worldSites, byId: {} } };
    const raster = getBaseMapRaster(state.campaignMap);
    const stand = raster.regionGrid.findIndex((r, idx) => r >= 0 && raster.mountainDist[idx] > 6 && raster.seaDist[idx] > 6);
    assert.ok(stand >= 0);
    const sx = (stand % raster.width + 0.5) / raster.width;
    const sy = (Math.floor(stand / raster.width) + 0.5) / raster.height;
    const f1Idx = sim.registerFaction('faction_1');

    const frontEnemy = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        eraIndex: 0,
        exactPosition: true,
        x: sx + 0.011,
        y: sy,
    });
    const backEnemy = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        eraIndex: 0,
        exactPosition: true,
        x: sx + 0.021,
        y: sy,
    });
    sim._refreshWarMask(arena);
    sim._rebuildSpatialHash();
    const frontHpBefore = sim.hp[frontEnemy];
    const backHpBefore = sim.hp[backEnemy];

    const javSlot = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ROCKET_TROOPER,
        unitEra: 0,
        factionIdx: f1Idx,
        startX: sx,
        startY: sy,
        targetX: sim.x[backEnemy],
        targetY: sim.y[backEnemy],
        hitRate: 1.0,
        jitterSeed: 11,
    });
    assert.equal(sim.projectiles.kind[javSlot], PROJECTILE_KINDS.JAVELIN);
    for (let step = 0; step < 50 && sim.projectiles.alive[javSlot]; step += 1) {
        sim.projectiles.step(0.05, sim, arena);
    }
    assert.equal(sim.projectiles.alive[javSlot], 0, '标枪应已完成飞行并命中');
    assert.equal(sim.hp[frontEnemy], frontHpBefore, '高弧标枪飞越前排敌兵头顶时不得在空中误触发碰撞！');
    assert.ok(sim.hp[backEnemy] < backHpBefore, '标枪下落段必须准确命中后排目标并扣血！');

    // 3. 移动战车提前量命中：向横向行驶的敌方原始战车投出命中标枪，应准确预判提前量并触发反载具特攻命中！
    const movingChariot = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.CHARIOT,
        eraIndex: 0,
        exactPosition: true,
        x: sx + 0.019,
        y: sy - 0.004,
    });
    const chariotVx = 0;
    const chariotVy = 0.0068;
    const chariotHpBefore = sim.hp[movingChariot];
    const leadJav = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ROCKET_TROOPER,
        unitEra: 0,
        factionIdx: f1Idx,
        startX: sx,
        startY: sy,
        targetX: sim.x[movingChariot],
        targetY: sim.y[movingChariot],
        targetVx: chariotVx,
        targetVy: chariotVy,
        hitRate: 1.0,
        jitterSeed: 29,
    });
    for (let step = 0; step < 60 && sim.projectiles.alive[leadJav]; step += 1) {
        sim.x[movingChariot] += chariotVx * 0.05;
        sim.y[movingChariot] += chariotVy * 0.05;
        sim._rebuildSpatialHash();
        sim.projectiles.step(0.05, sim, arena);
    }
    assert.equal(sim.projectiles.alive[leadJav], 0, '预判标枪应完成命中');
    assert.ok(sim.hp[movingChariot] < chariotHpBefore, '标枪携带移动提前量后应准确命中横向移动战车！');
});
