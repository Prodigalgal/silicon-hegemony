// Original, in-game non-verbal character calls; no recordings or network voices.
// Scale and deadlines belong to audio time. Nothing here advances the simulation.
const SAMPLE_RATE = 16000;
const vowels = {
    open: [690, 1310, 2660],
    narrow: [365, 1950, 2590],
    closed: [325, 790, 2210],
};
const cues = {
    carePain: { duration: .30, volume: .13, syllables: [[0, .28, 148, 94, 'open', 'closed', .27]] },
    careCall: { duration: .61, volume: .22, syllables: [
        [0, .22, 199, 235, 'open', 'narrow', .14], [.30, .29, 224, 151, 'open', 'closed', .16],
    ] },
    careReply: { duration: .47, volume: .17, syllables: [
        [0, .18, 133, 154, 'closed', 'open', .12], [.18, .26, 165, 117, 'narrow', 'closed', .10],
    ] },
};

const mix = (a, b, t) => a + (b - a) * t;
const soften = t => { const x = Math.max(0, Math.min(1, t)); return x*x*(3-2*x); };
const rate = .92;

export function makeMedicalVoice(kind, variation = 0) {
    const line = cues[kind];
    if (!line) return null;
    const samples = new Float32Array(Math.ceil(line.duration * SAMPLE_RATE));
    const scale = rate + .09 * (variation % 3);
    let rng = 6827 + 391 * variation, peak = 0;
    for (const [offset, length, low, high, from, to, grit] of line.syllables) {
        let phase = 0, previousAir = 0;
        const begin = Math.round(offset*SAMPLE_RATE), count = Math.round(length*SAMPLE_RATE);
        for (let i = 0; i < count; i++) {
            const u = i/count, seconds = i/SAMPLE_RATE;
            const pitch = mix(low, high, soften(u)) * scale + 2.5 * Math.sin(seconds * 37.1);
            phase += 2*Math.PI*pitch/SAMPLE_RATE;
            rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
            const raw = rng/2147483648 - 1;
            const air = (raw - previousAir) * .18;
            previousAir = raw;
            let voiced = 0;
            for (let harmonic=1; harmonic<=13; harmonic++) {
                const f = pitch*harmonic;
                let gain = harmonic === 1 ? .08 : .016;
                for (let j=0; j<3; j++) {
                    const centre = mix(vowels[from][j], vowels[to][j], u);
                    const width = [136, 226, 326][j];
                    gain += ([1, .56, .22][j]) * Math.exp(-0.5 * ((f-centre)/width)**2);
                }
                voiced += Math.sin(phase*harmonic + harmonic*.38) * gain / Math.sqrt(harmonic);
            }
            const shape = soften(u/.13) * soften((1-u)/.28) * (1 - .35*u);
            const sample = (voiced + air*grit) * shape;
            samples[begin+i] = sample;
            peak = Math.max(peak,Math.abs(sample));
        }
    }
    if (peak > 0) for(let i=0;i<samples.length;i++) samples[i] *= .65/peak;
    return { sampleRate:SAMPLE_RATE, samples };
}

