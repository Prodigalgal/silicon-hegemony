import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getFactionEraIndex } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { dispatchAirbaseDroneSortie, getSortieRearmCost } from '../../src/game/battlefield/aviation/airSortieDispatch.js';
import { stepConvoyFuel } from '../../src/game/battlefield/logistics/unitFieldSupplies.js';
import { getSettlementCargoEndpoint, storeSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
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
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '物资循环测试' });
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

function setSettlementStock(state, regionId, patch) {
    const endpoint = getSettlementCargoEndpoint(state, regionId);
    assert.ok(endpoint, '需要城区仓库');
    const storage = { ...endpoint.settlement.storage, ...patch };
    storeSettlementCargo(state, endpoint.settlement, storage);
    return endpoint;
}

function readStock(state, regionId) {
    return getSettlementCargoEndpoint(state, regionId).settlement.storage;
}

test('空军基地油弹不足时拒绝起飞，储备充足后按架次整备并返场补油补弹', (t) => {
    const { state, sim } = createSandbox('AIR-REARM-01', ERA_IDS.MODERN, 'probe_air_rearm');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(city);
    const [bx, by] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    const airbaseId = 'site:logistics_airbase_test';
    state.worldSites.byId[airbaseId] = {
        id: airbaseId,
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '物资循环试飞场',
        planeX: bx,
        planeY: by,
        ownerFactionId: 'faction_1',
        status: 'operational',
        wasOperational: true,
        hp: 260,
        maxHp: 260,
        level: 1,
        regionId: city.regionId,
    };
    state.worldSites.revision = (Number(state.worldSites.revision) || 0) + 1;
    const base = state.worldSites.byId[airbaseId];

    // 先掏空仓库：基地无法整备出击。
    setSettlementStock(state, city.regionId, {
        [RESOURCE_TYPES.SHELL_AMMUNITION]: 0,
        [RESOURCE_TYPES.FUEL]: 0,
    });
    const denied = dispatchAirbaseDroneSortie(sim, state, 'faction_1', {
        airbaseSite: base, targetX: bx + 0.05, targetY: by, count: 1,
    });
    assert.equal(denied.ok, false, '仓库无油无弹时不得起飞');
    assert.match(String(denied.error), /储备不足|仓库/);

    // 补给车把油弹运抵城区仓库后，出击成功。
    setSettlementStock(state, city.regionId, {
        [RESOURCE_TYPES.SHELL_AMMUNITION]: 60,
        [RESOURCE_TYPES.FUEL]: 80,
    });
    const stockBefore = { ...readStock(state, city.regionId) };
    const res = dispatchAirbaseDroneSortie(sim, state, 'faction_1', {
        airbaseSite: base, targetX: bx + 0.05, targetY: by, count: 1,
    });
    assert.equal(res.ok, true, res.error);
    const sortie = res.sortie;
    assert.equal(sortie.fuelLeft, 1, '满油出击');

    // 飞行持续烧油。
    sim._lastAirSortieSpawnSec = 1e9;
    for (let step = 0; step < 10; step += 1) sim._fixedStep(0.05, state);
    assert.ok(sortie.fuelLeft < 1, `飞行应消耗燃料（剩余 ${sortie.fuelLeft}）`);

    // 模拟滑跑回停机坪，整备消耗仓库油料与弹药并结束该架次。
    const cost = getSortieRearmCost(getFactionEraIndex(state.factions['faction_1'], 3));
    sortie.state = 'rollout';
    sortie.stateAgeSec = 0;
    sortie.rolloutHoldSec = 0.44;
    sortie.landingPlan = null;
    sortie.x = base.planeX;
    sortie.y = base.planeY;
    sortie.z = 0.0005;
    sortie.vx = 0;
    sortie.vy = 0;
    for (let step = 0; step < 70 && sim.airSorties.includes(sortie); step += 1) sim._fixedStep(0.05, state);

    assert.equal(sim.airSorties.includes(sortie), false, '整备完成后本架次应结束');
    const stockAfter = readStock(state, city.regionId);
    assert.equal(Number(stockBefore[RESOURCE_TYPES.SHELL_AMMUNITION]) - Number(stockAfter[RESOURCE_TYPES.SHELL_AMMUNITION]),
        cost.ammunition, '返场整备应从仓库领取弹药');
    assert.equal(Number(stockBefore[RESOURCE_TYPES.FUEL]) - Number(stockAfter[RESOURCE_TYPES.FUEL]),
        cost.fuel, '返场整备应从仓库领取燃油');
});

test('货运车队按里程耗油、缺油蠕行并在城区仓库加油', (t) => {
    const { state, sim } = createSandbox('CONVOY-FUEL-02', ERA_IDS.MODERN, 'probe_convoy_fuel');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [cx, cy] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    setSettlementStock(state, city.regionId, { [RESOURCE_TYPES.FUEL]: 40 });

    const convoy = {
        id: sim.nextConvoyId,
        factionId: 'faction_1',
        mode: 'road',
        status: 'enroute',
        x: cx,
        y: cy,
        prevX: cx - 0.02,
        prevY: cy,
        fuel: 1,
        refuelRetrySec: 0,
    };
    stepConvoyFuel(sim, state, convoy, 0.05);
    assert.ok(convoy.fuel < 1, `行驶里程应消耗燃油（剩余 ${convoy.fuel}）`);
    assert.equal(convoy.fuelStarved, false);

    convoy.fuel = 0;
    stepConvoyFuel(sim, state, convoy, 0.05);
    assert.equal(convoy.fuelStarved, true, '油尽车队应进入缺油蠕行');

    // 停靠城区装卸时从仓库补油，仓库相应减少。
    const fuelBefore = Number(readStock(state, city.regionId)[RESOURCE_TYPES.FUEL]);
    convoy.status = 'unloading';
    convoy.fuel = 0.35;
    convoy.refuelRetrySec = 0;
    convoy.x = cx;
    convoy.y = cy;
    convoy.prevX = cx;
    convoy.prevY = cy;
    stepConvoyFuel(sim, state, convoy, 0.05);
    assert.equal(convoy.fuel, 1, '城区仓库应把车队油箱补满');
    assert.equal(convoy.fuelStarved, false);
    assert.equal(Number(readStock(state, city.regionId)[RESOURCE_TYPES.FUEL]), fuelBefore - 1);

    // 仓库无油时只能继续缺油挣扎。
    setSettlementStock(state, city.regionId, { [RESOURCE_TYPES.FUEL]: 0 });
    convoy.fuel = 0.2;
    convoy.refuelRetrySec = 0;
    stepConvoyFuel(sim, state, convoy, 0.05);
    assert.equal(convoy.fuel, 0.2, '仓库无油时不得凭空补油');
});
