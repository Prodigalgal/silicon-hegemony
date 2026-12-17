import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { applyBattlefieldPresentation, sampleBattlefieldPresentation } from '../../src/game/battlefield/simulation/battlefieldPresentationReplica.js';
import { captureBattlefieldPresentation, captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { localSimulationMiddleware, setLocalSimulationController } from '../../src/services/localSimulationBridge.js';
import { getSaveSlot, writeSaveSlot } from '../../src/services/saveGameStorage.js';

const sessionId = 'worker-isolation-fixture';
function example() {
    const sim = new BattlefieldSimulation({ capacity: 8, seed: 399 });
    const slot = sim.spawnUnit({ factionId: 'blue', role: ROLE.WORKER, x: 0.45, y: 0.55, exactPosition: true });
    return { sim, slot };
}

test('transferred display buffers do not detach the authoritative worker or change the persisted encoding', () => {
    const { sim, slot } = example();
    sim.stridePhase[slot] = 1.59;
    const { frame, transfers } = captureBattlefieldPresentation(sim);
    const mirror = structuredClone(frame, { transfer: transfers });
    assert.equal(frame.units.x.byteLength, 0);
    assert.ok(sim.x.byteLength > 0);
    assert.ok(Math.abs(sim.x[slot] - 0.45) < 1e-6);
    assert.ok(mirror.units.x instanceof Uint8Array);
    const saved = captureBattlefieldSnapshot(sim);
    assert.equal(typeof saved.units.x, 'string');
    const restored = new BattlefieldSimulation({ capacity: 8 });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(saved)));
    assert.equal(restored.unitUid[slot], sim.unitUid[slot]);
    assert.equal(restored.stridePhase[slot], sim.stridePhase[slot]);
});

test('detached clock can stop exactly at a strategic boundary without losing time before the next fixed-step batch', () => {
    const { sim } = example();
    sim.seeded = true;
    sim.stepCount = 18;
    sim.simTimeSec = 0.9;
    sim._fixedStep = dt => { sim.stepCount++; sim.simTimeSec += dt; };
    const state = { campaignMap: {} };
    assert.equal(sim.advanceDetachedFrame(0.25, state, 2), 2);
    assert.equal(sim.stepCount, 20);
    assert.ok(Math.abs(sim.accumulatorSec - 0.15) < 1e-8);
    assert.equal(sim.advanceDetachedFrame(0, state, 20), 3);
    assert.equal(sim.stepCount, 23);
    assert.ok(sim.accumulatorSec < 1e-8);
});

test('a local display replica interpolates two accepted worker poses without advancing any fixed step', () => {
    const { sim, slot } = example();
    const mirror = new BattlefieldSimulation({ capacity: 8 });
    mirror.isLocalWorkerReplica = mirror.isRemoteReplica = true;
    sim.stepCount = 2;
    applyBattlefieldPresentation(mirror, captureBattlefieldPresentation(sim).frame,
        { sentAt: 100, receivedAt: 1000, snap: false, game: {} });
    const old = mirror.x[slot];
    sim.stepCount = 4;
    sim.simTimeSec = 0.2;
    sim.x[slot] = 0.51;
    applyBattlefieldPresentation(mirror, captureBattlefieldPresentation(sim, { includeFootpath: false }).frame,
        { sentAt: 200, receivedAt: 1100, snap: false, game: {} });
    sampleBattlefieldPresentation(mirror, 1150, false);
    assert.equal(mirror.prevX[slot], old);
    assert.ok(Math.abs(mirror.accumulatorSec - 0.025) < 1e-8);
    assert.equal(mirror.advanceRenderFrame(1, { campaignMap: {} }), 0);
    assert.equal(mirror.stepCount, 4);
    assert.equal(sim.stepCount, 4);
    sampleBattlefieldPresentation(mirror, 1175, true);
    assert.equal(mirror.accumulatorSec, 0.05);
});

test('the worker dispatcher sees each local world mutation once; UI and online actions still go to Redux', async (t) => {
    let online = false;
    const main = [], worker = [];
    const end = setLocalSimulationController({ owns: key => key === sessionId, dispatch: async action => { worker.push(action); } });
    t.after(end);
    const dispatch = localSimulationMiddleware({
        getState: () => ({ game: { game: { battlefieldSessionId: sessionId } }, room: { isOnline: online } }),
    })(action => main.push(action));
    const place = { type: 'game/_applySandboxInjection', payload: { kind: 'world_edit', action: 'place_unit', unitRole: ROLE.WORKER } };
    await dispatch(place);
    assert.deepEqual(worker, [place]);
    assert.deepEqual(main, []);
    const screen = { type: 'game/territorySelected', payload: null };
    dispatch(screen);
    online = true;
    dispatch(place);
    assert.deepEqual(main, [screen, place]);
    assert.equal(worker.length, 1);
});

test('a Worker-owned save waits for its authoritative checkpoint, not an interpolated camera copy', async t => {
    const { sim, slot } = example();
    sim.stepCount = 31;
    sim.simTimeSec = 1.55;
    const battlefield = captureBattlefieldSnapshot(sim);
    const game = { battlefieldSessionId: sessionId, pixelSandboxEnabled: true, campaignMap: { seed: 'fixture' },
        gameStatus: 'realtime_running', simulationTimeMs: 1550, factions: { blue: { id: 'blue', name: '工地', isHuman: true } }, territories: {} };
    const storageValues = new Map();
    const storage = { getItem: k => storageValues.get(k), setItem: (k, v) => storageValues.set(k, v) };
    const close = setLocalSimulationController({ owns: key => key === sessionId, save: async () => ({ game, battlefield }) });
    t.after(close);
    await writeSaveSlot({ state: { game: { game: { ...game, simulationTimeMs: 500 }, mapMode: 'ECONOMIC' } },
        slotId: 'slot_1', name: '后台仿真验收' }, storage);
    const payload = getSaveSlot('slot_1', storage).payload;
    assert.equal(payload.game.simulationTimeMs, 1550);
    assert.equal(payload.battlefield.state.stepCount, 31);
    assert.equal(payload.ui.mapMode, 'ECONOMIC');
    assert.equal(payload.game.isPaused, true);
    const restored = new BattlefieldSimulation({ capacity: 8 });
    hydrateBattlefieldSnapshot(restored, payload.battlefield);
    assert.equal(restored.unitUid[slot], sim.unitUid[slot]);
});
