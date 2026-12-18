// Shared output routing and category mix policy. Every source keeps its existing event semantics.
export const AUDIO_CATEGORIES = Object.freeze([
    'ui',
    'action',
    'combat',
    'cyber',
    'system',
    'crisis',
]);

export const DEFAULT_AUDIO_CATEGORY_GAINS = Object.freeze({
    ui: 1,
    action: 1,
    combat: 0.95,
    cyber: 0.9,
    system: 0.95,
    crisis: 1,
});

const buses = new WeakMap();

export function isAudioCategory(category) {
    return typeof category === 'string' && AUDIO_CATEGORIES.includes(category);
}

export function clampAudioGain(value, fallback = 1) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(1, Math.max(0, num));
}

function busFor(context) {
    let bus = buses.get(context);
    if (bus) return bus;
    const level = context.createGain();
    const limiter = context.createDynamicsCompressor?.();
    if (limiter) {
        limiter.threshold.value = -12;
        limiter.knee.value = 8;
        limiter.ratio.value = 5;
        limiter.attack.value = 0.004;
        limiter.release.value = 0.085;
        limiter.connect(level);
    }
    level.connect(context.destination);
    bus = {
        input: limiter ?? level,
        level,
        masterGain: 1,
        categoryGains: { ...DEFAULT_AUDIO_CATEGORY_GAINS },
    };
    buses.set(context, bus);
    return bus;
}

export function getAudioMasterOutput(context) {
    return busFor(context).input;
}

export function setAudioMasterGain(context, volume) {
    const bus = busFor(context);
    const gain = bus.level.gain;
    const next = clampAudioGain(volume, 0);
    bus.masterGain = next;
    gain.cancelScheduledValues(context.currentTime);
    // Mute acts on samples already in flight, not just on the next event.
    gain.setValueAtTime(next, context.currentTime);
}

export function getAudioCategoryGain(context, category) {
    if (!isAudioCategory(category)) return 1;
    if (!context) return DEFAULT_AUDIO_CATEGORY_GAINS[category];
    return busFor(context).categoryGains[category] ?? 1;
}

export function setAudioCategoryGain(context, category, volume) {
    if (!isAudioCategory(category)) return 1;
    const next = clampAudioGain(volume, DEFAULT_AUDIO_CATEGORY_GAINS[category]);
    if (context) {
        busFor(context).categoryGains[category] = next;
    }
    return next;
}

export function getAudioMasterState(context) {
    if (!context) {
        return {
            masterGain: 1,
            categoryGains: { ...DEFAULT_AUDIO_CATEGORY_GAINS },
        };
    }
    const bus = busFor(context);
    return {
        masterGain: bus.masterGain,
        categoryGains: { ...bus.categoryGains },
    };
}
