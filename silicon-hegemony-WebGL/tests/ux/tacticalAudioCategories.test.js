import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AUDIO_CATEGORIES,
    DEFAULT_AUDIO_CATEGORY_GAINS,
    clampAudioGain,
    getAudioCategoryGain,
    getAudioMasterOutput,
    getAudioMasterState,
    isAudioCategory,
    setAudioCategoryGain,
    setAudioMasterGain,
} from '../../src/services/audioMasterBus.js';

function makeAudioMock() {
    const builds = [];
    const param = (value = 0) => ({
        value,
        cancelScheduledValues() {},
        setValueAtTime(next) { this.value = next; },
        linearRampToValueAtTime(next) { this.value = next; },
        exponentialRampToValueAtTime(next) { this.value = next; },
    });
    const node = (type) => ({
        type,
        next: null,
        connect(next) { this.next = next; },
        disconnect() { this.next = null; },
    });
    class MockAudioContext {
        constructor() {
            this.state = 'suspended';
            this.currentTime = 1;
            this.oscillators = [];
            this.gains = [];
            this.destination = node('destination');
            this.resumeCalls = 0;
            builds.push(this);
        }
        resume() {
            this.resumeCalls += 1;
            return new Promise((resolve) => {
                this.completeResume = () => {
                    this.state = 'running';
                    resolve();
                };
            });
        }
        createGain() {
            const g = { ...node('gain'), gain: param(1) };
            this.gains.push(g);
            return g;
        }
        createDynamicsCompressor() {
            return {
                ...node('limiter'),
                threshold: param(),
                knee: param(),
                ratio: param(),
                attack: param(),
                release: param(),
            };
        }
        createOscillator() {
            const osc = {
                ...node('osc'),
                frequency: param(),
                starts: [],
                stops: [],
                start(t) { this.starts.push(t); },
                stop(t) {
                    this.stops.push(t);
                    this.onended?.();
                },
            };
            this.oscillators.push(osc);
            return osc;
        }
    }
    return { MockAudioContext, builds };
}

test('audioMasterBus organizes all 6 sound categories and preserves common limiter/master output', () => {
    assert.deepEqual(AUDIO_CATEGORIES, ['ui', 'action', 'combat', 'cyber', 'system', 'crisis']);
    assert.equal(isAudioCategory('combat'), true);
    assert.equal(isAudioCategory('unknown_cat'), false);
    assert.equal(clampAudioGain(2.5), 1);
    assert.equal(clampAudioGain(-0.4), 0);
    assert.equal(clampAudioGain(Number.NaN, 0.7), 0.7);

    const { MockAudioContext } = makeAudioMock();
    const ctx = new MockAudioContext();
    const out = getAudioMasterOutput(ctx);
    assert.equal(out.type, 'limiter');
    assert.equal(out.next.type, 'gain');
    assert.equal(out.next.next, ctx.destination);

    setAudioMasterGain(ctx, 0.42);
    assert.equal(out.next.gain.value, 0.42);
    assert.equal(getAudioCategoryGain(ctx, 'cyber'), DEFAULT_AUDIO_CATEGORY_GAINS.cyber);
    setAudioCategoryGain(ctx, 'cyber', 0.5);
    assert.equal(getAudioCategoryGain(ctx, 'cyber'), 0.5);
    assert.equal(getAudioMasterState(ctx).masterGain, 0.42);
});

test('tacticalAudio enforces categories, pre-interaction non-backlog, pause gating, mute, and cooldown throttling', async (t) => {
    const saved = new Map();
    const { MockAudioContext, builds } = makeAudioMock();
    const prevWindow = globalThis.window;
    globalThis.window = {
        AudioContext: MockAudioContext,
        localStorage: {
            getItem: (key) => saved.get(key) ?? null,
            setItem: (key, val) => saved.set(key, val),
        },
    };
    t.after(() => {
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
    });

    const { tacticalAudio, TACTICAL_SOUND_CATALOG } = await import('../../src/services/tacticalAudio.js?catTest=1');
    assert.deepEqual(tacticalAudio.getCategories(), ['ui', 'action', 'combat', 'cyber', 'system', 'crisis']);

    // Verify every cue maps to one of the 6 categories
    for (const [cueId, spec] of Object.entries(TACTICAL_SOUND_CATALOG)) {
        assert.ok(AUDIO_CATEGORIES.includes(spec.category), `invalid category on ${cueId}`);
        assert.ok(spec.tones.length >= 1, `missing tones on ${cueId}`);
    }

    // World/military/diplomacy/cyber/crisis cues NEVER unlock autoplay before user gesture
    assert.equal(tacticalAudio.playMissileLaunch({ nowMs: 1000 }), false);
    assert.equal(tacticalAudio.playMissileIntercept({ nowMs: 1000 }), false);
    assert.equal(tacticalAudio.playDiplomacyEvent('war', { nowMs: 1000 }), false);
    assert.equal(tacticalAudio.playCyberEvent('attack', { nowMs: 1000 }), false);
    assert.equal(tacticalAudio.playCrisisAlert({ nowMs: 1000 }), false);
    assert.equal(builds.length, 0, 'no AudioContext created by non-UI events');

    // UI gesture unlocks audio cleanly without replaying earlier world events
    assert.equal(tacticalAudio.playMapMode('economy', { nowMs: 1100 }), false);
    assert.equal(builds.length, 1);
    const [ctx] = builds;
    ctx.completeResume();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ctx.oscillators.length, 1, 'only fresh UI tone played after unlock');
    ctx.oscillators[0].onended?.();

    // Pause blocks world/military/diplomacy/cyber/crisis cues, while UI & pause cues still work
    tacticalAudio.setPaused(true);
    assert.equal(tacticalAudio.isPaused(), true);
    assert.equal(tacticalAudio.playMissileLaunch({ nowMs: 2000 }), false);
    assert.equal(tacticalAudio.playDiplomacyEvent('ceasefire', { nowMs: 2000 }), false);
    assert.equal(tacticalAudio.playCyberEvent('decoy', { nowMs: 2000 }), false);
    assert.equal(tacticalAudio.playCrisisAlert({ nowMs: 2000 }), false);
    assert.equal(tacticalAudio.playTurnAdvance({ nowMs: 2000 }), false);
    assert.equal(tacticalAudio.playPanelToggle(true, { nowMs: 2000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());

    // Unpause enables world cues with no backlog replay
    const countBeforeResume = ctx.oscillators.length;
    tacticalAudio.setPaused(false);
    assert.equal(ctx.oscillators.length, countBeforeResume);

    // Throttling: immediate repeat within cooldown is suppressed; after cooldown it plays
    assert.equal(tacticalAudio.playMissileLaunch({ nowMs: 3000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playMissileLaunch({ nowMs: 3050 }), false, 'throttled within 180ms cooldown');
    assert.equal(tacticalAudio.playMissileLaunch({ nowMs: 3250 }), true, 'allowed after cooldown');
    ctx.oscillators.forEach((o) => o.onended?.());

    // All non-civilian categories play distinct cues when unlocked & unpaused
    assert.equal(tacticalAudio.playMissileIntercept({ nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playStrategicImpact({ nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playDiplomacyEvent('war', { nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playDiplomacyEvent('ceasefire', { nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playDiplomacyEvent('sanctions', { nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playCyberEvent('attack', { nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playCrisisAlert({ nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    assert.equal(tacticalAudio.playResearchComplete({ nowMs: 4000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());

    // Category mute isolates that category without muting others
    tacticalAudio.setCategoryMuted('cyber', true);
    assert.equal(tacticalAudio.playCyberEvent('scan', { nowMs: 5000 }), false);
    assert.equal(tacticalAudio.playMissileIntercept({ nowMs: 5000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());
    tacticalAudio.setCategoryMuted('cyber', false);
    assert.equal(tacticalAudio.playCyberEvent('scan', { nowMs: 5000 }), true);
    ctx.oscillators.forEach((o) => o.onended?.());

    // Master mute suppresses everything and preserves SH_AUDIO_PREFS_V1 schema
    tacticalAudio.setMuted(true);
    assert.equal(tacticalAudio.playPanelToggle(false, { nowMs: 6000 }), false);
    assert.equal(tacticalAudio.playCrisisAlert({ nowMs: 6000 }), false);
    assert.deepEqual(JSON.parse(saved.get('SH_AUDIO_PREFS_V1')), { muted: true, volume: 0.35 });
});
