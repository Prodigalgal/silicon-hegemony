import { METRES_PER_WORLD_UNIT } from '../../physicalScale.js';
import { roadLoadFraction } from '../logistics/roadPayload.js';

const clamp = (n, max) => Math.min(max, Math.max(-max, n));

// Exact critically damped spring solution over a fixed simulation step.
// The camera, render frame rate and number of views never advance this state.
function advance(s, axis, velocity, target, frequency, dt) {
    const delta = s[axis] - target;
    const rate = s[velocity] + frequency * delta;
    const decay = Math.exp(-frequency * dt);
    s[axis] = target + (delta + rate * dt) * decay;
    s[velocity] = (s[velocity] - frequency * rate * dt) * decay;
    if (target === 0 && Math.abs(s[axis]) + Math.abs(s[velocity]) < 1e-6) {
        s[axis] = 0;
        s[velocity] = 0;
    }
}

export function updateTruckSuspension(convoy, distance, turn, dt, relocated) {
    if (!(dt > 0)) return;
    const speed = distance * METRES_PER_WORLD_UNIT / dt;
    if (relocated || !Number.isFinite(speed) || !Number.isFinite(turn)) {
        delete convoy.suspension;
        return;
    }
    const s = convoy.suspension ??= { pitch: 0, roll: 0, pitchRate: 0, rollRate: 0, speed };
    s.prevPitch = s.pitch;
    s.prevRoll = s.roll;
    // Use signed arc travel so reverse braking and reverse cornering have the correct signs.
    const acceleration = (speed - s.speed) / dt;
    const lateral = speed * turn / dt;
    s.speed = speed;
    const load = roadLoadFraction(convoy);
    const frequency = 12 / Math.sqrt(1 + 0.4 * load);
    advance(s, 'pitch', 'pitchRate', clamp(-acceleration * (0.0065 + load * 0.0015), 0.034), frequency, dt);
    advance(s, 'roll', 'rollRate', clamp(lateral * (0.010 + load * 0.004), 0.048), frequency * 0.9, dt);
}
