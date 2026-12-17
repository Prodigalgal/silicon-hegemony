import { CIVIC_SOUND_PROFILES } from './civicSoundProfiles.js';
/**
 * Zero-dependency Web Audio synthesizer for crisp tactical war-room UI/game-feel SFX.
 * Safe in SSR and Node test runners (gracefully no-ops when AudioContext is unavailable).
 */

import { playContactSound } from './impactAudio.js';
import { playMedicalVoice, primeMedicalVoices } from './medicalVoiceAudio.js';
import { getAudioMasterOutput, setAudioMasterGain } from './audioMasterBus.js';

const AUDIO_STORAGE_KEY = 'SH_AUDIO_PREFS_V1';

const prefsState = {
    muted: false,
    volume: 0.35,
    loaded: false,
};

let sharedAudioCtx = null;
let unlockPromise = null;
let waitingUiTone = null;
const activeTones = new Set();
const MAX_SIMULTANEOUS_TONES = 8;
let lastDenialAt = -Infinity;

function applyMasterPrefs() {
    if (sharedAudioCtx && sharedAudioCtx.state!=='closed') {
        setAudioMasterGain(sharedAudioCtx,prefsState.muted?0:prefsState.volume);
    }
    if (prefsState.muted || prefsState.volume<=.001) {
        waitingUiTone=null;
        for(const stop of activeTones)stop();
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
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            prefsState.muted = Boolean(parsed.muted);
            prefsState.volume = clampVolume(parsed.volume);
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

function getAudioContext(allowUnlock) {
    if (typeof window === 'undefined') return null;
    if (!sharedAudioCtx || sharedAudioCtx.state==='closed') {
        if (!allowUnlock) return null;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        try {
            sharedAudioCtx = new AudioCtx();
            unlockPromise=null;
            waitingUiTone=null;
            applyMasterPrefs();
        } catch {
            sharedAudioCtx = null;
            return null;
        }
    }
    return sharedAudioCtx;
}

function requestUiUnlock(ctx) {
    if (unlockPromise || typeof ctx.resume!=='function') return;
    try {
        const promise=Promise.resolve(ctx.resume()).then(()=>{
            if(sharedAudioCtx!==ctx)return;
            const queued=waitingUiTone;
            waitingUiTone=null;
            if(ctx.state!=='running') return;
            void primeMedicalVoices(ctx);
            if(queued && Date.now()-queued.receivedAt<180) playTone({...queued.options,allowUnlock:false});
        }).catch(()=>{
            if(sharedAudioCtx===ctx) waitingUiTone=null;
        }).finally(()=>{
            if(unlockPromise===promise) unlockPromise=null;
        });
        unlockPromise=promise;
    } catch { waitingUiTone=null; }
}

function playTone(options={}) {
    const {
        freq=520,endFreq=null,durationSec=.05,type='triangle',gainPeak=.08,
        delaySec=0,allowUnlock=true,
    }=options;
    loadPrefsOnce();
    if(prefsState.muted || prefsState.volume<=.001 || !(gainPeak>0)) return false;
    const ctx=getAudioContext(allowUnlock);
    if(!ctx)return false;
    if(ctx.state!=='running'){
        if(allowUnlock){
            // Never retain a queue of simulation cues behind browser autoplay.
            waitingUiTone={options,receivedAt:Date.now()};
            requestUiUnlock(ctx);
        }
        return false;
    }
    if(allowUnlock) void primeMedicalVoices(ctx);
    if(activeTones.size>=MAX_SIMULTANEOUS_TONES)return false;

    let osc,gain,stop;
    const clean=()=>{
        if(stop)activeTones.delete(stop);
        try { osc?.disconnect(); gain?.disconnect(); } catch { /* already disconnected */ }
    };
    try {
        const startAt=ctx.currentTime+delaySec;
        osc=ctx.createOscillator();
        gain=ctx.createGain();
        osc.type=type;
        osc.frequency.setValueAtTime(freq,startAt);
        if(endFreq && endFreq!==freq){
            osc.frequency.exponentialRampToValueAtTime(Math.max(40,endFreq),startAt+durationSec);
        }
        gain.gain.setValueAtTime(.0001,startAt);
        gain.gain.linearRampToValueAtTime(Math.max(.001,gainPeak),startAt+Math.min(.01,durationSec*.25));
        gain.gain.exponentialRampToValueAtTime(.0001,startAt+durationSec);
        osc.connect(gain);
        gain.connect(getAudioMasterOutput(ctx));
        stop=()=>{
            try {osc.stop(ctx.currentTime);} catch { /* voice already ended */ }
            clean();
        };
        osc.onended=clean;
        activeTones.add(stop);
        osc.start(startAt);
        osc.stop(startAt+durationSec+.01);
        return true;
    } catch {
        clean();
        return false;
    }
}

export const tacticalAudio = {
    getPrefs() {
        loadPrefsOnce();
        return { muted: prefsState.muted, volume: prefsState.volume };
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

    playClick() {
        return playTone({ freq: 620, endFreq: 420, durationSec: 0.036, type: 'triangle', gainPeak: 0.09 });
    },

    playTab() {
        return playTone({ freq: 480, endFreq: 690, durationSec: 0.048, type: 'sine', gainPeak: 0.08 });
    },

    playSelect() {
        return playTone({ freq: 540, endFreq: 810, durationSec: 0.055, type: 'triangle', gainPeak: 0.10 });
    },

    playOrder() {
        const a = playTone({ freq: 520, endFreq: 660, durationSec: 0.055, type: 'triangle', gainPeak: 0.11, delaySec: 0 });
        const b = playTone({ freq: 780, endFreq: 980, durationSec: 0.08, type: 'sine', gainPeak: 0.12, delaySec: 0.055 });
        return a || b;
    },

    playCivicDenial() {
        const now=Date.now();
        if(now-lastDenialAt<90)return false;
        const started=playTone({freq:365,endFreq:285,durationSec:.075,type:'sine',gainPeak:.074});
        if(started)lastDenialAt=now;
        return started;
    },

    playPause(isPaused) {
        return isPaused
            ? playTone({ freq: 440, endFreq: 260, durationSec: 0.09, type: 'sine', gainPeak: 0.11 })
            : playTone({ freq: 340, endFreq: 560, durationSec: 0.09, type: 'sine', gainPeak: 0.11 });
    },

    playAlert() {
        const a = playTone({ freq: 320, endFreq: 210, durationSec: 0.10, type: 'sawtooth', gainPeak: 0.07, delaySec: 0 });
        const b = playTone({ freq: 460, endFreq: 310, durationSec: 0.11, type: 'triangle', gainPeak: 0.08, delaySec: 0.09 });
        return a || b;
    },

    playCivicCue(kind, strength = 1) {
        if (!Object.hasOwn(CIVIC_SOUND_PROFILES, kind)) return false;
        return playTone({ ...CIVIC_SOUND_PROFILES[kind], allowUnlock:false,
            gainPeak: .10 * Math.min(1, Math.max(0, Number(strength) || 0)) });
    },

    playMedicalVoice(event, camera) {
        loadPrefsOnce();
        if (prefsState.muted || prefsState.volume <= 0.001 || sharedAudioCtx?.state !== 'running') return false;
        return playMedicalVoice(sharedAudioCtx, 1, event, camera, playContactSound);
    },

    playImpact(event, camera) {
        loadPrefsOnce();
        // The existing UI interaction has to unlock the shared context first.
        if (prefsState.muted || prefsState.volume <= 0.001 || sharedAudioCtx?.state !== 'running') return false;
        return playContactSound(sharedAudioCtx, 1, event, camera);
    },
};
