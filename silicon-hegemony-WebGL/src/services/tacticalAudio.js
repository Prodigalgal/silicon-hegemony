import { CIVIC_SOUND_PROFILES } from './civicSoundProfiles.js';
/**
 * Zero-dependency Web Audio synthesizer for crisp tactical war-room UI and world-event SFX.
 * Organized into 6 categories (ui, action, combat, cyber, system, crisis) with master volume,
 * mute, pause gating, per-cue throttling, concurrent voice caps, and zero pre-interaction backlog.
 * Safe in SSR and Node test runners (gracefully no-ops when AudioContext is unavailable).
 */

import { playContactSound } from './impactAudio.js';
import { playMedicalVoice, primeMedicalVoices } from './medicalVoiceAudio.js';
import {
    AUDIO_CATEGORIES,
    DEFAULT_AUDIO_CATEGORY_GAINS,
    clampAudioGain,
    getAudioMasterOutput,
    isAudioCategory,
    setAudioCategoryGain,
    setAudioMasterGain,
} from './audioMasterBus.js';

const AUDIO_STORAGE_KEY = 'SH_AUDIO_PREFS_V1';
const CATEGORY_STORAGE_KEY = 'SH_AUDIO_CATEGORY_PREFS_V1';
const MAX_SIMULTANEOUS_TONES = 8;

const step = (freq, endFreq, durationSec, type, gainPeak, delaySec = 0) => Object.freeze({
    freq,
    endFreq,
    durationSec,
    type,
    gainPeak,
    delaySec,
});

export const TACTICAL_SOUND_CATALOG = Object.freeze({
    // UI interactions (always user-initiated, allowed while paused)
    click: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 0,
        tones: Object.freeze([step(620, 420, 0.036, 'triangle', 0.09)]),
    }),
    tab: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 35,
        tones: Object.freeze([step(480, 690, 0.048, 'sine', 0.08)]),
    }),
    select: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 40,
        tones: Object.freeze([step(540, 810, 0.055, 'triangle', 0.1)]),
    }),
    panel_open: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 60,
        tones: Object.freeze([
            step(390, 540, 0.045, 'sine', 0.065, 0),
            step(560, 740, 0.05, 'triangle', 0.06, 0.038),
        ]),
    }),
    panel_close: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 60,
        tones: Object.freeze([step(560, 340, 0.055, 'sine', 0.065)]),
    }),
    map_mode: Object.freeze({
        category: 'ui',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 60,
        tones: Object.freeze([
            step(420, 640, 0.042, 'sine', 0.075, 0),
            step(640, 820, 0.052, 'triangle', 0.07, 0.04),
        ]),
    }),

    // Player command actions
    order: Object.freeze({
        category: 'action',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 50,
        tones: Object.freeze([
            step(520, 660, 0.055, 'triangle', 0.11, 0),
            step(780, 980, 0.08, 'sine', 0.12, 0.055),
        ]),
    }),
    build: Object.freeze({
        category: 'action',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 70,
        tones: Object.freeze([
            step(340, 480, 0.06, 'triangle', 0.095, 0),
            step(480, 620, 0.07, 'sine', 0.09, 0.052),
        ]),
    }),
    denial: Object.freeze({
        category: 'action',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 90,
        tones: Object.freeze([step(365, 285, 0.075, 'sine', 0.074)]),
    }),

    // Combat & strategic weapons (world events: never unlock autoplay, suppressed when paused)
    missile_launch: Object.freeze({
        category: 'combat',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 180,
        tones: Object.freeze([
            step(160, 420, 0.14, 'sawtooth', 0.075, 0),
            step(320, 680, 0.12, 'triangle', 0.08, 0.055),
        ]),
    }),
    missile_intercept: Object.freeze({
        category: 'combat',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 160,
        tones: Object.freeze([
            step(980, 1480, 0.065, 'triangle', 0.085, 0),
            step(620, 220, 0.095, 'square', 0.06, 0.055),
        ]),
    }),
    strategic_impact: Object.freeze({
        category: 'combat',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 220,
        tones: Object.freeze([
            step(150, 52, 0.19, 'sawtooth', 0.09, 0),
            step(260, 80, 0.16, 'triangle', 0.08, 0.035),
        ]),
    }),
    alert: Object.freeze({
        category: 'combat',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 160,
        tones: Object.freeze([
            step(320, 210, 0.1, 'sawtooth', 0.07, 0),
            step(460, 310, 0.11, 'triangle', 0.08, 0.09),
        ]),
    }),

    // Cyber & electronic warfare
    cyber_attack: Object.freeze({
        category: 'cyber',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 200,
        tones: Object.freeze([
            step(1120, 560, 0.05, 'square', 0.055, 0),
            step(840, 1320, 0.055, 'sawtooth', 0.05, 0.048),
            step(680, 320, 0.07, 'square', 0.05, 0.095),
        ]),
    }),
    cyber_decoy: Object.freeze({
        category: 'cyber',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 200,
        tones: Object.freeze([
            step(740, 1040, 0.07, 'sine', 0.07, 0),
            step(1040, 620, 0.08, 'triangle', 0.065, 0.065),
        ]),
    }),
    cyber_scan: Object.freeze({
        category: 'cyber',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 180,
        tones: Object.freeze([step(660, 1180, 0.095, 'sine', 0.07)]),
    }),

    // System cues
    pause_on: Object.freeze({
        category: 'system',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 40,
        tones: Object.freeze([step(440, 260, 0.09, 'sine', 0.11)]),
    }),
    pause_off: Object.freeze({
        category: 'system',
        allowUnlock: true,
        pauseSensitive: false,
        cooldownMs: 40,
        tones: Object.freeze([step(340, 560, 0.09, 'sine', 0.11)]),
    }),
    turn_advance: Object.freeze({
        category: 'system',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 240,
        tones: Object.freeze([step(580, 740, 0.065, 'sine', 0.07)]),
    }),
    research_complete: Object.freeze({
        category: 'system',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 240,
        tones: Object.freeze([
            step(523, 659, 0.07, 'sine', 0.08, 0),
            step(659, 784, 0.075, 'sine', 0.085, 0.06),
            step(784, 1046, 0.11, 'sine', 0.09, 0.12),
        ]),
    }),

    // Crisis & diplomacy escalation/de-escalation
    war_declared: Object.freeze({
        category: 'crisis',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 260,
        tones: Object.freeze([
            step(293, 220, 0.13, 'sawtooth', 0.08, 0),
            step(220, 147, 0.17, 'sawtooth', 0.085, 0.11),
        ]),
    }),
    ceasefire: Object.freeze({
        category: 'crisis',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 260,
        tones: Object.freeze([
            step(440, 554, 0.09, 'sine', 0.08, 0),
            step(554, 659, 0.13, 'sine', 0.085, 0.085),
        ]),
    }),
    alliance: Object.freeze({
        category: 'crisis',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 260,
        tones: Object.freeze([
            step(440, 587, 0.085, 'triangle', 0.08, 0),
            step(587, 880, 0.13, 'sine', 0.085, 0.08),
        ]),
    }),
    sanctions: Object.freeze({
        category: 'crisis',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 240,
        tones: Object.freeze([
            step(390, 310, 0.075, 'triangle', 0.075, 0),
            step(310, 260, 0.09, 'triangle', 0.075, 0.085),
        ]),
    }),
    crisis_alert: Object.freeze({
        category: 'crisis',
        allowUnlock: false,
        pauseSensitive: true,
        cooldownMs: 320,
        tones: Object.freeze([
            step(520, 380, 0.11, 'sawtooth', 0.075, 0),
            step(520, 350, 0.13, 'sawtooth', 0.08, 0.12),
        ]),
    }),
});

const CIVIC_CUE_CATEGORIES = Object.freeze({
    construction: 'action',
    upgrade: 'action',
    delivery: 'system',
    civicResearch: 'system',
    civicTrade: 'system',
    civicShortage: 'crisis',
});

function createDefaultCategoryPrefs() {
    const map = {};
    for (const category of AUDIO_CATEGORIES) {
        map[category] = { muted: false, volume: DEFAULT_AUDIO_CATEGORY_GAINS[category] };
    }
    return map;
}

const prefsState = {
    muted: false,
    volume: 0.35,
    loaded: false,
    paused: false,
    categories: createDefaultCategoryPrefs(),
};

let sharedAudioCtx = null;
let unlockPromise = null;
let waitingUiTone = null;
const activeTones = new Set();
const lastPlayedByKey = new Map();

function applyMasterPrefs() {
    if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
        setAudioMasterGain(sharedAudioCtx, prefsState.muted ? 0 : prefsState.volume);
        for (const category of AUDIO_CATEGORIES) {
            const catPref = prefsState.categories[category];
            setAudioCategoryGain(sharedAudioCtx, category, catPref?.muted ? 0 : (catPref?.volume ?? 1));
        }
    }
    if (prefsState.muted || prefsState.volume <= 0.001) {
        waitingUiTone = null;
        for (const stop of activeTones) stop();
    }
}

function clampVolume(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0.35;
    return Math.max(0, Math.min(1, num));
}

function loadPrefsOnce() {
    if (prefsState.loaded || typeof window === 'undefined') {
        return;
    }
    prefsState.loaded = true;
    try {
        const raw = window.localStorage?.getItem(AUDIO_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                prefsState.muted = Boolean(parsed.muted);
                prefsState.volume = clampVolume(parsed.volume);
            }
        }
        const rawCat = window.localStorage?.getItem(CATEGORY_STORAGE_KEY);
        if (rawCat) {
            const parsedCat = JSON.parse(rawCat);
            if (parsedCat && typeof parsedCat === 'object') {
                for (const category of AUDIO_CATEGORIES) {
                    const entry = parsedCat[category];
                    if (entry && typeof entry === 'object') {
                        prefsState.categories[category] = {
                            muted: Boolean(entry.muted),
                            volume: clampAudioGain(entry.volume, DEFAULT_AUDIO_CATEGORY_GAINS[category]),
                        };
                    }
                }
            }
        }
    } catch {
        // Ignore storage read failures in private mode
    }
}

function persistPrefs() {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage?.setItem(
            AUDIO_STORAGE_KEY,
            JSON.stringify({ muted: prefsState.muted, volume: prefsState.volume }),
        );
    } catch {
        // Ignore quota/storage failures
    }
}

function persistCategoryPrefs() {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage?.setItem(
            CATEGORY_STORAGE_KEY,
            JSON.stringify(prefsState.categories),
        );
    } catch {
        // Ignore quota/storage failures
    }
}

function getCategoryScale(category) {
    if (!isAudioCategory(category)) return 1;
    const cat = prefsState.categories[category];
    if (!cat || cat.muted) return 0;
    return clampAudioGain(cat.volume, 1);
}

function getAudioContext(allowUnlock) {
    if (typeof window === 'undefined') return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        if (!allowUnlock) return null;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        try {
            sharedAudioCtx = new AudioCtx();
            unlockPromise = null;
            waitingUiTone = null;
            applyMasterPrefs();
        } catch {
            sharedAudioCtx = null;
            return null;
        }
    }
    return sharedAudioCtx;
}

function requestUiUnlock(ctx) {
    if (unlockPromise || typeof ctx.resume !== 'function') return;
    try {
        const promise = Promise.resolve(ctx.resume()).then(() => {
            if (sharedAudioCtx !== ctx) return;
            const queued = waitingUiTone;
            waitingUiTone = null;
            if (ctx.state !== 'running') return;
            void primeMedicalVoices(ctx);
            if (queued && Date.now() - queued.receivedAt < 180) {
                playTone({ ...queued.options, allowUnlock: false });
            }
        }).catch(() => {
            if (sharedAudioCtx === ctx) waitingUiTone = null;
        }).finally(() => {
            if (unlockPromise === promise) unlockPromise = null;
        });
        unlockPromise = promise;
    } catch {
        waitingUiTone = null;
    }
}

function playTone(options = {}) {
    const {
        freq = 520,
        endFreq = null,
        durationSec = 0.05,
        type = 'triangle',
        gainPeak = 0.08,
        delaySec = 0,
        allowUnlock = true,
        category = 'ui',
        pauseSensitive = false,
    } = options;
    loadPrefsOnce();
    if (pauseSensitive && prefsState.paused) return false;
    const categoryScale = getCategoryScale(category);
    const effectiveGain = gainPeak * categoryScale;
    if (prefsState.muted || prefsState.volume <= 0.001 || !(effectiveGain > 0)) return false;
    const ctx = getAudioContext(allowUnlock);
    if (!ctx) return false;
    if (ctx.state !== 'running') {
        if (allowUnlock) {
            // Never retain a queue of simulation cues behind browser autoplay.
            waitingUiTone = { options: { ...options, category, pauseSensitive }, receivedAt: Date.now() };
            requestUiUnlock(ctx);
        }
        return false;
    }
    if (allowUnlock) void primeMedicalVoices(ctx);
    if (activeTones.size >= MAX_SIMULTANEOUS_TONES) return false;

    let osc;
    let gain;
    let stop;
    const clean = () => {
        if (stop) activeTones.delete(stop);
        try {
            osc?.disconnect();
            gain?.disconnect();
        } catch { /* already disconnected */ }
    };
    try {
        const startAt = ctx.currentTime + delaySec;
        osc = ctx.createOscillator();
        gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, startAt);
        if (endFreq && endFreq !== freq) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startAt + durationSec);
        }
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.linearRampToValueAtTime(Math.max(0.001, effectiveGain), startAt + Math.min(0.01, durationSec * 0.25));
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);
        osc.connect(gain);
        gain.connect(getAudioMasterOutput(ctx));
        stop = () => {
            try {
                osc.stop(ctx.currentTime);
            } catch { /* voice already ended */ }
            clean();
        };
        osc.onended = clean;
        activeTones.add(stop);
        osc.start(startAt);
        osc.stop(startAt + durationSec + 0.01);
        return true;
    } catch {
        clean();
        return false;
    }
}

function playCatalogCue(cueId, options = {}) {
    const spec = TACTICAL_SOUND_CATALOG[cueId];
    if (!spec) return false;

    const category = spec.category;
    const allowUnlock = options.allowUnlock !== undefined ? Boolean(options.allowUnlock) : spec.allowUnlock;
    const pauseSensitive = options.pauseSensitive !== undefined ? Boolean(options.pauseSensitive) : spec.pauseSensitive;
    const strength = options.strength !== undefined
        ? Math.min(1, Math.max(0, Number(options.strength) || 0))
        : 1;
    const cooldownMs = Number.isFinite(options.cooldownMs) ? Math.max(0, options.cooldownMs) : spec.cooldownMs;
    const throttleKey = options.throttleKey || cueId;
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

    if (pauseSensitive && prefsState.paused) return false;
    if (cooldownMs > 0) {
        const last = lastPlayedByKey.get(throttleKey) ?? -Infinity;
        if (nowMs - last < cooldownMs) return false;
    }

    let started = false;
    for (const toneSpec of spec.tones) {
        const ok = playTone({
            ...toneSpec,
            gainPeak: toneSpec.gainPeak * strength,
            allowUnlock,
            category,
            pauseSensitive,
        });
        if (ok) started = true;
    }
    if (started && cooldownMs > 0) {
        lastPlayedByKey.set(throttleKey, nowMs);
    }
    return started;
}

export const tacticalAudio = {
    getCategories() {
        return AUDIO_CATEGORIES;
    },

    getPrefs() {
        loadPrefsOnce();
        return { muted: prefsState.muted, volume: prefsState.volume };
    },

    getCategoryPrefs() {
        loadPrefsOnce();
        const copy = {};
        for (const category of AUDIO_CATEGORIES) {
            copy[category] = { ...prefsState.categories[category] };
        }
        return copy;
    },

    setMuted(muted) {
        loadPrefsOnce();
        prefsState.muted = Boolean(muted);
        applyMasterPrefs();
        persistPrefs();
        return this.getPrefs();
    },

    setVolume(volume) {
        loadPrefsOnce();
        prefsState.volume = clampVolume(volume);
        applyMasterPrefs();
        persistPrefs();
        return this.getPrefs();
    },

    toggleMuted() {
        loadPrefsOnce();
        prefsState.muted = !prefsState.muted;
        applyMasterPrefs();
        persistPrefs();
        return this.getPrefs();
    },

    setCategoryVolume(category, volume) {
        loadPrefsOnce();
        if (!isAudioCategory(category)) return this.getCategoryPrefs();
        const next = clampAudioGain(volume, DEFAULT_AUDIO_CATEGORY_GAINS[category]);
        prefsState.categories[category] = {
            ...prefsState.categories[category],
            volume: next,
        };
        applyMasterPrefs();
        persistCategoryPrefs();
        return this.getCategoryPrefs();
    },

    setCategoryMuted(category, muted) {
        loadPrefsOnce();
        if (!isAudioCategory(category)) return this.getCategoryPrefs();
        prefsState.categories[category] = {
            ...prefsState.categories[category],
            muted: Boolean(muted),
        };
        applyMasterPrefs();
        persistCategoryPrefs();
        return this.getCategoryPrefs();
    },

    setPaused(paused) {
        prefsState.paused = Boolean(paused);
        return prefsState.paused;
    },

    isPaused() {
        return prefsState.paused;
    },

    resetThrottleState() {
        lastPlayedByKey.clear();
    },

    playCue(cueId, options = {}) {
        return playCatalogCue(cueId, options);
    },

    // UI cues
    playClick(options = {}) {
        return playCatalogCue('click', options);
    },

    playTab(options = {}) {
        return playCatalogCue('tab', options);
    },

    playSelect(options = {}) {
        return playCatalogCue('select', options);
    },

    playPanelToggle(isOpen = true, options = {}) {
        return playCatalogCue(isOpen ? 'panel_open' : 'panel_close', options);
    },

    playMapMode(modeKey = 'default', options = {}) {
        return playCatalogCue('map_mode', { ...options, throttleKey: `map_mode:${modeKey}` });
    },

    // Action cues
    playOrder(options = {}) {
        return playCatalogCue('order', options);
    },

    playBuild(options = {}) {
        return playCatalogCue('build', options);
    },

    playCivicDenial(options = {}) {
        return playCatalogCue('denial', options);
    },

    // System cues
    playPause(isPaused, options = {}) {
        return playCatalogCue(isPaused ? 'pause_on' : 'pause_off', options);
    },

    playTurnAdvance(options = {}) {
        return playCatalogCue('turn_advance', options);
    },

    playResearchComplete(options = {}) {
        return playCatalogCue('research_complete', options);
    },

    // Combat & strategic weapons cues
    playAlert(options = {}) {
        return playCatalogCue('alert', options);
    },

    playMissileLaunch(options = {}) {
        return playCatalogCue('missile_launch', options);
    },

    playMissileIntercept(options = {}) {
        return playCatalogCue('missile_intercept', options);
    },

    playStrategicImpact(options = {}) {
        return playCatalogCue('strategic_impact', options);
    },

    // Diplomacy & crisis cues
    playDiplomacyEvent(kind = 'war', options = {}) {
        const normalized = String(kind || '').toLowerCase();
        const cueId = normalized === 'ceasefire'
            ? 'ceasefire'
            : normalized === 'alliance' || normalized === 'ally'
                ? 'alliance'
                : normalized === 'sanctions' || normalized === 'sanction'
                    ? 'sanctions'
                    : 'war_declared';
        return playCatalogCue(cueId, { ...options, throttleKey: `diplomacy:${cueId}` });
    },

    playCyberEvent(kind = 'attack', options = {}) {
        const normalized = String(kind || '').toLowerCase();
        const cueId = normalized === 'decoy' || normalized === 'cognitive_decoy'
            ? 'cyber_decoy'
            : normalized === 'scan' || normalized === 'recon'
                ? 'cyber_scan'
                : 'cyber_attack';
        return playCatalogCue(cueId, { ...options, throttleKey: `cyber:${cueId}` });
    },

    playCrisisAlert(options = {}) {
        return playCatalogCue('crisis_alert', options);
    },

    // Civic world events
    playCivicCue(kind, strength = 1, options = {}) {
        if (!Object.hasOwn(CIVIC_SOUND_PROFILES, kind)) return false;
        const category = CIVIC_CUE_CATEGORIES[kind] ?? 'system';
        return playTone({
            ...CIVIC_SOUND_PROFILES[kind],
            allowUnlock: false,
            pauseSensitive: true,
            category,
            gainPeak: 0.1 * Math.min(1, Math.max(0, Number(strength) || 0)),
            ...options,
        });
    },

    playMedicalVoice(event, camera) {
        loadPrefsOnce();
        if (prefsState.paused || prefsState.muted || prefsState.volume <= 0.001 || sharedAudioCtx?.state !== 'running') {
            return false;
        }
        const catScale = getCategoryScale('system');
        if (catScale <= 0.001) return false;
        return playMedicalVoice(sharedAudioCtx, catScale, event, camera, playContactSound);
    },

    playImpact(event, camera) {
        loadPrefsOnce();
        // The existing UI interaction has to unlock the shared context first.
        if (prefsState.paused || prefsState.muted || prefsState.volume <= 0.001 || sharedAudioCtx?.state !== 'running') {
            return false;
        }
        const catScale = getCategoryScale('combat');
        if (catScale <= 0.001) return false;
        return playContactSound(sharedAudioCtx, catScale, event, camera);
    },
};
