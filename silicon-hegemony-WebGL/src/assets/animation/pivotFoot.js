// Keep one sole planted while the other takes a short step around the pelvis.
// Reconstruct from the saved heading so pausing or skipping frames cannot drift the feet.
export function samplePivotFoot({ start, angle }, yaw, side) {
    const delta = yaw - start;
    const progress = Math.max(0, Math.min(1, Math.atan2(Math.sin(delta), Math.cos(delta)) / angle));
    const pairs = Math.max(1, Math.ceil(Math.abs(angle) / 1.38));
    const leading = side === (angle > 0 ? 1 : 0);
    const beat = progress * pairs;
    const previous = Math.floor(beat);
    const swing = Math.min(1, Math.max(0, (beat - previous) * 2 - (leading ? 0 : 1)));
    const step = swing * swing * (3 - 2 * swing);
    return { yaw: start + (previous + step) * angle / pairs, lift: 0.066 * Math.sin(Math.PI * swing) ** 2 };
}
