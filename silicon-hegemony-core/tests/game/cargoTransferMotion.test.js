import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { CARRY_KINDS, BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { cargoContactProgress, GRIP_AT } from '../../src/game/battlefield/logistics/cargoTransferMotion.js';
import { stepConvoyCargoHandling, sweepConvoyCargoHandling } from '../../src/game/battlefield/logistics/convoyCargoHandling.js';
import { movementSpeedMetres } from '../../src/game/battlefield/unitLocomotion.js';
import { updateCargoDoorMotion } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { parkedCargoFootprint, cargoWalkRoute } from '../../src/game/battlefield/logistics/cargoWalkRoute.js';
import { getSiteNavigation } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { segmentSiteFootprintHit } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getSurfaceConvoyBodyScale } from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../src/game/physicalScale.js';

const state = { worldSites: { byId: { quay: { id: 'quay', ownerFactionId: 'blue', status: 'operational' } } } };
function fixture() {
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 12 });
    const points = { dock: [0.5, 0.5], deck: [0.5, 0.5 + metresToWorld(3.4) / H] };
    const convoy = { id: 1, mode: 'sea', status: 'loading', cargoKind: 'grain',
        cargoHandling: { phase: 'waiting', operation: 'loading', siteId: 'quay', age: 0, moved: 0, points } };
    sim.convoys.push(convoy);
    return sim;
}

function advance(sim) {
    sim.simTimeSec += 0.05;
    return stepConvoyCargoHandling(sim, state, sim.convoys[0], 'quay', 0.05);
}

test('a handler already at the tail cannot take a box until the platform is deployed', () => {
    for (const support of ['cart', 'tailgate']) {
        const sim = fixture();
        const c = sim.convoys[0], h = c.cargoHandling, { deck } = h.points;
        c.mode = 'road';
        c.status = h.operation = 'unloading';
        Object.assign(h.points, { support, accessYaw: 0 });
        const index = sim.spawnUnit({ factionId: 'blue', role: BATTLEFIELD_ROLES.WORKER,
            x: deck[0], y: deck[1], exactPosition: true });
        sim.yaw[index] = 0;
        sim.cargoHandlersBySite.set('quay', { index, uid: sim.unitUid[index], factionId: 'blue' });
        for (let tick = 0; tick < 6; tick++) {
            advance(sim);
            assert.equal(h.phase, 'walkToCargo');
            assert.equal(sim.carryKind[index], CARRY_KINDS.NONE);
            updateCargoDoorMotion(c, 0.05);
        }
        assert.equal(c.gateProgress, 1);
        advance(sim);
        assert.equal(h.phase, 'lift');
        assert.equal(h.age, 0);
        for (let tick = 0; tick < 260 && !advance(sim); tick++) updateCargoDoorMotion(c, 0.05);
        assert.equal(h.moved, 1);
        assert.equal(sim.carryKind[index], CARRY_KINDS.NONE);
    }
});

test('the same worker completes one handoff through suppression, a loaded turn and a cold restore', () => {
    let sim = fixture();
    advance(sim);
    const index = sim.cargoHandlersBySite.get('quay').index;
    let restored = false, held = false, released = false, moving = false, paused = false;
    for (let tick = 0; tick < 320; tick++) {
        const yaw = sim.yaw[index];
        if (advance(sim)) break;
        const h = sim.convoys[0].cargoHandling;
        const angle = sim.yaw[index] - yaw;
        assert.ok(Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle))) <= 3.35 * 0.05 + 1e-5);
        const speed = movementSpeedMetres(sim.vx[index], sim.vy[index]);
        assert.equal(sim.carryKind[index], cargoContactProgress(h) >= GRIP_AT ? CARRY_KINDS.GRAIN : CARRY_KINDS.NONE);
        if (h.phase === 'lift' && sim.carryKind[index] && !paused) {
            const age = h.age;
            sim.suppression[index] = 0.9;
            for (let n = 0; n < 10; n++) assert.equal(advance(sim), false);
            assert.equal(h.prevAge, age);
            assert.equal(h.age, age);
            sim.suppression[index] = 0;
            paused = true;
        }
        if (h.pivot && h.phase === 'carryCargo' && !restored) {
            const next = new BattlefieldSimulation({ capacity: 32 });
            hydrateBattlefieldSnapshot(next, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
            assert.equal(next.cargoHandlingByUnit.get(index), next.convoys[0].cargoHandling);
            assert.deepEqual(next.cargoHandlingByUnit.get(index), h);
            sim = next;
            restored = true;
        }
        if (h.phase === 'carryCargo') {
            assert.ok(speed <= 1.2601);
            moving ||= speed > 1.15;
            held ||= speed < 0.001 && !!h.pivot;
        }
        if (h.phase === 'place') {
            assert.equal(speed, 0);
            released ||= !sim.carryKind[index];
        }
    }
    assert.ok(restored && paused && held && moving && released);
    assert.equal(advance(sim), true);
    assert.equal(sim.convoys[0].cargoHandling.moved, 1);
    assert.equal(sim.carryKind[index], CARRY_KINDS.NONE);
});

test('injury releases exclusive terminal duty and stale slot cleanup cannot clear a new owner', () => {
    const sim = fixture();
    advance(sim);
    const hand = sim.cargoHandlersBySite.get('quay');
    sim.medicalWoundsByUnit.set(hand.index, { uid: hand.uid, missingLimbs: 1, bleedPerSec: 0 });
    sweepConvoyCargoHandling(sim, state);
    assert.equal(sim.cargoHandlingByUnit.has(hand.index), false);
    advance(sim);
    const replacement = sim.cargoHandlersBySite.get('quay');
    assert.notEqual(replacement.uid, hand.uid);
    sim.killUnit(replacement.index, -1);
    assert.equal(sim.cargoHandlingByUnit.has(replacement.index), false);
    const other = sim.spawnUnit({ factionId: 'blue', role: BATTLEFIELD_ROLES.WORKER, x: 0.4, y: 0.5 });
    const duty = { unitUid: sim.unitUid[other] };
    sim.cargoHandlingByUnit.set(other, duty);
    sweepConvoyCargoHandling(sim, state);
    assert.equal(sim.cargoHandlingByUnit.get(other), duty);
});

test('both directions of the pedestrian route clear the parked body, without mutating the world index', () => {
    const world = { campaignMap: {}, worldSites: { byId: {} } };
    const index = getSiteNavigation(world);
    for (const eraIndex of [0, 3]) for (const accessYaw of [0, 0.43, -1.33, 2.95]) {
        const scale = getSurfaceConvoyBodyScale({ mode: 'road', eraIndex });
        const cart = eraIndex === 0;
        const point = (offset) => [0.5 + Math.sin(accessYaw) * offset / W, 0.5 + Math.cos(accessYaw) * offset / H];
        const start = point(metresToWorld(6)), end = point(-(cart ? 0.735 : 0.462) * scale - metresToWorld(0.5));
        const points = { vehicle: point(0), scale, accessYaw, support: cart ? 'cart' : 'tailgate' };
        for (const [a, b] of [[start, end], [end, start]]) {
            const path = cargoWalkRoute(world, { points }, a, b);
            assert.ok(path.length > 1);
            assert.deepEqual(path.at(-1), b);
            for (let i = 0; i < path.length; i++) {
                assert.equal(segmentSiteFootprintHit(parkedCargoFootprint(points), ...(path[i - 1] ?? a), ...path[i], metresToWorld(0.34)), Infinity);
            }
        }
    }
    assert.equal(index.buckets.filter(Boolean).length, 0);
});
