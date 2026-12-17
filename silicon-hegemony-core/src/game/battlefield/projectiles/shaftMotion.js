import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../physicalScale.js';

export const ALTITUDE_WORLD_SCALE = 88;

// Animation beats in game seconds. The map axes have unequal scales. A short
// crossing still needs readable ascent and descent at the 20 Hz simulation rate.
const timing = Object.freeze({
    javelin: { anticipation: 0.56, travel: 0.86 },
    arrow: { anticipation: 0.35, travel: 0.81 },
    crossbow: { anticipation: 0.29, travel: 0.73 },
});

export function shaftFlightSeconds(style, dx, dy, speed) {
    const beat = timing[style] ?? timing.arrow;
    const span = Math.hypot(dx, dy * H / W);
    return Math.min(2.6, beat.anticipation + beat.travel * Math.sqrt(span / speed));
}

export function shaftPitch(vx, vy, vz) {
    return Math.atan2(-vz * ALTITUDE_WORLD_SCALE, Math.hypot(vx * W, vy * H));
}
