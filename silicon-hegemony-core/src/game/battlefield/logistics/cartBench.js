// Local coordinates of the wooden cart. +Z faces the horse, Y=0 is the axle's
// ground plane. The driver's body keeps its own human scale on longer carts.
export const CART_BENCH = Object.freeze({
    seatZ: 0.162, seatY: 0.455, footZ: 0.32, footY: 0.266,
    stepX: 0.363, stepY: 0.143, stepZ: 0.254, railX: 0.302, railZ: 0.131, railY: 0.644,
    entryX: 0.666, entryZ: 0.254, seconds: 3.42,
});

export function benchEase(t, start, end) {
    const u = Math.min(1, Math.max(0, (t - start) / (end - start)));
    return u * u * (3 - 2 * u);
}

// Stop beside the step, turn in, transfer weight to the step, climb to the
// footboard, swivel onto the bench, then take the reins with both hands.
export function cartBoarding(t, side = -1, relativeYaw = 0) {
    const b = CART_BENCH;
    const face = -side * Math.PI / 2;
    const angle = relativeYaw - face;
    const turn = benchEase(t, 0.01, 0.21);
    const step = benchEase(t, 0.28, 0.50);
    const across = benchEase(t, 0.49, 0.72);
    const sit = benchEase(t, 0.66, 0.87);
    return {
        x: side * (b.entryX - (b.entryX - b.stepX) * step - (b.stepX - 0.115) * across - 0.115 * sit),
        z: b.entryZ + (b.seatZ - b.entryZ) * sit,
        yaw: face * (1 - benchEase(t, 0.49, 0.77)) + Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - turn),
        step, across, sit, reins: benchEase(t, 0.90, 1),
    };
}
