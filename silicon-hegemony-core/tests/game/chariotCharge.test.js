import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    COMBAT_BEHAVIOR_STYLES,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { IMPACT_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { resolveMeleeVisualProfile } from '../../src/game/battlefield/simulation/battlefieldMeleeCombat.js';

function createClassicalSandbox(seed, eraId, sessionId) {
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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '战车冲锋测试' });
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

function latestImpactKind(sim) {
    const pool = sim.projectiles;
    const idx = (pool._impactCursor - 1 + pool.maxImpacts) % pool.maxImpacts;
    return pool.impKind[idx];
}

function cityAnchor(state) {
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    return findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);
}

test('古典战车保留骑射并具备冲锋参数，现代步兵战车不沿用冲锋', () => {
    for (const era of [0, 1]) {
        const spec = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, era);
        assert.equal(spec.isMelee, false, `era=${era} 战车必须保留远程攻击能力`);
        assert.equal(spec.weaponKind, 'arrow', `era=${era} 战车远程仍使用弓箭`);
        assert.equal(spec.behaviorStyle, COMBAT_BEHAVIOR_STYLES.CHARIOT_SKIRMISH);
        assert.equal(spec.meleeWeaponKind, 'melee_chariot', `era=${era} 战车撞击应使用专属近战武器`);
        assert.ok(spec.chargeBonusMult > 1, `era=${era} 战车应具备冲锋伤害倍率`);
        assert.ok(spec.meleeChargeMult > 1.1, `era=${era} 战车冲锋应提速`);
        assert.ok(spec.chargeCooldownSec > 1, `era=${era} 战车冲锋应有恢复冷却`);
    }
    const bronze = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, 1);
    const ifv = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, 3);
    assert.ok(bronze.chargeBonusMult > ifv.chargeBonusMult, '青铜战车冲锋强度应高于现代步兵战车');
    assert.equal(ifv.meleeWeaponKind, undefined);
});

test('战车冲撞视觉档案复用骑枪贯阵特效，而非默认钝器', () => {
    const spec = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, 1);
    const visual = resolveMeleeVisualProfile(spec);
    assert.equal(visual.animKind, ATTACK_ANIM_KINDS.LANCE_CHARGE);
    assert.equal(visual.impactKind, IMPACT_KINDS.MELEE_CAVALRY_CHARGE);
});

test('战车冲锋撞击造成高于常规近战的伤害并进入前向突进', () => {
    const { state, sim } = createClassicalSandbox('CHARIOT-IMPACT-01', ERA_IDS.CLASSICAL);
    const [bx, by] = cityAnchor(state);
    const spec = getEraRoleSpec(BATTLEFIELD_ROLES.CHARIOT, 1);

    const chariot = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CHARIOT,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const target = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx + 0.004,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[target] = 9999;
    sim.maxHp[target] = 9999;

    sim.chargePhase[chariot] = 0;
    sim.chargeTimer[chariot] = 1.2;
    sim._resolveMeleeStrikeUnit(chariot, target, spec, { forceHit: true });
    const chargeDamage = 9999 - sim.hp[target];
    assert.equal(sim.attackAnimKind[chariot], ATTACK_ANIM_KINDS.LANCE_CHARGE);
    assert.equal(latestImpactKind(sim), IMPACT_KINDS.MELEE_CAVALRY_CHARGE);
    assert.ok(chargeDamage > spec.damage, `冲锋撞击伤害(${chargeDamage.toFixed(1)})应超过常规近战 ${spec.damage}`);
    assert.equal(sim.chargePhase[chariot], 1, '撞击后应进入向前破阵突进阶段');

    sim.hp[target] = 9999;
    sim.chargePhase[chariot] = 0;
    sim.chargeTimer[chariot] = 0;
    sim._resolveMeleeStrikeUnit(chariot, target, spec, { forceHit: true });
    const plainDamage = 9999 - sim.hp[target];
    assert.ok(chargeDamage > plainDamage * 1.3, `冲锋撞击(${chargeDamage.toFixed(1)})应显著强于原地停驻近战(${plainDamage.toFixed(1)})`);
});

test('战车实战中主动发起冲锋并保留游射火力', (t) => {
    const { state, sim } = createClassicalSandbox('CHARIOT-CHARGE-02', ERA_IDS.CLASSICAL, 'probe_chariot_charge');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const [bx, by] = cityAnchor(state);

    const chariot = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CHARIOT,
        x: bx - 0.020,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const target = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.hp[chariot] = 4000;
    sim.maxHp[chariot] = 4000;
    sim.hp[target] = 4000;
    sim.maxHp[target] = 4000;

    const initialAmmo = sim.ammo[chariot];
    let minAmmo = initialAmmo;
    let sawCharge = false;
    let sawBreakthrough = false;
    let sawRam = false;
    for (let step = 0; step < 520; step += 1) {
        sim._fixedStep(0.05, state);
        minAmmo = Math.min(minAmmo, sim.ammo[chariot]);
        if (sim.attackAnimKind[chariot] === ATTACK_ANIM_KINDS.LANCE_CHARGE) {
            sawRam = true;
        }
        if (sim.chargeTimer[chariot] > 0.2 || sim.chargePhase[chariot] === 1) sawCharge = true;
        if (sim.chargePhase[chariot] === 1) sawBreakthrough = true;
        if (sawRam && sim.chargePhase[chariot] === 0) break;
    }
    assert.equal(sawRam, true, '战车应在近距发起冲锋撞击并播放车撞特效');
    assert.equal(sawCharge, true, '战车应进入冲锋蓄势/突进状态');
    assert.equal(sawBreakthrough, true, '战车撞击后应顺势向前突进穿越敌阵');
    assert.equal(sim.hp[target] < 4000, true, '战车冲锋撞击应对目标造成真实伤害');
    assert.ok(minAmmo < initialAmmo, `战车在冲锋之外的时间应仍然射箭消耗弹药（最低弹药 ${minAmmo}/${initialAmmo}）`);
});
