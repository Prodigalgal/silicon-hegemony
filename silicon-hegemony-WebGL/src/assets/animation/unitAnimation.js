import { DEFAULT_CLIPS } from './humanClips.js';

// Profiles alter presentation only. Travel, work, treatment and boarding use the simulation clock.
export const DEFAULT_UNIT_ANIMATION = Object.freeze({
    strideSway: 1, runLean: 1, gaze: 1, glanceInterval: 1, headTurn: 3.65, restBreath: 1,
    suspension: 1, bank: 1, lift: 1, gesture: 1, idleWeight: 1, clips: DEFAULT_CLIPS,
});

export function validateUnitAnimation(patch) {
    for (const [key, n] of Object.entries(patch)) {
        const min = key === 'glanceInterval' ? 0.35 : key === 'headTurn' ? 0.5 : 0;
        const max = key === 'headTurn' ? 6 : key === 'glanceInterval' ? 4 : 1.8;
        if (key === 'clips' || !Object.hasOwn(DEFAULT_UNIT_ANIMATION, key) || !Number.isFinite(n) || n < min || n > max) {
            throw new RangeError(`Invalid unit animation value "${key}"`);
        }
    }
}

export function resolveUnitAnimation(manifest, assetId) {
    const override = manifest?.unitPresentation?.[assetId];
    if (!override?.animation && !override?.clips) return DEFAULT_UNIT_ANIMATION;
    const clips = override.clips ? Object.freeze({ ...DEFAULT_CLIPS, ...override.clips }) : DEFAULT_CLIPS;
    return Object.freeze({ ...DEFAULT_UNIT_ANIMATION, ...override.animation, clips });
}
