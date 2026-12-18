import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { Scene } from 'three';
import { captureBattlefieldSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import {
    civicShuttleReceipts, getCivicRoadShuttles, requestCivicRoadShuttle, stepCivicRoadShuttles,
} from '@silicon-hegemony/core/game/battlefield/logistics/civicRoadShuttle.js';
import { openCivicRoadShuttleFixture } from '../../../silicon-hegemony-core/tests/fixtures/civicRoadShuttleFixture.mjs';
import { buildSiteGroundworks } from '../../src/map-webgl3d/sites/webglSiteGroundworks.js';
import { disposeCivicShuttleDisplay, syncCivicShuttleDisplay } from '../../src/map-webgl3d/units/webglCivicShuttles.js';
import { buildContinuousPixelSandboxGeometry } from '../../src/map-webgl3d/webglContinuousTerrainBuilder.js';
import { applyCivicShuttleFrame, makeCivicShuttleFrame } from '../../src/services/civicShuttleReplica.js';

const OWNER = 'faction_1';
const STEP = .05; // Authoritative service ticks; project one Worker-format row per 0.1 simulation seconds.
const MIN_TILT = .5 * Math.PI / 180;
const PROFILES = [['high', false], ['low', false], ['off', false], ['high', true]];
const CASES = [
    { era: 'classical', skin: 'cart', slot: 0, assisted: true, min: 7 },
    { era: 'industrial', skin: 'steam', slot: 1, assisted: false, min: 11 },
    { era: 'modern', skin: 'road', slot: 2, assisted: false, min: 14 },
    { era: 'silicon', skin: 'silicon', slot: 3, assisted: false, min: 11 },
];

function preferences(t) {
    // Exercise each art setting independently of the host's real core count.
    for (const [key, value] of [['document', { documentElement: { dataset: {} } }], ['navigator', { hardwareConcurrency: 8 }]]) {
        const old = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
    }
    return globalThis.document.documentElement.dataset;
}

const matrix = (mesh, index = 0) => mesh.instanceMatrix.array.slice(index * 16, index * 16 + 16);
const xyz = (m) => m.slice(12, 15);
function bodyTilt(a, b) {
    // Angle between the actual displayed bodies' local up vectors; uniform scale cancels.
    const [x, y, z] = a.subarray(4, 7), [u, v, w] = b.subarray(4, 7);
    return Math.atan2(Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u), x*u+y*v+z*w);
}

function draw(views, prefs, replica) {
    return views.map((view, i) => {
        const [quality, reduced] = PROFILES[i];
        prefs.civicFxQuality = quality;
        prefs.reducedMotion = String(reduced);
        return syncCivicShuttleDisplay(view, replica, OWNER);
    });
}

function verifyFrame(views, stats, row, kind) {
    const pools = views.map(v => v._civicShuttleDisplay);
    const bodies = pools.map(p => matrix(p.bodies[kind.slot]));
    const [hi, lo] = pools;
    for (let i = 0; i < pools.length; i++) {
        assert.equal(stats[i][kind.skin], 1);
        assert.equal(pools[i].bodies[kind.slot].count, 1);
        assert.equal(pools[i].tyres.count, 4);
        assert.equal(pools[i].ramp.count, hi.ramp.count);
        if (hi.ramp.count) assert.deepEqual(matrix(pools[i].ramp), matrix(hi.ramp), 'vehicle detail must not tilt the boarding ramp');
        if (i > 0) {
            assert.equal(pools[i].details[0].id, null);
            assert.deepEqual(bodies[i], bodies[1], 'low, off and reduced motion retain the same authoritative body transform');
        }
    }
    assert.deepEqual(xyz(bodies[0]), xyz(bodies[1]), 'articulation must not move the vehicle off its path');
    for (let i = 0; i < 4; i++) assert.deepEqual(xyz(matrix(hi.tyres, i)), xyz(matrix(lo.tyres, i)), 'wheel contact');
    if (row.shuttlePhase === 'boarding' || row.shuttlePhase === 'unloading') {
        assert.equal(hi.details[0].id, null);
        assert.deepEqual(bodies[0], bodies[1]);
    }
    return bodyTilt(bodies[0], bodies[1]);
}

function runLeg(f, kind, back, views, prefs) {
    const { sim, state } = f, from = back ? f.dest : f.origin, to = back ? f.origin : f.dest;
    const order = requestCivicRoadShuttle(sim, state, OWNER, {
        originId: from.id, destinationId: to.id, requestId: back ? 'public-return' : 'public-outbound',
        withAssistant: kind.assisted,
    });
    assert.ok(order.ok, JSON.stringify(order));
    // The authority chooses the closest eligible residents at this departure
    // point. The reverse leg can pick locals instead of the outbound passengers.
    const service = getCivicRoadShuttles(sim).find(c => c.id === order.id);
    assert.ok(service);
    const riders = service.people.map(({ index, uid }) => ({ index, uid }));
    assert.equal(riders.length, 2);
    assert.equal(new Set(riders.map(p => p.uid)).size, 2);
    if (kind.assisted) assert.equal(service.people.filter(p => p.assisted).length, 1);
    const replica = { isLocalWorkerReplica: true, simTimeSec: sim.simTimeSec };
    const shown = new Set(), ramps = new Set();
    let lastId, lastStart, consecutive = 0, checkedPause = false, loaded = false, finished = false;
    for (let tick = 1; tick <= 5400; tick++) {
        sim.simTimeSec += STEP;
        stepCivicRoadShuttles(sim, state, STEP);
        if (tick % 2) continue;
        // The two functions on either end of the shipping Worker message. No custom
        // pose, speed, terrain, road course, or authored action ID is fed to the display.
        const rows = structuredClone(makeCivicShuttleFrame(sim));
        replica.simTimeSec = sim.simTimeSec;
        applyCivicShuttleFrame(replica, rows, performance.now() - 150, false);
        const stats = draw(views, prefs, replica);
        if (!rows.length) {
            for (const s of stats) assert.equal(Object.values(s).reduce((a, b) => a+b, 0), 0);
            finished = true;
            break;
        }
        assert.equal(rows.length, 1);
        const [row] = rows;
        assert.equal(row.id, order.id);
        if (stats[0].ramps > 0) ramps.add(row.shuttlePhase);
        if (row.shuttlePhase === 'driving') {
            assert.equal(row.carriedUnitCount, 2);
            for (const { index, uid } of riders) {
                assert.ok(sim.alive[index]);
                assert.equal(sim.unitUid[index], uid);
                assert.equal(sim.embarkedFerryId[index], order.id);
            }
            loaded = true;
        }
        const tilt = verifyFrame(views, stats, row, kind);
        const pool = views[0]._civicShuttleDisplay, active = pool.details[0];
        // Do not attribute residual tilt fading from a previous gesture to the new
        // ID. Require at least two consecutive, unblended, half-degree samples.
        if (row.shuttlePhase === 'driving' && active.id && active.ramp === 0 && tilt >= MIN_TILT) {
            consecutive = active.id === lastId && active.since === lastStart ? consecutive+1 : 1;
            if (consecutive >= 2) shown.add(active.id);
            lastId = active.id;
            lastStart = active.since;
            if (!checkedPause) {
                const mesh = pool.bodies[kind.slot], oldBody = matrix(mesh), oldTyres = pool.tyres.instanceMatrix.array.slice(0, 64);
                applyCivicShuttleFrame(replica, rows, performance.now(), true);
                draw(views, prefs, replica);
                assert.deepEqual(matrix(mesh), oldBody, 'redraw at the paused simulation clock must not advance the visible action');
                assert.deepEqual(pool.tyres.instanceMatrix.array.slice(0, 64), oldTyres);
                checkedPause = true;
            }
        } else {
            consecutive = 0;
        }
    }
    assert.ok(finished && loaded && checkedPause, kind.era + ' failed to complete or exercise a moving pose');
    assert.deepEqual(ramps, new Set(['boarding','unloading']));
    const receipt = civicShuttleReceipts(sim).find(r => r.id === order.id);
    assert.deepEqual([receipt?.phase, receipt?.count, receipt?.paid, receipt?.arrivedAsPlanned],
        ['completed', 2, kind.slot === 0 ? 0 : 1, true]);
    for (const { index, uid } of riders) {
        assert.ok(sim.alive[index]);
        assert.equal(sim.unitUid[index], uid);
        assert.equal(sim.embarkedFerryId[index], -1);
        assert.equal(sim.passengerTransfersByUnit.has(index), false);
    }
    return { shown, roster: new Set(riders.map(p => p.uid)) };
}

for (const kind of CASES) test(kind.skin + ' visible actions on a legal civic passenger round trip', t => {
    const prefs = preferences(t);
    const f = openCivicRoadShuttleFixture(kind.era, kind.assisted, { sessionId: 'bf_civic_shuttle_action_' + kind.era });
    t.after(f.dispose);
    const terrain = buildContinuousPixelSandboxGeometry(f.state.campaignMap);
    t.after(() => { terrain.terrainGeom.dispose(); terrain.borderGeom.dispose(); terrain.coastGeom.dispose(); });
    const works = buildSiteGroundworks(f.state, terrain);
    t.after(() => { works.mesh.geometry.dispose(); works.mesh.material.dispose(); });
    const views = PROFILES.map(() => ({ scene: new Scene(), sampleSurfaceElev: works.sampleElev }));
    t.after(() => views.forEach(disposeCivicShuttleDisplay));
    const outward = runLeg(f, kind, false, views, prefs);
    // Issue a new public dispatch in the reverse direction after the first vehicle unloaded.
    const home = runLeg(f, kind, true, views, prefs);
    const seen = new Set([...outward.shown, ...home.shown]);
    const returningRiders = [...home.roster].filter(uid => outward.roster.has(uid)).length;
    t.diagnostic(JSON.stringify({ era: kind.era, outbound: outward.shown.size, home: home.shown.size,
        union: seen.size, returningRiders, ids: [...seen].sort() }));
    // Lower bounds permit future improvements. The controlled COURSE in the other
    // suite tests broader motion capabilities, not what passengers see on this route.
    assert.ok(seen.size >= kind.min, kind.era + ': ' + [...seen].join(', '));
});

// A separate wire-level check would fail if the shipped Worker stopped attaching
// the public shuttle rows, even with both projection helpers still working.
test('the shipping Worker entry restores and publishes the boarded civilian shuttle', async t => {
    const f = openCivicRoadShuttleFixture('modern', false, { sessionId: 'bf_civic_shuttle_action_worker' });
    t.after(f.dispose);
    const { sim, state } = f;
    const order = requestCivicRoadShuttle(sim, state, OWNER, {
        originId: f.origin.id, destinationId: f.dest.id, requestId: 'worker-public-row',
    });
    assert.ok(order.ok);
    let expected;
    for (let n = 0; n < 5400; n++) {
        sim.simTimeSec += STEP;
        stepCivicRoadShuttles(sim, state, STEP);
        const [row] = makeCivicShuttleFrame(sim);
        if (row?.shuttlePhase === 'driving') { expected = row; break; }
    }
    assert.equal(expected?.carriedUnitCount, 2);
    // Adapt just the two browser Worker message primitives to an isolated Node
    // worker thread. The real entry imports the real runtime and emits the frame.
    const shim = `
        import { parentPort, workerData } from 'node:worker_threads';
        globalThis.self = {
            addEventListener: (name, fn) => parentPort.on(name, data => fn({ data })),
            postMessage: (message, transfers) => parentPort.postMessage(message, transfers),
        };
        await import(workerData);
    `;
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(shim)), {
        workerData: new URL('../../src/services/localSimulation.worker.js', import.meta.url).href,
    });
    t.after(() => worker.terminate());
    const sessionId = state.battlefieldSessionId, epoch = 1;
    const response = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('No civilian Worker frame')), 15000);
        t.after(() => clearTimeout(timeout));
        worker.once('error', reject);
        worker.once('exit', code => reject(new Error('Worker exited before the frame: ' + code)));
        worker.on('message', msg => {
            if (msg.type === 'failed' || msg.type === 'bootFailed') reject(new Error(msg.error));
            if (msg.type === 'bootProgress' && msg.phase === 'entry') {
                worker.postMessage({ type: 'init', epoch, sessionId, game: { ...state, isPaused: true },
                    checkpoint: captureBattlefieldSnapshot(sim) });
            }
            if (msg.type === 'frame') resolve(msg);
        });
    });
    assert.equal(response.epoch, epoch);
    assert.equal(response.sessionId, sessionId);
    assert.equal(response.paused, true);
    assert.deepEqual(response.frame.civicRoadShuttles, [expected]);
});
