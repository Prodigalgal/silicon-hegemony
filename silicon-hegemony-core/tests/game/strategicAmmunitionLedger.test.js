import test from 'node:test';
import assert from 'node:assert/strict';
import { AMMUNITION_RESOURCE_TYPES as bins, RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { buildMissionCargoManifest, applySupplyConvoyCargoTransfer } from '../../src/game/missions/missionLogistics.js';
import { buildDynamicCargo } from '../../src/game/tactical/logistics/tacticalTransportRoutes.js';
import { dispatchRailSupplyTrain, advanceTacticalRailLogistics } from '../../src/game/tactical/tacticalRailLogistics.js';
import { resolveFactionResourceShortages, describeTerritoryShortageEffects } from '../../src/game/resourceShortageEffects.js';
import { advanceSupplyLogisticsSimulation, summarizeSupplyLogisticsState } from '../../src/game/supplyLogisticsSystem.js';
import { getSupplyResourceName, selectSupplyShipment } from '../../src/ai/strategy/local/localPlannerSupply.js';

const slots = (value = 0) => Object.fromEntries(bins.map((id) => [id, value]));
const warehouse = (id) => ({ id, territoryId: id, factionId: 'f', storage: slots(), resourceShortages: {} });
function fresh() {
    return {
        pixelSandboxEnabled: true,
        simulationTimeMs: 0,
        factions: { f: { id: 'f', era: { index: 3 } } },
        territories: {
            A: { id: 'A', owner: 'f', type: 'PLAINS' },
            B: { id: 'B', owner: 'f', type: 'PLAINS' },
        },
        campaignMap: {
            adjacencyById: { A: ['B'], B: ['A'] },
            tilesById: { a: { id: 'a', stateId: 'A', terrain: 'PLAINS' }, b: { id: 'b', stateId: 'B', terrain: 'PLAINS' } },
            tileAdjacencyById: { a: ['b'], b: ['a'] },
        },
        tacticalTiles: { ownerByTileId: { a: 'f', b: 'f' }, railTrains: [], trainSeq: 1 },
        totalWarSandbox: {
            settlements: { byTerritoryId: { A: 'A', B: 'B' }, byId: { A: warehouse('A'), B: warehouse('B') }, byFactionId: { f: ['A', 'B'] } },
            entities: { byId: {}, byTerritoryId: {} }, missionEvents: { recent: [] }, missions: { byId: {} },
        },
    };
}
function dispatch(state, cargo) {
    return dispatchRailSupplyTrain(state, { factionId: 'f', transportMode: 'road', originTileId: 'a', targetTileId: 'b', cargo });
}
function stock(state, territory) { return state.totalWarSandbox.settlements.byId[territory].storage; }
function tick(state) {
    for (let i = 1; i <= 4; ++i) advanceTacticalRailLogistics(state, 3000, 3000 * i);
}
function mission(id) {
    return {
        id: 'convoy', factionId: 'f', assignedEntityIds: [], sourceTerritoryIds: ['A'], targetTerritoryId: 'B',
        metadata: { cargoManifest: { resourceType: id, requestedAmount: 5 } },
    };
}

for (const resource of bins) {
    test('strategic freight debits and credits only ' + resource, () => {
        const state = fresh();
        Object.assign(stock(state, 'A'), slots(9), { [resource]: 2.5 });
        const result = dispatch(state, { [resource]: 5 });
        assert.equal(result.ok, true, result.error);
        assert.equal(result.train.cargo[resource], 2);
        assert.equal(result.train.cargo.food, 0);
        assert.equal(Object.hasOwn(result.train.cargo, 'ammunition'), false);
        assert.equal(stock(state, 'A')[resource], 0.5);
        assert.equal(dispatch(state, { [resource]: 1 }).ok, false);
        // Duplicate delivery rows or repeated ticks must not duplicate a paid manifest.
        state.tacticalTiles.railTrains.push({ ...result.train });
        tick(state);
        tick(state);
        assert.equal(state.tacticalTiles.railTrains.length, 0);
        for (const id of bins) {
            assert.equal(stock(state, 'B')[id], id === resource ? 2 : 0);
            assert.equal(stock(state, 'A')[id], id === resource ? .5 : 9);
        }
    });

    test('mission receipt and fresh AI quote keep ' + resource + ' separate', () => {
        const state = fresh();
        Object.assign(stock(state, 'A'), slots(9));
        const target = state.totalWarSandbox.settlements.byId.B;
        target.resourceShortages[resource] = { severity: 0.7 };
        const result = selectSupplyShipment(state, 'f');
        assert.equal(result?.target.resourceType, resource);
        assert.ok(getSupplyResourceName(resource, 'zh'));
        const order = mission(resource);
        applySupplyConvoyCargoTransfer(state, order, 0);
        applySupplyConvoyCargoTransfer(state, order, 10);
        assert.equal(order.metadata.cargoReport.ok, true);
        assert.equal(order.metadata.cargoReport.transferredAmount, 5);
        assert.equal(state.totalWarSandbox.missionEvents.recent.length, 1);
        for (const id of bins) {
            assert.equal(stock(state, 'A')[id], id === resource ? 4 : 9);
            assert.equal(stock(state, 'B')[id], id === resource ? 5 : 0);
        }
    });
}

test('old, unknown and missing SKUs cannot spend anything', () => {
    for (const id of ['ammunition', 'early_ammunition', 'bogus', undefined]) {
        const state = fresh();
        Object.assign(stock(state, 'A'), slots(20));
        const manifest = buildMissionCargoManifest({ resourceType: id }, 'SUPPLY_CONVOY');
        assert.equal(manifest.resourceType, null);
        assert.equal(dispatch(state, id ? { [id]: 4 } : {}).ok, false);
        const order = mission(id);
        applySupplyConvoyCargoTransfer(state, order, 0);
        assert.equal(order.metadata.cargoReport.ok, false);
        assert.deepEqual(stock(state, 'A'), slots(20));
        assert.deepEqual(stock(state, 'B'), slots());
        assert.equal(state.tacticalTiles.railTrains.length, 0);
    }
});

test('wrong category cannot leave origin; lost ownership cannot take or multiply cargo', () => {
    const state = fresh();
    stock(state, 'A')[R.STONE_AMMUNITION] = 7;
    assert.equal(dispatch(state, { [R.PELLET_AMMUNITION]: 4 }).ok, false);
    const result = dispatch(state, { [R.STONE_AMMUNITION]: 4, [R.PELLET_AMMUNITION]: 4 });
    assert.equal(result.ok, true);
    assert.equal(result.train.cargo[R.STONE_AMMUNITION], 4);
    assert.equal(result.train.cargo[R.PELLET_AMMUNITION], 0);
    state.territories.B.owner = 'other';
    tick(state);
    assert.equal(stock(state, 'B')[R.STONE_AMMUNITION], 0);
    assert.equal(stock(state, 'A')[R.STONE_AMMUNITION], 7);
    tick(state);
    assert.equal(stock(state, 'A')[R.STONE_AMMUNITION], 7);
    state.territories.A.owner = 'other';
    assert.equal(dispatch(state, { [R.STONE_AMMUNITION]: 2 }).ok, false);
    const order = mission(R.STONE_AMMUNITION);
    applySupplyConvoyCargoTransfer(state, order, 0);
    assert.equal(order.metadata.cargoReport.ok, false);
    assert.equal(stock(state, 'A')[R.STONE_AMMUNITION], 7);
});

test('default cargo is era-budgeted; badges report individual SKU rather than a pooled balance', () => {
    const s = fresh();
    const modern = buildDynamicCargo(s, 'f', 'b', 'road');
    assert.ok(modern[R.BULLET_AMMUNITION] > modern[R.ARROW_AMMUNITION]);
    assert.ok(modern[R.MISSILE_AMMUNITION] > 0);
    s.factions.f.era.index = 0;
    const early = buildDynamicCargo(s, 'f', 'b', 'road');
    assert.equal(early[R.BULLET_AMMUNITION], 0);
    assert.equal(early[R.SHELL_AMMUNITION], 0);
    assert.equal(early[R.MISSILE_AMMUNITION], 0);
    assert.ok(early[R.ARROW_AMMUNITION] > 0 && early[R.JAVELIN_AMMUNITION] > 0);
    s.totalWarSandbox.settlements.byId.B.resourceShortages = {
        [R.JAVELIN_AMMUNITION]: { severity: .8 }, [R.ARROW_AMMUNITION]: { severity: .3 },
        ammunition: { severity: 1 }, early_ammunition: { severity: 1 },
    };
    assert.deepEqual(describeTerritoryShortageEffects(s, s.territories.B).map(x => x.resourceType), [R.JAVELIN_AMMUNITION, R.ARROW_AMMUNITION]);
    const summary = resolveFactionResourceShortages(s, 'f');
    assert.equal(summary.ammunition, .8);
    assert.equal(summary[R.ARROW_AMMUNITION], .3);
    assert.equal(summary[R.BULLET_AMMUNITION], 0);
});

test('game truck loading uses its own catalog SKU, not other stock or untyped cargo', () => {
    const s = fresh();
    const truck = { id: 'truck', type: 'supply_truck', territoryId: 'A', factionId: 'f', metadata: {} };
    const entities = s.totalWarSandbox.entities;
    entities.byId.truck = truck;
    entities.byTerritoryId.A = ['truck'];
    Object.assign(stock(s, 'A'), slots(40), { [R.MISSILE_AMMUNITION]: 0 });
    advanceSupplyLogisticsSimulation(s, { nowMs: 1 });
    assert.equal(truck.metadata.supplyCargo, undefined);
    stock(s, 'A')[R.MISSILE_AMMUNITION] = 2;
    const { events } = advanceSupplyLogisticsSimulation(s, { nowMs: 2 });
    assert.equal(events[0]?.resourceType, R.MISSILE_AMMUNITION);
    assert.equal(truck.metadata.supplyCargo?.amount, 2);
    assert.equal(stock(s, 'A')[R.MISSILE_AMMUNITION], 0);
    assert.equal(stock(s, 'A')[R.SHELL_AMMUNITION], 40);
    assert.equal(summarizeSupplyLogisticsState(s.totalWarSandbox).cargoByResource[R.MISSILE_AMMUNITION], 2);
    truck.metadata.supplyCargo = { amount: 3, capacity: 8 };
    stock(s, 'A')[R.MISSILE_AMMUNITION] = 5;
    advanceSupplyLogisticsSimulation(s, { nowMs: 3 });
    assert.equal(stock(s, 'A')[R.MISSILE_AMMUNITION], 5);
    assert.equal(summarizeSupplyLogisticsState(s.totalWarSandbox).loadedTruckCount, 0);
});

test('friendly tile still receives ordinary field supply even when macro warehouse owner changed', () => {
    const state = fresh();
    stock(state, 'A')[R.ARROW_AMMUNITION] = 7;
    assert.equal(dispatch(state, { supply: 17, [R.ARROW_AMMUNITION]: 4 }).ok, true);
    state.territories.B = { ...state.territories.B, owner: 'other', supply: 0 };
    tick(state);
    assert.equal(state.territories.B.supply, 17);
    assert.equal(stock(state, 'B')[R.ARROW_AMMUNITION], 0);
    assert.equal(stock(state, 'A')[R.ARROW_AMMUNITION], 7);
});

test('a stale economy row, wrong category or out-of-scope destination does not justify a shipment', () => {
    const state = fresh();
    stock(state, 'A')[R.ARROW_AMMUNITION] = 7;
    const target = state.totalWarSandbox.settlements.byId.B;
    target.resourceShortages = { [R.JAVELIN_AMMUNITION]: { severity: .9 } };
    state.totalWarSandbox.economy = { bySettlementId: { B: {
        factionId: 'former', territoryId: 'B', settlementId: 'B',
        shortages: { [R.ARROW_AMMUNITION]: { severity: 1 } },
    } } };
    assert.equal(selectSupplyShipment(state, 'f'), null);
    stock(state, 'A')[R.JAVELIN_AMMUNITION] = 2;
    assert.equal(selectSupplyShipment(state, 'f', { targetTerritoryIds: new Set(['A']) }), null);
    const quote = selectSupplyShipment(state, 'f');
    assert.equal(quote.target.resourceType, R.JAVELIN_AMMUNITION);
    assert.equal(quote.source.resourceAvailable, 2);
});

test('one truck stock movement is applied at most once per timestamp, using the current location', () => {
    const state = fresh();
    const entities = state.totalWarSandbox.entities;
    entities.byTerritoryId.A = ['truck'];
    entities.byId.truck = { id: 'truck', type: 'supply_truck', factionId: 'f', territoryId: 'B', metadata: {} };
    stock(state, 'A')[R.MISSILE_AMMUNITION] = 2;
    advanceSupplyLogisticsSimulation(state, { nowMs: 1 });
    assert.equal(stock(state, 'A')[R.MISSILE_AMMUNITION], 2);
    entities.byId.truck.territoryId = 'A';
    assert.equal(advanceSupplyLogisticsSimulation(state, { nowMs: 2 }).events.length, 1);
    stock(state, 'A')[R.MISSILE_AMMUNITION] = 3;
    assert.equal(advanceSupplyLogisticsSimulation(state, { nowMs: 2 }).events.length, 0);
    assert.equal(stock(state, 'A')[R.MISSILE_AMMUNITION], 3);
});
