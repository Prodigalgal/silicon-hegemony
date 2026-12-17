import { getAudioMasterOutput } from './audioMasterBus.js';
const CONTACT_SOUNDS = Object.freeze({
    grit: { duration: 0.09, filter: 820, volume: 0.14 },
    rock: { duration: 0.12, filter: 1750, volume: 0.21 },
    stone: { duration: 0.25, filter: 960, volume: 0.34, body: 104 },
    metal: { duration: 0.14, filter: 3900, volume: 0.18, body: 570 },
    armorBlock: { duration: 0.11, filter: 4400, volume: 0.16, body: 760 },
    ricochet: { duration: 0.24, filter: 5200, volume: 0.24, body: 1240, pitchSweepTo: 420 },
    splinter: { duration: 0.12, filter: 1760, volume: 0.20, body: 157 },
    droplet: { duration: 0.07, filter: 690, volume: 0.13 },
    water: { duration: 0.27, filter: 2460, volume: 0.20 },
    cargo: { duration: 0.18, filter: 650, volume: 0.23, body: 115 },
    carePain: { duration: 0.19, filter:410, volume:0.11, body:188 },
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

const mixers = new WeakMap();

function getMixer(context) {
    let mixer = mixers.get(context);
    if (mixer) return mixer;
    const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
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
    mixer = { noise, limiter, voices: 0, lightVoices: 0 };
    mixers.set(context, mixer);
    return mixer;
}

export function playContactSound(context, volume, { kind, power, x, y, z, seed }, camera) {
    const style = CONTACT_SOUNDS[kind];
    if (!style || !camera?.position) return false;
    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const distance = Math.hypot(dx, dy, dz);
    const strong = style.volume >= 0.27 || power > 1.35;
    const range = strong ? 19 : 5.0;
    const attenuation = 1 / (1 + (distance / range) ** 2);
    const peak = volume * style.volume * attenuation * Math.min(1.45, Math.max(0.24, power));
    if (peak < 0.003) return false;

    const mixer = getMixer(context);
    if (mixer.voices >= 12 || (!strong && mixer.lightVoices >= 6)) return false;
    const variation = ((Math.imul(seed || 1, 0x9e3779b1) >>> 0) % 1024) / 1024;
    const pitch = 0.88 + variation * 0.24;
    const start = context.currentTime;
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
    filter.Q.value = kind === 'metal' ? 1.8 : 0.45;
    source.connect(filter);
    filter.connect(envelope);
    mixer.voices += 1;
    if (!strong) mixer.lightVoices += 1;
    source.onended = () => {
        mixer.voices -= 1;
        if (!strong) mixer.lightVoices -= 1;
        source.disconnect();
        filter.disconnect();
        envelope.disconnect();
        pan?.disconnect();
    };
    source.start(start, variation * 0.22);
    source.stop(end);

    if (style.body) {
        const body = context.createOscillator();
        const bodyGain = context.createGain();
        body.type = 'sine';
        body.frequency.setValueAtTime(style.body * pitch, start);
        const endFreq = (style.pitchSweepTo ?? (style.body * 0.68)) * pitch;
        body.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), end);
        bodyGain.gain.value = strong ? 0.45 : 0.25;
        body.connect(bodyGain);
        bodyGain.connect(envelope);
        body.start(start);
        body.stop(end);
    }
    return true;
}
