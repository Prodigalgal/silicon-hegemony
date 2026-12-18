import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_HEIGHT_METRES as H, PLANE_WIDTH_METRES as W } from '../../src/game/battlefield/navigation/planarCourse.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { createInitialSovereigntyField } from '../../src/game/sovereignty/sovereigntyField.js';
import { boxesOnBed, packCart } from '../../src/game/battlefield/logistics/cartFreight.js';
import { RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { stepOutboundConvoy } from '../../src/game/battlefield/logistics/convoyTransit.js';
import { stepWaitingAndReturningConvoys } from '../../src/game/battlefield/logistics/convoyReturns.js';
import { roadLoadFraction } from '../../src/game/battlefield/logistics/roadPayload.js';
import { updateCargoDoorMotion } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { spendSettlementCargo, getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';

test('城际马车货单逐箱拆装，混装和不足整箱也保持各资源守恒', () => {
    const manifests = [
        { food: 16 },
        { food: 16, fuel: 18, [R.ARROW_AMMUNITION]: 7, [R.JAVELIN_AMMUNITION]: 13 },
        { grain: 52 },
        { food: 35, fuel: 39, [R.ARROW_AMMUNITION]: 28, [R.JAVELIN_AMMUNITION]: 16 },
    ];
    for (const cargo of manifests) {
        const c = { mode: 'road', eraIndex: 0, shipment: { cargo } };
        const boxes = packCart(c), totals = {};
        for (const box of boxes) {
            assert.ok(box.units <= 20 && box.units === Object.values(box.cargo).reduce((s, v) => s + v));
            for (const [kind, n] of Object.entries(box.cargo)) totals[kind] = (totals[kind] || 0) + n;
        }
        assert.deepEqual(totals, cargo);
        assert.equal(boxes.length, Math.ceil(Object.values(cargo).reduce((s, n) => s + n) / 20));
        assert.equal(packCart({ ...c, eraIndex: 2 }), null);
        assert.equal(packCart({ ...c, mode: 'sea' }), null);
    }
});

test('完整装卸三箱，中途读档、搬运工被挪走、最后一箱交付前不会入库', t => {
    let sim = new BattlefieldSimulation({ capacity: 16, seed: 54 });
    sim.seeded = true;
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const site = (id, z) => ({ id, ownerFactionId: 'blue', status: 'operational', regionId: id,
        planeX: 0.5, planeY: 0.5 + z / H });
    const state = { factions: { blue: { id: 'blue', era: { index: 1 } } }, territories: {
        home: { id: 'home', owner: 'blue' }, src: { id: 'src', owner: 'blue' } },
    worldSites: { byId: { src: site('src', -5), home: site('home', 15) } },
    campaignMap: { regionsById: { home }, adjacencyById: {} }, totalWarSandbox: { settlements: {
        byTerritoryId: { home: 'b', src: 'a' }, byId: {
            a: { id: 'a', factionId: 'blue', storage: { grain: 80 } },
            b: { id: 'b', factionId: 'blue', storage: { grain: 2 } } } } } };
    state.sovereigntyField = createInitialSovereigntyField(state.campaignMap, state.territories, state.factions);
    let c = { id: 1, x: 0.5, y: 0.5, yaw: 0, mode: 'road', purpose: 'transfer', eraIndex: 1, factionId: 'blue',
        cargoScale: 1, cargoKind: 'grain', status: 'loading', targetSiteId: 'home', unloadTimerSec: 5,
        deliveryWaypoints: [[0.5, 0.5], [0.5, 0.5 + 20 / H]],
        shipment: { originSiteId: 'src', originTerritory: 'src', originSettlementId: 'a',
            targetSettlementId: 'b', targetFactionId: 'blue', targetTerritory: 'home', cargo: { grain: 52 } } };
    assert.ok(spendSettlementCargo(state, getSettlementCargoEndpoint(state, 'src'), c.shipment.cargo));
    sim.convoys.push(c);
    c.cartBoxes = packCart(c);
    const counts = [], loads = [];
    let restore = false, displaced = false;
    for (let n = 0; n < 3000 && !c.payloadDelivered; n++) {
        sim.simTimeSec += dt;
        assert.equal(state.totalWarSandbox.settlements.byId.b.storage.grain, 2);
        if (c.status === 'loading') stepWaitingAndReturningConvoys(c, dt, sim, 0, state, false);
        else stepOutboundConvoy(c, sim, state, dt, 0, false);
        updateCargoDoorMotion(c, dt);
        const h = c.cargoHandling;
        if (c.status === 'enroute') {
            assert.equal(h.moved, 3);
            assert.equal(c.gateProgress, 0);
            c.status = 'unloading';
            c.y = c.targetY;
        }
        if (h.phase === 'carryCargo' && h.moved === 1 && !restore) {
            const copy = new BattlefieldSimulation({ capacity: 16 });
            hydrateBattlefieldSnapshot(copy, captureBattlefieldSnapshot(sim));
            sim = copy;
            c = sim.convoys[0];
            restore = true;
        }
        if (h.operation === 'unloading' && h.moved === 2 && h.phase === 'place' && !displaced) {
            const i = sim.cargoHandlersBySite.get('home').index;
            sim.x[i] -= 3 / W;
            displaced = true;
        }
        const count = boxesOnBed(c);
        if (count !== counts.at(-1)) { counts.push(count); loads.push(roadLoadFraction(c)); }
    }
    t.diagnostic(JSON.stringify({ counts, loads, seconds: sim.simTimeSec }));
    assert.ok(displaced && restore && c.payloadDelivered);
    assert.deepEqual(counts, [0, 1, 2, 3, 2, 1, 0]);
    assert.deepEqual(loads, [0, 20 / 52, 40 / 52, 1, 40 / 52, 20 / 52, 0]);
    assert.equal(state.totalWarSandbox.settlements.byId.a.storage.grain, 28);
    assert.equal(state.totalWarSandbox.settlements.byId.b.storage.grain, 54);
    assert.equal(sim.settlementShipmentHistory.blue.length, 1);
});
