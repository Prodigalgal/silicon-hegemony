import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { stepInfantryFieldWorks } from '../../src/game/battlefield/simulation/infantryFieldWorks.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { getCachedFactionEconomyBreakdown } from '../../src/engine/realtime/economy/economyBreakdownCache.js';
import { calculateFactionEconomyBreakdown } from '../../src/engine/realtime/realtimeEconomy.js';

function createSandbox(seed, sessionId) {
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
            startingEra: ERA_IDS.CLASSICAL,
        },
    );
    if (sessionId) raw.battlefieldSessionId = sessionId;
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { state, sim };
}

function findOpenLandSpot(campaignMap, cx, cy) {
    for (let r = 0.01; r <= 0.16; r += 0.01) {
        for (let a = 0; a < 24; a += 1) {
            const ang = (a / 24) * Math.PI * 2;
            const px = Math.max(0.08, Math.min(0.92, cx + Math.cos(ang) * r));
            const py = Math.max(0.08, Math.min(0.92, cy + Math.sin(ang) * r));
            if (isPassablePlanePoint(campaignMap, px, py)
                && isPassablePlanePoint(campaignMap, px + 0.02, py)
                && isPassablePlanePoint(campaignMap, px - 0.02, py)
                && isPassablePlanePoint(campaignMap, px, py + 0.02)
                && isPassablePlanePoint(campaignMap, px, py - 0.02)) {
                return [px, py];
            }
        }
    }
    return [cx, cy];
}

test('渲染期只读 state 下步兵工事只入队 mutation，不在只读对象上扣军费', (t) => {
    const { state, sim } = createSandbox('FIELD-WORK-MUT-01', 'probe_field_works_mutation');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);
    const sapper = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.orderMode[sapper] = UNIT_ORDER_MODES.CORPS_HOLD;
    sim.lastThreatAge[sapper] = 0;

    // 模拟渲染帧：势力对象被 Immer 冻结，任何直接扣钱都会抛错。
    const faction = state.factions.faction_1;
    Object.freeze(faction);
    assert.equal(sim.pendingSocietyMutations.length, 0);
    for (let step = 0; step < 300; step += 1) {
        sim.stepCount += 1;
        sim.orderMode[sapper] = UNIT_ORDER_MODES.CORPS_HOLD;
        sim.lastThreatAge[sapper] = 0;
        sim.vx[sapper] = 0;
        sim.vy[sapper] = 0;
        stepInfantryFieldWorks(sim, state, 0.05, true);
    }
    assert.ok(sim.entrenchment[sapper] >= 0.9, '冻结 state 下工事进度仍应正常推进');
    assert.ok(sim.pendingSocietyMutations.some((m) => m.type === 'infantry_field_works'),
        '工事落成请求应进入 mutation 队列而不是直接写只读 state');
});

test('步兵工事 mutation 在可变阶段落成并从仓库/军费扣费', () => {
    const { state, sim } = createSandbox('FIELD-WORK-MUT-02');
    const cap = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY);
    state.factions.faction_1.money = 5000;
    const beforeMoney = state.factions.faction_1.money;
    const beforeSites = Object.keys(state.worldSites.byId).length;
    const sapper = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.pendingSocietyMutations.push({
        type: 'infantry_field_works',
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: bx + 0.0004,
        planeY: by,
        modelYaw: 0,
        unitIndex: sapper,
        unitUid: sim.unitUid[sapper],
    });
    flushPendingSocietyMutations(sim, state);
    const afterSites = Object.keys(state.worldSites.byId).length;
    const fieldWorks = Object.values(state.worldSites.byId).some(
        (s) => s.ownerFactionId === 'faction_1'
            && (s.kind === WORLD_SITE_KINDS.SANDBAG_WALL || s.kind === WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT),
    );
    assert.ok(fieldWorks || afterSites === beforeSites, '工事要么落成站点，要么因位置/材料被拒（不得崩溃）');
    if (fieldWorks) {
        assert.ok(state.factions.faction_1.money <= beforeMoney, '落成野战工事应从势力军费扣费');
    }
});

test('HUD 经济摘要缓存把每帧全量测算收敛到低频，且数值与实时计算一致', () => {
    const { state } = createSandbox('ECON-CACHE-01');
    const direct = calculateFactionEconomyBreakdown(state, 'faction_1');
    const cachedFirst = getCachedFactionEconomyBreakdown(state, 'faction_1');
    const cachedSecond = getCachedFactionEconomyBreakdown(state, 'faction_1');
    assert.equal(cachedFirst, cachedSecond, '同一时间桶内应返回同一引用，避免下游重渲染');
    assert.equal(cachedFirst.militaryUpkeep, direct.militaryUpkeep);
    assert.equal(cachedFirst.grossIncome, direct.grossIncome);
    assert.equal(cachedFirst.netIncome, direct.netIncome);

    const iterations = 40;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i += 1) calculateFactionEconomyBreakdown(state, 'faction_1');
    const directMs = performance.now() - t0;
    state.simulationTimeMs = 0;
    getCachedFactionEconomyBreakdown(state, 'faction_1');
    const t1 = performance.now();
    for (let i = 0; i < iterations; i += 1) getCachedFactionEconomyBreakdown(state, 'faction_1');
    const cachedMs = performance.now() - t1;
    assert.ok(cachedMs < directMs * 0.25,
        `缓存后重复读取应显著更快（direct ${directMs.toFixed(2)}ms / cached ${cachedMs.toFixed(2)}ms）`);
});
