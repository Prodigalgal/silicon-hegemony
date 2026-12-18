import { CART_BENCH as b, benchEase as ease, cartBoarding } from '@silicon-hegemony/core/game/battlefield/logistics/cartBench.js';
import { DRAFT_HORSE, evaluateDraftHarness } from '../rig/draftHorse.js';
import { LIMB_IDS as L } from '../rig/rigConstants.js';

export function driverTime(member, alpha) {
    if (member?.phase === 'seated') return 1;
    if (member?.phase !== 'mounting') return 0;
    const last = member.prevProgress ?? member.progress;
    return last + (member.progress - last) * alpha;
}

export function driverPose(scale, side, t, start, hipHeight, phase, moving) {
    const pose = cartBoarding(t, side, start);
    const { step, across, sit, reins } = pose;
    const lift = scale * (step * b.stepY + across * (b.footY - b.stepY));
    const bend = 0.075 * Math.sin(Math.PI * ease(t, 0.17, 0.66));
    const sway = Math.sin(phase - 0.6) * moving;
    return { x: pose.x * scale, z: pose.z * scale, t, yaw: pose.yaw,
        height: (lift - bend) * (1 - sit) + sit * (b.seatY * scale + 0.098 - hipHeight),
        lean: 0.22 * Math.sin(Math.PI * ease(t, 0.11, 0.51))
            + 0.30 * Math.sin(Math.PI * ease(t, 0.54, 0.97)) + 0.077 * sit + 0.042 * sway,
        stow: ease(t, 0, 0.15), release: ease(t, 0.12, 0.28), look: -side * 0.16 * (1 - sit),
        pitch: 0.22 * Math.sin(Math.PI * ease(t, 0, 0.95)) - 0.03 * sway,
        anim: [phase, moving, 2 + reins], scale, side };
}

function swing(out, x, y, z, t, lift) {
    out.x += (x - out.x) * t;
    out.y += (y - out.y) * t + lift * Math.sin(Math.PI * t);
    out.z += (z - out.z) * t;
}

// The back foot stays on earth until the leading boot is on the low
// step. At least one foot remains planted through the swivel.
export function driverSole(out, body, seat, foot, t) {
    const { side, scale } = body;
    const lead = (foot ? 1 : -1) === side;
    const onStep = lead ? ease(t, 0.17, 0.32) : ease(t, 0.36, 0.52);
    const onBoard = lead ? ease(t, 0.55, 0.73) : ease(t, 0.74, 0.865);
    const fromZ = b.entryZ + (lead ? 0.051 : -0.051);
    out.set(side * b.entryX, 0, fromZ);
    swing(out, side * b.stepX, b.stepY, fromZ, onStep, 0.055);
    swing(out, (foot ? 1 : -1) * 0.061, b.footY, b.footZ, onBoard, lead ? 0.104 : 0.064);
    out.multiplyScalar(scale);
    return 1 - onStep;
}

export function driverGrips(out, deck, seat, body, hand) {
    const { t, scale, side, anim } = body;
    const sign = hand ? 1 : -1;
    const grip = evaluateDraftHarness([sign * 0.114, 0.591, DRAFT_HORSE.reinStart],
        [sign * 0.106, 0.60, 0.17], [...DRAFT_HORSE.neck, -2], hand ? L.RIGHT_ARM : L.LEFT_ARM, anim, 0);
    if (sign === side) out.set(side * b.railX, b.railY, b.railZ);
    else out.set(side * 0.322, 0.606, 0.315);
    const weight = sign === side ? ease(t, 0.55, 0.84) : ease(t, 0.33, 0.78);
    swing(out, ...grip, weight, sign === side ? 0.06 : 0.092);
    out.multiplyScalar(scale);
}
