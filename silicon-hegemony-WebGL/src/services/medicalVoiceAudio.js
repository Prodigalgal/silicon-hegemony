import { getAudioMasterOutput } from './audioMasterBus.js';
/* global process:readonly */
// Original non-verbal game voice assets. Loaded only once the user unlocks game sound.
const ROOT = (process.env.NEXT_PUBLIC_BASE_PATH ?? '') + '/audio/medical/';
const cues = Object.freeze({
    carePain: { clip: 'pain.wav', volume: .13 },
    careCall: { clip: 'call.wav', volume: .22 },
    careReply: { clip: 'reply.wav', volume: .17 },
});
const contexts = new WeakMap();
const mix = (a, b, t) => a + (b-a)*t;
const variation = seed => (Math.imul(seed || 1, 2654435761) >>> 28) % 3;

function mixFor(context) {
    let state = contexts.get(context);
    if (!state) {
        state = { buffers: new Map(), active: 0, loading: null };
        contexts.set(context,state);
    }
    return state;
}
export function primeMedicalVoices(context, fetcher = globalThis.fetch) {
    const state = mixFor(context);
    if (state.loading) return state.loading;
    if (!fetcher || typeof context.decodeAudioData !== 'function') return Promise.resolve([]);
    state.loading = Promise.allSettled(Object.entries(cues).map(async ([key, { clip }]) => {
        const response = await fetcher(ROOT + clip);
        if (!response.ok) throw new Error('Medical voice clip not available');
        state.buffers.set(key, await context.decodeAudioData(await response.arrayBuffer()));
        return key;
    }));
    return state.loading;
}

export function getMedicalVoiceSpatial(event, camera) {
    if (!camera?.position || !cues[event.kind]) return null;
    const dx = event.x-camera.position.x, dy = event.y-camera.position.y, dz = event.z-camera.position.z;
    const distance = Math.hypot(dx,dy,dz);
    if (!Number.isFinite(distance) || distance > 9.5) return null;
    const occlusion = Math.max(0,Math.min(1,event.occlusion || 0));
    const strength = 1/(1+(distance/3.7)**2);
    const right = camera.matrixWorld?.elements;
    return { distance, strength, gain:cues[event.kind].volume * strength * (1-.66*occlusion),
        cutoff:mix(850,4450,strength) * (1-.62*occlusion),
        pan:right ? Math.max(-.92,Math.min(.92,(dx*right[0]+dy*right[1]+dz*right[2])/Math.max(1.25,distance*.66))) : 0 };
}

export function playMedicalVoice(context, volume, event, camera, fallback) {
    const spatial = getMedicalVoiceSpatial(event,camera);
    if (!spatial || spatial.gain*volume<.003) return false;
    const state = mixFor(context);
    if (state.active >= 2) return false;
    const buffer = state.buffers.get(event.kind);
    if (!buffer) {
        void primeMedicalVoices(context);
        return fallback?.(context,volume*(1-.66*(event.occlusion||0)),event,camera) ?? false;
    }
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const pan = context.createStereoPanner?.();
    source.buffer = buffer;
    source.playbackRate.value = .92 + variation(event.seed) * .08;
    filter.type='lowpass';
    filter.frequency.value=spatial.cutoff;
    gain.gain.value=spatial.gain*volume;
    source.connect(filter); filter.connect(gain);
    if(pan) { pan.pan.value=spatial.pan; gain.connect(pan); pan.connect(getAudioMasterOutput(context)); }
    else gain.connect(getAudioMasterOutput(context));
    state.active++;
    source.onended = () => {
        state.active--;
        source.disconnect(); filter.disconnect(); gain.disconnect(); pan?.disconnect();
    };
    source.start();
    return true;
}
