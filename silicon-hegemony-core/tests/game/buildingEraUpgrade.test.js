import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { upgradeWorldSiteEra, getSiteEraUpgradeCost, getWorldSiteEraTier } from '../../src/game/sovereignty/siteUpgrade.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { getSettlementCargoEndpoint, storeSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { getIndustryResearchStatus, validateIndustryResearchCatalog } from '../../src/game/industryCatalog.js';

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

test('新建建筑固定记录建造时时代，时代晋升不自动改写建筑等级', (t) => {
    const { state } = createSandbox('BLD-ERA-01', ERA_IDS.CLASSICAL, 'probe_bld_era');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    setFactionEra(state, 1);
    state.factions.faction_1.money = 8000;
    const endpoint = getSettlementCargoEndpoint(state, city.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 240,
        [RESOURCE_TYPES.WOOD]: 240,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 240,
    });
    const built = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: bx + 0.002,
        planeY: by,
        nowMs: 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(built.ok, true, built.error);
    assert.equal(getWorldSiteEraTier(built.site), 1, '建筑时代等级应等于建造时文明时代');

    setFactionEra(state, 3);
    assert.equal(getWorldSiteEraTier(state.worldSites.byId[built.site.id]), 1, '势力晋升时代不会自动升级既有建筑');
});

test('建筑需单独付费翻新，逐级升到当前势力时代后停止', (t) => {
    const { state } = createSandbox('BLD-ERA-02', ERA_IDS.CLASSICAL, 'probe_bld_upgrade');
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(
        (s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const [bx, by] = findOpenLandSpot(state.campaignMap, city.planeX, city.planeY);
    setFactionEra(state, 2);
    state.factions.faction_1.money = 12000;
    const endpoint = getSettlementCargoEndpoint(state, city.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 400,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 400,
    });
    const blocked = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.MILITARY_FACTORY,
        planeX: bx + 0.002,
        planeY: by,
        nowMs: 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(blocked.ok, false, '未完成军工前置科研时不得直接修建工业时代军工厂');
    assert.equal(blocked.code, 'waiting_building_prerequisites');
    assert.match(String(blocked.error), /膛线火炮与无烟火药计划/);

    state.factions.faction_1.industryResearchIds = ['ind_rifled_ordnance'];
    const built = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.MILITARY_FACTORY,
        planeX: bx + 0.002,
        planeY: by,
        nowMs: 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { onlyNew: true, allowOccupyFarmland: false },
    });
    assert.equal(built.ok, true, built.error);
    const siteId = built.site.id;
    const moneyBefore = state.factions.faction_1.money;
    const cost1 = getSiteEraUpgradeCost(state.worldSites.byId[siteId], 3);

    setFactionEra(state, 4);
    const first = upgradeWorldSiteEra(state, { siteId, factionId: 'faction_1', nowMs: 1000 });
    assert.equal(first.ok, true, first.error);
    assert.equal(state.worldSites.byId[siteId].eraTier, 3);
    assert.equal(state.worldSites.byId[siteId].level, 2, '翻新同时提升建筑等级');
    assert.equal(state.factions.faction_1.money, moneyBefore - cost1.money, '翻新应扣除军费');

    const second = upgradeWorldSiteEra(state, { siteId, factionId: 'faction_1', nowMs: 2000 });
    assert.equal(second.ok, true, second.error);
    assert.equal(state.worldSites.byId[siteId].eraTier, 4);

    const third = upgradeWorldSiteEra(state, { siteId, factionId: 'faction_1', nowMs: 3000 });
    assert.equal(third.ok, false, '不能超过当前势力时代');
    assert.match(String(third.error), /时代/);
});

test('只有翻新到蒸汽时代以上的军工建筑才能生产弹药', () => {
    const { state } = createSandbox('BLD-ERA-03', ERA_IDS.MODERN);
    state.pixelSandboxEnabled = true;
    const faction = state.factions.faction_1;
    faction.era = { ...(faction.era || {}), index: 3, id: 'modern' };
    faction.industryResearchIds = ['mod_combined_mechanized'];
    const settlement = {
        id: 'settlement:probe',
        factionId: 'faction_1',
        territoryId: 'probe_region',
        population: 900000,
        industry: {},
        storage: {
            [RESOURCE_TYPES.POWER]: 400,
            [RESOURCE_TYPES.FUEL]: 200,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 400,
            [RESOURCE_TYPES.METAL]: 400,
            [RESOURCE_TYPES.BULLET_AMMUNITION]: 0,
        },
    };
    const territory = {
        id: 'probe_region',
        owner: 'faction_1',
        factories: 1,
        civilian_factories: 1,
        supply_depots: 0,
        is_capital: false,
        satisfaction: 82,
        terrain: 'PLAINS',
    };
    const lowTierLevels = {
        military_factory: 1,
        city: 1,
        eraTierByKind: { military_factory: 1 },
    };
    const lowSummary = calculateSettlementProductionLineSummary(
        state, settlement, territory, settlement.storage, lowTierLevels, null, 0,
    );
    const lowAmmo = Number(lowSummary.production?.[RESOURCE_TYPES.BULLET_AMMUNITION]) || 0;
    assert.equal(lowAmmo, 0, '未翻新的军工建筑不能生产新时代弹药');

    const highTierLevels = {
        military_factory: 1,
        city: 1,
        eraTierByKind: { military_factory: 2 },
    };
    const highSummary = calculateSettlementProductionLineSummary(
        state, settlement, territory, settlement.storage, highTierLevels, null, 0,
    );
    const highAmmo = Number(highSummary.production?.[RESOURCE_TYPES.BULLET_AMMUNITION]) || 0;
    assert.ok(highAmmo > 0, '翻新到蒸汽时代后的军工建筑应能生产弹药');
});

test('F4 非民用产业与军工建筑目录在全部可达时代均有合法前置策略', () => {
    assert.deepEqual(validateIndustryResearchCatalog(), []);
    const modernFaction = { era: { index: 3 }, industryResearchIds: [] };
    assert.equal(getIndustryResearchStatus(modernFaction, 'tank_factory', 3).unlocked, false);
    assert.equal(getIndustryResearchStatus(modernFaction, 'aircraft_factory', 3).unlocked, false);
    assert.equal(getIndustryResearchStatus(modernFaction, 'missile_factory', 3).unlocked, false);
    modernFaction.industryResearchIds = ['mod_combined_mechanized', 'mod_uav_airlift', 'mod_layered_sam'];
    assert.equal(getIndustryResearchStatus(modernFaction, 'tank_factory', 3).unlocked, true);
    assert.equal(getIndustryResearchStatus(modernFaction, 'aircraft_factory', 3).unlocked, true);
    assert.equal(getIndustryResearchStatus(modernFaction, 'missile_factory', 3).unlocked, true);
});
