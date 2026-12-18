import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, UNIT_ORDER_MODES as MODE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { isSharingSupply, stepUnitSupplySharing } from '../../src/game/battlefield/logistics/unitSupplySharing.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';

function setup() {
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 42 });
    function spawn(x, y, role = R.ARCHER, factionId = 'a', eraIndex = 1) {
        return sim.spawnUnit({ factionId, role, eraIndex, x: 0.5 + x / W, y: 0.5 + y / H, exactPosition: true });
    }
    const from = spawn(0, 0);
    const to = spawn(0, 3);
    sim.ammo[to] = 0;
    function step(n = 1) {
        sim._rebuildSpatialHash();
        for (let k = 0; k < n; k++) {
            sim.stepCount++;
            sim.simTimeSec += 0.05;
            stepUnitSupplySharing(sim, {});
        }
    }
    return { sim, from, to, step, spawn };
}

test('a nearby ally shares once, follows a moving recipient and cancels a redundant return trip', () => {
    const { sim, from, to, step } = setup();
    sim.supplyTrips.set(to, { uid: sim.unitUid[to], phase: 'returning', convoyId: 0 });
    const total = sim.ammo[from];
    step();
    assert.equal(sim.supplyShares.length, 1);
    const event = sim.supplyShares[0];
    assert.equal(event.from, from);
    assert.equal(event.to, to);
    assert.equal(event.fromUid, sim.unitUid[from]);
    assert.equal(event.toUid, sim.unitUid[to]);
    assert.ok(isSharingSupply(sim, from) && isSharingSupply(sim, to));
    sim.unitUid[to]++;
    assert.ok(!isSharingSupply(sim, to));
    sim.unitUid[to]--;
    assert.ok(event.duration >= 0.35 && event.duration <= 0.60);
    sim.x[to] += 0.5 / W;
    step(3);
    assert.equal(event.x1, sim.x[to]);
    assert.equal(sim.ammo[from], total);
    assert.equal(sim.ammo[to], 0);
    step(12);
    assert.equal(sim.ammo[to], event.amount);
    assert.ok(!isSharingSupply(sim, from) && !isSharingSupply(sim, to));
    assert.equal(sim.ammo[from] + sim.ammo[to], total);
    assert.ok(sim.ammo[from] >= sim.maxAmmo[from] / 2);
    assert.ok(!sim.supplyTrips.has(to));
    assert.equal(sim.supplyShares.length, 0);
    step(180);
    assert.equal(sim.ammo[to], event.amount);
});

test('incompatible stock, other factions, distant, busy and depleted allies never donate', () => {
    const { sim, from, to, step, spawn } = setup();
    sim.ammo[from] = Math.floor(sim.maxAmmo[from] / 2);
    spawn(0, 1, R.ARCHER, 'b');
    spawn(0, 4, R.MG_TROOPER);
    spawn(0, 4, R.CHARIOT);
    spawn(0, 9);
    spawn(-7, 3);
    sim.equipmentCrewByUnit.set(spawn(1, 1), {});
    sim.passengerTransfersByUnit.set(spawn(1, 3), {});
    sim.embarkedFerryId[spawn(-1, 1)] = 0;
    sim.orderMode[spawn(2, 3)] = MODE.ROUTING;
    sim.supplyTrips.set(spawn(2, 2), { phase: 'loading' });
    step(30);
    assert.equal(sim.ammo[to], 0);
    assert.equal(sim.supplyShares.length, 0);
});

test('interrupted offers commit neither side even if the slot is reused or a delivery beats the handoff', () => {
    for (const interrupt of [
        (sim, a) => sim.alive[a] = 0,
        (sim, a) => sim.unitUid[a]++,
        (sim, a, b) => sim.unitUid[b]++,
        (sim, a, b) => sim.factionIdx[b]++,
        (sim, a, b) => sim.x[b] += 9 / W,
        (sim, a, b) => sim.embarkedFerryId[b] = 1,
        (sim, a, b) => sim.supplyTrips.set(b, { phase: 'loading', convoyId: 0 }),
        (sim, a, b) => sim.medicalWoundsByUnit.set(b, { uid: sim.unitUid[b], inHospital: true }),
        (sim, a) => sim.ammo[a] = 2,
        (sim, a, b) => sim.ammo[b] = sim.maxAmmo[b] - 1,
    ]) {
        const { sim, from, to, step } = setup();
        step(3);
        assert.equal(sim.supplyShares.length, 1);
        interrupt(sim, from, to);
        const stock = sim.ammo.slice();
        step(15);
        assert.deepEqual(sim.ammo, stock);
        assert.equal(sim.supplyShares.length, 0);
    }
});

test('one donor is reserved for the emptiest recipient and cannot feed another during cooldown', () => {
    const { sim, from, to, spawn, step } = setup();
    const other = spawn(0, 1);
    sim.ammo[other] = 1;
    step();
    assert.equal(sim.supplyShares.length, 1);
    assert.equal(sim.supplyShares[0].to, to);
    step(40);
    assert.equal(sim.ammo[other], 1);
    assert.ok(sim.supplyShareCooldowns.has(from));
    assert.equal(sim.supplyShares.length, 0);
});

test('saving during a handoff preserves the offer and cooldown without double credit', () => {
    const { sim, from, to, step } = setup();
    step(3);
    const amount = sim.supplyShares[0].amount;
    const snapshot = captureBattlefieldSnapshot(sim);
    step(12);
    hydrateBattlefieldSnapshot(sim, snapshot);
    assert.equal(sim.supplyShares.length, 1);
    step(25);
    assert.equal(sim.ammo[to], amount);
    assert.equal(sim.ammo[from] + sim.ammo[to], sim.maxAmmo[from]);
    assert.equal(sim.supplyShareCooldowns.get(from).uid, sim.unitUid[from]);
    delete snapshot.state.supplyShares;
    delete snapshot.state.maps.supplyShareCooldowns;
    const legacy = new BattlefieldSimulation({ capacity: 64, seed: 42 });
    hydrateBattlefieldSnapshot(legacy, snapshot);
    assert.deepEqual(legacy.supplyShares, []);
    assert.equal(legacy.supplyShareCooldowns.size, 0);
});

test('the live simulation can finish a handoff before the empty unit reaches a warehouse', t => {
    const state = buildProceduralCampaignGameState([{ name: 'A' }, { name: 'B' }], {
        mapSeed: 'VALLEY-207', startingEra: 'classical', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 42 });
    const factionId = 'faction_1';
    const city = Object.values(state.worldSites.byId).find(s => s.ownerFactionId === factionId && s.kind === 'city');
    const spawn = y => sim.spawnUnit({
        factionId, role: R.ARCHER, eraIndex: 1, x: city.planeX + 31 / W, y: city.planeY + y / H, exactPosition: true, state,
    });
    const from = spawn(0), to = spawn(2);
    sim.ammo[to] = 0;
    sim._fixedStep(0.05, state);
    assert.ok(isSharingSupply(sim, from) && isSharingSupply(sim, to));
    assert.equal(sim.supplyTrips.get(to)?.phase, 'returning');
    for (let k = 1; k < 40; k++) sim._fixedStep(0.05, state);
    assert.ok(sim.ammo[to] > sim.maxAmmo[to] * 0.2);
    assert.equal(sim.ammo[from] + sim.ammo[to], sim.maxAmmo[from]);
    assert.ok(!sim.supplyTrips.has(to));
});
