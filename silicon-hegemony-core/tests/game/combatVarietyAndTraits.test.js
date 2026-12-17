import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { getGroundDriveProfile, signedAngle } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    COMBAT_BEHAVIOR_STYLES,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { IMPACT_KINDS, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';

function createClassicalSandbox(seed = 'COMBAT-VARIETY-01', eraId = ERA_IDS.CLASSICAL, sessionId) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '炎黄城邦', isHuman: true },
            { name: '黑铁军团', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: eraId,
        },
    );
    if (sessionId) raw.battlefieldSessionId = sessionId;
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '兵种特性与近战差异测试' });
    return { engine, state, sim };
}

function findOpenLandSpot(campaignMap, cx, cy) {
    for (let r = 0.01; r <= 0.16; r += 0.01) {
        for (let a = 0; a < 24; a += 1) {
            const ang = (a / 24) * Math.PI * 2;
            const px = Math.max(0.08, Math.min(0.92, cx + Math.cos(ang) * r));
            const py = Math.max(0.08, Math.min(0.92, cy + Math.sin(ang) * r));
            if (
                isPassablePlanePoint(campaignMap, px, py)
                && isPassablePlanePoint(campaignMap, px + 0.025, py)
                && isPassablePlanePoint(campaignMap, px - 0.025, py)
                && isPassablePlanePoint(campaignMap, px, py + 0.025)
                && isPassablePlanePoint(campaignMap, px, py - 0.025)
            ) {
                return [px, py];
            }
        }
    }
    return [cx, cy];
}

function latestImpactKind(sim) {
    const pool = sim.projectiles;
    const idx = (pool._impactCursor - 1 + pool.maxImpacts) % pool.maxImpacts;
    return {
        kind: pool.impKind[idx],
        yaw: pool.impYaw[idx],
    };
}

test('1. 不同近战武器触发各自专属攻击特效与骨骼动作（绝非全部复用弯月刀光！）', () => {
    const { state, sim } = createClassicalSandbox('MELEE-VFX-DISTINCT-01', ERA_IDS.CLASSICAL);
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);

    const dummyTarget = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx + 0.004,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[dummyTarget] = 9999;
    sim.maxHp[dummyTarget] = 9999;

    const cases = [
        { role: BATTLEFIELD_ROLES.RIFLEMAN, era: 0, expImpact: IMPACT_KINDS.MELEE_SPEAR_THRUST, expAnim: ATTACK_ANIM_KINDS.THRUST },
        { role: BATTLEFIELD_ROLES.MILITIA, era: 0, expImpact: IMPACT_KINDS.MELEE_BLUNT_SMASH, expAnim: ATTACK_ANIM_KINDS.BLUNT_SMASH },
        { role: BATTLEFIELD_ROLES.VANGUARD, era: 1, expImpact: IMPACT_KINDS.MELEE_SHIELD_BASH, expAnim: ATTACK_ANIM_KINDS.SHIELD_BASH },
        { role: BATTLEFIELD_ROLES.TANK, era: 1, expImpact: IMPACT_KINDS.MELEE_CAVALRY_CHARGE, expAnim: ATTACK_ANIM_KINDS.LANCE_CHARGE },
        { role: BATTLEFIELD_ROLES.CAPTAIN, era: 1, expImpact: IMPACT_KINDS.MELEE_CLASH, expAnim: ATTACK_ANIM_KINDS.CLEAVE },
    ];

    for (const c of cases) {
        const attacker = sim.spawnUnit({
            factionId: 'faction_1',
            role: c.role,
            x: bx,
            y: by,
            eraIndex: c.era,
            campaignMap: state.campaignMap,
        });
        const spec = getEraRoleSpec(c.role, c.era);
        sim._resolveMeleeStrikeUnit(attacker, dummyTarget, spec, { forceHit: true });
        const imp = latestImpactKind(sim);
        assert.equal(sim.attackAnimKind[attacker], c.expAnim, `role=${c.role} era=${c.era} 骨骼动画不匹配`);
        assert.equal(imp.kind, c.expImpact, `role=${c.role} era=${c.era} 近战特效类型不匹配`);
        // 攻击方向由 (bx, by) -> (bx + 0.004, by)，atan2(+dx, 0) ≈ +π/2
        assert.ok(Math.abs(imp.yaw - Math.PI * 0.5) < 0.25, `impYaw 应准确指向受击目标，actual=${imp.yaw}`);
        sim.hp[dummyTarget] = 9999;
    }
});

test('2. 盾兵正面特化防御（正面大幅减伤+触发盾防格挡，绕后/侧翼全额穿透）', () => {
    const { state, sim } = createClassicalSandbox('SHIELD-FRONTAL-02', ERA_IDS.CLASSICAL);
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);

    const hoplite = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.VANGUARD,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const attackerFront = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CAPTAIN,
        x: bx + 0.003,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const attackerRear = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CAPTAIN,
        x: bx - 0.003,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });

    // 让盾兵严格面朝东 (+X, yaw = +π/2)
    sim.yaw[hoplite] = Math.PI * 0.5;
    sim.hp[hoplite] = 500;
    sim.maxHp[hoplite] = 500;
    const capSpec = getEraRoleSpec(BATTLEFIELD_ROLES.CAPTAIN, 1);

    // 正面近战攻击（东侧攻击者命中盾面）
    sim._resolveMeleeStrikeUnit(attackerFront, hoplite, capSpec, { forceHit: true });
    const frontDmg = 500 - sim.hp[hoplite];

    let hasShieldBlock = false;
    for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
        if (sim.projectiles.impAlive[m] && sim.projectiles.impKind[m] === IMPACT_KINDS.SHIELD_BLOCK) {
            hasShieldBlock = true;
            break;
        }
    }
    assert.equal(hasShieldBlock, true, '正面命中盾兵必须触发 SHIELD_BLOCK 格挡火花');

    // 背后近战攻击（西侧攻击者绕后背刺）
    sim.hp[hoplite] = 500;
    sim._resolveMeleeStrikeUnit(attackerRear, hoplite, capSpec, { forceHit: true });
    const rearDmg = 500 - sim.hp[hoplite];

    assert.ok(rearDmg > frontDmg * 1.9, `盾兵正面应减免 >=50% 伤害（正面=${frontDmg.toFixed(2)}, 背刺=${rearDmg.toFixed(2)}）`);

    // 远程箭矢正面格挡 vs 背后穿透校验
    sim.hp[hoplite] = 500;
    const arrowFront = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARCHER,
        factionIdx: sim.factionIdx[attackerFront],
        startX: bx + 0.014,
        startY: by,
        targetX: bx,
        targetY: by,
        unitEra: 1,
        hitRate: 1.0,
    });
    sim.projectiles._applyHitDamage(arrowFront, hoplite, sim, 1.0);
    const arrowFrontDmg = 500 - sim.hp[hoplite];

    sim.hp[hoplite] = 500;
    const arrowRear = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARCHER,
        factionIdx: sim.factionIdx[attackerRear],
        startX: bx - 0.014,
        startY: by,
        targetX: bx,
        targetY: by,
        unitEra: 1,
        hitRate: 1.0,
    });
    sim.projectiles._applyHitDamage(arrowRear, hoplite, sim, 1.0);
    const arrowRearDmg = 500 - sim.hp[hoplite];

    assert.ok(arrowRearDmg > arrowFrontDmg * 1.9, `远程箭矢击中盾兵正面也必须大幅减伤（正面=${arrowFrontDmg.toFixed(2)}, 背后=${arrowRearDmg.toFixed(2)}）`);
});

test('3. 兵种特性差异：轻骑战车移速快于重骑、重装铁骑免疫击退、枪兵反骑架矛克制冲锋', () => {
    const { state, sim } = createClassicalSandbox('TRAITS-CAV-SPEAR-03', ERA_IDS.CLASSICAL);
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);

    const lightChariot = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, 1);
    const heavyCav = getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 1);
    const spearman = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 1);
    const hoplite = getEraRoleSpec(BATTLEFIELD_ROLES.VANGUARD, 1);

    // 速度阶梯：轻骑战车 > 重装铁骑 > 矛兵 > 重甲盾卫
    assert.ok(lightChariot.speed > heavyCav.speed, `轻骑战车移速(${lightChariot.speed})应快于重装铁骑(${heavyCav.speed})`);
    assert.ok(heavyCav.speed > spearman.speed && spearman.speed > hoplite.speed);
    assert.equal(heavyCav.knockbackImmune, true);
    assert.equal(heavyCav.behaviorStyle, COMBAT_BEHAVIOR_STYLES.CAVALRY_CYCLE);
    assert.equal(spearman.behaviorStyle, COMBAT_BEHAVIOR_STYLES.SPEAR_THRUST);
    assert.equal(hoplite.behaviorStyle, COMBAT_BEHAVIOR_STYLES.SHIELD_WALL);

    // 重装铁骑免疫击退（无论近战盾击还是直接施加击退冲量均零位移速度）
    const cavUnit = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const regularInf = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx,
        y: by + 0.004,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    const basher = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.VANGUARD,
        x: bx - 0.003,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });

    const kbOnCav = sim.applyUnitKnockback(cavUnit, 1, 0, 0.018);
    assert.equal(kbOnCav, false, '重装铁骑必须免疫 applyUnitKnockback');
    assert.equal(sim.knockbackX[cavUnit], 0);

    sim.vx[cavUnit] = 0;
    sim.vy[cavUnit] = 0;
    sim._resolveMeleeStrikeUnit(basher, cavUnit, hoplite, { forceHit: true });
    assert.equal(sim.vx[cavUnit], 0, '重装铁骑受到盾击后也绝不应被击退');
    assert.equal(sim.knockbackX[cavUnit], 0);

    sim.vx[regularInf] = 0;
    sim._resolveMeleeStrikeUnit(basher, regularInf, hoplite, { forceHit: true });
    assert.ok(Math.hypot(sim.vx[regularInf], sim.vy[regularInf]) > 0.002, '普通步兵受到盾击应产生明显物理击退');

    // 枪兵反骑特攻：长矛刺击重骑伤害显著高于刺击同护甲普通步兵
    const spearUnit = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: bx - 0.003,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const enemyFoot = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.CAPTAIN, // armorTier=1，与重装铁骑护甲相同
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.hp[cavUnit] = 500;
    sim._resolveMeleeStrikeUnit(spearUnit, cavUnit, spearman, { forceHit: true });
    const spearVsCavDmg = 500 - sim.hp[cavUnit];

    sim.hp[enemyFoot] = 500;
    sim._resolveMeleeStrikeUnit(spearUnit, enemyFoot, spearman, { forceHit: true });
    const spearVsFootDmg = 500 - sim.hp[enemyFoot];
    assert.ok(spearVsCavDmg > spearVsFootDmg * 1.5, `枪兵反骑伤害(${spearVsCavDmg.toFixed(1)})应显著高于对同甲步兵(${spearVsFootDmg.toFixed(1)})`);

    // 详情面板快照暴露兵种专属特性标签
    const cavSnap = sim.getUnitDetailSnapshot(cavUnit, state);
    assert.ok(cavSnap.specialties.some((s) => s.key === 'knockback_immune'), '详情快照应包含免疫击退特性');
    assert.ok(cavSnap.specialties.some((s) => s.key === 'cavalry_cycle'), '详情快照应包含铁骑破阵突进特性');
    const shieldSnap = sim.getUnitDetailSnapshot(basher, state);
    assert.ok(shieldSnap.specialties.some((s) => s.key === 'frontal_shield'), '详情快照应包含正面盾防特性');
});

function replayMountedTurn(t, sessionId) {
    const { state, sim } = createClassicalSandbox('CAV-BREAKTHROUGH-04', ERA_IDS.CLASSICAL, sessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const drive = getGroundDriveProfile(BATTLEFIELD_ROLES.TANK, 1, getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 1));
    // 清空无关初始单位，排布 1 骑顺着 +X 纵深突击前后两排敌军
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);

    const cav = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.TANK,
        x: bx - 0.020,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const frontTarget = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const rearTarget = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.VANGUARD,
        x: bx + 0.015,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.hp[cav] = 2000;
    sim.maxHp[cav] = 2000;
    sim.hp[frontTarget] = 2000;
    sim.maxHp[frontTarget] = 2000;
    sim.hp[rearTarget] = 2000;
    sim.maxHp[rearTarget] = 2000;
    sim.veteranRank[cav] = 3;

    let sawBreakthrough = false;
    let minBreakthroughDirX = Infinity;
    let minGroundX = Infinity;
    let minBreakthroughVx = Infinity;
    let maxCavX = sim.x[cav];

    for (let step = 0; step < 420; step += 1) {
        const yaw = sim.yaw[cav];
        sim._fixedStep(0.05, state);
        assert.ok(Math.abs(signedAngle(sim.yaw[cav] - yaw)) <= drive.pivot * 0.05 + 1e-6,
            `坐骑在第 ${step} 步瞬间改变了朝向`);
        if (sim.x[cav] > maxCavX) maxCavX = sim.x[cav];
        if (sim.chargePhase[cav] === 1) {
            sawBreakthrough = true;
            const dx = sim.chargeDirX[cav] * W, dy = sim.chargeDirY[cav] * H;
            minGroundX = Math.min(minGroundX, dx / Math.hypot(dx, dy));
            if (sim.chargeDirX[cav] < minBreakthroughDirX) minBreakthroughDirX = sim.chargeDirX[cav];
            if (sim.vx[cav] < minBreakthroughVx) minBreakthroughVx = sim.vx[cav];
        }
        // A moving second unit may reach the rider before it has crossed the
        // original line. Observe the complete stride within the same timeout.
        if (sawBreakthrough && sim.hp[rearTarget] < 2000 && maxCavX > bx + 0.002 && sim.chargePhase[cav] === 0) break;
    }

    assert.equal(sawBreakthrough, true, '重装铁骑撞击后应进入前向破阵突进阶段（chargePhase=1）');
    assert.ok(minGroundX > 0.5, `坐骑地面方向必须持续朝前，实际方向余弦 ${minGroundX.toFixed(3)}`);
    assert.ok(minBreakthroughVx >= -0.002, `破阵突进过程速度绝不应掉头倒跑，actual minVx=${minBreakthroughVx.toFixed(4)}`);
    assert.ok(maxCavX > bx + 0.002, `重装铁骑应持续向前推进穿破首排敌军防线，maxX=${maxCavX.toFixed(4)}, frontX=${bx.toFixed(4)}`);
    assert.ok(sim.hp[frontTarget] < 2000, '重装铁骑冲锋过程应对首排敌军造成真实伤害');
    return minBreakthroughDirX;
}

test('4. 重装铁骑持续向前破阵突进（撞击首个目标后顺势前突穿阵，绝不掉头折返跑！）', t => {
    const minBreakthroughDirX = replayMountedTurn(t, 'probe_horse_16');
    assert.ok(minBreakthroughDirX > 0.5, `破阵突进方向必须持续朝前 (+X)，绝不掉头折返，actual chargeDirX=${minBreakthroughDirX.toFixed(3)}`);
});

test('坐骑沿城墙转向及跟随横移目标时，以地面角度验证方向', t => {
    replayMountedTurn(t, 'probe_horse_12');
    replayMountedTurn(t, 'probe_horse_98');
});
