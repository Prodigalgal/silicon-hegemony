import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { countLivingPeople, indexLivingRations } from '../../src/game/sandboxRations.js';
import { resolveUnreservedStorageCap } from '../../src/game/economyResourceCatalog.js';
import { claimCropRow } from '../../src/game/battlefield/society/cropWork.js';
import { grainIntake, hasRoomForFieldRow, incomingGrain } from '../../src/game/battlefield/society/harvestCapacity.js';
import { packHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { constructionStocks, constructionSources } from '../../src/game/battlefield/strategy/constructionPlanning.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';

const fid = 'faction_1';
function opening(t) {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'GRASS-101', pixelSandbox: true, frontierFounding: true, startingEra: 'primitive',
    });
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sitesById = state.worldSites.byId;
    const sites = Object.values(sitesById).filter(site => site.ownerFactionId === fid);
    const city = sites.find(site => site.kind === 'city');
    const farm = sites.find(site => site.kind === 'farmstead');
    const region = city.regionId;
    const { byId, byTerritoryId } = state.totalWarSandbox.settlements;
    const town = byId[byTerritoryId[region]];
    const cap = r => resolveUnreservedStorageCap(r, town, state.territories[region]);
    const frame = { state, sim, sitesById, isCellPassable: () => true };
    const fMeta = { farms: [farm] };
    const units = [];
    for (let i = 0; i < sim.capacity; i++) {
        if (sim.alive[i] && sim.factionIds[sim.factionIdx[i]] === fid && sim.role[i] === ROLE.CIVILIAN) {
            units.push({ i, fid, fMeta, operationalSites: sites, spec: { harvestMult: 1 }, faction: state.factions[fid] });
        }
    }
    return { state, frame, sites, sim, city, farm, region, town, cap, units };
}

test('聚落口粮随在世人员变化，车辆、僵尸和统计合计不另收口粮', t => {
    const { state, town, region } = opening(t);
    const startPopulation = countLivingPeople(state.battlefieldSummary.factionTotals[fid]);
    assert.ok(startPopulation > 0);
    assert.equal(state.factions[fid].totalPopulation, startPopulation);
    assert.equal(town.population, startPopulation);
    assert.equal(state.territories[region].population, startPopulation);
    town.population = state.territories[region].population = 3_482_958;
    const roster = { worker: 10, civilian: 30, tank: 5, zombie: 12, total: 57, regulars: 8 };
    state.battlefieldSummary.factionTotals[fid] = roster;
    const demand = () => {
        advanceEconomySimulation(state);
        return state.totalWarSandbox.economy.bySettlementId[town.id].demand.food;
    };
    assert.equal(indexLivingRations(state).get(town.id), 3);
    const initial = demand();
    assert.equal(initial, 3);
    assert.equal(town.population, 40);
    roster.tank += 20;
    assert.equal(demand(), initial);
    roster.worker += 20;
    assert.ok(Math.abs(demand() - initial - 1.5) < 1e-6);
    state.pixelSandboxEnabled = false;
    assert.equal(indexLivingRations(state).size, 0);
});

test('缺少驻地数据时按当前归属分配口粮，旧地块人口不影响份额', () => {
    const byId = { a: { id: 'a', territoryId: 'x', population: 10 }, b: { id: 'b', territoryId: 'y', population: 30 } };
    const state = { pixelSandboxEnabled: true, territories: { x: { id: 'x', owner: fid }, y: { id: 'y', owner: fid } },
        totalWarSandbox: { settlements: { byId } }, battlefieldSummary: { factionTotals: { [fid]: { worker: 40 } } } };
    assert.deepEqual([...indexLivingRations(state).values()], [1.5, 1.5]);
    byId.a.population = byId.b.population = 0;
    assert.deepEqual([...indexLivingRations(state).values()], [1.5, 1.5]);
    state.territories.y.owner = null;
    assert.deepEqual([...indexLivingRations(state)], [['a', 3]]);
});

test('同城多个门共用最后一袋库容，田垄转为在途货物只占一次，失效载荷释放额度', t => {
    const { frame, town, farm, cap, region, sim, units: [a, b] } = opening(t);
    const stock = town.storage;
    const before = stock.grain = cap('grain') - 17;
    const intake = grainIntake(frame, a);
    assert.equal(intake.size, 1);
    assert.ok(intake.get(region).stores.length >= 2);
    assert.ok(claimCropRow(frame, a));
    assert.equal(claimCropRow(frame, b), false);
    const row = sim.cropRows.get(farm.id).rows.find(r => r.worker === a.i);
    assert.equal(row.intakeRegion, region);
    sim.stepCount++;
    assert.equal(grainIntake(frame, b).get(region).space, 0);
    const load = packHarvest(sim, a, farm, row);
    sim.taskState[a.i] = TASK.CIV_HAUL_HARVEST;
    sim.taskTargetSiteId[a.i] = null;
    sim.stepCount++;
    assert.equal(grainIntake(frame, b).get(region).space, 0);
    assert.equal(claimCropRow(frame, b), false);
    assert.equal(stock.grain, before);
    load.uid++;
    sim.stepCount++;
    assert.equal(claimCropRow(frame, b), true);
});

test('粮食充裕时留出缓冲，粮食消耗后重新开工，车队交货与返程不会重复占用', t => {
    const { frame, town, cap, region, sim, units: [a] } = opening(t);
    town.storage.food = cap('food');
    town.storage.grain = cap('grain') * 0.85;
    assert.equal(hasRoomForFieldRow(frame, a), false);
    assert.equal(claimCropRow(frame, a), false);
    town.storage.food = cap('food') * 0.4;
    const trip = { shipment: { targetFactionId: fid, targetTerritory: region, cargo: { grain: 65 } } };
    sim.convoys.push(trip);
    sim.stepCount++;
    assert.equal(claimCropRow(frame, a), false);
    trip.shipmentRecovery = {};
    assert.equal(incomingGrain(sim, frame.sitesById, fid).size, 0);
    trip.shipmentRecovery = null;
    trip.payloadDelivered = true;
    sim.stepCount++;
    assert.ok(claimCropRow(frame, a));
});

test('产值不足时也按城核对在途收成，粮仓充足时不在该城扩农棚或重复建港', t => {
    const { state, sim, town, cap, sites, region, city } = opening(t);
    state.factions[fid].era.milestones = { economy: { met: false, ratio: 0.1 } };
    const needsFarm = () => assessFactionStrategicSituation(state, fid, null, sim).bottlenecks.some(b => b.kind === 'farmstead');
    assert.ok(needsFarm());
    town.storage.food = cap('food');
    assert.equal(needsFarm(), false);
    town.storage.food = 10;
    town.storage.grain = cap('grain') * 0.6;
    assert.ok(needsFarm());
    sim.convoys.push({ shipment: { targetTerritory: region, targetFactionId: fid, cargo: { grain: 42 } } });
    assert.equal(needsFarm(), false);
    const port = { ...city, id: 'newPort', kind: 'naval_base', status: 'constructing' };
    const stocks = constructionStocks(state, fid, [...sites, port], [], null, sim);
    const stock = stocks.get(region);
    assert.equal(stock.available.grain, town.storage.grain);
    assert.equal(stock.grainDue, 42);
    assert.equal(stock.portCount, 1);
    const other = { ...stock, regionId: 'other', grainDue: 0, portCount: 0, warehouses: [{ id: 'otherCity' }] };
    stocks.set(other.regionId, other);
    assert.deepEqual(constructionSources(stocks, 'farmstead', 0), [other]);
    assert.deepEqual(constructionSources(stocks, 'farmstead', 0, city), []);
    assert.deepEqual(constructionSources(stocks, 'naval_base', 0), [other]);
    other.farmCount++;
    assert.deepEqual(constructionSources(stocks, 'farmstead', 0), []);
});
