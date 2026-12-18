import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import {
    getBodyRadiusPlane,
    getMeleeContactReachPlane,
    getMeleeWeaponReachPlane,
} from '../../src/game/battlefield/meleeReach.js';

function createSandbox(seed, eraId, sessionId) {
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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '近战距离测试' });
    return { state, sim };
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

function cityAnchor(state) {
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    return findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);
}

test('近战触及距离按武器长度推导：长枪 > 刀剑，且远小于旧数据表的隔空距离', () => {
    const spear = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 1);
    const blade = getEraRoleSpec(BATTLEFIELD_ROLES.ARCHER, 1);
    const club = getEraRoleSpec(BATTLEFIELD_ROLES.MILITIA, 0);
    const targetRole = BATTLEFIELD_ROLES.MILITIA;
    const targetEra = 0;

    const spearReach = getMeleeContactReachPlane(BATTLEFIELD_ROLES.RIFLEMAN, 1, spear, targetRole, targetEra);
    const bladeReach = getMeleeContactReachPlane(BATTLEFIELD_ROLES.ARCHER, 1, blade, targetRole, targetEra);
    const clubReach = getMeleeContactReachPlane(BATTLEFIELD_ROLES.MILITIA, 0, club, targetRole, targetEra);

    assert.ok(spearReach > bladeReach, '长枪的触及距离应大于短刀');
    assert.ok(bladeReach > 0.0002, '短刀触及距离应能覆盖贴身后的人体厚度');
    assert.ok(spearReach < 0.0015, `长枪触及距离应按模型长度收敛（实际 ${spearReach.toFixed(5)}）`);
    assert.ok(clubReach < spearReach, '钝器触及距离应短于长枪');

    // 触达 = 双方身体半径 + 武器有效伸出长度 + 微量接触余量，可直接由模型尺寸复算。
    const expected = getBodyRadiusPlane(BATTLEFIELD_ROLES.RIFLEMAN, 1)
        + getBodyRadiusPlane(targetRole, targetEra)
        + getMeleeWeaponReachPlane(spear);
    assert.ok(spearReach > expected, '接触余量应让触及距离略大于纯几何和');
    assert.ok(spearReach - expected < 0.0001, '接触余量应保持在厘米级，不得放大成隔空距离');
    assert.ok(spearReach < 0.005, '不得再沿用旧数据表中数米到十几米的近战判定');
});

test('近战单位贴近到枪尖触及才受伤，不再隔空挥砍', (t) => {
    const { state, sim } = createSandbox('MELEE-REACH-01', ERA_IDS.CLASSICAL, 'probe_melee_reach');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const [bx, by] = cityAnchor(state);

    const attacker = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: bx - 0.0015,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const target = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[attacker] = 6000;
    sim.maxHp[attacker] = 6000;
    sim.hp[target] = 6000;
    sim.maxHp[target] = 6000;
    sim.veteranRank[attacker] = 3;
    // 双方原地举枪对峙，隔离移动因素，只观察攻击距离判定。
    sim.orderMode[attacker] = 2;
    sim.orderMode[target] = 2;

    let gap = 0.0015;
    for (let step = 0; step < 8; step += 1) {
        sim.x[target] = sim.x[attacker] + gap;
        sim.y[target] = sim.y[attacker];
        sim._fixedStep(0.05, state);
    }
    gap = Math.hypot(sim.x[target] - sim.x[attacker], sim.y[target] - sim.y[attacker]);
    assert.ok(gap > 0.0012, `对峙间距应保持在枪尖之外（实际 ${gap.toFixed(5)}）`);
    assert.equal(sim.hp[target], 6000, '旧逻辑会在这个距离隔空结算伤害，新逻辑必须保持无伤');

    // 贴身到枪尖可及范围内后才应造成伤害。
    for (let step = 0; step < 40; step += 1) {
        sim.x[target] = sim.x[attacker] + 0.0006;
        sim.y[target] = sim.y[attacker];
        sim._fixedStep(0.05, state);
        if (sim.hp[target] < 6000) break;
    }
    assert.ok(sim.hp[target] < 6000, '进入枪尖触及距离后近战应正常结算');
});

test('古典远程兵抛射物耗尽后转入白刃战，弹药得到补充后恢复射击', (t) => {
    const { state, sim } = createSandbox('RANGED-FALLBACK-01', ERA_IDS.CLASSICAL, 'probe_ranged_fallback');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const [bx, by] = cityAnchor(state);
    const archerSpec = getEraRoleSpec(BATTLEFIELD_ROLES.ARCHER, 1);

    const archer = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx - 0.0008,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const target = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[archer] = 6000;
    sim.maxHp[archer] = 6000;
    sim.hp[target] = 6000;
    sim.maxHp[target] = 6000;
    sim.veteranRank[archer] = 3;
    sim.ammo[archer] = 0;

    let sawMelee = false;
    for (let step = 0; step < 80; step += 1) {
        sim.x[target] = sim.x[archer] + 0.0003;
        sim.y[target] = sim.y[archer];
        sim._fixedStep(0.05, state);
        if (sim.attackAnimKind[archer] === ATTACK_ANIM_KINDS.CLEAVE) sawMelee = true;
        if (sawMelee && sim.hp[target] < 6000) break;
    }
    assert.equal(sawMelee, true, '弹药耗尽的长弓兵应切换为短刀（CLEAVE）近战动作');
    assert.equal(sim.ammo[archer], 0, '白刃战期间不应凭空恢复弹药');
    assert.ok(sim.hp[target] < 6000, '断弹后的长弓兵应贴身上前用短刀造成伤害');

    // 补给后恢复远程：拉开到射程内、近战触及之外，射击应重新消耗弹药。
    sim.ammo[archer] = archerSpec.maxAmmo;
    let ammoAfterResupply = sim.ammo[archer];
    for (let step = 0; step < 80; step += 1) {
        sim.x[target] = sim.x[archer] + 0.015;
        sim.y[target] = sim.y[archer];
        sim._fixedStep(0.05, state);
        if (sim.ammo[archer] < ammoAfterResupply) break;
    }
    assert.ok(sim.ammo[archer] < ammoAfterResupply, '弹药补充后长弓兵应恢复弓箭射击并重新消耗弹药');
});
