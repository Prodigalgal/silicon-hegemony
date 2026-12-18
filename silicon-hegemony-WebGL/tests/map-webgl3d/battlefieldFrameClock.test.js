import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleBattlefieldFrame } from '../../src/map-webgl3d/battlefieldFrameClock.js';

test('the foreground action clock receives all 125 ms of an 8 FPS render interval', () => {
    assert.deepEqual(sampleBattlefieldFrame(1125, 1000), { visualSec: 0.05, actionSec: 0.125 });
    assert.deepEqual(sampleBattlefieldFrame(1020, 1000), { visualSec: 0.02, actionSec: 0.02 });
    const stalled = sampleBattlefieldFrame(1700, 1000);
    assert.equal(stalled.visualSec, 0.05);
    assert.ok(Math.abs(stalled.actionSec - 0.7) < 1e-9);
});

test('a hidden tab or timescale transition starts a new action window without replaying the gap', () => {
    assert.equal(sampleBattlefieldFrame(4100, 1000).actionSec, 0);
    assert.equal(sampleBattlefieldFrame(4100, null).actionSec, 0);
    assert.equal(sampleBattlefieldFrame(990, 1000).actionSec, 0);
});
