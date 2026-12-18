import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import {
    ERA_IDS,
    SITE_UNLOCK_ERA_MAP,
    getSiteUnlockEra,
    isSiteKindUnlockedForEra,
} from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { stepInfantryFieldWorks } from '../../src/game/battlefield/simulation/infantryFieldWorks.js';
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

function setFactionEra(state, index) {
    const faction = state.factions.faction_1;
    faction.era = { ...(faction.era || {}), index, id: ['primitive', 'classical', 'industrial', 'modern', 'silicon'][index] };
}

test('建筑时代门槛：战壕蒸汽时代解锁，沙包墙古典时代起可建', () => {
    assert.equal(getSiteUnlockEra(WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT), 2);
    assert.equal(getSiteUnlockEra(WORLD_SITE_KINDS.SANDBAG_WALL), 1);
    assert.equal(getSiteUnlockEra(WORLD_SITE_KINDS.CONCRETE_BUNKER), 3);
    assert.equal(getSiteUnlockEra(WORLD_SITE_KINDS.AIRBASE), 3);
    assert.equal(getSiteUnlockEra(WORLD_SITE_KINDS.MISSILE_SILO), 4);

    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT, 1), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT, 2), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SANDBAG_WALL, 0), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SANDBAG_WALL, 1), true);
    assert.equal(SITE_UNLOCK_ERA_MAP[WORLD_SITE_KINDS.MISSILE_SILO], 4);
});

test('原始时代无法建造战壕/沙包墙，蒸汽时代可建战壕', (t) => {
    const { state } = createSandbox('ERA-LOCK-01', ERA_IDS.CLASSICAL, 'probe_era_lock');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    if (!state.factions.faction_1.era) state.factions.faction_1.era = {};
    state.factions.faction_1.money = 9000;
    const endpoint = getSettlementCargoEndpoint(state, city.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 300,
        [RESOURCE_TYPES.WOOD]: 300,
        [RESOURCE_TYPES.METAL]: 300,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 300,
    });

    setFactionEra(state, 0);
    const primitiveWall = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: bx + 0.002,
        planeY: by,
        nowMs: state.simulationTimeMs ?? 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(primitiveWall.ok, false, '原始时代不应能建沙包墙');
    assert.match(String(primitiveWall.error), /时代/);

    setFactionEra(state, 1);
    const classicalWall = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: bx + 0.002,
        planeY: by,
        nowMs: state.simulationTimeMs ?? 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(classicalWall.ok, true, classicalWall.error);

    setFactionEra(state, 1);
    const earlyTrench = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT,
        planeX: bx - 0.002,
        planeY: by,
        nowMs: state.simulationTimeMs ?? 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(earlyTrench.ok, false, '古典时代不应能挖战壕');

    setFactionEra(state, 2);
    const steamTrench = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT,
        planeX: bx - 0.002,
        planeY: by,
        nowMs: state.simulationTimeMs ?? 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(steamTrench.ok, true, steamTrench.error);
});

test('步兵就地工事随时代升级：原始散兵坑、古典沙包墙、蒸汽战壕', (t) => {
    const { state, sim } = createSandbox('ERA-WORKS-02', ERA_IDS.CLASSICAL, 'probe_era_works');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    state.factions.faction_1.money = 9000;
    const endpoint = getSettlementCargoEndpoint(state, city.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 300,
        [RESOURCE_TYPES.WOOD]: 300,
        [RESOURCE_TYPES.METAL]: 300,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 300,
    });

    const digFor = (unitIndex, eraIndex) => {
        setFactionEra(state, eraIndex);
        sim.pendingSocietyMutations.length = 0;
        sim.entrenchment[unitIndex] = 0;
        sim.entrenchBuilt[unitIndex] = 0;
        for (let step = 0; step < 320; step += 1) {
            sim.stepCount += 1;
            sim.orderMode[unitIndex] = UNIT_ORDER_MODES.CORPS_HOLD;
            sim.lastThreatAge[unitIndex] = 0;
            sim.vx[unitIndex] = 0;
            sim.vy[unitIndex] = 0;
            stepInfantryFieldWorks(sim, state, 0.05, true);
        }
        return sim.pendingSocietyMutations.filter((m) => m.type === 'infantry_field_works');
    };

    const sapper = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.ARCHER,
        x: bx,
        y: by,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    const primitiveWorks = digFor(sapper, 0);
    assert.equal(primitiveWorks.length, 0, '原始时代只挖散兵坑，不留实体工事');
    assert.ok(sim.entrenchCover[sapper] > 0.1, '原始时代仍应获得散兵坑掩体加成');

    const classicalWorks = digFor(sapper, 1);
    assert.equal(classicalWorks.length, 1);
    assert.equal(classicalWorks[0].kind, WORLD_SITE_KINDS.SANDBAG_WALL);

    const steamWorks = digFor(sapper, 2);
    assert.equal(steamWorks.length, 1);
    assert.equal(steamWorks[0].kind, WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT, '蒸汽时代起就地工事为战壕');
});
