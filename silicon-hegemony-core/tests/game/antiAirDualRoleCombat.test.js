import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    FACILITY_WEAPON_BINDINGS,
    IMPACT_KINDS,
    PROJECTILE_KINDS,
} from '../../src/game/battlefield/projectilePool.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';

function createSandbox(seed = 'AA-DUAL-ROLE-01', startingEra = ERA_IDS.MODERN) {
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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: 'aa_dual_role_test' });
    const sim = ensureBattlefieldSimulation(state);
    sim._refreshWarMask(state);
    return { engine, state, sim };
}

function clearProjectilePool(pool) {
    for (let i = 0; i < pool.maxProjectiles; i += 1) {
        if (pool.alive[i]) pool._killProjectile(i);
    }
    pool.impAlive.fill(0);
    pool.impactActiveCount = 0;
}

function clearBattlefieldForIsolatedTest(sim, state) {
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i]) sim.alive[i] = 0;
    }
    sim.activeCount = 0;
    sim.aliveListLen = 0;
    sim.corpsById?.clear();
    sim.airSorties.length = 0;
    sim.convoys.length = 0;
    clearProjectilePool(sim.projectiles);
    sim._aaSiteCooldownBySiteId?.clear();
    sim._aaVehicleMgAt?.clear();
    for (const sid of Object.keys(state.worldSites.byId)) {
        const s = state.worldSites.byId[sid];
        if (
            s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE
            || s.kind === WORLD_SITE_KINDS.AA_MG_TURRET
            || s.kind === WORLD_SITE_KINDS.AIRBASE
        ) {
            delete state.worldSites.byId[sid];
        }
    }
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;
}

function findDryLandPair(campaignMap, cx, cy, targetDist = 0.024) {
    const baseCandidates = [[cx, cy]];
    for (let r = 0.01; r <= 0.16; r += 0.012) {
        for (let a = 0; a < 16; a += 1) {
            const ang = (a / 16) * Math.PI * 2;
            const bx = Math.max(0.10, Math.min(0.90, cx + Math.cos(ang) * r));
            const by = Math.max(0.10, Math.min(0.90, cy + Math.sin(ang) * r));
            if (isPassablePlanePoint(campaignMap, bx, by)) {
                baseCandidates.push([bx, by]);
            }
        }
    }
    for (const [ax, ay] of baseCandidates) {
        if (!isPassablePlanePoint(campaignMap, ax, ay)) continue;
        for (let a = 0; a < 24; a += 1) {
            const ang = (a / 24) * Math.PI * 2;
            const bx = ax + Math.cos(ang) * targetDist;
            const by = ay + Math.sin(ang) * targetDist;
            const midX = (ax + bx) * 0.5;
            const midY = (ay + by) * 0.5;
            if (
                bx > 0.08 && bx < 0.92 && by > 0.08 && by < 0.92
                && isPassablePlanePoint(campaignMap, bx, by)
                && isPassablePlanePoint(campaignMap, midX, midY)
            ) {
                return { a: [ax, ay], b: [bx, by] };
            }
        }
    }
    return { a: [cx, cy], b: [cx + targetDist, cy] };
}

function pushEnemyDrone(sim, x, y, id = 9901) {
    const f2Idx = sim.factionIdxById.get('faction_2');
    sim.airSorties.push({
        id,
        factionId: 'faction_2',
        factionIdx: f2Idx,
        eraIndex: 3,
        x,
        y,
        z: 0.032,
        prevX: x,
        prevY: y,
        prevZ: 0.032,
        vx: 0.008,
        vy: 0,
        vz: 0,
        yaw: Math.PI * 0.5,
        prevYaw: Math.PI * 0.5,
        pitch: 0,
        roll: 0,
        speed: 0.022,
        state: 'ingress',
        stateAgeSec: 2.0,
        evadePhase: 0,
        hp: 600,
        maxHp: 600,
        ammoLeft: 0,
        fireCooldownSec: 99,
        targetX: x + 0.05,
        targetY: y,
        homeX: x + 0.20,
        homeY: y,
        targetUnitIdx: -1,
    });
}

function snapshotFactionProjectiles(sim, factionIdx) {
    const list = [];
    const pool = sim.projectiles;
    for (let i = 0; i < pool.maxProjectiles; i += 1) {
        if (!pool.alive[i] || pool.factionIdx[i] !== factionIdx) continue;
        list.push({
            kind: pool.kind[i],
            targetAirType: pool.targetAirType[i],
            isMissile: pool.isMissile[i],
        });
    }
    return list;
}

test('1. 防空导弹车（SAM_VEHICLE）在无空情时可发射对地模式 AA_MISSILE 真实打击地面敌军，且严守武器分科', () => {
    const { state, sim } = createSandbox('AA-DUAL-SAM-GROUND-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);

    clearBattlefieldForIsolatedTest(sim, state);
    const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.025);
    const samIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.SAM_VEHICLE,
        x: a[0],
        y: a[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    const enemyTank = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: b[0],
        y: b[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.veteranRank[samIdx] = 3; // 100% 精准命中以便稳定验证物理命中与伤害
    sim.attackCooldown[samIdx] = 0;
    sim.attackCooldown[enemyTank] = 99;
    const initHp = sim.hp[enemyTank];
    const f1Idx = sim.factionIdxById.get('faction_1');

    const observedKinds = new Set();
    let sawSurfaceSam = false;
    let sawMissileLaunch = false;
    let sawMissileHit = false;

    for (let tick = 0; tick < 55; tick += 1) {
        sim._fixedStep(0.05, state);
        for (const p of snapshotFactionProjectiles(sim, f1Idx)) {
            observedKinds.add(p.kind);
            if (p.kind === PROJECTILE_KINDS.AA_MISSILE && p.targetAirType === 0 && p.isMissile === 1) {
                sawSurfaceSam = true;
            }
        }
        for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
            if (!sim.projectiles.impAlive[m] || sim.projectiles.impFactionIdx[m] !== f1Idx) continue;
            if (sim.projectiles.impKind[m] === IMPACT_KINDS.MISSILE_LAUNCH) sawMissileLaunch = true;
            if (sim.projectiles.impKind[m] === IMPACT_KINDS.MISSILE_HIT) sawMissileHit = true;
        }
        if (sim.hp[enemyTank] < initHp && sawMissileHit) break;
    }

    assert.equal(sawSurfaceSam, true, '无空情时防空导弹车必须发射对地模式 AA_MISSILE');
    assert.equal(sawMissileLaunch, true, '防空导弹车对地发射应生成 MISSILE_LAUNCH 尾焰');
    assert.equal(sawMissileHit, true, '防空导弹车对地导弹落地/命中应生成 MISSILE_HIT 爆炸');
    for (const bad of FACILITY_WEAPON_BINDINGS.sam_vehicle.forbiddenProjectileKinds) {
        assert.equal(observedKinds.has(bad), false, `防空导弹车对地时严禁发射禁止弹种 ${bad}`);
    }
    assert.ok(sim.hp[enemyTank] < initHp, `防空导弹车对地导弹应对敌方地面坦克造成真实伤害，before=${initHp}, after=${sim.hp[enemyTank]}`);
});

test('2. 防空机枪车（AA_VEHICLE）在无空情时可发射 AA_MG 打击地面敌军，且绝不发射导弹', () => {
    const { state, sim } = createSandbox('AA-DUAL-GUN-GROUND-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);

    clearBattlefieldForIsolatedTest(sim, state);
    const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.022);
    const aaIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.AA_VEHICLE,
        x: a[0],
        y: a[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    const enemyInf = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: b[0],
        y: b[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.veteranRank[aaIdx] = 3;
    sim.attackCooldown[aaIdx] = 0;
    sim.attackCooldown[enemyInf] = 99;
    const initHp = sim.hp[enemyInf];
    const f1Idx = sim.factionIdxById.get('faction_1');

    const observedKinds = new Set();
    let sawSurfaceMg = false;
    for (let tick = 0; tick < 45; tick += 1) {
        sim._fixedStep(0.05, state);
        for (const p of snapshotFactionProjectiles(sim, f1Idx)) {
            observedKinds.add(p.kind);
            if (p.kind === PROJECTILE_KINDS.AA_MG && p.targetAirType === 0) {
                sawSurfaceMg = true;
            }
        }
        if (sim.hp[enemyInf] < initHp) break;
    }

    assert.equal(sawSurfaceMg, true, '无空情时防空机枪车应发射对地 AA_MG');
    for (const bad of FACILITY_WEAPON_BINDINGS.aa_vehicle.forbiddenProjectileKinds) {
        assert.equal(observedKinds.has(bad), false, `防空机枪车对地时严禁发射禁止弹种 ${bad}`);
    }
    assert.ok(sim.hp[enemyInf] < initHp, `防空机枪车应对敌方地面步兵造成真实伤害，before=${initHp}, after=${sim.hp[enemyInf]}`);
});

test('3. 机动防空载具（SAM_VEHICLE 与 AA_VEHICLE）对空严格最高优先：空地同时接敌时只打空中目标，清空空情后无缝切回对地', () => {
    const { state, sim } = createSandbox('AA-DUAL-MOBILE-PRIO-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);
    const f1Idx = sim.factionIdxById.get('faction_1');

    for (const role of [BATTLEFIELD_ROLES.SAM_VEHICLE, BATTLEFIELD_ROLES.AA_VEHICLE]) {
        clearBattlefieldForIsolatedTest(sim, state);
        const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.020);
        const aaIdx = sim.spawnUnit({
            factionId: 'faction_1',
            role,
            x: a[0],
            y: a[1],
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        const enemyTank = sim.spawnUnit({
            factionId: 'faction_2',
            role: BATTLEFIELD_ROLES.TANK,
            x: b[0],
            y: b[1],
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        sim.attackCooldown[aaIdx] = 0;
        sim.attackCooldown[enemyTank] = 99;

        // 敌机距防空车 0.055（远于地面坦克 0.020，但仍在对空射程内）-> 必须严格优先打敌机！
        pushEnemyDrone(sim, a[0] + 0.055, a[1], role === BATTLEFIELD_ROLES.SAM_VEHICLE ? 8801 : 8802);
        sim._fixedStep(0.05, state);

        const projsWhileAir = snapshotFactionProjectiles(sim, f1Idx);
        assert.ok(projsWhileAir.length > 0, `role=${role} 应向敌方无人机开火`);
        assert.equal(
            projsWhileAir.every((p) => p.targetAirType > 0),
            true,
            `role=${role} 当空地目标共存时，所有发射弹药必须优先锁定空中目标，实际=${JSON.stringify(projsWhileAir)}`,
        );

        // 清空敌机与旧弹道，刷新冷却 -> 必须立即自动切回对地开火！
        sim.airSorties.length = 0;
        clearProjectilePool(sim.projectiles);
        sim.attackCooldown[aaIdx] = 0;
        sim._fixedStep(0.05, state);

        const projsAfterClear = snapshotFactionProjectiles(sim, f1Idx);
        assert.ok(projsAfterClear.length > 0, `role=${role} 清空空情后应立即对地面敌军开火`);
        assert.equal(
            projsAfterClear.every((p) => p.targetAirType === 0),
            true,
            `role=${role} 清空空情后应对地面发射 targetAirType=0 弹药，实际=${JSON.stringify(projsAfterClear)}`,
        );
    }
});

test('4. 固定防空导弹阵地（AIR_DEFENSE_SITE）无空情时发射对地 AA_MISSILE 打击地面敌军，空地共存时严格优先对空', () => {
    const { state, sim } = createSandbox('AA-DUAL-SAM-SITE-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);
    const f1Idx = sim.factionIdxById.get('faction_1');

    clearBattlefieldForIsolatedTest(sim, state);
    const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.030);
    state.worldSites.byId['site:test_dual_sam'] = {
        id: 'site:test_dual_sam',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        ownerFactionId: 'faction_1',
        planeX: a[0],
        planeY: a[1],
        status: 'operational',
        hp: 340,
        maxHp: 340,
        level: 4, // 满级 100% 精准命中
    };
    state.worldSites.revision += 1;

    const enemyTank = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: b[0],
        y: b[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.attackCooldown[enemyTank] = 99;
    const initHp = sim.hp[enemyTank];

    // 4a. 无空情 -> 对地发射 AA_MISSILE 并命中扣血
    const groundKinds = new Set();
    let sawSurfaceSam = false;
    for (let tick = 0; tick < 60; tick += 1) {
        sim._fixedStep(0.05, state);
        for (const p of snapshotFactionProjectiles(sim, f1Idx)) {
            groundKinds.add(p.kind);
            if (p.kind === PROJECTILE_KINDS.AA_MISSILE && p.targetAirType === 0) {
                sawSurfaceSam = true;
            }
        }
        if (sim.hp[enemyTank] < initHp) break;
    }
    assert.equal(sawSurfaceSam, true, '无空情时固定防空导弹阵地必须对地发射 AA_MISSILE');
    for (const bad of FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AIR_DEFENSE_SITE].forbiddenProjectileKinds) {
        assert.equal(groundKinds.has(bad), false, `防空导弹阵地对地严禁发射禁止弹种 ${bad}`);
    }
    assert.ok(sim.hp[enemyTank] < initHp, `防空导弹阵地对地导弹应对敌军造成真实伤害，before=${initHp}, after=${sim.hp[enemyTank]}`);

    // 4b. 空地共存 -> 严格优先对空拦截无人机（不发对地导弹）
    clearProjectilePool(sim.projectiles);
    sim._aaSiteCooldownBySiteId.clear();
    pushEnemyDrone(sim, a[0] + 0.085, a[1], 7701);
    sim._fixedStep(0.05, state);

    const airPrioProjs = snapshotFactionProjectiles(sim, f1Idx);
    assert.ok(airPrioProjs.length > 0, '空地共存时防空导弹阵地应立即开火拦截敌机');
    assert.equal(
        airPrioProjs.every((p) => p.kind === PROJECTILE_KINDS.AA_MISSILE && p.targetAirType === 1),
        true,
        `空地共存时防空导弹阵地应只向敌机发射 AA_MISSILE，实际=${JSON.stringify(airPrioProjs)}`,
    );
});

test('5. 固定防空机枪阵地（AA_MG_TURRET）无空情时以 AA_MG 压制打击地面敌军，空地共存时严格优先对空', () => {
    const { state, sim } = createSandbox('AA-DUAL-MG-SITE-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);
    const f1Idx = sim.factionIdxById.get('faction_1');

    clearBattlefieldForIsolatedTest(sim, state);
    const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.025);
    state.worldSites.byId['site:test_dual_aa_mg'] = {
        id: 'site:test_dual_aa_mg',
        kind: WORLD_SITE_KINDS.AA_MG_TURRET,
        ownerFactionId: 'faction_1',
        planeX: a[0],
        planeY: a[1],
        status: 'operational',
        hp: 280,
        maxHp: 280,
        level: 4,
    };
    state.worldSites.revision += 1;

    const enemyInf = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: b[0],
        y: b[1],
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.attackCooldown[enemyInf] = 99;
    const initHp = sim.hp[enemyInf];

    // 5a. 无空情 -> 对地发射 AA_MG 并命中扣血
    const groundKinds = new Set();
    let sawSurfaceMg = false;
    for (let tick = 0; tick < 45; tick += 1) {
        sim._fixedStep(0.05, state);
        for (const p of snapshotFactionProjectiles(sim, f1Idx)) {
            groundKinds.add(p.kind);
            if (p.kind === PROJECTILE_KINDS.AA_MG && p.targetAirType === 0) {
                sawSurfaceMg = true;
            }
        }
        if (sim.hp[enemyInf] < initHp) break;
    }
    assert.equal(sawSurfaceMg, true, '无空情时固定防空机枪阵地必须对地发射 AA_MG');
    for (const bad of FACILITY_WEAPON_BINDINGS[WORLD_SITE_KINDS.AA_MG_TURRET].forbiddenProjectileKinds) {
        assert.equal(groundKinds.has(bad), false, `防空机枪阵地对地严禁发射禁止弹种 ${bad}`);
    }
    assert.ok(sim.hp[enemyInf] < initHp, `防空机枪阵地对地扫射应对敌方地面单位造成真实伤害，before=${initHp}, after=${sim.hp[enemyInf]}`);

    // 5b. 空地共存 -> 严格优先对空（AA_MG/AA_FLAK 全部指向无人机）
    clearProjectilePool(sim.projectiles);
    sim._aaSiteCooldownBySiteId.clear();
    pushEnemyDrone(sim, a[0] + 0.065, a[1], 7702);
    sim._fixedStep(0.05, state);

    const airPrioProjs = snapshotFactionProjectiles(sim, f1Idx);
    assert.ok(airPrioProjs.length > 0, '空地共存时防空机枪阵地应立即对敌机开火');
    assert.equal(
        airPrioProjs.every((p) => p.targetAirType === 1),
        true,
        `空地共存时防空机枪阵地应优先锁定敌机而非地面步兵，实际=${JSON.stringify(airPrioProjs)}`,
    );
});

test('6. 单位详情快照向前端展示防空单位「对空优先·兼顾对地」特性徽章', () => {
    const { state, sim } = createSandbox('AA-DUAL-INSPECT-01', ERA_IDS.MODERN);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);

    const aaIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.AA_VEHICLE,
        x: cap1.planeX,
        y: cap1.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    const samIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.SAM_VEHICLE,
        x: cap1.planeX,
        y: cap1.planeY,
        eraIndex: 4,
        campaignMap: state.campaignMap,
    });

    const aaSnap = sim.getUnitDetailSnapshot(aaIdx, state);
    const samSnap = sim.getUnitDetailSnapshot(samIdx, state);
    assert.ok(aaSnap.specialties.some((s) => s.key === 'aa_dual_role'), 'AA_VEHICLE 应包含 aa_dual_role 特性');
    assert.ok(samSnap.specialties.some((s) => s.key === 'aa_dual_role'), 'SAM_VEHICLE 应包含 aa_dual_role 特性');
});

test('7. 硅基时代（Era 4）防空导弹阵地与防空导弹车对地含激光/能量弹道，且来袭导弹（airType=3）优先级严格高于地面敌军', () => {
    const { state, sim } = createSandbox('AA-DUAL-ERA4-MISSILE-PRIO-01', ERA_IDS.SILICON);
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);
    const f1Idx = sim.factionIdxById.get('faction_1');
    const f2Idx = sim.factionIdxById.get('faction_2');

    clearBattlefieldForIsolatedTest(sim, state);
    const { a, b } = findDryLandPair(state.campaignMap, cap1.planeX, cap1.planeY, 0.028);
    state.worldSites.byId['site:test_era4_sam'] = {
        id: 'site:test_era4_sam',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        ownerFactionId: 'faction_1',
        planeX: a[0],
        planeY: a[1],
        status: 'operational',
        hp: 400,
        maxHp: 400,
        level: 4,
    };
    state.worldSites.revision += 1;

    const samVeh = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.SAM_VEHICLE,
        x: a[0],
        y: a[1],
        eraIndex: 4,
        campaignMap: state.campaignMap,
    });
    const enemyTank = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: b[0],
        y: b[1],
        eraIndex: 4,
        campaignMap: state.campaignMap,
    });
    sim.attackCooldown[samVeh] = 0;
    sim.attackCooldown[enemyTank] = 99;

    // 7a. 无空情时，Era 4 防空导弹阵地应发射对地 AA_MISSILE + AA_LASER
    sim._fixedStep(0.05, state);
    const groundKinds = new Set(snapshotFactionProjectiles(sim, f1Idx).map((p) => p.kind));
    assert.equal(groundKinds.has(PROJECTILE_KINDS.AA_MISSILE), true, 'Era 4 防空导弹阵地/导弹车对地应发射 AA_MISSILE');
    assert.equal(groundKinds.has(PROJECTILE_KINDS.AA_LASER), true, 'Era 4 防空导弹阵地近距对地应联动发射 AA_LASER');

    // 7b. 发射一枚敌方在途空地导弹（targetAirType=0, isMissile=1, projHp>0）-> 阵地与导弹车必须全部优先拦截导弹（targetAirType=3）！
    clearProjectilePool(sim.projectiles);
    sim._aaSiteCooldownBySiteId.clear();
    sim.attackCooldown[samVeh] = 0;
    sim.projectiles.fireDroneOrdnance({
        factionIdx: f2Idx,
        startX: a[0] + 0.055,
        startY: a[1],
        startZ: 0.024,
        targetX: a[0],
        targetY: a[1],
        damage: 50,
        isSilicon: true,
    });
    sim._fixedStep(0.05, state);

    const interceptProjs = snapshotFactionProjectiles(sim, f1Idx);
    assert.ok(interceptProjs.length > 0, '面对敌方来袭导弹时应立即开火拦截');
    assert.equal(
        interceptProjs.every((p) => p.targetAirType === 3),
        true,
        `敌方来袭导弹与地面坦克共存时，防空体系必须全部优先拦截来袭导弹(airType=3)，实际=${JSON.stringify(interceptProjs)}`,
    );
});
