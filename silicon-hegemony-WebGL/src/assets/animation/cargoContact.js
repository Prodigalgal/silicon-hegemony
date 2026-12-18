import { GRIP_AT } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { samplePoseTrack } from './poseTracks.js';

export { hasRoadFreight, hasTransferCrate } from '@silicon-hegemony/core/game/battlefield/logistics/roadPayload.js';

const mix = (a, b, k) => a + (b - a) * k;
function ease(low, high, at) {
    const t = Math.max(0, Math.min(1, (at - low) / (high - low)));
    return t * t * (3 - 2 * t);
}

// One timing contract, independent clips for the torso. A planted crate stays still
// until both hands have closed. On a high shelf, retract before lowering the load.
export function sampleCargoAction(clips, phase, t, supportHeight) {
    const placing = phase === 'place';
    const low = placing ? samplePoseTrack(clips.placeCargo, 1 - t) : samplePoseTrack(clips.liftCargo, t);
    const high = samplePoseTrack(clips.reachShelf, t);
    const shelf = ease(0.02, 1.08, supportHeight);
    const grip = t >= GRIP_AT ? 1 : mix(low.amount, high.amount, shelf);
    const lifted = ease(0.41, 0.93, t);
    const liftOff = ease(0.40, 0.52, t);
    const forward = mix(ease(0.49, 0.93, t), ease(0.47, 0.70, t), shelf);
    const height = mix(lifted, ease(0.67, 0.94, t), shelf);
    return {
        grip, forward, height, level: liftOff,
        // Shift weight over the toes for high shelves, back onto the heels for deep lifts.
        balance: 0.138 * shelf * grip * (1 - forward) - mix(low.sink, high.sink, shelf) * 0.38,
        extraLift: shelf * 0.048 * (liftOff - height),
        pitch: mix(low.pitch, high.pitch, shelf) - 0.038 * lifted,
        roll: mix(low.roll, high.roll, shelf),
        sink: mix(low.sink, high.sink, shelf),
    };
}
