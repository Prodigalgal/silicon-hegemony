import { getAudioMasterOutput } from './audioMasterBus.js';

const CONTACT_SOUNDS = Object.freeze({
    grit: { duration: 0.09, filter: 820, volume: 0.14 },
    rock: { duration: 0.12, filter: 1750, volume: 0.21 },
    stone: { duration: 0.25, filter: 960, volume: 0.34, body: 104 },
    metal: { duration: 0.14, filter: 3900, volume: 0.18, body: 570 },
    armorBlock: { duration: 0.11, filter: 4400, volume: 0.16, body: 760 },
    ricochet: { duration: 0.24, filter: 5200, volume: 0.24, body: 1240, pitchSweepTo: 420 },
    shieldBlock: { duration: 0.14, filter: 2850, volume: 0.20, body: 410, pitchSweepTo: 295 },
    splinter: { duration: 0.12, filter: 1760, volume: 0.20, body: 157 },
    droplet: { duration: 0.07, filter: 690, volume: 0.13 },
    water: { duration: 0.27, filter: 2460, volume: 0.20 },
    cargo: { duration: 0.18, filter: 650, volume: 0.23, body: 115 },
    carePain: { duration: 0.19, filter: 410, volume: 0.11, body: 188 },
    careCall: { duration: 0.31, filter: 500, volume: 0.16, body: 272 },
    careReply: { duration: 0.20, filter: 730, volume: 0.13, body: 345 },
    careRamp: { duration: 0.19, filter: 1040, volume: 0.16, body: 101 },
    collapse: { duration: 0.37, filter: 910, volume: 0.35, body: 66 },
    shell: { duration: 0.53, filter: 1220, volume: 0.48, body: 62 },
    rocket: { duration: 0.37, filter: 1750, volume: 0.40, body: 85 },
    grenade: { duration: 0.24, filter: 2220, volume: 0.31, body: 116 },
    mine: { duration: 0.40, filter: 910, volume: 0.41, body: 78 },
    missile: { duration: 0.66, filter: 1020, volume: 0.50, body: 51 },
    sam: { duration: 0.42, filter: 1580, volume: 0.35, body: 77 },
    flak: { duration: 0.20, filter: 2950, volume: 0.29, body: 146 },
});

export const CONTACT_SOUND_PROFILES = CONTACT_SOUNDS;

const MAX_TOTAL_VOICES = 12;
const MAX_LIGHT_VOICES = 6;
const DEFAULT_THROTTLE = Object.freeze({ minIntervalSec: 0.032, maxConcurrent: 4, salient: false });
const CONTACT_SOUND_THROTTLES = Object.freeze({
    armorBlock: Object.freeze({ minIntervalSec: 0.045, maxConcurrent: 3, salient: true }),
    ricochet: Object.freeze({ minIntervalSec: 0.055, maxConcurrent: 3, salient: true }),
    shieldBlock: Object.freeze({ minIntervalSec: 0.050, maxConcurrent: 3, salient: true }),
    grit: Object.freeze({ minIntervalSec: 0.035, maxConcurrent: 3, salient: false }),
    droplet: Object.freeze({ minIntervalSec: 0.035, maxConcurrent: 3, salient: false }),
    splinter: Object.freeze({ minIntervalSec: 0.035, maxConcurrent: 3, salient: false }),
    metal: Object.freeze({ minIntervalSec: 0.040, maxConcurrent: 3, salient: false }),
    rock: Object.freeze({ minIntervalSec: 0.035, maxConcurrent: 3, salient: false }),
    shell: Object.freeze({ minIntervalSec: 0.050, maxConcurrent: 4, salient: true }),
    rocket: Object.freeze({ minIntervalSec: 0.050, maxConcurrent: 4, salient: true }),
    missile: Object.freeze({ minIntervalSec: 0.060, maxConcurrent: 4, salient: true }),
    sam: Object.freeze({ minIntervalSec: 0.050, maxConcurrent: 4, salient: true }),
    flak: Object.freeze({ minIntervalSec: 0.045, maxConcurrent: 4, salient: true }),
    mine: Object.freeze({ minIntervalSec: 0.050, maxConcurrent: 4, salient: true }),
    grenade: Object.freeze({ minIntervalSec: 0.045, maxConcurrent: 4, salient: true }),
    collapse: Object.freeze({ minIntervalSec: 0.060, maxConcurrent: 3, salient: true }),
    carePain: Object.freeze({ minIntervalSec: 0.080, maxConcurrent: 2, salient: false }),
    careCall: Object.freeze({ minIntervalSec: 0.080, maxConcurrent: 2, salient: false }),
    careReply: Object.freeze({ minIntervalSec: 0.080, maxConcurrent: 2, salient: false }),
    careRamp: Object.freeze({ minIntervalSec: 0.080, maxConcurrent: 2, salient: false }),
});

const FILTER_Q_BY_KIND = Object.freeze({
    ricochet: 2.6,
    armorBlock: 2.1,
    shieldBlock: 1.65,
    metal: 1.8,
});

const mixers = new WeakMap();

function getMixer(context) {
    let mixer = mixers.get(context);
    if (mixer) return mixer;
    const sampleRate = Number.isFinite(context.sampleRate) && context.sampleRate > 0 ? context.sampleRate : 44100;
    const noise = context.createBuffer(1, sampleRate, sampleRate);
    const samples = noise.getChannelData(0);
    let seed = 2743;
    for (let i = 0; i < samples.length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        samples[i] = seed / 2147483648 - 1;
    }
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -18;
    limiter.knee.value = 14;
    limiter.ratio.value = 6;
    limiter.connect(getAudioMasterOutput(context));
    mixer = {
        noise,
        limiter,
        voices: 0,
        lightVoices: 0,
        voicesByKind: new Map(),
        lastPlayedByKind: new Map(),
        activeVoices: new Set(),
        throttledCount: 0,
    };
    mixers.set(context, mixer);
    return mixer;
}

export function stopContactSounds(context) {
    const mixer = context ? mixers.get(context) : null;
    if (!mixer) return 0;
    let stopped = 0;
    for (const stopVoice of [...mixer.activeVoices]) {
        stopVoice();
        stopped += 1;
    }
    return stopped;
}

export function getContactAudioStats(context) {
    const mixer = context ? mixers.get(context) : null;
    if (!mixer) return { voices: 0, lightVoices: 0, throttledCount: 0, voicesByKind: {} };
    return {
        voices: mixer.voices,
        lightVoices: mixer.lightVoices,
        throttledCount: mixer.throttledCount,
        voicesByKind: Object.fromEntries(mixer.voicesByKind),
    };
}

export function playContactSound(context, volume, event, camera) {
    if (!context || !event || !camera?.position) return false;
    const { kind, power = 1, x, y, z, seed, paused = false, muted = false } = event;
    const style = CONTACT_SOUNDS[kind];
    if (!style || paused || muted) return false;
    if (typeof context.state === 'string' && context.state !== 'running') return false;
    if (!Number.isFinite(volume) || volume <= 0.001) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;

    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const distance = Math.hypot(dx, dy, dz);
    const safePower = Number.isFinite(power) ? power : 1;
    const throttle = CONTACT_SOUND_THROTTLES[kind] ?? DEFAULT_THROTTLE;
    const strong = style.volume >= 0.27 || safePower > 1.35;
    const salient = strong || throttle.salient;
    const range = strong ? 19 : (kind === 'ricochet' ? 9.5 : (kind === 'armorBlock' || kind === 'shieldBlock' ? 7.5 : 5.0));
    const attenuation = 1 / (1 + (distance / range) ** 2);
    const peak = volume * style.volume * attenuation * Math.min(1.45, Math.max(0.24, safePower));
    if (peak < 0.003) return false;

    const mixer = getMixer(context);
    const start = Number.isFinite(context.currentTime) ? context.currentTime : 0;
    const lastPlayedAt = mixer.lastPlayedByKind.get(kind);
    const kindVoices = mixer.voicesByKind.get(kind) || 0;
    if (
        (lastPlayedAt !== undefined && start >= lastPlayedAt && (start - lastPlayedAt) < throttle.minIntervalSec)
        || kindVoices >= throttle.maxConcurrent
        || mixer.voices >= MAX_TOTAL_VOICES
        || (!salient && mixer.lightVoices >= MAX_LIGHT_VOICES)
    ) {
        mixer.throttledCount += 1;
        return false;
    }

    const variation = ((Math.imul(seed || 1, 0x9e3779b1) >>> 0) % 1024) / 1024;
    const pitch = 0.88 + variation * 0.24;
    const duration = style.duration * (0.92 + variation * 0.16);
    const end = start + duration;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.linearRampToValueAtTime(peak, start + Math.min(0.010, duration * 0.16));
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    let pan;
    if (context.createStereoPanner && camera.matrixWorld?.elements) {
        const right = camera.matrixWorld.elements;
        pan = context.createStereoPanner();
        pan.pan.value = Math.max(-0.94, Math.min(0.94, (dx * right[0] + dy * right[1] + dz * right[2]) / Math.max(2.5, distance * 0.65)));
        envelope.connect(pan);
        pan.connect(mixer.limiter);
    } else {
        envelope.connect(mixer.limiter);
    }

    const source = context.createBufferSource();
    source.buffer = mixer.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(style.filter * pitch * (0.48 + attenuation * 0.52), start);
    filter.Q.value = FILTER_Q_BY_KIND[kind] ?? 0.45;
    source.connect(filter);
    filter.connect(envelope);

    let body = null;
    let bodyGain = null;
    if (style.body) {
        body = context.createOscillator();
        bodyGain = context.createGain();
        body.type = 'sine';
        body.frequency.setValueAtTime(style.body * pitch, start);
        const endFreq = (style.pitchSweepTo ?? (style.body * 0.68)) * pitch;
        body.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), end);
        bodyGain.gain.value = strong ? 0.45 : (salient ? 0.34 : 0.25);
        body.connect(bodyGain);
        bodyGain.connect(envelope);
    }

    mixer.lastPlayedByKind.set(kind, start);
    mixer.voices += 1;
    mixer.voicesByKind.set(kind, kindVoices + 1);
    if (!salient) mixer.lightVoices += 1;

    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        mixer.activeVoices.delete(stopVoice);
        mixer.voices = Math.max(0, mixer.voices - 1);
        const rem = Math.max(0, (mixer.voicesByKind.get(kind) || 1) - 1);
        if (rem === 0) mixer.voicesByKind.delete(kind);
        else mixer.voicesByKind.set(kind, rem);
        if (!salient) mixer.lightVoices = Math.max(0, mixer.lightVoices - 1);
        try { source.disconnect(); } catch { /* already disconnected */ }
        try { filter.disconnect(); } catch { /* already disconnected */ }
        try { envelope.disconnect(); } catch { /* already disconnected */ }
        try { pan?.disconnect(); } catch { /* already disconnected */ }
        try { body?.disconnect(); } catch { /* already disconnected */ }
        try { bodyGain?.disconnect(); } catch { /* already disconnected */ }
    };
    const stopVoice = () => {
        const stopAt = Number.isFinite(context.currentTime) ? context.currentTime : start;
        try { source.stop(stopAt); } catch { /* already ended */ }
        try { body?.stop(stopAt); } catch { /* already ended */ }
        cleanup();
    };
    mixer.activeVoices.add(stopVoice);
    source.onended = cleanup;

    source.start(start, variation * 0.22);
    source.stop(end);
    if (body) {
        body.start(start);
        body.stop(end);
    }
    return true;
}
