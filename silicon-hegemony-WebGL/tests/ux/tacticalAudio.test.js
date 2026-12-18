import test from 'node:test';
import assert from 'node:assert/strict';
import { tacticalAudio } from '../../src/services/tacticalAudio.js';

test('tacticalAudio degrades safely in SSR / Node without window or AudioContext', () => {
    const initial = tacticalAudio.getPrefs();
    assert.equal(typeof initial.muted, 'boolean');
    assert.equal(typeof initial.volume, 'number');

    assert.equal(tacticalAudio.playClick(), false);
    assert.equal(tacticalAudio.playTab(), false);
    assert.equal(tacticalAudio.playSelect(), false);
    assert.equal(tacticalAudio.playOrder(), false);
    assert.equal(tacticalAudio.playPause(true), false);
    assert.equal(tacticalAudio.playPause(false), false);
    assert.equal(tacticalAudio.playAlert(), false);
    assert.equal(tacticalAudio.playImpact({ kind: 'shell' }), false);
});

test('tacticalAudio clamps volume between 0 and 1 and persists mute toggles cleanly', () => {
    const startPrefs = tacticalAudio.getPrefs();
    try {
        assert.deepEqual(tacticalAudio.setVolume(-1.5).volume, 0);
        assert.deepEqual(tacticalAudio.setVolume(2.5).volume, 1);
        assert.deepEqual(tacticalAudio.setVolume(0.45).volume, 0.45);
        assert.equal(tacticalAudio.setVolume(Number.NaN).volume, 0.35);

        assert.equal(tacticalAudio.setMuted(true).muted, true);
        assert.equal(tacticalAudio.toggleMuted().muted, false);
        assert.equal(tacticalAudio.toggleMuted().muted, true);
    } finally {
        tacticalAudio.setMuted(startPrefs.muted);
        tacticalAudio.setVolume(startPrefs.volume);
    }
});
