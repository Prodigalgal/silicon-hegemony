import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { dispatchSettlementSupplyOrder } from '@silicon-hegemony/core/game/battlefield/logistics/settlementSupplyOrders.js';
import { queueTransportVehicleBuild } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';

const flat = () => .65;
const owner = 'faction_1';

function presentation(t) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const dataset = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { dataset } } });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'document', previous);
        else delete globalThis.document;
    });
    const high = new WebglSandboxConvoysLayer(), low = new WebglSandboxConvoysLayer();
    t.after(() => { high.dispose(); low.dispose(); });
    return { high, low, render(sim, campaignMap, dt) {
        const frame = { battlefieldSim: sim, campaignMap, sampleSurfaceElev: flat,
            enabled: true, isPaused: false, dt, elapsedSec: sim.simTimeSec };
        dataset.civicFxQuality = 'high'; high.sync(frame);
        dataset.civicFxQuality = 'low'; low.sync(frame);
        assert.equal(low._truckDetailCursors[0].id, null, 'low detail retains the neutral truck pose');
        const a = high.truckMesh.instanceMatrix.array, b = low.truckMesh.instanceMatrix.array;
        for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 2e-6) return true;
        return false;
    } };
}

test('a loaded six-wheel truck animates during both real road legs, never during cargo handoff', t => {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'truck-live-cargo-regression';
    let state = engine.initializeState(raw);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(raw.battlefieldSessionId));
    // Keep other dispatchers and ambient citizens from competing for this one depot.
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = sim._lastSettlementSupplyAtSec = 600;
    const ambient = new Set([BATTLEFIELD_ROLES.CIVILIAN, BATTLEFIELD_ROLES.WORKER, BATTLEFIELD_ROLES.PIONEER]);
    for (let i = 0; i < sim.capacity; i++) if (sim.alive[i] && ambient.has(sim.role[i])) sim.killUnit(i, -1);

    const [origin, first, second] = ['sector_001', 'sector_002', 'sector_009'];
    const depot = region => state.totalWarSandbox.settlements.byId['settlement:' + region];
    for (const id of state.totalWarSandbox.settlements.byFactionId[owner]) {
        const row = state.totalWarSandbox.settlements.byId[id];
        row.storage.food = row.territoryId === origin ? 100 : 0;
    }
    const built = queueTransportVehicleBuild(sim, state, owner, 'road', { immediate: true, chargeCost: false, count: 1 });
    assert.ok(built.ok, built.error);
    const dispatched = dispatchSettlementSupplyOrder(sim, state, owner, {
        originTerritory: origin, targetTerritory: first, resource: 'food', amount: 9,
        transportMode: 'road', keepReserve: true, civicFollowUp: { territoryId: second, amount: 6 },
    });
    assert.ok(dispatched.ok, dispatched.error);
    assert.equal(depot(origin).storage.food, 85, 'one debit for the two deliveries');
    const id = dispatched.convoy.id;
    const receipts = () => sim.settlementShipmentHistory[owner]?.filter(r => r.convoyId === id) ?? [];
    const view = presentation(t);
    const travel = [0, 0], visible = [0, 0], handoffs = { loading: 0, unloading: 0 };
    let lastX = dispatched.convoy.x, lastY = dispatched.convoy.y;

    for (let i = 0; i < 1080 && receipts().length < 2; i++) {
        state = engine.advanceSimulation(state, 250);
        const truck = sim.convoys.find(c => c.id === id);
        if (!truck) continue;
        const changed = view.render(sim, state.campaignMap, .25);
        const moved = Math.abs(truck.x - lastX) + Math.abs(truck.y - lastY) > 1e-8;
        lastX = truck.x; lastY = truck.y;
        const handling = truck.cargoHandling, leg = truck.shipment?.circuitLeg;
        if (truck.status === 'loading' || truck.status === 'unloading') {
            handoffs[truck.status]++;
            assert.equal(view.high._truckDetailCursors[0].id, null, 'an active handoff owns the parked pose');
            assert.equal(changed, false, 'no decorative transform during handoff');
        } else if (moved && truck.status === 'enroute'
            && ((leg === 0 && handling?.operation === 'loading' && handling.phase === 'complete') || leg === 1)) {
            travel[leg]++;
            const crew = sim.equipmentCrews.get(truck.crewKey);
            if (!truck.passengerTransfer && !truck.gateProgress && !truck.prevGateProgress
                && !crew?.accessOpen && !crew?.prevAccessOpen && (!handling || handling.phase === 'complete')) {
                assert.equal(view.high._truckDetailSnapshot.protectedPose, false, 'nothing holds the pose on this quiet road');
            }
            if (changed && view.high._truckDetailCursors[0].id) visible[leg]++;
        }
    }

    assert.deepEqual(receipts().map(r => [r.circuitLeg, r.deliveredCargo.food]), [[1, 6], [0, 9]]);
    assert.deepEqual([origin, first, second].map(region => depot(region).storage.food), [85, 9, 6]);
    assert.ok(handoffs.loading > 0 && handoffs.unloading > 0);
    t.diagnostic(JSON.stringify({ moving: travel, visible, protectedHandoff: handoffs }));
    for (const leg of [0, 1]) {
        assert.ok(travel[leg] > 0, 'fixture must exercise real movement on leg ' + leg);
        assert.ok(visible[leg] > 0, 'moving truck rendered no detail on leg ' + leg + ' (' + travel[leg] + ' moving frames)');
    }
});

test('a stationary truck cannot start travel from a stale speed; a deployed ramp preempts truck motion', t => {
    const view = presentation(t);
    const truck = { id: 71, mode: 'road', eraIndex: 3, factionId: owner, purpose: 'trade', status: 'enroute',
        x: .48, y: .51, prevX: .48, prevY: .51, yaw: 0, prevYaw: 0, hp: 100, wheelAngle: 0, prevWheelAngle: 0 };
    const sim = { convoys: [truck], airSorties: [], simTimeSec: 0, stepCount: 0, accumulatorSec: .025 };
    function tick() {
        sim.simTimeSec += .1; sim.stepCount++;
        return view.render(sim, undefined, .1);
    }
    // No position change across the simulation step. Only the drive ratio changes.
    truck.moveSpeedRatio = 0; tick();
    truck.moveSpeedRatio = .9;
    for (let frame = 0; frame < 16; frame++) {
        assert.equal(tick(), false);
        assert.equal(view.high._truckDetailCursors[0].id, null, 'retained drive ratio cannot trigger a travel clip');
    }

    truck.cargoHandling = {};
    assert.equal(tick(), false);
    assert.equal(view.high._truckDetailSnapshot.protectedPose, false, 'an empty cargo record is not an active handoff');
    const protections = [{ cargoHandling: { operation: 'loading', phase: 'walkToCargo' } },
        { gateProgress: .005, prevGateProgress: .005 }, { gateProgress: 0, prevGateProgress: .005 }];
    for (const fields of protections) {
        truck.cargoHandling = { operation: 'loading', phase: 'complete' };
        truck.gateProgress = truck.prevGateProgress = 0;
        Object.assign(truck, fields);
        truck.prevX = truck.x; truck.x += .0002;
        assert.equal(tick(), false);
        assert.equal(view.high._truckDetailCursors[0].id, null, 'active handoff or any deployed ramp owns the pose');
        assert.equal(view.high._truckDetailSnapshot.protectedPose, true);
    }
    truck.gateProgress = truck.prevGateProgress = 0;
    truck.crewKey = 'truck-crew';
    sim.equipmentCrews = new Map([[truck.crewKey, { accessOpen: .005, prevAccessOpen: .005 }]]);
    assert.equal(tick(), false);
    assert.equal(view.high._truckDetailSnapshot.protectedPose, true, 'even a partly open crew door owns the pose');
});
