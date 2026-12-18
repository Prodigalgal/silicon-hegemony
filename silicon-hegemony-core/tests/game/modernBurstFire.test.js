import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';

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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '长点射测试' });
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

function prepareDuel(state, sim, role, eraIndex) {
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const [bx, by] = cityAnchor(state);
    const shooter = sim.spawnUnit({
        factionId: 'faction_1',
        role,
        x: bx,
        y: by,
        eraIndex,
        campaignMap: state.campaignMap,
    });
    const target = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx + 0.008,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[shooter] = 9000;
    sim.maxHp[shooter] = 9000;
    sim.hp[target] = 9000;
    sim.maxHp[target] = 9000;
    return { shooter, target };
}

test('现代与硅基时代远程步兵默认自动步枪并配置长点射，蒸汽时代保持单发', () => {
    for (const era of [3, 4]) {
        const rifle = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, era);
        const mg = getEraRoleSpec(BATTLEFIELD_ROLES.MG_TROOPER, era);
        assert.ok(rifle.burstShots >= 5, `era=${era} 突击步兵应为长点射（实际 ${rifle.burstShots}）`);
        assert.ok(rifle.burstIntervalSec > 0 && rifle.burstIntervalSec <= 0.1);
        assert.ok(rifle.burstDamageScale > 0 && rifle.burstDamageScale < 1, '点射单发伤害应低于整轮爆发');
        assert.ok(mg.burstShots >= rifle.burstShots, '重火力点射篇幅不应短于步枪兵');
        assert.equal(rifle.isMelee, false);
    }
    const modernRifle = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 3);
    const exoRifle = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 4);
    assert.equal(modernRifle.weaponKind, 'rifle');
    assert.equal(exoRifle.weaponKind, 'energy_rifle');

    const steam = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 2);
    assert.equal(steam.weaponKind, 'musket');
    assert.equal(steam.burstShots, undefined, '蒸汽时代栓动步兵仍是单发射击');
});

test('现代突击步兵按长点射逐发开火，而非一帧齐射或单发射击', (t) => {
    const { state, sim } = createSandbox('MODERN-BURST-01', ERA_IDS.MODERN, 'probe_modern_burst');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const { shooter, target } = prepareDuel(state, sim, BATTLEFIELD_ROLES.RIFLEMAN, 3);
    const initialAmmo = sim.ammo[shooter];

    sim.x[target] = sim.x[shooter] + 0.008;
    sim.y[target] = sim.y[shooter];
    sim._fixedStep(0.05, state);
    assert.equal(initialAmmo - sim.ammo[shooter], 1, '点射第一拍只应射出第一发，而不是整轮齐射');

    let stepsToFive = null;
    for (let step = 1; step < 20; step += 1) {
        sim.x[target] = sim.x[shooter] + 0.008;
        sim.y[target] = sim.y[shooter];
        sim._fixedStep(0.05, state);
        if (stepsToFive === null && initialAmmo - sim.ammo[shooter] >= 5) {
            stepsToFive = step + 1;
        }
    }
    assert.ok(stepsToFive !== null, '一轮长点射应打满 5 发弹药');
    assert.ok(stepsToFive >= 4, `5 发点射必须跨多个仿真步完成（实际第 ${stepsToFive} 拍打完）`);
    const spent = initialAmmo - sim.ammo[shooter];
    assert.ok(spent <= 8, `0.5 秒内不应连续打完两轮点射（实际消耗 ${spent} 发）`);
});

test('蒸汽时代栓动步兵仍为单发射击', (t) => {
    const { state, sim } = createSandbox('STEAM-SINGLE-02', ERA_IDS.INDUSTRIAL, 'probe_steam_single');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const { shooter, target } = prepareDuel(state, sim, BATTLEFIELD_ROLES.RIFLEMAN, 2);
    const initialAmmo = sim.ammo[shooter];
    for (let step = 0; step < 10; step += 1) {
        sim.x[target] = sim.x[shooter] + 0.008;
        sim.y[target] = sim.y[shooter];
        sim._fixedStep(0.05, state);
    }
    assert.equal(initialAmmo - sim.ammo[shooter], 1, '0.5 秒内蒸汽步兵只应完成一次单发射击');
    assert.equal(sim.burstShotsLeft[shooter], 0);
});
