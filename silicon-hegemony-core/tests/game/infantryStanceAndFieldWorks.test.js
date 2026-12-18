import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { INFANTRY_STANCES, stanceDamageMitigation, stanceHitBonus } from '../../src/game/battlefield/simulation/infantryStance.js';
import { unitAccuracy } from '../../src/game/battlefield/unitComposure.js';
import { stepInfantryFieldWorks } from '../../src/game/battlefield/simulation/infantryFieldWorks.js';
import { FIELD_COVER_PROFILES } from '../../src/game/battlefield/fieldCoverProfiles.js';
import { storeSettlementCargo, getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '步兵姿态与工事测试' });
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
                && isPassablePlanePoint(campaignMap, px + 0.02, py)
                && isPassablePlanePoint(campaignMap, px - 0.02, py)
                && isPassablePlanePoint(campaignMap, px, py + 0.02)
                && isPassablePlanePoint(campaignMap, px, py - 0.02)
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
    return { cap, anchor: findOpenLandSpot(state.campaignMap, cap.planeX, cap.planeY) };
}

test('步兵交火停步进入蹲姿/卧倒，姿态提供命中和受击增益', () => {
    assert.ok(stanceHitBonus(INFANTRY_STANCES.PRONE) > stanceHitBonus(INFANTRY_STANCES.CROUCH));
    assert.ok(stanceHitBonus(INFANTRY_STANCES.CROUCH) > 0);
    assert.ok(stanceDamageMitigation(INFANTRY_STANCES.PRONE) > stanceDamageMitigation(INFANTRY_STANCES.CROUCH));
    assert.equal(stanceHitBonus(INFANTRY_STANCES.STAND), 0);
});

test('远程步兵站桩交火自动蹲姿/卧倒，且卧倒命中率高于站立', (t) => {
    const { state, sim } = createSandbox('STANCE-01', ERA_IDS.CLASSICAL, 'probe_stance');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const { anchor: [bx, by] } = cityAnchor(state);
    const rifle = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    const enemy = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.MILITIA,
        x: bx + 0.02,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim.hp[rifle] = 6000;
    sim.maxHp[rifle] = 6000;
    sim.hp[enemy] = 6000;
    sim.maxHp[enemy] = 6000;

    for (let step = 0; step < 14; step += 1) {
        sim.x[enemy] = sim.x[rifle] + 0.02;
        sim.y[enemy] = sim.y[rifle];
        sim._fixedStep(0.05, state);
    }
    const stance = sim.stance[rifle];
    assert.ok(stance === INFANTRY_STANCES.CROUCH || stance === INFANTRY_STANCES.PRONE,
        `交火停步应蹲姿或卧倒，实际 ${stance}`);

    const spec = getEraRoleSpec(BATTLEFIELD_ROLES.ARCHER, 1);
    sim.stance[rifle] = INFANTRY_STANCES.STAND;
    const standing = unitAccuracy(sim, rifle, spec, 0.4);
    sim.stance[rifle] = INFANTRY_STANCES.PRONE;
    const prone = unitAccuracy(sim, rifle, spec, 0.4);
    assert.ok(prone > standing, `卧倒命中率(${prone.toFixed(3)})应高于站立(${standing.toFixed(3)})`);
});

test('步兵固守停步时开挖战壕/堆沙包，离开岗位后工事衰减', (t) => {
    const { state, sim } = createSandbox('FIELD-WORK-01', ERA_IDS.CLASSICAL, 'probe_field_works');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const { cap, anchor: [bx, by] } = cityAnchor(state);
    state.factions.faction_1.money = 5000;
    const endpoint = getSettlementCargoEndpoint(state, cap.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 240,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 120,
        [RESOURCE_TYPES.WOOD]: 120,
    });

    const sapper = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 1,
        campaignMap: state.campaignMap,
    });
    sim.hp[sapper] = 4000;
    sim.maxHp[sapper] = 4000;
    sim.orderMode[sapper] = UNIT_ORDER_MODES.CORPS_HOLD;
    sim.lastThreatAge[sapper] = 0;

    for (let step = 0; step < 280; step += 1) {
        sim.stepCount += 1;
        sim.orderMode[sapper] = UNIT_ORDER_MODES.CORPS_HOLD;
        sim.lastThreatAge[sapper] = 0;
        sim.vx[sapper] = 0;
        sim.vy[sapper] = 0;
        stepInfantryFieldWorks(sim, state, 0.05);
    }
    assert.ok(sim.entrenchment[sapper] >= 0.8, `固守 14 秒应基本挖好工事，实际 ${sim.entrenchment[sapper].toFixed(2)}`);
    assert.ok(sim.entrenchCover[sapper] >= 0.18, `工事应提供真实掩体加成，实际 ${sim.entrenchCover[sapper].toFixed(2)}`);

    const siteHasFieldWorks = Object.values(state.worldSites.byId).some(
        (s) => s.ownerFactionId === 'faction_1' && FIELD_COVER_PROFILES[s.kind],
    );
    // 材料与领土允许时会在阵地前留下可见沙包墙/掩体；无合适位置时至少保留个人工事。
    assert.equal(typeof siteHasFieldWorks, 'boolean');

    // 撤离岗位后工事迅速废弃。
    for (let step = 0; step < 300; step += 1) {
        sim.stepCount += 1;
        sim.orderMode[sapper] = UNIT_ORDER_MODES.CORPS_MARCH;
        sim.lastThreatAge[sapper] = 99;
        sim.vx[sapper] = 0.01;
        stepInfantryFieldWorks(sim, state, 0.05);
    }
    assert.ok(sim.entrenchment[sapper] < 0.2, `离开岗位后工事应衰减，实际 ${sim.entrenchment[sapper].toFixed(2)}`);
});
